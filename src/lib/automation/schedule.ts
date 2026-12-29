/**
 * 자동화 시각 계산 — 「지금 보내야 하나」 · 「다음에 언제 다시 보나」. **순수하다.**
 *
 * 도메인 계약: docs/product/36-automation-control.md 「발송 시각 — 대시보드에서 설정」
 *
 * 시각은 전부 **회사 시간대**(`organizations.timezone`) 기준이다 — 호출부가 `timeZone` 을 넘긴다(여기에 기본 시간대는 없다).
 * 저쪽은 `onSchedule("30 6 * * *")` 를 코드에 박고 06:50 · 07:50 · 08:50 재시도 스케줄을 따로 뒀다. 여기서는 1분 틱 하나가
 * 「발송 시각 ≤ 지금 ≤ 재시도 마감」이고 오늘 아직 끝내지 않았으면 보낸다. 바꾼 시각은 다음 틱부터 적용되고, 오늘 이미 끝냈으면 내일부터다.
 *
 * 일광절약(2026-12-22 ⓐ): 발송 시각이 그날 없으면(시작일 02:30) 그 뒤 처음 오는 시각(03:00)에, 두 번 오면(끝나는 날 01:30)
 * 앞의 것에 보낸다 — 「날짜 + HH:MM → 순간」은 `zonedInstant` 한 곳이고, 창 · 놓침 · 마감 판정은 모두 그 **순간**끼리 견준다
 * (벽시계 분으로 견주면 전환일에 창이 사라지거나 두 번 열린다).
 */

import { ymdShift } from "@/lib/tokyo-date";
import { zonedClock, zonedInstant } from "@/lib/zoned-date";

export function hhmmToMinutes(value: string): number {
  const [h, m] = value.split(":").map(Number);
  return h * 60 + m;
}

export function isoWeekdayOf(date: string): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

export type ScheduleInput = {
  enabled: boolean;
  sendTime: string;
  retryUntil: string;
  weekdays: number[];
  /** 오늘 정시 발송을 끝낸 날짜 — 회사 시간대 달력(보냈거나 마감까지 못 보냄). */
  lastDoneOn: string | null;
  /** 회사 시간대(IANA) — `organizations.timezone`. */
  timeZone: string;
};

/**
 * 그 날짜의 발송 창 — **순간**으로 `[opens, closes)`. 발송 시각의 순간부터 재시도 마감 분이 끝날 때까지.
 *
 * 벽시계 분으로 견주지 않는다(일광절약 전환일에 어긋난다): 없는 시각은 그 뒤 처음 오는 순간, 두 번 오는 시각은 앞의 것(`zonedInstant`).
 * 그래서 창이 통째로 없는 시각 안이면(02:10~02:40) 03:00 한 분이 창이고, 끝나는 날 두 번째 01:30 은 첫 번째 창(01:30~01:40)의 뒤다.
 */
function sendWindowOf(job: Pick<ScheduleInput, "sendTime" | "retryUntil" | "timeZone">, date: string): { opens: number; closes: number } {
  return {
    closes: zonedInstant(date, job.retryUntil, job.timeZone).getTime() + 60_000,
    opens: zonedInstant(date, job.sendTime, job.timeZone).getTime(),
  };
}

/**
 * 지금이 그 날짜의 「HH:MM」 **순간**보다 앞인가 — `sendWindowOf` · `isPastRetryDeadline` 과 같은 `zonedInstant` 순간 비교.
 *
 * 벽시계 분(`clock.minutes < hhmmToMinutes(...)`)으로 견주지 않는다: 일광절약이 끝나는 날은 같은 시각이 두 번 와서, 앞의 마감이 지난 뒤에도
 * 시계가 되돌아간 한 시간 동안 「마감 전」으로 읽힌다. 없는 시각은 그 뒤 처음 오는 순간, 두 번 오는 시각은 앞의 것(`zonedInstant`).
 */
export function isBeforeWallTime(now: Date, date: string, hhmm: string, timeZone: string): boolean {
  return now.getTime() < zonedInstant(date, hhmm, timeZone).getTime();
}

/** 오늘의 발송 창에서 지금이 어디인가 — 창의 시작 · 끝 순간 기준. */
function sendWindowState(job: Pick<ScheduleInput, "sendTime" | "retryUntil" | "timeZone">, clock: { date: string }, now: Date): "before" | "in" | "after" {
  const { opens, closes } = sendWindowOf(job, clock.date);
  const at = now.getTime();
  if (at < opens) return "before";
  return at < closes ? "in" : "after";
}

/** 지금 정시 발송(또는 재시도)을 해야 하나. */
export function isScheduledSendDue(job: ScheduleInput, now: Date): boolean {
  if (!job.enabled) return false;
  const clock = zonedClock(now, job.timeZone);
  if (!job.weekdays.includes(clock.weekday)) return false;
  if (job.lastDoneOn === clock.date) return false;
  return sendWindowState(job, clock, now) === "in";
}

/**
 * 틱의 정시 분기 — 발송 창 안이고 **다음에 깰 시각(`nextWakeAt`)이 지났을 때만**(2026-12-03 점검 4a).
 * 실패 · 데이터 대기 뒤 「5분 뒤 다시」로 미뤄 둔 것을 매 분 다시 보내지 않게.
 */
export function isScheduledSendDueNow(job: ScheduleInput & { nextWakeAt: string | null }, now: Date): boolean {
  return isScheduledSendDue(job, now) && (!job.nextWakeAt || Date.parse(job.nextWakeAt) <= now.getTime());
}

/**
 * 마지막 재시도 창을 놓친 날(2026-12-03 점검 5) — 오늘이 보내는 요일 · 오늘 못 끝냄 · 창(발송 시각~재시도 마감)이 지남 ·
 * **깨기로 한 시각이 오늘 창 안**(틱이 바빠 그 분들을 놓침). 시각을 바꿔 다음 깨는 시각이 창 밖으로 옮겨진 경우는 아니다.
 */
export function missedSendWindow(job: ScheduleInput & { nextWakeAt: string | null }, now: Date): boolean {
  if (!job.enabled || !job.nextWakeAt) return false;
  const clock = zonedClock(now, job.timeZone);
  if (!job.weekdays.includes(clock.weekday) || job.lastDoneOn === clock.date) return false;
  const { opens, closes } = sendWindowOf(job, clock.date);
  if (now.getTime() < closes) return false;
  const wake = Date.parse(job.nextWakeAt);
  return wake >= opens && wake < closes;
}

/** 오늘 이후로 처음 오는 「요일이 맞는 날의 발송 시각」. 없으면 null(요일을 하나도 안 골랐다). */
export function nextScheduledSend(job: ScheduleInput, now: Date): Date | null {
  if (!job.enabled || job.weekdays.length === 0) return null;
  const clock = zonedClock(now, job.timeZone);
  for (let offset = 0; offset <= 7; offset += 1) {
    const date = ymdShift(clock.date, offset);
    if (!job.weekdays.includes(isoWeekdayOf(date))) continue;
    if (offset === 0) {
      if (job.lastDoneOn === date) continue;
      const state = sendWindowState(job, clock, now);
      if (state === "after") continue;
      // 창 안이면 지금, 창 전이면 발송 시각.
      return state === "in" ? now : zonedInstant(date, job.sendTime, job.timeZone);
    }
    return zonedInstant(date, job.sendTime, job.timeZone);
  }
  return null;
}

export const RETRY_AFTER_MS = 5 * 60 * 1000;
/** 변동 재전송 · 정정본 확인 간격 기본값 — 설정 「확인 간격(분)」(`settings.resend.debounceMinutes`)이 있으면 그것. */
export const RECHECK_EVERY_MS = 10 * 60 * 1000;

/**
 * 틱이 이 자동화를 다시 볼 시각.
 *
 * - 정시 발송이 남았으면 그 시각(실패 직후면 5분 뒤 — 매 분 두드리지 않는다).
 * - 오늘 보냈고 「변동 재전송 / 정정본」 확인 창(`recheckUntil`) 안이면 「확인 간격」마다(기본 10분). 마감은 **순간**으로 견준다(`isBeforeWallTime`).
 * - 둘 중 이른 것.
 */
export function computeNextWake(
  job: ScheduleInput & { recheckUntil: string | null; recheckEveryMinutes?: number },
  now: Date,
  options: { retryAfterFailure?: boolean } = {},
): Date | null {
  if (!job.enabled) return null;
  const clock = zonedClock(now, job.timeZone);
  const candidates: Date[] = [];

  const scheduled = nextScheduledSend(job, now);
  if (scheduled) {
    if (options.retryAfterFailure && scheduled.getTime() <= now.getTime()) {
      candidates.push(new Date(now.getTime() + RETRY_AFTER_MS));
    } else {
      candidates.push(scheduled);
    }
  }

  if (job.recheckUntil && job.lastDoneOn === clock.date && isBeforeWallTime(now, clock.date, job.recheckUntil, job.timeZone)) {
    const every = job.recheckEveryMinutes && job.recheckEveryMinutes > 0 ? job.recheckEveryMinutes * 60_000 : RECHECK_EVERY_MS;
    candidates.push(new Date(now.getTime() + every));
  }

  if (candidates.length === 0) return null;
  return candidates.reduce((earliest, item) => (item.getTime() < earliest.getTime() ? item : earliest));
}

/**
 * 저장된 「다음에 깰 시각」(`next_wake_at`)이 **지금 회사 시간대로 다시 계산한 값**과 어긋났나 — 어긋났으면 고쳐 쓸 값을 준다.
 *
 * 회사 시간대를 바꾸면 저장된 순간은 옛 시간대의 발송 시각이다. 바꾸는 쪽에는 훅을 두지 않고, 틱이 매번 이것으로 맞춘다.
 * 다음은 건드리지 않는다(`null`):
 * - 저장된 값이 없거나 이미 지났다 — 틱의 보통 흐름이 처리한다.
 * - 곧(재시도 5분 · 확인 간격 안에) 깬다 — 재시도 중이거나 보낸 뒤 확인 중인 날의 짧은 미룸이다. 깨면서 새 시간대로 다시 계산된다.
 * - 정시 발송 예정(`lastDoneOn` 을 함께 본다 — 오늘 끝냈으면 다음 날)과 같다.
 *
 * `lastDoneOn` 은 고치지 않는다 — 「달력 날짜 D 의 정시 발송을 끝냈다」는 이름표라, 시간대가 바뀌어도 같은 날짜는 한 번만 나간다.
 */
export function staleNextWake(
  job: ScheduleInput & { nextWakeAt: string | null; recheckUntil: string | null; recheckEveryMinutes?: number },
  now: Date,
): { nextWakeAt: Date | null } | null {
  if (!job.enabled || !job.nextWakeAt) return null;
  const stored = Date.parse(job.nextWakeAt);
  const at = now.getTime();
  if (!Number.isFinite(stored) || stored <= at) return null;
  const every = job.recheckEveryMinutes && job.recheckEveryMinutes > 0 ? job.recheckEveryMinutes * 60_000 : RECHECK_EVERY_MS;
  if (stored <= at + Math.max(RETRY_AFTER_MS, every)) return null;
  const scheduled = nextScheduledSend(job, now);
  if (scheduled && scheduled.getTime() === stored) return null;
  return { nextWakeAt: computeNextWake(job, now) };
}

/** 정시 발송을 마감까지 못 했나(이번 시도가 마지막이었나). */
export function isPastRetryDeadline(job: Pick<ScheduleInput, "retryUntil" | "timeZone">, now: Date): boolean {
  // 「5분 뒤 다시」가 마감 순간을 넘기나 — 순간으로 견준다(마감이 없는 시각이면 그 뒤 처음 오는 순간). 지금은 분 단위로 내려 본다.
  const minute = Math.floor(now.getTime() / 60_000) * 60_000;
  const deadline = zonedInstant(zonedClock(now, job.timeZone).date, job.retryUntil, job.timeZone).getTime();
  return minute + RETRY_AFTER_MS > deadline;
}
