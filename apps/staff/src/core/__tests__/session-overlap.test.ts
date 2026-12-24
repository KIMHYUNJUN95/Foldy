// 로그인 · 로그아웃 · 갱신 · 회사 바꾸기가 겹치는 순서를 api · 갱신 · 저장소 · 컨트롤러를 모두 이어 붙여 돌린다.
// 서버와 웹 보관함은 가짜다. 순서는 씨앗으로 정해 실패하면 같은 순서를 다시 볼 수 있다.
import assert from 'node:assert/strict';
import test from 'node:test';

import { createApi } from '../api.ts';
import { createGoogleSignIn, type GoogleNativeResult } from '../google.ts';
import { createRefresher } from '../refresh.ts';
import { createSessionController, type SessionState } from '../session.ts';
import { createVault, jwtSubject } from '../vault.ts';
import { meOf, memoryStorage, tick, tokens } from './helpers.ts';

const ORIGIN = 'https://app.example.com';
const LIMITS = { wipeMs: 6, closeMs: 12, webCloseMs: 6, googleMs: 6 };
const WIPES = ['ok', 'ok', 'ok', 'fail', 'hang', 'late'] as const;
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function random(seed: number) {
  let x = seed * 2654435761 + 1;
  return (n: number) => {
    x = (Math.imul(x ^ (x >>> 15), 2246822519) + 3266489917) | 0;
    return ((x ^ (x >>> 13)) >>> 0) % n;
  };
}

function world(seed: number) {
  const next = random(seed);
  const problems: string[] = [];
  const org: Record<string, string> = { a: 'org1', b: 'org1' };
  let issued = 0;
  /** 서버가 아는 접근 토큰. 없으면 401. */
  const live = new Set<string>();
  const issue = (user: string) => {
    const made = tokens(user, `n${(issued += 1)}`);
    live.add(made.accessToken);
    return made;
  };

  // 웹 보관함 — 네이티브 모듈의 약속: 새 지우기가 시작되면 앞의 것은 더 손대지 않는다.
  const jar = { cookies: null as string | null, storage: null as string | null };
  let calls = 0;
  let calm = false;
  const wipe = (keepCookies: boolean) => async () => {
    const at = (calls += 1);
    const kind = calm ? 'ok' : WIPES[next(WIPES.length)];
    await tick();
    if (kind === 'fail') throw new Error('wipe');
    if (kind === 'hang') await new Promise(() => undefined);
    if (kind === 'late') await pause(LIMITS.wipeMs * 2 + next(10));
    if (at !== calls) throw new Error('superseded');
    jar.storage = null;
    if (!keepCookies) jar.cookies = null;
  };

  const reply = (status: number, body: unknown) => ({ status, headers: { get: () => null }, json: async () => body });
  const vault = createVault(memoryStorage().storage);
  const api = createApi({
    origin: ORIGIN,
    clientHeader: 'x',
    accessToken: async () => vault.record()?.app.accessToken ?? null,
    refresh: (used) => refresher.refresh(used),
    fetch: async (url, init) => {
      for (let i = next(6); i > 0; i -= 1) await tick();
      const path = url.split('/v1/')[1];
      const body = init.body ? (JSON.parse(init.body) as Record<string, string>) : {};
      if (!calm && next(12) === 0) throw new Error('offline');
      if (path === 'auth/login' || path === 'auth/google') {
        const who = body.email ?? body.idToken;
        return reply(200, { ok: true, status: 'ready', app: issue(who), web: issue(who), webPath: '/mobile' });
      }
      const token = init.headers.authorization.slice('Bearer '.length);
      const user = jwtSubject(token);
      if (!user || !live.has(token)) return reply(401, { ok: false, errorKey: 'unauthorized' });
      if (path === 'auth/logout') {
        if (!calm && next(4) === 0) return reply(503, { ok: false, errorKey: 'unavailable' });
        live.delete(token);
        return reply(200, { ok: true });
      }
      if (path === 'organization') org[user] = body.organizationId;
      return reply(200, path === 'me' ? meOf(user, org[user]) : { ok: true, organizationId: org[user] });
    },
  });
  const refresher = createRefresher({
    load: () => {
      const record = vault.record();
      return record ? { tokens: record.app, generation: vault.generation() } : null;
    },
    save: (fresh, generation) => vault.replaceTokens('app', fresh, generation),
    exchange: async (refreshToken) => {
      for (let i = next(8); i > 0; i -= 1) await tick();
      return { kind: 'ok', tokens: issue(refreshToken.split('-')[1]) };
    },
    discard: (dropped) => void api({ method: 'POST', path: 'auth/logout', token: dropped.accessToken }),
  });

  let leaving = 0;
  let shown = 'booting';
  function check(state: SessionState) {
    const before = shown;
    shown = state.phase.kind;
    if (state.phase.kind !== 'ready') return;
    if (leaving && before !== 'ready') problems.push('나가는 중에 화면을 되살림');
    const { user, organization } = state.phase.me;
    const record = vault.record();
    if (record?.userId !== user.id) problems.push(`화면 ${user.id} · 저장 ${record?.userId}`);
    if (record && jwtSubject(record.app.accessToken) !== user.id) problems.push('토큰 주인이 다름');
    if (jar.cookies && jar.cookies !== user.id) problems.push(`화면 ${user.id} · 쿠키 ${jar.cookies}`);
    const place = `${user.id}/${organization.id}`;
    if (jar.storage && jar.storage !== place) problems.push(`화면 ${place} · 저장소 ${jar.storage}`);
  }
  /** 계정 창 — 고르기 · 닫기 · 끝내 답하지 않기 · 늦게 답하기. 로그인 화면이 아닌데 뜨면 잘못이다. */
  const google = createGoogleSignIn({
    port: {
      signIn: async (): Promise<GoogleNativeResult> => {
        if (controller.state().phase.kind !== 'signed-out') problems.push(`${controller.state().phase.kind} 화면에 계정 창`);
        const kind = next(5);
        for (let i = next(6); i > 0; i -= 1) await tick();
        if (kind === 0) return { kind: 'cancelled' };
        if (kind === 1) await new Promise(() => undefined);
        if (kind === 2) await pause(20 + next(10));
        return { kind: 'token', idToken: next(2) ? 'a' : 'b' };
      },
      signOut: async () => {
        for (let i = next(4); i > 0; i -= 1) await tick();
      },
    },
    randomBytes: (count) => new Uint8Array(count).fill(1 + next(200)),
    sha256Hex: async () => 'a'.repeat(64),
    limits: { askMs: 15, forgetWaitMs: 5 },
  });
  const controller = createSessionController({
    google,
    origin: ORIGIN,
    vault,
    api,
    ensureWebFresh: async () => 'ok',
    wipe: { everything: wipe(false), storage: wipe(true) },
    now: () => 0,
    limits: LIMITS,
    onLanguage: () => undefined,
    onChange: check,
  });

  async function logout(webSignOut?: () => Promise<void>) {
    leaving += 1;
    await controller.logout(webSignOut).finally(() => (leaving -= 1));
  }

  /** 화면이 떠 있으면 웹이 하는 일 — 넘기기를 마치고 쿠키 · 저장소를 쓴다. */
  function browse() {
    const { phase, webStage } = controller.state();
    if (phase.kind !== 'ready') return;
    if (webStage === 'checking') {
      controller.webEvent({ type: 'loaded', url: `${ORIGIN}/auth/app-session` });
      controller.webEvent({ type: 'loaded', url: `${ORIGIN}/mobile` });
      jar.cookies = phase.me.user.id;
    }
    jar.storage = `${phase.me.user.id}/${phase.me.organization.id}`;
  }

  return { api, browse, check, controller, jar, live, logout, next, problems, vault, calm: () => (calm = true) };
}

test('겹치는 순서 300가지 — 사람 · 회사가 섞이지 않고 멈추지 않는다', async () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const w = world(seed);
    await w.controller.boot();
    const running: Promise<unknown>[] = [];
    for (let step = 0; step < 14; step += 1) {
      if (w.next(2)) w.browse();
      const user = w.next(2) ? 'a' : 'b';
      switch (w.next(7)) {
        case 0:
        case 1:
          // 로그인 화면은 로그아웃한 상태에서만 보인다.
          if (w.controller.state().phase.kind === 'signed-out') running.push(w.controller.signIn(user, 'pw', null));
          break;
        case 5:
        case 6:
          if (w.controller.state().phase.kind === 'signed-out') running.push(w.controller.signInWithGoogle());
          break;
        case 2:
          running.push(w.logout(w.next(2) ? () => new Promise(() => undefined) : undefined));
          break;
        case 3:
          w.live.delete(w.vault.record()?.app.accessToken ?? '');
          running.push(w.controller.refreshQuietly());
          break;
        default:
          running.push(w.controller.switchOrganization(w.next(2) ? 'org1' : 'org2'));
      }
      for (let i = w.next(8); i > 0; i -= 1) await tick();
    }
    const done = await Promise.race([Promise.all(running).then(() => true), pause(3000).then(() => false)]);
    assert.ok(done, `씨앗 ${seed}: 멈춤`);
    assert.deepEqual(w.problems, [], `씨앗 ${seed}`);

    // 무슨 일이 있었든 다시 나갔다 들어오면 된다. 늦게 끝난 옛 지우기도 새 사람의 쿠키를 지우지 않는다.
    w.calm();
    await w.logout();
    assert.equal(w.jar.cookies, null, `씨앗 ${seed}`);
    assert.equal((await w.controller.signIn('b', 'pw', null)).kind, 'signed-in', `씨앗 ${seed}`);
    w.browse();
    await pause(seed % 10 === 0 ? LIMITS.wipeMs * 2 + 15 : 0);
    w.check(w.controller.state());
    assert.deepEqual([w.controller.state().phase.kind, w.vault.record()?.userId, w.jar.cookies, w.problems], ['ready', 'b', 'b', []], `씨앗 ${seed}`);
  }
});
