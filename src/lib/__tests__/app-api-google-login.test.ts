// R2-2 — 앱 Google 로그인 route: 몸통 모양, IP 한도가 먼저, nonce 전달, 세션 두 개, 잠금 · 정지, 오류 매핑, 기록에 토큰 없음.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseGoogleLoginRequest } from "@/lib/app-api/contract/auth";

vi.mock("server-only", () => ({}));

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EMAIL = "staff@example.com";
const APP = { access_token: "app.access.tok", refresh_token: "app-refresh", expires_at: 2000000000, expires_in: 3600 };
const WEB = { access_token: "web.access.tok", refresh_token: "web-refresh", expires_at: 2000000001, expires_in: 3600 };
// 가짜 토큰 — 통째로 적으면 비밀값 검사(gitleaks `jwt`)에 걸려 조각으로 만든다.
const ID_TOKEN = [{ alg: "RS256" }, { sub: "google-sub-123" }]
  .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
  .concat(Buffer.from("signature-value").toString("base64url"))
  .join(".");
const NONCE = "Zm9sZHktcmF3LW5vbmNlLTAxMjM0NTY3ODktYWJjZGVm";
const SECRETS = [APP.access_token, APP.refresh_token, WEB.access_token, WEB.refresh_token, ID_TOKEN, NONCE, EMAIL];

const m = vi.hoisted(() => ({
  begin: vi.fn(),
  finish: vi.fn(),
  takeRateLimit: vi.fn(),
  readAccountLock: vi.fn(),
  signIns: [] as Array<() => unknown>,
  signInCalls: [] as unknown[],
  passwordCalls: 0,
  closed: [] as string[],
  onboarding: vi.fn(),
  buildSession: vi.fn(),
  logLogin: vi.fn(),
  clients: 0,
  order: [] as string[],
}));

vi.mock("@/lib/auth-attempt-limit", () => ({
  LOGIN_RULES: { captchaAfter: 3 },
  beginLoginAttempt: m.begin,
  finishLoginAttempt: m.finish,
  takeRateLimit: m.takeRateLimit,
  readAccountLock: m.readAccountLock,
}));
vi.mock("@/lib/turnstile", () => ({ verifyTurnstileToken: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({ auth: {} }) }));
vi.mock("@/lib/app-api/supabase", () => ({
  createAppAuthClient: () => {
    m.clients += 1;
    return {
      auth: {
        signInWithIdToken: async (args: unknown) => {
          m.order.push("signIn");
          m.signInCalls.push(args);
          return (m.signIns.shift() ?? (() => ({ data: { session: null, user: null }, error: { message: "Bad ID token", status: 400 } })))();
        },
        signInWithPassword: async () => {
          m.passwordCalls += 1;
          return { data: { session: null, user: null }, error: { message: "unexpected" } };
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

import { POST as googleLogin } from "@/app/api/app/v1/auth/google/route";

const user = { id: USER, email: EMAIL };
const ok = (session: typeof APP, as = user) => () => ({ data: { session, user: as }, error: null });
const fail = (message: string, extra: { code?: string; status?: number } = {}) => () => ({
  data: { session: null, user: null },
  error: { message, status: 400, ...extra },
});

function post(body: unknown, headers: Record<string, string> = {}) {
  return new Request("https://app.test/api/app/v1/auth/google", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.7", host: "app.test", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
const good = { idToken: ID_TOKEN, nonce: NONCE };

async function read(response: Response) {
  const text = await response.text();
  return { status: response.status, body: JSON.parse(text), text, cache: response.headers.get("cache-control"), retry: response.headers.get("retry-after") };
}

let errorSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;
let logSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  m.signIns = [ok(APP), ok(WEB)];
  m.signInCalls = [];
  m.passwordCalls = 0;
  m.closed = [];
  m.clients = 0;
  m.order = [];
  m.takeRateLimit.mockImplementation(async () => {
    m.order.push("limit");
    return { allowed: true };
  });
  m.readAccountLock.mockResolvedValue("clear");
  m.onboarding.mockResolvedValue({ status: "ready", redirectTo: "/mobile" });
  m.buildSession.mockResolvedValue({ organization: { id: "org-1", name: "A" }, user: { id: USER }, capabilities: [], supportMode: null });
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
});

/** 오류 응답과 서버 기록 어디에도 토큰 · nonce · 이메일이 없다. */
function expectNoSecrets(text: string) {
  const logged = JSON.stringify([errorSpy.mock.calls, warnSpy.mock.calls, logSpy.mock.calls]);
  for (const secret of SECRETS) {
    expect(text).not.toContain(secret);
    expect(logged).not.toContain(secret);
  }
}

describe("parseGoogleLoginRequest", () => {
  it("맞는 몸통 — 값을 그대로(다듬지 않고) 돌려준다", () => {
    expect(parseGoogleLoginRequest(good)).toEqual({ ok: true, value: good });
    expect(parseGoogleLoginRequest({ ...good, extra: 1 })).toEqual({ ok: true, value: good });
  });

  it.each([
    ["32자", "a".repeat(32), true],
    ["128자", "b".repeat(128), true],
    ["URL-safe 글자", `${"A1_-".repeat(10)}`, true],
    ["31자", "a".repeat(31), false],
    ["129자", "a".repeat(129), false],
    ["빈칸", `${"a".repeat(40)} `, false],
    ["+ / =", `${"a".repeat(40)}+/=`, false],
  ])("nonce %s", (_name, nonce, valid) => {
    expect(parseGoogleLoginRequest({ idToken: ID_TOKEN, nonce }).ok).toBe(valid);
  });

  it.each([
    ["없음", undefined],
    ["숫자", 1],
    ["빈 글", ""],
    ["두 토막", "aaa.bbb"],
    ["네 토막", "a.b.c.d"],
    ["빈칸 섞임", "aaa.bbb. ccc"],
    ["너무 김", `${"a".repeat(4096)}.b.c`],
  ])("idToken %s → 거절", (_name, idToken) => {
    expect(parseGoogleLoginRequest({ idToken, nonce: NONCE })).toEqual({ ok: false });
  });

  it.each([null, undefined, "x", 1, [], [good], { idToken: ID_TOKEN }, { nonce: NONCE }, { idToken: ID_TOKEN, nonce: 5 }])(
    "몸통 모양 %# → 거절",
    (body) => {
      expect(parseGoogleLoginRequest(body)).toEqual({ ok: false });
    },
  );
});

describe("POST /api/app/v1/auth/google", () => {
  it("ready — IP 한도 → id 토큰 로그인 두 번(따로 만든 클라이언트, 원본 nonce 그대로) → 로그인 기록", async () => {
    const out = await read(await googleLogin(post(good)));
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
      { provider: "google", token: ID_TOKEN, nonce: NONCE },
      { provider: "google", token: ID_TOKEN, nonce: NONCE },
    ]);
    expect(m.order).toEqual(["limit", "signIn", "signIn"]);
    expect(m.takeRateLimit).toHaveBeenCalledTimes(1);
    expect(m.takeRateLimit).toHaveBeenCalledWith("app_google_login", { ip: "203.0.113.7" });
    expect(m.logLogin).toHaveBeenCalledTimes(1);
    expect(m.logLogin).toHaveBeenCalledWith({ organizationId: "org-1", userId: USER }, "google");
    expect(m.closed).toEqual([]);
    // 비밀번호 로그인의 시도 표(이메일 잠금 세기) · 비밀번호 로그인은 쓰지 않는다.
    expect(m.begin).not.toHaveBeenCalled();
    expect(m.finish).not.toHaveBeenCalled();
    expect(m.passwordCalls).toBe(0);
  });

  it("ip_limited — 한도를 넘으면 인증 서버를 부르지 않는다: 429 + Retry-After", async () => {
    m.takeRateLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 120 });
    const out = await read(await googleLogin(post(good)));
    expect(out).toMatchObject({ status: 429, retry: "120", cache: "no-store" });
    expect(out.body).toEqual({ ok: false, errorKey: "ip_limited", retryAfterSeconds: 120 });
    expect(m.clients).toBe(0);
    expect(m.signInCalls).toHaveLength(0);
    expect(m.readAccountLock).not.toHaveBeenCalled();
    expectNoSecrets(out.text);
  });

  it("IP 는 로그인 route 와 같은 방법으로 구한다 — 없으면 null 로 넘긴다", async () => {
    const request = new Request("https://app.test/api/app/v1/auth/google", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(good),
    });
    expect((await read(await googleLogin(request))).status).toBe(200);
    expect(m.takeRateLimit).toHaveBeenCalledWith("app_google_login", { ip: null });
  });

  it.each(["", "{", "[]", "null", JSON.stringify({ idToken: ID_TOKEN }), JSON.stringify({ idToken: "nope", nonce: NONCE }), JSON.stringify({ idToken: ID_TOKEN, nonce: "short" }), "x".repeat(20000)])(
    "잘못된 몸통 %# → 400, 한도를 쓰지 않고 로그인도 없다",
    async (body) => {
      const out = await read(await googleLogin(post(body)));
      expect(out).toMatchObject({ status: 400, cache: "no-store", body: { ok: false, errorKey: "invalid_request" } });
      expect(m.takeRateLimit).not.toHaveBeenCalled();
      expect(m.signInCalls).toHaveLength(0);
    },
  );

  it.each(["needs_profile", "needs_membership"] as const)("%s — 토큰을 주고 가입 화면으로, 로그인 기록은 없다", async (status) => {
    m.onboarding.mockResolvedValue({ status });
    const out = await read(await googleLogin(post(good)));
    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({ ok: true, status, webPath: "/onboarding" });
    expect(out.body.web.accessToken).toBe(WEB.access_token);
    expect(m.logLogin).not.toHaveBeenCalled();
    expect(m.closed).toEqual([]);
  });

  it.each([
    ["suspended", { status: "suspended" }, "suspended"],
    ["removed", { status: "removed" }, "removed"],
    ["disabled(정지 계정)", { status: "disabled" }, "disabled"],
    ["operator_only", { status: "ready", operatorOnly: true, redirectTo: "/ops" }, "operator_only"],
  ])("%s — 토큰 없이 403, 방금 연 두 세션을 닫는다", async (_name, state, errorKey) => {
    m.onboarding.mockResolvedValue(state);
    const out = await read(await googleLogin(post(good)));
    expect(out.status).toBe(403);
    expect(out.body).toEqual({ ok: false, errorKey });
    expect(m.closed.sort()).toEqual([APP.access_token, WEB.access_token].sort());
    expect(m.logLogin).not.toHaveBeenCalled();
    expectNoSecrets(out.text);
  });

  it("정지 계정 — 인증 서버가 거절: Google 이 본인임을 확인했으므로 disabled 로 알린다", async () => {
    m.signIns = [fail("User is banned", { code: "user_banned" })];
    const out = await read(await googleLogin(post(good)));
    expect(out).toMatchObject({ status: 403, body: { ok: false, errorKey: "disabled" } });
    expect(m.signInCalls).toHaveLength(1);
    expect(m.closed).toEqual([]);
  });

  it("두 번째 로그인이 실패 — 첫 세션을 닫고 토큰을 주지 않는다", async () => {
    m.signIns = [ok(APP), fail("Bad ID token")];
    const out = await read(await googleLogin(post(good)));
    expect(out.body.ok).toBe(false);
    expect(m.closed).toEqual([APP.access_token]);
    expect(m.readAccountLock).not.toHaveBeenCalled();
    expectNoSecrets(out.text);
  });

  it("두 번째 로그인이 던지면 — 첫 세션을 닫고 503", async () => {
    m.signIns = [ok(APP), () => { throw new TypeError(`fetch failed ${ID_TOKEN}`); }];
    const out = await read(await googleLogin(post(good)));
    expect(out).toMatchObject({ status: 503, body: { ok: false, errorKey: "unavailable" } });
    expect(m.closed).toEqual([APP.access_token]);
    expectNoSecrets(out.text);
  });

  it("두 번째 로그인이 다른 사람으로 열리면 — 둘 다 닫는다", async () => {
    m.signIns = [ok(APP), ok(WEB, { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", email: "other@example.com" })];
    const out = await read(await googleLogin(post(good)));
    expect(out.body.ok).toBe(false);
    expect(m.closed.sort()).toEqual([APP.access_token, WEB.access_token].sort());
  });

  it("locked — Access Token 훅이 거절(첫 번째)", async () => {
    m.signIns = [fail("account_locked", { status: 403 })];
    const out = await read(await googleLogin(post(good)));
    expect(out).toMatchObject({ status: 403, body: { ok: false, errorKey: "locked" } });
  });

  it("locked — 훅이 두 번째에서 거절: 첫 세션을 닫는다", async () => {
    m.signIns = [ok(APP), fail("account_locked", { status: 403 })];
    const out = await read(await googleLogin(post(good)));
    expect(out.body).toEqual({ ok: false, errorKey: "locked" });
    expect(m.closed).toEqual([APP.access_token]);
  });

  it("locked — 훅이 통과시켜도 잠금 표(사용자 id · 이메일)를 한 번 더 본다: 두 세션을 닫는다", async () => {
    m.readAccountLock.mockResolvedValue("locked");
    const out = await read(await googleLogin(post(good)));
    expect(m.readAccountLock).toHaveBeenCalledWith({ userId: USER, email: EMAIL });
    expect(out).toMatchObject({ status: 403, body: { ok: false, errorKey: "locked" } });
    expect(m.closed.sort()).toEqual([APP.access_token, WEB.access_token].sort());
    expect(m.logLogin).not.toHaveBeenCalled();
    expectNoSecrets(out.text);
  });

  it("잠금 표를 못 읽으면 두 세션을 닫고 503", async () => {
    m.readAccountLock.mockResolvedValue("unknown");
    const out = await read(await googleLogin(post(good)));
    expect(out).toMatchObject({ status: 503, body: { ok: false, errorKey: "unavailable" } });
    expect(m.closed).toHaveLength(2);
  });

  it("상태 판정이 던지면 — 두 세션을 닫고 503, 토큰 없음", async () => {
    m.onboarding.mockRejectedValue(new Error(`identity rows unavailable ${APP.access_token}`));
    const out = await read(await googleLogin(post(good)));
    expect(out).toMatchObject({ status: 503, body: { ok: false, errorKey: "unavailable" } });
    expect(m.closed).toHaveLength(2);
    expectNoSecrets(out.text);
  });

  it("쿠키는 읽지 않는다 — 다른 사람 쿠키가 와도 결과가 같다", async () => {
    const out = await read(await googleLogin(post(good, { cookie: "sb-x-auth-token=other; foldy-support=v1.x" })));
    expect(out.body.status).toBe("ready");
    expect(out.body.app.accessToken).toBe(APP.access_token);
  });
});

describe("인증 서버 오류 → 답", () => {
  it.each([
    // 토큰 거절(위조 · 만료 · nonce 가 다름) — 로컬 GoTrue 2.199 원문.
    ["Bad ID token", {}, 401, "invalid"],
    ["Nonces mismatch", {}, 401, "invalid"],
    ["Passed nonce and nonce in id_token should either both exist or not.", {}, 401, "invalid"],
    // 제공자 설정이 안 됨 — 직원이 고칠 수 없다.
    ['Provider (issuer "https://accounts.google.com") is not enabled', { code: "provider_disabled" }, 503, "unavailable"],
    ["Unacceptable audience in id_token: [123-abc.apps.googleusercontent.com]", {}, 503, "unavailable"],
    // 인증 서버 장애 · 처음 보는 원문.
    ["Database error querying schema", { status: 500 }, 503, "unavailable"],
    ["{}", { status: 500 }, 503, "unavailable"],
    ["Request rate limit reached", { status: 429 }, 429, "rate_limited"],
    ["Signups not allowed for this instance", { code: "signup_disabled", status: 422 }, 403, "forbidden"],
    ["User is banned", {}, 403, "disabled"],
    ["account_locked", { status: 403 }, 403, "locked"],
    // Google 쪽 이메일이 미확인 — 다시 해도 같다. 503 으로 답하면 앱이 계속 다시 하라고 안내한다.
    ["Unverified email with google. Verify the email with google in order to sign in", { code: "provider_email_needs_verification", status: 422 }, 403, "email_not_confirmed"],
    ["Unverified email with google. A confirmation email has been sent to your google email", { status: 422 }, 403, "email_not_confirmed"],
    ["anything", { code: "provider_email_needs_verification", status: 422 }, 403, "email_not_confirmed"],
  ])("%s → %i %s", async (message, extra, status, errorKey) => {
    m.signIns = [fail(message, extra)];
    const out = await read(await googleLogin(post(good)));
    expect(out.status).toBe(status);
    expect(out.body).toEqual({ ok: false, errorKey });
    expect(m.closed).toEqual([]);
  });

  it("처음 보는 오류 원문은 기록에 남기지 않는다 — 토큰 · 이메일이 섞여 있어도", async () => {
    m.signIns = [fail(`unexpected failure for ${EMAIL} token ${ID_TOKEN} nonce ${NONCE}`, { code: "unexpected_failure", status: 500 })];
    const out = await read(await googleLogin(post(good)));
    expect(out.status).toBe(503);
    expect(errorSpy).toHaveBeenCalled();
    expectNoSecrets(out.text);
  });

  it("설정 오류는 기록에 원문 없이 종류만 남긴다(운영자가 알아채게)", async () => {
    m.signIns = [fail("Unacceptable audience in id_token: [123-abc.apps.googleusercontent.com]")];
    await googleLogin(post(good));
    const logged = JSON.stringify(errorSpy.mock.calls);
    expect(logged).toContain("provider_config");
    expect(logged).not.toContain("googleusercontent");
  });

  it("로그인이 던지면(연결 실패) 503 — 기록에 토큰 없음", async () => {
    m.signIns = [() => { throw new TypeError(`fetch failed ${ID_TOKEN}`); }];
    const out = await read(await googleLogin(post(good)));
    expect(out).toMatchObject({ status: 503, body: { ok: false, errorKey: "unavailable" } });
    expect(m.closed).toEqual([]);
    expectNoSecrets(out.text);
  });

  it("성공해도 기록에 토큰 · nonce · 이메일이 없다", async () => {
    const out = await read(await googleLogin(post(good)));
    expect(out.status).toBe(200);
    const logged = JSON.stringify([errorSpy.mock.calls, warnSpy.mock.calls, logSpy.mock.calls]);
    for (const secret of SECRETS) expect(logged).not.toContain(secret);
  });
});
