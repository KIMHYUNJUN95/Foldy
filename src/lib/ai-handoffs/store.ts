/**
 * 「넘긴 일」 — 메시지 받기 경로(웹훅 · 보정 조회 · `guest-messages/store.ts`)가 부르는 쓰기. `server-only` 를 붙이지 않는다
 * (받기 모듈을 시험이 그대로 가져다 쓴다). 알림 엔진을 부르지 않는다 — 새 손님 말은 다시 울리지 않는다(51a §9).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

type Service = SupabaseClient<Database>;

/**
 * 넘긴 뒤 손님이 또 보냄(웹훅 저장 경로) — 새 메시지 점 + 마지막 손님 시각. 기한 · 상태 · 알림은 그대로(다시 울리지 않음).
 * 넘긴 시각보다 뒤의 손님 말만 센다. 실패는 로그만(받기를 깨뜨리지 않는다).
 */
export async function markHandoffGuestMessage(
  service: Service,
  input: { organizationId: string; conversationId: string; at: string },
): Promise<void> {
  const at = new Date(input.at);
  if (Number.isNaN(at.getTime())) return;
  const iso = at.toISOString();
  const res = await service
    .from("ai_handoffs")
    .update({ has_new_guest_message: true, last_guest_message_at: iso })
    .eq("organization_id", input.organizationId)
    .eq("conversation_id", input.conversationId)
    .in("status", ["open", "claimed"])
    .lt("created_at", iso)
    .or(`last_guest_message_at.is.null,last_guest_message_at.lt."${iso}"`);
  if (res.error) console.error("[ai-handoffs] guest message mark", res.error.code ?? "unknown");
}
