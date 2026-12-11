import "server-only";

/**
 * 알림 받는 사람 — 권한 키 하나로 고르는 공용 판정(단계 N1, 24a §0).
 *
 * 후보는 DB `notification_member_candidates()` 한 곳이 정한다: 그 회사 활성 멤버 · 정지 아님 · **활성 플랫폼 운영자 아님**
 * (셀프 체크인 `checkin.member_can_receive` 와 같은 규칙). 키는 단계 표(`tierCan`)로 본다. 예전 `memberIdsWithCapability`
 * (운영자를 넣던 TS 판정)를 대신한다 — 근태 정정 · 오래 열린 근무 · 재류카드 만료 · 버그 신고가 모두 여기를 쓴다.
 *
 * 읽기에 실패하면 아무에게도 보내지 않는다(닫기). 세션에 묶지 않는다 — 서비스 클라이언트와 서버가 정한 회사 id 만 받는다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { tierCan, type Capability } from "@/config/capabilities";
import type { Database } from "@/types/database";

export async function notificationRecipientIdsWithCapability(
  service: SupabaseClient<Database>,
  organizationId: string,
  capability: Capability,
): Promise<string[]> {
  const { data, error } = await service.rpc("notification_member_candidates", { p_organization_id: organizationId });
  if (error) {
    console.error("[notifications] recipient candidates read failed", { code: error.code ?? "unknown" });
    return [];
  }
  return (data ?? []).filter((m) => tierCan(m.tier, capability)).map((m) => m.user_id);
}
