// R2-1 — 앱 로그인 route(비밀번호): 모든 상태, 세션 두 개, 잠금 경합 때 둘 다 닫기, 토큰이 오류 응답 · 기록에 없음.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const APP = { access_token: "app.access.tok", refresh_token: "app-refresh", expires_at: 2000000000, expires_in: 3600 };
const WEB = { access_token: "web.access.tok", refresh_token: "web-refresh", expires_at: 2000000001, expires_in: 3600 };
const SECRETS = [APP.access_token, APP.refresh_token, WEB.access_token, WEB.refresh_token, "correct-horse"];

const m = vi.hoisted(() => ({
  begin: vi.fn(),
  finish: vi.fn(),
  takeRateLimit: vi.fn(),
  readAccountLock: vi.fn(),
  verifyCaptcha: vi.fn(),
  signIns: [] as Array<() => unknown>,
  signInCalls: [] as unknown[],
  closed: [] as string[],
  resetMail: vi.fn(),
  onboarding: vi.fn(),
  buildSession: vi.fn(),
  logLogin: vi.fn(),
  clients: 0,
}));

vi.mock("@/lib/auth-attempt-limit", () => ({
  LOGIN_RULES: { captchaAfter: 3 },
  beginLoginAttempt: m.begin,
  finishLoginAttempt: m.finish,
  takeRateLimit: m.takeRateLimit,
  readAccountLock: m.readAccountLock,
}));
vi.mock("@/lib/turnstile", () => ({ verifyTurnstileToken: m.verifyCaptcha }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({ auth: { resetPasswordForEmail: m.resetMail } }) }));
vi.mock("@/lib/app-api/supabase", () => ({
  createAppAuthClient: () => {
    m.clients += 1;
    const next = async () => (m.signIns.shift() ?? (() => ({ data: { session: null, user: null }, error: { message: "Invalid login credentials" } })))();
    return {
      auth: {
        signInWithPassword: async (args: unknown) => {
          m.signInCalls.push(args);
          return next();
        },
      },
    };
  },
  closeTokenSession: async (token: string) => {
    m.closed.push(token);
    return "closed";
  },
}));
vi.mock("@/lib/onboarding", () => ({ onboardingStateForUser: m.onboarding }));
vi.mock("@/lib/app-api/session-core", () => ({ buildAppSessionForUser: m.buildSession }));
vi.mock("@/lib/activity-log-login", () => ({ logLoginSucceededFor: m.logLogin }));

import { POST as passwordLogin } from "@/app/api/app/v1/auth/login/route";

const user = { id: USER, email: "staff@example.com" };
const ok = (session: typeof APP) => () => ({ data: { session, user }, error: null });
const fail = (message: string) => () => ({ data: { session: null, user: null }, error: { message } });

function post(body: unknown, headers: Record<string, string> = {}) {
  return new Request("https://app.test/api/app/v1/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.7", host: "app.test", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
const creds = { email: " Staff@Example.com", password: "correct-horse" };

async function read(response: Response) {
  const text = await response.text();
  return { status: response.status, body: JSON.parse(text), text, cache: response.headers.get("cache-control"), retry: response.headers.get("retry-after") };
}

let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  m.signIns = [ok(APP), ok(WEB)];
  m.signInCalls = [];
  m.closed = [];
  m.clients = 0;
  m.begin.mockResolvedValue({ status: "allowed", attemptId: 7 });
  m.finish.mockResolvedValue({ lockedNow: false, failures: 0, locked: false });
  m.takeRateLimit.mockResolvedValue({ allowed: true });
  m.readAccountLock.mockResolvedValue("clear");
  m.verifyCaptcha.mockResolvedValue(true);
  m.resetMail.mockResolvedValue({ error: null });
  m.onboarding.mockResolvedValue({ status: "ready", redirectTo: "/mobile" });
  m.buildSession.mockResolvedValue({ organization: { id: "org-1", name: "A" }, user: { id: USER }, capabilities: [], supportMode: null });
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

function expectNoSecrets(text: string) {
  const logged = JSON.stringify(errorSpy.mock.calls);
  for (const secret of SECRETS) {
    expect(text).not.toContain(secret);
    expect(logged).not.toContain(secret);
  }
}

describe("POST /api/app/v1/auth/login", () => {
  it("ready — 세션 두 개(따로 만든 클라이언트), 시도 한 번, 로그인 기록 한 번", async () => {
    const out = await read(await passwordLogin(post(creds)));
    expect(out.status).toBe(200);
    expect(out.cache).toBe("no-store");
    expect(out.body).toEqual({
      ok: true,
      status: "ready",
      app: { accessToken: APP.access_token, refreshToken: APP.refresh_token, expiresAt: APP.expires_at },
      web: { accessToken: WEB.access_token, refreshToken: WEB.refresh_token, expiresAt: WEB.expires_at },
      webPath: "/mobile",
    });
    expect(m.clients).toBe(2);
    expect(m.signInCalls).toEqual([
      { email: "staff@example.com", password: "correct-horse" },
      { email: "staff@example.com", password: "correct-horse" },
    ]);
    expect(m.begin).toHaveBeenCalledTimes(1);
    expect(m.begin).toHaveBeenCalledWith({ email: "staff@example.com", ip: "203.0.113.7", captchaPassed: false });
    expect(m.finish).toHaveBeenCalledTimes(1);
    expect(m.finish).toHaveBeenCalledWith(7, "success");
    expect(m.logLogin).toHaveBeenCalledTimes(1);
    expect(m.logLogin).toHaveBeenCalledWith({ organizationId: "org-1", userId: USER }, "password");
    expect(m.closed).toEqual([]);
  });

  it.each(["needs_profile", "needs_membership"] as const)("%s — 토큰을 주고 가입 화면으로, 로그인 기록은 없다", async (status) => {
    m.onboarding.mockResolvedValue({ status });
    const out = await read(await passwordLogin(post(creds)));
    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({ ok: true, status, webPath: "/onboarding" });
    expect(out.body.app.accessToken).toBe(APP.access_token);
    expect(m.logLogin).not.toHaveBeenCalled();
    expect(m.closed).toEqual([]);
  });

  it.each([
    ["suspended", { status: "suspended" }, "suspended"],
    ["removed", { status: "removed" }, "removed"],
    ["disabled", { status: "disabled" }, "disabled"],
    ["operator_only", { status: "ready", operatorOnly: true, redirectTo: "/ops" }, "operator_only"],
  ])("%s — 토큰 없이 403, 방금 연 두 세션을 닫는다", async (_name, state, errorKey) => {
    m.onboarding.mockResolvedValue(state);
    const out = await read(await passwordLogin(post(creds)));
    expect(out.status).toBe(403);
    expect(out.body).toEqual({ ok: false, errorKey });
    expect(m.closed.sort()).toEqual([APP.access_token, WEB.access_token].sort());
    expect(m.logLogin).not.toHaveBeenCalled();
    expectNoSecrets(out.text);
  });

  it("invalid — 틀린 비밀번호: 실패 한 번으로 세고 두 번째 로그인은 하지 않는다", async () => {
    m.signIns = [fail("Invalid login credentials")];
    m.finish.mockResolvedValue({ lockedNow: false, failures: 1, locked: false });
    const out = await read(await passwordLogin(post(creds)));
    expect(out).toMatchObject({ status: 401, body: { ok: false, errorKey: "invalid" } });
    expect(m.signInCalls).toHaveLength(1);
    expect(m.finish).toHaveBeenCalledWith(7, "failure", "staff@example.com");
  });

  it("정지된 계정(비밀번호 확인 전에 거절) — 틀린 비밀번호와 같은 답, 실패로 세지 않는다", async () => {
    m.signIns = [fail("User is banned")];
    const wrong = await read(await passwordLogin(post(creds)));
    expect(wrong).toMatchObject({ status: 401, body: { ok: false, errorKey: "invalid" } });
    expect(m.finish).toHaveBeenCalledWith(7, "void", "staff@example.com");
  });

  it("email_not_confirmed — 세지 않는다", async () => {
    m.signIns = [fail("Email not confirmed")];
    const out = await read(await passwordLogin(post(creds)));
    expect(out).toMatchObject({ status: 403, body: { errorKey: "email_not_confirmed" } });
    expect(m.finish).toHaveBeenCalledWith(7, "void", "staff@example.com");
  });

  it("captcha_required · captcha_failed — Supabase 를 부르지 않는다", async () => {
    m.begin.mockResolvedValue({ status: "needs_captcha" });
    expect((await read(await passwordLogin(post(creds)))).body).toEqual({ ok: false, errorKey: "captcha_required" });
    m.verifyCaptcha.mockResolvedValue(false);
    const failed = await read(await passwordLogin(post({ ...creds, captchaToken: "tok" })));
    expect(failed).toMatchObject({ status: 403, body: { errorKey: "captcha_failed" } });
    expect(m.verifyCaptcha).toHaveBeenCalledWith("tok", "203.0.113.7");
    expect(m.signInCalls).toHaveLength(0);
  });

  it("보안 문자를 통과하면 그 사실을 판정에 넘긴다", async () => {
    await passwordLogin(post({ ...creds, captchaToken: "tok" }));
    expect(m.begin).toHaveBeenCalledWith({ email: "staff@example.com", ip: "203.0.113.7", captchaPassed: true });
  });

  it("locked — 이미 잠김: 맞는 비밀번호도 보내지 않는다", async () => {
    m.begin.mockResolvedValue({ status: "locked", lockedNow: false });
    const out = await read(await passwordLogin(post(creds)));
    expect(out).toMatchObject({ status: 403, body: { ok: false, errorKey: "locked" } });
    expect(m.signInCalls).toHaveLength(0);
    expect(m.resetMail).not.toHaveBeenCalled();
  });

  it("locked — 이번 실패로 막 잠김: 안내 메일 한 번(하루 한 번 제한을 거쳐)", async () => {
    m.signIns = [fail("Invalid login credentials")];
    m.finish.mockResolvedValue({ lockedNow: true, failures: 10, locked: true });
    const out = await read(await passwordLogin(post(creds)));
    expect(out.body).toEqual({ ok: false, errorKey: "locked" });
    expect(m.takeRateLimit).toHaveBeenCalledWith("lock_notice", { key: "staff@example.com", ip: null });
    expect(m.resetMail).toHaveBeenCalledTimes(1);
    expect(m.resetMail).toHaveBeenCalledWith("staff@example.com", {
      redirectTo: "https://app.test/auth/callback?flow=recovery&next=%2Fmobile",
    });
  });

  it("locked — Access Token 훅이 거절(account_locked)", async () => {
    m.signIns = [fail("account_locked")];
    expect((await read(await passwordLogin(post(creds)))).body).toEqual({ ok: false, errorKey: "locked" });
  });

  it("ip_limited — 429 + Retry-After", async () => {
    m.begin.mockResolvedValue({ status: "ip_limited", retryAfterSeconds: 120 });
    const out = await read(await passwordLogin(post(creds)));
    expect(out).toMatchObject({ status: 429, retry: "120", body: { ok: false, errorKey: "ip_limited", retryAfterSeconds: 120 } });
  });

  it("잠금 경합 — 판정 사이에 잠기면 방금 연 두 세션을 모두 닫고 토큰을 주지 않는다", async () => {
    m.finish.mockResolvedValue({ lockedNow: false, failures: 0, locked: true });
    const out = await read(await passwordLogin(post(creds)));
    expect(out).toMatchObject({ status: 403, body: { ok: false, errorKey: "locked" } });
    expect(m.closed.sort()).toEqual([APP.access_token, WEB.access_token].sort());
    expect(m.onboarding).not.toHaveBeenCalled();
    expect(m.logLogin).not.toHaveBeenCalled();
    expectNoSecrets(out.text);
  });

  it("두 번째 로그인이 실패 — 첫 세션을 닫고, 틀린 횟수로 세지 않고, 토큰 없음", async () => {
    m.signIns = [ok(APP), fail("Invalid login credentials")];
    const out = await read(await passwordLogin(post(creds)));
    expect(out.body.ok).toBe(false);
    expect(m.closed).toEqual([APP.access_token]);
    expect(m.finish).toHaveBeenCalledWith(7, "void", "staff@example.com");
    expectNoSecrets(out.text);
  });

  it("두 번째 로그인이 훅에서 잠김으로 거절 — 첫 세션을 닫고 locked", async () => {
    m.signIns = [ok(APP), fail("account_locked")];
    const out = await read(await passwordLogin(post(creds)));
    expect(out.body).toEqual({ ok: false, errorKey: "locked" });
    expect(m.closed).toEqual([APP.access_token]);
  });

  it("상태 판정이 던지면 — 두 세션을 닫고 503, 토큰 없음", async () => {
    m.onboarding.mockRejectedValue(new Error(`identity rows unavailable ${APP.access_token}`));
    const out = await read(await passwordLogin(post(creds)));
    expect(out).toMatchObject({ status: 503, body: { ok: false, errorKey: "unavailable" } });
    expect(m.closed).toHaveLength(2);
    expectNoSecrets(out.text);
  });

  it("계정이 있는지 알려 주지 않는다 — 없는 계정과 틀린 비밀번호의 답이 같다", async () => {
    m.signIns = [fail("Invalid login credentials")];
    const a = await read(await passwordLogin(post(creds)));
    m.signIns = [fail("Invalid login credentials")];
    const b = await read(await passwordLogin(post({ email: "nobody@example.com", password: "x" })));
    expect(a.text).toBe(b.text);
    expect(a.status).toBe(b.status);
  });

  it.each(["", "{", "[]", "null", JSON.stringify({ email: "a@b.c" }), JSON.stringify({ email: "x", password: "y" }), "x".repeat(20000)])(
    "잘못된 몸통 %# → 400, 판정 · 로그인 없음",
    async (body) => {
      const out = await read(await passwordLogin(post(body)));
      expect(out).toMatchObject({ status: 400, cache: "no-store", body: { ok: false, errorKey: "invalid_request" } });
      expect(m.begin).not.toHaveBeenCalled();
      expect(m.signInCalls).toHaveLength(0);
    },
  );

  it("쿠키는 읽지 않는다 — 다른 사람 쿠키가 와도 결과가 같다", async () => {
    const out = await read(await passwordLogin(post(creds, { cookie: "sb-x-auth-token=other; foldy-support=v1.x" })));
    expect(out.body.status).toBe("ready");
    expect(out.body.app.accessToken).toBe(APP.access_token);
  });
});

describe("로그인 뒤 잠금 표 확인 — 훅은 실패하면 통과시키므로 서버가 한 번 더 본다", () => {
  it("사용자 id · 이메일로 잠금 표를 본다", async () => {
    await passwordLogin(post(creds));
    expect(m.readAccountLock).toHaveBeenCalledWith({ userId: USER, email: "staff@example.com" });
  });

  it("잠겨 있으면 두 세션을 닫고 locked — 토큰 없음", async () => {
    m.readAccountLock.mockResolvedValue("locked");
    const out = await read(await passwordLogin(post(creds)));
    expect(out).toMatchObject({ status: 403, body: { ok: false, errorKey: "locked" } });
    expect(m.closed.sort()).toEqual([APP.access_token, WEB.access_token].sort());
    expect(m.logLogin).not.toHaveBeenCalled();
    expectNoSecrets(out.text);
  });

  it("잠금 표를 못 읽으면 두 세션을 닫고 503", async () => {
    m.readAccountLock.mockResolvedValue("unknown");
    const out = await read(await passwordLogin(post(creds)));
    expect(out).toMatchObject({ status: 503, body: { ok: false, errorKey: "unavailable" } });
    expect(m.closed).toHaveLength(2);
    expectNoSecrets(out.text);
  });
});

describe("Supabase 오류 원문 → 답", () => {
  // 로컬 GoTrue 에서 본 원문들.
  it.each([
    ["Database error querying schema", 503, "unavailable"],
    ["{}", 503, "unavailable"],
    ["fetch failed", 503, "unavailable"],
    ["Request rate limit reached", 429, "rate_limited"],
    ["Invalid login credentials", 401, "invalid"],
    ["User is banned", 401, "invalid"],
    ["Email not confirmed", 403, "email_not_confirmed"],
  ])("%s → %i %s", async (message, status, errorKey) => {
    m.signIns = [fail(message)];
    const out = await read(await passwordLogin(post(creds)));
    expect(out.status).toBe(status);
    expect(out.body).toEqual({ ok: false, errorKey });
  });

  it("정지 계정(비밀번호 확인 전 거절)과 틀린 비밀번호는 답이 똑같다", async () => {
    m.signIns = [fail("User is banned")];
    const banned = await read(await passwordLogin(post(creds)));
    m.signIns = [fail("Invalid login credentials")];
    const wrong = await read(await passwordLogin(post(creds)));
    expect({ status: banned.status, text: banned.text }).toEqual({ status: wrong.status, text: wrong.text });
  });

  it("로그인이 던지면(연결 실패) 시도를 void 로 닫고 503 — 실패로 세지 않는다", async () => {
    m.signIns = [() => { throw new TypeError("fetch failed"); }];
    const out = await read(await passwordLogin(post(creds)));
    expect(out.status).toBe(503);
    expect(m.finish).toHaveBeenCalledWith(7, "void", "staff@example.com");
    expect(m.finish).not.toHaveBeenCalledWith(7, "failure", expect.anything());
  });
});
