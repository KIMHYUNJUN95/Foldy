import "server-only";

/**
 * 자동 발송 멈춤 알림(`guest_ai.auto_send_stopped`, 24a 2순위 · 51d §5-7) — 하루 한 번 품질 확인이 「자동 발송」 주제를
 * 「직원 확인 후 발송」으로 내리면 손님 메시지를 관리하는 사람에게. 시스템 사건이라 뺄 사람이 없다.
 *
 * - 알림은 내린 순간이 아니라 **저장된 멈춘 때**(`ai_auto_policies.auto_stopped_at`)를 보고 만든다. 알림이 실패해도 다음 바퀴가
 *   이틀 안이면 다시 집는다 — 내리기는 됐는데 알림만 조용히 사라지지 않는다.
 * - 회사 날짜 하루 하나: 그날 여러 주제가 멈춰도 한 알림(대표 주제 + 개수).
 * - 사람이 먼저 방식을 다시 정한 주제는 멈춘 때가 지워져 알리지 않는다.
 * - 고객 글 · 답 내용은 읽지도 싣지도 않는다. 기본 주제 이름은 싣지 않고(보는 사람 언어로 그린다) 회사가 만든 주제만 저장된 이름을 싣는다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database";
import type { AutoReplyStopReason } from "@/lib/ai/auto-reply-types";
import { isDefaultTopicKey } from "@/lib/ai/kb-model";
import { enqueueNotification, type EnqueueInput } from "@/lib/notifications/enqueue";
import { loadSentMarks, recordSentMark } from "@/lib/notifications/sent-marks";
import { readOrgLocale } from "@/lib/org-locale";
import { zonedToday } from "@/lib/zoned-date";

type Service = SupabaseClient<Database>;

/** 이보다 오래된 멈춤은 알리지 않는다. 품질 확인이 하루 한 번이라, 한가한 회사도 다음 확인 때 한 번은 더 시도한다. */
export const AUTO_SEND_STOPPED_WINDOW_MS = 2 * 86_400_000;

type StoppedTopic = { topicKey: string; topicName: Record<string, string> | null; reason: AutoReplyStopReason };

export function autoSendStoppedEvent(organizationId: string, dayKey: string, topic: StoppedTopic, count: number): EnqueueInput {
  return {
    organizationId,
    eventKey: "guest_ai.auto_send_stopped",
    href: "/mobile/messages",
    sourceType: "organization",
    sourceId: organizationId,
    dedupeKey: `auto_send_stopped:${organizationId}:${dayKey}`,
    payload: { dayKey, topicKey: topic.topicKey, topicName: topic.topicName, reason: topic.reason, count },
  };
}

/** 이 서버가 이미 끝낸 회사 + 날짜 — 매분 표시를 다시 읽지 않게. */
const done = new Set<string>();

/** 시험용 — 메모리 기록 지우기. */
export function resetAutoSendStoppedMemo(): void {
  done.clear();
}

function namesOf(value: Json | undefined): Record<string, string> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const names = Object.entries(value).filter((pair): pair is [string, string] => typeof pair[1] === "string" && pair[1].trim().length > 0);
  return names.length > 0 ? Object.fromEntries(names) : null;
}

/** 최근 멈춘 주제를 날짜마다 한 번 알린다. 실패는 던진다 — 부르는 한 바퀴가 잡고, 다음 바퀴가 다시 한다. */
export async function notifyAutoSendStopped(service: Service, organizationId: string, now: Date): Promise<void> {
  const stopped = await service
    .from("ai_auto_policies")
    .select("topic_key, auto_stopped_at, auto_stopped_reason")
    .eq("organization_id", organizationId)
    .is("building_id", null)
    .is("channel", null)
    .gte("auto_stopped_at", new Date(now.getTime() - AUTO_SEND_STOPPED_WINDOW_MS).toISOString())
    .order("topic_key");
  if (stopped.error) throw new Error(`auto_send_stopped_read_failed:${stopped.error.code ?? "unknown"}`);
  const rows = stopped.data ?? [];
  if (rows.length === 0) return;

  const { timezone } = await readOrgLocale(service, organizationId);
  const days = new Map<string, Array<{ topicKey: string; reason: AutoReplyStopReason }>>();
  for (const row of rows) {
    if (!row.auto_stopped_at || !row.auto_stopped_reason) continue;
    const dayKey = zonedToday(timezone, new Date(row.auto_stopped_at));
    days.set(dayKey, [...(days.get(dayKey) ?? []), { topicKey: row.topic_key, reason: row.auto_stopped_reason }]);
  }
  const keyOf = (dayKey: string) => `auto_send_stopped:${organizationId}:${dayKey}`;
  const open = [...days.keys()].filter((dayKey) => !done.has(keyOf(dayKey))).sort();
  if (open.length === 0) return;
  const sent = await loadSentMarks(service, organizationId, open.map(keyOf));

  for (const dayKey of open) {
    const key = keyOf(dayKey);
    if (sent.has(key)) {
      done.add(key);
      continue;
    }
    const topics = days.get(dayKey)!;
    const first = topics[0];
    const result = await enqueueNotification(
      service,
      autoSendStoppedEvent(organizationId, dayKey, { ...first, topicName: await customTopicName(service, organizationId, first.topicKey) }, topics.length),
    );
    // 받는 사람이 없거나 회사가 끔 — 이 서버에선 다시 보지 않되 표시는 남기지 않는다(번역 한도와 같은 규칙).
    if (result.status === "skipped") done.add(key);
    // 일부라도 못 넣었으면 표시하지 않는다 — 다음 바퀴가 다시, 이미 간 사람은 dedupe 키가 막는다.
    if (result.status === "queued" && !(result.failed > 0)) {
      done.add(key);
      await recordSentMark(service, organizationId, key);
    }
  }
}

export async function customTopicName(service: Service, organizationId: string, topicKey: string): Promise<Record<string, string> | null> {
  if (isDefaultTopicKey(topicKey)) return null;
  const { data, error } = await service.from("knowledge_topics_custom").select("name").eq("organization_id", organizationId).eq("key", topicKey).maybeSingle();
  if (error) throw new Error(`auto_send_stopped_topic_read_failed:${error.code ?? "unknown"}`);
  return namesOf(data?.name);
}
