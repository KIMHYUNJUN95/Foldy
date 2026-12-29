import assert from 'node:assert/strict';
import test from 'node:test';

import { homeCanSwitch, homeScreen, isHomeScreen, matchHome, reopensMenuPane, swapHome } from '../home.ts';

const row = (id: string, href = `/mobile/${id}`) => ({ id, href });
const HOME = row('home', '/mobile');

test('첫 화면은 하단 탭의 순서와 상관없이 홈', () => {
  assert.deepEqual(homeScreen([HOME, row('cleaning')], 'menu'), { id: 'home', menuHref: '' });
  assert.deepEqual(homeScreen([row('handoffs'), row('cleaning'), HOME], 'menu'), { id: 'home', menuHref: '' });
});

test('홈이 하단 탭에 없거나 탭이 하나도 없으면 메뉴 자리에서 홈을 연다', () => {
  assert.deepEqual(homeScreen([row('handoffs'), row('cleaning')], 'menu'), { id: 'menu', menuHref: '/mobile' });
  assert.deepEqual(homeScreen([], 'menu'), { id: 'menu', menuHref: '/mobile' });
});

test('지금 홈인가 — 홈 탭이거나, 메뉴 자리 · 방금 뺀 탭이 홈 주소일 때', () => {
  const inTabs = homeScreen([row('a'), HOME], 'menu');
  assert.equal(isHomeScreen(inTabs, 'home', undefined), true);
  assert.equal(isHomeScreen(inTabs, 'a', '/mobile/a'), false);
  const inMenu = homeScreen([row('a')], 'menu');
  assert.equal(isHomeScreen(inMenu, 'menu', '/mobile'), true);
  assert.equal(isHomeScreen(inMenu, 'menu', '/mobile?x=1'), true);
  assert.equal(isHomeScreen(inMenu, 'menu', '/mobile/board'), false);
  assert.equal(isHomeScreen(inMenu, 'home', '/mobile'), true);
  assert.equal(isHomeScreen(inMenu, 'a', undefined), false);
});

test('홈으로 갈 때 — 메뉴 자리에 다른 화면이 있으면 새로 연다(뒤로가 맴돌지 않게)', () => {
  const inMenu = homeScreen([row('a')], 'menu');
  assert.equal(reopensMenuPane(inMenu, '/mobile/board'), true);
  // 아직 한 번도 열지 않은 자리.
  assert.equal(reopensMenuPane(inMenu, ''), true);
  assert.equal(reopensMenuPane(inMenu, undefined), true);
  // 이미 홈이면 그대로 — 새로 열면 읽던 홈이 처음부터 다시 열린다.
  assert.equal(reopensMenuPane(inMenu, '/mobile'), false);
  // 홈이 하단 탭에 있으면 메뉴 자리는 건드리지 않는다.
  assert.equal(reopensMenuPane(homeScreen([HOME], 'menu'), '/mobile/board'), false);
});

test('네이티브 홈 — 하단 탭에 없어도 제 자리를 갖고, 홈 첫 화면만 연다', () => {
  assert.deepEqual(homeScreen([row('a')], 'menu', true), { id: 'home', menuHref: '' });
  assert.deepEqual(matchHome('/mobile'), { target: null });
  assert.equal(matchHome('/mobile/board'), null);
});

test('쓰는 중에 스위치가 바뀌면 — 하던 일이 있으면 미룬다', () => {
  const free = { toNative: true, path: '/mobile', sheet: false, keyboard: false };
  assert.equal(homeCanSwitch(free), true);
  assert.equal(homeCanSwitch({ ...free, path: undefined }), true);
  assert.equal(homeCanSwitch({ ...free, path: '/mobile/account' }), false);
  assert.equal(homeCanSwitch({ ...free, sheet: true }), false);
  assert.equal(homeCanSwitch({ ...free, keyboard: true }), false);
  assert.equal(homeCanSwitch({ ...free, toNative: false, path: undefined, sheet: true }), false);
  assert.equal(homeCanSwitch({ ...free, toNative: false, path: undefined }), true);
});

test('홈 자리 바꾸기 — 홈이 하단 탭에 있으면 자리는 그대로, 그 자리의 옛 표시만 지운다', () => {
  const base = { tabs: [HOME, row('a')], menuPane: 'menu', menuPath: undefined, active: 'a', opened: ['home', 'a'] };
  for (const toNative of [true, false]) {
    assert.deepEqual(swapHome({ ...base, toNative }), { active: 'a', opened: ['home', 'a'], cleared: ['home'], menuHref: null });
  }
});

test('홈 자리 바꾸기 — 홈이 메뉴 자리에 뜨던 사람', () => {
  const base = { tabs: [row('a')], menuPane: 'menu' };
  // 보던 웹 홈 → 네이티브 홈. 메뉴 자리는 비운다.
  assert.deepEqual(swapHome({ ...base, toNative: true, active: 'menu', opened: ['menu', 'a'], menuPath: '/mobile' }), {
    active: 'home', opened: ['home', 'a'], cleared: ['menu'], menuHref: '',
  });
  // 메뉴 자리에 다른 화면을 보고 있으면 건드리지 않는다.
  assert.deepEqual(swapHome({ ...base, toNative: true, active: 'menu', opened: ['menu'], menuPath: '/mobile/board' }), {
    active: 'menu', opened: ['menu'], cleared: [], menuHref: null,
  });
  // 보던 네이티브 홈 → 웹 홈. 메뉴 자리를 홈으로 새로 연다.
  assert.deepEqual(swapHome({ ...base, toNative: false, active: 'home', opened: ['home', 'menu'], menuPath: '/mobile/board' }), {
    active: 'menu', opened: ['menu'], cleared: ['home', 'menu'], menuHref: '/mobile',
  });
  // 다른 화면을 보고 있으면 메뉴 자리를 뺏지 않는다.
  assert.deepEqual(swapHome({ ...base, toNative: false, active: 'menu', opened: ['home', 'menu'], menuPath: '/mobile/board' }), {
    active: 'menu', opened: ['menu'], cleared: ['home'], menuHref: null,
  });
});
