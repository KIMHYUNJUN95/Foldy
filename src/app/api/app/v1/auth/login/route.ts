import { parsePasswordLoginRequest } from "@/lib/app-api/contract/auth";
import type { AppApiErrorKey } from "@/lib/app-api/contract/errors";
import { appUrlFromHeaders, passwordResetRedirectTo, runPasswordLogin, sendAccountLockNotice } from "@/lib/app-api/login-core";
import { closeOpenedSessions, finishAppLogin, openTwoSessions, passwordSignInOnce } from "@/lib/app-api/login-flow";
import { appError, appJson, readJsonBody } from "@/lib/app-api/respond";
import { clientIpFromHeaders } from "@/lib/client-ip";

export const dynamic = "force-dynamic";

/**
 * `mapSupabaseError` 결과 → 앱 오류 키. 처음 보는 원문(`generic` — 인증 서버 장애 등)은 `unavailable`(503)이다:
 * 틀린 비밀번호라고 답하면 앱이 맞는 비밀번호를 틀렸다고 알린다.
 */
const LOGIN_ERROR_KEYS: Record<string, AppApiErrorKey> = {
  invalid_credentials: "invalid",
  email_not_confirmed: "email_not_confirmed",
  rate_limit: "rate_limited",
  generic: "unavailable",
};

/** 인증 서버가 비밀번호 확인 **전에** 정지 계정을 거절할 때의 원문. 틀린 비밀번호와 같은 답을 준다 — 계정이 있는지 알려 주지 않는다. */
const isBannedMessage = (message: string) => message.toLowerCase().includes("user is banned");

/**
 * 앱 비밀번호 로그인 — 웹 `signInWithEmailPassword` 와 같은 본체(`runPasswordLogin`: 보안 문자 · 잠금 · IP 한도 · 잠금 안내 메일 ·
 * 시도 한 번)에 세션만 두 개(앱용 · 웹 화면용) 연다. 쿠키를 읽지도 쓰지도 않는다. 설계: docs/planning/23a-rn-r2-design.md §4-1.
 */
export async function POST(request: Request) {
  const body = await readJsonBody(request);
  const parsed = body.ok ? parsePasswordLoginRequest(body.value) : null;
  if (!parsed?.ok) return appError("invalid_request");
  const { email, password, captchaToken } = parsed.value;

  let bannedBeforePassword = false;
  try {
    const outcome = await runPasswordLogin({
      email,
      ip: clientIpFromHeaders(request.headers),
      captchaToken: captchaToken ?? "",
      signIn: async () => {
        const opened = await openTwoSessions(passwordSignInOnce(email, password));
        if (!opened.ok && isBannedMessage(opened.message)) bannedBeforePassword = true;
        return opened;
      },
      closeSessions: closeOpenedSessions,
      sendLockNotice: () =>
        sendAccountLockNotice(email, passwordResetRedirectTo(appUrlFromHeaders(request.headers), "/mobile", "")),
    });

    switch (outcome.kind) {
      case "locked":
        return appError("locked");
      case "ip_limited":
        return appError("ip_limited", { retryAfterSeconds: outcome.retryAfterSeconds });
      case "captcha_required":
        return appError("captcha_required");
      case "captcha_failed":
        return appError("captcha_failed");
      case "error":
        // 다음 시도에 보안 문자가 필요해졌어도 이번 답은 그대로 — 다음 요청이 `captcha_required` 를 받는다.
        if (bannedBeforePassword) return appError("invalid");
        return appError(LOGIN_ERROR_KEYS[outcome.code] ?? "invalid");
      case "signed_in": {
        const result = await finishAppLogin(outcome.value, "password");
        return result.ok ? appJson(result.body) : appError(result.errorKey);
      }
    }
  } catch (error) {
    console.error("[app-api] login failed", { name: error instanceof Error ? error.name : "unknown" });
    return appError("unavailable");
  }
}
