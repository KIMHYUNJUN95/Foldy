// 갱신 토큰 → 새 토큰. supabase-js 로 바꾸되 자동 저장 · 자동 갱신은 끈다 — 저장은 tokenStore, 한 번에 하나만은 core/refresh 가 맡는다.
// 앱 세션과 웹 화면용 세션은 서로 다른 세션이라 클라이언트도 따로 만든다(한쪽 갱신이 다른 쪽 메모리를 덮지 않게).
import { createClient, isAuthRetryableFetchError } from '@supabase/supabase-js';

import type { AppConfig } from '../core/config';
import { API_TIMEOUT_MS } from '../core/api';
import { classifyRefreshFailure, type ExchangeResult } from '../core/refresh';

/** 갱신에도 제한 시간(몸통을 읽는 동안까지) — 멈춘 연결 하나가 모든 요청을 세우지 않게. 시간 초과는 연결 실패로 돌아온다. */
const timedFetch: typeof fetch = (input, init) => {
  const controller = new AbortController();
  // 끝난 뒤의 취소는 아무 일도 하지 않으므로 타이머를 따로 지우지 않는다.
  setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  return fetch(input, { ...init, credentials: 'omit', signal: controller.signal });
};

export function createRefreshExchange(config: AppConfig): (refreshToken: string) => Promise<ExchangeResult> {
  const client = createClient(config.supabaseUrl, config.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: timedFetch },
  });
  return async (refreshToken) => {
    try {
      const { data, error } = await client.auth.refreshSession({ refresh_token: refreshToken });
      if (error) {
        if (isAuthRetryableFetchError(error)) return { kind: 'network' };
        return { kind: classifyRefreshFailure(error.status) };
      }
      const session = data.session;
      if (!session?.access_token || !session.refresh_token) return { kind: 'network' };
      return {
        kind: 'ok',
        tokens: {
          accessToken: session.access_token,
          refreshToken: session.refresh_token,
          expiresAt: typeof session.expires_at === 'number' ? session.expires_at : null,
        },
      };
    } catch {
      return { kind: 'network' };
    }
  };
}
