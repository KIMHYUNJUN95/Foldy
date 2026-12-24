import assert from 'node:assert/strict';
import { test } from 'node:test';

import { deferred, tick } from '../../core/__tests__/helpers';
import {
  LIVE_REFRESH_AHEAD_MS,
  LIVE_REFRESH_RETRY_MS,
  LIVE_RETRY_MAX_MS,
  createLiveManager,
  type LiveClient,
  type LiveFresh,
  type LiveManagerDeps,
} from '../realtime';
import { ORG } from './fixtures';

const LIVE = { topic: `guest:${ORG}`, event: 'change', organizationId: ORG };

function fakeClient() {
  const log: string[] = [];
  const channels: { topic: string; event: string; message: (payload: unknown) => void; status: (status: 'subscribed' | 'down') => void; closed: boolean }[] = [];
  const client: LiveClient = {
    setAuth: async (token) => {
      log.push(`auth:${token}`);
    },
    open: (topic, event, message, status) => {
      const channel = { topic, event, message, status, closed: false };
      channels.push(channel);
      log.push(`open:${topic}`);
      return {
        close: () => {
          channel.closed = true;
          log.push(`close:${topic}`);
        },
      };
    },
    forget: () => void log.push('forget'),
  };
  return { client, log, channels };
}

/** 주입한 시계 · 타이머 — 로컬 인증 서버의 토큰 수명을 건드리지 않고 짧은 만료를 흉내 낸다. */
function clockOf(start = 1_000_000) {
  let now = start;
  let next = 1;
  const timers = new Map<number, { fn: () => void; at: number }>();
  return {
    now: () => now,
    setTimer: (fn: () => void, ms: number) => {
      const id = next++;
      timers.set(id, { fn, at: now + ms });
      return id;
    },
    clearTimer: (id: unknown) => void timers.delete(id as number),
    pending: () => timers.size,
    async advance(ms: number) {
      const until = now + ms;
      for (;;) {
        const due = [...timers].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
        await tick();
        await tick();
      }
      now = until;
      await tick();
    },
  };
}

function managerOf(client: LiveClient, patch: Partial<LiveManagerDeps> = {}, clock = clockOf()) {
  return createLiveManager({
    client: () => client,
    accessToken: async () => 't',
    expiresAt: () => null,
    ensureFresh: async () => 'ok',
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    ...patch,
  });
}

test('내 접근 토큰을 먼저 넣고 서버가 준 토픽 하나만 구독한다', async () => {
  const { client, log, channels } = fakeClient();
  const manager = managerOf(client, { accessToken: async () => 'token-1' });
  const got: unknown[] = [];
  manager.start(LIVE, { onSignal: (payload) => got.push(payload), onCatchUp: () => undefined });
  await tick();
  assert.deepEqual(log, ['auth:token-1', `open:${LIVE.topic}`]);
  assert.equal(channels[0].event, 'change');
  channels[0].message({ id: 1 });
  assert.deepEqual(got, [{ id: 1 }]);
});

test('붙을 때마다 놓친 것을 따라잡는다 — 처음 붙을 때도(목록을 읽은 뒤 붙기까지의 틈)', async () => {
  const { client, channels } = fakeClient();
  const manager = managerOf(client, { accessToken: async () => 't' });
  let catchUps = 0;
  manager.start(LIVE, { onSignal: () => undefined, onCatchUp: () => catchUps++ });
  await tick();
  channels[0].status('subscribed');
  assert.equal(catchUps, 1);
  channels[0].status('down');
  channels[0].status('subscribed');
  assert.equal(catchUps, 2);
});

test('끊은 뒤에는 늦게 온 신호 · 늦게 끝난 준비가 아무것도 하지 않는다', async () => {
  const { client, log, channels } = fakeClient();
  const token = deferred<string | null>();
  const manager = managerOf(client, { accessToken: () => token.promise });
  const got: unknown[] = [];
  manager.start(LIVE, { onSignal: (payload) => got.push(payload), onCatchUp: () => undefined });
  manager.stop();
  token.resolve('late');
  await tick();
  assert.deepEqual(log, []);

  manager.start(LIVE, { onSignal: (payload) => got.push(payload), onCatchUp: () => undefined });
  await tick();
  const channel = channels[0];
  manager.stop();
  assert.equal(channel.closed, true);
  assert.equal(log[log.length - 1], 'forget');
  channel.message({ id: 2 });
  assert.deepEqual(got, []);
});

test('토큰이 바뀌면 붙어 있는 동안에만 새 토큰을 넣는다', async () => {
  const { client, log } = fakeClient();
  let token = 'a';
  const manager = managerOf(client, { accessToken: async () => token });
  manager.tokenChanged();
  await tick();
  assert.deepEqual(log, []);
  manager.start(LIVE, { onSignal: () => undefined, onCatchUp: () => undefined });
  await tick();
  token = 'b';
  manager.tokenChanged();
  await tick();
  assert.deepEqual(log, ['auth:a', `open:${LIVE.topic}`, 'auth:b']);
});

test('같은 토픽으로 또 시작하면 새로 붙지 않는다', async () => {
  const { client, channels } = fakeClient();
  const manager = managerOf(client, { accessToken: async () => 't' });
  const handlers = { onSignal: () => undefined, onCatchUp: () => undefined };
  manager.start(LIVE, handlers);
  manager.start(LIVE, handlers);
  await tick();
  assert.equal(channels.length, 1);
});

test('토큰이 없으면 붙지 않는다', async () => {
  const { client, log } = fakeClient();
  const manager = managerOf(client, { accessToken: async () => null });
  manager.start(LIVE, { onSignal: () => undefined, onCatchUp: () => undefined });
  await tick();
  assert.deepEqual(log, []);
});

test('붙기 직전(토큰만 넣은 상태)에 끊어도 소켓의 토큰을 지운다', async () => {
  const { client, log } = fakeClient();
  const auth = deferred<void>();
  const manager = managerOf({ ...client, setAuth: async (token) => (log.push(`auth:${token}`), auth.promise) });
  manager.start(LIVE, { onSignal: () => undefined, onCatchUp: () => undefined });
  await tick();
  manager.stop();
  auth.resolve();
  await tick();
  assert.deepEqual(log, ['auth:t', 'forget']);
});

// ── 접근 토큰 만료 ─────────────────────────────────────────────────────────────────────────────────

function expiring(lifeMs: number) {
  const { client, log, channels } = fakeClient();
  const clock = clockOf();
  const state = { expiresAt: (clock.now() + lifeMs) / 1000, token: 'a', fresh: [] as number[], outcome: 'ok' as LiveFresh, rotate: true };
  let n = 0;
  const manager: ReturnType<typeof managerOf> = managerOf(
    client,
    {
      accessToken: async () => state.token,
      expiresAt: () => state.expiresAt,
      // 세션의 갱신과 같은 모양 — 곧 끝날 때만 바꾸고, 저장되면 `tokenChanged()` 를 부른다.
      ensureFresh: async (skew) => {
        state.fresh.push(clock.now());
        if (state.outcome !== 'ok') return state.outcome;
        if (state.rotate && state.expiresAt * 1000 - clock.now() <= skew * 1000) {
          state.token = `a${++n}`;
          state.expiresAt = (clock.now() + lifeMs) / 1000;
          manager.tokenChanged();
        }
        return 'ok';
      },
    },
    clock,
  );
  let catchUps = 0;
  manager.start(LIVE, { onSignal: () => undefined, onCatchUp: () => catchUps++ });
  return { manager, clock, log, channels, state, catchUps: () => catchUps };
}

test('목록만 켜 둬도 토큰이 끝나기 전에 갱신하고 새 토큰을 소켓에 넣는다 — 되풀이해서', async () => {
  const LIFE = 10 * 60_000;
  const h = expiring(LIFE);
  await tick();
  h.channels[0].status('subscribed');
  await h.clock.advance(LIFE - LIVE_REFRESH_AHEAD_MS - 1);
  assert.deepEqual(h.state.fresh, []);
  await h.clock.advance(1);
  assert.equal(h.state.fresh.length, 1);
  assert.deepEqual(h.log, ['auth:a', `open:${LIVE.topic}`, 'auth:a1']);
  await h.clock.advance(LIFE);
  assert.equal(h.log.filter((line) => line.startsWith('auth:')).pop(), 'auth:a2');
  // 채널은 그대로다(새로 열지 않았다).
  assert.equal(h.channels.length, 1);
});

test('갱신이 연결 문제면 30초 뒤 다시 해 본다 · 거절이면 멈춘다', async () => {
  const LIFE = 10 * 60_000;
  const h = expiring(LIFE);
  await tick();
  h.channels[0].status('subscribed');
  h.state.outcome = 'network';
  await h.clock.advance(LIFE - LIVE_REFRESH_AHEAD_MS);
  assert.equal(h.state.fresh.length, 1);
  await h.clock.advance(LIVE_REFRESH_RETRY_MS);
  assert.equal(h.state.fresh.length, 2);
  h.state.outcome = 'rejected';
  await h.clock.advance(LIVE_REFRESH_RETRY_MS);
  assert.equal(h.state.fresh.length, 3);
  await h.clock.advance(LIFE);
  assert.equal(h.state.fresh.length, 3);
});

test('끊기면 갱신을 확인한 뒤 새로 붙고 따라잡는다 — 안 되면 간격을 늘려 간다(1 · 2 · 4초 … 최대 30초)', async () => {
  const h = expiring(60 * 60_000);
  await tick();
  h.channels[0].status('subscribed');
  assert.equal(h.catchUps(), 1);
  h.channels[0].status('down');
  h.channels[0].status('down'); // 같은 끊김을 여러 번 알려도 한 번만 잡는다.
  assert.equal(h.clock.pending(), 2); // 갱신 타이머 + 다시 붙기 타이머
  await h.clock.advance(999);
  assert.equal(h.channels.length, 1);
  await h.clock.advance(1);
  assert.equal(h.state.fresh.length, 1);
  assert.equal(h.channels[0].closed, true);
  assert.equal(h.channels.length, 2);
  // 새 채널도 못 붙었다 → 2초, 그다음 4초.
  h.channels[1].status('down');
  await h.clock.advance(1_999);
  assert.equal(h.channels.length, 2);
  await h.clock.advance(1);
  assert.equal(h.channels.length, 3);
  h.channels[2].status('down');
  await h.clock.advance(4_000);
  assert.equal(h.channels.length, 4);
  // 옛 채널이 늦게 알린 상태는 무시한다.
  h.channels[0].status('subscribed');
  assert.equal(h.catchUps(), 1);
  h.channels[3].status('subscribed');
  assert.equal(h.catchUps(), 2);
  // 붙었으니 간격은 처음으로 돌아간다.
  h.channels[3].status('down');
  await h.clock.advance(1_000);
  assert.equal(h.channels.length, 5);
});

test('다시 붙기 간격은 30초를 넘지 않는다 · 갱신이 연결 문제면 채널을 열지 않고 기다린다', async () => {
  const h = expiring(60 * 60_000);
  await tick();
  h.channels[0].status('subscribed');
  h.state.outcome = 'network';
  h.channels[0].status('down');
  await h.clock.advance(1_000 + 2_000 + 4_000 + 8_000 + 16_000);
  assert.equal(h.state.fresh.length, 5);
  assert.equal(h.channels.length, 1);
  await h.clock.advance(LIVE_RETRY_MAX_MS - 1);
  assert.equal(h.state.fresh.length, 5);
  await h.clock.advance(1);
  assert.equal(h.state.fresh.length, 6);
  h.state.outcome = 'ok';
  await h.clock.advance(LIVE_RETRY_MAX_MS);
  assert.equal(h.channels.length, 2);
});

test('소켓이 스스로 다시 붙었으면 채널을 새로 열지 않는다', async () => {
  const h = expiring(60 * 60_000);
  await tick();
  h.channels[0].status('subscribed');
  h.channels[0].status('down');
  h.channels[0].status('subscribed');
  await h.clock.advance(5_000);
  assert.equal(h.channels.length, 1);
  assert.equal(h.catchUps(), 2);
});

test('앱이 뒤에 있는 동안은 갱신도 다시 붙기도 돌지 않는다 — 돌아오면 바로 확인한다', async () => {
  const LIFE = 10 * 60_000;
  const h = expiring(LIFE);
  await tick();
  h.channels[0].status('subscribed');
  h.manager.paused();
  assert.equal(h.clock.pending(), 0);
  h.channels[0].status('down');
  await h.clock.advance(LIFE * 2);
  assert.deepEqual(h.state.fresh, []);
  assert.equal(h.channels.length, 1);
  h.manager.resumed();
  await tick();
  await tick();
  // 끊겨 있었다 — 토큰을 갱신하고(끝나 있었다) 새로 붙는다.
  assert.equal(h.state.fresh.length, 1);
  assert.equal(h.channels.length, 2);
  assert.ok(h.log.includes('auth:a1'));
  h.channels[1].status('subscribed');
  assert.equal(h.catchUps(), 2);
});

test('뒤에 있다 돌아왔는데 붙어 있으면 토큰만 확인한다', async () => {
  const LIFE = 10 * 60_000;
  const h = expiring(LIFE);
  await tick();
  h.channels[0].status('subscribed');
  h.manager.paused();
  await h.clock.advance(LIFE);
  h.manager.resumed();
  await h.clock.advance(1_000);
  assert.equal(h.state.fresh.length, 1);
  assert.equal(h.channels.length, 1);
  assert.equal(h.log[h.log.length - 1], 'auth:a1');
});

test('끊은 뒤에는 갱신 · 다시 붙기 타이머가 남지 않는다', async () => {
  const h = expiring(10 * 60_000);
  await tick();
  h.channels[0].status('subscribed');
  h.channels[0].status('down');
  h.manager.stop();
  assert.equal(h.clock.pending(), 0);
  await h.clock.advance(60 * 60_000);
  assert.deepEqual(h.state.fresh, []);
  assert.equal(h.channels.length, 1);
});

test('갱신에 성공했는데도 끝나는 때가 여전히 창 안이면(기기 시계가 앞섬 · 짧은 수명) 1초마다 되풀이하지 않는다 — 다음 확인은 60초 뒤', async () => {
  const { client, channels } = fakeClient();
  const clock = clockOf();
  const fresh: number[] = [];
  const start = clock.now();
  const manager = managerOf(
    client,
    { expiresAt: () => clock.now() / 1000 - 600, ensureFresh: async () => (fresh.push(clock.now() - start), 'ok') },
    clock,
  );
  manager.start(LIVE, { onSignal: () => undefined, onCatchUp: () => undefined });
  await tick();
  channels[0].status('subscribed');
  // 진짜로 끝난 토큰은 바로(1초 안에) 갱신한다.
  await clock.advance(1_000);
  assert.deepEqual(fresh, [1_000]);
  await clock.advance(5 * 60_000);
  assert.deepEqual(fresh, [1_000, 61_000, 121_000, 181_000, 241_000, 301_000]);
  manager.stop();
});
