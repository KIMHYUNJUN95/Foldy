// 로그인 응답 → 화면이 할 일. 순수 로직. 설계 §4-1 의 상태를 모두 다룬다.
import type { ApiResult } from './api';
import type { AppApiErrorKey, AppMeSuccess } from './contract';
import { parseLogin, parseMe, type ParsedLogin } from './parse';

export type BlockReason = 'locked' | 'suspended' | 'removed' | 'disabled' | 'operator_only';

export type LoginMessage =
  | { key: 'invalid' }
  | { key: 'email_not_confirmed' }
  | { key: 'captcha_required' }
  | { key: 'captcha_failed' }
  | { key: 'ip_limited'; minutes: number }
  | { key: 'rate_limited'; minutes: number }
  | { key: 'unavailable' }
  | { key: 'network' }
  /** 이 기기에 로그인을 저장하지 못했거나 앞 사람의 것을 지우지 못했다. */
  | { key: 'storage' }
  | { key: 'generic' };

export type LoginOutcome =
  | { kind: 'signed-in'; login: ParsedLogin }
  /** 보안 문자 화면을 띄운 뒤 다시 시도. */
  | { kind: 'captcha' }
  | { kind: 'message'; message: LoginMessage }
  | { kind: 'blocked'; reason: BlockReason }
  | { kind: 'maintenance' };

const DEFAULT_MINUTES = 10;
const MAX_MINUTES = 60;

/** 남은 시간(초) → 안내할 분. 웹(src/lib/auth-errors.ts)과 같이 1~60분, 모르면 10분. */
export function retryMinutes(retryAfterSeconds: number | null | undefined): number {
  if (typeof retryAfterSeconds !== 'number' || !Number.isFinite(retryAfterSeconds) || retryAfterSeconds <= 0) {
    return DEFAULT_MINUTES;
  }
  return Math.min(MAX_MINUTES, Math.max(1, Math.ceil(retryAfterSeconds / 60)));
}

const BLOCKED: Partial<Record<AppApiErrorKey, BlockReason>> = {
  locked: 'locked',
  suspended: 'suspended',
  removed: 'removed',
  disabled: 'disabled',
  operator_only: 'operator_only',
};

export function loginOutcome(result: ApiResult<unknown>): LoginOutcome {
  if (result.kind === 'ok') {
    const login = parseLogin(result.data);
    return login ? { kind: 'signed-in', login } : { kind: 'message', message: { key: 'generic' } };
  }
  if (result.kind === 'maintenance') return { kind: 'maintenance' };
  if (result.kind === 'network' || result.kind === 'aborted') return { kind: 'message', message: { key: 'network' } };
  const blocked = BLOCKED[result.errorKey];
  if (blocked) return { kind: 'blocked', reason: blocked };
  switch (result.errorKey) {
    case 'captcha_required':
      return { kind: 'captcha' };
    case 'captcha_failed':
      return { kind: 'message', message: { key: 'captcha_failed' } };
    case 'invalid':
      return { kind: 'message', message: { key: 'invalid' } };
    case 'email_not_confirmed':
      return { kind: 'message', message: { key: 'email_not_confirmed' } };
    case 'ip_limited':
      return { kind: 'message', message: { key: 'ip_limited', minutes: retryMinutes(result.retryAfterSeconds) } };
    case 'rate_limited':
      return { kind: 'message', message: { key: 'rate_limited', minutes: retryMinutes(result.retryAfterSeconds) } };
    case 'unavailable':
      return { kind: 'message', message: { key: 'unavailable' } };
    default:
      return { kind: 'message', message: { key: 'generic' } };
  }
}

/** 로그인 뒤 · 앱을 다시 켠 뒤 `/me` 응답 → 다음 화면. */
export type MeOutcome =
  | { kind: 'ready'; me: AppMeSuccess }
  /** 프로필 · 회사 참여가 남았다 — 앱 안 웹 화면에서 이어 한다. */
  | { kind: 'onboarding' }
  | { kind: 'blocked'; reason: BlockReason }
  /** 세션이 끝났다 — 로그인 화면으로. */
  | { kind: 'signed-out' }
  | { kind: 'maintenance' }
  /** 연결 실패 · 읽을 수 없는 응답 — 토큰은 그대로 두고 다시 시도. */
  | { kind: 'unreachable' };

export function meOutcome(result: ApiResult<unknown>): MeOutcome {
  if (result.kind === 'ok') {
    const me = parseMe(result.data);
    return me ? { kind: 'ready', me } : { kind: 'unreachable' };
  }
  if (result.kind === 'maintenance') return { kind: 'maintenance' };
  if (result.kind === 'network' || result.kind === 'aborted') return { kind: 'unreachable' };
  const blocked = BLOCKED[result.errorKey];
  if (blocked) return { kind: 'blocked', reason: blocked };
  if (result.errorKey === 'needs_profile' || result.errorKey === 'needs_membership') return { kind: 'onboarding' };
  if (result.errorKey === 'unauthorized' || result.errorKey === 'invalid') return { kind: 'signed-out' };
  return { kind: 'unreachable' };
}
