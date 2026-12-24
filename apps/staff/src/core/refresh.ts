// 토큰 갱신 — 한 번에 하나만(single-flight). 순수 로직: 저장 · 교환은 밖에서 넣는다.
// 「거절」(다시 로그인)과 「연결 실패」(오프라인 — 로그아웃하지 않음)를 나눈다. 토큰 값은 오류 · 로그에 싣지 않는다.
import type { AppSessionTokens } from './contract';

export type ExchangeResult = { kind: 'ok'; tokens: AppSessionTokens } | { kind: 'rejected' } | { kind: 'network' };

/** `stale` — 도는 사이 로그인 · 로그아웃으로 사람이 바뀌었다. 결과를 버렸다. */
export type RefreshOutcome = 'ok' | 'rejected' | 'network' | 'missing' | 'stale';

export type RefresherDeps = {
  /** 지금 토큰과 세대(로그인 · 로그아웃마다 오르는 번호). */
  load: () => { tokens: AppSessionTokens; generation: number } | null;
  /** 세대가 그대로일 때만 저장한다. 버렸으면 false. */
  save: (tokens: AppSessionTokens, generation: number) => Promise<boolean>;
  exchange: (refreshToken: string) => Promise<ExchangeResult>;
  /** 버린 새 토큰 — 서버에서 닫아 본다(기다리지 않는다). */
  discard: (tokens: AppSessionTokens) => void;
};

export type Refresher = {
  /**
   * 갱신한다. `usedAccessToken` 은 방금 401 을 받은 토큰 — 그 사이 다른 요청이 이미 갱신했다면 다시 바꾸지 않는다
   * (갱신 토큰은 한 번 쓰면 끝이라 두 번 바꾸면 둘째가 거절된다).
   */
  refresh: (usedAccessToken?: string | null) => Promise<RefreshOutcome>;
  /** 끝났거나 곧 끝나면 갱신한다. 넉넉하면 아무것도 하지 않는다. */
  ensureFresh: (nowMs: number, skewSeconds?: number) => Promise<RefreshOutcome>;
};

/** 접근 토큰이 `skewSeconds` 안에 끝나는가. 끝나는 때를 모르면 갱신하지 않는다(401 이 오면 그때 한다). */
export function isExpiring(tokens: Pick<AppSessionTokens, 'expiresAt'>, nowMs: number, skewSeconds = 60): boolean {
  if (typeof tokens.expiresAt !== 'number' || !Number.isFinite(tokens.expiresAt)) return false;
  return tokens.expiresAt * 1000 - nowMs <= skewSeconds * 1000;
}

/** 미리 갱신에 성공한 뒤 다음 미리 갱신까지의 최소 간격. */
export const ENSURE_MIN_GAP_MS = 60_000;

export function createRefresher(deps: RefresherDeps): Refresher {
  // 세대마다 따로 — 앞 사람의 갱신이 도는 중이어도 새 사람은 그 결과를 기다리지 않는다.
  let inFlight: { generation: number; promise: Promise<RefreshOutcome> } | null = null;
  // 미리 갱신에 방금 성공했다 — 기기 시계가 앞서 있거나 토큰 수명이 짧아 새 토큰도 「곧 끝남」으로 보이면, 부를 때마다
  // 또 바꾸게 된다. 이 동안은 다시 바꾸지 않는다(서버가 401 로 거절한 토큰은 `refresh()` 가 그대로 바꾼다).
  let ensured: { generation: number; at: number } | null = null;

  async function run(tokens: AppSessionTokens, generation: number): Promise<RefreshOutcome> {
    let result: ExchangeResult;
    try {
      result = await deps.exchange(tokens.refreshToken);
    } catch {
      result = { kind: 'network' };
    }
    if (result.kind !== 'ok') return deps.load()?.generation === generation ? result.kind : 'stale';
    if (await deps.save(result.tokens, generation)) return 'ok';
    deps.discard(result.tokens);
    return 'stale';
  }

  async function refresh(usedAccessToken?: string | null): Promise<RefreshOutcome> {
    const current = deps.load();
    if (!current) return 'missing';
    if (inFlight?.generation === current.generation) return inFlight.promise;
    if (usedAccessToken && current.tokens.accessToken !== usedAccessToken) return 'ok';
    const flight = {
      generation: current.generation,
      promise: run(current.tokens, current.generation).finally(() => {
        if (inFlight === flight) inFlight = null;
      }),
    };
    inFlight = flight;
    return flight.promise;
  }

  async function ensureFresh(nowMs: number, skewSeconds = 60): Promise<RefreshOutcome> {
    const current = deps.load();
    if (!current) return 'missing';
    if (inFlight?.generation === current.generation) return inFlight.promise;
    if (!isExpiring(current.tokens, nowMs, skewSeconds)) return 'ok';
    if (ensured?.generation === current.generation && nowMs >= ensured.at && nowMs - ensured.at < ENSURE_MIN_GAP_MS) return 'ok';
    const outcome = await refresh(null);
    if (outcome === 'ok') ensured = { generation: current.generation, at: nowMs };
    return outcome;
  }

  return { refresh, ensureFresh };
}

/** Supabase 인증 서버의 갱신 응답 상태로 판정 — 400 · 401 · 403 만 거절, 나머지(연결 · 5xx · 429)는 연결 실패. */
export function classifyRefreshFailure(status: number | null | undefined): 'rejected' | 'network' {
  return status === 400 || status === 401 || status === 403 ? 'rejected' : 'network';
}
