import assert from 'node:assert/strict';
import test from 'node:test';

import { DOUBLE_TAP_SCALE, dragged, fittedSize, MAX_SCALE, panLimit, pinched, pullCloses, settled, tapZoom, canPage, newPaging, pageZoomed, pagingAt, restingPage, sharpSource } from '../photoZoom.ts';

const PAGE = { width: 400, height: 800 };
const WIDE = { width: 4000, height: 3000 };
const REST = { scale: 1, x: 0, y: 0 };

test('사진이 화면에 들어가는 크기 — 크기를 아직 모르면 화면 전체로 본다', () => {
  assert.deepEqual(fittedSize(PAGE, WIDE), { width: 400, height: 300 });
  assert.deepEqual(fittedSize(PAGE, null), PAGE);
  assert.deepEqual(fittedSize(PAGE, { width: 0, height: 0 }), PAGE);
});

test('옮길 수 있는 끝 — 사진이 화면보다 작은 쪽은 움직이지 않는다', () => {
  assert.deepEqual(panLimit(PAGE, WIDE, 1), { x: 0, y: 0 });
  assert.deepEqual(panLimit(PAGE, WIDE, 2), { x: 200, y: 0 });
  assert.deepEqual(panLimit(PAGE, WIDE, 4), { x: 600, y: 200 });
});

test('두 손가락: 손가락 사이의 자리가 그대로 있다', () => {
  const next = pinched(REST, 2, 100, -50);
  assert.equal(next.scale, 2);
  // 화면의 (100, -50) 에 있던 점 = (점 × 배율 + 옮긴 값).
  assert.equal(100 * next.scale + next.x, 100);
  assert.equal(-50 * next.scale + next.y, -50);
});

test('두 손가락: 너무 작거나 크게는 안 된다', () => {
  assert.ok(pinched(REST, 0.01, 0, 0).scale >= 0.5);
  assert.ok(pinched({ scale: MAX_SCALE, x: 0, y: 0 }, 100, 0, 0).scale <= MAX_SCALE * 1.5);
});

test('손을 떼면: 작아졌으면 제자리, 너무 크면 최대로, 벗어났으면 끝으로', () => {
  assert.deepEqual(settled({ scale: 0.7, x: 30, y: 40 }, PAGE, WIDE), REST);
  assert.equal(settled({ scale: MAX_SCALE * 1.3, x: 0, y: 0 }, PAGE, WIDE).scale, MAX_SCALE);
  assert.deepEqual(settled({ scale: 2, x: 999, y: -999 }, PAGE, WIDE), { scale: 2, x: 200, y: 0 });
  assert.deepEqual(settled({ scale: 2, x: -20, y: 0 }, PAGE, WIDE), { scale: 2, x: -20, y: 0 });
});

test('두 번 두드리기: 두드린 곳을 크게, 다시 두드리면 처음으로', () => {
  const zoomed = tapZoom(REST, 100, 0, PAGE, WIDE);
  assert.equal(zoomed.scale, DOUBLE_TAP_SCALE);
  assert.equal(zoomed.x, 100 - 100 * DOUBLE_TAP_SCALE);
  assert.deepEqual(tapZoom(zoomed, 0, 0, PAGE, WIDE), REST);
  // 사진 밖(위아래 빈 곳)을 두드려도 사진이 화면 밖으로 나가지 않는다.
  assert.equal(tapZoom(REST, 0, 390, PAGE, WIDE).y, 0);
});

test('끝을 넘겨 끌면 무거워지고, 돌아오는 쪽은 그대로', () => {
  assert.equal(dragged(0, 10, 200), 10);
  assert.ok(dragged(200, 10, 200) < 210);
  assert.ok(dragged(-200, -10, 200) > -210);
  assert.equal(dragged(210, -10, 200), 200);
});

test('아래로 밀어 닫기: 충분히 내렸거나 빠르게 튕겼을 때만', () => {
  assert.equal(pullCloses(130, 0), true);
  assert.equal(pullCloses(40, 1200), true);
  assert.equal(pullCloses(40, 100), false);
  // 내렸다가 위로 되돌리며 놓았다 — 닫지 않는다.
  assert.equal(pullCloses(130, -600), false);
  assert.equal(pullCloses(-200, -2000), false);
  assert.equal(pullCloses(5, 2000), false);
});

test('확대한 채 화면을 돌렸다가 되돌려도 넘기기가 잠기지 않는다', () => {
  const start = newPaging(400);
  assert.equal(canPage(start), true);
  const zoomed = pageZoomed(start, start.turn, 0, true);
  assert.equal(canPage(zoomed), false);
  const turned = pagingAt({ ...zoomed, pinching: true }, 800);
  assert.equal(canPage(turned), true);
  const back = pagingAt(turned, 400);
  assert.equal(canPage(back), true);
  // 돌리기 전 쪽에서 늦게 온 신호는 버린다.
  assert.equal(canPage(pageZoomed(back, zoomed.turn, 0, true)), true);
  assert.equal(pagingAt(back, 400), back);
  assert.equal(canPage(pageZoomed(pageZoomed(back, back.turn, 0, true), back.turn, 0, false)), true);
});

test('두 손가락이 닿은 동안은 넘기지 않는다', () => {
  assert.equal(canPage({ ...newPaging(400), pinching: true }), false);
});

test('선명한 사진: 확대한 뒤에만 겹치고, 실패한 주소는 다시 겹치지 않는다', () => {
  assert.equal(sharpSource('a', false, null), null);
  assert.equal(sharpSource('a', true, null), 'a');
  assert.equal(sharpSource('a', true, 'a'), null);
  assert.equal(sharpSource('b', true, 'a'), 'b');
  assert.equal(sharpSource(null, true, null), null);
});

test('멈춘 자리의 쪽: 딱 맞을 때만', () => {
  assert.equal(restingPage(800, 400), 2);
  assert.equal(restingPage(799.6, 400), 2);
  assert.equal(restingPage(800.4, 400), 2);
  assert.equal(restingPage(0, 400), 0);
  assert.equal(restingPage(600, 400), null);
  assert.equal(restingPage(-30, 400), null);
  assert.equal(restingPage(0, 0), null);
});

test('확대한 쪽의 「풀림」만 받는다', () => {
  const zoomed = pageZoomed(newPaging(400), 0, 1, true);
  assert.equal(pageZoomed(zoomed, 0, 0, false), zoomed);
  assert.equal(pageZoomed(zoomed, 0, 2, false), zoomed);
  assert.equal(canPage(pageZoomed(zoomed, 0, 1, false)), true);
});
