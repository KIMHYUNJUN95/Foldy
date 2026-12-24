import "server-only";

import { createHmac } from "node:crypto";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 로그인 계정 잠금 · 보안 문자 · 시도 제한(2026-11-26 `202611260005` → 2026-12-02 `202612020005` 로 넓힘).
 * docs/engineering/05-rls-permissions.md 「로그인 계정 잠금 · 보안 문자 · 공개 입구 IP 제한(2026-12-02)」
 *
 * 서버가 Supabase Auth 를 부르므로 Supabase 의 IP 제한은 Vercel 서버 IP 를 본다. 그래서 앱이 먼저 `public.auth_attempts`
 * (인스턴스를 넘어 맞도록 DB)에 세고 판정한다. 판정 · 기록은 DB 함수가 한 거래 안에서 한다(같은 키는 advisory lock 으로 줄 세움).
 *
 * - 로그인: 같은 계정 1시간 안 3번 틀림 → 보안 문자. 24시간 안 10번 틀림 → 계정 잠금(맞는 비밀번호도 거절, 저절로 안 풀림).
 *   성공 · 잠금 풀기는 실패 세기를 처음부터. 같은 IP 는 계정과 상관없이 10분 30번 → 10분 기다림.
 * - 그 밖(창 안 횟수만): 가입 · 확인 메일 다시 보내기 · 비밀번호 재설정 · 초대 코드 · 채용 지원서 입구 · 화면 오류 수집 ·
 *   직원 앱 Google 로그인(IP 10분 30번).
 * - 이메일 · IP · 사용자 id 원문은 DB 로 보내지 않는다 — 서버 비밀값(SUPABASE_SERVICE_ROLE_KEY 에서 고정 이름표로 파생)으로 HMAC-SHA256.
 * - DB 가 안 되면 fail open — 로그만 남기고 통과(제한기 장애로 로그인이 막히면 안 된다).
 */

export type RateLimitAction =
  | "sign_up"
  | "resend_signup"
  | "password_reset"
  | "invite"
  | "recruit"
  | "client_error"
  | "lock_notice"
  | "app_google_login"
  | "webhook_test";

export const LOGIN_RULES = {
  captchaAfter: 3,
  captchaWindowSeconds: 60 * 60,
  lockAfter: 10,
  // auth_attempts 를 하루 지나면 지우는 크론(202611260005 `auth-attempts-cleanup`)과 묶여 있다 — 하루보다 길게 하면 크론도 함께.
  lockWindowSeconds: 24 * 60 * 60,
  ipLimit: 30,
  ipWindowSeconds: 10 * 60,
} as const;

type RateLimit = { windowSeconds: number; keyKind: "email" | "user"; perKey: number; perIp: number };

export const RATE_LIMITS: Record<RateLimitAction, RateLimit> = {
  sign_up: { windowSeconds: 60 * 60, keyKind: "email", perKey: 3, perIp: 5 },
  resend_signup: { windowSeconds: 60 * 60, keyKind: "email", perKey: 3, perIp: 10 },
  password_reset: { windowSeconds: 60 * 60, keyKind: "email", perKey: 3, perIp: 10 },
  invite: { windowSeconds: 10 * 60, keyKind: "user", perKey: 10, perIp: 30 },
  // 채용 입구는 시크릿이 틀린 요청만 센다(정상 전송 · 백필은 막지 않음) — 소음 · 로그 줄이기용. 맞혀 보기 방어는 시크릿 길이(32바이트↑).
  recruit: { windowSeconds: 60 * 60, keyKind: "user", perKey: 1, perIp: 10 },
  client_error: { windowSeconds: 10 * 60, keyKind: "user", perKey: 1, perIp: 60 },
  // 잠금 안내 메일은 같은 이메일에 하루 한 번(풀고 다시 잠겨도). IP 는 보내지 않는다(perIp 는 쓰이지 않음).
  lock_notice: { windowSeconds: 24 * 60 * 60, keyKind: "email", perKey: 1, perIp: 1 },
  // 직원 앱 Google 로그인(`POST /api/app/v1/auth/google`, 202702090201) — IP 만 센다(키를 보내지 않음, perKey 는 쓰이지 않음).
  // 같은 숙소 직원들이 한 IP 를 쓰므로 비밀번호 로그인의 IP 한도와 같게 둔다. 성공한 로그인도 센다.
  app_google_login: { windowSeconds: LOGIN_RULES.ipWindowSeconds, keyKind: "user", perKey: 1, perIp: LOGIN_RULES.ipLimit },
  // 웹훅 테스트 보내기(저장된 웹훅 · 저장 전 주소 모두) — 회사 단위 1분 5번. key = 회사 id, IP 는 보내지 않는다(perIp 는 쓰이지 않음).
  webhook_test: { windowSeconds: 60, keyKind: "user", perKey: 5, perIp: 5 },
};

const HASH_LABEL = "foldy/auth-attempt-key/v1";
let derivedKey: Buffer | null = null;

function hashKey(): Buffer {
  if (!derivedKey) {
    const secret = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (!secret) throw new Error("attempt hash secret missing");
    derivedKey = createHmac("sha256", secret).update(HASH_LABEL).digest();
  }
  return derivedKey;
}

/** 64자 16진수. 이메일은 앞뒤 공백 · 대소문자를 맞춘 뒤. */
export function attemptHash(kind: "email" | "ip" | "user", value: string): string {
  const normalized = kind === "email" ? value.trim().toLowerCase() : value.trim();
  return createHmac("sha256", hashKey()).update(`${kind}|${normalized}`).digest("hex");
}

function logError(scope: string, error: unknown) {
  console.error("[auth-attempt-limit]", scope, error instanceof Error ? error.message : error);
}

export type RateLimitResult = { allowed: true } | { allowed: false; retryAfterSeconds: number };

/**
 * 창 안 횟수 제한. `key` = 이메일(가입 · 메일) 또는 사용자 id(초대 코드), 없으면 IP 만 센다. 통과면 그 자리에서 남긴다.
 */
export async function takeRateLimit(
  action: RateLimitAction,
  subject: { key?: string | null; ip: string | null },
): Promise<RateLimitResult> {
  const limit = RATE_LIMITS[action];
  try {
    const { data, error } = await getSupabaseServiceClient().rpc("take_rate_limit", {
      p_action: action,
      p_key_kind: limit.keyKind,
      p_key_hash: subject.key ? attemptHash(limit.keyKind, subject.key) : null,
      p_ip_hash: subject.ip ? attemptHash("ip", subject.ip) : null,
      p_window_seconds: limit.windowSeconds,
      p_key_limit: limit.perKey,
      p_ip_limit: limit.perIp,
    });
    if (error) {
      logError(action, error.message);
      return { allowed: true };
    }
    const wait = typeof data === "number" ? data : 0;
    return wait > 0 ? { allowed: false, retryAfterSeconds: wait } : { allowed: true };
  } catch (error) {
    logError(action, error);
    return { allowed: true };
  }
}

export type LoginGate =
  /** attemptId = null 이면 DB 가 안 돼 판정 없이 통과(fail open) — 결과도 적지 않는다. */
  | { status: "allowed"; attemptId: number | null }
  | { status: "needs_captcha" }
  | { status: "locked"; lockedNow: boolean }
  | { status: "ip_limited"; retryAfterSeconds: number };

/** 로그인 전 판정 — Supabase 를 부르기 전에. 잠긴 계정은 비밀번호를 보지도 않고 거절한다. */
export async function beginLoginAttempt(input: { email: string; ip: string | null; captchaPassed: boolean }): Promise<LoginGate> {
  try {
    const { data, error } = await getSupabaseServiceClient().rpc("auth_login_begin", {
      p_email_hash: attemptHash("email", input.email),
      p_ip_hash: input.ip ? attemptHash("ip", input.ip) : null,
      p_captcha_passed: input.captchaPassed,
      p_captcha_after: LOGIN_RULES.captchaAfter,
      p_captcha_window_seconds: LOGIN_RULES.captchaWindowSeconds,
      p_lock_after: LOGIN_RULES.lockAfter,
      p_lock_window_seconds: LOGIN_RULES.lockWindowSeconds,
      p_ip_limit: LOGIN_RULES.ipLimit,
      p_ip_window_seconds: LOGIN_RULES.ipWindowSeconds,
      p_email: input.email,
    });
    const row = Array.isArray(data) ? data[0] : null;
    if (error || !row) {
      logError("sign_in begin", error?.message ?? "no row");
      return { status: "allowed", attemptId: null };
    }
    switch (row.status) {
      case "allowed":
        return { status: "allowed", attemptId: row.attempt_id };
      case "needs_captcha":
        return { status: "needs_captcha" };
      case "locked":
        return { status: "locked", lockedNow: row.locked_now };
      case "ip_limited":
        return { status: "ip_limited", retryAfterSeconds: Math.max(1, row.retry_after_seconds) };
      default:
        logError("sign_in begin", `unknown status ${row.status}`);
        return { status: "allowed", attemptId: null };
    }
  } catch (error) {
    logError("sign_in begin", error);
    return { status: "allowed", attemptId: null };
  }
}

export type LoginOutcome = "success" | "failure" | "void";

export type LoginFinish = { lockedNow: boolean; failures: number; locked: boolean };

async function callLoginFinish(attemptId: number, outcome: LoginOutcome, email: string | null): Promise<LoginFinish | null> {
  try {
    const { data, error } = await getSupabaseServiceClient().rpc("auth_login_finish", {
      p_attempt_id: attemptId,
      p_outcome: outcome,
      p_captcha_window_seconds: LOGIN_RULES.captchaWindowSeconds,
      p_lock_after: LOGIN_RULES.lockAfter,
      p_lock_window_seconds: LOGIN_RULES.lockWindowSeconds,
      p_email: email,
    });
    const row = Array.isArray(data) ? data[0] : null;
    if (error || !row) {
      logError(`sign_in finish ${outcome}`, error?.message ?? "no row");
      return null;
    }
    return { lockedNow: row.locked_now, failures: row.failures, locked: row.locked };
  } catch (error) {
    logError(`sign_in finish ${outcome}`, error);
    return null;
  }
}

/**
 * 로그인 결과 반영. failures = 1시간 안 실패 수(다음 화면에 보안 문자를 띄울지). locked = 지금 잠겨 있다 — 성공이어도
 * begin 뒤 다른 요청이 잠갔으면 true(앱이 세션을 닫는다). 성공 반영이 실패하면 한 번 더 — 못 남기면 그 시도가 실패로 남아
 * 맞는 비밀번호를 넣은 주인이 잠금 쪽으로 밀린다.
 */
export async function finishLoginAttempt(
  attemptId: number | null,
  outcome: LoginOutcome,
  email: string | null = null,
): Promise<LoginFinish> {
  if (attemptId === null) return { lockedNow: false, failures: 0, locked: false };
  const result =
    (await callLoginFinish(attemptId, outcome, email)) ??
    (outcome === "success" ? await callLoginFinish(attemptId, outcome, email) : null);
  return result ?? { lockedNow: false, failures: 0, locked: false };
}

/** 한 번에 묻는 해시 수 — 64자 해시가 GET 주소에 들어가므로 수백 명이면 주소가 너무 길어져 읽기가 조용히 실패한다. */
export const LOCK_LOOKUP_CHUNK = 50;

/** 이 이메일들 가운데 지금 잠긴 것(소문자). 사용자 관리 화면의 「잠김」 표시용 — 읽기 실패면 빈 집합. */
export async function findLockedEmails(emails: string[]): Promise<Set<string>> {
  const byHash = new Map<string, string>();
  try {
    for (const email of emails) {
      if (email) byHash.set(attemptHash("email", email), email.trim().toLowerCase());
    }
    const hashes = [...byHash.keys()];
    const locked = new Set<string>();
    for (let i = 0; i < hashes.length; i += LOCK_LOOKUP_CHUNK) {
      const { data, error } = await getSupabaseServiceClient()
        .from("auth_account_locks")
        .select("email_hash")
        .in("email_hash", hashes.slice(i, i + LOCK_LOOKUP_CHUNK))
        .is("unlocked_at", null);
      if (error) {
        logError("locks read", error.message);
        return new Set();
      }
      for (const row of data ?? []) {
        const email = byHash.get(row.email_hash);
        if (email) locked.add(email);
      }
    }
    return locked;
  } catch (error) {
    logError("locks read", error);
    return new Set();
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 이 계정이 지금 잠겨 있나 — 사용자 id **또는** 이메일로 걸린, 아직 풀리지 않은 잠금이 하나라도 있으면 `locked`.
 * 앱 Bearer API 의 쓰기 확인용(planning/23a §4-3): 이미 받은 토큰은 잠긴 뒤에도 Auth 서버를 통과하므로 표를 직접 본다.
 * 이 파일의 다른 함수와 달리 **닫힌 쪽** — 읽지 못하면 `unknown` 을 돌려주고, 부르는 쪽이 요청을 거절한다.
 */
export async function readAccountLock(input: { userId: string; email: string | null }): Promise<"locked" | "clear" | "unknown"> {
  try {
    if (!UUID_RE.test(input.userId)) return "unknown";
    const email = input.email?.trim() ?? "";
    const filter = email
      ? `user_id.eq.${input.userId},email_hash.eq.${attemptHash("email", email)}`
      : `user_id.eq.${input.userId}`;
    const { data, error } = await getSupabaseServiceClient()
      .from("auth_account_locks")
      .select("id")
      .or(filter)
      .is("unlocked_at", null)
      .limit(1);
    if (error) {
      logError("lock read", error.message);
      return "unknown";
    }
    return (data ?? []).length > 0 ? "locked" : "clear";
  } catch (error) {
    logError("lock read", error);
    return "unknown";
  }
}

/** 잠금 풀기. true = 잠겨 있던 것을 풀었다. 실패 세기는 풀린 시각부터 다시 센다(DB 함수가 unlocked_at 을 본다). */
export async function unlockAccount(input: {
  email: string;
  method: "password_reset" | "admin";
  userId: string | null;
  actorUserId: string | null;
}): Promise<{ ok: boolean; unlocked: boolean }> {
  try {
    const emailHash = attemptHash("email", input.email);
    const userId = input.userId && UUID_RE.test(input.userId) ? input.userId : null;
    // 이메일을 바꾼 뒤라면 예전 이메일로 생긴 잠금이 user_id 로만 남는다 — Access Token 훅이 그것으로 막으므로 같이 푼다.
    const query = getSupabaseServiceClient()
      .from("auth_account_locks")
      .update({
        unlocked_at: new Date().toISOString(),
        unlock_method: input.method,
        unlocked_by: input.actorUserId,
        ...(userId ? { user_id: userId } : {}),
      });
    const { data, error } = await (userId ? query.or(`email_hash.eq.${emailHash},user_id.eq.${userId}`) : query.eq("email_hash", emailHash))
      .is("unlocked_at", null)
      .select("id");
    if (error) {
      logError("unlock", error.message);
      return { ok: false, unlocked: false };
    }
    return { ok: true, unlocked: (data ?? []).length > 0 };
  } catch (error) {
    logError("unlock", error);
    return { ok: false, unlocked: false };
  }
}
