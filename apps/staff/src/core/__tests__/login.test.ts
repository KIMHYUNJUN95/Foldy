import assert from 'node:assert/strict';
import test from 'node:test';
import { meOf, tokens as tokensOf } from './helpers.ts';

import type { ApiResult } from '../api.ts';
import { APP_API_ERROR_STATUS, type AppApiErrorKey, type AppLoginSuccess } from '../contract.ts';
import { loginOutcome, meOutcome, retryMinutes } from '../login.ts';

const tokens = tokensOf('a');
const success = (status: AppLoginSuccess['status']): ApiResult<AppLoginSuccess> => ({
  kind: 'ok',
  data: { ok: true, status, app: tokens, web: tokens, webPath: status === 'ready' ? '/mobile' : '/onboarding' },
});
const error = (errorKey: AppApiErrorKey, retryAfterSeconds: number | null = null): ApiResult<AppLoginSuccess> => ({
  kind: 'error',
  errorKey,
  retryAfterSeconds,
});

test('토큰을 받는 세 상태', () => {
  for (const status of ['ready', 'needs_profile', 'needs_membership'] as const) {
    const outcome = loginOutcome(success(status));
    assert.equal(outcome.kind, 'signed-in');
  }
  const broken = { kind: 'ok', data: { ok: true, status: 'ready' } } as unknown as ApiResult<AppLoginSuccess>;
  assert.deepEqual(loginOutcome(broken), { kind: 'message', message: { key: 'generic' } });
});

test('로그인 오류 — 설계 §4-1 의 상태 모두', () => {
  assert.deepEqual(loginOutcome(error('invalid')), { kind: 'message', message: { key: 'invalid' } });
  assert.deepEqual(loginOutcome(error('email_not_confirmed')), { kind: 'message', message: { key: 'email_not_confirmed' } });
  assert.deepEqual(loginOutcome(error('captcha_required')), { kind: 'captcha' });
  assert.deepEqual(loginOutcome(error('captcha_failed')), { kind: 'message', message: { key: 'captcha_failed' } });
  assert.deepEqual(loginOutcome(error('ip_limited', 125)), { kind: 'message', message: { key: 'ip_limited', minutes: 3 } });
  assert.deepEqual(loginOutcome(error('rate_limited')), { kind: 'message', message: { key: 'rate_limited', minutes: 10 } });
  assert.deepEqual(loginOutcome(error('unavailable')), { kind: 'message', message: { key: 'unavailable' } });
  for (const reason of ['locked', 'suspended', 'removed', 'disabled', 'operator_only'] as const) {
    assert.deepEqual(loginOutcome(error(reason)), { kind: 'blocked', reason });
  }
  assert.deepEqual(loginOutcome({ kind: 'maintenance' }), { kind: 'maintenance' });
  assert.deepEqual(loginOutcome({ kind: 'network' }), { kind: 'message', message: { key: 'network' } });
});

test('계약의 모든 오류 키가 어떤 결과로든 떨어진다(죽지 않는다)', () => {
  for (const key of Object.keys(APP_API_ERROR_STATUS) as AppApiErrorKey[]) {
    assert.ok(loginOutcome(error(key)).kind);
    assert.ok(meOutcome(error(key)).kind);
  }
});

test('남은 시간 안내 — 1~60분, 모르면 10분', () => {
  assert.equal(retryMinutes(null), 10);
  assert.equal(retryMinutes(0), 10);
  assert.equal(retryMinutes(1), 1);
  assert.equal(retryMinutes(61), 2);
  assert.equal(retryMinutes(99999), 60);
});

test('/me 결과 → 다음 화면', () => {
  assert.deepEqual(meOutcome({ kind: 'ok', data: meOf('a', 'o') }), { kind: 'ready', me: meOf('a', 'o') });
  assert.deepEqual(meOutcome(error('needs_profile')), { kind: 'onboarding' });
  assert.deepEqual(meOutcome(error('needs_membership')), { kind: 'onboarding' });
  assert.deepEqual(meOutcome(error('unauthorized')), { kind: 'signed-out' });
  assert.deepEqual(meOutcome(error('suspended')), { kind: 'blocked', reason: 'suspended' });
  assert.deepEqual(meOutcome(error('operator_only')), { kind: 'blocked', reason: 'operator_only' });
  assert.deepEqual(meOutcome({ kind: 'maintenance' }), { kind: 'maintenance' });
  // 연결 실패 · 서버 오류로는 로그아웃하지 않는다.
  assert.deepEqual(meOutcome({ kind: 'network' }), { kind: 'unreachable' });
  assert.deepEqual(meOutcome(error('unavailable')), { kind: 'unreachable' });
  assert.deepEqual(meOutcome(error('failed')), { kind: 'unreachable' });
});
