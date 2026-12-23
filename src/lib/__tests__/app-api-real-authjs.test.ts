// R2-1 — 흉내 낸 클라이언트가 아니라 **진짜 auth-js** 가 내는 오류 모양으로 확인한다(네트워크만 가로챔).
// 만료 토큰은 401(503 아님) · 인증 서버 장애는 503 · 이미 닫힌 세션 로그아웃은 "gone" · banned_until 은 정지.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ getPublicSupabaseEnv: () => ({ url: "https://auth.test", anonKey: "anon" }) }));
vi.mock("@/lib/auth-attempt-limit", () => ({ readAccountLock: async () => "clear" }));
vi.mock("@/lib/app-api/session-core", () => ({ buildAppSessionForUser: async () => null }));
vi.mock("@/lib/onboarding", () => ({ onboardingStateForUser: async () => ({ status: "needs_membership" }) }));

import { authenticateAppToken } from "@/lib/app-api/auth";
import { closeTokenSession } from "@/lib/app-api/supabase";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const now = () => Math.floor(Date.now() / 1000);

/** 로컬 Supabase 와 같은 HS256 토큰 — 서명 확인은 auth-js 가 Auth 서버(`/user`)에 맡긴다. */
function jwt(payload: Record<string, unknown>) {
  return `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER, role: "authenticated", email: "staff@example.com", ...payload })}.c2lnbmF0dXJl`;
}
const bearer = (token: string) => new Request("https://app.test/api/app/v1/me", { headers: { authorization: `Bearer ${token}` } });

const API_VERSION = { "content-type": "application/json", "x-supabase-api-version": "2024-01-01" };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: API_VERSION });

const fetchMock = vi.fn();
async function statusOf(result: { ok: boolean; response?: Response }) {
  expect(result.ok).toBe(false);
  return { status: result.response!.status, body: await result.response!.json() };
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("getClaims(jwt) — 진짜 auth-js", () => {
  it("만료된 토큰 → 401 unauthorized(앱이 갱신하도록), Auth 서버에 묻지 않는다", async () => {
    const out = await statusOf(await authenticateAppToken(bearer(jwt({ exp: now() - 60 })), "read"));
    expect(out).toEqual({ status: 401, body: { ok: false, errorKey: "unauthorized" } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("exp 가 없는 토큰 → 401", async () => {
    const out = await statusOf(await authenticateAppToken(bearer(jwt({})), "strict"));
    expect(out.status).toBe(401);
  });

  it("인증 서버에 닿지 못하면 503 unavailable(로그아웃시키지 않는다)", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    const out = await statusOf(await authenticateAppToken(bearer(jwt({ exp: now() + 600 })), "read"));
    expect(out).toEqual({ status: 503, body: { ok: false, errorKey: "unavailable" } });
  });

  it("인증 서버 502 → 503", async () => {
    fetchMock.mockImplementation(async () => new Response("bad gateway", { status: 502 }));
    const out = await statusOf(await authenticateAppToken(bearer(jwt({ exp: now() + 600 })), "read"));
    expect(out.status).toBe(503);
  });

  it("서버가 토큰을 거절(위조 서명) → 401", async () => {
    fetchMock.mockImplementation(async () => reply(403, { code: "bad_jwt", message: "invalid JWT: signature is invalid" }));
    const out = await statusOf(await authenticateAppToken(bearer(jwt({ exp: now() + 600 })), "read"));
    expect(out.status).toBe(401);
  });

  it("정지된 계정(403 user_banned) → disabled", async () => {
    fetchMock.mockImplementation(async () => reply(403, { code: "user_banned", message: "User is banned" }));
    const out = await statusOf(await authenticateAppToken(bearer(jwt({ exp: now() + 600 })), "strict"));
    expect(out).toEqual({ status: 403, body: { ok: false, errorKey: "disabled" } });
  });

  it("엄격 단계 — 돌려받은 사용자의 banned_until 이 앞날이면 disabled, 지난 날이면 통과", async () => {
    const user = (banned_until: string) => async () => reply(200, { id: USER, email: "staff@example.com", banned_until });
    fetchMock.mockImplementation(user(new Date(Date.now() + 3600_000).toISOString()));
    const out = await statusOf(await authenticateAppToken(bearer(jwt({ exp: now() + 600 })), "strict"));
    expect(out).toEqual({ status: 403, body: { ok: false, errorKey: "disabled" } });

    fetchMock.mockImplementation(user(new Date(Date.now() - 3600_000).toISOString()));
    expect((await authenticateAppToken(bearer(jwt({ exp: now() + 600 })), "strict")).ok).toBe(true);
  });
});

describe("closeTokenSession — 진짜 auth-js admin.signOut", () => {
  const token = jwt({ exp: now() + 600 });

  it("닫힘 → closed, 이 세션만(scope=local)", async () => {
    fetchMock.mockImplementation(async () => new Response(null, { status: 204 }));
    expect(await closeTokenSession(token)).toBe("closed");
    expect(String(fetchMock.mock.calls[0][0])).toContain("/logout?scope=local");
  });

  it("이미 닫힌 세션(session_not_found → AuthSessionMissingError, status 400) → gone", async () => {
    fetchMock.mockImplementation(async () => reply(403, { code: "session_not_found", message: "Session from session_id claim in JWT does not exist" }));
    expect(await closeTokenSession(token)).toBe("gone");
  });

  it("다른 400 은 gone 이 아니다", async () => {
    fetchMock.mockImplementation(async () => reply(400, { code: "validation_failed", message: "bad scope" }));
    expect(await closeTokenSession(token)).toBe("error");
  });

  it("서버 장애 · 연결 실패 → error", async () => {
    fetchMock.mockImplementation(async () => new Response("down", { status: 503 }));
    expect(await closeTokenSession(token)).toBe("error");
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    expect(await closeTokenSession(token)).toBe("error");
  });
});
