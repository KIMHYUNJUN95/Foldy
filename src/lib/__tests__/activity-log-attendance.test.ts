import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "./fake-supabase";

/** 활동 로그(docs/product/57) 3단계 B — 연차 승인(성공 · 실패 모두) · 출근(응답 뒤 한 줄). 회사 · 사람은 서버 세션에서만. */
const state = vi.hoisted(() => ({
  log: vi.fn(async (entry: Record<string, unknown>) => void entry),
  after: vi.fn(async (entry: Record<string, unknown>) => void entry),
  approve: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/activity-log", () => ({ logActivity: state.log, logActivityAfterResponse: state.after }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => ({
    organization: { id: "org-1" },
    user: { id: "user-1", name: "Kim", preferredLanguage: "ko" },
    capabilities: [],
  }),
  hasOrganizationContext: (s: { organization: { id: string } }) => s.organization.id !== "platform",
}));
vi.mock("@/lib/admin-page-auth", () => ({
  requireAdminPageSession: async () => ({ organization: { id: "org-1" }, user: { id: "approver-1" } }),
}));
vi.mock("@/lib/annual-leave-approvals-server", () => ({
  approveLeaveRequestForApprover: (...args: unknown[]) => state.approve(...args),
  cancelApprovedLeaveForApprover: vi.fn(),
  isSessionLeaveApprover: vi.fn(),
  rejectLeaveRequestForApprover: vi.fn(),
}));
vi.mock("@/lib/attendance-trusted-device", () => ({
  rememberTrustedDevice: vi.fn(async () => undefined),
  resolveTrustedDevice: vi.fn(async () => null),
}));

let fake: ReturnType<typeof createFakeSupabase>;
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => fake.client }));

import { approveLeaveRequestAction } from "@/app/admin/attendance/leave/actions";
import { submitAttendanceScan } from "@/app/mobile/attendance/actions";

beforeEach(() => {
  state.log.mockClear();
  state.after.mockClear();
  state.approve.mockReset();
  fake = createFakeSupabase({
    attendance_qr_tokens: [{ id: "tok-1", organization_id: "org-1", token: "T", is_active: true, site_id: "site-1" }],
    attendance_sites: [
      {
        id: "site-1",
        organization_id: "org-1",
        is_active: true,
        name: "Site",
        properties: null,
        latitude: 35.0,
        longitude: 139.0,
        allowed_radius_meters: 200,
      },
    ],
    attendance_sessions: [],
    attendance_breaks: [],
    attendance_month_snapshots: [],
    attendance_attempt_logs: [],
  });
});

describe("approveLeaveRequestAction — 활동 로그", () => {
  it("승인하면 attendance_leave_approve 성공 한 줄(초과 사유 글은 넣지 않고 여부만)", async () => {
    state.approve.mockResolvedValue({ ok: true });
    await expect(approveLeaveRequestAction("req-1", "급한 일")).resolves.toEqual({ ok: true });
    expect(state.log).toHaveBeenCalledTimes(1);
    expect(state.log.mock.calls[0][0]).toEqual({
      organizationId: "org-1",
      actorUserId: "approver-1",
      feature: "attendance",
      action: "attendance_leave_approve",
      targetType: "annual_leave_request",
      targetId: "req-1",
      result: "succeeded",
      errorCode: null,
      metadata: { over_balance_override: true },
    });
    expect(JSON.stringify(state.log.mock.calls[0][0])).not.toContain("급한 일");
  });

  it("승인이 막히면 실패 한 줄(errorCode = 이유)", async () => {
    state.approve.mockResolvedValue({ ok: false, error: "self_approval" });
    await expect(approveLeaveRequestAction("req-1")).resolves.toEqual({ ok: false, error: "self_approval" });
    expect(state.log).toHaveBeenCalledTimes(1);
    expect(state.log.mock.calls[0][0]).toMatchObject({ result: "failed", errorCode: "self_approval", metadata: { over_balance_override: false } });
  });
});

describe("submitAttendanceScan — 출근 활동 로그", () => {
  const input = { mode: "in" as const, token: "T", latitude: 35.0, longitude: 139.0, accuracy: 10, gpsError: null };

  it("출근이 들어가면 응답 뒤 attendance_clock_in 한 줄(방금 넣은 근무 id)", async () => {
    const result = await submitAttendanceScan(input);
    expect(result.ok).toBe(true);
    const sessionId = fake.tables.attendance_sessions[0]?.id;
    expect(sessionId).toBeTruthy();
    expect(state.log).not.toHaveBeenCalled();
    expect(state.after).toHaveBeenCalledTimes(1);
    expect(state.after.mock.calls[0][0]).toEqual({
      organizationId: "org-1",
      actorUserId: "user-1",
      feature: "attendance",
      action: "attendance_clock_in",
      targetType: "attendance_session",
      targetId: sessionId,
      metadata: { site_id: "site-1", trusted_device: false },
    });
  });

  it("범위 밖이면 출근 로그 없음(시도 기록은 따로)", async () => {
    const result = await submitAttendanceScan({ ...input, latitude: 36.0 });
    expect(result.ok).toBe(false);
    expect(state.after).not.toHaveBeenCalled();
  });
});
