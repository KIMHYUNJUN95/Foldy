// 연결 주소 웹훅 「마지막 신호」 적기(PMS 0-C-2b, 마이그레이션 202612070401) — 인증을 통과한 배달 뒤에 라우트가 부른다(after).
// 1분에 한 번까지만 쓴다: UPDATE 의 WHERE 가 `last_webhook_at is null or < 지금-1분` 인 줄만 고른다(뜨거운 길에서 매번 쓰지 않게).
// 그 연결 줄 · 그 회사로만. 실패는 던지지 않는다 — 웹훅 처리는 이것과 상관없이 끝난다(로그는 오류 코드만).

import "server-only";

import { getSupabaseServiceClient } from "@/lib/supabase/service";

export const BEDS24_WEBHOOK_SIGNAL_THROTTLE_MS = 60_000;

export async function touchBeds24WebhookReceived(input: { organizationId: string; integrationId: string; now?: Date }): Promise<void> {
  try {
    const now = input.now ?? new Date();
    const cutoff = new Date(now.getTime() - BEDS24_WEBHOOK_SIGNAL_THROTTLE_MS).toISOString();
    const { error } = await getSupabaseServiceClient()
      .from("organization_integrations")
      .update({ last_webhook_at: now.toISOString() })
      .eq("id", input.integrationId)
      .eq("organization_id", input.organizationId)
      .eq("provider", "beds24")
      .or(`last_webhook_at.is.null,last_webhook_at.lt.${cutoff}`);
    if (error) console.error("[beds24/webhook] last signal write failed", error.code ?? "unknown");
  } catch {
    console.error("[beds24/webhook] last signal write threw");
  }
}
