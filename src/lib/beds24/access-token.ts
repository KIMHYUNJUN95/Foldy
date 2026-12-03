import { beds24Fetch, isBeds24RefusedResponse } from "@/lib/beds24/credit-ledger";
import { currentBeds24ApiEnv, currentBeds24Credential, type Beds24TokenState } from "@/lib/beds24/credential-context";

/**
 * Beds24 액세스 토큰 해석 + 프로세스 내 캐시.
 *
 * 리뷰 수집(`reviews-sync`)과 사후 재연결(`review-room-relink`)이 **같은 캐시**를 써야 한다 —
 * 각자 들고 있으면 한 요청 안에서 토큰 갱신이 두 번 일어나고, 갱신 자체가 실패 지점이 두 배가
 * 된다. 두 모듈이 서로를 import 하면 순환 참조가 되므로 여기로 뺐다.
 *
 * 토큰과 refreshToken 은 **절대 로그에 남기지 않는다.**
 */
export type { Beds24TokenState };

let cachedToken: { token: string; expiresAt: number } | null = null;

/** 토큰 갱신 요청의 시간 제한 — 발송의 401 다시 보내기가 POST 시간 제한 안에 끝나게(시간 초과는 refresh-request-error). */
export const BEDS24_TOKEN_REFRESH_TIMEOUT_MS = 5_000;

/** Beds24 가 토큰을 401 로 거절했을 때 — 캐시를 비워 다음 해석이 새로 받게(403 은 권한 부족이라 비우지 않는다). */
export function invalidateBeds24AccessToken(): void {
  cachedToken = null;
}

export async function resolveBeds24AccessToken(prefix = "beds24"): Promise<Beds24TokenState> {
  const credential = currentBeds24Credential();
  if (credential) return credential.resolveToken();
  const env = currentBeds24ApiEnv();
  if (!env) return { ok: false, skipped: `${prefix}:missing-env` };
  if (env.accessToken) return { ok: true, token: env.accessToken };
  if (!env.refreshToken) return { ok: false, skipped: `${prefix}:missing-token` };
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) {
    return { ok: true, token: cachedToken.token };
  }
  try {
    const response = await beds24Fetch(
      `${env.baseUrl.replace(/\/$/, "")}/authentication/token`,
      {
        method: "GET",
        headers: { accept: "application/json", refreshToken: env.refreshToken },
        cache: "no-store",
        signal: AbortSignal.timeout(BEDS24_TOKEN_REFRESH_TIMEOUT_MS),
      },
      { feature: "auth", action: "token.refresh", job: prefix },
    );
    // 우리 마지막 문이 막은 것(기본 회사가 아님 · 막음 범위)은 토큰 고장이 아니다 — 「토큰 무효」로 남기지 않는다.
    if (isBeds24RefusedResponse(response)) return { ok: false, skipped: `${prefix}:not-scoped` };
    if (!response.ok) {
      return {
        ok: false,
        skipped:
          response.status === 401 || response.status === 403
            ? `${prefix}:refresh-token-invalid`
            : `${prefix}:refresh-http-${response.status}`,
      };
    }
    const json = (await response.json()) as { token?: unknown; expiresIn?: unknown };
    const token = typeof json.token === "string" && json.token.trim() ? json.token.trim() : null;
    if (!token) return { ok: false, skipped: `${prefix}:refresh-missing-token` };
    const expiresIn =
      typeof json.expiresIn === "number" && Number.isFinite(json.expiresIn) ? json.expiresIn : 3600;
    cachedToken = { token, expiresAt: Date.now() + expiresIn * 1000 };
    return { ok: true, token };
  } catch {
    return { ok: false, skipped: `${prefix}:refresh-request-error` };
  }
}
