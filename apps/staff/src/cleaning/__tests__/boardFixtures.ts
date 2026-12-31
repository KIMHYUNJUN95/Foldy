// 「청소 현황」 시험의 본보기 응답 — 계약(src/lib/app-api/contract/cleaning.ts) 모양 그대로. 시험이 아니다.
import { NOW, ok } from './fixtures.ts';

export const seat = (userId: string, over: Record<string, unknown> = {}) => ({ userId, name: userId.toUpperCase(), removable: true, ...over });

export const row = (key: string, over: Record<string, unknown> = {}) => ({
  roomKey: key,
  buildingKey: 'b1',
  buildingLabel: 'Building One',
  roomName: key.toUpperCase(),
  kind: 'open',
  people: [],
  startedAt: null,
  startedTimeLabel: null,
  elapsedMinutes: null,
  partial: null,
  completedAt: null,
  completedTimeLabel: null,
  checkInText: 'Check-in today · 2',
  hasTurnover: true,
  arrivingGuests: 2,
  usualHeadcount: 1,
  canAdd: true,
  editable: true,
  ...over,
});

export const person = (userId: string, over: Record<string, unknown> = {}) => ({ userId, name: userId.toUpperCase(), working: true, cancelled: false, notApplied: false, load: 0, rooms: [], ...over });

const count = (rows: { kind: string }[], kind: string) => rows.filter((item) => item.kind === kind).length;
export const boardOf = (rows: ReturnType<typeof row>[]) => ({
  summary: { total: rows.length, done: count(rows, 'done'), progress: count(rows, 'progress'), waiting: count(rows, 'waiting'), open: count(rows, 'open') },
  rows,
});

export const LIVE = { topic: 'beds24-live:o1', event: 'changed', kinds: ['cleaning_assign', 'reservations'] };

export const boardResponse = (over: Record<string, unknown> = {}) => ({
  ok: true,
  serverNow: NOW,
  today: '2027-03-04',
  todayLabel: '3월 4일 목요일',
  board: ok(boardOf([row('a'), row('b', { kind: 'waiting', people: [seat('u2')] })])),
  people: ok([person('u2', { rooms: [{ roomKey: 'b', buildingKey: 'b1', buildingLabel: 'Building One' }], load: 1 }), person('u3')]),
  live: LIVE,
  ...over,
});

/** 방 목록만 바꾼 응답. */
export const withRows = (rows: ReturnType<typeof row>[], over: Record<string, unknown> = {}) => boardResponse({ board: ok(boardOf(rows)), ...over });
