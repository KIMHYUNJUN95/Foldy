import "server-only";

import type { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 같은 서류 id 로 두 번 넣기(23505) — 두 번 누르기 · 응답을 못 받고 다시 보내기. 이미 저장된 행이
 * **같은 조직 · 같은 사람 · 지금 카드**이면 앞의 요청이 끝까지 성공한 것이니 성공으로 돌려준다(2026-12-03 점검 ⑩).
 * 아직 지금 카드가 아니면(앞 요청이 올리기 중이거나 실패) 성공으로 보지 않는다.
 */
export function isUniqueViolation(error: { code?: string } | null | undefined): boolean {
  return error?.code === "23505";
}

export async function alreadySavedCurrent(
  service: ReturnType<typeof getSupabaseServiceClient>,
  target: { documentId: string; organizationId: string; userId: string },
): Promise<boolean> {
  const { data } = await service
    .from("staff_id_documents")
    .select("organization_id, user_id, is_current")
    .eq("id", target.documentId)
    .maybeSingle();
  return Boolean(data && data.organization_id === target.organizationId && data.user_id === target.userId && data.is_current);
}
