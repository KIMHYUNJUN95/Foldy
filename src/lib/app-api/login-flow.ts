import "server-only";

import type { Session, SupabaseClient, User } from "@supabase/supabase-js";

import type { AppLoginSuccess, AppSessionTokens } from "@/lib/app-api/contract/auth";
import type { AppApiErrorKey } from "@/lib/app-api/contract/errors";
import type { PasswordSignInResult } from "@/lib/app-api/login-core";
import { buildAppSessionForUser } from "@/lib/app-api/session-core";
import { closeTokenSession, createAppAuthClient } from "@/lib/app-api/supabase";
import { logLoginSucceededFor } from "@/lib/activity-log-login";
import { readAccountLock } from "@/lib/auth-attempt-limit";
import { onboardingStateForUser } from "@/lib/onboarding";
import { hasOrganizationContext } from "@/lib/session-context";
import type { Database } from "@/types/database";

/**
 * 앱 로그인의 뒷부분 — 세션 두 개 열기(앱용 · 앱 안 웹 화면용)와 로그인 뒤 상태 판정(planning/23a §4-1 · §4-4).
 * `openTwoSessions` 는 로그인 방법을 가리지 않는다 — Google(id 토큰)은 IP 한도와 함께 R2-2 에서 붙인다(§4-2).
 * 둘 다 평소 로그인이라 잠금 훅(`202612020005`)이 그대로 걸린다. 토큰은 응답 몸통 말고 어디에도 남기지 않는다.
 */

export type OpenedSessions = { user: User; app: Session; web: Session };

type AuthClient = SupabaseClient<Database>;
type SignInAttempt = { session: Session | null; user: User | null; errorMessage: string | null };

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
    return { ok: false, message: first.errorMessage ?? "missing session" };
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
    return { ok: false, message: second.errorMessage ?? "missing session", countable: false };
  }
  return { ok: true, value: { user: first.user, app: first.session, web: second.session } };
}

export function passwordSignInOnce(email: string, password: string) {
  return async (client: AuthClient): Promise<SignInAttempt> => {
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    return { session: data.session, user: data.user, errorMessage: error ? error.message : null };
  };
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
export async function finishAppLogin(opened: OpenedSessions, method: "password"): Promise<AppLoginResult> {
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
