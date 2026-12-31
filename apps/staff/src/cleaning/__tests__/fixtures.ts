// 「오늘 내 방」 시험의 본보기 응답 — 계약(src/lib/app-api/contract/cleaning.ts) 모양 그대로. 시험이 아니다.
export const NOW = '2027-03-04T01:00:00.000Z';
export const at = (minutes: number) => new Date(Date.parse(NOW) + minutes * 60_000).toISOString();
export const ok = (data: unknown) => ({ status: 'ok', data });
export const EMPTY = { status: 'empty' };

export const S1 = '11111111-1111-4111-8111-111111111111';
export const S2 = '22222222-2222-4222-8222-222222222222';

export const session = (over: Record<string, unknown> = {}) => ({
  id: S1,
  status: 'in_progress',
  mine: true,
  startedAt: at(-12),
  startedTimeLabel: '9:48',
  completedAt: null,
  durationSeconds: null,
  ...over,
});

export const room = (key: string, over: Record<string, unknown> = {}) => ({
  roomKey: key,
  startLabel: `label-${key}`,
  roomName: key.toUpperCase(),
  buildingLabel: 'Building A',
  status: 'pending',
  taskKey: 'checkout',
  skipReason: null,
  checkInText: 'Check-in today · 2',
  note: null,
  bigRoom: false,
  mapsUrl: 'https://maps.google.com/?q=1',
  mates: [],
  session: null,
  ...over,
});

export const day = (over: Record<string, unknown> = {}) => ({
  state: 'assigned',
  cancelled: false,
  startLabel: '9:30',
  rooms: [room('a'), room('b')],
  mates: [],
  changedLastNight: [],
  tomorrow: { date: '2027-03-05', dateLabel: '3월 5일 금요일', state: 'free', rooms: 0 },
  ...over,
});

export const stale = { sessionId: S2, roomName: 'OLD', cleaningDate: '2027-03-03', dateLabel: '3월 3일 수요일', startedAt: at(-1500), startedTimeLabel: '10:00' };

export const response = (over: Record<string, unknown> = {}) => ({
  ok: true,
  serverNow: NOW,
  today: '2027-03-04',
  todayLabel: '3월 4일 목요일',
  day: ok(day()),
  stale: EMPTY,
  ...over,
});
/** 방 목록만 바꾼 응답. */
export const withRooms = (rooms: unknown[], over: Record<string, unknown> = {}) => response({ day: ok(day({ rooms })), ...over });
