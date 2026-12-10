// 사용자 관리 접근 — /admin/users, /mobile/users 및 그 서버 액션의 게이트(서버 쪽: 행위자의 실제 상태를 DB 에서 읽는다).
//
// 판정 자체는 순수 함수 `src/lib/user-management-gate.ts` 하나 — 메뉴 · 화면 문 · 액션이 같이 쓴다(0-G G1 항목 9, 안 C).
// 접근 = 그 회사 멤버십 단계가 `user.manage` 를 가짐(어드민 · 매니저, 0-J J3) + 그 회사 활성 멤버인 플랫폼 운영자(G-D1 · G2).
// 바꿀 수 있는 대상 = 어드민 · 매니저 단계 대상은 어드민 단계만, 매니저는 스태프 단계까지(J-D3, `canChangeTarget`).
// 순서(누구를 바꾸고 어떤 역할을 주나 · 어드민만 하는 일) = `actorRankInOrg` 하나(0-J J3c — 단계 그대로, 「대표 역할 없음」 2026-12-10).
// 마지막 어드민 막기 = 활성 운영자가 아닌 어드민 단계 수(`readLastAdminInput`, DB 트리거와 같은 규칙 — J3c).
// 운영자 여부는 클라이언트 값이 아니라 `platform_admins.is_active` 를 다시 읽는다.
// 설계: docs/engineering/14-permission-architecture.md

import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { asOrgTier } from "@/lib/capabilities-server";
import type { OrgTier } from "@/config/capabilities";
import type { Role } from "@/config/roles";
import { actorRankInOrg, canManageUsersInOrg, isOrgAdminTier, type ActorRank } from "@/lib/user-management-gate";

export { actorRankInOrg, canManageUsersInOrg, isOrgAdminTier } from "@/lib/user-management-gate";

/** 행위자의 실제 상태 — 그 조직의 활성 멤버십 역할 · 단계 + 활성 플랫폼 운영자인가. 읽기 실패는 닫는다(없음 · false). */
export async function readActorInOrg(
  actorUserId: string,
  organizationId: string,
): Promise<{ orgRole: Role | null; orgTier: OrgTier | null; platformOperator: boolean }> {
  const service = getSupabaseServiceClient();
  const [membership, platform] = await Promise.all([
    service
      .from("memberships")
      .select("role, tier")
      .eq("user_id", actorUserId)
      .eq("organization_id", organizationId)
      .eq("status", "active")
      .maybeSingle(),
    service.from("platform_admins").select("id").eq("user_id", actorUserId).eq("is_active", true).maybeSingle(),
  ]);
  const row = membership.error ? null : (membership.data as { role: Role; tier: string | null } | null);
  const platformOperator = !platform.error && Boolean(platform.data);
  return { orgRole: row?.role ?? null, orgTier: row ? asOrgTier(row.tier) : null, platformOperator };
}

/** 행위자가 특정 조직 안에서 사용자를 관리할 수 있는가? 판정은 `canManageUsersInOrg`. */
export async function actorCanManageUsersInOrg(
  actorUserId: string,
  _actorRole: Role,
  organizationId: string,
): Promise<boolean> {
  return canManageUsersInOrg(await readActorInOrg(actorUserId, organizationId));
}

/** 행위자의 그 조직 안 순서(0-J J3c) — 판정은 `actorRankInOrg`(단계 · 운영자 멤버는 어드민 · 멤버십 없으면 null). */
export async function readActorRankInOrg(actorUserId: string, organizationId: string): Promise<ActorRank | null> {
  return actorRankInOrg(await readActorInOrg(actorUserId, organizationId));
}

/** 행위자가 그 조직의 어드민 단계인가(다른 회사에도 속한 사람 잠금 풀기 등)? 판정은 `isOrgAdminTier`. */
export async function actorIsAdminTierInOrg(actorUserId: string, organizationId: string): Promise<boolean> {
  return isOrgAdminTier(await readActorInOrg(actorUserId, organizationId));
}

/**
 * 마지막 어드민 막기(`removesLastOwner`)에 넘길 값 — 대상이 활성 운영자인가 · 그 조직의 활성 · 운영자 아닌 어드민 단계 수(0-J J3c).
 * DB 트리거 `enforce_last_active_owner` 와 같은 기준: tier = admin · 활성 멤버십 · `platform_admins.is_active`. 읽기 실패는 null(호출부가 닫는다).
 */
export async function readLastAdminInput(
  organizationId: string,
  targetUserId: string,
): Promise<{ targetPlatformOperator: boolean; activeNonOperatorAdminCount: number } | null> {
  const service = getSupabaseServiceClient();
  const { data, error } = await service
    .from("memberships")
    .select("user_id")
    .eq("organization_id", organizationId)
    .eq("tier", "admin")
    .eq("status", "active");
  if (error) return null;
  const adminIds = ((data ?? []) as { user_id: string }[]).map((row) => row.user_id);
  const ids = [...new Set([...adminIds, targetUserId])];
  const platform = await service.from("platform_admins").select("user_id").in("user_id", ids).eq("is_active", true);
  if (platform.error) return null;
  const operators = new Set(((platform.data ?? []) as { user_id: string }[]).map((row) => row.user_id));
  return {
    targetPlatformOperator: operators.has(targetUserId),
    activeNonOperatorAdminCount: adminIds.filter((id) => !operators.has(id)).length,
  };
}
