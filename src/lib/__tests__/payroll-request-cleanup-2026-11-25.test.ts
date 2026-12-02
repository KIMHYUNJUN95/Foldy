import { beforeEach, describe, expect, it, vi } from "vitest";

// 급여 결재 요청 — 2026-11-25: 지난 지급 체크 청소는 상태를 넘기기 전에. 2026-12-02(202612020101): 청소 · 판 비교 · 전환이
// `payroll_request_approval` 한 거래로 옮겨졌다. 여기선 액션 순서만 본다 — 손 입력 판은 **계산용으로 읽기 전에** 받고,
// 함수가 stale · conflict · 오류를 돌려주면 기록 · 새로고침 없이 그대로 돌려준다. 함수 자체는 payroll-hardening-migration(PGlite).

const ORG = "org1";
let order: string[] = [];
let events: string[] = [];
let versionError = false;
let requestResult: { data: unknown; error: { message: string } | null } = { data: "ok", error: null };
let requestArgs: Record<string, unknown> | null = null;

function client() {
  return {
    rpc(name: string, args: Record<string, unknown>) {
      order.push(name);
      if (name === "payroll_month_inputs_version") {
        return Promise.resolve(versionError ? { data: null, error: { message: "boom" } } : { data: "v1", error: null });
      }
      if (name === "payroll_request_approval") {
        requestArgs = args;
        return Promise.resolve(requestResult);
      }
      return Promise.resolve({ data: null, error: { message: "unexpected rpc" } });
    },
    from(table: string) {
      const chain: Record<string, unknown> = {};
      for (const n of ["select", "eq", "limit", "maybeSingle", "single", "insert", "update", "delete"]) chain[n] = () => chain;
      chain.then = (resolve: (v: unknown) => unknown) => {
        if (table === "payroll_month_approval_events") events.push("request");
        return Promise.resolve({ data: [], error: null }).then(resolve);
      };
      return chain;
    },
  };
}

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => client() }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => ({ organization: { id: ORG }, user: { id: "u1", role: "office_admin" } }),
  hasOrganizationContext: () => true,
}));
vi.mock("@/lib/attendance-review", () => ({ attendanceCan: async () => true }));
vi.mock("@/lib/payroll-prep", () => ({ payrollPrepAvailable: () => true }));
vi.mock("@/lib/payroll-prep-server", () => ({
  loadPrepRows: async () => {
    order.push("loadPrepRows");
    return { rows: [{ finalized: true }], totals: { needsCheck: 0, uncalculated: 0 } };
  },
}));
vi.mock("@/lib/payroll-settings-server", () => ({
  loadOrgPayrollSettings: async () => ({ presidentApproverId: "pres", senmuApproverId: null, payDay: 10, companyName: "C", employmentInsuranceRates: {} }),
}));
vi.mock("@/lib/payroll-settings-rules", () => ({ paydayFor: () => ({ date: "2026-11-10" }) }));
vi.mock("@/lib/payroll-approval-server", () => ({
  readApprovalRow: async () => ({ status: "preparing" }),
  readPaymentCheckRows: async () => [],
  checksById: () => new Map(),
}));

const { requestPayrollApproval } = await import("@/actions/payroll-approval");

beforeEach(() => {
  order = [];
  events = [];
  versionError = false;
  requestResult = { data: "ok", error: null };
  requestArgs = null;
});

describe("requestPayrollApproval — 손 입력 판 · 한 거래 요청", () => {
  it("판을 계산용 읽기보다 먼저 받고, 같은 판으로 요청한다(전무 없음 → 사장 칸)", async () => {
    const r = await requestPayrollApproval("2026-10");
    expect(r.ok).toBe(true);
    expect(order).toEqual(["payroll_month_inputs_version", "loadPrepRows", "payroll_request_approval"]);
    expect(requestArgs).toMatchObject({
      p_org: ORG,
      p_month: "2026-10-01",
      p_actor: "u1",
      p_inputs_version: "v1",
      p_status: "approval_president",
      p_senmu_approver: null,
      p_president_approver: "pres",
    });
    expect(events).toEqual(["request"]);
  });

  it("판 읽기가 실패하면 계산 · 요청 없이 error", async () => {
    versionError = true;
    expect(await requestPayrollApproval("2026-10")).toEqual({ ok: false, reason: "error" });
    expect(order).toEqual(["payroll_month_inputs_version"]);
    expect(events).toHaveLength(0);
  });

  it.each([
    ["stale", "stale"],
    ["conflict", "conflict"],
    ["weird", "error"],
  ])("함수가 %s 를 돌려주면 %s — 기록 없음", async (data, reason) => {
    requestResult = { data, error: null };
    expect(await requestPayrollApproval("2026-10")).toEqual({ ok: false, reason });
    expect(events).toHaveLength(0);
  });

  it("함수 오류(거래 되돌림)는 error — 기록 없음", async () => {
    requestResult = { data: null, error: { message: "boom" } };
    expect(await requestPayrollApproval("2026-10")).toEqual({ ok: false, reason: "error" });
    expect(events).toHaveLength(0);
  });
});
