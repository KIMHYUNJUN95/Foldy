/**
 * 지식베이스 화면(묶음 E0) 순수 규칙 — 서버 액션 · 시험이 같이 쓴다. docs/product/51a §10 · §10-8.
 *
 * - 범위 순서(방 › 건물 › 회사)는 DB 검색 함수 `ai_kb_search` 와 같은 규칙이다 — `resolveKbItem` 이 화면 칸의 「적용 중인 답」을
 *   고를 때 쓰고, 시험이 두 쪽 결과가 같은지 본다.
 * - 날짜는 회사 시간대 YYYY-MM-DD 문자열로만 비교한다(UTC 자르기 없음).
 */

import { KB_DEFAULT_TOPIC_KEYS } from "@/config/kb-default-topics";
import { readReview } from "@/lib/ai/kb-review-model";
import { ASSIST_TOKENS } from "@/lib/guest-messages/ai-assist-model";
import { containsSecretLike } from "@/lib/guest-messages/reply-candidates-model";
import { isCalendarYmd } from "@/lib/tokyo-date";
import type {
  KbAudience,
  KbCandidate,
  KbCandidateImportDraft,
  KbCandidateSource,
  KbItemInput,
  KbItemState,
  KbScope,
  KbStatus,
  KbTextInput,
} from "@/lib/ai/kb-types";

export const KB_LIMITS = {
  body: 4000,
  texts: 10,
  candidatesPerApprove: 20,
  topicName: 60,
  candidateText: 2000,
} as const;

export const KB_USAGE_WINDOW_DAYS = 30;

const LANG_RE = /^[a-z]{2}(-[a-z]{2,4})?$/;
const TOPIC_RE = /^[a-z0-9_.]{2,64}$/;
const PLACEHOLDER_RE = /\{\s*[a-z_]+\s*\}/g;
const SCOPES: readonly KbScope[] = ["org", "building", "room"];
const AUDIENCES: readonly KbAudience[] = ["booked", "inquiry", "staff_only"];

export function isKbScope(value: unknown): value is KbScope {
  return typeof value === "string" && (SCOPES as readonly string[]).includes(value);
}

export function isKbAudience(value: unknown): value is KbAudience {
  return typeof value === "string" && (AUDIENCES as readonly string[]).includes(value);
}

/**
 * 회사가 「N개 주제로 시작」을 했는가 — 기본 주제 키마다 회사 줄이 있어야 한다.
 * 줄 하나만 있는 것은 그 주제를 「항상 직원」으로 돌린 표시일 수 있어(51d) 시작으로 보지 않는다.
 */
export function defaultTopicsStartedOf(rowKeys: readonly string[]): boolean {
  const have = new Set(rowKeys);
  return KB_DEFAULT_TOPIC_KEYS.every((key) => have.has(key));
}

export function isDefaultTopicKey(key: string): boolean {
  return (KB_DEFAULT_TOPIC_KEYS as readonly string[]).includes(key);
}

/** 회사가 더하는 주제 키 — 화면에 보이지 않는 키(`c.` + 무작위 12자). 기본 주제 키와 겹치지 않는다. */
export function newCustomTopicKey(random: () => string = () => crypto.randomUUID()): string {
  return `c.${random().replace(/-/g, "").slice(0, 12).toLowerCase()}`;
}

export function itemState(
  item: { status: KbStatus; validFrom: string | null; validUntil: string | null },
  today: string,
): KbItemState {
  if (item.status === "draft") return "draft";
  if (item.status === "archived") return "archived";
  if (item.validFrom && item.validFrom > today) return "scheduled";
  if (item.validUntil && item.validUntil < today) return "ended";
  return "active";
}

/** 글에 든 자리 표시(중복 없이, 처음 나온 순서). */
export function placeholdersOf(bodies: readonly string[]): string[] {
  const out: string[] = [];
  for (const body of bodies) {
    for (const match of body.matchAll(PLACEHOLDER_RE)) {
      const token = match[0].replace(/\s+/g, "");
      if (!out.includes(token)) out.push(token);
    }
  }
  return out;
}

/** 회사 손님 언어 중 글이 없는 언어 — 보낼 때 기본 언어 답을 번역한다(「번역」 표시). */
export function translatedLangsOf(storedLangs: readonly string[], orgLangs: readonly string[]): string[] {
  const stored = new Set(storedLangs);
  return orgLangs.filter((lang) => !stored.has(lang));
}

type Window = { validFrom: string | null; validUntil: string | null };

/** 두 기간이 하루라도 겹치나(양 끝 포함 · null = 끝없음). */
export function windowsOverlap(a: Window, b: Window): boolean {
  const aStart = a.validFrom ?? "0000-01-01";
  const aEnd = a.validUntil ?? "9999-12-31";
  const bStart = b.validFrom ?? "0000-01-01";
  const bEnd = b.validUntil ?? "9999-12-31";
  return aStart <= bEnd && bStart <= aEnd;
}

export type ResolvableItem = Window & {
  id: string;
  topicKey: string;
  scope: KbScope;
  buildingId: string | null;
  roomId: string | null;
  status: KbStatus;
  audience: KbAudience;
};

/**
 * 이 자리(건물 · 방)에서 이 주제에 실제로 쓰이는 답 — `ai_kb_search` 와 같은 규칙.
 * 승인 · 기간 안 · 직원 전용 제외 · 문의 손님은 inquiry 항목만 · 방 › 건물 › 회사 중 가장 좁은 범위(같은 범위가 여럿이면 모두).
 */
export function resolveKbItems<T extends ResolvableItem>(
  items: readonly T[],
  target: { topicKey: string; buildingId: string | null; roomId: string | null; today: string; audience: "booked" | "inquiry" },
): T[] {
  const rank = (scope: KbScope) => (scope === "room" ? 0 : scope === "building" ? 1 : 2);
  const usable = items.filter(
    (item) =>
      item.topicKey === target.topicKey &&
      item.status === "approved" &&
      item.audience !== "staff_only" &&
      (target.audience === "booked" || item.audience === "inquiry") &&
      (!item.validFrom || item.validFrom <= target.today) &&
      (!item.validUntil || item.validUntil >= target.today) &&
      (item.scope === "org" ||
        (item.scope === "building" && target.buildingId !== null && item.buildingId === target.buildingId) ||
        (item.scope === "room" && target.roomId !== null && item.roomId === target.roomId)),
  );
  if (usable.length === 0) return [];
  const best = Math.min(...usable.map((item) => rank(item.scope)));
  return usable.filter((item) => rank(item.scope) === best);
}

export type ItemInputError = "invalid";

export type NormalizedItemInput = {
  topicKey: string;
  scope: KbScope;
  buildingId: string | null;
  roomId: string | null;
  audience: KbAudience;
  validFrom: string | null;
  validUntil: string | null;
  texts: KbTextInput[];
  replacesItemId: string | null;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

function optionalDate(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  return typeof value === "string" && isCalendarYmd(value) ? value : undefined;
}

/** 언어별 글 — 빈 글 · 같은 언어 두 번 · 모르는 언어 꼴 · 너무 긴 글은 거절. 앞뒤 빈칸은 뗀다. */
export function normalizeTexts(raw: unknown): KbTextInput[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > KB_LIMITS.texts) return null;
  const seen = new Set<string>();
  const out: KbTextInput[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") return null;
    const { lang, body } = entry as { lang?: unknown; body?: unknown };
    if (typeof lang !== "string" || !LANG_RE.test(lang) || seen.has(lang)) return null;
    if (typeof body !== "string") return null;
    const trimmed = body.trim();
    if (!trimmed || Array.from(trimmed).length > KB_LIMITS.body) return null;
    seen.add(lang);
    out.push({ lang, body: trimmed });
  }
  return out;
}

/** 항목 입력 꼴 검사(주제가 회사에 있는지 · 건물 · 방이 회사 것인지는 서버가 DB 로 본다). */
export function normalizeItemInput(raw: unknown): NormalizedItemInput | null {
  if (!raw || typeof raw !== "object") return null;
  const input = raw as Partial<KbItemInput>;
  if (typeof input.topicKey !== "string" || !TOPIC_RE.test(input.topicKey)) return null;
  if (!isKbScope(input.scope)) return null;
  const audience = input.audience === undefined ? "booked" : input.audience;
  if (!isKbAudience(audience)) return null;
  const validFrom = optionalDate(input.validFrom);
  const validUntil = optionalDate(input.validUntil);
  if (input.validFrom !== undefined && validFrom === undefined) return null;
  if (input.validUntil !== undefined && validUntil === undefined) return null;
  if (validFrom && validUntil && validUntil < validFrom) return null;
  const buildingId = input.buildingId ?? null;
  const roomId = input.roomId ?? null;
  if (buildingId !== null && !isUuid(buildingId)) return null;
  if (roomId !== null && !isUuid(roomId)) return null;
  if (input.scope === "org" && (buildingId || roomId)) return null;
  if (input.scope === "building" && (!buildingId || roomId)) return null;
  if (input.scope === "room" && !roomId) return null;
  const replacesItemId = input.replacesItemId ?? null;
  if (replacesItemId !== null && !isUuid(replacesItemId)) return null;
  const texts = normalizeTexts(input.texts);
  if (!texts) return null;
  return {
    topicKey: input.topicKey,
    scope: input.scope,
    buildingId,
    roomId,
    audience,
    validFrom: validFrom ?? null,
    validUntil: validUntil ?? null,
    texts,
    replacesItemId,
  };
}

/** 회사 비밀 값(와이파이 이름 · 비밀번호 / 출입 번호) — 글에서 자리 표시로 바꿀 값. */
export type KbSecretValues = { wifi: readonly string[]; entry: readonly string[] };

function escapeRe(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 글 속 실제 비밀 값 → 자리 표시(결정 7 · 18). 긴 값부터 · 3자 이상만 · 대소문자 무시 · 영숫자 경계(「123」 이 「1234円」 을 깎지 않게).
 * 바꾼 뒤에도 「비밀번호 낱말 + 숫자」 문장이 남으면 `secretLike` — 모르는 값이라 어디를 바꿀지 모르니 사람이 고친다.
 */
export function replaceSecretValues(body: string, secrets: KbSecretValues): { body: string; replaced: boolean; secretLike: boolean } {
  const pairs = [
    ...secrets.wifi.map((value) => ({ value: value.normalize("NFKC").trim(), token: ASSIST_TOKENS.wifi })),
    ...secrets.entry.map((value) => ({ value: value.normalize("NFKC").trim(), token: ASSIST_TOKENS.entryCode })),
  ]
    .filter((pair) => pair.value.length >= 3)
    .sort((a, b) => b.value.length - a.value.length);
  let out = body.normalize("NFKC");
  let replaced = false;
  const alnum = /[A-Za-z0-9]/;
  for (const { value, token } of pairs) {
    const head = alnum.test(value[0]) ? "(?<![A-Za-z0-9])" : "";
    const tail = alnum.test(value[value.length - 1]) ? "(?![A-Za-z0-9])" : "";
    const re = new RegExp(`${head}${escapeRe(value)}${tail}`, "gi");
    const next = out.replace(re, token);
    if (next !== out) replaced = true;
    out = next;
  }
  if (!replaced) out = body;
  return { body: out, replaced, secretLike: containsSecretLike(out, [], { wifi: true }) };
}

/** 언어별 글에 비밀 값 바꾸기를 한 번에 — 걸린 언어 목록 · 바꿨는지. */
export function sanitizeTexts(texts: readonly KbTextInput[], secrets: KbSecretValues): {
  texts: KbTextInput[];
  replaced: boolean;
  secretLikeLangs: string[];
} {
  let replaced = false;
  const secretLikeLangs: string[] = [];
  const out = texts.map((text) => {
    const result = replaceSecretValues(text.body, secrets);
    if (result.replaced) replaced = true;
    if (result.secretLike) secretLikeLangs.push(text.lang);
    return { lang: text.lang, body: result.body };
  });
  return { texts: out, replaced, secretLikeLangs };
}

type CandidateRow = {
  id: string;
  source: KbCandidateSource;
  topic_key: string | null;
  building_id: string | null;
  room_id: string | null;
  draft_body: unknown;
  created_at: string;
  differs_from_item_id?: string | null;
};

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** 후보 줄 → 화면 모양. 넘긴 일 후보(`question` · `answer`) · 옛 후보(`bodies`/`question` 언어별)를 한 모양으로. */
export function toKbCandidate(row: CandidateRow): KbCandidate {
  const body = row.draft_body && typeof row.draft_body === "object" ? (row.draft_body as Record<string, unknown>) : {};
  const bodies: Record<string, string> = {};
  const rawBodies = body.bodies;
  if (rawBodies && typeof rawBodies === "object" && !Array.isArray(rawBodies)) {
    for (const [lang, value] of Object.entries(rawBodies as Record<string, unknown>)) {
      const text = str(value);
      if (text && LANG_RE.test(lang)) bodies[lang] = text;
    }
  }
  let question = str(body.question);
  if (!question && body.question && typeof body.question === "object") {
    question = Object.values(body.question as Record<string, unknown>).map(str).find((value) => value !== null) ?? null;
  }
  return {
    id: row.id,
    source: row.source,
    topicKey: row.topic_key,
    buildingId: row.building_id,
    roomId: row.room_id,
    question,
    answer: str(body.answer),
    bodies,
    groupKey: `${row.topic_key ?? "-"}|${row.building_id ?? "-"}`,
    createdAt: row.created_at,
    importDraft: importDraftOf(body),
    differsFromItemId: row.differs_from_item_id ?? null,
    review: readReview(row.draft_body),
  };
}

/** 가져오기 후보의 draft_body(§10-11) → 화면이 쓰는 출처 정보. 다른 후보는 null. */
function importDraftOf(body: Record<string, unknown>): KbCandidateImportDraft | null {
  if (body.kind === "beds24_text") {
    return { kind: "beds24_text", externalPropertyId: str(body.external_property_id), field: str(body.field) };
  }
  if (body.kind === "past_reply") {
    const count = typeof body.count === "number" && Number.isFinite(body.count) ? Math.max(1, Math.floor(body.count)) : 1;
    return { kind: "past_reply", count, lang: str(body.lang), latestAt: str(body.latest_at) };
  }
  return null;
}

/** 후보 id 목록 — 중복 빼고 1 ~ 20개 · 모두 uuid. */
export function normalizeIdList(raw: unknown, max: number = KB_LIMITS.candidatesPerApprove): string[] | null {
  if (!Array.isArray(raw)) return null;
  const ids = [...new Set(raw)];
  if (ids.length === 0 || ids.length > max || !ids.every(isUuid)) return null;
  return ids as string[];
}

/** 회사가 붙이는 주제 이름(언어별) — 1 ~ 60자, 적어도 한 언어. */
export function normalizeTopicName(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, string> = {};
  for (const [lang, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!LANG_RE.test(lang)) return null;
    if (value === undefined || value === null || value === "") continue;
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    if (!trimmed) continue;
    if (Array.from(trimmed).length > KB_LIMITS.topicName) return null;
    out[lang] = trimmed;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** 이름 고르기 — 보는 사람 언어 › en › 아무 값. */
export function pickLocalizedName(names: unknown, locale: string): string | null {
  if (!names || typeof names !== "object") return null;
  const map = names as Record<string, unknown>;
  return [map[locale], map.en, ...Object.values(map)].map(str).find((value) => value !== null) ?? null;
}

/**
 * 넘긴 일 시트의 주제 추천(돈 드는 모델 호출 없이) — 글에 주제 이름의 낱말이 모두 들어 있으면 맞음, 점수 = 맞은 낱말 길이 합.
 * 가장 높은 주제 하나만 · 동점이면 null(모르면 고르지 않는다). 이름은 회사 주제 이름 + 기본 주제의 ko · ja · en 이름.
 */
export function suggestTopicFromText(
  texts: ReadonlyArray<string | null>,
  topics: ReadonlyArray<{ key: string; names: readonly string[] }>,
): string | null {
  const haystack = texts.filter((text): text is string => Boolean(text)).join("\n").toLowerCase();
  if (!haystack.trim()) return null;
  let best: { key: string; score: number } | null = null;
  let tie = false;
  for (const topic of topics) {
    let score = 0;
    for (const name of topic.names) {
      const words = name.toLowerCase().split(/\s+/).filter(Boolean);
      if (words.length === 0 || !words.every((word) => haystack.includes(word))) continue;
      score = Math.max(score, words.reduce((sum, word) => sum + Array.from(word).length, 0));
    }
    if (score === 0) continue;
    if (!best || score > best.score) {
      best = { key: topic.key, score };
      tie = false;
    } else if (score === best.score && topic.key !== best.key) {
      tie = true;
    }
  }
  return best && !tie ? best.key : null;
}
