import "server-only";

/**
 * 판정 하나의 서버 짝(묶음 D) — 대화 · 회사 설정 · KB 를 읽어 `decideAiAction` 을 부르고,
 * 넘김이면 묶음 C 의 `openOrMergeHandoff` 를, 기록을 원하면 `ai_runs` 한 줄(근거 · 판정)을 남긴다. docs/product/51a §11.
 *
 * - 조직 id 는 언제나 부르는 쪽(세션 · 크론)이 준다. 모든 읽기 · 쓰기에 조직 조건.
 * - 자동 발송은 하지 않는다(묶음 G) — `auto` 판정도 기록은 `to_review` 로 남는다. `kind` 는 실행 종류(초안 판정 = draft)라
 *   판정 결과는 `decision` 칸이 나타낸다(`auto_send` 는 G 가 실제로 보낼 때).
 * - 손님 글 원문은 판정 정규식에만 쓰고 모델에 보내지 않는다. 모델에는 `MaskedText` 만(초안 쪽 책임).
 * - 근거 순서(E2-c, 51a §10-15): 승인 KB › 참고 자료(주제를 몰라도 검색 — 가린 손님 글의 임베딩) › 넘김.
 *   자료 검색은 회사 AI 한도가 남았을 때만(질문 임베딩도 같은 한도 아래). 검색 실패는 자료 없음으로.
 * - 「자료와 다름」: KB 답을 쓰는 판정이면 비슷함 높은 대목을 KB 답과 AI 로 비교(`reference-compare` — 캐시 · 예약 후 정산 · 한도)해
 *   실제로 다른 것만 표시. 비교를 못 하면 표시 없음.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { openOrMergeHandoff } from "@/lib/ai-handoffs/server";
import {
  conflictCandidateIds,
  decideAiAction,
  decisionBookingStatus,
  resolvePolicyMode,
  type AiDecision,
  type AutoPolicyRow,
  type AutoReplyGate,
  type DecisionInput,
} from "@/lib/ai/decide";
import {
  AUTO_REPLY_DEFAULT_CONDITIONS,
  autoSendEnvOn,
  buildingViewOf,
  normalizeChannels,
  normalizeStages,
  scheduleOrDefault,
  thresholdsOf,
  type TopicQuality,
} from "@/lib/ai/auto-reply-model";
import { AUTO_REPLY_LIMITS } from "@/lib/ai/auto-reply-types";
import {
  countKnowledgeItems,
  evidenceSnapshot,
  loadNeverAutoTopics,
  searchKnowledge,
  type KbEvidenceSnapshot,
  type KbHit,
} from "@/lib/ai/kb-search";
import { maskStoredAccessCodes } from "@/lib/ai/access-codes-server";
import { equipmentBlocksAuto } from "@/lib/ai/equipment-model";
import { loadEquipmentFacts, type EquipmentFacts } from "@/lib/ai/equipment-server";
import { loadKbSecrets } from "@/lib/ai/kb-server";
import { maskForModel, type MaskedText } from "@/lib/ai/mask";
import { compareWithClaude, findDifferingReferences, type ComparePair, type ReferenceComparer } from "@/lib/ai/reference-compare";
import { proposeFrequentReferenceCandidates, searchReferences, type ReferenceHit } from "@/lib/ai/reference-server";
import { canSendOverseas } from "@/lib/ai/org-settings-server";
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

/** 자동 응답 조건(51d) — 주제를 고르기 전 값. 주제별 품질은 `decisionInputOf` 가 고른다. */
export type AutoGateContext = Omit<AutoReplyGate, "quality"> & { qualityOf: Readonly<Record<string, TopicQuality>> };

/**
 * 플랫폼 스위치 — AI 가 고객에게 직접 보내도 되나. `GUEST_AI_AUTO_SEND_ENABLED=1`(기본 꺼짐) 이고 손님 메시지 발송 스위치도 켜져 있을 때만.
 * 꺼져 있으면 답은 만들고 직원 답과 비교만 한다(51d §5-2). 회사마다의 발송 칸은 보낼 때 따로 본다.
 */
export function aiAutoSendPlatformOn(): boolean {
  return hasAnthropicKey() && envAllowsSend(process.env.GUEST_MESSAGES_SEND_ENABLED, true) && autoSendEnvOn();
}

const NO_QUALITY: TopicQuality = { samples: 0, same: 0, reask: 0 };
const DAY_MS = 86_400_000;

/**
 * 자동 응답 조건 읽기 — 대화 판정과 시험 채팅이 같이 쓴다. 회사 설정 · 그 건물의 설정 줄(모두 조직 조건) · 주제별 품질.
 * - 설정 줄이 없는 회사 = 시작 안 함. 건물을 모르거나 줄이 없으면 건물 꺼짐.
 * - 품질(`ai_auto_quality`, 최근 90일)은 자동 발송으로 저장한 주제가 있을 때만 센다. 세기가 실패하면 모르는 것으로 본다 —
 *   자동만 막히고(`auto_quality_low`) 초안은 그대로 만들어진다. 이미 켠 주제는 내릴 때 기준(`qualityDemotes`)으로만 막는다.
 * - 저장된 채널 · 단계 꼴이 틀리면 빈 목록(닫힘).
 */
export async function loadAutoGate(
  service: Service,
  input: { organizationId: string; buildingId: string | null; now: Date; hasAutoPolicy: boolean },
): Promise<AutoGateContext> {
  const { organizationId, buildingId, now } = input;
  const [settings, building, quality] = await Promise.all([
    service
      .from("ai_org_settings")
      .select("schedule, auto_started_at, auto_paused_at, auto_wait_minutes, auto_channels, auto_stages, auto_handoff_words, auto_min_samples, auto_min_match_pct, auto_max_reask_pct")
      .eq("organization_id", organizationId)
      .maybeSingle(),
    buildingId
      ? service
          .from("ai_auto_building_settings")
          .select("building_id, enabled, excluded_topics, schedule, wait_minutes, channels, stages")
          .eq("organization_id", organizationId)
          .eq("building_id", buildingId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    input.hasAutoPolicy
      ? service.rpc("ai_auto_quality", {
          p_organization_id: organizationId,
          p_since: new Date(now.getTime() - AUTO_REPLY_LIMITS.qualityDays * DAY_MS).toISOString(),
        })
      : Promise.resolve({ data: [], error: null }),
  ]);
  for (const result of [settings, building]) {
    if (result.error) throw new Error(`auto reply settings read failed: ${result.error.code ?? "unknown"}`);
  }
  if (quality.error) console.error("[ai-decide] auto quality skipped", { code: quality.error.code ?? "unknown" });
  const qualityOf: Record<string, TopicQuality> = {};
  for (const row of (quality.error || !Array.isArray(quality.data) ? [] : quality.data) as Array<{ topic_key: string; samples: number; same_count: number; reask_count: number; answered?: number | null }>) {
    qualityOf[row.topic_key] = { samples: Number(row.samples), same: Number(row.same_count), reask: Number(row.reask_count), answered: Number(row.answered ?? row.samples) };
  }
  const row = settings.data;
  const buildingRow = building.data;
  return {
    started: Boolean(row?.auto_started_at),
    paused: Boolean(row?.auto_paused_at),
    conditions: row
      ? {
          schedule: scheduleOrDefault(row.schedule),
          waitMinutes: row.auto_wait_minutes,
          channels: normalizeChannels(row.auto_channels) ?? [],
          stages: normalizeStages(row.auto_stages) ?? [],
        }
      : AUTO_REPLY_DEFAULT_CONDITIONS,
    building: buildingRow ? buildingViewOf(buildingRow.building_id, "", buildingRow) : null,
    handoffWords: row?.auto_handoff_words ?? [],
    thresholds: thresholdsOf(row),
    qualityOf,
    qualityUnknown: Boolean(quality.error) || !Array.isArray(quality.data),
  };
}

export type DecisionContext = Omit<DecisionInput, "guestText" | "topicKey" | "model" | "policyMode" | "evidence" | "references" | "autoReply"> & {
  /** 자동 응답 조건. 없으면(옛 호출) 닫힘 — 자동 발송 안 됨. */
  autoGate?: AutoGateContext;
  buildingId: string | null;
  guestName: string | null;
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
    .select("id, channel, check_in_date, check_out_date, ai_paused_until, last_guest_at, property_id, room_id, reservation_id, guest_name")
    .eq("organization_id", organizationId)
    .eq("id", conversationId)
    .maybeSingle();
  if (error) throw new Error(`decision conversation read failed: ${error.code ?? "unknown"}`);
  if (!conversation) throw new AiDecisionTargetError("conversation not found");

  const [org, settings, property, reservation, hosts, policies, neverAuto, kbCount] = await Promise.all([
    service.from("organizations").select("timezone").eq("id", organizationId).maybeSingle(),
    service
      .from("ai_org_settings")
      .select("enabled, paused_at, human_active_minutes, max_consecutive_auto, access_info_days_before, reference_auto_send")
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
  const buildingId = (property.data as { building_id: string | null } | null)?.building_id ?? null;
  const policyRows = (policies.data ?? []) as AutoPolicyRow[];
  const autoGate = await loadAutoGate(service, { organizationId, buildingId, now, hasAutoPolicy: policyRows.some((policy) => policy.mode === "auto") });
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
          referenceAutoSend: row.reference_auto_send === true,
        }
      : null,
    platformAutoOn: aiAutoSendPlatformOn(),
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
    autoGate,
    buildingId,
    roomId: conversation.room_id,
    guestName: conversation.guest_name,
    audience: bookingStatus === "confirmed" ? "booked" : "inquiry",
    policyRows,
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
  /** 「자료와 다름」 비교 공급자 — 시험용. 기본 Claude. */
  compare?: ReferenceComparer;
};

/** 참고 자료 근거의 기록 꼴(`ai_runs.kb_evidence` 안, KB 줄과 함께) — 칩 「자료에서 찾음 · 이름 · N쪽」. 대목 글은 넣지 않는다. */
export type ReferenceEvidenceSnapshot = {
  kind: "reference";
  id: string;
  sourceId: string;
  title: string;
  page: number | null;
  scope: ReferenceHit["scope"];
  contentHash: string;
};

/** `ai_runs.reference_chunk_ids` · `_hashes` 상한(판정은 최대 `REFERENCE_DECISION_RULES.maxEvidence` 개). */
const MAX_REFERENCE_RECORD = 50;

/** 가린 손님 글로 자료 검색 — 가리기 · 비밀 읽기 · 임베딩 · 검색 중 하나라도 실패하면 자료 없음(판정은 KB · 넘김으로). */
async function referenceHitsFor(
  service: Service,
  context: DecisionContext,
  input: { organizationId: string; guestText: string; now: Date },
): Promise<ReferenceHit[]> {
  if (!context.budgetLeft || !input.guestText.trim()) return [];
  try {
    // 저장소 방 번호는 Voyage 로 가기 전에 DB 안에서 먼저 가린다(실패하면 검색 없이 — 아래 catch).
    const [storedMasked, secrets] = await Promise.all([
      maskStoredAccessCodes(service, input.organizationId, [input.guestText]),
      loadKbSecrets(service, input.organizationId),
    ]);
    const query: MaskedText = maskForModel(storedMasked[0], {
      source: "guest",
      secrets: [...secrets.wifi, ...secrets.entry],
      names: context.guestName ? [context.guestName] : [],
    });
    return await searchReferences(service, {
      organizationId: input.organizationId,
      buildingId: context.buildingId,
      roomId: context.roomId,
      query,
      now: input.now,
    });
  } catch (error) {
    console.error("[ai-decide] reference search skipped", { message: error instanceof Error ? error.message : "unknown" });
    return [];
  }
}

/** KB 답을 쓰는 판정만 — 비슷함 높은 대목 × 근거 KB 답을 비교해 실제로 다른 대목 id. 무엇이 실패해도 빈 묶음. */
async function differingReferences(
  service: Service,
  input: { organizationId: string; now: Date; compare: ReferenceComparer; decision: AiDecision; hits: readonly KbHit[]; referenceHits: readonly ReferenceHit[] },
): Promise<Set<string>> {
  if (input.decision.action === "handoff" || input.decision.evidenceIds.length === 0) return new Set();
  const candidates = conflictCandidateIds(input.referenceHits.map((hit) => ({ id: hit.chunkId, similarity: hit.similarity })));
  if (candidates.length === 0) return new Set();
  const used = new Set(input.decision.evidenceIds);
  const kbHits = input.hits.flatMap((hit) => (used.has(hit.itemId) && hit.body?.trim() ? [{ itemId: hit.itemId, body: hit.body }] : []));
  const byChunk = new Map(input.referenceHits.map((hit) => [hit.chunkId, hit]));
  const pairs: ComparePair[] = candidates.flatMap((chunkId) => {
    const chunk = byChunk.get(chunkId);
    return chunk
      ? kbHits.map((kb) => ({ itemId: kb.itemId, kbBody: kb.body, chunkId, chunkBody: chunk.body, chunkHash: chunk.contentHash }))
      : [];
  });
  if (pairs.length === 0) return new Set();
  try {
    const secrets = await loadKbSecrets(service, input.organizationId);
    return await findDifferingReferences(service, {
      organizationId: input.organizationId,
      compare: input.compare,
      secrets: [...secrets.wifi, ...secrets.entry],
      pairs,
      allows: async () => {
        try {
          return (await canSendOverseas(service, input.organizationId)) && !(await assistCapReached(service, input.organizationId, input.now));
        } catch {
          return false;
        }
      },
    });
  } catch (error) {
    console.error("[ai-decide] reference compare skipped", { message: error instanceof Error ? error.message : "unknown" });
    return new Set();
  }
}

/** `equipment` — 이 대화의 건물 · 객실 설비 체크표. 없으면(옛 호출) 설비 검사를 하지 않는다. 못 읽었으면 `failed`(전부 미확인 · 자동 막기). */
export type GatheredEvidence = { hits: KbHit[]; referenceHits: ReferenceHit[]; equipment?: EquipmentFacts };

/** 판정에 넣는 표시 — 모델의 「사람이 확인할 것」과 같은 길(`model_checks`)로 자동을 막는다. */
export const EQUIPMENT_UNCONFIRMED_CHECK = "equipment_unconfirmed";

/**
 * 설비 규칙 4(51a §10-18) — 자동 보내기의 근거는 사람이 정한 설비 값뿐이다.
 * 모델이 돌려준 설비 키(손님이 물었거나 답의 근거로 쓴 설비) 가운데 미확인 · 자료에서만 읽은 값 · 모르는 키가 있으면
 * 「사람이 확인할 것」을 하나 더한다. 글자 맞추기는 키가 없는 옛 호출에서만, 손님 글에만 쓴다(답 글의 낱말로 막지 않는다).
 * 설비를 못 읽었으면(`failed`) 무엇을 물었든 막는다 — 설비를 안 쓰는 회사의 정상 상태(`hasAnyData` false)와 다르다.
 */
export function withEquipmentCheck(model: DecisionInput["model"], guestText: string, equipment: EquipmentFacts | undefined): DecisionInput["model"] {
  if (!model || !equipment) return model;
  const block = equipment.failed || equipmentBlocksAuto({ guestText, facts: equipment.facts, hasAnyData: equipment.hasAnyData, keys: model.equipmentKeys });
  return block ? { ...model, checks: [...model.checks, EQUIPMENT_UNCONFIRMED_CHECK] } : model;
}

/** 설비 읽기가 실패해도 판정은 계속한다 — 전부 미확인으로 보고 자동만 막는다. */
async function equipmentOrBlocked(service: Service, organizationId: string, target: { buildingId: string | null; roomId: string | null }): Promise<EquipmentFacts> {
  try {
    return await loadEquipmentFacts(service, organizationId, target);
  } catch (error) {
    console.error("[ai-decide] equipment read failed — treating all as unconfirmed", { message: error instanceof Error ? error.message : "unknown" });
    return { facts: [], hasAnyData: true, failed: true };
  }
}
type JudgeInput = { organizationId: string; guestText: string; topicKey: string | null; now: Date };

/** 근거 모으기 — 대화 초안 판정과 시험 채팅이 같은 길을 쓴다. `referenceHits` 를 주면 자료를 다시 검색하지 않는다. */
export async function gatherDecisionEvidence(
  service: Service,
  context: DecisionContext,
  input: JudgeInput & { lang: string | null; referenceHits?: ReferenceHit[] },
): Promise<GatheredEvidence> {
  // 주제를 모르면 검색하지 않는다 — 관계없는 항목이 근거 · 기록에 남지 않게(판정은 topic_unknown 넘김).
  const hits: KbHit[] = input.topicKey
    ? await searchKnowledge(service, {
        organizationId: input.organizationId,
        buildingId: context.buildingId,
        roomId: context.roomId,
        audience: context.audience,
        lang: input.lang,
        topicKeys: [input.topicKey],
        now: input.now,
        // 층으로 읽기 — 회사 · 건물 · 방 답을 같이(좁은 답 먼저).
        layered: true,
      })
    : [];
  const [referenceHits, equipment] = await Promise.all([
    input.referenceHits ?? referenceHitsFor(service, context, input),
    equipmentOrBlocked(service, input.organizationId, { buildingId: context.buildingId, roomId: context.roomId }),
  ]);
  return { hits, referenceHits, equipment };
}

/** 판정에 넣을 값 — 정책 고르기 · 근거 꼴을 한 곳에서. */
export function decisionInputOf(
  context: DecisionContext,
  input: Pick<JudgeInput, "guestText" | "topicKey"> & { model: DecisionInput["model"] },
  { hits, referenceHits }: GatheredEvidence,
): DecisionInput {
  const { autoGate, ...rest } = context;
  const { qualityOf, ...gate } = autoGate ?? { qualityOf: null };
  return {
    ...rest,
    autoReply: autoGate && qualityOf ? { ...(gate as Omit<AutoReplyGate, "quality">), quality: (input.topicKey && Object.hasOwn(qualityOf, input.topicKey) ? qualityOf[input.topicKey] : null) ?? NO_QUALITY } : null,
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
    references: referenceHits.map((hit) => ({ id: hit.chunkId, similarity: hit.similarity })),
  };
}

/** 판정 — 「자료와 다름」 비교까지. 쓰기는 하지 않는다(비교의 캐시 · 비용 줄 말고). */
export async function judgeDecision(
  service: Service,
  context: DecisionContext,
  input: JudgeInput & { model: DecisionInput["model"]; compare?: ReferenceComparer },
  gathered: GatheredEvidence,
): Promise<{ decision: AiDecision; evidence: KbEvidenceSnapshot[]; references: ReferenceEvidenceSnapshot[] }> {
  const { hits, referenceHits } = gathered;
  const decisionInput = decisionInputOf(context, { ...input, model: withEquipmentCheck(input.model, input.guestText, gathered.equipment) }, gathered);
  const firstPass = decideAiAction(decisionInput);
  const differing = await differingReferences(service, {
    organizationId: input.organizationId,
    now: input.now,
    compare: input.compare ?? compareWithClaude,
    decision: firstPass,
    hits,
    referenceHits,
  });
  const decision =
    differing.size > 0
      ? decideAiAction({
          ...decisionInput,
          references: referenceHits.map((hit) => ({ id: hit.chunkId, similarity: hit.similarity, differs: differing.has(hit.chunkId) })),
        })
      : firstPass;
  const evidence = evidenceSnapshot(hits, decision.evidenceIds);
  const byChunk = new Map(referenceHits.map((hit) => [hit.chunkId, hit]));
  const references: ReferenceEvidenceSnapshot[] = decision.referenceIds
    .slice(0, MAX_REFERENCE_RECORD)
    .flatMap((id) => {
      const hit = byChunk.get(id);
      return hit
        ? [{ kind: "reference" as const, id: hit.chunkId, sourceId: hit.sourceId, title: hit.title, page: hit.page, scope: hit.scope, contentHash: hit.contentHash }]
        : [];
    });
  return { decision, evidence, references };
}

export type RunAiDecisionResult = {
  decision: AiDecision;
  /** 판정이 근거로 쓴 항목만 — id · 주제 · 범위(원문은 돌려주지 않는다). */
  evidence: KbEvidenceSnapshot[];
  /** 기록한 참고 자료 대목(근거 또는 「자료와 다름」) — 제목 · 쪽만, 글은 없음. */
  references: ReferenceEvidenceSnapshot[];
  handoff: { id: string; created: boolean; count: number } | null;
};

export async function runAiDecision(service: Service, input: RunAiDecisionInput): Promise<RunAiDecisionResult> {
  const now = input.now ?? new Date();
  const context = await loadDecisionContext(service, { organizationId: input.organizationId, conversationId: input.conversationId, now });
  const judged = { organizationId: input.organizationId, guestText: input.guestText, topicKey: input.topicKey, now };
  const gathered = await gatherDecisionEvidence(service, context, { ...judged, lang: input.lang ?? null });
  const { decision, evidence, references } = await judgeDecision(service, context, { ...judged, model: input.model, compare: input.compare }, gathered);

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
      kb_evidence: [...evidence, ...references],
      reference_chunk_ids: references.map((ref) => ref.id),
      reference_chunk_hashes: references.map((ref) => ref.contentHash),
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
    } else if (references.length > 0) {
      // 「30일 3번」 후보 — 이 판정의 대목만. 실패해도 판정은 그대로(매일 읽기가 다시 본다).
      await proposeFrequentReferenceCandidates(service, input.organizationId, now, references.map((ref) => ref.contentHash)).catch(
        (candidateError: unknown) => {
          console.error("[ai-decide] reference candidates skipped", { message: candidateError instanceof Error ? candidateError.message : "unknown" });
          return 0;
        },
      );
    }
  }
  if (handoffError) throw handoffError;

  return { decision, evidence, references, handoff };
}
