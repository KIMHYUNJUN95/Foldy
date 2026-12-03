import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  scope: null as string | null,
  scopes: {} as Record<string, string | null>,
  synced: [] as Array<{ organizationId: string; property: string; scope: string | null }>,
  pendingAsked: [] as Array<string | undefined>,
  pendingFor: new Set<string>(),
  locks: [] as Array<{ name: string; scope: string | null; op: "acquire" | "release" }>,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));
vi.mock("@/lib/beds24/sync-control", () => ({ isBeds24SyncPaused: () => false }));
vi.mock("@/lib/api-secret", () => ({ requestMatchesSecret: () => true }));
vi.mock("@/lib/beds24/sync-targets-server", () => ({
  withBeds24OrganizationCredential: async (_db: unknown, organizationId: string, fn: () => Promise<unknown>) => {
    const scope = state.scopes[organizationId];
    if (scope === null || scope === undefined) return { ok: false, reason: "no_connection" };
    const previous = state.scope;
    state.scope = scope;
    try {
      return { ok: true, value: await fn() };
    } finally {
      state.scope = previous;
    }
  },
}));
vi.mock("@/lib/beds24/sync-locks", () => ({
  RATES_SYNC_LOCK: "rates_sync",
  RATES_SYNC_LOCK_TTL_MS: 1000,
  getBeds24Cooldown: async () => ({ active: false, remainingSec: 0 }),
  acquireBeds24Lock: async (_db: unknown, name: string) => {
    state.locks.push({ name, scope: state.scope, op: "acquire" });
    return { acquired: true, lockId: `l-${state.scope}` };
  },
  releaseBeds24Lock: async (_db: unknown, name: string) => {
    state.locks.push({ name, scope: state.scope, op: "release" });
  },
}));
vi.mock("@/lib/beds24/price-job-queue", () => ({
  hasPendingPriceJobs: async (_db: unknown, organizationId?: string) => {
    state.pendingAsked.push(organizationId);
    return organizationId ? state.pendingFor.has(organizationId) : false;
  },
}));
vi.mock("@/lib/beds24/property-rates-state", () => ({
  NET_MAX_PROPERTIES_PER_RUN: 10,
  NET_START_BUDGET_MS: 60_000,
  listNetCandidates: async () => [
    { externalPropertyId: "p-a1", organizationId: "org-a", lastFullReadAt: null },
    { externalPropertyId: "p-b1", organizationId: "org-b", lastFullReadAt: null },
    { externalPropertyId: "p-a2", organizationId: "org-a", lastFullReadAt: null },
    { externalPropertyId: "p-c1", organizationId: "org-c", lastFullReadAt: null },
  ],
  markPropertyFullRead: async () => undefined,
  markPropertyMissed: async () => undefined,
  readMissedContext: async () => null,
  isMissedWebhookChange: () => false,
}));
vi.mock("@/lib/beds24/room-rates-sync", () => ({
  buildRoomRatesWindow: () => ({ from: "2026-12-03", to: "2027-12-03" }),
  syncBeds24RoomRates: async (organizationId: string, _db: unknown, _w: unknown, opts: { externalPropertyIds: string[] }) => {
    state.synced.push({ organizationId, property: opts.externalPropertyIds[0], scope: state.scope });
    return { skipped: [], unmatchedRoomIds: [], externalPriceChanges: [] };
  },
}));

import { GET } from "@/app/api/beds24/rates-sync/route";

const request = () => new Request("https://x.test/api/beds24/rates-sync") as never;

beforeEach(() => {
  state.scope = null;
  state.synced = [];
  state.pendingAsked = [];
  state.pendingFor = new Set();
  state.locks = [];
  process.env.CRON_SECRET = "test-cron";
});

describe("0-C-2b-2 ⑨ 가격 안전망 크론 — 건물마다 그 회사 자격으로", () => {
  it("건물은 그 회사 자격 범위 안에서 읽고, 연결 없는 회사 건물은 읽지 않는다", async () => {
    state.scopes = { "org-a": "integration:a1", "org-b": null, "org-c": "env" };
    const res = await GET(request());
    const body = await res.json();
    expect(state.synced).toEqual([
      { organizationId: "org-a", property: "p-a1", scope: "integration:a1" },
      { organizationId: "org-a", property: "p-a2", scope: "integration:a1" },
      { organizationId: "org-c", property: "p-c1", scope: "env" },
    ]);
    expect(body.skippedOrganizations).toEqual([{ organizationId: "org-b", reason: "no_connection" }]);
  });

  it("잠금 · 가격 작업 양보는 회사마다 — 한 회사의 대기 작업이 다른 회사 읽기를 막지 않는다", async () => {
    state.scopes = { "org-a": "integration:a1", "org-b": null, "org-c": "env" };
    state.pendingFor = new Set(["org-a"]);
    const body = await (await GET(request())).json();
    expect(state.synced.map((s) => s.property)).toEqual(["p-c1"]);
    expect(state.pendingAsked).toEqual(["org-a", "org-c"]);
    expect(body.skippedOrganizations).toContainEqual({ organizationId: "org-a", reason: "yielded_to_price_job" });
    expect(state.locks.filter((l) => l.op === "acquire")).toEqual([{ name: "rates_sync", scope: "env", op: "acquire" }]);
    expect(state.locks.filter((l) => l.op === "release")).toEqual([{ name: "rates_sync", scope: "env", op: "release" }]);
  });
});
