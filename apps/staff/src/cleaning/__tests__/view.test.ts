import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { AppMyRoom } from '../../core/contract.ts';
import { appOnlyCopy, cleaningCopyFor } from '../../i18n/copy.ts';
import { parseMyRooms } from '../parse.ts';
import { actionOf, blockedNote, elapsedSeconds, emptyBody, finishedMinutes, groupRooms, isMine, numberOf, panelOf, pickRoom, problemText, stateText, taskText, timerText, tomorrowOf, untilNextSecond, withText, noticeOf } from '../view.ts';
import { NOW, at, room, session, withRooms } from './fixtures.ts';

const c = cleaningCopyFor('ko');
const t = { errNetwork: 'NET', roomsErrSave: 'SAVE' };
function roomsOf(list: unknown[]): AppMyRoom[] {
  const data = parseMyRooms(withRooms(list));
  assert.equal(data?.day.status, 'ok');
  return data?.day.status === 'ok' ? data.day.data.rooms : [];
}

test('화면 상태: 못 읽은 것을 빈 화면으로 그리지 않는다', () => {
  assert.deepEqual(panelOf({ phase: 'idle', data: null }), { kind: 'loading' });
  assert.deepEqual(panelOf({ phase: 'loading', data: null }), { kind: 'loading' });
  assert.deepEqual(panelOf({ phase: 'error', data: null }), { kind: 'unread' });
  assert.deepEqual(panelOf({ phase: 'offline', data: null }), { kind: 'problem', why: 'offline' });
  assert.deepEqual(panelOf({ phase: 'maintenance', data: null }), { kind: 'problem', why: 'maintenance' });
  const data = parseMyRooms(withRooms([]));
  assert.equal(panelOf({ phase: 'ready', data }).kind, 'ready');
  // 권한이 없어졌으면 보던 자료가 있어도 그리지 않는다.
  assert.deepEqual(panelOf({ phase: 'denied', data }), { kind: 'problem', why: 'denied' });
});

test('방 가르기 · 번호 · 지금 방은 웹과 같다', () => {
  const rooms = roomsOf([
    room('a', { status: 'done', session: session({ status: 'completed', completedAt: at(-1), durationSeconds: 600 }) }),
    room('x', { skipReason: 'booking' }),
    room('b'),
    room('c', { status: 'progress', session: session() }),
    room('d'),
  ]);
  const groups = groupRooms(rooms);
  assert.deepEqual(groups.work.map((item) => item.roomKey), ['a', 'b', 'c', 'd']);
  assert.deepEqual(groups.blocked.map((item) => item.roomKey), ['x']);
  assert.equal(groups.done, 1);
  // 청소 중인 방이 앞의 대기 방보다 먼저다.
  assert.equal(groups.current?.roomKey, 'c');
  assert.deepEqual(groups.rest.map((item) => item.roomKey), ['b', 'd']);
  assert.deepEqual(groups.doneRooms.map((item) => item.roomKey), ['a']);
  assert.deepEqual(rooms.map((item) => numberOf(groups, item)), ['1', '–', '2', '3', '4']);

  assert.equal(groupRooms(roomsOf([room('a'), room('b')])).current?.roomKey, 'a');
  assert.equal(groupRooms(roomsOf([room('x', { skipReason: 'held' })])).current, null);
});

test('넓은 화면의 처음 고른 방 — 끝나지 않은 첫 방, 고른 방이 사라지면 다시 고른다', () => {
  const finished = { status: 'done', session: session({ status: 'completed' }) };
  const rooms = roomsOf([room('x', { skipReason: 'held' }), room('a', finished), room('b')]);
  assert.equal(pickRoom(rooms, null)?.roomKey, 'b');
  assert.equal(pickRoom(rooms, 'a')?.roomKey, 'a');
  assert.equal(pickRoom(rooms, 'gone')?.roomKey, 'b');
  assert.equal(pickRoom(roomsOf([room('x', { skipReason: 'held' }), room('a', finished)]), null)?.roomKey, 'a');
  assert.equal(pickRoom(roomsOf([room('x', { skipReason: 'held' })]), null)?.roomKey, 'x');
  assert.equal(pickRoom([], null), null);
});

test('방마다 할 수 있는 일 — 남이 청소 중인 방에는 끝내기가 없다', () => {
  const [pending, mine, theirs, done, blocked, odd] = roomsOf([
    room('a'),
    room('b', { status: 'progress', session: session() }),
    room('c', { status: 'progress', session: session({ mine: false }) }),
    room('d', { status: 'done', session: session({ status: 'completed' }) }),
    room('e', { skipReason: 'resolved', status: 'progress', session: session() }),
    room('f', { status: 'progress', session: null }),
  ]);
  assert.deepEqual([pending, mine, theirs, done, blocked, odd].map(actionOf), ['start', 'finish', 'mate', 'record', 'blocked', 'mate']);
  assert.deepEqual([mine, theirs, blocked].map(isMine), [true, false, false]);
});

test('글 고르기는 웹과 같다', () => {
  const [held, resolved, booking, done, progress, waiting] = roomsOf([
    room('a', { skipReason: 'held' }),
    room('b', { skipReason: 'resolved' }),
    room('c', { skipReason: 'booking' }),
    room('d', { status: 'done', taskKey: 'long_stay', session: session({ status: 'completed' }) }),
    room('e', { status: 'progress', taskKey: 'simple', session: session(), mates: [{ name: 'A', trainee: false, state: 'progress' }, { name: 'B', trainee: true, state: 'done' }, { name: 'C', trainee: false, state: null }] }),
    room('f'),
  ]);
  assert.deepEqual([held, resolved, booking, done, progress, waiting].map((item) => stateText(item, c)), [c.stateHeldRoom, c.stateResolvedRoom, c.stateChangedRoom, c.stateDoneRoom, c.stateProgressRoom, c.stateWaitingRoom]);
  assert.deepEqual([held, resolved, booking].map((item) => blockedNote(item, c)), [c.myHeldNote, c.myResolvedNote, c.myChangedNote]);
  assert.deepEqual([done, progress, waiting].map((item) => taskText(item, c)), [c.taskLongStay, c.taskSimple, null]);
  assert.equal(withText(waiting, c), c.alone);
  assert.equal(withText(progress, c), [c.mateStateProgress.replace('{name}', 'A'), c.mateStateDone.replace('{name}', 'B'), 'C'].join(', '));
});

test('방 없는 날의 까닭 · 내일 줄', () => {
  assert.equal(emptyBody({ state: 'none', cancelled: true }, c), c.emptyBodyCancelled);
  assert.equal(emptyBody({ state: 'none', cancelled: false }, c), c.emptyBodyNone);
  assert.equal(emptyBody({ state: 'waiting', cancelled: false }, c), c.emptyBodyWaiting);
  for (const state of ['free', 'worked', 'past', 'assigned'] as const) assert.equal(emptyBody({ state, cancelled: false }, c), c.emptyBodyFree);
  const tomorrow = { date: '2027-03-05', dateLabel: 'D' };
  assert.deepEqual(tomorrowOf({ ...tomorrow, state: 'assigned', rooms: 3 }, c), { line: c.tomorrowLine.replace('{date}', 'D'), state: c.roomsN.replace('{n}', '3') });
  assert.equal(tomorrowOf({ ...tomorrow, state: 'waiting', rooms: 0 }, c).state, c.upWaiting);
  assert.equal(tomorrowOf({ ...tomorrow, state: 'none', rooms: 0 }, c).state, c.upNone);
  assert.equal(tomorrowOf({ ...tomorrow, state: 'free', rooms: 0 }, c).state, null);
});

test('시간 세기는 서버 시각 기준이고 0 아래로 가지 않는다', () => {
  const now = Date.parse(NOW);
  assert.equal(elapsedSeconds(at(-12), now), 720);
  assert.equal(elapsedSeconds(at(5), now), 0);
  assert.equal(elapsedSeconds('x', now), 0);
  assert.deepEqual([0, 9, 61, 3599, 3600, 3725].map(timerText), ['0:00', '0:09', '1:01', '59:59', '1:00:00', '1:02:05']);
  assert.equal(untilNextSecond(at(0))(now + 250), 750);
  assert.equal(untilNextSecond(at(0))(now), 1000);
  assert.deepEqual([null, 0, 20, 89, 91, 754].map(finishedMinutes), [1, 1, 1, 1, 2, 13]);
});

test('거절 문구는 웹과 같다', () => {
  const text = (why: Parameters<typeof problemText>[0], write: Parameters<typeof problemText>[1] = 'start') => problemText(why, write, c, t);
  assert.equal(text('already_processed_today'), c.myErrProcessed);
  assert.equal(text('already_active'), c.myErrActive);
  assert.equal(text('room_held'), c.myErrHeld);
  assert.equal(text('room_resolved'), c.myErrResolved);
  assert.equal(text('state_changed'), c.myErrChanged);
  assert.equal(text('start_failed'), c.myErrStart);
  assert.equal(text('not_allowed'), c.myErrStart);
  assert.equal(text('invalid_selection'), c.myErrStart);
  assert.equal(text('complete_failed', 'finish'), c.myErrFinish);
  assert.equal(text('active_not_found', 'finish'), c.myErrFinish);
  assert.equal(text('undo_failed', 'undo'), c.myErrUndo);
  assert.equal(text('close_failed', 'close'), c.myErrClose);
  // 지난 기록이 이미 닫혀 있었다 — 실패 글이 아니다.
  assert.equal(text('active_not_found', 'close'), c.staleAlreadyClosed);
  assert.equal(text('generic', 'finish'), c.myErrFinish);
  assert.equal(text('generic', 'close'), c.myErrClose);
  assert.equal(text('network', 'finish'), 'NET');
});

test('이 화면이 쓰는 글은 세 언어에 모두 있고 빈칸 이름이 같다', () => {
  const slots = (text: string) => (text.match(/\{[a-z]+\}/g) ?? []).sort().join();
  for (const locale of ['ja', 'en'] as const) {
    const other = cleaningCopyFor(locale);
    for (const key of Object.keys(c) as (keyof typeof c)[]) {
      assert.ok(other[key], `${locale}.${key}`);
      assert.equal(slots(other[key]), slots(c[key]), `${locale}.${key}`);
    }
    for (const key of Object.keys(appOnlyCopy.ko).filter((name) => name.startsWith('rooms')) as (keyof typeof appOnlyCopy.ko)[]) {
      assert.equal(slots(appOnlyCopy[locale][key]), slots(appOnlyCopy.ko[key]), `${locale}.${key}`);
    }
  }
});

test('안내는 하나만 — 저장 여부 모름이 새로 읽지 못함보다 먼저다', () => {
  assert.equal(noticeOf({ unsure: 'start', stale: 'offline' }), 'unsure');
  assert.equal(noticeOf({ unsure: null, stale: 'offline' }), 'notFresh');
  assert.equal(noticeOf({ unsure: null, stale: 'error' }), 'notFresh');
  assert.equal(noticeOf({ unsure: null, stale: null }), null);
});
