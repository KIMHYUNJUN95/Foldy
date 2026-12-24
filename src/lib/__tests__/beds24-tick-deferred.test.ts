import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  scope: null as string | null,
  scopes: {} as Record<string, string | null>,
  refreshed: [] as Array<{ organizationId: string; property: string; scope: string | null }>,
  results: {} as Record<string, unknown>,
  cooldownIn: new Set<string>(),
  updates: [] as Array<{ values: Record<string, unknown>; filters: Record<string, unknown> }>,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));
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
  acquireBeds24Lock: async () => ({ acquired: true, lockId: "l" }),
  releaseBeds24Lock: async () => undefined,
  getBeds24Cooldown: async () => ({ active: state.scope !== null && state.cooldownIn.has(state.scope), remainingSec: 0 }),
}));
vi.mock("@/lib/beds24/price-webhook", () => ({
  priceWebhookRunLockName: (o: string, p: string) => `price_webhook:${o}:${p}`,
  refreshBeds24Property: async (_db: unknown, organizationId: string, property: string) => {
    state.refreshed.push({ organizationId, property, scope: state.scope });
    return state.results[property] ?? { yielded: null, rows: 1, skipped: [] };
  },
}));

import { refreshDeferredBeds24Properties } from "@/lib/beds24/tick-deferred";

function fakeDb() {
  return {
    from: () => ({
      update: (values: Record<string, unknown>) => {
        const filters: Record<string, unknown> = {};
        const chain = {
          eq(column: string, value: unknown) {
            filters[column] = value;
            return chain;
          },
          then(resolve: (v: { error: null }) => void) {
            state.updates.push({ values, filters });
            resolve({ error: null });
          },
        };
        return chain;
      },
    }),
  } as never;
}

beforeEach(() => {
  state.scope = null;
  state.refreshed = [];
  state.results = {};
  state.cooldownIn = new Set();
  state.updates = [];
});

const rows = [
  { organization_id: "org-a", external_property_id: "pa1", attempts: 0 },
  { organization_id: "org-b", external_property_id: "pb1", attempts: 2 },
  { organization_id: "org-a", external_property_id: "pa2", attempts: 0 },
  { organization_id: "org-c", external_property_id: "pc1", attempts: 0 },
];

describe("0-C-2b-2 ⑨ 틱의 미룬 가격 새로 읽기 — 줄마다 그 회사 자격으로", () => {
  it("그 회사 자격 범위 안에서 읽고, 연결 없는 회사 줄은 읽지 않고 시도 횟수만 올린다", async () => {
    state.scopes = { "org-a": "integration:a1", "org-b": null, "org-c": "env" };
    const outcomes = await refreshDeferredBeds24Properties(fakeDb(), rows, Date.now());
    expect(state.refreshed).toEqual([
      { organizationId: "org-a", property: "pa1", scope: "integration:a1" },
      { organizationId: "org-a", property: "pa2", scope: "integration:a1" },
      { organizationId: "org-c", property: "pc1", scope: "env" },
    ]);
    expect(outcomes).toContainEqual({ externalPropertyId: "pb1", result: "failed", attempts: 3 });
    expect(state.updates).toEqual([
      {
        values: expect.objectContaining({ attempts: 3, last_error: "no_connection", reason: "failed" }),
        filters: { organization_id: "org-b", external_property_id: "pb1" },
      },
    ]);
  });

  it("한 회사가 물러나면(쿨다운 · 가격 작업) 그 회사 줄만 멈추고 다른 회사는 이어 읽는다", async () => {
    state.scopes = { "org-a": "integration:a1", "org-b": "integration:b1", "org-c": "env" };
    state.results.pa1 = { yielded: "cooldown" };
    await refreshDeferredBeds24Properties(fakeDb(), rows, Date.now());
    expect(state.refreshed.map((r) => r.property)).toEqual(["pa1", "pb1", "pc1"]);
  });
});
