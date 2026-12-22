import assert from 'node:assert/strict';
import test from 'node:test';

import { buildFakeMessages, fakeThread, fakeThreadList } from '../data/fakeThread.ts';
import { buildRows, dayKeyOf, toInvertedRows } from '../data/rows.ts';
import type { FakeMessage } from '../data/fakeThread.ts';

const message = (id: string, kind: FakeMessage['kind'], sentAt: number): FakeMessage => ({ id, kind, text: id, sentAt });

test('가짜 메시지: 300개 · 고유 id · 시간순 · 매번 같은 결과', () => {
  const messages = buildFakeMessages();
  assert.equal(messages.length, 300);
  assert.equal(new Set(messages.map((item) => item.id)).size, 300);
  for (let index = 1; index < messages.length; index += 1) {
    assert.ok(messages[index].sentAt >= messages[index - 1].sentAt);
  }
  assert.deepEqual(buildFakeMessages(), messages);
});

test('가짜 메시지: 세 종류와 짧은 글 · 긴 글 · 여러 줄이 모두 있다', () => {
  const messages = buildFakeMessages();
  assert.deepEqual([...new Set(messages.map((item) => item.kind))].sort(), ['guest', 'note', 'staff']);
  assert.ok(messages.some((item) => item.text.length <= 10));
  assert.ok(messages.some((item) => item.text.length >= 150));
  assert.ok(messages.some((item) => item.text.includes('\n')));
});

test('가짜 메시지: 여러 날에 걸쳐 있다', () => {
  const days = new Set(buildFakeMessages().map((item) => dayKeyOf(item.sentAt, fakeThread.timeZone)));
  assert.ok(days.size >= 5, `days=${days.size}`);
});

test('가짜 목록: 첫 줄이 열려 있는 대화다', () => {
  assert.equal(fakeThreadList[0].id, fakeThread.id);
  assert.equal(new Set(fakeThreadList.map((item) => item.id)).size, fakeThreadList.length);
});

test('dayKeyOf: UTC 가 아니라 주어진 시간대의 날짜', () => {
  const at = Date.UTC(2026, 10, 2, 15, 30); // 도쿄 11/3 00:30
  assert.equal(dayKeyOf(at, 'Asia/Tokyo'), '2026-11-03');
  assert.equal(dayKeyOf(at, 'UTC'), '2026-11-02');
  assert.equal(dayKeyOf(at, 'America/Los_Angeles'), '2026-11-02');
});

test('buildRows: 날짜가 바뀔 때마다 구분 줄이 메시지 앞에 온다', () => {
  const base = Date.UTC(2026, 10, 2, 14, 0); // 도쿄 23:00
  const rows = buildRows(
    [message('a', 'guest', base), message('b', 'guest', base + 30 * 60_000), message('c', 'staff', base + 90 * 60_000)],
    'Asia/Tokyo',
  );
  assert.deepEqual(
    rows.map((row) => row.id),
    ['day-2026-11-02', 'a', 'b', 'day-2026-11-03', 'c'],
  );
});

test('buildRows: 같은 사람이 5분 안에 이어 보내면 한 묶음', () => {
  const base = Date.UTC(2026, 10, 2, 1, 0);
  const rows = buildRows(
    [
      message('a', 'guest', base),
      message('b', 'guest', base + 2 * 60_000),
      message('c', 'guest', base + 20 * 60_000), // 5분 넘음
      message('d', 'staff', base + 21 * 60_000), // 보낸 쪽 바뀜
      message('e', 'note', base + 22 * 60_000), // 메모는 직원 글과 따로
    ],
    'Asia/Tokyo',
  ).filter((row) => row.type === 'message');
  assert.deepEqual(
    rows.map((row) => [row.id, row.groupStart, row.groupEnd]),
    [
      ['a', true, false],
      ['b', false, true],
      ['c', true, true],
      ['d', true, true],
      ['e', true, true],
    ],
  );
});

test('buildRows: 날짜가 바뀌면 5분 안이어도 묶음이 끊긴다', () => {
  const base = Date.UTC(2026, 10, 2, 14, 58); // 도쿄 23:58
  const rows = buildRows([message('a', 'guest', base), message('b', 'guest', base + 4 * 60_000)], 'Asia/Tokyo');
  assert.deepEqual(
    rows.map((row) => (row.type === 'message' ? [row.id, row.groupStart, row.groupEnd] : row.id)),
    [
      'day-2026-11-02',
      ['a', true, true],
      'day-2026-11-03',
      ['b', true, true],
    ],
  );
});

test('buildRows: 줄 id 가 모두 다르다(300개)', () => {
  const rows = buildRows(buildFakeMessages(), fakeThread.timeZone);
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
  assert.equal(rows.filter((row) => row.type === 'message').length, 300);
});

test('toInvertedRows: 최신이 0번이고 원본은 그대로', () => {
  const rows = buildRows(buildFakeMessages(5), fakeThread.timeZone);
  const snapshot = rows.map((row) => row.id);
  const inverted = toInvertedRows(rows);
  assert.equal(inverted[0].id, 'm-5');
  assert.equal(inverted[inverted.length - 1].type, 'day');
  assert.deepEqual(
    rows.map((row) => row.id),
    snapshot,
  );
});
