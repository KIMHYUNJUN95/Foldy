import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Beds24 예약 보정(`/api/beds24/reconcile`) 인가 — 2026-12-02.
 * GitHub Actions 스케줄이 몇 번씩 건너뛰어 pg_cron 을 주 트리거로 더했다
 * (`202612020001_beds24_reconcile_cron.sql`). 받는 값: `CRON_SECRET`(Bearer) · pg_cron Vault 토큰
 * (`beds24_reconcile_cron_token_ok`). 둘 다 아니면 403, CRON_SECRET 미설정 + 토큰 아님이면 404.
 */
const state = vi.hoisted(() => ({
  tokenOk: false,
  rpcCalls: [] as Array<[string, { p_token: string }]>,
  clientsMade: 0,
  backfillCalls: 0,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => {
    state.clientsMade += 1;
    return {
      rpc: async (fn: string, args: { p_token: string }) => {
        state.rpcCalls.push([fn, args]);
        return { data: state.tokenOk, error: null };
      },
    };
  },
}));
// 0-C-2b-1 — 대상 고르기는 「연결 줄 없음 → env 한 번」(지금 동작)으로 고정.
vi.mock("@/lib/beds24/sync-targets-server", () => ({
  resolveBeds24ReservationTargets: async () => ({ targets: [{ kind: "env", organizationId: "aaaaaaaa-0000-4000-8000-000000000001" }], skipped: [] }),
  beds24IntegrationCredential: () => {
    throw new Error("no integration targets in this test");
  },
}));
vi.mock("@/lib/beds24/sync-control", () => ({ isBeds24SyncPaused: () => false }));
vi.mock("@/lib/beds24/reservations-backfill", () => ({
  backfillBeds24Reservations: async () => {
    state.backfillCalls += 1;
    return {
      attempted: true,
      incremental: true,
      endpointTried: null,
      from: "",
      toExclusive: "",
      partial: false,
      failedPageUrl: null,
      fetchedRows: 0,
      upsertedRows: 0,
      cancelledUpsertedRows: 0,
      skippedRows: 0,
      recoveredRows: 0,
      skipped: [],
      skippedReasons: [],
    };
  },
}));
vi.mock("@/lib/beds24/room-blocks-sync", () => ({ syncBeds24RoomBlocks: async () => null }));
vi.mock("@/lib/beds24/unverified-recheck", () => ({
  recheckUnverifiedBeds24Reservations: async () => null,
  unverifiedRecheckBudgetMs: () => null,
  unverifiedRecheckBudgetUntilMs: () => null,
  UNVERIFIED_RECHECK_ROUTE_DEADLINE_MS: 45_000,
}));
vi.mock("@/lib/beds24/webhook-events", () => ({ recordBeds24ReconciliationEvent: async () => undefined }));

import { POST } from "@/app/api/beds24/reconcile/route";

const CRON = "test-cron-secret";
const VAULT = "r".repeat(64);

const request = (headers: Record<string, string> = {}) =>
  new NextRequest("http://localhost/api/beds24/reconcile", { method: "POST", headers });

const saved = process.env.CRON_SECRET;
beforeEach(() => {
  process.env.CRON_SECRET = CRON;
  state.tokenOk = false;
  state.rpcCalls = [];
  state.clientsMade = 0;
  state.backfillCalls = 0;
});
afterEach(() => {
  if (saved === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = saved;
});

describe("Beds24 예약 보정 — CRON_SECRET 또는 pg_cron Vault 토큰", () => {
  it("CRON_SECRET 이 맞으면 토큰 대조 없이 보정을 돈다", async () => {
    const res = await POST(request({ authorization: `Bearer ${CRON}` }));
    expect(res.status).toBe(200);
    expect(state.rpcCalls).toHaveLength(0);
    expect(state.backfillCalls).toBe(1);
  });

  it("pg_cron 토큰은 beds24_reconcile_cron_token_ok 로 대조 — 맞으면 보정을 돈다", async () => {
    state.tokenOk = true;
    const res = await POST(request({ authorization: `Bearer ${VAULT}` }));
    expect(res.status).toBe(200);
    expect(state.rpcCalls).toEqual([["beds24_reconcile_cron_token_ok", { p_token: VAULT }]]);
    expect(state.backfillCalls).toBe(1);
  });

  it("CRON_SECRET 이 서버에 없어도 pg_cron 토큰이면 돈다", async () => {
    delete process.env.CRON_SECRET;
    state.tokenOk = true;
    const res = await POST(request({ authorization: `Bearer ${VAULT}` }));
    expect(res.status).toBe(200);
  });

  it("틀린 값은 403 — 보정을 돌지 않는다", async () => {
    const res = await POST(request({ authorization: `Bearer ${VAULT}` }));
    expect(res.status).toBe(403);
    expect(state.backfillCalls).toBe(0);
  });

  it("CRON_SECRET 미설정 + 토큰 아님이면 404(닫힌 채)", async () => {
    delete process.env.CRON_SECRET;
    expect((await POST(request({ authorization: `Bearer ${VAULT}` }))).status).toBe(404);
    expect((await POST(request())).status).toBe(404);
    expect(state.backfillCalls).toBe(0);
  });

  it("짧은 값은 DB 에 묻지 않는다", async () => {
    state.tokenOk = true;
    const res = await POST(request({ authorization: "Bearer short" }));
    expect(res.status).toBe(403);
    expect(state.rpcCalls).toHaveLength(0);
  });
});
