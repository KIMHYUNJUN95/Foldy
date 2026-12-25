/**
 * AI 손님 메시지 판정 하나 — 초안 / 자동 / 넘김(묶음 D). docs/product/51 §3-1 · 51a §4-1 · §11.
 *
 * 화면 · 크론 · 시험 채팅창이 모두 이 함수를 부른다. 순수 함수 — DB · 모델을 부르지 않는다(서버 짝: `decide-server.ts`).
 * 손님 글 원문은 여기서 정규식으로만 본다(모델에 보내지 않는다). 자동 발송은 묶음 G — 여기선 판정만 돌려준다.
 */

import {
  ACCESS_INFO_RE,
  BOOKING_REPLY_DAYS_AFTER_CHECKOUT,
  BOOKING_REPLY_DAYS_AFTER_GUEST,
  EXTRA_FORBIDDEN_PATTERNS,
  matchesKeywordRule,
  PROMPT_INJECTION_RE,
  SAFETY_RULE,
  type ForbiddenTopic,
} from "@/config/ai-guest-policy";
import { channelContentIssues, type ChannelContentIssue } from "@/lib/ai/channel-content-rules";
import type { HandoffSeverity } from "@/lib/ai-handoffs/types";
import { HANDOFF_NO_EVIDENCE_REASON } from "@/lib/ai-handoffs/types";
import { hasUnfilledPlaceholder } from "@/lib/guest-messages/ai-assist-model";
import {
  isProductStaffOnlyTopic,
  isScheduleOpen,
  matchHandoffWords,
  mergeBuildingConditions,
  qualityDemotes,
  resolveStage,
  type AutoReplyBuildingRow,
  type AutoReplyThresholds,
  type TopicQuality,
} from "@/lib/ai/auto-reply-model";
import type { AutoReplyChannel, AutoReplyConditions, AutoReplyStage } from "@/lib/ai/auto-reply-types";
import { assistTopicFlags, isGeneralLuggageQuestion, mentionsLuggage } from "@/lib/guest-messages/ai-assist-model";
import type { AutoBookingStatus } from "@/lib/guest-messages/auto-model";
import { opsReservationKind } from "@/lib/ops-reservation-kind";
import { replyBlockReason } from "@/lib/guest-messages/inbox-model";
import { ymdShift } from "@/lib/tokyo-date";
import { zonedDateOf, zonedToday } from "@/lib/zoned-date";

export type AiAction = "draft" | "auto" | "handoff";

/** 판정 이유 코드 — `ai_runs.decision_reasons` 에 그대로 저장된다. */
export type DecisionReason =
  // 넘김
  | "channel_not_replyable"
  | "channel_window_closed"
  | "booking_self_service"
  | "prompt_injection"
  | `forbidden.${ForbiddenTopic}`
  | "access_info_inquiry"
  | "topic_off"
  | "topic_unknown"
  | "no_evidence"
  /** 회사가 적어 둔 「넘길 단어」가 손님 글에 있다(51d). 어떤 단어인지는 남기지 않는다. */
  | "handoff_word"
  // 초안(자동 안 됨)
  | "policy_not_auto"
  | "topic_never_auto"
  | "model_not_confident"
  | "model_checks"
  | "no_model_output"
  | "org_ai_off"
  | "org_paused"
  | "conversation_paused"
  | "human_active"
  | "consecutive_auto_limit"
  | "budget_exhausted"
  | "platform_switch_off"
  | ChannelContentIssue
  | "access_info_too_early"
  // 자동 응답 조건(51d) — 자동 발송만 막는다(초안으로 내림). 대기함으로 넘기지 않는다.
  | "auto_not_started"
  | "auto_paused"
  | "auto_building_off"
  | "auto_topic_excluded"
  | "auto_outside_hours"
  | "auto_channel_off"
  | "auto_stage_off"
  | "auto_quality_low"
  // 참고 자료(E2-c, 51a §10-15)
  | "reference_not_auto"
  // 표시만(자동을 막지 않음)
  | "reference_only"
  | "reference_conflict";

/** 기록 · 화면 표시용 이유 — 자동을 막지 않는다. */
const INFO_REASONS: ReadonlySet<string> = new Set(["reference_only", "reference_conflict"]);

/**
 * 참고 자료 근거 규칙(51a §10-15). 비슷함은 `ai_reference_search` 의 코사인 비슷함(1 - 거리).
 * - 근거로 쓰기: `evidenceMinSimilarity` 이상인 대목만, 위에서 `maxEvidence` 개까지.
 * - 「자료와 다름」: 승인 KB 답을 쓰는데 `conflictMinSimilarity` 이상인 대목(위에서 `maxEvidence` 개)을 서버가 KB 답과 AI 로
 *   비교해(`reference-compare`) 실제로 다르다(`differs: true`)고 나온 것만 — KB 가 이기고 표시만 남긴다. 비교 안 함 · 실패 · 같음은 표시 없음.
 */
export const REFERENCE_DECISION_RULES = {
  evidenceMinSimilarity: 0.5,
  conflictMinSimilarity: 0.6,
  maxEvidence: 3,
} as const;

/** 비교할 대목 — 비슷함 `conflictMinSimilarity` 이상, 높은 순 `maxEvidence` 개. */
export function conflictCandidateIds(references: readonly { id: string; similarity: number }[]): string[] {
  return [...references]
    .sort((a, b) => b.similarity - a.similarity)
    .filter((hit) => hit.similarity >= REFERENCE_DECISION_RULES.conflictMinSimilarity)
    .slice(0, REFERENCE_DECISION_RULES.maxEvidence)
    .map((hit) => hit.id);
}

const HANDOFF_REASONS: ReadonlySet<string> = new Set([
  "channel_not_replyable",
  "channel_window_closed",
  "booking_self_service",
  "prompt_injection",
  "access_info_inquiry",
  "topic_off",
  "topic_unknown",
  "no_evidence",
  "handoff_word",
]);

/** 대기함 이유 코드(`handoffs.reasons.handoff_word`) — 넘길 단어로 넘긴 일. */
export const HANDOFF_WORD_REASON = "handoff_word";

/**
 * 자동 응답 조건(51d §3 · §4) — 회사 설정 · 이 대화 건물의 설정 · 이 주제의 품질. 서버(`decide-server` 의 `loadAutoGate`)가 채운다.
 * 판정에 주지 않으면(없음 · null) 닫힌 것으로 본다 — 자동 발송은 안 되고(`auto_not_started`) 넘길 단어는 보지 않는다.
 * 기다리는 시간(`waitMinutes`)은 판정이 아니라 보내는 쪽(묶음 G-2)이 지킨다.
 */
export type AutoReplyGate = {
  /** `ai_org_settings.auto_started_at` 이 있다. */
  started: boolean;
  /** 「모두 멈추기」(`auto_paused_at`). */
  paused: boolean;
  /** 회사 기본 조건. */
  conditions: AutoReplyConditions;
  /** 이 대화 건물의 설정 줄. null = 줄 없음 · 건물을 모름 → 꺼짐. */
  building: AutoReplyBuildingRow | null;
  /** 넘길 단어 — 시작 전 · 멈춤 중에도 본다(회사가 적어 둔 말). */
  handoffWords: readonly string[];
  /** 이 주제의 최근 비교 수. */
  quality: TopicQuality;
  /** 비교 수를 읽지 못했다 — 모르는 채로 자동 발송하지 않는다(초안은 그대로). */
  qualityUnknown?: boolean;
  thresholds: AutoReplyThresholds;
  /**
   * 예약 단계를 모르는 손님(시험 채팅 — 확정 예약인데 날짜가 없다). 확정 손님 단계(체크인 전 · 숙박 중 · 체크아웃 후)가
   * 하나도 켜져 있지 않을 때만 `auto_stage_off`.
   */
  stageUnknown?: boolean;
};

const CONFIRMED_STAGES: readonly AutoReplyStage[] = ["before_checkin", "staying", "after_checkout"];

/** 자동 응답 조건 가운데 자동 발송을 막는 것 — 순서는 화면에 보이는 순서. */
function autoGateReasons(input: DecisionInput, today: string): DecisionReason[] {
  const gate = input.autoReply ?? null;
  if (!gate || !gate.started) return ["auto_not_started"];
  const out: DecisionReason[] = [];
  if (gate.paused) out.push("auto_paused");
  const effective = mergeBuildingConditions(gate.conditions, gate.building);
  if (!effective.enabled) out.push("auto_building_off");
  else {
    const { conversation } = input;
    if (input.topicKey && effective.excludedTopics.includes(input.topicKey)) out.push("auto_topic_excluded");
    if (!isScheduleOpen(effective.schedule, input.scheduleAt ?? input.now, input.timezone)) out.push("auto_outside_hours");
    if (!conversation.channel || !effective.channels.includes(conversation.channel as AutoReplyChannel)) out.push("auto_channel_off");
    const stageOpen = gate.stageUnknown
      ? CONFIRMED_STAGES.some((stage) => effective.stages.includes(stage))
      : effective.stages.includes(
          resolveStage({ confirmed: conversation.bookingStatus === "confirmed", checkInDate: conversation.checkInDate, checkOutDate: conversation.checkOutDate, today }),
        );
    if (!stageOpen) out.push("auto_stage_off");
  }
  // 품질은 저장이 auto 인 주제만 — 초안 · 확인 주제에는 이유를 더하지 않는다.
  if (input.policyMode === "auto") {
    // 이미 켠 주제는 내릴 때 기준으로만 막는다(51d §5-3) — 비교 횟수가 줄었다고 막지 않는다.
    if (gate.qualityUnknown || qualityDemotes(gate.quality, gate.thresholds)) out.push("auto_quality_low");
  }
  return out;
}

/**
 * 자동 응답이 닫힌 자리인가 — 넘김 판정에서도 쓴다(넘김에는 막는 이유가 붙지 않아서). 시작 안 함 · 모두 멈춤 · 건물 · 채널 ·
 * 예약 단계가 닫혀 있으면 대기함을 열지 않는다(51d §5-1). 운영 시간 · 뺀 주제 · 품질은 넘김과 상관없다.
 */
export function autoReplyScopeClosed(input: DecisionInput): boolean {
  const scope: ReadonlySet<string> = new Set(["auto_not_started", "auto_paused", "auto_building_off", "auto_channel_off", "auto_stage_off"]);
  return autoGateReasons(input, zonedToday(input.timezone, input.now)).some((reason) => scope.has(reason));
}

/**
 * 판정용 예약 상태 — 판매 캘린더와 같은 판정(`opsReservationKind`)을 그대로 쓴다(2026-12-15 사용자 결정).
 * 대화에 이어진 예약이 없으면 문의 손님. 판매 캘린더에서 확정으로 보이는 예약은 여기서도 확정이다.
 */
export function decisionBookingStatus(input: {
  hasReservation: boolean;
  reservationStatus: string | null;
  rawPayloadStatus: unknown;
}): AutoBookingStatus {
  if (!input.hasReservation) return "inquiry";
  return opsReservationKind(input.reservationStatus, input.rawPayloadStatus);
}

/** 판정에 쓰는 근거 한 줄 — 검색 함수가 이미 걸렀어도 여기서 한 번 더 본다(검사 2). */
export type DecisionEvidence = {
  id: string;
  status: "draft" | "approved" | "archived";
  audience: "booked" | "inquiry" | "staff_only";
  validFrom: string | null;
  validUntil: string | null;
};

export type DecisionInput = {
  now: Date;
  /** 운영 시간을 볼 시각 — 나중에 보낼 답이면 보낼 때(51d §5-1). 없으면 now. */
  scheduleAt?: Date;
  /** 회사 시간대(`organizations.timezone`) — 오늘 · 기간 계산 기준. */
  timezone: string;
  /** `ai_org_settings` 줄. null = 설정 없음(빈 회사) — 기본값으로 판정하고 자동은 안 됨. */
  org: {
    enabled: boolean;
    paused: boolean;
    humanActiveMinutes: number;
    maxConsecutiveAuto: number;
    accessInfoDaysBefore: number;
    /** 참고 자료만 근거일 때도 자동 보내기(`ai_org_settings.reference_auto_send`, 기본 끔). 없으면 끔. */
    referenceAutoSend?: boolean;
  } | null;
  /** 플랫폼 비상 스위치(켜짐 = 자동 가능). */
  platformAutoOn: boolean;
  budgetLeft: boolean;
  conversation: {
    channel: string | null;
    bookingStatus: AutoBookingStatus;
    checkInDate: string | null;
    checkOutDate: string | null;
    /** null = 회사 설정을 따름 · "infinity" = 기한 없이 끔 · ISO = 그때까지 끔. */
    aiPausedUntil: string | null;
    lastGuestAt: string | null;
    /** 마지막으로 사람이 보낸 답(origin staff · ai_draft)의 시각. */
    lastHumanReplyAt: string | null;
    /** 끝에서부터 이어진 AI 자동 답 수(사람 답이 끼면 0 부터). */
    consecutiveAutoCount: number;
  };
  /** 손님 글 원문(정규식만 — 모델로 가지 않는다). */
  guestText: string;
  topicKey: string | null;
  /** 그 주제 × 건물 × 채널 정책(`ai_auto_policies`) — 없으면 null(= 초안). */
  /** `confirm`(직원 확인 후 발송, 51d)은 auto 가 아니다 — 판정은 초안과 같다(`policy_not_auto`). 실행 연결은 묶음 G-2. */
  policyMode: "off" | "draft" | "confirm" | "auto" | null;
  /** 회사가 「자동 금지」로 더한 주제(`knowledge_topics_custom.never_auto`). */
  companyNeverAutoTopics: readonly string[];
  evidence: readonly DecisionEvidence[];
  /** 참고 자료 검색 결과(대목 id · 비슷함) — 검색을 안 했으면 빈 목록. 주제가 없어도 쓴다. */
  references?: readonly { id: string; similarity: number; differs?: boolean }[];
  /** 회사의 KB 항목 수(승인 여부 무관) — 0 이면 「KB 를 채워 주세요」. */
  orgKbCount: number;
  /** 자동 응답 조건(51d). 없음 · null = 닫힘(자동 발송 안 됨). */
  autoReply?: AutoReplyGate | null;
  /** 모델 초안 결과 — 아직 안 만들었으면 null. */
  /**
   * `equipmentKeys` — 모델이 돌려준 「손님이 물었거나 답의 근거로 쓴 설비 키」(51a §10-18 결정 4). 판정 함수는 읽지 않는다 —
   * 서버(`decide-server`)가 이 회사 체크표와 맞춰 `checks` 로 바꾼다. 없으면 손님 글의 낱말로만 본다.
   */
  model: { confident: boolean; checks: readonly string[]; body: string; equipmentKeys?: readonly string[] | null } | null;
};

export type AiDecision = {
  action: AiAction;
  reasons: DecisionReason[];
  /** 넘김일 때만 — 대기함 이유 코드(화면 사전 `handoffs.reasons` 의 키) · 급함. */
  handoff: { reasonCode: string; severity: HandoffSeverity } | null;
  /** 근거로 쓸 수 있는 KB 항목 id(검사 2 를 지난 것만). */
  evidenceIds: string[];
  /** 기록할 참고 자료 대목 id — 자료만 근거면 근거 대목, KB 답을 쓰면 「자료와 다름」 대목(KB 가 이김). */
  referenceIds: string[];
  /** KB 답을 썼지만 같은 내용의 자료 대목이 있다(「자료와 다름」 표시). */
  referenceConflict: boolean;
  /** 회사 KB 가 비었다 — 화면이 「KB 를 채워 주세요」를 띄운다. */
  kbEmpty: boolean;
};

export function isPausedUntil(value: string | null, now: Date): boolean {
  if (!value) return false;
  if (value === "infinity") return true;
  const until = Date.parse(value);
  return Number.isFinite(until) && until > now.getTime();
}

/** 짐 — 회사가 켤 수 있지만, 정해진 보관 규칙을 묻는 글에만 답한다(51 §3-1). */
export const LUGGAGE_TOPIC = "luggage";

export function forbiddenTopicsOf(text: string): ForbiddenTopic[] {
  const flags = assistTopicFlags(text);
  const out: ForbiddenTopic[] = [];
  if (flags.sensitive) out.push("sensitive");
  if ((flags.dayDependent || mentionsLuggage(text)) && !isGeneralLuggageQuestion(text)) out.push("day_dependent");
  if (matchesKeywordRule(text, SAFETY_RULE)) out.push("safety");
  for (const [topic, re] of Object.entries(EXTRA_FORBIDDEN_PATTERNS) as [ForbiddenTopic, RegExp][]) {
    if (re.test(text)) out.push(topic);
  }
  return out;
}

export function looksLikePromptInjection(text: string): boolean {
  return PROMPT_INJECTION_RE.test(text);
}

/** Booking.com 은 정해진 기간 안에서만 보낼 수 있다(51 R7). 다른 채널은 늘 참. */
export function channelWindowOpen(
  conversation: Pick<DecisionInput["conversation"], "channel" | "checkOutDate" | "lastGuestAt">,
  today: string,
  timezone: string,
): boolean {
  if (conversation.channel !== "booking" || !conversation.checkOutDate) return true;
  let deadline = ymdShift(conversation.checkOutDate, BOOKING_REPLY_DAYS_AFTER_CHECKOUT);
  const guestDay = zonedDateOf(conversation.lastGuestAt, timezone);
  if (guestDay) {
    const fromGuest = ymdShift(guestDay, BOOKING_REPLY_DAYS_AFTER_GUEST);
    if (fromGuest > deadline) deadline = fromGuest;
  }
  return today <= deadline;
}

export function evidenceUsable(item: DecisionEvidence, today: string, bookingStatus: AutoBookingStatus): boolean {
  if (item.status !== "approved" || item.audience === "staff_only") return false;
  if (item.validFrom && item.validFrom > today) return false;
  if (item.validUntil && item.validUntil < today) return false;
  if (item.audience === "booked" && bookingStatus !== "confirmed") return false;
  return true;
}

function handoffFor(reasons: readonly DecisionReason[], forbidden: readonly ForbiddenTopic[]): AiDecision["handoff"] {
  const urgent = forbidden.includes("safety") || forbidden.includes("strong_emotion") || forbidden.includes("review_threat");
  const severity: HandoffSeverity = urgent ? "urgent" : "normal";
  if (forbidden.includes("strong_emotion") || forbidden.includes("review_threat")) return { reasonCode: "strong_emotion", severity };
  if (forbidden.length > 0 || reasons.includes("booking_self_service")) return { reasonCode: "forbidden_topic", severity };
  if (reasons.includes("handoff_word")) return { reasonCode: HANDOFF_WORD_REASON, severity };
  if (reasons.every((reason) => reason === "no_evidence" || reason === "topic_unknown")) {
    return { reasonCode: HANDOFF_NO_EVIDENCE_REASON, severity };
  }
  return { reasonCode: "other", severity };
}

/** 출입 번호 · 와이파이 값을 지금 이 고객에게 줘도 되나 — 확정 예약이고, 체크인 N일 전부터 체크아웃 날까지. */
export function accessInfoOpen(input: Pick<DecisionInput, "now" | "timezone" | "org" | "conversation">): boolean {
  const { conversation } = input;
  if (conversation.bookingStatus !== "confirmed" || !conversation.checkInDate) return false;
  const today = zonedToday(input.timezone, input.now);
  if (today < ymdShift(conversation.checkInDate, -(input.org?.accessInfoDaysBefore ?? 1))) return false;
  return !conversation.checkOutDate || today <= conversation.checkOutDate;
}

export function decideAiAction(input: DecisionInput): AiDecision {
  const { conversation, now, timezone } = input;
  const today = zonedToday(timezone, now);
  const text = input.guestText;
  const reasons: DecisionReason[] = [];

  // 검사 7 — 채널이 답장을 받는다 · Booking 기간.
  if (replyBlockReason(conversation.channel) !== null) reasons.push("channel_not_replyable");
  else if (!channelWindowOpen(conversation, today, timezone)) reasons.push("channel_window_closed");

  if (looksLikePromptInjection(text)) reasons.push("prompt_injection");

  const forbidden = forbiddenTopicsOf(text);
  // 앞 대화로만 짐 이야기인 줄 안 글(「지금 맡길게요」)에는 짐 낱말이 없다 — 주제로도 막는다.
  if (input.topicKey === LUGGAGE_TOPIC && !forbidden.includes("day_dependent") && !isGeneralLuggageQuestion(text)) forbidden.push("day_dependent");
  for (const topic of forbidden) reasons.push(`forbidden.${topic}`);
  if (conversation.channel === "booking" && forbidden.includes("sensitive")) reasons.push("booking_self_service");

  const asksAccess = ACCESS_INFO_RE.test(text);
  const booked = conversation.bookingStatus === "confirmed";
  if (asksAccess && !booked) reasons.push("access_info_inquiry");

  if (input.policyMode === "off") reasons.push("topic_off");
  // 넘길 단어 — 있다는 것만 남긴다(어떤 단어인지 · 손님 글은 기록하지 않는다).
  if (input.autoReply && matchHandoffWords(text, input.autoReply.handoffWords).length > 0) reasons.push("handoff_word");

  // 검사 2 — 승인 · 기간 · 공개 범위가 맞는 근거. 주제를 모르면 어느 KB 항목도 이 질문의 근거가 아니다(51a §11-6).
  const evidenceIds = input.topicKey
    ? input.evidence.filter((item) => evidenceUsable(item, today, conversation.bookingStatus)).map((item) => item.id)
    : [];
  // 순서: 승인 KB › 참고 자료(주제 없이도) › 넘김(51a §10-15).
  const references = [...(input.references ?? [])].sort((a, b) => b.similarity - a.similarity);
  const pick = (min: number) =>
    references.filter((hit) => hit.similarity >= min).slice(0, REFERENCE_DECISION_RULES.maxEvidence).map((hit) => hit.id);
  let referenceIds: string[] = [];
  let referenceConflict = false;
  if (evidenceIds.length > 0) {
    const differing = new Set(references.filter((hit) => hit.differs === true).map((hit) => hit.id));
    referenceIds = conflictCandidateIds(references).filter((id) => differing.has(id));
    referenceConflict = referenceIds.length > 0;
    if (referenceConflict) reasons.push("reference_conflict");
  } else {
    referenceIds = pick(REFERENCE_DECISION_RULES.evidenceMinSimilarity);
    if (referenceIds.length > 0) reasons.push("reference_only");
    else {
      if (!input.topicKey) reasons.push("topic_unknown");
      reasons.push("no_evidence");
    }
  }

  const handoffReasons = reasons.filter((reason) => HANDOFF_REASONS.has(reason) || reason.startsWith("forbidden."));
  const kbEmpty = input.orgKbCount === 0;
  if (handoffReasons.length > 0) {
    // 넘긴 답에는 자료가 쓰이지 않는다 — 자료 대목 · 충돌 표시를 근거로 남기지 않는다(대목 해시 · 자주 쓰인 후보 셈 · 칩).
    const kept = reasons.filter((reason) => reason !== "reference_only" && reason !== "reference_conflict");
    return { action: "handoff", reasons: kept, handoff: handoffFor(handoffReasons, forbidden), evidenceIds, referenceIds: [], referenceConflict: false, kbEmpty };
  }

  // 여기부터는 초안 이상 — 자동이 막히는 이유만 모은다.
  const org = input.org;
  if (input.policyMode !== "auto") reasons.push("policy_not_auto");
  // 제품이 정한 「항상 직원」 주제는 회사가 풀 수 없다 — 저장이 auto 여도 자동이 아니다.
  if (input.topicKey && (isProductStaffOnlyTopic(input.topicKey) || input.companyNeverAutoTopics.includes(input.topicKey))) reasons.push("topic_never_auto");
  reasons.push(...autoGateReasons(input, today));
  if (!input.model) reasons.push("no_model_output");
  else {
    if (!input.model.confident) reasons.push("model_not_confident");
    if (input.model.checks.length > 0) reasons.push("model_checks");
    reasons.push(...channelContentIssues(input.model.body, { channel: conversation.channel, booked }));
  }
  if (!org || !org.enabled) reasons.push("org_ai_off");
  else if (org.paused) reasons.push("org_paused");
  if (isPausedUntil(conversation.aiPausedUntil, now)) reasons.push("conversation_paused");
  const humanMinutes = org?.humanActiveMinutes ?? 30;
  const lastHuman = conversation.lastHumanReplyAt ? Date.parse(conversation.lastHumanReplyAt) : Number.NaN;
  if (Number.isFinite(lastHuman) && now.getTime() - lastHuman < humanMinutes * 60_000) reasons.push("human_active");
  if (conversation.consecutiveAutoCount >= (org?.maxConsecutiveAuto ?? 0)) reasons.push("consecutive_auto_limit");
  if (!input.budgetLeft) reasons.push("budget_exhausted");
  if (!input.platformAutoOn) reasons.push("platform_switch_off");
  const tooEarly = booked && conversation.checkInDate !== null && today < ymdShift(conversation.checkInDate, -(org?.accessInfoDaysBefore ?? 1));
  // 고객이 비밀번호라고 묻지 않아도 답에 출입 번호 · 와이파이 자리가 있으면 같은 규칙으로 막는다(날짜 없는 시험 채팅은 빼고).
  const givesAccess = input.model !== null && hasUnfilledPlaceholder(input.model.body, []) && !input.autoReply?.stageUnknown;
  if ((asksAccess && tooEarly) || (givesAccess && !accessInfoOpen(input))) reasons.push("access_info_too_early");
  if (evidenceIds.length === 0 && referenceIds.length > 0 && !org?.referenceAutoSend) reasons.push("reference_not_auto");

  const blocking = reasons.filter((reason) => !INFO_REASONS.has(reason));
  return { action: blocking.length === 0 ? "auto" : "draft", reasons, handoff: null, evidenceIds, referenceIds, referenceConflict, kbEmpty };
}


export type AutoPolicyRow = { topic_key: string; building_id: string | null; channel: string | null; mode: "off" | "draft" | "confirm" | "auto" };

/**
 * 주제 × 건물 × 채널 정책 고르기 — 가장 좁은 줄이 이긴다(건물+채널 › 건물 › 채널 › 회사, 같은 범위면 정확한 주제 › `*`).
 * 주제를 모르면(분류 전) null = 초안.
 */
export function resolvePolicyMode(
  rows: readonly AutoPolicyRow[],
  target: { topicKey: string | null; buildingId: string | null; channel: string | null },
): AutoPolicyRow["mode"] | null {
  if (!target.topicKey) return null;
  let best: { score: number; mode: AutoPolicyRow["mode"] } | null = null;
  for (const row of rows) {
    if (row.topic_key !== target.topicKey && row.topic_key !== "*") continue;
    if (row.building_id && row.building_id !== target.buildingId) continue;
    if (row.channel && row.channel !== target.channel) continue;
    const score = (row.building_id ? 4 : 0) + (row.channel ? 2 : 0) + (row.topic_key === "*" ? 0 : 1);
    if (!best || score > best.score) best = { score, mode: row.mode };
  }
  return best?.mode ?? null;
}
