// 사용자 관리 접근 — /admin/users, /mobile/users 및 그 서버 액션의 게이트(서버 쪽: 행위자의 실제 상태를 DB 에서 읽는다).
//
// 판정 자체는 순수 함수 `src/lib/user-management-gate.ts` 하나 — 메뉴 · 화면 문 · 액션이 같이 쓴다(0-G G1 항목 9, 안 C).
// 접근 = 대표 · 전무(역할 기본) + `user.manage` 개인 부여 − 개인 차단 + 그 회사 활성 멤버인 플랫폼 운영자(G-D1 고침 · G2, 2026-12-09).
// 권한 표 · 보호 대상 변경 = 대표 · 전무 + 그 회사 활성 멤버인 운영자(`actsAsOrgTopAdmin`, G2).
// 위임(`user.manage` 개인 부여 · 회수)은 그 회사 대표 또는 그 회사 활성 멤버인 운영자만(전무 · 위임받은 사람은 못 줌).
// 운영자 여부는 클라이언트 값이 아니라 `platform_admins.is_active` 를 다시 읽는다.
// 설계: docs/engineering/14-permission-architecture.md

import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { hasPermissionOverride } from "@/lib/permission-overrides-server";
import type { Role } from "@/config/roles";
import { actsAsOrgTopAdmin, canDelegateOwnerOnlyKeys, canManageUsersInOrg } from "@/lib/user-management-gate";

export { actsAsOrgTopAdmin, canDelegateOwnerOnlyKeys, canManageUsersInOrg } from "@/lib/user-management-gate";

/** 행위자의 실제 상태 — 그 조직의 활성 멤버십 역할 + 활성 플랫폼 운영자인가. 읽기 실패는 닫는다(없음 · false). */
export async function readActorInOrg(actorUserId: string, organizationId: string): Promise<{ orgRole: Role | null; platformOperator: boolean }> {
  const service = getSupabaseServiceClient();
  const [membership, platform] = await Promise.all([
    service
      .from("memberships")
      .select("role")
      .eq("user_id", actorUserId)
      .eq("organization_id", organizationId)
      .eq("status", "active")
      .maybeSingle(),
    service.from("platform_admins").select("id").eq("user_id", actorUserId).eq("is_active", true).maybeSingle(),
  ]);
  const orgRole = membership.error ? null : ((membership.data as { role: Role } | null)?.role ?? null);
  const platformOperator = !platform.error && Boolean(platform.data);
  return { orgRole, platformOperator };
}

/** 행위자가 특정 조직 안에서 사용자를 관리할 수 있는가? 판정은 `canManageUsersInOrg`. */
export async function actorCanManageUsersInOrg(
  actorUserId: string,
  _actorRole: Role,
  organizationId: string,
): Promise<boolean> {
  const { orgRole, platformOperator } = await readActorInOrg(actorUserId, organizationId);
  if (!orgRole) return false;
  if (platformOperator) return canManageUsersInOrg({ orgRole, granted: false, denied: false, platformOperator });
  // 부여 · 차단을 함께 읽는다(G2) — 차단이 부여보다 앞선다(대표 · 전무는 차단 면역). 읽기 실패는 부여 없음 · 차단 있음 쪽으로 닫는다.
  const [granted, denied] = await Promise.all([
    hasPermissionOverride(organizationId, actorUserId, "user.manage"),
    hasPermissionOverride(organizationId, actorUserId, "user.manage", "deny"),
  ]);
  return canManageUsersInOrg({ orgRole, granted, denied, platformOperator });
}

/** 행위자가 그 조직의 최상위 어드민처럼 다뤄지는가(권한 표 · 보호 대상 변경)? 판정은 `actsAsOrgTopAdmin`. */
export async function actorActsAsTopAdminInOrg(actorUserId: string, organizationId: string): Promise<boolean> {
  return actsAsOrgTopAdmin(await readActorInOrg(actorUserId, organizationId));
}

/** 행위자가 그 조직에서 대표만 주고 거두는 키(`user.manage` 위임)를 다룰 수 있는가? 판정은 `canDelegateOwnerOnlyKeys`. */
export async function actorCanDelegateOwnerOnlyKeysInOrg(actorUserId: string, organizationId: string): Promise<boolean> {
  return canDelegateOwnerOnlyKeys(await readActorInOrg(actorUserId, organizationId));
}
