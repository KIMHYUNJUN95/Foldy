// 0-J J3d — 휴가 신청(모바일 · 관리자 대리)의 시급 판정은 오늘이 아니라 휴가 **시작일**의 고용 형태로,
// 이력 읽기 실패는 read_failed, 관리자 대리 신청은 날짜를 먼저 다듬어 잘못된 날짜면 시급 판정 전에 invalid_dates.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "./fake-supabase";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/tokyo-date", async () => {
  const actual = await vi.importActual<typeof import("@/lib/tokyo-date")>("@/lib/tokyo-date");
  return { ...actual, tokyoToday: () => "2026-11-11" };
});
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => ({
    organization: { id: ORG },
    user: { id: USER, role: "manager", name: "Kim", preferredLanguage: "ko" },
  }),
  hasOrganizationContext: () => true,
}));

const ORG = "org-1";
const USER = "user-1";
let fake: ReturnType<typeof createFakeSupabase>;
let failHistory = false;
let historyReads = 0;
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => client() }));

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
    from: (table: string) => {
      if (table === "employment_type_history") {
        historyReads += 1;
        if (failHistory) return failingQuery();
      }
      return fake.client.from(table);
    },
  };
}

// 오늘(2026-11-11)은 정직원, 2026-11-16 부터 시급 — 「오늘」로 판정하면 시급을 놓친다.
const SALARIED_THEN_HOURLY = [
  { organization_id: ORG, user_id: USER, employment_type: "salaried", effective_from: "2020-01-15", effective_to: "2026-11-15" },
  { organization_id: ORG, user_id: USER, employment_type: "hourly", effective_from: "2026-11-16", effective_to: null },
];
// 반대로 오늘은 시급, 2026-11-16 부터 정직원 — 「오늘」로 판정하면 잘못 막는다.
const HOURLY_THEN_SALARIED = [
  { organization_id: ORG, user_id: USER, employment_type: "hourly", effective_from: "2020-01-15", effective_to: "2026-11-15" },
  { organization_id: ORG, user_id: USER, employment_type: "salaried", effective_from: "2026-11-16", effective_to: null },
];

beforeEach(() => {
  failHistory = false;
  historyReads = 0;
  fake = createFakeSupabase({
    memberships: [{ organization_id: ORG, user_id: USER, status: "active", role: "manager" }],
    profiles: [{ id: USER, name: "Kim", hire_date: "2020-01-15" }],
    annual_leave_baselines: [],
    employment_type_history: [],
  });
});

const mobileInput = (startDate: string) => ({
  leaveType: "paid",
  startDate,
  endDate: startDate,
  durationUnit: "full",
  reason: "r",
  emergencyContact: "e",
});

describe("모바일 신청 — 시작일 기준", () => {
  it("오늘은 정직원이어도 시작일에 시급이면 hourly_excluded", async () => {
    const { submitLeaveRequestAction } = await import("@/app/mobile/attendance/leave/actions");
    fake.tables.employment_type_history = SALARIED_THEN_HOURLY;
    expect(await submitLeaveRequestAction(mobileInput("2026-11-20"))).toEqual({ ok: false, error: "hourly_excluded" });
  });

  it("오늘은 시급이어도 시작일에 정직원이면 시급으로 막지 않는다(다음 검사 baseline_required 로 감)", async () => {
    const { submitLeaveRequestAction } = await import("@/app/mobile/attendance/leave/actions");
    fake.tables.employment_type_history = HOURLY_THEN_SALARIED;
    expect(await submitLeaveRequestAction(mobileInput("2026-11-20"))).toEqual({ ok: false, error: "baseline_required" });
  });

  it("고용 형태 이력 읽기가 실패하면 read_failed", async () => {
    const { submitLeaveRequestAction } = await import("@/app/mobile/attendance/leave/actions");
    failHistory = true;
    expect(await submitLeaveRequestAction(mobileInput("2026-11-20"))).toEqual({ ok: false, error: "read_failed" });
  });
});

describe("관리자 대리 신청 — 날짜를 먼저 다듬고 시작일 기준", () => {
  const session = { organization: { id: ORG }, user: { id: "admin-1" } } as unknown as import("@/lib/session").AppSession;
  const adminInput = (startDate: string) => ({
    targetUserId: USER,
    leaveType: "paid" as const,
    startDate,
    endDate: startDate,
    durationUnit: "full" as const,
    reason: "r",
    emergencyContact: "e",
  });

  it("잘못된 날짜는 시급 판정(이력 읽기) 전에 invalid_dates", async () => {
    const { createAdminLeaveRequest } = await import("../annual-leave-admin-server");
    failHistory = true;
    expect(await createAdminLeaveRequest(session, adminInput("2026-13-40"))).toEqual({ ok: false, error: "invalid_dates" });
    expect(historyReads).toBe(0);
  });

  it("오늘은 정직원이어도 시작일에 시급이면 hourly_excluded", async () => {
    const { createAdminLeaveRequest } = await import("../annual-leave-admin-server");
    fake.tables.employment_type_history = SALARIED_THEN_HOURLY;
    expect(await createAdminLeaveRequest(session, adminInput("2026-11-20"))).toEqual({ ok: false, error: "hourly_excluded" });
  });

  it("고용 형태 이력 읽기가 실패하면 read_failed", async () => {
    const { createAdminLeaveRequest } = await import("../annual-leave-admin-server");
    failHistory = true;
    expect(await createAdminLeaveRequest(session, adminInput("2026-11-20"))).toEqual({ ok: false, error: "read_failed" });
  });
});
