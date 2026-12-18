import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { listSwitchableOrganizations, resolveActiveMembership } from "@/lib/active-organization";
import type { IdentityMembershipRow, IdentityRows } from "@/lib/identity-rows";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function membership(
  organizationId: string,
  joinedAt: string | null,
  overrides: Partial<IdentityMembershipRow> & { orgStatus?: string } = {},
): IdentityMembershipRow {
  const { orgStatus = "active", ...rest } = overrides;
  return {
    organization_id: organizationId,
    tier: "admin",
    teams: { kind: "office" },
    status: "active",
    joined_at: joinedAt,
    organizations: { id: organizationId, name: `org-${organizationId.slice(0, 1)}`, status: orgStatus },
    ...rest,
  };
}

function identity(input: {
  lastUsed?: string | null;
  memberships?: IdentityMembershipRow[];
  platformAdminRole?: IdentityRows["platformAdminRole"];
}): IdentityRows {
  return {
    profile: {
      id: "user-1",
      name: "User",
      birth_date: "1990-01-01",
      gender: null,
      phone_number: "+81-90-0000-0000",
      preferred_language: "ko",
      last_used_organization_id: input.lastUsed ?? null,
    },
    platformAdminRole: input.platformAdminRole ?? null,
    memberships: input.memberships ?? [],
  };
}

const oldA = () => membership(A, "2026-01-01T00:00:00Z", { tier: "admin" });
const newB = () => membership(B, "2026-06-01T00:00:00Z", { tier: "staff", teams: { kind: "field" } });

describe("resolveActiveMembership — 결정 순서", () => {
  it("1. last_used 가 active 소속 · active 회사면 그 회사(B)", () => {
    const result = resolveActiveMembership(identity({ lastUsed: B, memberships: [oldA(), newB()] }));
    expect(result).toMatchObject({ kind: "membership", source: "last_used" });
    expect(result?.kind === "membership" && result.membership.organization_id).toBe(B);
  });

  it("2. last_used 가 탈퇴한 회사(C) → 가장 오래된 active 소속(A)", () => {
    const removedC = membership(C, "2025-01-01T00:00:00Z", { status: "removed" });
    const result = resolveActiveMembership(identity({ lastUsed: C, memberships: [removedC, newB(), oldA()] }));
    expect(result).toMatchObject({ kind: "membership", source: "oldest" });
    expect(result?.kind === "membership" && result.membership.organization_id).toBe(A);
  });

  it("2. last_used 회사가 정지(suspended)면 → A", () => {
    const suspendedB = membership(B, "2026-06-01T00:00:00Z", { orgStatus: "suspended" });
    const result = resolveActiveMembership(identity({ lastUsed: B, memberships: [oldA(), suspendedB] }));
    expect(result?.kind === "membership" && result.membership.organization_id).toBe(A);
  });

  it("2. last_used 소속이 정지(멤버십 suspended)면 → A", () => {
    const suspendedMemberB = membership(B, "2026-06-01T00:00:00Z", { status: "suspended" });
    const result = resolveActiveMembership(identity({ lastUsed: B, memberships: [oldA(), suspendedMemberB] }));
    expect(result?.kind === "membership" && result.membership.organization_id).toBe(A);
  });

  it("2. last_used 없음 → 가장 오래된 active 소속(지금 규칙 그대로)", () => {
    const result = resolveActiveMembership(identity({ memberships: [newB(), oldA()] }));
    expect(result?.kind === "membership" && result.membership.organization_id).toBe(A);
  });

  it("2. 가장 오래된 소속의 회사가 정지면 건너뛰고 다음 active 회사(B)", () => {
    const suspendedA = membership(A, "2026-01-01T00:00:00Z", { orgStatus: "suspended" });
    const result = resolveActiveMembership(identity({ memberships: [suspendedA, newB()] }));
    expect(result).toMatchObject({ kind: "membership", source: "oldest" });
    expect(result?.kind === "membership" && result.membership.organization_id).toBe(B);
  });

  it("2. 가장 오래된 소속의 회사가 보관(archived)이면 건너뛴다 → B", () => {
    const archivedA = membership(A, "2026-01-01T00:00:00Z", { orgStatus: "archived" });
    const result = resolveActiveMembership(identity({ lastUsed: A, memberships: [archivedA, newB()] }));
    expect(result?.kind === "membership" && result.membership.organization_id).toBe(B);
  });

  it("4. 소속이 정지 · 보관 회사뿐이면 → null (쓸 회사 없음 경로)", () => {
    const suspendedA = membership(A, "2026-01-01T00:00:00Z", { orgStatus: "suspended" });
    const archivedB = membership(B, "2026-06-01T00:00:00Z", { orgStatus: "archived" });
    expect(resolveActiveMembership(identity({ lastUsed: A, memberships: [suspendedA, archivedB] }))).toBeNull();
  });

  // 0-G G1(2026-12-08): 가짜 회사 "platform" 은 없다 — 쓸 회사가 없는 운영자도 null(온보딩이 `/ops` 로 보낸다).
  it("3. 소속 회사가 전부 정지 + 플랫폼 운영자 → null", () => {
    const suspendedA = membership(A, "2026-01-01T00:00:00Z", { orgStatus: "suspended" });
    expect(resolveActiveMembership(identity({ memberships: [suspendedA], platformAdminRole: "developer_super_admin" }))).toBeNull();
  });

  it("3. 소속 없음 + 플랫폼 운영자 → null", () => {
    expect(resolveActiveMembership(identity({ platformAdminRole: "developer_super_admin" }))).toBeNull();
  });

  it("3. 소속이 전부 정지 + 플랫폼 운영자 → null", () => {
    const suspendedA = membership(A, "2026-01-01T00:00:00Z", { status: "suspended" });
    expect(resolveActiveMembership(identity({ memberships: [suspendedA], platformAdminRole: "developer_super_admin" }))).toBeNull();
  });

  it("4. 아무것도 없음 → null", () => {
    expect(resolveActiveMembership(identity({}))).toBeNull();
    const removedA = membership(A, "2026-01-01T00:00:00Z", { status: "removed" });
    expect(resolveActiveMembership(identity({ lastUsed: A, memberships: [removedA] }))).toBeNull();
  });

  it("되돌리기 스위치(useLastUsed false)면 last_used 를 보지 않는다 → A", () => {
    const result = resolveActiveMembership(identity({ lastUsed: B, memberships: [oldA(), newB()] }), {
      useLastUsed: false,
    });
    expect(result?.kind === "membership" && result.membership.organization_id).toBe(A);
  });
});

describe("지금 사용자(회사 하나) — 동작 변화 없음", () => {
  it.each([
    ["last_used = 그 회사", A],
    ["last_used 없음", null],
    ["last_used = 지워진 회사(가리키는 소속 없음)", C],
  ])("%s → 그 회사", (_label, lastUsed) => {
    const result = resolveActiveMembership(identity({ lastUsed, memberships: [oldA()] }));
    expect(result?.kind === "membership" && result.membership.organization_id).toBe(A);
  });

  it("joined_at 이 없는 소속은 뒤로(예전 정렬과 같다)", () => {
    const noDate = membership(B, null);
    const result = resolveActiveMembership(identity({ memberships: [noDate, oldA()] }));
    expect(result?.kind === "membership" && result.membership.organization_id).toBe(A);
  });

  it("플랫폼 운영자이면서 소속도 있으면 소속 회사를 고른다(세션은 그 회사 데이터)", () => {
    const result = resolveActiveMembership(identity({ memberships: [oldA()], platformAdminRole: "developer_super_admin" }));
    expect(result?.kind === "membership" && result.membership.organization_id).toBe(A);
  });
});

describe("listSwitchableOrganizations — 회사 바꾸기 목록(0-B UI)", () => {
  it("active 소속 · active 회사 2곳 → 가입 순서로 id · 이름 · 그 회사 단계(+ 셸이 옮겨질 때까지 단계에서 만든 옛 키)", () => {
    const list = listSwitchableOrganizations(identity({ memberships: [newB(), oldA()] }));
    expect(list).toEqual([
      { id: A, name: "org-a", tier: "admin", role: "office_admin" },
      { id: B, name: "org-b", tier: "staff", role: "staff" },
    ]);
  });

  it("1곳뿐이면 빈 목록(화면 그대로)", () => {
    expect(listSwitchableOrganizations(identity({ memberships: [oldA()] }))).toEqual([]);
  });

  it("소속이 없으면 빈 목록(새 회사 · 플랫폼 운영자)", () => {
    expect(listSwitchableOrganizations(identity({ memberships: [], platformAdminRole: "developer_super_admin" }))).toEqual(
      [],
    );
  });

  it("정지 · 보관 회사와 정지 · 탈퇴 소속은 빼고 센다 → 남은 1곳이면 빈 목록", () => {
    const suspendedOrgB = membership(B, "2026-06-01T00:00:00Z", { orgStatus: "suspended" });
    const archivedOrgC = membership(C, "2026-07-01T00:00:00Z", { orgStatus: "archived" });
    expect(listSwitchableOrganizations(identity({ memberships: [oldA(), suspendedOrgB, archivedOrgC] }))).toEqual([]);

    const suspendedMember = membership(B, "2026-06-01T00:00:00Z", { status: "suspended" });
    const removedMember = membership(C, "2026-07-01T00:00:00Z", { status: "removed" });
    expect(listSwitchableOrganizations(identity({ memberships: [oldA(), suspendedMember, removedMember] }))).toEqual([]);
  });

  it("3곳 중 하나가 정지 회사면 2곳만", () => {
    const suspendedOrgC = membership(C, "2026-07-01T00:00:00Z", { orgStatus: "suspended" });
    const list = listSwitchableOrganizations(identity({ memberships: [oldA(), newB(), suspendedOrgC] }));
    expect(list.map((o) => o.id)).toEqual([A, B]);
  });

  it("되돌리기 스위치가 꺼지면 늘 빈 목록", () => {
    expect(listSwitchableOrganizations(identity({ memberships: [oldA(), newB()] }), { enabled: false })).toEqual([]);
  });
});
