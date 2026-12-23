// R2-1 — 앱 Bearer 인증(src/lib/app-api/auth.ts): 쿠키만으로는 안 됨 · 위조/만료 토큰 · 정지 · 잠금 · 확인 실패는 닫힌 쪽.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const JWT = "head.body.sig";

const m = vi.hoisted(() => ({
  getClaims: vi.fn(),
  getUser: vi.fn(),
  readAccountLock: vi.fn(),
  buildSession: vi.fn(),
  onboarding: vi.fn(),
}));

vi.mock("@/lib/app-api/supabase", () => ({
  createAppAuthClient: () => ({ auth: { getClaims: m.getClaims, getUser: m.getUser } }),
}));
vi.mock("@/lib/auth-attempt-limit", () => ({ readAccountLock: m.readAccountLock }));
vi.mock("@/lib/app-api/session-core", () => ({ buildAppSessionForUser: m.buildSession }));
vi.mock("@/lib/onboarding", () => ({ onboardingStateForUser: m.onboarding }));

import { authenticateAppToken, requireAppSession } from "@/lib/app-api/auth";

const SESSION = { organization: { id: "org-1", name: "A" }, user: { id: USER }, capabilities: [], supportMode: null };

function req(headers: Record<string, string> = {}) {
  return new Request("https://app.test/api/app/v1/me", { headers });
}
const bearer = (extra: Record<string, string> = {}) => req({ authorization: `Bearer ${JWT}`, ...extra });

async function errorOf(result: { ok: boolean; response?: Response }) {
  expect(result.ok).toBe(false);
  const response = result.response as Response;
  return { status: response.status, body: await response.json(), cache: response.headers.get("cache-control") };
}

beforeEach(() => {
  vi.clearAllMocks();
  m.getClaims.mockResolvedValue({ data: { claims: { sub: USER, email: "Staff@Example.com", role: "authenticated" } }, error: null });
  m.getUser.mockResolvedValue({ data: { user: { id: USER, email: "staff@example.com" } }, error: null });
  m.readAccountLock.mockResolvedValue("clear");
  m.buildSession.mockResolvedValue(SESSION);
  m.onboarding.mockResolvedValue({ status: "needs_membership" });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("누구인지 — Authorization: Bearer 만", () => {
  it("쿠키만 보낸 요청은 401 — Auth 서버에 묻지도 않는다", async () => {
    const out = await errorOf(await requireAppSession(req({ cookie: "sb-x-auth-token=base64-abc; foldy-support=v1.x" }), "read"));
    expect(out).toEqual({ status: 401, body: { ok: false, errorKey: "unauthorized" }, cache: "no-store" });
    expect(m.getClaims).not.toHaveBeenCalled();
    expect(m.buildSession).not.toHaveBeenCalled();
  });

  it("쿠키가 같이 와도 토큰의 사용자로만 세션을 만든다", async () => {
    const result = await requireAppSession(bearer({ cookie: "sb-x-auth-token=someone-else; foldy-support=v1.other-org" }), "read");
    expect(result.ok).toBe(true);
    expect(m.getClaims).toHaveBeenCalledWith(JWT);
    expect(m.buildSession).toHaveBeenCalledWith({ userId: USER, email: "Staff@Example.com" });
  });

  it("위조 토큰(getClaims 오류) → 401", async () => {
    m.getClaims.mockResolvedValue({ data: null, error: { name: "AuthInvalidJwtError", message: "bad signature", status: 400 } });
    expect((await errorOf(await requireAppSession(bearer(), "read"))).status).toBe(401);
  });

  // auth-js 2.106.1 은 만료 · exp 없음을 AuthError 가 아닌 보통 Error 로 **던진다**(`validateExp`).
  it.each(["JWT has expired", "Missing exp claim"])("만료 토큰 — getClaims 가 Error(%s) 를 던짐 → 401(503 아님)", async (message) => {
    m.getClaims.mockRejectedValue(new Error(message));
    const out = await errorOf(await requireAppSession(bearer(), "read"));
    expect(out).toEqual({ status: 401, body: { ok: false, errorKey: "unauthorized" }, cache: "no-store" });
  });

  it("진짜 장애(연결 실패 · 모르는 오류)는 그대로 503", async () => {
    m.getClaims.mockRejectedValue(new TypeError("fetch failed"));
    expect((await errorOf(await requireAppSession(bearer(), "read"))).status).toBe(503);
    m.getClaims.mockResolvedValue({ data: null, error: { name: "AuthRetryableFetchError", message: "fetch failed", status: 0 } });
    expect((await errorOf(await requireAppSession(bearer(), "read"))).status).toBe(503);
  });

  it.each([
    ["익명 키", { sub: undefined, role: "anon" }],
    ["서비스 키", { role: "service_role" }],
    ["익명 로그인", { sub: USER, role: "authenticated", is_anonymous: true }],
    ["sub 가 UUID 가 아님", { sub: "1 or 1=1", role: "authenticated" }],
  ])("%s 토큰은 사람이 아니다 → 401", async (_name, claims) => {
    m.getClaims.mockResolvedValue({ data: { claims }, error: null });
    expect((await errorOf(await authenticateAppToken(bearer(), "read"))).body.errorKey).toBe("unauthorized");
  });

  it("읽기 단계는 Auth 서버 사용자 확인 · 잠금 표를 보지 않는다", async () => {
    const result = await requireAppSession(bearer({ "x-foldy-client": "ios/1.2.3" }), "read");
    expect(result.ok && result.value.client).toEqual({ platform: "ios", version: "1.2.3" });
    expect(m.getUser).not.toHaveBeenCalled();
    expect(m.readAccountLock).not.toHaveBeenCalled();
  });
});

describe("엄격 단계 — 쓰기 · 회사 바꾸기 · 출입 코드", () => {
  it("통과: getUser(jwt) + 잠금 표(사용자 id · 이메일)", async () => {
    const result = await requireAppSession(bearer(), "strict");
    expect(result.ok).toBe(true);
    expect(m.getUser).toHaveBeenCalledWith(JWT);
    expect(m.readAccountLock).toHaveBeenCalledWith({ userId: USER, email: "staff@example.com" });
  });

  it("정지된 계정 — getUser 403 user_banned → disabled(403)", async () => {
    m.getUser.mockResolvedValue({ data: { user: null }, error: { status: 403, code: "user_banned", message: "User is banned" } });
    const out = await errorOf(await requireAppSession(bearer(), "strict"));
    expect(out).toEqual({ status: 403, body: { ok: false, errorKey: "disabled" }, cache: "no-store" });
    expect(m.buildSession).not.toHaveBeenCalled();
  });

  it("정지된 계정 — 오류 없이 돌아온 사용자의 banned_until 이 앞날이면 disabled", async () => {
    m.getUser.mockResolvedValue({ data: { user: { id: USER, email: "staff@example.com", banned_until: new Date(Date.now() + 60_000).toISOString() } }, error: null });
    const out = await errorOf(await requireAppSession(bearer(), "strict"));
    expect(out.body).toEqual({ ok: false, errorKey: "disabled" });
    expect(m.readAccountLock).not.toHaveBeenCalled();
    expect(m.buildSession).not.toHaveBeenCalled();
  });

  it("banned_until 이 지난 날이면 정지가 아니다", async () => {
    m.getUser.mockResolvedValue({ data: { user: { id: USER, email: "staff@example.com", banned_until: "2020-01-01T00:00:00Z" } }, error: null });
    expect((await requireAppSession(bearer(), "strict")).ok).toBe(true);
  });

  it("잠긴 계정 → locked(403), 세션을 만들지 않는다", async () => {
    m.readAccountLock.mockResolvedValue("locked");
    expect((await errorOf(await requireAppSession(bearer(), "strict"))).body.errorKey).toBe("locked");
    expect(m.buildSession).not.toHaveBeenCalled();
  });

  it("이메일을 바꾼 계정 — 토큰의 옛 이메일로 걸린 잠금도 본다", async () => {
    m.getClaims.mockResolvedValue({ data: { claims: { sub: USER, email: "old@example.com", role: "authenticated" } }, error: null });
    m.readAccountLock.mockImplementation(async ({ email }: { email: string }) => (email === "old@example.com" ? "locked" : "clear"));
    expect((await errorOf(await requireAppSession(bearer(), "strict"))).body.errorKey).toBe("locked");
    expect(m.readAccountLock).toHaveBeenCalledTimes(2);
  });

  it("닫힌 쪽 — 잠금 표를 못 읽으면 503(통과 아님)", async () => {
    m.readAccountLock.mockResolvedValue("unknown");
    const out = await errorOf(await requireAppSession(bearer(), "strict"));
    expect(out.status).toBe(503);
    expect(out.body).toEqual({ ok: false, errorKey: "unavailable" });
  });

  it.each([
    ["Auth 서버 5xx", () => m.getUser.mockResolvedValue({ data: { user: null }, error: { status: 502, message: "bad gateway" } })],
    ["연결 실패", () => m.getUser.mockResolvedValue({ data: { user: null }, error: { name: "AuthRetryableFetchError", status: 0, message: "fetch failed" } })],
    ["던짐", () => m.getUser.mockRejectedValue(new Error("network"))],
  ])("닫힌 쪽 — getUser %s → 503", async (_name, arrange) => {
    arrange();
    expect((await errorOf(await requireAppSession(bearer(), "strict"))).status).toBe(503);
    expect(m.buildSession).not.toHaveBeenCalled();
  });

  it("Auth 서버가 토큰을 거절(로그아웃된 세션) → 401", async () => {
    m.getUser.mockResolvedValue({ data: { user: null }, error: { status: 403, code: "session_not_found", message: "Session from session_id claim in JWT does not exist" } });
    expect((await errorOf(await requireAppSession(bearer(), "strict"))).status).toBe(401);
  });

  it("getUser 가 다른 사람을 돌려주면 401", async () => {
    m.getUser.mockResolvedValue({ data: { user: { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", email: "x@y.z" } }, error: null });
    expect((await errorOf(await requireAppSession(bearer(), "strict"))).status).toBe(401);
  });
});

describe("세션이 없는 까닭", () => {
  it.each(["needs_profile", "needs_membership", "suspended", "removed", "disabled"] as const)("%s → 403 그 키", async (status) => {
    m.buildSession.mockResolvedValue(null);
    m.onboarding.mockResolvedValue({ status });
    const out = await errorOf(await requireAppSession(bearer(), "read"));
    expect(out).toEqual({ status: 403, body: { ok: false, errorKey: status }, cache: "no-store" });
  });

  it("회사 없는 운영자 → operator_only", async () => {
    m.buildSession.mockResolvedValue(null);
    m.onboarding.mockResolvedValue({ status: "ready", operatorOnly: true });
    expect((await errorOf(await requireAppSession(bearer(), "read"))).body.errorKey).toBe("operator_only");
  });

  it("권한 표를 못 읽으면(던짐) 503 — 권한 없는 세션을 만들지 않는다", async () => {
    m.buildSession.mockRejectedValue(new Error("identity rows unavailable"));
    expect((await errorOf(await requireAppSession(bearer(), "read"))).status).toBe(503);
  });
});

describe("기록 · 응답에 토큰이 없다", () => {
  it("실패 응답 몸통 · console.error 어디에도 토큰 글자가 없다", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    m.buildSession.mockRejectedValue(new Error(`boom ${JWT}`));
    const result = await requireAppSession(bearer(), "strict");
    const text = result.ok ? "" : await result.response.text();
    expect(text).not.toContain(JWT);
    expect(JSON.stringify(spy.mock.calls)).not.toContain(JWT);
  });
});
