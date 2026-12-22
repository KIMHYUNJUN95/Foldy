/**
 * 지식베이스 가져오기(묶음 E1) 순수 규칙 — 서버(`kb-import-server.ts`)와 시험이 같이 쓴다. docs/product/51a §10-11.
 *
 * - Beds24 숙소 글(하우스 룰 · 오시는 길 · 설명 · 이용 정책 · 취소 정책, 언어별) 읽기 — 필드 이름이 응답마다 달라 별칭 표로 읽는다.
 * - 내용 해시(가린 글 기준) · 비슷한 답 묶기 · 상한 · 매일 06:00(회사 시간대) 판정.
 */

import { createHash } from "node:crypto";
import { KB_LIMITS } from "@/lib/ai/kb-model";

export const KB_IMPORT_DEFAULTS = {
  /** 한 번 실행에 새로 만드는 후보 수(회사 설정 `ai_org_settings.import_max_candidates_per_run`, 0 ~ 200). */
  maxCandidatesPerRun: 30,
  /** 회사 전체 승인 대기 후보 수가 이 값 이상이면 더 만들지 않는다(`import_max_pending`, 0 ~ 1000). */
  maxPending: 100,
  /** 「지금 가져오기」 쿨다운(분) — 직전 실행 시작부터. */
  manualCooldownMinutes: 10,
  /** 매일 실행 시각(회사 시간대, 시). SQL `ai_kb_import_due_organizations` 의 time '06:00' 과 같다. */
  dailyHour: 6,
  /** 지난 직원 답장을 보는 기간(일). */
  pastDays: 90,
  /** 지난 답장 한 번에 읽는 메시지 줄 수 상한. */
  pastMessageLimit: 2000,
  /** 비슷한 답 묶기 기준(글자 2개 묶음 Jaccard). */
  similarity: 0.85,
  /** 마지막 하트비트(updated_at)가 이만큼 지난 running 은 멈춘 실행으로 보고 failed(stale) 로 닫는다(분). */
  staleMinutes: 15,
  /** 매일 실행이 일시 실패로 끝나면 이만큼 뒤 같은 날 다시(분). SQL `ai_kb_import_due_organizations` 와 같다. */
  dailyRetryMinutes: 30,
  /** 매일 실행 하루 시도 상한(첫 시도 + 다시 2번) — DB check `attempt between 1 and 3` 와 같다. */
  dailyMaxAttempts: 3,
  /** 한 칸 글 길이 상한(자) — 후보 화면 상한(KB_LIMITS.candidateText)과 같다. */
  textMax: 2000,
} as const;

export type KbImportField = "house_rules" | "directions" | "description" | "policy" | "cancellation";

/** 칸 → 지식베이스 주제(없으면 주제 없이 후보) · 응답 필드 별칭. */
export const BEDS24_TEXT_FIELDS: ReadonlyArray<{ field: KbImportField; topicKey: string | null; aliases: readonly string[] }> = [
  { field: "house_rules", topicKey: "house_rules", aliases: ["houseRules", "house_rules", "propertyHouseRules"] },
  { field: "directions", topicKey: "directions", aliases: ["directions", "propertyDirections", "howToGetThere", "gettingThere"] },
  { field: "description", topicKey: null, aliases: ["propertyDescription", "description", "propertyDescription1", "summary"] },
  { field: "policy", topicKey: null, aliases: ["generalPolicy", "policy", "propertyPolicy", "policies"] },
  { field: "cancellation", topicKey: "cancellation", aliases: ["cancellationPolicy", "cancellation_policy", "cancelPolicy"] },
];

const LANG_KEYS = ["language", "lang", "languageCode", "locale"] as const;
const LANG_RE = /^[a-z]{2,3}(-[a-z0-9]{2,8})?$/;

export type ImportedPropertyText = { field: KbImportField; lang: string; body: string };
export type ImportedProperty = { externalPropertyId: string; texts: ImportedPropertyText[] };

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonRecord) : null;
}

export function normalizeLang(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const lang = raw.trim().replace(/_/g, "-").toLowerCase();
  return LANG_RE.test(lang) ? lang : null;
}

function cleanBody(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text ? text.slice(0, KB_IMPORT_DEFAULTS.textMax) : null;
}

/**
 * 숙소 하나에서 칸 · 언어별 글. 받는 꼴(Beds24 응답 꼴이 확인되지 않아 셋 다 받는다):
 *  1) `texts: [{ language: "en", houseRules: "…" }, …]`
 *  2) `texts: { en: { houseRules: "…" } }`
 *  3) 숙소 바로 아래 `houseRules: { en: "…" }` 또는 `houseRules: "…"`(언어 모름 → `fallbackLang`)
 * 같은 칸 · 언어가 여러 번 나오면 처음 것.
 */
export function extractPropertyTexts(property: unknown, fallbackLang: string, preferredLangs: readonly string[] = []): ImportedProperty | null {
  const record = asRecord(property);
  if (!record) return null;
  const idRaw = record.id ?? record.propertyId ?? record.property_id;
  const externalPropertyId = typeof idRaw === "number" || typeof idRaw === "string" ? String(idRaw).trim() : "";
  if (!externalPropertyId) return null;
  const out = new Map<string, ImportedPropertyText>();
  const put = (field: KbImportField, lang: string | null, raw: unknown) => {
    const body = cleanBody(raw);
    if (!lang || !body) return;
    const key = `${field}|${lang}`;
    if (!out.has(key)) out.set(key, { field, lang, body });
  };
  const readLangBlock = (block: JsonRecord, lang: string | null) => {
    for (const spec of BEDS24_TEXT_FIELDS) {
      for (const alias of spec.aliases) if (alias in block) put(spec.field, lang, block[alias]);
    }
  };
  const texts = record.texts;
  if (Array.isArray(texts)) {
    for (const entry of texts) {
      const block = asRecord(entry);
      if (!block) continue;
      const lang = LANG_KEYS.map((key) => normalizeLang(block[key])).find((value) => value !== null) ?? null;
      readLangBlock(block, lang);
    }
  } else if (asRecord(texts)) {
    for (const [langKey, entry] of Object.entries(texts as JsonRecord)) {
      const block = asRecord(entry);
      if (block) readLangBlock(block, normalizeLang(langKey));
    }
  }
  const fallback = normalizeLang(fallbackLang);
  for (const spec of BEDS24_TEXT_FIELDS) {
    for (const alias of spec.aliases) {
      const value = record[alias];
      if (typeof value === "string") put(spec.field, fallback, value);
      const byLang = asRecord(value);
      if (byLang) for (const [langKey, text] of Object.entries(byLang)) put(spec.field, normalizeLang(langKey), text);
    }
  }
  return { externalPropertyId, texts: capLanguagesPerField([...out.values()], preferredLangs) };
}

/**
 * 칸마다 언어는 최대 `KB_LIMITS.texts`(10)개 — 승인할 때 `normalizeTexts` 가 같은 상한으로 거르므로, 넘으면 영영 승인 못 하는 후보가 된다.
 * 회사 언어(기본 언어 · AI 언어 설정 순서)를 먼저, 나머지는 Beds24 가 준 순서로 채운다.
 */
function capLanguagesPerField(texts: ImportedPropertyText[], preferredLangs: readonly string[]): ImportedPropertyText[] {
  const rank = (lang: string) => {
    const i = preferredLangs.indexOf(lang);
    return i === -1 ? preferredLangs.length : i;
  };
  const byField = new Map<KbImportField, ImportedPropertyText[]>();
  for (const text of texts) byField.set(text.field, [...(byField.get(text.field) ?? []), text]);
  const kept = new Set<ImportedPropertyText>();
  for (const list of byField.values()) {
    [...list].sort((a, b) => rank(a.lang) - rank(b.lang)).slice(0, KB_LIMITS.texts).forEach((text) => kept.add(text));
  }
  return texts.filter((text) => kept.has(text));
}

/** 비교 · 해시용 — NFKC · 공백 하나로 · 앞뒤 공백 빼기. */
export function normalizeForCompare(text: string): string {
  return text.normalize("NFKC").replace(/\s+/g, " ").trim();
}

export function contentHash(text: string): string {
  return createHash("sha256").update(normalizeForCompare(text), "utf8").digest("hex");
}

/** 여러 언어 글을 한 해시로(언어 순서 고정) — 후보 · 「자료가 틀림」 비교용. */
export function combinedHash(texts: ReadonlyArray<{ lang: string; body: string }>): string {
  const parts = [...texts].sort((a, b) => a.lang.localeCompare(b.lang)).map((text) => `${text.lang}\u0000${normalizeForCompare(text.body)}`);
  return createHash("sha256").update(parts.join("\u0001"), "utf8").digest("hex");
}

export function beds24ItemKey(externalPropertyId: string, field: KbImportField, lang: string): string {
  return `beds24:${externalPropertyId}:${field}:${lang}`;
}

function bigrams(text: string): Set<string> {
  const chars = Array.from(normalizeForCompare(text).toLowerCase().replace(/[\s.,!?、。！？]/g, ""));
  const out = new Set<string>();
  if (chars.length === 1) out.add(chars[0]);
  for (let i = 0; i < chars.length - 1; i += 1) out.add(chars[i] + chars[i + 1]);
  return out;
}

/** 글자 2개 묶음 Jaccard(0 ~ 1). */
export function similarity(a: string, b: string): number {
  const x = bigrams(a);
  const y = bigrams(b);
  if (x.size === 0 && y.size === 0) return 1;
  let both = 0;
  for (const gram of x) if (y.has(gram)) both += 1;
  return both / (x.size + y.size - both);
}

/** `buildingId` — 그 대화 방의 건물(모르면 null). 묶음에서는 답장이 모두 한 건물에서 나왔을 때만 남는다. */
export type PastReplyInput = { question: string | null; answer: string; sentAt: string; buildingId?: string | null };
export type PastReplyGroup = { answer: string; question: string | null; count: number; latestAt: string; hash: string; buildingId: string | null };

const digitsOf = (text: string) => (text.normalize("NFKC").match(/\d+/g) ?? []).join(" ");

/** 같은 답장으로 볼까 — 글이 비슷해도 숫자가 다르면 다른 답이다(「11시까지」 와 「12시까지」 를 하나로 묶으면 차이가 사라진다). */
export function sameReply(a: string, b: string, threshold: number = KB_IMPORT_DEFAULTS.similarity): boolean {
  if (normalizeForCompare(a) === normalizeForCompare(b)) return true;
  return digitsOf(a) === digitsOf(b) && similarity(a, b) >= threshold;
}

/**
 * 비슷한 답을 하나로 — 처음 본 답(최근 것부터 넣으면 최근 답)이 묶음 대표. 묶음은 많이 쓴 순.
 * 가린 뒤 글끼리 비교한다(이름 · 숫자는 이미 `[…]`).
 */
export function groupSimilarReplies(replies: readonly PastReplyInput[], threshold: number = KB_IMPORT_DEFAULTS.similarity): PastReplyGroup[] {
  const groups: PastReplyGroup[] = [];
  for (const reply of replies) {
    const answer = reply.answer.trim();
    if (!answer) continue;
    const hit = groups.find((group) => sameReply(group.answer, answer, threshold));
    if (hit) {
      hit.count += 1;
      if (hit.buildingId !== (reply.buildingId ?? null)) hit.buildingId = null;
      if (!hit.question && reply.question) hit.question = reply.question;
      if (reply.sentAt > hit.latestAt) hit.latestAt = reply.sentAt;
      continue;
    }
    groups.push({ answer, question: reply.question, count: 1, latestAt: reply.sentAt, hash: contentHash(answer), buildingId: reply.buildingId ?? null });
  }
  return groups.sort((a, b) => b.count - a.count || b.latestAt.localeCompare(a.latestAt));
}

/** 지난 답장으로 쓸 만한가 — 너무 짧은 인사(「감사합니다」) · 거의 다 가려진 글은 뺀다. */
export function isUsefulPastReply(masked: string): boolean {
  const text = normalizeForCompare(masked);
  const visible = text.replace(/\[…\]/g, "").replace(/[\s\p{P}\p{S}]/gu, "");
  return Array.from(visible).length >= 15;
}

/** 이번 실행에 더 만들 수 있는 후보 수 — 실행 상한 · (승인 대기 상한 - 지금 대기). */
export function remainingCandidateBudget(caps: { maxCandidatesPerRun: number; maxPending: number }, pendingNow: number): number {
  return Math.max(0, Math.min(caps.maxCandidatesPerRun, caps.maxPending - pendingNow));
}

/** 설정 줄 → 상한. 줄이 없거나 범위 밖이면 기본값. */
export function importCaps(row: { import_max_candidates_per_run?: number | null; import_max_pending?: number | null } | null): {
  maxCandidatesPerRun: number;
  maxPending: number;
} {
  const pick = (value: number | null | undefined, max: number, fallback: number) =>
    typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max ? value : fallback;
  return {
    maxCandidatesPerRun: pick(row?.import_max_candidates_per_run, 200, KB_IMPORT_DEFAULTS.maxCandidatesPerRun),
    maxPending: pick(row?.import_max_pending, 1000, KB_IMPORT_DEFAULTS.maxPending),
  };
}

function zonedParts(timezone: string, now: Date): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

/**
 * 매일 가져오기를 지금 돌릴까 — 회사 시간대로 06:00 이 지났고 오늘(회사 날짜) 매일 실행이 아직 없으면.
 * SQL `ai_kb_import_due_organizations` 와 같은 판정(틱이 고른 회사를 앱이 한 번 더 본다).
 */
export function dailyImportDue(input: { timezone: string; now: Date; lastDailyRunDate: string | null }): { due: boolean; runDate: string } {
  const { date, minutes } = zonedParts(input.timezone, input.now);
  const due = minutes >= KB_IMPORT_DEFAULTS.dailyHour * 60 && input.lastDailyRunDate !== date;
  return { due, runDate: date };
}

/** 같은 날 다시 할 일시 실패(`start_failed` = 실행 시작 전 DB 순간 오류) — 그 밖의 오류(failed · no_connection · date_mismatch …)는 다시 하지 않는다. `consent_required`(동의 없음 · 거둠) · `ai_disabled`(도는 중에 멈춤 · 끔)는 같은 날 되돌리면 그날 이어서 돈다. */
export const KB_IMPORT_RETRYABLE_ERRORS: readonly string[] = ["beds24_unavailable", "mask_unavailable", "stale", "start_failed", "consent_required", "ai_disabled"];

export type DailyJobRow = {
  attempt: number;
  status: string;
  error_code: string | null;
  finished_at: string | null;
  updated_at: string;
};

export type DailyAttemptPlan =
  | { ok: true; attempt: number }
  | { ok: false; reason: "manual_done" | "attempts_used" | "not_retryable" | "retry_wait" };

/**
 * 오늘 매일 실행을 (다시) 할지 — SQL `ai_kb_import_due_organizations` 와 같은 판정.
 * 오늘 「지금 가져오기」가 끝까지 성공했으면 건너뜀 · 시도 3번이면 끝 · 마지막이 일시 실패가 아니면 끝 · 일시 실패 뒤 30분 전이면 기다림.
 */
export function planDailyAttempt(input: { dailyRows: readonly DailyJobRow[]; manualDoneToday: boolean; now: Date }): DailyAttemptPlan {
  if (input.manualDoneToday) return { ok: false, reason: "manual_done" };
  if (input.dailyRows.length === 0) return { ok: true, attempt: 1 };
  const maxAttempt = Math.max(...input.dailyRows.map((row) => row.attempt));
  if (maxAttempt >= KB_IMPORT_DEFAULTS.dailyMaxAttempts) return { ok: false, reason: "attempts_used" };
  const waitFrom = input.now.getTime() - KB_IMPORT_DEFAULTS.dailyRetryMinutes * 60_000;
  for (const row of input.dailyRows) {
    const retryable = KB_IMPORT_RETRYABLE_ERRORS.includes(row.error_code ?? "") || row.status === "queued" || row.status === "running";
    if (!retryable) return { ok: false, reason: "not_retryable" };
    if (Date.parse(row.finished_at ?? row.updated_at) > waitFrom) return { ok: false, reason: "retry_wait" };
  }
  return { ok: true, attempt: maxAttempt + 1 };
}

/** 「지금 가져오기」 쿨다운 — 끝나는 시각(ISO) 또는 null(지금 가능). */
export function manualCooldownUntil(lastStartedAt: string | null, now: Date): string | null {
  if (!lastStartedAt) return null;
  const until = Date.parse(lastStartedAt) + KB_IMPORT_DEFAULTS.manualCooldownMinutes * 60_000;
  return Number.isFinite(until) && until > now.getTime() ? new Date(until).toISOString() : null;
}

export const KB_IMPORT_REASON_KEYS = [
  "property_not_mapped",
  "mask_unavailable",
  "cap_reached",
  "cap_zero",
  "beds24_unavailable",
  "no_connection",
  "dismissed_before",
] as const;
export type KbImportReasonKey = (typeof KB_IMPORT_REASON_KEYS)[number];

export const KB_IMPORT_ALT_KEYS = ["map_property", "retry_later", "review_pending", "connect_beds24"] as const;
export type KbImportAltKey = (typeof KB_IMPORT_ALT_KEYS)[number];
