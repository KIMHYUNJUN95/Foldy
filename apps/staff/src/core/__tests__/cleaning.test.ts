import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CLEANING_LIVE_EVENT, CLEANING_LIVE_KIND, cleaningLiveTopic, isCleaningSignal, CLEANING_BOARD_HREF, MY_ROOMS_HREF, MY_ROOMS_SCREEN_ID, OLD_WORK_LIST_HREF, SHIFT_HREF, lostFoundHref, maintenanceHref, matchMyRooms, myRoomsSwap } from '../cleaning.ts';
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
