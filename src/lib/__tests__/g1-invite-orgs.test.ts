import { beforeEach, describe, expect, it, vi } from "vitest";
import { createComplaintsFakeDb } from "./complaints-fake-db";

// 0-G G1(2026-12-08 · 재검토 3 2026-12-09) — 초대 코드 「모든 회사」 갈래는 없앴다. 운영자도 활성 멤버 회사 안에서만
// 관리한다(G-D1 고침). 판정은 사용자 관리 메뉴 · 문 · 액션과 같은 `canManageUsersInOrg`. 17e §5-1.
const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => state.db }));
vi.mock("@/lib/user-management-access", async () => {
  // 서버 판정 흉내 — 가짜 표에서 그 회사 멤버십 · platform_admins 를 읽어 **진짜 순수 판정** `canManageUsersInOrg` 에 넘긴다.
  const { canManageUsersInOrg } = await import("@/lib/user-management-gate");
  return {
    actorCanManageUsersInOrg: async (userId: string, _role: string, orgId: string) => {
      const db = state.db as { __memberships: Array<Record<string, unknown>>; __platformAdmins: Array<Record<string, unknown>> };
      const membership = db.__memberships.find((m) => m.user_id === userId && m.organization_id === orgId && m.status === "active");
      const platformOperator = db.__platformAdmins.some((p) => p.user_id === userId && p.is_active);
      return canManageUsersInOrg({ orgRole: (membership?.role as never) ?? null, granted: false, denied: false, platformOperator });
    },
  };
});

import { listManageableOrganizations, selectableInviteRoles } from "@/lib/invite-codes-server";

const A = "00000000-0000-4000-8000-0000000000a1";
const B = "00000000-0000-4000-8000-0000000000b1";

const C = "00000000-0000-4000-8000-0000000000c1";

beforeEach(() => {
  const memberships = [
    { id: "m1", organization_id: A, user_id: "boss", role: "owner", status: "active" },
    { id: "m-op-a", organization_id: A, user_id: "op", role: "office_admin", status: "active" },
    { id: "m-op-c", organization_id: C, user_id: "op", role: "staff", status: "suspended" },
  ];
  const platformAdmins = [
    { id: "pa-op", user_id: "op", role: "developer_super_admin", is_active: true },
    { id: "pa-lone", user_id: "lone", role: "developer_super_admin", is_active: true },
  ];
  const fake = createComplaintsFakeDb({
    tables: {
      organizations: [
        { id: A, name: "A", slug: "a", status: "active", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" },
        { id: B, name: "B", slug: "b", status: "active", created_at: "2026-02-01T00:00:00Z", updated_at: "2026-02-01T00:00:00Z" },
        { id: C, name: "C", slug: "c", status: "active", created_at: "2026-03-01T00:00:00Z", updated_at: "2026-03-01T00:00:00Z" },
      ],
      memberships,
      platform_admins: platformAdmins,
    },
  });
  state.db = Object.assign(fake.client as object, { __memberships: memberships, __platformAdmins: platformAdmins });
});

// 0-G G1 재검토 3(2026-12-09) — 운영자도 「모든 회사」가 아니라 **활성 멤버인 회사**만(메뉴 · 문 · 액션과 같은 `canManageUsersInOrg`).
describe("listManageableOrganizations — 활성 멤버 회사만", () => {
  it("운영자 아닌 대표는 초대 코드 회사 목록이 자기 회사만", async () => {
    const orgs = await listManageableOrganizations("boss", "owner");
    expect(orgs.map((o) => o.id)).toEqual([A]);
  });
  it("운영자는 활성 멤버인 회사만(멤버 아닌 B · 정지된 C 는 없음)", async () => {
    const orgs = await listManageableOrganizations("op", "office_admin");
    expect(orgs.map((o) => o.id)).toEqual([A]);
  });
  it("멤버십 없는 운영자는 빈 목록", async () => {
    expect(await listManageableOrganizations("lone", "office_admin")).toEqual([]);
  });
});

describe("selectableInviteRoles — 개발자 갈래 없음", () => {
  it("대표 · 전무만 오피스 관리자 기본 역할까지, 역할 이름 developer_super_admin 은 아래 역할만", () => {
    expect(selectableInviteRoles("owner")).toContain("office_admin");
    expect(selectableInviteRoles("senior_managing_director")).toContain("office_admin");
    expect(selectableInviteRoles("developer_super_admin")).not.toContain("office_admin");
  });
});
