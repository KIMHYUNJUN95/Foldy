/**
 * 출근 버튼 잠금 — 화면 쪽 시계 계산(24 「이른 출근 막기」). 순수 모듈.
 *
 * 서버가 준 여는 시각(절대 시각)과 서버 지금 시각만 쓴다. 휴대폰 시계가 틀려도 맞게 「서버 지금 − 기기 지금」 차이로 세고,
 * 시간대는 여기서 다시 계산하지 않는다. 기준 · 늦음 판정은 `attendance-first-start` 것을 그대로 쓴다.
 */
import type { MobileClockInGate } from "@/lib/attendance-first-start-server";
import { clockInOpensAt, lateByMinutes } from "@/lib/attendance-first-start";

export type ClockInGate = MobileClockInGate;

const MINUTE = 60_000;
/** 고리 한 바퀴 = 한 시간. 얼마 안 남아도 호가 사라지지 않게 최소 길이를 둔다. */
const RING_SPAN = 60 * MINUTE;
const RING_MIN = 0.04;

export type ClockInGateView =
  | { phase: "locked"; left: { unit: "second"; seconds: number } | { unit: "minute"; hours: number; minutes: number }; pct: number }
  | { phase: "open"; lateMinutes: number }
  /** 그 근무일이 끝났다 — 이 기준으로는 늦음도 열림도 말하지 않는다. */
  | { phase: "expired" };

/** 서버 시계 − 기기 시계(ms). 응답을 받은 순간의 기기 시각으로 잰다. */
export function gateClockOffset(gate: Pick<ClockInGate, "nowIso">, deviceNow: number): number {
  return Date.parse(gate.nowIso) - deviceNow;
}

/** 서버 시계를 잰 기록 — 어느 응답(`nowIso`)으로 쟀는지와 그때의 차이. */
export type GateClock = { nowIso: string; offset: number };

/**
 * 이 gate 를 받은 시점의 시계. 처음 보는 더 새 응답이면 새로 재고, 이미 본(또는 더 옛) 응답이면 앞서 잰 것을 쓴다 —
 * 복원된 옛 화면의 `nowIso` 는 「지금」이 아니다. 응답이 오는 동안의 시간만큼 늦게 세므로 서버보다 먼저 열리지 않는다.
 */
export function gateClock(gate: Pick<ClockInGate, "nowIso">, known: GateClock | null, deviceNow: number): GateClock {
  if (known && Date.parse(known.nowIso) >= Date.parse(gate.nowIso)) return known;
  return { nowIso: gate.nowIso, offset: gateClockOffset(gate, deviceNow) };
}

/** 화면으로 돌아왔을 때 이보다 오래된 값이면 다시 받는다. */
const RETURN_STALE = 30_000;
/** 잠긴 채 켜 둔 화면이 기준(신청 · 배정 · 설정)을 다시 받는 간격. */
const LOCKED_REFRESH = 3 * MINUTE;

/**
 * 지금 서버에서 다시 받아야 하는가. `sinceTry` = 마지막으로 요청한 뒤 지난 시간(성공 여부는 모른다).
 * 돌아온 때(`returned`)는 여는 시각이나 날짜가 지났으면 바로, 아니면 30초가 지났을 때만.
 */
export function shouldRefreshGate(gate: ClockInGate, serverNow: number, sinceTry: number, returned: boolean): boolean {
  const receivedAt = Date.parse(gate.nowIso);
  // 이미 첫 근무를 했으면 잠기지 않으므로 여는 시각이 없는 것과 같다.
  const opensAt = gate.firstShift ? -Infinity : Date.parse(gate.opensAtIso);
  const dayOver = isGateDayOver(gate, serverNow);
  if (returned && (dayOver || (receivedAt < opensAt && serverNow >= opensAt))) return true;
  if (dayOver) return sinceTry >= MINUTE;
  const idle = Math.min(serverNow - receivedAt, sinceTry);
  return (returned && idle > RETURN_STALE) || (serverNow < opensAt && idle >= LOCKED_REFRESH);
}

/** 남은 분을 시간 · 분으로(60분 미만은 시간 0). */
export function splitMinutes(total: number): { hours: number; minutes: number } {
  return { hours: Math.floor(total / 60), minutes: total % 60 };
}

/** 마지막 1분(59초부터)은 초, 그 앞은 올림한 분. 여는 순간부터 열림. */
export function clockInGateView(gate: ClockInGate, serverNow: number): ClockInGateView {
  if (isGateDayOver(gate, serverNow)) return { phase: "expired" };
  // 그날 첫 근무를 이미 했으면 다시 출근할 때는 막지 않고 늦음도 세지 않는다(서버와 같은 규칙).
  if (gate.firstShift) return { lateMinutes: 0, phase: "open" };
  const remaining = Date.parse(gate.opensAtIso) - serverNow;
  if (remaining > 0) {
    const seconds = Math.ceil(remaining / 1000);
    return {
      left: seconds < 60 ? { seconds, unit: "second" } : { unit: "minute", ...splitMinutes(Math.ceil(seconds / 60)) },
      pct: Math.min(1, Math.max(RING_MIN, remaining / RING_SPAN)),
      phase: "locked",
    };
  }
  const nowMinutes = clockInOpensAt(gate.startMinutes, gate.openMinutes) + Math.floor(-remaining / MINUTE);
  return { lateMinutes: lateByMinutes(nowMinutes, gate.startMinutes, gate.graceMinutes), phase: "open" };
}

/** 그 근무일이 끝났는가 — 끝났으면 기준이 바뀌므로 서버에서 다시 받아야 한다. */
export function isGateDayOver(gate: ClockInGate, serverNow: number): boolean {
  const dayStart = Date.parse(gate.opensAtIso) - clockInOpensAt(gate.startMinutes, gate.openMinutes) * MINUTE;
  return serverNow >= dayStart + 1440 * MINUTE;
}

/** 다음에 화면이 바뀌는 때까지(ms) — 마지막 1분은 1초마다, 나머지는 분이 바뀔 때마다. */
export function nextGateTick(gate: ClockInGate, serverNow: number): number {
  // 날이 끝났으면 화면은 그대로다 — 다시 받아 보는 간격으로만 돈다.
  if (isGateDayOver(gate, serverNow)) return MINUTE;
  const remaining = Date.parse(gate.opensAtIso) - serverNow;
  if (remaining > 0 && remaining <= MINUTE) return remaining % 1000 || 1000;
  // 분 표시가 「1분」에서 초로 넘어가는 59초 지점을 놓치지 않는다.
  if (remaining > MINUTE) return Math.min(remaining % MINUTE || MINUTE, remaining - MINUTE);
  return MINUTE - (-remaining % MINUTE);
}
