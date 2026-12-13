import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * J5 ①② 리뷰(2026-12-11) — 고용 형태는 그 회사 `payroll.view` 가 있을 때만 읽는다.
 * RLS(`employment_type_history` = 본인 또는 can_view_payroll)보다 화면이 넓게 보여 주지 않게, 권한이 없으면 서버가 아예 안 읽고
 * `employment = null` · `canViewEmployment = false`(본인 줄도 숨김 — 단순하게).
 */

vi.mock("server-only", () => ({}));

const ORG = "org-1";
const memberships = [
  { id: "m1", organization_id: ORG, user_id: "u-self", role: "manager", tier: "manager", status: "active", joined_at: null, created_at: "2026-12-01", updated_at: "2026-12-01", team_id: null },
  { id: "m2", organization_id: ORG, user_id: "u-other", role: "staff", tier: "staff", status: "active", joined_at: null, created_at: "2026-12-02", updated_at: "2026-12-02", team_id: null },
];

function query(rows: unknown[]) {
  const q = {
    select: () => q,
    order: () => q,
    eq: () => q,
    in: () => q,
    then: (resolve: (v: { data: unknown[]; error: null }) => unknown) => resolve({ data: rows, error: null }),
  };
  return q;
}

vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    from: (table: string) => query(table === "memberships" ? memberships : []),
    auth: { admin: { listUsers: async () => ({ data: { users: [] } }) } },
  }),
}));

const loadEmploymentHistoryByUser = vi.fn(async () =>
  new Map([
    ["u-self", [{ user_id: "u-self", employment_type: "salaried", effective_from: "2026-01-01" }]],
    ["u-other", [{ user_id: "u-other", employment_type: "hourly", effective_from: "2026-03-01" }]],
  ]),
);
vi.mock("@/lib/employment-type-server", () => ({
  EmploymentHistoryReadError: class extends Error {},
  loadEmploymentHistoryByUser: (...args: unknown[]) => loadEmploymentHistoryByUser(...(args as [])),
}));
vi.mock("@/lib/staff-documents/server", () => ({ loadIdDocumentBadges: async () => new Map(), loadCurrentIdDocument: async () => null }));
vi.mock("@/lib/auth-attempt-limit", () => ({ findLockedEmails: async () => new Set() }));
vi.mock("@/lib/teams", () => ({ getOrgTeams: async () => [] }));
vi.mock("@/lib/user-audit", () => ({ loadMemberHistory: async () => [] }));
vi.mock("@/lib/user-management-access", () => ({ readActorRankInOrg: async () => null, readLastAdminInput: async () => null }));

const { loadUserDirectory } = await import("@/lib/user-management-data");

function session(capabilities: string[]) {
  return {
    user: { id: "u-self", preferredLanguage: "ko" },
    organization: { id: ORG },
    capabilities,
  } as unknown as Parameters<typeof loadUserDirectory>[0];
}

describe("loadUserDirectory — 고용 형태는 payroll.view 가 있을 때만", () => {
  beforeEach(() => loadEmploymentHistoryByUser.mockClear());

  it("급여 권한이 없는 매니저: 이력을 읽지 않고 본인 포함 모두 employment = null", async () => {
    const directory = await loadUserDirectory(session(["user.manage"]));
    expect(directory.canViewEmployment).toBe(false);
    expect(loadEmploymentHistoryByUser).not.toHaveBeenCalled();
    expect(directory.members.map((m) => m.employment)).toEqual([null, null]);
  });

  it("payroll.view 가 있으면 값이 들어간다", async () => {
    const directory = await loadUserDirectory(session(["user.manage", "payroll.view"]));
    expect(directory.canViewEmployment).toBe(true);
    expect(loadEmploymentHistoryByUser).toHaveBeenCalledTimes(1);
    const byUser = Object.fromEntries(directory.members.map((m) => [m.userId, m.employment]));
    expect(byUser["u-self"]).toEqual({ type: "salaried", since: "2026-01-01" });
    expect(byUser["u-other"]).toEqual({ type: "hourly", since: "2026-03-01" });
  });
});
