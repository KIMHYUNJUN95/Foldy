// 「이른 출근 막기」의 화면 쪽 시계 — 웹(src/components/attendance/clock-in-gate.ts · src/lib/attendance-first-start.ts)과 같은 계산.
// 앱 번들은 계약 말고 저장소의 다른 코드를 싣지 않아 따로 둔다. `__tests__/gate.test.ts` 가 웹 함수와 견준다.
// 서버가 준 절대 시각과 서버의 지금만 쓴다 — 시간대는 여기서 계산하지 않는다. 막는 것은 서버다.
import type { AttendanceGate } from './parse';

const MINUTE = 60_000;
/** 고리 한 바퀴 = 한 시간. 얼마 안 남아도 호가 사라지지 않게 최소 길이를 둔다. */
const RING_SPAN = 60 * MINUTE;
const RING_MIN = 0.04;
/** 잠긴 채 켜 둔 화면이 다시 받는 간격. */
const LOCKED_REFRESH = 3 * MINUTE;

export type GateView =
  | { phase: 'locked'; left: { unit: 'second'; seconds: number } | { unit: 'minute'; hours: number; minutes: number }; pct: number }
  | { phase: 'open'; lateMinutes: number }
  /** 그 근무일이 끝났다 — 이 기준으로는 늦음도 열림도 말하지 않는다. */
  | { phase: 'expired' };

const opensAtMinutes = (gate: AttendanceGate) => Math.max(0, gate.startMinutes - gate.openMinutes);

export function isGateDayOver(gate: AttendanceGate, now: number): boolean {
  const dayStart = Date.parse(gate.opensAtIso) - opensAtMinutes(gate) * MINUTE;
  return now >= dayStart + 1440 * MINUTE;
}

/** 마지막 1분(59초부터)은 초, 그 앞은 올림한 분. */
export function gateView(gate: AttendanceGate, now: number): GateView {
  if (isGateDayOver(gate, now)) return { phase: 'expired' };
  // 그날 첫 근무를 이미 했으면 다시 출근할 때는 막지 않고 늦음도 세지 않는다(서버와 같은 규칙).
  if (gate.firstShift) return { phase: 'open', lateMinutes: 0 };
  const remaining = Date.parse(gate.opensAtIso) - now;
  if (remaining > 0) {
    const seconds = Math.ceil(remaining / 1000);
    const minutes = Math.ceil(seconds / 60);
    return {
      phase: 'locked',
      left: seconds < 60 ? { unit: 'second', seconds } : { unit: 'minute', hours: Math.floor(minutes / 60), minutes: minutes % 60 },
      pct: Math.min(1, Math.max(RING_MIN, remaining / RING_SPAN)),
    };
  }
  const late = opensAtMinutes(gate) + Math.floor(-remaining / MINUTE) - gate.startMinutes;
  return { phase: 'open', lateMinutes: late >= 1 && late > gate.graceMinutes ? late : 0 };
}

/** 다음에 화면이 바뀌는 때까지(ms) — 마지막 1분은 1초마다, 나머지는 분이 바뀔 때마다. */
export function nextGateTick(gate: AttendanceGate, now: number): number {
  if (isGateDayOver(gate, now)) return MINUTE;
  const remaining = Date.parse(gate.opensAtIso) - now;
  if (remaining > 0 && remaining <= MINUTE) return remaining % 1000 || 1000;
  if (remaining > MINUTE) return Math.min(remaining % MINUTE || MINUTE, remaining - MINUTE);
  return MINUTE - (-remaining % MINUTE);
}

/**
 * 켜 둔 화면이 기준을 다시 받아야 하는가 — 잠긴 채 3분마다, 날이 바뀌었으면 1분마다. `sinceTry` = 마지막으로 요청한 뒤 지난 시간.
 * (돌아왔을 때는 스토어가 늘 다시 읽으므로 웹의 `returned` 규칙은 필요 없다.)
 */
export function gateNeedsRead(gate: AttendanceGate, now: number, sinceTry: number): boolean {
  if (isGateDayOver(gate, now)) return sinceTry >= MINUTE;
  const idle = Math.min(now - Date.parse(gate.nowIso), sinceTry);
  return !gate.firstShift && now < Date.parse(gate.opensAtIso) && idle >= LOCKED_REFRESH;
}
