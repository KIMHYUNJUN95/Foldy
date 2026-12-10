// 사용자 관리 문 — 순수 판정(서버 전용 import 없음). 메뉴(`src/config/navigation.ts`) · 화면 문(`/admin/users` · `/mobile/users`) ·
// 서버 액션(`src/actions/users.ts`)이 **같은 함수**를 쓴다 — 메뉴 = 화면 문 = 액션(0-G G1 항목 9, 안 C, 2026-12-09).
// 세션 · cookies 에 묶이지 않고 값만 받는다(앱 Bearer API 재사용, docs/planning/23 §6-1).
// 설계: docs/engineering/14-permission-architecture.md · docs/engineering/17-appendix/17e-0G.md (G-D1 고침)

import { capabilityAllowed, defaultTierForRole, type OrgTier } from "@/config/capabilities";
import { organizationRoles, type OrganizationRole } from "@/config/roles";

/**
 * 그 회사에서 사용자를 관리할 수 있나 — `user.manage` 를 권한 판정 하나(`capabilityAllowed`)로 본다: 그 회사 멤버십 **단계**(0-J J3 —
 * 어드민 · 매니저 단계가 키를 가짐) 또는 **그 회사 활성 멤버인 플랫폼 운영자**(G-D1). 멤버십이 없으면 운영자여도 false.
 * 누구를 바꿀 수 있는지(어드민 단계는 어드민도 · 매니저는 스태프 단계까지, J-D3)는 `canChangeTarget` · `rolesAssignableBy` 가 따로 본다.
 */
export function canManageUsersInOrg(input: { orgTier: OrgTier | null; platformOperator: boolean }): boolean {
  return capabilityAllowed({ capability: "user.manage", orgTier: input.orgTier, platformOperator: input.platformOperator });
}

/** 그 회사 안에서 행위자를 보는 값 — 활성 멤버십 단계와 활성 플랫폼 운영자 여부(세션 `user` · `readActorInOrg` 가 같은 모양). */
export type OrgActor = { orgTier: OrgTier | null; platformOperator: boolean };

/**
 * 그 회사 안에서 행위자의 순서(0-J J3c, 2026-12-10 사용자 결정 「대표 역할 없음 · 맨 위 = 어드민 단계」) — 누구를 바꾸고 어떤 역할을
 * 줄 수 있는지 · 어드민만 하는 일은 이 값 하나로 본다. 순서는 단계 그대로(어드민 > 매니저 > 스태프).
 * - 그 회사 활성 멤버인 플랫폼 운영자 = 어드민(J3 와 같은 규칙 — 운영자 + 멤버는 모든 키, `capabilityAllowed`).
 * - 멤버십이 없으면(지원 보기 세션 포함 — `orgTier` 가 null) null = 아무 순서도 없음.
 * 역할 이름(owner · 전무 등)은 보지 않는다 — 역할은 표시 · 기본 단계(`defaultTierForRole`)의 입력일 뿐이다.
 */
export type ActorRank = OrgTier;

export function actorRankInOrg(input: OrgActor): ActorRank | null {
  if (!input.orgTier) return null;
  return input.platformOperator ? "admin" : input.orgTier;
}

/**
 * 그 회사의 **어드민 전용 권한**을 쓰나 — 예전 「대표만」(owner) 판정을 모두 이것으로 바꿨다(0-J J3c): 권한 표 보기 · 다른 회사에도 속한 사람
 * 잠금 풀기 · 급여 결재자 바꾸기 · 결재 요청자 예외 · 본인 계좌 확정 · 활동 로그 IP 보기 · 로그 가리기 · 탈퇴의 마지막 어드민 확인.
 * **순서 ≠ 권한**: `actorRankInOrg` 는 운영자 멤버를 어드민 순서로 보지만(사람 관리 = 지원 범위), 어드민 전용 권한은 **실제 어드민 단계 ·
 * 활성 플랫폼 운영자 아님**만 쓴다(수정 1차 2026-12-10 — DB 트리거 · 비상 접근 승인자 · 가리기 함수와 같은 기준).
 * 지원 보기 세션은 멤버십 단계가 없어(null) 늘 false — 어드민 전용 읽기(IP 등)가 열리지 않는다(R-J23).
 */
export function isOrgAdminTier(input: OrgActor): boolean {
  return input.orgTier === "admin" && !input.platformOperator;
}

const TIER_ORDER: Record<OrgTier, number> = { staff: 1, manager: 2, admin: 3 };

/** 행위자가 이 단계보다 위인가 — 같은 단계는 위가 아니다. 순서가 없으면(null) false. */
export function rankOutranksTier(actor: OrgTier | null, tier: OrgTier): boolean {
  if (actor === null) return false;
  return TIER_ORDER[actor] > TIER_ORDER[tier];
}

/**
 * 이 사람이 줄 수 있는 역할 — 서버 `canAssignRole`(src/actions/users.ts) · 역할 고르기 화면 · 초대 코드가 같이 쓴다(0-J J3c — 단계 순서).
 * - 어드민 단계: 모든 역할(어드민이 맨 위 — 다른 사람을 어드민으로 만들 수 있다).
 * - 매니저 단계: 기본 단계가 스태프인 역할만(J-D3 — 매니저는 스태프만 추가 · 수정).
 * - 스태프 단계 · 멤버십 없음: 없음.
 */
export function rolesAssignableBy(actor: OrgTier | null): readonly OrganizationRole[] {
  if (actor === "admin") return organizationRoles;
  return organizationRoles.filter((role) => rankOutranksTier(actor, defaultTierForRole(role)));
}
