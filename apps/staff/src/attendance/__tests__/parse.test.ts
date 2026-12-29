import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseAttendance, parseBreakAnswer, parseReminderAnswer } from '../parse.ts';
import { at, gate, ok, response, resting, working } from './fixtures.ts';

const read = (over: Record<string, unknown>) => {
  const data = parseAttendance(response(over));
  assert.ok(data);
  return data;
};

test('근태 응답이 아니면 null 이다', () => {
  for (const wrong of [null, 'x', [], {}, response({ serverNow: 'soon' }), response({ today: '' }), response({ todayLabel: 3 })]) assert.equal(parseAttendance(wrong), null);
});

test('구역은 따로 읽는다 — 하나가 틀려도 나머지는 남고, 틀린 구역은 「없음」이 아니라 error 다', () => {
  const data = read({ clock: ok({ state: 'sleeping' }), month: { status: 'later' }, gate: undefined });
  assert.equal(data.clock.status, 'error');
  assert.equal(data.month.status, 'error');
  assert.equal(data.gate.status, 'error');
  assert.equal(data.weekly.status, 'empty');
});

test('근무 · 휴게 줄', () => {
  assert.deepEqual(read({ clock: ok(working) }).clock, { status: 'ok', data: working });
  assert.deepEqual(read({ clock: ok(resting) }).clock, { status: 'ok', data: resting });
  // 휴게 상태와 휴게 시작이 어긋나면 근무 시간이 틀린다.
  assert.equal(read({ clock: ok({ ...resting, openBreakStartedAt: null }) }).clock.status, 'error');
  assert.equal(read({ clock: ok({ ...working, openBreakStartedAt: at(-1) }) }).clock.status, 'error');
  for (const over of [{ sessionId: '' }, { breakCount: -1 }, { breakCount: '0' }, { closedBreakSeconds: Number.NaN }]) assert.equal(read({ clock: ok({ ...working, ...over }) }).clock.status, 'error');
  const loose = read({ clock: ok({ ...working, clockInAt: null, siteName: '' }) }).clock;
  assert.ok(loose.status === 'ok' && loose.data.clockInAt === null && loose.data.siteName === '—');
});

test('이른 출근 막기 — 모르는 출처는 비우고, 시각이 없으면 error', () => {
  const known = read({ gate: ok(gate) }).gate;
  assert.ok(known.status === 'ok' && known.data.source === 'assignment' && !known.data.firstShift);
  const other = read({ gate: ok({ ...gate, source: 'moon', firstShift: { any: 1 } }) }).gate;
  assert.ok(other.status === 'ok' && other.data.source === null && other.data.firstShift);
  assert.equal(read({ gate: ok({ ...gate, opensAtIso: '' }) }).gate.status, 'error');
});

test('안내 구역', () => {
  assert.equal(read({ weekly: ok({ status: 'far', minutes: 3 }) }).weekly.status, 'error');
  assert.equal(read({ idCard: ok({ kind: 'expiring' }) }).idCard.status, 'error');
  assert.deepEqual(read({ idCard: ok({ kind: 'expiring', days: 0 }) }).idCard, ok({ kind: 'expiring', days: 0 }));
  assert.equal(read({ abandoned: ok([{ sessionId: 'a' }]) }).abandoned.status, 'error');
  assert.equal(read({ reminder: ok({ sessionId: 'a', timeLabel: '' }) }).reminder.status, 'error');
});

test('쓰기의 답 — 모르는 kind 는 unknown, 모르는 reason 은 거절', () => {
  assert.deepEqual(parseBreakAnswer({ break: { kind: 'recorded' } }), { kind: 'done' });
  assert.deepEqual(parseBreakAnswer({ break: { kind: 'already_recorded' } }), { kind: 'done' });
  assert.deepEqual(parseBreakAnswer({ break: { kind: 'refused', reason: 'state_changed' } }), { kind: 'refused', reason: 'state_changed' });
  assert.deepEqual(parseBreakAnswer({ break: { kind: 'refused', reason: 'moon' } }), { kind: 'refused', reason: null });
  for (const odd of [{ break: { kind: 'queued' } }, {}, null, 'ok']) assert.deepEqual(parseBreakAnswer(odd), { kind: 'unknown' });
  assert.equal(parseReminderAnswer({ reminder: { kind: 'recorded' } }), 'done');
  assert.equal(parseReminderAnswer({ reminder: { kind: 'refused', reason: 'no_session' } }), 'no_session');
  assert.equal(parseReminderAnswer({ reminder: { kind: 'refused', reason: 'moon' } }), 'failed');
  assert.equal(parseReminderAnswer({}), 'unknown');
});
