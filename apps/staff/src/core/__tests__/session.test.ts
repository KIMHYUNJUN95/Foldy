import assert from 'node:assert/strict';
import test from 'node:test';

import type { ApiRequest, ApiResult } from '../api.ts';
import type { GoogleAsk } from '../google.ts';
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

const LIMITS = { wipeMs: 15, closeMs: 40, webCloseMs: 20, googleMs: 15 };
const never = () => new Promise<never>(() => undefined);

function harness(memory = memoryStorage()) {
  const log: string[] = [];
  const handlers: Record<string, Handler> = { 'auth/login': () => loginOf('a'), 'auth/google': () => loginOf('a'), me: () => meOk('a', 'org1'), 'auth/logout': () => OK };
  const vault = createVault(memory.storage);
  const wipe = {
    everything: async (): Promise<void> => void log.push('wipe-all'),
    storage: async (): Promise<void> => void log.push('wipe-storage'),
  };
  const states: SessionState[] = [];
  const leaves: string[] = [];
  const google = {
    ask: async (): Promise<GoogleAsk> => (log.push('google-ask'), { kind: 'token', idToken: 'g.id.token', nonce: 'n'.repeat(43) }),
    /** 로그아웃 순서 시험의 `log` 와 섞지 않는다 — 지운 횟수만 센다. */
    forgets: 0,
    forget: async (): Promise<void> => void (google.forgets += 1),
    abandons: 0,
    abandon: (): void => void (google.abandons += 1),
  };
  const controller = createSessionController({
    google: { ask: () => google.ask(), forget: () => google.forget(), abandon: () => google.abandon() },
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
  return { controller, handlers, log, memory, vault, wipe, google, states, leaves, enter, phase: () => controller.state().phase };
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

test('Google 로그인 — 원본 nonce 와 id 토큰을 보내고, 그 뒤는 비밀번호 로그인과 같은 길', async () => {
  const h = harness();
  await h.controller.boot();
  const sent: unknown[] = [];
  h.handlers['auth/google'] = (request) => (sent.push([request.method, request.anonymous, request.body]), loginOf('a'));
  assert.equal((await h.controller.signInWithGoogle()).kind, 'signed-in');
  await tick();
  assert.deepEqual(sent, [['POST', true, { idToken: 'g.id.token', nonce: 'n'.repeat(43) }]]);
  // Google 쪽 상태는 토큰을 받은 뒤 바로 지운다. 저장소 지우기 → 저장 → `/me` 는 비밀번호 로그인과 같다.
  assert.deepEqual(h.log, ['google-ask', 'auth/google', 'wipe-all', 'me']);
  // 앱을 켤 때 한 번, 토큰을 받은 뒤 한 번.
  assert.equal(h.google.forgets, 2);
  assert.equal(h.phase().kind, 'ready');
  assert.equal(h.vault.record()?.userId, 'a');
});

test('Google 로그인 — 취소는 조용히 돌아오고 서버를 부르지 않는다', async () => {
  const h = harness();
  await h.controller.boot();
  h.google.ask = async () => ({ kind: 'cancelled' });
  assert.deepEqual(await h.controller.signInWithGoogle(), { kind: 'cancelled' });
  assert.deepEqual(h.log, []);
  assert.equal(h.phase().kind, 'signed-out');
});

test('Google 로그인 — 진행 중(서버 답을 기다리는 동안 포함)에 또 누르면 한 번만 간다', async () => {
  const h = harness();
  await h.controller.boot();
  const gate = deferred<ReturnType<typeof loginOf>>();
  h.handlers['auth/google'] = () => gate.promise;
  const first = h.controller.signInWithGoogle();
  await tick();
  assert.deepEqual(await h.controller.signInWithGoogle(), { kind: 'cancelled' });
  gate.resolve(loginOf('a'));
  assert.equal((await first).kind, 'signed-in');
  assert.equal(h.log.filter((line) => line === 'google-ask').length, 1);
  assert.equal(h.log.filter((line) => line === 'auth/google').length, 1);
});

test('Google 로그인 — 오류 갈래는 비밀번호 로그인과 같은 안내로', async () => {
  const h = harness();
  await h.controller.boot();
  h.google.ask = async () => ({ kind: 'message', message: { key: 'google_unavailable' } });
  assert.deepEqual(await h.controller.signInWithGoogle(), { kind: 'message', message: { key: 'google_unavailable' } });
  assert.deepEqual(h.log, []);
  h.google.ask = async () => ({ kind: 'token', idToken: 'g.id.token', nonce: 'n'.repeat(43) });
  const answers: [ApiResult<unknown>, unknown][] = [
    [NETWORK, { kind: 'message', message: { key: 'network' } }],
    [{ kind: 'error', errorKey: 'ip_limited', retryAfterSeconds: 120 }, { kind: 'message', message: { key: 'ip_limited', minutes: 2 } }],
    [{ kind: 'error', errorKey: 'locked', retryAfterSeconds: null }, { kind: 'blocked', reason: 'locked' }],
    [{ kind: 'error', errorKey: 'disabled', retryAfterSeconds: null }, { kind: 'blocked', reason: 'disabled' }],
    [{ kind: 'error', errorKey: 'invalid', retryAfterSeconds: null }, { kind: 'message', message: { key: 'google_failed' } }],
    [{ kind: 'maintenance' }, { kind: 'maintenance' }],
  ];
  for (const [answer, expected] of answers) {
    h.handlers['auth/google'] = () => answer;
    assert.deepEqual(await h.controller.signInWithGoogle(), expected);
    assert.equal(h.vault.record(), null);
  }
});

test('Google 로그인 — 저장소를 지우지 못하면 들어가지 않고 새 세션도 닫는다(비밀번호 로그인과 같다)', async () => {
  const h = harness();
  await h.controller.boot();
  h.wipe.everything = async () => {
    throw new Error('wipe');
  };
  assert.deepEqual(await h.controller.signInWithGoogle(), { kind: 'message', message: { key: 'storage' } });
  assert.equal(h.vault.record(), null);
  assert.ok(h.log.includes('auth/logout'));
});

test('로그아웃 — Google 쪽 로그인 상태도 지운다', async () => {
  const h = await signedIn();
  const before = h.google.forgets;
  await h.controller.logout();
  assert.equal(h.google.forgets, before + 1);
  assert.equal(h.phase().kind, 'signed-out');
});

test('로그아웃 — Google 쪽 지우기가 던지거나 답이 없어도 끝난다', async () => {
  for (const forget of [
    async () => {
      throw new Error('google');
    },
    never,
  ]) {
    const h = await signedIn();
    h.google.forget = forget;
    await h.controller.logout();
    assert.equal(h.phase().kind, 'signed-out');
    assert.equal(h.vault.record(), null);
    assert.ok(h.log.includes('wipe-all'));
  }
});

test('Google 설정이 없으면 Google 로그인은 아무것도 하지 않는다', async () => {
  const vault = createVault(memoryStorage().storage);
  const controller = createSessionController({
    origin: ORIGIN,
    vault,
    wipe: { everything: async () => undefined, storage: async () => undefined },
    api: (async () => {
      throw new Error('서버를 부르면 안 된다');
    }) as never,
    ensureWebFresh: async () => 'ok',
    now: () => 0,
    limits: LIMITS,
    onLanguage: () => undefined,
    onChange: () => undefined,
  });
  await controller.boot();
  assert.deepEqual(await controller.signInWithGoogle(), { kind: 'cancelled' });
  await controller.logout();
  assert.equal(controller.state().phase.kind, 'signed-out');
});

const closed = (h: ReturnType<typeof harness>) => {
  const seen: unknown[] = [];
  h.handlers['auth/logout'] = (request) => (seen.push([request.token, request.body]), OK);
  return seen;
};
const closeOf = (user: string) => [tokens(user, 'app').accessToken, { webAccessToken: tokens(user, 'web').accessToken }];

test('Google 계정 창을 기다리는 동안 비밀번호 로그인을 시작하면 기다리던 시도는 무효 — 늦은 토큰을 서버에 보내지 않는다', async () => {
  const h = harness();
  await h.controller.boot();
  const gate = deferred<GoogleAsk>();
  h.google.ask = () => gate.promise;
  h.handlers['auth/google'] = () => loginOf('b');
  const google = h.controller.signInWithGoogle();
  await tick();
  assert.equal((await h.controller.signIn('a@example.test', 'pw', null)).kind, 'signed-in');
  assert.equal(h.google.abandons, 1, '기다리던 Google 요청을 버린다');
  gate.resolve({ kind: 'token', idToken: 'g.id.token', nonce: 'n'.repeat(43) });
  assert.deepEqual(await google, { kind: 'cancelled' });
  await tick();
  assert.ok(!h.log.includes('auth/google'));
  assert.equal(h.vault.record()?.userId, 'a');
  assert.equal(h.phase().kind, 'ready');
});

test('늦게 온 Google 응답 — 그 사이 비밀번호로 들어갔으면 덮지 않고, 서버가 연 세션은 닫는다', async () => {
  const h = harness();
  await h.controller.boot();
  const seen = closed(h);
  const gate = deferred<ReturnType<typeof loginOf>>();
  h.handlers['auth/google'] = () => gate.promise;
  const google = h.controller.signInWithGoogle();
  await tick();
  assert.equal((await h.controller.signIn('a@example.test', 'pw', null)).kind, 'signed-in');
  const wipes = h.log.filter((line) => line === 'wipe-all').length;
  gate.resolve(loginOf('b'));
  assert.deepEqual(await google, { kind: 'cancelled' });
  await tick();
  assert.equal(h.vault.record()?.userId, 'a');
  assert.equal(h.phase().kind, 'ready');
  assert.equal(h.log.filter((line) => line === 'wipe-all').length, wipes, '들어간 사람의 웹 저장소를 지우지 않는다');
  assert.deepEqual(seen, [closeOf('b')]);
});

test('늦게 온 비밀번호 로그인 응답 — 그 사이 Google 로 들어갔다 로그아웃했어도 되살리지 않고 세션을 닫는다', async () => {
  const h = harness();
  await h.controller.boot();
  const gate = deferred<ReturnType<typeof loginOf>>();
  h.handlers['auth/login'] = () => gate.promise;
  h.handlers['auth/google'] = () => loginOf('b');
  h.handlers.me = () => meOk('b', 'org1');
  const password = h.controller.signIn('a@example.test', 'pw', null);
  await tick();
  assert.equal((await h.controller.signInWithGoogle()).kind, 'signed-in');
  assert.equal(h.vault.record()?.userId, 'b');
  await h.controller.logout();
  const seen = closed(h);
  gate.resolve(loginOf('a'));
  assert.deepEqual(await password, { kind: 'cancelled' });
  await tick();
  assert.equal(h.vault.record(), null);
  assert.deepEqual(h.phase(), { kind: 'signed-out', ended: false });
  assert.deepEqual(seen, [closeOf('a')]);
});

test('로그인 응답을 기다리는 사이 끝내기(로그아웃)가 있었으면 그 응답으로 들어가지 않는다', async () => {
  const h = await signedIn();
  const gate = deferred<ReturnType<typeof loginOf>>();
  h.handlers['auth/login'] = () => gate.promise;
  // 로그아웃이 끝나기 전에 누른 로그인은 로그아웃 뒤에 이어진다 — 이것은 살아 있는 시도다.
  const ending = h.controller.logout();
  const next = h.controller.signIn('a@example.test', 'pw', null);
  await ending;
  gate.resolve(loginOf('a'));
  assert.equal((await next).kind, 'signed-in');
  // 응답을 기다리는 동안 다시 끝내기가 오면 그 응답은 버린다.
  const slow = deferred<ReturnType<typeof loginOf>>();
  h.handlers['auth/login'] = () => slow.promise;
  const stale = h.controller.signIn('a@example.test', 'pw', null);
  await tick();
  await h.controller.logout();
  const seen = closed(h);
  slow.resolve(loginOf('a'));
  assert.deepEqual(await stale, { kind: 'cancelled' });
  assert.equal(h.vault.record(), null);
  assert.deepEqual(seen, [closeOf('a')]);
});

test('Google 로그인 — 계정 창을 기다리는 동안은 알리지 않고, 토큰을 서버에 보내기 직전에만 알린다', async () => {
  const h = harness();
  await h.controller.boot();
  const gate = deferred<GoogleAsk>();
  h.google.ask = () => gate.promise;
  const marks: string[] = [];
  const google = h.controller.signInWithGoogle(() => marks.push(`sending:${h.log.join(',')}`));
  await tick();
  assert.deepEqual(marks, []);
  gate.resolve({ kind: 'token', idToken: 'g.id.token', nonce: 'n'.repeat(43) });
  assert.equal((await google).kind, 'signed-in');
  assert.deepEqual(marks, ['sending:']);
});

test('Google 로그인 — 계정 창이 끝내 닫히지 않아도 비밀번호 로그인 뒤 다시 누를 수 있다', async () => {
  const h = harness();
  await h.controller.boot();
  h.google.ask = never;
  // 진짜 `abandon` 은 기다리던 요청을 바로 끝낸다 — 여기서는 끝내 답이 없는 가장 나쁜 경우를 본다.
  void h.controller.signInWithGoogle();
  await tick();
  h.handlers['auth/login'] = () => ({ kind: 'error', errorKey: 'invalid', retryAfterSeconds: null });
  assert.equal((await h.controller.signIn('a@example.test', 'pw', null)).kind, 'message');
  h.google.ask = async () => ({ kind: 'token', idToken: 'g.id.token', nonce: 'n'.repeat(43) });
  assert.equal((await h.controller.signInWithGoogle()).kind, 'signed-in');
});

test('앱을 켤 때 기기에 남은 Google 로그인 상태를 지운다 — 기다리지 않아 시작이 늦어지지 않는다', async () => {
  const h = harness();
  h.google.forget = never;
  let calls = 0;
  const forget = h.google.forget;
  h.google.forget = () => ((calls += 1), forget());
  await h.controller.boot();
  assert.deepEqual(h.phase(), { kind: 'signed-out', ended: false });
  assert.equal(calls, 1);
  // 지우기가 끝나지 않았어도 새 로그인은 시작된다.
  assert.equal((await h.controller.signInWithGoogle()).kind, 'signed-in');
});

const settle = async () => {
  for (let i = 0; i < 10; i += 1) await tick();
};

test('끝내는 중에 누른 Google 이 비밀번호 로그인으로 무효가 되면 계정 창을 뒤늦게 띄우지 않는다', async () => {
  const h = await signedIn();
  const gate = deferred<void>();
  h.wipe.everything = () => gate.promise;
  const ending = h.controller.logout();
  await settle();
  assert.equal(h.phase().kind, 'signed-out');
  const google = h.controller.signInWithGoogle();
  const password = h.controller.signIn('a@example.test', 'pw', null);
  h.wipe.everything = async () => undefined;
  gate.resolve();
  await ending;
  assert.equal((await password).kind, 'signed-in');
  assert.deepEqual(await google, { kind: 'cancelled' });
  assert.ok(!h.log.includes('google-ask'));
});

test('Google 로그인 직후 세션이 끝나 새 로그인 화면이 떠도 Google 단추가 바로 다시 듣는다', async () => {
  const h = harness();
  await h.controller.boot();
  h.handlers.me = () => ({ kind: 'error', errorKey: 'unauthorized', retryAfterSeconds: null });
  const gate = deferred<void>();
  let wipes = 0;
  h.wipe.everything = () => ((wipes += 1) === 1 ? Promise.resolve() : gate.promise);
  const first = h.controller.signInWithGoogle();
  await settle();
  assert.deepEqual(h.phase(), { kind: 'signed-out', ended: true });
  h.handlers.me = () => meOk('a', 'org1');
  const second = h.controller.signInWithGoogle();
  gate.resolve();
  await first;
  assert.equal((await second).kind, 'signed-in');
  assert.equal(h.phase().kind, 'ready');
});

test('저장하는 사이 시작된 로그인은 받지 않는다 — 들어가기로 정한 사람의 세션이 서버에 남지 않게', async () => {
  const h = harness();
  await h.controller.boot();
  const { set } = h.memory.storage;
  const gate = deferred<void>();
  h.memory.storage.set = async (value) => {
    await gate.promise;
    return set(value);
  };
  const first = h.controller.signIn('a@example.test', 'pw', null);
  await settle();
  const second = h.controller.signInWithGoogle();
  const third = h.controller.signIn('b@example.test', 'pw', null);
  gate.resolve();
  assert.equal((await first).kind, 'signed-in');
  assert.deepEqual([await second, await third], [{ kind: 'cancelled' }, { kind: 'cancelled' }]);
  assert.equal(h.vault.record()?.userId, 'a');
  assert.ok(!h.log.includes('google-ask'));
});

test('저장하는 사이 로그아웃하면 들어가지 않는다 — 저장이 늦게 끝나도 「불러오는 중」에 남지 않는다', async () => {
  for (const status of ['ready', 'needs_profile']) {
    const h = harness();
    await h.controller.boot();
    h.handlers['auth/login'] = () => ({ kind: 'ok', data: { ...loginOf('a').data, status } });
    const { set } = h.memory.storage;
    const gate = deferred<void>();
    h.memory.storage.set = async (value) => {
      await gate.promise;
      return set(value);
    };
    const login = h.controller.signIn('a@example.test', 'pw', null);
    await settle();
    const leaving = h.controller.logout();
    await settle();
    gate.resolve();
    assert.deepEqual(await login, { kind: 'cancelled' });
    await leaving;
    assert.deepEqual(h.phase(), { kind: 'signed-out', ended: false });
    assert.equal(h.vault.record(), null);
    assert.equal(h.memory.state.value, null);
    assert.ok(!h.log.includes('me'));
  }
});

test('계정 창을 기다리는 중 로그아웃하면 그 시도를 버리고 Google 단추가 바로 다시 듣는다', async () => {
  const h = harness();
  await h.controller.boot();
  const { ask } = h.google;
  h.google.ask = never;
  void h.controller.signInWithGoogle();
  await settle();
  await h.controller.logout();
  assert.equal(h.google.abandons, 1);
  h.google.ask = ask;
  assert.equal((await h.controller.signInWithGoogle()).kind, 'signed-in');
});

test('들어가지 않은 로그인의 세션을 닫지 못했으면 한 번만 더 닫는다', async () => {
  for (const failure of [NETWORK, { kind: 'error', errorKey: 'unavailable', retryAfterSeconds: null } as const]) {
    const h = harness();
    await h.controller.boot();
    h.wipe.everything = async () => {
      throw new Error('wipe');
    };
    const closed: unknown[] = [];
    h.handlers['auth/logout'] = (request) => (closed.push(request.token), failure);
    await h.controller.signIn('a', 'pw', null);
    await settle();
    const { accessToken } = tokens('a', 'app');
    assert.deepEqual(closed, [accessToken, accessToken]);
  }
});

const item = (id: string) => ({ id, href: `/mobile/${id}` });
const withTabs = (user: string, org: string, tabs: string[]) => ({
  kind: 'ok' as const,
  data: { ...meOf(user, org), bottomTabs: tabs.map(item), menu: { main: [], ops: [], pinned: [], tabCandidates: ['a', 'b', 'c'].map(item) } },
});
const savedTabs = (...ids: string[]) => ({ kind: 'ok' as const, data: { ok: true, bottomTabs: ids.map(item) } });

async function tabbed() {
  const h = harness();
  h.handlers.me = () => withTabs('a', 'org1', ['a', 'b']);
  await h.controller.boot();
  await h.controller.signIn('a@example.test', 'pw', null);
  h.enter();
  await tick();
  const shown = () => {
    const phase = h.phase();
    return phase.kind === 'ready' ? phase.me.bottomTabs.map(({ id }) => id).join() : phase.kind;
  };
  return { ...h, shown };
}

test('하단 탭 저장 — 먼저 반영하고, 서버가 정한 탭을 그린다', async () => {
  const h = await tabbed();
  const reply = deferred<ApiResult<unknown>>();
  let sent: ApiRequest | null = null;
  h.handlers['bottom-tabs'] = (request) => ((sent = request), reply.promise);
  const saving = h.controller.saveBottomTabs(['c', 'a', 'unknown']);
  assert.equal(h.shown(), 'c,a');
  await tick();
  assert.deepEqual([sent!.method, sent!.body], ['PUT', { tabIds: ['c', 'a'] }]);
  reply.resolve(savedTabs('c'));
  assert.equal(await saving, 'ok');
  assert.equal(h.shown(), 'c');
});

test('하단 탭 저장 실패 — 되돌리고 알린다', async () => {
  const h = await tabbed();
  h.handlers['bottom-tabs'] = () => NETWORK;
  const saving = h.controller.saveBottomTabs(['c']);
  assert.equal(h.shown(), 'c');
  assert.equal(await saving, 'failed');
  assert.equal(h.shown(), 'a,b');
});

test('하단 탭을 잇달아 고치면 고친 순서로 보내고, 마지막이 실패하면 앞에 저장된 탭으로 돌아간다', async () => {
  const h = await tabbed();
  const first = deferred<ApiResult<unknown>>();
  const replies: Handler[] = [() => first.promise, () => NETWORK];
  h.handlers['bottom-tabs'] = (request) => replies.shift()!(request);
  const one = h.controller.saveBottomTabs(['c']);
  await tick();
  const two = h.controller.saveBottomTabs(['b', 'c']);
  await tick();
  assert.equal(replies.length, 1);
  first.resolve(savedTabs('c'));
  assert.equal(await one, 'dropped');
  assert.equal(await two, 'failed');
  assert.equal(h.shown(), 'c');
});

test('저장 중에 온 `/me` 의 옛 탭은 화면을 되돌리지 않는다', async () => {
  const h = await tabbed();
  const reply = deferred<ApiResult<unknown>>();
  h.handlers['bottom-tabs'] = () => reply.promise;
  const saving = h.controller.saveBottomTabs(['c']);
  await h.controller.refreshQuietly();
  assert.equal(h.shown(), 'c');
  reply.resolve(savedTabs('c'));
  assert.equal(await saving, 'ok');
  assert.equal(h.shown(), 'c');
});

test('로그아웃 뒤에 온 저장 응답은 버린다', async () => {
  const h = await tabbed();
  const reply = deferred<ApiResult<unknown>>();
  h.handlers['bottom-tabs'] = () => reply.promise;
  const saving = h.controller.saveBottomTabs(['c']);
  await tick();
  await h.controller.logout(async () => undefined);
  reply.resolve(savedTabs('c'));
  assert.equal(await saving, 'dropped');
  assert.equal(h.phase().kind, 'signed-out');
  assert.equal(await h.controller.saveBottomTabs(['a']), 'dropped');
});

test('회사를 바꾸는 사이에 온 저장 응답은 새 회사의 탭을 건드리지 않는다', async () => {
  const h = await tabbed();
  const reply = deferred<ApiResult<unknown>>();
  h.handlers['bottom-tabs'] = () => reply.promise;
  const saving = h.controller.saveBottomTabs(['c']);
  await tick();
  h.handlers.organization = () => ({ kind: 'ok', data: { ok: true, organizationId: 'org2' } });
  h.handlers.me = () => withTabs('a', 'org2', ['b']);
  const switching = h.controller.switchOrganization('org2');
  assert.equal(await h.controller.saveBottomTabs(['a']), 'dropped');
  assert.equal(await switching, 'ok');
  reply.resolve(savedTabs('c'));
  assert.equal(await saving, 'dropped');
  assert.equal(h.shown(), 'b');
});

for (const sent of ['저장 전', '저장 중'] as const) {
  test(`${sent}에 보낸 \`/me\` 가 저장이 끝난 뒤 늦게 와도 옛 탭으로 되돌리지 않는다 — 나머지는 새 값`, async () => {
    const h = await tabbed();
    const me = deferred<ApiResult<unknown>>();
    const reply = deferred<ApiResult<unknown>>();
    h.handlers.me = () => me.promise;
    h.handlers['bottom-tabs'] = () => reply.promise;
    const early = sent === '저장 전' ? h.controller.refreshQuietly() : null;
    const saving = h.controller.saveBottomTabs(['c']);
    await tick();
    const reading = early ?? h.controller.refreshQuietly();
    reply.resolve(savedTabs('c'));
    assert.equal(await saving, 'ok');
    const old = withTabs('a', 'org1', ['a', 'b']);
    me.resolve({ ...old, data: { ...old.data, capabilities: ['new'] } });
    await reading;
    assert.equal(h.shown(), 'c');
    const phase = h.phase();
    assert.deepEqual(phase.kind === 'ready' && phase.me.capabilities, ['new']);
    // 저장 뒤에 보낸 `/me` 는 그대로 믿는다.
    h.handlers.me = () => withTabs('a', 'org1', ['b']);
    await h.controller.refreshQuietly();
    assert.equal(h.shown(), 'b');
  });
}

test('저장보다 먼저 보낸 `/me` 가 다른 회사를 말하면 그 회사의 탭을 쓴다', async () => {
  const h = await tabbed();
  const me = deferred<ApiResult<unknown>>();
  h.handlers.me = () => me.promise;
  h.handlers['bottom-tabs'] = () => savedTabs('c');
  const reading = h.controller.refreshQuietly();
  assert.equal(await h.controller.saveBottomTabs(['c']), 'ok');
  me.resolve(withTabs('a', 'org2', ['b']));
  await reading;
  assert.equal(h.shown(), 'b');
});
