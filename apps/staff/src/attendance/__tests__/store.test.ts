import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ApiRequest, ApiResult } from '../../core/api.ts';
import { deferred, tick } from '../../core/__tests__/helpers.ts';
import { createServerClock } from '../../home/serverClock.ts';
import { panelOf } from '../view.ts';
import { ATTENDANCE_FOLLOW_UP_MS, ATTENDANCE_HEAL_BASE_MS, createAttendanceGate, createAttendanceStore } from '../store.ts';
import { at, gate, ok, response, resting, working } from './fixtures.ts';

type Answer = ApiResult<unknown>;
const good = (over: Record<string, unknown> = {}): Answer => ({ kind: 'ok', data: response(over) });
const onWork = (over: Record<string, unknown> = {}) => good({ clock: ok({ ...working, ...over }) });
const onRest = good({ clock: ok({ ...working, state: 'on_break', openBreakStartedAt: at(0), breakCount: 1 }) });
const wrote = (kind: string, reason?: string): Answer => ({ kind: 'ok', data: { ok: true, break: { kind, action: 'start', reason } } });
const failed = (errorKey: string): Answer => ({ kind: 'error', errorKey, retryAfterSeconds: null }) as unknown as Answer;
const lost: Answer = { kind: 'network' };

function setup() {
  const calls: { request: ApiRequest; answer: ReturnType<typeof deferred<Answer>> }[] = [];
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let id = 0;
  let device = 0;
  let doubts = 0;
  const store = createAttendanceStore({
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
    doubts: () => doubts,
    pass: (ms: number) => (device += ms),
    /** n 번째 요청에 답한다. */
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
    kind: () => panelOf(store.getState()).kind,
  };
}
async function ready(first: Answer) {
  const kit = setup();
  kit.store.enter('o1:u1');
  kit.store.shown(true);
  await kit.answer(0, first);
  return kit;
}

test('안 보이는 동안에는 읽지 않고, 보이면 읽는다', async () => {
  const { store, calls, answer, kind } = setup();
  store.enter('o1:u1');
  assert.equal(calls.length, 0);
  store.shown(true);
  assert.equal(kind(), 'loading');
  await answer(0, onWork());
  assert.equal(kind(), 'working');
  store.shown(false);
  store.shown(true);
  assert.equal(calls.length, 2);
  // 다시 읽는 동안 보던 것은 그대로다.
  assert.equal(kind(), 'working');
});

test('늦은 답을 버린다 — 앞 요청 · 다른 회사 · 다른 사람 · 로그아웃', async () => {
  const kit = setup();
  const { store, calls, answer } = kit;
  store.enter('o1:u1');
  store.shown(true);
  void store.reload();
  assert.equal(calls[0].request.signal?.aborted, true);
  await answer(1, onWork());
  await answer(0, good());
  assert.equal(kit.kind(), 'working');

  void store.reload();
  store.enter('o2:u1');
  assert.equal(store.getState().data, null);
  await answer(2, onWork({ siteName: 'OLD' }));
  assert.equal(store.getState().data, null);
  await answer(3, good());
  assert.equal(kit.kind(), 'idle');

  void store.reload();
  store.leave();
  await answer(4, onWork());
  assert.deepEqual([store.getState().data, store.getState().owner, store.getState().phase], [null, null, 'idle']);
});

test('쓰기 중에 회사가 바뀌면 그 답은 새 화면을 못 건드린다', async () => {
  const { store, answer, calls } = await ready(onWork());
  const result = store.startBreak();
  store.enter('o2:u1');
  assert.equal(calls[1].request.signal?.aborted, true);
  await answer(1, wrote('recorded'));
  assert.equal(await result, 'dropped');
  assert.deepEqual([store.getState().data, store.getState().sending, store.getState().problem], [null, null, null]);
});

test('휴게 시작 — 서버가 적었다고 하고 다시 읽은 뒤에야 휴게가 된다', async () => {
  for (const kindOfAnswer of ['recorded', 'already_recorded']) {
    const { store, calls, answer, kind, routes } = await ready(onWork());
    const result = store.startBreak();
    assert.deepEqual(calls[1].request.body, { action: 'start', sessionId: 's1', breakCount: 0 });
    assert.deepEqual([kind(), store.getState().sending, store.writing()], ['working', 'start', true]);
    // 누르는 동안 다시 눌러도 나가지 않는다.
    assert.equal(await store.startBreak(), 'dropped');
    void store.reload();
    assert.equal(calls.length, 2);
    await answer(1, wrote(kindOfAnswer));
    assert.deepEqual([kind(), store.getState().sending], ['working', 'start']);
    await answer(2, onRest);
    assert.equal(await result, 'done');
    assert.deepEqual([kind(), store.getState().sending, store.writing()], ['on_break', null, false]);
    assert.deepEqual(routes(), ['GET attendance', 'POST attendance/breaks', 'GET attendance']);
  }
});

test('응답 유실 — 다시 보내지 않고 읽어서 확인한다', async () => {
  // 실은 저장됐다.
  const saved = await ready(onWork());
  let result = saved.store.startBreak();
  await saved.answer(1, lost);
  await saved.answer(2, onRest);
  assert.equal(await result, 'done');
  assert.equal(saved.store.getState().problem, null);
  // 저장되지 않았다.
  const unsaved = await ready(onWork());
  result = unsaved.store.startBreak();
  await unsaved.answer(1, lost);
  await unsaved.answer(2, onWork());
  assert.equal(await result, 'failed');
  assert.equal(unsaved.store.getState().problem, 'network');
  assert.equal(unsaved.routes().filter((route) => route.startsWith('POST')).length, 1);
});

test('응답도 확인도 잃으면 — 다시 누를 때 처음과 같은 것을 보낸다', async () => {
  const { store, calls, answer, timers } = await ready(onWork());
  const first = store.startBreak();
  await answer(1, lost);
  await answer(2, lost);
  assert.equal(await first, 'failed');
  assert.deepEqual([store.getState().problem, store.getState().stale], ['network', 'offline']);
  assert.equal(timers.size, 1);
  const again = store.startBreak();
  assert.equal(timers.size, 0);
  assert.deepEqual(calls[3].request.body, calls[1].request.body);
  await answer(3, wrote('already_recorded'));
  await answer(4, onRest);
  assert.equal(await again, 'done');
});

test('저장은 됐는데 새 상태를 못 읽으면 옛 상태를 두지 않는다', async () => {
  const { store, answer, kind } = await ready(onWork());
  const result = store.startBreak();
  await answer(1, wrote('recorded'));
  await answer(2, failed('failed'));
  assert.equal(await result, 'done');
  assert.equal(kind(), 'unread');
});

test('거절 — 다시 읽고 사용자가 다시 누른다. 모르는 까닭 · 모르는 답도 성공이 아니다', async () => {
  const cases: [Answer, string][] = [
    [wrote('refused', 'state_changed'), 'generic'],
    [wrote('refused', 'already_on_break'), 'already_on_break'],
    [wrote('refused', 'no_session'), 'no_session'],
    [wrote('refused', 'moon'), 'generic'],
    [wrote('queued'), 'generic'],
    [failed('failed'), 'generic'],
    [failed('conflict'), 'generic'],
    [{ kind: 'maintenance' } as unknown as Answer, 'network'],
  ];
  for (const [answerOf, problem] of cases) {
    const { store, answer, calls, routes } = await ready(onWork());
    const result = store.startBreak();
    await answer(1, answerOf);
    await answer(2, onWork());
    assert.equal(await result, 'failed');
    assert.deepEqual([store.getState().problem, store.getState().sending], [problem, null]);
    assert.equal(routes().length, 3);
    // 다음 읽기가 되면 지운다.
    void store.reload();
    await answer(calls.length - 1, onWork());
    assert.equal(store.getState().problem, null);
  }
});

test('휴게 끝', async () => {
  const { store, calls, answer, kind } = await ready(good({ clock: ok(resting) }));
  const result = store.endBreak();
  assert.deepEqual(calls[1].request.body, { action: 'end', sessionId: 's1', breakCount: 2 });
  await answer(1, lost);
  await answer(2, onWork({ breakCount: 2, closedBreakSeconds: 1200 }));
  assert.equal(await result, 'done');
  assert.equal(kind(), 'working');
});

test('401 · 403 — 비우고 세션을 확인한다. 읽기든 쓰기든 같다', async () => {
  for (const [key, phase] of [['unauthorized', 'idle'], ['disabled', 'denied'], ['locked', 'denied']] as const) {
    const reading = await ready(onWork());
    void reading.store.reload();
    await reading.answer(1, failed(key));
    assert.deepEqual([reading.store.getState().phase, reading.store.getState().data, reading.doubts()], [phase, null, 1], key);

    const writing = await ready(onWork());
    const result = writing.store.startBreak();
    await writing.answer(1, failed(key));
    assert.equal(await result, 'dropped');
    assert.deepEqual([writing.store.getState().phase, writing.store.getState().data, writing.store.writing(), writing.doubts()], [phase, null, false, 1], key);
    assert.equal(writing.calls.length, 2);
  }
});

test('계속 401 이면 되풀이하지 않고 오류로 선다', async () => {
  const { store, answer, calls, doubts } = await ready(failed('unauthorized'));
  assert.equal(doubts(), 1);
  store.enter('o1:u1');
  await answer(1, failed('unauthorized'));
  assert.equal(store.getState().phase, 'error');
  store.enter('o1:u1');
  assert.equal(calls.length, 2);
});

test('못 읽음 — 오프라인만 스스로 다시 읽고, 점검 · 서버 오류는 사용자가 누른다', async () => {
  const off = await ready(lost);
  assert.equal(off.store.getState().phase, 'offline');
  assert.equal([...off.timers.values()][0].ms, ATTENDANCE_HEAL_BASE_MS);
  off.fire();
  await off.answer(1, onWork());
  assert.equal(off.kind(), 'working');
  for (const [result, phase] of [[{ kind: 'maintenance' } as unknown as Answer, 'maintenance'], [failed('failed'), 'error'], [{ kind: 'ok', data: { ok: true } } as Answer, 'error']] as const) {
    const kit = await ready(result);
    assert.deepEqual([kit.store.getState().phase, kit.timers.size], [phase, 0]);
  }
  // 보던 것이 있으면 남기고 알린다.
  const seen = await ready(onWork());
  void seen.store.reload();
  await seen.answer(1, failed('failed'));
  assert.deepEqual([seen.kind(), seen.store.getState().stale, seen.store.getState().refreshing], ['working', 'error', false]);
});

test('촬영 화면에 다녀오면 옛 상태를 보이지 않고 새로 읽는다', async () => {
  const { store, answer, kind } = await ready(good());
  store.goPunch();
  store.shown(false);
  store.shown(true);
  assert.equal(kind(), 'loading');
  await answer(1, onWork());
  assert.equal(kind(), 'working');
});

test('쓰는 중에 화면을 떠나면 결과는 알리지 않고, 돌아오면 처음부터 읽는다', async () => {
  const { store, answer, calls, kind } = await ready(onWork());
  const result = store.startBreak();
  store.shown(false);
  await answer(1, wrote('recorded'));
  assert.equal(await result, 'dropped');
  assert.equal(store.writing(), false);
  store.shown(true);
  assert.equal(kind(), 'loading');
  await answer(calls.length - 1, onRest);
  assert.equal(kind(), 'on_break');
});

test('확인하러 읽는 중에 떠났다 돌아와도 단추가 잠긴 채 남지 않는다', async () => {
  const { store, answer, calls, kind } = await ready(onWork());
  const result = store.startBreak();
  await answer(1, wrote('recorded'));
  store.shown(false);
  store.shown(true);
  await answer(2, onRest);
  await result;
  assert.equal(store.writing(), false);
  if (calls.length > 3) await answer(calls.length - 1, onRest);
  assert.equal(kind(), 'on_break');
  assert.equal(store.getState().sending, null);
});

const asked = good({ clock: ok(working), reminder: ok({ sessionId: 's1', timeLabel: '18:00' }) });
const reply = (kind: string, reason?: string): Answer => ({ kind: 'ok', data: { ok: true, reminder: { kind, sessionId: 's1', reason } } });

test('퇴근 안내 — 저장을 확인한 뒤에 닫고, 못 하면 남긴다', async () => {
  const fine = await ready(asked);
  let result = fine.store.answerReminder('still_working');
  assert.deepEqual([fine.calls[1].request.method, fine.calls[1].request.path, fine.calls[1].request.body], ['PUT', 'attendance/reminder', { response: 'still_working' }]);
  assert.equal(fine.store.getState().prompt?.sending, 'still_working');
  await fine.answer(1, reply('recorded'));
  assert.equal(await result, 'done');
  assert.equal(fine.store.getState().prompt, null);

  const bad = await ready(asked);
  result = bad.store.answerReminder('still_working');
  await bad.answer(1, lost);
  await bad.answer(2, asked);
  assert.equal(await result, 'failed');
  assert.deepEqual([bad.store.getState().prompt?.failed, bad.store.getState().prompt?.sending], [true, null]);

  // 답만 잃었고 실은 저장됐다.
  const silent = await ready(asked);
  result = silent.store.answerReminder('still_working');
  await silent.answer(1, lost);
  await silent.answer(2, onWork());
  assert.equal(await result, 'done');
  assert.equal(silent.store.getState().prompt, null);
});

test('퇴근 안내 — 「퇴근했어요」는 저장에 실패해도 정정으로 보낸다', async () => {
  const { store, answer, calls } = await ready(asked);
  const result = store.answerReminder('left_work');
  await answer(1, lost);
  assert.equal(await result, 'done');
  assert.equal(calls.length, 2);
  assert.equal(store.getState().prompt, null);
});

test('닫은 안내는 보는 동안 다시 뜨지 않고, 다시 들어오면 또 묻는다', async () => {
  const { store, answer } = await ready(asked);
  store.closePrompt();
  void store.reload();
  await answer(1, asked);
  assert.equal(store.getState().prompt, null);
  store.shown(false);
  store.shown(true);
  await answer(2, asked);
  assert.equal(store.getState().prompt?.sessionId, 's1');
});

test('이른 출근 막기 — 켜 둔 화면은 3분마다 한 번만 다시 받는다', async () => {
  const { store, calls, pass, answer } = await ready(good({ gate: ok(gate) }));
  store.recheckGate();
  assert.equal(calls.length, 1);
  pass(181_000);
  store.recheckGate();
  store.recheckGate();
  assert.equal(calls.length, 2);
  await answer(1, lost);
  store.recheckGate();
  assert.equal(calls.length, 2);
});

test('뒤에 갔다 오면 다시 읽는다', async () => {
  const { store, calls } = await ready(onWork());
  store.paused();
  store.resumed();
  store.resumed();
  assert.equal(calls.length, 2);
});

test('문지기 — 스위치 · 세션 · 사람이 바뀔 때 들어가고 나온다', () => {
  const log: string[] = [];
  const me = (user: string, organization: string) => ({ user: { id: user }, organization: { id: organization } });
  type Session = Parameters<typeof createAttendanceGate>[0]['session'] extends () => infer S ? S : never;
  let session = { phase: { kind: 'ready', me: me('u1', 'o1') }, switching: null, ending: null } as unknown as Session;
  const keeper = createAttendanceGate({ store: { enter: (owner) => void log.push(owner), leave: () => void log.push('leave') }, session: () => session });
  keeper.sync();
  assert.deepEqual(log, []);
  keeper.want(true);
  session = { ...session, phase: { kind: 'ready', me: me('u2', 'o1') } } as unknown as Session;
  keeper.sync();
  keeper.want(false);
  keeper.sync();
  assert.deepEqual(log, ['o1:u1', 'o1:u2', 'leave']);
});

test('거절 error · 모르는 까닭인데 읽어 보니 저장됐다 — 성공이다. 까닭이 분명하면 거절이다', async () => {
  for (const [reason, expected] of [['error', 'done'], ['moon', 'done'], ['state_changed', 'failed'], ['already_on_break', 'failed']] as const) {
    const { store, answer, kind } = await ready(onWork());
    const result = store.startBreak();
    await answer(1, wrote('refused', reason));
    await answer(2, onRest);
    assert.equal(await result, expected, reason);
    assert.equal(kind(), 'on_break');
    assert.equal(store.getState().problem === null, expected === 'done', reason);
  }
});

test('촬영에서 돌아오면 바로 한 번, 몇 초 뒤 한 번 더 읽는다', async () => {
  const kit = await ready(good());
  const { store, calls, timers, answer, fire, kind } = kit;
  store.goPunch();
  store.shown(false);
  assert.equal(timers.size, 0);
  store.shown(true);
  assert.deepEqual([calls.length, timers.size], [2, 1]);
  assert.equal([...timers.values()][0].ms, ATTENDANCE_FOLLOW_UP_MS);
  // 서버 저장보다 빨랐다 — 아직 출근 전이다.
  await answer(1, good());
  assert.equal(kind(), 'idle');
  fire();
  await answer(2, onWork());
  assert.deepEqual([kind(), calls.length, timers.size], ['working', 3, 0]);
  // 그냥 다녀온 때는 한 번만 읽는다.
  store.shown(false);
  store.shown(true);
  assert.deepEqual([calls.length, timers.size], [4, 0]);
});

test('촬영이 근태가 아닌 곳에서 열렸어도 돌아오면 옛 상태를 보이지 않고 두 번 읽는다', async () => {
  const { store, timers, kind } = await ready(good());
  store.shown(false);
  store.goPunch();
  store.shown(true);
  assert.deepEqual([kind(), timers.size], ['loading', 1]);
});

test('한 번 더 읽기는 떠남 · 회사 바뀜 · 로그아웃 때 취소되고, 뒤에 갔다 오면 다시 건다', async () => {
  const back = async () => {
    const kit = await ready(good());
    kit.store.goPunch();
    kit.store.shown(false);
    kit.store.shown(true);
    await kit.answer(1, good());
    assert.equal(kit.timers.size, 1);
    return kit;
  };
  const left = await back();
  left.store.shown(false);
  assert.equal(left.timers.size, 0);
  const moved = await back();
  moved.store.enter('o2:u1');
  assert.equal(moved.timers.size, 0);
  const out = await back();
  out.store.leave();
  assert.equal(out.timers.size, 0);
  const slept = await back();
  slept.store.paused();
  assert.equal(slept.timers.size, 0);
  slept.store.resumed();
  assert.equal(slept.timers.size, 1);
});

test('퇴근 안내 — 이미 끝난 근무면 성공이라 하지 않고 닫고 다시 읽는다', async () => {
  const { store, answer, calls } = await ready(asked);
  const result = store.answerReminder('still_working');
  await answer(1, reply('refused', 'no_session'));
  assert.equal(await result, 'dropped');
  assert.equal(store.getState().prompt, null);
  assert.equal(calls.length, 3);
  // 「퇴근했어요」는 그래도 정정으로 보낸다.
  const left = await ready(asked);
  const leaving = left.store.answerReminder('left_work');
  await left.answer(1, reply('refused', 'no_session'));
  assert.equal(await leaving, 'done');
});

test('퇴근 안내 — 거절 error 여도 읽어 보니 저장됐으면 닫는다', async () => {
  const { store, answer } = await ready(asked);
  const result = store.answerReminder('still_working');
  await answer(1, reply('refused', 'error'));
  await answer(2, onWork());
  assert.equal(await result, 'done');
  assert.equal(store.getState().prompt, null);
});

test('퇴근 안내 — 보내는 중에 시트를 내린 것은 저장된 것이 아니다. 못 했으면 다시 보여 주고 다음 읽기에도 남는다', async () => {
  const { store, answer, calls } = await ready(asked);
  const result = store.answerReminder('still_working');
  store.closePrompt();
  await answer(1, reply('refused', 'error'));
  await answer(2, asked);
  assert.equal(await result, 'failed');
  assert.equal(store.getState().prompt?.failed, true);
  void store.reload();
  await answer(calls.length - 1, asked);
  assert.equal(store.getState().prompt?.failed, true);

  const saved = await ready(asked);
  const fine = saved.store.answerReminder('still_working');
  saved.store.closePrompt();
  await saved.answer(1, reply('recorded'));
  assert.equal(await fine, 'done');
  assert.equal(saved.store.getState().prompt, null);
});
