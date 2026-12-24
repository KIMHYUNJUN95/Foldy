import assert from 'node:assert/strict';
import test from 'node:test';

import type { ApiRequest, ApiResult } from '../api.ts';
import { createSessionController, type SessionState } from '../session.ts';
import { createVault } from '../vault.ts';
import { deferred, jwt, memoryStorage, meOf, tick, tokens } from './helpers.ts';

const ORIGIN = 'https://app.example.com';
type Handler = (request: ApiRequest) => Promise<ApiResult<unknown>> | ApiResult<unknown>;

const OK = { kind: 'ok', data: { ok: true } } as const;
const NETWORK = { kind: 'network' } as const;
const loginOf = (user: string) => ({
  kind: 'ok' as const,
  data: { ok: true, status: 'ready', app: tokens(user, 'app'), web: tokens(user, 'web'), webPath: '/mobile' },
});
const meOk = (user: string, org: string) => ({ kind: 'ok' as const, data: meOf(user, org) });

const LIMITS = { wipeMs: 15, closeMs: 40, webCloseMs: 20 };
const never = () => new Promise<never>(() => undefined);

function harness(memory = memoryStorage()) {
  const log: string[] = [];
  const handlers: Record<string, Handler> = { 'auth/login': () => loginOf('a'), me: () => meOk('a', 'org1'), 'auth/logout': () => OK };
  const vault = createVault(memory.storage);
  const wipe = {
    everything: async (): Promise<void> => void log.push('wipe-all'),
    storage: async (): Promise<void> => void log.push('wipe-storage'),
  };
  const states: SessionState[] = [];
  const leaves: string[] = [];
  const controller = createSessionController({
    onLeave: () => leaves.push(`${controller.state().phase.kind}:${vault.record() ? 'tokens' : 'none'}:${log.join(',')}`),
    origin: ORIGIN,
    vault,
    wipe: { everything: () => wipe.everything(), storage: () => wipe.storage() },
    api: (async (request: ApiRequest) => {
      log.push(request.path);
      return handlers[request.path](request);
    }) as never,
    ensureWebFresh: async () => 'ok',
    now: () => 0,
    limits: LIMITS,
    onLanguage: () => undefined,
    onChange: (state) => states.push(state),
  });
  const enter = () => {
    controller.webEvent({ type: 'loaded', url: `${ORIGIN}/auth/app-session` });
    controller.webEvent({ type: 'loaded', url: `${ORIGIN}/mobile` });
  };
  return { controller, handlers, log, memory, vault, wipe, states, leaves, enter, phase: () => controller.state().phase };
}

async function signedIn(memory = memoryStorage()) {
  const h = harness(memory);
  await h.controller.boot();
  await h.controller.signIn('a@example.test', 'pw', null);
  h.enter();
  await tick();
  h.log.length = 0;
  return h;
}

test('로그인 — 앞 사람의 웹 저장소를 지운 뒤에만 새 세션을 저장한다', async () => {
  const h = harness();
  await h.controller.boot();
  h.wipe.everything = async () => {
    h.log.push('wipe-all');
    assert.equal(h.memory.state.value, null);
  };
  assert.equal((await h.controller.signIn('a', 'pw', null)).kind, 'signed-in');
  assert.deepEqual(h.log, ['auth/login', 'wipe-all', 'me']);
  assert.equal(h.phase().kind, 'ready');
  assert.equal(h.vault.record()?.userId, 'a');
});

test('웹 저장소를 지우지 못하면 들어가지 않고 새 세션도 서버에서 닫는다', async () => {
  const h = harness();
  await h.controller.boot();
  h.wipe.everything = async () => {
    throw new Error('wipe');
  };
  const closed: unknown[] = [];
  h.handlers['auth/logout'] = (request) => (closed.push([request.token, request.body]), OK);
  assert.deepEqual(await h.controller.signIn('a', 'pw', null), { kind: 'message', message: { key: 'storage' } });
  assert.equal(h.vault.record(), null);
  assert.deepEqual(closed, [[tokens('a', 'app').accessToken, { webAccessToken: tokens('a', 'web').accessToken }]]);
});

test('저장 실패 — 들어가지 않고 알려 준다', async () => {
  const h = harness();
  await h.controller.boot();
  h.memory.state.fail.add('set');
  assert.deepEqual(await h.controller.signIn('a', 'pw', null), { kind: 'message', message: { key: 'storage' } });
  assert.equal(h.phase().kind, 'signed-out');
});

test('로그인 도중 꺼짐 — 넘기기 전이었으면 다시 넘기고, 들어간 뒤면 바로 연다', async () => {
  const memory = memoryStorage();
  const h = harness(memory);
  await h.controller.boot();
  await h.controller.signIn('a', 'pw', null);
  const second = harness(memory);
  await second.controller.boot();
  assert.equal(second.controller.state().webStage, 'checking');
  assert.equal((await second.controller.prepareHandoff()).kind, 'ok');
  second.enter();
  await tick();
  const third = harness(memory);
  await third.controller.boot();
  assert.equal(third.controller.state().webStage, 'entered');
});

test('다시 켰을 때 저장 내용이 어긋나 있으면 지우고 다시 로그인', async () => {
  const h = harness(memoryStorage(JSON.stringify({ v: 1, userId: 'a', orgId: null, app: tokens('a') })));
  await h.controller.boot();
  assert.deepEqual(h.phase(), { kind: 'signed-out', ended: true });
  assert.ok(h.log.includes('wipe-all'));
  assert.equal(h.memory.state.value, null);
});

test('저장소를 못 읽으면 로딩에 멈추지 않는다 — 다시 시도하면 이어진다', async () => {
  const memory = memoryStorage();
  await (await signedInMemory(memory));
  memory.state.fail.add('get');
  const h = harness(memory);
  await h.controller.boot();
  assert.equal(h.phase().kind, 'storage-error');
  memory.state.fail.clear();
  await h.controller.reload();
  assert.equal(h.phase().kind, 'ready');
});

async function signedInMemory(memory: ReturnType<typeof memoryStorage>) {
  await signedIn(memory);
}

test('로그아웃 순서 — 웹 → 앱 세션 → 기기 토큰 → 웹 쿠키 · 캐시', async () => {
  const h = await signedIn();
  await h.controller.logout(async () => void h.log.push('web'));
  assert.deepEqual(h.log, ['web', 'auth/logout', 'wipe-all']);
  assert.deepEqual(h.phase(), { kind: 'signed-out', ended: false });
  assert.equal(h.memory.state.value, null);
});

test('오프라인 · 웹 화면 없는 로그아웃도 기기 것은 모두 지운다', async () => {
  const h = await signedIn();
  h.handlers['auth/logout'] = () => NETWORK;
  await h.controller.logout();
  assert.ok(h.log.includes('wipe-all'));
  assert.equal(h.memory.state.value, null);
  h.handlers['auth/login'] = () => loginOf('b');
  h.handlers.me = () => meOk('b', 'org1');
  h.log.length = 0;
  await h.controller.signIn('b', 'pw', null);
  assert.deepEqual(h.log, ['auth/login', 'wipe-all', 'me']);
  assert.equal(h.vault.record()?.userId, 'b');
});

test('웹 로그아웃이 던지거나 두 번 눌러도 한 번만 닫고 끝난다', async () => {
  const h = await signedIn();
  await Promise.all([
    h.controller.logout(async () => {
      throw new Error('403');
    }),
    h.controller.logout(),
  ]);
  assert.equal(h.log.filter((x) => x === 'auth/logout').length, 1);
  assert.equal(h.phase().kind, 'signed-out');
});

test('넘기기 전 로그아웃 — 아직 안 쓴 웹 토큰도 서버에서 닫는다', async () => {
  const h = harness();
  await h.controller.boot();
  await h.controller.signIn('a', 'pw', null);
  let body: unknown;
  h.handlers['auth/logout'] = (request) => ((body = request.body), OK);
  await h.controller.logout();
  assert.deepEqual(body, { webAccessToken: jwt('a', 'web') });
});

test('늦게 온 /me — 로그아웃한 뒤에는 화면을 되살리지 않는다', async () => {
  const h = await signedIn();
  const late = deferred<ApiResult<unknown>>();
  h.handlers.me = () => late.promise;
  const loading = h.controller.refreshQuietly();
  await h.controller.logout();
  late.resolve(meOk('a', 'org1'));
  await loading;
  assert.equal(h.phase().kind, 'signed-out');
});

test('조용한 /me 에서 회사가 바뀌었으면 회사 바꾸기처럼 저장소를 비우고 화면을 새로 만든다', async () => {
  const h = await signedIn();
  const before = h.controller.state().epoch;
  h.handlers.me = () => meOk('a', 'org2');
  await h.controller.refreshQuietly();
  assert.deepEqual(h.log, ['me', 'wipe-storage']);
  assert.equal(h.controller.state().epoch, before + 1);
  const phase = h.phase();
  assert.equal(phase.kind === 'ready' && phase.me.organization.id, 'org2');
  assert.equal(h.controller.state().webStage, 'entered');
});

test('꺼져 있던 사이 회사가 바뀌었어도 옛 회사의 저장소를 비운다', async () => {
  const memory = memoryStorage();
  await signedInMemory(memory);
  const h = harness(memory);
  h.handlers.me = () => meOk('a', 'org2');
  await h.controller.boot();
  assert.deepEqual(h.log, ['me', 'wipe-storage']);
});

test('/me 가 다른 사람이라고 하면 섞지 않고 끝낸다', async () => {
  const h = await signedIn();
  h.handlers.me = () => meOk('b', 'org1');
  await h.controller.refreshQuietly();
  assert.deepEqual(h.phase(), { kind: 'signed-out', ended: true });
  assert.ok(h.log.includes('wipe-all'));
});

test('조용한 /me 의 연결 실패 · 이상한 응답은 지금 화면을 그대로 둔다', async () => {
  const h = await signedIn();
  for (const reply of [NETWORK, { kind: 'ok', data: { ok: true } } as const]) {
    h.handlers.me = () => reply;
    await h.controller.refreshQuietly();
    assert.equal(h.phase().kind, 'ready');
  }
});

test('회사 바꾸기 — 옛 화면을 내리고 저장소를 비운 뒤 새 회사를 읽는다', async () => {
  const h = await signedIn();
  h.handlers.organization = () => {
    assert.equal(h.controller.state().switching, true);
    return { kind: 'ok', data: { ok: true, organizationId: 'org2' } };
  };
  h.handlers.me = () => meOk('a', 'org2');
  assert.equal(await h.controller.switchOrganization('org2'), 'ok');
  assert.deepEqual(h.log, ['organization', 'wipe-storage', 'me']);
  assert.equal(h.controller.state().switching, false);
});

test('회사 바꾸기 응답을 잃음 — /me 로 실제 회사에 맞춘다', async () => {
  const moved = await signedIn();
  moved.handlers.organization = () => NETWORK;
  moved.handlers.me = () => meOk('a', 'org2');
  assert.equal(await moved.controller.switchOrganization('org2'), 'ok');
  assert.ok(moved.log.includes('wipe-storage'));
  const stayed = await signedIn();
  stayed.handlers.organization = () => NETWORK;
  assert.equal(await stayed.controller.switchOrganization('org2'), 'failed');
  assert.equal(stayed.phase().kind, 'ready');
  const lost = await signedIn();
  lost.handlers.organization = () => NETWORK;
  lost.handlers.me = () => NETWORK;
  assert.equal(await lost.controller.switchOrganization('org2'), 'failed');
  assert.equal(lost.phase().kind, 'unreachable');
  assert.equal(lost.controller.state().switching, false);
});

test('회사 바꾸기 거절 — 화면은 그대로', async () => {
  const h = await signedIn();
  h.handlers.organization = () => ({ kind: 'error', errorKey: 'forbidden', retryAfterSeconds: null });
  assert.equal(await h.controller.switchOrganization('org9'), 'unavailable');
  assert.equal(h.phase().kind, 'ready');
  assert.equal(h.controller.state().switching, false);
});

test('넘기기 거절 — 한 번만 끝내고 다시 로그인으로, 저절로 되풀이하지 않는다', async () => {
  const h = harness();
  await h.controller.boot();
  await h.controller.signIn('a', 'pw', null);
  h.log.length = 0;
  h.controller.webEvent({ type: 'http-error', url: `${ORIGIN}/auth/app-session`, status: 403 });
  h.controller.webEvent({ type: 'http-error', url: `${ORIGIN}/auth/app-session`, status: 403 });
  await h.controller.settled();
  assert.deepEqual(h.log, ['auth/logout', 'wipe-all']);
  assert.deepEqual(h.phase(), { kind: 'signed-out', ended: true });
});

test('넘기기가 멈추면 다시 시도 화면 — 토큰은 남아 있다', async () => {
  const h = harness();
  await h.controller.boot();
  await h.controller.signIn('a', 'pw', null);
  h.controller.webEvent({ type: 'timeout' });
  assert.equal(h.controller.state().webStage, 'unreachable');
  h.controller.retryHandoff();
  assert.equal(h.controller.state().webStage, 'checking');
  assert.equal((await h.controller.prepareHandoff()).kind, 'ok');
});

test('들어간 뒤 웹이 로그인 화면으로 가면 앱도 끝내고 기기를 지운다', async () => {
  const h = await signedIn();
  h.controller.webEvent({ type: 'loaded', url: `${ORIGIN}/auth/login` });
  await h.controller.settled();
  assert.deepEqual(h.log, ['auth/logout', 'wipe-all']);
});

test('지우기가 끝나지 않아도 로그아웃 · 다음 로그인이 멈추지 않는다 — 들이지 않고 알리고, 다시 하면 새로 지운다', async () => {
  const h = await signedIn();
  h.wipe.everything = never;
  await h.controller.logout();
  assert.deepEqual(h.phase(), { kind: 'signed-out', ended: false });
  assert.equal(h.memory.state.value, null);
  assert.deepEqual(await h.controller.signIn('a', 'pw', null), { kind: 'message', message: { key: 'storage' } });
  assert.equal(h.vault.record(), null);
  h.wipe.everything = async () => void h.log.push('wipe-again');
  assert.equal((await h.controller.signIn('a', 'pw', null)).kind, 'signed-in');
  assert.ok(h.log.includes('wipe-again'));
  assert.equal(h.phase().kind, 'ready');
});

test('늦게 끝난 옛 지우기는 다음 사람의 상태를 건드리지 않는다', async () => {
  const h = await signedIn();
  const late = deferred<void>();
  h.wipe.everything = () => late.promise;
  await h.controller.logout();
  h.wipe.everything = async () => undefined;
  h.handlers['auth/login'] = () => loginOf('b');
  h.handlers.me = () => meOk('b', 'org1');
  await h.controller.signIn('b', 'pw', null);
  h.enter();
  await tick();
  const before = h.controller.state();
  late.resolve();
  await tick();
  assert.equal(h.controller.state(), before);
  assert.equal(h.vault.record()?.userId, 'b');
});

for (const [name, storage] of [
  ['실패', async () => Promise.reject(new Error('wipe'))],
  ['끝나지 않음', never],
] as const) {
  test(`회사 바꾸기 중 저장소 지우기 ${name} — 새 회사 화면을 열지 않고 모두 지운 뒤 다시 로그인`, async () => {
    for (const how of ['switch', 'quiet'] as const) {
      const h = await signedIn();
      h.wipe.storage = storage;
      h.handlers.organization = () => ({ kind: 'ok', data: { ok: true, organizationId: 'org2' } });
      h.handlers.me = () => meOk('a', 'org2');
      h.states.length = 0;
      if (how === 'switch') assert.equal(await h.controller.switchOrganization('org2'), 'failed');
      else await h.controller.refreshQuietly();
      assert.deepEqual(h.phase(), { kind: 'signed-out', ended: true });
      assert.ok(!h.states.some((x) => x.phase.kind === 'ready' && x.phase.me.organization.id === 'org2'));
      assert.ok(h.log.includes('wipe-all'));
      assert.equal(h.memory.state.value, null);
      assert.equal(h.controller.state().switching, false);
    }
  });
}

test('로그아웃 — 웹 · 서버가 답하지 않아도 정한 시간 안에 기기를 지운다', async () => {
  const h = await signedIn();
  let signal: AbortSignal | undefined;
  h.handlers['auth/logout'] = (request) => ((signal = request.signal), never());
  const started = Date.now();
  await h.controller.logout(never);
  assert.ok(Date.now() - started < 1000);
  assert.deepEqual(h.log, ['auth/logout', 'wipe-all']);
  assert.equal(signal?.aborted, true);
  assert.equal(h.memory.state.value, null);
});

test('로그아웃 — 서버가 unavailable 이면 한 번만 다시', async () => {
  const h = await signedIn();
  h.handlers['auth/logout'] = () => ({ kind: 'error', errorKey: 'unavailable', retryAfterSeconds: null });
  await h.controller.logout();
  assert.deepEqual(h.log, ['auth/logout', 'auth/logout', 'wipe-all']);
  const other = await signedIn();
  other.handlers['auth/logout'] = () => NETWORK;
  await other.controller.logout();
  assert.deepEqual(other.log, ['auth/logout', 'wipe-all']);
});

test('회사 바꾸기가 저장소를 지우는 사이 로그아웃 — 새 회사 화면을 잠깐이라도 열지 않는다', async () => {
  const h = await signedIn();
  const wiping = deferred<void>();
  const closing = deferred<ApiResult<unknown>>();
  h.wipe.storage = () => wiping.promise;
  h.handlers.organization = () => ({ kind: 'ok', data: { ok: true, organizationId: 'org2' } });
  h.handlers.me = () => meOk('a', 'org2');
  h.handlers['auth/logout'] = () => closing.promise;
  const moving = h.controller.switchOrganization('org2');
  await tick();
  h.states.length = 0;
  const leaving = h.controller.logout();
  wiping.resolve();
  await tick();
  closing.resolve(OK);
  assert.equal(await moving, 'failed');
  await leaving;
  assert.ok(!h.states.some((x) => x.phase.kind === 'ready'));
  assert.equal(h.phase().kind, 'signed-out');
});

test('실시간 끊기(onLeave)가 가장 먼저 — 로그아웃은 토큰을 지우기 전, 회사 바꾸기는 서버에 묻기 전', async () => {
  const h = await signedIn();
  h.handlers.organization = () => ({ kind: 'ok', data: { ok: true, organizationId: 'org2' } });
  h.handlers.me = () => meOk('a', 'org2');
  await h.controller.switchOrganization('org2');
  assert.equal(h.leaves[0], 'ready:tokens:');
  h.leaves.length = 0;
  h.log.length = 0;
  await h.controller.logout();
  assert.equal(h.leaves[0], 'ready:tokens:');
  assert.ok(h.leaves.every((leave) => leave.includes(':tokens:')));
  assert.deepEqual(h.phase(), { kind: 'signed-out', ended: false });
});
