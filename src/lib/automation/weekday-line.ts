/**
 * 자동화 목록 · 머리말의 「보내는 요일」 줄 — 요일 묶음을 어떤 모양으로 적을지만 정한다. **순수하다**(글자는 화면이 사전에서 붙인다).
 *
 * 도메인 계약: docs/product/36-automation-control.md 「화면 — 관제실」 왼쪽 목록.
 *
 * - 요일 값은 `automation_jobs.weekdays` 그대로 **1 = 월요일 … 7 = 일요일**(`isoWeekdayOf` · `zonedClock().weekday` 와 같다).
 * - 한 주의 순서는 설정의 요일 칩과 같은 **월 → 일**(`AUTOMATION_WEEK`). 회사별 「한 주의 시작」 설정은 아직 없다 — 생기면 `week` 로 넘긴다.
 * - 「범위」는 그 순서에서 **끊기지 않고 이어진 3일 이상 한 묶음**일 때만. 주 끝을 넘어 이어지는 묶음(토 · 일 · 월)은 범위로 치지 않고
 *   하나씩 적는다 — 「토~월」은 한 주 순서를 거슬러 읽어야 해서 헷갈린다.
 * - 2일 이하 · 띄엄띄엄은 하나씩(`list`), 7일 모두는 「매일」(`daily`), 하나도 없으면 `none`.
 */

/** 한 주의 순서 — 설정 요일 칩(`settings.weekdayShort`)과 같다. */
export const AUTOMATION_WEEK: readonly number[] = [1, 2, 3, 4, 5, 6, 7];

export type WeekdayLine =
  | { kind: "none" }
  | { kind: "daily" }
  /** 이어진 3일 이상 — `from` ~ `to`(둘 다 포함, 요일 값). */
  | { kind: "range"; from: number; to: number }
  /** 하나씩 — 한 주 순서대로. */
  | { kind: "list"; days: number[] };

export function weekdayLineOf(weekdays: readonly number[], week: readonly number[] = AUTOMATION_WEEK): WeekdayLine {
  // 한 주 순서로 다시 세운다 — 중복 · 주에 없는 값(0, 8 …)은 버린다.
  const days = week.filter((day) => weekdays.includes(day));
  if (days.length === 0) return { kind: "none" };
  if (days.length === week.length) return { kind: "daily" };
  const first = week.indexOf(days[0]);
  const last = week.indexOf(days[days.length - 1]);
  if (days.length >= 3 && last - first + 1 === days.length) return { from: days[0], kind: "range", to: days[days.length - 1] };
  return { days, kind: "list" };
}

/**
 * 보내는 요일이 하나라도 있나 — `weekdayLineOf` 와 같은 정리(중복 · 주에 없는 값은 버림)를 거친 뒤의 답이다(`none` 이 아니면 있다).
 */
export function hasSendWeekday(weekdays: readonly number[]): boolean {
  return weekdayLineOf(weekdays).kind !== "none";
}

/**
 * 보내는 요일이 없으면 켤 수 없다(2026-12-24 결정) — 켜져 있어도 어느 날에도 나가지 않아 「켜짐」이 거짓말이 된다.
 * 화면(확인 창 · 저장 줄)과 서버 액션(`setAutomationEnabled` · `saveAutomationJob`)이 **같은 함수**를 쓴다.
 * 자동화는 모두 정해진 시각에 보내는 것이라(`AUTOMATION_JOB_KEYS`) 전부에 해당한다 — 요일이 없는 사건형 알림은 알림 채널이 맡고 여기를 지나지 않는다.
 */
export function canEnableWithWeekdays(weekdays: readonly number[]): { ok: true } | { ok: false; error: "no_weekdays" } {
  return hasSendWeekday(weekdays) ? { ok: true } : { error: "no_weekdays", ok: false };
}
