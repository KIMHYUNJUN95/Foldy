import "server-only";

import { createHash } from "node:crypto";

/**
 * AI 자동 응답 한 바퀴(묶음 G-2) — docs/product/51d-ai-auto-reply.md §5.
 *
 * 고르기 → 답 만들기(시험 채팅과 같은 `runAnswerCore`) → 나누기 → 때 된 답 보내기(모든 조건 다시) → 기다린 넘김 열기 →
 * 발송 결과 잇기 → 직원 답과 비교 → 하루 한 번 내리기.
 *
 * - 시작 전(`auto_started_at` 없음) 회사는 여기서 끝난다 — 모델 호출 0번. 회사 AI 꺼짐 · 동의 없음이면 새 답을 만들지 않는다.
 * - 플랫폼 스위치(`GUEST_AI_AUTO_SEND_ENABLED`)가 꺼져 있으면 비교만: 큐에 넣지 않고 대기함도 열지 않는다.
 * - 모델 · 읽기 실패는 고객에게 보내지 않고 대기함으로 넘기지도 않는다. 줄은 잡힌 채 남아 다음 바퀴가 다시 하고(DB 가 횟수를 센다),
 *   3번 뒤에는 포기(`gave_up`)한다.
 * - 저장하는 답에는 자리 표시({wifi} 등)만. 실제 값은 큐에 넣는 순간에 채운다(`ai_fill` 기록) — 못 채우면 보내지 않고 넘긴다.
 * - 고객 글 · 답 글 · 비밀값은 로그에 남기지 않는다.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { openOrMergeHandoff } from "@/lib/ai-handoffs/server";
import { loadGuestAccessValues } from "@/lib/ai/access-codes-server";
import { logSystemActivities } from "@/lib/activity-log";
import { runAnswerCore, type AnswerCoreDeps, type AnswerLang } from "@/lib/ai/answer-core";
import { replyLanguage } from "@/lib/ai/reply-language";
import { misplacesRoomCode } from "@/lib/ai/room-code-guard";
import { runAutoReplyCompare, type AnswerComparer, type AutoCompareResult } from "@/lib/ai/auto-reply-compare";
import { readGuestAsk } from "@/lib/ai/auto-reply-exchange";
import { mergeBuildingConditions, qualityDemotes, thresholdsOf, type TopicQuality } from "@/lib/ai/auto-reply-model";
import { AUTO_REPLY_LIMITS } from "@/lib/ai/auto-reply-types";
import { channelContentIssues } from "@/lib/ai/channel-content-rules";
import { accessInfoOpen, autoReplyScopeClosed, resolvePolicyMode, type AiDecision } from "@/lib/ai/decide";
import {
  aiAutoSendPlatformOn,
  decisionInputOf,
  gatherDecisionEvidence,
  judgeDecision,
  loadDecisionContext,
  type DecisionContext,
  type GatheredEvidence,
} from "@/lib/ai/decide-server";
import { canSendOverseas, loadAiConsents, readOrgAiSwitch } from "@/lib/ai/org-settings-server";
import { AI_DISCLOSURE_DEFAULTS, consentAllows, textMapOf } from "@/lib/ai/setup-model";
import { MASK, assistTextOf, fillAssistPlaceholders, hasUnfilledPlaceholder, stripWifiLabelBeforeToken } from "@/lib/guest-messages/ai-assist-model";
import { buildGuestInserts, emptyGuestInfo, isGuestLang } from "@/lib/guest-messages/guest-info-model";
import { loadBuildingGuestInfo } from "@/lib/guest-messages/guest-info-server";
import { loadReservationNumbers } from "@/lib/guest-messages/ai-assist-server";
import { MAX_REPLY_CHARS, normalizeGuestLanguage } from "@/lib/guest-messages/inbox-model";
import { syncAiReplyResults } from "@/lib/guest-messages/outbox-runner";
import { getDictionary } from "@/lib/i18n";
import { notifyAutoSendStopped } from "@/lib/notifications/sources/auto-send-stopped";
import { notifyKbGaps } from "@/lib/notifications/sources/kb-gap";
import { isGuestMessageSendEnabledForOrg } from "@/lib/org-settings";

type Service = SupabaseClient<Database>;
type ReplyRow = Database["public"]["Tables"]["ai_auto_replies"]["Row"];
type ReplyUpdate = Database["public"]["Tables"]["ai_auto_replies"]["Update"];
type ReplyStatus = ReplyRow["status"];

export const AUTO_REPLY_RUN = {
  promptVersion: "auto_reply_v4",
  reserveMicroUsd: 100_000,
  /** 고객이 이어 쓰는 동안 기다리는 시간(초). */
  quietSeconds: 60,
  findLimit: 20,
  /** 한 바퀴에 만드는 답 수 — 처음 시작할 때 밀린 글이 한꺼번에 처리되지 않게. */
  claimLimit: 5,
  dueLimit: 20,
  /** 보낼 시각에서 이만큼 지난 답은 보내지 않는다. */
  staleMs: 3_600_000,
  qualityEveryMs: 24 * 3_600_000,
} as const;

/** 저장만 하는 이유 코드(판정 이유 말고 이 파일이 더하는 것). */
export const AUTO_REPLY_RUN_REASONS = ["org_send_off", "stale", "secret_unfilled", "too_long", "no_guest_text", "staff_replied", "no_answer", "guest_text_long", "guest_attachment", "answer_changed"] as const;

const DAY_MS = 86_400_000;
const HANDOFF_PREFIX = "handoff:";
const SEVERITY_PREFIX = "severity:";

export type AutoReplyRunDeps = {
  now?: () => Date;
  classify?: AnswerCoreDeps["classify"];
  draft?: AnswerCoreDeps["draft"];
  compare?: AnswerComparer;
  /** 지나면 새 일을 시작하지 않는다(Date.now 기준). */
  deadlineMs?: number;
};

export type AutoReplyRunResult = {
  ran: boolean;
  reason?: "not_started" | "ai_off";
  found: number;
  made: number;
  waiting: number;
  confirm: number;
  shadow: number;
  handoff: number;
  queued: number;
  skipped: number;
  failed: number;
  synced: number;
  compare: AutoCompareResult | null;
  demoted: number;
};

type Env = { now: Date; clock: () => Date; deps: AutoReplyRunDeps; platformOn: boolean; orgSendOn: boolean };

const EMPTY: Omit<AutoReplyRunResult, "ran"> = { found: 0, made: 0, waiting: 0, confirm: 0, shadow: 0, handoff: 0, queued: 0, skipped: 0, failed: 0, synced: 0, compare: null, demoted: 0 };

function langOf(raw: string | null | undefined): AnswerLang {
  const code = normalizeGuestLanguage(raw);
  return isGuestLang(code) ? code : "en";
}

/** 조건부로 상태를 옮긴다 — 그사이 다른 바퀴 · 직원이 먼저 바꿨으면 false. */
async function moveRow(service: Service, organizationId: string, id: string, from: ReplyStatus, patch: ReplyUpdate): Promise<boolean> {
  const { data, error } = await service.from("ai_auto_replies").update(patch).eq("organization_id", organizationId).eq("id", id).eq("status", from).select("id");
  if (error) throw new Error(`auto reply update failed: ${error.code ?? "unknown"}`);
  return (data ?? []).length > 0;
}

type ConversationExtra = { guest_language: string | null; room_label: string | null; property_name: string | null; guest_name: string | null; provider_booking_id: string; reservation_id: string | null };

async function conversationExtra(service: Service, organizationId: string, conversationId: string): Promise<ConversationExtra> {
  const { data, error } = await service
    .from("guest_conversations")
    .select("guest_language, room_label, property_name, guest_name, provider_booking_id, reservation_id")
    .eq("organization_id", organizationId)
    .eq("id", conversationId)
    .maybeSingle();
  if (error) throw new Error(`auto reply conversation read failed: ${error.code ?? "unknown"}`);
  if (!data) throw new Error("auto reply conversation missing");
  return data;
}

/** 답을 만들 때 본 근거의 지문 — 기다리는 사이 승인 답변 · 자료 · 설비가 바뀌었으면 옛 답을 보내지 않는다. */
function evidenceFingerprint(decision: Pick<AiDecision, "evidenceIds" | "referenceIds">, gathered: GatheredEvidence): string {
  const used = new Set(decision.evidenceIds);
  const refs = new Set(decision.referenceIds);
  const byId = (a: readonly unknown[], b: readonly unknown[]) => (String(a[0]) < String(b[0]) ? -1 : 1);
  const parts = {
    kb: gathered.hits.filter((hit) => used.has(hit.itemId)).map((hit) => [hit.itemId, hit.scope, hit.body]).sort(byId),
    refs: gathered.referenceHits.filter((hit) => refs.has(hit.chunkId)).map((hit) => [hit.chunkId, hit.contentHash]).sort(byId),
    equipment: gathered.equipment ?? null,
  };
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

/** 그 고객 글 뒤에 사람이 답했나(채널에서 직접 · 직원 · 초안을 보낸 것). */
async function staffRepliedAfter(service: Service, organizationId: string, row: Pick<ReplyRow, "conversation_id" | "guest_sent_at">): Promise<boolean> {
  const { data, error } = await service
    .from("guest_messages")
    .select("origin")
    .eq("organization_id", organizationId)
    .eq("conversation_id", row.conversation_id)
    .eq("direction", "host")
    .gt("sent_at", row.guest_sent_at)
    .limit(20);
  if (error) throw new Error(`auto reply host read failed: ${error.code ?? "unknown"}`);
  return (data ?? []).some((message) => message.origin === null || message.origin === "staff" || message.origin === "ai_draft");
}

function reservationLine(context: DecisionContext): string {
  const { conversation } = context;
  if (conversation.bookingStatus !== "confirmed") return "Inquiry. There is no confirmed booking yet.";
  return `Confirmed booking. Check-in ${conversation.checkInDate ?? "unknown"}, check-out ${conversation.checkOutDate ?? "unknown"}.`;
}

function waitMinutesOf(context: DecisionContext): number {
  const gate = context.autoGate;
  return gate ? mergeBuildingConditions(gate.conditions, gate.building).waitMinutes : 0;
}

const sendAtOf = (row: Pick<ReplyRow, "guest_sent_at">, context: DecisionContext) =>
  new Date(Date.parse(row.guest_sent_at) + waitMinutesOf(context) * 60_000).toISOString();

/** 직원 확인 후 발송으로 가도 되나 — 저장이 confirm 이고, 막는 이유가 「자동이 아님」 · 플랫폼 스위치뿐일 때. */
const CONFIRM_OK: ReadonlySet<string> = new Set(["policy_not_auto", "platform_switch_off", "reference_only", "reference_conflict"]);

async function openHandoff(
  service: Service,
  organizationId: string,
  row: Pick<ReplyRow, "conversation_id" | "building_id">,
  input: { reasonCode: string; severity: "urgent" | "normal"; buildingId: string | null; now: Date },
): Promise<void> {
  await openOrMergeHandoff(service, {
    organizationId,
    sourceType: "guest_conversation",
    sourceId: row.conversation_id,
    reasonCode: input.reasonCode,
    severity: input.severity,
    buildingId: input.buildingId,
    conversationId: row.conversation_id,
    now: input.now,
  });
}

/**
 * 기다리는 넘김(`handoff_wait`) 줄을 대기함에 열고 닫는다. **열고 나서** 줄을 닫는다 — 중간에 끊기거나 실패하면 줄이 남아
 * 다음 바퀴가 다시 연다(같은 대화의 넘김은 하나로 합쳐져 두 번 열려도 늘지 않는다).
 */
async function openThenClose(
  service: Service,
  organizationId: string,
  row: Pick<ReplyRow, "id" | "conversation_id" | "building_id">,
  input: { reasonCode: string; severity: "urgent" | "normal"; buildingId: string | null; now: Date },
): Promise<void> {
  await openHandoff(service, organizationId, row, input);
  await moveRow(service, organizationId, row.id, "handoff_wait", { status: "handed_off" });
}

/**
 * 남길 이유(§5-10) — 고객이 묻기 전부터 직원이 대화 중이었으면 `human_active`(켜져 있어도 끼어들지 않는다), 물은 **뒤에** 직원이 먼저
 * 답한 것뿐이면 `staff_replied`(보낼 수 있던 답 — 점수에 들어간다). 판정은 둘을 가르지 않는다.
 */
function heldReasons(reasons: readonly string[], row: Pick<ReplyRow, "guest_sent_at">, lastStaffAt: string | null, context: DecisionContext): string[] {
  const asked = Date.parse(row.guest_sent_at);
  const replied = context.conversation.lastHumanReplyAt ? Date.parse(context.conversation.lastHumanReplyAt) : Number.NaN;
  const wasTalking = lastStaffAt !== null && asked - Date.parse(lastStaffAt) < (context.org?.humanActiveMinutes ?? 30) * 60_000;
  return reasons.map((reason) => (reason === "human_active" && replied > asked && !wasTalking ? "staff_replied" : reason));
}

type Made = "waiting" | "confirm" | "shadow" | "handoff" | "skipped" | "failed";

/** 잡은 줄 하나의 답을 만들고 나눈다. */
async function makeOne(service: Service, organizationId: string, row: ReplyRow, env: Env): Promise<Made> {
  const { now } = env;
  const [loaded, extra, ask] = await Promise.all([
    loadDecisionContext(service, { organizationId, conversationId: row.conversation_id, now }),
    conversationExtra(service, organizationId, row.conversation_id),
    readGuestAsk(service, organizationId, row),
  ]);
  // 운영 시간은 보낼 때로 본다 — 19:55 에 온 글의 답이 20:10 에 나가면 밤 시간이다.
  const sendsAt = Math.max(now.getTime(), Date.parse(sendAtOf(row, loaded)));
  const context: DecisionContext = { ...loaded, scheduleAt: new Date(sendsAt) };
  const { text: guestText, blocked } = ask;
  const base: ReplyUpdate = { building_id: context.buildingId, channel: context.conversation.channel, claimed_at: null };
  if (!guestText) {
    await moveRow(service, organizationId, row.id, "picked", { ...base, status: "skipped", reason_codes: ["no_guest_text"] });
    return "skipped";
  }
  // 앞 대화의 고객 글 › 지금 글 순서. 인용된 우리 메일의 언어를 고객 말로 보지 않게 메시지마다 인용을 뺀다.
  const written = [...ask.earlier.filter((line) => line.from === "guest").map((line) => line.body), ...ask.messages.map((message) => assistTextOf(message.body))];
  const lang = replyLanguage(written, extra.guest_language);
  const earlier = ask.earlier.length
    ? { lines: ask.earlier, askedAt: row.guest_sent_at, names: [extra.guest_name], reservationNumbers: await loadReservationNumbers(service, organizationId, extra) }
    : undefined;
  const result = await runAnswerCore(
    { service, now: env.clock, classify: env.deps.classify, draft: env.deps.draft },
    {
      organizationId,
      context,
      guestText,
      lang,
      topicKey: null,
      now,
      budget: { kind: "auto_send", reserveMicroUsd: AUTO_REPLY_RUN.reserveMicroUsd, promptVersion: AUTO_REPLY_RUN.promptVersion },
      reservationLine: reservationLine(context),
      earlier,
      recordGapTopic: true,
      tag: "ai-auto-reply",
    },
  );

  if (result.kind === "refused") {
    // 한도 · 동의 = 조용히 건너뜀(대기함으로 몰지 않는다). 실패 = 줄을 잡힌 채 두어 다음 바퀴가 다시(3번 뒤 포기).
    if (result.error === "failed") return "failed";
    await moveRow(service, organizationId, row.id, "picked", { ...base, status: "skipped", reason_codes: [result.error] });
    return "skipped";
  }

  const { decision } = result;
  const held = heldReasons(decision.reasons, row, ask.lastStaffAt, context);
  const topicKey = result.kind === "answered" ? result.topicKey : null;
  const runId = result.kind === "answered" ? result.runId : null;
  const body = result.kind === "answered" ? result.body : null;
  const gapTopicKey = result.kind === "answered" ? result.gapTopicKey : null;
  const saved: ReplyUpdate = { ...base, topic_key: topicKey ?? gapTopicKey, body, body_lang: body ? lang : null, ai_run_id: runId, evidence_hash: result.kind === "answered" ? evidenceFingerprint(decision, result.gathered) : null, reason_codes: held };

  if (runId && result.kind === "answered") {
    // 근거 · 판정을 비용 줄에 잇는다(글은 남기지 않는다). 실패해도 흐름은 그대로.
    const linked = await service
      .from("ai_runs")
      .update({
        conversation_id: row.conversation_id,
        message_id: row.guest_message_id,
        decision: decision.action,
        kb_item_ids: decision.evidenceIds,
        kb_evidence: [...result.evidence, ...result.references],
        reference_chunk_ids: result.references.map((ref) => ref.id),
        reference_chunk_hashes: result.references.map((ref) => ref.contentHash),
      })
      .eq("organization_id", organizationId)
      .eq("id", runId);
    if (linked.error) console.error("[ai-auto-reply] run link failed", linked.error.code ?? "unknown");
  }

  if (decision.action === "handoff" && decision.handoff) {
    const closed = autoReplyScopeClosed(decisionInputOf(context, { guestText, topicKey, model: null }, { hits: [], referenceHits: [] }));
    const lastHuman = context.conversation.lastHumanReplyAt ? Date.parse(context.conversation.lastHumanReplyAt) : Number.NaN;
    const answered = Number.isFinite(lastHuman) && lastHuman > Date.parse(row.guest_sent_at);
    // 닫힌 건물 · 채널 · 단계, 플랫폼 스위치 꺼짐(비교만), 직원이 이미 답함 = 대기함을 열지 않는다.
    if (closed || !env.platformOn || answered) {
      await moveRow(service, organizationId, row.id, "picked", { ...saved, mode: "shadow", status: "shadow" });
      return "shadow";
    }
    const reasons = [`${HANDOFF_PREFIX}${decision.handoff.reasonCode}`, `${SEVERITY_PREFIX}${decision.handoff.severity}`, ...decision.reasons];
    if (decision.handoff.severity === "urgent") {
      if (await moveRow(service, organizationId, row.id, "picked", { ...saved, mode: "handoff", status: "handoff_wait", send_at: now.toISOString(), reason_codes: reasons })) {
        await openThenClose(service, organizationId, row, { ...decision.handoff, buildingId: context.buildingId, now });
      }
      return "handoff";
    }
    await moveRow(service, organizationId, row.id, "picked", { ...saved, mode: "handoff", status: "handoff_wait", send_at: sendAtOf(row, context), reason_codes: reasons });
    return "handoff";
  }

  if (result.kind === "answered") {
    // 같은 주제를 24시간 안에 또 물었나 — 앞선 답의 표본에 표시.
    const reask = await service.rpc("ai_auto_reply_mark_reask", { p_organization_id: organizationId, p_reply_id: row.id });
    if (reask.error) console.error("[ai-auto-reply] reask mark failed", reask.error.code ?? "unknown");
  }

  if (!body) {
    await moveRow(service, organizationId, row.id, "picked", { ...saved, mode: "shadow", status: "shadow", reason_codes: [...held, "no_answer"] });
    return "shadow";
  }
  if (blocked) {
    await moveRow(service, organizationId, row.id, "picked", { ...saved, mode: "shadow", status: "shadow", reason_codes: [...held, blocked] });
    return "shadow";
  }
  if (decision.action === "auto" && env.platformOn) {
    if (!env.orgSendOn) {
      await moveRow(service, organizationId, row.id, "picked", { ...saved, mode: "shadow", status: "shadow", reason_codes: [...decision.reasons, "org_send_off"] });
      return "shadow";
    }
    await moveRow(service, organizationId, row.id, "picked", { ...saved, mode: "auto", status: "waiting", send_at: sendAtOf(row, context) });
    return "waiting";
  }
  const policy = resolvePolicyMode(context.policyRows, { topicKey, buildingId: context.buildingId, channel: context.conversation.channel });
  if (policy === "confirm" && decision.reasons.every((reason) => CONFIRM_OK.has(reason))) {
    await moveRow(service, organizationId, row.id, "picked", { ...saved, mode: "confirm", status: "confirm" });
    return "confirm";
  }
  await moveRow(service, organizationId, row.id, "picked", { ...saved, mode: "shadow", status: "shadow" });
  return "shadow";
}

// ── 보내기 ────────────────────────────────────────────────────────────────────

export type PreparedBody = { ok: true; text: string } | { ok: false; reason: "secret_unfilled" | "too_long" };

/**
 * 저장된 답(자리 표시)에 실제 값을 채운다 — 저장소에서 꺼내고(`ai_fill` 기록) 돌려준 글은 큐 · 메시지에만 쓴다.
 * 못 채운 자리 · 가린 표시가 남으면 보내지 않는다.
 */
export async function prepareAutoReplyBody(
  service: Service,
  organizationId: string,
  input: {
    conversationId: string;
    body: string;
    lang: AnswerLang;
    roomId: string | null;
    buildingId: string | null;
    roomLabel: string | null;
    propertyName: string | null;
    includeEntry: boolean;
    actorId: string | null;
    /** 앞에 붙을 안내 문구 길이(글자 수 제한에 함께 센다). */
    extraChars?: number;
  },
): Promise<PreparedBody> {
  let text = stripWifiLabelBeforeToken(input.body).trim();
  if (hasUnfilledPlaceholder(text, [])) {
    const values = await loadGuestAccessValues(
      service,
      organizationId,
      { roomId: input.roomId, buildingId: input.buildingId, roomLabel: input.roomLabel },
      { actorId: input.actorId, conversationId: input.conversationId, includeEntry: input.includeEntry },
    );
    // 건물 정보 칸의 와이파이는 저장소 값이 없을 때만. 못 읽으면 저장소 값만으로.
    const building = await loadBuildingGuestInfo(service, organizationId, input.propertyName).catch(() => null);
    const info = {
      ...(building?.guestInfo ?? emptyGuestInfo()),
      wifiName: values.wifiName ?? building?.guestInfo.wifiName ?? "",
      wifiPassword: values.wifiPassword ?? building?.guestInfo.wifiPassword ?? "",
    };
    const copy = getDictionary(input.lang).guestMessages;
    const wifi =
      buildGuestInserts(info, input.lang, { wifi: copy.insertWifiFormat, wifiNameOnly: copy.insertWifiNameOnly, wifiPasswordOnly: copy.insertWifiPasswordOnly }).find(
        (item) => item.key === "wifi",
      )?.text ?? null;
    const filled = fillAssistPlaceholders(text, { entryCode: values.entryCode, wifi }, input.lang);
    if (filled.placeholders.length > 0 || hasUnfilledPlaceholder(filled.text, filled.placeholders)) return { ok: false, reason: "secret_unfilled" };
    text = filled.text;
  }
  if (!text || text.includes(MASK)) return { ok: false, reason: "secret_unfilled" };
  if (Array.from(text).length + (input.extraChars ?? 0) > MAX_REPLY_CHARS) return { ok: false, reason: "too_long" };
  return { ok: true, text };
}

/** 그 대화의 첫 AI 답 앞에 붙는 안내 문구 — 회사가 고친 글 먼저, 없거나 채널이 막는 글(링크 · 연락처)이 들었으면 기본값(고객 언어). */
export function disclosureFor(stored: unknown, lang: AnswerLang, target: { channel: string | null; booked: boolean }): string {
  const own = textMapOf(stored)[lang]?.trim();
  return (own && channelContentIssues(own, target).length === 0 ? own : null) || AI_DISCLOSURE_DEFAULTS[lang] || AI_DISCLOSURE_DEFAULTS.en || "";
}

export type EnqueueOutcome =
  | { ok: true; outboxId: string | null }
  | { ok: false; reason: "secret_unfilled" | "too_long" | "no_body" | string };

/**
 * 큐에 넣기 — 자동 길(`auto`)과 직원이 누른 길(`staff`)이 같은 DB 함수를 쓴다. 함수가 대화 줄을 잠그고 「그 고객 글 뒤 직원 답 ·
 * 새 고객 글 없음」 · 멈춤 · 스위치를 확인한 뒤 큐 · 메시지 · 상태를 함께 적는다.
 */
export async function enqueueAutoReply(
  service: Service,
  organizationId: string,
  input: {
    reply: Pick<ReplyRow, "id" | "conversation_id" | "body" | "body_lang">;
    path: "auto" | "staff";
    /** 직원이 고친 글(staff 길). 없으면 저장된 답. */
    body?: string;
    actorId: string | null;
    includeEntry: boolean;
    autoEnabled: boolean;
    now: Date;
    context?: DecisionContext;
  },
): Promise<EnqueueOutcome> {
  const { reply, now } = input;
  const source = (input.body ?? reply.body ?? "").trim();
  if (!source) return { ok: false, reason: "no_body" };
  const [context, extra, settings] = await Promise.all([
    input.context ?? loadDecisionContext(service, { organizationId, conversationId: reply.conversation_id, now }),
    conversationExtra(service, organizationId, reply.conversation_id),
    service.from("ai_org_settings").select("disclosure_text").eq("organization_id", organizationId).maybeSingle(),
  ]);
  if (settings.error) throw new Error(`auto reply settings read failed: ${settings.error.code ?? "unknown"}`);
  const lang: AnswerLang = isGuestLang(reply.body_lang) ? reply.body_lang : langOf(extra.guest_language);
  // 안내 문구는 자동 길의 첫 답에만 — 붙일지는 DB 함수가 정한다(이미 안내한 대화면 안 붙인다).
  const disclosure = input.path === "auto" ? disclosureFor(settings.data?.disclosure_text, lang, { channel: context.conversation.channel, booked: context.conversation.bookingStatus === "confirmed" }) : null;
  // 마지막 문 — 자동 길에서는 판정을 지났어도 공개할 때가 아니면 비밀값을 채우지 않는다.
  if (input.path === "auto" && hasUnfilledPlaceholder(source, []) && !accessInfoOpen({ ...context, now })) return { ok: false, reason: "secret_unfilled" };
  const prepared = await prepareAutoReplyBody(service, organizationId, {
    conversationId: reply.conversation_id,
    body: source,
    lang,
    roomId: context.roomId,
    buildingId: context.buildingId,
    roomLabel: extra.room_label,
    propertyName: extra.property_name,
    // 출입 번호는 확정 예약에만(공개 시점은 판정이 본다).
    includeEntry: input.includeEntry && context.conversation.bookingStatus === "confirmed",
    actorId: input.actorId,
    extraChars: disclosure ? Array.from(disclosure).length + 2 : 0,
  });
  if (!prepared.ok) return prepared;
  const { data, error } = await service.rpc("ai_auto_reply_enqueue", {
    p_organization_id: organizationId,
    p_reply_id: reply.id,
    p_body: prepared.text,
    p_disclosure: disclosure,
    p_now: now.toISOString(),
    p_path: input.path,
    p_actor: input.actorId,
    p_auto_enabled: input.autoEnabled,
  });
  if (error) throw new Error(`auto reply enqueue failed: ${error.code ?? "unknown"}`);
  const first = Array.isArray(data) ? data[0] : null;
  if (!first || typeof first.result !== "string") throw new Error("auto reply enqueue failed: shape");
  return first.result === "ok" ? { ok: true, outboxId: first.outbox_id ?? null } : { ok: false, reason: first.result };
}

/** DB 함수가 줄을 그대로 둔 거절 — 지금은 보낼 수 없는 조건이라 비교만 하는 줄로 내린다. */
const ENQUEUE_TO_SHADOW: ReadonlySet<string> = new Set(["switch_off", "not_started", "ai_off", "auto_paused", "conversation_paused"]);

type Sent = "queued" | "confirm" | "shadow" | "handoff" | "skipped";

/** 때가 된 `waiting` 줄 하나 — 모든 조건을 처음부터 다시 본다(운영 시간은 지금으로). */
async function sendOne(service: Service, organizationId: string, row: ReplyRow, env: Env): Promise<Sent> {
  const { now } = env;
  const toShadow = async (reasons: string[]): Promise<Sent> => {
    await moveRow(service, organizationId, row.id, "waiting", { mode: "shadow", status: "shadow", reason_codes: reasons });
    return "shadow";
  };
  /**
   * 자동 발송 동의가 없다(답을 만드는 중 거둠) — 거둘 때 DB 가 기다리던 답을 옮기는 것과 같은 모양으로 직원 확인에 올린다.
   * 그사이 직원이 답했으면 닫고, 직원 · 다른 바퀴가 먼저 옮긴 줄은 그대로 둔다.
   */
  const toConfirm = async (): Promise<Sent> => {
    if (await staffRepliedAfter(service, organizationId, row)) {
      await moveRow(service, organizationId, row.id, "waiting", { status: "skipped", reason_codes: ["staff_replied"] });
      return "skipped";
    }
    const moved = await moveRow(service, organizationId, row.id, "waiting", { status: "confirm", mode: "confirm", send_at: null, reason_codes: [...row.reason_codes, "consent_required"] });
    return moved ? "confirm" : "skipped";
  };
  if (!row.body || !row.send_at) return toShadow(["no_answer"]);
  if (now.getTime() - Date.parse(row.send_at) > AUTO_REPLY_RUN.staleMs) return toShadow(["stale"]);
  if (!env.platformOn) return toShadow(["platform_switch_off"]);
  if (!env.orgSendOn) return toShadow(["org_send_off"]);

  const [context, { text: guestText, blocked }] = await Promise.all([
    loadDecisionContext(service, { organizationId, conversationId: row.conversation_id, now }),
    readGuestAsk(service, organizationId, row),
  ]);
  if (!guestText) return toShadow(["no_guest_text"]);
  if (blocked) return toShadow([blocked]);
  // 만들 때 본 것을 한 번 더 — 규칙이 바뀌기 전에 만든 답도 여기서 걸린다.
  if (misplacesRoomCode(guestText, row.body)) return toShadow(["model_not_confident"]);
  const judged = { organizationId, guestText, topicKey: row.topic_key, now };
  const gathered = await gatherDecisionEvidence(service, context, { ...judged, lang: row.body_lang });
  // 설비 확인은 답을 만들 때 모델이 고른 설비 키로 이미 했다(그 키는 저장하지 않는다) — 여기서는 근거 · 정책 · 조건을 다시 본다.
  const { decision } = await judgeDecision(service, context, { ...judged, model: { confident: true, checks: [], body: row.body } }, { hits: gathered.hits, referenceHits: gathered.referenceHits });
  // 동의를 거두면 주제도 함께 「직원 확인」이 되어 큐에 넣기 전에 여기서 걸린다 — 막는 이유가 그것뿐일 때만 직원 확인으로.
  const consentGone =
    decision.action === "draft" &&
    decision.reasons.every((reason) => CONFIRM_OK.has(reason)) &&
    !consentAllows((await loadAiConsents(service, organizationId)).auto_send_terms, "live");
  // 기다리는 사이 답변 내용이 바뀌었다 — 옛 내용으로 답하지 않는다(다른 이유로 못 보낼 때도 남긴다 — 옛 답은 점수에 넣지 않는다).
  const changed = row.evidence_hash !== evidenceFingerprint(decision, gathered) ? ["answer_changed"] : [];
  // 기다리던 줄은 만들 때 이미 「대화 중이 아님」을 지났다 — 묻기 전 답은 다시 보지 않는다(null).
  if (decision.action !== "auto" && !consentGone) return toShadow([...heldReasons(decision.reasons, row, null, context), ...changed]);
  if (changed.length > 0) return toShadow(changed);
  if (consentGone) return toConfirm();

  const outcome = await enqueueAutoReply(service, organizationId, { reply: row, path: "auto", actorId: null, includeEntry: true, autoEnabled: env.platformOn && env.orgSendOn, now, context });
  if (outcome.ok) return "queued";
  if (outcome.reason === "secret_unfilled") {
    // 비밀값을 못 채웠다 — 보내지 않고 직원에게 넘긴다(이긴 바퀴만).
    const reasons = [`${HANDOFF_PREFIX}send_failed`, `${SEVERITY_PREFIX}normal`, "secret_unfilled"];
    if (await moveRow(service, organizationId, row.id, "waiting", { status: "handoff_wait", reason_codes: reasons })) {
      await openThenClose(service, organizationId, row, { reasonCode: "send_failed", severity: "normal", buildingId: context.buildingId, now });
    }
    return "handoff";
  }
  if (outcome.reason === "consent_required") return toConfirm();
  if (outcome.reason === "too_long" || outcome.reason === "no_body" || ENQUEUE_TO_SHADOW.has(outcome.reason)) return toShadow([outcome.reason]);
  // staff_replied · new_guest_message 는 DB 함수가 줄을 닫았다. not_due · already_done 은 그대로 둔다.
  return "skipped";
}

/** 기다린 넘김 — 그사이 직원이 답하지 않았으면 대기함에 연다. */
async function openWaitedHandoff(service: Service, organizationId: string, row: ReplyRow, env: Env): Promise<"handoff" | "skipped"> {
  if (await staffRepliedAfter(service, organizationId, row)) {
    await moveRow(service, organizationId, row.id, "handoff_wait", { status: "skipped", reason_codes: ["staff_replied"] });
    return "skipped";
  }
  const reasonCode = row.reason_codes.find((code) => code.startsWith(HANDOFF_PREFIX))?.slice(HANDOFF_PREFIX.length) || "other";
  const severity = row.reason_codes.includes(`${SEVERITY_PREFIX}urgent`) ? "urgent" : "normal";
  await openThenClose(service, organizationId, row, { reasonCode, severity, buildingId: row.building_id, now: env.now });
  return "handoff";
}

async function dueRows(service: Service, organizationId: string, status: "waiting" | "handoff_wait", now: Date): Promise<ReplyRow[]> {
  const { data, error } = await service
    .from("ai_auto_replies")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("status", status)
    .lte("send_at", now.toISOString())
    .order("send_at", { ascending: true })
    .limit(AUTO_REPLY_RUN.dueLimit);
  if (error) throw new Error(`auto reply due read failed: ${error.code ?? "unknown"}`);
  return data ?? [];
}

// ── 하루 한 번 내리기 ─────────────────────────────────────────────────────────

type SettingsRow = Pick<
  Database["public"]["Tables"]["ai_org_settings"]["Row"],
  "auto_started_at" | "auto_paused_at" | "auto_quality_checked_at" | "auto_min_samples" | "auto_min_match_pct" | "auto_max_reask_pct"
>;

/**
 * 자동 발송으로 켠 주제 가운데 내릴 때 기준(§5-3)에 걸린 것을 「직원 확인 후 발송」으로 내린다. 비교 수를 읽지 못하면 아무것도
 * 내리지 않고 확인 시각도 그대로 둔다(다음 바퀴가 다시).
 */
export async function demoteLowQualityTopics(service: Service, organizationId: string, settings: SettingsRow, now: Date): Promise<number> {
  const checked = settings.auto_quality_checked_at ? Date.parse(settings.auto_quality_checked_at) : Number.NaN;
  if (Number.isFinite(checked) && now.getTime() - checked < AUTO_REPLY_RUN.qualityEveryMs) return 0;
  const [quality, policies] = await Promise.all([
    service.rpc("ai_auto_quality", { p_organization_id: organizationId, p_since: new Date(now.getTime() - AUTO_REPLY_LIMITS.qualityDays * DAY_MS).toISOString() }),
    service.from("ai_auto_policies").select("topic_key").eq("organization_id", organizationId).eq("mode", "auto"),
  ]);
  if (quality.error || !Array.isArray(quality.data) || policies.error) {
    console.error("[ai-auto-reply] quality check skipped", { code: quality.error?.code ?? policies.error?.code ?? "shape" });
    return 0;
  }
  // 하루 한 번 — 확인 시각을 먼저 옮긴 바퀴만 내린다.
  const stamp = service.from("ai_org_settings").update({ auto_quality_checked_at: now.toISOString() }).eq("organization_id", organizationId);
  const claimed = await (settings.auto_quality_checked_at ? stamp.eq("auto_quality_checked_at", settings.auto_quality_checked_at) : stamp.is("auto_quality_checked_at", null)).select("organization_id");
  if (claimed.error) throw new Error(`auto quality stamp failed: ${claimed.error.code ?? "unknown"}`);
  if ((claimed.data ?? []).length === 0) return 0;

  const thresholds = thresholdsOf(settings);
  const qualityOf = new Map<string, TopicQuality>();
  for (const row of quality.data as Array<{ topic_key: string; samples: number; same_count: number; reask_count: number; answered?: number | null }>) {
    qualityOf.set(row.topic_key, { samples: Number(row.samples), same: Number(row.same_count), reask: Number(row.reask_count), answered: Number(row.answered ?? row.samples) });
  }
  const topics = [...new Set((policies.data ?? []).map((row) => row.topic_key))].filter((key) => key !== "*");
  // 이유별로 한 번에 내린다 — 하나씩 내리면 그사이 겹친 바퀴의 알림(`notifyAutoSendStopped`)이 먼저 내려간 것만 센다.
  const stopping: Record<"low_match" | "high_reask", string[]> = { low_match: [], high_reask: [] };
  for (const topicKey of topics) {
    const stats = qualityOf.get(topicKey);
    const why = stats ? qualityDemotes(stats, thresholds) : null;
    if (why) stopping[why].push(topicKey);
  }
  const demoted: Array<{ topicKey: string; why: "low_match" | "high_reask" }> = [];
  for (const why of ["low_match", "high_reask"] as const) {
    if (stopping[why].length === 0) continue;
    const changed = await service
      .from("ai_auto_policies")
      .update({ mode: "confirm", auto_stopped_at: now.toISOString(), auto_stopped_reason: why })
      .eq("organization_id", organizationId)
      .in("topic_key", stopping[why])
      .eq("mode", "auto")
      .select("topic_key");
    if (changed.error) {
      console.error("[ai-auto-reply] demote failed", changed.error.code ?? "unknown");
      continue;
    }
    // 건물 · 채널 줄이 따로 있으면 같은 주제가 여러 번 온다.
    for (const topicKey of new Set((changed.data ?? []).map((row) => row.topic_key))) demoted.push({ topicKey, why });
  }
  if (demoted.length > 0) {
    await logSystemActivities(
      demoted.map((item) => ({
        organizationId,
        source: "cron" as const,
        feature: "guest_messages" as const,
        action: "guest_ai.auto_topic_demoted",
        targetType: "ai_auto_topic",
        targetLabel: item.topicKey,
        result: "succeeded" as const,
        metadata: { topic_key: item.topicKey, reason: item.why },
      })),
    );
  }
  return demoted.length;
}

// ── 한 바퀴 ───────────────────────────────────────────────────────────────────

export async function runAutoReplies(service: Service, organizationId: string, deps: AutoReplyRunDeps = {}): Promise<AutoReplyRunResult> {
  const clock = deps.now ?? (() => new Date());
  const now = clock();
  const out: AutoReplyRunResult = { ran: true, ...EMPTY };
  const settings = await service
    .from("ai_org_settings")
    .select("auto_started_at, auto_paused_at, auto_quality_checked_at, auto_min_samples, auto_min_match_pct, auto_max_reask_pct")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (settings.error) throw new Error(`auto reply settings read failed: ${settings.error.code ?? "unknown"}`);
  // 시작 전 — 아무것도 읽지 않고 만들지 않는다.
  if (!settings.data?.auto_started_at) return { ...out, ran: false, reason: "not_started" };

  const platformOn = aiAutoSendPlatformOn();
  const orgSendOn = platformOn ? await isGuestMessageSendEnabledForOrg(service, organizationId) : false;
  const env: Env = { now, clock, deps, platformOn, orgSendOn };
  const timeLeft = () => deps.deadlineMs === undefined || Date.now() < deps.deadlineMs;
  const guard = async (what: string, run: () => Promise<void>) => {
    try {
      await run();
    } catch (error) {
      out.failed += 1;
      console.error(`[ai-auto-reply] ${what} failed`, error instanceof Error ? error.message.slice(0, 120) : "unknown");
    }
  };

  const aiOn = (await readOrgAiSwitch(service, organizationId)) === "on" && (await canSendOverseas(service, organizationId));
  if (aiOn) {
    // 1) 고르기 — 시작 뒤에 온 글만, 대화마다 마지막 고객 글 하나.
    const found = await service.rpc("ai_auto_reply_find_new", {
      p_organization_id: organizationId,
      p_now: now.toISOString(),
      p_quiet_seconds: AUTO_REPLY_RUN.quietSeconds,
      p_limit: AUTO_REPLY_RUN.findLimit,
    });
    if (found.error) throw new Error(`auto reply find failed: ${found.error.code ?? "unknown"}`);
    out.found = typeof found.data === "number" ? found.data : 0;

    // 2) 만들기 — 두 바퀴가 겹쳐도 같은 줄을 잡지 않는다(DB 가 잠가서 준다). 한 줄씩 잡는다 — 한꺼번에 잡고 시간이 모자라면
    //    손도 못 댄 줄이 10분씩 묶이고 시도 횟수만 는다.
    for (let made = 0; made < AUTO_REPLY_RUN.claimLimit && timeLeft(); made += 1) {
      const claimed = await service.rpc("ai_auto_reply_claim", { p_organization_id: organizationId, p_now: now.toISOString(), p_limit: 1 });
      if (claimed.error) throw new Error(`auto reply claim failed: ${claimed.error.code ?? "unknown"}`);
      const row = Array.isArray(claimed.data) ? claimed.data[0] : null;
      if (!row) break;
      await guard("make", async () => {
        const result = await makeOne(service, organizationId, row, env);
        if (result === "failed") out.failed += 1;
        else {
          out.made += 1;
          out[result] += 1;
        }
      });
    }

    // 3) 보내기 · 기다린 넘김.
    for (const row of await dueRows(service, organizationId, "waiting", now)) {
      if (!timeLeft()) break;
      await guard("send", async () => {
        const sent = await sendOne(service, organizationId, row, env);
        out[sent] += 1;
      });
    }
    for (const row of await dueRows(service, organizationId, "handoff_wait", now)) {
      if (!timeLeft()) break;
      await guard("handoff", async () => {
        out[await openWaitedHandoff(service, organizationId, row, env)] += 1;
      });
    }
  } else {
    out.reason = "ai_off";
  }

  // 4) 이미 큐에 들어간 답의 결과는 AI 가 꺼져도 잇는다(보낸 것은 보낸 것).
  await guard("sync", async () => {
    out.synced = await syncAiReplyResults(service, organizationId, now);
  });

  if (aiOn) {
    // 5) 직원 답과 비교 → 6) 하루 한 번 내리기.
    if (timeLeft()) {
      await guard("compare", async () => {
        out.compare = await runAutoReplyCompare(service, organizationId, { now, compare: deps.compare, clock, deadlineMs: deps.deadlineMs });
      });
    }
    await guard("demote", async () => {
      out.demoted = await demoteLowQualityTopics(service, organizationId, settings.data!, now);
    });
    // 내린 주제 알리기 — 저장된 멈춘 때를 보므로, 여기서 실패해도 다음 바퀴가 다시 한다.
    await guard("stopped notice", async () => notifyAutoSendStopped(service, organizationId, now));
    await guard("kb gap notice", async () => notifyKbGaps(service, organizationId, now));
  }
  return out;
}
