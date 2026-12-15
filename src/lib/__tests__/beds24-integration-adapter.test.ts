import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 크레딧 기록(beds24Fetch)이 DB 에 쓰지 않게 — service 클라이언트 없음 = 기록 건너뜀.
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => null }));
// 어댑터는 server-only 를 import 한다(액세스 토큰이 클라이언트 번들에 들어가지 않게) — 테스트에서는 빈 모듈.
vi.mock("server-only", () => ({}));
// 기본 경보 경로(플랫폼 기본 회사의 ops_alert) — 실제 Slack 을 부르지 않게 흉내.
const postOpsAlertMock = vi.hoisted(() => vi.fn<(target: string, text: string) => Promise<{ ok: true }>>(async () => ({ ok: true })));
vi.mock("@/lib/automation/channels", () => ({ postOpsAlert: postOpsAlertMock }));

import {
  clearBeds24IntegrationTokenCache,
  adoptEnvBeds24Connection,
  connectBeds24Integration,
  disconnectBeds24Integration,
  issueBeds24WebhookSecret,
  getBeds24IntegrationAdapter,
  reconnectBeds24Integration,
  recheckBeds24IntegrationProperties,
  refreshBeds24Integration,
} from "@/lib/beds24/integration-adapter";
import type {
  Beds24IntegrationInsert,
  Beds24IntegrationRecord,
  Beds24IntegrationStore,
  Beds24RowGuard,
} from "@/lib/beds24/integration-store-types";
import {
  BEDS24_INTEGRATION_TIMEOUT_MS,
  BEDS24_MAX_PROPERTY_PAGES,
  BEDS24_RECONNECT_LOCK_TTL_MS,
  BEDS24_SECRET_PURPOSES,
  beds24DeviceName,
  beds24IntegrationCredentialKey,
  findMissingBeds24Scopes,
  isBeds24GuestMessagesConnectEnabled,
  isBeds24RefreshTokenDeadResponse,
} from "@/lib/beds24/integration-rules";
import { decideGuestMessagesConnection } from "@/lib/integrations/guest-messages-fallback";
import { IntegrationNotImplementedError } from "@/lib/integrations/adapter";
import { clearBeds24ConnectionPause } from "@/lib/beds24/credit-ledger";
import { withBeds24Credential } from "@/lib/beds24/credential-context";

/**
 * 0-C-1 Beds24 회사별 연결 — 어댑터(connect · refresh) · 규칙 · 대체 판정.
 * Beds24 는 fetch 흉내만 쓴다(운영 API 호출 없음). 저장소는 메모리 흉내.
 */

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHER_ORG = "bbbbbbbb-0000-4000-8000-000000000002";
const USER = "11111111-0000-4000-8000-000000000001";
const CODE = "INVITE-CODE-789xyz";
const REFRESH = "RT-SECRET-123abc";
const ACCESS = "AT-SECRET-456def";
const ACCESS_2 = "AT-SECRET-NEW-999";
const REFRESH_2 = "RT-SECRET-ROTATED-777";
const REFRESH_3 = "RT-SECRET-NEWCONN-555";
const SECRETS = [CODE, REFRESH, ACCESS, ACCESS_2, REFRESH_2, REFRESH_3];

const ALL_RES_SCOPES = [
  "all:bookings",
  "read:bookings-personal",
  "read:bookings-financial",
  "all:inventory",
  "read:properties",
  "read:accounts",
];
const GM_SCOPES = ["all:bookings", "read:bookings-personal", "read:properties"];

/** "hang" = 응답하지 않고 signal 이 끊길 때까지 기다린다(시간 제한 시험). */
type Route = { status: number; body?: unknown; headers?: Record<string, string> } | "throw" | "hang";

type MockOptions = {
  setup?: Route;
  details?: Route;
  properties?: Route | Route[];
  accounts?: Route;
  token?: Route;
  revoke?: Route;
  /** GET /authentication/token 직전에 부른다(경합 시험 — 그 사이 다시 연결). */
  beforeToken?: () => Promise<void>;
};

const okJson = (body: unknown, headers: Record<string, string> = {}): Route => ({ status: 200, body, headers });

function beds24Mock(opts: MockOptions) {
  const calls: { method: string; path: string; headers: Record<string, string>; hasSignal: boolean }[] = [];
  let propertyPage = 0;
  const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    calls.push({ method, path: url.pathname + url.search, headers, hasSignal: init?.signal instanceof AbortSignal });
    let route: Route | undefined;
    if (url.pathname.endsWith("/authentication/setup")) route = opts.setup;
    else if (url.pathname.endsWith("/authentication/details")) route = opts.details;
    else if (url.pathname.endsWith("/authentication/token") && method === "DELETE") route = opts.revoke ?? okJson({});
    else if (url.pathname.endsWith("/authentication/token")) {
      if (opts.beforeToken) await opts.beforeToken();
      route = opts.token;
    }
    else if (url.pathname.endsWith("/properties")) {
      const p = opts.properties;
      route = Array.isArray(p) ? p[propertyPage++] : p;
    } else if (url.pathname.endsWith("/accounts")) route = opts.accounts;
    if (!route) throw new Error(`unexpected ${method} ${url.pathname}`);
    if (route === "throw") throw new TypeError("fetch failed");
    if (route === "hang") {
      const signal = init?.signal;
      return new Promise<Response>((_, reject) => {
        if (!signal) return; // 시간 제한이 없으면 영원히 — 시험이 시간 초과로 실패한다
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    }
    return new Response(route.body === undefined ? null : JSON.stringify(route.body), {
      status: route.status,
      headers: { "content-type": "application/json", ...(route.headers ?? {}) },
    });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

function property(id: number, rooms = 2) {
  return { id, name: `P${id}`, roomTypes: Array.from({ length: rooms }, (_, i) => ({ id: id * 10 + i })) };
}

function happy(overrides: Partial<MockOptions> = {}, scopes = ALL_RES_SCOPES): MockOptions {
  return {
    setup: okJson({ token: ACCESS, expiresIn: 86400, refreshToken: REFRESH }, { "x-request-cost": "1", "x-five-min-limit-remaining": "99" }),
    details: okJson({ validToken: true, token: { ownerId: 4242, expiresIn: 86000, scopes, deviceName: "x", onlyPropertyId: null } }),
    properties: okJson({ success: true, data: [property(1), property(2, 3)], pages: { nextPageExists: false } }),
    accounts: okJson({ success: true, data: [{ id: 4242, usage: { numProperties: 2 } }] }),
    ...overrides,
  };
}

type MemoryStore = Beds24IntegrationStore & {
  rows: Beds24IntegrationRecord[];
  secrets: Map<string, string>;
  /** 회사 웹훅 비밀(beds24.webhook_secret) — 회사당 하나(0-C-2a). */
  webhookSecrets: Map<string, { secret: string; actor: string | null }>;
  failWebhookSecretDelete?: boolean;
  failWebhookSecretWrite?: boolean;
  otherOrgAccounts: Set<string>;
  raceOnInsert?: "already_connected" | "other_org";
  failSecretWrite?: boolean;
  failDelete?: boolean;
  failMarkReconnected?: boolean;
  failExpireStale?: boolean;
  failSecretDelete?: boolean;
  failSecretRead?: boolean;
  /** 저장소 호출 순서(끊기 순서 시험용). */
  ops: string[];
  /** writeRefreshToken 직후에 부른다(경합 시험 — 그 사이 끊기). */
  afterSecretWrite?: () => void;
  /** deleteRefreshToken 직후에 부른다(경합 시험 — 끊기의 비밀 지우기와 상태 표시 사이에 다시 연결). */
  afterSecretDelete?: () => void;
  /** markDisconnected 직후에 부른다(경합 시험 — 표시 뒤 같은 용도 새 연결). */
  afterMarkDisconnected?: () => void;
  secretActors: Map<string, string | null>;
  fallback: boolean;
  /** 다시 연결 잠금 — 연결 id → lockId. */
  reconnectLocks: Map<string, string>;
  failReconnectLock?: boolean;
  /** refresh 잠금(프로세스 사이) — 연결 id → lockId. */
  refreshLocks: Map<string, string>;
  failRefreshLock?: boolean;
  /** writeRefreshToken 이 몇 번째 호출부터 실패할지(1부터). */
  failSecretWriteFrom?: number;
  secretWriteCount: number;
};

function memoryStore(rows: Beds24IntegrationRecord[] = []): MemoryStore {
  const store: MemoryStore = {
    rows: [...rows],
    secrets: new Map(),
    webhookSecrets: new Map(),
    secretActors: new Map(),
    ops: [],
    otherOrgAccounts: new Set(),
    fallback: false,
    reconnectLocks: new Map(),
    refreshLocks: new Map(),
    secretWriteCount: 0,
    async tryRefreshLock(integrationId, lockId) {
      store.ops.push("tryRefreshLock");
      if (store.failRefreshLock) throw new Error("db down");
      if (store.refreshLocks.has(integrationId)) return false;
      store.refreshLocks.set(integrationId, lockId);
      return true;
    },
    async releaseRefreshLock(integrationId, lockId) {
      store.ops.push("releaseRefreshLock");
      if (store.refreshLocks.get(integrationId) === lockId) store.refreshLocks.delete(integrationId);
    },
    async tryReconnectLock(integrationId, lockId) {
      store.ops.push("tryReconnectLock");
      if (store.failReconnectLock) throw new Error("db down");
      if (store.reconnectLocks.has(integrationId)) return false;
      store.reconnectLocks.set(integrationId, lockId);
      return true;
    },
    async releaseReconnectLock(integrationId, lockId) {
      store.ops.push("releaseReconnectLock");
      if (store.reconnectLocks.get(integrationId) === lockId) store.reconnectLocks.delete(integrationId);
    },
    async listActive(organizationId) {
      return store.rows.filter((r) => r.organizationId === organizationId && r.status !== "disconnected");
    },
    async getById(organizationId, id) {
      return store.rows.find((r) => r.id === id && r.organizationId === organizationId) ?? null;
    },
    async isAccountActiveInOtherOrg(organizationId, externalAccountId) {
      return store.otherOrgAccounts.has(externalAccountId) ||
        store.rows.some((r) => r.organizationId !== organizationId && r.externalAccountId === externalAccountId && r.status !== "disconnected");
    },
    async insertConnection(row: Beds24IntegrationInsert) {
      if (store.raceOnInsert) return { ok: false, reason: store.raceOnInsert };
      if (store.rows.some((r) => r.organizationId === row.organizationId && r.purpose === row.purpose && r.status !== "disconnected")) {
        return { ok: false, reason: "already_connected" };
      }
      store.rows.push({ ...row, status: "connected", lastErrorCode: null });
      return { ok: true };
    },
    async deleteConnection(organizationId, id) {
      if (store.failDelete) throw new Error("db down");
      store.rows = store.rows.filter((r) => !(r.id === id && r.organizationId === organizationId));
    },
    async writeRefreshToken(organizationId, purpose, token, actorUserId) {
      store.secretWriteCount += 1;
      if (store.failSecretWrite) throw new Error("vault down");
      if (store.failSecretWriteFrom !== undefined && store.secretWriteCount >= store.failSecretWriteFrom) throw new Error("vault down");
      store.secrets.set(`${organizationId}:${purpose}`, token);
      store.secretActors.set(`${organizationId}:${purpose}`, actorUserId);
      store.ops.push("writeRefreshToken");
      store.afterSecretWrite?.();
    },
    async readRefreshToken(organizationId, purpose) {
      store.ops.push("readRefreshToken");
      if (store.failSecretRead) throw new Error("vault down");
      return store.secrets.get(`${organizationId}:${purpose}`) ?? null;
    },
    // 실제 저장소와 같은 조건부 update — guard 가 있으면 status · metadata 칸(->> 글자 값)이 읽은 값과 같을 때만.
    async markRefreshSuccess(organizationId, id, options) {
      const r = findGuarded(organizationId, id, options?.guard);
      if (!r) return "no_match";
      r.lastErrorCode = null;
      if (options?.metadata) r.metadata = options.metadata;
      return "applied";
    },
    async markRefreshFailure(organizationId, id, failure, guard) {
      const r = findGuarded(organizationId, id, guard);
      if (!r) return "no_match";
      r.lastErrorCode = failure.code;
      if (failure.status) r.status = failure.status;
      if (failure.metadata) r.metadata = failure.metadata;
      return "applied";
    },
    async expireStalePriceJobs(organizationId) {
      store.ops.push(`expireStalePriceJobs:${organizationId}`);
      if (store.failExpireStale) throw new Error("db down");
      return 0;
    },
    async markReconnected(organizationId, id, patch) {
      store.ops.push("markReconnected");
      if (store.failMarkReconnected) throw new Error("db down");
      const r = store.rows.find((x) => x.id === id && x.organizationId === organizationId && x.status !== "disconnected");
      if (!r) throw new Error("no row");
      r.status = "connected";
      r.lastErrorCode = null;
      r.scopes = patch.scopes;
      r.metadata = patch.metadata;
    },
    async deleteRefreshToken(organizationId, purpose) {
      store.ops.push("deleteRefreshToken");
      if (store.failSecretDelete) throw new Error("vault down");
      store.secrets.delete(`${organizationId}:${purpose}`);
      store.afterSecretDelete?.();
    },
    async writeWebhookSecret(organizationId, secret, actorUserId) {
      store.ops.push("writeWebhookSecret");
      if (store.failWebhookSecretWrite) throw new Error("vault down");
      store.webhookSecrets.set(organizationId, { secret, actor: actorUserId });
    },
    async deleteWebhookSecret(organizationId) {
      store.ops.push("deleteWebhookSecret");
      if (store.failWebhookSecretDelete) throw new Error("vault down");
      store.webhookSecrets.delete(organizationId);
    },
    async markDisconnected(organizationId, id) {
      store.ops.push("markDisconnected");
      const r = store.rows.find((x) => x.id === id && x.organizationId === organizationId && x.status !== "disconnected");
      if (!r) return false;
      r.status = "disconnected";
      store.afterMarkDisconnected?.();
      return true;
    },
    async readGuestMessagesFallback() {
      return store.fallback;
    },
  };
  function findGuarded(organizationId: string, id: string, guard?: Beds24RowGuard) {
    const r = store.rows.find((x) => x.id === id && x.organizationId === organizationId && x.status !== "disconnected");
    if (!r) return null;
    if (guard) {
      if (r.status !== guard.status) return null;
      for (const [key, expected] of Object.entries(guard.metadata)) {
        const raw = r.metadata?.[key];
        const actual = raw === undefined || raw === null ? null : String(raw);
        if (actual !== expected) return null;
      }
    }
    return r;
  }
  return store;
}

function reservationsRow(over: Partial<Beds24IntegrationRecord> = {}): Beds24IntegrationRecord {
  return {
    id: "c0ffee00-0000-4000-8000-000000000001",
    organizationId: ORG,
    purpose: "reservations",
    method: "invite_code",
    status: "connected",
    externalAccountId: "4242",
    scopes: ALL_RES_SCOPES,
    metadata: { property_ids: ["1", "2"], visible_property_count: 2, total_property_count: 2 },
    lastErrorCode: null,
    ...over,
  };
}

const NOW = Date.parse("2026-12-02T03:00:00Z");
const deps = (store: MemoryStore, fetchImpl: typeof fetch) => ({ store, fetchImpl, now: () => NOW, baseUrl: "https://api.beds24.com/v2/" });

let logSpies: ReturnType<typeof vi.spyOn>[] = [];
beforeEach(() => {
  clearBeds24IntegrationTokenCache();
  logSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
});
afterEach(() => {
  for (const spy of logSpies) {
    const text = JSON.stringify(spy.mock.calls);
    for (const s of SECRETS) expect(text, "로그에 비밀 · 코드가 나오면 안 된다").not.toContain(s);
    spy.mockRestore();
  }
});

function expectNoSecrets(value: unknown) {
  const text = JSON.stringify(value);
  for (const s of SECRETS) expect(text).not.toContain(s);
}

describe("connect — 결과 6가지", () => {
  it("ok: 예약용 첫 연결 — 행 · 비밀 저장, 응답엔 숫자만", async () => {
    const store = memoryStore();
    const { fetchImpl, calls } = beds24Mock(happy());
    const result = await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: ` ${CODE} `, actorUserId: USER }, deps(store, fetchImpl));
    expect(result).toMatchObject({ ok: true, result: "ok", visiblePropertyCount: 2, totalPropertyCount: 2, roomCount: 5 });
    expectNoSecrets(result);
    expect(store.rows).toHaveLength(1);
    const row = store.rows[0];
    expect(row).toMatchObject({ organizationId: ORG, purpose: "reservations", method: "invite_code", externalAccountId: "4242", status: "connected" });
    expect(row.metadata).toMatchObject({ property_ids: ["1", "2"], visible_property_count: 2, total_property_count: 2, partial_view: false });
    expectNoSecrets(row);
    expect(store.secrets.get(`${ORG}:reservations`)).toBe(REFRESH);
    // setup 에 코드 · 기기 이름(foldy-<id 앞 8자>)
    const setup = calls.find((c) => c.path.includes("/authentication/setup"))!;
    expect(setup.headers.code).toBe(CODE);
    expect(setup.headers.devicename).toBe(beds24DeviceName(row.id));
    expect(setup.headers.devicename).toMatch(/^foldy-[0-9a-f]{8}$/);
    // 토큰은 헤더로만
    expect(calls.find((c) => c.path.includes("/authentication/details"))!.headers.token).toBe(ACCESS);
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("missing_scopes: 빠진 권한 목록 · 저장 안 함 · 받은 토큰 취소", async () => {
    const store = memoryStore();
    const { fetchImpl, calls } = beds24Mock(happy({}, ["read:bookings", "read:properties"]));
    const result = await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER }, deps(store, fetchImpl));
    expect(result.ok).toBe(false);
    if (result.ok || result.error !== "missing_scopes") throw new Error("expected missing_scopes");
    expect(result.missingScopes).toEqual(
      expect.arrayContaining(["write:bookings", "read:bookings-personal", "read:bookings-financial", "read:inventory", "write:inventory", "read:accounts"]),
    );
    expect(result.missingScopes).not.toContain("read:bookings");
    expect(store.rows).toHaveLength(0);
    expect(store.secrets.size).toBe(0);
    const revoke = calls.find((c) => c.method === "DELETE")!;
    expect(revoke.headers.refreshtoken).toBe(REFRESH);
    expectNoSecrets(result);
  });

  it("expired: 24시간 지난 코드(400 + expire 문구)", async () => {
    const store = memoryStore();
    const { fetchImpl } = beds24Mock({ setup: { status: 400, body: { success: false, type: "error", code: 400, error: "Invite code expired" } } });
    const result = await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER }, deps(store, fetchImpl));
    expect(result).toEqual({ ok: false, error: "expired" });
    expect(store.rows).toHaveLength(0);
  });

  it("invalid: 틀린 코드(400) · 빈 코드 · 너무 긴 코드 · 공백 섞인 코드(빈/긴/공백은 Beds24 안 부름)", async () => {
    const store = memoryStore();
    const { fetchImpl } = beds24Mock({ setup: { status: 400, body: { success: false, error: "Invalid code" } } });
    expect(await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER }, deps(store, fetchImpl))).toEqual({ ok: false, error: "invalid" });
    const none = beds24Mock({});
    for (const bad of ["", "   ", "a".repeat(513), "abc def", "abc\ndef"]) {
      expect(await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: bad, actorUserId: USER }, deps(store, none.fetchImpl)), JSON.stringify(bad)).toEqual({
        ok: false,
        error: "invalid",
      });
    }
    expect(none.calls).toHaveLength(0);
  });

  it("other_org: 다른 회사가 쓰는 계정 — 어느 회사인지 안 알려 줌 · 토큰 취소", async () => {
    const store = memoryStore();
    store.otherOrgAccounts.add("4242");
    const { fetchImpl, calls } = beds24Mock(happy());
    const result = await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER }, deps(store, fetchImpl));
    expect(result).toEqual({ ok: false, error: "other_org" });
    expect(JSON.stringify(result)).not.toContain(OTHER_ORG);
    expect(store.rows).toHaveLength(0);
    expect(calls.some((c) => c.method === "DELETE")).toBe(true);
    // 숙소를 세지 않는다(다른 회사 계정의 숙소 정보를 읽지 않음).
    expect(calls.some((c) => c.path.includes("/properties") || c.path.includes("/accounts"))).toBe(false);
  });

  it("other_org: 다른 회사 id · 이름 · 계정 번호는 응답 · 로그 어디에도 없다(결과 코드만)", async () => {
    const store = memoryStore([
      reservationsRow({ id: "dddddddd-0000-4000-8000-000000000009", organizationId: OTHER_ORG, externalAccountId: "4242" }),
    ]);
    const { fetchImpl } = beds24Mock(happy());
    const result = await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER }, deps(store, fetchImpl));
    expect(result).toEqual({ ok: false, error: "other_org" });
    const logs = JSON.stringify(logSpies.map((spy) => spy.mock.calls));
    for (const leak of [OTHER_ORG, "dddddddd-0000-4000-8000-000000000009", "4242"]) {
      expect(JSON.stringify(result)).not.toContain(leak);
      expect(logs).not.toContain(leak);
    }
    expect(store.rows.filter((r) => r.organizationId === ORG)).toHaveLength(0);
  });

  it("other_org: 저장 순간 DB 가드에 걸려도(경합) 같은 결과 · 토큰 취소", async () => {
    const store = memoryStore();
    store.raceOnInsert = "other_org";
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER }, deps(store, fetchImpl))).toEqual({
      ok: false,
      error: "other_org",
    });
    expect(store.secrets.size).toBe(0);
    expect(calls.some((c) => c.method === "DELETE")).toBe(true);
  });

  it("partial_view: 계정 숙소 8개 중 6개만 보임 — 저장은 하되 경고(n/m)", async () => {
    const store = memoryStore();
    const six = [1, 2, 3, 4, 5, 6].map((id) => property(id, 1));
    const { fetchImpl } = beds24Mock(
      happy({
        properties: okJson({ data: six, pages: { nextPageExists: false } }),
        accounts: okJson({ data: [{ id: 4242, usage: { numProperties: 8 } }] }),
      }),
    );
    const result = await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER }, deps(store, fetchImpl));
    expect(result).toMatchObject({ ok: true, result: "partial_view", visiblePropertyCount: 6, totalPropertyCount: 8 });
    expect(store.rows[0].metadata).toMatchObject({ partial_view: true, partial_view_acknowledged: false, visible_property_count: 6, total_property_count: 8 });
  });

  it("partial_view: 한 숙소 전용 토큰(onlyPropertyId) — 전체 수를 몰라도 경고", async () => {
    const store = memoryStore();
    const { fetchImpl } = beds24Mock(
      happy({
        details: okJson({ validToken: true, token: { ownerId: 4242, scopes: ALL_RES_SCOPES, onlyPropertyId: 1 } }),
        properties: okJson({ data: [property(1)] }),
        accounts: { status: 500 },
      }),
    );
    const result = await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER }, deps(store, fetchImpl));
    expect(result).toMatchObject({ ok: true, result: "partial_view", visiblePropertyCount: 1, totalPropertyCount: null });
  });

  it("partial_view: onlyPropertyId 0 · \"0\" 도 닫힌 쪽(한 숙소 전용)으로 본다 — 확인 대기", async () => {
    for (const only of [0, "0"]) {
      const store = memoryStore();
      const { fetchImpl } = beds24Mock(
        happy({ details: okJson({ validToken: true, token: { ownerId: 4242, scopes: ALL_RES_SCOPES, onlyPropertyId: only } }) }),
      );
      const result = await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER }, deps(store, fetchImpl));
      expect(result, JSON.stringify(only)).toMatchObject({ ok: true, result: "partial_view" });
      expect(store.rows[0].metadata).toMatchObject({ only_property_id: "0", partial_view: true });
    }
  });

  it("숙소 목록이 쪽 상한(20쪽)에 걸리면 truncated: true · 센 수로 partial_view 를 정하지 않는다", async () => {
    const store = memoryStore();
    const pages = Array.from({ length: 25 }, (_, i) => okJson({ data: [property(i + 1, 1)], pages: { nextPageExists: true } }));
    const { fetchImpl, calls } = beds24Mock(
      happy({ properties: pages, accounts: okJson({ data: [{ id: 4242, usage: { numProperties: 100 } }] }) }),
    );
    const result = await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER }, deps(store, fetchImpl));
    expect(result).toMatchObject({ ok: true, result: "ok", visiblePropertyCount: 20, totalPropertyCount: 100 });
    expect(calls.filter((c) => c.path.includes("/properties"))).toHaveLength(20);
    expect(store.rows[0].metadata).toMatchObject({ truncated: true, partial_view: false, visible_property_count: 20 });
  });

  it("상한에 안 걸리면 metadata 에 truncated 가 없다", async () => {
    const store = memoryStore();
    const { fetchImpl } = beds24Mock(happy());
    await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER }, deps(store, fetchImpl));
    expect(store.rows[0].metadata).not.toHaveProperty("truncated");
  });

  it("숙소 목록이 여러 쪽이면 다음 쪽도 읽는다", async () => {
    const store = memoryStore();
    const { fetchImpl, calls } = beds24Mock(
      happy({
        properties: [okJson({ data: [property(1)], pages: { nextPageExists: true } }), okJson({ data: [property(2)], pages: { nextPageExists: false } })],
      }),
    );
    const result = await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER }, deps(store, fetchImpl));
    expect(result).toMatchObject({ ok: true, result: "ok", visiblePropertyCount: 2 });
    expect(calls.filter((c) => c.path.includes("/properties"))).toHaveLength(2);
  });

  it("unavailable: Beds24 네트워크 오류 · 5xx — 저장 안 함", async () => {
    for (const setup of ["throw", { status: 503 }] as Route[]) {
      const store = memoryStore();
      const { fetchImpl } = beds24Mock({ setup });
      expect(await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER }, deps(store, fetchImpl))).toEqual({
        ok: false,
        error: "unavailable",
      });
      expect(store.rows).toHaveLength(0);
    }
  });

  it("시간 제한: setup 다음 단계가 응답하지 않으면 unavailable · 받은 토큰 DELETE 한 번(그것도 시간 제한) · 저장 안 함", async () => {
    const store = memoryStore();
    const { fetchImpl, calls } = beds24Mock(happy({ details: "hang", revoke: "hang" }));
    const result = await connectBeds24Integration(
      { organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER },
      { ...deps(store, fetchImpl), timeoutMs: 20 },
    );
    expect(result).toEqual({ ok: false, error: "unavailable" });
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.headers.refreshtoken)).toEqual([REFRESH]);
    expect(calls.every((c) => c.hasSignal)).toBe(true);
    expect(store.rows).toHaveLength(0);
    expect(store.secrets.size).toBe(0);
  });

  it("시간 제한: setup 자체가 응답하지 않으면 unavailable(지울 토큰 없음)", async () => {
    const store = memoryStore();
    const { fetchImpl, calls } = beds24Mock(happy({ setup: "hang" }));
    expect(
      await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER }, { ...deps(store, fetchImpl), timeoutMs: 20 }),
    ).toEqual({ ok: false, error: "unavailable" });
    expect(calls.filter((c) => c.method === "DELETE")).toHaveLength(0);
  });

  it("비밀 저장 실패 → 행을 되돌리고 토큰 취소 · unavailable", async () => {
    const store = memoryStore();
    store.failSecretWrite = true;
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER }, deps(store, fetchImpl))).toEqual({
      ok: false,
      error: "unavailable",
    });
    expect(store.rows).toHaveLength(0);
    expect(calls.some((c) => c.method === "DELETE")).toBe(true);
  });

  it("비밀은 연결한 사람(actor)으로 쓴다", async () => {
    const store = memoryStore();
    const { fetchImpl } = beds24Mock(happy());
    await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER }, deps(store, fetchImpl));
    expect(store.secretActors.get(`${ORG}:reservations`)).toBe(USER);
  });

  it("비밀 저장 · 되돌리기 둘 다 실패 → 줄을 error(secret_write_failed)로 남김 · 다시 연결로 풀린다", async () => {
    const store = memoryStore();
    store.failSecretWrite = true;
    store.failDelete = true;
    const first = beds24Mock(happy());
    expect(await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER }, deps(store, first.fetchImpl))).toEqual({
      ok: false,
      error: "unavailable",
    });
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({ status: "error", lastErrorCode: "secret_write_failed" });
    expect(first.calls.some((c) => c.method === "DELETE")).toBe(true);

    // refresh 는 Beds24 를 부르지 않고 needs_reconnect
    const refreshMock = beds24Mock({});
    expect(
      await refreshBeds24Integration({ organizationId: ORG, integrationId: store.rows[0].id }, deps(store, refreshMock.fetchImpl)),
    ).toEqual({ ok: false, error: "needs_reconnect" });
    expect(refreshMock.calls).toHaveLength(0);

    // 새 연결은 「이미 있음」 — 하지만 다시 연결(같은 계정)로 풀린다
    store.failSecretWrite = false;
    const again = beds24Mock(happy());
    expect(await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER }, deps(store, again.fetchImpl))).toEqual({
      ok: false,
      error: "already_connected",
    });
    const re = beds24Mock(happy());
    const result = await reconnectBeds24Integration(
      { organizationId: ORG, integrationId: store.rows[0].id, code: CODE, actorUserId: USER },
      deps(store, re.fetchImpl),
    );
    expect(result).toMatchObject({ ok: true, integrationId: store.rows[0].id });
    expect(store.rows[0]).toMatchObject({ status: "connected", lastErrorCode: null });
    expect(store.secrets.get(`${ORG}:reservations`)).toBe(REFRESH);
  });
});

describe("다시 연결 — 같은 줄에 비밀만 교체", () => {
  const brokenRow = () =>
    reservationsRow({ status: "needs_reconnect", lastErrorCode: "refresh_token_invalid", metadata: { property_ids: ["1", "2"], visible_property_count: 2 } });

  it("같은 계정: 같은 id · connected · 오류 비움 · 누가 · 언제 · 새 비밀(actor) · 옛 토큰 지움", async () => {
    const row = brokenRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH_2);
    const { fetchImpl, calls } = beds24Mock(happy());
    const result = await reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, fetchImpl));
    expect(result).toEqual({ ok: true, result: "ok", integrationId: row.id, visiblePropertyCount: 2, totalPropertyCount: 2, roomCount: 5 });
    expectNoSecrets(result);
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({ id: row.id, status: "connected", lastErrorCode: null, externalAccountId: "4242" });
    expect(store.rows[0].metadata).toMatchObject({ last_reconnected_by: USER, last_reconnected_at: new Date(NOW).toISOString() });
    expectNoSecrets(store.rows[0]);
    expect(store.secrets.get(`${ORG}:reservations`)).toBe(REFRESH);
    expect(store.secretActors.get(`${ORG}:reservations`)).toBe(USER);
    // 새 토큰은 지우지 않고, 옛 토큰만 지운다
    const deletes = calls.filter((c) => c.method === "DELETE");
    expect(deletes.map((c) => c.headers.refreshtoken)).toEqual([REFRESH_2]);
    // 기기 이름은 같은 연결 id 기준
    expect(calls.find((c) => c.path.includes("/authentication/setup"))!.headers.devicename).toBe(beds24DeviceName(row.id));
  });

  it("예약 연결을 다시 연결하면 줄 표시(markReconnected) 전에 그 회사의 7일 넘은 가격 작업을 먼저 끝낸다 · 끝내기 실패해도 다시 연결은 계속(세 번째 수정)", async () => {
    const row = brokenRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH_2);
    const first = await reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, beds24Mock(happy()).fetchImpl));
    expect(first).toMatchObject({ ok: true });
    const expireAt = store.ops.indexOf(`expireStalePriceJobs:${ORG}`);
    expect(expireAt).toBeGreaterThanOrEqual(0);
    expect(expireAt).toBeLessThan(store.ops.indexOf("markReconnected"));

    const again = memoryStore([brokenRow()]);
    again.failExpireStale = true;
    const second = await reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(again, beds24Mock(happy()).fetchImpl));
    expect(second).toMatchObject({ ok: true });
  });

  it("다른 계정: account_mismatch · 받은 토큰 DELETE · 줄 · 비밀 그대로 · 숙소 안 셈", async () => {
    const row = brokenRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH_2);
    const { fetchImpl, calls } = beds24Mock(
      happy({ details: okJson({ validToken: true, token: { ownerId: 9999, scopes: ALL_RES_SCOPES, onlyPropertyId: null } }) }),
    );
    const result = await reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, fetchImpl));
    expect(result).toEqual({ ok: false, error: "account_mismatch" });
    expect(JSON.stringify(result)).not.toContain("9999");
    expect(store.rows[0]).toMatchObject({ status: "needs_reconnect", lastErrorCode: "refresh_token_invalid" });
    expect(store.secrets.get(`${ORG}:reservations`)).toBe(REFRESH_2);
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.headers.refreshtoken)).toEqual([REFRESH]);
    expect(calls.some((c) => c.path.includes("/properties"))).toBe(false);
  });

  it("다른 회사 줄 id: not_found · Beds24 안 부름", async () => {
    const foreign = reservationsRow({ id: "dddddddd-0000-4000-8000-000000000009", organizationId: OTHER_ORG, status: "needs_reconnect" });
    const store = memoryStore([foreign]);
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(
      await reconnectBeds24Integration({ organizationId: ORG, integrationId: foreign.id, code: CODE, actorUserId: USER }, deps(store, fetchImpl)),
    ).toEqual({ ok: false, error: "not_found" });
    expect(calls).toHaveLength(0);
    expect(store.rows[0]).toMatchObject({ organizationId: OTHER_ORG, status: "needs_reconnect" });
    expect(store.secrets.size).toBe(0);
  });

  it("끊긴 줄 · 없는 줄 · 빈 코드: Beds24 안 부름", async () => {
    const store = memoryStore([reservationsRow({ status: "disconnected" })]);
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(
      await reconnectBeds24Integration({ organizationId: ORG, integrationId: reservationsRow().id, code: CODE, actorUserId: USER }, deps(store, fetchImpl)),
    ).toEqual({ ok: false, error: "not_found" });
    expect(
      await reconnectBeds24Integration({ organizationId: ORG, integrationId: "deadbeef-0000-4000-8000-000000000000", code: CODE, actorUserId: USER }, deps(store, fetchImpl)),
    ).toEqual({ ok: false, error: "not_found" });
    expect(
      await reconnectBeds24Integration({ organizationId: ORG, integrationId: reservationsRow().id, code: "  ", actorUserId: USER }, deps(store, fetchImpl)),
    ).toEqual({ ok: false, error: "invalid" });
    expect(calls).toHaveLength(0);
  });

  it("빠진 범위: missing_scopes · 받은 토큰 DELETE · 줄 그대로", async () => {
    const row = brokenRow();
    const store = memoryStore([row]);
    const { fetchImpl, calls } = beds24Mock(happy({}, ["read:bookings"]));
    const result = await reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, fetchImpl));
    expect(result).toMatchObject({ ok: false, error: "missing_scopes" });
    expect(store.rows[0].status).toBe("needs_reconnect");
    expect(calls.some((c) => c.method === "DELETE" && c.headers.refreshtoken === REFRESH)).toBe(true);
  });

  it("비밀 저장 실패: unavailable · 받은 토큰 DELETE · 줄 그대로", async () => {
    const row = brokenRow();
    const store = memoryStore([row]);
    store.failSecretWrite = true;
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(
      await reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, fetchImpl)),
    ).toEqual({ ok: false, error: "unavailable" });
    expect(store.rows[0].status).toBe("needs_reconnect");
    expect(calls.some((c) => c.method === "DELETE" && c.headers.refreshtoken === REFRESH)).toBe(true);
  });

  it("비밀 저장 실패(옛 비밀 있음): DELETE 는 받은 새 토큰 하나뿐 · 옛 토큰은 지우지 않음 · Vault 에 옛 비밀 그대로", async () => {
    const row = brokenRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH_2);
    store.failSecretWrite = true;
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(
      await reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, fetchImpl)),
    ).toEqual({ ok: false, error: "unavailable" });
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.headers.refreshtoken)).toEqual([REFRESH]);
    expect(store.secrets.get(`${ORG}:reservations`)).toBe(REFRESH_2);
    expect(store.rows[0]).toMatchObject({ status: "needs_reconnect", lastErrorCode: "refresh_token_invalid" });
  });

  it("다시 연결 도중 끊기(markReconnected no_row): 다시 읽어 disconnected 면 새 토큰 폐기 · 비밀 지움 · unavailable", async () => {
    const row = brokenRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH_2);
    // 새 비밀을 쓴 직후 다른 요청이 이 줄을 끊었다(끊기는 옛 비밀을 이미 지움 — 새 비밀은 아직 남은 상태).
    store.afterSecretWrite = () => {
      store.rows[0].status = "disconnected";
    };
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(
      await reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, fetchImpl)),
    ).toEqual({ ok: false, error: "unavailable" });
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.headers.refreshtoken)).toEqual([REFRESH]);
    expect(store.secrets.has(`${ORG}:reservations`)).toBe(false);
    expect(store.rows[0].status).toBe("disconnected");
  });

  it("다시 연결 도중 끊기 + 그 사이 같은 용도 새 연결: 새 연결의 비밀은 지우지 않는다 · 이 호출이 받은 토큰만 폐기", async () => {
    const row = brokenRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH_2);
    // 새 비밀을 쓴 직후 이 줄이 끊기고, 같은 용도의 새 연결이 생겨 자기 비밀(REFRESH_3)을 썼다.
    store.afterSecretWrite = () => {
      store.rows[0].status = "disconnected";
      store.rows.push(reservationsRow({ id: "c0ffee00-0000-4000-8000-000000000009" }));
      store.secrets.set(`${ORG}:reservations`, REFRESH_3);
    };
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(
      await reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, fetchImpl)),
    ).toEqual({ ok: false, error: "unavailable" });
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.headers.refreshtoken)).toEqual([REFRESH]);
    expect(store.secrets.get(`${ORG}:reservations`)).toBe(REFRESH_3);
    expect(store.ops).not.toContain("deleteRefreshToken");
  });

  it("다시 연결 도중 끊기 + 비밀이 이미 다른 값: 산 줄이 없어도 지우지 않는다(이 호출이 쓴 값일 때만)", async () => {
    const row = brokenRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH_2);
    store.afterSecretWrite = () => {
      store.rows[0].status = "disconnected";
      store.secrets.set(`${ORG}:reservations`, REFRESH_3);
    };
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(
      await reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, fetchImpl)),
    ).toEqual({ ok: false, error: "unavailable" });
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.headers.refreshtoken)).toEqual([REFRESH]);
    expect(store.secrets.get(`${ORG}:reservations`)).toBe(REFRESH_3);
  });

  it("상태 표시(markReconnected)만 실패: 옛 비밀로 되돌리고 받은 새 토큰만 DELETE · 줄 그대로(0-C-2b-2 ④)", async () => {
    const row = brokenRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH_2);
    store.failMarkReconnected = true;
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(
      await reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, fetchImpl)),
    ).toEqual({ ok: false, error: "unavailable" });
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.headers.refreshtoken)).toEqual([REFRESH]);
    expect(store.secrets.get(`${ORG}:reservations`)).toBe(REFRESH_2);
    expect(store.rows[0]).toMatchObject({ status: "needs_reconnect" });
  });

  it("상태 표시 실패 + 옛 비밀 없음: 새 비밀을 지우고 받은 토큰 DELETE(0-C-2b-2 ④)", async () => {
    const row = brokenRow();
    const store = memoryStore([row]);
    store.failMarkReconnected = true;
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(
      await reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, fetchImpl)),
    ).toEqual({ ok: false, error: "unavailable" });
    expect(store.secrets.has(`${ORG}:reservations`)).toBe(false);
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.headers.refreshtoken)).toEqual([REFRESH]);
  });

  it("상태 표시 실패 + 되돌리기도 실패: 새 비밀을 두고(살아 있는 토큰) 버려진 옛 토큰만 DELETE(0-C-2b-2 ④)", async () => {
    const row = brokenRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH_2);
    store.failMarkReconnected = true;
    store.failSecretWriteFrom = 2;
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(
      await reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, fetchImpl)),
    ).toEqual({ ok: false, error: "unavailable" });
    expect(store.secrets.get(`${ORG}:reservations`)).toBe(REFRESH);
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.headers.refreshtoken)).toEqual([REFRESH_2]);
  });

  it("상태 표시 실패 + 줄 다시 읽기도 실패: 그래도 옛 비밀로 되돌리고 받은 새 토큰 DELETE(수정 작은 3)", async () => {
    const row = brokenRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH_2);
    store.failMarkReconnected = true;
    const getById = store.getById.bind(store);
    store.getById = async (organizationId, id) => {
      if (store.ops.includes("writeRefreshToken")) throw new Error("db down");
      return getById(organizationId, id);
    };
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(
      await reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, fetchImpl)),
    ).toEqual({ ok: false, error: "unavailable" });
    expect(store.secrets.get(`${ORG}:reservations`)).toBe(REFRESH_2);
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.headers.refreshtoken)).toEqual([REFRESH]);
  });

  it("다시 연결 잠금 TTL 은 최악(초대 교환 + 숙소 20쪽 + 확인 · 폐기)보다 길다(수정 작은 3)", () => {
    expect(BEDS24_RECONNECT_LOCK_TTL_MS).toBeGreaterThanOrEqual((BEDS24_MAX_PROPERTY_PAGES + 5) * BEDS24_INTEGRATION_TIMEOUT_MS);
  });

  it("상태 표시 실패 + 옛 비밀을 못 읽음: 되돌릴 값을 모르니 새 비밀을 두고 DELETE 0번", async () => {
    const row = brokenRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH_2);
    store.failMarkReconnected = true;
    store.failSecretRead = true;
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(
      await reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, fetchImpl)),
    ).toEqual({ ok: false, error: "unavailable" });
    expect(store.secrets.get(`${ORG}:reservations`)).toBe(REFRESH);
    expect(calls.filter((c) => c.method === "DELETE")).toHaveLength(0);
  });
});

describe("0-C-2b-2 ③ 다시 연결 두 번 겹침 — 연결별 잠금", () => {
  const brokenRow = () =>
    reservationsRow({ status: "needs_reconnect", lastErrorCode: "refresh_token_invalid", metadata: { property_ids: ["1", "2"], visible_property_count: 2 } });

  it("다른 다시 연결이 잠금을 들고 있으면 Beds24 를 부르지 않고 unavailable(초대 코드를 쓰지 않음 · 비밀 그대로)", async () => {
    const row = brokenRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH_2);
    store.reconnectLocks.set(row.id, "someone-else");
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(
      await reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, fetchImpl)),
    ).toEqual({ ok: false, error: "unavailable" });
    expect(calls).toHaveLength(0);
    expect(store.secrets.get(`${ORG}:reservations`)).toBe(REFRESH_2);
    expect(store.reconnectLocks.get(row.id)).toBe("someone-else");
  });

  it("잠금 확인 실패도 닫힌 쪽(unavailable · Beds24 안 부름)", async () => {
    const row = brokenRow();
    const store = memoryStore([row]);
    store.failReconnectLock = true;
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(
      await reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, fetchImpl)),
    ).toEqual({ ok: false, error: "unavailable" });
    expect(calls).toHaveLength(0);
  });

  it("동시에 두 번: 하나만 Beds24 를 부르고, 끝나면 잠금을 푼다(실패해도)", async () => {
    const row = brokenRow();
    const store = memoryStore([row]);
    const { fetchImpl } = beds24Mock(happy());
    const [a, b] = await Promise.all([
      reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, fetchImpl)),
      reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, fetchImpl)),
    ]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    expect(store.reconnectLocks.size).toBe(0);

    store.failSecretWrite = true;
    await reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, fetchImpl));
    expect(store.reconnectLocks.size).toBe(0);
  });
});

describe("connect — 첫 연결 · 용도마다 하나", () => {
  it("손님 메시지는 예약용 연결이 있어야 더할 수 있다(Beds24 를 부르지 않음)", async () => {
    const store = memoryStore();
    const { fetchImpl, calls } = beds24Mock(happy({}, GM_SCOPES));
    expect(await connectBeds24Integration({ organizationId: ORG, purpose: "guest_messages", code: CODE, actorUserId: USER }, deps(store, fetchImpl))).toEqual({
      ok: false,
      error: "reservations_first",
    });
    expect(calls).toHaveLength(0);
  });

  it("끊긴(disconnected) 예약용 줄만 있으면 아직 없는 것", async () => {
    const store = memoryStore([reservationsRow({ status: "disconnected" })]);
    const { fetchImpl } = beds24Mock(happy({}, GM_SCOPES));
    expect(await connectBeds24Integration({ organizationId: ORG, purpose: "guest_messages", code: CODE, actorUserId: USER }, deps(store, fetchImpl))).toEqual({
      ok: false,
      error: "reservations_first",
    });
  });

  it("예약용이 있으면 손님 메시지 연결 더하기 OK · 예약용보다 적게 보이면 partial_view", async () => {
    const store = memoryStore([reservationsRow()]);
    const { fetchImpl } = beds24Mock(
      happy({ properties: okJson({ data: [property(1)] }), accounts: { status: 403 } }, GM_SCOPES),
    );
    const result = await connectBeds24Integration({ organizationId: ORG, purpose: "guest_messages", code: CODE, actorUserId: USER }, deps(store, fetchImpl));
    expect(result).toMatchObject({ ok: true, result: "partial_view", visiblePropertyCount: 1, totalPropertyCount: 2 });
    expect(store.secrets.get(`${ORG}:guest_messages`)).toBe(REFRESH);
    expect(store.rows.map((r) => r.purpose).sort()).toEqual(["guest_messages", "reservations"]);
  });

  it("같은 용도가 이미 있으면 already_connected(사전 확인 — Beds24 를 부르지 않음)", async () => {
    const store = memoryStore([reservationsRow({ status: "needs_reconnect" })]);
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER }, deps(store, fetchImpl))).toEqual({
      ok: false,
      error: "already_connected",
    });
    expect(calls).toHaveLength(0);
  });

  it("경합으로 유니크에 걸리면 already_connected · 토큰 취소 · 비밀 안 씀", async () => {
    const store = memoryStore();
    store.raceOnInsert = "already_connected";
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER }, deps(store, fetchImpl))).toEqual({
      ok: false,
      error: "already_connected",
    });
    expect(store.secrets.size).toBe(0);
    expect(calls.some((c) => c.method === "DELETE")).toBe(true);
  });
});

describe("끊기(0-C-3) — 줄은 남기고 비밀 지움", () => {
  const guestRow = () =>
    reservationsRow({ id: "c0ffee00-0000-4000-8000-000000000002", purpose: "guest_messages", externalAccountId: "5151" });

  it("예약용 끊기: Beds24 토큰 DELETE 한 번 · 비밀 지움 · 상태 disconnected · 응답에 비밀 없음", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const { fetchImpl, calls } = beds24Mock(happy());
    const result = await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl));
    expect(result).toEqual({ ok: true, revoked: true });
    expectNoSecrets(result);
    expect(store.rows[0].status).toBe("disconnected");
    expect(store.secrets.has(`${ORG}:reservations`)).toBe(false);
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.headers.refreshtoken)).toEqual([REFRESH]);
  });

  it("손님 메시지 연결이 살아 있으면 예약용은 끊지 않는다(guest_messages_first) · Beds24 안 부름", async () => {
    const row = reservationsRow();
    const store = memoryStore([row, guestRow()]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const { fetchImpl, calls } = beds24Mock(happy());
    const result = await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl));
    expect(result).toEqual({ ok: false, error: "guest_messages_first" });
    expect(calls).toHaveLength(0);
    expect(store.rows[0].status).toBe("connected");
    expect(store.secrets.get(`${ORG}:reservations`)).toBe(REFRESH);
  });

  it("손님 메시지 연결은 따로 끊을 수 있다(예약용은 그대로)", async () => {
    const guest = guestRow();
    const store = memoryStore([reservationsRow(), guest]);
    store.secrets.set(`${ORG}:guest_messages`, REFRESH_2);
    const { fetchImpl } = beds24Mock(happy());
    const result = await disconnectBeds24Integration({ organizationId: ORG, integrationId: guest.id }, deps(store, fetchImpl));
    expect(result).toEqual({ ok: true, revoked: true });
    expect(store.rows.map((r) => r.status)).toEqual(["connected", "disconnected"]);
  });

  it("다른 회사 줄 · 이미 끊긴 줄: not_found · Beds24 안 부름", async () => {
    const store = memoryStore([reservationsRow({ organizationId: "bbbbbbbb-0000-4000-8000-000000000009" }), reservationsRow({ id: "c0ffee00-0000-4000-8000-000000000003", status: "disconnected" })]);
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(await disconnectBeds24Integration({ organizationId: ORG, integrationId: "c0ffee00-0000-4000-8000-000000000001" }, deps(store, fetchImpl))).toEqual({ ok: false, error: "not_found" });
    expect(await disconnectBeds24Integration({ organizationId: ORG, integrationId: "c0ffee00-0000-4000-8000-000000000003" }, deps(store, fetchImpl))).toEqual({ ok: false, error: "not_found" });
    expect(calls).toHaveLength(0);
  });

  it("Beds24 폐기가 실패해도 끊기는 계속(비밀 지움 · disconnected)", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const { fetchImpl } = beds24Mock({ ...happy(), revoke: "throw" });
    const result = await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl));
    expect(result.ok).toBe(true);
    expect(store.rows[0].status).toBe("disconnected");
  });

  it("비밀 지우기 실패: unavailable · 줄은 connected 그대로(화면에 남음) · Beds24 폐기 0번 → 다시 누르면 정상으로 끝남", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    store.failSecretDelete = true;
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: false, error: "unavailable" });
    expect(store.rows[0].status).toBe("connected");
    expect(store.ops).not.toContain("markDisconnected");
    expect(store.secrets.get(`${ORG}:reservations`)).toBe(REFRESH);
    expect(calls).toHaveLength(0);

    store.failSecretDelete = false;
    expect(await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: true, revoked: true });
    expect(store.rows[0].status).toBe("disconnected");
    expect(store.secrets.has(`${ORG}:reservations`)).toBe(false);
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.headers.refreshtoken)).toEqual([REFRESH]);
  });

  it("경합: 비밀 지우기와 상태 표시 사이에 다시 연결이 새 비밀을 쓰면 — 다시 읽어 지우고 옛 토큰 · 새 토큰 모두 폐기", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    store.afterSecretDelete = () => {
      store.afterSecretDelete = undefined;
      store.secrets.set(`${ORG}:reservations`, REFRESH_3); // 다시 연결이 같은 줄에 새 비밀을 씀
    };
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: true, revoked: true });
    expect(store.rows[0].status).toBe("disconnected");
    expect(store.secrets.has(`${ORG}:reservations`)).toBe(false);
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.headers.refreshtoken)).toEqual([REFRESH, REFRESH_3]);
  });

  it("경합: 표시 뒤 같은 용도의 새 연결(새 줄)이 생기면 그 비밀은 지우지도 폐기하지도 않는다", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    store.afterMarkDisconnected = () => {
      store.rows.push(reservationsRow({ id: "c0ffee00-0000-4000-8000-000000000009" }));
      store.secrets.set(`${ORG}:reservations`, REFRESH_3);
    };
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: true, revoked: true });
    expect(store.rows[0].status).toBe("disconnected");
    expect(store.rows[1].status).toBe("connected");
    expect(store.secrets.get(`${ORG}:reservations`)).toBe(REFRESH_3);
    expect(store.ops.filter((op) => op === "deleteRefreshToken")).toHaveLength(1);
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.headers.refreshtoken)).toEqual([REFRESH]);
  });

  it("같은 토큰은 한 번만 폐기한다(다시 읽은 값이 처음 값과 같을 때)", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    store.afterSecretDelete = () => {
      store.afterSecretDelete = undefined;
      store.secrets.set(`${ORG}:reservations`, REFRESH); // 같은 값이 다시 써짐
    };
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: true, revoked: true });
    expect(store.secrets.has(`${ORG}:reservations`)).toBe(false);
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.headers.refreshtoken)).toEqual([REFRESH]);
  });

  it("상태 표시 실패: unavailable · 비밀은 이미 지움 → 어디에도 안 남은 옛 토큰은 폐기(best effort) · 다시 누르면 줄이 끊김으로 끝남", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const original = store.markDisconnected;
    store.markDisconnected = async () => {
      throw new Error("db down");
    };
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: false, error: "unavailable" });
    expect(store.rows[0].status).toBe("connected");
    expect(store.secrets.has(`${ORG}:reservations`)).toBe(false);
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.headers.refreshtoken)).toEqual([REFRESH]);
    store.markDisconnected = original;
    expect(await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: true, revoked: false });
    expect(store.rows[0].status).toBe("disconnected");
  });

  it("표시할 때 줄이 이미 끊겨 있어도(다른 요청이 먼저) ok", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    store.afterSecretDelete = () => {
      store.afterSecretDelete = undefined;
      store.rows[0].status = "disconnected";
    };
    const { fetchImpl } = beds24Mock(happy());
    expect(await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: true, revoked: true });
  });

  it("토큰 읽기 실패: unavailable · 비밀 그대로 · 줄 그대로 · Beds24 안 부름 → 다시 누르면 정상으로 끝남", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    store.failSecretRead = true;
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: false, error: "unavailable" });
    expect(store.rows[0].status).toBe("connected");
    expect(store.secrets.get(`${ORG}:reservations`)).toBe(REFRESH);
    expect(store.ops).not.toContain("deleteRefreshToken");
    expect(calls).toHaveLength(0);

    store.failSecretRead = false;
    expect(await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: true, revoked: true });
    expect(store.rows[0].status).toBe("disconnected");
    expect(store.secrets.has(`${ORG}:reservations`)).toBe(false);
  });

  it("순서: 토큰 읽기 → 비밀 지우기 → 상태 disconnected → (마지막 연결이면) 웹훅 비밀 → 다시 읽기 → Beds24 폐기", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const { fetchImpl } = beds24Mock({ ...happy(), revoke: okJson({}) });
    const realFetch = fetchImpl;
    const wrapped = (async (input: string | URL | Request, init?: RequestInit) => {
      if ((init?.method ?? "GET").toUpperCase() === "DELETE") store.ops.push("revoke");
      return realFetch(input, init);
    }) as typeof fetch;
    await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, wrapped));
    expect(store.ops).toEqual(["readRefreshToken", "deleteRefreshToken", "markDisconnected", "deleteWebhookSecret", "readRefreshToken", "revoke"]);
  });

  it("Beds24 폐기가 실패하면 revoked: false(실제 결과) — 끊기는 계속", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const { fetchImpl } = beds24Mock({ ...happy(), revoke: { status: 500 } });
    expect(await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: true, revoked: false });
    expect(store.rows[0].status).toBe("disconnected");
    expect(store.secrets.has(`${ORG}:reservations`)).toBe(false);
  });

  it("비밀이 없으면 Beds24 를 부르지 않고 끊는다(revoked: false)", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    const { fetchImpl, calls } = beds24Mock(happy());
    expect(await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: true, revoked: false });
    expect(calls).toHaveLength(0);
  });
});

describe("끊기 + 웹훅 비밀(0-C-2a) — 회사의 마지막 연결을 끊으면 beds24.webhook_secret 도 지움", () => {
  const guestRow = () =>
    reservationsRow({ id: "c0ffee00-0000-4000-8000-000000000002", purpose: "guest_messages", externalAccountId: "5151" });
  const HOOK = "WEBHOOK-SECRET-abcdef0123456789";

  it("예약용(마지막 연결) 끊기: refresh token · 웹훅 비밀 둘 다 지움 · 다른 회사 웹훅 비밀은 그대로", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    store.webhookSecrets.set(ORG, { secret: HOOK, actor: USER });
    store.webhookSecrets.set(OTHER_ORG, { secret: "OTHER-HOOK", actor: null });
    const { fetchImpl } = beds24Mock(happy());
    expect(await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: true, revoked: true });
    expect(store.secrets.has(`${ORG}:reservations`)).toBe(false);
    expect(store.webhookSecrets.has(ORG)).toBe(false);
    expect(store.webhookSecrets.get(OTHER_ORG)?.secret).toBe("OTHER-HOOK");
    expect(store.rows[0].status).toBe("disconnected");
  });

  it("손님 메시지 연결만 끊으면(예약용이 살아 있음) 웹훅 비밀은 남긴다 — 예약용 웹훅이 계속 받게", async () => {
    const guest = guestRow();
    const store = memoryStore([reservationsRow(), guest]);
    store.secrets.set(`${ORG}:guest_messages`, REFRESH_2);
    store.webhookSecrets.set(ORG, { secret: HOOK, actor: USER });
    const { fetchImpl } = beds24Mock(happy());
    expect(await disconnectBeds24Integration({ organizationId: ORG, integrationId: guest.id }, deps(store, fetchImpl))).toEqual({ ok: true, revoked: true });
    expect(store.webhookSecrets.get(ORG)?.secret).toBe(HOOK);
    expect(store.ops).not.toContain("deleteWebhookSecret");
  });

  it("웹훅 비밀은 상태 disconnected 성공 뒤에만 — refresh token 지우기가 실패하면 웹훅 비밀도 그대로(연결됨 줄이 계속 받음)", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    store.webhookSecrets.set(ORG, { secret: HOOK, actor: USER });
    const realDelete = store.deleteRefreshToken.bind(store);
    store.deleteRefreshToken = async () => {
      throw new Error("vault down");
    };
    const { fetchImpl } = beds24Mock(happy());
    expect(await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: false, error: "unavailable" });
    expect(store.rows[0].status).toBe("connected");
    expect(store.webhookSecrets.get(ORG)?.secret).toBe(HOOK);
    expect(store.ops).not.toContain("deleteWebhookSecret");
    store.deleteRefreshToken = realDelete;
  });

  it("상태 표시가 실패해도 웹훅 비밀은 그대로", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    store.webhookSecrets.set(ORG, { secret: HOOK, actor: USER });
    store.markDisconnected = async () => {
      throw new Error("db down");
    };
    const { fetchImpl } = beds24Mock(happy());
    expect(await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: false, error: "unavailable" });
    expect(store.webhookSecrets.get(ORG)?.secret).toBe(HOOK);
    expect(store.ops).not.toContain("deleteWebhookSecret");
  });

  it("웹훅 비밀 지우기 실패(끊김 표시 뒤): 로그에 코드만 · 끊기는 성공으로 끝남", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    store.webhookSecrets.set(ORG, { secret: HOOK, actor: USER });
    store.deleteWebhookSecret = async () => {
      store.ops.push("deleteWebhookSecret");
      throw new Error("beds24_webhook_secret_delete_failed:XX000");
    };
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { fetchImpl } = beds24Mock(happy());
    expect(await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: true, revoked: true });
    expect(store.rows[0].status).toBe("disconnected");
    expect(store.secrets.has(`${ORG}:reservations`)).toBe(false);
    expect(store.webhookSecrets.get(ORG)?.secret).toBe(HOOK);
    const logged = errors.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(logged).toContain("webhook secret delete failed");
    expect(logged).not.toContain(HOOK);
    expect(logged).not.toContain(REFRESH);
    errors.mockRestore();
  });

  it("지우기 직전에 다시 확인 — 그 사이 새 산 연결이 생기면 웹훅 비밀을 남긴다", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    store.webhookSecrets.set(ORG, { secret: HOOK, actor: USER });
    const realMark = store.markDisconnected.bind(store);
    store.markDisconnected = async (organizationId, id) => {
      const result = await realMark(organizationId, id);
      store.rows.push(guestRow());
      return result;
    };
    const { fetchImpl } = beds24Mock(happy());
    expect((await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).ok).toBe(true);
    expect(store.webhookSecrets.get(ORG)?.secret).toBe(HOOK);
    expect(store.ops).not.toContain("deleteWebhookSecret");
  });

  it("refresh token 이 이미 없어도(이전 시도에서 지움) 웹훅 비밀은 지운다", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.webhookSecrets.set(ORG, { secret: HOOK, actor: USER });
    const { fetchImpl } = beds24Mock(happy());
    expect(await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: true, revoked: false });
    expect(store.webhookSecrets.has(ORG)).toBe(false);
  });
});

describe("웹훅 비밀 만들기(0-C-2a) — issueBeds24WebhookSecret", () => {
  it("살아 있는 연결: 난수 32바이트 이상 · Vault 에 쓰고 끝 4자리 · 쓴 사람 기록 · 부를 때마다 새 값", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    const first = await issueBeds24WebhookSecret({ organizationId: ORG, integrationId: row.id, actorUserId: USER }, deps(store, beds24Mock(happy()).fetchImpl));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(Buffer.from(first.secret, "base64url").length).toBeGreaterThanOrEqual(32);
    expect(first.last4).toBe(first.secret.slice(-4));
    expect(store.webhookSecrets.get(ORG)).toEqual({ secret: first.secret, actor: USER });
    const second = await issueBeds24WebhookSecret({ organizationId: ORG, integrationId: row.id, actorUserId: USER }, deps(store, beds24Mock(happy()).fetchImpl));
    expect(second.ok && second.secret).not.toBe(first.secret);
    expect(store.webhookSecrets.get(ORG)?.secret).toBe(second.ok ? second.secret : "");
  });

  it("needs_reconnect 줄도 만들 수 있다(받기는 끊긴 줄만 막음)", async () => {
    const row = reservationsRow({ status: "needs_reconnect" });
    const store = memoryStore([row]);
    expect((await issueBeds24WebhookSecret({ organizationId: ORG, integrationId: row.id, actorUserId: USER }, deps(store, beds24Mock(happy()).fetchImpl))).ok).toBe(true);
  });

  it("끊긴 줄 · 다른 회사 줄 · 없는 줄 → not_found · 아무것도 안 씀", async () => {
    const store = memoryStore([
      reservationsRow({ status: "disconnected" }),
      reservationsRow({ id: "c0ffee00-0000-4000-8000-000000000007", organizationId: OTHER_ORG }),
    ]);
    const d = deps(store, beds24Mock(happy()).fetchImpl);
    for (const integrationId of ["c0ffee00-0000-4000-8000-000000000001", "c0ffee00-0000-4000-8000-000000000007", "c0ffee00-0000-4000-8000-000000000099"]) {
      expect(await issueBeds24WebhookSecret({ organizationId: ORG, integrationId, actorUserId: USER }, d)).toEqual({ ok: false, error: "not_found" });
    }
    expect(store.webhookSecrets.size).toBe(0);
    expect(store.ops).not.toContain("writeWebhookSecret");
  });

  it("Vault 쓰기 실패 → unavailable · 값을 돌려주지 않음", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.failWebhookSecretWrite = true;
    const result = await issueBeds24WebhookSecret({ organizationId: ORG, integrationId: row.id, actorUserId: USER }, deps(store, beds24Mock(happy()).fetchImpl));
    expect(result).toEqual({ ok: false, error: "unavailable" });
  });
});

describe("refresh", () => {
  it("응답의 expiresIn 으로 만료를 정하고, 그 전엔 캐시를 쓴다", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const { fetchImpl, calls } = beds24Mock({ token: okJson({ token: ACCESS_2, expiresIn: 120 }) });
    let now = NOW;
    const d = { store, fetchImpl, now: () => now, baseUrl: "https://api.beds24.com/v2/" };
    const first = await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, d);
    expect(first).toMatchObject({ ok: true, accessToken: ACCESS_2, expiresAt: new Date(NOW + 120_000).toISOString() });
    expect(calls.find((c) => c.path.includes("/authentication/token"))!.headers.refreshtoken).toBe(REFRESH);
    now = NOW + 30_000;
    await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, d);
    expect(calls).toHaveLength(1); // 아직 유효 — 다시 안 부름
    now = NOW + 120_000; // 만료(여유 60초 포함)
    await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, d);
    expect(calls).toHaveLength(2);
  });

  it("죽은 refresh token(400) → needs_reconnect + last_error_code, 캐시 비움", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const { fetchImpl } = beds24Mock({ token: { status: 400, body: { success: false, error: "Invalid refresh token" } } });
    const result = await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl));
    expect(result).toEqual({ ok: false, error: "needs_reconnect" });
    expect(store.rows[0]).toMatchObject({ status: "needs_reconnect", lastErrorCode: "refresh_token_invalid" });
  });

  it("비밀이 없으면 needs_reconnect(missing_refresh_token)", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    const { fetchImpl, calls } = beds24Mock({});
    expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: false, error: "needs_reconnect" });
    expect(store.rows[0]).toMatchObject({ status: "needs_reconnect", lastErrorCode: "missing_refresh_token" });
    expect(calls).toHaveLength(0);
  });

  it("일시 오류(5xx · 429 · 네트워크)는 상태를 바꾸지 않고 코드만 남긴다", async () => {
    for (const [token, code] of [[{ status: 502 }, "http_502"], [{ status: 429 }, "http_429"], ["throw", "network"]] as [Route, string][]) {
      clearBeds24IntegrationTokenCache(); // 같은 연결 id 를 새 저장소로 — 앞 회차의 쉬기(0-C-2b-2)를 비운다
      const row = reservationsRow();
      const store = memoryStore([row]);
      store.secrets.set(`${ORG}:reservations`, REFRESH);
      const { fetchImpl } = beds24Mock({ token });
      expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: false, error: "unavailable" });
      expect(store.rows[0]).toMatchObject({ status: "connected", lastErrorCode: code });
    }
  });

  it("없는 줄 · 다른 회사 줄 id 는 not_found(부르지 않음)", async () => {
    const foreign = reservationsRow({ id: "dddddddd-0000-4000-8000-000000000009", organizationId: OTHER_ORG });
    const store = memoryStore([foreign]);
    store.secrets.set(`${OTHER_ORG}:reservations`, REFRESH);
    const { fetchImpl, calls } = beds24Mock({ token: okJson({ token: ACCESS_2, expiresIn: 3600 }) });
    expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: "deadbeef-0000-4000-8000-000000000000" }, deps(store, fetchImpl))).toEqual({ ok: false, error: "not_found" });
    expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: foreign.id }, deps(store, fetchImpl))).toEqual({ ok: false, error: "not_found" });
    expect(calls).toHaveLength(0);
    expect(store.rows[0]).toMatchObject({ status: "connected", lastErrorCode: null });
  });

  it("needs_reconnect · disconnected · error(account_blocked · secret_write_failed) 줄은 Beds24 를 0번 부르고 needs_reconnect", async () => {
    const cases: Partial<Beds24IntegrationRecord>[] = [
      { status: "needs_reconnect", lastErrorCode: "refresh_token_invalid" },
      { status: "disconnected" },
      { status: "error", lastErrorCode: "account_blocked" },
      { status: "error", lastErrorCode: "secret_write_failed" },
    ];
    for (const over of cases) {
      const row = reservationsRow(over);
      const store = memoryStore([row]);
      store.secrets.set(`${ORG}:reservations`, REFRESH);
      const { fetchImpl, calls } = beds24Mock({ token: okJson({ token: ACCESS_2, expiresIn: 3600 }) });
      const fetchSpy = vi.mocked(fetchImpl);
      expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl)), JSON.stringify(over)).toEqual({
        ok: false,
        error: "needs_reconnect",
      });
      expect(fetchSpy).toHaveBeenCalledTimes(0);
      expect(calls).toHaveLength(0);
      expect(store.rows[0]).toMatchObject({ status: over.status, lastErrorCode: over.lastErrorCode ?? null });
    }
  });

  it("needs_reconnect 줄은 캐시가 남아 있어도 쓰지 않는다", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const { fetchImpl } = beds24Mock({ token: okJson({ token: ACCESS_2, expiresIn: 3600 }) });
    expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toMatchObject({ ok: true });
    store.rows[0].status = "needs_reconnect";
    expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: false, error: "needs_reconnect" });
  });

  it("다른 이유의 error 줄(일시 오류)은 다시 시도한다", async () => {
    const row = reservationsRow({ status: "error", lastErrorCode: "http_502" });
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const { fetchImpl } = beds24Mock({ token: okJson({ token: ACCESS_2, expiresIn: 3600 }) });
    expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toMatchObject({ ok: true });
  });

  it("400 · 401 · 403 이어도 본문이 만료 · 무효를 분명히 말하지 않으면 refresh_rejected_unknown · 상태 그대로", async () => {
    for (const status of [400, 401, 403]) {
      clearBeds24IntegrationTokenCache();
      const row = reservationsRow();
      const store = memoryStore([row]);
      store.secrets.set(`${ORG}:reservations`, REFRESH);
      const { fetchImpl } = beds24Mock({ token: { status, body: { success: false, error: "Bad request" } } });
      expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: false, error: "unavailable" });
      expect(store.rows[0]).toMatchObject({ status: "connected", lastErrorCode: "refresh_rejected_unknown" });
      expect(store.rows[0].metadata.refresh_rejected_unknown_streak).toBe(1);
    }
  });

  it("{\"error\":\"Unknown error\",\"token\":null} → 상태 그대로 · refresh_rejected_unknown(본문은 어디에도 안 남김)", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const { fetchImpl } = beds24Mock({ token: { status: 400, body: { error: "Unknown error", token: null } } });
    expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: false, error: "unavailable" });
    expect(store.rows[0]).toMatchObject({ status: "connected", lastErrorCode: "refresh_rejected_unknown" });
    expect(JSON.stringify(store.rows[0])).not.toContain("Unknown error");
    // 원래 metadata 는 그대로 두고 연속 횟수만 더한다
    expect(store.rows[0].metadata).toMatchObject({ property_ids: ["1", "2"], refresh_rejected_unknown_streak: 1 });
  });

  it("판단 안 되는 거절 연속 3번째에 운영 경보 1번(회사 id · 코드만) · 4번째는 안 보냄 · 경보 실패해도 결과 같음", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const { fetchImpl } = beds24Mock({ token: { status: 401, body: { error: "Unknown error", token: null } } });
    const opsAlert = vi.fn(async () => {
      throw new Error("slack down");
    });
    const d = { ...deps(store, fetchImpl), opsAlert };
    for (let i = 1; i <= 4; i += 1) {
      clearBeds24IntegrationTokenCache(); // 쉬기(0-C-2b-2)를 건너뛰어 연속 횟수만 본다
      expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, d)).toEqual({ ok: false, error: "unavailable" });
      expect(store.rows[0].metadata.refresh_rejected_unknown_streak).toBe(i);
      expect(opsAlert).toHaveBeenCalledTimes(i >= 3 ? 1 : 0);
    }
    const text = String((opsAlert.mock.calls[0] as unknown[])[0]);
    expect(text).toContain(ORG);
    expect(text).toContain("refresh_rejected_unknown");
    expect(text).not.toContain("Unknown error");
    expect(text).not.toContain(row.id);
    expectNoSecrets(text);
    expect(store.rows[0]).toMatchObject({ status: "connected", lastErrorCode: "refresh_rejected_unknown" });
  });

  it("opsAlert 를 주입하지 않으면 플랫폼 기본 회사의 ops_alert(postOpsAlert)로 보낸다 · 기본 회사가 없으면 안 보냄", async () => {
    const HOME = "cccccccc-0000-4000-8000-000000000003";
    const prev = { home: process.env.PLATFORM_HOME_ORGANIZATION_ID, fallback: process.env.BEDS24_DEFAULT_ORGANIZATION_ID };
    try {
      for (const home of [HOME, undefined]) {
        postOpsAlertMock.mockClear();
        if (home) process.env.PLATFORM_HOME_ORGANIZATION_ID = home;
        else delete process.env.PLATFORM_HOME_ORGANIZATION_ID;
        delete process.env.BEDS24_DEFAULT_ORGANIZATION_ID;
        const row = reservationsRow({ metadata: { property_ids: ["1"], refresh_rejected_unknown_streak: 2 } });
        const store = memoryStore([row]);
        store.secrets.set(`${ORG}:reservations`, REFRESH);
        const { fetchImpl } = beds24Mock({ token: { status: 401, body: { error: "Unknown error", token: null } } });
        expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: false, error: "unavailable" });
        if (home) {
          expect(postOpsAlertMock).toHaveBeenCalledTimes(1);
          const [target, text] = postOpsAlertMock.mock.calls[0];
          expect(target).toBe(HOME);
          expect(text).toContain(ORG);
          expect(text).toContain("refresh_rejected_unknown");
          expect(text).not.toContain("Unknown error");
        } else {
          expect(postOpsAlertMock).not.toHaveBeenCalled();
        }
      }
    } finally {
      if (prev.home === undefined) delete process.env.PLATFORM_HOME_ORGANIZATION_ID;
      else process.env.PLATFORM_HOME_ORGANIZATION_ID = prev.home;
      if (prev.fallback === undefined) delete process.env.BEDS24_DEFAULT_ORGANIZATION_ID;
      else process.env.BEDS24_DEFAULT_ORGANIZATION_ID = prev.fallback;
    }
  });

  it("refresh 가 성공하면 연속 횟수를 0 으로 되돌린다", async () => {
    const row = reservationsRow({ lastErrorCode: "refresh_rejected_unknown", metadata: { property_ids: ["1"], refresh_rejected_unknown_streak: 2 } });
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const { fetchImpl } = beds24Mock({ token: okJson({ token: ACCESS_2, expiresIn: 3600 }) });
    expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toMatchObject({ ok: true });
    expect(store.rows[0]).toMatchObject({ status: "connected", lastErrorCode: null });
    expect(store.rows[0].metadata).toMatchObject({ property_ids: ["1"], refresh_rejected_unknown_streak: 0 });
  });

  it("진짜 무효 본문은 needs_reconnect 이고 연속 횟수와 상관없다", async () => {
    const row = reservationsRow({ metadata: { refresh_rejected_unknown_streak: 2 } });
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const opsAlert = vi.fn(async () => undefined);
    const { fetchImpl } = beds24Mock({ token: { status: 400, body: { success: false, message: "Refresh token is invalid" } } });
    expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, { ...deps(store, fetchImpl), opsAlert })).toEqual({
      ok: false,
      error: "needs_reconnect",
    });
    expect(store.rows[0]).toMatchObject({ status: "needs_reconnect", lastErrorCode: "refresh_token_invalid" });
    expect(opsAlert).not.toHaveBeenCalled();
  });

  it("경합: refresh 가 옛 토큰을 읽은 뒤 다시 연결이 끼어들고 400(무효 본문)이 와도 줄은 connected 로 남는다 → superseded", async () => {
    const row = reservationsRow({ status: "needs_reconnect", lastErrorCode: "refresh_token_invalid" });
    // refresh 는 needs_reconnect 줄을 부르지 않으므로 — 「일시 오류로 connected 인 줄」에서 시작한다.
    row.status = "connected";
    row.lastErrorCode = "http_502";
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH_2);
    const reconnectMock = beds24Mock(happy());
    const { fetchImpl, calls } = beds24Mock({
      token: { status: 401, body: { error: "Invalid refresh token" } },
      beforeToken: async () => {
        const r = await reconnectBeds24Integration(
          { organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER },
          deps(store, reconnectMock.fetchImpl),
        );
        expect(r).toMatchObject({ ok: true });
      },
    });
    const result = await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl));
    expect(result).toEqual({ ok: false, error: "superseded" });
    expectNoSecrets(result);
    expect(store.rows[0]).toMatchObject({ status: "connected", lastErrorCode: null });
    expect(store.rows[0].metadata.last_reconnected_at).toBe(new Date(NOW).toISOString());
    expect(store.secrets.get(`${ORG}:reservations`)).toBe(REFRESH);
    // refresh 는 옛 토큰으로 한 번만 불렀다
    expect(calls.filter((c) => c.path.includes("/authentication/token")).map((c) => c.headers.refreshtoken)).toEqual([REFRESH_2]);
  });

  it("경합(Vault 다시 읽기가 못 잡아도): 조건부 update 가 0줄이면 superseded · 줄 그대로", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const { fetchImpl } = beds24Mock({
      token: { status: 400, body: { error: "Token expired" } },
      // 비밀은 그대로인데 다시 연결 표시만 바뀐 경우(예: 같은 값을 다시 씀)
      beforeToken: async () => {
        store.rows[0].metadata = { ...store.rows[0].metadata, last_reconnected_at: "2026-12-02T03:00:01.000Z" };
      },
    });
    expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({
      ok: false,
      error: "superseded",
    });
    expect(store.rows[0]).toMatchObject({ status: "connected", lastErrorCode: null });
  });

  it("경합: 판단 안 되는 거절 · 일시 오류도 그 사이 다시 연결이면 superseded · 오류 코드 안 씀", async () => {
    for (const token of [{ status: 400, body: { error: "Unknown error" } }, { status: 502 }] as Route[]) {
      clearBeds24IntegrationTokenCache();
      const row = reservationsRow();
      const store = memoryStore([row]);
      store.secrets.set(`${ORG}:reservations`, REFRESH);
      const { fetchImpl } = beds24Mock({
        token,
        beforeToken: async () => {
          store.rows[0].metadata = { ...store.rows[0].metadata, last_reconnected_at: "2026-12-02T03:00:01.000Z" };
        },
      });
      expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({
        ok: false,
        error: "superseded",
      });
      expect(store.rows[0].lastErrorCode).toBeNull();
      expect(store.rows[0].metadata.refresh_rejected_unknown_streak).toBeUndefined();
    }
  });

  it("시간 제한: refresh 가 응답하지 않으면 timeout 코드만 · 상태 그대로 · 모든 호출에 signal", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const { fetchImpl, calls } = beds24Mock({ token: "hang" });
    expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, { ...deps(store, fetchImpl), timeoutMs: 20 })).toEqual({
      ok: false,
      error: "unavailable",
    });
    expect(store.rows[0]).toMatchObject({ status: "connected", lastErrorCode: "timeout" });
    expect(calls.every((c) => c.hasSignal)).toBe(true);
  });

  it("만료 문구(401 Token expired)는 needs_reconnect", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const { fetchImpl } = beds24Mock({ token: { status: 401, body: { success: false, error: "Refresh token expired" } } });
    expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({ ok: false, error: "needs_reconnect" });
    expect(store.rows[0]).toMatchObject({ status: "needs_reconnect", lastErrorCode: "refresh_token_invalid" });
  });

  it("needs_reconnect 로 바뀐 순간 onNeedsReconnect 한 번(24a integration.disconnected) · 이미 needs_reconnect 면 다시 부르지 않음 · 일시 오류는 부르지 않음", async () => {
    const row = reservationsRow({ metadata: { last_reconnected_at: "2026-12-01T00:00:00Z" } });
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const onNeedsReconnect = vi.fn();
    const dead = beds24Mock({ token: { status: 401, body: { success: false, error: "Refresh token expired" } } });
    await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, { ...deps(store, dead.fetchImpl), onNeedsReconnect });
    expect(onNeedsReconnect).toHaveBeenCalledTimes(1);
    expect(onNeedsReconnect).toHaveBeenCalledWith({ organizationId: ORG, integrationId: row.id, purpose: "reservations", generation: "2026-12-01T00:00:00Z" });
    expectNoSecrets(onNeedsReconnect.mock.calls);
    await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, { ...deps(store, dead.fetchImpl), onNeedsReconnect });
    expect(onNeedsReconnect).toHaveBeenCalledTimes(1);

    const healthy = reservationsRow();
    const store2 = memoryStore([healthy]);
    store2.secrets.set(`${ORG}:reservations`, REFRESH);
    const flaky = beds24Mock({ token: { status: 503, body: {} } });
    const onFlaky = vi.fn();
    await refreshBeds24Integration({ organizationId: ORG, integrationId: healthy.id }, { ...deps(store2, flaky.fetchImpl), onNeedsReconnect: onFlaky });
    expect(onFlaky).not.toHaveBeenCalled();
  });

  it("응답에 새 refreshToken 이 오면 Vault 에 저장(시스템 → actor null) · 같으면 안 씀", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const { fetchImpl } = beds24Mock({ token: okJson({ token: ACCESS_2, expiresIn: 3600, refreshToken: REFRESH_2 }) });
    const result = await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl));
    expect(result).toMatchObject({ ok: true, accessToken: ACCESS_2 });
    expect(JSON.stringify(result)).not.toContain(REFRESH_2);
    expect(store.secrets.get(`${ORG}:reservations`)).toBe(REFRESH_2);
    expect(store.secretActors.get(`${ORG}:reservations`)).toBeNull();
    expect(store.rows[0].lastErrorCode).toBeNull();

    clearBeds24IntegrationTokenCache();
    const same = memoryStore([reservationsRow()]);
    same.secrets.set(`${ORG}:reservations`, REFRESH);
    const writeSpy = vi.spyOn(same, "writeRefreshToken");
    const m2 = beds24Mock({ token: okJson({ token: ACCESS_2, expiresIn: 3600, refreshToken: REFRESH }) });
    await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(same, m2.fetchImpl));
    expect(writeSpy).not.toHaveBeenCalled();
  });

  it("새 refreshToken 저장이 실패하면 토큰은 돌려주되 오류 코드를 남긴다", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    store.failSecretWrite = true;
    const { fetchImpl } = beds24Mock({ token: okJson({ token: ACCESS_2, expiresIn: 3600, refreshToken: REFRESH_2 }) });
    expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toMatchObject({ ok: true });
    expect(store.rows[0]).toMatchObject({ status: "connected", lastErrorCode: "refresh_token_rotate_failed" });
  });

  it("크레딧 헤더는 새 이름 · 옛 이름 둘 다 읽는다", async () => {
    const headerSets: Record<string, string>[] = [
      { "x-request-cost": "2", "x-five-min-limit-remaining": "88", "x-five-min-limit-resets-in": "120" },
      { "X-RequestCost": "2", "X-FiveMinCreditLimit-Remaining": "88", "X-FiveMinCreditLimit-ResetsIn": "120" },
    ];
    for (const headers of headerSets) {
      clearBeds24IntegrationTokenCache();
      const row = reservationsRow();
      const store = memoryStore([row]);
      store.secrets.set(`${ORG}:reservations`, REFRESH);
      const { fetchImpl } = beds24Mock({ token: okJson({ token: ACCESS_2, expiresIn: 3600 }, headers) });
      const result = await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl));
      expect(result).toMatchObject({ ok: true, credits: { requestCost: 2, remaining: 88, resetsIn: 120 } });
    }
  });
});

describe("어댑터 모양", () => {
  it("Beds24 어댑터: connect · refresh 만, sync · write 는 0-C-2 자리(부르면 던짐)", async () => {
    const { fetchImpl, calls } = beds24Mock({});
    const adapter = getBeds24IntegrationAdapter(deps(memoryStore(), fetchImpl));
    expect(adapter.provider).toBe("beds24");
    expect(typeof adapter.connect).toBe("function");
    expect(typeof adapter.refresh).toBe("function");
    await expect(adapter.sync({ organizationId: ORG, integrationId: "x" })).rejects.toBeInstanceOf(IntegrationNotImplementedError);
    await expect(adapter.write({ organizationId: ORG, integrationId: "x" }, {})).rejects.toBeInstanceOf(IntegrationNotImplementedError);
    expect(calls).toHaveLength(0);
  });
});

describe("규칙", () => {
  it("refresh 거절 본문 판정: JSON 의 error · message · error_description 만, token 과 붙은 expired · invalid · revoked 만", () => {
    const dead = [
      JSON.stringify({ success: false, error: "Invalid refresh token" }),
      JSON.stringify({ message: "Refresh token expired" }),
      JSON.stringify({ error_description: "The token has been revoked" }),
      JSON.stringify({ error: "token invalid" }),
    ];
    for (const text of dead) expect(isBeds24RefreshTokenDeadResponse(text), text).toBe(true);
    const unsure = [
      '{"error":"Unknown error","token":null}',
      "Credit limit exceeded for this token, invalid until reset",
      "Too many requests: token bucket unknown",
      JSON.stringify({ error: "Credit limit exceeded for this token, invalid until reset" }),
      JSON.stringify({ message: "Too many requests: token bucket unknown" }),
      JSON.stringify({ error: "Unknown token" }),
      JSON.stringify({ error: "Bad request" }),
      JSON.stringify({ detail: "Invalid refresh token" }), // 모르는 칸은 보지 않는다
      "Invalid refresh token", // JSON 이 아니면 판단하지 않는다
      "",
      "null",
      "[]",
    ];
    for (const text of unsure) expect(isBeds24RefreshTokenDeadResponse(text), text).toBe(false);
  });

  it("비밀 이름 3개", () => {
    expect(BEDS24_SECRET_PURPOSES).toEqual({
      reservations: "beds24.reservations.refresh_token",
      guest_messages: "beds24.guest_messages.refresh_token",
      webhook: "beds24.webhook_secret",
    });
  });

  it("all: 은 read · write 를 모두 채운다 · write 는 read 를 채우지 않는다", () => {
    expect(findMissingBeds24Scopes("guest_messages", GM_SCOPES)).toEqual([]);
    expect(findMissingBeds24Scopes("guest_messages", ["write:bookings", "read:bookings-personal", "read:properties"])).toEqual(["read:bookings"]);
    expect(findMissingBeds24Scopes("guest_messages", ["read:bookings", "read:bookings-personal", "read:properties"])).toEqual(["write:bookings"]);
    expect(findMissingBeds24Scopes("reservations", ALL_RES_SCOPES)).toEqual([]);
  });

  it("모르는 범위 모양은 아무것도 채우지 않는다 → missing_scopes(닫힌 쪽)", () => {
    for (const weird of [["*"], ["all"], ["read:*"], ["all:*"], ["bookings"], ["READ BOOKINGS"], ["admin"], [""], ["all:"]]) {
      expect(findMissingBeds24Scopes("guest_messages", weird), JSON.stringify(weird)).toEqual([
        "read:bookings",
        "write:bookings",
        "read:bookings-personal",
        "read:properties",
      ]);
    }
  });

  it("모르는 범위 모양이면 connect 도 missing_scopes · 저장 안 함", async () => {
    const store = memoryStore();
    const { fetchImpl } = beds24Mock(happy({}, ["*", "all", 7 as unknown as string]));
    const result = await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER }, deps(store, fetchImpl));
    expect(result).toMatchObject({ ok: false, error: "missing_scopes" });
    expect(store.rows).toHaveLength(0);
  });

  it("크레딧 기록 열쇠: 연결 id → integration:<id>('main' 고르기는 0-C-2b-2 ⑪ 에서 credit-usage-read 의 회사 범위로 옮김)", () => {
    const id = "c0ffee00-0000-4000-8000-000000000001";
    expect(beds24IntegrationCredentialKey(id)).toBe(`integration:${id}`);
  });

  it("손님 메시지 연결 더하기 막음 스위치: '1' 일 때만 열림(기본 막힘)", () => {
    expect(isBeds24GuestMessagesConnectEnabled(undefined)).toBe(false);
    expect(isBeds24GuestMessagesConnectEnabled("")).toBe(false);
    expect(isBeds24GuestMessagesConnectEnabled("0")).toBe(false);
    expect(isBeds24GuestMessagesConnectEnabled("true")).toBe(false);
    expect(isBeds24GuestMessagesConnectEnabled(" 1 ")).toBe(true);
  });
});

describe("손님 메시지 대체 판정(아직 연결 안 함)", () => {
  const gm = { id: "g", organizationId: ORG, status: "connected" as const };
  const res = { id: "r", organizationId: ORG, status: "connected" as const };
  const ref = (id: string, status: "connected" | "needs_reconnect" | "error" | "disconnected") => ({ id, organizationId: ORG, status });
  it("전용 연결이 살아 있으면 그것", () => {
    expect(decideGuestMessagesConnection({ organizationId: ORG, guestMessages: gm, reservations: res, fallbackToPrimary: false })).toEqual({ use: "guest_messages", integrationId: "g" });
  });
  it("전용 연결이 고장 · 대체 꺼짐 → 멈춤", () => {
    for (const status of ["needs_reconnect", "error"] as const) {
      expect(decideGuestMessagesConnection({ organizationId: ORG, guestMessages: ref("g", status), reservations: res, fallbackToPrimary: false })).toEqual({
        use: "none",
        reason: "guest_messages_broken",
      });
    }
  });
  it("전용 연결이 고장 · 대체 켜짐 → 대표(예약용)", () => {
    expect(decideGuestMessagesConnection({ organizationId: ORG, guestMessages: ref("g", "needs_reconnect"), reservations: res, fallbackToPrimary: true })).toEqual({
      use: "primary",
      integrationId: "r",
    });
  });
  it("전용 연결 없음: 대체 꺼짐 → 멈춤 · 켜짐 → 대표", () => {
    expect(decideGuestMessagesConnection({ organizationId: ORG, guestMessages: null, reservations: res, fallbackToPrimary: false })).toEqual({ use: "none", reason: "no_guest_messages_connection" });
    expect(decideGuestMessagesConnection({ organizationId: ORG, guestMessages: null, reservations: res, fallbackToPrimary: true })).toEqual({ use: "primary", integrationId: "r" });
  });
  it("대체 켜짐이어도 대표 연결이 고장이면 멈춤", () => {
    expect(
      decideGuestMessagesConnection({ organizationId: ORG, guestMessages: ref("g", "error"), reservations: ref("r", "needs_reconnect"), fallbackToPrimary: true }),
    ).toEqual({ use: "none", reason: "primary_unavailable" });
    expect(decideGuestMessagesConnection({ organizationId: ORG, guestMessages: null, reservations: null, fallbackToPrimary: true })).toEqual({ use: "none", reason: "primary_unavailable" });
  });
  it("끊긴 전용 줄은 없는 것으로 본다", () => {
    expect(decideGuestMessagesConnection({ organizationId: ORG, guestMessages: ref("g", "disconnected"), reservations: res, fallbackToPrimary: false })).toEqual({
      use: "none",
      reason: "no_guest_messages_connection",
    });
  });
  it("회사가 다른 줄은 절대 고르지 않는다 → none(organization_mismatch)", () => {
    const foreignGm = { id: "g", organizationId: OTHER_ORG, status: "connected" as const };
    const foreignRes = { id: "r", organizationId: OTHER_ORG, status: "connected" as const };
    const mismatch = { use: "none", reason: "organization_mismatch" };
    expect(decideGuestMessagesConnection({ organizationId: ORG, guestMessages: foreignGm, reservations: res, fallbackToPrimary: true })).toEqual(mismatch);
    expect(decideGuestMessagesConnection({ organizationId: ORG, guestMessages: gm, reservations: foreignRes, fallbackToPrimary: false })).toEqual(mismatch);
    expect(decideGuestMessagesConnection({ organizationId: ORG, guestMessages: null, reservations: foreignRes, fallbackToPrimary: true })).toEqual(mismatch);
    expect(decideGuestMessagesConnection({ organizationId: "", guestMessages: gm, reservations: res, fallbackToPrimary: true })).toEqual(mismatch);
  });
});

describe("adoptEnvBeds24Connection — env refresh 토큰을 회사 연결로(0-C-2b-1 앱 쪽 1회)", () => {
  const tokenOk = okJson({ token: ACCESS, expiresIn: 86400 });

  it("새 줄 — imported_from_env 표시 · 비밀은 Vault 로만 · env 토큰은 취소하지 않음", async () => {
    const store = memoryStore();
    const { fetchImpl, calls } = beds24Mock(happy({ token: tokenOk }));
    const result = await adoptEnvBeds24Connection({ organizationId: ORG, refreshToken: REFRESH }, deps(store, fetchImpl));
    expect(result).toMatchObject({ ok: true, created: true });
    expectNoSecrets(result);
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({ organizationId: ORG, purpose: "reservations", status: "connected", externalAccountId: "4242" });
    expect(store.rows[0].metadata.imported_from_env).toBe(true);
    expectNoSecrets(store.rows[0]);
    expect(store.secrets.get(`${ORG}:reservations`)).toBe(REFRESH);
    expect(calls.find((c) => c.path.includes("/authentication/token"))!.headers.refreshtoken).toBe(REFRESH);
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("다시 불러도 같은 줄 — Beds24 를 부르지 않음", async () => {
    const store = memoryStore();
    const first = beds24Mock(happy({ token: tokenOk }));
    const a = await adoptEnvBeds24Connection({ organizationId: ORG, refreshToken: REFRESH }, deps(store, first.fetchImpl));
    const second = beds24Mock(happy({ token: tokenOk }));
    const b = await adoptEnvBeds24Connection({ organizationId: ORG, refreshToken: REFRESH }, deps(store, second.fetchImpl));
    expect(b).toEqual({ ok: true, created: false, integrationId: a.ok ? a.integrationId : "" });
    expect(second.calls).toHaveLength(0);
    expect(store.rows).toHaveLength(1);
  });

  it("초대 코드로 이미 연결된 회사 — already_connected, 손대지 않음", async () => {
    const store = memoryStore();
    await connectBeds24Integration({ organizationId: ORG, purpose: "reservations", code: CODE, actorUserId: USER }, deps(store, beds24Mock(happy()).fetchImpl));
    const { fetchImpl, calls } = beds24Mock(happy({ token: tokenOk }));
    const result = await adoptEnvBeds24Connection({ organizationId: ORG, refreshToken: REFRESH_3 }, deps(store, fetchImpl));
    expect(result).toEqual({ ok: false, error: "already_connected" });
    expect(calls).toHaveLength(0);
  });

  it("토큰 거절 · 다른 회사 계정 · 비밀 저장 실패 — 줄 없음 · env 토큰 취소 안 함", async () => {
    const rejected = memoryStore();
    const r1 = beds24Mock(happy({ token: { status: 401, body: { error: "token expired" } } }));
    expect(await adoptEnvBeds24Connection({ organizationId: ORG, refreshToken: REFRESH }, deps(rejected, r1.fetchImpl))).toEqual({ ok: false, error: "unavailable" });
    expect(rejected.rows).toHaveLength(0);

    const other = memoryStore();
    other.otherOrgAccounts.add("4242");
    const r2 = beds24Mock(happy({ token: tokenOk }));
    expect(await adoptEnvBeds24Connection({ organizationId: ORG, refreshToken: REFRESH }, deps(other, r2.fetchImpl))).toEqual({ ok: false, error: "other_org" });
    expect(other.rows).toHaveLength(0);

    const vaultDown = memoryStore();
    vaultDown.failSecretWrite = true;
    const r3 = beds24Mock(happy({ token: tokenOk }));
    expect(await adoptEnvBeds24Connection({ organizationId: ORG, refreshToken: REFRESH }, deps(vaultDown, r3.fetchImpl))).toEqual({ ok: false, error: "unavailable" });
    expect(vaultDown.rows).toHaveLength(0);

    for (const c of [...r1.calls, ...r2.calls, ...r3.calls]) expect(c.method).not.toBe("DELETE");
  });

  it("표시 줄이 있는데 Vault 비밀이 없음 → 같은 계정 확인 뒤 env 토큰으로 다시 씀 · ok", async () => {
    const row = reservationsRow({ metadata: { property_ids: ["1", "2"], imported_from_env: true } });
    const store = memoryStore([row]);
    const { fetchImpl, calls } = beds24Mock(happy({ token: tokenOk }));
    const result = await adoptEnvBeds24Connection({ organizationId: ORG, refreshToken: REFRESH }, deps(store, fetchImpl));
    expect(result).toEqual({ ok: true, created: false, integrationId: row.id });
    expect(store.secrets.get(`${ORG}:reservations`)).toBe(REFRESH);
    expect(store.rows).toHaveLength(1);
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("표시 줄 + 비밀 없음 + env 토큰이 다른 계정 → account_mismatch · 비밀 안 씀 · ok 아님", async () => {
    const row = reservationsRow({ externalAccountId: "9999", metadata: { imported_from_env: true } });
    const store = memoryStore([row]);
    const { fetchImpl, calls } = beds24Mock(happy({ token: tokenOk }));
    const result = await adoptEnvBeds24Connection({ organizationId: ORG, refreshToken: REFRESH }, deps(store, fetchImpl));
    expect(result).toEqual({ ok: false, error: "account_mismatch" });
    expect(store.secrets.has(`${ORG}:reservations`)).toBe(false);
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("표시 줄 + 비밀 읽기 실패 / 다시 쓰기 실패 → unavailable(ok:true 를 돌려주지 않음)", async () => {
    const row = reservationsRow({ metadata: { imported_from_env: true } });
    const readDown = memoryStore([row]);
    readDown.failSecretRead = true;
    expect(
      await adoptEnvBeds24Connection({ organizationId: ORG, refreshToken: REFRESH }, deps(readDown, beds24Mock(happy({ token: tokenOk })).fetchImpl)),
    ).toEqual({ ok: false, error: "unavailable" });

    const writeDown = memoryStore([reservationsRow({ metadata: { imported_from_env: true } })]);
    writeDown.failSecretWrite = true;
    expect(
      await adoptEnvBeds24Connection({ organizationId: ORG, refreshToken: REFRESH }, deps(writeDown, beds24Mock(happy({ token: tokenOk })).fetchImpl)),
    ).toEqual({ ok: false, error: "unavailable" });
    expect(writeDown.rows).toHaveLength(1);
  });
});

describe("env 토큰은 다시 연결 · 끊기에서 Beds24 에서 지우지 않는다(0-C-2b-1)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("다시 연결: 옛 토큰이 env refresh 토큰과 같으면 DELETE 안 함", async () => {
    vi.stubEnv("BEDS24_API_REFRESH_TOKEN", REFRESH_2);
    const row = reservationsRow({ status: "needs_reconnect" });
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH_2);
    const { fetchImpl, calls } = beds24Mock(happy());
    const result = await reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, fetchImpl));
    expect(result).toMatchObject({ ok: true });
    expect(calls.filter((c) => c.method === "DELETE")).toHaveLength(0);
  });

  it("다시 연결: imported_from_env 줄이어도 표시만 이어 가고, 옛 토큰이 env 토큰과 다르면 보통처럼 DELETE", async () => {
    const row = reservationsRow({ status: "needs_reconnect", metadata: { property_ids: ["1", "2"], imported_from_env: true } });
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH_2);
    const { fetchImpl, calls } = beds24Mock(happy());
    const result = await reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, fetchImpl));
    expect(result).toMatchObject({ ok: true });
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.headers.refreshtoken)).toEqual([REFRESH_2]);
    expect(store.rows[0].metadata.imported_from_env).toBe(true);
  });

  it("다시 연결: 보통 줄은 표시가 생기지 않는다", async () => {
    const row = reservationsRow({ status: "needs_reconnect" });
    const store = memoryStore([row]);
    const { fetchImpl } = beds24Mock(happy());
    await reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, fetchImpl));
    expect(store.rows[0].metadata.imported_from_env).toBeUndefined();
  });

  it("끊기: 비밀이 env refresh 토큰과 같으면 DELETE 안 함 · 비밀 · 상태는 정리", async () => {
    vi.stubEnv("BEDS24_API_REFRESH_TOKEN", REFRESH);
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const { fetchImpl, calls } = beds24Mock(happy());
    const result = await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl));
    expect(result).toEqual({ ok: true, revoked: false });
    expect(calls.filter((c) => c.method === "DELETE")).toHaveLength(0);
    expect(store.secrets.has(`${ORG}:reservations`)).toBe(false);
    expect(store.rows[0].status).toBe("disconnected");
  });

  it("옮긴 줄을 새 토큰으로 다시 연결한 뒤 끊기 → 새 토큰은 DELETE(env 토큰만 지킴)", async () => {
    vi.stubEnv("BEDS24_API_REFRESH_TOKEN", REFRESH_2);
    const row = reservationsRow({ status: "needs_reconnect", metadata: { property_ids: ["1", "2"], imported_from_env: true } });
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH_2);
    const reconnect = beds24Mock(happy());
    expect(
      await reconnectBeds24Integration({ organizationId: ORG, integrationId: row.id, code: CODE, actorUserId: USER }, deps(store, reconnect.fetchImpl)),
    ).toMatchObject({ ok: true });
    // 옛 토큰 = env 토큰 → 지키고, 표시는 이어 간다
    expect(reconnect.calls.filter((c) => c.method === "DELETE")).toHaveLength(0);
    expect(store.rows[0].metadata.imported_from_env).toBe(true);
    expect(store.secrets.get(`${ORG}:reservations`)).toBe(REFRESH);

    const disconnect = beds24Mock(happy());
    const result = await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, disconnect.fetchImpl));
    expect(result).toEqual({ ok: true, revoked: true });
    expect(disconnect.calls.filter((c) => c.method === "DELETE").map((c) => c.headers.refreshtoken)).toEqual([REFRESH]);
  });

  it("끊기: imported_from_env 줄이어도 env 토큰이 없으면 보통처럼 DELETE", async () => {
    vi.stubEnv("BEDS24_API_REFRESH_TOKEN", "");
    const row = reservationsRow({ metadata: { imported_from_env: true } });
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const { fetchImpl, calls } = beds24Mock(happy());
    const result = await disconnectBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl));
    expect(result).toEqual({ ok: true, revoked: true });
    expect(calls.filter((c) => c.method === "DELETE").map((c) => c.headers.refreshtoken)).toEqual([REFRESH]);
  });
});

describe("0-C-2b-2 ① refresh 한 번만(single-flight) · 연결별 쉬기(backoff)", () => {
  const OTHER_ID = "c0ffee00-0000-4000-8000-000000000002";

  /** 토큰 요청을 refreshToken 헤더로 나눠 답한다. hold 가 있으면 그 약속이 풀릴 때까지 기다린다. */
  function tokenFetch(answers: Record<string, () => Route>, hold?: Promise<void>) {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const refreshToken = new Headers(init?.headers).get("refreshToken") ?? "";
      calls.push(refreshToken);
      if (hold) await hold;
      const route = answers[refreshToken]?.();
      if (!route || route === "hang") throw new Error("unexpected");
      if (route === "throw") throw new TypeError("fetch failed");
      return new Response(route.body === undefined ? null : JSON.stringify(route.body), { status: route.status });
    }) as unknown as typeof fetch;
    return { fetchImpl, calls };
  }

  it("같은 연결을 동시에 여러 번 불러도 Beds24 토큰 요청은 한 번 · 모두 같은 결과", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    let release!: () => void;
    const hold = new Promise<void>((resolve) => (release = resolve));
    const { fetchImpl, calls } = tokenFetch({ [REFRESH]: () => okJson({ token: ACCESS_2, expiresIn: 3600 }) }, hold);
    const d = deps(store, fetchImpl);
    const pending = [1, 2, 3].map(() => refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, d));
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();
    const results = await Promise.all(pending);
    expect(calls).toHaveLength(1);
    for (const result of results) expect(result).toMatchObject({ ok: true, accessToken: ACCESS_2 });
  });

  it("다른 회사가 같은 연결 id 로 불러도 함께 쓰지 않는다(not_found)", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    let release!: () => void;
    const hold = new Promise<void>((resolve) => (release = resolve));
    const { fetchImpl } = tokenFetch({ [REFRESH]: () => okJson({ token: ACCESS_2, expiresIn: 3600 }) }, hold);
    const d = deps(store, fetchImpl);
    const mine = refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, d);
    const theirs = refreshBeds24Integration({ organizationId: OTHER_ORG, integrationId: row.id }, d);
    release();
    expect(await theirs).toEqual({ ok: false, error: "not_found" });
    expect(await mine).toMatchObject({ ok: true });
  });

  it("일시 오류 뒤엔 그 연결만 잠시 쉰다(30초 · 두 번째 60초) — 다른 연결은 그대로 · 쉬는 동안 Beds24 안 부름", async () => {
    const row = reservationsRow();
    const other = reservationsRow({ id: OTHER_ID, organizationId: OTHER_ORG });
    const store = memoryStore([row, other]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    store.secrets.set(`${OTHER_ORG}:reservations`, REFRESH_2);
    let mineRoute: Route = { status: 502 };
    const { fetchImpl, calls } = tokenFetch({
      [REFRESH]: () => mineRoute,
      [REFRESH_2]: () => okJson({ token: ACCESS, expiresIn: 3600 }),
    });
    let now = NOW;
    const d = { store, fetchImpl, now: () => now, baseUrl: "https://api.beds24.com/v2/" };
    const mine = () => refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, d);

    expect(await mine()).toEqual({ ok: false, error: "unavailable" });
    expect(calls).toHaveLength(1);
    now = NOW + 10_000;
    expect(await mine()).toEqual({ ok: false, error: "unavailable" });
    expect(calls).toHaveLength(1); // 쉬는 중 — 안 부름
    // 다른 연결은 막히지 않는다
    expect(await refreshBeds24Integration({ organizationId: OTHER_ORG, integrationId: OTHER_ID }, d)).toMatchObject({ ok: true, accessToken: ACCESS });
    expect(calls).toEqual([REFRESH, REFRESH_2]);

    now = NOW + 31_000;
    expect(await mine()).toEqual({ ok: false, error: "unavailable" });
    expect(calls.filter((c) => c === REFRESH)).toHaveLength(2);
    now = NOW + 31_000 + 59_000;
    await mine();
    expect(calls.filter((c) => c === REFRESH)).toHaveLength(2); // 두 번째는 60초
    now = NOW + 31_000 + 61_000;
    mineRoute = okJson({ token: ACCESS_2, expiresIn: 3600 });
    expect(await mine()).toMatchObject({ ok: true, accessToken: ACCESS_2 });
    // 성공하면 쉬기가 풀린다 — 다음 실패는 다시 30초부터
    expect(store.rows[0]).toMatchObject({ status: "connected", lastErrorCode: null });
  });

  it("쉬는 중이어도 다시 연결(캐시 비우기)하면 바로 다시 부른다", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    let route: Route = "throw";
    const { fetchImpl, calls } = tokenFetch({ [REFRESH]: () => route });
    const d = deps(store, fetchImpl);
    expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, d)).toEqual({ ok: false, error: "unavailable" });
    clearBeds24IntegrationTokenCache(row.id);
    route = okJson({ token: ACCESS_2, expiresIn: 3600 });
    expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, d)).toMatchObject({ ok: true });
    expect(calls).toHaveLength(2);
  });

  it("다른 프로세스가 다시 연결해 줄 표시(last_reconnected_at)가 바뀌면 이 프로세스의 쉬기 · 토큰 캐시를 버린다(마지막 수정 작은 6)", async () => {
    const row = reservationsRow({ metadata: { last_reconnected_at: "2026-12-01T00:00:00.000Z" } });
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    let route: Route = "throw";
    const { fetchImpl, calls } = tokenFetch({ [REFRESH]: () => route, [REFRESH_2]: () => okJson({ token: ACCESS_2, expiresIn: 3600 }) });
    const d = deps(store, fetchImpl);
    const refresh = () => refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, d);
    expect(await refresh()).toEqual({ ok: false, error: "unavailable" });
    expect(await refresh()).toEqual({ ok: false, error: "unavailable" });
    expect(calls).toHaveLength(1); // 쉬는 중
    // 다른 프로세스에서 다시 연결 — 새 refresh token · 표시 변경(이 프로세스의 캐시 비우기는 불리지 않음)
    store.secrets.set(`${ORG}:reservations`, REFRESH_2);
    store.rows[0].metadata = { last_reconnected_at: "2026-12-03T00:00:00.000Z" };
    expect(await refresh()).toMatchObject({ ok: true, accessToken: ACCESS_2 });
    expect(calls).toEqual([REFRESH, REFRESH_2]);
    // 토큰 캐시도 표시에 묶인다 — 다시 바뀌면 캐시를 쓰지 않고 새로 받는다
    expect(await refresh()).toMatchObject({ ok: true });
    expect(calls).toHaveLength(2);
    store.rows[0].metadata = { last_reconnected_at: "2026-12-04T00:00:00.000Z" };
    route = okJson({ token: ACCESS, expiresIn: 3600 });
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    expect(await refresh()).toMatchObject({ ok: true, accessToken: ACCESS });
    expect(calls).toHaveLength(3);
  });

  it("needs_reconnect 로 바뀐 실패는 쉬기를 쓰지 않는다(줄 상태가 막음)", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const { fetchImpl, calls } = tokenFetch({ [REFRESH]: () => ({ status: 401, body: { error: "Token expired" } }) });
    const d = deps(store, fetchImpl);
    expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, d)).toEqual({ ok: false, error: "needs_reconnect" });
    expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, d)).toEqual({ ok: false, error: "needs_reconnect" });
    expect(calls).toHaveLength(1);
  });

  describe("수정 F — 프로세스 사이 refresh 겹침(DB 잠금 beds24_refresh:<연결 id>)", () => {
    const DEAD = () => ({ status: 401, body: { error: "Token expired" } });

    it("잡고 · 끝나면 푼다", async () => {
      const row = reservationsRow();
      const store = memoryStore([row]);
      store.secrets.set(`${ORG}:reservations`, REFRESH);
      const { fetchImpl } = tokenFetch({ [REFRESH]: () => okJson({ token: ACCESS_2, expiresIn: 3600 }) });
      expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toMatchObject({ ok: true });
      expect(store.ops.filter((o) => o.endsWith("RefreshLock"))).toEqual(["tryRefreshLock", "releaseRefreshLock"]);
      expect(store.refreshLocks.size).toBe(0);
    });

    it("진 쪽은 잠시 기다린 뒤 Vault 를 다시 읽는다 — 이긴 쪽이 회전한 새 토큰으로 돌고, 건강한 연결을 needs_reconnect 로 만들지 않는다", async () => {
      const row = reservationsRow();
      const store = memoryStore([row]);
      store.secrets.set(`${ORG}:reservations`, REFRESH);
      store.refreshLocks.set(row.id, "other-process");
      const sleeps: number[] = [];
      const sleep = async (ms: number) => {
        sleeps.push(ms);
        // 이긴 프로세스가 회전을 마쳤다 — 새 refresh token 을 쓰고 잠금을 풀었다.
        store.secrets.set(`${ORG}:reservations`, REFRESH_2);
        store.refreshLocks.delete(row.id);
      };
      const { fetchImpl, calls } = tokenFetch({ [REFRESH]: DEAD, [REFRESH_2]: () => okJson({ token: ACCESS_2, expiresIn: 3600 }) });
      const result = await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, { ...deps(store, fetchImpl), sleep });
      expect(result).toMatchObject({ ok: true, accessToken: ACCESS_2 });
      expect(sleeps.length).toBeGreaterThan(0);
      expect(calls).toEqual([REFRESH_2]);
      expect(store.rows[0]).toMatchObject({ status: "connected", lastErrorCode: null });
    });

    it("기다려도 잠금이 안 풀리면 Beds24 를 부르지 않고 unavailable — 상태 · 오류 코드 그대로 · 쉬기도 켜지 않음", async () => {
      const row = reservationsRow();
      const store = memoryStore([row]);
      store.secrets.set(`${ORG}:reservations`, REFRESH);
      store.refreshLocks.set(row.id, "other-process");
      const { fetchImpl, calls } = tokenFetch({ [REFRESH]: () => okJson({ token: ACCESS_2, expiresIn: 3600 }) });
      const d = { ...deps(store, fetchImpl), sleep: async () => {} };
      expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, d)).toEqual({ ok: false, error: "unavailable" });
      expect(calls).toHaveLength(0);
      expect(store.rows[0]).toMatchObject({ status: "connected", lastErrorCode: null });
      store.refreshLocks.clear();
      expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, d)).toMatchObject({ ok: true });
    });

    it("연결이 429 로 쉬는 동안(우리 쪽 쉬기 응답)은 http_429 를 기록하지 않고 쉬기(backoff)도 켜지 않는다(수정 작은 4)", async () => {
      const row = reservationsRow();
      const store = memoryStore([row]);
      store.secrets.set(`${ORG}:reservations`, REFRESH);
      // 실제처럼 그 연결 범위 안에서 refresh 한다(쉬기는 연결 범위로 걸린다).
      const scoped = <T,>(fn: () => Promise<T>) =>
        withBeds24Credential(
          { organizationId: ORG, integrationId: row.id, baseUrl: "https://api.beds24.com/v2", resolveToken: async () => ({ ok: true as const, token: "x" }) },
          fn,
        );
      const { fetchImpl: limited } = tokenFetch({ [REFRESH]: () => ({ status: 429, body: {} }) });
      try {
        await scoped(() => refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, limited)));
        store.rows[0].lastErrorCode = null;
        clearBeds24IntegrationTokenCache();
        const { fetchImpl, calls } = tokenFetch({ [REFRESH]: () => okJson({ token: ACCESS_2, expiresIn: 3600 }) });
        expect(await scoped(() => refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl)))).toEqual({
          ok: false,
          error: "unavailable",
        });
        expect(calls).toHaveLength(0);
        expect(store.rows[0].lastErrorCode).toBeNull();
        clearBeds24ConnectionPause(row.id);
        expect(
          await scoped(() => refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))),
        ).toMatchObject({ ok: true });
      } finally {
        clearBeds24ConnectionPause();
      }
    });

    it("진 쪽 기다림은 늘려 가며 모두 12초 안팎 — 이긴 쪽 Beds24 호출 제한(10초)을 덮는다 · 기다릴 때마다 캐시를 다시 본다(마지막 수정 작은 5)", async () => {
      const row = reservationsRow();
      const store = memoryStore([row]);
      store.secrets.set(`${ORG}:reservations`, REFRESH);
      store.refreshLocks.set(row.id, "other-process");
      const sleeps: number[] = [];
      const { fetchImpl, calls } = tokenFetch({ [REFRESH]: () => okJson({ token: ACCESS_2, expiresIn: 3600 }) });
      const d = { ...deps(store, fetchImpl), sleep: async (ms: number) => void sleeps.push(ms) };
      expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, d)).toEqual({ ok: false, error: "unavailable" });
      expect(calls).toHaveLength(0);
      for (let i = 1; i < sleeps.length; i += 1) expect(sleeps[i]).toBeGreaterThan(sleeps[i - 1]);
      const total = sleeps.reduce((a, b) => a + b, 0);
      expect(total).toBeGreaterThan(BEDS24_INTEGRATION_TIMEOUT_MS);
      expect(total).toBeLessThanOrEqual(12_500);
    });

    it("잠금 확인이 DB 오류면 부르지 않고 unavailable(기록 없음)", async () => {
      const row = reservationsRow();
      const store = memoryStore([row]);
      store.secrets.set(`${ORG}:reservations`, REFRESH);
      store.failRefreshLock = true;
      const { fetchImpl, calls } = tokenFetch({ [REFRESH]: () => okJson({ token: ACCESS_2, expiresIn: 3600 }) });
      expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toEqual({
        ok: false,
        error: "unavailable",
      });
      expect(calls).toHaveLength(0);
      expect(store.rows[0]).toMatchObject({ status: "connected", lastErrorCode: null });
    });
  });
});

describe("0-C-2b-2 ⑦ 동기화 때 숙소 다시 보기 — 토큰이 더는 못 보는 숙소는 건너뛰고 기록", () => {
  const ref = { organizationId: ORG, integrationId: "c0ffee00-0000-4000-8000-000000000001" };

  function setup(properties: Route | Route[], metadata = { property_ids: ["1", "2"], visible_property_count: 2 }) {
    const row = reservationsRow({ metadata });
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const mock = beds24Mock({ token: okJson({ token: ACCESS_2, expiresIn: 3600 }), properties });
    return { row, store, mock };
  }

  it("연결 때 본 숙소 중 지금 안 보이는 것을 missing 으로 · 보이는 것만 allowed · metadata 에 기록", async () => {
    const { row, store, mock } = setup(okJson({ success: true, data: [property(1), property(3)], pages: { nextPageExists: false } }));
    const result = await recheckBeds24IntegrationProperties(ref, deps(store, mock.fetchImpl));
    expect(result).toEqual({ ok: true, allowedPropertyIds: ["1", "3"], missingPropertyIds: ["2"] });
    expect(row.metadata.missing_property_ids).toEqual(["2"]);
    expect(row.metadata.property_ids_checked_at).toBe(new Date(NOW).toISOString());
    // 연결 때 본 목록(property_ids)은 바꾸지 않는다 — 다시 보이면 missing 에서 빠진다.
    expect(row.metadata.property_ids).toEqual(["1", "2"]);
    expectNoSecrets(result);
  });

  it("다 보이면 missing 비움(전에 있던 기록도 지움)", async () => {
    const { row, store, mock } = setup(okJson({ success: true, data: [property(1), property(2)], pages: { nextPageExists: false } }), {
      property_ids: ["1", "2"],
      visible_property_count: 2,
      missing_property_ids: ["2"],
    } as never);
    const result = await recheckBeds24IntegrationProperties(ref, deps(store, mock.fetchImpl));
    expect(result).toEqual({ ok: true, allowedPropertyIds: ["1", "2"], missingPropertyIds: [] });
    expect(row.metadata.missing_property_ids).toEqual([]);
  });

  it("숙소 목록을 못 읽으면 ok:false — metadata 는 그대로(보정은 이 연결을 건너뜀)", async () => {
    const { row, store, mock } = setup({ status: 500 });
    const before = structuredClone(row.metadata);
    const result = await recheckBeds24IntegrationProperties(ref, deps(store, mock.fetchImpl));
    expect(result).toEqual({ ok: false, error: "properties_unavailable" });
    expect(row.metadata).toEqual(before);
  });

  it("쪽 상한에 걸려 끝까지 못 셌으면(truncated) 빠진 것으로 보지 않는다 · allowed 는 null(좁히지 않음)", async () => {
    const pages = Array.from({ length: 20 }, (_, i) =>
      okJson({ success: true, data: [property(100 + i)], pages: { nextPageExists: true } }),
    );
    const { row, store, mock } = setup(pages);
    const result = await recheckBeds24IntegrationProperties(ref, deps(store, mock.fetchImpl));
    expect(result).toEqual({ ok: true, allowedPropertyIds: null, missingPropertyIds: [] });
    expect(row.metadata.missing_property_ids).toBeUndefined();
  });

  it("기록 직전에 다른 처리가 줄을 바꿨으면(다시 연결 · 거절 수) 덮어쓰지 않는다 — refreshGuardFor(latest)", async () => {
    const { row, store, mock } = setup(okJson({ success: true, data: [property(1)], pages: { nextPageExists: false } }));
    const getById = store.getById.bind(store);
    let done = false;
    store.getById = async (organizationId, id) => {
      const found = await getById(organizationId, id);
      // 숙소 목록을 읽은 뒤의 첫 읽기(= 기록 직전 latest) 바로 뒤에 다른 요청이 줄을 바꾼다.
      if (!done && found && mock.calls.some((c) => c.path.includes("/properties"))) {
        done = true;
        const snapshot = { ...found, metadata: { ...found.metadata } };
        // 다른 요청이 그 사이에 다시 연결을 마쳤다(새 metadata).
        row.metadata = { ...row.metadata, last_reconnected_at: "2026-12-03T00:00:00.000Z", property_ids: ["1", "2", "9"] };
        return snapshot;
      }
      return found;
    };
    const result = await recheckBeds24IntegrationProperties(ref, deps(store, mock.fetchImpl));
    expect(result).toMatchObject({ ok: true, missingPropertyIds: ["2"] });
    expect(row.metadata.property_ids).toEqual(["1", "2", "9"]);
    expect(row.metadata.last_reconnected_at).toBe("2026-12-03T00:00:00.000Z");
    expect(row.metadata.missing_property_ids).toBeUndefined();
  });

  it("대상 몫이 끝났으면 숙소 목록을 부르지 않고 time_budget(수정 E) · 몫이 있으면 요청에 signal", async () => {
    const { row, store, mock } = setup(okJson({ success: true, data: [property(1), property(2)], pages: { nextPageExists: false } }));
    const before = structuredClone(row.metadata);
    const late = await recheckBeds24IntegrationProperties(ref, deps(store, mock.fetchImpl), { deadlineMs: performance.now() - 1 });
    expect(late).toEqual({ ok: false, error: "time_budget" });
    expect(mock.calls.some((c) => c.path.includes("/properties"))).toBe(false);
    expect(row.metadata).toEqual(before);

    const inTime = await recheckBeds24IntegrationProperties(ref, deps(store, mock.fetchImpl), { deadlineMs: performance.now() + 20_000 });
    expect(inTime).toMatchObject({ ok: true });
    expect(mock.calls.filter((c) => c.path.includes("/properties")).every((c) => c.hasSignal)).toBe(true);
  });

  it("다른 회사의 연결 id 로는 못 본다(not_found) · 토큰 요청도 없음", async () => {
    const { store, mock } = setup(okJson({ success: true, data: [], pages: { nextPageExists: false } }));
    const result = await recheckBeds24IntegrationProperties({ ...ref, organizationId: OTHER_ORG }, deps(store, mock.fetchImpl));
    expect(result).toEqual({ ok: false, error: "not_found" });
    expect(mock.calls).toEqual([]);
  });
});

describe("refresh 가 대상 몫을 안다(세 번째 수정 · 중간)", () => {
  it("다른 쪽이 잠금을 쥐고 있으면 남은 몫보다 길게 자지 않고 time_budget · 상태 · 쉬기 기록 없음", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    store.refreshLocks.set(row.id, "someone-else");
    const { fetchImpl, calls } = beds24Mock({ token: okJson({ token: ACCESS, expiresIn: 3600 }) });
    const slept: number[] = [];
    const sleep = async (ms: number) => {
      slept.push(ms);
    };
    const result = await refreshBeds24Integration(
      { organizationId: ORG, integrationId: row.id },
      { ...deps(store, fetchImpl), sleep },
      { deadlineMs: performance.now() + 800 },
    );
    expect(result).toEqual({ ok: false, error: "time_budget" });
    expect(slept).toEqual([500]);
    expect(calls).toHaveLength(0);
    expect(store.rows[0]).toMatchObject({ status: "connected", lastErrorCode: null });
    // 쉬기(backoff)를 켜지 않았다 — 잠금이 풀리면 몫 없는 다음 호출이 바로 부른다.
    store.refreshLocks.delete(row.id);
    expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl))).toMatchObject({ ok: true });
  });

  it("토큰 요청에 몫 signal — 몫이 끝나 끊으면 time_budget · timeout 코드를 쓰지 않음", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const { fetchImpl, calls } = beds24Mock({ token: "hang" });
    const result = await refreshBeds24Integration(
      { organizationId: ORG, integrationId: row.id },
      { ...deps(store, fetchImpl), timeoutMs: 10_000 },
      { deadlineMs: performance.now() + 40 },
    );
    expect(result).toEqual({ ok: false, error: "time_budget" });
    expect(calls.every((c) => c.hasSignal)).toBe(true);
    expect(store.rows[0]).toMatchObject({ status: "connected", lastErrorCode: null });
  });

  it("몫이 이미 끝났으면 부르지 않음 · 숙소 다시 보기도 그 몫을 refresh 에 넘긴다", async () => {
    const row = reservationsRow();
    const store = memoryStore([row]);
    store.secrets.set(`${ORG}:reservations`, REFRESH);
    const { fetchImpl, calls } = beds24Mock(happy());
    const past = performance.now() - 1;
    expect(await refreshBeds24Integration({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl), { deadlineMs: past })).toEqual({
      ok: false,
      error: "time_budget",
    });
    expect(
      await recheckBeds24IntegrationProperties({ organizationId: ORG, integrationId: row.id }, deps(store, fetchImpl), { deadlineMs: past }),
    ).toEqual({ ok: false, error: "time_budget" });
    expect(calls).toHaveLength(0);
    expect(store.ops).not.toContain("tryRefreshLock");
  });
});
