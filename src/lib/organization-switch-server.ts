import "server-only";
import { setLastUsedOrganization } from "@/lib/onboarding";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 「지금 회사」를 바꾸는 서버 쪽 한 곳(PMS 0-B) — 회사 바꾸기(`switchOrganization`)와 초대 코드 가입이 같이 쓴다.
 * 권한 확인은 부르는 쪽이 먼저 한다. 설계: docs/engineering/17-appendix/17a-0ABE.md 「0-B」
 */

/** active 소속이 하나라도 있나 — 초대 코드 가입 「전에」 불러 「다른 회사에서 넘어옴」을 가린다(회사 status 는 안 본다). */
export async function hasActiveMembership(userId: string): Promise<boolean> {
  const { count, error } = await getSupabaseServiceClient()
    .from("memberships")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("status", "active");
  if (error) {
    // 모르면 「있다」로 — 화면 정리를 한 번 더 하는 쪽이 이전 회사 값을 남기는 것보다 낫다.
    console.error("[organization-switch] membership count failed", { code: error.code });
    return true;
  }
  return (count ?? 0) > 0;
}

/**
 * PMS 0-F 임시 막이(설계: docs/engineering/17-multi-tenant-foundation.md §3-6) — 0-F(회사 격리 마무리) 가 끝날 때까지
 * 이미 어느 회사에 active 소속이 있는 사람이 「다른」 회사의 초대 코드로 합류하지 못하게 한다. 스위치는 여기 한 곳.
 * 0-F 가 끝나면 이 상수 · `isBlockedCrossOrgJoin` · 부르는 곳 세 군데(onboarding/actions.ts)를 지운다(또는 env 를 true 로).
 */
function isCrossOrgJoinAllowed(): boolean {
  return process.env.ALLOW_CROSS_ORG_JOIN === "true";
}

/**
 * 이 초대 코드로 들어가면 「다른 회사」로 넘어가는 경우 true(막아야 함). 같은 회사 코드 · active 소속 없음 · 코드 못 찾음은 false —
 * 못 찾는 코드는 가입 RPC 가 평소 오류로 거른다. 소속 조회가 실패하면 안전하게 true(막음).
 */
export async function isBlockedCrossOrgJoin(userId: string, code: string): Promise<boolean> {
  if (isCrossOrgJoinAllowed()) return false;
  const service = getSupabaseServiceClient();
  const { data: active, error } = await service
    .from("memberships")
    .select("organization_id")
    .eq("user_id", userId)
    .eq("status", "active");
  if (error) {
    console.error("[organization-switch] active membership lookup failed", { code: error.code });
    return true;
  }
  const activeOrgIds = ((active ?? []) as Array<{ organization_id: string }>).map((r) => r.organization_id);
  if (activeOrgIds.length === 0) return false;

  const { data: invite, error: inviteError } = await service
    .from("invite_codes")
    .select("organization_id, is_active, expires_at, max_uses, used_count")
    .eq("code", code.trim().toUpperCase())
    .maybeSingle();
  if (inviteError) {
    console.error("[organization-switch] invite lookup failed", { code: inviteError.code });
    return true;
  }
  const row = invite as {
    organization_id: string;
    is_active: boolean;
    expires_at: string | null;
    max_uses: number | null;
    used_count: number;
  } | null;
  if (!row) return false;
  // 쓸 수 없는 코드(꺼짐 · 만료 · 다 씀 · 정지 회사)는 막지 않는다 — 가입 RPC 가 평소 「코드가 맞지 않아요」로 거른다.
  // 막으면 「이 코드는 있다」를 알려 주는 창구가 된다. 가입 RPC(202611110003)와 같은 조건.
  if (!row.is_active) return false;
  if (row.expires_at && new Date(row.expires_at) < new Date()) return false;
  if (row.max_uses !== null && row.used_count >= row.max_uses) return false;
  const { data: org, error: orgError } = await service
    .from("organizations")
    .select("status")
    .eq("id", row.organization_id)
    .maybeSingle();
  if (orgError) {
    console.error("[organization-switch] organization lookup failed", { code: orgError.code });
    return true;
  }
  if ((org as { status: string } | null)?.status !== "active") return false;
  // 알려진 틈: 확인과 가입 RPC 사이에 동시에 두 회사 코드를 보내면 둘 다 통과할 수 있다(임시 막이 — 막으려면 RPC 마이그레이션 필요).
  return !activeOrgIds.includes(row.organization_id);
}

/**
 * `profiles.last_used_organization_id` 를 바꾸고, `audit` 이면 새 회사에 감사 한 줄(`organization.switch`)을 남긴다.
 * last_used 저장이 실패하면 false — 감사 기록 실패는 이미 저장된 전환을 되돌리지 않는다(user-audit 와 같은 규칙).
 */
export async function commitActiveOrganization(
  userId: string,
  organizationId: string,
  options: { audit: boolean },
): Promise<boolean> {
  if (!(await setLastUsedOrganization(userId, organizationId))) {
    console.error("[organization-switch] last_used update failed", { userId });
    return false;
  }
  if (!options.audit) return true;

  const { error } = await getSupabaseServiceClient()
    .from("audit_logs")
    .insert({
      organization_id: organizationId,
      actor_user_id: userId,
      action: "organization.switch",
      target_type: "organization",
      target_id: organizationId,
      // 이전 회사 id 는 남기지 않는다 — 새 회사의 감사 기록에 다른 회사 정보가 들어가지 않게.
      metadata: {},
    });
  if (error) console.error("[organization-switch] audit insert failed", { code: error.code });
  return true;
}
