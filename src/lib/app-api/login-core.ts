import "server-only";

import { LOGIN_RULES, beginLoginAttempt, finishLoginAttempt, takeRateLimit } from "@/lib/auth-attempt-limit";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { verifyTurnstileToken } from "@/lib/turnstile";

/**
 * 비밀번호 로그인의 공용 본체 — 웹 서버 액션(`signInWithEmailPassword`)과 앱 API(`POST /api/app/v1/auth/login`)가 같이 쓴다.
 * 순서는 하나다: 보안 문자 확인 → 잠금 · IP 판정 → Supabase 로그인 → 결과 반영 → 그 사이 잠겼으면 방금 연 세션 닫기.
 * 어디로 보내는지(웹 주소 · API 응답)와 세션을 어디에 두는지(쿠키 · 토큰 두 벌)만 부르는 쪽이 정한다.
 * 설계: docs/planning/23a-rn-r2-design.md §4-1 · docs/engineering/05-rls-permissions.md 「로그인 계정 잠금」.
 */

/** Supabase Auth 오류 원문 → 우리 오류 키. 아는 원문이 아니면 null — 기록하지 않는다(부르는 쪽이 정한다). */
export function knownSupabaseErrorCode(message: string): string | null {
  const m = message.toLowerCase();
  // Access Token 훅(202612020005 ⑥)이 잠긴 계정에 돌려주는 메시지.
  if (m.includes("account_locked")) {
    return "account_locked";
  }
  if (m.includes("invalid login credentials") || m.includes("invalid credentials")) {
    return "invalid_credentials";
  }
  if (m.includes("email not confirmed")) {
    return "email_not_confirmed";
  }
  if (m.includes("already registered") || m.includes("user already registered") || m.includes("already exists")) {
    return "email_already_exists";
  }
  if (m.includes("rate limit") || m.includes("security purposes")) {
    return "rate_limit";
  }
  if (m.includes("same password") || m.includes("should be different")) {
    return "same_password";
  }
  if (m.includes("weak") || m.includes("password should") || m.includes("pwned") || m.includes("leaked")) {
    return "weak_password";
  }
  if (m.includes("invalid email") || m.includes("unable to validate email") || (m.includes("email address") && m.includes("invalid"))) {
    return "invalid_email";
  }
  if (m.includes("signups not allowed") || m.includes("signup is disabled") || m.includes("signups are disabled")) {
    return "signup_disabled";
  }
  return null;
}

/** Supabase Auth 오류 원문 → 우리 오류 키. 처음 보는 원문(영어)은 화면에 넘기지 않고 로그에만 남긴다. */
export function mapSupabaseError(message: string): string {
  const known = knownSupabaseErrorCode(message);
  if (known) return known;
  console.error("[auth] supabase error", message);
  return "generic";
}

export type PasswordSignInResult<T> =
  | { ok: true; value: T }
  /**
   * `message` = Supabase 오류 원문. `countable: false` 면 비밀번호가 맞은 뒤의 실패라 틀린 횟수로 세지 않는다.
   * `authCode` = 인증 서버가 준 오류 코드(있을 때만 — 정해진 낱말이라 기록해도 된다).
   */
  | { ok: false; message: string; countable?: boolean; authCode?: string | null };

export type PasswordLoginOutcome<T> =
  | { kind: "signed_in"; value: T }
  /** 잠김 — 안내 메일이 필요하면 이미 보냈다. */
  | { kind: "locked" }
  | { kind: "ip_limited"; retryAfterSeconds: number }
  | { kind: "captcha_required" }
  | { kind: "captcha_failed" }
  /** `code` = `mapSupabaseError` 결과. `showCaptcha` = 다음 화면에 보안 문자를 띄울 만큼 틀렸다. */
  | { kind: "error"; code: string; showCaptcha: boolean };

export async function runPasswordLogin<T>(input: {
  /** 소문자 · 앞뒤 공백을 뗀 이메일. */
  email: string;
  ip: string | null;
  captchaToken: string;
  /** Supabase 에 로그인한다(웹: 쿠키 세션 하나, 앱: 세션 두 개). 실패했으면 열다 만 세션은 스스로 닫고 온다. */
  signIn: () => Promise<PasswordSignInResult<T>>;
  /** 방금 연 세션만 닫는다(다른 기기는 그대로). */
  closeSessions: (value: T) => Promise<void>;
  /** 계정이 막 잠겼을 때 주인에게 알린다. 하루 한 번 제한은 이 함수 안에서. */
  sendLockNotice: () => Promise<void>;
}): Promise<PasswordLoginOutcome<T>> {
  const { email, ip, captchaToken } = input;
  // 계정 잠금 · 보안 문자 · IP 한도 — Supabase 에 비밀번호를 보내기 전에 판정한다(잠긴 계정은 맞는 비밀번호도 거절).
  const captchaPassed = captchaToken ? await verifyTurnstileToken(captchaToken, ip) : false;
  const gate = await beginLoginAttempt({ email, ip, captchaPassed });

  if (gate.status === "locked") {
    if (gate.lockedNow) await input.sendLockNotice();
    return { kind: "locked" };
  }
  if (gate.status === "ip_limited") {
    return { kind: "ip_limited", retryAfterSeconds: gate.retryAfterSeconds };
  }
  if (gate.status === "needs_captcha") {
    return { kind: captchaToken ? "captcha_failed" : "captcha_required" };
  }

  let signedIn: PasswordSignInResult<T>;
  try {
    signedIn = await input.signIn();
  } catch (error) {
    // 인증 서버에 닿지 못했다 — 비밀번호가 맞았을 수도 있으니 틀린 횟수로 세지 않고 이번 시도를 없던 일로 닫는다.
    await finishLoginAttempt(gate.attemptId, "void", email).catch(() => undefined);
    throw error;
  }

  if (!signedIn.ok) {
    const code = mapSupabaseError(signedIn.message);
    // 틀린 비밀번호만 센다. 그 밖(메일 미확인 · Supabase 한도 등)은 이번 시도를 없던 일로.
    const countable = signedIn.countable !== false && code === "invalid_credentials";
    const result = await finishLoginAttempt(gate.attemptId, countable ? "failure" : "void", email);
    // Access Token 훅이 거절했다 — 이 계정 id 에 풀리지 않은 잠금이 있다(예: 이메일을 바꾸기 전 주소로 잠김).
    if (code === "account_locked") return { kind: "locked" };
    if (result.lockedNow) {
      await input.sendLockNotice();
      return { kind: "locked" };
    }
    return { kind: "error", code, showCaptcha: result.failures >= LOGIN_RULES.captchaAfter };
  }

  const finished = await finishLoginAttempt(gate.attemptId, "success");
  if (finished.locked) {
    // begin 과 finish 사이에 다른 요청이 잠갔다 — 방금 열린 세션만 닫고 잠김으로(주인의 다른 기기 세션은 두기).
    await input.closeSessions(signedIn.value);
    return { kind: "locked" };
  }
  return { kind: "signed_in", value: signedIn.value };
}

/**
 * OAuth / 이메일 링크가 돌아올 주소의 origin — 실제 요청 호스트에서 구한다(프로덕션 · 프리뷰 · 로컬 LAN IP 등 접속한 도메인 그대로).
 * 없으면 NEXT_PUBLIC_APP_URL, 그다음 localhost. 보안 경계는 Supabase 의 리디렉트 허용 목록이다 — 위조된 호스트로는 목록에 없는 곳으로 못 보낸다.
 */
export function appUrlFromHeaders(h: Pick<Headers, "get">): string {
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (host) {
    const proto =
      h.get("x-forwarded-proto") ??
      (/^(localhost|127\.|192\.168\.|10\.|172\.)/.test(host) ? "http" : "https");
    return `${proto}://${host}`;
  }
  return process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
}

/** 비밀번호 재설정 메일이 돌아올 주소(`/auth/callback?flow=recovery…`). `langParam` = `&lang=ja` 또는 빈 글. */
export function passwordResetRedirectTo(appUrl: string, next: string, langParam: string): string {
  return `${appUrl}/auth/callback?flow=recovery&next=${encodeURIComponent(next)}${langParam}`;
}

/**
 * 계정이 막 잠겼을 때 주인에게 알린다. 따로 보내는 메일 서비스가 없어 비밀번호 재설정 메일을 보낸다 — 메일을 받은 주인은
 * 그 링크로 새 비밀번호를 정하면 잠금도 함께 풀린다(`updatePassword`). 같은 이메일에 하루 한 번만(풀고 다시 잠겨도) —
 * 남의 주소로 메일 폭탄을 만들지 못하게. 서비스 클라이언트(암시적 흐름)로 보내 링크가 요청한 브라우저에 묶이지 않는다.
 */
export async function sendAccountLockNotice(email: string, redirectTo: string): Promise<void> {
  try {
    const quota = await takeRateLimit("lock_notice", { key: email, ip: null });
    if (!quota.allowed) return;
    const { error } = await getSupabaseServiceClient().auth.resetPasswordForEmail(email, { redirectTo });
    if (error) console.error("[auth-lock] notice failed", error.message);
  } catch (error) {
    console.error("[auth-lock] notice failed", error instanceof Error ? error.message : error);
  }
}
