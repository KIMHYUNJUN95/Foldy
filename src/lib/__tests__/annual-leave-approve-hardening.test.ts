// 연차 승인 점검 수정(2026-11-11) — 자기 승인 금지(M6) · 잔여 초과는 사유 필수(M7) · 한 거래 승인 함수(M8) ·
// 승인 때 자격 다시 확인(LOW) · 플랫폼 관리자 도장 칸(LOW).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "./fake-supabase";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/tokyo-date", () => ({ tokyoToday: () => "2026-11-11" }));
const caps = vi.hoisted(() => ({ value: ["leave.approve"] as string[] }));
vi.mock("@/lib/capabilities-server", () => ({ memberCapabilities: async () => caps.value }));

let fake: ReturnType<typeof createFakeSupabase>;
let rpcResults: string[];
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => client() }));

let failHistory = false;
// 고용 형태 이력 읽기 실패 흉내 — 어떤 체인이든 마지막에 오류를 돌려준다(0-J J3d).
function failingQuery(): unknown {
  const result = { data: null, error: { message: "boom" } };
  const q: unknown = new Proxy(() => undefined, {
    get: (_t, prop) => (prop === "then" ? (res: (v: unknown) => unknown) => res(result) : () => q),
  });
  return q;
}

function client() {
  return {
    ...fake.client,
    from: (table: string) => (failHistory && table === "employment_type_history" ? failingQuery() : fake.client.from(table)),
    rpc: async (name: string, args: unknown) => {
      fake.rpcCalls.push({ name, args });
      return { data: rpcResults.shift() ?? "ok", error: null };
    },
  };
}

const ORG = "org-1";
const APPLICANT = "user-1";
const APPROVER = "approver-1";
const session = (userId: string) =>
  ({ organization: { id: ORG }, user: { id: userId } }) as unknown as import("@/lib/session").AppSession;

function request(overrides: Record<string, unknown> = {}) {
  return {
    id: "req-1",
    organization_id: ORG,
    user_id: APPLICANT,
    applicant_name: "Kim",
    leave_type: "paid",
    start_date: "2026-11-20",
    end_date: "2026-11-22",
    duration_unit: "full",
    days_count: 3,
    status: "requested",
    ...overrides,
  };
}

beforeEach(() => {
  caps.value = ["leave.approve"];
  rpcResults = [];
  failHistory = false;
  fake = createFakeSupabase({
    platform_admins: [],
    memberships: [
      { organization_id: ORG, user_id: APPLICANT, status: "active", tier: "manager" },
      { organization_id: ORG, user_id: APPROVER, status: "active", tier: "admin" },
    ],
    profiles: [{ id: APPLICANT, hire_date: "2020-01-15" }],
    // 기준일 2026-11-01 잔여 5일(2026-07-15 부여분 소멸일 2028-07-15).
    annual_leave_baselines: [
      { organization_id: ORG, user_id: APPLICANT, base_amount: 5, bonus_amount: 0, baseline_date: "2026-11-01", confirmed_at: "x" },
    ],
    annual_leave_requests: [request()],
  });
});

describe("approveLeaveRequestForApprover", () => {
  it("M6 — 자기 신청은 다른 결재자가 있으면 승인할 수 없다(DB 함수가 not_sole → self_approval)", async () => {
    const { approveLeaveRequestForApprover } = await import("../annual-leave-approvals-server");
    rpcResults = ["not_sole"];
    expect(await approveLeaveRequestForApprover(session(APPLICANT), "req-1")).toEqual({ ok: false, error: "self_approval" });
    // 자기 신청은 일반 승인 함수를 절대 부르지 않는다 — 어드민 혼자 함수만.
    expect(fake.rpcCalls.map((c) => c.name)).toEqual(["approve_annual_leave_request_sole_admin"]);
    expect(fake.tables.annual_leave_requests[0].status).toBe("requested");
  });

  it("M6 — 신청자가 승인 권한이 없으면(not_approver) 역시 self_approval", async () => {
    const { approveLeaveRequestForApprover } = await import("../annual-leave-approvals-server");
    rpcResults = ["not_approver"];
    expect(await approveLeaveRequestForApprover(session(APPLICANT), "req-1")).toEqual({ ok: false, error: "self_approval" });
  });

  it("0-J J3c — 어드민 혼자인 회사의 자기 신청은 혼자 함수로 승인되고 soleAdminSelf 를 돌려준다", async () => {
    const { approveLeaveRequestForApprover } = await import("../annual-leave-approvals-server");
    rpcResults = ["ok"];
    expect(await approveLeaveRequestForApprover(session(APPLICANT), "req-1")).toEqual({ ok: true, soleAdminSelf: true });
    expect(fake.rpcCalls).toHaveLength(1);
    expect(fake.rpcCalls[0]).toMatchObject({
      name: "approve_annual_leave_request_sole_admin",
      args: { p_organization_id: ORG, p_request_id: "req-1", p_actor_user_id: APPLICANT, p_expected_used_days: 0 },
    });
  });

  it("0-J J3c — 자기 신청은 혼자 함수가 없으면(마이그레이션 전) 예전 방식으로 승인하지 않는다(닫힌 쪽)", async () => {
    const { approveLeaveRequestForApprover } = await import("../annual-leave-approvals-server");
    const base = client();
    const missing = {
      ...base,
      rpc: async (name: string, args: unknown) => {
        fake.rpcCalls.push({ name, args });
        return { data: null, error: { code: "PGRST202", message: `Could not find the function public.${name}` } };
      },
    };
    const svc = await import("@/lib/supabase/service");
    const spy = vi.spyOn(svc, "getSupabaseServiceClient").mockReturnValue(missing as never);
    const result = await approveLeaveRequestForApprover(session(APPLICANT), "req-1");
    spy.mockRestore();
    expect(result.ok).toBe(false);
    expect(fake.rpcCalls.map((c) => c.name)).toEqual(["approve_annual_leave_request_sole_admin"]);
    expect(fake.tables.annual_leave_requests[0].status).toBe("requested");
  });

  // 제출 때 자동 본인 승인 — 다른 승인 조건(시급 제외 · 기준 잔여 · 잔여 초과)에 걸리면 함수까지 가지 않고 대기 그대로.
  it.each([
    ["승인 조건 모두 통과 · 함수 ok", {}, ["ok"], true, null, 1],
    ["다른 결재자 있음 · 함수 not_sole", {}, ["not_sole"], false, "not_sole", 1],
    ["시급 직원(고용 형태 이력 hourly)", { hourly: true }, [], false, "hourly_excluded", 0],
    ["기준 잔여 없음", { noBaseline: true }, [], false, "baseline_required", 0],
    ["잔여 초과(10일 > 5일)", { days: 10 }, [], false, "over_balance", 0],
  ] as const)("trySoleAdminSelfApproval — %s", async (_label, opts, results, approved, reason, calls) => {
    const { trySoleAdminSelfApproval } = await import("../annual-leave-approvals-server");
    const o = opts as { hourly?: boolean; noBaseline?: boolean; days?: number };
    if (o.hourly) fake.tables.employment_type_history = [{ organization_id: ORG, user_id: APPLICANT, employment_type: "hourly", effective_from: "2020-01-01", effective_to: null }];
    if (o.noBaseline) fake.tables.annual_leave_baselines = [];
    if (o.days) {
      fake.tables.annual_leave_requests[0].days_count = o.days;
      fake.tables.annual_leave_requests[0].end_date = "2026-11-29";
    }
    rpcResults = [...results];
    const svc = await import("@/lib/supabase/service");
    const result = await trySoleAdminSelfApproval(svc.getSupabaseServiceClient(), ORG, "req-1", APPLICANT);
    expect(result.approved).toBe(approved);
    expect(result.reason).toBe(reason);
    expect(fake.rpcCalls).toHaveLength(calls);
  });

  it("수정 1차 — 대신 신청(낸 사람 ≠ 신청자)은 함수까지 가지 않고 대기 그대로", async () => {
    const { trySoleAdminSelfApproval } = await import("../annual-leave-approvals-server");
    rpcResults = ["ok"];
    const svc = await import("@/lib/supabase/service");
    const result = await trySoleAdminSelfApproval(svc.getSupabaseServiceClient(), ORG, "req-1", APPROVER);
    expect(result).toEqual({ approved: false, reason: "not_self" });
    expect(fake.rpcCalls).toHaveLength(0);
    expect(fake.tables.annual_leave_requests[0].status).toBe("requested");
  });

  it("잔여 안이면 사유 없이 한 거래 승인 함수를 부른다(사용 합 · 도장 칸 같이)", async () => {
    const { approveLeaveRequestForApprover } = await import("../annual-leave-approvals-server");
    expect(await approveLeaveRequestForApprover(session(APPROVER), "req-1")).toEqual({ ok: true });
    expect(fake.rpcCalls).toEqual([
      {
        name: "approve_annual_leave_request_atomic",
        args: {
          p_organization_id: ORG,
          p_request_id: "req-1",
          p_actor_user_id: APPROVER,
          p_override_reason: null,
          p_expected_used_days: 0,
        },
      },
    ]);
  });

  it("M7 — 잔여를 넘으면 사유 없이는 over_balance, 사유가 있으면 그 사유로 승인", async () => {
    const { approveLeaveRequestForApprover } = await import("../annual-leave-approvals-server");
    fake.tables.annual_leave_requests = [
      request({ id: "old", status: "approved", days_count: 4, start_date: "2026-11-05", end_date: "2026-11-08" }),
      request(),
    ];
    expect(await approveLeaveRequestForApprover(session(APPROVER), "req-1")).toEqual({ ok: false, error: "over_balance" });
    expect(await approveLeaveRequestForApprover(session(APPROVER), "req-1", { overrideReason: "   " })).toEqual({
      ok: false,
      error: "over_balance",
    });
    expect(fake.rpcCalls).toHaveLength(0);

    expect(await approveLeaveRequestForApprover(session(APPROVER), "req-1", { overrideReason: " 대표 승인 " })).toEqual({
      ok: true,
    });
    expect(fake.rpcCalls[0].args).toMatchObject({ p_override_reason: "대표 승인", p_expected_used_days: 4 });
  });

  it("M8 — 그 사이 다른 승인이 먼저 들어가면(stale) 다시 계산해 한 번 더 부른다", async () => {
    const { approveLeaveRequestForApprover } = await import("../annual-leave-approvals-server");
    rpcResults = ["stale", "ok"];
    expect(await approveLeaveRequestForApprover(session(APPROVER), "req-1")).toEqual({ ok: true });
    expect(fake.rpcCalls).toHaveLength(2);
  });

  it("겹침은 함수가 거절한 그대로 돌려준다", async () => {
    const { approveLeaveRequestForApprover } = await import("../annual-leave-approvals-server");
    rpcResults = ["overlap"];
    expect(await approveLeaveRequestForApprover(session(APPROVER), "req-1")).toEqual({ ok: false, error: "overlap" });
  });

  it("LOW — 승인 때 자격을 다시 본다(기준 잔여 없음 · 시급직)", async () => {
    const { approveLeaveRequestForApprover } = await import("../annual-leave-approvals-server");
    fake.tables.annual_leave_baselines = [];
    expect(await approveLeaveRequestForApprover(session(APPROVER), "req-1")).toEqual({ ok: false, error: "baseline_required" });
    fake.tables.employment_type_history = [{ organization_id: ORG, user_id: APPLICANT, employment_type: "hourly", effective_from: "2020-01-01", effective_to: null }];
    expect(await approveLeaveRequestForApprover(session(APPROVER), "req-1")).toEqual({ ok: false, error: "hourly_excluded" });
  });

  // 0-J J3d — 시급 판정은 역할이 아니라 고용 형태 이력, 휴가 **시작일**에 유효한 줄로.
  it("J3d — 달 중간에 시급으로 바뀐 사람: 바뀌기 전 휴가는 승인 · 바뀐 뒤 휴가는 hourly_excluded", async () => {
    const { approveLeaveRequestForApprover } = await import("../annual-leave-approvals-server");
    fake.tables.employment_type_history = [
      { organization_id: ORG, user_id: APPLICANT, employment_type: "salaried", effective_from: "2020-01-15", effective_to: "2026-11-15" },
      { organization_id: ORG, user_id: APPLICANT, employment_type: "hourly", effective_from: "2026-11-16", effective_to: null },
    ];
    fake.tables.annual_leave_requests = [
      request({ id: "before", start_date: "2026-11-10", end_date: "2026-11-10", days_count: 1 }),
      request({ id: "after", start_date: "2026-11-20", end_date: "2026-11-20", days_count: 1 }),
    ];
    expect(await approveLeaveRequestForApprover(session(APPROVER), "after")).toEqual({ ok: false, error: "hourly_excluded" });
    expect(await approveLeaveRequestForApprover(session(APPROVER), "before")).toEqual({ ok: true });
  });

  it("J3d — 그날 정직원 이력이면 승인, 다른 회사 이력은 보지 않는다", async () => {
    const { approveLeaveRequestForApprover } = await import("../annual-leave-approvals-server");
    fake.tables.employment_type_history = [
      { organization_id: "other-org", user_id: APPLICANT, employment_type: "hourly", effective_from: "2020-01-01", effective_to: null },
      { organization_id: ORG, user_id: APPLICANT, employment_type: "salaried", effective_from: "2026-01-01", effective_to: null },
    ];
    expect(await approveLeaveRequestForApprover(session(APPROVER), "req-1")).toEqual({ ok: true });
  });

  it("J3d — 고용 형태 이력 읽기가 실패하면 approve_failed(승인하지 않는다)", async () => {
    const { approveLeaveRequestForApprover } = await import("../annual-leave-approvals-server");
    failHistory = true;
    expect(await approveLeaveRequestForApprover(session(APPROVER), "req-1")).toEqual({ ok: false, error: "approve_failed" });
    expect(fake.tables.annual_leave_requests[0].status).toBe("requested");
  });

  // 0-G G1: 운영자 따로 열기 없앰 — 운영자도 `memberCapabilities`(멤버십 + platformBypass)가 준 `leave.approve` 로만 승인한다.
  it("LOW — 운영자도 leave.approve 가 없으면 막는다(platform_admins 만으로 통과 안 함)", async () => {
    const { approveLeaveRequestForApprover } = await import("../annual-leave-approvals-server");
    caps.value = [];
    fake.tables.platform_admins = [{ id: "pa", user_id: "dev-1", is_active: true }];
    expect(await approveLeaveRequestForApprover(session("dev-1"), "req-1")).toEqual({ ok: false, error: "forbidden" });
  });

  it("J6c — leave.approve 로 승인하면 함수에 옛 역할 인자를 보내지 않는다(DB 기본값 null)", async () => {
    const { approveLeaveRequestForApprover } = await import("../annual-leave-approvals-server");
    caps.value = ["leave.approve"];
    expect(await approveLeaveRequestForApprover(session("dev-1"), "req-1")).toEqual({ ok: true });
    expect(fake.rpcCalls[0].args).not.toHaveProperty("p_approved_role");
  });

  it("J6c — 이력이 없으면 정직원으로 보고 승인한다(옛 역할과 관계없이)", async () => {
    const { approveLeaveRequestForApprover } = await import("../annual-leave-approvals-server");
    fake.tables.employment_type_history = [];
    expect(await approveLeaveRequestForApprover(session(APPROVER), "req-1")).toEqual({ ok: true });
  });
});

describe("getAdminLeaveApprovalDetail — 넘침 일수", () => {
  it("화면이 따로 계산하지 않게 서버가 승인 판정과 같은 넘침 일수를 내려준다", async () => {
    const { getAdminLeaveApprovalDetail } = await import("../annual-leave-approvals-server");
    fake.tables.annual_leave_requests = [
      request({ id: "old", status: "approved", days_count: 4, start_date: "2026-11-05", end_date: "2026-11-08" }),
      request(),
    ];
    const detail = await getAdminLeaveApprovalDetail(session(APPROVER), "req-1");
    expect(detail?.overBalance).toBe(true);
    expect(detail?.overflowDays).toBe(2);
  });
});

describe("잔여와 무관한 종류(경조 · 기타)", () => {
  it("p_expected_used_days 를 보내지 않아(null) 동시 유급 승인에 걸려 stale 로 실패하지 않는다", async () => {
    const { approveLeaveRequestForApprover } = await import("../annual-leave-approvals-server");
    fake.tables.annual_leave_requests = [request({ leave_type: "other" })];
    expect(await approveLeaveRequestForApprover(session(APPROVER), "req-1")).toEqual({ ok: true });
    expect(fake.rpcCalls[0].args).toMatchObject({ p_expected_used_days: null });
  });
});

describe("기준 잔여는 승인 한 번에 한 번만 읽는다(성능)", () => {
  it("annual_leave_baselines 읽기 1번", async () => {
    const { approveLeaveRequestForApprover } = await import("../annual-leave-approvals-server");
    const origFrom = fake.client.from;
    let baselineReads = 0;
    fake.client.from = ((t: string) => {
      if (t === "annual_leave_baselines") baselineReads += 1;
      return origFrom(t);
    }) as typeof fake.client.from;
    expect(await approveLeaveRequestForApprover(session(APPROVER), "req-1")).toEqual({ ok: true });
    expect(baselineReads).toBe(1);
  });
});

describe("결재 큐 요약 — 대기 건마다 따로 읽지 않는다(성능)", () => {
  it("대기 3건이어도 기준 잔여 읽기 1번, 넘는 신청자 이름은 그대로 찾는다", async () => {
    const { getAdminLeaveQueue } = await import("../annual-leave-approvals-server");
    fake.tables.profiles.push({ id: "user-2", hire_date: "2020-01-15" });
    fake.tables.memberships.push({ organization_id: ORG, user_id: "user-2", status: "active", tier: "manager" });
    fake.tables.annual_leave_baselines.push({
      organization_id: ORG, user_id: "user-2", base_amount: 1, bonus_amount: 0, baseline_date: "2026-11-01", confirmed_at: "x",
    });
    fake.tables.annual_leave_requests = [
      request({ id: "a", days_count: 1, start_date: "2026-11-20", end_date: "2026-11-20" }),
      request({ id: "b", days_count: 1, start_date: "2026-11-21", end_date: "2026-11-21" }),
      request({ id: "c", user_id: "user-2", applicant_name: "Lee", days_count: 3 }),
    ];
    const origFrom = fake.client.from;
    let baselineReads = 0;
    fake.client.from = ((t: string) => {
      if (t === "annual_leave_baselines") baselineReads += 1;
      return origFrom(t);
    }) as typeof fake.client.from;
    const res = await getAdminLeaveQueue(session(APPROVER), { statusGroup: "pending" });
    expect(res.summary.balanceWarningName).toBe("Lee");
    expect(baselineReads).toBe(1);
  });
});
