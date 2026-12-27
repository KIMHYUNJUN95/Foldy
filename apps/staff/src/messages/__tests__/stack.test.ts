import assert from 'node:assert/strict';
import test from 'node:test';

import { appeared, back, dismissed, follow as followRaw, infoSheetOpen, NO_SCREENS, opened, screensOf, settled, toList, type Nav } from '../stack.ts';

const NARROW = false;
const WIDE = true;
const kinds = (nav: Nav, split = NARROW) => screensOf(nav, split).map((screen) => screen.kind);
const follow = (nav: Nav, id: string | null) => followRaw(nav, id, true);
const inThread = follow(NO_SCREENS, 'a');
const inInfo: Nav = { ...inThread, info: true };

test('좁은 화면은 목록 → 대화 → 손님 정보로 쌓이고, 넓은 화면의 손님 정보는 쌓지 않는다(시트)', () => {
  assert.deepEqual(kinds(NO_SCREENS), ['root']);
  assert.deepEqual(kinds(inThread), ['root', 'thread']);
  assert.deepEqual(kinds(inInfo), ['root', 'thread', 'info']);
  assert.deepEqual(kinds(inInfo, WIDE), ['root', 'thread']);
});

test('폭이 바뀌어도 연 대화는 같은 화면이다 — 읽던 자리 · 쓰던 글이 남는다', () => {
  assert.equal(screensOf(inThread, NARROW)[1].key, screensOf(inThread, WIDE)[1].key);
  assert.equal(screensOf(inThread, NARROW)[0].key, screensOf(inThread, WIDE)[0].key);
  assert.notEqual(screensOf(inThread, NARROW)[1].key, screensOf(follow(inThread, 'b'), NARROW)[1].key);
});

test('뒤로: 손님 정보 → 대화 → 목록. 대화는 화면에서 먼저 빠지고, 다 사라진 뒤에야 정리한다', () => {
  assert.deepEqual(back(inInfo), inThread);
  const moving = back(inThread);
  assert.deepEqual(kinds(moving), ['root']);
  assert.equal(moving.threadId, 'a');
  assert.equal(moving.leaving, 'moving');
  assert.equal(back(moving), moving);
  assert.equal(settled(moving).leaving, 'gone');
  assert.equal(settled(inThread), inThread);
});

test('목록이 다시 다 나타났을 때만 정리한다 — 앞서 시작한 다른 움직임의 끝(대화가 들어옴)으로는 닫지 않는다', () => {
  const moving = back(inThread);
  const [root, thread] = screensOf(inThread, NARROW);
  assert.equal(appeared(moving, thread.key), moving);
  assert.equal(appeared(moving, root.key).leaving, 'gone');
  // 처음 목록이 나타난 신호는 아무것도 닫지 않는다.
  assert.equal(appeared(inThread, root.key), inThread);
});

test('손님 정보를 보는 중 대화 내용이 없어지면 손님 정보도 내린다 — 뒤로 한 번이 헛돌지 않는다', () => {
  const lost = followRaw(inInfo, 'a', false);
  assert.deepEqual(lost, inThread);
  assert.equal(back(lost).leaving, 'moving');
  assert.equal(followRaw(inInfo, 'a', true), inInfo);
});

test('손님 정보 시트는 두 칸에서 이 화면을 보고 있을 때만 뜬다 — 다른 탭 위로 올라오지 않는다', () => {
  assert.equal(infoSheetOpen(inInfo, { split: true, visible: true }), true);
  assert.equal(infoSheetOpen(inInfo, { split: true, visible: false }), false);
  assert.equal(infoSheetOpen(inInfo, { split: false, visible: true }), false);
  assert.equal(infoSheetOpen(inThread, { split: true, visible: true }), false);
});

test('탭 다시 누르기는 손님 정보에서도 목록까지 한 번에 간다', () => {
  assert.deepEqual(kinds(toList(inInfo)), ['root']);
});

test('밀어서 뒤로: 사라진 화면만 정리하고, 늦게 온 앞 대화의 신호는 지금 대화를 닫지 않는다', () => {
  const [, thread, info] = screensOf(inInfo, NARROW);
  assert.deepEqual(dismissed(inInfo, info.key), inThread);
  assert.equal(dismissed(inThread, thread.key).leaving, 'gone');
  const next = follow(inThread, 'b');
  assert.equal(dismissed(next, thread.key), next);
  assert.equal(dismissed({ ...next, info: true }, info.key).info, true);
});

test('사용자가 닫은 대화는 움직이며 사라지고, 밖에서 비운 대화(회사 바꾸기 · 목록 주소)는 움직임 없이 바로 끊는다', () => {
  const closed = follow(settled(back(inThread)), null);
  assert.deepEqual(closed, NO_SCREENS);
  const emptied = follow(inInfo, null);
  assert.deepEqual(kinds(emptied), ['root']);
  assert.equal(emptied.cut, NO_SCREENS.cut + 1);
});

test('나가는 중에 같은 대화를 다시 열면 다시 쌓이고, 다른 대화를 열면 그 대화만 남는다', () => {
  assert.deepEqual(opened(back(inThread), 'a'), inThread);
  assert.deepEqual(follow(back(inThread), 'b'), { ...inThread, threadId: 'b' });
  // 알림으로 같은 대화를 열면 손님 정보가 덮고 있지 않다.
  assert.deepEqual(opened(inInfo, 'a'), inThread);
});

test('바뀐 것이 없으면 같은 값을 돌려준다(다시 그리지 않는다)', () => {
  assert.equal(follow(inThread, 'a'), inThread);
  assert.equal(opened(inThread, 'a'), inThread);
  assert.equal(opened(inThread, 'b'), inThread);
});
