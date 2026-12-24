import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createLiveBatcher } from '../live';
import { ID } from './fixtures';

function setup(maxKeys = 3) {
  const timers: (() => void)[] = [];
  const log: string[] = [];
  const batcher = createLiveBatcher({
    maxKeys,
    flushMs: 250,
    setTimer: (fn) => timers.push(fn),
    clearTimer: () => undefined,
    onRows: (ids) => log.push(`rows:${ids.map((id) => Number(id.slice(-3))).join(',')}`),
    onReload: () => log.push('reload'),
    onThread: () => log.push('thread'),
  });
  const fire = () => timers.splice(0).forEach((fn) => fn());
  return { batcher, log, timers, fire };
}

test('신호 묶기 — 잇달아 온 신호는 한 번의 줄 읽기로, 같은 대화는 한 번만', () => {
  const { batcher, log, timers, fire } = setup();
  batcher.push({ listId: ID(1), thread: false });
  batcher.push({ listId: ID(2), thread: false });
  batcher.push({ listId: ID(1), thread: false });
  assert.equal(timers.length, 1);
  assert.deepEqual(log, []);
  fire();
  assert.deepEqual(log, ['rows:1,2']);
});

test('한도를 넘게 쌓이면 줄 읽기 대신 목록을 통째로 다시 읽는다', () => {
  const { batcher, log, fire } = setup(3);
  for (const n of [1, 2, 3, 4]) batcher.push({ listId: ID(n), thread: false });
  fire();
  assert.deepEqual(log, ['reload']);
});

test('열린 대화 신호는 대화 다시 읽기 한 번으로 묶인다 — 목록 신호가 없으면 줄 읽기는 없다', () => {
  const { batcher, log, fire } = setup();
  batcher.push({ listId: null, thread: true });
  batcher.push({ listId: null, thread: true });
  fire();
  assert.deepEqual(log, ['thread']);
});

test('비우면 쌓인 신호를 버린다(회사 바꾸기 · 로그아웃)', () => {
  const { batcher, log, fire } = setup();
  batcher.push({ listId: ID(1), thread: true });
  batcher.clear();
  fire();
  assert.deepEqual(log, []);
});
