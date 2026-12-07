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
