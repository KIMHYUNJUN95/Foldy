import "server-only";

/**
 * 3순위 「단계 바뀜」 알림 원본(연결 묶음 3-c, 24a §3-3 `member.tier_changed`) — 공용 액션 `changeMemberTier` 가 실제로 바꾼 뒤
 * (`change_member_tier` 결과 ok · `member.tier` 기록은 DB 가 같은 거래로 남김).
 *
 * - 받는 사람은 당사자 한 명뿐(엔진 3순위 당사자 규칙) — 따라가기 · 다른 사람의 「켬」으로는 받지 않는다. 바꾼 사람은 빠진다
 *   (DB 가 자기 단계 바꾸기를 막는다).
 * - 이름은 싣지 않는다 — 이전 · 새 단계만. 바뀔 때마다 새 알림(키에 바뀐 시각).
 * - 응답 다음에(`after`) 넣는다 — 실패해도 단계 바꾸기는 그대로(로그만).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { OrgTier } from "@/config/capabilities";
import type { Database } from "@/types/database";
import { enqueueNotification, type EnqueueResult } from "@/lib/notifications/enqueue";
import { scheduleNotificationSource } from "@/lib/notifications/sources/run-after";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

type Service = SupabaseClient<Database>;

const EVENT = "member.tier_changed";

export type MemberTierChangedNotice = {
  organizationId: string;
  membershipId: string;
  actorUserId: string;
  tierFrom: OrgTier;
  tierTo: OrgTier;
  /** 바뀐 시각(ISO) — 키를 바뀔 때마다 새로. */
  changedAt: string;
};

export async function notifyMemberTierChanged(service: Service, notice: MemberTierChangedNotice): Promise<EnqueueResult | null> {
  const { data, error } = await service
    .from("memberships")
    .select("user_id")
    .eq("organization_id", notice.organizationId)
    .eq("id", notice.membershipId)
    .maybeSingle();
  if (error) throw new Error(`membership read failed: ${error.message}`);
  if (!data) return null;

  return enqueueNotification(service, {
    organizationId: notice.organizationId,
    eventKey: EVENT,
    actorUserId: notice.actorUserId,
    subjectUserIds: [data.user_id],
    // 내 단계는 내 계정 화면에서 본다 — 모바일 틀로 못박는다(대시보드 주소는 admin-href 가 `?mode=admin`).
    href: "/account?mode=mobile",
    sourceType: "membership",
    sourceId: notice.membershipId,
    dedupeKey: `member_tier_changed:${notice.membershipId}:${notice.changedAt}`,
    payload: { tierFrom: notice.tierFrom, tierTo: notice.tierTo },
  });
}

export function scheduleMemberTierChanged(notice: MemberTierChangedNotice): void {
  scheduleNotificationSource(EVENT, () => notifyMemberTierChanged(getSupabaseServiceClient(), notice));
}
