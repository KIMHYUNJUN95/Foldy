import "server-only";

/**
 * 손님 메시지 알림(연결 묶음 1, 24a `guest_message.new` · `guest_message.stalled`, 결정 E4 · E5 · P3).
 *
 * - 새 메시지: 대화가 「답장 대기」로 **들어올 때** 한 번(P3 — 기다리는 동안 손님이 더 보내도 묶음, 다시 울리지 않음).
 *   키 = 받기 전 대화의 마지막 메시지 시각(대기 창) — 같은 순간 웹훅 둘이 같은 옛 상태를 읽어도 한 번만.
 *   넘긴 일(열림 · 맡음)에 맡은 사람이 있으면 그 사람에게만, 넘긴 일 하나에 한 번(E5). 아무도 안 맡았으면 원래 받는 사람.
 * - 답 없음(★ 급함): 손님 마지막 메시지 뒤 회사 기준 분(기본 10)이 지나도 답장 대기(끝난 미룸 포함) → 매분 보내기 틱이
 *   후보를 찾아 연다(E4). 사건 키 = 대화 + 마지막 직원 답장 시각(답장 창). 대기 한 번에 한 번 — 후보 함수가
 *   `guest_conversations.waiting_since`(대기 시작, 트리거) 뒤에 만든 사건 줄이 있으면 뺀다: 손님이 더 보내도 · 확인만 누르고
 *   답하지 않아도 · 끝난 미룸 뒤 손님이 써도 다시 안 울림. 처리 끝 뒤 다시 씀 · 미룸이 처음 끝남은 새 대기라 울린다.
 *   넘기기는 E1(① 뒤 5분 ② · 그 뒤 10분 ③ = 15분). 답장(외부 채널 포함 · 끝난 미룸 포함) · 대화 끝 · 미룸이면 닫는다.
 * 손님 이름 · 메시지 본문은 싣지 않는다(잠금 화면 · 로그) — 대화 id 만.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { closeNotificationIncident, enqueueNotification, type EnqueueInput, type EnqueueResult } from "@/lib/notifications/enqueue";
import type { RecipientContextCache } from "@/lib/notifications/context-cache";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { scheduleNotificationSource } from "@/lib/notifications/sources/run-after";
import { TRIGGER_MINUTE_EVENTS } from "@/lib/notifications/settings-model";

type Service = SupabaseClient<Database>;

/** 제품 기본 — 회사 화면 「언제부터 알릴까요」와 같은 값(SQL 후보 함수의 coalesce 10 과도 같아야 한다). */
export const GUEST_STALLED_DEFAULT_MINUTES = TRIGGER_MINUTE_EVENTS["guest_message.stalled"]!.defaultMinutes;
const STALLED_PREFIX = "guest_message.stalled:";

const msOf = (iso: string | null | undefined): string => {
  const ms = iso ? new Date(iso).getTime() : Number.NaN;
  return Number.isFinite(ms) ? String(ms) : "0";
};

export type GuestMessageNewInput = {
  organizationId: string;
  conversationId: string;
  /** 받기 전 대화의 마지막 메시지 시각(새 대화면 null) — 대기 창 키. */
  previousLastMessageAt: string | null;
  /** 이번에 들어온 손님 메시지 중 가장 늦은 시각. */
  latestGuestAt: string;
  /** 받기 전 대화 상태 — 「답장 대기」로 들어올 때만 울린다. */
  previousStatus: string;
  /** 받은 뒤 상태(`guest_conversation_apply_messages` 결과). */
  status: string;
};

export type OpenHandoff = { id: string; assignedTo: string | null };

/** 보낼지 · 누구에게 · 어떤 키로 — 순수 판정. null = 보내지 않음. */
export function guestMessageNewEvent(input: GuestMessageNewInput, handoff: OpenHandoff | null): EnqueueInput | null {
  if (input.status !== "awaiting") return null;
  const assigned = handoff?.assignedTo ?? null;
  const entering = input.previousStatus !== "awaiting";
  if (!assigned && !entering) return null;
  return {
    organizationId: input.organizationId,
    eventKey: "guest_message.new",
    href: `/mobile/messages/${input.conversationId}`,
    sourceType: "guest_conversation",
    sourceId: input.conversationId,
    dedupeKey:
      assigned && handoff
        ? `guest_message_new:handoff:${handoff.id}`
        : `guest_message_new:${input.conversationId}:${input.previousLastMessageAt ? msOf(input.previousLastMessageAt) : "initial"}`,
    ...(assigned ? { restrictToUserIds: [assigned] } : {}),
    payload: { conversationId: input.conversationId },
  };
}

async function readOpenHandoff(service: Service, organizationId: string, conversationId: string): Promise<OpenHandoff | null> {
  const res = await service
    .from("ai_handoffs")
    .select("id, assigned_to")
    .eq("organization_id", organizationId)
    .eq("conversation_id", conversationId)
    .in("status", ["open", "claimed"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (res.error) throw new Error(`guest_message_new_handoff_read_failed:${res.error.code ?? "unknown"}`);
  return res.data ? { id: res.data.id, assignedTo: res.data.assigned_to } : null;
}

export async function notifyGuestMessageNew(service: Service, input: GuestMessageNewInput): Promise<EnqueueResult | null> {
  if (input.status !== "awaiting") return null;
  const handoff = await readOpenHandoff(service, input.organizationId, input.conversationId);
  const event = guestMessageNewEvent(input, handoff);
  return event ? enqueueNotification(service, event) : null;
}

export function scheduleGuestMessageNewNotification(service: Service, input: GuestMessageNewInput): void {
  if (input.status !== "awaiting") return;
  scheduleNotificationSource("guest message new", () => notifyGuestMessageNew(service, input));
}

// ── 답 없음(★) ──────────────────────────────────────

export type GuestStalledCandidate = {
  organization_id: string;
  conversation_id: string;
  incident_key: string;
  last_guest_at: string;
  trigger_minutes: number;
};

export function guestMessageStalledEvent(candidate: GuestStalledCandidate): EnqueueInput {
  return {
    organizationId: candidate.organization_id,
    eventKey: "guest_message.stalled",
    href: `/mobile/messages/${candidate.conversation_id}`,
    sourceType: "guest_conversation",
    sourceId: candidate.conversation_id,
    incidentKey: candidate.incident_key,
    dedupeKey: `guest_message_stalled:${candidate.incident_key.slice(STALLED_PREFIX.length)}`.slice(0, 200),
    payload: { conversationId: candidate.conversation_id, minutes: candidate.trigger_minutes },
  };
}

export type GuestStalledRunResult = { candidates: number; opened: number; skipped: number; failed: number; closedAfterOpen: number };

type ConversationState = {
  status: string;
  snooze_until: string | null;
  last_guest_at: string | null;
  last_reply_at: string | null;
};

/** 사건을 연 뒤에도 아직 「답 없음」인가 — 답장 · 끝 · 아직 안 끝난 미룸이면 아니다. */
export function stillStalled(row: ConversationState | null, now: Date): boolean {
  if (!row || !row.last_guest_at) return false;
  if (row.last_reply_at && Date.parse(row.last_reply_at) >= Date.parse(row.last_guest_at)) return false;
  if (row.status === "awaiting") return true;
  if (row.status !== "snoozed") return false;
  const until = row.snooze_until ? Date.parse(row.snooze_until) : Number.NaN;
  return Number.isNaN(until) || until <= now.getTime();
}

/** 이 대화에서 지금 키가 아닌 열린 사건(지난 창에 남은 것)을 닫는다. */
async function closeStaleStalledIncidents(service: Service, candidate: GuestStalledCandidate): Promise<void> {
  const res = await service
    .from("notification_acks")
    .select("incident_key")
    .eq("organization_id", candidate.organization_id)
    .eq("event_key", "guest_message.stalled")
    .like("incident_key", `${STALLED_PREFIX}${candidate.conversation_id}:%`)
    .neq("incident_key", candidate.incident_key)
    .is("acked_at", null);
  if (res.error) throw new Error(`guest_stalled_stale_read_failed:${res.error.code ?? "unknown"}`);
  for (const row of (res.data ?? []) as Array<{ incident_key: string }>)
    await closeNotificationIncident(service, { organizationId: candidate.organization_id, incidentKey: row.incident_key });
}

async function readConversationState(service: Service, candidate: GuestStalledCandidate): Promise<ConversationState | null> {
  const res = await service
    .from("guest_conversations")
    .select("status, snooze_until, last_guest_at, last_reply_at")
    .eq("organization_id", candidate.organization_id)
    .eq("id", candidate.conversation_id)
    .maybeSingle();
  if (res.error) throw new Error(`guest_stalled_recheck_failed:${res.error.code ?? "unknown"}`);
  return (res.data as ConversationState | null) ?? null;
}

/**
 * 매분 보내기 라우트가 부른다. 엔진이 사건을 열지 않은 후보(받는 사람 없음 등)는 닫힌 사건 줄을 남겨
 * 같은 대기에서 매분 다시 후보가 되지 않게 한다(후보 함수가 손님 마지막 메시지 뒤의 사건 줄을 보고 뺀다).
 */
export async function runGuestStalledCheck(
  service: Service,
  options: { limit?: number; deadlineMs?: number; contextCache?: RecipientContextCache } = {},
): Promise<GuestStalledRunResult> {
  const result: GuestStalledRunResult = { candidates: 0, opened: 0, skipped: 0, failed: 0, closedAfterOpen: 0 };
  const { data, error } = await service.rpc("notification_guest_stalled_candidates", { p_limit: options.limit ?? 100 });
  if (error) {
    // 마이그레이션 전 배포(함수 없음)면 건너뛴다 — 다른 보내기는 그대로.
    console.error("[notifications] guest stalled candidates failed", error.code ?? "unknown");
    return result;
  }
  const candidates = (data ?? []) as GuestStalledCandidate[];
  result.candidates = candidates.length;
  for (const candidate of candidates) {
    if (options.deadlineMs !== undefined && Date.now() > options.deadlineMs) break;
    try {
      await closeStaleStalledIncidents(service, candidate);
      const enqueued = await enqueueNotification(service, guestMessageStalledEvent(candidate), {
        contextCache: options.contextCache,
      });
      if (enqueued.status === "queued" && enqueued.incidentId) {
        result.opened += 1;
        // 후보를 읽은 뒤 · 사건을 열기 전에 답장이 들어왔으면 닫을 사건이 없었다 → 열고 나서 다시 보고 바로 닫는다.
        if (!stillStalled(await readConversationState(service, candidate), new Date())) {
          await closeNotificationIncident(service, { organizationId: candidate.organization_id, incidentKey: candidate.incident_key });
          result.closedAfterOpen += 1;
        }
        continue;
      }
      if (enqueued.status === "failed") {
        result.failed += 1;
        continue;
      }
      result.skipped += 1;
      if (enqueued.status === "skipped" && enqueued.reason === "duplicate_incident") continue;
      const marker = await service.from("notification_acks").insert({
        organization_id: candidate.organization_id,
        incident_key: candidate.incident_key,
        event_key: "guest_message.stalled",
        next_step: null,
        acked_at: new Date().toISOString(),
        context: { skipped: enqueued.status === "skipped" ? enqueued.reason : "no_incident" },
      });
      if (marker.error && marker.error.code !== "23505")
        console.error("[notifications] guest stalled marker failed", marker.error.code ?? "unknown");
    } catch (err) {
      result.failed += 1;
      console.error("[notifications] guest stalled enqueue failed", err instanceof Error ? err.message : "unknown");
    }
  }
  return result;
}

/**
 * 받기(웹훅 · 가져오기) 뒤 열린 「답 없음」을 닫을까 — 직원 답장으로 대기를 벗어났으면(done 으로 바뀜) 받기 전 상태와 관계없이
 * (awaiting · 끝난 미룸 모두). 외부 채널(Airbnb · Booking · Beds24)에서 답해도, 과거 가져오기(backfill)로 답장이 들어와도
 * 이 길로 온다 — 닫기는 해가 없어 history 도 닫는다.
 */
export function shouldCloseStalledAfterApply(input: { previousStatus: string; statusAfter: string | null }): boolean {
  return input.statusAfter === "done" && input.previousStatus !== "done";
}

/** 이 대화의 열린 「답 없음」 사건을 모두 닫는다(답장 · 끝 · 미룸). 실패는 로그만 — 부른 동작을 깨뜨리지 않는다. */
export async function closeGuestStalledIncidents(service: Service, organizationId: string, conversationId: string): Promise<number> {
  const res = await service
    .from("notification_acks")
    .select("incident_key")
    .eq("organization_id", organizationId)
    .eq("event_key", "guest_message.stalled")
    .like("incident_key", `${STALLED_PREFIX}${conversationId}:%`)
    .is("acked_at", null);
  if (res.error) {
    console.error("[notifications] guest stalled close read failed", res.error.code ?? "unknown");
    return 0;
  }
  let closed = 0;
  for (const row of (res.data ?? []) as Array<{ incident_key: string }>) {
    try {
      if (await closeNotificationIncident(service, { organizationId, incidentKey: row.incident_key })) closed += 1;
    } catch (err) {
      console.error("[notifications] guest stalled close failed", err instanceof Error ? err.message : "unknown");
    }
  }
  return closed;
}

export function scheduleCloseGuestStalledIncidents(organizationId: string, conversationId: string): void {
  scheduleNotificationSource("guest stalled close", () =>
    closeGuestStalledIncidents(getSupabaseServiceClient(), organizationId, conversationId),
  );
}
