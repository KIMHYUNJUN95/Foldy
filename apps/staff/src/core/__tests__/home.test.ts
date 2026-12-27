import assert from 'node:assert/strict';
import test from 'node:test';

import { homeScreen, isHomeScreen, reopensMenuPane } from '../home.ts';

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
