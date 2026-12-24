// 세션 결과별 상황표 — 스토어가 비워졌는데 세션이 여전히 준비 상태면 메시지 화면은 반드시 다시 채워진다.
// 진짜 세션 흐름(`core/session.ts`) + 진짜 스토어 + 문지기(`gate.ts`)를 앱과 같은 모양으로 이어 붙여 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ApiRequest, ApiResult } from '../../core/api';
import { deferred, memoryStorage, meOf, tick, tokens } from '../../core/__tests__/helpers';
import { createSessionController, type SessionController } from '../../core/session';
import { createVault } from '../../core/vault';
import { createMessagesGate } from '../gate';
import { createMessagesStore } from '../store';
import { rowOf } from './fixtures';

type Handler = (request: ApiRequest) => ApiResult<unknown>;
const fail = (errorKey: string) => ({ kind: 'error', errorKey, retryAfterSeconds: null }) as ApiResult<unknown>;
const NETWORK = { kind: 'network' } as ApiResult<unknown>;

function setup() {
  const paths: string[] = [];
  const live: string[] = [];
  let org = 'org1';
  const handlers: Record<string, Handler> = {
    'auth/login': () => ({ kind: 'ok', data: { ok: true, status: 'ready', app: tokens('a', 'app'), web: tokens('a', 'web'), webPath: '/mobile' } }),
    me: () => ({ kind: 'ok', data: meOf('a', org) }),
    'auth/logout': () => ({ kind: 'ok', data: { ok: true } }),
    organization: (request) => {
      org = (request.body as { organizationId: string }).organizationId;
      return { kind: 'ok', data: { ok: true } };
    },
    'guest-messages': () => ({
      kind: 'ok',
      data: { ok: true, rows: [rowOf(1)], awaitingCount: 1, buildings: [], doneCursor: null, doneHasMore: false, live: { topic: `t:${org}`, event: 'changed', organizationId: org } },
    }),
  };
  const api = (async (request: ApiRequest) => {
    paths.push(request.path);
    const key = Object.keys(handlers).find((k) => request.path.startsWith(k));
    return key ? handlers[key](request) : fail('not_found');
  }) as never;
  const store = createMessagesStore({
    call: api,
    now: () => 0,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle as never),
    live: { start: (l) => void live.push(`start:${l.topic}`), stop: () => void live.push('stop'), tokenChanged() {}, resumed() {}, paused() {} },
    onSessionDoubt: () => void controller.refreshQuietly().finally(() => gate.sync()),
  });
  const controller: SessionController = createSessionController({
    origin: 'https://app.example.com',
    vault: createVault(memoryStorage().storage),
    api,
    onLeave: () => store.leave(),
    wipe: { everything: async () => {}, storage: async () => {} },
    ensureWebFresh: async () => 'ok',
    now: () => 0,
    onLanguage: () => {},
    onChange: () => gate.sync(),
  });
  const gate = createMessagesGate({ store, session: () => controller.state() });
  const settle = async () => {
    for (let i = 0; i < 8; i += 1) await tick();
  };
  const listCalls = () => paths.filter((path) => path.startsWith('guest-messages')).length;
  return { controller, store, gate, handlers, paths, live, settle, listCalls, setOrg: (next: string) => void (org = next) };
}

async function shown() {
  const h = setup();
  await h.controller.boot();
  await h.controller.signIn('a@example.test', 'pw', null);
  h.gate.want(true);
  await h.settle();
  assert.equal(h.store.getState().listPhase, 'ready');
  assert.equal(h.store.getState().organizationId, 'org1');
  return h;
}

const filled = (h: Awaited<ReturnType<typeof shown>>, org: string) => {
  const state = h.store.getState();
  assert.equal(state.organizationId, org);
  assert.equal(state.listPhase, 'ready');
  assert.equal(state.list?.rows.length, 1);
};

test('회사 바꾸기 성공 — 옛 회사 것을 비우고 새 회사 목록으로 채운다', async () => {
  const h = await shown();
  assert.equal(await h.controller.switchOrganization('org2'), 'ok');
  await h.settle();
  filled(h, 'org2');
  assert.equal(h.live[h.live.length - 1], 'start:t:org2');
});

for (const errorKey of ['forbidden', 'not_found']) {
  test(`회사 바꾸기 거절(${errorKey}) — 세션은 그대로, 같은 회사 목록이 다시 채워진다`, async () => {
    const h = await shown();
    h.handlers.organization = () => fail(errorKey);
    const epoch = h.controller.state().epoch;
    assert.equal(await h.controller.switchOrganization('org9'), 'unavailable');
    await h.settle();
    assert.equal(h.controller.state().epoch, epoch);
    filled(h, 'org1');
    assert.equal(h.live[h.live.length - 1], 'start:t:org1');
  });
}

test('회사 바꾸기 응답을 잃고 /me 가 같은 회사를 말한다 — 다시 채워진다', async () => {
  const h = await shown();
  h.handlers.organization = () => NETWORK;
  assert.equal(await h.controller.switchOrganization('org9'), 'failed');
  await h.settle();
  filled(h, 'org1');
});

test('회사 바꾸기 응답을 잃었는데 실제로는 바뀌었다 — 새 회사 목록으로 채운다', async () => {
  const h = await shown();
  h.handlers.organization = () => {
    h.setOrg('org2');
    return NETWORK;
  };
  assert.equal(await h.controller.switchOrganization('org2'), 'ok');
  await h.settle();
  filled(h, 'org2');
});

test('회사 바꾸기 401 — 로그아웃되고 스토어는 빈 채로 아무것도 부르지 않는다', async () => {
  const h = await shown();
  h.handlers.organization = () => fail('unauthorized');
  assert.equal(await h.controller.switchOrganization('org2'), 'failed');
  await h.settle();
  const before = h.listCalls();
  assert.equal(h.controller.state().phase.kind, 'signed-out');
  assert.equal(h.store.getState().organizationId, null);
  h.gate.sync();
  await h.settle();
  assert.equal(h.listCalls(), before);
});

test('회사 바꾸기도 /me 도 연결 문제 — 연결 안 됨 화면인 동안은 부르지 않고, 돌아오면 다시 채운다', async () => {
  const h = await shown();
  h.handlers.organization = () => NETWORK;
  const me = h.handlers.me;
  h.handlers.me = () => NETWORK;
  assert.equal(await h.controller.switchOrganization('org2'), 'failed');
  await h.settle();
  assert.equal(h.controller.state().phase.kind, 'unreachable');
  const before = h.listCalls();
  h.gate.sync();
  await h.settle();
  assert.equal(h.listCalls(), before);
  h.handlers.me = me;
  await h.controller.reload();
  await h.settle();
  filled(h, 'org1');
});

test('메시지 API 가 401 인데 조용한 확인(/me)이 연결 문제 — 세션이 그대로면 다시 들어가 「연결 안 됨 · 다시」를 보여 준다', async () => {
  const h = await shown();
  const list = h.handlers['guest-messages'];
  h.handlers['guest-messages'] = () => fail('unauthorized');
  h.handlers.me = () => NETWORK;
  await h.store.reload();
  await h.settle();
  assert.equal(h.controller.state().phase.kind, 'ready');
  // 두 번째 401 부터는 되풀이하지 않고 오류 화면에 선다.
  assert.equal(h.store.getState().organizationId, 'org1');
  assert.equal(h.store.getState().listPhase, 'error');
  const calls = h.listCalls();
  await h.settle();
  assert.equal(h.listCalls(), calls);
  // 「다시 불러오기」로 돌아온다.
  h.handlers['guest-messages'] = list;
  await h.store.reload();
  await h.settle();
  filled(h, 'org1');
});

test('메시지 API 401 한 번 뒤 /me 는 괜찮다 — 한 번 다시 들어가 채운다', async () => {
  const h = await shown();
  const list = h.handlers['guest-messages'];
  let once = true;
  h.handlers['guest-messages'] = (request) => {
    if (!once) return list(request);
    once = false;
    return fail('unauthorized');
  };
  await h.store.reload();
  await h.settle();
  filled(h, 'org1');
});

test('화면을 보고 있지 않으면 비워진 채로 둔다 — 다시 보일 때 채운다', async () => {
  const h = await shown();
  h.gate.want(false);
  h.handlers.organization = () => fail('forbidden');
  await h.controller.switchOrganization('org9');
  await h.settle();
  assert.equal(h.store.getState().organizationId, null);
  h.gate.want(true);
  await h.settle();
  filled(h, 'org1');
});

test('403 으로 막힌 화면은 세션이 바뀔 때마다 다시 부르지 않는다(되풀이 없음)', async () => {
  const h = await shown();
  h.handlers['guest-messages'] = () => fail('forbidden');
  await h.store.reload();
  await h.settle();
  assert.equal(h.store.getState().listPhase, 'denied');
  const calls = h.listCalls();
  await h.controller.refreshQuietly();
  h.gate.sync();
  await h.settle();
  assert.equal(h.listCalls(), calls);
});

// ── 끝내는 중 ───────────────────────────────────────────────────────────────────────────────────

test('로그아웃을 기다리는 동안(웹 로그아웃 대기)에는 세션이 바뀌어도 앞 회사로 다시 들어가지 않는다', async () => {
  const h = await shown();
  h.controller.webEvent({ type: 'loaded', url: 'https://app.example.com/auth/app-session' });
  h.controller.webEvent({ type: 'loaded', url: 'https://app.example.com/mobile' });
  await h.settle();
  const web = deferred<void>();
  const before = h.listCalls();
  const leaving = h.controller.logout(() => web.promise);
  await h.settle();
  assert.equal(h.controller.state().phase.kind, 'ready');
  assert.equal(h.controller.state().ending, true);
  h.controller.retryHandoff();
  h.gate.sync();
  assert.equal(h.gate.open('c1'), false);
  await h.settle();
  assert.equal(h.listCalls(), before);
  assert.equal(h.store.getState().organizationId, null);
  web.resolve();
  await leaving;
  await h.settle();
  assert.equal(h.controller.state().phase.kind, 'signed-out');
  assert.equal(h.controller.state().ending, false);
  assert.equal(h.listCalls(), before);
});

test('끝내기가 중간에 실패해 세션이 남으면 — 끝난 뒤 화면이 다시 채워진다', async () => {
  const session = { phase: { kind: 'ready', me: meOf('a', 'org1') }, switching: false, ending: true } as never as { phase: never; switching: boolean; ending: boolean };
  const entered: string[] = [];
  let organizationId: string | null = null;
  const gate = createMessagesGate({
    store: { enter: (id: string) => void (entered.push(id), (organizationId = id)), getState: () => ({ organizationId }) as never, openThread: () => undefined },
    session: () => session,
  });
  gate.want(true);
  gate.sync();
  assert.deepEqual(entered, []);
  session.ending = false;
  gate.sync();
  assert.deepEqual(entered, ['org1']);
});

test('링크로 온 대화도 문지기를 거친다 — 회사 바꾸는 중이면 열지 않고, 준비됐으면 들어가서 연다', async () => {
  const session = { phase: { kind: 'ready', me: meOf('a', 'org1') }, switching: true, ending: false } as never as { phase: never; switching: boolean; ending: boolean };
  const log: string[] = [];
  let organizationId: string | null = null;
  const gate = createMessagesGate({
    store: { enter: (id: string) => void (log.push(`enter:${id}`), (organizationId = id)), getState: () => ({ organizationId }) as never, openThread: (id: string) => void log.push(`open:${id}`) },
    session: () => session,
  });
  assert.equal(gate.open('c1'), false);
  assert.deepEqual(log, []);
  session.switching = false;
  assert.equal(gate.open('c1'), true);
  assert.equal(gate.open('c2'), true);
  assert.deepEqual(log, ['enter:org1', 'open:c1', 'open:c2']);
});
