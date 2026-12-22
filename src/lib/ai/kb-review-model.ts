/**
 * 지식베이스 「검토 필요」 순수 규칙 — 서버 정리기(`kb-review-server.ts`) · 화면 · 메뉴 숫자 · 시험이 같이 쓴다(서버 import 없음). docs/product/51a §10-17.
 *
 * 지난 직원 답장 후보(`draft_body.kind = "past_reply"`)는 한 줄 = 비슷한 답장 한 묶음(근거)이다. AI 가 주제 · 건물을 정하고 같은 답끼리 묶어
 * `draft_body.review` 에 적으면, 화면은 (주제, 건물) 하나를 검토 한 건으로 보여 준다. 표 · 상태 값은 그대로다.
 *  - `review_state` 없음 = 아직 정리 전 · `sorted` = 주제까지 · `ready` = 검토 가능 · `excluded` = AI 가 제외(줄은 dismissed · 결정한 사람 없음).
 */
import type { KbCandidate, KbCandidateReview, KbReviewExcludedReason } from "@/lib/ai/kb-types";

export const KB_REVIEW_VERSION = 1;
/** 정리한 답을 만들어 두는 언어 — 직원 화면 언어. 회사 기본 언어가 다르면 더한다. */
export const KB_REVIEW_LANGS = ["ko", "ja", "en"] as const;
/** 검토 한 건이 가질 수 있는 근거 줄 수 — 승인 · 되돌리기 상한(`KB_LIMITS.candidatesPerApprove` · SQL)과 같다. */
export const KB_REVIEW_MAX_ROWS = 20;
/** 가장 최근 답보다 이만큼 오래된 답은 「이전 기준일 수 있음」. */
export const KB_REVIEW_STALE_DAYS = 30;

const MASK_RE = /\[…\]/;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** `draft_body` → 정리 결과. 지난 답장이 아니거나 아직 정리 전이면 null. */
export function readReview(draftBody: unknown): KbCandidateReview | null {
  const body = record(draftBody);
  const state = body?.review_state;
  if (!body || (state !== "sorted" && state !== "ready" && state !== "excluded")) return null;
  const review = record(body.review) ?? {};
  const texts: Record<string, string> = {};
  for (const [lang, text] of Object.entries(record(review.texts) ?? {})) if (typeof text === "string" && text.trim()) texts[lang] = text;
  const reason = review.reason;
  return {
    state,
    option: typeof review.option === "string" ? review.option : "",
    also: Array.isArray(review.also) ? review.also.filter((id): id is string => typeof id === "string") : [],
    texts,
    needsBuilding: review.needs_building === true,
    check: review.check === true,
    excludedReason: reason === "one_off" || reason === "covered" || reason === "duplicate" ? (reason satisfies KbReviewExcludedReason) : null,
  };
}

/**
 * 검토 한 건의 열쇠 — (주제, 건물). 주제를 못 정한 답은 줄마다 따로(서로 다른 이야기를 한 답으로 묶지 않게).
 * 건물을 모르는 답은 답마다 따로 — 서로 다른 건물 이야기일 수 있어, 하나를 고르면 나머지가 사라지는 「불일치」로 묶지 않는다.
 */
export function reviewUnitKey(row: { id: string; topicKey: string | null; buildingId: string | null; needsBuilding: boolean; option: string }): string {
  if (!row.topicKey) return `row:${row.id}`;
  if (row.needsBuilding) return `${row.topicKey}|?|${row.option || row.id}`;
  return `${row.topicKey}|${row.buildingId ?? "org"}`;
}

export type KbReviewOption = {
  key: string;
  texts: Record<string, string>;
  ids: string[];
  rows: KbCandidate[];
  /** 근거로 보여 줄 답장 — `rows` + 내용이 같이 들어간 다른 답의 줄. */
  evidence: KbCandidate[];
  /** 직원 답장 수(묶음 횟수의 합) · 가장 최근 답장 시각. */
  count: number;
  latestAt: string | null;
  stale: boolean;
  /** 원문과 다른 숫자가 있거나 가려진 값(`[…]`)이 남음 — 바로 승인하지 않고 확인하게 한다. */
  check: boolean;
};

export type KbReviewUnit = {
  key: string;
  topicKey: string | null;
  buildingId: string | null;
  needsBuilding: boolean;
  options: KbReviewOption[];
  ids: string[];
  count: number;
  /** 지금 승인된 답(같은 칸) — 있으면 답변 불일치로 본다. */
  currentItemId: string | null;
  conflict: boolean;
};

export type KbReviewBuckets = {
  conflicts: KbReviewUnit[];
  fresh: KbReviewUnit[];
  /** 아직 정리하지 않은 지난 답장(원문). */
  unsorted: KbCandidate[];
  /** 지난 답장이 아닌 후보(숙소 글 · 넘긴 일 · 고친 답 …) — 하나씩 보던 목록 그대로. */
  others: KbCandidate[];
};

const DAY_MS = 86_400_000;

function toUnit(key: string, rows: KbCandidate[], currentItemId: string | null): KbReviewUnit {
  const groups = new Map<string, KbCandidate[]>();
  for (const row of rows) {
    const option = row.review?.option || row.id;
    groups.set(option, [...(groups.get(option) ?? []), row]);
  }
  const options = [...groups].map(([option, members]): KbReviewOption => {
    const sorted = [...members].sort((a, b) => latestOf(b).localeCompare(latestOf(a)));
    const texts = sorted[0].review?.texts ?? {};
    const also = new Set(sorted.flatMap((row) => row.review?.also ?? []));
    return {
      key: option,
      texts,
      ids: sorted.map((row) => row.id),
      rows: sorted,
      evidence: [...sorted, ...rows.filter((row) => also.has(row.id) && !members.includes(row))],
      count: sorted.reduce((sum, row) => sum + countOf(row), 0),
      latestAt: latestOf(sorted[0]) || null,
      stale: false,
      check: sorted.some((row) => row.review?.check) || Object.values(texts).some((text) => MASK_RE.test(text)),
    };
  });
  const newest = options.reduce((max, option) => (option.latestAt && option.latestAt > max ? option.latestAt : max), "");
  for (const option of options) {
    option.stale = Boolean(newest && option.latestAt && Date.parse(newest) - Date.parse(option.latestAt) >= KB_REVIEW_STALE_DAYS * DAY_MS);
  }
  options.sort((a, b) => b.count - a.count || (b.latestAt ?? "").localeCompare(a.latestAt ?? ""));
  const head = rows[0];
  return {
    key,
    topicKey: head.topicKey,
    buildingId: head.buildingId,
    needsBuilding: Boolean(head.review?.needsBuilding),
    options,
    ids: options.flatMap((option) => option.ids),
    count: options.reduce((sum, option) => sum + option.count, 0),
    currentItemId,
    conflict: options.length > 1 || currentItemId !== null,
  };
}

const latestOf = (row: KbCandidate) => (row.importDraft?.kind === "past_reply" ? (row.importDraft.latestAt ?? "") : "");
const countOf = (row: KbCandidate) => (row.importDraft?.kind === "past_reply" ? row.importDraft.count : 1);

/** 검토 한 건의 내용 지문 — 패널을 연 뒤 목록이 새로 와서 달라졌는지 본다(본 것과 다른 내용을 승인하지 않게). */
export function reviewUnitSignature(unit: KbReviewUnit): string {
  return JSON.stringify([unit.currentItemId, unit.options.map((option) => [option.key, [...option.ids].sort(), Object.entries(option.texts).sort()])]);
}

/** 승인 대기 후보 전체 → 화면 구역. 묶음 순서는 근거가 많은 것부터. */
export function reviewBuckets(candidates: readonly KbCandidate[], currentItemOf: (topicKey: string, buildingId: string | null) => string | null): KbReviewBuckets {
  const units = new Map<string, KbCandidate[]>();
  const unsorted: KbCandidate[] = [];
  const others: KbCandidate[] = [];
  for (const row of candidates) {
    if (row.importDraft?.kind !== "past_reply") others.push(row);
    else if (row.review?.state !== "ready") unsorted.push(row);
    else {
      const key = reviewUnitKey({ ...row, needsBuilding: row.review.needsBuilding, option: row.review.option });
      units.set(key, [...(units.get(key) ?? []), row]);
    }
  }
  const all = [...units].map(([key, rows]) => {
    const { topicKey, buildingId, review } = rows[0];
    return toUnit(key, rows, topicKey && !review?.needsBuilding ? currentItemOf(topicKey, buildingId) : null);
  });
  all.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  return { conflicts: all.filter((unit) => unit.conflict), fresh: all.filter((unit) => !unit.conflict), unsorted, others };
}

/** 사람이 볼 건수(보기 이름 · 메뉴 숫자) — 정리 안 된 답장은 몇 건이든 「정리하기」 한 건. */
export function reviewCount(buckets: KbReviewBuckets): number {
  return buckets.conflicts.length + buckets.fresh.length + buckets.others.length + (buckets.unsorted.length > 0 ? 1 : 0);
}

export type KbReviewCountRow = {
  id: string;
  topic_key: string | null;
  building_id: string | null;
  kind: unknown;
  review_state: unknown;
  needs_building: unknown;
  option?: unknown;
};

/** DB 줄(가벼운 칸만) → `reviewCount` 와 같은 수. */
export function countReviewRows(rows: readonly KbReviewCountRow[]): number {
  const keys = new Set<string>();
  for (const row of rows) {
    if (row.kind !== "past_reply") keys.add(`other:${row.id}`);
    else if (row.review_state !== "ready") keys.add("unsorted");
    else {
      const needsBuilding = row.needs_building === true || row.needs_building === "true";
      keys.add(reviewUnitKey({ id: row.id, topicKey: row.topic_key, buildingId: row.building_id, needsBuilding, option: typeof row.option === "string" ? row.option : "" }));
    }
  }
  return keys.size;
}

/** 보는 사람 언어 글 → 회사 기본 언어 → 아무 글. */
export function reviewText(texts: Readonly<Record<string, string>>, locale: string, baseLang: string): string {
  return texts[locale] ?? texts[baseLang] ?? Object.values(texts)[0] ?? "";
}

/**
 * 승인할 때 저장할 글 — 화면에서 본 글 + 회사 기본 언어 글. 고쳤으면 고친 언어 글만(다른 언어는 보낼 때 이 글을 번역해서 쓴다 —
 * 고치기 전 번역이 남아 서로 다른 답이 되지 않게).
 */
export function reviewApproveTexts(
  option: Pick<KbReviewOption, "texts"> | null,
  edited: string | null,
  locale: string,
  baseLang: string,
): Array<{ lang: string; body: string }> {
  if (edited !== null) return edited.trim() ? [{ lang: locale, body: edited.trim() }] : [];
  if (!option) return [];
  return [...new Set([baseLang, locale])].filter((lang) => option.texts[lang]).map((lang) => ({ lang, body: option.texts[lang] }));
}

export const hasMaskedValue = (text: string): boolean => MASK_RE.test(text);

// ── 숫자 판정 ──────────────────────────────────────────────────────────────────

/** 숫자가 세는 것 — 숫자 낱말은 단위까지 같을 때만 근거가 된다(「second floor」 가 「14:00」 의 근거가 되지 않게). */
type Unit = "floor" | "night" | "month" | "week" | "day" | "year" | "hour" | "minute" | "clock" | "person" | "item";

// 숫자 바로 뒤 글로 단위를 읽는다(긴 단위 먼저). 한국어 단위 뒤에는 조사만 올 수 있다 — 「네 시설」 · 「네 주차」 는 숫자가 아니다.
const KO_AFTER = "(?=$|[^가-힣]|까지|부터|이|가|은|는|을|를|에|도|만|와|과|당|마다|씩|정도|입|동안|반|후|전|째|경|쯤)";
const UNITS: ReadonlyArray<[Unit, RegExp]> = [
  ["month", new RegExp(`^\\s*(?:개월|달${KO_AFTER}|[かヶヵカケ]月|个月|個月|months?\\b)`, "u")],
  ["week", new RegExp(`^\\s*(?:주일|주간|주${KO_AFTER}|週間|周|weeks?\\b)`, "u")],
  ["night", new RegExp(`^\\s*(?:박${KO_AFTER}|泊|晩|晚|nights?\\b)`, "u")],
  ["hour", new RegExp(`^\\s*(?:시간|時間|小时|小時|hours?\\b|hrs?\\b)`, "u")],
  ["clock", new RegExp(`^\\s*(?:시${KO_AFTER}|時|时|点|點|:\\d{2}|[ap]\\.?m\\b|o'clock\\b)`, "u")],
  ["floor", new RegExp(`^\\s*(?:층${KO_AFTER}|階|楼|樓|层|層|(?:st|nd|rd|th)?\\s*(?:floors?|storeys?|stories)\\b)`, "u")],
  ["person", new RegExp(`^\\s*(?:명|인${KO_AFTER}|분${KO_AFTER}|사람|人|名|(?:persons?|people|guests?|adults?|child|children)\\b)`, "u")],
  ["minute", new RegExp(`^\\s*(?:分(?=間|以内|前|後|ほど|钟|鐘|$|[^\\p{L}])|minutes?\\b|mins?\\b)`, "u")],
  ["year", new RegExp(`^\\s*(?:년|年|years?\\b)`, "u")],
  ["day", new RegExp(`^\\s*(?:일${KO_AFTER}|日(?!中)|days?\\b)`, "u")],
  ["item", new RegExp(`^\\s*(?:(?:개|번|대|장|곳|가지|잔|병)${KO_AFTER}|個|个|つ|枚|本|台|袋|箱|件|部屋)`, "u")],
  ["item", /^\s+(?!(?:a|an|am|and|are|as|at|be|before|after|by|can|day|do|for|from|has|have|if|in|is|it|may|more|of|on|only|or|per|please|so|than|that|the|then|there|this|time|to|until|was|we|when|where|which|who|will|with|you|your)\b)[a-z]{3,}/u],
];
const unitAfter = (rest: string): Unit | null => UNITS.find(([, re]) => re.test(rest))?.[0] ?? null;

type Counted = { n: number; unit: Unit | null; perUnit: boolean };
const plain = (text: string) => text.normalize("NFKC").toLowerCase();

function numbersIn(text: string): Counted[] {
  const source = plain(text);
  return [...source.matchAll(/\d+/g)].map((match) => {
    const at = match.index ?? 0;
    const rest = source.slice(at + match[0].length);
    const minute = /\d:$/.test(source.slice(0, at)) || /^\s*분(?!들|이서)/.test(rest);
    return {
      n: Number(match[0]),
      unit: minute ? "minute" : unitAfter(rest),
      // 「1박당」 · 「1名につき」 — 제한이 아니라 요금 · 규칙의 단위.
      perUnit: match[0] === "1" && /^\s*(?:[가-힣]{1,3}(?:당|마다)(?![가-힣])|[^\s\d、。,.]{1,3}(?:につき|あたり|当たり|ごと))/u.test(rest),
    };
  });
}

const EN_ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const EN_ORDINALS = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth"];
const EN_TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const EN_WORDS = new Map<string, number>([
  ...EN_ONES.map((word, n): [string, number] => [word, n]).slice(1),
  ...Object.entries(EN_TENS),
  ...Object.entries(EN_TENS).flatMap(([word, tens]) => EN_ONES.slice(1, 10).map((one, n): [string, number] => [`${word}-${one}`, tens + n + 1])),
  ["single", 1],
]);
const EN_WORD_RE = new RegExp(`\\b(?:(?:${Object.keys(EN_TENS).join("|")})[- ](?:${EN_ONES.slice(1, 10).join("|")})|[a-z]+)\\b`, "g");
const KO_WORDS: ReadonlyArray<[string, number]> = [["열두", 12], ["열한", 11], ["열", 10], ["아홉", 9], ["여덟", 8], ["일곱", 7], ["여섯", 6], ["다섯", 5], ["네", 4], ["세", 3], ["두", 2], ["한", 1]];
const KO_WORD_RE = new RegExp(`(?<![가-힣])(${KO_WORDS.map(([word]) => word).join("|")})(?=\\s?[가-힣])`, "gu");
const JA_TSU: Record<string, number> = { ひと: 1, ふた: 2, みっ: 3, よっ: 4, いつ: 5, むっ: 6, なな: 7, やっ: 8, ここの: 9 };
const KANJI_RE = /(?<![一二两兩三四五六七八九十])([二两兩三四五六七八九]?十[一二三四五六七八九]?|[一二两兩三四五六七八九])/gu;
const KANJI = "〇一二三四五六七八九";
const kanjiDigit = (char: string) => (char === "两" || char === "兩" ? 2 : KANJI.indexOf(char));
/** 숫자가 아닌 흔한 말 — 十分(충분히) · 一時(잠시) · 一点(조금) · 一層(한층). */
const KANJI_IDIOM_RE = /^(?:十分(?![間前後以ほ钟鐘])|一[時时点點層层])/u;

/** 근거 글의 숫자 낱말(first floor · 두 개 · 三階 · 正午 …). 단위를 읽지 못하면 버린다. */
function numberWordsIn(text: string): Array<{ n: number; unit: Unit }> {
  const source = plain(text);
  const out: Array<{ n: number; unit: Unit }> = [];
  const add = (n: number, unit: Unit | null) => {
    if (unit) out.push({ n, unit });
  };
  for (const match of source.matchAll(EN_WORD_RE)) {
    const n = EN_WORDS.get(match[0].replace(" ", "-"));
    if (n !== undefined) add(n, unitAfter(source.slice((match.index ?? 0) + match[0].length).replace(/^-/, " ")));
  }
  for (const [, unit] of source.matchAll(/\ban? (hour|week|month)\b/g)) add(1, unit as Unit);
  for (const [, word] of source.matchAll(/\b([a-z]+)[- ](?:floor|storey)\b/g)) if (EN_ORDINALS.indexOf(word) > 0) add(EN_ORDINALS.indexOf(word), "floor");
  for (const match of source.matchAll(KO_WORD_RE)) add(KO_WORDS.find(([word]) => word === match[1])![1], unitAfter(source.slice((match.index ?? 0) + match[0].length)));
  for (const match of source.matchAll(KANJI_RE)) {
    const at = match.index ?? 0;
    if (KANJI_IDIOM_RE.test(source.slice(at))) continue;
    const [tens, ones] = match[1].split("十");
    const n = ones === undefined ? kanjiDigit(tens) : (tens ? kanjiDigit(tens) : 1) * 10 + (ones ? kanjiDigit(ones) : 0);
    add(n, unitAfter(source.slice(at + match[1].length)));
  }
  for (const [word, n] of Object.entries(JA_TSU)) if (source.includes(`${word}つ`)) add(n, "item");
  if (/하루/.test(source)) add(1, "day");
  if (/이틀/.test(source)) add(2, "day");
  if (/사흘/.test(source)) add(3, "day");
  if (/ひとり/.test(source)) add(1, "person");
  if (/ふたり/.test(source)) add(2, "person");
  if (/정오|正午|\b(?:noon|midday)\b/.test(source)) add(12, "clock");
  if (/자정|\bmidnight\b/.test(source)) add(24, "clock");
  if (/시\s?반(?=$|[^가-힣]|에|까지|부터|이|경|쯤)|[時时点點]半|半時間|半小[时時]|반\s?시간|\bhalf (?:an hour|past)\b/.test(source)) add(30, "minute");
  return out;
}

/** 근거가 「~마다 · per ~」 로 말한 단위 — 답의 「1박당」 같은 표기에만 쓴다. */
function perUnitsIn(text: string): Set<Unit> {
  const source = plain(text);
  const units = [...source.matchAll(/\b(?:per|each|every|an?)(?= [a-z])/g)].map((match) => unitAfter(source.slice((match.index ?? 0) + match[0].length)));
  for (const match of source.matchAll(/(?<=^|[\s\d])(개|박|명|인|시간|일)(?=당(?![가-힣])|마다)/gu)) units.push(unitAfter(match[1]));
  for (const match of source.matchAll(/毎(泊|日|週|月)/gu)) units.push(match[1] === "週" ? "week" : match[1] === "月" ? "month" : unitAfter(match[1]));
  return new Set(units.filter((unit): unit is Unit => unit !== null));
}

function unsupportedNumbers(text: string, sources: readonly string[]): number[] {
  const digits = new Set(sources.flatMap((source) => numbersIn(source).map(({ n }) => n)));
  const words = sources.flatMap(numberWordsIn);
  const per = new Set(sources.flatMap((source) => [...perUnitsIn(source)]));
  return numbersIn(text).flatMap(({ n, unit, perUnit }) => {
    if (n === 0 || digits.has(n) || (n <= 12 && digits.has(n + 12)) || (n > 12 && n <= 24 && digits.has(n - 12))) return [];
    if (words.some((word) => word.unit === unit && (word.n === n || (unit === "clock" && word.n % 12 === n % 12)))) return [];
    return perUnit && unit && per.has(unit) ? [] : [n];
  });
}

/** 정리한 답에 원문에 없는 숫자가 있나 — 시각 표기 차이(오후 3시 ↔ 15:00) · 「:00」 · 단위까지 같은 숫자 낱말(first floor ↔ 1층)은 봐준다. */
export function hasUnsupportedNumber(text: string, sources: readonly string[]): boolean {
  return unsupportedNumbers(text, sources).length > 0;
}

/**
 * 다른 선택지에서 빌린 숫자가 다투는 값일 수 있나 — 자기 답장의 숫자를 버리고 상대 답장의 숫자를 쓴 글(「15시」 답이 「16시」 로 바뀜).
 * 다투지 않는 내용을 더했을 뿐이면 자기 답장의 숫자는 그대로 남아 있다.
 */
export function swapsNumbers(text: string, own: readonly string[]): boolean {
  return unsupportedNumbers(text, own).length > 0 && own.some((source) => unsupportedNumbers(source, [text]).length > 0);
}

/** 같은 답인데 언어마다 숫자가 다른가 — 한 언어에만 있는 시각 · 기간은 번역이 갈린 것이다. */
export function textsDisagree(texts: Readonly<Record<string, string>>): boolean {
  const bodies = Object.values(texts);
  return bodies.some((body) => bodies.some((other) => other !== body && hasUnsupportedNumber(body, [other])));
}
