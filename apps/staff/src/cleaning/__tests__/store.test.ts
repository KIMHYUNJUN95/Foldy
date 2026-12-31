import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ApiRequest, ApiResult } from '../../core/api.ts';
import { deferred, meOf, tick } from '../../core/__tests__/helpers.ts';
import { createServerClock } from '../../home/serverClock.ts';
import { CLEANING_HEAL_BASE_MS, CLEANING_HEAL_MAX_MS, CLEANING_SIGNAL_MS, createCleaningGate, createCleaningStore } from '../store.ts';
import { EMPTY, NOW, S1, S2, at, ok, response, room, session, stale, withRooms } from './fixtures.ts';

type Answer = ApiResult<unknown>;
const good = (body: unknown): Answer => ({ kind: 'ok', data: body });
const failed = (errorKey: string): Answer => ({ kind: 'error', errorKey, retryAfterSeconds: null }) as unknown as Answer;
const lost: Answer = { kind: 'network' };
const cleaning = room('b', { status: 'progress', session: session() });
const cleaned = room('b', { status: 'done', session: session({ status: 'completed', completedAt: at(0), durationSeconds: 720 }) });
const started = { ok: true, start: { kind: 'recorded', sessionId: S1, startedAt: at(0), startedTimeLabel: '10:00', noClockIn: false } };
const refusal = (key: string, reason: string) => ({ ok: true, [key]: { kind: 'refused', reason } });

function setup() {
  const calls: { request: ApiRequest; answer: ReturnType<typeof deferred<Answer>> }[] = [];
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let id = 0;
  let device = 0;
  let doubts = 0;
  const live = { topics: [] as string[], stops: 0, pauses: 0, resumes: 0, tokens: 0, handlers: null as { onSignal(payload: unknown): void; onCatchUp(): void } | null };
  const store = createCleaningStore({
    live: {
      start(target, handlers) {
        live.topics.push(`${target.topic}#${target.event}`);
        live.handlers = handlers;
      },
      stop() {
        live.stops += 1;
        live.handlers = null;
      },
      tokenChanged: () => void (live.tokens += 1),
      paused: () => void (live.pauses += 1),
      resumed: () => void (live.resumes += 1),
    },
    clock: createServerClock({ mono: () => device, wall: () => device, monoCountsSleep: true }),
    call: (request) => {
      const answer = deferred<Answer>();
      calls.push({ request, answer });
      return answer.promise;
    },
    setTimer: (fn, ms) => {
      timers.set((id += 1), { fn, ms });
      return id;
    },
    clearTimer: (handle) => void timers.delete(handle as number),
    onSessionDoubt: () => (doubts += 1),
  });
  return {
    store,
    calls,
    timers,
    live,
    doubts: () => doubts,
    pass: (ms: number) => (device += ms),
    async answer(index: number, result: Answer) {
      calls[index].answer.resolve(result);
      await tick();
      await tick();
    },
    fire() {
      const [[key, timer]] = timers;
      timers.delete(key);
      timer.fn();
    },
    routes: () => calls.map(({ request }) => `${request.method} ${request.path}`),
    rooms: () => {
      const day = store.getState().data?.day;
      return day?.status === 'ok' ? day.data.rooms.map((item) => `${item.roomKey}:${item.status}`) : day?.status;
    },
  };
}
async function ready(first: unknown = response()) {
  const kit = setup();
  kit.store.enter('o1:u1');
  kit.store.shown(true);
  await kit.answer(0, good(first));
  return kit;
}

test('안 보이는 동안에는 읽지 않고, 보이면 읽는다 · 서버 시각으로 맞춘다', async () => {
  const { store, calls, answer, routes } = setup();
  store.enter('o1:u1');
  assert.equal(calls.length, 0);
  store.shown(true);
  assert.equal(store.getState().phase, 'loading');
  await answer(0, good(response()));
  assert.equal(store.getState().phase, 'ready');
  assert.deepEqual(routes(), ['GET cleaning/my-rooms']);
  assert.equal(store.serverNow(), Date.parse(NOW));
  store.shown(false);
  store.shown(true);
  assert.equal(calls.length, 2);
  // 다시 읽는 동안 보던 것은 그대로다.
  assert.equal(store.getState().phase, 'ready');
});

test('앱이 뒤에서 돌아오면 다시 읽는다', async () => {
  const { store, calls } = await ready();
  store.paused();
  store.resumed();
  assert.equal(calls.length, 2);
});

test('읽기 실패: 처음이면 못 읽은 화면, 보던 것이 있으면 그대로 두고 표시만 한다', async () => {
  const first = setup();
  first.store.enter('o1:u1');
  first.store.shown(true);
  await first.answer(0, failed('failed'));
  assert.equal(first.store.getState().phase, 'error');
  assert.equal(first.store.getState().data, null);
  assert.equal(first.timers.size, 0);

  const { store, calls, answer, timers, fire, rooms } = await ready();
  void store.reload();
  assert.equal(store.getState().refreshing, true);
  await answer(1, lost);
  assert.equal(store.getState().phase, 'ready');
  assert.equal(store.getState().stale, 'offline');
  assert.deepEqual(rooms(), ['a:pending', 'b:pending']);
  // 연결이 끊긴 것만 스스로 다시 읽는다.
  assert.equal([...timers.values()][0].ms, CLEANING_HEAL_BASE_MS);
  fire();
  await answer(2, good(response()));
  assert.equal(store.getState().stale, null);
  assert.equal(calls.length, 3);
});

test('모양이 틀린 답은 못 읽은 것이다 — 방 없는 날로 그리지 않는다', async () => {
  const { store } = await ready({ ok: true });
  assert.equal(store.getState().phase, 'error');
  const day = await ready(response({ day: { status: 'error' } }));
  assert.deepEqual(day.store.getState().data?.day, { status: 'error' });
});

test('403 은 이 화면이 없는 사람 · 401 은 세션 확인', async () => {
  const denied = setup();
  denied.store.enter('o1:u1');
  denied.store.shown(true);
  await denied.answer(0, failed('forbidden'));
  assert.equal(denied.store.getState().phase, 'denied');
  assert.equal(denied.doubts(), 1);

  const out = await ready();
  void out.store.reload();
  await out.answer(1, failed('unauthorized'));
  assert.equal(out.store.getState().owner, null);
  assert.equal(out.store.getState().data, null);
  assert.equal(out.doubts(), 1);
});

test('시작: 저장 확인 뒤에만 끝난다 — 방의 이름표와 오늘 날짜를 그대로 보낸다', async () => {
  const { store, calls, answer, routes, rooms } = await ready();
  const result = store.start('b');
  assert.deepEqual(store.getState().sending, { write: 'start', roomKey: 'b' });
  assert.equal(store.writing(), true);
  assert.deepEqual(calls[1].request.body, { roomLabel: 'label-b', date: '2027-03-04' });
  // 답이 오기 전에는 방이 그대로다.
  assert.deepEqual(rooms(), ['a:pending', 'b:pending']);
  await answer(1, good({ ok: true, start: { ...started.start, noClockIn: true } }));
  assert.deepEqual(routes(), ['GET cleaning/my-rooms', 'POST cleaning/my-rooms/start', 'GET cleaning/my-rooms']);
  assert.equal(store.writing(), true);
  await answer(2, good(withRooms([room('a'), cleaning])));
  assert.deepEqual(await result, { kind: 'done', write: 'start', sessionId: S1, roomName: 'B', noClockIn: true, durationSeconds: null });
  assert.equal(store.writing(), false);
  assert.deepEqual(rooms(), ['a:pending', 'b:progress']);
});

test('두 번 눌러도 한 번만 간다 · 쓰는 동안 다른 쓰기와 다시 읽기를 받지 않는다', async () => {
  const { store, calls } = await ready(withRooms([room('a'), cleaning], { stale: ok(stale) }));
  void store.start('a');
  assert.deepEqual(await store.start('a'), { kind: 'dropped' });
  assert.deepEqual(await store.finish('b'), { kind: 'dropped' });
  assert.deepEqual(await store.closeStale(true), { kind: 'dropped' });
  assert.equal(await store.reload(), false);
  assert.equal(calls.length, 2);
});

test('보낼 수 없는 것은 보내지 않는다', async () => {
  const { store, calls } = await ready(withRooms([room('a'), room('c', { status: 'progress', session: session({ mine: false }) })]));
  assert.deepEqual(await store.start('nope'), { kind: 'dropped' });
  // 남이 청소 중인 방 · 시작 전인 방은 끝낼 수 없다.
  assert.deepEqual(await store.finish('c'), { kind: 'dropped' });
  assert.deepEqual(await store.finish('a'), { kind: 'dropped' });
  assert.deepEqual(await store.closeStale(true), { kind: 'dropped' });
  assert.equal(calls.length, 1);
});

test('already_recorded 는 실패가 아니다', async () => {
  const { store, answer } = await ready();
  const result = store.start('b');
  await answer(1, good({ ok: true, start: { ...started.start, kind: 'already_recorded' } }));
  await answer(2, good(withRooms([room('a'), cleaning])));
  assert.equal((await result).kind, 'done');
});

test('거절은 까닭과 함께 실패다 — 저장된 것으로 그리지 않고 다시 읽은 것을 그린다', async () => {
  const { store, answer, rooms } = await ready();
  const result = store.start('b');
  await answer(1, good(refusal('start', 'state_changed')));
  await answer(2, good(withRooms([room('a')])));
  assert.deepEqual(await result, { kind: 'failed', write: 'start', why: 'state_changed' });
  assert.deepEqual(rooms(), ['a:pending']);
  assert.equal(store.getState().unsure, null);
});

test('답을 못 받았다: 다시 읽어 판정한다 — 들어가 있으면 성공, 없으면 실패, 못 읽으면 모른다', async () => {
  const landed = await ready();
  const first = landed.store.start('b');
  await landed.answer(1, lost);
  await landed.answer(2, good(withRooms([room('a'), cleaning])));
  assert.deepEqual(await first, { kind: 'done', write: 'start', sessionId: S1, roomName: 'B', noClockIn: false, durationSeconds: null });

  const missing = await ready();
  const second = missing.store.start('b');
  await missing.answer(1, lost);
  await missing.answer(2, good(response()));
  assert.deepEqual(await second, { kind: 'failed', write: 'start', why: 'network' });
  assert.equal(missing.calls.length, 3);

  const unknown = await ready();
  const third = unknown.store.start('b');
  await unknown.answer(1, lost);
  await unknown.answer(2, lost);
  assert.deepEqual(await third, { kind: 'unsure', write: 'start' });
  // 스스로 다시 보내지 않는다.
  assert.deepEqual(unknown.routes(), ['GET cleaning/my-rooms', 'POST cleaning/my-rooms/start', 'GET cleaning/my-rooms']);
  const state = unknown.store.getState();
  assert.equal(state.unsure, 'start');
  assert.equal(state.sending, null);
  // 마지막으로 읽은 방 목록은 그대로 둔다 — 대신 그 방을 「확인 못 한 방」으로 표시하고 쓰기를 잠근다.
  assert.deepEqual(unknown.rooms(), ['a:pending', 'b:pending']);
  assert.equal(state.unsettled, 'b');
  assert.equal(state.stale, 'offline');
  assert.deepEqual(await unknown.store.start('a'), { kind: 'dropped' });
  assert.deepEqual(await unknown.store.start('b'), { kind: 'dropped' });
  assert.equal(unknown.calls.length, 3);
  // 다시 읽으면 풀린다.
  unknown.fire();
  await unknown.answer(3, good(withRooms([room('a'), cleaning])));
  assert.equal(unknown.store.getState().unsure, null);
  assert.equal(unknown.store.getState().unsettled, null);
  assert.deepEqual(unknown.rooms(), ['a:pending', 'b:progress']);
});

test('서버 오류 · 모르는 답도 다시 읽어 판정한다', async () => {
  const { store, answer } = await ready();
  const result = store.start('b');
  await answer(1, failed('failed'));
  await answer(2, good(response()));
  assert.deepEqual(await result, { kind: 'failed', write: 'start', why: 'generic' });

  const odd = await ready();
  const second = odd.store.start('b');
  await odd.answer(1, good({ ok: true, start: { kind: 'queued' } }));
  await odd.answer(2, good(withRooms([room('a'), cleaning])));
  assert.equal((await second).kind, 'done');
});

test('저장은 됐는데 새 상태를 못 읽었다 — 성공이고 방 목록은 남기되, 그 방은 확인 못 한 방이다', async () => {
  const { store, answer, rooms } = await ready();
  const result = store.start('b');
  await answer(1, good(started));
  await answer(2, failed('failed'));
  assert.equal((await result).kind, 'done');
  assert.deepEqual(rooms(), ['a:pending', 'b:pending']);
  assert.equal(store.getState().unsettled, 'b');
  assert.equal(store.getState().stale, 'error');
  assert.equal(store.getState().unsure, null);
});

test('새로 읽지 못한 것만으로는 쓰기를 막지 않는다 — 서버가 판정한다', async () => {
  const { store, answer, calls } = await ready();
  void store.reload();
  await answer(1, lost);
  assert.equal(store.getState().stale, 'offline');
  assert.equal(store.getState().unsure, null);
  void store.start('b');
  assert.equal(calls[2].request.path, 'cleaning/my-rooms/start');
});

test('서버가 구역만 못 읽었다고 준다: 같은 날 앞서 읽은 값이 있으면 그것을 두고 표시만, 없으면 못 읽음', async () => {
  const { store, answer, rooms } = await ready(withRooms([room('a'), cleaning], { stale: ok(stale) }));
  void store.reload();
  await answer(1, good(response({ day: { status: 'error' }, stale: { status: 'error' } })));
  assert.deepEqual(rooms(), ['a:pending', 'b:progress']);
  assert.deepEqual(store.getState().data?.stale, ok(stale));
  assert.equal(store.getState().stale, 'error');
  assert.equal(store.getState().refreshing, false);
  // 다시 제대로 읽으면 표시가 풀린다.
  void store.reload();
  await answer(2, good(response()));
  assert.equal(store.getState().stale, null);
  assert.deepEqual(store.getState().data?.stale, EMPTY);
  // 날짜가 바뀌었으면 어제 목록을 두지 않는다.
  void store.reload();
  await answer(3, good(response({ today: '2027-03-05', day: { status: 'error' } })));
  assert.equal(rooms(), 'error');
  assert.equal(store.getState().stale, null);
});

test('확인하는 읽기에서 그 구역만 못 읽었으면 확인한 것이 아니다 — 앞서 읽은 값으로 실패라고 하지 않는다', async () => {
  const { store, answer, rooms } = await ready();
  const result = store.start('b');
  await answer(1, lost);
  await answer(2, good(response({ day: { status: 'error' } })));
  assert.deepEqual(await result, { kind: 'unsure', write: 'start' });
  assert.deepEqual(rooms(), ['a:pending', 'b:pending']);
  assert.equal(store.getState().unsure, 'start');
  assert.equal(store.getState().unsettled, 'b');
  // 그 구역을 다시 읽어야 풀린다.
  void store.reload();
  await answer(3, good(response({ day: { status: 'error' } })));
  assert.equal(store.getState().unsure, 'start');
  void store.reload();
  await answer(4, good(withRooms([room('a'), cleaning])));
  assert.equal(store.getState().unsure, null);
  assert.equal(store.getState().unsettled, null);

  const old = await ready(response({ stale: ok(stale) }));
  const close = old.store.closeStale(true);
  await old.answer(1, lost);
  await old.answer(2, good(response({ stale: { status: 'error' } })));
  assert.deepEqual(await close, { kind: 'unsure', write: 'close' });
  assert.deepEqual(old.store.getState().data?.stale, ok(stale));
});

test('끝내기 · 되돌리기: 기록 번호로 보내고 걸린 시간을 돌려준다', async () => {
  const { store, calls, answer, rooms } = await ready(withRooms([room('a'), cleaning]));
  const finish = store.finish('b');
  assert.deepEqual(calls[1].request, { method: 'POST', path: 'cleaning/my-rooms/finish', body: { sessionId: S1 }, signal: calls[1].request.signal });
  await answer(1, good({ ok: true, finish: { kind: 'recorded', sessionId: S1, durationSeconds: 754 } }));
  await answer(2, good(withRooms([room('a'), cleaned])));
  assert.deepEqual(await finish, { kind: 'done', write: 'finish', sessionId: S1, roomName: 'B', noClockIn: false, durationSeconds: 754 });
  assert.deepEqual(rooms(), ['a:pending', 'b:done']);

  const undo = store.undo(S1, 'B');
  assert.deepEqual(store.getState().sending, { write: 'undo', roomKey: 'b' });
  assert.deepEqual(calls[3].request.body, { sessionId: S1 });
  assert.equal(calls[3].request.path, 'cleaning/my-rooms/undo');
  await answer(3, good(refusal('undo', 'undo_failed')));
  await answer(4, good(withRooms([room('a'), cleaned])));
  assert.deepEqual(await undo, { kind: 'failed', write: 'undo', why: 'undo_failed' });

  // 답을 못 받은 끝내기: 읽은 기록이 끝남이면 그 시간으로 성공이다.
  const again = await ready(withRooms([room('a'), cleaning]));
  const second = again.store.finish('b');
  await again.answer(1, lost);
  await again.answer(2, good(withRooms([room('a'), cleaned])));
  assert.deepEqual(await second, { kind: 'done', write: 'finish', sessionId: S1, roomName: 'B', noClockIn: false, durationSeconds: 720 });
  const back = again.store.undo(S1, 'B');
  await again.answer(3, lost);
  await again.answer(4, good(withRooms([room('a'), cleaning])));
  assert.equal((await back).kind, 'done');
});

test('지난 기록 닫기: 닫힌 것을 읽어야 끝난다', async () => {
  const { store, calls, answer } = await ready(response({ stale: ok(stale) }));
  const close = store.closeStale(false);
  assert.deepEqual(store.getState().sending, { write: 'close', cleaned: false });
  assert.deepEqual(calls[1].request.body, { sessionId: S2, cleaned: false });
  assert.equal(calls[1].request.path, 'cleaning/my-rooms/stale-close');
  await answer(1, lost);
  await answer(2, good(response({ stale: EMPTY })));
  assert.equal((await close).kind, 'done');

  const gone = await ready(response({ stale: ok(stale) }));
  const second = gone.store.closeStale(true);
  await gone.answer(1, good(refusal('staleClose', 'active_not_found')));
  await gone.answer(2, good(response()));
  assert.deepEqual(await second, { kind: 'failed', write: 'close', why: 'active_not_found' });
  assert.deepEqual(gone.store.getState().data?.stale, EMPTY);

  const unknown = await ready(response({ stale: ok(stale) }));
  const third = unknown.store.closeStale(true);
  await unknown.answer(1, lost);
  await unknown.answer(2, failed('failed'));
  assert.deepEqual(await third, { kind: 'unsure', write: 'close' });
  // 마지막으로 읽은 것은 그대로 두고, 확인될 때까지 쓰기를 잠근다.
  assert.deepEqual(unknown.store.getState().data?.stale, ok(stale));
  assert.equal(unknown.store.getState().data?.day.status, 'ok');
  assert.equal(unknown.store.getState().unsure, 'close');
  assert.deepEqual(await unknown.store.closeStale(true), { kind: 'dropped' });
  assert.equal(unknown.calls.length, 3);
  // 오늘 방만 새로 와서는 풀리지 않는다 — 지난 기록 구역이 새로 와야 풀린다.
  void unknown.store.reload();
  await unknown.answer(3, good(response({ stale: { status: 'error' } })));
  assert.equal(unknown.store.getState().unsure, 'close');
  assert.deepEqual(unknown.store.getState().data?.stale, ok(stale));
  void unknown.store.reload();
  await unknown.answer(4, good(response({ stale: EMPTY })));
  assert.equal(unknown.store.getState().unsure, null);
});

test('확인하는 읽기가 끊겼으면(실패가 아니라 못 한 것) 기다리지 않고 바로 다시 읽는다', async () => {
  const { store, calls, timers, answer } = await ready();
  const result = store.start('b');
  await answer(1, lost);
  await answer(2, { kind: 'aborted' } as Answer);
  assert.deepEqual(await result, { kind: 'unsure', write: 'start' });
  assert.equal(store.getState().stale, null);
  assert.equal(timers.size, 0);
  assert.equal(calls.length, 4);
  assert.equal(calls[3].request.path, 'cleaning/my-rooms');
  await answer(3, good(withRooms([room('a'), cleaning])));
  assert.equal(store.getState().unsure, null);
});

test('쓰는 사이 화면을 떠나면 결과를 그리지 않고, 돌아오면 처음부터 읽는다', async () => {
  const { store, calls, answer } = await ready();
  const result = store.start('b');
  store.shown(false);
  await answer(1, good(started));
  assert.deepEqual(await result, { kind: 'dropped' });
  assert.equal(store.getState().data, null);
  assert.equal(store.writing(), false);
  store.shown(true);
  assert.equal(calls.length, 3);
});

test('확인하는 읽기 사이에 화면을 떠나도 결과를 그리지 않는다', async () => {
  const { store, answer } = await ready();
  const result = store.start('b');
  await answer(1, good(started));
  store.shown(false);
  await answer(2, good(withRooms([room('a'), cleaning])));
  assert.deepEqual(await result, { kind: 'dropped' });
  assert.equal(store.getState().phase, 'loading');
  assert.equal(store.getState().data, null);
  assert.equal(store.writing(), false);
});

test('쓰는 사이 앱이 잠깐 뒤로 가도(제어 센터 · 전화) 결과는 정상으로 판정한다 — 문 번호만 지운다', async () => {
  const { store, calls, answer, rooms } = await ready(withRooms([room('a'), cleaning]));
  void store.openCode('b');
  await answer(1, good({ ok: true, code: { kind: 'ok', roomKey: 'b', doorCode: '4821' } }));
  const finish = store.finish('b');
  store.paused();
  assert.equal(store.getState().code, null);
  await answer(2, good({ ok: true, finish: { kind: 'recorded', sessionId: S1, durationSeconds: 754 } }));
  await answer(3, good(withRooms([room('a'), cleaned])));
  assert.deepEqual(await finish, { kind: 'done', write: 'finish', sessionId: S1, roomName: 'B', noClockIn: false, durationSeconds: 754 });
  assert.deepEqual(rooms(), ['a:pending', 'b:done']);
  assert.equal(store.writing(), false);
  // 뒤에 있는 동안에도 되돌리기는 보낼 수 없다 — 돌아오면 다시 읽는다.
  store.resumed();
  assert.equal(calls.length, 5);
});

test('쓰기의 답이 401 이면 버리지 않고 다시 읽어 판정한다', async () => {
  const landed = await ready();
  const first = landed.store.start('b');
  await landed.answer(1, failed('unauthorized'));
  assert.equal(landed.store.getState().owner, 'o1:u1');
  assert.equal(landed.store.writing(), true);
  await landed.answer(2, good(withRooms([room('a'), cleaning])));
  assert.deepEqual(await first, { kind: 'done', write: 'start', sessionId: S1, roomName: 'B', noClockIn: false, durationSeconds: null });

  const missing = await ready();
  const second = missing.store.start('b');
  await missing.answer(1, failed('unauthorized'));
  await missing.answer(2, good(response()));
  assert.deepEqual(await second, { kind: 'failed', write: 'start', why: 'generic' });

  // 다시 읽기도 401 — 세션 확인으로 넘기되, 아무 반응 없이 끝내지 않는다.
  const out = await ready();
  const third = out.store.start('b');
  await out.answer(1, failed('unauthorized'));
  await out.answer(2, failed('unauthorized'));
  assert.deepEqual(await third, { kind: 'unsure', write: 'start' });
  assert.equal(out.store.getState().owner, null);
  assert.equal(out.doubts(), 1);
});

test('읽기 두 개가 겹치면 늦게 온 앞의 답은 그리지 않는다', async () => {
  const { store, calls, answer, rooms } = await ready();
  const early = store.reload();
  const late = store.reload();
  assert.equal(calls[1].request.signal?.aborted, true);
  await answer(2, good(withRooms([room('a'), cleaning])));
  await answer(1, good(withRooms([room('a')])));
  assert.equal(await early, false);
  assert.equal(await late, true);
  assert.deepEqual(rooms(), ['a:pending', 'b:progress']);
});

test('실시간: 보이는 동안만 배정 신호를 듣고, 몰려 온 신호는 한 번만 다시 읽는다', async () => {
  const { store, calls, answer, live, timers, fire } = await ready();
  assert.deepEqual(live.topics, ['beds24-live:o1#changed']);
  // 다른 종류의 신호는 흘려보낸다.
  live.handlers?.onSignal({ kind: 'reservation' });
  assert.equal(timers.size, 0);
  live.handlers?.onSignal({ kind: 'cleaning_assign' });
  live.handlers?.onSignal({ kind: 'cleaning_assign' });
  live.handlers?.onCatchUp();
  assert.equal(timers.size, 1);
  assert.equal([...timers.values()][0].ms, CLEANING_SIGNAL_MS);
  fire();
  assert.equal(calls.length, 2);
  // 읽는 사이 온 신호는 끝난 뒤 한 번 더 읽는다.
  live.handlers?.onSignal({ kind: 'cleaning_assign' });
  live.handlers?.onSignal({ kind: 'cleaning_assign' });
  assert.equal(timers.size, 0);
  await answer(1, good(response()));
  assert.equal(timers.size, 1);
  fire();
  assert.equal(calls.length, 3);
  await answer(2, good(response()));
  assert.equal(timers.size, 0);

  // 쓰는 동안 온 신호는 버린다(쓰기가 끝나면 어차피 다시 읽는다).
  const start = store.start('b');
  live.handlers?.onSignal({ kind: 'cleaning_assign' });
  assert.equal(timers.size, 0);
  await answer(3, good(started));
  await answer(4, good(withRooms([room('a'), cleaning])));
  await start;

  store.paused();
  store.resumed();
  store.tokenChanged();
  assert.deepEqual([live.pauses, live.resumes, live.tokens], [1, 1, 1]);
});

test('실시간: 화면을 떠나면 · 회사가 바뀌면 · 로그아웃하면 구독과 기다리던 읽기를 정리한다', async () => {
  const { store, live, timers } = await ready();
  live.handlers?.onSignal({ kind: 'cleaning_assign' });
  assert.equal(timers.size, 1);
  store.shown(false);
  assert.equal(live.handlers, null);
  assert.equal(timers.size, 0);
  store.shown(true);
  assert.equal(live.topics.length, 2);
  store.enter('o2:u1');
  assert.equal(live.topics.at(-1), 'beds24-live:o2#changed');
  const stops = live.stops;
  store.leave();
  assert.equal(live.stops, stops + 1);
  assert.equal(live.handlers, null);
});

test('쓰는 사이 회사가 바뀌면 늦은 답은 아무것도 못 바꾼다', async () => {
  const { store, calls, answer } = await ready();
  const result = store.start('b');
  store.enter('o2:u1');
  assert.equal(calls[1].request.signal?.aborted, true);
  await answer(1, good(started));
  assert.deepEqual(await result, { kind: 'dropped' });
  assert.equal(store.getState().owner, 'o2:u1');
  assert.equal(store.getState().sending, null);
});

test('출입 번호: 방 하나만 읽고, 없음과 못 읽음을 섞지 않는다', async () => {
  const { store, calls, answer } = await ready();
  void store.openCode('a b/1');
  assert.equal(calls[1].request.path, 'cleaning/my-rooms/codes?roomKey=a%20b%2F1');
  assert.deepEqual(store.getState().code, { roomKey: 'a b/1', status: 'loading' });
  await answer(1, good({ ok: true, code: { kind: 'ok', roomKey: 'a b/1', doorCode: '4821' } }));
  assert.deepEqual(store.getState().code, { roomKey: 'a b/1', status: 'ok', doorCode: '4821' });

  // 다른 방을 열면 앞의 번호는 바로 사라진다.
  void store.openCode('b');
  assert.deepEqual(store.getState().code, { roomKey: 'b', status: 'loading' });
  await answer(2, good({ ok: true, code: { kind: 'none' } }));
  assert.deepEqual(store.getState().code, { roomKey: 'b', status: 'none' });

  void store.openCode('b');
  await answer(3, failed('failed'));
  assert.deepEqual(store.getState().code, { roomKey: 'b', status: 'failed' });
  void store.openCode('b');
  await answer(4, lost);
  assert.deepEqual(store.getState().code, { roomKey: 'b', status: 'failed' });
  void store.openCode('b');
  await answer(5, good({ ok: true, code: { kind: 'refused', reason: 'support_mode' } }));
  assert.deepEqual(store.getState().code, { roomKey: 'b', status: 'refused', reason: 'support_mode' });
  // 다른 방의 번호 · 모르는 답은 보여 주지 않는다.
  void store.openCode('b');
  await answer(6, good({ ok: true, code: { kind: 'ok', roomKey: 'a', doorCode: '1' } }));
  assert.deepEqual(store.getState().code, { roomKey: 'b', status: 'failed' });
});

test('출입 번호는 화면을 떠나거나 앱이 뒤로 가거나 회사가 바뀌면 지운다 — 늦은 답도 남지 않는다', async () => {
  const opened = async () => {
    const kit = await ready();
    void kit.store.openCode('a');
    await kit.answer(1, good({ ok: true, code: { kind: 'ok', roomKey: 'a', doorCode: '4821' } }));
    assert.equal(kit.store.getState().code?.status, 'ok');
    return kit;
  };
  const left = await opened();
  left.store.shown(false);
  assert.equal(left.store.getState().code, null);

  const away = await opened();
  away.store.paused();
  assert.equal(away.store.getState().code, null);
  away.store.resumed();
  assert.equal(away.store.getState().code, null);

  const closed = await opened();
  closed.store.closeCode();
  assert.equal(closed.store.getState().code, null);

  const switched = await opened();
  switched.store.enter('o2:u1');
  assert.equal(switched.store.getState().code, null);
  const out = await opened();
  out.store.leave();
  assert.equal(out.store.getState().code, null);

  // 읽는 중에 떠났다 — 늦게 온 번호를 넣지 않는다.
  const late = await ready();
  void late.store.openCode('a');
  late.store.paused();
  assert.equal(late.calls[1].request.signal?.aborted, true);
  await late.answer(1, good({ ok: true, code: { kind: 'ok', roomKey: 'a', doorCode: '4821' } }));
  assert.equal(late.store.getState().code, null);
  // 안 보이는 동안에는 읽지 않는다.
  void late.store.openCode('a');
  assert.equal(late.calls.length, 2);
});

test('출입 번호 읽기의 403 은 화면을 비운다', async () => {
  const { store, answer, doubts } = await ready();
  void store.openCode('a');
  await answer(1, failed('forbidden'));
  assert.equal(store.getState().phase, 'denied');
  assert.equal(store.getState().code, null);
  assert.equal(doubts(), 1);
});

test('문지기: 원할 때만 들어가고, 원하지 않으면 자료를 남기지 않는다', () => {
  const seen: string[] = [];
  type Session = Parameters<typeof createCleaningGate>[0]['session'] extends () => infer S ? S : never;
  let session: Session = { phase: { kind: 'ready', me: meOf('u1', 'o1') }, switching: false, ending: false } as unknown as Session;
  const gate = createCleaningGate({ store: { enter: (owner) => void seen.push(owner), leave: () => void seen.push('leave') }, session: () => session });
  gate.sync();
  assert.deepEqual(seen, []);
  gate.want(true);
  assert.deepEqual(seen, ['o1:u1']);
  session = { ...session, phase: { kind: 'signed-out', ended: false } };
  gate.sync();
  assert.equal(seen.length, 1);
  gate.want(false);
  assert.deepEqual(seen.slice(1), ['leave']);
});

test('실시간: 응답이 준 주제로 바꿔 듣고, 그 응답의 종류만 다시 읽는다 — 없으면 앱이 만든 이름 그대로', async () => {
  // 같은 주제를 주면 구독을 건드리지 않는다.
  const same = await ready(response({ live: { topic: 'beds24-live:o1', event: 'changed', kinds: ['cleaning_assign', 'cleaning_session'] } }));
  assert.deepEqual(same.live.topics, ['beds24-live:o1#changed']);
  same.live.handlers?.onSignal({ kind: 'reservation' });
  assert.equal(same.timers.size, 0);
  same.live.handlers?.onSignal({ kind: 'cleaning_session' });
  assert.equal(same.timers.size, 1);

  // 다른 주제를 주면 그쪽으로 한 번 바꿔 듣는다.
  const moved = await ready(response({ live: { topic: 'cleaning:o1', event: 'moved', kinds: ['board'] } }));
  assert.deepEqual(moved.live.topics, ['beds24-live:o1#changed', 'cleaning:o1#moved']);
  moved.live.handlers?.onSignal({ kind: 'cleaning_assign' });
  assert.equal(moved.timers.size, 0);
  moved.live.handlers?.onSignal({ kind: 'board' });
  assert.equal(moved.timers.size, 1);
  // 가렸다가 다시 보면 서버가 준 주제로 듣는다. 회사가 바뀌면 잊고 새 회사 이름을 만든다.
  moved.store.shown(false);
  moved.store.shown(true);
  assert.equal(moved.live.topics.at(-1), 'cleaning:o1#moved');
  moved.store.enter('o2:u1');
  assert.equal(moved.live.topics.at(-1), 'beds24-live:o2#changed');

  // 모양이 틀린 `live` 는 없는 것으로 본다.
  const broken = await ready(response({ live: { topic: '', event: 'changed', kinds: [] } }));
  assert.deepEqual(broken.live.topics, ['beds24-live:o1#changed']);
  broken.live.handlers?.onSignal({ kind: 'cleaning_assign' });
  assert.equal(broken.timers.size, 1);
});

test('확인 못 한 방이 남아 있으면 까닭과 상관없이 다시 읽는다 — 간격은 늘리되 30초까지, 화면을 떠나면 멈춘다', async () => {
  const { store, calls, answer, timers, fire, rooms } = await ready();
  const waits = () => [...timers.values()].map((timer) => timer.ms);
  const result = store.start('b');
  await answer(1, good(started));
  await answer(2, failed('failed'));
  await result;
  assert.equal(store.getState().unsettled, 'b');
  assert.deepEqual(waits(), [CLEANING_HEAL_BASE_MS]);
  fire();
  await answer(3, { kind: 'maintenance' } as Answer);
  assert.deepEqual(waits(), [CLEANING_HEAL_BASE_MS * 2]);
  // 방 구역만 못 읽었다 — 여전히 확인 못 했으니 간격을 처음으로 돌리지 않는다.
  fire();
  await answer(4, good(response({ day: { status: 'error' } })));
  assert.equal(store.getState().unsettled, 'b');
  assert.deepEqual(waits(), [CLEANING_HEAL_BASE_MS * 4]);
  for (let index = 5; index < 9; index += 1) {
    fire();
    await answer(index, failed('failed'));
  }
  assert.deepEqual(waits(), [CLEANING_HEAL_MAX_MS]);
  store.shown(false);
  assert.equal(timers.size, 0);
  store.shown(true);
  assert.equal(calls.length, 10);
  await answer(9, good(withRooms([room('a'), cleaning])));
  assert.equal(store.getState().unsettled, null);
  assert.equal(timers.size, 0);
  assert.deepEqual(rooms(), ['a:pending', 'b:progress']);
});

test('확인 못 한 것이 없으면 서버 오류로 스스로 다시 읽지 않는다', async () => {
  const { store, answer, timers } = await ready();
  void store.reload();
  await answer(1, failed('failed'));
  assert.equal(timers.size, 0);
});

test('「닫기」가 모름으로 끝나면 까닭과 상관없이 다시 읽는다 — 지난 기록 구역을 새로 읽을 때까지', async () => {
  const { store, answer, timers, fire } = await ready(response({ stale: ok(stale) }));
  const closing = store.closeStale(true);
  await answer(1, lost);
  await answer(2, failed('failed'));
  assert.deepEqual(await closing, { kind: 'unsure', write: 'close' });
  assert.equal(store.getState().unsettled, null);
  assert.equal(timers.size, 1);
  // 서버 오류.
  fire();
  await answer(3, failed('failed'));
  assert.equal(timers.size, 1);
  // 지난 기록 구역만 못 읽었다 — 아직 모른다.
  fire();
  await answer(4, good(response({ stale: { status: 'error' } })));
  assert.equal(store.getState().unsure, 'close');
  assert.equal(timers.size, 1);
  fire();
  await answer(5, good(response({ stale: EMPTY })));
  assert.equal(store.getState().unsure, null);
  assert.equal(timers.size, 0);
});

test('정상으로 끝난 쓰기 뒤에는 스스로 다시 읽을 타이머를 걸지 않는다', async () => {
  const { store, answer, timers } = await ready();
  const result = store.start('b');
  await answer(1, good(started));
  await answer(2, good(withRooms([room('a'), cleaning])));
  assert.equal((await result).kind, 'done');
  assert.equal(timers.size, 0);
});
