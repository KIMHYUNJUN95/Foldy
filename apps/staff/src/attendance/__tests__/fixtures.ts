// 근태 시험의 본보기 응답 — 계약(src/lib/app-api/contract/attendance.ts) 모양 그대로. 시험이 아니다.
export const NOW = '2027-03-04T05:00:00.000Z';
export const at = (minutes: number) => new Date(Date.parse(NOW) + minutes * 60_000).toISOString();

export const working = {
  state: 'working',
  sessionId: 's1',
  clockInAt: at(-150),
  clockInTimeLabel: '11:30',
  siteName: 'Site A',
  openBreakStartedAt: null,
  openBreakTimeLabel: null,
  closedBreakSeconds: 0,
  breakCount: 0,
};
export const resting = { ...working, state: 'on_break', openBreakStartedAt: at(-10), openBreakTimeLabel: '13:50', closedBreakSeconds: 600, breakCount: 2 };
export const gate = {
  date: '2027-03-04',
  nowIso: NOW,
  opensAtIso: at(10),
  opensAtLabel: '14:10',
  startMinutes: 855,
  startLabel: '14:15',
  source: 'assignment',
  openMinutes: 5,
  graceMinutes: 3,
  firstShift: null,
};
const empty = { status: 'empty' };
export const ok = (data: unknown) => ({ status: 'ok', data });

export const response = (over: Record<string, unknown> = {}) => ({
  ok: true,
  serverNow: NOW,
  today: '2027-03-04',
  todayLabel: '3월 4일 목요일',
  clock: empty,
  lastSessionId: empty,
  gate: empty,
  reminder: empty,
  abandoned: empty,
  weekly: empty,
  idCard: empty,
  month: ok({ hours: '12시간', pay: '¥34,567' }),
  ...over,
});
