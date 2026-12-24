import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

/**
 * 가격 웹훅 잠금 이름에 회사가 들어간다 — 두 회사가 같은 숙소 번호를 써도 서로 미루거나 건너뛰지 않는다.
 * 웹훅의 「지금 읽기」 잠금과 틱(`/api/beds24/tick`)의 잠금은 같은 이름이어야 한다(같은 회사 · 같은 숙소는 하나만 읽는다).
 * 계약: docs/product/33-calendar-write-features.md
 */

const state = vi.hoisted(() => ({
  /** 지금 잡혀 있는 잠금 이름 — 실제 `beds24_try_lock` 처럼 이름 하나에 주인 하나. */
  held: new Set<string>(),
  acquired: [] as Array<{ name: string; by: string }>,
  released: [] as string[],
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/beds24/sync-locks", () => ({
  acquireBeds24Lock: async (_db: unknown, name: string, by: string) => {
    if (state.held.has(name)) return { acquired: false, lockId: null, reason: "busy" };
    state.held.add(name);
    state.acquired.push({ name, by });
    return { acquired: true, lockId: `id:${name}` };
  },
  releaseBeds24Lock: async (_db: unknown, name: string) => {
    state.held.delete(name);
    state.released.push(name);
  },
  getBeds24Cooldown: async () => ({ active: false, remainingSec: 0, reason: null, until: null }),
}));
// 잠금 뒤의 읽기(Beds24 호출 · 저장)는 이 시험의 대상이 아니다 — 부르면 성공한 것으로.
vi.mock("@/lib/beds24/room-rates-sync", () => ({ syncBeds24RoomRates: async () => ({ rows: 1, skipped: [] }) }));
vi.mock("@/lib/beds24/room-blocks-sync", () => ({ syncBeds24RoomBlocks: async () => undefined }));
vi.mock("@/lib/beds24/property-rates-state", () => ({ markPropertyFullRead: async () => undefined, markPropertyWebhook: async () => undefined }));
vi.mock("@/lib/beds24/price-job-queue", () => ({ hasPendingPriceJobs: async () => false }));
vi.mock("@/lib/beds24/sync-targets-server", () => ({
  withBeds24OrganizationCredential: async (_db: unknown, _org: string, fn: () => Promise<unknown>) => ({ ok: true, value: await fn() }),
}));

import {
  priceWebhookRunLockName,
  priceWebhookTrailingLockName,
  processBeds24PriceWebhook,
} from "@/lib/beds24/price-webhook";
import { refreshDeferredBeds24Properties } from "@/lib/beds24/tick-deferred";

const ORG_A = "00000000-0000-4000-8000-0000000000a1";
const ORG_B = "00000000-0000-4000-8000-0000000000b2";
const PROPERTY = "176430"; // 두 회사가 같은 숙소 번호를 쓴다.

/**
 * 가격 배달이 잠금을 잡는 데까지만 필요한 읽기를 흉내 낸다 — 방은 그 회사 것으로 찾아지고, 마지막 요금 동기화 시각은 `syncedAt`.
 * 응답 뒤 읽기(`deferred`)는 부르지 않는다.
 */
function fakeSupabase(syncedAt: string | null) {
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    const rows = () => {
      if (table === "rooms") return [{ id: `room-${String(filters.organization_id)}` }];
      return [];
    };
    const chain = {
      select: () => chain,
      eq: (column: string, value: unknown) => {
        filters[column] = value;
        return chain;
      },
      in: () => chain,
      order: () => chain,
      limit: () => chain,
      upsert: async () => ({ error: null }),
      update: () => chain,
      delete: () => chain,
      lte: () => chain,
      lt: () => chain,
      gte: () => chain,
      maybeSingle: async () => {
        if (table === "rooms") {
          return { data: { organization_id: filters.organization_id, properties: { external_property_id: PROPERTY } }, error: null };
        }
        if (table === "room_daily_rates") return { data: syncedAt ? { synced_at: syncedAt } : null, error: null };
        return { data: null, error: null };
      },
      then: (resolve: (v: { data: unknown[]; error: null }) => void) => resolve({ data: rows(), error: null }),
    };
    return chain;
  };
  return { from, rpc: async () => ({ data: null, error: null }) } as unknown as SupabaseClient<Database>;
}

const deliver = (organizationId: string, syncedAt: string | null) =>
  processBeds24PriceWebhook({ body: { roomId: "440617", propId: PROPERTY }, supabase: fakeSupabase(syncedAt), organizationId });

beforeEach(() => {
  state.held = new Set();
  state.acquired = [];
  state.released = [];
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("가격 웹훅 잠금 이름", () => {
  it("이름에 회사 id 와 숙소 번호가 둘 다 들어간다", () => {
    expect(priceWebhookRunLockName(ORG_A, PROPERTY)).toBe(`price-webhook-run:${ORG_A}:${PROPERTY}`);
    expect(priceWebhookTrailingLockName(ORG_A, PROPERTY)).toBe(`price-webhook-trailing:${ORG_A}:${PROPERTY}`);
  });

  it("회사가 다르면 같은 숙소 번호라도 이름이 다르다 · 같은 회사 같은 숙소는 같다", () => {
    expect(priceWebhookRunLockName(ORG_A, PROPERTY)).not.toBe(priceWebhookRunLockName(ORG_B, PROPERTY));
    expect(priceWebhookTrailingLockName(ORG_A, PROPERTY)).not.toBe(priceWebhookTrailingLockName(ORG_B, PROPERTY));
    expect(priceWebhookRunLockName(ORG_A, PROPERTY)).toBe(priceWebhookRunLockName(ORG_A, PROPERTY));
    // 「지금 읽기」와 「창 끝에 한 번 더」는 서로 다른 잠금이다.
    expect(priceWebhookRunLockName(ORG_A, PROPERTY)).not.toBe(priceWebhookTrailingLockName(ORG_A, PROPERTY));
  });
});

describe("두 회사 · 같은 숙소 번호 — 가격 배달", () => {
  it("A 가 읽는 중이어도 B 의 배달은 미뤄지지 않고 바로 읽는다", async () => {
    const a = await deliver(ORG_A, null);
    const b = await deliver(ORG_B, null);
    expect(a).toMatchObject({ handled: true, skipped: false, organizationId: ORG_A });
    expect(b).toMatchObject({ handled: true, skipped: false, organizationId: ORG_B });
    expect(state.acquired.map((l) => l.name)).toEqual([
      priceWebhookRunLockName(ORG_A, PROPERTY),
      priceWebhookRunLockName(ORG_B, PROPERTY),
    ]);
  });

  it("같은 회사의 두 번째 배달은 지금처럼 「창 끝에 한 번 더」로 돌아간다", async () => {
    await deliver(ORG_A, null);
    const second = await deliver(ORG_A, null);
    expect(second).toMatchObject({ handled: true, skipped: true, reason: "debounced_trailing" });
    const third = await deliver(ORG_A, null);
    expect(third).toMatchObject({ handled: true, skipped: true, reason: "debounced" });
  });

  it("A 가 「한 번 더」를 예약해 두어도 B 의 창 안 배달은 버려지지 않고 자기 예약을 잡는다", async () => {
    const justNow = new Date().toISOString();
    const a = await deliver(ORG_A, justNow);
    const b = await deliver(ORG_B, justNow);
    expect(a).toMatchObject({ reason: "debounced_trailing" });
    expect(b).toMatchObject({ reason: "debounced_trailing" });
    expect(state.acquired.map((l) => l.name)).toEqual([
      priceWebhookTrailingLockName(ORG_A, PROPERTY),
      priceWebhookTrailingLockName(ORG_B, PROPERTY),
    ]);
  });
});

describe("웹훅과 틱은 같은 「지금 읽기」 잠금을 쓴다", () => {
  const tickRow = (organizationId: string) => ({ organization_id: organizationId, external_property_id: PROPERTY, attempts: 0 });
  const tickDb = fakeSupabase(null);

  it("웹훅이 A 의 숙소를 읽는 중이면 틱은 A 줄을 건너뛰고(busy), 같은 번호의 B 줄은 건너뛰지 않는다", async () => {
    await deliver(ORG_A, null); // A 의 「지금 읽기」 잠금을 쥔 채로 둔다.
    const outcomes = await refreshDeferredBeds24Properties(tickDb, [tickRow(ORG_A), tickRow(ORG_B)], Date.now());
    expect(outcomes[0]).toEqual({ externalPropertyId: PROPERTY, result: "busy" });
    expect(outcomes[1].result).not.toBe("busy");
    expect(state.acquired).toContainEqual({ name: priceWebhookRunLockName(ORG_B, PROPERTY), by: "beds24-tick" });
    // 틱은 자기가 잡은 잠금만 놓는다 — 웹훅이 쥔 A 잠금은 그대로.
    expect(state.released).toEqual([priceWebhookRunLockName(ORG_B, PROPERTY)]);
    expect(state.held.has(priceWebhookRunLockName(ORG_A, PROPERTY))).toBe(true);
  });
});
