/**
 * 참고 자료(묶음 E2) 순수 규칙 — 한도 · 대목 나누기 · 상태 바뀜 · 매일 다시 읽기 판정 · 「30일 3번」 묶기. docs/product/51a §10-2 · §10-13.
 *
 * 회사마다 다른 값(한도)은 모두 `ai_org_settings.reference_*` 에서 온다 — 여기 기본값은 마이그레이션 202701050101 기본값과 같다
 * (설정 줄이 없는 빈 회사용). 「7일」 · 「30일 3번」 · 「06:00」 은 제품 규칙(결정 16 · 21 · 15)이라 모든 회사에 같다.
 */

import { contentHash } from "@/lib/ai/kb-import-model";

// ── 형식 · 한도 ───────────────────────────────────────────────────────────────

export const REFERENCE_FILE_MIMES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  "image/jpeg",
  "image/png",
] as const;
export type ReferenceFileMime = (typeof REFERENCE_FILE_MIMES)[number];

export function isReferenceFileMime(value: unknown): value is ReferenceFileMime {
  return typeof value === "string" && (REFERENCE_FILE_MIMES as readonly string[]).includes(value);
}

/** 마이그레이션 기본값과 같다(회사 20파일 · 500쪽 · 200MB · 링크 100개 / 파일당 50쪽 · 20MB). */
export const REFERENCE_DEFAULTS = {
  maxFiles: 20,
  maxLinks: 100,
  maxPages: 500,
  maxBytes: 209_715_200,
  fileMaxPages: 50,
  fileMaxBytes: 20_971_520,
} as const;

/** 버킷 `knowledge-sources` 상한 — 회사 설정이 더 커도 이 값을 넘지 않는다(마이그레이션 check 와 같음). */
export const REFERENCE_BUCKET_MAX_BYTES = 20_971_520;

export const REFERENCE_RULES = {
  /** 실패가 이 날수를 넘으면 근거로 쓰지 않는다(결정 16, SQL `ai_reference_search` 와 같음). */
  staleDays: 7,
  /** 매일 다시 읽기 시각(회사 시간대, 결정 15). */
  dailyHour: 6,
  /** 「30일 안에 3번 넘게」(결정 21). */
  frequentWindowDays: 30,
  frequentMinUsesExclusive: 3,
  /** 같은 날 다시 하기(SQL `ai_reference_refresh_due_organizations` 와 같음). */
  dailyRetryMinutes: 30,
  dailyMaxAttempts: 3,
  staleJobMinutes: 15,
  /** 같은 자료를 다시 읽기 시작한 뒤 이 시간 안에는 또 시작하지 않는다(겹침 · 남의 서버 두드림 막기). */
  refreshCooldownMs: 120_000,
  /** 파일이 아닌 글(Word · txt · 링크)의 쪽 수 셈 — 글자 이만큼을 한 쪽으로. */
  charsPerPage: 3000,
  /** 한 자료의 대목 상한(쪽 상한 안에서는 닿지 않음 — 안전 장치). */
  maxChunksPerSource: 1000,
} as const;

export type ReferenceLimits = { maxFiles: number; maxPages: number; maxBytes: number; fileMaxPages: number; fileMaxBytes: number; maxLinks: number };

type SettingsRow = {
  reference_max_files?: number | null;
  reference_max_pages?: number | null;
  reference_max_bytes?: number | string | null;
  reference_file_max_pages?: number | null;
  reference_file_max_bytes?: number | string | null;
  reference_max_links?: number | null;
} | null;

function intOr(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "string" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

/** 회사 설정 줄 → 한도(줄이 없거나 칸이 비면 기본값). */
export function referenceLimits(row: SettingsRow): ReferenceLimits {
  return {
    maxFiles: intOr(row?.reference_max_files, REFERENCE_DEFAULTS.maxFiles, 1, 1000),
    maxPages: intOr(row?.reference_max_pages, REFERENCE_DEFAULTS.maxPages, 1, 100_000),
    maxBytes: intOr(row?.reference_max_bytes, REFERENCE_DEFAULTS.maxBytes, 1, 21_474_836_480),
    fileMaxPages: intOr(row?.reference_file_max_pages, REFERENCE_DEFAULTS.fileMaxPages, 1, 1000),
    fileMaxBytes: intOr(row?.reference_file_max_bytes, REFERENCE_DEFAULTS.fileMaxBytes, 1, REFERENCE_BUCKET_MAX_BYTES),
    maxLinks: intOr(row?.reference_max_links, REFERENCE_DEFAULTS.maxLinks, 1, 10_000),
  };
}

export type ReferenceUsage = { files: number; pages: number; bytes: number; links: number };

export type ReferenceLimitError = "file_too_large" | "file_too_many_pages" | "files_full" | "bytes_full" | "pages_full" | "links_full";

/** 파일 올리기 전(쪽 수는 아직 모름) — 파일 크기 · 회사 파일 수 · 회사 용량. `usage` 에는 이 파일이 없다. */
export function checkFileUpload(input: { usage: ReferenceUsage; limits: ReferenceLimits; bytes: number }): ReferenceLimitError | null {
  if (input.bytes > input.limits.fileMaxBytes) return "file_too_large";
  if (input.usage.files + 1 > input.limits.maxFiles) return "files_full";
  if (input.usage.bytes + input.bytes > input.limits.maxBytes) return "bytes_full";
  return null;
}

/** 읽은 뒤 쪽 수 — 파일당 쪽 · 회사 쪽. `usage` 에는 이 파일이 없다. */
export function checkFilePages(input: { usage: ReferenceUsage; limits: ReferenceLimits; pages: number }): ReferenceLimitError | null {
  if (input.pages > input.limits.fileMaxPages) return "file_too_many_pages";
  if (input.usage.pages + input.pages > input.limits.maxPages) return "pages_full";
  return null;
}

/** 링크는 개수로만 센다(결정 20) — 쪽 · 용량에 들어가지 않는다. 회사 링크 상한(`reference_max_links`)만 본다. */
export function checkLinkAdd(usage: ReferenceUsage, limits: Pick<ReferenceLimits, "maxLinks">): ReferenceLimitError | null {
  return usage.links + 1 > limits.maxLinks ? "links_full" : null;
}

/** 쪽이 없는 글(Word · txt · 링크)의 쪽 수 — 글자 수 기준, 최소 1. */
export function estimatePages(text: string): number {
  // 코드 단위 길이 — 큰 글을 배열로 펼치지 않는다(이모지 같은 짝 글자는 2로 세어 조금 넉넉히 잡힌다).
  return Math.max(1, Math.ceil(text.length / REFERENCE_RULES.charsPerPage));
}

/** 올린 파일 이름 → 저장 경로 끝 칸(버킷 정책 `^[A-Za-z0-9][A-Za-z0-9_.-]*$` · 160자). 확장자는 형식에서. */
export function safeStorageName(originalName: string, mime: ReferenceFileMime): string {
  const ext: Record<ReferenceFileMime, string> = {
    "application/pdf": "pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
    "text/plain": "txt",
    "image/jpeg": "jpg",
    "image/png": "png",
  };
  const base = originalName
    .normalize("NFKD")
    .replace(/\.[^.]*$/, "")
    .replace(/[^A-Za-z0-9_.-]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/^[^A-Za-z0-9]+/, "")
    .replace(/[-.]+$/, "")
    .slice(0, 120);
  return `${base || "file"}.${ext[mime]}`;
}

/** 자료 제목 — 앞뒤 공백 · 200자. 비면 null. */
export function normalizeTitle(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const title = raw.replace(/\s+/g, " ").trim();
  return title ? Array.from(title).slice(0, 200).join("") : null;
}

// ── 대목 나누기 ───────────────────────────────────────────────────────────────

export type ReferencePage = { page: number | null; text: string };
export type ReferenceChunk = { ord: number; page: number | null; text: string; hash: string };

export const CHUNK_SIZES = { target: 1000, max: 1200, overlap: 120 } as const;

const SENTENCE_SPLIT_RE = /(?<=[.!?。！？])\s+|(?<=[。！？])/u;

function splitLong(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const out: string[] = [];
  let buffer = "";
  for (const sentence of text.split(SENTENCE_SPLIT_RE).filter(Boolean)) {
    if (sentence.length > max) {
      if (buffer) out.push(buffer);
      buffer = "";
      for (let i = 0; i < sentence.length; i += max) out.push(sentence.slice(i, i + max));
      continue;
    }
    const joined = buffer ? `${buffer} ${sentence}` : sentence;
    if (joined.length > max) {
      out.push(buffer);
      buffer = sentence;
    } else {
      buffer = joined;
    }
  }
  if (buffer) out.push(buffer);
  return out;
}

/** 앞 대목 끝에서 겹칠 글 — 낱말 · 문장 경계에서 시작. */
function overlapTail(text: string, size: number): string {
  if (size <= 0 || text.length <= size) return "";
  const tail = text.slice(text.length - size);
  const boundary = tail.search(/[\s。、．，,.!?！？]/u);
  return boundary >= 0 ? tail.slice(boundary + 1).trim() : "";
}

/**
 * 쪽 → 대목. 쪽마다 문단으로 나누고(긴 문단은 문장 · 글자로) 최대 1200자까지 붙인다. 같은 쪽 안 다음 대목은 앞 대목 끝 ~120자를 겹친다.
 * 순서(`ord`)는 쪽을 넘어 0 부터 — 같은 글이면 늘 같은 대목 · 같은 해시.
 */
export function chunkPages(pages: readonly ReferencePage[], sizes: { max: number; overlap: number } = CHUNK_SIZES): ReferenceChunk[] {
  const out: ReferenceChunk[] = [];
  const push = (page: number | null, text: string) => {
    const body = text.trim();
    if (body) out.push({ ord: out.length, page, text: body, hash: contentHash(body) });
  };
  for (const { page, text } of pages) {
    const paragraphs = text
      .replace(/\r\n?/g, "\n")
      .split(/\n\s*\n/)
      .map((p) => p.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").trim())
      .filter(Boolean)
      .flatMap((p) => splitLong(p, sizes.max));
    let buffer = "";
    for (const paragraph of paragraphs) {
      const joined = buffer ? `${buffer}\n\n${paragraph}` : paragraph;
      if (joined.length <= sizes.max) {
        buffer = joined;
        continue;
      }
      push(page, buffer);
      const tail = overlapTail(buffer, sizes.overlap);
      buffer = tail && tail.length + 2 + paragraph.length <= sizes.max ? `${tail}\n\n${paragraph}` : paragraph;
    }
    if (buffer) push(page, buffer);
  }
  return out;
}

/** 자료 전체 내용 해시 — 다시 읽었는데 같으면 대목 · 임베딩을 다시 만들지 않는다. */
export function sourceContentHash(chunks: readonly ReferenceChunk[]): string {
  return contentHash(chunks.map((chunk) => `${chunk.page ?? ""}\u0001${chunk.text}`).join("\u0002"));
}

// ── 상태 ──────────────────────────────────────────────────────────────────────

export type ReferenceStatus = "processing" | "active" | "warning" | "stale" | "failed";

export type SourceState = {
  status: ReferenceStatus;
  last_ok_at: string | null;
  fail_since: string | null;
};

export type SourceStatePatch = SourceState & { last_tried_at: string; last_error_key: string | null };

const DAY_MS = 86_400_000;

function failedTooLong(failSince: string | null, now: Date): boolean {
  // SQL 과 같은 경계: 쓸 수 있음 = fail_since > now - 7일 → 정확히 7일이면 이미 stale.
  return failSince !== null && now.getTime() - Date.parse(failSince) >= REFERENCE_RULES.staleDays * DAY_MS;
}

/**
 * 읽기 결과 → 다음 상태. 성공 = active(실패 기록 지움). 실패:
 * - 읽은 적 없음(대목 없음) → failed.
 * - 읽은 적 있음 → 마지막 내용 유지, 처음 실패 시각(`fail_since`)은 그대로 두고 warning, 7일 넘으면 stale.
 */
export function nextSourceState(prev: SourceState, outcome: { ok: true } | { ok: false; errorKey: string }, now: Date): SourceStatePatch {
  const at = now.toISOString();
  if (outcome.ok) return { status: "active", last_ok_at: at, fail_since: null, last_tried_at: at, last_error_key: null };
  const failSince = prev.fail_since ?? at;
  if (!prev.last_ok_at) return { status: "failed", last_ok_at: null, fail_since: failSince, last_tried_at: at, last_error_key: outcome.errorKey };
  return {
    status: failedTooLong(failSince, now) ? "stale" : "warning",
    last_ok_at: prev.last_ok_at,
    fail_since: failSince,
    last_tried_at: at,
    last_error_key: outcome.errorKey,
  };
}

/** 화면 · 판정용 지금 상태 — 앱이 아직 stale 로 못 고쳤어도 7일 넘은 실패는 stale(SQL 과 같은 한 규칙). */
export function effectiveStatus(state: SourceState, now: Date): ReferenceStatus {
  if ((state.status === "warning" || state.status === "active") && failedTooLong(state.fail_since, now)) return "stale";
  return state.status;
}

/** 근거로 쓸 수 있나 — SQL `ai_reference_search` 의 「쓸 수 있는 자료」와 같다. */
export function usableAsEvidence(state: SourceState, now: Date): boolean {
  return (state.status === "active" || state.status === "warning") && !failedTooLong(state.fail_since, now);
}

// ── 매일 다시 읽기 ────────────────────────────────────────────────────────────

/** 회사 시간대 날짜(YYYY-MM-DD). */
export function zonedDate(timezone: string, at: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function zonedMinutes(timezone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? "0");
  return get("hour") * 60 + get("minute");
}

/** 지금 회사 시간이 06:00 이 지났나 + 회사 날짜. */
export function dailyRefreshWindow(timezone: string, now: Date): { open: boolean; runDate: string } {
  return { open: zonedMinutes(timezone, now) >= REFERENCE_RULES.dailyHour * 60, runDate: zonedDate(timezone, now) };
}

export type RefreshableSource = {
  kind: "file" | "link";
  refresh_mode: "daily" | "manual";
  last_tried_at: string | null;
  last_error_key?: string | null;
};

/**
 * 이 자료를 오늘 매일 다시 읽기에서 읽을까 — 링크 · 「매일」 · 오늘(회사 날짜) 06:00 이후 아직 안 읽음, 또는 오늘 읽었지만 일시 실패
 * (가리기 · 임베딩 못 씀 — 같은 날 다시 하기는 실행 줄의 하루 3번 상한이 막는다). 「직접만」 · 파일은 늘 false.
 */
export function dueForDailyRefresh(source: RefreshableSource, timezone: string, now: Date): boolean {
  if (source.kind !== "link" || source.refresh_mode !== "daily") return false;
  const window = dailyRefreshWindow(timezone, now);
  if (!window.open) return false;
  if (!source.last_tried_at) return true;
  if (source.last_error_key && REFERENCE_RETRYABLE_ERRORS.includes(source.last_error_key)) return true;
  const tried = new Date(source.last_tried_at);
  return zonedDate(timezone, tried) !== window.runDate || zonedMinutes(timezone, tried) < REFERENCE_RULES.dailyHour * 60;
}

/** SQL `ai_reference_refresh_due_organizations` 의 같은 날 다시 하기 코드와 같다. `budget_exhausted` 는 자료 줄만(다음 매일 읽기에 다시). `ai_disabled` · `consent_required` = 도는 중 멈춤 · 동의 거둠(다시 켜면 그날 이어서). */
export const REFERENCE_RETRYABLE_ERRORS: readonly string[] = ["mask_unavailable", "embed_unavailable", "stale", "start_failed", "deferred", "ai_disabled", "consent_required"];

export type ReferenceDailyJobRow = {
  attempt: number;
  status: string;
  error_code: string | null;
  finished_at: string | null;
  updated_at: string;
};

/** 오늘 매일 실행을 (다시) 시작할 수 있나 + 시도 번호 — SQL `ai_reference_refresh_due_organizations` 와 같은 판정. */
export function planReferenceDailyAttempt(rows: readonly ReferenceDailyJobRow[], now: Date): { ok: true; attempt: number } | { ok: false } {
  if (rows.length === 0) return { ok: true, attempt: 1 };
  const retryAfter = now.getTime() - REFERENCE_RULES.dailyRetryMinutes * 60_000;
  for (const row of rows) {
    if (row.attempt >= REFERENCE_RULES.dailyMaxAttempts) return { ok: false };
    if (Date.parse(row.finished_at ?? row.updated_at) > retryAfter) return { ok: false };
    const retryable = REFERENCE_RETRYABLE_ERRORS.includes(row.error_code ?? "") || row.status === "queued" || row.status === "running";
    if (!retryable) return { ok: false };
  }
  return { ok: true, attempt: Math.max(...rows.map((row) => row.attempt)) + 1 };
}

// ── 「30일 3번」 ──────────────────────────────────────────────────────────────

export type ReferenceRunEvidence = { id: string; created_at: string; reference_chunk_hashes: readonly string[] };
export type ReferenceUsageCount = { contentHash: string; uses: number; lastUsedAt: string };

/** 실행 기록 → 내용 해시별 사용 횟수(실행 하나에 같은 해시가 여러 번이어도 1번). 창(30일) 밖은 뺀다. */
export function countReferenceUsage(runs: readonly ReferenceRunEvidence[], now: Date, windowDays: number = REFERENCE_RULES.frequentWindowDays): ReferenceUsageCount[] {
  const since = now.getTime() - windowDays * DAY_MS;
  const map = new Map<string, { runs: Set<string>; last: string }>();
  for (const run of runs) {
    if (Date.parse(run.created_at) < since) continue;
    for (const hash of new Set(run.reference_chunk_hashes)) {
      const entry = map.get(hash) ?? { runs: new Set<string>(), last: run.created_at };
      entry.runs.add(run.id);
      if (run.created_at > entry.last) entry.last = run.created_at;
      map.set(hash, entry);
    }
  }
  return [...map.entries()].map(([hash, entry]) => ({ contentHash: hash, uses: entry.runs.size, lastUsedAt: entry.last }));
}

/** 「30일 안에 3번 넘게」 쓰인 구절 — 같은 해시는 하나로(많이 쓰인 순 · 해시 순으로 고정). */
export function frequentReferencePassages(counts: readonly ReferenceUsageCount[], minUsesExclusive: number = REFERENCE_RULES.frequentMinUsesExclusive): ReferenceUsageCount[] {
  const merged = new Map<string, ReferenceUsageCount>();
  for (const count of counts) {
    const prev = merged.get(count.contentHash);
    merged.set(
      count.contentHash,
      prev
        ? { contentHash: count.contentHash, uses: prev.uses + count.uses, lastUsedAt: prev.lastUsedAt > count.lastUsedAt ? prev.lastUsedAt : count.lastUsedAt }
        : count,
    );
  }
  return [...merged.values()]
    .filter((count) => count.uses > minUsesExclusive)
    .sort((a, b) => b.uses - a.uses || a.contentHash.localeCompare(b.contentHash));
}

/** 후보 `source_ref`(마이그레이션 check: `'ref:' || content_hash`). */
export function frequentCandidateRef(hash: string): string {
  return `ref:${hash}`;
}
