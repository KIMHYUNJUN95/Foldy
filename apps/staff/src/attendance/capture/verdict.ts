// 찍기의 기준(`basis`)과, 답을 못 받았을 때 다시 읽은 상태로 내리는 판정. 순수 함수 — 표는 docs/planning/23a §7-24.
import type { AppAttendancePunchRequest } from '../../core/contract';
import type { AttendanceData, DonePunch, RefusedPunch } from '../parse';

export type PunchMode = AppAttendancePunchRequest['mode'];

/** `undefined` = 아직 모른다(다시 읽어야 보낼 수 있다). 퇴근의 null = 닫을 근무가 없다. */
export type Basis = string | null | undefined;

export function basisOf(mode: PunchMode, data: Pick<AttendanceData, 'clock' | 'lastSessionId'> | null): Basis {
  if (!data) return undefined;
  if (mode === 'out') return data.clock.status === 'ok' ? data.clock.data.sessionId : data.clock.status === 'empty' ? null : undefined;
  return data.lastSessionId.status === 'ok' ? data.lastSessionId.data : data.lastSessionId.status === 'empty' ? null : undefined;
}

/** 서버 시각을 짐작한 값의 오차. 이보다 앞선 기록은 이번에 보낸 것이 아니다. */
export const PUNCH_SKEW_MS = 5_000;

export type PunchVerdict =
  /** 이번에 보낸 출근이 기록됐다 — 시각 · 장소는 서버가 준 것. */
  | { kind: 'done'; punch: DonePunch }
  /** 그 근무가 정상으로 퇴근돼 있다 — 시각은 서버가 준 글자. 누가 찍었는지는 모른다. */
  | { kind: 'closed'; timeLabel: string }
  /** 퇴근을 안 찍은 채 날짜가 넘어갔다. */
  | { kind: 'lapsed'; id: string; dateLabel: string }
  /** 관리자가 그 근무를 무효로 했다. */
  | { kind: 'voided' }
  | { kind: 'not_recorded' }
  /** 다른 기기 · 관리자가 근무를 바꿨다 — 내가 찍은 것으로 보이지 않는다. */
  | { kind: 'changed' }
  | { kind: 'unsure' };

export function punchVerdict(sent: { mode: PunchMode; basis: string | null; sentAt: number }, data: AttendanceData | null): PunchVerdict {
  if (!data || data.clock.status === 'error') return { kind: 'unsure' };
  const { clock, lastSessionId, lastSession, abandoned } = data;
  if (clock.status === 'ok') {
    const same = clock.data.sessionId === sent.basis;
    if (sent.mode === 'out') {
      // 열려 있다고 읽었는데 상태는 끝났다 — 읽는 사이 퇴근이 저장됐다. 한 번 더 봐야 안다.
      const ended = lastSession.status === 'ok' && lastSession.data.sessionId === sent.basis && lastSession.data.state !== 'open';
      return { kind: !same ? 'changed' : ended ? 'unsure' : 'not_recorded' };
    }
    const { clockInAt, clockInTimeLabel, siteName } = clock.data;
    if (same || !clockInAt || !clockInTimeLabel || Date.parse(clockInAt) < sent.sentAt - PUNCH_SKEW_MS) return { kind: 'changed' };
    return { kind: 'done', punch: { mode: 'in', at: clockInAt, timeLabel: clockInTimeLabel, siteName: siteName === '—' ? null : siteName, firstEver: false, dateLabel: data.todayLabel } };
  }
  if (lastSessionId.status === 'error') return { kind: 'unsure' };
  const last = lastSession.status === 'ok' && lastSessionId.status === 'ok' && lastSession.data.sessionId === lastSessionId.data ? lastSession.data : null;
  if ((lastSessionId.status === 'ok' ? lastSessionId.data : null) !== sent.basis) {
    // 열린 근무는 없다고 읽었는데 마지막 근무가 열려 있다 — 읽는 사이 출근이 들어왔다. 한 번 더 봐야 안다.
    return { kind: last?.state === 'open' ? 'unsure' : 'changed' };
  }
  if (sent.mode === 'in') return { kind: 'not_recorded' };
  // 열린 근무가 없다는 것만으로는 퇴근한 것이 아니다 — 무효 · 퇴근 미기록일 수 있다.
  switch (last?.state) {
    case 'completed':
      return last.clockOutTimeLabel ? { kind: 'closed', timeLabel: last.clockOutTimeLabel } : { kind: 'unsure' };
    case 'abandoned':
      return { kind: 'lapsed', id: last.sessionId, dateLabel: last.dateLabel };
    case 'invalid':
      return { kind: 'voided' };
    case 'reopened':
      return { kind: 'changed' };
    default:
      // 상태를 안 주는 옛 서버 — 퇴근 미기록 목록에 있으면 퇴근한 것이 아닌 것까지는 안다.
      return { kind: abandoned.status === 'ok' && abandoned.data.some(({ sessionId }) => sessionId === sent.basis) ? 'changed' : 'unsure' };
  }
}

/** 찍기 한 번의 결과. `dropped` = 그 사이 화면 · 회사 · 세션이 떠났다 — 아무것도 그리지 않는다. */
export type PunchOutcome =
  | { kind: 'done'; punch: DonePunch }
  | { kind: 'refused'; refusal: RefusedPunch }
  | { kind: 'not_recorded'; why: 'network' | 'generic' }
  | { kind: 'closed'; timeLabel: string }
  | { kind: 'lapsed'; id: string; dateLabel: string }
  | { kind: 'voided' }
  | { kind: 'changed' }
  | { kind: 'unsure' }
  | { kind: 'dropped' };
