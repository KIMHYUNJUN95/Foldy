import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 0-C-3 연결 화면 Beds24 액션 — 상태 읽기 · 끊기 · 얇은 감싸기(연결 · 다시 연결 · 대체 스위치).
 * 권한(read / manage) · forbidden · 오류 매핑 · 응답 · 로그에 비밀 없음. Beds24 는 fetch 흉내만, 저장소는 메모리 흉내.
 */

vi.mock("server-only", () => ({}));

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const RES_ID = "c0ffee00-0000-4000-8000-000000000001";
const GUEST_ID = "c0ffee00-0000-4000-8000-000000000002";
const REFRESH = "RT-SECRET-123abc";
const SECRETS = [REFRESH, "4242"];

type Session = { capabilities: string[]; organization: { id: string }; user: { id: string; role: string } };

const state = vi.hoisted(() => ({
  auth: null as unknown,
  rows: [] as Record<string, unknown>[],
  secrets: new Map<string, string>(),
  statusFails: false,
  fallback: false,
  fallbackWrites: [] as boolean[],
  fetchCalls: [] as { method: string; path: string }[],
}));

function session(caps: string[] = ["admin_web.access", "integrations.read", "integrations.manage"], orgId = ORG): Session {
  return { capabilities: caps, organization: { id: orgId }, user: { id: "11111111-0000-4000-8000-000000000001", role: "owner" } };
}

const activityLog = vi.hoisted(() => vi.fn(async (entry: Record<string, unknown>) => void entry));
vi.mock("@/lib/activity-log", () => ({ logActivity: activityLog, logActivityAfterResponse: activityLog }));
vi.mock("@/lib/admin-session", () => ({ getAdminSessionForApi: async () => state.auth }));
vi.mock("@/lib/session", () => ({
  hasOrganizationContext: (s: { organization: { id: string } }) => s.organization.id !== "platform",
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => null }));

const memoryStore = vi.hoisted(() => () => ({
  async listActive(organizationId: string) {
    return state.rows.filter((r) => r.organizationId === organizationId && r.status !== "disconnected");
  },
  async getById(organizationId: string, id: string) {
    return state.rows.find((r) => r.id === id && r.organizationId === organizationId) ?? null;
  },
  async isAccountActiveInOtherOrg() {
    return false;
  },
  async insertConnection() {
    return { ok: true };
  },
  async deleteConnection() {},
  async writeRefreshToken() {},
  async readRefreshToken(organizationId: string, purpose: string) {
    return state.secrets.get(`${organizationId}:${purpose}`) ?? null;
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
  async markRefreshSuccess() {
    return "applied" as const;
  },
  async markRefreshFailure() {
    return "applied" as const;
  },
  async markReconnected() {},
  async readGuestMessagesFallback() {
    return state.fallback;
  },
}));

vi.mock("@/lib/beds24/integration-store", () => ({
  createSupabaseBeds24IntegrationStore: () => memoryStore(),
  writeGuestMessagesFallbackSetting: async (_db: unknown, _org: string, enabled: boolean) => {
    state.fallbackWrites.push(enabled);
  },
}));

vi.mock("@/lib/beds24/integration-status", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/beds24/integration-status")>()),
  readBeds24Connections: async (organizationId: string) => {
    if (state.statusFails) throw new Error("beds24_status_read_failed:XX000");
    return state.rows
      .filter((r) => r.organizationId === organizationId && r.status !== "disconnected")
      .map((r) => ({ id: r.id, purpose: r.purpose, status: r.status, propertyIds: ["1", "2"], lastWebhookAt: r.lastWebhookAt ?? null }));
  },
  // 실시간 받기 — 진짜 모양 함수(toBeds24WebhookSetupView)에 메모리 행을 넣는다. 비밀값 행 자체도 넘겨 「화면 모양에 안 새는지」 본다.
  readBeds24WebhookSetup: async (organizationId: string, reservations: { lastWebhookAt: string | null }, url: string) => {
    const mod = await importOriginal<typeof import("@/lib/beds24/integration-status")>();
    const secret = state.secrets.get(`${organizationId}:webhook`);
    const secretRow = secret
      ? { last4: secret.slice(-4), updated_at: "2026-12-07T01:00:00.000Z", updated_by: "u1", decrypted_secret: secret, vault_secret_id: "v1" }
      : null;
    return mod.toBeds24WebhookSetupView({ secretRow, updatedByName: secret ? "김대표" : null, lastReceivedAt: reservations.lastWebhookAt, url });
  },
}));

import {
  connectBeds24,
  disconnectBeds24Connection,
  getBeds24IntegrationStatus,
  issueBeds24WebhookSecretAction,
  reconnectBeds24,
  setBeds24GuestMessagesFallback,
} from "@/actions/beds24-integration";
import { signalAfterSecret, toBeds24ConnectionView } from "@/lib/beds24/integration-status";

/** 응답에는 비밀 필드가 없다 — 비밀이 든 주소에서 꺼낸다. */
function secretOf(issued: { headerLine: string }): string {
  return issued.headerLine.slice("x-beds24-webhook-secret: ".length);
}

const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
  state.fetchCalls.push({ method: (init?.method ?? "GET").toUpperCase(), path: url.pathname });
  return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
});

function row(id: string, purpose: string, status = "connected") {
  return { id, organizationId: ORG, purpose, method: "invite_code", status, externalAccountId: "4242", scopes: [], metadata: {}, lastErrorCode: null };
}

let logSpies: ReturnType<typeof vi.spyOn>[] = [];
beforeEach(() => {
  state.auth = { ok: true, session: session() };
  state.rows = [];
  state.secrets = new Map();
  state.statusFails = false;
  state.fallback = false;
  state.fallbackWrites = [];
  state.fetchCalls = [];
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("BEDS24_GUEST_MESSAGES_CONNECT_ENABLED", "");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
  vi.stubEnv("APP_BASE_URL", "");
  vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "");
  logSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
});
afterEach(() => {
  for (const spy of logSpies) {
    const text = JSON.stringify(spy.mock.calls);
    expect(text).not.toContain(REFRESH);
    spy.mockRestore();
  }
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("getBeds24IntegrationStatus — 보기 권한", () => {
  it("integrations.read 만 있어도 보인다 · canManage false", async () => {
    state.auth = { ok: true, session: session(["admin_web.access", "integrations.read"]) };
    state.rows = [row(RES_ID, "reservations")];
    const result = await getBeds24IntegrationStatus();
    expect(result).toMatchObject({ ok: true, status: { canManage: false, guestMessagesConnectEnabled: false, guestMessagesFallback: false } });
    if (result.ok) expect(result.status.connections.map((c) => c.id)).toEqual([RES_ID]);
  });

  it("manage 가 있으면 canManage true · 막음 스위치 \"1\" 이면 손님 메시지 더하기 열림 · 대체 스위치 값", async () => {
    vi.stubEnv("BEDS24_GUEST_MESSAGES_CONNECT_ENABLED", "1");
    state.fallback = true;
    const result = await getBeds24IntegrationStatus();
    expect(result).toMatchObject({ ok: true, status: { canManage: true, guestMessagesConnectEnabled: true, guestMessagesFallback: true } });
  });

  it("read 가 없거나 · 로그인 안 됨 · 회사 없음(플랫폼) → forbidden", async () => {
    state.auth = { ok: true, session: session(["admin_web.access", "integrations.manage"]) };
    expect(await getBeds24IntegrationStatus()).toEqual({ ok: false, error: "forbidden" });
    state.auth = { ok: false, error: "unauthenticated" };
    expect(await getBeds24IntegrationStatus()).toEqual({ ok: false, error: "forbidden" });
    state.auth = { ok: true, session: session(undefined, "platform") };
    expect(await getBeds24IntegrationStatus()).toEqual({ ok: false, error: "forbidden" });
  });

  it("실시간 받기: 예약용 연결 없으면 null · 있으면 설정 안 함 → 비밀 만든 뒤 끝 4자리 · 만든 사람 · 마지막 신호 · 절대 주소, 비밀값은 없다", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example.test/");
    let result = await getBeds24IntegrationStatus();
    expect(result.ok && result.status.webhook).toBeNull();

    state.rows = [row(RES_ID, "reservations")];
    result = await getBeds24IntegrationStatus();
    expect(result.ok && result.status.webhook).toEqual({
      configured: false,
      last4: null,
      updatedAt: null,
      updatedByName: null,
      lastReceivedAt: null,
      url: `https://app.example.test/api/beds24/webhook/${RES_ID}`,
    });

    const issued = await issueBeds24WebhookSecretAction({ integrationId: RES_ID });
    if (!issued.ok) throw new Error("issue failed");
    state.rows[0].lastWebhookAt = "2026-12-07T02:00:00.000Z";
    result = await getBeds24IntegrationStatus();
    expect(result.ok && result.status.webhook).toEqual({
      configured: true,
      last4: secretOf(issued).slice(-4),
      updatedAt: "2026-12-07T01:00:00.000Z",
      updatedByName: "김대표",
      lastReceivedAt: "2026-12-07T02:00:00.000Z",
      url: `https://app.example.test/api/beds24/webhook/${RES_ID}`,
    });
    const text = JSON.stringify(result);
    expect(text).not.toContain(secretOf(issued));
    expect(text).not.toContain("vault_secret_id");
    expect(text).not.toContain("decrypted_secret");
  });

  it("실시간 받기: 비밀값을 다시 만든 때보다 앞선 신호는 버린다(「아직 받은 신호 없음」) — 만든 뒤 신호는 그대로", async () => {
    state.rows = [row(RES_ID, "reservations")];
    const issued = await issueBeds24WebhookSecretAction({ integrationId: RES_ID });
    if (!issued.ok) throw new Error("issue failed");
    state.rows[0].lastWebhookAt = "2026-12-07T00:59:00.000Z"; // 비밀값 updated_at(01:00) 보다 앞 — 예전 비밀값으로 받은 신호
    let result = await getBeds24IntegrationStatus();
    expect(result.ok && result.status.webhook?.lastReceivedAt).toBeNull();
    expect(result.ok && result.status.webhook?.configured).toBe(true);

    state.rows[0].lastWebhookAt = "2026-12-07T01:00:00.000Z"; // 같은 때는 남긴다
    result = await getBeds24IntegrationStatus();
    expect(result.ok && result.status.webhook?.lastReceivedAt).toBe("2026-12-07T01:00:00.000Z");
  });

  it("signalAfterSecret: 앞선 신호 null · 뒤 신호 그대로 · 시각 없음/못 읽음은 그대로", () => {
    expect(signalAfterSecret("2026-12-07T00:00:00Z", "2026-12-07T01:00:00Z")).toBeNull();
    expect(signalAfterSecret("2026-12-07T02:00:00Z", "2026-12-07T01:00:00Z")).toBe("2026-12-07T02:00:00Z");
    expect(signalAfterSecret(null, "2026-12-07T01:00:00Z")).toBeNull();
    expect(signalAfterSecret("2026-12-07T02:00:00Z", null)).toBe("2026-12-07T02:00:00Z");
    expect(signalAfterSecret("bad", "2026-12-07T01:00:00Z")).toBe("bad");
  });

  it("읽기 실패 → load_failed(오류 원문 안 돌려줌)", async () => {
    state.statusFails = true;
    expect(await getBeds24IntegrationStatus()).toEqual({ ok: false, error: "load_failed" });
  });
});

describe("disconnectBeds24Connection — 바꾸기 권한", () => {
  it("manage: 끊기 성공 → { ok: true } · Beds24 토큰 DELETE · 비밀 지움 · 응답에 비밀 없음", async () => {
    state.rows = [row(RES_ID, "reservations")];
    state.secrets.set(`${ORG}:reservations`, REFRESH);
    const result = await disconnectBeds24Connection({ integrationId: RES_ID });
    expect(result).toEqual({ ok: true });
    for (const s of SECRETS) expect(JSON.stringify(result)).not.toContain(s);
    expect(state.rows[0].status).toBe("disconnected");
    expect(state.secrets.size).toBe(0);
    expect(state.fetchCalls.filter((c) => c.method === "DELETE")).toHaveLength(1);
  });

  it("활동 로그: 끊기는 integration.beds24_disconnect 한 줄 · 토큰 없음", async () => {
    activityLog.mockClear();
    state.rows = [row(RES_ID, "reservations")];
    state.secrets.set(`${ORG}:reservations`, REFRESH);
    await disconnectBeds24Connection({ integrationId: RES_ID });
    const entries = activityLog.mock.calls.map(([e]) => e);
    expect(entries).toEqual([
      expect.objectContaining({
        organizationId: ORG,
        feature: "integrations",
        action: "integration.beds24_disconnect",
        targetType: "beds24_integration",
        targetId: RES_ID,
        result: "succeeded",
      }),
    ]);
    for (const s of SECRETS) expect(JSON.stringify(entries)).not.toContain(s);
  });

  it("read 만 있으면 forbidden · 아무것도 안 바뀜", async () => {
    state.auth = { ok: true, session: session(["admin_web.access", "integrations.read"]) };
    state.rows = [row(RES_ID, "reservations")];
    expect(await disconnectBeds24Connection({ integrationId: RES_ID })).toEqual({ ok: false, error: "forbidden" });
    expect(state.rows[0].status).toBe("connected");
  });

  it("id 모양이 틀리면 invalid · 없는 연결은 not_found", async () => {
    expect(await disconnectBeds24Connection({ integrationId: "nope" })).toEqual({ ok: false, error: "invalid" });
    expect(await disconnectBeds24Connection({ integrationId: RES_ID })).toEqual({ ok: false, error: "not_found" });
  });

  it("손님 메시지 연결이 있으면 예약용 끊기는 guest_messages_first", async () => {
    state.rows = [row(RES_ID, "reservations"), row(GUEST_ID, "guest_messages")];
    expect(await disconnectBeds24Connection({ integrationId: RES_ID })).toEqual({ ok: false, error: "guest_messages_first" });
    expect(await disconnectBeds24Connection({ integrationId: GUEST_ID })).toEqual({ ok: true });
  });
});

describe("issueBeds24WebhookSecretAction — 연결 주소 웹훅 비밀(0-C-2a)", () => {
  it("manage: 새 비밀 32바이트 이상 · 끝 4자리 · 연결 주소 경로 · Vault 에 그 회사로 · 로그에 비밀 없음", async () => {
    state.rows = [row(RES_ID, "reservations")];
    const result = await issueBeds24WebhookSecretAction({ integrationId: RES_ID.toUpperCase() });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result).not.toHaveProperty("secret");
    const secret = secretOf(result);
    expect(Buffer.from(secret, "base64url").length).toBeGreaterThanOrEqual(32);
    expect(result.last4).toBe(secret.slice(-4));
    expect(result.webhookPath).toBe(`/api/beds24/webhook/${RES_ID}`);
    expect(result.webhookUrl).toBe(`/api/beds24/webhook/${RES_ID}`); // 기준 주소 설정 없음 → 경로만
    expect(result.headerLine).toBe(`x-beds24-webhook-secret: ${secret}`);
    expect(result.headerLine).toContain(": ");
    expect(result.headerLine.endsWith(secret)).toBe(true);
    expect(result.headerLine).not.toMatch(/[\r\n"'{}]/);
    expect(result).not.toHaveProperty("webhookUrlWithSecret");
    expect(state.secrets.get(`${ORG}:webhook`)).toBe(secret);
    for (const spy of logSpies) expect(JSON.stringify(spy.mock.calls)).not.toContain(secret);
  });

  it("기준 주소(NEXT_PUBLIC_APP_URL)가 있으면 webhookUrl 은 절대 주소(끝 / 정리) · 예전 필드 그대로", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example.test/");
    state.rows = [row(RES_ID, "reservations")];
    const result = await issueBeds24WebhookSecretAction({ integrationId: RES_ID });
    expect(result).toMatchObject({
      ok: true,
      webhookUrl: `https://app.example.test/api/beds24/webhook/${RES_ID}`,
      webhookPath: `/api/beds24/webhook/${RES_ID}`,
    });
    if (result.ok) {
      expect(result.headerLine).toBe(`x-beds24-webhook-secret: ${state.secrets.get(`${ORG}:webhook`) ?? ""}`);
    }
  });

  it("read 만 · 로그인 안 됨 · 플랫폼 세션 → forbidden · 아무것도 안 씀", async () => {
    state.rows = [row(RES_ID, "reservations")];
    state.auth = { ok: true, session: session(["admin_web.access", "integrations.read"]) };
    expect(await issueBeds24WebhookSecretAction({ integrationId: RES_ID })).toEqual({ ok: false, error: "forbidden" });
    state.auth = { ok: false, error: "unauthenticated" };
    expect(await issueBeds24WebhookSecretAction({ integrationId: RES_ID })).toEqual({ ok: false, error: "forbidden" });
    state.auth = { ok: true, session: session(undefined, "platform") };
    expect(await issueBeds24WebhookSecretAction({ integrationId: RES_ID })).toEqual({ ok: false, error: "forbidden" });
    expect(state.secrets.size).toBe(0);
  });

  it("id 모양이 틀리면 invalid · 없는 · 끊긴 연결은 not_found", async () => {
    expect(await issueBeds24WebhookSecretAction({ integrationId: "nope" })).toEqual({ ok: false, error: "invalid" });
    expect(await issueBeds24WebhookSecretAction({ integrationId: RES_ID })).toEqual({ ok: false, error: "not_found" });
    state.rows = [row(RES_ID, "reservations", "disconnected")];
    expect(await issueBeds24WebhookSecretAction({ integrationId: RES_ID })).toEqual({ ok: false, error: "not_found" });
    expect(state.secrets.size).toBe(0);
  });
});

describe("얇은 감싸기 — 0-C-1 액션과 같은 권한 · 결과", () => {
  it("read 만 있으면 연결 · 다시 연결 · 대체 스위치 모두 forbidden", async () => {
    state.auth = { ok: true, session: session(["admin_web.access", "integrations.read"]) };
    expect(await connectBeds24({ code: "ABC", purpose: "reservations" })).toEqual({ ok: false, error: "forbidden" });
    expect(await reconnectBeds24({ integrationId: RES_ID, code: "ABC" })).toEqual({ ok: false, error: "forbidden" });
    expect(await setBeds24GuestMessagesFallback(true)).toEqual({ ok: false, error: "forbidden" });
    expect(state.fallbackWrites).toEqual([]);
  });

  it("손님 메시지 연결은 막음 스위치가 닫혀 있으면 disabled(서버 판정)", async () => {
    state.rows = [row(RES_ID, "reservations")];
    expect(await connectBeds24({ code: "ABC", purpose: "guest_messages" })).toEqual({ ok: false, error: "disabled" });
  });

  it("대체 스위치: manage 면 저장", async () => {
    expect(await setBeds24GuestMessagesFallback(true)).toEqual({ ok: true, enabled: true });
    expect(state.fallbackWrites).toEqual([true]);
  });
});

describe("toBeds24ConnectionView — 화면 모양", () => {
  it("숙소 번호 · 숫자만 · 계정 번호 · 모르는 용도는 빠짐", () => {
    const view = toBeds24ConnectionView({
      id: RES_ID,
      purpose: "reservations",
      method: "invite_code",
      status: "connected",
      external_account_id: "4242",
      created_at: "2026-12-02T00:00:00Z",
      metadata: { property_ids: ["11", 12], visible_property_count: 2, total_property_count: 3, room_count: 7, partial_view: true },
    });
    expect(view).toMatchObject({ propertyIds: ["11", "12"], visiblePropertyCount: 2, totalPropertyCount: 3, roomCount: 7, partialView: true });
    expect(JSON.stringify(view)).not.toContain("4242");
    expect(toBeds24ConnectionView({ id: "x", purpose: "pricing" })).toBeNull();
  });
});

describe("기본 회사 + env Beds24 토큰 — 초대 코드 연결 막음(0-C-2b-1 use_env_adopt)", () => {
  function stubHomeEnv(home: string) {
    vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", home);
    vi.stubEnv("BEDS24_API_BASE_URL", "https://beds24.test/v2");
    vi.stubEnv("BEDS24_API_REFRESH_TOKEN", REFRESH);
  }

  it("옮긴 줄이 없으면 예약 · 손님 메시지 연결 모두 use_env_adopt · Beds24 안 부름", async () => {
    stubHomeEnv(ORG);
    vi.stubEnv("BEDS24_GUEST_MESSAGES_CONNECT_ENABLED", "1");
    expect(await connectBeds24({ code: "ABC", purpose: "reservations" })).toEqual({ ok: false, error: "use_env_adopt" });
    expect(await connectBeds24({ code: "ABC", purpose: "guest_messages" })).toEqual({ ok: false, error: "use_env_adopt" });
    expect(state.fetchCalls).toEqual([]);
  });

  it("옮긴 줄(imported_from_env)이 있으면 막지 않음 — 다음 규칙(이미 연결됨)으로", async () => {
    stubHomeEnv(ORG);
    state.rows = [{ ...row(RES_ID, "reservations"), metadata: { imported_from_env: true } }];
    expect(await connectBeds24({ code: "ABC", purpose: "reservations" })).not.toEqual({ ok: false, error: "use_env_adopt" });
  });

  it("다른 회사 · env 토큰 없음 · 기본 회사 미설정이면 막지 않음", async () => {
    stubHomeEnv("bbbbbbbb-0000-4000-8000-000000000002");
    expect(await connectBeds24({ code: "ABC", purpose: "reservations" })).not.toEqual({ ok: false, error: "use_env_adopt" });
    vi.unstubAllEnvs();
    vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", ORG);
    vi.stubEnv("BEDS24_API_BASE_URL", "");
    vi.stubEnv("BEDS24_API_REFRESH_TOKEN", "");
    vi.stubEnv("BEDS24_API_TOKEN", "");
    expect(await connectBeds24({ code: "ABC", purpose: "reservations" })).not.toEqual({ ok: false, error: "use_env_adopt" });
    vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", "");
    vi.stubEnv("BEDS24_API_BASE_URL", "https://beds24.test/v2");
    vi.stubEnv("BEDS24_API_REFRESH_TOKEN", REFRESH);
    expect(await connectBeds24({ code: "ABC", purpose: "reservations" })).not.toEqual({ ok: false, error: "use_env_adopt" });
  });
});
