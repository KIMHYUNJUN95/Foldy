import { describe, expect, it } from "vitest";

import { adminNavigation, canSeeAdminNavItem, canSeeMobileNavItem, mobileSidebarNavigation } from "@/config/navigation";
import { readFileSync } from "node:fs";
import { officeAdminAssignableRoles, organizationRoles } from "@/config/roles";
import { actsAsOrgTopAdmin, canDelegateOwnerOnlyKeys, canManageUsersInOrg, rolesAssignableBy } from "@/lib/user-management-gate";

// 0-J J3 — 사용자 관리 문은 단계 판정 하나: 메뉴 = 화면 문 = 서버 액션. 어드민 · 매니저 단계는 user.manage 를 가지고, 스태프는 없다.
// 운영자는 **활성 멤버인 회사 안에서** 모든 키(G-D1). 멤버십(단계)이 없으면 운영자여도 false. 개인 부여 · 차단은 더 이상 보지 않는다.
describe("canManageUsersInOrg — 단계", () => {
  it("어드민 · 매니저 단계 → true, 스태프 단계 → false", () => {
    expect(canManageUsersInOrg({ orgTier: "admin", platformOperator: false })).toBe(true);
    expect(canManageUsersInOrg({ orgTier: "manager", platformOperator: false })).toBe(true);
    expect(canManageUsersInOrg({ orgTier: "staff", platformOperator: false })).toBe(false);
  });

  it("운영자 + 그 회사 스태프 단계 멤버 → true", () => {
    expect(canManageUsersInOrg({ orgTier: "staff", platformOperator: true })).toBe(true);
  });

  it("멤버십(단계)이 없으면 운영자여도 false", () => {
    expect(canManageUsersInOrg({ orgTier: null, platformOperator: true })).toBe(false);
    expect(canManageUsersInOrg({ orgTier: null, platformOperator: false })).toBe(false);
  });
});

// G2 — 권한 표 · 보호 대상(대표급) 변경 문: 그 회사 대표 · 전무, 또는 그 회사 활성 멤버인 운영자.
describe("actsAsOrgTopAdmin", () => {
  it("대표 · 전무 → true", () => {
    expect(actsAsOrgTopAdmin({ orgRole: "owner", platformOperator: false })).toBe(true);
    expect(actsAsOrgTopAdmin({ orgRole: "senior_managing_director", platformOperator: false })).toBe(true);
  });

  it("운영자 + office_admin 멤버 → true", () => {
    expect(actsAsOrgTopAdmin({ orgRole: "office_admin", platformOperator: true })).toBe(true);
  });

  it("운영자가 아닌 office_admin → false (G1 과 같음)", () => {
    expect(actsAsOrgTopAdmin({ orgRole: "office_admin", platformOperator: false })).toBe(false);
  });

  it("운영자라도 멤버가 아니면 → false", () => {
    expect(actsAsOrgTopAdmin({ orgRole: null, platformOperator: true })).toBe(false);
  });
});

describe("canDelegateOwnerOnlyKeys (user.manage 위임 · 회수)", () => {
  it("그 회사 대표 → true", () => {
    expect(canDelegateOwnerOnlyKeys({ orgRole: "owner", platformOperator: false })).toBe(true);
  });

  it("운영자 + 그 회사 활성 멤버 → true", () => {
    expect(canDelegateOwnerOnlyKeys({ orgRole: "office_admin", platformOperator: true })).toBe(true);
  });

  it("전무 · 위임받은 직원(운영자 아님) → false — 다시 위임하면 권한이 번진다", () => {
    expect(canDelegateOwnerOnlyKeys({ orgRole: "senior_managing_director", platformOperator: false })).toBe(false);
    expect(canDelegateOwnerOnlyKeys({ orgRole: "office_admin", platformOperator: false })).toBe(false);
  });

  it("운영자라도 그 회사 멤버십이 없으면 → false", () => {
    expect(canDelegateOwnerOnlyKeys({ orgRole: null, platformOperator: true })).toBe(false);
  });
});

describe("메뉴도 같은 판정 — 사용자 관리 항목", () => {
  const mobileUsers = mobileSidebarNavigation.find((item) => item.id === "users")!;
  const adminUsers = adminNavigation.find((item) => item.id === "users")!;
  const session = (role: string, platformOperator: boolean, capabilities: string[] = []) => ({
    capabilities,
    user: { role: role as never, platformOperator },
  });

  it("메뉴는 세션 capabilities(단계로 계산)만 본다 — 키가 있으면 보이고 없으면 안 보인다", () => {
    expect(canSeeMobileNavItem(mobileUsers, session("office_admin", false))).toBe(false);
    expect(canSeeAdminNavItem(adminUsers, session("office_admin", false))).toBe(false);
    expect(canSeeMobileNavItem(mobileUsers, session("office_admin", false, ["user.manage"]))).toBe(true);
    expect(canSeeAdminNavItem(adminUsers, session("office_admin", false, ["user.manage"]))).toBe(true);
  });
});

describe("역할 고르기 — 서버 canAssignRole 과 같은 판정(0-G G2)", () => {
  it("최상위 어드민처럼(대표 · 전무 · 그 회사 멤버인 운영자) → 모든 역할, 어드민 단계 → 오피스가 줄 수 있는 역할", () => {
    expect(rolesAssignableBy({ topAdmin: true, adminTier: false })).toEqual(organizationRoles);
    expect(rolesAssignableBy({ topAdmin: true, adminTier: true })).toEqual(organizationRoles);
    expect(rolesAssignableBy({ topAdmin: false, adminTier: true })).toEqual(officeAdminAssignableRoles);
  });

  it("매니저 단계(J-D3 임시 문) → 기본 단계가 스태프인 역할만(staff · part_time_staff)", () => {
    expect(rolesAssignableBy({ topAdmin: false, adminTier: false })).toEqual(["staff", "part_time_staff"]);
  });

  it("화면은 actorRole 로 따로 계산하지 않고 서버가 준 패널 값을 쓴다", () => {
    for (const file of ["src/components/admin/users/users-console.tsx", "src/components/mobile/users/mobile-member-detail.tsx"]) {
      const src = readFileSync(file, "utf8");
      expect(src, file).not.toMatch(/isOrgTopAdmin\(actorRole/);
      expect(src, file).toMatch(/panel\.assignableRoles/);
    }
  });
});
