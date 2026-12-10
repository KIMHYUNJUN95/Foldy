import "server-only";

import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 청소 배정 설정 · 근무 조건 바꾼 기록(누가 · 언제 · 무엇을) — `cleaning_assign_setting_logs` 한 줄.
 * 「use server」 파일에서 내보내면 부를 수 있는 액션이 되므로 여기(서버 전용 모듈)에 둔다 — 배정 설정 · 근무 조건 액션이 같이 쓴다.
 */
export async function writeSettingLog(organizationId: string, actorId: string, changes: Record<string, unknown>) {
  await getSupabaseServiceClient().from("cleaning_assign_setting_logs").insert({ actor_id: actorId, changes: changes as never, organization_id: organizationId });
}
