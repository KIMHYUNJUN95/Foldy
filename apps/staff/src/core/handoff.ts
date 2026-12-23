// 웹 화면 로그인 넘기기의 단계 — 확인 중 → 넘기는 중 → 들어감. 순수 로직.
// Android 는 같은 화면의 「열림」 신호를 두 번 보낸다(설계 §7-0) — 단계가 맞지 않는 신호는 무시한다.
// 「들어간 뒤」의 로그인 주소만 로그아웃으로 본다. 그 전의 로그인 주소는 넘기기 실패다.
import { classifyNavigation } from './urls';

export type HandoffStage =
  /** `/auth/app-session` 을 전용 헤더와 함께 열고 200 을 기다린다. */
  | 'checking'
  /** 쿠키가 심겼다 — `/mobile` 화면을 여는 중. */
  | 'moving'
  /** 우리 화면이 열렸다. 웹 화면용 토큰을 지워도 된다. */
  | 'entered'
  /** 서버가 거절했다(403 · 401) — 다시 로그인. */
  | 'rejected'
  /** 서버에 닿지 못했다(연결 · 시간 초과 · 429 · 404 · 5xx) — 다시 시도. */
  | 'unreachable';

export type HandoffEvent =
  | { type: 'http-error'; url: string; status: number }
  | { type: 'load-error'; url: string }
  | { type: 'loaded'; url: string }
  /** 정한 시간 안에 끝나지 않았다. */
  | { type: 'timeout' };

/** 넘기기 한 번(토큰 준비 → 쿠키 → 첫 화면)의 제한 시간. */
export const HANDOFF_TIMEOUT_MS = 30_000;

export type HandoffEffect = 'open-app' | 'entered' | 'logout' | null;

export function isHandoffDone(stage: HandoffStage): boolean {
  return stage === 'entered';
}

export function handoffStep(
  stage: HandoffStage,
  event: HandoffEvent,
  origin: string,
): { stage: HandoffStage; effect: HandoffEffect } {
  const keep = { stage, effect: null } as const;
  if (event.type === 'timeout') return stage === 'checking' || stage === 'moving' ? { stage: 'unreachable', effect: null } : keep;
  const nav = classifyNavigation(event.url, origin);

  if (stage === 'checking') {
    if (nav.kind !== 'handoff') return keep;
    if (event.type === 'http-error') {
      // 거절은 서버가 약속한 403(과 401)뿐이다. 나머지는 잠깐 안 되는 것이라 로그인을 버리지 않는다.
      return { stage: event.status === 401 || event.status === 403 ? 'rejected' : 'unreachable', effect: null };
    }
    if (event.type === 'load-error') return { stage: 'unreachable', effect: null };
    return { stage: 'moving', effect: 'open-app' };
  }

  if (stage === 'moving') {
    // 넘기기 주소의 늦은 신호(둘째 「열림」)는 무시한다.
    if (nav.kind === 'handoff' || nav.kind === 'internal') return keep;
    if (nav.kind === 'login') return { stage: 'rejected', effect: null };
    if (nav.kind !== 'app') return keep;
    if (event.type === 'http-error') return event.status >= 500 ? { stage: 'unreachable', effect: null } : keep;
    if (event.type === 'load-error') return { stage: 'unreachable', effect: null };
    return { stage: 'entered', effect: 'entered' };
  }

  if (stage === 'entered') {
    return nav.kind === 'login' ? { stage, effect: 'logout' } : keep;
  }

  return keep;
}
