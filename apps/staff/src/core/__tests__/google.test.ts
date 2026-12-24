import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';

import { GOOGLE_NONCE_RE } from '../contract.ts';
import { createGoogleSignIn, googleCancelHint, readGoogleConfig, type GoogleNativeResult } from '../google.ts';
import { googleIosUrlSchemeFromEnv } from '../../../app.config.ts';
import { deferred, tick } from './helpers.ts';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const WEB = '123456789012-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com';
const IOS = '123456789012-zyxwvutsrqponmlkjihgfedcba543210.apps.googleusercontent.com';

function harness(
  answer: (hashed: string) => Promise<GoogleNativeResult> | GoogleNativeResult = () => ({ kind: 'token', idToken: 'id.token.x' }),
  options: { signOut?: () => Promise<void>; limits?: { askMs: number; forgetWaitMs: number } } = {},
) {
  const hashed: string[] = [];
  const asked: number[] = [];
  const order: string[] = [];
  let signOuts = 0;
  const google = createGoogleSignIn({
    port: {
      signIn: async (nonce) => (hashed.push(nonce), order.push('signIn'), answer(nonce)),
      signOut: async () => {
        signOuts += 1;
        order.push('signOut');
        await options.signOut?.();
        order.push('signOut-done');
      },
    },
    randomBytes: (count) => (asked.push(count), new Uint8Array(randomBytes(count))),
    sha256Hex: async (text) => sha(text),
    limits: options.limits,
  });
  return { google, hashed, asked, order, signOuts: () => signOuts };
}

test('Google 에는 SHA-256 16진수를, 서버에 보낼 것은 원본 nonce 를 돌려준다', async () => {
  const h = harness();
  const asked = await h.google.ask();
  assert.equal(asked.kind, 'token');
  if (asked.kind !== 'token') return;
  assert.equal(asked.idToken, 'id.token.x');
  assert.match(asked.nonce, GOOGLE_NONCE_RE);
  assert.ok(h.asked[0] >= 32, '난수 32바이트 이상');
  assert.match(h.hashed[0], /^[0-9a-f]{64}$/);
  assert.equal(h.hashed[0], sha(asked.nonce));
  assert.notEqual(h.hashed[0], asked.nonce);
});

test('누를 때마다 새 nonce — 취소 뒤 다시 눌러도 앞의 것을 다시 쓰지 않는다', async () => {
  const answers: GoogleNativeResult[] = [{ kind: 'cancelled' }, { kind: 'token', idToken: 'a.b.c' }, { kind: 'token', idToken: 'a.b.d' }];
  const h = harness(() => answers.shift() as GoogleNativeResult);
  assert.deepEqual(await h.google.ask(), { kind: 'cancelled' });
  const second = await h.google.ask();
  const third = await h.google.ask();
  assert.equal(new Set(h.hashed).size, 3);
  assert.ok(second.kind === 'token' && third.kind === 'token' && second.nonce !== third.nonce);
  assert.ok(second.kind === 'token' && h.hashed[1] === sha(second.nonce));
});

test('진행 중에 또 누르면 Google 을 다시 부르지 않는다 — 앞 요청의 nonce 가 덮이지 않게', async () => {
  const gate = deferred<GoogleNativeResult>();
  const h = harness(() => gate.promise);
  const first = h.google.ask();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(await h.google.ask(), { kind: 'cancelled' });
  assert.equal(h.hashed.length, 1);
  gate.resolve({ kind: 'token', idToken: 'a.b.c' });
  const done = await first;
  assert.ok(done.kind === 'token' && sha(done.nonce) === h.hashed[0]);
  // 끝난 뒤에는 다시 누를 수 있다.
  assert.equal((await h.google.ask()).kind, 'token');
});

test('오류 갈래 — Google 서비스 없음 · 실패 · 토큰 없음 · 던짐', async () => {
  assert.deepEqual(await harness(() => ({ kind: 'unavailable' })).google.ask(), { kind: 'message', message: { key: 'google_unavailable' } });
  assert.deepEqual(await harness(() => ({ kind: 'failed' })).google.ask(), { kind: 'message', message: { key: 'google_failed' } });
  assert.deepEqual(await harness(() => ({ kind: 'token', idToken: '' })).google.ask(), { kind: 'message', message: { key: 'google_failed' } });
  assert.deepEqual(await harness(() => ({ kind: 'token', idToken: 'x'.repeat(5000) })).google.ask(), {
    kind: 'message',
    message: { key: 'google_failed' },
  });
  const thrown = harness(() => {
    throw new Error('native');
  });
  assert.deepEqual(await thrown.google.ask(), { kind: 'message', message: { key: 'google_failed' } });
  // 던진 뒤에도 잠기지 않는다.
  assert.deepEqual(await thrown.google.ask(), { kind: 'message', message: { key: 'google_failed' } });
});

test('난수 · 해시가 이상하면 Google 을 부르지 않는다', async () => {
  const calls: string[] = [];
  const port = { signIn: async (nonce: string): Promise<GoogleNativeResult> => (calls.push(nonce), { kind: 'cancelled' }), signOut: async () => undefined };
  const short = createGoogleSignIn({ port, randomBytes: () => new Uint8Array(8), sha256Hex: async (t) => sha(t) });
  assert.deepEqual(await short.ask(), { kind: 'message', message: { key: 'google_failed' } });
  const badHash = createGoogleSignIn({ port, randomBytes: (n) => new Uint8Array(randomBytes(n)), sha256Hex: async () => 'ABC' });
  assert.deepEqual(await badHash.ask(), { kind: 'message', message: { key: 'google_failed' } });
  const zero = createGoogleSignIn({ port, randomBytes: (n) => new Uint8Array(n), sha256Hex: async (t) => sha(t) });
  assert.deepEqual(await zero.ask(), { kind: 'message', message: { key: 'google_failed' } });
  assert.deepEqual(calls, []);
});

test('Google 쪽 로그인 지우기 — 실패해도 던지지 않는다', async () => {
  const h = harness();
  await h.google.forget();
  assert.equal(h.signOuts(), 1);
  const broken = createGoogleSignIn({
    port: {
      signIn: async () => ({ kind: 'cancelled' }),
      signOut: async () => {
        throw new Error('x');
      },
    },
    randomBytes: (n) => new Uint8Array(randomBytes(n)),
    sha256Hex: async (t) => sha(t),
  });
  await broken.forget();
});

test('설정 — 값이 없거나 모양이 다르면 없음(단추를 그리지 않는다)', () => {
  assert.equal(readGoogleConfig({}, 'ios'), null);
  assert.equal(readGoogleConfig({ webClientId: WEB }, 'ios'), null);
  assert.equal(readGoogleConfig({ iosClientId: IOS }, 'ios'), null);
  assert.equal(readGoogleConfig({ iosClientId: IOS }, 'android'), null);
  assert.equal(readGoogleConfig({ webClientId: 'abc', iosClientId: IOS }, 'ios'), null);
  assert.equal(readGoogleConfig({ webClientId: WEB, iosClientId: 'com.googleusercontent.apps.123-abc' }, 'ios'), null);
  assert.equal(readGoogleConfig({ webClientId: `${WEB} x`, iosClientId: IOS }, 'ios'), null);
  assert.equal(readGoogleConfig({ webClientId: '  ', iosClientId: '' }, 'android'), null);
});

test('설정 — iOS 는 두 값 모두, Android 는 웹 클라이언트 id 만 있으면 된다', () => {
  assert.deepEqual(readGoogleConfig({ webClientId: ` ${WEB} `, iosClientId: IOS }, 'ios'), {
    webClientId: WEB,
    iosClientId: IOS,
    iosUrlScheme: 'com.googleusercontent.apps.123456789012-zyxwvutsrqponmlkjihgfedcba543210',
  });
  assert.deepEqual(readGoogleConfig({ webClientId: WEB }, 'android'), { webClientId: WEB, iosClientId: null, iosUrlScheme: null });
  // iOS 값이 이상하면 Android 에서는 그 값만 버린다.
  assert.deepEqual(readGoogleConfig({ webClientId: WEB, iosClientId: 'nope' }, 'android'), { webClientId: WEB, iosClientId: null, iosUrlScheme: null });
});

test('빌드 설정(app.config.ts)과 앱이 같은 규칙으로 읽는다 — 단추가 보이면 URL scheme 도 들어 있다', () => {
  const cases: [string | undefined, string | undefined][] = [
    [WEB, IOS],
    [` ${WEB}`, `${IOS} `],
    [WEB, undefined],
    [undefined, IOS],
    ['abc', IOS],
    [WEB, 'com.googleusercontent.apps.1-a'],
    [WEB.toUpperCase(), IOS],
    ['', ''],
  ];
  for (const [webClientId, iosClientId] of cases) {
    const fromBuild = googleIosUrlSchemeFromEnv({ EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: webClientId, EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: iosClientId });
    assert.equal(fromBuild, readGoogleConfig({ webClientId, iosClientId }, 'ios')?.iosUrlScheme ?? null);
  }
});

const FAST = { askMs: 30, forgetWaitMs: 20 };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('Google 이 끝내 답하지 않아도 제한 시간 뒤에는 풀린다 — 늦게 온 결과는 버린다', async () => {
  const gates = [deferred<GoogleNativeResult>(), deferred<GoogleNativeResult>()];
  let call = 0;
  const limits = { ...FAST };
  const h = harness(() => gates[call++].promise, { limits });
  assert.deepEqual(await h.google.ask(), { kind: 'message', message: { key: 'google_failed' } });
  // 두 번째는 시간 넘김을 보는 것이 아니다 — 바쁜 기계에서 먼저 끊기지 않게 넉넉히.
  limits.askMs = 5_000;
  // 다시 누를 수 있고, 앞 요청이 뒤늦게 답해도 새 요청의 결과 · nonce 를 건드리지 않는다.
  const second = h.google.ask();
  await tick();
  gates[0].resolve({ kind: 'token', idToken: 'late.old.token' });
  await tick();
  assert.equal(h.hashed.length, 2);
  gates[1].resolve({ kind: 'token', idToken: 'new.token' });
  const done = await second;
  assert.ok(done.kind === 'token' && done.idToken === 'new.token' && sha(done.nonce) === h.hashed[1]);
});

test('기다리던 요청을 버리면(abandon) 바로 조용히 끝나고 다시 누를 수 있다 — 늦은 토큰은 쓰지 않는다', async () => {
  const gate = deferred<GoogleNativeResult>();
  let call = 0;
  const h = harness(() => (call++ === 0 ? gate.promise : { kind: 'token', idToken: 'second.token' }));
  const first = h.google.ask();
  await tick();
  h.google.abandon();
  assert.deepEqual(await first, { kind: 'cancelled' });
  const second = await h.google.ask();
  assert.ok(second.kind === 'token' && second.idToken === 'second.token');
  gate.resolve({ kind: 'token', idToken: 'late.token' });
  await tick();
  // 기다리는 요청이 없을 때 버려도 아무 일 없다.
  h.google.abandon();
  assert.equal((await h.google.ask()).kind, 'token');
});

test('기기의 Google 상태를 지우는 중에 새 로그인이 시작되면 지우기가 끝난 뒤에 계정 창을 띄운다', async () => {
  const gate = deferred<void>();
  const h = harness(undefined, { signOut: () => gate.promise, limits: { askMs: 500, forgetWaitMs: 500 } });
  const forgetting = h.google.forget();
  const asking = h.google.ask();
  await sleep(5);
  assert.deepEqual(h.order, ['signOut'], '지우는 중에는 계정 창을 띄우지 않는다');
  gate.resolve();
  assert.equal((await asking).kind, 'token');
  await forgetting;
  assert.deepEqual(h.order, ['signOut', 'signOut-done', 'signIn']);
});

test('지우기가 끝나지 않아도 새 로그인은 잠깐만 기다리고 이어 간다', async () => {
  const h = harness(undefined, { signOut: () => new Promise<void>(() => undefined), limits: FAST });
  void h.google.forget();
  assert.equal((await h.google.ask()).kind, 'token');
  assert.deepEqual(h.order, ['signOut', 'signIn']);
});

test('Android 개발 빌드에서만 「취소」에 서명 확인 안내를 붙인다 — 정식 빌드 · iOS 는 아무것도 남기지 않는다', () => {
  const hint = googleCancelHint('android', true);
  assert.ok(hint && /SHA-1/.test(hint) && /README/.test(hint));
  assert.equal(googleCancelHint('android', false), null);
  assert.equal(googleCancelHint('ios', true), null);
});

test('준비하는 사이(지우기 기다림) 버린 요청은 계정 창을 띄우지 않는다', async () => {
  const gate = deferred<void>();
  const h = harness(undefined, { signOut: () => gate.promise, limits: { askMs: 500, forgetWaitMs: 500 } });
  const forgetting = h.google.forget();
  const asking = h.google.ask();
  await tick();
  h.google.abandon();
  assert.deepEqual(await asking, { kind: 'cancelled' });
  gate.resolve();
  await forgetting;
  await sleep(5);
  assert.deepEqual(h.order, ['signOut', 'signOut-done']);
});

test('버린 계정 창이 뒤늦게 성공하면 기기에 남은 Google 상태를 지운다 — 새 계정 창이 떠 있으면 그것이 끝난 뒤에', async () => {
  const gates = [deferred<GoogleNativeResult>(), deferred<GoogleNativeResult>()];
  let call = 0;
  const h = harness(() => gates[call++].promise);
  const first = h.google.ask();
  await tick();
  h.google.abandon();
  await first;
  const second = h.google.ask();
  await tick();
  gates[0].resolve({ kind: 'token', idToken: 'late.token' });
  await sleep(2);
  assert.equal(h.signOuts(), 0, '새 계정 창이 떠 있는 동안은 건드리지 않는다');
  gates[1].resolve({ kind: 'cancelled' });
  assert.deepEqual(await second, { kind: 'cancelled' });
  await sleep(2);
  assert.equal(h.signOuts(), 1);
});
