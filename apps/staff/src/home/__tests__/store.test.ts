import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ApiRequest, ApiResult } from '../../core/api';
import { deferred, tick } from '../../core/__tests__/helpers';
import { sample } from '../map/__tests__/sample';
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
  let capabilities: string[] = [];
  const ready = (switching: boolean) => ({ phase: { kind: 'ready', me: { organization: { id: 'o1' }, capabilities } }, switching, ending: false }) as unknown as Session;
  const gate = createHomeGate({ store: { enter: (id, map) => void log.push(map ? `${id}+map` : id), leave: () => void log.push('leave') }, session: () => session });
  gate.sync();
  gate.want(true);
  assert.deepEqual(log, []);
  session = ready(true);
  gate.sync();
  assert.deepEqual(log, []);
  session = ready(false);
  gate.sync();
  // 권한이 바뀌면 지도를 읽을지도 다시 정해진다.
  capabilities = ['admin_web.access'];
  session = ready(false);
  gate.sync();
  gate.want(false);
  gate.sync();
  assert.deepEqual(log, ['o1', 'o1+map', 'leave']);
});

const mapOk = (property = 'A'): ApiResult<unknown> => ({ kind: 'ok', data: sample({ buildings: [{ ...sample().buildings[0], property }] }) }) as ApiResult<unknown>;
const mapOf = (store: ReturnType<typeof setup>['store']) => {
  const { phase, data, busy, failed } = store.getState().map;
  return { phase, property: data?.buildings[0]?.property ?? null, busy, failed };
};
/** 홈과 지도가 함께 읽힌 관리자 — 부른 순서는 홈 · 지도. */
async function admin() {
  const s = setup();
  s.store.enter('o1', true);
  s.store.shown(true);
  await s.answer(0, ok());
  await s.answer(1, mapOk());
  return s;
}
const paths = (s: ReturnType<typeof setup>) => s.calls.map(({ request }) => request.path);

test('지도 — 볼 수 있는 사람만 읽는다. 아니면 요청도 자리도 없다', async () => {
  const s = setup();
  s.store.enter('o1', false);
  s.store.shown(true);
  await s.answer(0, ok());
  assert.deepEqual([paths(s), mapOf(s.store).phase], [['home'], 'hidden']);
  // 권한이 생기면 바로 읽고, 없어지면 요청을 끊고 비운다.
  s.store.enter('o1', true);
  assert.deepEqual([paths(s), mapOf(s.store).phase], [['home', 'home/building-map'], 'loading']);
  await s.answer(1, mapOk());
  assert.equal(mapOf(s.store).property, 'A');
  void s.store.reload();
  s.store.enter('o1', false);
  await s.answer(3, mapOk('late'));
  assert.deepEqual(mapOf(s.store), { phase: 'hidden', property: null, busy: false, failed: false });
  await s.answer(2, ok('kept'));
  assert.equal(guestOf(s.store), 'kept');
});

test('지도 — 홈과 같은 때에 읽지만 서로 기다리지 않는다: 늦거나 실패해도 홈은 그대로', async () => {
  const s = setup();
  s.store.enter('o1', true);
  assert.deepEqual(paths(s), []);
  s.store.shown(true);
  assert.deepEqual(paths(s), ['home', 'home/building-map']);
  await s.answer(0, ok('first'));
  assert.deepEqual([s.store.getState().phase, guestOf(s.store), mapOf(s.store).phase], ['ready', 'first', 'loading']);
  await s.answer(1, refused('failed'));
  assert.deepEqual([s.store.getState().phase, s.store.getState().stale], ['ready', null]);
  assert.deepEqual(mapOf(s.store), { phase: 'error', property: null, busy: false, failed: true });
  // 「다시 시도」는 지도만 읽는다. 읽는 동안에도 오류 자리는 그대로다.
  void s.store.reloadMap();
  assert.deepEqual([paths(s).slice(2), mapOf(s.store).phase, mapOf(s.store).busy], [['home/building-map'], 'error', true]);
  await s.answer(2, mapOk());
  assert.deepEqual(mapOf(s.store), { phase: 'ready', property: 'A', busy: false, failed: false });
});

test('지도 — 다시 읽기가 실패하면 보던 지도를 남기고 알린다. 모양이 틀린 답도 실패다', async () => {
  const s = await admin();
  void s.store.reload();
  await s.answer(2, ok());
  await s.answer(3, { kind: 'ok', data: { ok: true, buildings: 'x' } } as ApiResult<unknown>);
  assert.deepEqual(mapOf(s.store), { phase: 'ready', property: 'A', busy: false, failed: true });
});

test('지도 — 다시 보임 · 앱 복귀 · 당김은 새로 읽고 늦은 답은 버린다', async () => {
  const s = await admin();
  s.store.shown(false);
  s.store.shown(true);
  s.store.paused();
  s.store.resumed();
  void s.store.reload();
  assert.equal(paths(s).filter((path) => path === 'home/building-map').length, 4);
  await s.answer(7, mapOk('new'));
  await s.answer(3, mapOk('old'));
  await s.answer(5, mapOk('older'));
  assert.equal(mapOf(s.store).property, 'new');
});

test('지도 — 신호는 읽던 것을 끊지 않고 끝난 뒤 한 번 더. 느린 지도가 신호에 밀려 영영 안 뜨지 않는다', async () => {
  const s = await admin();
  s.signal();
  s.fire();
  await s.answer(2, ok());
  for (let i = 0; i < 2; i += 1) {
    s.signal();
    s.fire();
    await s.answer(4 + i, ok());
  }
  assert.equal(paths(s).filter((path) => path === 'home/building-map').length, 2);
  await s.answer(3, mapOk('second'));
  assert.equal(mapOf(s.store).property, 'second');
  assert.equal(paths(s).filter((path) => path === 'home/building-map').length, 3);
  // 안 보이면 이어 읽지 않는다.
  s.signal();
  s.fire();
  s.store.shown(false);
  const before = s.calls.length;
  await s.answer(6, mapOk('third'));
  assert.equal(s.calls.length, before);
});

test('지도 — 떠나면 요청을 버리고 비운다. 403 이면 직원 이름이 든 지도를 지우고 권한을 다시 확인한다', async () => {
  const s = await admin();
  void s.store.reload();
  s.store.leave();
  await s.answer(3, mapOk('late'));
  assert.deepEqual(mapOf(s.store), { phase: 'hidden', property: null, busy: false, failed: false });

  const refusedOne = await admin();
  void refusedOne.store.reloadMap();
  await refusedOne.answer(2, refused('forbidden'));
  assert.deepEqual([mapOf(refusedOne.store), refusedOne.doubts()], [{ phase: 'error', property: null, busy: false, failed: true }, 1]);
  assert.equal(refusedOne.store.getState().phase, 'ready');
  // 권한 확인이 「그대로」로 끝나도 되풀이해 묻지 않는다.
  refusedOne.store.enter('o1', true);
  assert.equal(refusedOne.calls.length, 3);
});

test('지도 — 토큰이 바뀌며 취소된 답은 오류가 아니다. 조용히 다시 읽는다', async () => {
  const s = setup();
  s.store.enter('o1', true);
  s.store.shown(true);
  await s.answer(0, ok());
  await s.answer(1, { kind: 'aborted' });
  assert.equal(mapOf(s.store).phase, 'loading');
  s.fire();
  await s.answer(2, mapOk());
  assert.equal(mapOf(s.store).phase, 'ready');
});

test('지도 — 지도만 연결 · 서버 오류로 실패하면 홈과 같은 간격으로 지도만 다시 읽고, 다섯 번 뒤에는 멈춘다', async () => {
  for (const failure of [{ kind: 'network' } as ApiResult<unknown>, refused('failed')]) {
    const s = await admin();
    s.signal();
    s.fire();
    await s.answer(2, ok());
    await s.answer(3, failure);
    const waits: number[] = [];
    while (s.timers().length > 0 && waits.length < 20) {
      waits.push(...s.timers());
      s.fire();
      // 스스로 다시 읽는 동안 안내가 깜빡이지 않는다.
      assert.deepEqual(mapOf(s.store), { phase: 'ready', property: 'A', busy: false, failed: true });
      await s.answer(s.calls.length - 1, failure);
    }
    assert.deepEqual(waits, [2_000, 4_000, 8_000, 16_000, 30_000]);
    assert.deepEqual(paths(s).slice(4), Array(5).fill('home/building-map'));
    // 사람이 부르면 처음부터 다시 센다. 읽히면 멈춘다.
    void s.store.reloadMap();
    await s.answer(9, failure);
    assert.deepEqual(s.timers(), [HOME_HEAL_BASE_MS]);
    s.fire();
    await s.answer(10, mapOk('B'));
    assert.deepEqual([mapOf(s.store).property, mapOf(s.store).failed, s.timers()], ['B', false, []]);
  }
});

test('지도 — 다시 읽기 예약은 숨거나 권한이 없어지면 지운다. 점검 · 거절은 예약하지 않는다', async () => {
  const fail = async (result: ApiResult<unknown>) => {
    const s = await admin();
    void s.store.reloadMap();
    await s.answer(2, result);
    return s;
  };
  const hidden = await fail({ kind: 'network' });
  hidden.store.shown(false);
  assert.deepEqual(hidden.timers(), []);
  const lost = await fail({ kind: 'network' });
  lost.store.enter('o1', false);
  assert.deepEqual(lost.timers(), []);
  for (const result of [{ kind: 'maintenance' } as ApiResult<unknown>, refused('forbidden')]) assert.deepEqual((await fail(result)).timers(), []);
});

test('지도 — 홈도 연결이 끊겼으면 예약이 겹쳐도 지도를 두 번 읽지 않는다', async () => {
  const s = await admin();
  void s.store.reload();
  await s.answer(2, { kind: 'network' });
  await s.answer(3, { kind: 'network' });
  s.fire();
  await s.answer(4, ok());
  await s.answer(5, mapOk());
  assert.deepEqual(paths(s).slice(4), ['home', 'home/building-map']);
});

test('지도 — 홈과 함께 끊긴 동안 횟수를 다 썼어도, 홈이 돌아오면 지도도 다시 예약한다. 홈이 계속 읽히는 동안에는 되살리지 않는다', async () => {
  const down: ApiResult<unknown> = { kind: 'network' };
  /** 홈 · 지도가 함께 끊겨 지도의 횟수를 다 쓴 관리자. 다음 예약(홈)이 불리면 홈 · 지도를 새로 부른다. */
  const exhausted = async () => {
    const s = await admin();
    void s.store.reload();
    for (let round = 0; round < 8; round += 1) {
      const at = s.calls.length - 2;
      await s.answer(at, down);
      await s.answer(at + 1, down);
      s.fire();
    }
    return s;
  };
  // 돌아온 바로 그때 지도만 한 번 더 실패 — 지도의 답이 홈보다 늦든 빠르든.
  for (const mapFirst of [false, true]) {
    const s = await exhausted();
    const at = s.calls.length - 2;
    const order: [number, ApiResult<unknown>][] = [[at, ok()], [at + 1, down]];
    for (const [index, result] of mapFirst ? order.reverse() : order) await s.answer(index, result);
    assert.deepEqual(s.timers(), [HOME_HEAL_BASE_MS], `mapFirst ${mapFirst}`);
    // 이제 홈은 멀쩡하고 지도만 실패한다 — 다섯 번이면 끝이고, 신호로 홈이 읽혀도 다시 세지 않는다.
    let reads = 0;
    while (s.timers().length > 0 && reads < 20) {
      s.fire();
      reads += 1;
      await s.answer(s.calls.length - 1, down);
    }
    assert.equal(reads, 5);
    s.signal();
    s.fire();
    await s.answer(s.calls.length - 2, ok());
    await s.answer(s.calls.length - 1, down);
    assert.deepEqual(s.timers(), []);
  }
});

test('지도 — 401 은 홈의 401 처럼 비우고 세션을 확인한다. 다시 들어와 또 지도만 401 이면 되풀이하지 않는다', async () => {
  const s = await admin();
  void s.store.reloadMap();
  await s.answer(2, refused('unauthorized'));
  assert.deepEqual([s.store.getState().organizationId, s.store.getState().data, mapOf(s.store).property, s.doubts()], [null, null, null, 1]);
  s.store.enter('o1', true);
  await s.answer(3, ok('back'));
  await s.answer(4, refused('unauthorized'));
  assert.deepEqual([guestOf(s.store), mapOf(s.store), s.doubts()], ['back', { phase: 'error', property: null, busy: false, failed: true }, 2]);
  s.store.enter('o1', true);
  assert.deepEqual([s.calls.length, s.timers()], [5, []]);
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
