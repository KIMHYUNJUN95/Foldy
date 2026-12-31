import assert from 'node:assert/strict';
import { test } from 'node:test';

import { liveOf, parseBoard, parseBoardChange } from '../boardParse.ts';
import { LIVE, boardOf, boardResponse, person, row, seat, withRows } from './boardFixtures.ts';
import { EMPTY, ok } from './fixtures.ts';

test('계약 모양 그대로 읽는다', () => {
  const data = parseBoard(boardResponse());
  assert.ok(data);
  assert.equal(data.today, '2027-03-04');
  assert.deepEqual(data.live, LIVE);
  assert.equal(data.board.status, 'ok');
  assert.equal(data.people.status, 'ok');
  if (data.board.status !== 'ok' || data.people.status !== 'ok') return;
  assert.deepEqual(data.board.data.summary, { total: 2, done: 0, progress: 0, waiting: 1, open: 1 });
  assert.deepEqual(data.board.data.rows[1].people, [{ userId: 'u2', name: 'U2', removable: true }]);
  assert.equal(data.people.data[0].load, 1);
  assert.equal('ok' in data, false);
});

test('머리(서버 시각 · 오늘)가 틀리면 전체를 못 읽은 것이다', () => {
  for (const body of [null, 'x', {}, boardResponse({ serverNow: 'soon' }), boardResponse({ today: '3/4' }), boardResponse({ today: undefined })]) assert.equal(parseBoard(body), null);
});

test('방이 없는 날은 빈 것이고, 못 읽은 것과 다르다', () => {
  assert.equal(parseBoard(boardResponse({ board: EMPTY }))?.board.status, 'empty');
  assert.equal(parseBoard(boardResponse({ board: { status: 'error' } }))?.board.status, 'error');
  assert.equal(parseBoard(boardResponse({ board: undefined }))?.board.status, 'error');
  assert.equal(parseBoard(boardResponse({ people: { status: 'error' } }))?.people.status, 'error');
  // 사람 구역만 못 읽어도 방 목록은 읽는다.
  assert.equal(parseBoard(boardResponse({ people: 'x' }))?.board.status, 'ok');
});

test('모르는 상태 · 틀린 칸 · 빠진 칸은 그 구역을 못 읽은 것이다 — 「대기」 · 「담당 없음」으로 바꾸지 않는다', () => {
  const bad = [
    row('a', { kind: 'paused' }),
    row('a', { kind: undefined }),
    row('a', { roomKey: '' }),
    row('a', { roomName: 7 }),
    row('a', { buildingKey: null }),
    row('a', { people: null }),
    row('a', { people: [{ userId: 'u2', name: 'U2' }] }),
    row('a', { people: [seat('u2'), seat('u2')] }),
    row('a', { canAdd: 'yes' }),
    row('a', { editable: undefined }),
    row('a', { elapsedMinutes: -3 }),
    row('a', { partial: { done: 1 } }),
    row('a', { partial: { done: 1, need: 0 } }),
  ];
  for (const item of bad) assert.equal(parseBoard(withRows([row('z'), item as ReturnType<typeof row>]))?.board.status, 'error', JSON.stringify(item));
  // 같은 방이 두 번 오면 못 읽은 것이다.
  assert.equal(parseBoard(withRows([row('a'), row('a')]))?.board.status, 'error');
  assert.equal(parseBoard(boardResponse({ board: ok({ rows: [row('a')] }) }))?.board.status, 'error');
  assert.equal(parseBoard(boardResponse({ board: ok({ ...boardOf([row('a')]), summary: { total: 1 } }) }))?.board.status, 'error');
});

test('없어도 되는 칸은 기본값으로 읽는다', () => {
  const data = parseBoard(withRows([row('a', { buildingLabel: '', usualHeadcount: 0, startedAt: 'x', completedTimeLabel: '', arrivingGuests: undefined, hasTurnover: undefined, checkInText: null, extra: 1 })]));
  assert.equal(data?.board.status, 'ok');
  if (data?.board.status !== 'ok') return;
  const [first] = data.board.data.rows;
  assert.equal(first.buildingLabel, 'b1');
  assert.equal(first.usualHeadcount, 1);
  assert.equal(first.startedAt, null);
  assert.equal(first.completedTimeLabel, null);
  assert.equal(first.arrivingGuests, null);
  assert.equal(first.hasTurnover, false);
  assert.equal(first.checkInText, '');
  assert.equal('extra' in first, false);
});

test('사람: 취소 · 미신청 · 몫을 모르면 그 구역을 못 읽은 것이다', () => {
  for (const item of [person('u1', { cancelled: undefined }), person('u1', { working: 1 }), person('u1', { notApplied: null }), person('u1', { load: '1' }), person('u1', { load: -1 }), person('u1', { name: '' }), person('u1', { rooms: [{ roomKey: 'a' }] }), person('u1', { rooms: null })])
    assert.equal(parseBoard(boardResponse({ people: ok([person('u9'), item]) }))?.people.status, 'error', JSON.stringify(item));
  assert.equal(parseBoard(boardResponse({ people: ok([person('u1'), person('u1')]) }))?.people.status, 'error');
  const data = parseBoard(boardResponse({ people: ok([person('u1', { load: 1.5 })]) }));
  assert.equal(data?.people.status === 'ok' && data.people.data[0].load, 1.5);
  assert.equal(parseBoard(boardResponse({ people: EMPTY }))?.people.status, 'empty');
});

test('실시간 정보가 틀리면 없는 것으로 읽는다(화면은 그대로 열린다)', () => {
  assert.equal(parseBoard(boardResponse({ live: undefined }))?.live, null);
  assert.equal(liveOf({ topic: 't', event: '', kinds: [] }), null);
  assert.equal(liveOf({ topic: 't', event: 'e' }), null);
  assert.deepEqual(liveOf({ topic: 't', event: 'e', kinds: ['a', 3, '', 'b'] }), { topic: 't', event: 'e', kinds: ['a', 'b'] });
});

test('넣기 · 빼기의 답 — 모르는 종류 · 까닭은 일반 오류다', () => {
  assert.deepEqual(parseBoardChange({ ok: true, assign: { kind: 'recorded' } }, 'assign'), { kind: 'recorded' });
  assert.deepEqual(parseBoardChange({ ok: true, unassign: { kind: 'already_recorded' } }, 'unassign'), { kind: 'already_recorded' });
  for (const reason of ['stale', 'cancelled', 'conflict', 'has_record', 'forbidden', 'invalid', 'busy']) assert.deepEqual(parseBoardChange({ ok: true, assign: { kind: 'refused', reason } }, 'assign'), { kind: 'refused', reason });
  for (const body of [null, {}, { ok: true }, { ok: true, assign: { kind: 'queued' } }, { ok: true, assign: { kind: 'refused', reason: 'weather' } }, { ok: true, unassign: { kind: 'recorded' } }, { ok: false, error: 'failed' }])
    assert.deepEqual(parseBoardChange(body, 'assign'), { kind: 'unknown' }, JSON.stringify(body));
});
