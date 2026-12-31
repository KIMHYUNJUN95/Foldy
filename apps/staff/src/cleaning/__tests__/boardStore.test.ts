import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ApiRequest, ApiResult } from '../../core/api.ts';
import { deferred, meOf, tick } from '../../core/__tests__/helpers.ts';
import { createServerClock } from '../../home/serverClock.ts';
import { BOARD_LIVE_KINDS, createCleaningBoardGate, createCleaningBoardStore } from '../boardStore.ts';
import { CLEANING_HEAL_BASE_MS, CLEANING_HEAL_MAX_MS, CLEANING_SIGNAL_MS } from '../store.ts';
import { LIVE, boardResponse, person, row, seat, withRows } from './boardFixtures.ts';
import { NOW, ok } from './fixtures.ts';

type Answer = ApiResult<unknown>;
const good = (body: unknown): Answer => ({ kind: 'ok', data: body });
const failed = (errorKey: string): Answer => ({ kind: 'error', errorKey, retryAfterSeconds: null }) as unknown as Answer;
const lost: Answer = { kind: 'network' };
const recorded = (key: 'assign' | 'unassign') => good({ ok: true, [key]: { kind: 'recorded' } });
const already = (key: 'assign' | 'unassign') => good({ ok: true, [key]: { kind: 'already_recorded' } });
const refusal = (key: 'assign' | 'unassign', reason: string) => good({ ok: true, [key]: { kind: 'refused', reason } });
const U2 = { userId: 'u2', name: 'U2' };
const U3 = { userId: 'u3', name: 'U3' };
const U4 = { userId: 'u4', name: 'U4' };
/** 방 a 에 이 사람들이 든 응답. */
const aWith = (...ids: string[]) => withRows([row('a', ids.length ? { kind: 'waiting', people: ids.map((id) => seat(id)) } : {}), row('b', { kind: 'waiting', people: [seat('u2')] })]);

function setup() {
  const calls: { request: ApiRequest; answer: ReturnType<typeof deferred<Answer>> }[] = [];
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let id = 0;
  let device = 0;
  let doubts = 0;
  const live = { topics: [] as string[], stops: 0, pauses: 0, resumes: 0, tokens: 0, handlers: null as { onSignal(payload: unknown): void; onCatchUp(): void } | null };
  const store = createCleaningBoardStore({
    live: {
      start(target, handlers) {
        const key = `${target.topic}#${target.event}`;
        // 진짜 허브처럼: 같은 주제 · 이벤트면 연결도 듣는 쪽도 그대로다.
        if (live.handlers && live.topics.at(-1) === key) return;
        live.topics.push(key);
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
    bodies: () => calls.filter(({ request }) => request.method === 'POST').map(({ request }) => request.body),
    who(roomKey: string) {
      const board = store.getState().data?.board;
      return board?.status === 'ok' ? board.data.rows.find((item) => item.roomKey === roomKey)?.people.map((item) => item.userId) : board?.status;
    },
  };
}
async function ready(first: unknown = aWith()) {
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
  await answer(0, good(boardResponse()));
  assert.equal(store.getState().phase, 'ready');
  assert.deepEqual(routes(), ['GET cleaning/board']);
  assert.equal(store.serverNow(), Date.parse(NOW));
  store.shown(false);
  store.shown(true);
  assert.equal(calls.length, 2);
  assert.equal(store.getState().phase, 'ready');
  store.paused();
  store.resumed();
  assert.equal(calls.length, 3);
});

test('읽기 실패: 처음이면 못 읽은 화면, 보던 것이 있으면 그대로 두고 표시만 한다', async () => {
  const first = setup();
  first.store.enter('o1:u1');
  first.store.shown(true);
  await first.answer(0, lost);
  assert.equal(first.store.getState().phase, 'offline');
  assert.equal(first.store.getState().data, null);

  const { store, answer, who } = await ready(aWith('u3'));
  void store.reload();
  assert.equal(store.getState().refreshing, true);
  await answer(1, failed('failed'));
  assert.equal(store.getState().phase, 'ready');
  assert.equal(store.getState().stale, 'error');
  assert.equal(store.getState().refreshing, false);
  assert.deepEqual(who('a'), ['u3']);
  void store.reload();
  await answer(2, good({ nope: true }));
  assert.equal(store.getState().stale, 'error');
  void store.reload();
  await answer(3, good(aWith()));
  assert.equal(store.getState().stale, null);
  assert.deepEqual(who('a'), []);
});

test('구역 실패: 못 읽은 구역을 빈 목록으로 바꾸지 않는다 — 같은 날의 앞 값은 두고 표시한다', async () => {
  // 처음부터 사람 구역만 못 읽었다: 방 목록은 보이고, 사람은 「못 읽음」 그대로다.
  const first = await ready(boardResponse({ people: { status: 'error' } }));
  assert.equal(first.store.getState().data?.board.status, 'ok');
  assert.equal(first.store.getState().data?.people.status, 'error');
  assert.equal(first.store.getState().stale, null);

  const { store, answer, who } = await ready(aWith('u3'));
  void store.reload();
  await answer(1, good(aWith('u3', 'u4')));
  void store.reload();
  await answer(2, good(boardResponse({ board: { status: 'error' } })));
  assert.deepEqual(who('a'), ['u3', 'u4']);
  assert.equal(store.getState().stale, 'error');
  void store.reload();
  await answer(3, good({ ...(aWith('u3') as object), people: { status: 'error' } }));
  assert.deepEqual(who('a'), ['u3']);
  assert.equal(store.getState().data?.people.status, 'ok');
  assert.equal(store.getState().stale, 'error');
  // 방이 없는 날은 빈 것이다 — 앞 값을 붙들지 않는다.
  void store.reload();
  await answer(4, good(boardResponse({ board: { status: 'empty' } })));
  assert.equal(store.getState().data?.board.status, 'empty');
  assert.equal(store.getState().stale, null);
});

test('날짜가 바뀌면 옛 값을 버린다 — 새 날의 구역을 못 읽었으면 못 읽은 것으로 둔다', async () => {
  const { store, answer } = await ready(aWith('u3'));
  void store.reload();
  await answer(1, good(boardResponse({ today: '2027-03-05', board: { status: 'error' }, people: ok([person('u9')]) })));
  assert.equal(store.getState().data?.today, '2027-03-05');
  assert.equal(store.getState().data?.board.status, 'error');
  assert.equal(store.getState().stale, null);
});

test('한 명 넣기: 서버가 받은 뒤 다시 읽어야 끝난다 — 그동안 잠겨 있다', async () => {
  const { store, answer, routes, bodies, who, timers } = await ready();
  const saving = store.save({ roomKey: 'a', add: [U3], remove: [] });
  assert.equal(store.getState().saving, 'a');
  assert.equal(store.writing(), true);
  // 미리 성공으로 그리지 않는다.
  assert.deepEqual(who('a'), []);
  await answer(1, recorded('assign'));
  assert.equal(store.getState().saving, 'a');
  await answer(2, good(aWith('u3')));
  assert.deepEqual(await saving, { kind: 'done', roomKey: 'a', roomName: 'A', added: [U3], removed: [], gone: 0, had: 0, canUndo: true });
  assert.deepEqual(routes(), ['GET cleaning/board', 'POST cleaning/board/assign', 'GET cleaning/board']);
  assert.deepEqual(bodies(), [{ date: '2027-03-04', roomKey: 'a', userId: 'u3' }]);
  assert.deepEqual(who('a'), ['u3']);
  assert.equal(store.getState().saving, null);
  // 잠긴 방이 없다 — 스스로 다시 읽을 타이머를 걸지 않는다.
  assert.equal(timers.size, 0);
  assert.equal(store.writing(), false);
});

test('여러 명: 넣기 먼저, 한 사람씩 순서대로 보낸다', async () => {
  const { store, calls, answer, routes, bodies } = await ready(aWith('u2'));
  const saving = store.save({ roomKey: 'a', add: [U3, U4], remove: [U2] });
  assert.equal(calls.length, 2);
  await answer(1, recorded('assign'));
  assert.equal(calls.length, 3);
  await answer(2, recorded('assign'));
  await answer(3, recorded('unassign'));
  await answer(4, good(aWith('u3', 'u4')));
  assert.deepEqual(await saving, { kind: 'done', roomKey: 'a', roomName: 'A', added: [U3, U4], removed: [U2], gone: 0, had: 0, canUndo: true });
  assert.deepEqual(routes().slice(1), ['POST cleaning/board/assign', 'POST cleaning/board/assign', 'POST cleaning/board/unassign', 'GET cleaning/board']);
  assert.deepEqual(bodies().map((body) => (body as { userId: string }).userId), ['u3', 'u4', 'u2']);
});

test('두 번 눌러도 한 번만 간다 · 저장 중에는 다른 방도 받지 않는다', async () => {
  const { store, calls, answer } = await ready();
  const first = store.save({ roomKey: 'a', add: [U3], remove: [] });
  assert.deepEqual(await store.save({ roomKey: 'a', add: [U3], remove: [] }), { kind: 'dropped' });
  assert.deepEqual(await store.save({ roomKey: 'b', add: [U3], remove: [] }), { kind: 'dropped' });
  // 저장 중의 당겨서 새로 고침 · 신호도 읽기를 끼워 넣지 않는다.
  assert.equal(await store.reload(), false);
  assert.equal(calls.length, 2);
  await answer(1, recorded('assign'));
  await answer(2, good(aWith('u3')));
  assert.equal((await first).kind, 'done');
  assert.equal(calls.length, 3);
});

test('보낼 것이 없거나 모르는 방이면 보내지 않는다', async () => {
  const { store, calls } = await ready();
  assert.deepEqual(await store.save({ roomKey: 'a', add: [], remove: [] }), { kind: 'dropped' });
  assert.deepEqual(await store.save({ roomKey: 'zz', add: [U3], remove: [] }), { kind: 'dropped' });
  assert.equal(calls.length, 1);
});

test('거절: 거기서 멈추고 까닭을 돌려준다 — 앞의 것은 저장된 것으로 센다', async () => {
  for (const reason of ['stale', 'cancelled', 'conflict', 'has_record', 'forbidden', 'invalid', 'busy']) {
    const { store, calls, answer } = await ready();
    const saving = store.save({ roomKey: 'a', add: [U3, U4], remove: [] });
    await answer(1, refusal('assign', reason));
    await answer(2, good(aWith()));
    assert.deepEqual(await saving, { kind: 'stopped', why: reason, saved: 0 }, reason);
    assert.equal(calls.length, 3);
  }
  const { store, calls, answer, who } = await ready();
  const saving = store.save({ roomKey: 'a', add: [U3, U4], remove: [] });
  await answer(1, recorded('assign'));
  await answer(2, refusal('assign', 'cancelled'));
  await answer(3, good(aWith('u3')));
  assert.deepEqual(await saving, { kind: 'stopped', why: 'cancelled', saved: 1 });
  assert.equal(calls.length, 4);
  assert.deepEqual(who('a'), ['u3']);
});

test('「이미 됨」: 넣기도 빼기도 이번 요청이 한 일이 아니다 — 되돌릴 것에 넣지 않고, 어느 쪽이든 다시 읽는다', async () => {
  const put = await ready();
  const putting = put.store.save({ roomKey: 'a', add: [U3], remove: [] });
  await put.answer(1, already('assign'));
  await put.answer(2, good(aWith('u3')));
  // 그사이 남이 넣었다 — 내가 넣은 것이 아니니 되돌리기를 내놓지 않는다(남의 배정을 빼지 않게).
  assert.deepEqual(await putting, { kind: 'done', roomKey: 'a', roomName: 'A', added: [], removed: [], gone: 0, had: 1, canUndo: false });
  assert.deepEqual(put.who('a'), ['u3']);

  // 한 명은 내가, 한 명은 남이 넣었다 — 되돌릴 사람은 내가 넣은 사람뿐이다.
  const both = await ready();
  const mixing = both.store.save({ roomKey: 'a', add: [U3, U4], remove: [] });
  await both.answer(1, recorded('assign'));
  await both.answer(2, already('assign'));
  await both.answer(3, good(aWith('u3', 'u4')));
  assert.deepEqual(await mixing, { kind: 'done', roomKey: 'a', roomName: 'A', added: [U3], removed: [], gone: 0, had: 1, canUndo: true });

  const out = await ready(aWith('u3'));
  const taking = out.store.save({ roomKey: 'a', add: [], remove: [U3] });
  await out.answer(1, already('unassign'));
  await out.answer(2, good(aWith()));
  // 뺀 사람이 없다 — 되돌릴 것도 없다.
  assert.deepEqual(await taking, { kind: 'done', roomKey: 'a', roomName: 'A', added: [], removed: [], gone: 1, had: 0, canUndo: false });
  assert.deepEqual(out.routes(), ['GET cleaning/board', 'POST cleaning/board/unassign', 'GET cleaning/board']);
  assert.deepEqual(out.who('a'), []);
});

test('답을 못 받으면 다시 보내지 않고, 다시 읽은 담당으로 확인한다', async () => {
  // 저장돼 있었다 — 다만 누가 한 것인지는 모르니 되돌리기는 내놓지 않는다.
  const yes = await ready();
  const first = yes.store.save({ roomKey: 'a', add: [U3], remove: [] });
  await yes.answer(1, lost);
  await yes.answer(2, good(aWith('u3')));
  assert.deepEqual(await first, { kind: 'done', roomKey: 'a', roomName: 'A', added: [U3], removed: [], gone: 0, had: 0, canUndo: false });
  assert.deepEqual(yes.routes(), ['GET cleaning/board', 'POST cleaning/board/assign', 'GET cleaning/board']);

  // 저장되지 않았다.
  const no = await ready();
  const second = no.store.save({ roomKey: 'a', add: [U3], remove: [] });
  await no.answer(1, lost);
  await no.answer(2, good(aWith()));
  assert.deepEqual(await second, { kind: 'stopped', why: 'network', saved: 0 });
  assert.equal(no.calls.length, 3);
  assert.equal(no.store.getState().unsettled, null);

  // 빼기도 같다.
  const out = await ready(aWith('u3'));
  const third = out.store.save({ roomKey: 'a', add: [], remove: [U3] });
  await out.answer(1, lost);
  await out.answer(2, good(aWith()));
  assert.deepEqual(await third, { kind: 'done', roomKey: 'a', roomName: 'A', added: [], removed: [U3], gone: 0, had: 0, canUndo: false });
});

test('답을 못 받았고 뒤에 보낼 사람이 남았으면 더 보내지 않는다 — 「일부 저장됨」', async () => {
  const { store, calls, answer } = await ready();
  const saving = store.save({ roomKey: 'a', add: [U3, U4], remove: [] });
  await answer(1, lost);
  await answer(2, good(aWith('u3')));
  assert.deepEqual(await saving, { kind: 'stopped', why: 'network', saved: 1 });
  assert.equal(calls.length, 3);
});

test('서버 오류(500) · 모르는 답은 「이미 됨」이 아니다 — 다시 읽어 확인한다', async () => {
  for (const bad of [failed('failed'), good({ ok: true, assign: { kind: 'queued' } }), good(null)]) {
    const { store, answer } = await ready();
    const saving = store.save({ roomKey: 'a', add: [U3], remove: [] });
    await answer(1, bad);
    await answer(2, good(aWith()));
    assert.deepEqual(await saving, { kind: 'stopped', why: 'generic', saved: 0 });
  }
  const { store, answer } = await ready();
  const saving = store.save({ roomKey: 'a', add: [U3], remove: [] });
  await answer(1, failed('failed'));
  await answer(2, good(aWith('u3')));
  assert.equal((await saving).kind, 'done');
});

test('답도 못 받고 다시 읽기도 실패하면 모른다 — 그 방은 새로 읽을 때까지 잠긴다', async () => {
  const { store, calls, answer, timers, fire } = await ready();
  const saving = store.save({ roomKey: 'a', add: [U3], remove: [] });
  await answer(1, lost);
  await answer(2, lost);
  assert.deepEqual(await saving, { kind: 'unsure', saved: 0 });
  assert.equal(store.getState().unsettled, 'a');
  assert.equal(store.getState().saving, null);
  assert.equal(store.getState().stale, 'offline');
  // 스스로 다시 보내지 않는다 — 읽기만 다시 한다.
  assert.deepEqual(await store.save({ roomKey: 'a', add: [U3], remove: [] }), { kind: 'dropped' });
  assert.equal(timers.size, 1);
  fire();
  assert.deepEqual(calls.map(({ request }) => request.method), ['GET', 'POST', 'GET', 'GET']);
  await answer(3, good(aWith('u3')));
  assert.equal(store.getState().unsettled, null);
  assert.equal(store.getState().stale, null);
});

test('다시 읽었는데 방 구역만 못 읽었어도 모른다 — 앞서 그린 담당으로 판정하지 않는다', async () => {
  const { store, answer, who } = await ready();
  const saving = store.save({ roomKey: 'a', add: [U3], remove: [] });
  await answer(1, lost);
  await answer(2, good(boardResponse({ board: { status: 'error' } })));
  assert.deepEqual(await saving, { kind: 'unsure', saved: 0 });
  assert.equal(store.getState().unsettled, 'a');
  assert.deepEqual(who('a'), []);
});

test('저장은 됐는데 새 담당을 못 읽었으면 저장됐다고 말하되, 그 방은 잠근다', async () => {
  const { store, answer } = await ready();
  const saving = store.save({ roomKey: 'a', add: [U3], remove: [] });
  await answer(1, recorded('assign'));
  await answer(2, failed('failed'));
  // 새 담당을 읽지 못했다 — 되돌리기는 내놓지 않는다(그 방이 잠겨 있어 눌러도 아무 일도 없다).
  assert.deepEqual(await saving, { kind: 'done', roomKey: 'a', roomName: 'A', added: [U3], removed: [], gone: 0, had: 0, canUndo: false });
  assert.equal(store.getState().unsettled, 'a');
  assert.equal(store.getState().stale, 'error');
  void store.reload();
  await answer(3, good(aWith('u3')));
  assert.equal(store.getState().unsettled, null);
});

test('다시 읽으니 그 방이 목록에 없으면 모른다', async () => {
  const { store, answer } = await ready();
  const saving = store.save({ roomKey: 'a', add: [U3], remove: [] });
  await answer(1, lost);
  await answer(2, good(withRows([row('b')])));
  assert.deepEqual(await saving, { kind: 'unsure', saved: 0 });
});

test('되돌리기: 넣은 사람을 빼고 뺀 사람을 다시 넣는다 — 같은 저장 길을 탄다', async () => {
  const { store, answer, bodies, routes, who } = await ready(aWith('u2'));
  const saving = store.save({ roomKey: 'a', add: [U3], remove: [U2] });
  await answer(1, recorded('assign'));
  await answer(2, recorded('unassign'));
  await answer(3, good(aWith('u3')));
  const end = await saving;
  assert.equal(end.kind, 'done');
  if (end.kind !== 'done') return;
  assert.equal(end.canUndo, true);
  const undo = store.save({ roomKey: end.roomKey, add: end.removed, remove: end.added });
  await answer(4, recorded('assign'));
  await answer(5, recorded('unassign'));
  await answer(6, good(aWith('u2')));
  assert.equal((await undo).kind, 'done');
  assert.deepEqual(routes().slice(4), ['POST cleaning/board/assign', 'POST cleaning/board/unassign', 'GET cleaning/board']);
  assert.deepEqual(bodies().slice(2).map((body) => (body as { userId: string }).userId), ['u2', 'u3']);
  assert.deepEqual(who('a'), ['u2']);
});

test('그사이 시작한 방은 되돌리기를 내놓지 않는다(웹과 같다)', async () => {
  const { store, answer } = await ready();
  const saving = store.save({ roomKey: 'a', add: [U3], remove: [] });
  await answer(1, recorded('assign'));
  await answer(2, good(withRows([row('a', { kind: 'progress', canAdd: false, people: [seat('u3', { removable: false })] })])));
  const end = await saving;
  assert.equal(end.kind === 'done' && end.canUndo, false);
});

test('보낼 날짜는 읽은 응답의 오늘이다', async () => {
  const { store, answer, bodies } = await ready(boardResponse({ today: '2027-03-09' }));
  void store.save({ roomKey: 'a', add: [U3], remove: [] });
  await answer(1, recorded('assign'));
  assert.deepEqual(bodies(), [{ date: '2027-03-09', roomKey: 'a', userId: 'u3' }]);
});

test('저장하는 사이 계정 · 회사가 바뀌면 결과를 버리고 전부 비운다', async () => {
  const { store, calls, answer } = await ready(aWith('u3'));
  const saving = store.save({ roomKey: 'a', add: [U4], remove: [] });
  store.enter('o2:u1');
  assert.equal(store.getState().data, null);
  assert.equal(store.getState().saving, null);
  assert.equal(store.getState().owner, 'o2:u1');
  assert.equal(calls[1].request.signal?.aborted, true);
  await answer(1, recorded('assign'));
  assert.deepEqual(await saving, { kind: 'dropped' });
  // 새 주인의 읽기만 남는다 — 옛 답은 그리지 않는다.
  await answer(2, good(aWith()));
  assert.equal(store.getState().phase, 'ready');
  assert.equal(store.getState().unsettled, null);
  store.leave();
  assert.deepEqual(store.getState(), { owner: null, phase: 'idle', data: null, refreshing: false, stale: null, saving: null, unsettled: null });
});

test('늦게 온 옛 주인의 읽기는 버린다', async () => {
  const { store, answer } = setup();
  store.enter('o1:u1');
  store.shown(true);
  store.enter('o2:u1');
  await answer(0, good(aWith('u3')));
  assert.equal(store.getState().data, null);
  await answer(1, good(aWith('u4')));
  assert.equal(store.getState().owner, 'o2:u1');
  assert.equal(store.getState().phase, 'ready');
});

test('403 이면 비우고 권한 없음, 세션을 다시 확인한다 — 저장 중이어도', async () => {
  const read = setup();
  read.store.enter('o1:u1');
  read.store.shown(true);
  await read.answer(0, failed('forbidden'));
  assert.equal(read.store.getState().phase, 'denied');
  assert.equal(read.doubts(), 1);

  const { store, answer, doubts } = await ready();
  const saving = store.save({ roomKey: 'a', add: [U3], remove: [] });
  await answer(1, failed('forbidden'));
  assert.deepEqual(await saving, { kind: 'dropped' });
  assert.equal(store.getState().phase, 'denied');
  assert.equal(store.getState().data, null);
  assert.equal(doubts(), 1);
});

test('저장의 401 은 모르는 답이다 — 다시 읽어 판정한다', async () => {
  const { store, answer, doubts } = await ready();
  const saving = store.save({ roomKey: 'a', add: [U3], remove: [] });
  await answer(1, failed('unauthorized'));
  assert.equal(doubts(), 0);
  assert.equal(store.getState().phase, 'ready');
  await answer(2, good(aWith('u3')));
  assert.equal((await saving).kind, 'done');
  assert.equal(doubts(), 0);
});

test('저장하는 사이 화면이 가려지면 옛 상태를 남기지 않고, 다시 보일 때 처음부터 읽는다', async () => {
  const { store, calls, answer } = await ready();
  const saving = store.save({ roomKey: 'a', add: [U3], remove: [] });
  store.shown(false);
  await answer(1, recorded('assign'));
  assert.deepEqual(await saving, { kind: 'dropped' });
  assert.equal(store.getState().data, null);
  assert.equal(store.getState().saving, null);
  store.shown(true);
  assert.equal(calls.length, 3);
  await answer(2, good(aWith('u3')));
  assert.equal(store.getState().phase, 'ready');
});

test('실시간: 응답이 준 주제 · 이벤트 · 종류로 듣는다 — 없으면 회사 주제를 만든다', async () => {
  const { store, live, calls, timers, fire, answer } = await ready(boardResponse({ live: { topic: 'custom:o1', event: 'tick', kinds: ['rooms'] } }));
  assert.equal(live.topics.at(-1), 'custom:o1#tick');
  live.handlers?.onSignal({ kind: 'cleaning_assign' });
  assert.equal(timers.size, 0);
  live.handlers?.onSignal({ kind: 'rooms' });
  live.handlers?.onSignal({ kind: 'rooms' });
  // 몰려 온 신호는 하나로 묶는다.
  assert.equal(timers.size, 1);
  assert.equal([...timers.values()][0].ms, CLEANING_SIGNAL_MS);
  fire();
  assert.equal(calls.length, 2);
  // 같은 주제인데 종류만 바뀌어도 새 종류로 듣는다(연결은 그대로).
  const topics = live.topics.length;
  await answer(1, good(boardResponse({ live: { topic: 'custom:o1', event: 'tick', kinds: ['reservations'] } })));
  assert.equal(live.topics.length, topics);
  live.handlers?.onSignal({ kind: 'rooms' });
  assert.equal(timers.size, 0);
  live.handlers?.onSignal({ kind: 'reservations' });
  assert.equal(timers.size, 1);
  live.handlers?.onCatchUp();
  assert.equal(timers.size, 1);
  store.shown(false);
  assert.equal(timers.size, 0);
  assert.equal(live.handlers, null);

  const bare = await ready(boardResponse({ live: undefined }));
  assert.equal(bare.live.topics.length, 1);
  assert.deepEqual(BOARD_LIVE_KINDS, LIVE.kinds);
  bare.live.handlers?.onSignal({ kind: 'reservations' });
  assert.equal(bare.timers.size, 1);
  bare.live.handlers?.onSignal({ kind: 'messages' });
  assert.equal(bare.timers.size, 1);
});

test('실시간: 저장하는 동안 온 신호는 버린다(저장 뒤 늘 다시 읽는다) · 읽는 중이면 끝난 뒤 한 번 더', async () => {
  const { store, live, calls, timers, answer } = await ready();
  void store.reload();
  live.handlers?.onSignal({ kind: 'cleaning_assign' });
  assert.equal(timers.size, 0);
  await answer(1, good(aWith()));
  assert.equal(timers.size, 1);
  timers.clear();
  const saving = store.save({ roomKey: 'a', add: [U3], remove: [] });
  live.handlers?.onSignal({ kind: 'cleaning_assign' });
  assert.equal(timers.size, 0);
  await answer(2, recorded('assign'));
  await answer(3, good(aWith('u3')));
  await saving;
  assert.equal(calls.length, 4);
});

test('앱이 뒤로 가면 실시간을 쉬고, 토큰이 바뀌면 알린다', async () => {
  const { store, live } = await ready();
  store.paused();
  assert.equal(live.pauses, 1);
  store.resumed();
  assert.equal(live.resumes, 1);
  store.tokenChanged();
  assert.equal(live.tokens, 1);
});

test('문지기: 원할 때만 들어가고, 꺼지면 비운다', () => {
  const seen: string[] = [];
  type Session = Parameters<typeof createCleaningBoardGate>[0]['session'] extends () => infer S ? S : never;
  let session: Session = { phase: { kind: 'ready', me: meOf('u1', 'o1') }, switching: false, ending: false } as unknown as Session;
  const gate = createCleaningBoardGate({ store: { enter: (owner) => void seen.push(owner), leave: () => void seen.push('leave') }, session: () => session });
  gate.sync();
  assert.deepEqual(seen, []);
  gate.want(true);
  assert.deepEqual(seen, ['o1:u1']);
  gate.want(true);
  assert.equal(seen.length, 1);
  session = { ...session, phase: { kind: 'signed-out', ended: false } };
  gate.sync();
  assert.equal(seen.length, 1);
  gate.want(false);
  assert.deepEqual(seen.slice(1), ['leave']);
});

test('잠긴 방이 남아 있으면 까닭과 상관없이 다시 읽는다 — 간격은 늘리되 30초까지, 화면을 떠나면 멈춘다', async () => {
  const { store, calls, answer, timers, fire } = await ready();
  const waits = () => [...timers.values()].map((timer) => timer.ms);
  const saving = store.save({ roomKey: 'a', add: [U3], remove: [] });
  await answer(1, recorded('assign'));
  // 확인 읽기가 서버 오류(500)로 끝났다.
  await answer(2, failed('failed'));
  await saving;
  assert.equal(store.getState().unsettled, 'a');
  assert.deepEqual(waits(), [CLEANING_HEAL_BASE_MS]);
  // 점검 중.
  fire();
  await answer(3, { kind: 'maintenance' } as Answer);
  assert.deepEqual(waits(), [CLEANING_HEAL_BASE_MS * 2]);
  // 방 구역만 못 읽었다 — 여전히 잠겨 있으니 간격을 처음으로 돌리지 않고 또 읽는다.
  fire();
  await answer(4, good(boardResponse({ board: { status: 'error' } })));
  assert.equal(store.getState().unsettled, 'a');
  assert.deepEqual(waits(), [CLEANING_HEAL_BASE_MS * 4]);
  for (let index = 5; index < 9; index += 1) {
    fire();
    await answer(index, failed('failed'));
  }
  assert.deepEqual(waits(), [CLEANING_HEAL_MAX_MS]);
  // 화면을 떠나면 멈추고, 돌아오면 바로 읽는다.
  store.shown(false);
  assert.equal(timers.size, 0);
  store.shown(true);
  assert.equal(calls.length, 10);
  await answer(9, good(aWith('u3')));
  assert.equal(store.getState().unsettled, null);
  assert.equal(timers.size, 0);
});

test('잠긴 방이 없으면 서버 오류로 스스로 다시 읽지 않는다', async () => {
  const { store, answer, timers } = await ready();
  void store.reload();
  await answer(1, failed('failed'));
  assert.equal(store.getState().stale, 'error');
  assert.equal(timers.size, 0);
});

test('방 구역을 못 읽은 읽기로는 잠긴 방을 풀지 않는다 — 방 목록을 새로 읽어야 풀린다', async () => {
  const { store, answer } = await ready();
  const saving = store.save({ roomKey: 'a', add: [U3], remove: [] });
  await answer(1, lost);
  await answer(2, lost);
  await saving;
  void store.reload();
  await answer(3, good(boardResponse({ board: { status: 'error' } })));
  assert.equal(store.getState().unsettled, 'a');
  assert.deepEqual(await store.save({ roomKey: 'a', add: [U3], remove: [] }), { kind: 'dropped' });
  void store.reload();
  await answer(4, good(aWith('u3')));
  assert.equal(store.getState().unsettled, null);
});

test('확인 읽기를 기다리는 사이 계정 · 회사가 바뀌면 결과를 버린다 — 새 주인에게 잠긴 방을 남기지 않는다', async () => {
  const { store, calls, answer } = await ready();
  const saving = store.save({ roomKey: 'a', add: [U3], remove: [] });
  await answer(1, recorded('assign'));
  assert.equal(calls.length, 3);
  store.enter('o2:u1');
  await answer(2, good(aWith('u3')));
  assert.deepEqual(await saving, { kind: 'dropped' });
  assert.equal(store.getState().owner, 'o2:u1');
  assert.equal(store.getState().unsettled, null);
  assert.equal(store.getState().saving, null);
});

test('앱이 뒤에 있거나 화면이 가려져 있으면 저장을 보내지 않는다', async () => {
  const { store, routes } = await ready();
  store.paused();
  assert.deepEqual(await store.save({ roomKey: 'a', add: [U3], remove: [] }), { kind: 'dropped' });
  store.resumed();
  store.shown(false);
  assert.deepEqual(await store.save({ roomKey: 'a', add: [U3], remove: [] }), { kind: 'dropped' });
  assert.equal(routes().includes('POST cleaning/board/assign'), false);
  assert.equal(store.getState().saving, null);
});

test('실시간: 가려진 동안에는 듣지 않고, 회사가 바뀌거나 나가면 듣기를 끊는다', async () => {
  const { store, live } = setup();
  store.enter('o1:u1');
  assert.deepEqual(live.topics, []);
  assert.equal(live.handlers, null);
  store.shown(true);
  assert.equal(live.topics.length, 1);
  const stops = live.stops;
  store.enter('o2:u1');
  assert.equal(live.stops, stops + 1);
  assert.equal(live.topics.at(-1), 'beds24-live:o2#changed');
  store.leave();
  assert.equal(live.stops, stops + 2);
  assert.equal(live.handlers, null);
});
