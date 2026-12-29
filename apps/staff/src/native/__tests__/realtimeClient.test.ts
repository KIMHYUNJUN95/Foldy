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
