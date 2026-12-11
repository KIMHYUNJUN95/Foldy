"use server";

import { cookies, headers } from "next/headers";
import { NATIVE_AUTH_CALLBACK } from "@/lib/native-app";
import { redirect } from "next/navigation";
import { isLocale, type Locale } from "@/lib/i18n";
import { getDeviceSurfaceFromHeaders, type DeviceSurface } from "@/lib/mobile-device";
import { getOnboardingState, readyDestination } from "@/lib/onboarding";
import {
  defaultPathForSurface,
  normalizeNextPathForSurface,
  normalizePathForSurface,
} from "@/lib/surface-routing";
import { forgetTrustedDevice } from "@/lib/attendance-trusted-device";
import { forgetDevicePushSubscription } from "@/lib/push-subscription-device";
import { logAccountEvent, logLoginSucceeded } from "@/lib/activity-log-login";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { SUPPORT_MODE_COOKIE } from "@/lib/support-mode";
import {
  LOGIN_RULES,
  beginLoginAttempt,
  finishLoginAttempt,
  takeRateLimit,
  unlockAccount,
  type RateLimitAction,
} from "@/lib/auth-attempt-limit";
import { clientIpFromHeaders } from "@/lib/client-ip";
import { verifyTurnstileToken } from "@/lib/turnstile";

const LOCALE_COOKIE = "stayops_locale";

/**
 * OAuth / 이메일 콜백 URL 을 만들 때 쓰는 origin. 정적 환경 변수 대신 실제
 * 요청 호스트에서 구한다(프로덕션, 프리뷰, 로컬 LAN IP 등
 * 사용자가 접속한 도메인과 그대로 일치). 없으면
 * NEXT_PUBLIC_APP_URL, 그다음 localhost 로 대체한다. 보안 경계는 계속 Supabase 의
 * 리디렉트 허용 목록이다 — 위조된 호스트로는 목록에 없는 곳으로 보낼 수 없다.
 */
async function getAppUrl() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (host) {
    const proto =
      h.get("x-forwarded-proto") ??
      (/^(localhost|127\.|192\.168\.|10\.|172\.)/.test(host) ? "http" : "https");
    return `${proto}://${host}`;
  }
  return process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
}

const retryMinutes = (seconds: number) => Math.max(1, Math.ceil(seconds / 60));

/** Supabase Auth 를 부르기 전 시도 제한(202612020005). 한도면 `too_many_attempts` + 남은 분으로 돌려보낸다. */
async function enforceRateLimit(action: RateLimitAction, email: string, errorUrl: string) {
  const result = await takeRateLimit(action, { key: email, ip: clientIpFromHeaders(await headers()) });
  if (!result.allowed) redirect(`${errorUrl}&error=too_many_attempts&retry=${retryMinutes(result.retryAfterSeconds)}`);
}

/**
 * 비밀번호 재설정 메일. 요청한 사람(쿠키 클라이언트)의 PKCE 로 보내면 링크가 그 브라우저에서만 열리므로(잠금 안내 메일은
 * 시도한 사람이 요청자다), 모든 재설정 메일을 서비스 클라이언트(암시적 흐름 — 링크가 `#access_token…&type=recovery` 로
 * 돌아옴, `RecoveryHashBridge` 가 받는다)로 보낸다. 가입하지 않은 주소면 Supabase 가 아무것도 보내지 않는다.
 */
async function sendPasswordResetMail(email: string, next: string, langParam: string) {
  return getSupabaseServiceClient().auth.resetPasswordForEmail(email, {
    redirectTo: `${await getAppUrl()}/auth/callback?flow=recovery&next=${encodeURIComponent(next)}${langParam}`,
  });
}

/**
 * 계정이 막 잠겼을 때 주인에게 알린다. 따로 보내는 메일 서비스가 없어 비밀번호 재설정 메일을 보낸다 — 메일을 받은 주인은
 * 그 링크로 새 비밀번호를 정하면 잠금도 함께 풀린다(`updatePassword`). 같은 이메일에 하루 한 번만(풀고 다시 잠겨도) —
 * 남의 주소로 메일 폭탄을 만들지 못하게.
 */
async function sendLockNotice(email: string, next: string, langParam: string) {
  try {
    const quota = await takeRateLimit("lock_notice", { key: email, ip: null });
    if (!quota.allowed) return;
    const { error } = await sendPasswordResetMail(email, next, langParam);
    if (error) console.error("[auth-lock] notice failed", error.message);
  } catch (error) {
    console.error("[auth-lock] notice failed", error instanceof Error ? error.message : error);
  }
}

function lockedRedirect(email: string, next: string, langParam: string): never {
  redirect(`/auth/login?view=locked&next=${encodeURIComponent(next)}${langParam}&email=${encodeURIComponent(email)}`);
}

async function getCurrentSurface() {
  return getDeviceSurfaceFromHeaders(await headers());
}

function sanitizeNextForSurface(
  value: unknown,
  surface: DeviceSurface,
  fallback = defaultPathForSurface(surface),
) {
  return normalizeNextPathForSurface(value, surface, fallback);
}

function preserveOnboardingLang(next: string, lang: string) {
  if (!lang || !next.startsWith("/onboarding")) {
    return next;
  }
  const [pathWithSearch, hash = ""] = next.split("#");
  const [pathname, search = ""] = pathWithSearch.split("?");
  if (pathname !== "/onboarding") return next;
  const params = new URLSearchParams(search);
  if (!params.has("lang")) {
    params.set("lang", lang);
  }
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ""}${hash ? `#${hash}` : ""}`;
}

/**
 * 비밀번호 정책 (2026-08-03 강화).
 *
 * 예전 규칙은 "8자 이상 + 영문자 + 숫자" 였는데, 그 조건은 `password1` / `stayops1` 같은 **유출
 * 목록 상위 문자열을 전부 통과**시킨다. 실제로 iOS 키체인이 "이 암호는 데이터 유출에 노출되었다"고
 * 경고하는 상황이 나왔다.
 *
 * 정책은 **두 겹**이다.
 *  1) 여기(앱) — 길이·구성·뻔한 문자열을 막고 **사용자 언어로 즉시 안내**한다.
 *  2) Supabase Auth 의 유출 비밀번호 차단(HaveIBeenPwned) — 대시보드 설정. 앱이 못 잡는
 *     "구성은 멀쩡한데 이미 유출된" 문자열을 막는다. 둘 중 하나만으로는 부족하다.
 *
 * 최소 길이를 10 으로 올린 이유: 8자는 구성 요건을 붙여도 사전 공격 범위 안이고, 이 제품은 급여·
 * 개인정보를 다룬다. 특수문자는 계속 선택 사항 — 강제하면 오히려 `Password1!` 류로 수렴한다.
 */
const MIN_PASSWORD_LENGTH = 10;

/** 제품·도메인에서 곧바로 유추되는 문자열. 부분 일치로 막는다(대소문자 무시). */
const BANNED_PASSWORD_FRAGMENTS = ["stayops", "foldy", "password", "qwerty", "123456", "admin", "letmein"];

function isValidPassword(password: string, email?: string): boolean {
  if (password.length < MIN_PASSWORD_LENGTH) return false;
  if (!/[a-zA-Z]/.test(password) || !/\d/.test(password)) return false;

  const lower = password.toLowerCase();
  if (BANNED_PASSWORD_FRAGMENTS.some((f) => lower.includes(f))) return false;

  // 같은 문자만 반복하거나(aaaaaaaaaa) 연속 숫자만(1234567890) 인 경우.
  if (/^(.)\1+$/.test(password)) return false;

  // 이메일 로컬파트를 그대로 쓰는 경우 — 가장 흔한 실패 패턴이라 따로 막는다.
  const local = (email ?? "").split("@")[0]?.toLowerCase() ?? "";
  if (local.length >= 4 && lower.includes(local)) return false;

  return true;
}

const MAIL_LINK_MAX_AGE_SECONDS = 60 * 60;

/** 접근 토큰의 amr 에 1시간 안의 메일 링크 확인(recovery · otp)이 있는가. 시각이 없으면 아니라고 본다. */
function isMailLinkSession(amr: unknown, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  if (!Array.isArray(amr)) return false;
  return amr.some((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const { method, timestamp } = entry as { method?: unknown; timestamp?: unknown };
    if (method !== "recovery" && method !== "otp") return false;
    if (typeof timestamp !== "number" || !Number.isFinite(timestamp)) return false;
    return nowSeconds - timestamp <= MAIL_LINK_MAX_AGE_SECONDS;
  });
}

function mapSupabaseError(message: string): string {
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
  // 처음 보는 Supabase 오류 원문(영어)은 화면에 넘기지 않는다 — 로그에만.
  console.error("[auth] supabase error", message);
  return "generic";
}

function buildBlockedRedirect(
  mode: "suspended" | "removed" | "disabled",
  email: string,
  next: string,
  lang: string,
): never {
  const params = new URLSearchParams({
    view: "blocked",
    mode,
    next,
  });
  if (lang) params.set("lang", lang);
  if (email) params.set("email", email);
  redirect(`/auth/login?${params.toString()}`);
}

/**
 * 선택한 로케일을 퍼스트파티 쿠키에 저장해
 * 인증/온보딩 전체 흐름의 리디렉트를 거쳐도 유지되게 한다.
 */
export async function setLocaleCookie(locale: Locale) {
  if (!isLocale(locale)) return;
  const cookieStore = await cookies();
  cookieStore.set(LOCALE_COOKIE, locale, {
    path: "/",
    maxAge: 60 * 60 * 24 * 90,
    httpOnly: false,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
}

/**
 * 이메일 + 비밀번호로 로그인.
 * 기존 매직링크(OTP) 흐름을 완전히 대체한다.
 */
export async function signInWithEmailPassword(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const surface = await getCurrentSurface();
  const next = sanitizeNextForSurface(formData.get("next"), surface);
  const lang = String(formData.get("lang") ?? "").trim();
  const langParam = lang ? `&lang=${encodeURIComponent(lang)}` : "";
  const errorBase = `/auth/login?view=email&next=${encodeURIComponent(next)}${langParam}`;

  if (!email) redirect(`${errorBase}&error=missing_email`);
  if (!password) redirect(`${errorBase}&error=missing_password`);

  // 계정 잠금 · 보안 문자 · IP 한도 — Supabase 에 비밀번호를 보내기 전에 판정한다(잠긴 계정은 맞는 비밀번호도 거절).
  const ip = clientIpFromHeaders(await headers());
  const captchaToken = String(formData.get("cf-turnstile-response") ?? "").trim();
  const captchaPassed = captchaToken ? await verifyTurnstileToken(captchaToken, ip) : false;
  const emailParam = `&email=${encodeURIComponent(email)}`;
  const gate = await beginLoginAttempt({ email, ip, captchaPassed });

  if (gate.status === "locked") {
    if (gate.lockedNow) await sendLockNotice(email, next, langParam);
    lockedRedirect(email, next, langParam);
  }
  if (gate.status === "ip_limited") {
    redirect(`${errorBase}&error=login_ip_limited&retry=${retryMinutes(gate.retryAfterSeconds)}${emailParam}`);
  }
  if (gate.status === "needs_captcha") {
    redirect(`${errorBase}&error=${captchaToken ? "captcha_failed" : "captcha_required"}&captcha=1${emailParam}`);
  }

  const supabase = await getSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    const code = mapSupabaseError(error.message);
    // 틀린 비밀번호만 센다. 그 밖(메일 미확인 · Supabase 한도 등)은 이번 시도를 없던 일로.
    const result = await finishLoginAttempt(gate.attemptId, code === "invalid_credentials" ? "failure" : "void", email);
    // Access Token 훅이 거절했다 — 이 계정 id 에 풀리지 않은 잠금이 있다(예: 이메일을 바꾸기 전 주소로 잠김).
    if (code === "account_locked") lockedRedirect(email, next, langParam);
    if (result.lockedNow) {
      await sendLockNotice(email, next, langParam);
      lockedRedirect(email, next, langParam);
    }
    const captcha = result.failures >= LOGIN_RULES.captchaAfter ? "&captcha=1" : "";
    redirect(`${errorBase}&error=${code}${captcha}${emailParam}`);
  }
  const finished = await finishLoginAttempt(gate.attemptId, "success");
  if (finished.locked) {
    // begin 과 finish 사이에 다른 요청이 잠갔다 — 방금 열린 이 세션만 닫고 잠김 화면으로(주인의 다른 기기 세션은 두기).
    await supabase.auth.signOut({ scope: "local" });
    lockedRedirect(email, next, langParam);
  }

  // 세션이 설정됨 — 온보딩 상태를 확인해 그에 맞게 보낸다.
  const state = await getOnboardingState();

  if (state.status === "unauthenticated") {
    redirect(`${errorBase}&error=generic`);
  }

  if (
    state.status === "needs_profile" ||
    state.status === "needs_membership"
  ) {
    const onboardingUrl = `/onboarding?lang=${encodeURIComponent(lang)}&next=${encodeURIComponent(next)}`;
    redirect(onboardingUrl);
  }

  if (
    state.status === "suspended" ||
    state.status === "removed" ||
    state.status === "disabled"
  ) {
    const email =
      state.status === "disabled" ? state.email : state.user.email ?? "";
    buildBlockedRedirect(state.status, email, next, lang);
  }

  // state.status === "ready"
  await logLoginSucceeded("password");
  redirect(readyDestination(state, next, (path) => normalizePathForSurface(path, surface)));
}

/**
 * 이메일 + 비밀번호로 가입.
 * 인증 메일을 보내며, 인증 전에는 자동 로그인하지 않는다.
 * 이미 등록된 이메일이면(온보딩이 덜 끝난 경우 포함)
 * 중복 계정을 만들지 않고 로그인으로 안내한다.
 */
export async function signUpWithEmail(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const surface = await getCurrentSurface();
  const next = sanitizeNextForSurface(formData.get("next"), surface);
  const lang = String(formData.get("lang") ?? "").trim();
  const langParam = lang ? `&lang=${encodeURIComponent(lang)}` : "";
  const errorBase = `/auth/login?view=email&mode=signup&next=${encodeURIComponent(next)}${langParam}`;

  if (!email) redirect(`${errorBase}&error=missing_email`);
  if (!password) redirect(`${errorBase}&error=missing_password`);
  // 비밀번호 확인 칸(화이트 리디자인 2026-10-09). 예전 폼처럼 칸이 없이 들어오면 건너뛴다.
  const confirm = formData.get("confirm");
  if (confirm !== null && String(confirm) !== password) redirect(`${errorBase}&error=password_mismatch`);
  if (!isValidPassword(password, email)) redirect(`${errorBase}&error=weak_password`);

  await enforceRateLimit("sign_up", email, errorBase);

  const callbackNext = preserveOnboardingLang(next, lang);

  const supabase = await getSupabaseServerClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: `${await getAppUrl()}/auth/callback?next=${encodeURIComponent(callbackNext)}`,
    },
  });

  if (error) {
    redirect(`${errorBase}&error=${mapSupabaseError(error.message)}`);
  }

  // identities 배열이 비어 있음 → 이미 등록된 이메일(Supabase 중복 방지) → 로그인.
  // 주의(2026-10-09 실측): 지금 Supabase 는 반복 가입이든 **새 가입이든** 오류 없이 user=null 을 돌려줄 수 있어
  // null 만으로는 기존 계정을 가려낼 수 없다(가렸더니 새 가입까지 「이미 가입됨」으로 막혔다). 그래서 null 은
  // 「메일 확인」 화면으로 보내고, 그 화면이 「메일이 안 오면 이미 가입된 이메일일 수 있다」고 안내한다.
  if (data.user && (!data.user.identities || data.user.identities.length === 0)) {
    redirect(
      `/auth/login?view=email&next=${encodeURIComponent(next)}${langParam}&email=${encodeURIComponent(email)}&error=resume_existing_account`,
    );
  }

  // 인증 메일 발송 완료 — "받은편지함을 확인하세요" 상태를 보여준다.
  redirect(
    `/auth/login?view=email&mode=signup&next=${encodeURIComponent(next)}${langParam}&sent=verify&email=${encodeURIComponent(email)}`,
  );
}

/**
 * 가입 확인 메일 다시 보내기(2026-10-09).
 *
 * 메일이 안 오면 예전에는 가입을 처음부터 다시 하는 수밖에 없었고, 그때마다 메일이 나가 발송 한도만 빨리 찼다.
 * Supabase 가 같은 주소에 60초 안에 다시 보내는 것을 막으므로(그 오류는 `rate_limit`) 화면도 60초 동안 버튼을 잠근다.
 * 이미 확인된 주소면 Supabase 는 조용히 아무것도 보내지 않는다 — 화면은 똑같이 「다시 보냈어요」(가입 여부를 드러내지 않는다).
 */
export async function resendSignupConfirmation(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const surface = await getCurrentSurface();
  const next = sanitizeNextForSurface(formData.get("next"), surface);
  const lang = String(formData.get("lang") ?? "").trim();
  const langParam = lang ? `&lang=${encodeURIComponent(lang)}` : "";
  const base = `/auth/login?view=email&mode=signup&next=${encodeURIComponent(next)}${langParam}&sent=verify&email=${encodeURIComponent(email)}`;

  if (!email) redirect(`/auth/login?view=email&mode=signup&next=${encodeURIComponent(next)}${langParam}&error=missing_email`);

  await enforceRateLimit("resend_signup", email, base);

  const callbackNext = preserveOnboardingLang(next, lang);
  const supabase = await getSupabaseServerClient();
  const { error } = await supabase.auth.resend({
    type: "signup",
    email,
    options: {
      emailRedirectTo: `${await getAppUrl()}/auth/callback?next=${encodeURIComponent(callbackNext)}`,
    },
  });

  if (error) redirect(`${base}&error=${mapSupabaseError(error.message)}`);
  redirect(`${base}&resent=1`);
}

/**
 * 비밀번호 재설정 메일 요청.
 * 항상 성공으로 표시한다(이메일 존재 여부를 알려주지 않음).
 */
export async function requestPasswordReset(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const surface = await getCurrentSurface();
  const next = sanitizeNextForSurface(formData.get("next"), surface);
  const lang = String(formData.get("lang") ?? "").trim();
  const langParam = lang ? `&lang=${encodeURIComponent(lang)}` : "";
  const errorBase = `/auth/login?view=email&mode=reset&next=${encodeURIComponent(next)}${langParam}`;

  if (!email) redirect(`${errorBase}&error=missing_email`);

  // 한도 판정은 계정이 있든 없든 같다 — 이 오류로 가입 여부가 드러나지 않는다.
  await enforceRateLimit("password_reset", email, errorBase);

  const { error } = await sendPasswordResetMail(email, next, langParam);

  if (error) {
    const m = error.message.toLowerCase();
    if (m.includes("rate limit") || m.includes("security purposes")) redirect(`${errorBase}&error=rate_limit`);
    // 그 밖의 오류도 화면에는 「보냈어요」 — 원문은 로그에만(가입 여부 · 영어 원문을 드러내지 않는다).
    console.error("[auth] password reset failed", error.message);
  }

  // 이메일이 존재하든 말든 항상 성공 화면으로 보낸다.
  redirect(`${errorBase}&sent=reset&email=${encodeURIComponent(email)}`);
}

/**
 * 사용자가 메일의 재설정 링크를 누른 뒤 비밀번호를 갱신.
 * 복구 토큰은 콜백 라우트에서 이미 Supabase 가 검증했고
 * (코드를 세션으로 교환함), 따라서 이 액션이 실행될 때
 * 사용자는 이미 인증된 상태다.
 * 바꾼 뒤에는 이 기기 세션을 닫고 로그인 화면(`sent=password_updated`, `next` · `lang` 유지)으로 보낸다.
 */
export async function updatePassword(formData: FormData) {
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  const surface = await getCurrentSurface();
  const next = sanitizeNextForSurface(formData.get("next"), surface);
  const lang = String(formData.get("lang") ?? "").trim();
  const langParam = lang ? `&lang=${encodeURIComponent(lang)}` : "";
  const errorBase = `/auth/login?view=email&mode=new_password&next=${encodeURIComponent(next)}${langParam}`;

  if (!password || !confirm) redirect(`${errorBase}&error=missing_password`);
  if (password !== confirm) redirect(`${errorBase}&error=password_mismatch`);
  // 재설정 링크로 들어온 경로라 이메일이 폼에 없다 — 이메일 유사도 검사만 건너뛴다.
  if (!isValidPassword(password)) redirect(`${errorBase}&error=weak_password`);

  const supabase = await getSupabaseServerClient();
  // 잠금은 메일 링크(recovery · otp)로 연 세션만 푼다 — 그냥 로그인한 세션(잠기기 전에 열려 있던 것 포함)은 비밀번호만 바꾼다.
  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims;
  const fromMailLink = isMailLinkSession(claims?.amr);

  const { error } = await supabase.auth.updateUser({ password });

  if (error) redirect(`${errorBase}&error=${mapSupabaseError(error.message)}`);

  await logAccountEvent("account.password_change", { via_mail_link: fromMailLink });

  if (fromMailLink && typeof claims?.email === "string" && claims.email && typeof claims.sub === "string") {
    await unlockAccount({
      email: claims.email,
      method: "password_reset",
      userId: claims.sub,
      actorUserId: claims.sub,
    });
  }

  // 남의 재설정 링크로 심어진 세션을 이 화면 너머로 못 쓰게 — 이 기기 세션만 닫고 새 비밀번호로 다시 로그인시킨다.
  await supabase.auth.signOut({ scope: "local" });
  redirect(
    `/auth/login?view=email&next=${encodeURIComponent(next)}${langParam}&sent=password_updated`,
  );
}

/**
 * Google(OAuth)로 로그인.
 *
 * "같은 이메일 = 같은 계정" 정책: Supabase 의 자동
 * 아이덴티티 연결에 의존한다 — Google 이메일이 기존 사용자의 인증 완료된
 * 이메일과 같으면 새로 만들지 않고 Supabase 가 Google 아이덴티티를 그 사용자에
 * 연결한다(이 프로젝트에서 확인함: 소유자 계정에 `email` 과
 * `google` 아이덴티티가 모두 있다). 이는 Supabase 프로젝트가 아래를 유지하는 동안에만 성립한다:
 *   - 이메일 인증 필수(이메일이 검증되도록), 그리고
 *   - 자동 계정 연결 활성화(Auth 설정).
 * 이 설정이 바뀌면 같은 이메일의 Google 로그인이 별개 계정으로
 * 갈라질 수 있다. 이메일 가입 경로는 반대 충돌을 이미 처리한다
 * (`identities.length === 0` → 기존 계정 이어가기). 수동 아이덴티티 연결은
 * 흐름("계정 연결" 디자인 화면)은 의도적으로 아직 연결하지 않았다 — 현재는 Supabase 가
 * 현재 유일성을 보장하므로 지금 도입하는 건 이르다. 참고:
 * docs/engineering/05-rls-permissions.md (auth/identity policy).
 */
/** Google OAuth 시작 — 웹은 `/auth/callback`, 앱(`native`)은 앱 전용 스킴으로 돌아온다. */
async function startGoogleOAuth(formData: FormData, native: boolean) {
  const surface = await getCurrentSurface();
  const next = sanitizeNextForSurface(formData.get("next"), surface);
  const lang = String(formData.get("lang") ?? "").trim();
  const langParam = lang ? `&lang=${encodeURIComponent(lang)}` : "";
  const callbackNext = preserveOnboardingLang(next, lang);

  // 앱은 Supabase 「Redirect URLs」에 등록된 주소와 **글자 하나 다르지 않게** 보내야 한다. `?next=…` 를 붙이면 목록과
  // 맞지 않아 Supabase 가 사이트 주소(Site URL)로 대신 돌려보냈고, 로그인이 앱이 아니라 앱 안 브라우저(Custom Tab)에서
  // 끝났다(2026-10-08 auth 로그로 확인). 앱의 목적지는 늘 모바일 홈이라 `next` 없이 보낸다 — 콜백이 기기 기본 경로로 보낸다.
  const oauthRedirectTo = native
    ? NATIVE_AUTH_CALLBACK
    : `${await getAppUrl()}/auth/callback?next=${encodeURIComponent(callbackNext)}`;

  // PKCE code_verifier 쿠키가 **이 요청을 보낸 쪽**(앱이면 앱 WebView)에 심긴다. 그래서 앱은 로그인을 시스템
  // 브라우저에서 하더라도, 앱으로 돌아와 WebView 에서 `/auth/callback` 을 열면 같은 쿠키로 교환이 된다.
  const supabase = await getSupabaseServerClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: oauthRedirectTo,
      queryParams: { prompt: "select_account" },
      // 앱은 서버 리디렉트 대신 URL 을 받아 시스템 브라우저로 연다.
      skipBrowserRedirect: native,
    },
  });

  const failUrl = `/auth/login?error=google_signin_failed&next=${encodeURIComponent(next)}${langParam}`;
  return { url: error ? null : (data.url ?? null), failUrl };
}

export async function signInWithGoogle(formData: FormData) {
  const { url, failUrl } = await startGoogleOAuth(formData, false);
  if (!url) redirect(failUrl);
  redirect(url);
}

/**
 * 앱(Capacitor) 전용 — Google 로그인 URL 만 돌려준다(2026-10-06, 앱 출시 준비 B2).
 *
 * Google 은 앱 내 WebView 의 OAuth 를 막는다(`disallowed_useragent`). 그래서 앱은 이 URL 을 시스템 브라우저
 * (`@capacitor/browser`)로 열고, 로그인이 끝나면 `com.harutokyo.foldy://auth/callback?code=…` 로 앱이 다시 열린다
 * → `NativeAuthBridge` 가 WebView 를 `/auth/callback?code=…` 로 보내 세션을 만든다.
 */
export async function getNativeGoogleSignInUrl(
  formData: FormData,
): Promise<{ url: string } | { error: string; failUrl: string }> {
  const { url, failUrl } = await startGoogleOAuth(formData, true);
  if (!url) return { error: "google_signin_failed", failUrl };
  return { url };
}

export async function signOut(formData?: FormData) {
  // 세션이 닫히기 전에 누가 어느 회사에서 나갔는지 잡는다.
  await logAccountEvent("account.logout");
  // 이 기기의 웹 푸시 구독도 지운다(N2) — 로그아웃한 기기에 그 사람 알림이 계속 오지 않게. 세션이 닫히기 전에.
  await forgetDevicePushSubscription();
  const supabase = await getSupabaseServerClient();
  // 이 기기만(`scope: "local"`). 인자 없는 signOut() 은 기본이 global 이라 그 사람의 **모든 기기** 세션이 끊겼다 —
  // PC 에서 로그아웃하면 휴대폰 앱이 다음 요청에서 refresh_token_not_found 로 로그인 화면으로 튕겼다(2026-12-07 Vercel 로그).
  await supabase.auth.signOut({ scope: "local" });
  // 명시적 로그아웃은 "이 기기에서 나가겠다" 는 뜻이다 — 근태 기기 기억도 함께 폐기한다.
  // (기억을 남겨두면 로그아웃한 사람이 계속 打刻할 수 있어 의도와 어긋난다.)
  await forgetTrustedDevice();
  // 0-G G3 — 지원 보기 쿠키도 같이 지운다(로그아웃한 기기에 남지 않게). 지원 보기 중에는 이 액션이 막히고 `/auth/sign-out` 이 대신한다.
  (await cookies()).delete(SUPPORT_MODE_COOKIE);
  const surface = await getCurrentSurface();
  const next = normalizeNextPathForSurface(formData?.get("next"), surface, "/auth/login");
  redirect(next);
}
