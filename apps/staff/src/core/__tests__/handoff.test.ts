import assert from 'node:assert/strict';
import test from 'node:test';

import { handoffStep, type HandoffEvent, type HandoffStage } from '../handoff.ts';

const ORIGIN = 'https://app.example.com';
const HANDOFF = `${ORIGIN}/auth/app-session`;
const HOME = `${ORIGIN}/mobile`;
const LOGIN = `${ORIGIN}/auth/login`;

function run(events: HandoffEvent[], start: HandoffStage = 'checking') {
  let stage = start;
  const effects: string[] = [];
  for (const event of events) {
    const next = handoffStep(stage, event, ORIGIN);
    stage = next.stage;
    if (next.effect) effects.push(next.effect);
  }
  return { stage, effects };
}

test('확인 중 → 넘기는 중 → 들어감', () => {
  assert.deepEqual(run([{ type: 'loaded', url: HANDOFF }, { type: 'loaded', url: HOME }]), {
    stage: 'entered',
    effects: ['open-app', 'entered'],
  });
});

test('Android 의 둘째 「열림」은 무시한다 — 화면을 두 번 열지 않는다', () => {
  assert.deepEqual(
    run([{ type: 'loaded', url: HANDOFF }, { type: 'loaded', url: HANDOFF }, { type: 'loaded', url: HOME }, { type: 'loaded', url: HOME }]),
    { stage: 'entered', effects: ['open-app', 'entered'] },
  );
});

test('넘기기 주소가 거절(403 · 401)되면 다시 로그인, 503 · 연결 실패면 다시 시도', () => {
  assert.equal(run([{ type: 'http-error', url: HANDOFF, status: 403 }]).stage, 'rejected');
  assert.equal(run([{ type: 'http-error', url: HANDOFF, status: 401 }]).stage, 'rejected');
  assert.equal(run([{ type: 'http-error', url: HANDOFF, status: 503 }]).stage, 'unreachable');
  assert.equal(run([{ type: 'load-error', url: HANDOFF }]).stage, 'unreachable');
});

test('넘기기의 429 · 404 · 5xx 는 거절이 아니라 다시 시도, 시간 초과도 다시 시도', () => {
  for (const status of [404, 408, 429, 500, 502]) {
    assert.equal(run([{ type: 'http-error', url: HANDOFF, status }]).stage, 'unreachable', String(status));
  }
  assert.equal(run([{ type: 'timeout' }]).stage, 'unreachable');
  assert.equal(run([{ type: 'loaded', url: HANDOFF }, { type: 'timeout' }]).stage, 'unreachable');
  assert.deepEqual(run([{ type: 'timeout' }], 'entered'), { stage: 'entered', effects: [] });
});

test('거절된 뒤 따라오는 「열림」으로 넘어가지 않는다', () => {
  assert.deepEqual(run([{ type: 'http-error', url: HANDOFF, status: 403 }, { type: 'loaded', url: HANDOFF }, { type: 'loaded', url: HOME }]), {
    stage: 'rejected',
    effects: [],
  });
});

test('들어가기 전의 로그인 화면은 로그아웃이 아니라 넘기기 실패', () => {
  assert.deepEqual(run([{ type: 'loaded', url: HANDOFF }, { type: 'loaded', url: LOGIN }]), { stage: 'rejected', effects: ['open-app'] });
  assert.deepEqual(run([{ type: 'loaded', url: LOGIN }]), { stage: 'checking', effects: [] });
});

test('들어간 뒤의 로그인 · 로그아웃 주소만 로그아웃', () => {
  assert.deepEqual(run([{ type: 'loaded', url: LOGIN }], 'entered'), { stage: 'entered', effects: ['logout'] });
  assert.deepEqual(run([{ type: 'loaded', url: `${ORIGIN}/auth/sign-out` }], 'entered'), { stage: 'entered', effects: ['logout'] });
  assert.deepEqual(run([{ type: 'loaded', url: `${ORIGIN}/mobile/tasks` }], 'entered'), { stage: 'entered', effects: [] });
  assert.deepEqual(run([{ type: 'loaded', url: 'https://evil.test/auth/login' }], 'entered'), { stage: 'entered', effects: [] });
});

test('넘기는 중 — 첫 화면이 안 열리면 다시 시도, 화면 안의 404 는 들어간 것으로 보지 않는다', () => {
  assert.equal(run([{ type: 'loaded', url: HANDOFF }, { type: 'load-error', url: HOME }]).stage, 'unreachable');
  assert.equal(run([{ type: 'loaded', url: HANDOFF }, { type: 'http-error', url: HOME, status: 503 }]).stage, 'unreachable');
  assert.equal(run([{ type: 'loaded', url: HANDOFF }, { type: 'http-error', url: HOME, status: 404 }]).stage, 'moving');
});
