import { parseGoogleLoginRequest } from "@/lib/app-api/contract/auth";
import { finishAppLogin, googleIdTokenSignInOnce, googleSignInErrorKey, openTwoSessions } from "@/lib/app-api/login-flow";
import { appError, appJson, readJsonBody } from "@/lib/app-api/respond";
import { takeRateLimit } from "@/lib/auth-attempt-limit";
import { clientIpFromHeaders } from "@/lib/client-ip";

export const dynamic = "force-dynamic";

/**
 * 앱 Google 로그인 — 앱이 네이티브 Google 로그인으로 받은 id 토큰을 보내면 서버가 인증 서버에 넘겨 세션 두 개(앱용 · 웹 화면용)를 연다.
 * 순서: 모양 확인 → IP 한도(10분 30번, 인증 서버를 부르기 **전에**) → id 토큰 로그인 두 번 → 비밀번호 로그인과 같은 상태 판정.
 * 쿠키를 읽지도 쓰지도 않는다. 이메일 잠금 세기(`auth_login_begin`)는 쓰지 않는다 — 틀릴 비밀번호가 없고, 잠긴 계정은
 * Access Token 훅과 `finishAppLogin` 의 잠금 표 확인이 막는다. 설계: docs/planning/23a-rn-r2-design.md §4-2.
 */
export async function POST(request: Request) {
  const body = await readJsonBody(request);
  const parsed = body.ok ? parseGoogleLoginRequest(body.value) : null;
  if (!parsed?.ok) return appError("invalid_request");
  const { idToken, nonce } = parsed.value;

  try {
    const limit = await takeRateLimit("app_google_login", { ip: clientIpFromHeaders(request.headers) });
    if (!limit.allowed) return appError("ip_limited", { retryAfterSeconds: limit.retryAfterSeconds });

    const opened = await openTwoSessions(googleIdTokenSignInOnce(idToken, nonce));
    if (!opened.ok) return appError(googleSignInErrorKey(opened));

    const result = await finishAppLogin(opened.value, "google");
    return result.ok ? appJson(result.body) : appError(result.errorKey);
  } catch (error) {
    console.error("[app-api] google login failed", { name: error instanceof Error ? error.name : "unknown" });
    return appError("unavailable");
  }
}
