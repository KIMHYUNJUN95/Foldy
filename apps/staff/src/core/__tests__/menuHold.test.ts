import assert from 'node:assert/strict';
import test from 'node:test';

import { createMenuHold } from '../menuHold.ts';

test('메뉴가 사라지기를 기다리는 동안 앱의 누름을 막고, 끝나면 푼다', () => {
  const gate = createMenuHold();
  let told = 0;
  gate.subscribe(() => (told += 1));
  const release = gate.hold();
  assert.equal(gate.held(), true);
  release();
  assert.equal(gate.held(), false);
  assert.equal(told, 2);
});

test('둘이 겹쳐 기다려도 마지막이 끝나야 풀리고, 같은 것을 두 번 풀어도 남의 것은 풀지 않는다', () => {
  const gate = createMenuHold();
  const first = gate.hold();
  const second = gate.hold();
  first();
  first();
  assert.equal(gate.held(), true);
  second();
  assert.equal(gate.held(), false);
});

test('앱 화면에 손이 닿으면 떠 있다고 아는 메뉴에 알린다 — 그만 들으면 알리지 않는다', () => {
  const gate = createMenuHold();
  let closed = 0;
  const stop = gate.onTouch(() => (closed += 1));
  gate.touched();
  stop();
  gate.touched();
  assert.equal(closed, 1);
});
