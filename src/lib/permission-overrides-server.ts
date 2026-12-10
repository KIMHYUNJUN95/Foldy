// 권한 예외 데이터 레이어 — /admin/users/[id] 에서 부여하는 사용자별, 기간 한정 기능
// 예외에 대한 service-role 읽기/쓰기. 이 테이블에는 쓰기 RLS 정책이 없다(service-role 전용).
// 권한 검사(owner/developer, 조직 범위, 자기 부여 차단)는 호출하는 서버
// 액션이 집행한다. 마이그레이션 202607090002 와 docs/product/27-permission-override-workflow.md 참고.

import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { CapabilityEffect } from "@/config/capabilities";
import type { Role } from "@/config/roles";

export type MemberOverride = {
  id: string;
  key: string;
  /** 부여(grant) 인지 차단(deny) 인지. 차단이 부여를 이긴다. */
  effect: CapabilityEffect;
  reason: string;
  /** ISO. `null` 이면 무기한(2026-10-20 부터 모든 키에서 고를 수 있다). */
  expires: string | null;
  granted: string; // ISO (created_at)
  by: string; // 부여자 표시 이름 (모르면 "—")
};

type OverrideRow = {
  id: string;
  permission_key: string;
  effect: string;
  reason: string;
  expires_at: string | null;
  created_at: string;
  granted_by_user_id: string | null;
};

/** 한 멤버의 활성(폐기되지 않고 만료되지 않은) 예외, 부여자 이름 포함, 최신순. */
export async function listMemberOverrides(
  organizationId: string,
  userId: string,
): Promise<MemberOverride[]> {
  const service = getSupabaseServiceClient();
  const { data, error } = await service
    .from("membership_permission_overrides")
    .select("id, permission_key, effect, reason, expires_at, created_at, granted_by_user_id")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .is("revoked_at", null)
    .order("created_at", { ascending: false });
  if (error) return [];
  // 만료 필터를 SQL 이 아니라 여기서 한다. `gt("expires_at", …)` 는 NULL 행(무기한)을 제외해 버린다 —
  // 무기한을 허용한 뒤로는 그 필터가 곧 「상시 지정은 목록에 안 뜬다」가 된다.
  const now = Date.now();
  const rows = ((data ?? []) as OverrideRow[]).filter(
    (row) => !row.expires_at || new Date(row.expires_at).getTime() > now,
  );

  const granterIds = [...new Set(rows.map((r) => r.granted_by_user_id).filter((v): v is string => !!v))];
  const nameById = new Map<string, string>();
  if (granterIds.length > 0) {
    const { data: profs } = await service.from("profiles").select("id, name").in("id", granterIds);
    for (const p of (profs ?? []) as { id: string; name: string }[]) nameById.set(p.id, p.name);
  }

  return rows.map((r) => ({
    id: r.id,
    key: r.permission_key,
    effect: (r.effect === "deny" ? "deny" : "grant") as CapabilityEffect,
    reason: r.reason,
    expires: r.expires_at,
    granted: r.created_at,
    by: (r.granted_by_user_id && nameById.get(r.granted_by_user_id)) || "—",
  }));
}

/**
 * 이 사용자가 해당 키의 **활성 개인 부여**를 갖고 있는가.
 *
 * RLS 가 아니라 서버 코드로 막는 기능이 쓴다(모바일 업무일지, 발주·수리 상태 변경 등).
 * SQL 쪽 대응은 `has_permission_override()`.
 *
 * **두 가지를 반드시 지킨다(2026-09-10 감사에서 둘 다 깨져 있었다):**
 *
 * 1. `effect = 'grant'` 로 좁힌다. 좁히지 않으면 **차단(deny) 행이 오히려 권한을 준다** —
 *    「빼라」가 「줘라」로 뒤집히는, 가능한 실패 중 가장 나쁜 것이다.
 * 2. 만료 필터를 SQL 이 아니라 여기서 한다. `gt("expires_at", …)` 는 **NULL 행(무기한)을
 *    제외**해 버린다. 무기한 부여를 허용한 뒤로 그 필터는 곧 「상시 지정은 인식되지 않는다」가
 *    된다 — 실제로 사용자 관리 위임(무기한)이 이 때문에 통하지 않고 있었다.
 *
 * 이 함수는 **부여(기본) 또는 차단(`effect: "deny"`, 0-G G2) 행 하나의 유무만** 본다. 0-J J3 부터 개인 지정은 판정에 들지 않는다 —
 * 최종 판정은 단계(`resolveCapabilities` 앱 / `has_capability` → `has_tier_capability` SQL). 앱 판정 코드는 이 함수를 더 부르지 않는다.
 */
export async function hasPermissionOverride(
  organizationId: string,
  userId: string,
  key: string,
  /** 기본은 부여. `"deny"` 는 활성 개인 차단 여부(0-G G2). */
  effect: CapabilityEffect = "grant",
): Promise<boolean> {
  const service = getSupabaseServiceClient();
  const { data, error } = await service
    .from("membership_permission_overrides")
    .select("expires_at")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .eq("permission_key", key)
    .eq("effect", effect)
    .is("revoked_at", null);
  // 읽기 실패는 닫는다 — 부여는 없음, 차단은 있음으로 본다.
  if (error) return effect === "deny";
  const now = Date.now();
  return (data ?? []).some(
    (row) => !row.expires_at || new Date(row.expires_at).getTime() > now,
  );
}

/**
 * 개인 부여 · 차단 만들기 · 회수 — **0-J J3 부터 막혀 있다**(권한 = 멤버십 단계, 17f §3-1 J-D10). 개인 지정은 더 판정에 들지 않아
 * 새로 만들거나 회수해도 아무 뜻이 없고, 화면은 읽기 전용이다. 쓰기 경로를 남겨 두면 「켰는데 안 켜진다」 착각만 생겨 늘 `forbidden`.
 * 예전 값은 그대로 남는다(보관표 `membership_permission_overrides_j3_archive` 에 복사본). 지우는 건 J7.
 */
export async function grantMemberOverride(_input: {
  organizationId: string;
  userId: string;
  permissionKey: string;
  effect: CapabilityEffect;
  grantedByUserId: string;
  reason: string;
  expiresAt: string | null;
  targetRole: Role;
  actorBypassesKeyPolicy?: boolean;
}): Promise<{ ok: true; override: MemberOverride } | { ok: false; error: string }> {
  void _input; // 옛 화면 · 직접 호출과 모양을 맞추려고 받기만 한다.
  return { ok: false, error: "forbidden" };
}

export async function revokeMemberOverride(_input: {
  overrideId: string;
  organizationId: string;
  userId: string;
  revokedByUserId: string;
}): Promise<{ ok: true; changed: boolean } | { ok: false; error: string }> {
  void _input; // 옛 화면 · 직접 호출과 모양을 맞추려고 받기만 한다.
  return { ok: false, error: "forbidden" };
}

/**
 * 한 사람의 이 조직 개인 부여 · 차단을 **전부** 회수한다(2026-10-20 권한 정리 ④ B) — 비활성 · 삭제 때. 다시 활성으로 돌려도 예전 권한이
 * 조용히 살아나지 않게 한다(필요한 것만 다시 켠다). 회수한 키 목록을 돌려준다(변경 기록용).
 */
export async function revokeAllMemberOverrides(input: {
  organizationId: string;
  userId: string;
  revokedByUserId: string;
}): Promise<{ ok: true; revoked: { key: string; effect: string }[] } | { ok: false; error: string }> {
  const { data, error } = await getSupabaseServiceClient()
    .from("membership_permission_overrides")
    .update({ revoked_at: new Date().toISOString(), revoked_by_user_id: input.revokedByUserId })
    .eq("organization_id", input.organizationId)
    .eq("user_id", input.userId)
    .is("revoked_at", null)
    .select("permission_key, effect");
  if (error) return { ok: false, error: "revoke_failed" };
  return {
    ok: true,
    revoked: ((data ?? []) as { permission_key: string; effect: string }[]).map((row) => ({ key: row.permission_key, effect: row.effect })),
  };
}

