import { describe, expect, it, vi } from "vitest";

/**
 * PMS 0-C-2b-2 마지막 수정 작은 4 — 예약 보정이 시간 몫으로 끊긴 것을 「쪽 읽기 실패」와 다른 이름으로 남기고,
 * 연속 몇 번째인지 보정 기록(beds24_webhook_events)에서 센다.
 */
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => {
    throw new Error("no db in tests");
  },
}));

import { withBeds24Credential } from "@/lib/beds24/credential-context";
import { backfillBeds24Reservations } from "@/lib/beds24/reservations-backfill";
import { countReconcileTimeBudgetStreak, recordBeds24ReconciliationEvent } from "@/lib/beds24/webhook-events";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const CONN = "c0ffee00-0000-4000-8000-00000000000a";

function cursorDb() {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: { bookings_modified_cursor: "2026-12-01T00:00:00.000Z" }, error: null }),
  };
  return { from: () => chain } as never;
}

describe("예약 보정 — 시간 몫으로 끊김", () => {
  it("마감이 지났으면 Beds24 를 부르지 않고 partial-time-budget 으로 끝낸다(쪽 읽기 실패와 구분)", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    try {
      const credential = {
        organizationId: ORG,
        integrationId: CONN,
        baseUrl: "https://beds24.test",
        resolveToken: async () => ({ ok: true as const, token: "t" }),
      };
      const result = await withBeds24Credential(credential, () =>
        backfillBeds24Reservations(cursorDb(), { organizationId: ORG, deadlineMs: performance.now() - 1 }),
      );
      expect(result.partial).toBe(true);
      expect(result.skipped[0]).toBe("reservations:partial-time-budget");
      expect(result.skipped).not.toContain("reservations:partial-pagination-failed");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("보정 기록 — time_budget 표시 · 연속 횟수", () => {
  it("partial-time-budget 이면 modes 에 time_budget 을 남긴다", async () => {
    const inserted: Array<{ modes: string[] }> = [];
    const db = { from: () => ({ insert: async (row: { modes: string[] }) => (inserted.push(row), { error: null }) }) } as never;
    await recordBeds24ReconciliationEvent({
      supabase: db,
      httpStatus: 207,
      organizationId: ORG,
      result: {
        attempted: true, incremental: true, endpointTried: null, from: "", toExclusive: "", partial: true, failedPageUrl: null,
        fetchedRows: 0, upsertedRows: 0, cancelledUpsertedRows: 0, skippedRows: 0, recoveredRows: 0,
        skipped: ["reservations:partial-time-budget", "reservations:time_budget"], skippedReasons: [],
      },
    });
    expect(inserted[0].modes).toEqual(["reconciliation", "partial", "time_budget"]);
  });

  it("최근 보정 기록에서 맨 앞부터 이어진 time_budget 만 센다 · 회사(없으면 env) 기준", async () => {
    const filters: Array<[string, unknown]> = [];
    const rows = [
      { modes: ["reconciliation", "partial", "time_budget"] },
      { modes: ["reconciliation", "partial", "time_budget"] },
      { modes: ["reconciliation"] },
      { modes: ["reconciliation", "partial", "time_budget"] },
    ];
    const chain = {
      select: () => chain,
      eq: (c: string, v: unknown) => (filters.push([c, v]), chain),
      is: (c: string, v: unknown) => (filters.push([c, v]), chain),
      order: () => chain,
      limit: async () => ({ data: rows, error: null }),
    };
    const db = { from: () => chain } as never;
    expect(await countReconcileTimeBudgetStreak(db, ORG)).toBe(2);
    expect(filters).toContainEqual(["organization_id", ORG]);
    filters.length = 0;
    expect(await countReconcileTimeBudgetStreak(db, null)).toBe(2);
    expect(filters).toContainEqual(["organization_id", null]);
  });

  it("조회 오류면 null(보정 결과는 그대로)", async () => {
    const chain = { select: () => chain, eq: () => chain, is: () => chain, order: () => chain, limit: async () => ({ data: null, error: { message: "x" } }) };
    expect(await countReconcileTimeBudgetStreak({ from: () => chain } as never, ORG)).toBeNull();
  });
});
