import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CLEANING_BOARD_SCREEN_ID, CLEANING_LIVE_EVENT, CLEANING_LIVE_KIND, CLEANING_RECORDS_HREF, cleaningBoardSwap, cleaningLiveTopic, isCleaningSignal, isLiveSignal, matchCleaningBoard, CLEANING_BOARD_HREF, MY_ROOMS_HREF, MY_ROOMS_SCREEN_ID, OLD_WORK_LIST_HREF, SHIFT_HREF, lostFoundHref, maintenanceHref, matchMyRooms, myRoomsSwap } from '../cleaning.ts';
import { openNatives, resolveHref, servedRoutes } from '../nativeRoutes.ts';

const route = { id: MY_ROOMS_SCREEN_ID, server: 'my-rooms', match: matchMyRooms };
const kindOf = (href: string) => resolveHref(href, [route]).kind;

test('「오늘 내 방」 주소만 네이티브다 — 쿼리 · 끝 빗금이 붙어도', () => {
  for (const href of [MY_ROOMS_HREF, `${MY_ROOMS_HREF}/`, `${MY_ROOMS_HREF}?from=home`, `${MY_ROOMS_HREF}#top`]) {
    assert.deepEqual(resolveHref(href, [route]).kind, 'native', href);
  }
  const to = resolveHref(`${MY_ROOMS_HREF}?from=home`, [route]);
  assert.deepEqual(to, { kind: 'native', screen: MY_ROOMS_SCREEN_ID, target: null, search: '?from=home' });
});

test('예전 목록 · 현황판 · 기록 · 신고 · 시프트 신청은 웹이다', () => {
  const web = [
    SHIFT_HREF,
    `${SHIFT_HREF}/`,
    `${MY_ROOMS_HREF}/x`,
    `${SHIFT_HREF}/todayx`,
    CLEANING_BOARD_HREF,
    OLD_WORK_LIST_HREF,
    `${CLEANING_BOARD_HREF}?date=2027-01-01`,
    `${CLEANING_BOARD_HREF}?work=1&date=2027-01-01`,
    `${CLEANING_BOARD_HREF}/records`,
    `${CLEANING_BOARD_HREF}?next=${encodeURIComponent(MY_ROOMS_HREF)}`,
    lostFoundHref('s1'),
    maintenanceHref('s1'),
    '/mobile/attendance',
    '/mobile',
    `//evil.example${MY_ROOMS_HREF}`,
    `https://evil.example${MY_ROOMS_HREF}`,
  ];
  for (const href of web) assert.equal(kindOf(href), 'web', href);
});

test('신고 주소에는 기록 id 만 싣는다', () => {
  assert.equal(lostFoundHref('a b'), '/mobile/lost-found/new?sessionId=a%20b');
  assert.equal(maintenanceHref('s1'), '/mobile/maintenance/new?sessionId=s1');
});

test('서버 스위치(my-rooms)가 꺼져 있으면 웹이다', () => {
  assert.deepEqual(servedRoutes([route], ['home', 'attendance']), []);
  assert.deepEqual(servedRoutes([route], undefined), []);
  assert.deepEqual(servedRoutes([route], ['my-rooms']), [route]);
  assert.equal(resolveHref(MY_ROOMS_HREF, servedRoutes([route], [])).kind, 'web');
});

test('메뉴에 「오늘 내 방」이 있는 사람에게만 켜진다 — 홈 「청소」 줄만으로는 켜지지 않는다', () => {
  assert.deepEqual(openNatives([route], [{ id: 'my-rooms', href: MY_ROOMS_HREF }]), [route]);
  assert.deepEqual(openNatives([route], [{ id: 'cleaning', href: MY_ROOMS_HREF }]), []);
  assert.deepEqual(openNatives([route], [{ id: 'my-rooms', href: CLEANING_BOARD_HREF }]), []);
});

test('스위치가 바뀌면: 보고 있거나 쓰는 중이면 미루고, 아니면 자리를 닫는다', () => {
  const base = { toNative: true, active: 'home', activePath: undefined, path: undefined, sheet: false, writing: false, opened: ['home', MY_ROOMS_SCREEN_ID] };
  assert.deepEqual(myRoomsSwap(base), ['home']);
  assert.equal(myRoomsSwap({ ...base, active: MY_ROOMS_SCREEN_ID }), null);
  assert.equal(myRoomsSwap({ ...base, active: 'menu', activePath: `${MY_ROOMS_HREF}?x=1` }), null);
  assert.equal(myRoomsSwap({ ...base, writing: true }), null);
  assert.equal(myRoomsSwap({ ...base, sheet: true }), null);
  assert.deepEqual(myRoomsSwap({ ...base, toNative: false }), ['home']);
  assert.equal(myRoomsSwap({ ...base, toNative: false, active: MY_ROOMS_SCREEN_ID, writing: true }), null);
});

test('실시간 주제 · 이벤트 · 종류는 웹과 같은 글자다', () => {
  const web = (path: string) => readFileSync(new URL(`../../../../../${path}`, import.meta.url), 'utf8');
  const live = web('src/lib/beds24-live.ts');
  assert.ok(live.includes(`BEDS24_LIVE_EVENT = "${CLEANING_LIVE_EVENT}"`));
  assert.ok(live.includes('return `beds24-live:${organizationId}`'));
  assert.equal(cleaningLiveTopic('o1'), 'beds24-live:o1');
  assert.ok(web('src/app/mobile/shift/today/page.tsx').includes(`LIVE_KINDS = ["${CLEANING_LIVE_KIND}"]`));
  assert.ok(web('src/lib/cleaning-assign/live.ts').includes(`"${CLEANING_LIVE_KIND}"`));
  assert.equal(isCleaningSignal({ kind: 'cleaning_assign' }), true);
  assert.equal(isCleaningSignal({ kind: 'reservation' }), false);
  // 종류가 없는 신호는 받는다(홈과 같다).
  assert.equal(isCleaningSignal(null), true);
});

const board = { id: CLEANING_BOARD_SCREEN_ID, server: 'cleaning', match: matchCleaningBoard };
const boardKind = (href: string) => resolveHref(href, [route, board]).kind;

test('「청소 현황」은 쿼리가 없는 주소만 네이티브다', () => {
  for (const href of [CLEANING_BOARD_HREF, `${CLEANING_BOARD_HREF}/`, `${CLEANING_BOARD_HREF}?`, `${CLEANING_BOARD_HREF}#top`]) assert.equal(boardKind(href), 'native', href);
  const to = resolveHref(CLEANING_BOARD_HREF, [route, board]);
  assert.equal(to.kind === 'native' && to.screen, CLEANING_BOARD_SCREEN_ID);
});

test('「청소 현황」: 예전 목록 · 날짜 · 모르는 쿼리 · 기록은 웹이다', () => {
  for (const href of [
    OLD_WORK_LIST_HREF,
    `${CLEANING_BOARD_HREF}?date=2027-03-04`,
    `${CLEANING_BOARD_HREF}?date=2027-03-03`,
    `${CLEANING_BOARD_HREF}?error=forbidden`,
    `${CLEANING_BOARD_HREF}?started=1`,
    `${CLEANING_BOARD_HREF}?x=1#top`,
    CLEANING_RECORDS_HREF,
    `${CLEANING_BOARD_HREF}/records?month=2027-03`,
    `${CLEANING_BOARD_HREF}/abc`,
  ])
    assert.equal(boardKind(href), 'web', href);
  // 「오늘 내 방」 주소는 현황판이 받지 않는다.
  assert.equal(matchCleaningBoard(MY_ROOMS_HREF), null);
});

test('「청소 현황」: 스위치가 꺼져 있거나 메뉴에 「청소」 줄이 없으면 웹이다', () => {
  assert.equal(resolveHref(CLEANING_BOARD_HREF, servedRoutes([route, board], ['my-rooms'])).kind, 'web');
  assert.equal(resolveHref(CLEANING_BOARD_HREF, servedRoutes([route, board], ['cleaning'])).kind, 'native');
  // 배정 권한이 있는 사람에게만 `/mobile/cleaning` 을 가리키는 「청소」 줄이 온다.
  assert.deepEqual(openNatives([board], [{ id: 'cleaning', href: CLEANING_BOARD_HREF }]), [board]);
  // 스태프의 홈 「청소」 줄은 「오늘 내 방」을 가리킨다 — 현황판을 열지 않는다.
  assert.deepEqual(openNatives([board], [{ id: 'cleaning', href: MY_ROOMS_HREF }]), []);
  assert.deepEqual(openNatives([board], [{ id: 'cleaning', href: OLD_WORK_LIST_HREF }]), []);
  assert.deepEqual(openNatives([board], [{ id: 'my-rooms', href: MY_ROOMS_HREF }]), []);
  assert.deepEqual(openNatives([board], []), []);
});

test('「청소 현황」: 스위치가 바뀌면 보고 있거나 저장하는 중이면 미룬다', () => {
  const base = { toNative: true, active: 'home', activePath: undefined, path: undefined, sheet: false, writing: false, opened: ['home', CLEANING_BOARD_SCREEN_ID, MY_ROOMS_SCREEN_ID] };
  assert.deepEqual(cleaningBoardSwap(base), ['home', MY_ROOMS_SCREEN_ID]);
  assert.equal(cleaningBoardSwap({ ...base, active: CLEANING_BOARD_SCREEN_ID }), null);
  assert.equal(cleaningBoardSwap({ ...base, active: 'menu', activePath: OLD_WORK_LIST_HREF }), null);
  assert.equal(cleaningBoardSwap({ ...base, writing: true }), null);
  assert.equal(cleaningBoardSwap({ ...base, sheet: true }), null);
  assert.deepEqual(cleaningBoardSwap({ ...base, toNative: false }), ['home', MY_ROOMS_SCREEN_ID]);
});

test('응답이 준 종류의 신호에만 다시 읽는다', () => {
  assert.equal(isLiveSignal({ kind: 'cleaning_assign' }, ['cleaning_assign', 'reservations']), true);
  assert.equal(isLiveSignal({ kind: 'reservations' }, ['cleaning_assign', 'reservations']), true);
  assert.equal(isLiveSignal({ kind: 'messages' }, ['cleaning_assign', 'reservations']), false);
  assert.equal(isLiveSignal({ kind: 'reservations' }, ['cleaning_assign']), false);
  // 종류가 없는 신호는 받는다.
  assert.equal(isLiveSignal({}, []), true);
  assert.equal(isLiveSignal(null, ['x']), true);
});
