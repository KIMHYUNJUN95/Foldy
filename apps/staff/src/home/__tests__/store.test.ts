import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ApiRequest, ApiResult } from '../../core/api';
import { deferred, tick } from '../../core/__tests__/helpers';
import type { LiveClient, LiveManager } from '../../messages/realtime';
import { createHomeLive, liveOfOrganization, signalMatters, tablesClient } from '../live';
import { parseHome } from '../parse';
import { createServerClock } from '../serverClock';
import { HOME_HEAL_BASE_MS, HOME_SIGNAL_MS, createHomeGate, createHomeStore } from '../store';

const LIVE = { broadcast: { topic: 'beds24-live:o1', event: 'change', kinds: ['reservations'] }, tables: [{ table: 'orders', filter: 'organization_id=eq.o1' }] };
const list = (guestName: string) => ({ count: 1, groups: [{ key: 'b', label: 'B', items: [{ id: 'r1', guestName, place: '101', source: 'x' }] }] });
const body = (guestName = 'Guest', extra: Record<string, unknown> = {}) => ({
  ok: true,
  serverNow: '2026-12-28T00:00:00.000Z',
  today: '2026-12-28',
  dateTitle: 'Mon',
  clock: { status: 'empty' },
  notice: { important: { status: 'empty' }, popups: { status: 'empty' } },
  checkInOut: { status: 'ok', data: { checkIns: list(guestName), checkOuts: { count: 0, groups: [] } } },
  cleaning: { status: 'empty' },
  activity: { status: 'empty' },
  bands: { platformNotices: { status: 'empty' }, supportRequests: { status: 'empty' } },
  live: LIVE,
  ...extra,
});

test('읽기 — 구역마다 따로: 모르는 상태 · 틀린 모양은 그 구역만 오류다', () => {
  const home = parseHome(
    body('Guest', {
      clock: { status: 'later' },
      cleaning: { status: 'ok', data: { id: 'c1' } },
      activity: {
        status: 'ok',
        data: [
          { id: 'a1', type: 'order_requested', task: null, place: '101', at: '', timeLabel: '' },
          { id: 'a2', type: 'new_kind', task: null, place: '101', at: '', timeLabel: '' },
          // 장소가 없는 기록도 줄은 남는다 — 웹도 장소 글자만 뺀다.
          { id: 'a3', type: 'linen_returned', task: null, place: '', at: '', timeLabel: '' },
        ],
      },
      bands: { platformNotices: { status: 'ok', data: [{ id: 'n', title: 't', body: '', severity: 'loud', updatedAt: '' }] } },
    }),
  );
  assert.ok(home);
  assert.deepEqual(home.clock, { status: 'error' });
  assert.deepEqual(home.cleaning, { status: 'error' });
  assert.equal(home.checkInOut.status, 'ok');
  assert.deepEqual(home.activity.status === 'ok' && home.activity.data.map(({ id }) => id), ['a1', 'a3']);
  assert.equal(home.bands.platformNotices.status === 'ok' && home.bands.platformNotices.data[0].severity, 'info');
  assert.deepEqual(home.bands.supportRequests, { status: 'error' });
});

test('읽기 — 앱이 아는 기록이 하나도 없으면 「기록 없음」이 아니라 못 읽음이다', () => {
  const home = parseHome(body('Guest', { activity: { status: 'ok', data: [{ id: 'a', type: 'new_kind', task: null, place: '', at: '', timeLabel: '' }] } }));
  assert.deepEqual(home?.activity, { status: 'error' });
});

test('읽기 — 시각의 모양이 틀리면 00:00 으로 세지 않는다: 청소는 못 읽음, 출근은 시각만 없음', () => {
  const home = parseHome(
    body('Guest', {
      clock: { status: 'ok', data: { state: 'working', clockInAt: 'soon', clockInTimeLabel: '09:01', siteName: 'Front' } },
      cleaning: { status: 'ok', data: { id: 'c1', place: '101', task: null, startedAt: 'soon' } },
    }),
  );
  assert.deepEqual(home?.cleaning, { status: 'error' });
  assert.deepEqual(home?.clock, { status: 'ok', data: { state: 'working', clockInAt: null, clockInTimeLabel: '09:01', siteName: 'Front' } });
});

test('읽기 — 홈이 아닌 응답은 null, 실시간 정보만 틀리면 실시간 없이', () => {
  for (const wrong of [null, [], {}, { ...body(), today: 1 }]) assert.equal(parseHome(wrong), null);
  assert.equal(parseHome({ ...body(), live: { broadcast: {} } })?.live, null);
});

function setup() {
  const calls: { request: ApiRequest; answer: ReturnType<typeof deferred<ApiResult<unknown>>> }[] = [];
  const log: string[] = [];
  let signal = () => {};
  let doubts = 0;
  let seq = 0;
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let mono = 0;
  const store = createHomeStore({
    clock: createServerClock({ mono: () => mono, wall: () => WALL + mono, monoCountsSleep: true }),
    call: (request) => {
      const answer = deferred<ApiResult<unknown>>();
      calls.push({ request, answer });
      request.signal?.addEventListener('abort', () => log.push('abort'));
      return answer.promise;
    },
    setTimer: (fn, ms) => (timers.set((seq += 1), { fn, ms }), seq),
    clearTimer: (id) => void timers.delete(id as number),
    live: {
      start: (_live, onChange) => {
        log.push('start');
        signal = onChange;
      },
      stop: () => void log.push('stop'),
      tokenChanged: () => {},
      paused: () => {},
      resumed: () => {},
    },
    onSessionDoubt: () => void (doubts += 1),
  });
  return {
    store,
    calls,
    log,
    pass: (ms: number) => void (mono += ms),
    doubts: () => doubts,
    signal: () => signal(),
    timers: () => [...timers.values()].map(({ ms }) => ms),
    fire() {
      const due = [...timers];
      timers.clear();
      for (const [, { fn }] of due) fn();
    },
    async answer(index: number, result: ApiResult<unknown>) {
      calls[index].answer.resolve(result);
      await tick();
    },
  };
}
const ok = (guest?: string): ApiResult<unknown> => ({ kind: 'ok', data: body(guest) }) as ApiResult<unknown>;
const refused = (errorKey: string) => ({ kind: 'error', errorKey }) as ApiResult<unknown>;
const guestOf = (store: ReturnType<typeof setup>['store']) => {
  const part = store.getState().data?.checkInOut;
  return part?.status === 'ok' ? part.data.checkIns.groups[0].items[0].guestName : null;
};

/** 기기 시계 — 서버보다 한 시간 빠르다. */
const WALL = Date.parse('2026-12-28T01:00:00.000Z');

test('보일 때 읽는다 — 다시 보이면 앞 요청을 끊고 새로 읽으며, 늦은 답은 버린다', async () => {
  const s = setup();
  s.store.enter('o1');
  assert.equal(s.calls.length, 0);
  s.store.shown(true);
  assert.equal(s.store.getState().phase, 'loading');
  s.store.shown(false);
  s.store.shown(true);
  assert.equal(s.calls.length, 2);
  await s.answer(1, ok('new'));
  await s.answer(0, ok('old'));
  assert.equal(guestOf(s.store), 'new');
});

test('경과 시간의 기준은 서버 시계 — 기기 시계가 틀린 만큼을 함께 둔다', async () => {
  const s = setup();
  s.store.enter('o1');
  s.store.shown(true);
  s.pass(4_000);
  await s.answer(0, ok());
  // 서버가 언제 적었는지는 보낸 때와 받은 때 사이라는 것만 안다 — 가운데로 본다.
  assert.equal(s.store.serverNow(), Date.parse(body().serverNow) + 2_000);
  s.pass(60_000);
  assert.equal(s.store.serverNow(), Date.parse(body().serverNow) + 62_000);
});

test('떠나기 — 구독 끊기 → 요청 버리기 → 비우기, 그 뒤의 답 · 신호는 아무것도 못 바꾼다', async () => {
  const s = setup();
  s.store.enter('o1');
  s.store.shown(true);
  await s.answer(0, ok());
  void s.store.reload();
  s.log.length = 0;
  s.store.leave();
  assert.deepEqual(s.log, ['stop', 'abort']);
  assert.equal(s.store.getState().data, null);
  s.signal();
  await s.answer(1, ok('late'));
  assert.equal(s.store.getState().phase, 'idle');
  assert.deepEqual(s.timers(), []);
});

test('신호 — 몰려도 한 번, 읽는 중이면 끝난 뒤 한 번 더, 숨은 동안은 읽지 않는다', async () => {
  const s = setup();
  s.store.enter('o1');
  s.store.shown(true);
  await s.answer(0, ok());
  s.signal();
  s.signal();
  assert.deepEqual(s.timers(), [HOME_SIGNAL_MS]);
  s.fire();
  assert.equal(s.calls.length, 2);
  s.signal();
  assert.deepEqual(s.timers(), []);
  await s.answer(1, ok());
  assert.deepEqual(s.timers(), [HOME_SIGNAL_MS]);
  s.store.shown(false);
  assert.deepEqual(s.timers(), []);
  s.signal();
  assert.deepEqual(s.timers(), []);
});

test('연결 끊김 — 늦추며 스스로 다시 읽고, 있던 자료는 남긴다. 서버 오류는 되풀이하지 않는다', async () => {
  const s = setup();
  s.store.enter('o1');
  s.store.shown(true);
  await s.answer(0, { kind: 'network' });
  assert.equal(s.store.getState().phase, 'offline');
  assert.deepEqual(s.timers(), [HOME_HEAL_BASE_MS]);
  s.fire();
  // 스스로 다시 읽는 동안 오류 안내가 깜빡이지 않는다.
  assert.equal(s.store.getState().phase, 'offline');
  await s.answer(1, { kind: 'network' });
  assert.deepEqual(s.timers(), [HOME_HEAL_BASE_MS * 2]);
  void s.store.reload();
  assert.equal(s.store.getState().phase, 'loading');
  await s.answer(2, ok('kept'));
  void s.store.reload();
  assert.equal(s.store.getState().refreshing, true);
  await s.answer(3, refused('unavailable'));
  assert.deepEqual([s.store.getState().phase, s.store.getState().stale, s.store.getState().refreshing, guestOf(s.store)], ['ready', 'error', false, 'kept']);
  assert.deepEqual(s.timers(), []);
});

test('세션이 달라져 취소된 답은 오류로 보이지 않고 조용히 다시 읽는다', async () => {
  const s = setup();
  s.store.enter('o1');
  s.store.shown(true);
  await s.answer(0, { kind: 'aborted' });
  assert.equal(s.store.getState().phase, 'loading');
  s.fire();
  await s.answer(1, ok());
  assert.equal(s.store.getState().phase, 'ready');
});

test('앱이 뒤에 있는 동안 읽지 않고, 돌아오면 새로 읽는다', async () => {
  const s = setup();
  s.store.enter('o1');
  s.store.shown(true);
  await s.answer(0, { kind: 'network' });
  s.store.paused();
  assert.deepEqual(s.timers(), []);
  s.store.resumed();
  assert.equal(s.calls.length, 2);
  s.store.resumed();
  assert.equal(s.calls.length, 2);
});

test('401 은 비우고 한 번 다시, 또 401 이면 오류로 선다. 403 은 바로 막힘', async () => {
  const s = setup();
  s.store.enter('o1');
  s.store.shown(true);
  await s.answer(0, refused('unauthorized'));
  assert.deepEqual([s.store.getState().organizationId, s.doubts()], [null, 1]);
  s.store.enter('o1');
  await s.answer(1, refused('unauthorized'));
  assert.deepEqual([s.store.getState().organizationId, s.store.getState().phase, s.doubts()], ['o1', 'error', 2]);
  s.store.enter('o1');
  assert.equal(s.calls.length, 2);
  void s.store.reload();
  await s.answer(2, refused('forbidden'));
  assert.equal(s.store.getState().phase, 'denied');
});

test('문지기 — 켜진 동안만 들어가고, 꺼지면 비운다. 회사를 바꾸는 중에는 들어가지 않는다', () => {
  const log: string[] = [];
  type Session = ReturnType<Parameters<typeof createHomeGate>[0]['session']>;
  let session = { phase: { kind: 'loading' }, switching: false, ending: false } as unknown as Session;
  const ready = (switching: boolean) => ({ phase: { kind: 'ready', me: { organization: { id: 'o1' } } }, switching, ending: false }) as unknown as Session;
  const gate = createHomeGate({ store: { enter: (id) => void log.push(id), leave: () => void log.push('leave') }, session: () => session });
  gate.sync();
  gate.want(true);
  assert.deepEqual(log, []);
  session = ready(true);
  gate.sync();
  assert.deepEqual(log, []);
  session = ready(false);
  gate.sync();
  gate.want(false);
  gate.sync();
  assert.deepEqual(log, ['o1', 'leave']);
});

test('실시간 — 아는 종류나 종류 없는 신호만, 표 변경은 모두, 다시 붙으면 한 번', () => {
  assert.equal(signalMatters({ kind: 'reservations' }, ['reservations']), true);
  assert.equal(signalMatters({ kind: 'other' }, ['reservations']), false);
  assert.equal(signalMatters(null, []), true);

  const started: Parameters<LiveManager['start']>[] = [];
  const stopped: string[] = [];
  const manager = (name: string) =>
    ({ start: (...args: Parameters<LiveManager['start']>) => void started.push(args), stop: () => void stopped.push(name), tokenChanged: () => {}, paused: () => {}, resumed: () => {} }) as unknown as LiveManager;
  const live = createHomeLive({ broadcast: manager('broadcast'), tables: manager('tables') });
  let changes = 0;
  live.start(LIVE, () => (changes += 1));
  started[0][1].onSignal({ kind: 'other' });
  assert.equal(changes, 0);
  started[0][1].onSignal({ kind: 'reservations' });
  started[0][1].onCatchUp();
  started[1][1].onSignal(null);
  assert.equal(changes, 3);
  live.stop();
  assert.deepEqual(stopped, ['broadcast', 'tables']);
});

test('표 변경 구독 — 표 목록이 그대로 전해진다', () => {
  let opened: unknown = null;
  const client = tablesClient({ setAuth: async () => {}, forget: () => {}, open: () => assert.fail('broadcast'), openTables: (tables) => ((opened = tables), { close: () => {} }) } as Parameters<typeof tablesClient>[0]) as LiveClient;
  client.open(JSON.stringify(LIVE.tables), '*', () => {}, () => {});
  assert.deepEqual(opened, LIVE.tables);
});

test('실시간 — 지금 회사의 토픽 · 표일 때만 구독한다', async () => {
  assert.equal(liveOfOrganization(LIVE, 'o1'), LIVE);
  assert.equal(liveOfOrganization(LIVE, 'o2'), null);
  assert.equal(liveOfOrganization(null, 'o1'), null);
  // 토픽만 · 표 하나만 다른 회사여도 전부 안 한다.
  assert.equal(liveOfOrganization({ ...LIVE, broadcast: { ...LIVE.broadcast, topic: 'beds24-live:o2' } }, 'o1'), null);
  assert.equal(liveOfOrganization({ ...LIVE, broadcast: { ...LIVE.broadcast, topic: 'beds24-live:xo1' } }, 'o1'), null);
  for (const filter of ['organization_id=eq.o2', 'organization_id=neq.o1', 'id=eq.1']) {
    assert.equal(liveOfOrganization({ ...LIVE, tables: [...LIVE.tables, { table: 'lost_items', filter }] }, 'o1'), null, filter);
  }

  const { store, calls, log } = setup();
  store.shown(true);
  store.enter('o2');
  calls[0].answer.resolve({ kind: 'ok', data: body() } as ApiResult<unknown>);
  await tick();
  assert.equal(store.getState().phase, 'ready');
  assert.ok(!log.includes('start'));
});
