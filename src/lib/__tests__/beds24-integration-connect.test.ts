import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 0-C-1 Beds24 초대 코드 연결 액션 · 대체 스위치 액션 — 권한 · 막음 스위치 · 비밀이 응답 · 로그에 안 나옴.
 * Beds24 는 전역 fetch 흉내만(운영 API 호출 없음). 저장소는 메모리 흉내.
 */

vi.mock("server-only", () => ({}));

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const CODE = "INVITE-CODE-789xyz";
const REFRESH = "RT-SECRET-123abc";
const ACCESS = "AT-SECRET-456def";

type Session = {
  capabilities: string[];
  organization: { id: string };
  user: { id: string; role: string };
};

const state = vi.hoisted(() => ({
  auth: null as unknown,
  rows: [] as Record<string, unknown>[],
  secrets: new Map<string, string>(),
  secretActors: new Map<string, string | null>(),
  fallbackWrites: [] as { organizationId: string; enabled: boolean }[],
  fallbackWriteFails: false,
}));

function session(over: Partial<Session> = {}): Session {
  return {
    capabilities: ["admin_web.access", "integrations.read", "integrations.manage"],
    organization: { id: ORG },
    user: { id: "11111111-0000-4000-8000-000000000001", role: "owner" },
    ...over,
  };
}

vi.mock("@/lib/admin-session", () => ({ getAdminSessionForApi: async () => state.auth }));
vi.mock("@/lib/session", () => ({
  hasOrganizationContext: (s: { organization: { id: string } }) => s.organization.id !== "platform",
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => null }));
vi.mock("@/lib/beds24/integration-store", () => ({
  createSupabaseBeds24IntegrationStore: () => ({
    async listActive(organizationId: string) {
      return state.rows.filter((r) => r.organizationId === organizationId && r.status !== "disconnected");
    },
    async getById(organizationId: string, id: string) {
      return state.rows.find((r) => r.id === id && r.organizationId === organizationId) ?? null;
    },
    async isAccountActiveInOtherOrg() {
      return false;
    },
    async insertConnection(row: Record<string, unknown>) {
      state.rows.push({ ...row, status: "connected", lastErrorCode: null });
      return { ok: true };
    },
    async deleteConnection(organizationId: string, id: string) {
      state.rows = state.rows.filter((r) => !(r.id === id && r.organizationId === organizationId));
    },
    async writeRefreshToken(organizationId: string, purpose: string, token: string, actorUserId: string | null) {
      state.secrets.set(`${organizationId}:${purpose}`, token);
      state.secretActors.set(`${organizationId}:${purpose}`, actorUserId);
    },
    async readRefreshToken(organizationId: string, purpose: string) {
      return state.secrets.get(`${organizationId}:${purpose}`) ?? null;
    },
    async tryReconnectLock() {
      return true;
    },
    async releaseReconnectLock() {},
    async markRefreshSuccess() {
      return "applied" as const;
    },
    async markRefreshFailure() {
      return "applied" as const;
    },
    async markReconnected(organizationId: string, id: string, patch: { scopes: string[]; metadata: Record<string, unknown> }) {
      const row = state.rows.find((r) => r.id === id && r.organizationId === organizationId);
      if (!row) throw new Error("beds24_integration_reconnect_failed:no_row");
      Object.assign(row, { status: "connected", scopes: patch.scopes, metadata: patch.metadata, lastErrorCode: null });
    },
    async deleteRefreshToken(organizationId: string, purpose: string) {
      state.secrets.delete(`${organizationId}:${purpose}`);
    },
    async writeWebhookSecret(organizationId: string, secret: string) {
      state.secrets.set(`${organizationId}:webhook`, secret);
    },
    async deleteWebhookSecret(organizationId: string) {
      state.secrets.delete(`${organizationId}:webhook`);
    },
    async markDisconnected(organizationId: string, id: string) {
      const row = state.rows.find((r) => r.id === id && r.organizationId === organizationId && r.status !== "disconnected");
      if (!row) return false;
      row.status = "disconnected";
      return true;
    },
    async readGuestMessagesFallback() {
      return false;
    },
  }),
  writeGuestMessagesFallbackSetting: async (_db: unknown, organizationId: string, enabled: boolean) => {
    if (state.fallbackWriteFails) throw new Error("db down");
    state.fallbackWrites.push({ organizationId, enabled });
  },
}));

import {
  connectBeds24WithInviteCode,
  reconnectBeds24WithInviteCode,
  setGuestMessagesFallbackToPrimary,
} from "@/actions/beds24-connection";

const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  if (url.pathname.endsWith("/authentication/setup")) return json({ token: ACCESS, expiresIn: 86400, refreshToken: REFRESH });
  if (url.pathname.endsWith("/authentication/details")) {
    return json({ validToken: true, token: { ownerId: 77, scopes: ["all:bookings", "read:bookings-personal", "read:properties"], onlyPropertyId: null } });
  }
  if (url.pathname.endsWith("/properties")) return json({ data: [{ id: 1, roomTypes: [{ id: 10 }] }, { id: 2, roomTypes: [] }] });
  if (url.pathname.endsWith("/authentication/token") && init?.method === "DELETE") return json({});
  throw new Error(`unexpected ${url.pathname}`);
});

let logSpies: ReturnType<typeof vi.spyOn>[] = [];
const ENV_KEYS = ["BEDS24_GUEST_MESSAGES_CONNECT_ENABLED", "BEDS24_API_BASE_URL"] as const;
const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  state.auth = { ok: true, session: session() };
  state.rows = [];
  state.secrets = new Map();
  state.secretActors = new Map();
  state.fallbackWrites = [];
  state.fallbackWriteFails = false;
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  for (const k of ENV_KEYS) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
  logSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
});

afterEach(() => {
  for (const spy of logSpies) {
    const text = JSON.stringify(spy.mock.calls);
    for (const s of [CODE, REFRESH, ACCESS]) expect(text).not.toContain(s);
    spy.mockRestore();
  }
  vi.unstubAllGlobals();
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

function reservationsRow() {
  return {
    id: "c0ffee00-0000-4000-8000-000000000001",
    organizationId: ORG,
    purpose: "reservations",
    method: "invite_code",
    status: "connected",
    externalAccountId: "77",
    scopes: [],
    metadata: { visible_property_count: 2 },
    lastErrorCode: null,
  };
}

describe("connectBeds24WithInviteCode — 권한", () => {
  it("로그인 안 됨 · 관리 웹 없음 → forbidden(redirect 없음) · Beds24 안 부름", async () => {
    state.auth = { ok: false, status: 401 };
    expect(await connectBeds24WithInviteCode({ code: CODE, purpose: "reservations" })).toEqual({ ok: false, error: "forbidden" });
    state.auth = { ok: false, status: 403 };
    expect(await connectBeds24WithInviteCode({ code: CODE, purpose: "reservations" })).toEqual({ ok: false, error: "forbidden" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("integrations.manage 없음(읽기만) → forbidden", async () => {
    state.auth = { ok: true, session: session({ capabilities: ["admin_web.access", "integrations.read"], user: { id: "u", role: "office_admin" } }) };
    expect(await connectBeds24WithInviteCode({ code: CODE, purpose: "reservations" })).toEqual({ ok: false, error: "forbidden" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(state.rows).toHaveLength(0);
  });

  it("플랫폼 계정(조직 없음) → forbidden", async () => {
    state.auth = { ok: true, session: session({ organization: { id: "platform" } }) };
    expect(await connectBeds24WithInviteCode({ code: CODE, purpose: "reservations" })).toEqual({ ok: false, error: "forbidden" });
  });

  it("모르는 용도 · 이상한 입력 → invalid", async () => {
    expect(await connectBeds24WithInviteCode({ code: CODE, purpose: "pricing" as never })).toEqual({ ok: false, error: "invalid" });
    expect(await connectBeds24WithInviteCode(null as never)).toEqual({ ok: false, error: "invalid" });
    expect(await connectBeds24WithInviteCode({ code: 123 as never, purpose: "reservations" })).toEqual({ ok: false, error: "invalid" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("connectBeds24WithInviteCode — 흐름", () => {
  it("예약용인데 범위 모자람 → missing_scopes(목록만) · 저장 없음 · 응답에 토큰 · 코드 없음", async () => {
    const result = await connectBeds24WithInviteCode({ code: CODE, purpose: "reservations" });
    expect(result).toMatchObject({ ok: false, error: "missing_scopes" });
    expect((result as { missingScopes: string[] }).missingScopes).toEqual(
      expect.arrayContaining(["read:bookings-financial", "read:inventory", "read:accounts"]),
    );
    expect(state.rows).toHaveLength(0);
    expect(state.secrets.size).toBe(0);
    const text = JSON.stringify(result);
    for (const s of [CODE, REFRESH, ACCESS]) expect(text).not.toContain(s);
  });

  it("손님 메시지 연결 더하기: 막음 스위치 기본 막힘 → disabled · Beds24 안 부름", async () => {
    state.rows = [reservationsRow()];
    expect(await connectBeds24WithInviteCode({ code: CODE, purpose: "guest_messages" })).toEqual({ ok: false, error: "disabled" });
    process.env.BEDS24_GUEST_MESSAGES_CONNECT_ENABLED = "true";
    expect(await connectBeds24WithInviteCode({ code: CODE, purpose: "guest_messages" })).toEqual({ ok: false, error: "disabled" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("스위치 '1' → 손님 메시지 연결 저장 · 비밀은 저장소에만", async () => {
    process.env.BEDS24_GUEST_MESSAGES_CONNECT_ENABLED = "1";
    state.rows = [reservationsRow()];
    const result = await connectBeds24WithInviteCode({ code: CODE, purpose: "guest_messages" });
    expect(result).toMatchObject({ ok: true, result: "ok", visiblePropertyCount: 2, totalPropertyCount: 2 });
    expect(state.secrets.get(`${ORG}:guest_messages`)).toBe(REFRESH);
    expect(state.rows.find((r) => r.purpose === "guest_messages")).toMatchObject({ organizationId: ORG, externalAccountId: "77" });
  });

  it("BEDS24_API_BASE_URL 이 있으면 그 주소, 없으면 기본 주소", async () => {
    process.env.BEDS24_GUEST_MESSAGES_CONNECT_ENABLED = "1";
    state.rows = [reservationsRow()];
    await connectBeds24WithInviteCode({ code: CODE, purpose: "guest_messages" });
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/^https:\/\/api\.beds24\.com\/v2\/authentication\/setup$/);
    fetchMock.mockClear();
    state.rows = [reservationsRow()];
    process.env.BEDS24_API_BASE_URL = "https://beds24.example.test/v2/";
    await connectBeds24WithInviteCode({ code: CODE, purpose: "guest_messages" });
    expect(String(fetchMock.mock.calls[0][0])).toBe("https://beds24.example.test/v2/authentication/setup");
  });
});

describe("setGuestMessagesFallbackToPrimary — integrations.manage 권한(역할 기본 + 개별 부여)", () => {
  it("integrations.manage 가 있으면 역할과 상관없이 저장(개별 부여받은 사무 관리자 포함)", async () => {
    for (const role of ["owner", "senior_managing_director", "office_admin"]) {
      state.auth = { ok: true, session: session({ user: { id: "u", role } }) };
      expect(await setGuestMessagesFallbackToPrimary({ enabled: true }), role).toEqual({ ok: true, enabled: true });
    }
    expect(state.fallbackWrites).toEqual([
      { organizationId: ORG, enabled: true },
      { organizationId: ORG, enabled: true },
      { organizationId: ORG, enabled: true },
    ]);
  });

  it("integrations.manage 가 없으면 대표 · 매니저여도 forbidden", async () => {
    for (const role of ["owner", "field_manager", "office_admin"]) {
      state.auth = { ok: true, session: session({ capabilities: ["admin_web.access", "integrations.read"], user: { id: "u", role } }) };
      expect(await setGuestMessagesFallbackToPrimary({ enabled: true }), role).toEqual({ ok: false, error: "forbidden" });
    }
    expect(state.fallbackWrites).toEqual([]);
  });

  it("회사는 세션에서만 — 저장은 세션 회사로", async () => {
    await setGuestMessagesFallbackToPrimary({ enabled: false });
    expect(state.fallbackWrites).toEqual([{ organizationId: ORG, enabled: false }]);
  });

  it("세션 없음 · 플랫폼 계정 → forbidden, 이상한 값 → invalid, 저장 실패 → failed", async () => {
    state.auth = { ok: false, status: 401 };
    expect(await setGuestMessagesFallbackToPrimary({ enabled: true })).toEqual({ ok: false, error: "forbidden" });
    state.auth = { ok: true, session: session({ organization: { id: "platform" } }) };
    expect(await setGuestMessagesFallbackToPrimary({ enabled: true })).toEqual({ ok: false, error: "forbidden" });
    state.auth = { ok: true, session: session() };
    expect(await setGuestMessagesFallbackToPrimary({ enabled: "yes" as never })).toEqual({ ok: false, error: "invalid" });
    state.fallbackWriteFails = true;
    expect(await setGuestMessagesFallbackToPrimary({ enabled: false })).toEqual({ ok: false, error: "failed" });
  });
});

describe("reconnectBeds24WithInviteCode — 권한 · 회사 · 입력", () => {
  const OTHER_ORG = "bbbbbbbb-0000-4000-8000-000000000002";
  const brokenRow = () => ({ ...reservationsRow(), purpose: "guest_messages", status: "needs_reconnect", lastErrorCode: "refresh_token_invalid" });

  it("integrations.manage 없음 · 세션 없음 · 플랫폼 → forbidden · Beds24 안 부름", async () => {
    state.rows = [brokenRow()];
    const input = { integrationId: brokenRow().id, code: CODE };
    state.auth = { ok: true, session: session({ capabilities: ["admin_web.access", "integrations.read"] }) };
    expect(await reconnectBeds24WithInviteCode(input)).toEqual({ ok: false, error: "forbidden" });
    state.auth = { ok: false, status: 401 };
    expect(await reconnectBeds24WithInviteCode(input)).toEqual({ ok: false, error: "forbidden" });
    state.auth = { ok: true, session: session({ organization: { id: "platform" } }) };
    expect(await reconnectBeds24WithInviteCode(input)).toEqual({ ok: false, error: "forbidden" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uuid 아님 · 이상한 입력 → invalid", async () => {
    expect(await reconnectBeds24WithInviteCode({ integrationId: "1 or 1=1", code: CODE })).toEqual({ ok: false, error: "invalid" });
    expect(await reconnectBeds24WithInviteCode(null as never)).toEqual({ ok: false, error: "invalid" });
    expect(await reconnectBeds24WithInviteCode({ integrationId: brokenRow().id, code: 1 as never })).toEqual({ ok: false, error: "invalid" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("다른 회사 줄 id → not_found · Beds24 안 부름(회사는 세션에서)", async () => {
    state.rows = [{ ...brokenRow(), organizationId: OTHER_ORG }];
    expect(await reconnectBeds24WithInviteCode({ integrationId: brokenRow().id, code: CODE })).toEqual({ ok: false, error: "not_found" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(state.rows[0]).toMatchObject({ status: "needs_reconnect" });
  });

  it("같은 계정 → 같은 줄 connected · 비밀 교체(actor = 세션 사람) · 응답에 id · 토큰 없음", async () => {
    state.rows = [brokenRow()];
    const result = await reconnectBeds24WithInviteCode({ integrationId: brokenRow().id.toUpperCase(), code: CODE });
    expect(result).toMatchObject({ ok: true, result: "ok", visiblePropertyCount: 2 });
    const text = JSON.stringify(result);
    for (const s of [CODE, REFRESH, ACCESS, brokenRow().id]) expect(text).not.toContain(s);
    expect(state.rows[0]).toMatchObject({ status: "connected", lastErrorCode: null });
    expect(state.secrets.get(`${ORG}:guest_messages`)).toBe(REFRESH);
    expect(state.secretActors.get(`${ORG}:guest_messages`)).toBe(session().user.id);
  });

  it("다른 계정 → account_mismatch · 줄 · 비밀 그대로", async () => {
    state.rows = [{ ...brokenRow(), externalAccountId: "78" }];
    expect(await reconnectBeds24WithInviteCode({ integrationId: brokenRow().id, code: CODE })).toEqual({ ok: false, error: "account_mismatch" });
    expect(state.rows[0]).toMatchObject({ status: "needs_reconnect" });
    expect(state.secrets.size).toBe(0);
  });
});
