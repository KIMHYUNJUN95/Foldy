/**
 * 지식베이스 가져오기 화면(묶음 E1) 순수 판정 — 버튼 상태 · 실행 결과 말 · 항목 묶기 · 「지금 가져오기」 결과 토스트.
 * docs/product/51a §10-11 · §10-12. 서버 import 없음(클라이언트 · 테스트 공용).
 */

import type { KbImportErrorKey, KbImportJob, KbImportJobItem, KbImportStatus } from "@/lib/ai/kb-types";

/** 도는 중일 때 상태를 다시 묻는 간격. */
export const KB_IMPORT_POLL_MS = 5_000;

export type KbImportButton =
  /** 동의가 빠졌다 — 버튼 대신 이유. 권한이 없는 사람에게도(누구에게 말할지) 보인다. */
  | { kind: "consent"; staff: boolean }
  /** 버튼 자체를 그리지 않는다 — 관리 권한 없음 · 지원 보기. */
  | { kind: "hidden" }
  | { kind: "ready" }
  | { kind: "running" }
  /** 직전 수동 실행 10분 쿨다운 — `retryAt` 뒤 다시 누를 수 있다. */
  | { kind: "cooldown"; retryAt: string };

export function kbImportButton(status: Pick<KbImportStatus, "canRun" | "running" | "cooldownUntil" | "needsConsent">, now: Date, sending = false): KbImportButton {
  if (status.needsConsent && !sending && !status.running) return { kind: "consent", staff: !status.canRun };
  if (!status.canRun) return { kind: "hidden" };
  if (sending || status.running) return { kind: "running" };
  if (status.cooldownUntil && Date.parse(status.cooldownUntil) > now.getTime()) return { kind: "cooldown", retryAt: status.cooldownUntil };
  return { kind: "ready" };
}

/** 실행 한 번의 말 — 도는 중 · 끝남 · 일부만(못 가져오거나 미룬 항목 있음) · 실패 · 못 함(연결 없음 등). */
export type KbJobTone = "running" | "done" | "partial" | "failed" | "cancelled";

export function kbJobTone(job: Pick<KbImportJob, "status" | "errorCode" | "failed" | "deferred">): KbJobTone {
  if (job.status === "queued" || job.status === "running") return "running";
  if (job.status === "cancelled") return "cancelled";
  if (job.status === "failed") return "failed";
  if (job.errorCode || job.failed > 0 || job.deferred > 0) return "partial";
  return "done";
}

/** 실행 오류 코드 → `knowledgeBase.importJobErrors` 키. 모르는 코드는 `failed`. */
export const KB_IMPORT_JOB_ERROR_KEYS = [
  "no_connection",
  "consent_required",
  "beds24_unavailable",
  "mask_unavailable",
  "stale",
  "date_mismatch",
  "start_failed",
  "failed",
] as const;
export type KbImportJobErrorKey = (typeof KB_IMPORT_JOB_ERROR_KEYS)[number];

export function kbJobErrorKey(code: string | null): KbImportJobErrorKey | null {
  if (!code) return null;
  return (KB_IMPORT_JOB_ERROR_KEYS as readonly string[]).includes(code) ? (code as KbImportJobErrorKey) : "failed";
}

/** 항목 결과 순서 — 사람이 볼 것(가져옴 · 못 가져옴 · 미룸)을 위에, 바뀐 게 없는 것은 아래. */
export const KB_IMPORT_OUTCOME_ORDER: readonly KbImportJobItem["outcome"][] = [
  "imported",
  "failed",
  "deferred",
  "skipped",
  "matches_kb",
  "dismissed_before",
];

export function groupJobItems(items: readonly KbImportJobItem[]): Array<{ outcome: KbImportJobItem["outcome"]; items: KbImportJobItem[] }> {
  return KB_IMPORT_OUTCOME_ORDER.map((outcome) => ({ outcome, items: items.filter((i) => i.outcome === outcome) })).filter(
    (group) => group.items.length > 0,
  );
}

/** 사전에 있는 이유 · 다른 방법 키만 쓴다 — 모르는 키는 그리지 않는다(문구 없는 키가 그대로 보이지 않게). */
export function knownKey<T extends string>(key: string | null, dict: Readonly<Record<T, string>>): T | null {
  return key && Object.prototype.hasOwnProperty.call(dict, key) ? (key as T) : null;
}

/** 실행 결과 → 토스트 말 고르기. 문구는 화면이 사전에서. */
export type KbRunToast =
  | { kind: "created"; n: number }
  | { kind: "nothing_new" }
  | { kind: "needs_consent" }
  | { kind: "job_error"; key: KbImportJobErrorKey }
  | { kind: "import_error"; key: "cooldown" | "busy" | "no_connection" | "ai_disabled" }
  | { kind: "error"; key: Exclude<KbImportErrorKey, "cooldown" | "busy" | "no_connection" | "ai_disabled"> };

/** 「지금 가져오기」가 시작하지 못함(거부 · 쿨다운 등). `needsConsent` = 회사 AI 가 꺼진 게 아니라 동의가 빠짐. */
export function kbRunErrorToast(error: KbImportErrorKey, needsConsent = false): KbRunToast {
  if (needsConsent) return { kind: "needs_consent" };
  if (error === "cooldown" || error === "busy" || error === "no_connection" || error === "ai_disabled") return { kind: "import_error", key: error };
  return { kind: "error", key: error };
}

/** 끝난 실행 하나 → 토스트. 만든 후보가 있으면 일부 오류여도 「n개 만듦」이 먼저. */
export function kbJobDoneToast(job: Pick<KbImportJob, "created" | "errorCode">): KbRunToast {
  const errorKey = kbJobErrorKey(job.errorCode);
  if (errorKey && job.created === 0) return { kind: "job_error", key: errorKey };
  if (job.created > 0) return { kind: "created", n: job.created };
  return { kind: "nothing_new" };
}

/** 실행이 끝났나(도는 중 · 대기 아님). */
export function kbJobFinished(job: Pick<KbImportJob, "status">): boolean {
  return job.status !== "queued" && job.status !== "running";
}

/**
 * 지켜보던 실행의 다음 걸음. 끝난 실행을 봤으면 그 결과(`done`). 아직 안 끝났어도 서버가 「도는 중 아님」이면
 * (`after()` 가 죽어 줄이 running 으로 남음 — 서버는 15분 뒤 running:false) 지켜보기를 멈추고 성공 토스트 없이 기록 확인 안내(`stopped`).
 */
export type KbWatchStep = { kind: "wait" } | { kind: "done"; toast: KbRunToast } | { kind: "stopped" };

export function kbWatchStep(
  watchedId: string,
  statusRunning: boolean,
  jobs: readonly Pick<KbImportJob, "id" | "status" | "created" | "errorCode">[],
): KbWatchStep {
  const job = jobs.find((x) => x.id === watchedId);
  if (job && kbJobFinished(job)) return { kind: "done", toast: kbJobDoneToast(job) };
  return statusRunning ? { kind: "wait" } : { kind: "stopped" };
}

/** 성공 햅틱은 서버가 실행을 끝냈다고 확인했을 때만(새 후보 0개 포함, 실패 · 오류 코드 제외). */
export function kbRunSucceeded(toast: KbRunToast): boolean {
  return toast.kind === "created" || toast.kind === "nothing_new";
}

/** 회사 시간대로 그리기 — 시간대가 없거나 잘못된 이름이면 「—」(화면이 멈추지 않게). */
function formatInZone(ms: number, localeTag: string, timeZone: string | null, options: Intl.DateTimeFormatOptions): string {
  if (!timeZone) return "—";
  try {
    return new Intl.DateTimeFormat(localeTag, { timeZone, ...options }).format(ms);
  } catch {
    return "—";
  }
}

/** 시각 — 회사 시간대 벽시계로(UTC 글자 자르기 없음). */
export function kbImportTime(iso: string | null, localeTag: string, timeZone: string | null, withDate = true): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "—";
  return formatInZone(ms, localeTag, timeZone, {
    ...(withDate ? { month: "numeric", day: "numeric" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

/** 날짜만(월/일) — 회사 시간대 기준. */
export function kbImportDay(iso: string | null, localeTag: string, timeZone: string | null): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "—";
  return formatInZone(ms, localeTag, timeZone, { month: "numeric", day: "numeric" });
}

/** 회사 날짜(`YYYY-MM-DD`) → 월/일. 이미 회사 날짜라 시간대를 다시 바꾸지 않는다. */
export function kbRunDateLabel(runDate: string | null, localeTag: string): string {
  const m = runDate ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(runDate) : null;
  if (!m) return "—";
  return new Intl.DateTimeFormat(localeTag, { timeZone: "UTC", month: "numeric", day: "numeric" }).format(
    Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])),
  );
}

/** 실행 기록 「시작」 칸 — 시작 못 한 실행(또는 시간대 없음)은 그날 회사 날짜. */
export function kbJobStartLabel(job: Pick<KbImportJob, "startedAt" | "runDate">, localeTag: string, timeZone: string | null): string {
  const time = kbImportTime(job.startedAt, localeTag, timeZone);
  return time !== "—" ? time : kbRunDateLabel(job.runDate, localeTag);
}
