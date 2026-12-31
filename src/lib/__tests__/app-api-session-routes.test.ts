// R2-1 — 앱 route: 로그아웃(이 세션만) · 회사 바꾸기(소속 아닌 회사 거절) · /me · 웹 화면 세션 넘기기(/auth/app-session).
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T>(fn: T) => fn }));

const ME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const ORG_C = "33333333-3333-4333-8333-333333333333";
const payload = (sub: string) => Buffer.from(JSON.stringify({ sub })).toString("base64url");
const MY_APP = `my.${payload(ME)}.app`;
const MY_WEB = `my.${payload(ME)}.web`;
const OTHERS = `other.${payload(OTHER)}.token`;
const SESSION_MISSING = { name: "AuthSessionMissingError", status: 400, message: "Auth session missing!" };

const m = vi.hoisted(() => ({
  tokens: new Map<string, { sub: string; email: string }>(),
  getUserError: null as null | Record<string, unknown>,
  lock: "clear" as "clear" | "locked" | "unknown",
  signOuts: [] as Array<{ token: string; scope: string }>,
  signOutError: null as null | Record<string, unknown>,
  signOutErrors: new Map<string, Record<string, unknown>>(),
  cookieUser: null as null | string,
  forgetPush: vi.fn(),
  forgetDevice: vi.fn(),
  identity: null as unknown,
  profileUpdates: [] as Array<{ values: Record<string, unknown>; id: unknown }>,
  audits: [] as Array<Record<string, unknown>>,
  logout: vi.fn(),
  cookies: new Map<string, string>(),
  deleted: [] as string[],
  setSession: vi.fn(),
  revalidate: vi.fn(),
  profileError: null as null | Record<string, unknown>,
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getClaims: async (token: string) => {
        const found = m.tokens.get(token);
        return found
          ? { data: { claims: { sub: found.sub, email: found.email, role: "authenticated" } }, error: null }
          : { data: null, error: { name: "AuthInvalidJwtError", status: 400, message: "invalid JWT" } };
      },
      getUser: async (token: string) => {
        if (m.getUserError) return { data: { user: null }, error: m.getUserError };
        const found = m.tokens.get(token);
        return found ? { data: { user: { id: found.sub, email: found.email } }, error: null } : { data: { user: null }, error: { status: 401, message: "bad" } };
      },
      admin: {
        signOut: async (token: string, scope: string) => {
          m.signOuts.push({ token, scope });
          return { error: m.signOutErrors.get(token) ?? m.signOutError };
        },
      },
    },
  }),
}));
vi.mock("@/lib/env", () => ({ getPublicSupabaseEnv: () => ({ url: "https://x.supabase.test", anonKey: "anon" }) }));
vi.mock("@/lib/auth-attempt-limit", () => ({ readAccountLock: async () => m.lock }));
vi.mock("@/lib/identity-rows", async (orig) => ({
  ...(await orig<typeof import("@/lib/identity-rows")>()),
  getIdentityRows: async () => m.identity,
}));
vi.mock("@/lib/features", async (orig) => ({ ...(await orig<typeof import("@/lib/features")>()), getOrganizationFeatures: async () => [] }));
vi.mock("@/lib/activity-log-login", () => ({ logAccountEventFor: m.logout }));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    from: (table: string) => ({
      update: (values: Record<string, unknown>) => ({
        eq: async (_col: string, id: unknown) => {
          if (table === "profiles") m.profileUpdates.push({ values, id });
          return { error: m.profileError };
        },
      }),
      insert: async (row: Record<string, unknown>) => {
        if (table === "audit_logs") m.audits.push(...(Array.isArray(row) ? row : [row]));
        return { error: null };
      },
    }),
  }),
}));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: (fn: () => unknown) => void fn() }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    getAll: () => [...m.cookies.entries()].map(([name, value]) => ({ name, value })),
    get: (name: string) => (m.cookies.has(name) ? { name, value: m.cookies.get(name) } : undefined),
    set: (name: string, value: string) => void m.cookies.set(name, value),
    delete: (name: string) => {
      m.deleted.push(name);
      m.cookies.delete(name);
    },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  SELECTED_ORGANIZATION_HEADER: "x-foldy-org",
  getSupabaseServerClient: async () => ({
    auth: {
      setSession: m.setSession,
      // 쿠키에 남아 있던 이전 로그인의 사용자.
      getClaims: async () => (m.cookieUser ? { data: { claims: { sub: m.cookieUser } }, error: null } : { data: null, error: null }),
    },
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: m.revalidate }));
vi.mock("@/lib/push-subscription-device", () => ({ forgetDevicePushSubscription: m.forgetPush }));
vi.mock("@/lib/attendance-trusted-device", () => ({ forgetTrustedDevice: m.forgetDevice }));

import { POST as logout } from "@/app/api/app/v1/auth/logout/route";
import { GET as me } from "@/app/api/app/v1/me/route";
import { PUT as saveTabs } from "@/app/api/app/v1/bottom-tabs/route";
import { POST as switchOrg } from "@/app/api/app/v1/organization/route";
import { MAX_BOTTOM_NAV_TABS } from "@/config/navigation";
import { APP_BOTTOM_TABS_MAX } from "@/lib/app-api/contract/bottom-tabs";
import { GET as appSession } from "@/app/auth/app-session/route";

function membership(orgId: string, tier: string, extra: Record<string, unknown> = {}) {
  return {
    organization_id: orgId,
    tier,
    status: "active",
    joined_at: "2026-01-01T00:00:00Z",
    organizations: { id: orgId, name: `회사-${orgId.slice(0, 4)}`, status: "active" },
    teams: null,
    ...extra,
  };
}

function api(path: string, init: { method?: string; token?: string | null; body?: unknown; headers?: Record<string, string> } = {}) {
  return new Request(`https://app.test${path}`, {
    method: init.method ?? "POST",
    headers: { ...(init.token ? { authorization: `Bearer ${init.token}` } : {}), ...(init.headers ?? {}) },
    ...(init.body === undefined ? {} : { body: typeof init.body === "string" ? init.body : JSON.stringify(init.body) }),
  });
}
async function read(response: Response) {
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null, text, cache: response.headers.get("cache-control") };
}

let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  m.tokens = new Map([
    [MY_APP, { sub: ME, email: "me@example.com" }],
    [MY_WEB, { sub: ME, email: "me@example.com" }],
    [OTHERS, { sub: OTHER, email: "other@example.com" }],
  ]);
  m.getUserError = null;
  m.lock = "clear";
  m.signOuts = [];
  m.signOutError = null;
  m.signOutErrors = new Map();
  m.cookieUser = null;
  m.profileUpdates = [];
  m.profileError = null;
  m.audits = [];
  m.cookies = new Map();
  m.deleted = [];
  m.identity = {
    profile: { id: ME, name: "나", birth_date: "1990-01-01", gender: null, phone_number: "+81-90-0000-0000", preferred_language: "ko", last_used_organization_id: null, bottom_nav_tabs: null },
    platformAdminRole: null,
    memberships: [
      membership(ORG_A, "admin"),
      membership(ORG_B, "staff", { joined_at: "2026-02-01T00:00:00Z" }),
      membership(ORG_C, "admin", { status: "suspended", joined_at: "2026-03-01T00:00:00Z" }),
    ],
  };
  m.setSession.mockImplementation(async ({ access_token }: { access_token: string }) => {
    const found = m.tokens.get(access_token);
    if (!found) return { data: { user: null, session: null }, error: { message: "bad" } };
    m.cookies.set("sb-x-auth-token", "new-session");
    return { data: { user: { id: found.sub }, session: {} }, error: null };
  });
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/app/v1/auth/logout", () => {
  it("이 세션만 닫는다(scope local) + 로그아웃 기록", async () => {
    const out = await read(await logout(api("/api/app/v1/auth/logout", { token: MY_APP })));
    expect(out).toMatchObject({ status: 200, cache: "no-store", body: { ok: true } });
    expect(m.signOuts).toEqual([{ token: MY_APP, scope: "local" }]);
    expect(m.logout).toHaveBeenCalledWith({ organizationId: ORG_A, userId: ME }, "account.logout");
  });

  it("쓰지 않은 웹 화면용 세션도 같이 닫는다 — 둘 다 local", async () => {
    await logout(api("/api/app/v1/auth/logout", { token: MY_APP, body: { webAccessToken: MY_WEB } }));
    expect(m.signOuts).toHaveLength(2);
    expect(m.signOuts.every((s) => s.scope === "local")).toBe(true);
    expect(m.signOuts.map((s) => s.token).sort()).toEqual([MY_APP, MY_WEB].sort());
  });

  it("남의 토큰을 실어 보내도 그 사람 세션은 닫지 않는다", async () => {
    await logout(api("/api/app/v1/auth/logout", { token: MY_APP, body: { webAccessToken: OTHERS } }));
    expect(m.signOuts).toEqual([{ token: MY_APP, scope: "local" }]);
  });

  it("여러 번 불러도 같다 — 토큰 없음 · 위조 토큰은 성공, 아무것도 닫지 않는다", async () => {
    const dead = await read(await logout(api("/api/app/v1/auth/logout", { token: "dead.session.token" })));
    const none = await read(await logout(api("/api/app/v1/auth/logout", { token: null, headers: { cookie: "sb-x-auth-token=abc" } })));
    expect(dead).toMatchObject({ status: 200, body: { ok: true } });
    expect(none).toMatchObject({ status: 200, body: { ok: true } });
    expect(m.signOuts).toEqual([]);
    expect(m.logout).not.toHaveBeenCalled();
  });

  it("두 번째 로그아웃(이미 닫힌 세션 — AuthSessionMissingError 400) → 200, 기록을 또 남기지 않는다", async () => {
    expect((await read(await logout(api("/api/app/v1/auth/logout", { token: MY_APP })))).status).toBe(200);
    expect(m.logout).toHaveBeenCalledTimes(1);
    m.signOutError = SESSION_MISSING;
    const again = await read(await logout(api("/api/app/v1/auth/logout", { token: MY_APP })));
    expect(again).toMatchObject({ status: 200, body: { ok: true } });
    expect(m.logout).toHaveBeenCalledTimes(1);
  });

  it("기록은 이번 호출이 앱 세션을 실제로 닫았을 때만", async () => {
    m.signOutError = { status: 500 };
    expect((await read(await logout(api("/api/app/v1/auth/logout", { token: MY_APP })))).status).toBe(503);
    expect(m.logout).not.toHaveBeenCalled();
  });

  it("앱 토큰이 죽었어도 살아 있는 웹 화면용 세션은 닫는다(기록은 없음)", async () => {
    const out = await read(await logout(api("/api/app/v1/auth/logout", { token: "dead.session.token", body: { webAccessToken: MY_WEB } })));
    expect(out).toMatchObject({ status: 200, body: { ok: true } });
    expect(m.signOuts).toEqual([{ token: MY_WEB, scope: "local" }]);
    expect(m.logout).not.toHaveBeenCalled();
  });

  it("앱 토큰이 없고 웹 토큰도 위조면 아무것도 닫지 않는다", async () => {
    const out = await read(await logout(api("/api/app/v1/auth/logout", { token: null, body: { webAccessToken: "forged.jwt.value" } })));
    expect(out.status).toBe(200);
    expect(m.signOuts).toEqual([]);
  });

  it("앱 세션은 이미 닫혔고 웹 세션만 남았을 때 — 웹은 닫고 성공", async () => {
    m.signOutErrors.set(MY_APP, SESSION_MISSING);
    const out = await read(await logout(api("/api/app/v1/auth/logout", { token: MY_APP, body: { webAccessToken: MY_WEB } })));
    expect(out.status).toBe(200);
    expect(m.signOuts.map((x) => x.token).sort()).toEqual([MY_APP, MY_WEB].sort());
    expect(m.logout).not.toHaveBeenCalled();
  });

  it("닫기를 못 하면 503", async () => {
    m.signOutError = { status: 500 };
    expect((await read(await logout(api("/api/app/v1/auth/logout", { token: MY_APP })))).status).toBe(503);
  });

  it("잘못된 몸통 → 400, 아무것도 닫지 않는다", async () => {
    for (const body of ["{", "[1]", JSON.stringify({ webAccessToken: "not a jwt" })]) {
      const out = await read(await logout(api("/api/app/v1/auth/logout", { token: MY_APP, body })));
      expect(out).toMatchObject({ status: 400, body: { ok: false, errorKey: "invalid_request" } });
    }
    expect(m.signOuts).toEqual([]);
  });
});

describe("POST /api/app/v1/organization", () => {
  const call = (organizationId: unknown, token: string | null = MY_APP, headers: Record<string, string> = {}) =>
    switchOrg(api("/api/app/v1/organization", { token, body: { organizationId }, headers }));

  it("내 활성 소속으로 바꾼다 — last_used 저장 + 감사 기록", async () => {
    const out = await read(await call(ORG_B));
    expect(out).toMatchObject({ status: 200, cache: "no-store", body: { ok: true, organizationId: ORG_B } });
    expect(m.profileUpdates).toEqual([{ values: { last_used_organization_id: ORG_B }, id: ME }]);
  });

  it("소속이 아닌 회사 → 403, 아무것도 바꾸지 않는다", async () => {
    const out = await read(await call("99999999-9999-4999-8999-999999999999"));
    expect(out).toMatchObject({ status: 403, body: { ok: false, errorKey: "forbidden" } });
    expect(m.profileUpdates).toEqual([]);
  });

  it("정지된 소속 → 403", async () => {
    expect((await read(await call(ORG_C))).status).toBe(403);
    expect(m.profileUpdates).toEqual([]);
  });

  it("회사 id 를 헤더로 실어도(x-foldy-org) 소용없다 — 몸통의 id 를 소속 목록에서만 고른다", async () => {
    const out = await read(await call("99999999-9999-4999-8999-999999999999", MY_APP, { "x-foldy-org": ORG_B }));
    expect(out.status).toBe(403);
  });

  it.each([undefined, "", "abc", 5, `${ORG_B} `.repeat(2)])("잘못된 id %j → 400", async (value) => {
    const out = await read(await call(value));
    expect(out).toMatchObject({ status: 400, body: { ok: false, errorKey: "invalid_request" } });
    expect(m.profileUpdates).toEqual([]);
  });

  it("쿠키만 → 401", async () => {
    expect((await read(await call(ORG_B, null, { cookie: "sb-x-auth-token=abc" }))).status).toBe(401);
  });

  it("엄격 확인 — 잠긴 계정 403 · 정지 403 · 확인 실패 503, 모두 바꾸지 않는다", async () => {
    m.lock = "locked";
    expect((await read(await call(ORG_B))).body).toEqual({ ok: false, errorKey: "locked" });
    m.lock = "unknown";
    expect((await read(await call(ORG_B))).status).toBe(503);
    m.lock = "clear";
    m.getUserError = { status: 403, code: "user_banned", message: "User is banned" };
    expect((await read(await call(ORG_B))).body).toEqual({ ok: false, errorKey: "disabled" });
    m.getUserError = { status: 500, message: "down" };
    expect((await read(await call(ORG_B))).status).toBe(503);
    expect(m.profileUpdates).toEqual([]);
  });
});

describe("GET /api/app/v1/me", () => {
  const call = (token: string | null, headers: Record<string, string> = {}) => me(api("/api/app/v1/me", { method: "GET", token, headers }));

  it("토큰 사용자의 회사 · 권한 · 메뉴", async () => {
    const out = await read(await call(MY_APP));
    expect(out.status).toBe(200);
    expect(out.cache).toBe("no-store");
    expect(out.body.user).toMatchObject({ id: ME, email: "me@example.com", language: "ko", tier: "admin" });
    expect(out.body.organization.id).toBe(ORG_A);
    expect(out.body.switchableOrganizations.map((o: { id: string }) => o.id).sort()).toEqual([ORG_A, ORG_B]);
    expect(out.body.capabilities.length).toBeGreaterThan(0);
    expect(out.body.menu.main.length).toBeGreaterThan(0);
    expect(out.body.minimumClientVersion).toEqual({ ios: "0.0.0", android: "0.0.0" });
  });

  it("쿠키만 → 401 · 위조 토큰 → 401", async () => {
    expect((await read(await call(null, { cookie: "sb-x-auth-token=abc; foldy-support=v1.x" }))).status).toBe(401);
    expect((await read(await call("forged.jwt.value"))).status).toBe(401);
  });

  it("활성 소속이 없으면 403 — 까닭을 키로", async () => {
    (m.identity as { memberships: unknown[] }).memberships = [membership(ORG_C, "admin", { status: "suspended" })];
    const out = await read(await call(MY_APP));
    expect(out).toMatchObject({ status: 403, body: { ok: false, errorKey: "suspended" } });
  });
});

describe("GET /api/app/v1/me — 빠른 실행", () => {
  const ids = async () => (await read(await me(api("/api/app/v1/me", { method: "GET", token: MY_APP })))).body.quickActions;

  it.each(["admin", "manager", "staff"])("%s — 웹 시트와 같은 목록 · 같은 순서", async (tier) => {
    (m.identity as { memberships: unknown[] }).memberships = [membership(ORG_A, tier)];
    const { capabilities } = (await read(await me(api("/api/app/v1/me", { method: "GET", token: MY_APP })))).body;
    const canClean = capabilities.includes("cleaning.assign") || capabilities.includes("cleaning.work");
    expect(await ids()).toEqual([
      // 배정 권한이 있으면 현황판, 청소 작업만이면 「오늘 내 방」(2026-12-31 결정 2) — 웹 시트와 같은 판정.
      ...(canClean ? [{ id: "cleaning", href: capabilities.includes("cleaning.assign") ? "/mobile/cleaning" : "/mobile/shift/today" }] : []),
      { id: "maintenance", href: "/mobile/maintenance/new" },
      { id: "lostItem", href: "/mobile/lost-found/new" },
      { id: "order", href: "/mobile/orders/new" },
    ]);
  });
});

describe("PUT /api/app/v1/bottom-tabs", () => {
  const call = (body: unknown, token: string | null = MY_APP, headers: Record<string, string> = {}) =>
    saveTabs(api("/api/app/v1/bottom-tabs", { method: "PUT", token, body, headers }));

  it("내 프로필에 저장하고 /me 와 같은 모양으로 돌려준다", async () => {
    const out = await read(await call({ tabIds: ["cleaning", "home"] }));
    expect(out).toMatchObject({ status: 200, cache: "no-store", body: { ok: true } });
    expect(m.profileUpdates).toEqual([{ values: { bottom_nav_tabs: ["cleaning", "home"] }, id: ME }]);
    expect(m.revalidate).toHaveBeenCalledWith("/", "layout");

    (m.identity as { profile: Record<string, unknown> }).profile.bottom_nav_tabs = ["cleaning", "home"];
    const after = await read(await me(api("/api/app/v1/me", { method: "GET", token: MY_APP })));
    expect(out.body.bottomTabs).toEqual(after.body.bottomTabs);
    expect(out.body.bottomTabs.map((tab: { id: string }) => tab.id)).toEqual(["cleaning", "home"]);
  });

  it("웹과 같은 정리 — 모르는 id · 중복은 빼고, 남는 것이 없으면 기본 탭", async () => {
    await call({ tabIds: ["home", "home", "nope", "calendar"] });
    await call({ tabIds: [] });
    expect(m.profileUpdates.map((row) => row.values.bottom_nav_tabs)).toEqual([
      ["home", "calendar"],
      ["home", "calendar", "requests", "announcements"],
    ]);
  });

  describe("지금 회사 · 권한에서 안 보이는 저장 탭", () => {
    // 스태프에게 사용자 관리(users)는 안 보인다 — 앱은 이 탭이 저장돼 있는 줄 모른다.
    const savedAs = async (stored: string[], tabIds: string[]) => {
      const identity = m.identity as { profile: Record<string, unknown>; memberships: unknown[] };
      identity.memberships = [membership(ORG_A, "staff")];
      identity.profile.bottom_nav_tabs = stored;
      const out = await read(await call({ tabIds }));
      expect(out.status).toBe(200);
      return { saved: m.profileUpdates.at(-1)?.values.bottom_nav_tabs, shown: out.body.bottomTabs.map((tab: { id: string }) => tab.id) };
    };

    it("빈자리만큼 뒤에 남긴다 — 응답에는 싣지 않는다", async () => {
      expect(await savedAs(["users", "home", "calendar"], ["calendar", "home"])).toEqual({
        saved: ["calendar", "home", "users"],
        shown: ["calendar", "home"],
      });
    });

    it("사용자가 뺀 보이는 탭은 되살아나지 않는다", async () => {
      expect((await savedAs(["home", "users", "calendar"], ["home"])).saved).toEqual(["home", "users"]);
    });

    it("네 칸을 다 고르면 고른 것이 이긴다", async () => {
      const four = ["home", "calendar", "requests", "announcements"];
      expect((await savedAs(["users", "home"], four)).saved).toEqual(four);
    });

    it("빈 배열은 여전히 기본 탭이다 — 안 보이는 탭만 남지 않는다", async () => {
      expect((await savedAs(["users", "home"], [])).saved).toEqual(["home", "calendar", "requests", "announcements"]);
    });
  });

  it("다른 사람의 프로필은 못 바꾼다 — 몸통 · 헤더에 누구를 실어도 토큰의 사람", async () => {
    const out = await read(await call({ tabIds: ["home"], userId: OTHER, id: OTHER, user_id: OTHER }, MY_APP, { "x-user-id": OTHER }));
    expect(out.status).toBe(200);
    expect(m.profileUpdates.map((row) => row.id)).toEqual([ME]);
    expect(Object.keys(m.profileUpdates[0].values)).toEqual(["bottom_nav_tabs"]);
  });

  it.each([
    ["배열 자체", ["home"]],
    ["null", null],
    ["없음", {}],
    ["글자", { tabIds: "home" }],
    ["숫자 섞임", { tabIds: ["home", 1] }],
    ["빈 id", { tabIds: [""] }],
    ["이상한 글자", { tabIds: ["home; drop"] }],
    ["긴 id", { tabIds: ["a".repeat(61)] }],
    ["5개", { tabIds: ["home", "calendar", "cleaning", "requests", "announcements"] }],
    ["깨진 JSON", "{"],
  ])("잘못된 몸통(%s) → 400, 저장하지 않는다", async (_name, body) => {
    expect(await read(await call(body))).toMatchObject({ status: 400, body: { ok: false, errorKey: "invalid_request" } });
    expect(m.profileUpdates).toEqual([]);
  });

  it("개수 한도는 웹과 같다", () => expect(APP_BOTTOM_TABS_MAX).toBe(MAX_BOTTOM_NAV_TABS));

  it("쿠키만 → 401 · 잠긴 계정 403 · 확인 실패 503 · 저장 실패 500", async () => {
    const body = { tabIds: ["home"] };
    expect((await read(await call(body, null, { cookie: "sb-x-auth-token=abc" }))).status).toBe(401);
    m.lock = "locked";
    expect((await read(await call(body))).body).toEqual({ ok: false, errorKey: "locked" });
    m.lock = "unknown";
    expect((await read(await call(body))).status).toBe(503);
    m.lock = "clear";
    expect(m.profileUpdates).toEqual([]);
    m.profileError = { message: "down" };
    expect(await read(await call(body))).toMatchObject({ status: 500, body: { ok: false, errorKey: "failed" } });
    expect(m.revalidate).not.toHaveBeenCalled();
  });
});

describe("GET /auth/app-session — 앱 안 웹 화면 로그인 넘기기", () => {
  const header = (access = MY_WEB, refresh = "refresh-1") => `v1 ${access} ${refresh}`;
  const call = (headers: Record<string, string>) => appSession(new NextRequest("https://app.test/auth/app-session", { headers }));

  async function page(response: Response) {
    return { status: response.status, text: await response.text(), cache: response.headers.get("cache-control"), location: response.headers.get("location"), type: response.headers.get("content-type") };
  }

  it("헤더가 없으면 403 — 쿠키를 건드리지 않는다(링크 · 폼으로는 못 온다)", async () => {
    m.cookies.set("sb-x-auth-token", "existing");
    const out = await page(await call({}));
    expect(out.status).toBe(403);
    expect(out.cache).toBe("no-store");
    expect(m.setSession).not.toHaveBeenCalled();
    expect(m.cookies.get("sb-x-auth-token")).toBe("existing");
  });

  it("성공 — 빈 화면 200(넘기기 아님 · 스크립트 없음 · no-store), 쿠키 세션을 심는다", async () => {
    const out = await page(await call({ "x-foldy-web-session": header() }));
    expect(out.status).toBe(200);
    expect(out.location).toBeNull();
    expect(out.cache).toBe("no-store");
    expect(out.type).toContain("text/html");
    expect(out.text).not.toMatch(/<script|javascript:|on\w+=/i);
    expect(out.text).not.toContain(MY_WEB);
    expect(m.setSession).toHaveBeenCalledWith({ access_token: MY_WEB, refresh_token: "refresh-1" });
    expect(m.cookies.get("sb-x-auth-token")).toBe("new-session");
  });

  it("다른 사람의 쿠키가 있으면 먼저 지우고 토큰 주인의 세션으로 바꾼다", async () => {
    m.cookies.set("sb-x-auth-token.0", "other-user-part-0");
    m.cookies.set("sb-x-auth-token.1", "other-user-part-1");
    m.cookies.set("stayops_locale", "ja");
    m.setSession.mockImplementationOnce(async () => {
      // 심는 순간에는 이전 사람의 쿠키가 남아 있지 않다.
      expect([...m.cookies.keys()].filter((name) => name.startsWith("sb-"))).toEqual([]);
      m.cookies.set("sb-x-auth-token", "new-session");
      return { data: { user: { id: ME }, session: {} }, error: null };
    });
    const out = await page(await call({ "x-foldy-web-session": header() }));
    expect(out.status).toBe(200);
    expect(m.deleted).toEqual(expect.arrayContaining(["sb-x-auth-token.0", "sb-x-auth-token.1"]));
    expect(m.cookies.get("stayops_locale")).toBe("ja");
    expect(m.cookies.get("sb-x-auth-token")).toBe("new-session");
  });

  it("지원 보기 쿠키가 있으면 지운다 — 지원 보기와 섞이지 않게", async () => {
    m.cookies.set("foldy-support", "v1.org.grant.9999999999");
    await call({ "x-foldy-web-session": header() });
    expect(m.deleted).toContain("foldy-support");
    expect(m.cookies.has("foldy-support")).toBe(false);
  });

  it("쿠키로는 누구인지 정하지 않는다 — 헤더의 토큰이 위조면 403, 이전 사람의 쿠키도 남지 않는다", async () => {
    m.cookies.set("sb-x-auth-token", "existing");
    m.cookies.set("foldy-support", "v1.org.grant.9999999999");
    const out = await page(await call({ "x-foldy-web-session": header("forged.jwt.value") }));
    expect(out.status).toBe(403);
    expect(m.setSession).not.toHaveBeenCalled();
    expect(m.cookies.has("sb-x-auth-token")).toBe(false);
    expect(m.cookies.has("foldy-support")).toBe(false);
  });

  it.each([
    ["잠김 403", () => void (m.lock = "locked"), 403],
    ["확인 실패 503", () => void (m.lock = "unknown"), 503],
    ["정지 403", () => void (m.getUserError = { status: 403, code: "user_banned", message: "User is banned" }), 403],
    ["Auth 장애 503", () => void (m.getUserError = { status: 500, message: "down" }), 503],
  ])("헤더가 읽히면 결과가 %s 여도 이전 로그인 쿠키는 지워져 있다", async (_name, arrange, status) => {
    m.cookies.set("sb-x-auth-token.0", "other-user-part-0");
    m.cookies.set("foldy-support", "v1.org.grant.9999999999");
    m.cookieUser = OTHER;
    arrange();
    const out = await page(await call({ "x-foldy-web-session": header() }));
    expect(out.status).toBe(status);
    expect([...m.cookies.keys()]).toEqual([]);
  });

  it("사람이 바뀌면 이 기기의 푸시 구독 · 근태 기기 기억도 지운다 — 이전 세션이 살아 있을 때 먼저", async () => {
    m.cookies.set("sb-x-auth-token", "other-user");
    m.cookieUser = OTHER;
    m.forgetPush.mockImplementation(async () => {
      expect(m.cookies.get("sb-x-auth-token")).toBe("other-user");
    });
    const out = await page(await call({ "x-foldy-web-session": header() }));
    expect(out.status).toBe(200);
    expect(m.forgetPush).toHaveBeenCalledTimes(1);
    expect(m.forgetDevice).toHaveBeenCalledTimes(1);
  });

  it("같은 사람이 다시 넘기면 기기 기억은 그대로", async () => {
    m.cookies.set("sb-x-auth-token", "me-old");
    m.cookieUser = ME;
    const out = await page(await call({ "x-foldy-web-session": header() }));
    expect(out.status).toBe(200);
    expect(m.forgetPush).not.toHaveBeenCalled();
    expect(m.forgetDevice).not.toHaveBeenCalled();
    expect(m.cookies.get("sb-x-auth-token")).toBe("new-session");
  });

  it("이전 로그인이 없으면(쿠키 없음) 지울 기기 기억도 건드리지 않는다", async () => {
    await call({ "x-foldy-web-session": header() });
    expect(m.forgetPush).not.toHaveBeenCalled();
    expect(m.forgetDevice).not.toHaveBeenCalled();
  });

  it("이전 로그인 쿠키는 있는데 누구인지 못 읽으면 바뀐 것으로 본다", async () => {
    m.cookies.set("sb-x-auth-token", "unreadable");
    await call({ "x-foldy-web-session": header() });
    expect(m.forgetDevice).toHaveBeenCalledTimes(1);
  });

  it("기기 기억 지우기가 실패해도 넘기기는 계속된다", async () => {
    m.cookies.set("sb-x-auth-token", "other-user");
    m.cookieUser = OTHER;
    m.forgetPush.mockRejectedValue(new Error("db down"));
    m.forgetDevice.mockRejectedValue(new Error("db down"));
    expect((await page(await call({ "x-foldy-web-session": header() }))).status).toBe(200);
  });

  it.each(["garbage", `v1 ${MY_WEB}`, `v2 ${MY_WEB} r`, `v1 ${MY_WEB} r r`, `v1 ${MY_WEB} ${"r".repeat(7000)}`])("모양이 틀린 헤더 %# → 403, 쿠키는 그대로", async (value) => {
    m.cookies.set("sb-x-auth-token", "existing");
    expect((await page(await call({ "x-foldy-web-session": value }))).status).toBe(403);
    expect(m.setSession).not.toHaveBeenCalled();
    expect(m.cookies.get("sb-x-auth-token")).toBe("existing");
  });

  it("다른 사이트에서 보낸 요청 → 403", async () => {
    expect((await page(await call({ "x-foldy-web-session": header(), origin: "https://evil.test" }))).status).toBe(403);
    expect((await page(await call({ "x-foldy-web-session": header(), "sec-fetch-site": "cross-site" }))).status).toBe(403);
    expect(m.setSession).not.toHaveBeenCalled();
  });

  it("잠긴 · 정지된 계정은 쿠키를 받지 못한다, 확인을 못 하면 503", async () => {
    m.lock = "locked";
    expect((await page(await call({ "x-foldy-web-session": header() }))).status).toBe(403);
    m.lock = "unknown";
    expect((await page(await call({ "x-foldy-web-session": header() }))).status).toBe(503);
    m.lock = "clear";
    m.getUserError = { status: 403, code: "user_banned", message: "User is banned" };
    expect((await page(await call({ "x-foldy-web-session": header() }))).status).toBe(403);
    expect(m.setSession).not.toHaveBeenCalled();
  });

  it("심은 세션의 사람이 토큰 주인과 다르면 쿠키를 지우고 403", async () => {
    m.setSession.mockImplementationOnce(async () => {
      m.cookies.set("sb-x-auth-token", "wrong-person");
      return { data: { user: { id: OTHER }, session: {} }, error: null };
    });
    const out = await page(await call({ "x-foldy-web-session": header() }));
    expect(out.status).toBe(403);
    expect(m.cookies.has("sb-x-auth-token")).toBe(false);
  });

  it("토큰 · 헤더 값은 응답 · 기록 어디에도 없다", async () => {
    m.setSession.mockRejectedValueOnce(new Error(`boom ${MY_WEB} refresh-1`));
    const out = await page(await call({ "x-foldy-web-session": header() }));
    expect(out.status).toBe(503);
    expect(out.text).not.toContain(MY_WEB);
    const logged = JSON.stringify(errorSpy.mock.calls);
    expect(logged).not.toContain(MY_WEB);
    expect(logged).not.toContain("refresh-1");
  });
});
