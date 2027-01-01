import assert from 'node:assert/strict';
import { test } from 'node:test';

import { appeared, covering, detailKey, dismissed, NO_SCREENS, opened, ROOT_KEY, screensOf, settled, toList } from '../stack.ts';
import { ID_A, ID_B } from './fixtures.ts';

const A = { kind: 'maintenance' as const, id: ID_A };
const B = { kind: 'orders' as const, id: ID_B };
const kinds = (nav: typeof NO_SCREENS) => screensOf(nav).map((screen) => screen.kind);

test('상세를 열면 목록 위에 쌓이고, 같은 것을 또 열면 그대로다', () => {
  const nav = opened(NO_SCREENS, A);
  assert.deepEqual(kinds(nav), ['root', 'detail']);
  assert.equal(opened(nav, { ...A }), nav);
  assert.equal(nav.cut, 0);
});

test('열린 상세 위에 다른 상세를 열면 움직임 없이 갈아 끼운다(cut)', () => {
  const nav = opened(opened(NO_SCREENS, A), B);
  assert.equal(nav.cut, 1);
  assert.equal(screensOf(nav)[1].key, detailKey(B));
});

test('앱이 닫으면 목록만 남기고, 움직임이 끝나야 상세를 잊는다', () => {
  const leaving = toList(opened(NO_SCREENS, A));
  assert.deepEqual(kinds(leaving), ['root']);
  assert.equal(leaving.ref, A);
  assert.equal(covering(leaving, false), true);
  assert.equal(toList(leaving), leaving);
  assert.equal(appeared(leaving, ROOT_KEY).ref, null);
  assert.equal(dismissed(leaving, detailKey(A)).ref, null);
  assert.equal(settled(leaving).ref, null);
  assert.equal(toList(NO_SCREENS), NO_SCREENS);
});

test('끌어서 뒤로 — 지금 상세의 것만 듣는다', () => {
  const nav = opened(NO_SCREENS, A);
  assert.equal(dismissed(nav, detailKey(B)), nav);
  assert.equal(appeared(nav, ROOT_KEY), nav);
  assert.equal(dismissed(nav, detailKey(A)).ref, null);
});

test('닫는 중에 다시 열면 바로 그 상세다', () => {
  const nav = opened(toList(opened(NO_SCREENS, A)), A);
  assert.deepEqual(kinds(nav), ['root', 'detail']);
  assert.equal(nav.leaving, null);
});

test('두 칸에서는 상세가 목록을 덮지 않는다', () => {
  assert.equal(covering(opened(NO_SCREENS, A), true), false);
  assert.equal(covering(NO_SCREENS, false), false);
});
