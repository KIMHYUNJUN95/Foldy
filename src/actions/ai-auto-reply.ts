"use server";

/**
 * AI 자동 응답(묶음 G-1) 설정 액션 — docs/product/51d-ai-auto-reply.md §4.
 *
 * - 조직 id 는 언제나 세션에서. 권한은 `AUTO_REPLY_ACTION_CAPABILITY` 한 표(보기 · 설정 · 멈추기 · 다시 켜기, 지원 보기는 읽기만),
 *   거부는 redirect 없이 `forbidden`.
 * - 쓰기는 service_role + 조직 조건. 자동 발송 켜기 등은 DB 함수가 기준을 다시 확인한다.
 * - G-1 에서는 고객에게 아무것도 발송하지 않는다. 고객 글 · 넘길 단어는 로그에 남기지 않는다.
 */

import { after } from "next/server";
import { logActivityAfterResponse } from "@/lib/activity-log";
import { loadAutoReplyComparisons, translateComparisons } from "@/lib/ai/auto-reply-comparisons-server";
import { TOPIC_KEY, canDoAutoReplyAction, type AutoReplyAction } from "@/lib/ai/auto-reply-model";
import { enqueueAutoReply } from "@/lib/ai/auto-reply-run";
import { aiAutoSendPlatformOn } from "@/lib/ai/decide-server";
import { loadTopicNames } from "@/lib/ai/kb-search";
import { loadAiConsents } from "@/lib/ai/org-settings-server";
import { loadRunProvenance } from "@/lib/ai/provenance-server";
import { consentAllows } from "@/lib/ai/setup-model";
import { fillAssistPlaceholders } from "@/lib/guest-messages/ai-assist-model";
import {
  loadAutoReplyView,
  saveBuilding,
  saveConditions,
  saveHandoffWords,
  setPaused,
  setStaffOnlyTopic,
  setTopicMode,
  startAutoReply as startAutoReplyOnServer,
} from "@/lib/ai/auto-reply-server";
import {
  AUTO_REPLY_COMPARE_FILTERS,
  AUTO_REPLY_COMPARE_PAGE,
  type AutoReplyCompareCursor,
  type AutoReplyCompareFilter,
  type AutoReplyComparisonPage,
  type AutoReplyComparisonTranslation,
  type AutoReplyTranslationGap,
} from "@/lib/ai/auto-reply-types";
import type {
  AutoReplyBuildingInput,
  AutoReplyConditions,
  AutoReplyError,
  AutoReplyItemError,
  AutoReplyItemResult,
  AutoReplyMode,
  AutoReplyPreset,
  AutoReplyResult,
  AutoReplyView,
  AutoReplyWaitingRow,
  ConversationAutoReplies,
  ConversationAutoReply,
} from "@/lib/ai/auto-reply-types";
import { MAX_REPLY_CHARS, isStaffViewLang, type StaffViewLang } from "@/lib/guest-messages/inbox-model";
import { isGuestMessageSendEnabled, runGuestOutbox } from "@/lib/guest-messages/outbox-runner";
import { isGuestMessageSendEnabledForOrg } from "@/lib/org-settings";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

type Failure = { ok: false; error: AutoReplyError };
const fail = (error: AutoReplyError): Failure => ({ ok: false, error });

async function gate(action: AutoReplyAction) {
  const session = await getCurrentAppSession().catch(() => null);
  if (!session || !hasOrganizationContext(session)) return null;
  const can = (each: AutoReplyAction) => canDoAutoReplyAction(each, session.capabilities, session.supportMode);
  if (!can(action)) return null;
  return {
    service: getSupabaseServiceClient(),
    actor: { organizationId: session.organization.id, userId: session.user.id },
    userName: session.user.name,
    locale: session.user.preferredLanguage,
    capabilities: session.capabilities,
    viewer: { organizationId: session.organization.id, locale: session.user.preferredLanguage, canManage: can("manage"), canPause: can("pause") },
  };
}
type Auth = NonNullable<Awaited<ReturnType<typeof gate>>>;

/** 권한 → 실행 → 예외는 `failed`. 원문이 아니라 오류 이름만 남긴다. */
async function guarded<T>(action: AutoReplyAction, where: string, run: (auth: Auth) => Promise<T | Failure>): Promise<T | Failure> {
  const auth = await gate(action);
  if (!auth) return fail("forbidden");
  try {
    return await run(auth);
  } catch (error) {
    console.error(`[ai-auto-reply] ${where} failed`, error instanceof Error ? error.message : "unknown");
    return fail("failed");
  }
}

type LogAction = "auto_start" | "auto_topic_mode" | "auto_staff_only" | "auto_building_save" | "auto_conditions_save" | "auto_handoff_words_save" | "auto_pause" | "auto_resume";

/** 활동 로그 — 무엇을 바꿨는지만(주제 키 · 방식 · 건물 id). 넘길 단어 · 글은 적지 않는다. */
async function log(auth: Auth, action: LogAction, targetLabel: string | null = null, targetId: string = auth.actor.organizationId) {
  await logActivityAfterResponse({
    organizationId: auth.actor.organizationId,
    actorUserId: auth.actor.userId,
    actorName: auth.userName,
    feature: "guest_messages",
    action: `guest_ai.${action}`,
    targetType: "ai_org_settings",
    targetId,
    targetLabel,
  });
}

export async function getAutoReplyView(): Promise<AutoReplyResult<{ view: AutoReplyView }>> {
  return guarded("read", "view", async (auth) => ({ ok: true as const, view: await loadAutoReplyView(auth.service, auth.viewer) }));
}

export async function startAutoReply(preset: AutoReplyPreset): Promise<AutoReplyResult<{ view: AutoReplyView }>> {
  return guarded("manage", "start", async (auth) => {
    const { error, started } = await startAutoReplyOnServer(auth.service, auth.actor, preset);
    if (error) return fail(error);
    if (started) await log(auth, "auto_start", String(preset));
    return { ok: true as const, view: await loadAutoReplyView(auth.service, auth.viewer) };
  });
}

export async function setAutoReplyTopicMode(topicKey: string, mode: AutoReplyMode): Promise<AutoReplyResult> {
  return guarded("manage", "topic mode", async (auth) => {
    const error = await setTopicMode(auth.service, auth.actor, topicKey, mode, auth.locale);
    if (error) return fail(error);
    await log(auth, "auto_topic_mode", `${topicKey}: ${mode}`);
    return { ok: true as const };
  });
}

export async function setAutoReplyStaffOnlyTopic(topicKey: string, staffOnly: boolean): Promise<AutoReplyResult> {
  return guarded("manage", "staff only", async (auth) => {
    const error = await setStaffOnlyTopic(auth.service, auth.actor, topicKey, staffOnly, auth.locale);
    if (error) return fail(error);
    await log(auth, "auto_staff_only", `${topicKey}: ${staffOnly ? "on" : "off"}`);
    return { ok: true as const };
  });
}

/** 바뀐 칸만 보낸다 — 빈 저장 · 모르는 칸은 `invalid`. 로그에는 바뀐 칸 이름만(값 · 주제 목록은 남기지 않는다). */
export async function saveAutoReplyBuilding(buildingId: string, patch: Partial<AutoReplyBuildingInput>): Promise<AutoReplyResult> {
  return guarded("manage", "building save", async (auth) => {
    const error = await saveBuilding(auth.service, auth.actor, buildingId, patch, auth.locale);
    if (error) return fail(error);
    await log(auth, "auto_building_save", typeof patch.enabled === "boolean" ? (patch.enabled ? "on" : "off") : Object.keys(patch).sort().join(","), buildingId);
    return { ok: true as const };
  });
}

export async function saveAutoReplyConditions(patch: Partial<AutoReplyConditions>): Promise<AutoReplyResult> {
  return guarded("manage", "conditions save", async (auth) => {
    const error = await saveConditions(auth.service, auth.actor, patch);
    if (error) return fail(error);
    await log(auth, "auto_conditions_save");
    return { ok: true as const };
  });
}

export async function saveAutoReplyHandoffWords(words: string[]): Promise<AutoReplyResult<{ words: string[] }>> {
  return guarded("manage", "handoff words save", async (auth) => {
    const result = await saveHandoffWords(auth.service, auth.actor, words);
    if (result.error) return fail(result.error);
    await log(auth, "auto_handoff_words_save", String(result.words.length));
    return { ok: true as const, words: result.words };
  });
}

/** 멈추기는 답장하는 사람도(`guest_messages.reply`), 다시 켜기는 관리만. 값이 불리언이 아니면 권한을 가르기 전에 거절한다. */
export async function setAutoReplyPaused(paused: boolean): Promise<AutoReplyResult<{ pausedAt: string | null }>> {
  if (typeof paused !== "boolean") {
    return guarded("read", "pause", async () => fail("invalid"));
  }
  return guarded(paused ? "pause" : "resume", paused ? "pause" : "resume", async (auth) => {
    const result = await setPaused(auth.service, auth.actor, paused);
    if (result.error) return fail(result.error);
    if (result.changed) await log(auth, paused ? "auto_pause" : "auto_resume");
    return { ok: true as const, pausedAt: result.pausedAt };
  });
}

// ── 비교 보기(§5-9) ───────────────────────────────────────────────────────────

/** 커서는 필터 식에 들어간다 — 시각 · id 꼴이 아니면 거절한다. */
function cursorOf(value: unknown): AutoReplyCompareCursor | null | undefined {
  if (value === undefined || value === null) return null;
  const { at, id } = value as Partial<Record<"at" | "id", unknown>>;
  return typeof at === "string" && /^\d{4}-\d{2}-\d{2}T[\d:.]{8,15}(?:Z|\+00:00)$/.test(at) && isUuid(id) ? { at, id } : undefined;
}

/** 한 주제의 AI 답과 직원 답 — 최근 90일, 20건씩. 글을 읽는 화면이라 로그는 남기지 않는다. */
export async function listAutoReplyComparisons(input: {
  topicKey: string;
  filter: AutoReplyCompareFilter;
  cursor?: AutoReplyCompareCursor | null;
}): Promise<AutoReplyResult<{ page: AutoReplyComparisonPage }>> {
  return guarded("read", "comparisons", async (auth) => {
    const cursor = cursorOf(input?.cursor);
    if (typeof input?.topicKey !== "string" || !TOPIC_KEY.test(input.topicKey) || !AUTO_REPLY_COMPARE_FILTERS.includes(input.filter) || cursor === undefined) return fail("invalid");
    return { ok: true as const, page: await loadAutoReplyComparisons(auth.service, auth.viewer, { topicKey: input.topicKey, filter: input.filter, cursor }) };
  });
}

/** 번역해서 보기 — 화면의 글이 아니라 서버가 다시 읽어 가린 글만 옮긴다. 못 옮긴 칸은 빠진다(`partial` 에 이유). */
export async function translateAutoReplyComparisons(
  guestMessageIds: string[],
  lang: StaffViewLang,
): Promise<AutoReplyResult<{ translations: Record<string, AutoReplyComparisonTranslation>; partial: AutoReplyTranslationGap | null }>> {
  return guarded("read", "comparison translate", async (auth) => {
    if (!isStaffViewLang(lang) || !Array.isArray(guestMessageIds) || guestMessageIds.length === 0 || guestMessageIds.length > AUTO_REPLY_COMPARE_PAGE || !guestMessageIds.every(isUuid)) {
      return fail("invalid");
    }
    const reader = { ...auth.actor, userName: auth.userName, locale: auth.locale, capabilities: auth.capabilities };
    return { ok: true as const, ...(await translateComparisons(auth.service, reader, guestMessageIds, lang)) };
  });
}

// ── 묶음 G-2: 답 하나 보기 · 취소 · 보내기 ─────────────────────────────────────

type ItemFailure = { ok: false; error: AutoReplyItemError };
const failItem = (error: AutoReplyItemError): ItemFailure => ({ ok: false, error });
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (value: unknown): value is string => typeof value === "string" && UUID_RE.test(value);

async function guardedItem<T>(action: AutoReplyAction, where: string, run: (auth: Auth) => Promise<T | ItemFailure>): Promise<T | ItemFailure> {
  const auth = await gate(action);
  if (!auth) return failItem("forbidden");
  try {
    return await run(auth);
  } catch (error) {
    console.error(`[ai-auto-reply] ${where} failed`, error instanceof Error ? error.message.slice(0, 120) : "unknown");
    return failItem("failed");
  }
}

/** 그 회사의 답 한 줄(다른 회사 것 · 없는 것은 null). */
async function replyOf(auth: Auth, id: string) {
  const { data, error } = await auth.service
    .from("ai_auto_replies")
    .select("id, conversation_id, mode, status, body, body_lang")
    .eq("organization_id", auth.actor.organizationId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`auto reply read failed: ${error.code ?? "unknown"}`);
  return data;
}

async function logItem(auth: Auth, action: "auto_reply_cancel" | "auto_reply_send_now" | "auto_reply_confirm_send", id: string, metadata?: Record<string, string | boolean>) {
  await logActivityAfterResponse({
    organizationId: auth.actor.organizationId,
    actorUserId: auth.actor.userId,
    actorName: auth.userName,
    feature: "guest_messages",
    action: `guest_ai.${action}`,
    targetType: "ai_auto_reply",
    targetId: id,
    targetLabel: null,
    ...(metadata ? { metadata } : {}),
  });
}

/** 이 글에 출입 번호 자리가 있나. */
function hasEntryPlaceholder(body: string): boolean {
  return fillAssistPlaceholders(body, { entryCode: null, wifi: "-" }, "en").placeholders.length > 0;
}

/** 큐에 넣은 답을 응답 뒤에 보낸다. 실패는 로그만 — 줄은 큐에 남아 다음 바퀴가 보낸다. */
function kickOutbox(auth: Auth) {
  try {
    after(async () => {
      try {
        await runGuestOutbox(auth.service, auth.actor.organizationId);
      } catch (error) {
        console.error("[ai-auto-reply] outbox run failed", error instanceof Error ? error.message.slice(0, 120) : "unknown");
      }
    });
  } catch {
    // 요청 밖(시험 등)에서는 예약하지 못한다 — 1분 cron 이 보낸다.
  }
}

/** DB 함수 · 본문 준비가 거절한 이유를 화면 오류로. */
function enqueueError(reason: string): AutoReplyItemError {
  if (reason === "not_found") return "not_found";
  if (reason === "switch_off") return "send_off";
  if (reason === "ai_off" || reason === "not_started" || reason === "consent_required" || reason === "secret_unfilled" || reason === "too_long") return reason;
  if (reason === "auto_paused" || reason === "conversation_paused") return "paused";
  if (reason === "staff_replied" || reason === "new_guest_message") return "superseded";
  if (reason === "no_body") return "invalid";
  // already_done · not_due 등.
  return "already_done";
}

const isWaitingAuto = (row: { mode: string | null; status: string }) => row.mode === "auto" && row.status === "waiting";

/** 자동 발송 동의가 살아 있나 — 자동 발송 대기 답이 있을 때만 부른다(메시지함 조회를 늘리지 않게). */
async function autoSendAgreed(auth: Auth): Promise<boolean> {
  return consentAllows((await loadAiConsents(auth.service, auth.actor.organizationId)).auto_send_terms, "live");
}

/**
 * 대화 옆에 보여 줄 대기 답(기다리는 자동 답 · 직원 확인 대기 · 보내는 중) + 자동 응답이 켜져 있는지 + 자동 발송 주제.
 * 비교만 하는 답은 주지 않는다.
 */
export async function listConversationAutoReply(conversationId: string): Promise<AutoReplyItemResult<ConversationAutoReplies>> {
  return guardedItem("read", "list", async (auth) => {
    if (!isUuid(conversationId)) return failItem("invalid");
    const { organizationId } = auth.actor;
    const settings = await auth.service
      .from("ai_org_settings")
      .select("enabled, paused_at, auto_started_at, auto_paused_at")
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (settings.error) throw new Error(`auto reply settings read failed: ${settings.error.code ?? "unknown"}`);
    // 시작하지 않은 회사는 여기서 끝난다 — 메시지함을 여는 값이 늘지 않게.
    if (!settings.data?.auto_started_at) return { ok: true as const, replies: [], active: false, autoTopics: [] };
    // 회사 AI · 자동 응답이 멈췄거나 자동 발송 동의가 없으면 자동 발송 대기 답은 나가지 않는다 — 「곧 AI가 보내요」라고 말하지 않게 빼고 준다.
    const running = settings.data.enabled !== false && !settings.data.paused_at && !settings.data.auto_paused_at;
    const [list, policies] = await Promise.all([
      auth.service
        .from("ai_auto_replies")
        .select("id, guest_message_id, mode, status, topic_key, body, body_lang, send_at, created_at, ai_run_id")
        .eq("organization_id", organizationId)
        .eq("conversation_id", conversationId)
        .in("mode", ["auto", "confirm"])
        .in("status", ["waiting", "confirm", "queued", "uncertain"])
        .order("created_at", { ascending: false })
        .limit(5),
      auth.service
        .from("ai_auto_policies")
        .select("topic_key")
        .eq("organization_id", organizationId)
        .eq("mode", "auto")
        .is("building_id", null)
        .is("channel", null),
    ]);
    if (list.error) throw new Error(`auto reply list failed: ${list.error.code ?? "unknown"}`);
    if (policies.error) throw new Error(`auto reply policies failed: ${policies.error.code ?? "unknown"}`);
    const rows = list.data ?? [];
    const sending = running && rows.some(isWaitingAuto) && (await autoSendAgreed(auth));
    const runIds = rows.map((row) => row.ai_run_id).filter((id): id is string => Boolean(id));
    // 근거 칩은 덤이다 — 읽지 못해도 답은 보여 준다.
    const [runs, names] =
      rows.length === 0
        ? [null, null]
        : await Promise.all([
            loadRunProvenance(auth.service, { organizationId, runIds, locale: auth.locale }).catch(() => null),
            loadTopicNames(auth.service, organizationId, rows.map((row) => row.topic_key).filter((key): key is string => Boolean(key)), auth.locale).catch(() => null),
          ]);
    const replies: ConversationAutoReply[] = [];
    for (const row of rows) {
      if (!row.body || (row.mode !== "auto" && row.mode !== "confirm")) continue;
      if (isWaitingAuto(row) && !sending) continue;
      if (row.status !== "waiting" && row.status !== "confirm" && row.status !== "queued" && row.status !== "uncertain") continue;
      replies.push({
        id: row.id,
        evidence: (row.ai_run_id ? runs?.get(row.ai_run_id)?.evidence : null) ?? [],
        topicName: row.topic_key ? (names?.get(row.topic_key) ?? row.topic_key) : "",
        guestMessageId: row.guest_message_id,
        mode: row.mode,
        status: row.status,
        topicKey: row.topic_key,
        body: row.body,
        bodyLang: row.body_lang,
        sendAt: row.send_at,
        createdAt: row.created_at,
      });
    }
    return {
      ok: true as const,
      replies,
      active: true,
      autoTopics: (policies.data ?? []).map((row) => row.topic_key),
    };
  });
}

/** 목록 줄에 「AI 발송 대기 · 확인 대기」를 붙일 대화 — 이 회사의 기다리는 답만. 글은 주지 않는다. */
export async function listWaitingAutoReplies(): Promise<AutoReplyItemResult<{ rows: AutoReplyWaitingRow[] }>> {
  return guardedItem("read", "list waiting", async (auth) => {
    const { organizationId } = auth.actor;
    const [settings, { data, error }] = await Promise.all([
      auth.service.from("ai_org_settings").select("enabled, paused_at, auto_paused_at").eq("organization_id", organizationId).maybeSingle(),
      auth.service
        .from("ai_auto_replies")
        .select("conversation_id, guest_sent_at, mode, status")
        .eq("organization_id", organizationId)
        .in("status", ["waiting", "confirm"])
        .in("mode", ["auto", "confirm"])
        .order("guest_sent_at", { ascending: false })
        .limit(300),
    ]);
    if (settings.error) throw new Error(`auto reply settings read failed: ${settings.error.code ?? "unknown"}`);
    const running = settings.data !== null && settings.data.enabled !== false && !settings.data.paused_at && !settings.data.auto_paused_at;
    if (error) throw new Error(`auto reply waiting list failed: ${error.code ?? "unknown"}`);
    const sending = running && (data ?? []).some((row) => row.mode === "auto") && (await autoSendAgreed(auth));
    const rows: AutoReplyWaitingRow[] = [];
    for (const row of data ?? []) {
      if ((row.mode === "auto" && sending) || row.mode === "confirm") rows.push({ conversationId: row.conversation_id, guestSentAt: row.guest_sent_at, mode: row.mode });
    }
    return { ok: true as const, rows };
  });
}

/** 기다리는 답 · 확인 대기 답을 취소한다. 이미 보냈거나 닫혔으면 `already_done`. */
export async function cancelAutoReply(id: string): Promise<AutoReplyItemResult> {
  return guardedItem("reply", "cancel", async (auth) => {
    if (!isUuid(id)) return failItem("invalid");
    const { data, error } = await auth.service
      .from("ai_auto_replies")
      .update({ status: "cancelled", acted_by: auth.actor.userId, acted_at: new Date().toISOString() })
      .eq("organization_id", auth.actor.organizationId)
      .eq("id", id)
      .in("status", ["waiting", "confirm"])
      .select("id");
    if (error) throw new Error(`auto reply cancel failed: ${error.code ?? "unknown"}`);
    if ((data ?? []).length === 0) return failItem((await replyOf(auth, id)) ? "already_done" : "not_found");
    await logItem(auth, "auto_reply_cancel", id);
    return { ok: true as const };
  });
}

/**
 * 기다리는 자동 답을 지금 보낸다 — AI 자동 발송이므로 플랫폼 스위치 · 발송 스위치 · 회사 발송 칸이 모두 켜져 있어야 한다.
 * 멈춤 · 직원 답 · 새 고객 글은 DB 함수가 대화 줄을 잠그고 다시 확인한다.
 */
export async function sendAutoReplyNow(id: string): Promise<AutoReplyItemResult> {
  return guardedItem("reply", "send now", async (auth) => {
    if (!isUuid(id)) return failItem("invalid");
    const reply = await replyOf(auth, id);
    if (!reply) return failItem("not_found");
    if (reply.status !== "waiting" || reply.mode !== "auto") return failItem("already_done");
    const enabled = aiAutoSendPlatformOn() && (await isGuestMessageSendEnabledForOrg(auth.service, auth.actor.organizationId));
    if (!enabled) return failItem("send_off");
    const outcome = await enqueueAutoReply(auth.service, auth.actor.organizationId, {
      reply,
      path: "auto",
      actorId: auth.actor.userId,
      includeEntry: true,
      autoEnabled: enabled,
      now: new Date(),
    });
    if (!outcome.ok) return failItem(enqueueError(outcome.reason));
    await logItem(auth, "auto_reply_send_now", id);
    kickOutbox(auth);
    return { ok: true as const };
  });
}

/**
 * 직원이 확인한(고친) 답을 보낸다 — 직원 발송이라 기존 발송 스위치만 따른다(AI 자동 발송 스위치와 무관).
 * 글에는 자리 표시({wifi} 등)를 그대로 둘 수 있다 — 보낼 때 저장소 값으로 채운다.
 */
export async function sendConfirmedAutoReply(id: string, body: string): Promise<AutoReplyItemResult> {
  return guardedItem("reply", "confirm send", async (auth) => {
    if (!isUuid(id) || typeof body !== "string") return failItem("invalid");
    const text = body.trim();
    if (!text || Array.from(text).length > MAX_REPLY_CHARS) return failItem(text ? "too_long" : "invalid");
    const reply = await replyOf(auth, id);
    if (!reply) return failItem("not_found");
    if (reply.status !== "waiting" && reply.status !== "confirm") return failItem("already_done");
    if (!isGuestMessageSendEnabled() || !(await isGuestMessageSendEnabledForOrg(auth.service, auth.actor.organizationId))) return failItem("send_off");
    const now = new Date();
    const outcome = await enqueueAutoReply(auth.service, auth.actor.organizationId, {
      reply,
      path: "staff",
      body: text,
      actorId: auth.actor.userId,
      // 출입 번호는 AI 답에 원래 있던 자리만 채운다(공개 시점은 답을 만들 때 판정이 봤다) — 직원이 새로 적은 자리는 거절된다.
      includeEntry: hasEntryPlaceholder(reply.body ?? ""),
      autoEnabled: false,
      now,
    });
    if (!outcome.ok) return failItem(enqueueError(outcome.reason));
    const edited = text !== (reply.body ?? "").trim();
    if (!edited) {
      // 그대로 보냄 = 직원이 같다고 본 것. 고쳐 보낸 답은 비교 작업이 뜻을 본다.
      const sample = await auth.service.rpc("ai_auto_reply_record_sample", {
        p_organization_id: auth.actor.organizationId,
        p_reply_id: id,
        p_verdict: "same",
        p_now: now.toISOString(),
      });
      if (sample.error) console.error("[ai-auto-reply] sample record failed", sample.error.code ?? "unknown");
    }
    await logItem(auth, "auto_reply_confirm_send", id, { edited });
    kickOutbox(auth);
    return { ok: true as const };
  });
}

