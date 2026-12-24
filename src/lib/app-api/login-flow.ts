import "server-only";

import type { Session, SupabaseClient, User } from "@supabase/supabase-js";

import type { AppLoginSuccess, AppSessionTokens } from "@/lib/app-api/contract/auth";
import type { AppApiErrorKey } from "@/lib/app-api/contract/errors";
import { knownSupabaseErrorCode, type PasswordSignInResult } from "@/lib/app-api/login-core";
import { buildAppSessionForUser } from "@/lib/app-api/session-core";
import { closeTokenSession, createAppAuthClient } from "@/lib/app-api/supabase";
import { logLoginSucceededFor, type LoginMethod } from "@/lib/activity-log-login";
import { readAccountLock } from "@/lib/auth-attempt-limit";
import { onboardingStateForUser } from "@/lib/onboarding";
import { hasOrganizationContext } from "@/lib/session-context";
import type { Database } from "@/types/database";

/**
 * 앱 로그인의 뒷부분 — 세션 두 개 열기(앱용 · 앱 안 웹 화면용)와 로그인 뒤 상태 판정(planning/23a §4-1 · §4-4).
 * `openTwoSessions` 는 로그인 방법을 가리지 않는다 — 비밀번호(`passwordSignInOnce`)와 Google id 토큰(`googleIdTokenSignInOnce`, §4-2).
 * 둘 다 평소 로그인이라 잠금 훅(`202612020005`)이 그대로 걸린다. 토큰은 응답 몸통 말고 어디에도 남기지 않는다.
 */

export type OpenedSessions = { user: User; app: Session; web: Session };

type AuthClient = SupabaseClient<Database>;
type SignInAttempt = {
  session: Session | null;
  user: User | null;
  errorMessage: string | null;
  /** 인증 서버의 오류 코드(있을 때만). */
  errorCode?: string | null;
};

async function closeQuietly(sessions: readonly (Session | null | undefined)[]): Promise<void> {
  await Promise.all(sessions.filter((s): s is Session => Boolean(s)).map((s) => closeTokenSession(s.access_token)));
}

export async function closeOpenedSessions(opened: OpenedSessions): Promise<void> {
  await closeQuietly([opened.app, opened.web]);
}

/**
 * 같은 로그인을 **따로 만든 클라이언트 두 개**로 한 번씩 한다 — 세션(갱신 토큰)이 서로 달라야 한쪽 갱신이 다른 쪽을 끊지 않는다.
 * 첫 번째가 실패하면 그 오류를 그대로(틀린 비밀번호로 셈). 두 번째만 실패하면 첫 세션을 닫고 「세지 않는 실패」로 돌려준다.
 */
export async function openTwoSessions(
  signInOnce: (client: AuthClient) => Promise<SignInAttempt>,
): Promise<PasswordSignInResult<OpenedSessions>> {
  const first = await signInOnce(createAppAuthClient());
  if (first.errorMessage || !first.session || !first.user) {
    return { ok: false, message: first.errorMessage ?? "missing session", authCode: first.errorCode ?? null };
  }
  let second: SignInAttempt;
  try {
    second = await signInOnce(createAppAuthClient());
  } catch (error) {
    await closeQuietly([first.session]);
    throw error;
  }
  if (second.errorMessage || !second.session || !second.user || second.user.id !== first.user.id) {
    await closeQuietly([first.session, second.session]);
    return { ok: false, message: second.errorMessage ?? "missing session", countable: false, authCode: second.errorCode ?? null };
  }
  return { ok: true, value: { user: first.user, app: first.session, web: second.session } };
}

export function passwordSignInOnce(email: string, password: string) {
  return async (client: AuthClient): Promise<SignInAttempt> => {
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    return { session: data.session, user: data.user, errorMessage: error ? error.message : null };
  };
}

/**
 * Google id 토큰 로그인 한 번. `nonce` 는 앱이 만든 **원본** — 인증 서버가 SHA-256 해서 id 토큰 안의 값과 맞춰 본다.
 * 같은 id 토큰으로 두 번 불러도 된다(세션이 따로 열린다, 23a §7-0).
 */
export function googleIdTokenSignInOnce(idToken: string, nonce: string) {
  return async (client: AuthClient): Promise<SignInAttempt> => {
    const { data, error } = await client.auth.signInWithIdToken({ provider: "google", token: idToken, nonce });
    const code = error ? (error as { code?: unknown }).code : null;
    return {
      session: data.session,
      user: data.user,
      errorMessage: error ? error.message : null,
      errorCode: typeof code === "string" ? code : null,
    };
  };
}

/**
 * `mapSupabaseError` · `knownSupabaseErrorCode` 결과 → 앱 오류 키(로그인 주소 공용). 처음 보는 원문(`generic` — 인증 서버 장애 등)은
 * `unavailable`(503)이다: 틀린 비밀번호라고 답하면 앱이 맞는 비밀번호를 틀렸다고 알린다.
 */
export const APP_LOGIN_ERROR_KEYS: Readonly<Record<string, AppApiErrorKey>> = {
  account_locked: "locked",
  invalid_credentials: "invalid",
  email_not_confirmed: "email_not_confirmed",
  rate_limit: "rate_limited",
  generic: "unavailable",
};

/** 인증 서버가 정지 계정을 거절할 때의 원문. */
export const isBannedMessage = (message: string) => message.toLowerCase().includes("user is banned");

/**
 * Google id 토큰 로그인이 거절됐을 때의 답. 원문은 기록하지 않는다(토큰 · 클라이언트 id · 이메일이 섞일 수 있다) —
 * 운영자가 알아야 하는 것(설정 · 장애)만 **종류와 오류 코드**로 남긴다.
 *
 * - 정지 계정 → `disabled`: 비밀번호 로그인과 달리 Google 이 이미 본인임을 확인했으므로 숨기지 않는다.
 * - 제공자가 꺼져 있음 · 이 앱의 클라이언트 id 가 등록되지 않음 → `unavailable`(직원이 고칠 수 없다. 07 「직원 앱 Google 로그인」).
 * - 토큰 거절(위조 · 만료 · nonce 가 다름) → `invalid`. 앱은 Google 로그인을 처음부터 다시 한다.
 * - 가입이 막힌 인스턴스에서 계정이 없는 사람 → `forbidden`.
 * - Google 계정의 이메일이 미확인(`provider_email_needs_verification`) → `email_not_confirmed`.
 * - 그 밖(인증 서버 장애 · 처음 보는 원문) → `unavailable`.
 */
export function googleSignInErrorKey(failure: { message: string; authCode?: string | null }): AppApiErrorKey {
  const m = failure.message.toLowerCase();
  const code = failure.authCode ?? null;
  const known = knownSupabaseErrorCode(failure.message);
  if (known === "account_locked" || known === "rate_limit") return APP_LOGIN_ERROR_KEYS[known];
  if (code === "user_banned" || isBannedMessage(m)) return "disabled";
  if (code === "signup_disabled" || known === "signup_disabled") return "forbidden";
  // Google 쪽 이메일이 미확인(또는 같은 이메일의 기존 계정에 이을 수 없음) — 다시 해도 같으니 「잠시 뒤 다시」(503)로 답하지 않는다.
  if (code === "provider_email_needs_verification" || m.includes("unverified email")) return "email_not_confirmed";
  if (code === "provider_disabled" || m.includes("is not enabled") || m.includes("unacceptable audience")) {
    console.error("[app-api] google login rejected", { reason: "provider_config", code });
    return "unavailable";
  }
  if (code === "bad_jwt" || m.includes("bad id token") || m.includes("nonces mismatch") || m.includes("passed nonce and nonce")) {
    return "invalid";
  }
  console.error("[app-api] google login rejected", { reason: "unknown", code });
  return "unavailable";
}

function tokensOf(session: Session): AppSessionTokens {
  return {
    accessToken: session.access_token,
    refreshToken: session.refresh_token,
    expiresAt: session.expires_at ?? Math.floor(Date.now() / 1000) + session.expires_in,
  };
}

export type AppLoginResult = { ok: true; body: AppLoginSuccess } | { ok: false; errorKey: AppApiErrorKey };

/**
 * 로그인에 성공한 뒤 — 웹 온보딩과 같은 판정으로 상태를 정한다. **토큰은 ready · needs_profile · needs_membership 에만 준다.**
 * 그 밖(정지 · 탈퇴 · 운영자 전용)은 방금 연 두 세션을 닫고 상태만 돌려준다. 로그인 기록은 `ready` 에 한 번.
 *
 * 그 전에 잠금 표를 사용자 id · 이메일로 한 번 더 본다 — Access Token 훅은 실패하면 통과시키고, 시도 표는 이메일로만 센다
 * (이메일을 바꾸기 전 주소로 잠긴 계정). 잠겼으면 두 세션을 닫고 `locked`, 못 읽었으면 닫고 `unavailable`.
 */
export async function finishAppLogin(opened: OpenedSessions, method: Extract<LoginMethod, "password" | "google">): Promise<AppLoginResult> {
  try {
    const lock = await readAccountLock({ userId: opened.user.id, email: opened.user.email ?? null });
    if (lock !== "clear") {
      await closeOpenedSessions(opened);
      return { ok: false, errorKey: lock === "locked" ? "locked" : "unavailable" };
    }
    const state = await onboardingStateForUser(opened.user);
    if (state.status === "ready" && !state.operatorOnly) {
      const session = await buildAppSessionForUser({ userId: opened.user.id, email: opened.user.email ?? null });
      if (session && hasOrganizationContext(session)) {
        await logLoginSucceededFor({ organizationId: session.organization.id, userId: opened.user.id }, method);
      }
      return { ok: true, body: { ok: true, status: "ready", app: tokensOf(opened.app), web: tokensOf(opened.web), webPath: "/mobile" } };
    }
    if (state.status === "needs_profile" || state.status === "needs_membership") {
      return {
        ok: true,
        body: { ok: true, status: state.status, app: tokensOf(opened.app), web: tokensOf(opened.web), webPath: "/onboarding" },
      };
    }
    await closeOpenedSessions(opened);
    return { ok: false, errorKey: state.status === "ready" ? "operator_only" : state.status };
  } catch (error) {
    // 상태를 못 정했으면 토큰을 주지 않는다 — 연 세션을 닫고 잠깐 뒤 다시.
    await closeOpenedSessions(opened);
    console.error("[app-api] login state failed", { name: error instanceof Error ? error.name : "unknown" });
    return { ok: false, errorKey: "unavailable" };
  }
}
