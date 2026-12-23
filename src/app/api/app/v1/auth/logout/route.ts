import { authenticateAppToken } from "@/lib/app-api/auth";
import { parseLogoutRequest } from "@/lib/app-api/contract/auth";
import { appError, appJson, readJsonBody } from "@/lib/app-api/respond";
import { buildAppSessionForUser } from "@/lib/app-api/session-core";
import { closeTokenSession, createAppAuthClient } from "@/lib/app-api/supabase";
import { logAccountEventFor } from "@/lib/activity-log-login";
import { hasOrganizationContext } from "@/lib/session-context";

export const dynamic = "force-dynamic";

/** 이 토큰이 진짜이고 아직 살아 있으면 주인의 id. 만료 · 위조 · 확인 실패면 null(닫을 것이 없다). */
async function tokenOwner(accessToken: string): Promise<string | null> {
  try {
    const { data, error } = await createAppAuthClient().auth.getClaims(accessToken);
    const sub = data?.claims?.sub;
    return !error && typeof sub === "string" ? sub : null;
  } catch {
    return null;
  }
}

async function logLogout(userId: string, email: string | null): Promise<void> {
  try {
    // 회사가 없는 계정은 남길 곳이 없다.
    const session = await buildAppSessionForUser({ userId, email });
    if (session && hasOrganizationContext(session)) {
      await logAccountEventFor({ organizationId: session.organization.id, userId }, "account.logout");
    }
  } catch (error) {
    console.error("[app-api] logout log failed", { name: error instanceof Error ? error.name : "unknown" });
  }
}

/**
 * 앱 로그아웃 — 이 토큰의 세션만 닫는다(`scope: local`, 다른 기기는 그대로). 몸통에 아직 쓰지 않은 웹 화면용 토큰이 있으면
 * 그 세션도 닫는다. **여러 번 불러도 같다**: 이미 끝난 · 만료된 토큰이면 닫을 것이 없으므로 성공으로 답한다.
 *
 * - 로그아웃 기록은 **이번 호출이 앱 세션을 실제로 닫았을 때만** 남긴다(다시 불러도 줄이 늘지 않는다).
 * - 웹 화면용 토큰: 앱 토큰이 살아 있으면 **같은 사람** 것일 때만 닫는다(남의 토큰을 실어 그 사람 세션을 닫지 못하게).
 *   앱 토큰이 이미 죽었으면 웹 토큰 자체가 진짜인지만 확인하고 닫는다 — 그 토큰을 가진 쪽이 그 세션을 닫는 것이다.
 */
export async function POST(request: Request) {
  const body = await readJsonBody(request);
  const parsed = body.ok ? parseLogoutRequest(body.value) : null;
  if (!parsed?.ok) return appError("invalid_request");
  const webToken = parsed.value.webAccessToken;

  const authenticated = await authenticateAppToken(request, "read");
  if (!authenticated.ok) {
    // 확인 자체를 못 했으면(503) 그대로 알려 앱이 다시 부르게. 계정 정지처럼 토큰은 살아 있는 경우도 그대로.
    if (authenticated.response.status !== 401) return authenticated.response;
    // 앱 토큰이 이미 죽었다 = 앱 세션은 로그아웃된 것과 같다. 남은 웹 화면용 세션만 닫는다.
    if (webToken && (await tokenOwner(webToken)) && (await closeTokenSession(webToken)) === "error") {
      return appError("unavailable");
    }
    return appJson({ ok: true });
  }
  const { userId, email, accessToken } = authenticated.value;

  const closeWeb = Boolean(webToken) && webToken !== accessToken && (await tokenOwner(webToken as string)) === userId;
  const [app, web] = await Promise.all([
    closeTokenSession(accessToken),
    closeWeb ? closeTokenSession(webToken as string) : ("gone" as const),
  ]);
  if (app === "closed") await logLogout(userId, email);
  return app === "error" || web === "error" ? appError("unavailable") : appJson({ ok: true });
}
