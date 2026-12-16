"use server";

import { revalidatePath } from "next/cache";
import { getAdminSessionForApi } from "@/lib/admin-session";
import { isOrgTier, mapTierChangeResult, type TierChangeResult } from "@/lib/member-tier";
import { scheduleMemberTierChanged } from "@/lib/notifications/sources/member-tier";
import { sessionOrganizationId } from "@/lib/org-scope/organization-id";
import { getSupabaseServerClient } from "@/lib/supabase/server";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 단계 바꾸기(0-J J5 ③) — 대시보드 패널 · 모바일 상세가 같이 부르는 공용 액션.
 * **로그인 사용자 클라이언트**로 `change_member_tier` 를 부른다(서비스 키 아님 — 함수는 `authenticated` 만 실행, 행위자는 `auth.uid()`).
 * 누구를 어느 단계로 바꿀 수 있는지(J-D3) · 자기 자신 · 마지막 어드민 · 충돌(stale)은 DB 가 한 거래로 판정하고 `member.tier` 기록도 같이 남긴다.
 * 문 밖이면 `redirect` 하지 않고 `forbidden` / `unauthenticated` 를 돌려준다(공용 액션 규칙).
 */
export async function changeMemberTier(membershipId: string, newTier: string, expectedTier: string): Promise<TierChangeResult> {
  const auth = await getAdminSessionForApi();
  if (!auth.ok) return { ok: false, error: auth.status === 401 ? "unauthenticated" : "forbidden" };
  if (typeof membershipId !== "string" || !UUID_RE.test(membershipId) || !isOrgTier(newTier) || !isOrgTier(expectedTier)) {
    return { ok: false, error: "invalid" };
  }
  const organizationId = sessionOrganizationId(auth.session);
  if (!organizationId) return { ok: false, error: "forbidden" };

  const supabase = await getSupabaseServerClient({ organizationId });
  const { data, error } = await supabase.rpc("change_member_tier", {
    p_organization_id: organizationId,
    p_membership_id: membershipId,
    p_new_tier: newTier,
    p_expected_tier: expectedTier,
  });
  if (error) console.error("[member-tier] change_member_tier failed", error.message);
  const result = mapTierChangeResult(data, error);

  // 바뀐 사람 본인에게만 — DB 가 기대 단계(expectedTier)와 같을 때만 바꾸므로 이전 단계 = expectedTier.
  if (result.ok && result.changed) {
    scheduleMemberTierChanged({
      organizationId,
      membershipId,
      actorUserId: auth.session.user.id,
      tierFrom: expectedTier,
      tierTo: result.tier,
      changedAt: new Date().toISOString(),
    });
  }

  // 바뀌었거나(ok) 화면 값이 낡았으면(stale) 두 화면을 새로 그린다.
  if ((result.ok && result.changed) || (!result.ok && result.error === "stale")) {
    revalidatePath("/admin/users");
    revalidatePath(`/admin/users/${membershipId}`);
    revalidatePath("/mobile/users");
    revalidatePath(`/mobile/users/${membershipId}`);
  }
  return result;
}
