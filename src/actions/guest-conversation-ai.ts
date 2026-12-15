"use server";

/**
 * 대화 하나 AI 끄기 · 켜기 · 출처/근거 읽기(AI 손님 메시지 묶음 D) — `/mobile` · `/admin` 메시지함 공용. docs/product/51a §11.
 *
 * - 권한은 `CONVERSATION_AI_TOGGLE_CAPABILITY`(src/config/ai-guest-policy.ts) 한 곳에서만 정한다 —
 *   2026-12-15 사용자 판정: 매니저 · 어드민 모두 끄기 O · 켜기 O, 스태프 · 집주인 · 운영자 X.
 * - 지원 보기(운영자 · 읽기 전용) 세션은 쓰기를 막는다. 공용 액션이라 거부는 redirect 없이 `forbidden`.
 * - 조직 id 는 세션에서만. 쓰기는 service_role + 조직 조건(사람 쓰기 RLS 정책 없음).
 */

import {
  CONVERSATION_AI_PAUSE_FOREVER,
  CONVERSATION_AI_PAUSE_MAX_MINUTES,
  CONVERSATION_AI_TOGGLE_CAPABILITY,
} from "@/config/ai-guest-policy";
import { loadMessageProvenance, type MessageProvenance } from "@/lib/ai/provenance-server";
import { UUID_RE } from "@/lib/guest-messages/inbox-model";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

type Failure = { ok: false; error: "forbidden" | "invalid" | "not_found" | "failed" };
export type ConversationAiToggleResult = { ok: true; pausedUntil: string | null } | Failure;
export type ConversationProvenanceResult = { ok: true; messages: MessageProvenance[] } | Failure;

type Gate = { ok: true; organizationId: string; userId: string; locale: string } | Failure;

async function gate(kind: "pause" | "resume" | "read"): Promise<Gate> {
  const session = await getCurrentAppSession().catch(() => null);
  if (!session || !hasOrganizationContext(session)) return { ok: false, error: "forbidden" };
  if (kind !== "read" && session.supportMode) return { ok: false, error: "forbidden" };
  const needed = kind === "read" ? "guest_messages.view" : CONVERSATION_AI_TOGGLE_CAPABILITY[kind];
  if (!session.capabilities.includes(needed)) return { ok: false, error: "forbidden" };
  return { ok: true, organizationId: session.organization.id, userId: session.user.id, locale: session.user.preferredLanguage };
}

function logFailure(where: string, error: unknown) {
  console.error(`[guest-ai] conversation ${where} failed`, error instanceof Error ? error.message : "unknown");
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
export async function pauseConversationAi(conversationId: string, minutes?: number | null): Promise<ConversationAiToggleResult> {
  const auth = await gate("pause");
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
export async function resumeConversationAi(conversationId: string): Promise<ConversationAiToggleResult> {
  const auth = await gate("resume");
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

/** 대화의 보낸 메시지 출처 · 근거 칩 — 화면(묶음 D ① 시안)이 쓴다. */
export async function getConversationProvenance(conversationId: string): Promise<ConversationProvenanceResult> {
  const auth = await gate("read");
  if (!auth.ok) return auth;
  if (typeof conversationId !== "string" || !UUID_RE.test(conversationId)) return { ok: false, error: "invalid" };
  try {
    const service = getSupabaseServiceClient();
    const { data, error } = await service
      .from("guest_messages")
      .select("id")
      .eq("organization_id", auth.organizationId)
      .eq("conversation_id", conversationId)
      .eq("direction", "host")
      .order("sent_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(error.code ?? "unknown");
    const map = await loadMessageProvenance(service, {
      organizationId: auth.organizationId,
      messageIds: (data ?? []).map((row) => row.id),
      locale: auth.locale,
    });
    return { ok: true, messages: [...map.values()] };
  } catch (error) {
    logFailure("provenance", error);
    return { ok: false, error: "failed" };
  }
}
