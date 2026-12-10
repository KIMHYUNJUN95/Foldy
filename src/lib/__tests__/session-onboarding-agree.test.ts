import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultTierForRole } from "@/config/capabilities";
import type { OrganizationRole } from "@/config/roles";
import type { IdentityMembershipRow, IdentityRows } from "@/lib/identity-rows";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({ identity: null as unknown as IdentityRows }));

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: async () => ({
    auth: {
      getClaims: async () => ({ data: { claims: { sub: "user-1", email: "u@example.com" } }, error: null }),
      getUser: async () => ({ data: { user: { id: "user-1", email: "u@example.com" } }, error: null }),
    },
  }),
}));
vi.mock("@/lib/supabase/service", () => ({
  // 「첫 플랫폼 운영자 가능?」 세기(needs_membership 때만) — 이미 1명 있다고 둔다.
  getSupabaseServiceClient: () => ({ from: () => ({ select: async () => ({ count: 1, error: null }) }) }),
}));
vi.mock("@/lib/identity-rows", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/identity-rows")>()),
  getIdentityRows: async () => h.identity,
}));

import { getCurrentAppSession } from "@/lib/session";
import { getDefaultRouteForRole, getOnboardingState } from "@/lib/onboarding";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function membership(
  organizationId: string,
  joinedAt: string,
  role: IdentityMembershipRow["role"],
  orgStatus = "active",
): IdentityMembershipRow {
  return {
    organization_id: organizationId,
    role,
    tier: defaultTierForRole(role as OrganizationRole),
    status: "active",
    joined_at: joinedAt,
    organizations: { id: organizationId, name: `org-${organizationId.slice(0, 1)}`, status: orgStatus },
  };
}

function setIdentity(lastUsed: string | null, memberships: IdentityMembershipRow[]) {
  h.identity = {
    profile: {
      id: "user-1",
      name: "User",
      birth_date: "1990-01-01",
      gender: null,
      phone_number: "+81-90-1234-5678",
      preferred_language: "ko",
      last_used_organization_id: lastUsed,
    },
    platformAdminRole: null,
    memberships,
  };
}

// A: 오래된 소속(관리자 → /admin), B: 새 소속(알바 → /mobile)
const oldA = () => membership(A, "2026-01-01T00:00:00Z", "owner");
const newB = (orgStatus = "active") => membership(B, "2026-06-01T00:00:00Z", "part_time_staff", orgStatus);

describe("세션 회사와 온보딩 도착이 같은 회사를 본다", () => {
  beforeEach(() => {
    h.identity = null as unknown as IdentityRows;
  });

  // A(owner → /admin) · B(part_time_staff → /mobile) 역할이 달라서, 도착 주소로 온보딩이 고른 회사를 알 수 있다.
  const landingOf: Record<string, string> = { [A]: "/admin", [B]: "/mobile" };

  it.each([
    ["소속 2개 · last_used = B", B, () => [oldA(), newB()], B],
    ["소속 2개 · last_used = A", A, () => [newB(), oldA()], A],
    ["소속 2개 · last_used 없음(예전 온보딩은 가장 새 소속 B 로 갈렸다)", null, () => [newB(), oldA()], A],
    ["소속 2개 · last_used = 정지된 회사 B", B, () => [oldA(), newB("suspended")], A],
    ["소속 2개 · last_used = 소속 없는 회사", "cccccccc-cccc-4ccc-8ccc-cccccccccccc", () => [newB(), oldA()], A],
  ])("%s", async (_label, lastUsed, rows, expectedOrg) => {
    setIdentity(lastUsed, rows());
    const session = await getCurrentAppSession();
    const state = await getOnboardingState();

    expect(session?.organization.id).toBe(expectedOrg);
    expect(state.status).toBe("ready");
    const landing = state.status === "ready" ? state.redirectTo : null;
    // 온보딩이 고른 회사 = 세션 회사(도착 주소가 그 회사 역할의 것).
    expect(landing).toBe(landingOf[expectedOrg]);
    expect(landing).toBe(getDefaultRouteForRole(session!.user.role));
  });

  it("소속 회사가 전부 정지 · 보관이면 세션 없음 + 온보딩은 「팀 참여」(needs_membership)", async () => {
    setIdentity(A, [membership(A, "2026-01-01T00:00:00Z", "owner", "suspended"), newB("archived")]);
    expect(await getCurrentAppSession()).toBeNull();
    const state = await getOnboardingState();
    expect(state.status).toBe("needs_membership");
  });

  it("세션 organization 에는 id · name 만(회사 status 가 새어 나가지 않음)", async () => {
    setIdentity(A, [oldA()]);
    const session = await getCurrentAppSession();
    expect(session?.organization).toEqual({ id: A, name: "org-a" });
  });
});
