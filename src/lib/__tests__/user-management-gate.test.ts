import { describe, expect, it } from "vitest";

import { adminNavigation, canSeeAdminNavItem, canSeeMobileNavItem, mobileSidebarNavigation } from "@/config/navigation";
import { readFileSync } from "node:fs";
import { organizationRoles } from "@/config/roles";
import { actorRankInOrg, canManageUsersInOrg, isOrgAdminTier, rolesAssignableBy } from "@/lib/user-management-gate";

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

// G2 · J3c — 어드민 전용 권한: 그 회사의 실제 어드민 단계만(활성 플랫폼 운영자 아님 — 순서 ≠ 권한, 수정 1차).
describe("isOrgAdminTier", () => {
  it("어드민 단계 → true(역할 이름은 보지 않는다)", () => {
    expect(isOrgAdminTier({ orgTier: "admin", platformOperator: false })).toBe(true);
  });
  it("매니저 · 스태프 단계 → false", () => {
    expect(isOrgAdminTier({ orgTier: "manager", platformOperator: false })).toBe(false);
    expect(isOrgAdminTier({ orgTier: "staff", platformOperator: false })).toBe(false);
  });
  it("운영자 + 그 회사 멤버 → false(순서 ≠ 권한 — 운영자는 어드민 전용 권한 없음, 어드민 단계여도)", () => {
    expect(isOrgAdminTier({ orgTier: "staff", platformOperator: true })).toBe(false);
    expect(isOrgAdminTier({ orgTier: "admin", platformOperator: true })).toBe(false);
  });
  it("운영자라도 멤버가 아니면(지원 보기 세션 포함) → false", () => {
    expect(isOrgAdminTier({ orgTier: null, platformOperator: true })).toBe(false);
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

describe("역할 고르기 — 서버 canAssignRole 과 같은 판정(0-G G2 · 0-J J3c 단계 순서)", () => {
  it("어드민 단계(그 회사 멤버인 운영자 포함) → 모든 역할(맨 위 = 어드민 단계)", () => {
    expect(rolesAssignableBy(actorRankInOrg({ orgTier: "admin", platformOperator: false }))).toEqual(organizationRoles);
    expect(rolesAssignableBy(actorRankInOrg({ orgTier: "staff", platformOperator: true }))).toEqual(organizationRoles);
  });

  it("매니저 단계(J-D3) → 기본 단계가 스태프인 역할만(staff · part_time_staff)", () => {
    expect(rolesAssignableBy("manager")).toEqual(["staff", "part_time_staff"]);
  });

  it("스태프 단계 · 멤버십 없음 → 없음(J3c — 예전엔 매니저와 같은 목록, user.manage 가 없어 닿지 않던 길)", () => {
    expect(rolesAssignableBy("staff")).toEqual([]);
    expect(rolesAssignableBy(null)).toEqual([]);
  });

  it("화면은 actorRole 로 따로 계산하지 않고, 역할 고르기도 없다(J5 결정 1 — 단계는 보여 주기만, 바꾸기는 ③)", () => {
    for (const file of ["src/components/admin/users/users-console.tsx", "src/components/mobile/users/mobile-member-detail.tsx"]) {
      const src = readFileSync(file, "utf8");
      expect(src, file).not.toMatch(/isOrgTopAdmin\(actorRole/);
      expect(src, file).not.toMatch(/setMemberRole/);
      expect(src, file).not.toMatch(/panel\.assignableRoles/);
    }
  });
});
