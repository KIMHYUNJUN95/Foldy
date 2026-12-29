import "server-only";

/**
 * 「답변 필요」 알림(`guest_ai.kb_gap`, 51 F29 · 51a §10-19) — 같은 건물에서 같은 주제의 답 없는 질문이 회사 기준만큼 쌓이면,
 * 지식베이스 답을 승인할 수 있는 사람에게. 기준(켜기 · 기간 · 건수)은 회사가 정한다.
 *
 * - 같은 주제는 답을 승인하거나 질문을 제외할 때까지 한 번만: 알린 질문에 `gap_notified_at` 을 남기고, 그 질문이 남아 있으면 다시 알리지 않는다.
 * - 한 번에 여러 주제가 넘으면 알림 하나(가장 많이 쌓인 주제 + 주제 수).
 * - 고객 글 · 답 내용은 싣지 않는다. 회사가 만든 주제만 저장된 이름을 싣는다.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { gapAlerts } from "@/lib/ai/kb-gaps-model";
import { loadGapAlert, loadGapGroups } from "@/lib/ai/kb-gaps-server";
import { enqueueNotification } from "@/lib/notifications/enqueue";
import { customTopicName } from "@/lib/notifications/sources/auto-send-stopped";

type Service = SupabaseClient<Database>;

/** 바퀴는 매분 돌지만 쌓이는 일은 느리다 — 이 서버에서 회사마다 이만큼에 한 번만 센다. */
export const KB_GAP_CHECK_MS = 10 * 60_000;
const checked = new Map<string, number>();

/** 시험용 — 메모리 기록 지우기. */
export function resetKbGapMemo(): void {
  checked.clear();
}

/** 실패는 던진다 — 부르는 한 바퀴가 잡고, 다음 바퀴가 다시 한다. */
export async function notifyKbGaps(service: Service, organizationId: string, now: Date): Promise<void> {
  const last = checked.get(organizationId);
  if (last !== undefined && now.getTime() - last < KB_GAP_CHECK_MS) return;
  const alert = await loadGapAlert(service, organizationId);
  if (alert.enabled) {
    const { groups, notified } = await loadGapGroups(service, organizationId, now);
    const hits = gapAlerts(groups, notified, alert, now);
    const [first] = hits;
    if (first) {
      const result = await enqueueNotification(service, {
        organizationId,
        eventKey: "guest_ai.kb_gap",
        href: "/mobile/messages",
        sourceType: "organization",
        sourceId: organizationId,
        // 가장 오래된 남은 질문이 열쇠 — 다시 시도해도 같고, 처리한 뒤 새로 쌓이면 달라진다.
        dedupeKey: `kb_gap:${organizationId}:${first.topicKey}:${first.since}`,
        payload: { topicKey: first.topicKey, topicName: await customTopicName(service, organizationId, first.topicKey), count: first.count, days: alert.days, topics: hits.length },
      });
      // 일부라도 못 넣었으면 표시하지 않는다 — 다시 하고, 이미 간 사람은 dedupe 키가 막는다.
      if (result.status === "queued" && result.failed > 0) return;
      // 회사가 앱 알림을 끈 경우도 이번 것은 끝난 것으로 — 채널(Slack · 웹훅)로는 이미 나가서, 표시하지 않으면 거듭 간다.
      if (result.status === "queued" || (result.status === "skipped" && result.reason === "suppressed")) {
        for (const hit of hits) {
          const { error } = await service
            .from("ai_auto_replies")
            .update({ gap_notified_at: now.toISOString() })
            .eq("organization_id", organizationId)
            .eq("topic_key", hit.topicKey)
            .is("body", null)
            .is("gap_notified_at", null)
            .gte("guest_sent_at", hit.since)
            .lte("guest_sent_at", hit.until);
          if (error) throw new Error(`kb_gap_mark_failed:${error.code ?? "unknown"}`);
        }
      }
    }
  }
  checked.set(organizationId, now.getTime());
}
