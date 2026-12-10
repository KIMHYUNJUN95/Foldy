import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultTierForRole } from "@/config/capabilities";
import type { OrganizationRole } from "@/config/roles";
import type { IdentityMembershipRow, IdentityRows } from "@/lib/identity-rows";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({
  session: null as null | { organization: { id: string }; user: { id: string } },
  onboardingStatus: "ready" as string,
  identity: null as unknown as IdentityRows,
  profileUpdates: [] as Array<{ values: Record<string, unknown>; id: unknown }>,
  audits: [] as Array<Record<string, unknown>>,
  profileUpdateError: null as null | { message: string },
  revalidated: [] as unknown[][],
}));

vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => void h.revalidated.push(args) }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => h.session,
}));
vi.mock("@/lib/identity-rows", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/identity-rows")>()),
  getIdentityRows: async () => h.identity,
}));
vi.mock("@/lib/onboarding", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/onboarding")>()),
  getOnboardingState: async () => ({ status: h.onboardingStatus }),
}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    from: (table: string) => ({
      update: (values: Record<string, unknown>) => ({
        eq: async (_col: string, id: unknown) => {
          if (table === "profiles") h.profileUpdates.push({ values, id });
          return { error: table === "profiles" ? h.profileUpdateError : null };
        },
      }),
      insert: async (row: Record<string, unknown>) => {
        if (table === "audit_logs") h.audits.push(...(Array.isArray(row) ? row : [row])); // 활동 로그는 배열로 넣는다
        return { error: null };
      },
    }),
  }),
}));

import { switchOrganization } from "@/actions/organization-switch";

const USER = "11111111-1111-4111-8111-111111111111";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function membership(
  organizationId: string,
  role: IdentityMembershipRow["role"],
  status = "active",
  orgStatus = "active",
): IdentityMembershipRow {
  return {
    organization_id: organizationId,
    role,
    tier: defaultTierForRole(role as OrganizationRole),
    status,
    joined_at: "2026-01-01T00:00:00Z",
    organizations: { id: organizationId, name: "Org", status: orgStatus },
  };
}

function setMemberships(memberships: IdentityMembershipRow[], platformAdminRole: IdentityRows["platformAdminRole"] = null) {
  h.identity = {
    profile: {
      id: USER,
      name: "User",
      birth_date: "1990-01-01",
      gender: null,
      phone_number: "+81-90-1234-5678",
      preferred_language: "ko",
      last_used_organization_id: A,
    },
    platformAdminRole,
    memberships,
  };
}

const logs: string[] = [];

beforeEach(() => {
  h.session = { organization: { id: A }, user: { id: USER } };
  h.onboardingStatus = "ready";
  h.profileUpdates = [];
  h.audits = [];
  h.profileUpdateError = null;
  h.revalidated = [];
  logs.length = 0;
  for (const level of ["log", "warn", "error", "info"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void logs.push(JSON.stringify(args)));
  }
  setMemberships([membership(A, "owner"), membership(B, "part_time_staff")]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function expectNoWrite() {
  expect(h.profileUpdates).toEqual([]);
  expect(h.audits).toEqual([]);
  expect(h.revalidated).toEqual([]);
}

describe("switchOrganization — 거절", () => {
  it("uuid 가 아니면 invalid", async () => {
    for (const bad of ["", "not-a-uuid", `${B}x`, "' or 1=1 --"]) {
      expect(await switchOrganization({ organizationId: bad })).toEqual({ ok: false, error: "invalid" });
    }
    expect(await switchOrganization(null as unknown as { organizationId: string })).toEqual({ ok: false, error: "invalid" });
    expectNoWrite();
  });

  it("로그인 안 됨 → forbidden", async () => {
    h.session = null;
    expect(await switchOrganization({ organizationId: B })).toEqual({ ok: false, error: "forbidden" });
    expectNoWrite();
  });

  it("온보딩이 ready 가 아님(계정 정지 등) → forbidden", async () => {
    h.onboardingStatus = "disabled";
    expect(await switchOrganization({ organizationId: B })).toEqual({ ok: false, error: "forbidden" });
    expectNoWrite();
  });

  it("소속이 아닌 회사 → forbidden", async () => {
    expect(await switchOrganization({ organizationId: C })).toEqual({ ok: false, error: "forbidden" });
    expectNoWrite();
  });

  it("정지된 소속 → forbidden", async () => {
    setMemberships([membership(A, "owner"), membership(B, "staff", "suspended")]);
    expect(await switchOrganization({ organizationId: B })).toEqual({ ok: false, error: "forbidden" });
    expectNoWrite();
  });

  it("회사가 정지 · 보관 → forbidden", async () => {
    for (const orgStatus of ["suspended", "archived"]) {
      setMemberships([membership(A, "owner"), membership(B, "staff", "active", orgStatus)]);
      expect(await switchOrganization({ organizationId: B })).toEqual({ ok: false, error: "forbidden" });
    }
    expectNoWrite();
  });

  it("플랫폼 운영자라도 소속 없는 회사는 forbidden(대리 보기는 0-G)", async () => {
    setMemberships([membership(A, "owner")], "developer_super_admin");
    expect(await switchOrganization({ organizationId: C })).toEqual({ ok: false, error: "forbidden" });
    expectNoWrite();
  });
});

describe("switchOrganization — 정상", () => {
  it("프로필 갱신 + 감사 기록 + revalidatePath + 새 회사 역할의 도착 화면", async () => {
    expect(await switchOrganization({ organizationId: B })).toEqual({ ok: true, landing: "/mobile" });
    expect(h.profileUpdates).toEqual([{ values: { last_used_organization_id: B }, id: USER }]);
    expect(h.revalidated).toEqual([["/", "layout"]]);
    expect(h.audits).toEqual([
      expect.objectContaining({
        feature: "users",
        organization_id: B,
        actor_user_id: USER,
        action: "organization.switch",
        target_type: "organization",
        target_id: B,
        metadata: {},
      }),
    ]);
  });

  it("관리자 역할 회사로 → /admin", async () => {
    h.session = { organization: { id: B }, user: { id: USER } };
    expect(await switchOrganization({ organizationId: A })).toEqual({ ok: true, landing: "/admin" });
  });

  it("플랫폼 운영자도 바꾼 회사의 멤버십 역할로 도착한다(0-G G1 — 운영자 역할이 이기지 않음)", async () => {
    setMemberships([membership(A, "owner"), membership(B, "part_time_staff")], "developer_super_admin");
    expect(await switchOrganization({ organizationId: B })).toEqual({ ok: true, landing: "/mobile" });
  });

  it("프로필 갱신 실패 → failed, revalidate · 감사 없음", async () => {
    h.profileUpdateError = { message: "db down" };
    expect(await switchOrganization({ organizationId: B })).toEqual({ ok: false, error: "failed" });
    expect(h.audits).toEqual([]);
    expect(h.revalidated).toEqual([]);
  });
});
