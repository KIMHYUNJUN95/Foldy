import "server-only";

import type { User } from "@supabase/supabase-js";

import type { AppApiErrorKey } from "@/lib/app-api/contract/errors";
import { APP_CLIENT_HEADER, parseAppClientHeader, parseBearerAuthorization, type AppClientInfo } from "@/lib/app-api/contract/headers";
import { appError } from "@/lib/app-api/respond";
import { buildAppSessionForUser } from "@/lib/app-api/session-core";
import { createAppAuthClient } from "@/lib/app-api/supabase";
import { readAccountLock } from "@/lib/auth-attempt-limit";
import { onboardingStateForUser } from "@/lib/onboarding";
import type { AppSession } from "@/lib/session";

/**
 * 앱 API 인증 — `Authorization: Bearer <접근 토큰>` 만 본다. **쿠키로 사용자를 정하지 않는다**(쿠키만 보낸 요청은 401).
 *
 * 두 단계(planning/23a §4-3 · docs/engineering/05-rls-permissions.md 「앱 Bearer API」):
 * - `read`  — 토큰 서명 · 만료만 서버 안에서 확인(`getClaims(jwt)`) → 공용 세션 조립. 웹 세션 조립과 같은 수준이라
 *             계정 정지 · 잠금은 토큰이 끝날 때까지 늦을 수 있다. 소속 정지 · 단계 변경은 요청마다 DB 에서 읽어 바로 반영.
 * - `strict` — 위에 더해 Auth 서버에 사용자 확인(`getUser(jwt)` — 정지면 403 `user_banned` 또는 앞날의 `banned_until`)과
 *             잠금 표(사용자 id · 이메일 둘 다) 확인. 쓰기 · 회사 바꾸기 · **전용 「출입 코드 값 보기」 API**(아직 없음)에 쓴다.
 *             손님 메시지 대화 읽기는 `read` 다(웹과 같은 수준) — 대화 속 우리 쪽 글의 코드는 권한 키(`canSeeCodes`)로 가린다.
 *             그래서 정지 · 잠긴 계정은 토큰이 끝날 때까지 대화 속 코드를 읽을 수 있다(05-rls-permissions 「앱 손님 메시지 읽기 API」 한계).
 *             **확인을 못 하면 통과가 아니라 503**(닫힌 쪽).
 *
 * 401 `unauthorized` 는 「토큰이 끝났거나 틀렸다」뿐이다(앱은 이 키에만 갱신한다). 인증 서버에 닿지 못한 것은 503 — 로그아웃시키지 않는다.
 */
export type AppAuthLevel = "read" | "strict";

export type AppIdentity = {
  userId: string;
  email: string | null;
  accessToken: string;
  /** 앱이 보낸 `X-Foldy-Client`(모양이 맞을 때만). */
  client: AppClientInfo | null;
  /** `strict` 에서 Auth 서버가 준 최신 사용자. `read` 는 null. */
  user: User | null;
};

export type AppRequestContext = AppIdentity & { session: AppSession };

type Result<T> = { ok: true; value: T } | { ok: false; response: Response };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const deny = (errorKey: AppApiErrorKey): { ok: false; response: Response } => ({ ok: false, response: appError(errorKey) });

function isUnreachable(error: unknown): boolean {
  if (!error || typeof error !== "object") return true;
  const { name, status } = error as { name?: unknown; status?: unknown };
  if (name === "AuthRetryableFetchError") return true;
  return typeof status === "number" && (status === 0 || status >= 500 || status === 429);
}

/**
 * auth-js(2.106.1)의 `getClaims(jwt)` 는 만료 · exp 없음을 AuthError 가 아닌 **보통 Error 로 던진다**(`validateExp`).
 * 이 둘은 장애가 아니라 끝난 토큰이다. 그 밖에 던져진 것(연결 실패 등)은 장애로 둔다.
 */
function isExpiredTokenError(error: unknown): boolean {
  return error instanceof Error && (error.message === "JWT has expired" || error.message === "Missing exp claim");
}

const isBannedError = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === "user_banned";

function isBannedNow(user: User): boolean {
  const until = (user as User & { banned_until?: string | null }).banned_until;
  if (!until) return false;
  const time = new Date(until).getTime();
  return !Number.isNaN(time) && time > Date.now();
}

/** Auth 서버에 이 토큰의 사용자를 묻는다. 정지 → `disabled`, 토큰 문제 → `unauthorized`, 못 물어봄 → `unavailable`. */
async function fetchTokenUser(accessToken: string, expectedUserId: string): Promise<Result<User>> {
  try {
    const { data, error } = await createAppAuthClient().auth.getUser(accessToken);
    if (error) {
      if (isBannedError(error)) return deny("disabled");
      return deny(isUnreachable(error) ? "unavailable" : "unauthorized");
    }
    const user = data.user;
    if (!user || user.id !== expectedUserId) return deny("unauthorized");
    if (isBannedNow(user)) return deny("disabled");
    return { ok: true, value: user };
  } catch {
    return deny("unavailable");
  }
}

/** 토큰만 확인한다(세션 조립 없음) — 로그아웃처럼 회사가 없어도 되는 곳. */
export async function authenticateAppToken(request: Request, level: AppAuthLevel): Promise<Result<AppIdentity>> {
  const accessToken = parseBearerAuthorization(request.headers.get("authorization"));
  if (!accessToken) return deny("unauthorized");

  let userId: string;
  let email: string | null;
  try {
    const { data, error } = await createAppAuthClient().auth.getClaims(accessToken);
    if (error) {
      // 대칭 키(HS256) 토큰은 auth-js 가 Auth 서버에 물어 확인한다 — 그때 정지 계정이 여기로 온다.
      if (isBannedError(error)) return deny("disabled");
      return deny(isUnreachable(error) ? "unavailable" : "unauthorized");
    }
    const claims = data?.claims;
    // 익명 키 · 서비스 키 · 익명 로그인 토큰은 사람이 아니다.
    if (!claims || typeof claims.sub !== "string" || !UUID_RE.test(claims.sub)) return deny("unauthorized");
    if (claims.role !== "authenticated" || claims.is_anonymous === true) return deny("unauthorized");
    userId = claims.sub;
    email = typeof claims.email === "string" && claims.email ? claims.email : null;
  } catch (error) {
    return deny(isExpiredTokenError(error) ? "unauthorized" : "unavailable");
  }

  const client = parseAppClientHeader(request.headers.get(APP_CLIENT_HEADER));
  if (level === "read") return { ok: true, value: { userId, email, accessToken, client, user: null } };

  const fetched = await fetchTokenUser(accessToken, userId);
  if (!fetched.ok) return fetched;
  const user = fetched.value;
  // 잠금은 토큰만 봐서는 모른다 — 이미 받은 토큰은 잠긴 뒤에도 Auth 서버를 통과한다(23a §7-0).
  // 이메일은 Auth 서버가 방금 준 값과 토큰의 값 둘 다 본다(이메일을 바꾼 계정).
  const emails = new Set([user.email, email].filter((value): value is string => Boolean(value)).map((value) => value.toLowerCase()));
  const checks = await Promise.all(
    emails.size > 0 ? [...emails].map((value) => readAccountLock({ userId, email: value })) : [readAccountLock({ userId, email: null })],
  );
  if (checks.includes("locked")) return deny("locked");
  if (checks.includes("unknown")) return deny("unavailable");

  return { ok: true, value: { userId, email: user.email ?? email, accessToken, client, user } };
}

/** 세션이 없는 까닭 → 오류 키. 웹 온보딩과 같은 판정(`onboardingStateForUser`). */
async function sessionlessErrorKey(identity: AppIdentity): Promise<AppApiErrorKey> {
  let user = identity.user;
  if (!user) {
    const fetched = await fetchTokenUser(identity.accessToken, identity.userId);
    if (!fetched.ok) {
      const body = (await fetched.response.clone().json()) as { errorKey: AppApiErrorKey };
      return body.errorKey;
    }
    user = fetched.value;
  }
  const state = await onboardingStateForUser(user);
  if (state.status === "ready") return state.operatorOnly ? "operator_only" : "unavailable";
  return state.status;
}

/** 토큰 확인 + 공용 세션 조립. 회사 · 단계 · 권한 키는 웹과 같은 함수가 정한다 — 요청이 준 회사 id 는 어디에도 쓰지 않는다. */
export async function requireAppSession(request: Request, level: AppAuthLevel): Promise<Result<AppRequestContext>> {
  const authenticated = await authenticateAppToken(request, level);
  if (!authenticated.ok) return authenticated;
  const identity = authenticated.value;
  try {
    const session = await buildAppSessionForUser({ userId: identity.userId, email: identity.email });
    if (session) return { ok: true, value: { ...identity, session } };
    return deny(await sessionlessErrorKey(identity));
  } catch (error) {
    // 권한 표를 못 읽었다(`getIdentityRows` 가 던짐) — 권한 없는 세션을 만들지 않고 잠깐 뒤 다시.
    console.error("[app-api] session build failed", { name: error instanceof Error ? error.name : "unknown" });
    return deny("unavailable");
  }
}
