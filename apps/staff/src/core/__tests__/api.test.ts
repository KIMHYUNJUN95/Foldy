import assert from 'node:assert/strict';
import test from 'node:test';

import { createApi, type ApiDeps } from '../api.ts';
import type { RefreshOutcome } from '../refresh.ts';

type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | 'throw';

function harness(replies: Reply[], options: { token?: string | null; refresh?: RefreshOutcome; nextToken?: string | null } = {}) {
  let token = options.token === undefined ? 'jwt-1' : options.token;
  const seen: { url: string; method: string; headers: Record<string, string>; body?: string }[] = [];
  const refreshed: string[] = [];
  const deps: ApiDeps = {
    origin: 'https://app.example.com',
    clientHeader: 'ios/0.1.0',
    fetch: async (url, init) => {
      seen.push({ url, method: init.method, headers: init.headers, body: init.body });
      const reply = replies.shift();
      if (!reply || reply === 'throw') throw new Error('Network request failed');
      return {
        status: reply.status,
        headers: { get: (name: string) => reply.headers?.[name.toLowerCase()] ?? null },
        json: async () => {
          if (reply.body === undefined) throw new Error('not json');
          return reply.body;
        },
      };
    },
    accessToken: async () => token,
    refresh: async (used) => {
      refreshed.push(used);
      const outcome = options.refresh ?? 'ok';
      if (outcome === 'ok') token = options.nextToken === undefined ? 'jwt-2' : options.nextToken;
      return outcome;
    },
  };
  return { call: createApi(deps), seen, refreshed };
}

const UNAUTHORIZED: Reply = { status: 401, body: { ok: false, errorKey: 'unauthorized' } };

test('Bearer 와 클라이언트 헤더를 싣고 성공 몸통을 준다', async () => {
  const h = harness([{ status: 200, body: { ok: true, value: 1 } }]);
  assert.deepEqual(await h.call({ method: 'GET', path: 'me' }), { kind: 'ok', data: { ok: true, value: 1 } });
  assert.equal(h.seen[0].url, 'https://app.example.com/api/app/v1/me');
  assert.equal(h.seen[0].headers.authorization, 'Bearer jwt-1');
  assert.equal(h.seen[0].headers['x-foldy-client'], 'ios/0.1.0');
});

test('401 unauthorized 일 때만 한 번 갱신하고 다시 부른다', async () => {
  const h = harness([UNAUTHORIZED, { status: 200, body: { ok: true } }]);
  assert.equal((await h.call({ method: 'GET', path: 'me' })).kind, 'ok');
  assert.deepEqual(h.refreshed, ['jwt-1']);
  assert.equal(h.seen[1].headers.authorization, 'Bearer jwt-2');
});

test('다시 불러도 401 이면 더 갱신하지 않는다', async () => {
  const h = harness([UNAUTHORIZED, UNAUTHORIZED, { status: 200, body: { ok: true } }]);
  assert.deepEqual(await h.call({ method: 'GET', path: 'me' }), { kind: 'error', errorKey: 'unauthorized', retryAfterSeconds: null });
  assert.equal(h.refreshed.length, 1);
  assert.equal(h.seen.length, 2);
});

test('다른 401(invalid) · 403 은 갱신하지 않는다', async () => {
  const invalid = harness([{ status: 401, body: { ok: false, errorKey: 'invalid' } }]);
  assert.deepEqual(await invalid.call({ method: 'POST', path: 'organization', body: {} }), { kind: 'error', errorKey: 'invalid', retryAfterSeconds: null });
  assert.deepEqual(invalid.refreshed, []);
  const suspended = harness([{ status: 403, body: { ok: false, errorKey: 'suspended' } }]);
  assert.equal((await suspended.call({ method: 'GET', path: 'me' })).kind, 'error');
  assert.deepEqual(suspended.refreshed, []);
});

test('갱신이 거절되면 unauthorized, 연결 실패면 network(로그아웃하지 않게)', async () => {
  const rejected = harness([UNAUTHORIZED], { refresh: 'rejected' });
  assert.deepEqual(await rejected.call({ method: 'GET', path: 'me' }), { kind: 'error', errorKey: 'unauthorized', retryAfterSeconds: null });
  const offline = harness([UNAUTHORIZED], { refresh: 'network' });
  assert.deepEqual(await offline.call({ method: 'GET', path: 'me' }), { kind: 'network' });
});

test('로그인은 토큰 없이 부르고, 401 이어도 갱신하지 않는다', async () => {
  const h = harness([UNAUTHORIZED], { token: null });
  const result = await h.call({ method: 'POST', path: 'auth/login', body: { email: 'a@b.c', password: 'x' }, anonymous: true });
  assert.equal(result.kind, 'error');
  assert.equal(h.seen[0].headers.authorization, undefined);
  assert.equal(h.seen[0].headers['content-type'], 'application/json');
  assert.deepEqual(h.refreshed, []);
});

test('토큰이 없으면 부르지 않고 unauthorized', async () => {
  const h = harness([], { token: null });
  assert.deepEqual(await h.call({ method: 'GET', path: 'me' }), { kind: 'error', errorKey: 'unauthorized', retryAfterSeconds: null });
  assert.equal(h.seen.length, 0);
});

test('503 — 계약 오류 키가 없으면 점검, unavailable 이면 잠시 뒤 다시', async () => {
  const pause = harness([{ status: 503, body: { error: 'service_paused' }, headers: { 'retry-after': '120' } }]);
  assert.deepEqual(await pause.call({ method: 'GET', path: 'me' }), { kind: 'maintenance' });
  const html = harness([{ status: 503 }]);
  assert.deepEqual(await html.call({ method: 'GET', path: 'me' }), { kind: 'maintenance' });
  const auth = harness([{ status: 503, body: { ok: false, errorKey: 'unavailable' } }]);
  assert.deepEqual(await auth.call({ method: 'GET', path: 'me' }), { kind: 'error', errorKey: 'unavailable', retryAfterSeconds: null });
});

test('남은 시간 — 몸통이 먼저, 없으면 Retry-After', async () => {
  const body = harness([{ status: 429, body: { ok: false, errorKey: 'ip_limited', retryAfterSeconds: 90.2 }, headers: { 'retry-after': '5' } }]);
  assert.deepEqual(await body.call({ method: 'POST', path: 'auth/login', anonymous: true }), { kind: 'error', errorKey: 'ip_limited', retryAfterSeconds: 91 });
  const header = harness([{ status: 429, body: { ok: false, errorKey: 'rate_limited' }, headers: { 'retry-after': '30' } }]);
  assert.deepEqual(await header.call({ method: 'GET', path: 'me' }), { kind: 'error', errorKey: 'rate_limited', retryAfterSeconds: 30 });
});

test('연결 실패 · 읽지 못한 응답 · 모르는 오류 키 · 취소', async () => {
  assert.deepEqual(await harness(['throw']).call({ method: 'GET', path: 'me' }), { kind: 'network' });
  assert.deepEqual(await harness([{ status: 500 }]).call({ method: 'GET', path: 'me' }), { kind: 'network' });
  assert.deepEqual(await harness([{ status: 400, body: { ok: false, errorKey: 'made_up' } }]).call({ method: 'GET', path: 'me' }), { kind: 'network' });
  assert.deepEqual(await harness([{ status: 200, body: { ok: false } }]).call({ method: 'GET', path: 'me' }), { kind: 'network' });
  const controller = new AbortController();
  controller.abort();
  assert.deepEqual(await harness(['throw']).call({ method: 'GET', path: 'me', signal: controller.signal }), { kind: 'aborted' });
});

test('제한 시간이 지나면 연결 실패 — 답이 시작된 뒤 몸통이 멈춰도', async () => {
  const deps = (fetch: ApiDeps['fetch']): ApiDeps => ({
    origin: 'https://app.example.com', clientHeader: 'ios/0.1.0', timeoutMs: 20, fetch,
    accessToken: async () => 'jwt-1', refresh: async () => 'ok',
  });
  const never = new Promise<never>(() => {});
  assert.deepEqual(await createApi(deps(() => never))({ method: 'GET', path: 'me' }), { kind: 'network' });
  const slowBody = createApi(deps(async () => ({ status: 200, headers: { get: () => null }, json: () => never })));
  assert.deepEqual(await slowBody({ method: 'GET', path: 'me' }), { kind: 'network' });
  let signal: AbortSignal | undefined;
  await createApi(deps((_url, init) => ((signal = init.signal), never)))({ method: 'GET', path: 'me' });
  assert.equal(signal?.aborted, true);
});

test('토큰을 읽다 실패해도 던지지 않고 연결 실패로 — 로그아웃이 아니다', async () => {
  const call = createApi({
    origin: 'https://app.example.com', clientHeader: 'ios/0.1.0', fetch: async () => { throw new Error('unused'); },
    accessToken: async () => { throw new Error('keychain'); }, refresh: async () => 'ok',
  });
  assert.deepEqual(await call({ method: 'GET', path: 'me' }), { kind: 'network' });
});

test('사람이 바뀐 뒤의 갱신(stale)은 취소로 — 새 사람의 토큰으로 다시 부르지 않는다', async () => {
  const h = harness([UNAUTHORIZED, { status: 200, body: { ok: true } }], { refresh: 'stale' });
  assert.deepEqual(await h.call({ method: 'GET', path: 'me' }), { kind: 'aborted' });
  assert.equal(h.seen.length, 1);
});

test('정해 준 토큰으로 부르면 그 토큰만 쓰고 갱신하지 않는다', async () => {
  const h = harness([UNAUTHORIZED]);
  assert.equal((await h.call({ method: 'POST', path: 'auth/logout', token: 'old-jwt' })).kind, 'error');
  assert.equal(h.seen[0].headers.authorization, 'Bearer old-jwt');
  assert.deepEqual(h.refreshed, []);
});

test('PUT 요청도 몸통과 함께 보낸다', async () => {
  const h = harness([{ status: 200, body: { ok: true } }]);
  assert.equal((await h.call({ method: 'PUT', path: 'guest-messages/conversations/x/state', body: { action: 'done' } })).kind, 'ok');
  assert.equal(h.seen[0].method, 'PUT');
  assert.equal(h.seen[0].body, '{"action":"done"}');
});

test('오류의 까닭(reason)을 그대로 넘긴다 — 글이 아니면 없는 것으로', async () => {
  const h = harness([
    { status: 409, body: { ok: false, errorKey: 'conflict', reason: 'stale' } },
    { status: 409, body: { ok: false, errorKey: 'conflict', reason: 7 } },
    { status: 409, body: { ok: false, errorKey: 'conflict' } },
  ]);
  const request = { method: 'POST', path: 'guest-messages/conversations/x/replies', body: {} } as const;
  assert.deepEqual(await h.call(request), { kind: 'error', errorKey: 'conflict', retryAfterSeconds: null, reason: 'stale' });
  assert.deepEqual(await h.call(request), { kind: 'error', errorKey: 'conflict', retryAfterSeconds: null });
  assert.deepEqual(await h.call(request), { kind: 'error', errorKey: 'conflict', retryAfterSeconds: null });
});
