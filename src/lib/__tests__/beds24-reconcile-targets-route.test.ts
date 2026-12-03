import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { currentBeds24Credential } from "@/lib/beds24/credential-context";

/**
 * 0-C-2b-1 — 예약 보정 라우트가 대상마다 돈다. env 대상은 자격 범위 밖이지만 **기본 회사로 회사 범위를 묶는다**
 * (회사 지정 없이 돌면 「확인 못 함」 다시 읽기가 다른 회사 예약을 env 토큰으로 조회 · 취소한다),
 * 연결 대상은 그 연결 범위 안 · 그 회사로 고정. 한 대상이 실패해도 다음 대상은 돈다(207 multi_target).
 */

const HOME = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ORG_C = "cccccccc-0000-4000-8000-000000000003";
const CONN_B = "0c2b1000-0000-4000-8000-00000000000b";
const CONN_C = "0c2b1000-0000-4000-8000-00000000000c";

const state = vi.hoisted(() => ({
  calls: [] as Array<{ org: string | undefined; credential: string | null }>,
  rechecks: [] as Array<{ org: string | undefined; credential: string | null }>,
  /** 「확인 못 함」 표시가 붙은 예약 — 회사마다. 회사 지정 없이 부르면 모든 회사 것이 나온다(실제 loadMarkedBookings 와 같은 규칙). */
  marked: [] as Array<{ organizationId: string; bookingId: string }>,
  touched: [] as Array<{ organizationId: string; bookingId: string }>,
  plan: null as unknown,
  blocks: [] as Array<{ org: string | undefined; credential: string | null }>,
  failFor: null as string | null,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/beds24/sync-control", () => ({ isBeds24SyncPaused: () => false }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));
vi.mock("@/lib/beds24/webhook-events", () => ({ recordBeds24ReconciliationEvent: async () => undefined }));
vi.mock("@/lib/beds24/sync-targets-server", () => ({
  resolveBeds24ReservationTargets: async () =>
    state.plan ?? {
      targets: [
        { kind: "env", organizationId: HOME },
        { kind: "integration", organizationId: ORG_B, integrationId: CONN_B },
        { kind: "integration", organizationId: ORG_C, integrationId: CONN_C },
      ],
      skipped: [],
    },
  beds24IntegrationCredential: (organizationId: string, integrationId: string) => ({
    organizationId,
    integrationId,
    baseUrl: "https://beds24.test/v2",
    resolveToken: async () => ({ ok: true, token: "never-printed" }),
  }),
}));
vi.mock("@/lib/beds24/reservations-backfill", () => ({
  backfillBeds24Reservations: async (_s: unknown, options: { organizationId?: string }) => {
    state.calls.push({ org: options.organizationId, credential: currentBeds24Credential()?.integrationId ?? null });
    if (state.failFor && options.organizationId === state.failFor) throw new Error("boom");
    return { partial: false, fetchedRows: 1, incremental: true };
  },
}));
vi.mock("@/lib/beds24/room-blocks-sync", () => ({
  syncBeds24RoomBlocks: async (_s: unknown, options: { organizationId?: string }) => {
    state.blocks.push({ org: options.organizationId, credential: currentBeds24Credential()?.integrationId ?? null });
    return { ok: true };
  },
}));
vi.mock("@/lib/beds24/unverified-recheck", () => ({
  recheckUnverifiedBeds24Reservations: async (_s: unknown, options: { organizationId?: string }) => {
    state.rechecks.push({ org: options.organizationId, credential: currentBeds24Credential()?.integrationId ?? null });
    const picked = state.marked.filter((m) => !options.organizationId || m.organizationId === options.organizationId);
    state.touched.push(...picked);
    return { candidates: picked.length, cleared: 0, cancelled: 0, unavailable: 0, leftoverMarked: 0, stoppedReason: null };
  },
  unverifiedRecheckBudgetMs: () => 15_000,
}));

import { POST } from "@/app/api/beds24/reconcile/route";

function request() {
  return new NextRequest("https://foldy.test/api/beds24/reconcile", { method: "POST", headers: { authorization: "Bearer cron-test" } });
}

afterEach(() => {
  vi.unstubAllEnvs();
  state.calls = [];
  state.blocks = [];
  state.rechecks = [];
  state.marked = [];
  state.touched = [];
  state.plan = null;
  state.failFor = null;
});

describe("예약 보정 라우트 — 대상마다", () => {
  it("env 는 자격 범위 밖 · 기본 회사로 회사 범위, 연결은 범위 안 · 그 회사로", async () => {
    vi.stubEnv("CRON_SECRET", "cron-test");
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(state.calls).toEqual([
      { org: HOME, credential: null },
      { org: ORG_B, credential: CONN_B },
      { org: ORG_C, credential: CONN_C },
    ]);
    expect(state.blocks).toEqual(state.calls);
    const body = (await response.json()) as { mode: string; targets: Array<{ kind: string; integrationId: string | null }> };
    expect(body.mode).toBe("multi_target");
    expect(body.targets.map((t) => t.integrationId)).toEqual([null, CONN_B, CONN_C]);
    expect(state.rechecks).toEqual(state.calls);
    expect(JSON.stringify(body)).not.toContain("never-printed");
  });

  it("한 연결이 실패해도 다음 연결은 돈다 → 207", async () => {
    vi.stubEnv("CRON_SECRET", "cron-test");
    state.failFor = ORG_B;
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = await POST(request());
    spy.mockRestore();
    expect(response.status).toBe(207);
    expect(state.calls.map((c) => c.org)).toEqual([HOME, ORG_B, ORG_C]);
    const body = (await response.json()) as { ok: boolean; targets: Array<{ status: number }> };
    expect(body.ok).toBe(false);
    expect(body.targets.map((t) => t.status)).toEqual([200, 500, 200]);
  });

  it("env 대상은 다른 회사의 「확인 못 함」 예약을 건드리지 않는다", async () => {
    vi.stubEnv("CRON_SECRET", "cron-test");
    state.plan = { targets: [{ kind: "env", organizationId: HOME }], skipped: [] };
    state.marked = [
      { organizationId: HOME, bookingId: "1001" },
      { organizationId: ORG_B, bookingId: "2002" },
    ];
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(state.touched).toEqual([{ organizationId: HOME, bookingId: "1001" }]);
  });

  it("아무것도 안 돌았는데 건너뜀이 있으면 초록이 아니다(207 · ok:false)", async () => {
    vi.stubEnv("CRON_SECRET", "cron-test");
    state.plan = { targets: [], skipped: [{ organizationId: HOME, integrationId: CONN_B, reason: "needs_reconnect" }] };
    const response = await POST(request());
    expect(response.status).toBe(207);
    expect(await response.json()).toMatchObject({ ok: false, mode: "no_targets" });
  });

  it("돌았어도 건너뛴 대상이 있으면 207 · ok:false", async () => {
    vi.stubEnv("CRON_SECRET", "cron-test");
    state.plan = {
      targets: [{ kind: "env", organizationId: HOME }],
      skipped: [{ organizationId: ORG_B, integrationId: CONN_B, reason: "needs_reconnect" }],
    };
    const response = await POST(request());
    expect(response.status).toBe(207);
    expect((await response.json()) as { ok: boolean }).toMatchObject({ ok: false });
  });

  it("대상도 건너뜀도 없으면(Beds24 안 씀) 200 그대로", async () => {
    vi.stubEnv("CRON_SECRET", "cron-test");
    state.plan = { targets: [], skipped: [] };
    const response = await POST(request());
    expect(response.status).toBe(200);
  });
});
