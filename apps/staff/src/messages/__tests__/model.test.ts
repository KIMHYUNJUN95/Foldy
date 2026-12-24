import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  bookingStateCategory,
  compareRows,
  emptyKind,
  filterKeyOf,
  liveRowState,
  normalizeSearchQuery,
  onceOpener,
  placeLabel,
  statusIncludesDone,
  tokyoDateKey,
  waitingMinutes,
} from '../model';
import { rowOf } from './fixtures';

const NOW = new Date('2026-12-23T03:00:00.000Z');

test('열린 대화가 처리 끝보다 먼저, 그 안에서는 최근 글이 먼저', () => {
  const rows = [
    rowOf(1, { status: 'done', lastMessageAt: '2026-12-23T09:00:00.000Z' }),
    rowOf(2, { lastMessageAt: '2026-12-23T01:00:00.000Z' }),
    rowOf(3, { lastMessageAt: '2026-12-23T02:00:00.000Z' }),
    rowOf(4, { lastMessageAt: null }),
  ];
  assert.deepEqual(
    [...rows].sort(compareRows).map((row) => row.id.slice(-1)),
    ['3', '2', '4', '1'],
  );
});

test('나중에 보기 시각이 지났으면 답 기다림으로 본다', () => {
  assert.equal(liveRowState(rowOf(1, { status: 'snoozed', snoozeUntil: '2026-12-23T04:00:00.000Z' }), NOW), 'snoozed');
  assert.equal(liveRowState(rowOf(1, { status: 'snoozed', snoozeUntil: '2026-12-23T02:00:00.000Z' }), NOW), 'awaiting');
  assert.equal(liveRowState(rowOf(1, { status: 'done' }), NOW), 'done');
});

test('기다린 시간 — 답했거나 끝났거나 미뤘으면 0', () => {
  assert.equal(waitingMinutes(rowOf(1, { lastGuestAt: '2026-12-23T01:30:00.000Z' }), NOW), 90);
  assert.equal(waitingMinutes(rowOf(1, { lastGuestAt: '2026-12-23T01:30:00.000Z', lastReplyAt: '2026-12-23T02:00:00.000Z' }), NOW), 0);
  assert.equal(waitingMinutes(rowOf(1, { status: 'done' }), NOW), 0);
  assert.equal(waitingMinutes(rowOf(1, { status: 'snoozed', snoozeUntil: '2026-12-23T05:00:00.000Z' }), NOW), 0);
  assert.equal(waitingMinutes(rowOf(1, { lastGuestAt: null }), NOW), 0);
});

test('도쿄 날짜 — UTC 15시가 넘으면 다음 날', () => {
  assert.equal(tokyoDateKey(new Date('2026-12-23T14:59:00.000Z')), '2026-12-23');
  assert.equal(tokyoDateKey(new Date('2026-12-23T15:00:00.000Z')), '2026-12-24');
});

test('예약 상태 묶음 — 문의 · 요청 · 묵는 중', () => {
  assert.equal(bookingStateCategory(rowOf(1, { bookingStatus: 'inquiry' }), NOW), 'inquiry');
  assert.equal(bookingStateCategory(rowOf(1, { bookingStatus: 'request' }), NOW), 'request');
  assert.equal(bookingStateCategory(rowOf(1), NOW), 'staying');
  assert.equal(bookingStateCategory(rowOf(1, { checkInDate: '2026-12-24' }), NOW), 'other');
  assert.equal(bookingStateCategory(rowOf(1, { bookingStatus: 'cancelled' }), NOW), 'other');
});

test('필터 · 검색어', () => {
  assert.equal(statusIncludesDone('done'), true);
  assert.equal(statusIncludesDone('all'), true);
  assert.equal(statusIncludesDone('awaiting'), false);
  assert.equal(filterKeyOf({ status: 'awaiting', building: null, channel: 'all' }), 'awaiting|all|');
  assert.equal(normalizeSearchQuery('  a  '), null);
  assert.equal(normalizeSearchQuery('  kim   min '), 'kim min');
  assert.equal(normalizeSearchQuery('가'.repeat(80))?.length, 60);
});

test('건물 · 방 이름 — 방 이름이 건물 이름으로 시작하면 겹치지 않게', () => {
  assert.equal(placeLabel('Building A', 'Building A 201'), 'Building A · 201');
  assert.equal(placeLabel('Building A', '201'), 'Building A · 201');
  assert.equal(placeLabel('Building A', 'Building A'), 'Building A');
  assert.equal(placeLabel(null, '201'), '201');
  assert.equal(placeLabel(null, null), '');
});

test('기본 상태 필터는 웹 화면과 같은 「전체」다', async () => {
  const { DEFAULT_FILTER } = await import('../model');
  assert.deepEqual(DEFAULT_FILTER, { status: 'all', building: null, channel: 'all' });
});

test('두 칸(목록 | 대화)은 웹의 태블릿 기준과 같다 — 기기 폭 1000 이상 · 높이 600 이상(앱 틀이 레일이어도)', async () => {
  const { splitAt } = await import('../model');
  // iPad mini 가로(1133 × 744)는 앱 틀이 레일이지만 웹은 두 칸으로 그린다.
  assert.equal(splitAt(1133, 744), true);
  assert.equal(splitAt(1000, 600), true);
  assert.equal(splitAt(999, 744), false);
  // 키 낮은 가로 폰은 두 칸이 아니다.
  assert.equal(splitAt(1200, 599), false);
  assert.equal(splitAt(744, 1133), false);
});

// ── R2-4: 링크로 온 대화는 한 번만 연다 · 대화가 없는 회사의 빈 화면 ──
test('링크로 온 같은 대화는 열린 뒤 다시 열지 않는다(회사 바꾸기 거절 · 로그아웃 실패 뒤에도)', () => {
  const once = onceOpener();
  const opened: string[] = [];
  const open = (id: string) => () => {
    opened.push(id);
    return true;
  };
  once('a:1', open('a'));
  once('a:1', open('a'));
  assert.deepEqual(opened, ['a']);
  // 같은 대화라도 새로 온 링크(seq 가 다름)는 다시 연다.
  once('a:2', open('a'));
  assert.deepEqual(opened, ['a', 'a']);
});

test('문지기가 막아 못 열었으면 다음에 다시 해 본다', () => {
  const once = onceOpener();
  let calls = 0;
  once('a:1', () => {
    calls += 1;
    return false;
  });
  once('a:1', () => {
    calls += 1;
    return true;
  });
  once('a:1', () => {
    calls += 1;
    return true;
  });
  assert.equal(calls, 2);
});

test('빈 목록 안내 — 거르지 않은 「전체」가 비면 회사에 대화가 없는 것이다', () => {
  assert.equal(emptyKind({ status: 'all', building: null, channel: 'all' }), 'company');
  assert.equal(emptyKind({ status: 'awaiting', building: null, channel: 'all' }), 'awaiting');
  assert.equal(emptyKind({ status: 'all', building: 'b1', channel: 'all' }), 'filtered');
  assert.equal(emptyKind({ status: 'all', building: null, channel: 'airbnb' }), 'filtered');
  assert.equal(emptyKind({ status: 'done', building: null, channel: 'all' }), 'filtered');
});
