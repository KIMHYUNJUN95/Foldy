import assert from 'node:assert/strict';
import test from 'node:test';

import type { AppSessionTokens } from '../contract.ts';
import { classifyRefreshFailure, createRefresher, isExpiring, type ExchangeResult } from '../refresh.ts';
import { deferred, tick } from './helpers.ts';

function harness(initial: AppSessionTokens | null, exchange: (refreshToken: string) => Promise<ExchangeResult>) {
  const state = { stored: initial, generation: 1 };
  const calls: string[] = [];
  const discarded: string[] = [];
  const refresher = createRefresher({
    load: () => (state.stored ? { tokens: state.stored, generation: state.generation } : null),
    save: async (tokens, generation) => {
      if (generation !== state.generation) return false;
      state.stored = tokens;
      return true;
    },
    discard: (tokens) => discarded.push(tokens.refreshToken),
    exchange: (refreshToken) => {
      calls.push(refreshToken);
      return exchange(refreshToken);
    },
  });
  return { refresher, calls, discarded, state };
}

const OLD: AppSessionTokens = { accessToken: 'a1', refreshToken: 'r1', expiresAt: 1000 };
const NEW: AppSessionTokens = { accessToken: 'a2', refreshToken: 'r2', expiresAt: 5000 };
const OTHER: AppSessionTokens = { accessToken: 'b1', refreshToken: 'rb1', expiresAt: 1000 };

test('동시에 여러 번 불러도 갱신은 한 번', async () => {
  const wait = deferred<ExchangeResult>();
  const h = harness(OLD, () => wait.promise);
  const all = Promise.all([h.refresher.refresh('a1'), h.refresher.refresh('a1'), h.refresher.refresh('a1')]);
  await tick();
  wait.resolve({ kind: 'ok', tokens: NEW });
  assert.deepEqual(await all, ['ok', 'ok', 'ok']);
  assert.deepEqual(h.calls, ['r1']);
  assert.deepEqual(h.state.stored, NEW);
});

test('늦게 온 갱신 — 그 사이 사람이 바뀌었으면 버리고 서버에서 닫는다', async () => {
  const wait = deferred<ExchangeResult>();
  const h = harness(OLD, () => wait.promise);
  const late = h.refresher.refresh('a1');
  await tick();
  h.state.generation = 2;
  h.state.stored = OTHER;
  wait.resolve({ kind: 'ok', tokens: NEW });
  assert.equal(await late, 'stale');
  assert.deepEqual(h.state.stored, OTHER);
  assert.deepEqual(h.discarded, ['r2']);
});

test('앞 사람의 갱신이 도는 중이어도 새 사람은 자기 토큰으로 갱신한다', async () => {
  const waits = [deferred<ExchangeResult>(), deferred<ExchangeResult>()];
  let index = 0;
  const h = harness(OLD, () => waits[index++].promise);
  const late = h.refresher.refresh('a1');
  h.state.generation = 2;
  h.state.stored = OTHER;
  const mine = h.refresher.refresh('b1');
  waits[0].resolve({ kind: 'rejected' });
  waits[1].resolve({ kind: 'ok', tokens: { ...NEW, refreshToken: 'rb2' } });
  assert.equal(await late, 'stale');
  assert.equal(await mine, 'ok');
  assert.deepEqual(h.calls, ['r1', 'rb1']);
  assert.equal(h.state.stored?.refreshToken, 'rb2');
});

test('늦게 온 401 — 이미 새 토큰이면 다시 바꾸지 않는다', async () => {
  const h = harness(NEW, async () => ({ kind: 'rejected' }));
  assert.equal(await h.refresher.refresh('a1'), 'ok');
  assert.deepEqual(h.calls, []);
});

test('거절과 연결 실패를 나눈다 — 둘 다 저장된 토큰은 그대로', async () => {
  const rejected = harness(OLD, async () => ({ kind: 'rejected' }));
  assert.equal(await rejected.refresher.refresh('a1'), 'rejected');
  assert.deepEqual(rejected.state.stored, OLD);
  const offline = harness(OLD, async () => ({ kind: 'network' }));
  assert.equal(await offline.refresher.refresh('a1'), 'network');
  assert.deepEqual(offline.state.stored, OLD);
  const thrown = harness(OLD, async () => {
    throw new Error('boom');
  });
  assert.equal(await thrown.refresher.refresh('a1'), 'network');
  assert.equal(await harness(null, async () => ({ kind: 'rejected' })).refresher.refresh(), 'missing');
});

test('실패한 뒤에는 다음 갱신을 다시 시도한다', async () => {
  let attempt = 0;
  const h = harness(OLD, async () => (++attempt === 1 ? { kind: 'network' } : { kind: 'ok', tokens: NEW }));
  assert.equal(await h.refresher.refresh('a1'), 'network');
  assert.equal(await h.refresher.refresh('a1'), 'ok');
  assert.deepEqual(h.calls, ['r1', 'r1']);
});

test('곧 끝날 때만 미리 갱신한다', async () => {
  assert.equal(isExpiring({ expiresAt: 1000 }, 900_000), false);
  assert.equal(isExpiring({ expiresAt: 1000 }, 940_000), true);
  assert.equal(isExpiring({ expiresAt: 1000 }, 2_000_000), true);
  assert.equal(isExpiring({ expiresAt: null }, 2_000_000), false);
  const fresh = harness(OLD, async () => ({ kind: 'ok', tokens: NEW }));
  assert.equal(await fresh.refresher.ensureFresh(100_000), 'ok');
  assert.deepEqual(fresh.calls, []);
  const stale = harness(OLD, async () => ({ kind: 'ok', tokens: NEW }));
  assert.equal(await stale.refresher.ensureFresh(990_000), 'ok');
  assert.deepEqual(stale.calls, ['r1']);
});

test('인증 서버 응답 판정 — 400 · 401 · 403 만 거절', () => {
  for (const status of [400, 401, 403]) assert.equal(classifyRefreshFailure(status), 'rejected');
  for (const status of [0, 429, 500, 502, 503, 504, null, undefined]) assert.equal(classifyRefreshFailure(status), 'network');
});

test('방금 갱신했으면 끝나는 때가 여전히 창 안이어도(기기 시계가 앞섬) 60초 동안은 다시 바꾸지 않는다 — 401 은 그대로 바꾼다', async () => {
  let n = 1;
  // 새 토큰도 기기 시계로는 이미 끝나 있다.
  const h = harness(OLD, async () => ({ kind: 'ok', tokens: { accessToken: `a${++n}`, refreshToken: `r${n}`, expiresAt: 1000 } }));
  const NOW = 5_000_000;
  assert.equal(await h.refresher.ensureFresh(NOW), 'ok');
  assert.equal(await h.refresher.ensureFresh(NOW + 1_000), 'ok');
  assert.equal(await h.refresher.ensureFresh(NOW + 59_000, 120), 'ok');
  assert.deepEqual(h.calls, ['r1']);
  assert.equal(await h.refresher.ensureFresh(NOW + 60_000), 'ok');
  assert.deepEqual(h.calls, ['r1', 'r2']);
  // 서버가 401 로 거절한 토큰은 창과 상관없이 바로 바꾼다.
  assert.equal(await h.refresher.refresh('a3'), 'ok');
  assert.deepEqual(h.calls, ['r1', 'r2', 'r3']);
  // 사람이 바뀌면 앞 사람의 「방금」은 쓰지 않는다.
  h.state.generation = 2;
  h.state.stored = OTHER;
  assert.equal(await h.refresher.ensureFresh(NOW + 61_000), 'ok');
  assert.deepEqual(h.calls, ['r1', 'r2', 'r3', 'rb1']);
});
