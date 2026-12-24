import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ApiRequest, ApiResult } from '../../core/api';
import { deferred, tick } from '../../core/__tests__/helpers';
import { GUEST_MESSAGES_LIMITS, type AppGuestLive } from '../../core/contract';
import type { LiveHandlers } from '../realtime';
import { createMessagesStore, type MessagesStoreDeps } from '../store';
import { ID, ORG, messageOf, reservationOf, rowOf, threadOf } from './fixtures';

const LIVE: AppGuestLive = { topic: `guest-messages:${ORG}`, event: 'changed', organizationId: ORG };
const NOW = Date.parse('2026-12-23T03:00:00.000Z');

function listOf(rows = [rowOf(1)], patch: Record<string, unknown> = {}) {
  return { ok: true, rows, awaitingCount: rows.length, buildings: ['Building A'], doneCursor: null, doneHasMore: false, live: LIVE, ...patch };
}
function conversationOf(n: number, patch: Record<string, unknown> = {}, mediaExpiresAt: string | null = null) {
  return { ok: true, thread: threadOf(n, patch), mediaExpiresAt, live: LIVE };
}
const ok = (data: unknown): ApiResult<unknown> => ({ kind: 'ok', data });
const fail = (errorKey: string): ApiResult<unknown> => ({ kind: 'error', errorKey, retryAfterSeconds: null }) as ApiResult<unknown>;
const signal = (table: string, patch: Record<string, unknown> = {}) => ({ payload: { table, eventType: 'INSERT', id: ID(900), organization_id: ORG, ...patch } });

function harness(extra: Partial<MessagesStoreDeps> = {}) {
  const calls: (ApiRequest & { answer: (result: ApiResult<unknown>) => void })[] = [];
  const events: string[] = [];
  let clock = NOW;
  let nextTimer = 1;
  const timers = new Map<number, { fn: () => void; at: number }>();
  let handlers: LiveHandlers | null = null;
  const store = createMessagesStore({
    call: <T>(request: ApiRequest) => {
      const waiting = deferred<ApiResult<unknown>>();
      calls.push({ ...request, answer: waiting.resolve });
      return waiting.promise as Promise<ApiResult<T>>;
    },
    now: () => clock,
    setTimer: (fn, ms) => {
      const id = nextTimer++;
      timers.set(id, { fn, at: clock + ms });
      return id;
    },
    clearTimer: (id) => void timers.delete(id as number),
    live: {
      start(live, next) {
        events.push(`live.start:${live.topic}`);
        handlers = next;
      },
      stop() {
        events.push('live.stop');
        handlers = null;
      },
      tokenChanged() {},
      paused() {},
      resumed() {},
    },
    onSessionDoubt: () => events.push('doubt'),
    forgetMedia: () => events.push('media.forget'),
    ...extra,
  });
  store.subscribe(() => {
    const state = store.getState();
    if (state.list === null && state.thread.data === null) events.push('empty');
  });
  return {
    store,
    calls,
    events,
    last: () => calls[calls.length - 1],
    async answer(index: number, result: ApiResult<unknown>) {
      calls[index].answer(result);
      await tick();
    },
    async advance(ms: number) {
      clock += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at > clock) continue;
        timers.delete(id);
        timer.fn();
      }
      await tick();
    },
    emit: (payload: unknown) => handlers?.onSignal(payload),
    catchUp: () => handlers?.onCatchUp(),
    subscribed: () => handlers !== null,
  };
}

async function entered(rows = [rowOf(1), rowOf(2)]) {
  const h = harness();
  h.store.enter(ORG);
  await h.answer(0, ok(listOf(rows)));
  return h;
}

test('들어오면 지금 필터로 목록을 읽고, 응답의 live 로만 실시간을 켠다', async () => {
  const h = harness();
  h.store.enter(ORG);
  assert.equal(h.store.getState().listPhase, 'loading');
  assert.equal(h.calls[0].method, 'GET');
  assert.equal(h.calls[0].path, 'guest-messages/conversations?status=all&channel=all');
  assert.equal(h.subscribed(), false);
  await h.answer(0, ok(listOf([rowOf(1)], { navAwaitingCount: 4 })));
  const state = h.store.getState();
  assert.equal(state.listPhase, 'ready');
  assert.deepEqual(
    state.list?.rows.map((row) => row.id),
    [ID(1)],
  );
  assert.equal(state.navAwaitingCount, 4);
  assert.deepEqual(
    h.events.filter((event) => event.startsWith('live.start')),
    [`live.start:${LIVE.topic}`],
  );
});

test('필터를 바꾼 뒤 늦게 온 옛 필터 응답은 버린다', async () => {
  const h = harness();
  h.store.enter(ORG);
  h.store.setFilter({ status: 'done' });
  assert.equal(h.calls[0].signal?.aborted, true);
  assert.match(h.calls[1].path, /status=done/);
  await h.answer(1, ok(listOf([rowOf(5, { state: 'done', status: 'done' })])));
  await h.answer(0, ok(listOf([rowOf(1)])));
  assert.deepEqual(
    h.store.getState().list?.rows.map((row) => row.id),
    [ID(5)],
  );
});

test('당겨서 다시 읽기: 먼저 보낸 읽기가 늦게 와도 나중 읽기를 덮지 않는다', async () => {
  const h = await entered([rowOf(1)]);
  void h.store.reload();
  void h.store.reload();
  await h.answer(2, ok(listOf([rowOf(1), rowOf(2)])));
  await h.answer(1, ok(listOf([rowOf(1)])));
  assert.equal(h.store.getState().list?.rows.length, 2);
  assert.equal(h.store.getState().refreshing, false);
});

test('검색: 300ms 모아 POST 몸통으로 보내고 검색어를 주소에 싣지 않는다 · 늦은 옛 응답은 버린다', async () => {
  const h = await entered();
  h.store.setSearch('ki');
  h.store.setSearch('kim');
  assert.equal(h.calls.length, 1);
  await h.advance(300);
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].method, 'POST');
  assert.equal(h.calls[1].path, 'guest-messages/search');
  assert.deepEqual(h.calls[1].body, { q: 'kim', building: null, channel: 'all' });
  h.store.setSearch('kim t');
  await h.advance(300);
  assert.equal(h.calls[1].signal?.aborted, true);
  assert.equal(h.calls[2].path.includes('kim'), false);
  const hit = (n: number) => ({ row: rowOf(n), match: { hits: ['name'], snippet: null } });
  await h.answer(2, ok({ ok: true, query: 'kim t', results: [hit(7)], truncated: false, bodyRecentOnly: false }));
  await h.answer(1, ok({ ok: true, query: 'kim', results: [hit(8), hit(9)], truncated: false, bodyRecentOnly: false }));
  const { search } = h.store.getState();
  assert.equal(search.phase, 'ready');
  assert.deepEqual(
    search.results.map((result) => result.row.id),
    [ID(7)],
  );
});

test('검색어가 2자보다 짧으면 부르지 않고 검색을 끈다', async () => {
  const h = await entered();
  h.store.setSearch('k');
  await h.advance(300);
  assert.equal(h.calls.length, 1);
  assert.equal(h.store.getState().search.active, null);
});

test('나갈 때: 구독을 먼저 끊고 메모리를 비운다 · 늦은 응답은 다음 회사 화면에 닿지 않는다', async () => {
  const h = await entered();
  h.store.openThread(ID(1));
  void h.store.reload();
  h.events.length = 0;
  h.store.leave();
  assert.equal(h.events[0], 'live.stop');
  assert.equal(h.events.includes('empty'), true);
  assert.equal(h.calls[1].signal?.aborted, true);
  assert.equal(h.calls[2].signal?.aborted, true);
  const other = '22222222-2222-4222-8222-222222222222';
  h.store.enter(other);
  await h.answer(1, ok(conversationOf(1)));
  await h.answer(2, ok(listOf([rowOf(1)])));
  const state = h.store.getState();
  assert.equal(state.organizationId, other);
  assert.equal(state.list, null);
  assert.equal(state.thread.data, null);
  assert.equal(state.thread.id, null);
});

test('나간 뒤 온 신호 · 타이머는 아무것도 부르지 않는다', async () => {
  const h = await entered();
  const stale = h.emit;
  h.emit(signal('guest_conversations', { id: ID(1) }));
  h.store.leave();
  stale(signal('guest_conversations', { id: ID(2) }));
  await h.advance(1000);
  assert.equal(h.calls.length, 1);
});

test('신호 묶기: 잇달아 온 대화 신호는 줄 읽기 한 번으로, 펼친 범위를 같이 보낸다', async () => {
  const h = await entered([rowOf(1), rowOf(2)]);
  h.emit(signal('guest_conversations', { id: ID(1) }));
  h.emit(signal('guest_messages', { conversation_id: ID(2) }));
  h.emit(signal('guest_messages', { conversation_id: ID(2) }));
  h.emit(signal('guest_conversations', { id: ID(3), organization_id: '33333333-3333-4333-8333-333333333333' }));
  await h.advance(250);
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].path, 'guest-messages/rows');
  assert.deepEqual(h.calls[1].body, { ids: [ID(1), ID(2)], status: 'all', building: null, channel: 'all', doneCursor: null, doneHasMore: false });
  await h.answer(
    1,
    ok({
      ok: true,
      updates: [
        { row: rowOf(1, { guestName: 'Renamed' }), matches: true },
        { row: rowOf(2), matches: false },
      ],
      missing: [],
      awaitingCount: 1,
      navAwaitingCount: 9,
    }),
  );
  const state = h.store.getState();
  assert.deepEqual(
    state.list?.rows.map((row) => row.guestName),
    ['Renamed'],
  );
  assert.equal(state.list?.awaitingCount, 1);
  assert.equal(state.navAwaitingCount, 9);
});

test('신호가 한도(40)를 넘게 쌓이면 줄 읽기 대신 목록을 통째로 다시 읽는다', async () => {
  const h = await entered();
  for (let n = 1; n <= GUEST_MESSAGES_LIMITS.liveMaxKeys + 1; n += 1) h.emit(signal('guest_conversations', { id: ID(n) }));
  await h.advance(250);
  assert.equal(h.calls.length, 2);
  assert.match(h.calls[1].path, /^guest-messages\/conversations\?/);
});

test('열린 대화의 신호 · 같은 예약 번호의 자동 안내 신호면 그 대화를 다시 읽는다', async () => {
  const h = await entered();
  h.store.openThread(ID(1));
  await h.answer(1, ok(conversationOf(1, { reservation: reservationOf({ bookingNumber: '70001' }) })));
  h.emit(signal('guest_messages', { eventType: 'UPDATE', conversation_id: ID(1) }));
  await h.advance(250);
  assert.equal(h.calls.length, 3);
  assert.equal(h.calls[2].path, `guest-messages/conversations/${ID(1)}`);
  await h.answer(2, ok(conversationOf(1, { messages: [messageOf(1), messageOf(2), messageOf(3)] })));
  assert.equal(h.store.getState().thread.data?.messages.length, 3);
  h.emit(signal('auto_message_runs', { provider_booking_id: '70001' }));
  h.emit(signal('auto_message_runs', { provider_booking_id: '79999' }));
  h.emit(signal('guest_messages', { eventType: 'UPDATE', conversation_id: ID(2) }));
  await h.advance(250);
  assert.equal(h.calls.length, 4);
  assert.equal(h.calls[3].path, `guest-messages/conversations/${ID(1)}`);
});

test('다시 붙으면(놓친 신호) 목록과 열린 대화를 다시 읽는다 · 앱으로 돌아왔을 때도', async () => {
  const h = await entered();
  h.store.openThread(ID(1));
  await h.answer(1, ok(conversationOf(1)));
  h.catchUp();
  await tick();
  assert.deepEqual(
    h.calls
      .slice(2)
      .map((call) => call.path.split('?')[0])
      .sort(),
    ['guest-messages/conversations', `guest-messages/conversations/${ID(1)}`],
  );
  await h.answer(2, ok(listOf()));
  await h.answer(3, ok(conversationOf(1)));
  h.store.resumed();
  await tick();
  assert.equal(h.calls.length, 6);
});

test('만료된 사진: 주소가 끝나는 시각에 대화를 다시 읽어 새 주소로 바꾼다', async () => {
  const h = await entered();
  const image = (thumb: string) => ({ sourceUrl: 'https://a0.muscache.com/im/pictures/a.jpg', thumb, full: thumb, fallback: null, stored: true, unavailable: false });
  const withPhoto = (thumb: string) => ({ messages: [messageOf(1, { images: [image(thumb)] })] });
  h.store.openThread(ID(1));
  await h.answer(1, ok(conversationOf(1, withPhoto('https://cdn.test/old'), new Date(NOW + 30 * 60_000).toISOString())));
  await h.advance(28 * 60_000);
  assert.equal(h.calls.length, 2);
  await h.advance(60_000 + 1);
  assert.equal(h.calls.length, 3);
  await h.answer(2, ok(conversationOf(1, withPhoto('https://cdn.test/new'), new Date(NOW + 60 * 60_000).toISOString())));
  assert.equal(h.store.getState().thread.data?.messages[0].images[0].thumb, 'https://cdn.test/new');
});

test('사진 주소가 아직 살아 있으면 조용히 다시 읽어도 들고 있던 주소를 둔다(깜빡임 없음)', async () => {
  const h = await entered();
  const image = (thumb: string) => ({ sourceUrl: 'https://a0.muscache.com/im/pictures/a.jpg', thumb, full: thumb, fallback: null, stored: true, unavailable: false });
  h.store.openThread(ID(1));
  await h.answer(1, ok(conversationOf(1, { messages: [messageOf(1, { images: [image('https://cdn.test/old')] })] }, new Date(NOW + 30 * 60_000).toISOString())));
  const before = h.store.getState().thread.data;
  void h.store.refreshThread();
  await h.answer(2, ok(conversationOf(1, { messages: [messageOf(1, { images: [image('https://cdn.test/newer')] })] }, new Date(NOW + 31 * 60_000).toISOString())));
  assert.equal(h.store.getState().thread.data, before);
});

test('다시 읽기가 403 이면(errorKey 가 무엇이든) 구독을 끊고 메모리를 비운 뒤 세션 확인을 맡긴다', async () => {
  for (const key of ['forbidden', 'needs_profile', 'suspended']) {
    const h = await entered();
    h.store.openThread(ID(1));
    await h.answer(1, ok(conversationOf(1)));
    h.emit(signal('guest_conversations', { id: ID(1) }));
    await h.advance(250);
    void h.store.reload();
    h.events.length = 0;
    await h.answer(2, fail(key));
    const state = h.store.getState();
    assert.equal(h.events[0], 'live.stop', key);
    assert.equal(h.events.includes('doubt'), true, key);
    assert.equal(state.listPhase, 'denied', key);
    assert.equal(state.list, null, key);
    assert.equal(state.thread.data, null, key);
    assert.equal(h.calls[3].signal?.aborted, true, key);
  }
});

test('401 이면 구독을 끊고 비운 뒤 세션 확인을 맡긴다(앱 틀이 로그인 화면으로)', async () => {
  const h = await entered();
  h.events.length = 0;
  void h.store.reload();
  await h.answer(1, fail('unauthorized'));
  assert.deepEqual(
    h.events.filter((event) => event !== 'empty'),
    ['live.stop', 'media.forget', 'doubt'],
  );
  assert.equal(h.store.getState().list, null);
  assert.equal(h.store.getState().organizationId, null);
});

test('연결이 끊기면 받은 목록은 두고 알림만 · 처음부터 못 받았으면 오프라인 화면', async () => {
  const h = await entered();
  void h.store.reload();
  await h.answer(1, { kind: 'network' });
  assert.equal(h.store.getState().listPhase, 'ready');
  assert.equal(h.store.getState().stale, 'offline');
  assert.equal(h.store.getState().list?.rows.length, 2);
  await (async () => {
    void h.store.reload();
    await h.answer(2, ok(listOf()));
  })();
  assert.equal(h.store.getState().stale, null);

  const cold = harness();
  cold.store.enter(ORG);
  await cold.answer(0, { kind: 'network' });
  assert.equal(cold.store.getState().listPhase, 'offline');
  await (async () => {
    void cold.store.reload();
    await cold.answer(1, fail('failed'));
  })();
  assert.equal(cold.store.getState().listPhase, 'error');
});

test('처리 끝 더 불러오기: 커서로 다음 쪽을 붙이고, 그 뒤 다시 읽기는 펼친 데까지 읽는다', async () => {
  const h = harness();
  h.store.enter(ORG);
  h.store.setFilter({ status: 'done' });
  const done = (n: number) => rowOf(n, { state: 'done', status: 'done' });
  await h.answer(1, ok(listOf([done(1)], { doneCursor: 'c1', doneHasMore: true })));
  void h.store.loadMore();
  void h.store.loadMore();
  assert.equal(h.calls.length, 3);
  assert.equal(h.calls[2].path, 'guest-messages/conversations/more?status=done&channel=all&cursor=c1');
  assert.equal(h.store.getState().more, 'loading');
  await h.answer(2, ok({ ok: true, rows: [done(2)], doneCursor: 'c2', doneHasMore: false }));
  assert.equal(h.store.getState().list?.rows.length, 2);
  assert.equal(h.store.getState().list?.doneHasMore, false);
  void h.store.reload();
  assert.match(h.calls[3].path, /doneUntil=c2/);
  await h.answer(3, ok(listOf([done(1), done(2)], { doneCursor: 'c2', doneHasMore: true })));
  void h.store.loadMore();
  await h.answer(4, { kind: 'network' });
  assert.equal(h.store.getState().more, 'failed');
});

test('대화 열기: 없는 대화는 「찾을 수 없음」, 다른 대화로 바꾸면 앞 읽기는 버린다', async () => {
  const h = await entered();
  h.store.openThread(ID(1));
  h.store.openThread(ID(2));
  assert.equal(h.calls[1].signal?.aborted, true);
  await h.answer(2, fail('not_found'));
  await h.answer(1, ok(conversationOf(1)));
  assert.deepEqual(
    { id: h.store.getState().thread.id, phase: h.store.getState().thread.phase, data: h.store.getState().thread.data },
    { id: ID(2), phase: 'missing', data: null },
  );
  h.store.closeThread();
  assert.equal(h.store.getState().thread.id, null);
});

test('사진을 못 불러오면 대화를 한 번만 다시 읽어 새 주소로 바꾼다 · 그래도 안 되면 더 읽지 않는다(대체 모양)', async () => {
  const h = await entered();
  const source = 'https://a0.muscache.com/im/pictures/a.jpg';
  const image = (thumb: string) => ({ sourceUrl: source, thumb, full: thumb, fallback: null, stored: false, unavailable: false });
  const far = new Date(NOW + 30 * 60_000).toISOString();
  h.store.openThread(ID(1));
  await h.answer(1, ok(conversationOf(1, { messages: [messageOf(1, { images: [image('https://cdn.test/old')] })] }, far)));
  assert.equal(h.store.imageFailed(source), 'retrying');
  assert.equal(h.store.imageFailed(source), 'retrying');
  await tick();
  assert.equal(h.calls.length, 3);
  await h.answer(2, ok(conversationOf(1, { messages: [messageOf(1, { images: [image('https://cdn.test/new')] })] }, far)));
  assert.equal(h.store.getState().thread.data?.messages[0].images[0].thumb, 'https://cdn.test/new');
  assert.equal(h.store.imageFailed(source), 'gave-up');
  await tick();
  assert.equal(h.calls.length, 3);
  h.store.closeThread();
  h.store.openThread(ID(1));
  await h.answer(3, ok(conversationOf(1, { messages: [messageOf(1, { images: [image('https://cdn.test/again')] })] }, far)));
  assert.equal(h.store.imageFailed(source), 'retrying');
});

test('신호로 줄을 다시 읽다 서버 오류가 나면 보이는 줄이 묵었다고 표시한다 · 다음 성공에서 지운다', async () => {
  const h = await entered();
  h.emit(signal('guest_conversations', { id: ID(1) }));
  await h.advance(250);
  assert.equal(h.last().path, 'guest-messages/rows');
  await h.answer(h.calls.length - 1, fail('failed'));
  assert.equal(h.store.getState().stale, 'error');
  assert.equal(h.store.getState().list?.rows.length, 2);
  void h.store.reload();
  await h.answer(h.calls.length - 1, ok(listOf([rowOf(1), rowOf(2)])));
  assert.equal(h.store.getState().stale, null);
});

test('401 이 되풀이되면 두 번째부터는 같은 회사의 오류 화면에 선다(다시 불러오기 가능) · 성공하면 처음으로', async () => {
  const h = await entered();
  void h.store.reload();
  await h.answer(h.calls.length - 1, fail('unauthorized'));
  assert.equal(h.store.getState().organizationId, null);
  h.store.enter(ORG);
  await h.answer(h.calls.length - 1, fail('unauthorized'));
  assert.equal(h.store.getState().organizationId, ORG);
  assert.equal(h.store.getState().listPhase, 'error');
  assert.equal(h.events.filter((event) => event === 'doubt').length, 2);
  void h.store.reload();
  await h.answer(h.calls.length - 1, ok(listOf()));
  assert.equal(h.store.getState().listPhase, 'ready');
  void h.store.reload();
  await h.answer(h.calls.length - 1, fail('unauthorized'));
  assert.equal(h.store.getState().organizationId, null);
});

test('사진 메모리: 로그아웃 · 회사 바꾸기 · 401 · 403 으로 비울 때마다 받아 둔 사진도 버리게 한다', async () => {
  const count = (h: ReturnType<typeof harness>) => h.events.filter((event) => event === 'media.forget').length;

  const left = harness();
  left.store.enter(ORG);
  const entered = count(left);
  left.store.leave();
  assert.equal(count(left), entered + 1, '로그아웃 · 회사 바꾸기(leave)');

  const moved = harness();
  moved.store.enter(ORG);
  const before = count(moved);
  moved.store.enter(ORG.replace(/^1/, '2'));
  assert.equal(count(moved), before + 1, '다른 회사로 들어감');

  for (const key of ['unauthorized', 'forbidden']) {
    const h = harness();
    h.store.enter(ORG);
    const at = count(h);
    h.calls[0].answer(fail(key));
    await tick();
    assert.equal(count(h), at + 1, key);
  }
});

test('묵었다고 표시된 목록 — 그 뒤 신호의 줄 읽기가 성공하면(서버에 다시 닿음) 목록을 통째로 다시 읽어 알림을 스스로 지운다', async () => {
  const h = await entered();
  void h.store.reload();
  await h.answer(1, { kind: 'network' });
  assert.equal(h.store.getState().stale, 'offline');
  h.emit(signal('guest_messages', { conversation_id: ID(1) }));
  await h.advance(250);
  assert.equal(h.last().path, 'guest-messages/rows');
  const before = h.calls.length;
  await h.answer(before - 1, ok({ ok: true, updates: [{ row: rowOf(1, { guestName: 'Renamed' }), matches: true }], missing: [], awaitingCount: 1, navAwaitingCount: 1 }));
  // 줄만 고쳐서는 놓친 다른 변화를 알 수 없다 — 알림은 통째로 다시 읽은 뒤에 지운다.
  assert.equal(h.store.getState().stale, 'offline');
  assert.equal(h.calls.length, before + 1);
  assert.equal(h.last().method, 'GET');
  await h.answer(before, ok(listOf([rowOf(1), rowOf(2)])));
  assert.equal(h.store.getState().stale, null);
  // 묵지 않았으면 줄 읽기 뒤에 목록을 또 읽지 않는다.
  h.emit(signal('guest_messages', { conversation_id: ID(1) }));
  await h.advance(250);
  const n = h.calls.length;
  await h.answer(n - 1, ok({ ok: true, updates: [{ row: rowOf(1), matches: true }], missing: [], awaitingCount: 1, navAwaitingCount: 1 }));
  assert.equal(h.calls.length, n);
});

test('연결이 끊겨 못 읽었으면 신호 · 다시 붙기를 기다리지 않고 간격을 늘려 가며 스스로 다시 읽는다 · 닿으면 멈춘다', async () => {
  const h = await entered();
  h.store.openThread(ID(1));
  await h.answer(1, ok(conversationOf(1)));
  // 소켓은 살아 있고(짧은 끊김) 신호로 시작한 읽기만 실패한 경우 — 다시 붙기가 오지 않는다.
  h.emit(signal('guest_messages', { conversation_id: ID(1) }));
  await h.advance(250);
  const failed = h.calls.length;
  for (let i = 2; i < failed; i += 1) await h.answer(i, { kind: 'network' });
  assert.equal(h.store.getState().stale, 'offline');
  assert.equal(h.store.getState().thread.stale, 'offline');
  assert.equal(h.calls.length, failed);

  // 2초 뒤 목록과 열린 대화를 다시 읽는다. 또 실패하면 4초 뒤.
  await h.advance(2_000);
  assert.deepEqual(
    h.calls
      .slice(failed)
      .map((call) => call.method)
      .sort(),
    ['GET', 'GET'],
  );
  const second = h.calls.length;
  for (let i = failed; i < second; i += 1) await h.answer(i, { kind: 'network' });
  await h.advance(2_000);
  assert.equal(h.calls.length, second, '간격이 늘어난다');
  await h.advance(2_000);
  assert.equal(h.calls.length, second + 2);

  // 닿으면 알림을 지우고 더 읽지 않는다.
  const listCall = h.calls.findIndex((call, i) => i >= second && !call.path.includes(ID(1)));
  const threadCall = h.calls.findIndex((call, i) => i >= second && call.path.includes(ID(1)));
  await h.answer(listCall, ok(listOf([rowOf(1), rowOf(2)])));
  await h.answer(threadCall, ok(conversationOf(1)));
  assert.equal(h.store.getState().stale, null);
  assert.equal(h.store.getState().thread.stale, null);
  const done = h.calls.length;
  await h.advance(120_000);
  assert.equal(h.calls.length, done);
});

test('스스로 다시 읽기는 앱이 뒤에 있는 동안 · 나간 뒤에는 돌지 않는다', async () => {
  const h = await entered();
  void h.store.reload();
  await h.answer(1, { kind: 'network' });
  h.store.paused();
  await h.advance(60_000);
  assert.equal(h.calls.length, 2);
  h.store.resumed();
  assert.equal(h.calls.length, 3, '돌아오면 바로 읽는다');
  await h.answer(2, { kind: 'network' });
  h.store.leave();
  await h.advance(60_000);
  assert.equal(h.calls.length, 3);
});

test('화면이 안 보이는 사이 끊겨서 못 읽은 것은 스스로 되풀이하지 않고, 다시 보일 때 한 번 읽는다', async () => {
  const h = await entered();
  h.store.shown(false);
  void h.store.reload();
  await h.answer(1, { kind: 'network' });
  await h.advance(60_000);
  await h.advance(60_000);
  assert.equal(h.calls.length, 2, '안 보이는 동안에는 타이머로 다시 읽지 않는다');
  h.store.shown(true);
  assert.equal(h.calls.length, 3, '다시 보이면 바로 읽는다');
});

// ── 쓰기(R2-4) ─────────────────────────────────────────────────────────────────────────────────

const REPLY = (text: string) => ({ text, body: text, original: null, bodyLang: null, photos: [] });

test('보내는 중 회사 바꾸기 · 로그아웃 — 요청을 끊고 결과를 말하지 않으며 쓰던 글을 버린다', async () => {
  const h = await entered();
  h.store.openThread(ID(1));
  await h.answer(1, ok(conversationOf(1)));
  h.store.writer.setDraft(ID(1), 'hello');
  const sending = h.store.writer.send(ID(1), REPLY('hello'));
  assert.equal(h.last().method, 'POST');
  assert.equal(h.last().path, `guest-messages/conversations/${ID(1)}/replies`);
  assert.equal(h.last().signal?.aborted, false);
  h.store.leave();
  assert.equal(h.last().signal?.aborted, true);
  // 늦게 온 성공 응답도 새 화면을 건드리지 않는다.
  await h.answer(h.calls.length - 1, ok({ ok: true, outboxId: ID(900), duplicate: false, sendEnabled: true, closedHandoffId: null }));
  assert.deepEqual(await sending, { kind: 'dropped' });
  assert.equal(h.store.writer.draft(ID(1)), '');
  const n = h.calls.length;
  await tick();
  assert.equal(h.calls.length, n, '떠난 뒤 대화를 다시 읽지 않는다');
});

test('회사에 들어오기 전에는 쓰지 않는다', async () => {
  const h = harness();
  assert.deepEqual(await h.store.writer.send(ID(1), REPLY('hello')), { kind: 'dropped' });
  assert.equal(h.calls.length, 0);
});

test('보낸 뒤 · 결과를 모를 때 열린 대화를 다시 읽는다', async () => {
  const h = await entered();
  h.store.openThread(ID(1));
  await h.answer(1, ok(conversationOf(1)));
  const sending = h.store.writer.send(ID(1), REPLY('hello'));
  await h.answer(2, { kind: 'network' });
  assert.equal(h.last().method, 'GET');
  assert.equal(h.last().path, `guest-messages/conversations/${ID(1)}`);
  await h.answer(3, ok(conversationOf(1)));
  assert.deepEqual(await sending, { kind: 'unknown' });
});

test('다른 대화를 보고 있을 때 끝난 보내기는 지금 열린 대화를 다시 읽지 않는다', async () => {
  const h = await entered();
  h.store.openThread(ID(1));
  await h.answer(1, ok(conversationOf(1)));
  const sending = h.store.writer.send(ID(1), REPLY('hello'));
  const post = h.calls.length - 1;
  h.store.openThread(ID(2));
  const n = h.calls.length;
  await h.answer(post, { kind: 'network' });
  assert.deepEqual(await sending, { kind: 'unknown' });
  assert.equal(h.calls.length, n, '열려 있지 않은 대화는 다시 읽지 않는다 — 돌아올 때 읽는다');
  // 결과를 모르는 대화는 글과 안내를 지킨다. 돌아오면 그 대화를 다시 읽는다.
  assert.equal(h.store.writer.desk(ID(1)).unknown, true);
  h.store.openThread(ID(1));
  assert.equal(h.last().path, `guest-messages/conversations/${ID(1)}`);
});

test('보낸 사진은 대화 id 와 함께 알린다 — 그 대화를 떠나 있어도', async () => {
  const sent: [string, readonly string[]][] = [];
  const h = harness({ onPhotosSent: (id, ids) => sent.push([id, ids]) });
  h.store.enter(ORG);
  await h.answer(0, ok(listOf([rowOf(1), rowOf(2)])));
  h.store.openThread(ID(1));
  await h.answer(1, ok(conversationOf(1)));
  const photo = { id: 'p1', path: `${ORG}/${ID(1)}/a.jpg` };
  const sending = h.store.writer.send(ID(1), { ...REPLY(''), photos: [photo] });
  const post = h.calls.length - 1;
  h.store.openThread(ID(2));
  await h.answer(post, ok({ ok: true, outboxId: ID(900), duplicate: false, sendEnabled: false, closedHandoffId: null }));
  assert.equal((await sending).kind, 'ok');
  assert.deepEqual(sent, [[ID(1), ['p1']]]);
});

test('쓰기의 401 은 메모리를 비우고 앱 틀에 맡긴다 · 403 은 권한만 다시 확인하고 읽던 화면은 둔다', async () => {
  const h = await entered();
  const denied = h.store.writer.note(ID(1), 'memo');
  await h.answer(1, fail('forbidden'));
  assert.deepEqual(await denied, { kind: 'failed', code: 'forbidden', retryAfterSeconds: null });
  assert.deepEqual(
    h.events.filter((event) => event === 'doubt'),
    ['doubt'],
  );
  assert.equal(h.store.getState().listPhase, 'ready');
  h.store.writer.setDraft(ID(1), 'hello');
  const expired = h.store.writer.send(ID(1), REPLY('hello'));
  await h.answer(2, fail('unauthorized'));
  assert.deepEqual(await expired, { kind: 'dropped' });
  assert.equal(h.store.getState().list, null);
  assert.equal(h.store.writer.draft(ID(1)), '');
});

test('정지 · 잠금(403 disabled)은 쓰기에서도 메모리를 비운다', async () => {
  const h = await entered();
  const sending = h.store.writer.send(ID(1), REPLY('hello'));
  await h.answer(1, fail('disabled'));
  assert.deepEqual(await sending, { kind: 'dropped' });
  assert.equal(h.store.getState().listPhase, 'denied');
});

// ── 화면이 안 보일 때(R2-3 남은 것 ②) ──────────────────────────────────────────────────────────

test('화면이 안 보이면 끊김 다시 읽기를 멈추고, 다시 보이면 바로 한 번 읽는다', async () => {
  const h = await entered();
  void h.store.reload();
  await h.answer(1, { kind: 'network' });
  h.store.shown(false);
  await h.advance(60_000);
  assert.equal(h.calls.length, 2, '안 보이는 동안은 읽지 않는다');
  h.store.shown(true);
  assert.equal(h.calls.length, 3, '보이면 바로 한 번');
  await h.answer(2, ok(listOf([rowOf(1)])));
  h.store.shown(false);
  h.store.shown(true);
  assert.equal(h.calls.length, 3, '못 읽은 것이 없으면 다시 읽지 않는다');
});

test('안 보이는 동안 실패한 읽기도 스스로 되풀이하지 않는다', async () => {
  const h = await entered();
  h.store.shown(false);
  h.emit(signal('guest_messages', { conversation_id: ID(1) }));
  await h.advance(250);
  await h.answer(h.calls.length - 1, { kind: 'network' });
  const n = h.calls.length;
  await h.advance(60_000);
  assert.equal(h.calls.length, n);
});

test('「사진 없음」 거절은 대화 id 와 함께 알린다', async () => {
  const missing: [string, readonly string[]][] = [];
  const h = harness({ onPhotosMissing: (id, ids) => missing.push([id, ids]) });
  h.store.enter(ORG);
  await h.answer(0, ok(listOf([rowOf(1)])));
  h.store.openThread(ID(1));
  await h.answer(1, ok(conversationOf(1)));
  const sending = h.store.writer.send(ID(1), { ...REPLY(''), photos: [{ id: 'p1', path: `${ORG}/${ID(1)}/a.jpg` }] });
  await h.answer(h.calls.length - 1, { kind: 'error', errorKey: 'invalid_request', retryAfterSeconds: null, reason: 'photo_missing' });
  assert.equal((await sending).kind, 'failed');
  assert.deepEqual(missing, [[ID(1), ['p1']]]);
});
