import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseCode, parseMyRooms, parseWrite } from '../parse.ts';
import { EMPTY, S1, day, ok, response, room, session, stale, withRooms } from './fixtures.ts';

test('본보기 응답을 그대로 읽는다', () => {
  const data = parseMyRooms(response({ stale: ok(stale) }));
  assert.equal(data?.today, '2027-03-04');
  assert.equal(data?.day.status, 'ok');
  assert.equal(data?.day.status === 'ok' && data.day.data.rooms.length, 2);
  assert.deepEqual(data?.stale, { status: 'ok', data: stale });
});

test('머리가 틀리면 화면 전체를 못 읽은 것이다', () => {
  assert.equal(parseMyRooms(null), null);
  assert.equal(parseMyRooms(response({ serverNow: 'soon' })), null);
  assert.equal(parseMyRooms(response({ today: '3/4' })), null);
});

test('구역을 못 읽으면 error 다 — 「배정 없음」 · 「지난 기록 없음」으로 바꾸지 않는다', () => {
  for (const broken of [undefined, null, { status: 'error' }, { status: 'later' }, ok(null), ok(day({ state: 'someday' })), ok(day({ rooms: null })), EMPTY]) {
    assert.deepEqual(parseMyRooms(response({ day: broken }))?.day, { status: 'error' });
  }
  for (const broken of [undefined, { status: 'error' }, ok({ roomName: 'x' })]) {
    assert.deepEqual(parseMyRooms(response({ stale: broken }))?.stale, { status: 'error' });
  }
  assert.deepEqual(parseMyRooms(response())?.stale, EMPTY);
  // 방이 없는 날은 ok 와 빈 목록이다.
  const none = parseMyRooms(response({ day: ok(day({ state: 'none', rooms: [] })) }));
  assert.equal(none?.day.status === 'ok' && none.day.data.rooms.length, 0);
});

test('방 하나라도 못 읽으면 그날 전체가 error 다 — 빠진 방을 알 수 없다', () => {
  const broken = [
    room('a', { status: 'paused' }),
    room('a', { taskKey: 'deep' }),
    room('a', { skipReason: 'weather' }),
    room('a', { startLabel: '' }),
    room('a', { session: session({ status: 'paused' }) }),
    room('a', { session: session({ startedAt: 'x' }) }),
    room('a', { session: session({ mine: 'yes' }) }),
    room('a', { mates: [{ name: 'M', trainee: false, state: 'left' }] }),
  ];
  for (const bad of broken) assert.deepEqual(parseMyRooms(withRooms([room('b'), bad]))?.day, { status: 'error' }, JSON.stringify(bad));
  assert.deepEqual(parseMyRooms(withRooms([room('a'), room('a')]))?.day, { status: 'error' });
});

test('길 찾기 주소는 https 만 남긴다', () => {
  const data = parseMyRooms(withRooms([room('a', { mapsUrl: 'javascript:alert(1)' }), room('b', { mapsUrl: null })]));
  assert.deepEqual(data?.day.status === 'ok' && data.day.data.rooms.map((item) => item.mapsUrl), [null, null]);
});

test('출입 번호: 없음 · 거절 · 모르는 답을 섞지 않는다', () => {
  assert.deepEqual(parseCode({ ok: true, code: { kind: 'ok', roomKey: 'a', doorCode: '0000' } }), { kind: 'ok', roomKey: 'a', doorCode: '0000' });
  assert.deepEqual(parseCode({ ok: true, code: { kind: 'none' } }), { kind: 'none' });
  assert.deepEqual(parseCode({ ok: true, code: { kind: 'refused', reason: 'support_mode' } }), { kind: 'refused', reason: 'support_mode' });
  for (const odd of [null, {}, { code: { kind: 'ok', roomKey: 'a' } }, { code: { kind: 'refused', reason: 'x' } }, { code: { kind: 'later' } }]) {
    assert.deepEqual(parseCode(odd), { kind: 'unknown' });
  }
});

test('쓰기의 답: 모르는 kind · 까닭은 unknown 이다', () => {
  const started = parseWrite({ ok: true, start: { kind: 'already_recorded', sessionId: S1, startedAt: 'x', startedTimeLabel: '9:48', noClockIn: true } }, 'start');
  assert.deepEqual(started, { kind: 'already_recorded', sessionId: S1, startedTimeLabel: '9:48', noClockIn: true, durationSeconds: null });
  assert.deepEqual(parseWrite({ finish: { kind: 'recorded', sessionId: S1, durationSeconds: 754 } }, 'finish'), { kind: 'recorded', sessionId: S1, startedTimeLabel: '', noClockIn: false, durationSeconds: 754 });
  assert.deepEqual(parseWrite({ undo: { kind: 'refused', reason: 'undo_failed' } }, 'undo'), { kind: 'refused', reason: 'undo_failed' });
  assert.deepEqual(parseWrite({ undo: { kind: 'refused', reason: 'mood' } }, 'undo'), { kind: 'unknown' });
  assert.deepEqual(parseWrite({ start: { kind: 'queued', sessionId: S1 } }, 'start'), { kind: 'unknown' });
  // 다른 쓰기의 답을 내 답으로 읽지 않는다.
  assert.deepEqual(parseWrite({ start: { kind: 'recorded', sessionId: S1 } }, 'finish'), { kind: 'unknown' });
});

test('`live` 는 모양이 맞을 때만 읽는다 — 없거나 틀리면 null', () => {
  assert.equal(parseMyRooms(response())?.live, null);
  assert.equal(parseMyRooms(response({ live: { topic: 't' } }))?.live, null);
  assert.deepEqual(parseMyRooms(response({ live: { topic: 't', event: 'e', kinds: ['a'] } }))?.live, { topic: 't', event: 'e', kinds: ['a'] });
});
