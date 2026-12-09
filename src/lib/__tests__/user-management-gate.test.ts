import { describe, expect, it } from "vitest";

import { adminNavigation, canSeeAdminNavItem, canSeeMobileNavItem, mobileSidebarNavigation } from "@/config/navigation";
import { readFileSync } from "node:fs";
import { officeAdminAssignableRoles, organizationRoles } from "@/config/roles";
import { actsAsOrgTopAdmin, canDelegateOwnerOnlyKeys, canManageUsersInOrg, rolesAssignableBy } from "@/lib/user-management-gate";

// 0-G G1 항목 9(안 C, G-D1 고침 2026-12-09) — 사용자 관리 문은 순수 판정 하나: 메뉴(사이드바 · 모바일 메뉴) = 화면 문 = 서버 액션.
// 운영자는 **활성 멤버인 회사 안에서** 모든 키(사용자 관리 포함)를 가진다. 멤버십이 없으면 운영자여도 false(그 사람은 /ops 로 간다).
describe("canManageUsersInOrg", () => {
  it("운영자 + 그 회사 office_admin → true", () => {
    expect(canManageUsersInOrg({ orgRole: "office_admin", granted: false, denied: false, platformOperator: true })).toBe(true);
  });

  it("운영자가 아닌 office_admin, 부여 없음 → false", () => {
    expect(canManageUsersInOrg({ orgRole: "office_admin", granted: false, denied: false, platformOperator: false })).toBe(false);
  });

  it("운영자라도 그 회사 멤버십이 없으면 → false", () => {
    expect(canManageUsersInOrg({ orgRole: null, granted: false, denied: false, platformOperator: true })).toBe(false);
    expect(canManageUsersInOrg({ orgRole: null, granted: true, denied: false, platformOperator: true })).toBe(false);
  });

  it("대표 · 전무 → true, user.manage 개인 부여받은 직원 → true", () => {
    expect(canManageUsersInOrg({ orgRole: "owner", granted: false, denied: false, platformOperator: false })).toBe(true);
    expect(canManageUsersInOrg({ orgRole: "senior_managing_director", granted: false, denied: false, platformOperator: false })).toBe(true);
    expect(canManageUsersInOrg({ orgRole: "office_admin", granted: true, denied: false, platformOperator: false })).toBe(true);
  });
});

describe("canManageUsersInOrg — 차단(G2)", () => {
  it("대표 · 전무가 아닌 사람은 user.manage 개인 차단이 부여보다 앞선다", () => {
    expect(canManageUsersInOrg({ orgRole: "office_admin", granted: true, denied: true, platformOperator: false })).toBe(false);
  });

  it("대표 · 전무는 차단 면역, 운영자 + 멤버는 차단과 무관하게 true", () => {
    expect(canManageUsersInOrg({ orgRole: "owner", granted: false, denied: true, platformOperator: false })).toBe(true);
    expect(canManageUsersInOrg({ orgRole: "senior_managing_director", granted: false, denied: true, platformOperator: false })).toBe(true);
    expect(canManageUsersInOrg({ orgRole: "office_admin", granted: false, denied: true, platformOperator: true })).toBe(true);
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

  it("운영자 + office_admin 은 메뉴가 보인다(세션 capabilities 에 키가 없어도)", () => {
    expect(canSeeMobileNavItem(mobileUsers, session("office_admin", true))).toBe(true);
    expect(canSeeAdminNavItem(adminUsers, session("office_admin", true))).toBe(true);
  });

  it("운영자가 아닌 office_admin 은 안 보인다 — 개인 부여(capabilities 에 키)면 보인다", () => {
    expect(canSeeMobileNavItem(mobileUsers, session("office_admin", false))).toBe(false);
    expect(canSeeAdminNavItem(adminUsers, session("office_admin", false))).toBe(false);
    expect(canSeeMobileNavItem(mobileUsers, session("office_admin", false, ["user.manage"]))).toBe(true);
    expect(canSeeAdminNavItem(adminUsers, session("office_admin", false, ["user.manage"]))).toBe(true);
  });
});

describe("역할 고르기 — 서버 canAssignRole 과 같은 판정(0-G G2)", () => {
  it("최상위 어드민처럼(대표 · 전무 · 그 회사 멤버인 운영자) → 모든 역할, 아니면 오피스가 줄 수 있는 역할만", () => {
    expect(rolesAssignableBy(true)).toEqual(organizationRoles);
    expect(rolesAssignableBy(false)).toEqual(officeAdminAssignableRoles);
  });

  it("화면은 actorRole 로 따로 계산하지 않고 서버가 준 패널 값을 쓴다", () => {
    for (const file of ["src/components/admin/users/users-console.tsx", "src/components/mobile/users/mobile-member-detail.tsx"]) {
      const src = readFileSync(file, "utf8");
      expect(src, file).not.toMatch(/isOrgTopAdmin\(actorRole/);
      expect(src, file).toMatch(/panel\.assignableRoles/);
    }
  });
});
