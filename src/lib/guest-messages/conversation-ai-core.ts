import "server-only";

/**
 * 대화 하나 AI 끄기 · 켜기 · 출처/근거 읽기(AI 손님 메시지 묶음 D) — `/mobile` · `/admin` 메시지함 공용. docs/product/51a §11.
 *
 * - 권한은 `CONVERSATION_AI_TOGGLE_CAPABILITY`(src/config/ai-guest-policy.ts) 한 곳에서만 정한다 —
 *   2026-12-15 사용자 판정: 매니저 · 어드민 모두 끄기 O · 켜기 O, 스태프 · 집주인 · 운영자 X.
 * - 지원 보기(운영자 · 읽기 전용) 세션은 쓰기를 막고 읽기(출처 · 근거 칩 · 근거 글 · KB 개수)는 연다 — E0 결정 4,
 *   KB 표 RLS 지원 읽기 갈래(202701010101). 공용 액션이라 거부는 redirect 없이 `forbidden`.
 * - 조직 id 는 세션에서만. 쓰기는 service_role + 조직 조건(사람 쓰기 RLS 정책 없음).
 *
 * R2-4 — 몸통. 웹 서버 액션(`src/actions/guest-conversation-ai.ts`)과 직원 앱 API(`/api/app/v1/guest-messages/*`)가 같이 부른다(planning/23a §5).
 * 세션을 어디서 얻는지(쿠키 · Bearer 토큰)만 부르는 쪽이 다르다 — 권한 · 부작용은 여기 한 벌.
 */

import {
  canToggleConversationAi,
  CONVERSATION_AI_PAUSE_FOREVER,
  CONVERSATION_AI_PAUSE_MAX_MINUTES,
  CONVERSATION_AI_TOGGLE_CAPABILITY,
} from "@/config/ai-guest-policy";
import {
  DEFAULT_HUMAN_ACTIVE_MINUTES,
  humanActiveOf,
  pickEvidenceText,
  type ConversationAiView,
  type KbEvidenceText,
} from "@/lib/ai/conversation-ai-view";
import { isPausedUntil } from "@/lib/ai/decide";
import { countKnowledgeItems } from "@/lib/ai/kb-search";
import { loadMessageProvenance, type MessageProvenance } from "@/lib/ai/provenance-server";
import { UUID_RE } from "@/lib/guest-messages/inbox-model";
import { hasOrganizationContext, type AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { logGuestFailure } from "@/lib/guest-messages/safe-log";

type Failure = { ok: false; error: "forbidden" | "invalid" | "not_found" | "failed" };
export type ConversationAiToggleResult = { ok: true; pausedUntil: string | null } | Failure;
export type ConversationProvenanceResult = { ok: true; messages: MessageProvenance[] } | Failure;
export type ConversationAiViewResult = { ok: true; view: ConversationAiView } | Failure;
export type EvidenceTextResult = { ok: true; item: KbEvidenceText } | Failure;

type Gate =
  | { ok: true; organizationId: string; userId: string; locale: string; capabilities: readonly string[]; supportMode: unknown }
  | Failure;

function gate(session: AppSession | null, kind: "pause" | "resume" | "read"): Gate {
  if (!session || !hasOrganizationContext(session)) return { ok: false, error: "forbidden" };
  if (kind !== "read" && session.supportMode) return { ok: false, error: "forbidden" };
  const needed = kind === "read" ? "guest_messages.view" : CONVERSATION_AI_TOGGLE_CAPABILITY[kind];
  if (!session.capabilities.includes(needed)) return { ok: false, error: "forbidden" };
  return {
    ok: true,
    organizationId: session.organization.id,
    userId: session.user.id,
    locale: session.user.preferredLanguage,
    capabilities: session.capabilities,
    supportMode: session.supportMode,
  };
}

function logFailure(where: string, error: unknown) {
  logGuestFailure(`[guest-ai] conversation ${where} failed`, error);
}

async function writePause(organizationId: string, conversationId: string, pausedUntil: string | null, pausedBy: string | null) {
  const { data, error } = await getSupabaseServiceClient()
    .from("guest_conversations")
    .update({ ai_paused_until: pausedUntil, ai_paused_by: pausedBy })
    .eq("organization_id", organizationId)
    .eq("id", conversationId)
    .select("ai_paused_until");
  if (error) throw new Error(error.code ?? "unknown");
  return data?.[0] ?? null;
}

/** `minutes` 없음 = 기한 없이 끔(다시 켤 때까지). 있으면 1 ~ 7일 사이 분. */
export async function pauseConversationAiCore(session: AppSession | null, conversationId: string, minutes?: number | null): Promise<ConversationAiToggleResult> {
  const auth = gate(session, "pause");
  if (!auth.ok) return auth;
  if (typeof conversationId !== "string" || !UUID_RE.test(conversationId)) return { ok: false, error: "invalid" };
  if (minutes != null && (!Number.isInteger(minutes) || minutes < 1 || minutes > CONVERSATION_AI_PAUSE_MAX_MINUTES)) {
    return { ok: false, error: "invalid" };
  }
  const until = minutes == null ? CONVERSATION_AI_PAUSE_FOREVER : new Date(Date.now() + minutes * 60_000).toISOString();
  try {
    const row = await writePause(auth.organizationId, conversationId, until, auth.userId);
    return row ? { ok: true, pausedUntil: row.ai_paused_until } : { ok: false, error: "not_found" };
  } catch (error) {
    logFailure("pause", error);
    return { ok: false, error: "failed" };
  }
}

/** 다시 켬 = 회사 설정을 따름(null). */
export async function resumeConversationAiCore(session: AppSession | null, conversationId: string): Promise<ConversationAiToggleResult> {
  const auth = gate(session, "resume");
  if (!auth.ok) return auth;
  if (typeof conversationId !== "string" || !UUID_RE.test(conversationId)) return { ok: false, error: "invalid" };
  try {
    const row = await writePause(auth.organizationId, conversationId, null, null);
    return row ? { ok: true, pausedUntil: null } : { ok: false, error: "not_found" };
  } catch (error) {
    logFailure("resume", error);
    return { ok: false, error: "failed" };
  }
}

/** 보낸 메시지 출처 · 근거 칩 — 지원 보기도 같은 결과(읽기 전용, KB 지원 읽기 갈래 202701010101). */
async function readProvenance(organizationId: string, conversationId: string, locale: string): Promise<MessageProvenance[]> {
  const service = getSupabaseServiceClient();
  const { data, error } = await service
    .from("guest_messages")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("conversation_id", conversationId)
    .eq("direction", "host")
    .order("sent_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.code ?? "unknown");
  const map = await loadMessageProvenance(service, { organizationId, messageIds: (data ?? []).map((row) => row.id), locale });
  return [...map.values()];
}

/** 대화의 보낸 메시지 출처 · 근거 칩 — 화면(묶음 D ① 시안)이 쓴다. */
export async function getConversationProvenanceCore(session: AppSession | null, conversationId: string): Promise<ConversationProvenanceResult> {
  const auth = gate(session, "read");
  if (!auth.ok) return auth;
  if (typeof conversationId !== "string" || !UUID_RE.test(conversationId)) return { ok: false, error: "invalid" };
  try {
    return { ok: true, messages: await readProvenance(auth.organizationId, conversationId, auth.locale) };
  } catch (error) {
    logFailure("provenance", error);
    return { ok: false, error: "failed" };
  }
}

/** 이름 — 이 조직 구성원만(다른 회사 사람 이름이 새지 않게). */
async function memberName(organizationId: string, userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const service = getSupabaseServiceClient();
  const [member, profile] = await Promise.all([
    service.from("memberships").select("user_id").eq("organization_id", organizationId).eq("user_id", userId).limit(1),
    service.from("profiles").select("id, name").eq("id", userId).limit(1),
  ]);
  if (member.error || (member.data ?? []).length === 0) return null;
  return profile.data?.[0]?.name ?? null;
}

/**
 * 메시지함 「AI 켜짐 ▾」 · 상태 줄 · 출처 줄이 읽는 대화 AI 상태 한 번에(읽기 — 보기 권한). 51 §6-2a.
 * 바꿀 수 있나(`canToggle`)는 끄기 · 켜기 액션과 같은 판정이다 — 화면은 이 값으로만 메뉴를 연다.
 */
export async function getConversationAiViewCore(session: AppSession | null, conversationId: string): Promise<ConversationAiViewResult> {
  const auth = gate(session, "read");
  if (!auth.ok) return auth;
  if (typeof conversationId !== "string" || !UUID_RE.test(conversationId)) return { ok: false, error: "invalid" };
  try {
    const service = getSupabaseServiceClient();
    const canSeeHandoff = auth.capabilities.includes("guest_messages.reply");
    const [conversation, hosts, settings, kbCount, handoff, provenance] = await Promise.all([
      service
        .from("guest_conversations")
        .select("id, ai_paused_until, ai_paused_by")
        .eq("organization_id", auth.organizationId)
        .eq("id", conversationId)
        .maybeSingle(),
      service
        .from("guest_messages")
        .select("origin, sent_at, author_user_id")
        .eq("organization_id", auth.organizationId)
        .eq("conversation_id", conversationId)
        .eq("direction", "host")
        .order("sent_at", { ascending: false })
        .limit(20),
      // 지원 보기에서도 읽는 의도된 예외 — 밖으로 나가는 건 「직원 답장 중」 판정뿐이고, 지원이 읽을 수 있는 guest_messages 로도 알 수 있는 값.
      service.from("ai_org_settings").select("human_active_minutes").eq("organization_id", auth.organizationId).maybeSingle(),
      countKnowledgeItems(service, auth.organizationId),
      canSeeHandoff
        ? service
            .from("ai_handoffs")
            .select("id, reason_code, status")
            .eq("organization_id", auth.organizationId)
            .eq("conversation_id", conversationId)
            .in("status", ["open", "claimed"])
            .order("created_at", { ascending: false })
            .limit(1)
        : Promise.resolve({ data: [] as Array<{ id: string; reason_code: string }>, error: null }),
      readProvenance(auth.organizationId, conversationId, auth.locale),
    ]);
    if (conversation.error || hosts.error) throw new Error(conversation.error?.code ?? hosts.error?.code ?? "unknown");
    if (!conversation.data) return { ok: false, error: "not_found" };

    const now = new Date();
    const paused = isPausedUntil(conversation.data.ai_paused_until, now);
    const minutes = settings.data?.human_active_minutes ?? DEFAULT_HUMAN_ACTIVE_MINUTES;
    const active = humanActiveOf(hosts.data ?? [], now, minutes);
    const self = active?.userId === auth.userId;
    const [pausedByName, activeName] = await Promise.all([
      paused ? memberName(auth.organizationId, conversation.data.ai_paused_by) : Promise.resolve(null),
      active && !self ? memberName(auth.organizationId, active.userId) : Promise.resolve(null),
    ]);
    const openHandoff = handoff.error ? null : (handoff.data ?? [])[0] ?? null;
    return {
      ok: true,
      view: {
        paused,
        pausedByName,
        canToggle: canToggleConversationAi(auth.capabilities, auth.supportMode),
        supportView: Boolean(auth.supportMode),
        kbEmpty: kbCount === 0,
        humanActive: active && !self ? { name: activeName } : null,
        handoff: openHandoff ? { id: openHandoff.id, reasonCode: openHandoff.reason_code } : null,
        provenance,
      },
    };
  } catch (error) {
    logFailure("ai view", error);
    return { ok: false, error: "failed" };
  }
}

/**
 * 근거 칩을 눌렀을 때 — KB 항목 글 하나(보는 사람 언어 › 영어). 이 회사 항목만 · 직원 전용 글도 직원에게는 보인다.
 * 지원 보기(운영자)도 읽는다 — 읽기 전용(E0 결정 4, KB 표 RLS 지원 읽기 갈래 202701010101).
 */
export async function getEvidenceTextCore(session: AppSession | null, itemId: string): Promise<EvidenceTextResult> {
  const auth = gate(session, "read");
  if (!auth.ok) return auth;
  if (typeof itemId !== "string" || !UUID_RE.test(itemId)) return { ok: false, error: "invalid" };
  try {
    const service = getSupabaseServiceClient();
    const { data: item, error } = await service
      .from("knowledge_items")
      .select("id, topic_key, scope, status")
      .eq("organization_id", auth.organizationId)
      .eq("id", itemId)
      .maybeSingle();
    if (error) throw new Error(error.code ?? "unknown");
    if (!item) return { ok: false, error: "not_found" };
    const { data: texts, error: textError } = await service
      .from("knowledge_item_texts")
      .select("lang, body, machine_translated")
      .eq("organization_id", auth.organizationId)
      .eq("item_id", itemId);
    if (textError) throw new Error(textError.code ?? "unknown");
    const picked = pickEvidenceText(texts ?? [], auth.locale);
    const scope = item.scope === "room" || item.scope === "building" ? item.scope : "org";
    return {
      ok: true,
      item: {
        id: item.id,
        topicKey: item.topic_key,
        scope,
        inUse: item.status === "approved",
        lang: picked?.lang ?? null,
        body: picked?.body ?? null,
      },
    };
  } catch (error) {
    logFailure("evidence", error);
    return { ok: false, error: "failed" };
  }
}
