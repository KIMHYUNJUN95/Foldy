// 근태 응답 읽기 — 구역마다 따로 본다. 모양이 틀린 구역 · 모르는 `status` 는 `error` 다(「없음」으로 바꾸지 않는다 — 계약의 약속).
import {
  ATTENDANCE_BREAK_REASONS,
  ATTENDANCE_PUNCH_REASONS,
  ATTENDANCE_SESSION_STATES,
  type AppAttendanceBreakReason,
  type AppAttendanceClock,
  type AppAttendanceGate,
  type AppAttendanceLastSession,
  type AppAttendancePunchReason,
  type AppAttendanceStartSource,
  type AppAttendanceSuccess,
} from '../core/contract';
import { all, isCount, record, section, text, timeOrNull } from '../home/parse';

/** 화면이 쓰는 근태 자료. 기준 시각의 출처는 모르는 값이면 null — 출처를 적지 않는다. */
export type AttendanceGate = Omit<AppAttendanceGate, 'source' | 'firstShift'> & { source: AppAttendanceStartSource | null; firstShift: boolean };
export type AttendanceData = Omit<AppAttendanceSuccess, 'ok' | 'gate' | 'lastSession'> & {
  /** 옛 서버의 답에는 없다 — 그때는 `error`(모름). */
  lastSession: { status: 'ok'; data: AppAttendanceLastSession } | { status: 'empty' } | { status: 'error' };
  gate: { status: 'ok'; data: AttendanceGate } | { status: 'empty' } | { status: 'error' } };

const SOURCES = new Set<string>(['application', 'assignment', 'work_conditions', 'default'] satisfies AppAttendanceStartSource[]);

function clockOf(value: unknown): AppAttendanceClock | null {
  const source = record(value);
  const { state, closedBreakSeconds, breakCount } = source ?? {};
  if (!source || (state !== 'working' && state !== 'on_break') || !text(source.sessionId)) return null;
  if (!isCount(breakCount) || typeof closedBreakSeconds !== 'number' || !Number.isFinite(closedBreakSeconds) || closedBreakSeconds < 0) return null;
  const openBreakStartedAt = timeOrNull(source.openBreakStartedAt);
  // 휴게 중인데 시작을 모르면 휴게를 뺀 근무 시간이 틀린다.
  if ((state === 'on_break') !== (openBreakStartedAt !== null)) return null;
  return {
    state,
    sessionId: text(source.sessionId),
    clockInAt: timeOrNull(source.clockInAt),
    clockInTimeLabel: text(source.clockInTimeLabel),
    siteName: text(source.siteName) || '—',
    openBreakStartedAt,
    openBreakTimeLabel: text(source.openBreakTimeLabel) || null,
    closedBreakSeconds,
    breakCount,
  };
}

function lastSessionOf(value: unknown): AppAttendanceLastSession | null {
  const source = record(value);
  const state = ATTENDANCE_SESSION_STATES.find((known) => known === source?.state);
  if (!source || !state || !text(source.sessionId) || !text(source.dateLabel)) return null;
  return {
    sessionId: text(source.sessionId),
    state,
    dateLabel: text(source.dateLabel),
    clockOutAt: timeOrNull(source.clockOutAt),
    clockOutTimeLabel: text(source.clockOutTimeLabel) || null,
  };
}

function gateOf(value: unknown): AttendanceGate | null {
  const source = record(value);
  if (!source || !timeOrNull(source.nowIso) || !timeOrNull(source.opensAtIso) || !text(source.opensAtLabel) || !text(source.startLabel)) return null;
  const { startMinutes, openMinutes, graceMinutes } = source;
  if (!isCount(startMinutes) || !isCount(openMinutes) || !isCount(graceMinutes)) return null;
  return {
    date: text(source.date),
    nowIso: text(source.nowIso),
    opensAtIso: text(source.opensAtIso),
    opensAtLabel: text(source.opensAtLabel),
    startMinutes,
    startLabel: text(source.startLabel),
    source: SOURCES.has(text(source.source)) ? (source.source as AppAttendanceStartSource) : null,
    openMinutes,
    graceMinutes,
    firstShift: source.firstShift !== null && source.firstShift !== undefined,
  };
}

function idCardOf(value: unknown): { kind: 'expired' } | { kind: 'expiring'; days: number } | null {
  const source = record(value);
  if (source?.kind === 'expired') return { kind: 'expired' };
  return source?.kind === 'expiring' && isCount(source.days) ? { kind: 'expiring', days: source.days } : null;
}

/** 근태 응답이 아니면 null. */
export function parseAttendance(value: unknown): AttendanceData | null {
  const root = record(value);
  if (!root || !timeOrNull(root.serverNow) || !text(root.today) || !text(root.todayLabel)) return null;
  return {
    serverNow: text(root.serverNow),
    today: text(root.today),
    todayLabel: text(root.todayLabel),
    clock: section(root.clock, clockOf),
    lastSessionId: section(root.lastSessionId, (id) => text(id) || null),
    lastSession: section(root.lastSession, lastSessionOf),
    gate: section(root.gate, gateOf),
    reminder: section(root.reminder, (item) => {
      const source = record(item);
      return source && text(source.sessionId) && text(source.timeLabel) ? { sessionId: text(source.sessionId), timeLabel: text(source.timeLabel) } : null;
    }),
    abandoned: section(root.abandoned, (rows) =>
      all(rows, (row) => (text(row.sessionId) && text(row.operatingDate) ? { sessionId: text(row.sessionId), operatingDate: text(row.operatingDate) } : null)),
    ),
    weekly: section(root.weekly, (item) => {
      const source = record(item);
      return source && (source.status === 'over' || source.status === 'near') && isCount(source.minutes) ? { status: source.status, minutes: source.minutes } : null;
    }),
    idCard: section(root.idCard, idCardOf),
    month: section(root.month, (item) => {
      const source = record(item);
      return source ? { hours: text(source.hours) || null, pay: text(source.pay) || null } : null;
    }),
  };
}

/** 쓰기의 답. `unknown` = 모르는 `kind` · 읽을 수 없는 답 — 저장됐는지 다시 읽어 확인한다. */
export type BreakAnswer = { kind: 'done' } | { kind: 'refused'; reason: AppAttendanceBreakReason | null } | { kind: 'unknown' };

export function parseBreakAnswer(value: unknown): BreakAnswer {
  const answer = record(record(value)?.break);
  if (answer?.kind === 'recorded' || answer?.kind === 'already_recorded') return { kind: 'done' };
  if (answer?.kind !== 'refused') return { kind: 'unknown' };
  return { kind: 'refused', reason: ATTENDANCE_BREAK_REASONS.find((reason) => reason === answer.reason) ?? null };
}

export function parseReminderAnswer(value: unknown): 'done' | 'no_session' | 'failed' | 'unknown' {
  const answer = record(record(value)?.reminder);
  if (answer?.kind === 'recorded') return 'done';
  if (answer?.kind !== 'refused') return 'unknown';
  return answer.reason === 'no_session' ? 'no_session' : 'failed';
}

export type DonePunch = { mode: 'in' | 'out'; at: string; timeLabel: string; siteName: string | null; firstEver: boolean; dateLabel: string | null };
export type RefusedPunch = {
  reason: Exclude<AppAttendancePunchReason, 'error' | 'state_changed'>;
  siteName: string | null;
  distanceMeters: number | null;
  radiusMeters: number | null;
  stale: { id: string; dateLabel: string } | null;
  early: { startLabel: string; opensAtLabel: string; minutesLeft: number } | null;
};
/** `unknown` = 모르는 답 · 모르는 까닭 · `error` — 저장된 뒤에 난 것일 수 있어 다시 읽어 확인한다. */
export type PunchAnswer = { kind: 'done'; punch: DonePunch } | { kind: 'refused'; refusal: RefusedPunch } | { kind: 'state_changed' } | { kind: 'unknown' };

/** 보낸 방향(`mode`)과 다른 답은 성공으로 보지 않는다. */
export function parsePunchAnswer(value: unknown, mode: 'in' | 'out'): PunchAnswer {
  const answer = record(record(value)?.punch);
  if (answer?.kind === 'recorded' || answer?.kind === 'already_recorded') {
    const at = timeOrNull(answer.at);
    if (answer.mode !== mode || !at || !text(answer.timeLabel)) return { kind: 'unknown' };
    const firstEver = answer.kind === 'recorded' && mode === 'in' && answer.firstEver === true;
    return { kind: 'done', punch: { mode, at, timeLabel: text(answer.timeLabel), siteName: text(answer.siteName) || null, firstEver, dateLabel: text(answer.dateLabel) || null } };
  }
  const reason = answer?.kind === 'refused' ? ATTENDANCE_PUNCH_REASONS.find((known) => known === answer.reason) : undefined;
  if (!answer || !reason || reason === 'error') return { kind: 'unknown' };
  if (reason === 'state_changed') return { kind: 'state_changed' };
  const stale = record(answer.staleSession);
  const early = record(answer.tooEarly);
  return {
    kind: 'refused',
    refusal: {
      reason,
      siteName: text(answer.siteName) || null,
      distanceMeters: isCount(answer.distanceMeters) ? answer.distanceMeters : null,
      radiusMeters: isCount(answer.radiusMeters) ? answer.radiusMeters : null,
      stale: stale && text(stale.id) && text(stale.dateLabel) ? { id: text(stale.id), dateLabel: text(stale.dateLabel) } : null,
      early:
        early && text(early.startLabel) && text(early.opensAtLabel) && isCount(early.minutesLeft)
          ? { startLabel: text(early.startLabel), opensAtLabel: text(early.opensAtLabel), minutesLeft: early.minutesLeft }
          : null,
    },
  };
}
