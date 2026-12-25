import assert from 'node:assert/strict';
import test from 'node:test';

import { dragIntent, handleArea, inArea, menuRelease, panelMotion, revealShape, sheetRelease } from '../reveal.ts';

test('메뉴 폭 · 배율 · 막 — 웹 reveal.css 와 같다', () => {
  assert.deepEqual(revealShape(360), { width: 360 * 0.79, scale: 0.07, shade: 0.3 });
  assert.equal(revealShape(430).width, 306);
  assert.deepEqual(revealShape(700), { width: 306, scale: 0.04, shade: 0.23 });
});

test('끌기로 볼지 — 여는 쪽 가로 끌기만 잡고, 세로나 반대쪽은 놓아준다', () => {
  assert.equal(dragIntent(false, 5, 3), 'wait');
  assert.equal(dragIntent(false, 12, 3), 'drag');
  assert.equal(dragIntent(false, -12, 0), 'cancel');
  assert.equal(dragIntent(false, 10, 30), 'cancel');
  assert.equal(dragIntent(true, -12, 3), 'drag');
  assert.equal(dragIntent(true, 12, 3), 'cancel');
});

const closed = { open: false, width: 300, origin: 0, peak: 0, velocity: 0 };
test('메뉴 놓기 — 30% 를 넘거나 튕기면 바꾸고, 아니면 제자리로', () => {
  assert.equal(menuRelease({ ...closed, offset: 60, peak: 60 }).commit, false);
  assert.deepEqual([menuRelease({ ...closed, offset: 95, peak: 95 }).commit, menuRelease({ ...closed, offset: 95, peak: 95 }).open], [true, true]);
  assert.equal(menuRelease({ ...closed, offset: 30, peak: 30, velocity: 0.8 }).open, true);
  // 많이 끌었다가 되돌리며 튕기면 열지 않는다.
  assert.equal(menuRelease({ ...closed, offset: 120, peak: 200, velocity: -0.8 }).open, false);
  const opened = { ...closed, open: true, origin: 300 };
  assert.equal(menuRelease({ ...opened, offset: -100, peak: 100 }).open, false);
  assert.equal(menuRelease({ ...opened, offset: -40, peak: 40 }).open, true);
  // 움직이던 중에 잡아 끝까지 민 경우.
  assert.equal(menuRelease({ ...closed, origin: 270, offset: 30, peak: 30 }).open, true);
});

test('놓은 뒤 시간 — 가깝거나 빠를수록 짧고 정한 시간을 넘지 않는다', () => {
  assert.equal(panelMotion(300, 0, 420).duration, 420);
  assert.ok(panelMotion(40, 0, 420).duration < 250);
  assert.equal(panelMotion(300, 10, 420).duration, 150);
  assert.ok(panelMotion(300, 1, 420).bezier[1] > panelMotion(300, 0, 420).bezier[1]);
});

test('시트 놓기 — 1/4(적어도 80) 또는 아래로 튕김이면 닫고, 위로 튕기면 남는다', () => {
  assert.equal(sheetRelease(70, 0, 300).dismiss, false);
  assert.equal(sheetRelease(85, 0, 300).dismiss, true);
  assert.equal(sheetRelease(85, 0, 400).dismiss, false);
  assert.equal(sheetRelease(20, 0.6, 400).dismiss, true);
  assert.equal(sheetRelease(200, -0.6, 400).dismiss, false);
});

test('여는 손잡이 — 화면 왼쪽 끝(뒤로 손짓)은 비우고 햄버거 자리만', () => {
  const area = handleArea('web', 47);
  assert.equal(inArea(area, 10, 60), false);
  assert.equal(inArea(area, 40, 70), true);
  assert.equal(inArea(area, 200, 70), false);
  assert.equal(inArea(area, 40, 200), false);
  assert.equal(inArea(handleArea('rail', 0, 40), 40 + 39, 30), true);
});
