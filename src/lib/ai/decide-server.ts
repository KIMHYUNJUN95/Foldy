import "server-only";

/**
 * 판정 하나의 서버 짝(묶음 D) — 대화 · 회사 설정 · KB 를 읽어 `decideAiAction` 을 부르고,
 * 넘김이면 묶음 C 의 `openOrMergeHandoff` 를, 기록을 원하면 `ai_runs` 한 줄(근거 · 판정)을 남긴다. docs/product/51a §11.
 *
 * - 조직 id 는 언제나 부르는 쪽(세션 · 크론)이 준다. 모든 읽기 · 쓰기에 조직 조건.
 * - 자동 발송은 하지 않는다(묶음 G) — `auto` 판정도 기록은 `to_review` 로 남는다. `kind` 는 실행 종류(초안 판정 = draft)라
 *   판정 결과는 `decision` 칸이 나타낸다(`auto_send` 는 G 가 실제로 보낼 때).
 * - 손님 글 원문은 판정 정규식에만 쓰고 모델에 보내지 않는다. 모델에는 `MaskedText` 만(초안 쪽 책임).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { openOrMergeHandoff } from "@/lib/ai-handoffs/server";
import {
  decideAiAction,
  decisionBookingStatus,
  resolvePolicyMode,
  type AiDecision,
  type AutoPolicyRow,
  type DecisionInput,
} from "@/lib/ai/decide";
import {
  countKnowledgeItems,
  evidenceSnapshot,
  loadNeverAutoTopics,
  searchKnowledge,
  type KbEvidenceSnapshot,
  type KbHit,
} from "@/lib/ai/kb-search";
import { hasAnthropicKey } from "@/lib/guest-messages/ai-config";
import { assistCapReached } from "@/lib/guest-messages/ai-assist-server";
import { envAllowsSend } from "@/lib/org-settings-model";

type Service = SupabaseClient<Database>;

/** 끝에서부터 볼 host 메시지 수 — 연속 자동 한도(최대 50)보다 넉넉히. */
const RECENT_HOST_LINES = 60;

export class AiDecisionTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiDecisionTargetError";
  }
}

export type DecisionContext = Omit<DecisionInput, "guestText" | "topicKey" | "model" | "policyMode" | "evidence"> & {
  buildingId: string | null;
  roomId: string | null;
  audience: "booked" | "inquiry";
  policyRows: AutoPolicyRow[];
};

/** origin 이 없는 host 줄 = 채널(Airbnb · Booking 앱)에서 직원이 직접 보낸 답 — 사람 답으로 센다. */
function isHumanReply(origin: string | null): boolean {
  return origin === null || origin === "staff" || origin === "ai_draft";
}

/** 사람 답 이후 이어진 AI 자동 답 수 · 마지막 사람 답 시각 — host 메시지를 최근 순으로 받는다. */
export function hostRunStats(rows: ReadonlyArray<{ origin: string | null; sent_at: string }>): {
  consecutiveAutoCount: number;
  lastHumanReplyAt: string | null;
} {
  let consecutiveAutoCount = 0;
  let counting = true;
  let lastHumanReplyAt: string | null = null;
  for (const row of rows) {
    if (row.origin === "ai_auto") {
      if (counting) consecutiveAutoCount += 1;
      continue;
    }
    if (isHumanReply(row.origin)) {
      counting = false;
      lastHumanReplyAt ??= row.sent_at;
      break;
    }
  }
  return { consecutiveAutoCount, lastHumanReplyAt };
}

export async function loadDecisionContext(
  service: Service,
  input: { organizationId: string; conversationId: string; now: Date },
): Promise<DecisionContext> {
  const { organizationId, conversationId, now } = input;
  const { data: conversation, error } = await service
    .from("guest_conversations")
    .select("id, channel, check_in_date, check_out_date, ai_paused_until, last_guest_at, property_id, room_id, reservation_id")
    .eq("organization_id", organizationId)
    .eq("id", conversationId)
    .maybeSingle();
  if (error) throw new Error(`decision conversation read failed: ${error.code ?? "unknown"}`);
  if (!conversation) throw new AiDecisionTargetError("conversation not found");

  const [org, settings, property, reservation, hosts, policies, neverAuto, kbCount] = await Promise.all([
    service.from("organizations").select("timezone").eq("id", organizationId).maybeSingle(),
    service
      .from("ai_org_settings")
      .select("enabled, paused_at, human_active_minutes, max_consecutive_auto, access_info_days_before")
      .eq("organization_id", organizationId)
      .maybeSingle(),
    conversation.property_id
      ? service.from("properties").select("building_id").eq("organization_id", organizationId).eq("id", conversation.property_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    conversation.reservation_id
      ? service.from("reservations").select("status, raw_payload").eq("organization_id", organizationId).eq("id", conversation.reservation_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    service
      .from("guest_messages")
      .select("origin, sent_at")
      .eq("organization_id", organizationId)
      .eq("conversation_id", conversationId)
      .eq("direction", "host")
      .order("sent_at", { ascending: false })
      .limit(RECENT_HOST_LINES),
    service.from("ai_auto_policies").select("topic_key, building_id, channel, mode").eq("organization_id", organizationId),
    loadNeverAutoTopics(service, organizationId),
    countKnowledgeItems(service, organizationId),
  ]);
  for (const result of [org, settings, property, reservation, hosts, policies]) {
    if (result.error) throw new Error(`decision context read failed: ${result.error.code ?? "unknown"}`);
  }
  const timezone = org.data?.timezone;
  if (!timezone) throw new AiDecisionTargetError("organization timezone missing");

  const reservationRow = reservation.data as { status: string | null; raw_payload: unknown } | null;
  const rawPayload = reservationRow?.raw_payload;
  const bookingStatus = decisionBookingStatus({
    hasReservation: reservationRow !== null,
    reservationStatus: reservationRow?.status ?? null,
    rawPayloadStatus: rawPayload && typeof rawPayload === "object" && !Array.isArray(rawPayload) ? (rawPayload as Record<string, unknown>).status : undefined,
  });
  const stats = hostRunStats((hosts.data ?? []) as Array<{ origin: string | null; sent_at: string }>);
  const row = settings.data;
  const budgetLeft = !(await assistCapReached(service, organizationId, now));

  return {
    now,
    timezone,
    org: row
      ? {
          enabled: row.enabled,
          paused: row.paused_at !== null,
          humanActiveMinutes: row.human_active_minutes,
          maxConsecutiveAuto: row.max_consecutive_auto,
          accessInfoDaysBefore: row.access_info_days_before,
        }
      : null,
    platformAutoOn: hasAnthropicKey() && envAllowsSend(process.env.GUEST_MESSAGES_SEND_ENABLED, true),
    budgetLeft,
    conversation: {
      channel: conversation.channel,
      bookingStatus,
      checkInDate: conversation.check_in_date,
      checkOutDate: conversation.check_out_date,
      aiPausedUntil: conversation.ai_paused_until,
      lastGuestAt: conversation.last_guest_at,
      lastHumanReplyAt: stats.lastHumanReplyAt,
      consecutiveAutoCount: stats.consecutiveAutoCount,
    },
    companyNeverAutoTopics: neverAuto,
    orgKbCount: kbCount,
    buildingId: (property.data as { building_id: string | null } | null)?.building_id ?? null,
    roomId: conversation.room_id,
    audience: bookingStatus === "confirmed" ? "booked" : "inquiry",
    policyRows: (policies.data ?? []) as AutoPolicyRow[],
  };
}

export type RunAiDecisionInput = {
  organizationId: string;
  conversationId: string;
  /** 손님 글 원문 — 판정 정규식에만 쓴다. */
  guestText: string;
  topicKey: string | null;
  lang?: string | null;
  model: DecisionInput["model"];
  now?: Date;
  /** 주면 `ai_runs` 한 줄을 남긴다(id = 초안 id). 보낼 때 `linkMessageToRun` 으로 메시지에 잇는다. */
  record?: { runId: string; messageId?: string | null; confidence?: number | null; promptVersion?: string | null };
  /** false = 넘김 판정이어도 대기함을 열지 않는다(시험 채팅창 · 보내지 않는 모드). 기본 true. */
  openHandoff?: boolean;
};

export type RunAiDecisionResult = {
  decision: AiDecision;
  /** 판정이 근거로 쓴 항목만 — id · 주제 · 범위(원문은 돌려주지 않는다). */
  evidence: KbEvidenceSnapshot[];
  handoff: { id: string; created: boolean; count: number } | null;
};

export async function runAiDecision(service: Service, input: RunAiDecisionInput): Promise<RunAiDecisionResult> {
  const now = input.now ?? new Date();
  const context = await loadDecisionContext(service, { organizationId: input.organizationId, conversationId: input.conversationId, now });
  // 주제를 모르면 검색하지 않는다 — 관계없는 항목이 근거 · 기록에 남지 않게(판정은 topic_unknown 넘김).
  const hits: KbHit[] = input.topicKey
    ? await searchKnowledge(service, {
        organizationId: input.organizationId,
        buildingId: context.buildingId,
        roomId: context.roomId,
        audience: context.audience,
        lang: input.lang ?? null,
        topicKeys: [input.topicKey],
        now,
      })
    : [];
  const decision = decideAiAction({
    ...context,
    guestText: input.guestText,
    topicKey: input.topicKey,
    model: input.model,
    policyMode: resolvePolicyMode(context.policyRows, {
      topicKey: input.topicKey,
      buildingId: context.buildingId,
      channel: context.conversation.channel,
    }),
    evidence: hits.map((hit) => ({
      id: hit.itemId,
      status: hit.status,
      audience: hit.audience,
      validFrom: hit.validFrom,
      validUntil: hit.validUntil,
    })),
  });

  const evidence = evidenceSnapshot(hits, decision.evidenceIds);

  // 넘김을 먼저 연다 — 기록의 outcome 이 실제로 일어난 일과 맞게(열기 실패 = failed 로 남기고 오류를 그대로 던짐).
  let handoff: RunAiDecisionResult["handoff"] = null;
  let handoffError: unknown = null;
  if (decision.handoff && input.openHandoff !== false) {
    try {
      const opened = await openOrMergeHandoff(service, {
        organizationId: input.organizationId,
        sourceType: "guest_conversation",
        sourceId: input.conversationId,
        reasonCode: decision.handoff.reasonCode,
        severity: decision.handoff.severity,
        buildingId: context.buildingId,
        conversationId: input.conversationId,
        now,
      });
      handoff = { id: opened.id, created: opened.created, count: opened.count };
    } catch (error) {
      handoffError = error;
    }
  }

  if (input.record) {
    // 넘김인데 대기함을 열지 않았으면(보내지 않는 모드) 결과는 아직 없음(null).
    const outcome = handoffError ? "failed" : handoff ? "handed_off" : decision.action === "handoff" ? null : "to_review";
    const { error } = await service.from("ai_runs").insert({
      id: input.record.runId,
      organization_id: input.organizationId,
      product: "guest_message",
      kind: "draft",
      conversation_id: input.conversationId,
      message_id: input.record.messageId ?? null,
      kb_item_ids: decision.evidenceIds,
      kb_evidence: evidence,
      decision: decision.action,
      decision_reasons: decision.reasons,
      confidence: input.record.confidence ?? null,
      outcome,
      prompt_version: input.record.promptVersion ?? null,
    });
    if (error) {
      // 대기함이 이미 열렸거나(다시 시도하면 count 가 또 오름) 열기 오류가 먼저면 기록 실패는 로그만 — 넘김 결과 · 열기 오류가 우선.
      if (handoff || handoffError) console.error("[ai-decide] run record failed", { code: error.code ?? "unknown" });
      else throw new Error(`ai run record failed: ${error.code ?? "unknown"}`);
    }
  }
  if (handoffError) throw handoffError;

  return { decision, evidence, handoff };
}
