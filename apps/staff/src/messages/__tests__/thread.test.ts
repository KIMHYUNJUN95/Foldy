import assert from 'node:assert/strict';
import { test } from 'node:test';

import { deferred, tick } from '../../core/__tests__/helpers';
import { createKeyedSingleFlight, mediaExpired, mergeThread } from '../thread';
import { messageOf, threadOf } from './fixtures';

const image = (thumb: string) => ({ sourceUrl: 'https://a0.muscache.com/im/pictures/x.jpg', thumb, full: thumb, fallback: null, stored: true, unavailable: false });

test('다시 읽은 대화 — 바뀐 것이 없으면 보던 객체 그대로', () => {
  const prev = threadOf(1);
  assert.equal(mergeThread(prev, threadOf(1)), prev);
});

test('다시 읽은 대화 — 새 글만 붙고 보던 글은 같은 객체', () => {
  const prev = threadOf(1);
  const next = mergeThread(prev, threadOf(1, { messages: [messageOf(1), messageOf(2), messageOf(3)] }));
  assert.notEqual(next, prev);
  assert.equal(next.messages[0], prev.messages[0]);
  assert.equal(next.messages.length, 3);
});

test('사진 주소만 새로 서명됐으면 보던 사진을 그대로 둔다(깜빡이지 않게)', () => {
  const prev = threadOf(1, { messages: [messageOf(1, { images: [image('https://signed/old')] })] });
  const next = mergeThread(prev, threadOf(1, { messages: [messageOf(1, { images: [image('https://signed/new')] })] }));
  assert.equal(next, prev);
});

test('만료된 사진 — 주소를 새로 받아야 하면 새 주소로 바꾼다', () => {
  const prev = threadOf(1, { messages: [messageOf(1, { images: [image('https://signed/old')] })] });
  const next = mergeThread(prev, threadOf(1, { messages: [messageOf(1, { images: [image('https://signed/new')] })] }), { freshMedia: true });
  assert.equal(next.messages[0].images[0].thumb, 'https://signed/new');
});

test('다른 대화면 새 것을 그대로', () => {
  const next = threadOf(2);
  assert.equal(mergeThread(threadOf(1), next), next);
});

test('사진 주소 만료 판정 — 끝나기 조금 전부터 만료로 본다', () => {
  const at = '2026-12-23T03:30:00.000Z';
  assert.equal(mediaExpired(at, Date.parse('2026-12-23T03:00:00.000Z')), false);
  assert.equal(mediaExpired(at, Date.parse('2026-12-23T03:29:30.000Z')), true);
  assert.equal(mediaExpired(at, Date.parse('2026-12-23T04:00:00.000Z')), true);
  assert.equal(mediaExpired(null, 0), false);
  assert.equal(mediaExpired('not a date', 0), true);
});

test('같은 대화 읽기는 하나로 — 진행 중에 또 불리면 끝난 뒤 한 번 더 읽고 마지막 것만 반영', async () => {
  const gates = [deferred<string>(), deferred<string>()];
  let calls = 0;
  const applied: string[] = [];
  const read = createKeyedSingleFlight<string, string>(
    () => gates[calls++].promise,
    (_key, value) => applied.push(value),
    () => true,
  );
  const first = read('a');
  const second = read('a');
  assert.equal(first, second);
  gates[0].resolve('old');
  await tick();
  assert.deepEqual(applied, []);
  gates[1].resolve('new');
  await first;
  assert.deepEqual(applied, ['new']);
  assert.equal(calls, 2);
});

test('다른 대화로 옮겼으면 늦게 온 응답을 반영하지 않는다', async () => {
  const gate = deferred<string>();
  const applied: string[] = [];
  let current = 'a';
  const read = createKeyedSingleFlight<string, string>(() => gate.promise, (_key, value) => applied.push(value), (key) => key === current);
  const flight = read('a');
  current = 'b';
  gate.resolve('late');
  await flight;
  assert.deepEqual(applied, []);
});
