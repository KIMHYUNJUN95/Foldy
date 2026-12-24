// 실시간 소켓 감싸개 — supabase-js 가 구독할 때마다 「토큰 주는 함수」로 토큰을 다시 묻는다.
// 그 함수를 주지 않으면 공개 키로 바꿔 끼워 서버가 비공개 채널을 닫는다(회사를 바꾼 뒤 실시간이 조용히 끊기던 원인).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { AppConfig } from '../../core/config';
import { createRealtimeClient } from '../realtimeClient';

const config = { supabaseUrl: 'http://localhost:54321', supabaseKey: 'public-key' } as AppConfig;

function fake() {
  const calls: { setAuth: unknown[][]; removed: number; options: Record<string, unknown> | null } = { setAuth: [], removed: 0, options: null };
  const channel = {
    on: () => channel,
    subscribe: () => channel,
  };
  const make = (_url: string, _key: string, options: Record<string, unknown>) => {
    calls.options = options;
    return {
      realtime: { setAuth: async (...args: unknown[]) => void calls.setAuth.push(args) },
      channel: () => channel,
      removeChannel: async () => void (calls.removed += 1),
    };
  };
  return { calls, make: make as never };
}

test('토큰은 supabase-js 가 물을 때마다 내 접근 토큰으로 답한다(공개 키로 바뀌지 않게)', async () => {
  const { calls, make } = fake();
  const client = createRealtimeClient(config, make);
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
  const client = createRealtimeClient(config, make);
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
