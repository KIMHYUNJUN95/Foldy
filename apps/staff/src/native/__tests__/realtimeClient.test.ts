// 실시간 소켓 감싸개 — supabase-js 가 구독할 때마다 「토큰 주는 함수」로 토큰을 다시 묻는다.
// 그 함수를 주지 않으면 공개 키로 바꿔 끼워 서버가 비공개 채널을 닫는다(회사를 바꾼 뒤 실시간이 조용히 끊기던 원인).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { AppConfig } from '../../core/config';
import { createRealtimeHub } from '../realtimeClient';

const config = { supabaseUrl: 'http://localhost:54321', supabaseKey: 'public-key' } as AppConfig;

function fake() {
  const calls: { setAuth: unknown[][]; removed: number; options: Record<string, unknown> | null } = { setAuth: [], removed: 0, options: null };
  const heard: { type: string; filter: Record<string, unknown>; fire: (payload: unknown) => void }[] = [];
  const names: string[] = [];
  const channel = {
    on: (type: string, filter: Record<string, unknown>, fire: (payload: unknown) => void) => (heard.push({ type, filter, fire }), channel),
    subscribe: () => channel,
  };
  const make = (_url: string, _key: string, options: Record<string, unknown>) => {
    calls.options = options;
    return {
      realtime: { setAuth: async (...args: unknown[]) => void calls.setAuth.push(args) },
      channel: (name: string) => (names.push(name), channel),
      removeChannel: async () => void (calls.removed += 1),
    };
  };
  return { calls, heard, names, make: make as never };
}

test('토큰은 supabase-js 가 물을 때마다 내 접근 토큰으로 답한다(공개 키로 바뀌지 않게)', async () => {
  const { calls, make } = fake();
  const client = createRealtimeHub(config, make).lane();
  await client.setAuth('token-1');
  const ask = calls.options?.accessToken as () => Promise<string | null>;
  assert.equal(typeof ask, 'function');
  assert.equal(await ask(), 'token-1');
  await client.setAuth('token-2');
  assert.equal(await ask(), 'token-2');
  // 소켓에는 값을 직접 넣지 않고 「다시 물어라」만 한다 — 물음의 답이 하나뿐이어야 엇갈리지 않는다.
  assert.deepEqual(calls.setAuth, [[], []]);
});

test('끊을 때(forget) 토큰을 메모리에서 지운다 — 채널을 열기 전이어도 · 채널만 새로 열 때는 그대로', async () => {
  const { calls, make } = fake();
  const client = createRealtimeHub(config, make).lane();
  await client.setAuth('token-1');
  const opened = client.open('guest-messages:org', 'changed', () => {}, () => {});
  opened.close();
  const ask = calls.options?.accessToken as () => Promise<string | null>;
  // 다시 붙으려고 채널만 닫은 것 — 토큰은 그대로다.
  assert.equal(await ask(), 'token-1');
  assert.equal(calls.removed, 1);
  client.forget();
  assert.equal(await ask(), null);
  await client.setAuth('token-2');
  client.forget();
  assert.equal(await ask(), null);
});

test('메시지와 홈이 소켓을 같이 쓴다 — 한쪽이 끝나도 토큰은 남고, 둘 다 끝나야 지워진다', async () => {
  const { calls, make } = fake();
  const hub = createRealtimeHub(config, make);
  const [messages, home, never] = [hub.lane(), hub.lane(), hub.lane()];
  await messages.setAuth('token-1');
  await home.setAuth('token-1');
  const ask = calls.options?.accessToken as () => Promise<string | null>;
  messages.forget();
  never.forget();
  assert.equal(await ask(), 'token-1');
  // 남은 쪽이 새 토큰을 넣고, 끝난 쪽이 다시 붙어도 하나의 토큰이다.
  await home.setAuth('token-2');
  await messages.setAuth('token-2');
  home.forget();
  assert.equal(await ask(), 'token-2');
  messages.forget();
  messages.forget();
  assert.equal(await ask(), null);
});

test('표 변경 — 표마다 거르기를 달고, 행 내용은 넘기지 않으며, 열 때마다 이름이 다르다', async () => {
  const { heard, names, make } = fake();
  const lane = createRealtimeHub(config, make).lane();
  const got: unknown[][] = [];
  const tables = [{ table: 'orders', filter: 'organization_id=eq.o1' }, { table: 'lost_items', filter: 'organization_id=eq.o1' }];
  lane.openTables(tables, (...args: unknown[]) => void got.push(args), () => {}).close();
  lane.openTables(tables, () => {}, () => {});
  assert.deepEqual(heard.slice(0, 2).map(({ type, filter }) => [type, filter]), tables.map((row) => ['postgres_changes', { event: '*', schema: 'public', ...row }]));
  heard[0].fire({ new: { guest: 'x' } });
  assert.deepEqual(got, [[]]);
  assert.notEqual(names[0], names[1]);
});

// 같은 주제는 supabase-js 가 이미 있는 채널을 돌려준다(RealtimeClient.channel) — 허브가 주제마다 채널 하나를 두고 쓰는 곳을 센다.
function shared() {
  type Chan = { id: number; topic: string; binds: ((message: unknown) => void)[]; status: ((status: string) => void) | null; subscribes: number };
  const live: Chan[] = [];
  const made: Chan[] = [];
  const removed: number[] = [];
  const make = () => ({
    realtime: { setAuth: async () => {} },
    channel(topic: string) {
      const exists = live.find((item) => item.topic === topic);
      if (exists) return wrap(exists);
      const chan: Chan = { id: made.length, topic, binds: [], status: null, subscribes: 0 };
      live.push(chan);
      made.push(chan);
      return wrap(chan);
    },
    removeChannel: (handle: { chan: Chan }) => {
      removed.push(handle.chan.id);
      const at = live.indexOf(handle.chan);
      if (at >= 0) live.splice(at, 1);
      // 실제 realtime-js 는 채널을 없애는 자리에서 바로 CLOSED 를 낸다.
      handle.chan.status?.('CLOSED');
      return Promise.resolve();
    },
  });
  const handles = new Map<Chan, unknown>();
  function wrap(chan: Chan) {
    let handle = handles.get(chan) as { chan: Chan; on: unknown; subscribe: unknown } | undefined;
    if (!handle) {
      handle = {
        chan,
        on: (_type: string, _filter: unknown, fire: (message: unknown) => void) => (chan.binds.push(fire), handle),
        subscribe: (onStatus: (status: string) => void) => {
          chan.subscribes += 1;
          chan.status = onStatus;
          return handle;
        },
      };
      handles.set(chan, handle);
    }
    return handle;
  }
  const say = (chan: Chan, event: string, payload: unknown) => chan.binds.forEach((fire) => fire({ type: 'broadcast', event, payload }));
  return { make: make as never, live, made, removed, say };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('같은 주제를 둘이 쓴다 — 한쪽이 열고 닫아도 다른 쪽 채널이 남고, 마지막이 나가야 닫힌다', async () => {
  const { make, made, removed, say } = shared();
  const hub = createRealtimeHub(config, make);
  const [home, cleaning] = [hub.lane(), hub.lane()];
  const got: string[] = [];
  const homeOpen = home.open('beds24-live:o1', 'changed', () => got.push('home'), () => {});
  made[0].status?.('SUBSCRIBED');
  const cleaningOpen = cleaning.open('beds24-live:o1', 'changed', () => got.push('cleaning'), () => {});
  assert.equal(made.length, 1);
  assert.equal(made[0].subscribes, 1);
  cleaningOpen.close();
  cleaningOpen.close();
  assert.deepEqual(removed, []);
  say(made[0], 'changed', { kind: 'x' });
  assert.deepEqual(got, ['home']);
  homeOpen.close();
  assert.deepEqual(removed, [0]);
  await tick();
});

test('늦게 들어온 쪽도 「붙음」을 받고, 신호는 제 이벤트만 모두에게 간다', async () => {
  const { make, made, say } = shared();
  const hub = createRealtimeHub(config, make);
  const seen: string[] = [];
  hub.lane().open('beds24-live:o1', 'changed', (payload) => seen.push(`home:${JSON.stringify(payload)}`), (status) => seen.push(`home:${status}`));
  made[0].status?.('SUBSCRIBED');
  hub.lane().open('beds24-live:o1', 'changed', (payload) => seen.push(`cleaning:${JSON.stringify(payload)}`), (status) => seen.push(`cleaning:${status}`));
  hub.lane().open('beds24-live:o1', 'other', () => seen.push('other'), () => {});
  await tick();
  assert.deepEqual(seen, ['home:subscribed', 'cleaning:subscribed']);
  say(made[0], 'changed', { kind: 'cleaning_assign' });
  assert.deepEqual(seen.slice(2), ['home:{"kind":"cleaning_assign"}', 'cleaning:{"kind":"cleaning_assign"}']);
});

test('끊김은 모두에게 알리고, 한쪽이 다시 붙어도 다른 쪽이 끊기지 않고 새 채널의 신호를 받는다', async () => {
  const { make, made, removed, say } = shared();
  const hub = createRealtimeHub(config, make);
  const seen: string[] = [];
  const [home, cleaning] = [hub.lane(), hub.lane()];
  let homeOpen = home.open('beds24-live:o1', 'changed', () => seen.push('home:signal'), (status) => seen.push(`home:${status}`));
  cleaning.open('beds24-live:o1', 'changed', () => seen.push('cleaning:signal'), (status) => seen.push(`cleaning:${status}`));
  made[0].status?.('SUBSCRIBED');
  made[0].status?.('CHANNEL_ERROR');
  assert.deepEqual(seen, ['home:subscribed', 'cleaning:subscribed', 'home:down', 'cleaning:down']);
  // 홈이 간격을 두고 다시 붙는다(닫고 다시 연다) — 끊긴 채널은 새것으로 바뀌고 청소는 그대로 남는다.
  homeOpen.close();
  homeOpen = home.open('beds24-live:o1', 'changed', () => seen.push('home:signal'), (status) => seen.push(`home:${status}`));
  assert.deepEqual(removed, [0]);
  assert.equal(made.length, 2);
  // 옛 채널이 닫히며 내는 상태(없애는 자리에서 바로 · 늦게)와 늦은 신호는 아무에게도 가지 않는다.
  assert.deepEqual(seen.slice(4), []);
  made[0].status?.('CLOSED');
  say(made[0], 'changed', {});
  assert.deepEqual(seen.slice(4), []);
  made[1].status?.('SUBSCRIBED');
  say(made[1], 'changed', {});
  await tick();
  // 다시 들어온 홈은 줄의 뒤에 선다.
  assert.deepEqual(seen.slice(4), ['cleaning:subscribed', 'home:subscribed', 'cleaning:signal', 'home:signal']);
  homeOpen.close();
  assert.deepEqual(removed, [0]);
});

test('늦게 들어온 쪽이 바로 나가면 「붙음」을 보내지 않는다', async () => {
  const { make, made, removed } = shared();
  const hub = createRealtimeHub(config, make);
  const seen: string[] = [];
  hub.lane().open('beds24-live:o1', 'changed', () => {}, () => {});
  made[0].status?.('SUBSCRIBED');
  hub.lane().open('beds24-live:o1', 'changed', () => {}, (status) => seen.push(status)).close();
  await tick();
  assert.deepEqual(seen, []);
  assert.deepEqual(removed, []);
});
