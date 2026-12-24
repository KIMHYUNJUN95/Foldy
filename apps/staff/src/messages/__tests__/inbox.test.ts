import assert from 'node:assert/strict';
import { test } from 'node:test';

import { initialInbox, inboxReducer, type InboxList, type InboxState } from '../inbox';
import { ID, rowOf } from './fixtures';

function listOf(rows = [rowOf(1), rowOf(2)], patch: Partial<InboxList> = {}): InboxList {
  return { rows, awaitingCount: rows.length, buildings: ['Building A'], doneCursor: null, doneHasMore: false, ...patch };
}
const ids = (state: InboxState) => state.list?.rows.map((row) => Number(row.id.slice(-3)));

test('줄 다시 읽기 — 바뀐 줄은 고치고, 새 줄은 넣고, 필터에서 빠진 줄 · 없어진 줄은 뺀다', () => {
  let state = initialInbox(listOf([rowOf(1), rowOf(2), rowOf(3)]));
  state = inboxReducer(state, { type: 'claim', ids: [ID(1), ID(2), ID(3), ID(4)], seq: 1 });
  state = inboxReducer(state, {
    type: 'rows',
    seq: 1,
    result: {
      updates: [
        { row: rowOf(1, { guestName: 'Changed' }), matches: true },
        { row: rowOf(2, { status: 'done' }), matches: false },
        { row: rowOf(4, { lastMessageAt: '2026-12-23T09:00:00.000Z' }), matches: true },
      ],
      missing: [ID(3)],
      awaitingCount: 7,
    },
  });
  assert.deepEqual(ids(state), [4, 1]);
  assert.equal(state.list?.rows[1].guestName, 'Changed');
  assert.equal(state.list?.awaitingCount, 7);
});

test('그대로인 줄은 같은 객체로 둔다(다시 그리지 않게)', () => {
  const first = rowOf(1);
  let state = initialInbox(listOf([first]));
  state = inboxReducer(state, { type: 'claim', ids: [ID(1)], seq: 1 });
  state = inboxReducer(state, { type: 'rows', seq: 1, result: { updates: [{ row: rowOf(1), matches: true }], missing: [], awaitingCount: 1 } });
  assert.equal(state.list?.rows[0], first);
});

test('순서가 뒤바뀐 줄 응답 — 나중에 보낸 요청이 먼저 와도 옛 응답이 덮지 못한다', () => {
  let state = initialInbox(listOf([rowOf(1)]));
  state = inboxReducer(state, { type: 'claim', ids: [ID(1)], seq: 1 });
  state = inboxReducer(state, { type: 'claim', ids: [ID(1)], seq: 2 });
  state = inboxReducer(state, { type: 'rows', seq: 2, result: { updates: [{ row: rowOf(1, { guestName: 'New' }), matches: true }], missing: [], awaitingCount: 5 } });
  state = inboxReducer(state, { type: 'rows', seq: 1, result: { updates: [{ row: rowOf(1, { guestName: 'Old' }), matches: true }], missing: [], awaitingCount: 9 } });
  assert.equal(state.list?.rows[0].guestName, 'New');
  assert.equal(state.list?.awaitingCount, 5);
});

test('다른 대화의 줄 읽기는 서로 버리지 않는다', () => {
  let state = initialInbox(listOf([rowOf(1), rowOf(2)]));
  state = inboxReducer(state, { type: 'claim', ids: [ID(1)], seq: 1 });
  state = inboxReducer(state, { type: 'claim', ids: [ID(2)], seq: 2 });
  state = inboxReducer(state, { type: 'rows', seq: 2, result: { updates: [{ row: rowOf(2, { guestName: 'B' }), matches: true }], missing: [], awaitingCount: 2 } });
  state = inboxReducer(state, { type: 'rows', seq: 1, result: { updates: [{ row: rowOf(1, { guestName: 'A' }), matches: true }], missing: [], awaitingCount: 2 } });
  assert.deepEqual(state.list?.rows.map((row) => row.guestName).sort(), ['A', 'B']);
});

test('통째로 다시 읽기 — 옛 응답은 버리고, 더 나중에 읽은 줄은 지금 값을 둔다', () => {
  let state = initialInbox(null);
  state = inboxReducer(state, { type: 'replace', seq: 3, list: listOf([rowOf(1), rowOf(2)]) });
  state = inboxReducer(state, { type: 'replace', seq: 2, list: listOf([rowOf(9)]) });
  assert.deepEqual(ids(state), [2, 1]);

  state = inboxReducer(state, { type: 'claim', ids: [ID(1)], seq: 5 });
  state = inboxReducer(state, { type: 'rows', seq: 5, result: { updates: [{ row: rowOf(1, { guestName: 'Fresh' }), matches: true }], missing: [], awaitingCount: 2 } });
  // seq 4 로 보낸 통째 읽기가 늦게 온다 — 1번은 지금 값, 2번은 빠지고 3번이 들어온다.
  state = inboxReducer(state, { type: 'replace', seq: 4, list: listOf([rowOf(1, { guestName: 'Stale' }), rowOf(3)], { awaitingCount: 99 }) });
  assert.deepEqual(ids(state), [3, 1]);
  assert.equal(state.list?.rows.find((row) => row.id === ID(1))?.guestName, 'Fresh');
  assert.equal(state.list?.awaitingCount, 2);
});

test('처리 끝 더 불러오기 — 커서가 달라졌거나 그사이 통째로 읽었으면 버린다', () => {
  const done = (n: number) => rowOf(n, { status: 'done', state: 'done' });
  let state = initialInbox(null);
  state = inboxReducer(state, { type: 'replace', seq: 1, list: listOf([done(1)], { doneCursor: 'c1', doneHasMore: true }) });
  const page = { rows: [done(1), done(2)], doneCursor: 'c2', doneHasMore: false };

  assert.equal(inboxReducer(state, { type: 'appendDone', seq: 2, sinceReplace: 1, from: 'other', page }), state);
  assert.equal(inboxReducer(state, { type: 'appendDone', seq: 2, sinceReplace: 0, from: 'c1', page }), state);

  const next = inboxReducer(state, { type: 'appendDone', seq: 2, sinceReplace: 1, from: 'c1', page });
  assert.deepEqual(ids(next), [2, 1]);
  assert.equal(next.list?.doneCursor, 'c2');
  assert.equal(next.list?.doneHasMore, false);
  assert.equal(next.paged, true);
  // 필터가 바뀐 통째 읽기는 펼친 범위를 잊는다.
  assert.equal(inboxReducer(next, { type: 'replace', seq: 3, list: listOf([]) }).paged, false);
  assert.equal(inboxReducer(next, { type: 'replace', seq: 3, list: listOf([]), keepPaged: true }).paged, true);
});
