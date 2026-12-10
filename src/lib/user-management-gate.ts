// 사용자 관리 문 — 순수 판정(서버 전용 import 없음). 메뉴(`src/config/navigation.ts`) · 화면 문(`/admin/users` · `/mobile/users`) ·
// 서버 액션(`src/actions/users.ts`)이 **같은 함수**를 쓴다 — 메뉴 = 화면 문 = 액션(0-G G1 항목 9, 안 C, 2026-12-09).
// 세션 · cookies 에 묶이지 않고 값만 받는다(앱 Bearer API 재사용, docs/planning/23 §6-1).
// 설계: docs/engineering/14-permission-architecture.md · docs/engineering/17-appendix/17e-0G.md (G-D1 고침)

import { capabilityAllowed, defaultTierForRole, type OrgTier } from "@/config/capabilities";
import {
  isOrgTopAdmin,
  officeAdminAssignableRoles,
  organizationRoles,
  type OrganizationRole,
  type Role,
} from "@/config/roles";

/**
 * 그 회사에서 사용자를 관리할 수 있나 — `user.manage` 를 권한 판정 하나(`capabilityAllowed`)로 본다: 그 회사 멤버십 **단계**(0-J J3 —
 * 어드민 · 매니저 단계가 키를 가짐) 또는 **그 회사 활성 멤버인 플랫폼 운영자**(G-D1). 멤버십이 없으면 운영자여도 false.
 * 누구를 바꿀 수 있는지(매니저는 스태프 단계까지, J-D3)는 `canChangeTarget` · `rolesAssignableBy` 가 따로 본다.
 */
export function canManageUsersInOrg(input: { orgTier: OrgTier | null; platformOperator: boolean }): boolean {
  return capabilityAllowed({ capability: "user.manage", orgTier: input.orgTier, platformOperator: input.platformOperator });
}

/**
 * 그 회사의 최상위 어드민처럼 다루나 — 권한 표(개인 부여 · 차단) 바꾸기 · 보호 대상(대표급) 변경 · 다른 회사에도 속한 사람 잠금 풀기 ·
 * 모든 역할 지정의 문. 그 회사 대표 · 전무, 또는 **그 회사 활성 멤버인 플랫폼 운영자**(0-G G2, 17e §9 — G1 에서는 대표 · 전무만).
 * 운영자가 아닌 사람은 G1 과 같다. 멤버십이 없으면 false.
 */
export function actsAsOrgTopAdmin(input: { orgRole: Role | null; platformOperator: boolean }): boolean {
  if (!input.orgRole) return false;
  return isOrgTopAdmin(input.orgRole) || input.platformOperator;
}

/**
 * 대표만 주고 거두는 키(`developerOnly` 표시 — `user.manage` 위임)를 다룰 수 있나 — 그 회사 대표(owner), 또는 그 회사 활성
 * 멤버인 플랫폼 운영자. 전무 · `user.manage` 를 위임받은 사람은 못 한다(다시 위임하면 권한이 번진다, 2026-07-13).
 */
export function canDelegateOwnerOnlyKeys(input: { orgRole: Role | null; platformOperator: boolean }): boolean {
  if (!input.orgRole) return false;
  return input.orgRole === "owner" || input.platformOperator;
}

/**
 * 이 사람이 줄 수 있는 역할 — 서버 `canAssignRole`(src/actions/users.ts) · 역할 고르기 화면 · 초대 코드가 같이 쓴다.
 * - 그 회사의 최상위 어드민처럼 다루는 사람(`actsAsOrgTopAdmin`): 모든 역할.
 * - 어드민 단계: 오피스가 줄 수 있는 역할(`officeAdminAssignableRoles`, 예전과 같음).
 * - 그 밖(매니저 단계): 그중 **기본 단계가 스태프인 역할만**(0-J J-D3 — 매니저는 스태프만 추가 · 수정).
 */
export function rolesAssignableBy(actor: { topAdmin: boolean; adminTier: boolean }): readonly OrganizationRole[] {
  if (actor.topAdmin) return organizationRoles;
  if (actor.adminTier) return officeAdminAssignableRoles;
  return officeAdminAssignableRoles.filter((role) => defaultTierForRole(role) === "staff");
}
