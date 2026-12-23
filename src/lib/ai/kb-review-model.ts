/**
 * 지식베이스 「검토 필요」 순수 규칙 — 서버 정리기(`kb-review-server.ts`) · 화면 · 메뉴 숫자 · 시험이 같이 쓴다(서버 import 없음). docs/product/51a §10-17.
 *
 * 지난 직원 답장 후보(`draft_body.kind = "past_reply"`)는 한 줄 = 비슷한 답장 한 묶음(근거)이다. AI 가 주제 · 건물을 정하고 같은 답끼리 묶어
 * `draft_body.review` 에 적으면, 화면은 (주제, 건물) 하나를 검토 한 건으로 보여 준다. 표 · 상태 값은 그대로다.
 *  - `review_state` 없음 = 아직 정리 전 · `sorted` = 주제까지 · `ready` = 검토 가능 · `excluded` = AI 가 제외(줄은 dismissed · 결정한 사람 없음).
 */
import type { KbCandidate, KbCandidateReview, KbReviewClash, KbReviewExcludedReason } from "@/lib/ai/kb-types";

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
  const textsOf = (value: unknown) =>
    Object.fromEntries(Object.entries(record(value) ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === "string" && Boolean(entry[1].trim())));
  const reason = review.reason;
  return {
    state,
    option: typeof review.option === "string" ? review.option : "",
    also: Array.isArray(review.also) ? review.also.filter((id): id is string => typeof id === "string") : [],
    texts: textsOf(review.texts),
    varies: textsOf(review.varies),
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
  /** 다른 언어 낱말이 섞인 글(번역이 덜 됨) — 바로 승인하지 않는다. */
  mixed: boolean;
  clashes: KbReviewClash[];
};

export type KbReviewUnit = {
  key: string;
  topicKey: string | null;
  buildingId: string | null;
  needsBuilding: boolean;
  options: KbReviewOption[];
  /** 값이 건물 · 객실마다 다를 때 쓰는 답 — 없으면 빈 객체. */
  varies: Record<string, string>;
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
      mixed: Object.entries(texts).some(([lang, text]) => hasForeignWords(text, lang)),
      clashes: sorted[0].review?.clashes ?? [],
    };
  });
  const newest = options.reduce((max, option) => (option.latestAt && option.latestAt > max ? option.latestAt : max), "");
  for (const option of options) {
    option.stale = Boolean(newest && option.latestAt && Date.parse(newest) - Date.parse(option.latestAt) >= KB_REVIEW_STALE_DAYS * DAY_MS);
  }
  options.sort((a, b) => b.count - a.count || (b.latestAt ?? "").localeCompare(a.latestAt ?? ""));
  const head = rows[0];
  const conflict = options.length > 1 || currentItemId !== null;
  return {
    key,
    topicKey: head.topicKey,
    buildingId: head.buildingId,
    needsBuilding: Boolean(head.review?.needsBuilding),
    options,
    varies: conflict ? (options[0].rows[0].review?.varies ?? {}) : {},
    ids: options.flatMap((option) => option.ids),
    count: options.reduce((sum, option) => sum + option.count, 0),
    currentItemId,
    conflict,
  };
}

const latestOf = (row: KbCandidate) => (row.importDraft?.kind === "past_reply" ? (row.importDraft.latestAt ?? "") : "");
const countOf = (row: KbCandidate) => (row.importDraft?.kind === "past_reply" ? row.importDraft.count : 1);

/** 검토 한 건의 내용 지문 — 패널을 연 뒤 목록이 새로 와서 달라졌는지 본다(본 것과 다른 내용을 승인하지 않게). */
export function reviewUnitSignature(unit: KbReviewUnit): string {
  return JSON.stringify([unit.currentItemId, unit.options.map((option) => [option.key, [...option.ids].sort(), Object.entries(option.texts).sort()]), Object.entries(unit.varies).sort()]);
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
/** 비교용 글 — 전각 · 대문자 · 천 단위 쉼표(3,000)를 편다. */
const plain = (text: string) => text.normalize("NFKC").toLowerCase().replace(/(?<=\d),(?=\d{3}(?!\d))/g, "");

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
      perUnit: match[0] === "1" && /^\s*(?:[가-힣]{1,3}(?:당|마다)(?![가-힣])|[^\s\d、。,.]{1,3}(?:につき|あたり|当たり|ごと)|\s*박\s?기준)/u.test(rest),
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
  for (const [, unit] of source.matchAll(/\b(?:extra|additional|another) (night|day|hour|week|month)\b/g)) add(1, unit as Unit);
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

// ── 글 비교 ───────────────────────────────────────────────────────────────────

const FOREIGN_WORD_RE = /(?<![A-Za-z])[a-z]{4,}(?![A-Za-z])/;
const NON_LATIN_LANGS = new Set(["ko", "ja", "zh", "th"]);
/** 소문자로도 흔히 쓰는 이름 — 번역이 빠진 것이 아니다. */
const BRAND_WORDS = /wifi|airbnb|youtube|netflix|google|instagram|facebook|whatsapp|kakaotalk|paypal|suica|pasmo|icoca|uber/g;

/** 라틴 글자를 쓰지 않는 언어의 글에 소문자 영어 낱말이 남아 있나(「도어knob」). 상표 · 자리 표시 · 주소(URL) · 「SSID: 값」 은 아니다. */
export function hasForeignWords(text: string, lang: string): boolean {
  if (!NON_LATIN_LANGS.has(lang.slice(0, 2))) return false;
  const tokens = text.split(/\s+/);
  return tokens.some((token, i) => !/[@/{}_\d]|[a-z][.-][a-z]/i.test(token) && !/[:：]$/.test(tokens[i - 1] ?? "") && FOREIGN_WORD_RE.test(token.replace(BRAND_WORDS, "")));
}

const sentencesOf = (text: string) =>
  text
    .replace(/\b([ap])\.m\.?/gi, "$1m")
    .split(/(?<=[。！？])|(?<=[.!?])(?<!(?:^|\n)\s*\d{1,2}\.)\s+|\n+/u)
    .map((line) => line.replace(/^\s*(?:\d{1,2}[.)]|[-•*])\s+/, "").trim())
    .filter(Boolean);

const STOP_WORDS = new Set("your with that this from please will have when there them they after before until than more such would like can the and for you are not our".split(" "));

/** 문장에서 뜻을 나르는 조각 — 라틴 낱말은 앞 다섯 글자, 한글 · 한자 · 가타카나는 두 글자씩. */
function wordsIn(text: string): Set<string> {
  // 「check-in」 과 「check-out」 은 다른 낱말이다.
  const source = plain(text).replace(/\bcheck[- ]?(in|out)\b/g, "$1check");
  const out = new Set((source.match(/[a-z]{3,}/g) ?? []).filter((word) => !STOP_WORDS.has(word)).map((word) => word.slice(0, 5)));
  for (const run of source.match(/[\p{Script=Han}\p{Script=Katakana}ー]{2,}|[\p{Script=Hangul}]{2,}/gu) ?? []) {
    for (let i = 0; i + 1 < run.length; i += 1) out.add(run.slice(i, i + 2));
  }
  return out;
}

const sharedWords = (a: ReadonlySet<string>, b: ReadonlySet<string>) => [...a].filter((word) => b.has(word)).length;

/** 새 답으로 바꾸면 사라지거나 바뀌는 지금 답의 문장 — 숫자가 새 답에 없거나, 내용 낱말의 절반 이상이 없다. 같은 언어끼리만 비교한다. */
export function lostSentences(current: Readonly<Record<string, string>>, next: Readonly<Record<string, string>>, locale: string, baseLang: string): string[] {
  const lang = [locale, baseLang, ...Object.keys(current)].find((entry) => current[entry] && next[entry]);
  if (!lang) return [];
  const after = wordsIn(next[lang]);
  return sentencesOf(current[lang]).filter((sentence) => {
    const words = wordsIn(sentence);
    return unsupportedNumbers(sentence, [next[lang]]).length > 0 || (words.size > 0 && sharedWords(words, after) / words.size < 0.5);
  });
}

export type KbClashEntry = { id: string; topicKey: string; buildingId: string | null; approved: boolean; texts: Readonly<Record<string, string>> };
type Fact = { sentence: string; words: Set<string>; kinds: Set<string>; floors: Set<number>; values: Map<Unit, Set<number>> };
/** 서로 다른 경우를 가르는 말 — 한쪽에만 있거나 다르면 값이 달라도 모순이 아니다. */
const KIND_RE = /\b(?:early|late|(?:in|out)check|weekdays?|weekends?|holidays?|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|adults?|child(?:ren)?|summer|winter)\b/g;
const MAX_CLASHES = 3;

const kindsIn = (text: string) => new Set((plain(text).replace(/\bcheck[- ]?(in|out)\b/g, "$1check").match(KIND_RE) ?? []).map((word) => word.replace(/s$/, "")));
const sameSet = <T,>(a: ReadonlySet<T>, b: ReadonlySet<T>) => a.size === b.size && [...a].every((entry) => b.has(entry));

function factsIn(text: string): Fact[] {
  return sentencesOf(text).flatMap((sentence): Fact[] => {
    const values = new Map<Unit, Set<number>>();
    const floors = new Set<number>();
    for (const { n, unit } of [...numbersIn(sentence), ...numberWordsIn(sentence)]) {
      if (unit === "floor") floors.add(n);
      if (n === 0 || !unit || unit === "item" || unit === "minute" || unit === "floor") continue;
      values.set(unit, (values.get(unit) ?? new Set()).add(unit === "clock" ? n % 12 : n));
    }
    return values.size > 0 ? [{ sentence, words: wordsIn(sentence), kinds: kindsIn(sentence), floors, values }] : [];
  });
}

/** 같은 이야기인데 값이 다른가 — 내용 낱말이 많이 겹치고, 같은 단위의 숫자가 하나도 같지 않다. */
function factsClash(a: Fact, b: Fact, lang: string): boolean {
  if (!sameSet(a.kinds, b.kinds) || !sameSet(a.floors, b.floors)) return false;
  let compared = false;
  for (const [unit, values] of a.values) {
    const other = b.values.get(unit);
    if (!other) continue;
    if ([...values].some((n) => other.has(n))) return false;
    compared = true;
  }
  if (!compared) return false;
  const shared = sharedWords(a.words, b.words);
  // 두 글자 조각은 「체크아웃 당일」 만 같아도 많이 겹친다 — 라틴 낱말보다 엄격하게.
  const [least, ratio] = NON_LATIN_LANGS.has(lang.slice(0, 2)) ? [8, 0.65] : [4, 0.45];
  return shared >= least && shared / Math.min(a.words.size, b.words.size) >= ratio;
}

/**
 * 주제가 달라 한 건으로 묶이지 않은 답끼리 값이 다른 것을 찾는다(「표지판은 11시까지」 가 비품에, 「13시까지」 가 이용 규칙에 있을 때).
 * 같은 주제는 건물별 답이 회사 공통 답과 다른 것이 정상이라 보지 않는다. 돌려주는 값 = 검토 대기 답의 id → 부딪히는 문장들.
 * 비교는 낱말이 띄어쓰기로 나뉘는 영어 글로 먼저 하고(정리한 답에는 늘 있다), 보여 줄 문장은 보는 사람 언어의 같은 순서 문장이다.
 */
export function findClashes(entries: readonly KbClashEntry[], locale: string): Map<string, KbReviewClash[]> {
  const facts = entries.map((entry) => new Map(Object.entries(entry.texts).map(([lang, text]) => [lang, factsIn(text)])));
  const out = new Map<string, KbReviewClash[]>();
  const shown = (from: KbClashEntry, lang: string, sentence: string) => {
    const [seen, own] = [sentencesOf(from.texts[lang]), sentencesOf(from.texts[locale] ?? "")];
    return own.length === seen.length ? own[seen.indexOf(sentence)] : sentence;
  };
  const add = (to: KbClashEntry, from: KbClashEntry, lang: string, found: string) => {
    if (to.approved || (out.get(to.id)?.length ?? 0) >= MAX_CLASHES) return;
    const sentence = shown(from, lang, found);
    out.set(to.id, [...(out.get(to.id) ?? []), { topicKey: from.topicKey, buildingId: from.buildingId, approved: from.approved, sentence }]);
  };
  entries.forEach((a, i) => {
    for (let j = i + 1; j < entries.length; j += 1) {
      const b = entries[j];
      if ((a.approved && b.approved) || a.topicKey === b.topicKey) continue;
      if (a.buildingId && b.buildingId && a.buildingId !== b.buildingId) continue;
      const lang = ["en", locale, ...facts[i].keys()].find((entry) => facts[i].has(entry) && facts[j].has(entry));
      if (!lang) continue;
      for (const x of facts[i].get(lang) ?? []) {
        const y = (facts[j].get(lang) ?? []).find((fact) => factsClash(x, fact, lang));
        if (!y) continue;
        add(a, b, lang, y.sentence);
        add(b, a, lang, x.sentence);
        break;
      }
    }
  });
  return out;
}

/** 「최대 20명」 처럼 인원수(2명 이상)가 적힌 글인가 — 받을 수 있는 인원은 건물 · 객실마다 다르다. 「1인당」 은 요금 단위라 뺀다. */
export const hasGroupSize = (text: string) => [...numbersIn(text), ...numberWordsIn(text)].some(({ n, unit }) => unit === "person" && n >= 2);

const ADDRESS_CODE_RE = /(?<![\d:/-])\d{1,5}(?:-\d{1,5}){1,4}(?![\d:-])/gu;
/** 답장에서 번지 앞뒤로 동네 이름을 찾는 거리. */
const ADDRESS_NEAR = 40;

const addressText = (text: string) =>
  plain(text)
    .replace(/(?<=\d|chome)[‐‑‒–—−ー](?=\d)/gu, "-")
    .replace(/(\d)\s*(?:-?\s*chome\b|丁目|番地の?|番|号)[\s-]*(?=\d)/gu, "$1-");
const lettersOf = (text: string) => text.replace(/[^\p{L}]/gu, "");

/** 글에 나오는 번지(「15-8」 · 「1丁目9番26号」)와 그 앞뒤 글. 우편번호 · 전화번호(끝이 네 자리)와 시각(10:30-11:00)은 뺀다. */
function addressCodes(text: string): Array<{ code: string; before: string; after: string }> {
  const source = addressText(text);
  return [...source.matchAll(ADDRESS_CODE_RE)]
    .filter(([code]) => !/-\d{4}$/.test(code))
    .map((match) => {
      const at = match.index ?? 0;
      const end = at + match[0].length;
      return { code: match[0], before: source.slice(Math.max(0, at - ADDRESS_NEAR), at), after: source.slice(end, end + ADDRESS_NEAR) };
    });
}

/** 등록 주소에서 번지에 바로 붙은 동네 이름(「荒木町」 · 「arakicho」 · 「서교동」). 도시 · 구 이름은 다른 답장에도 흔해 쓰지 않는다. */
function placeName({ before, after }: { before: string; after: string }): string {
  const local = /([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]{2,})\s*$/u.exec(before)?.[1].replace(/^.*[都道府県市区郡](?=.{2})/u, "");
  if (local) return local;
  const hangul = /([\p{Script=Hangul}\d]+)\s*$/u.exec(before)?.[1];
  if (hangul && lettersOf(hangul).length >= 2 && !/[시구도군]$/.test(hangul)) return lettersOf(hangul);
  const latin = [/^\s*([\p{Script=Latin}'-]+)/u.exec(after), /([\p{Script=Latin}'-]+)[\s,]*$/u.exec(before), /^[\s,]*([\p{Script=Latin}'-]+)/u.exec(after)];
  const word = latin.map((found) => found?.[1] ?? "").find((name) => lettersOf(name).length >= 3 && !/(?:-(?:ku|shi|gu|si|do|fu|ken|to)|^(?:city|ward|town|japan))$/.test(name));
  return word ? lettersOf(word.replace(/-?(?:cho|machi|dong)$/, (end, at: number) => (at >= 3 ? "" : end))) : "";
}

/** 등록 주소에서 번지 뒤에 붙은 건물 이름. 「ホテル」 · 「日本」 · 「大阪市」 처럼 어디에나 나오는 말은 단서가 아니다. */
const COMMON_NAME_RE = /ビル(?:ディング)?|ホテル|マンション|アパート|ハウス|本館|別館|新館|호텔|빌딩|맨션|아파트|하우스|본관|별관|日本|일본|한국/gu;
function buildingName(after: string): string {
  const name = /^号?\s*([\p{Script=Han}\p{Script=Katakana}ー]{3,}|[\p{Script=Hangul}]{3,})/u.exec(after)?.[1] ?? "";
  return name.replace(COMMON_NAME_RE, "").length >= 2 && !/[都道府県市区郡시구도군]$/u.test(name) ? name : "";
}

/**
 * 글에 주소가 적힌 건물들 — 회사에 등록된 건물 주소와만 비교한다. 번지만 같으면 시간(10-22) · 날짜(12-25)일 수 있어 동네 이름도 가까이 있어야 한다.
 * 결과는 적힌 주소마다 하나씩, 그 주소의 건물들(같은 번지에 여러 동이면 여럿).
 * 번지가 똑같은 건물이 있으면 앞부분만 같은(방 번호가 붙은 꼴) 건물은 뺀다.
 */
export function addressMatches(text: string, buildings: ReadonlyArray<{ id: string; address: readonly string[] }>): string[][] {
  const found = addressCodes(text).map(({ code, before, after }) => ({ code, near: [lettersOf(before), lettersOf(after)] }));
  if (found.length === 0) return [];
  const known = buildings.map(({ id, address }) => ({
    id,
    spots: address.flatMap(addressCodes).flatMap((entry) => {
      // 번지 뒤에 붙은 건물 이름(「杉森ビル」)도 단서다 — 등록은 영어, 답장은 일본어인 회사가 있다.
      return [placeName(entry), buildingName(entry.after)].flatMap((place) => (place ? [{ code: entry.code, place }] : []));
    }),
  }));
  return found.flatMap(({ code, near }) => {
    const matching = (same: (own: string) => boolean) =>
      known.filter(({ spots }) => spots.some((spot) => same(spot.code) && near.some((side) => side.includes(spot.place)))).map(({ id }) => id);
    const exact = matching((own) => own === code);
    const ids = exact.length > 0 ? exact : matching((own) => code.startsWith(`${own}-`));
    return ids.length > 0 ? [ids] : [];
  });
}
