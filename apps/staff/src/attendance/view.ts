// 근태 홈이 그리는 것 — 상태표와 글. 웹(src/components/attendance/attendance-home.tsx)과 같은 규칙. 순수 함수.
import type { AppAttendanceClock, AppAttendanceStartSource, AppAttendanceSuccess } from '../core/contract';
import { fill, type AttendanceCopy } from '../i18n/copy';

import type { GateView } from './gate';
import type { AttendanceData, AttendanceGate } from './parse';
import type { AttendanceState, BreakProblem } from './store';

/** 고리 한 바퀴 = 8시간. */
const FULL_SECONDS = 8 * 3600;
const two = (value: number) => String(value).padStart(2, '0');

/** 왼쪽 칸의 상태. **`error` 를 「출근 전」으로 그리지 않는다.** */
export type Panel =
  | { kind: 'loading' }
  /** 화면 전체를 못 그린다 — 안내와 「다시 시도」. */
  | { kind: 'problem'; failure: 'offline' | 'maintenance' | 'denied' }
  /** 근무 중인지 모른다 — 「다시 시도」가 먼저, 출근 · 퇴근은 같은 무게로 남긴다(이중 출근은 서버가 막는다). */
  | { kind: 'unread' }
  | { kind: 'idle'; gate: AttendanceGate | null }
  | { kind: 'working'; clock: AppAttendanceClock }
  | { kind: 'on_break'; clock: AppAttendanceClock };

export function panelOf({ phase, data }: Pick<AttendanceState, 'phase' | 'data'>): Panel {
  if (phase === 'denied' || (!data && (phase === 'offline' || phase === 'maintenance'))) return { kind: 'problem', failure: phase };
  if (!data) return { kind: phase === 'error' ? 'unread' : 'loading' };
  if (data.clock.status === 'error') return { kind: 'unread' };
  if (data.clock.status === 'ok') return { kind: data.clock.data.state, clock: data.clock.data };
  // 막기를 못 읽었으면 잠그지 않는다 — 출근할 때 서버가 다시 본다.
  return { kind: 'idle', gate: data.gate.status === 'ok' ? data.gate.data : null };
}

const secondsSince = (iso: string | null, now: number) => (iso ? Math.max(0, Math.floor((now - Date.parse(iso)) / 1000)) : 0);
const hourMinute = (seconds: number) => `${two(Math.floor(seconds / 3600))}:${two(Math.floor((seconds % 3600) / 60))}`;
const minuteSecond = (seconds: number) => `${two(Math.floor(seconds / 60))}:${two(seconds % 60)}`;

/** 흐르는 숫자들. `now` 는 서버의 지금. 출근 시각을 모르면(`null`) 00:00 으로 세지 않는다. */
export type RingTimes = { big: string; sec: string | null; pct: number; workedMinutes: number | null; breakNow: string; breakTotal: string };

export function ringTimes(clock: AppAttendanceClock, now: number): RingTimes {
  const elapsed = secondsSince(clock.clockInAt, now);
  const resting = clock.state === 'on_break';
  const breakNow = secondsSince(clock.openBreakStartedAt, now);
  const breakTotal = clock.closedBreakSeconds + breakNow;
  // 근무 중에는 출근한 뒤 지난 시간, 휴게 중에는 휴게를 뺀 근무 시간(웹과 같다).
  const shown = resting ? Math.max(0, elapsed - breakTotal) : elapsed;
  const known = clock.clockInAt !== null;
  return {
    big: known ? hourMinute(shown) : '--:--',
    sec: known && !resting ? two(shown % 60) : null,
    pct: Math.min(shown / FULL_SECONDS, 1),
    workedMinutes: known ? Math.floor(shown / 60) : null,
    breakNow: minuteSecond(breakNow),
    breakTotal: hourMinute(breakTotal),
  };
}

/** 「12분」 · 「1시간 20분」 — 웹 `minutesText` 와 같다. */
export function minutesText(minutes: number, t: Pick<AttendanceCopy, 'startUnitHour' | 'startUnitMinute'>): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours > 0 ? `${hours}${t.startUnitHour}` : '', rest > 0 || hours === 0 ? `${rest}${t.startUnitMinute}` : ''].filter(Boolean).join(' ');
}

/** 고리를 한 덩어리로 읽는 글 — 초는 읽지 않는다(매초 바뀐다). */
export function ringSpoken(t: AttendanceCopy, clock: AppAttendanceClock, times: RingTimes): string {
  const resting = clock.state === 'on_break';
  return [resting ? t.ringOnBreak : t.ringWorking, resting ? t.ringWorkLabel : t.ringAccumLabel, times.workedMinutes === null ? '' : minutesText(times.workedMinutes, t)]
    .filter(Boolean)
    .join(', ');
}

/** 잠긴 고리의 숫자 — [수, 단위]. */
export function leftParts(left: Extract<GateView, { phase: 'locked' }>['left'], t: AttendanceCopy): [number, string][] {
  if (left.unit === 'second') return [[left.seconds, t.gateUnitSecond]];
  const parts: [number, string][] = [
    [left.hours, t.startUnitHour],
    [left.minutes, t.startUnitMinute],
  ];
  return parts.filter(([value]) => value > 0);
}

export function sourceText(source: AppAttendanceStartSource | null, t: AttendanceCopy): string | null {
  switch (source) {
    case 'application':
      return t.startSourceApplication;
    case 'assignment':
      return t.startSourceAssignment;
    case 'work_conditions':
      return t.startSourceWorkConditions;
    case 'default':
      return t.startSourceDefault;
    default:
      return null;
  }
}

/** 「N번째」 — 웹 사전에서는 함수라 문구를 뽑을 때 자리표시로 바꿔 두었다. */
export const breakOrdinal = (t: AttendanceCopy, count: number) => fill(t.breakCountOrdinal, { n: count });

export function problemText(t: AttendanceCopy, problem: BreakProblem): string {
  switch (problem) {
    case 'network':
      return t.actionNetworkError;
    case 'no_session':
      return t.breakErrorNoSession;
    case 'already_on_break':
      return t.breakErrorAlreadyOnBreak;
    case 'no_open_break':
      return t.breakErrorNoOpenBreak;
    default:
      return t.breakErrorGeneric;
  }
}

export type NoticeView = { key: string; title: string; body: string; over: boolean };

/** 퇴근 미기록 · 주 28시간. 못 읽은 안내는 그리지 않는다(웹과 같다 — 안내는 막는 것이 아니다). */
export function noticesOf(t: AttendanceCopy, data: Pick<AttendanceData, 'abandoned' | 'weekly'> | null): NoticeView[] {
  const out: NoticeView[] = [];
  if (data?.abandoned.status === 'ok' && data.abandoned.data.length > 0) {
    const dates = data.abandoned.data.map(({ operatingDate }) => operatingDate).join(', ');
    out.push({ key: 'abandoned', title: t.abandonedTitle, body: fill(t.abandonedBody, { dates }), over: false });
  }
  if (data?.weekly.status === 'ok') {
    const { status, minutes } = data.weekly.data;
    const [h, m] = [Math.floor(minutes / 60), minutes % 60];
    const hours = m === 0 ? fill(t.weeklyHoursWhole, { h }) : fill(t.weeklyHours, { h, m });
    out.push({ key: 'weekly', title: fill(t.weeklyNoticeTitle, { hours }), body: status === 'over' ? t.weeklyNoticeOver : t.weeklyNoticeNear, over: status === 'over' });
  }
  return out;
}

export function idCardText(t: AttendanceCopy, card: AppAttendanceSuccess['idCard']): { title: string; body: string; expired: boolean } | null {
  if (card.status !== 'ok') return null;
  if (card.data.kind === 'expired') return { title: t.idCardExpiredTitle, body: t.idCardExpiredBody, expired: true };
  const { days } = card.data;
  return { title: days === 0 ? t.idCardExpiringTodayTitle : fill(t.idCardExpiringTitle, { n: days }), body: t.idCardExpiringBody, expired: false };
}

/** 이번 달 값. `failed` 면 「없음」이 아니라 못 읽었다고 적는다. */
export function monthOf(data: AttendanceData | null): { failed: boolean; hours: string | null; pay: string | null } {
  if (!data) return { failed: true, hours: null, pay: null };
  if (data.month.status === 'ok') return { failed: false, ...data.month.data };
  return { failed: data.month.status === 'error', hours: null, pay: null };
}

export type LogRow = { key: string; text: string; time: string; now: boolean };

/** 태블릿의 「오늘 기록」 — 웹처럼 근무 중(휴게 아님)에만. */
export function todayLog(t: AttendanceCopy, panel: Panel): LogRow[] {
  if (panel.kind !== 'working') return [];
  const { breakCount, closedBreakSeconds, siteName, clockInTimeLabel } = panel.clock;
  const rows: LogRow[] = [];
  if (breakCount > 0) rows.push({ key: 'breaks', text: fill(t.homeLogBreaks, { n: breakCount, min: Math.round(closedBreakSeconds / 60) }), time: '', now: false });
  rows.push({ key: 'in', text: fill(t.homeLogClockIn, { site: siteName }), time: clockInTimeLabel, now: breakCount === 0 });
  return rows;
}
