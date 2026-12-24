import "server-only";

/**
 * 자동 중지된 웹훅 → 앱 알림(56b §4 W4). 받는 사람은 그 회사에서 연결을 관리할 수 있는 사람(`integrations.manage`) —
 * 기존 「연결 끊김」 사건(`integration.disconnected`)을 그대로 쓴다. 키는 (웹훅, 멈춘 시각)이라 같은 중지에 한 번만 간다.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { enqueueNotification, type EnqueueInput } from "@/lib/notifications/enqueue";
import { WEBHOOK_PROVIDER } from "@/lib/notification-channels/webhook-payload";
import type { WebhookPauseNotice } from "@/lib/notification-channels/webhook-delivery";

type Service = SupabaseClient<Database>;

export function webhookPausedEvent(notice: WebhookPauseNotice): EnqueueInput {
  return {
    organizationId: notice.organization_id,
    eventKey: "integration.disconnected",
    href: "/mobile/settings/integrations",
    sourceType: "notification_channel",
    sourceId: notice.channel_id,
    dedupeKey: `webhook_paused:${notice.channel_id}:${notice.paused_at}`.slice(0, 200),
    payload: { integrationId: notice.channel_id, provider: WEBHOOK_PROVIDER },
  };
}

/** true = 저장됨(또는 회사가 그 알림을 꺼 둠 · 이미 알림) → 알렸다고 표시해도 된다. false = 저장 실패 → 다음 틱이 다시. */
export async function saveWebhookPauseNotice(service: Service, notice: WebhookPauseNotice): Promise<boolean> {
  const result = await enqueueNotification(service, webhookPausedEvent(notice));
  return result.status !== "failed";
}
