import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ApiRequest, ApiResult } from '../../core/api.ts';
import { deferred, meOf, tick } from '../../core/__tests__/helpers.ts';
import { createServerClock } from '../../home/serverClock.ts';
import { createRequestsGate, createRequestsStore, liveTablesOf, PHOTO_HEAL_BASE_MS, PHOTO_HEAL_MAX_MS, PHOTO_RENEW_MARGIN_MS, PHOTO_RETRY_GAP_MS, REQUESTS_HEAL_BASE_MS, REQUESTS_HEAL_MAX_MS, REQUESTS_SIGNAL_MS } from '../store.ts';
import { parseRequests } from '../parse.ts';
import { detailResponse, ID_A, ID_B, listResponse, maintenanceDetail, MINE, missingResponse, orderDetail, OWNER, photosResponse, row } from './fixtures.ts';

type Answer = ApiResult<unknown>;
const good = (body: unknown): Answer => ({ kind: 'ok', data: body });
const failed = (errorKey: string): Answer => ({ kind: 'error', errorKey, retryAfterSeconds: null }) as unknown as Answer;
const lost: Answer = { kind: 'network' };
const A = { kind: 'maintenance' as const, id: ID_A };
const B = { kind: 'orders' as const, id: ID_B };
const M_PHOTOS = ['o/m/1.jpg', 'o/m/2.jpg', 'o/m/r.jpg'];

function setup() {
  const calls: { request: ApiRequest; answer: ReturnType<typeof deferred<Answer>> }[] = [];
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let id = 0;
  const time = { device: 0 };
  let doubts = 0;
  const live = { topics: [] as string[], stops: 0, pauses: 0, resumes: 0, tokens: 0, handlers: null as { onSignal(payload: unknown): void; onCatchUp(): void } | null };
  const store = createRequestsStore({
    live: {
      start(target, handlers) {
        const key = `${target.topic}#${target.event}`;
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
    clock: createServerClock({ mono: () => time.device, wall: () => time.device, monoCountsSleep: true }),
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
    time,
    doubts: () => doubts,
    async answer(index: number, result: Answer) {
      calls[index].answer.resolve(result);
      await tick();
      await tick();
    },
    /** 이 간격으로 걸린 타이머를 울린다. */
    fire(ms?: number) {
      const found = [...timers].find(([, timer]) => ms === undefined || timer.ms === ms);
      assert.ok(found, `no timer ${ms}`);
      timers.delete(found[0]);
      found[1].fn();
    },
    waits: () => [...timers.values()].map((timer) => timer.ms),
    routes: () => calls.map(({ request }) => `${request.method} ${request.path}`),
  };
}

async function ready(first: unknown = listResponse()) {
  const kit = setup();
  kit.store.enter(OWNER);
  kit.store.shown(true);
  await kit.answer(0, good(first));
  return kit;
}

/** 목록을 읽고 수리 상세를 열어 사진 주소까지 받은 상태. 호출: 0 목록 · 1 상세 · 2 사진. */
async function withDetail() {
  const kit = await ready();
  kit.store.open(A);
  await kit.answer(1, good(detailResponse(maintenanceDetail())));
  await kit.answer(2, good(photosResponse(M_PHOTOS)));
  return kit;
}

test('안 보이는 동안에는 읽지 않고, 보이면 읽는다', async () => {
  const { store, calls, answer, routes } = setup();
  store.enter(OWNER);
  assert.equal(calls.length, 0);
  store.shown(true);
  assert.equal(store.getState().phase, 'loading');
  await answer(0, good(listResponse()));
  assert.equal(store.getState().phase, 'ready');
  assert.deepEqual(routes(), ['GET requests']);
  store.shown(false);
  store.shown(true);
  assert.equal(calls.length, 2);
  assert.equal(store.getState().phase, 'ready');
  store.paused();
  store.resumed();
  assert.equal(calls.length, 3);
});

test('기간을 바꾸면 앞 기간의 줄을 비우고 그 기간으로 다시 읽는다', async () => {
  const { store, answer, routes } = await ready();
  store.setRange({ preset: '7d', startDate: null, endDate: null });
  assert.equal(store.getState().data, null);
  assert.equal(store.getState().phase, 'loading');
  assert.equal(routes().at(-1), 'GET requests?date=7d');
  // 같은 기간이면 아무 일도 없다.
  store.setRange({ preset: '7d', startDate: null, endDate: null });
  assert.equal(routes().length, 2);
  await answer(1, good(listResponse()));
  assert.equal(store.getState().phase, 'ready');
  store.setRange({ preset: 'all', startDate: '2027-01-01', endDate: '2027-01-03' });
  assert.equal(routes().at(-1), 'GET requests?startDate=2027-01-01&endDate=2027-01-03');
});

test('기간을 바꾸기 전에 보낸 응답은 버린다', async () => {
  const { store, answer } = await ready();
  void store.reload();
  store.setRange({ preset: 'today', startDate: null, endDate: null });
  await answer(1, good(listResponse()));
  assert.equal(store.getState().data, null);
  await answer(2, good(listResponse()));
  assert.equal(store.getState().phase, 'ready');
});

test('끊기면 마지막으로 받은 목록을 두고 알린다 — 다시 이어지면 지운다', async () => {
  const { store, answer, fire, waits } = await ready();
  const before = store.getState().data;
  void store.reload();
  assert.equal(store.getState().refreshing, true);
  await answer(1, lost);
  assert.equal(store.getState().data, before);
  assert.equal(store.getState().stale, 'offline');
  assert.equal(store.getState().refreshing, false);
  assert.deepEqual(waits(), [REQUESTS_HEAL_BASE_MS]);
  fire(REQUESTS_HEAL_BASE_MS);
  await answer(2, good(listResponse()));
  assert.equal(store.getState().stale, null);
});

test('처음부터 못 읽으면 까닭을 가른다 — 끊김 · 점검 · 오류 · 못 읽는 응답', async () => {
  for (const [result, phase] of [[lost, 'offline'], [{ kind: 'maintenance' } as Answer, 'maintenance'], [failed('failed'), 'error'], [good({ ok: true }), 'error']] as const) {
    const { store, answer } = setup();
    store.enter(OWNER);
    store.shown(true);
    await answer(0, result);
    assert.equal(store.getState().phase, phase);
    assert.equal(store.getState().data, null);
  }
});

test('구역 하나만 실패하면 그 구역의 앞 값을 두고 알린다', async () => {
  const { store, answer } = await ready();
  const before = store.getState().data;
  void store.reload();
  await answer(1, good(listResponse({ orders: { status: 'error' } })));
  const state = store.getState();
  assert.equal(state.stale, 'error');
  assert.equal(state.data?.orders, before?.orders);
  assert.notEqual(state.data?.maintenance, before?.maintenance);
});

test('403 은 못 쓰는 화면으로, 401 은 자료를 비우고 세션을 다시 확인한다', async () => {
  const denied = await withDetail();
  void denied.store.reload();
  await denied.answer(4, failed('forbidden'));
  assert.equal(denied.store.getState().phase, 'denied');
  assert.deepEqual([denied.store.getState().data, denied.store.getState().detail.ref, Object.keys(denied.store.getState().photos).length], [null, null, 0]);
  assert.equal(denied.doubts(), 1);

  const kit = await ready();
  void kit.store.reload();
  await kit.answer(1, failed('unauthorized'));
  assert.equal(kit.doubts(), 1);
  assert.deepEqual([kit.store.getState().owner, kit.store.getState().data], [null, null]);

  // 상세의 401 도 같다.
  const open = await ready();
  open.store.open(A);
  await open.answer(1, failed('unauthorized'));
  assert.equal(open.doubts(), 1);
  assert.equal(open.store.getState().owner, null);
});

test('나가면 전부 비우고, 옛 주인의 응답은 버린다', async () => {
  const { store, answer, calls, live } = await withDetail();
  void store.reload();
  store.leave();
  assert.deepEqual([store.getState().owner, store.getState().data, store.getState().detail.ref, Object.keys(store.getState().photos).length], [null, null, null, 0]);
  assert.ok(live.stops > 0);
  await answer(calls.length - 1, good(listResponse()));
  assert.equal(store.getState().data, null);
  store.enter('org-2:u1');
  assert.equal(store.getState().detail.ref, null);
  await answer(calls.length - 2, good(detailResponse(maintenanceDetail())));
  assert.equal(store.getState().detail.data, null);
});

test('실시간 — 응답의 표가 모두 이 회사 것일 때만 듣는다', async () => {
  const kit = await ready();
  assert.deepEqual(kit.live.topics, [`${JSON.stringify([{ table: 'maintenance_reports', filter: MINE }, { table: 'lost_items', filter: MINE }])}#*`]);
  const data = (body: unknown) => parseRequests(body);
  assert.equal(liveTablesOf(data(listResponse({ live: { sources: [{ table: 'a', filter: MINE }, { table: 'b', filter: 'organization_id=eq.other' }] } })), OWNER), null);
  assert.equal(liveTablesOf(data(listResponse({ live: { sources: [{ table: 'a', filter: null }] } })), OWNER), null);
  assert.equal(liveTablesOf(data(listResponse({ live: { sources: [] } })), OWNER), null);
  assert.equal(liveTablesOf(data(listResponse()), null), null);
  // 다른 회사 것이 섞여 오면 듣던 것도 멈춘다.
  const stops = kit.live.stops;
  void kit.store.reload();
  await kit.answer(1, good(listResponse({ live: { sources: [{ table: 'a', filter: null }] } })));
  assert.equal(kit.live.stops, stops + 1);
});

test('신호가 몰려와도 한 번만, 목록과 열린 상세를 조용히 다시 읽는다', async () => {
  const { store, live, fire, routes, waits, answer } = await withDetail();
  live.handlers?.onSignal({});
  live.handlers?.onSignal({});
  live.handlers?.onCatchUp();
  assert.equal(waits().filter((ms) => ms === REQUESTS_SIGNAL_MS).length, 1);
  fire(REQUESTS_SIGNAL_MS);
  assert.deepEqual(routes().slice(3), ['GET requests', `GET requests/maintenance/${ID_A}`]);
  assert.equal(store.getState().refreshing, false);
  assert.equal(store.getState().detail.phase, 'ready');
  // 읽는 중에 온 신호는 끝난 뒤 한 번 더.
  live.handlers?.onSignal({});
  assert.equal(waits().includes(REQUESTS_SIGNAL_MS), false);
  await answer(3, good(listResponse()));
  assert.equal(waits().includes(REQUESTS_SIGNAL_MS), true);
});

test('안 보이면 신호 · 읽기 · 실시간을 멈춘다', async () => {
  const { store, live, waits } = await withDetail();
  live.handlers?.onSignal({});
  const stops = live.stops;
  store.shown(false);
  assert.deepEqual(waits(), []);
  assert.equal(live.stops, stops + 1);
  store.paused();
  assert.equal(live.pauses, 1);
});

test('상세 — 열면 읽고, 사진 주소를 받아 둔다', async () => {
  const { store, routes, calls } = await withDetail();
  assert.deepEqual(routes(), ['GET requests', `GET requests/maintenance/${ID_A}`, 'POST requests/photo-urls']);
  assert.deepEqual(calls[2].request.body, { paths: M_PHOTOS });
  const state = store.getState();
  assert.equal(state.detail.phase, 'ready');
  assert.deepEqual(Object.keys(state.photos), M_PHOTOS);
  assert.ok(state.photos['o/m/1.jpg'].url?.startsWith('https://'));
  // 같은 것을 또 열어도 다시 읽지 않는다.
  store.open({ ...A });
  assert.equal(routes().length, 3);
});

test('상세 — 없는 글 · 권한 없음 · 끊김을 가르고, 목록은 그대로 둔다', async () => {
  const gone = await ready();
  gone.store.open(A);
  await gone.answer(1, good(missingResponse));
  assert.equal(gone.store.getState().detail.phase, 'missing');
  assert.equal(gone.store.getState().phase, 'ready');

  const denied = await ready();
  denied.store.open(A);
  await denied.answer(1, failed('forbidden'));
  assert.equal(denied.store.getState().detail.phase, 'denied');
  assert.equal(denied.store.getState().phase, 'ready');

  const off = await ready();
  off.store.open(A);
  await off.answer(1, lost);
  assert.equal(off.store.getState().detail.phase, 'offline');
  void off.store.reloadDetail();
  assert.equal(off.store.getState().detail.phase, 'loading');
  await off.answer(2, good(detailResponse(maintenanceDetail())));
  assert.equal(off.store.getState().detail.phase, 'ready');
});

test('상세 — 다시 읽기가 실패하면 보던 내용을 두고 알린다', async () => {
  const { store, answer } = await withDetail();
  void store.reloadDetail();
  await answer(3, lost);
  assert.equal(store.getState().detail.phase, 'ready');
  assert.equal(store.getState().detail.stale, 'offline');
  assert.ok(store.getState().detail.data);
});

test('상세 — 다른 글을 열면 앞 글의 응답 · 사진을 버리고, 닫으면 비운다', async () => {
  const { store, answer, calls } = await withDetail();
  store.open(B);
  assert.deepEqual(store.getState().photos, {});
  assert.equal(store.getState().detail.phase, 'loading');
  store.open(A);
  await answer(3, good(detailResponse(orderDetail({ id: ID_B }))));
  assert.equal(store.getState().detail.data, null);
  await answer(4, good(detailResponse(maintenanceDetail())));
  assert.equal(store.getState().detail.phase, 'ready');
  // 닫은 뒤에 온 사진 주소는 두지 않는다.
  store.close();
  await answer(calls.length - 1, good(photosResponse(M_PHOTOS)));
  assert.deepEqual([store.getState().detail.ref, Object.keys(store.getState().photos).length], [null, 0]);
});

test('사진 — 주소가 끝나기 전에 다시 받는다', async () => {
  const { store, time, fire, waits, calls, answer } = await withDetail();
  const wait = 300_000 - PHOTO_RENEW_MARGIN_MS;
  assert.deepEqual(waits(), [wait]);
  time.device += wait;
  fire(wait);
  assert.deepEqual(calls[3].request, { method: 'POST', path: 'requests/photo-urls', body: { paths: M_PHOTOS } });
  await answer(3, good({ ok: true, expiresInSeconds: 300, urls: M_PHOTOS.map((path) => ({ path, url: 'https://photos.example.test/new' })) }));
  assert.equal(store.getState().photos['o/m/1.jpg'].url, 'https://photos.example.test/new');
  assert.equal(store.getState().photos['o/m/1.jpg'].until, time.device + wait);
});

test('사진 — 그림이 안 뜨면 다시 받되, 짧은 간격 안에는 한 번만', async () => {
  const { store, time, calls } = await withDetail();
  store.photoFailed('o/m/1.jpg');
  assert.equal(calls.length, 3);
  time.device += PHOTO_RETRY_GAP_MS;
  store.photoFailed('o/m/1.jpg');
  store.photoFailed('o/m/1.jpg');
  assert.equal(calls.length, 4);
  assert.deepEqual(calls[3].request.body, { paths: ['o/m/1.jpg'] });
});

test('사진 — 못 받으면 「볼 수 없음」 자리로 두고, 다음 읽기 때 다시 받는다', async () => {
  const kit = await ready();
  kit.store.open(A);
  await kit.answer(1, good(detailResponse(maintenanceDetail())));
  await kit.answer(2, lost);
  assert.deepEqual(kit.store.getState().photos['o/m/1.jpg'], { url: null, until: 0 });
  assert.deepEqual(kit.waits(), [PHOTO_HEAL_BASE_MS]);
  void kit.store.reloadDetail();
  await kit.answer(3, good(detailResponse(maintenanceDetail())));
  assert.equal(kit.routes().at(-1), 'POST requests/photo-urls');
});

test('사진 — 갱신이 거듭 실패하면 1초마다 묻지 않고 간격을 늘린다(상한까지), 받으면 처음으로', async () => {
  const { store, time, fire, waits, calls, answer } = await withDetail();
  const wait = 300_000 - PHOTO_RENEW_MARGIN_MS;
  time.device += wait;
  fire(wait);
  // 쓰던 주소는 이미 끝났다 — 그래도 다음 물음은 늘어나는 대기 뒤다.
  const seen: number[] = [];
  for (let round = 0; round < 6; round += 1) {
    await answer(calls.length - 1, lost);
    assert.equal(waits().length, 1);
    const next = waits()[0];
    seen.push(next);
    time.device += next;
    fire(next);
  }
  assert.deepEqual(seen, [PHOTO_HEAL_BASE_MS, PHOTO_HEAL_BASE_MS * 2, PHOTO_HEAL_BASE_MS * 4, PHOTO_HEAL_BASE_MS * 8, PHOTO_HEAL_MAX_MS, PHOTO_HEAL_MAX_MS]);
  assert.equal(calls.length, 3 + 7);
  // 쓰던 주소는 그대로 둔다.
  assert.ok(store.getState().photos['o/m/1.jpg'].url);
  await answer(calls.length - 1, good(photosResponse(M_PHOTOS)));
  assert.deepEqual(waits(), [wait]);
});

test('사진 — 대기 중에는 조용한 다시 읽기가 사진을 또 묻지 않고, 다른 글을 열면 대기를 잊는다', async () => {
  const kit = await ready();
  kit.store.open(A);
  await kit.answer(1, good(detailResponse(maintenanceDetail())));
  await kit.answer(2, lost);
  // 실시간 신호로 조용히 다시 읽는다 — 사진은 대기가 끝난 뒤에.
  kit.live.handlers?.onSignal({});
  kit.fire(REQUESTS_SIGNAL_MS);
  const detail = kit.calls.findIndex(({ request }, index) => index > 2 && request.path.startsWith('requests/maintenance'));
  await kit.answer(detail, good(detailResponse(maintenanceDetail())));
  assert.equal(kit.routes().filter((route) => route === 'POST requests/photo-urls').length, 1);
  kit.store.open(B);
  await kit.answer(kit.calls.length - 1, good(detailResponse(orderDetail({ id: ID_B }))));
  assert.equal(kit.routes().at(-1), 'POST requests/photo-urls');
});

test('상세 — 끊기면 목록처럼 스스로 다시 읽는다(늘어나는 간격), 닫으면 멈춘다', async () => {
  const kit = await ready();
  kit.store.open(A);
  await kit.answer(1, lost);
  assert.deepEqual(kit.waits(), [REQUESTS_HEAL_BASE_MS]);
  kit.fire(REQUESTS_HEAL_BASE_MS);
  assert.equal(kit.routes().at(-1), `GET requests/maintenance/${ID_A}`);
  await kit.answer(2, lost);
  assert.deepEqual(kit.waits(), [REQUESTS_HEAL_BASE_MS * 2]);
  assert.ok(REQUESTS_HEAL_BASE_MS * 2 <= REQUESTS_HEAL_MAX_MS);
  // 점검 · 오류는 스스로 다시 읽지 않는다.
  kit.fire(REQUESTS_HEAL_BASE_MS * 2);
  await kit.answer(3, failed('internal_error'));
  assert.deepEqual(kit.waits(), []);
  void kit.store.reloadDetail();
  await kit.answer(4, lost);
  assert.equal(kit.waits().length, 1);
  kit.store.close();
  assert.deepEqual(kit.waits(), []);
});

test('상세 — 보던 내용이 있어도 끊기면 다시 읽고, 이어지면 알림을 지운다. 안 보이면 멈춘다', async () => {
  const { store, answer, fire, waits, calls } = await withDetail();
  void store.reloadDetail();
  await answer(3, lost);
  assert.equal(store.getState().detail.stale, 'offline');
  assert.ok(waits().includes(REQUESTS_HEAL_BASE_MS));
  fire(REQUESTS_HEAL_BASE_MS);
  await answer(4, good(detailResponse(maintenanceDetail())));
  assert.equal(store.getState().detail.stale, null);
  void store.reloadDetail();
  await answer(calls.length - 1, lost);
  assert.ok(waits().includes(REQUESTS_HEAL_BASE_MS));
  void store.shown(false);
  assert.deepEqual(waits(), []);
});

test('사진 — 한 번에 20개씩 나눠 묻는다', async () => {
  const kit = await ready();
  const photos = Array.from({ length: 45 }, (_, index) => `o/m/${index}.jpg`);
  kit.store.open(A);
  await kit.answer(1, good(detailResponse(maintenanceDetail({ photos, resolutionPhotos: [] }))));
  const sizes = kit.calls.slice(2).map(({ request }) => (request.body as { paths: string[] }).paths.length);
  assert.deepEqual(sizes, [20, 20, 5]);
});

test('사진 주소는 상태 밖으로 새지 않는다 — 나가면 남지 않는다', async () => {
  const { store } = await withDetail();
  store.leave();
  assert.equal(JSON.stringify(store.getState()).includes('photos.example.test'), false);
});

test('문지기 — 화면을 쓰는 동안만, 세션이 준비된 회사 · 사람으로 들어간다', () => {
  const log: string[] = [];
  const session = { phase: { kind: 'ready', me: meOf('u1', 'o1') }, switching: false, ending: false };
  const gate = createRequestsGate({ store: { enter: (owner) => void log.push(owner), leave: () => void log.push('leave') }, session: () => session as never });
  gate.sync();
  assert.deepEqual(log, []);
  gate.want(true);
  gate.want(true);
  session.switching = true;
  gate.sync();
  session.switching = false;
  session.phase = { kind: 'ready', me: meOf('u1', 'o2') };
  gate.sync();
  gate.want(false);
  assert.deepEqual(log, ['o1:u1', 'o2:u1', 'leave']);
});

test('토큰이 바뀌면 실시간에 알린다', async () => {
  const { store, live } = await ready();
  store.tokenChanged();
  assert.equal(live.tokens, 1);
  assert.equal(row('lost').kind, 'lost');
});
