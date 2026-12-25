import assert from 'node:assert/strict';
import test from 'node:test';

import { parseMe } from '../parse.ts';
import { addTab, dragTarget, moveTab, pickTabs, quickActionsOf, removeTab, sameTabs, tabsToSave } from '../tabEdit.ts';
import { meOf } from './helpers.ts';

test('탭 편집 — 마지막 하나는 못 빼고, 넷까지만, 겹쳐 넣지 않는다', () => {
  assert.deepEqual(removeTab(['a', 'b'], 'a'), ['b']);
  assert.deepEqual(removeTab(['a'], 'a'), ['a']);
  assert.deepEqual(addTab(['a'], 'b'), ['a', 'b']);
  assert.deepEqual(addTab(['a', 'b'], 'b'), ['a', 'b']);
  assert.deepEqual(addTab(['a', 'b', 'c', 'd'], 'e'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(moveTab(['a', 'b', 'c'], 'a', 2), ['b', 'c', 'a']);
  assert.deepEqual(moveTab(['a', 'b'], 'x', 0), ['a', 'b']);
  assert.equal(sameTabs(['a', 'b'], ['b', 'a']), false);
});

test('끈 거리 → 자리 — 칸의 절반을 넘으면 옮기고 양 끝을 넘지 않는다', () => {
  assert.equal(dragTarget(1, 39, 80, 4), 1);
  assert.equal(dragTarget(1, 45, 80, 4), 2);
  assert.equal(dragTarget(1, 900, 80, 3), 2);
  assert.equal(dragTarget(1, -900, 80, 3), 0);
  assert.equal(dragTarget(1, 50, 0, 3), 1);
});

test('고른 탭은 서버가 준 후보 안에서만', () => {
  const item = (id: string) => ({ id, href: `/mobile/${id}` });
  assert.deepEqual(pickTabs(['b', 'x', 'a', 'b'], [item('b')], [item('a')]).map(({ id }) => id), ['b', 'a']);
});

test('빠른 실행 — 없거나 모르는 id 여도 깨지지 않는다', () => {
  assert.deepEqual(quickActionsOf(undefined), []);
  const list = [{ id: 'order', href: '/mobile/orders/new' }, { id: 'later', href: '/x' }, { id: 'cleaning' }, null];
  assert.deepEqual(quickActionsOf(list), [{ id: 'order', href: '/mobile/orders/new' }]);
  assert.equal(parseMe(meOf('a', 'org1'))?.quickActions, undefined);
  assert.deepEqual(parseMe({ ...meOf('a', 'org1'), quickActions: list })?.quickActions, [{ id: 'order', href: '/mobile/orders/new' }]);
});

test('닫을 때 저장 — 사람이 고쳤을 때만. 시트가 열린 사이 서버 탭이 바뀐 것은 고친 것이 아니다', () => {
  const sheet = { kind: 'edit' as const, openedIds: ['a', 'b'], ids: ['a', 'b'] };
  assert.equal(tabsToSave(sheet), null);
  assert.deepEqual(tabsToSave({ ...sheet, ids: ['b', 'a'] }), ['b', 'a']);
  assert.equal(tabsToSave({ ...sheet, kind: 'quick', ids: ['b'] }), null);
});
