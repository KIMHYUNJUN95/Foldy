import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * PMS 0-C-2b-2 수정 A — 틱이 못 돌 회사 작업에 막히지 않는다.
 * - 「할 일」은 돌 수 있는 회사(연결 있음 · 그 연결 쿨다운 아님)의 작업만 센다.
 * - 이번 틱에 가격 작업이 하나도 안 돌았으면 같은 틱에서 미룬 새로 읽기로 넘어간다.
 * - 쿨다운은 회사 연결 범위에서 본다(전역 env 쿨다운 하나로 모든 회사를 세우지 않는다).
 */
const state = vi.hoisted(() => ({
  plan: { ready: [] as string[], cooling: [] as string[], waiting: [] as Array<{ organizationId: string; reason: string }>, dropped: [] as string[] },
  outcomes: [] as unknown[],
  runs: [] as unknown[],
  deferredRows: [] as unknown[],
  refreshed: 0,
  globalCooldownReads: 0,
  planError: null as Error | null,
  remaskDue: [] as Array<{ organization_id: string }>,
  remaskClaimed: 0,
  remaskRuns: 0,
  referenceDue: [] as Array<{ organization_id: string }>,
  referenceRuns: 0,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    from: () => {
      const chain = {
        select: () => chain,
        lt: () => chain,
        order: () => chain,
        limit: async () => ({ data: state.deferredRows, error: null }),
      };
      return chain;
    },
  }),
}));
vi.mock("@/lib/beds24/sync-control", () => ({ isBeds24SyncPaused: () => false }));
vi.mock("@/lib/beds24/sync-locks", () => ({
  acquireBeds24Lock: async () => ({ acquired: true, lockId: "l" }),
  releaseBeds24Lock: async () => undefined,
  getBeds24Cooldown: async () => {
    state.globalCooldownReads += 1;
    return { active: true, remainingSec: 30, reason: "rate_limit", until: null };
  },
}));
vi.mock("@/lib/beds24/price-job-targets", () => ({
  planPriceJobOrganizations: async () => {
    if (state.planError) throw state.planError;
    return state.plan;
  },
  runNextScopedPriceJob: async (options: unknown) => {
    state.runs.push(options);
    return state.outcomes.shift() ?? { ran: false, reason: "empty" };
  },
  scopedPriceJobDeps: () => ({}),
}));
vi.mock("@/lib/beds24/tick-deferred", () => ({
  refreshDeferredBeds24Properties: async (_db: unknown, rows: unknown[]) => {
    state.refreshed += rows.length;
    return [];
  },
}));

vi.mock("@/lib/ai/reference-server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/reference-server")>()),
  loadDueReferenceRemasks: async () => state.remaskDue,
  runDueReferenceRemasks: async (_deps: unknown, rows: Array<{ organization_id: string }>) => {
    state.remaskRuns += 1;
    return rows.map((row) => ({ organizationId: row.organization_id, sources: state.remaskClaimed, failed: 0 }));
  },
  loadDueReferenceRefreshes: async () => state.referenceDue,
  runDueReferenceRefreshes: async () => {
    state.referenceRuns += 1;
    return [];
  },
  defaultReferenceDeps: () => ({}),
}));

import { POST } from "@/app/api/beds24/tick/route";

const request = () =>
  new NextRequest("http://localhost/api/beds24/tick", { method: "POST", headers: { authorization: "Bearer cron" } });

beforeEach(() => {
  process.env.CRON_SECRET = "cron";
  state.plan = { ready: [], cooling: [], waiting: [], dropped: [] };
  state.outcomes = [];
  state.runs = [];
  state.deferredRows = [];
  state.refreshed = 0;
  state.globalCooldownReads = 0;
  state.planError = null;
  state.remaskDue = [];
  state.remaskClaimed = 0;
  state.remaskRuns = 0;
  state.referenceDue = [];
  state.referenceRuns = 0;
});

describe("Beds24 틱 — 회사 고르기 DB 오류(마지막 수정 작은 1)", () => {
  it("planPriceJobOrganizations 가 DB 오류로 던지면 500 이 아니라 503(다음 틱이 다시) · 작업을 돌리지 않는다", async () => {
    state.planError = new Error("[beds24/price-job] queued lookup failed: timeout");
    state.deferredRows = [{ external_property_id: "p1", organization_id: "ok", attempts: 0 }];
    const res = await POST(request());
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, action: "unavailable" });
    expect(state.runs).toEqual([]);
    expect(state.refreshed).toBe(0);
  });
});

describe("Beds24 틱 — 돌 수 있는 회사만 센다", () => {
  it("다시 연결 필요 회사 작업만 있으면 가격 작업을 고르지 않고 미룬 새로 읽기", async () => {
    state.plan.waiting = [{ organizationId: "broken", reason: "needs_reconnect" }];
    state.deferredRows = [{ external_property_id: "p1", organization_id: "ok", attempts: 0 }];
    const body = await (await POST(request())).json();
    expect(body.action).toBe("refresh_deferred");
    expect(state.runs).toEqual([]);
    expect(state.refreshed).toBe(1);
  });

  it("가격 작업을 골랐는데 하나도 안 돌았으면 같은 틱에서 미룬 새로 읽기로", async () => {
    state.plan.ready = ["a"];
    state.outcomes = [{ ran: false, reason: "lock_busy" }];
    state.deferredRows = [{ external_property_id: "p1", organization_id: "b", attempts: 0 }];
    const body = await (await POST(request())).json();
    expect(body.action).toBe("run_price_jobs");
    expect(state.runs).toEqual([{ organizations: ["a"] }]);
    expect(state.refreshed).toBe(1);
    expect(body.refreshes).toEqual([]);
  });

  it("전역(env) 쿨다운 하나로 멈추지 않는다 — 회사 쿨다운은 계획이 본다", async () => {
    state.plan.ready = ["a"];
    state.outcomes = [{ ran: true, jobId: "j", status: "completed", coalescedJobIds: [], succeeded: 1, failed: 0 }];
    const body = await (await POST(request())).json();
    expect(body.action).toBe("run_price_jobs");
    expect(state.globalCooldownReads).toBe(0);
  });

  it("남은 회사가 모두 쿨다운이고 다른 할 일이 없으면 cooldown", async () => {
    state.plan.cooling = ["a"];
    expect((await (await POST(request())).json()).action).toBe("cooldown");
  });
});

describe("Beds24 틱 — 다시 가리기가 틱을 붙잡지 않는다(51a 판정 ③ 낮음 7)", () => {
  it("다시 가리기에서 잡은 자료가 0(모두 쿨다운 · 처리 중)이면 같은 틱에서 다음 갈래로", async () => {
    state.remaskDue = [{ organization_id: "a" }];
    state.referenceDue = [{ organization_id: "a" }];
    const body = await (await POST(request())).json();
    expect(state.remaskRuns).toBe(1);
    expect(body.action).toBe("reference_refresh");
    expect(state.referenceRuns).toBe(1);
  });

  it("하나라도 잡았으면 이번 틱은 다시 가리기로 끝", async () => {
    state.remaskDue = [{ organization_id: "a" }];
    state.remaskClaimed = 1;
    state.referenceDue = [{ organization_id: "a" }];
    const body = await (await POST(request())).json();
    expect(body).toMatchObject({ action: "reference_remask", remasks: 1 });
    expect(state.referenceRuns).toBe(0);
  });
});
