// 「유라에게 묻기」 채팅 — 대화 · 글 · 기억 읽기/쓰기. 설계: docs/product/51b-yura-chat-design.md
//
// 읽기는 세션 클라이언트(RLS: 본인 + 고른 회사), 쓰기는 service 클라이언트. 두 쪽 모두 줄마다 회사 · 사람 조건을 직접 붙인다 —
// RLS 는 두 번째 벽이다. 주인(`YuraOwner`)은 서버가 세션에서 만든 값만 받는다(`chat-server.ts`).

import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { toYuraCardView, type YuraCardView } from "@/lib/ai-yura/actions/proposal-model";
import { listYuraCards, type YuraProposalDraft, type YuraTurnWithProposal } from "@/lib/ai-yura/actions/proposal-store";
import { canManageYura } from "@/lib/ai-yura/yura-access";
import {
  YURA_CHAT_LIMITS,
  clampLimit,
  isUuid,
  normalizeOffset,
  normalizeYuraContent,
  normalizeYuraContext,
  normalizeYuraEvidence,
  normalizeYuraQuery,
  normalizeYuraTitle,
  type YuraConversation,
  type YuraEvidenceRef,
  type YuraMemory,
  type YuraMessage,
  type YuraMessageContext,
  type YuraMessageRole,
  type YuraOwner,
  type YuraResult,
  type YuraSearchHit,
} from "@/lib/ai-yura/chat/chat-model";
import type { Capability } from "@/config/capabilities";
import type { Database, Json } from "@/types/database";

type Client = SupabaseClient<Database>;
/** read = 세션 클라이언트(RLS) · service = service_role 클라이언트(서버 전용). */
export type YuraChatDb = { read: Client; service: Client };

const CONVERSATION_COLUMNS = "id, title, archived_at, favorited_at, last_message_at, created_at";
const MESSAGE_COLUMNS = "id, seq, role, content, context, evidence, created_at";

type ConversationRow = Pick<
  Database["public"]["Tables"]["yura_conversations"]["Row"],
  "id" | "title" | "archived_at" | "favorited_at" | "last_message_at" | "created_at"
>;
type MessageRow = Pick<Database["public"]["Tables"]["yura_messages"]["Row"], "id" | "seq" | "role" | "content" | "context" | "evidence" | "created_at">;

const fail = (error: "forbidden" | "not_found" | "invalid" | "failed") => ({ error, ok: false }) as const;
const done = <T>(data: T) => ({ data, ok: true }) as const;

function logFailure(where: string, error: unknown) {
  const code = (error as { code?: string } | null)?.code;
  console.error("[yura-chat]", where, code ?? (error instanceof Error ? error.name : "error"));
}

const toConversation = (row: ConversationRow): YuraConversation => ({
  archivedAt: row.archived_at,
  createdAt: row.created_at,
  favoritedAt: row.favorited_at,
  id: row.id,
  lastMessageAt: row.last_message_at,
  title: row.title,
});

const toMessage = (row: MessageRow): YuraMessage => ({
  content: row.content,
  // 저장할 때와 같은 확인을 읽을 때도 한다 — 모양이 틀린 값은 화면에 주지 않는다.
  context: normalizeYuraContext(row.context) ?? null,
  createdAt: row.created_at,
  evidence: normalizeYuraEvidence(row.evidence) ?? [],
  id: row.id,
  role: row.role,
  seq: Number(row.seq),
});

/** 새 대화. 제목은 없어도 된다(첫 질문이 제목이 된다 — `appendYuraMessage`). */
export async function createYuraConversation(db: YuraChatDb, owner: YuraOwner, input: { title?: unknown } = {}): Promise<YuraResult<YuraConversation>> {
  const title = input.title === undefined ? "" : normalizeYuraTitle(input.title);
  if (title === null) return fail("invalid");
  const { data, error } = await db.service
    .from("yura_conversations")
    .insert({ organization_id: owner.organizationId, title, user_id: owner.userId })
    .select(CONVERSATION_COLUMNS)
    .single();
  if (error || !data) {
    logFailure("create", error);
    return fail("failed");
  }
  return done(toConversation(data));
}

/**
 * 내 대화 목록. 기본 = 보관하지 않은 것 — 즐겨찾기가 먼저, 그다음 마지막 글 최신순.
 * `archived: true` = 보관함(마지막 글 최신순).
 */
export async function listYuraConversations(
  db: YuraChatDb,
  owner: YuraOwner,
  options: { archived?: boolean; limit?: number; offset?: number } = {},
): Promise<YuraResult<{ items: YuraConversation[]; hasMore: boolean }>> {
  const limit = clampLimit(options.limit, YURA_CHAT_LIMITS.listDefault, YURA_CHAT_LIMITS.listMax);
  const offset = normalizeOffset(options.offset);
  if (offset === null) return fail("invalid");
  let query = db.read
    .from("yura_conversations")
    .select(CONVERSATION_COLUMNS)
    .eq("organization_id", owner.organizationId)
    .eq("user_id", owner.userId);
  query = options.archived ? query.not("archived_at", "is", null) : query.is("archived_at", null).order("is_favorite", { ascending: false });
  const { data, error } = await query
    .order("last_message_at", { ascending: false })
    .order("id", { ascending: false })
    .range(offset, offset + limit);
  if (error || !data) {
    logFailure("list", error);
    return fail("failed");
  }
  return done({ hasMore: data.length > limit, items: data.slice(0, limit).map(toConversation) });
}

/**
 * 대화 하나 + 글. 글은 최신 쪽부터 `limit` 개를 읽어 오래된 것 → 새것 순서로 돌려준다.
 * 더 옛 글은 `before`(지금 가진 가장 작은 seq)로 이어 읽는다.
 * `cards` = 이 글들에 붙은 확인 카드(만든 순서, 지금 상태). null = 카드만 읽지 못했다 — 대화는 그대로 보인다.
 */
export async function getYuraConversation(
  db: YuraChatDb,
  owner: YuraOwner,
  conversationId: unknown,
  options: { before?: number; limit?: number } = {},
): Promise<YuraResult<{ conversation: YuraConversation; messages: YuraMessage[]; hasMore: boolean; cards: YuraCardView[] | null }>> {
  if (!isUuid(conversationId)) return fail("invalid");
  if (options.before !== undefined && !(Number.isSafeInteger(options.before) && options.before > 0)) return fail("invalid");
  const limit = clampLimit(options.limit, YURA_CHAT_LIMITS.messagesDefault, YURA_CHAT_LIMITS.messagesMax);
  const conversation = await db.read
    .from("yura_conversations")
    .select(CONVERSATION_COLUMNS)
    .eq("organization_id", owner.organizationId)
    .eq("user_id", owner.userId)
    .eq("id", conversationId)
    .maybeSingle();
  if (conversation.error) {
    logFailure("get", conversation.error);
    return fail("failed");
  }
  if (!conversation.data) return fail("not_found");
  let query = db.read
    .from("yura_messages")
    .select(MESSAGE_COLUMNS)
    .eq("organization_id", owner.organizationId)
    .eq("user_id", owner.userId)
    .eq("conversation_id", conversationId);
  if (options.before !== undefined) query = query.lt("seq", options.before);
  const [messages, cards] = await Promise.all([query.order("seq", { ascending: false }).range(0, limit), listYuraCards(db.read, owner, conversationId)]);
  if (messages.error || !messages.data) {
    logFailure("messages", messages.error);
    return fail("failed");
  }
  const shown = messages.data.slice(0, limit).map(toMessage).reverse();
  const shownIds = new Set(shown.map((message) => message.id));
  return done({
    cards: cards?.filter((card) => shownIds.has(card.messageId)) ?? null,
    conversation: toConversation(conversation.data),
    hasMore: messages.data.length > limit,
    messages: shown,
  });
}

/** 내 대화인지 service 쪽에서 다시 확인한다(쓰기 전). */
async function findOwnConversation(db: YuraChatDb, owner: YuraOwner, conversationId: string) {
  return db.service
    .from("yura_conversations")
    .select("id, title")
    .eq("organization_id", owner.organizationId)
    .eq("user_id", owner.userId)
    .eq("id", conversationId)
    .maybeSingle();
}

/**
 * 글 한 줄 붙이기(사용자 질문 · 유라 답). 제목이 비어 있으면 첫 질문의 앞부분이 제목이 된다.
 * `aiRunId` 는 서버(Y2)가 만든 사용 기록만 — 화면 입력을 넘기지 않는다.
 */
export async function appendYuraMessage(
  db: YuraChatDb,
  owner: YuraOwner,
  input: { conversationId: unknown; role: YuraMessageRole; content: unknown; context?: unknown; evidence?: unknown; aiRunId?: string | null },
): Promise<YuraResult<YuraMessage>> {
  if (!isUuid(input.conversationId) || (input.role !== "user" && input.role !== "assistant")) return fail("invalid");
  const content = normalizeYuraContent(input.content, input.role);
  const context = normalizeYuraContext(input.context);
  const evidence = normalizeYuraEvidence(input.evidence);
  if (content === null || context === undefined || evidence === undefined) return fail("invalid");
  if (input.aiRunId != null && !isUuid(input.aiRunId)) return fail("invalid");

  const conversation = await findOwnConversation(db, owner, input.conversationId);
  if (conversation.error) {
    logFailure("append:find", conversation.error);
    return fail("failed");
  }
  if (!conversation.data) return fail("not_found");

  const { data, error } = await db.service
    .from("yura_messages")
    .insert({
      ai_run_id: input.aiRunId ?? null,
      content,
      context: context as Json,
      conversation_id: input.conversationId,
      evidence: evidence as Json,
      organization_id: owner.organizationId,
      role: input.role,
      user_id: owner.userId,
    })
    .select(MESSAGE_COLUMNS)
    .single();
  if (error || !data) {
    logFailure("append", error);
    return fail("failed");
  }
  if (input.role === "user" && conversation.data.title === "") {
    const title = normalizeYuraTitle(content) ?? "";
    // 제목 붙이기가 실패해도 글은 이미 저장됐다 — 다음 질문 때 다시 해 본다.
    const titled = await updateOwn(db, owner, input.conversationId, { title });
    if (!titled.ok && titled.error === "failed") logFailure("append:title", null);
  }
  return done(toMessage(data));
}

/**
 * 질문 + 답을 **한 번의 쓰기**로 붙인다(Y2) — 둘 다 들어가거나 둘 다 안 들어간다. 답을 끝까지 만든 뒤에만 부른다.
 * 대화가 없으면(첫 질문) 여기서 만들고, 글 저장이 실패하면 방금 만든 대화를 다시 지운다 — 빈 대화가 남지 않는다.
 * `aiRunId` 는 서버가 만든 사용 기록만 — 화면 입력을 넘기지 않는다.
 * `proposal`(확인 카드)이 있으면 질문 · 답 · 제안 · 앞 카드 닫기를 DB 함수 하나가 한 거래로 한다. 없으면 지금까지의 길 그대로다.
 */
export async function appendYuraTurn(
  db: YuraChatDb,
  owner: YuraOwner,
  input: { conversationId?: unknown; question: unknown; context?: unknown; answer: unknown; evidence?: unknown; aiRunId?: string | null; proposal?: YuraProposalDraft },
): Promise<YuraResult<{ conversationId: string; created: boolean; user: YuraMessage; assistant: YuraMessage; card?: YuraCardView; closedCardId?: string | null }>> {
  const question = normalizeYuraContent(input.question, "user");
  const answer = normalizeYuraContent(input.answer, "assistant");
  const context = normalizeYuraContext(input.context);
  const evidence = normalizeYuraEvidence(input.evidence);
  if (question === null || answer === null || context === undefined || evidence === undefined) return fail("invalid");
  if (input.aiRunId != null && !isUuid(input.aiRunId)) return fail("invalid");
  if (input.conversationId != null && !isUuid(input.conversationId)) return fail("invalid");
  const title = normalizeYuraTitle(question) ?? "";

  let conversationId: string;
  let created = false;
  let needsTitle = false;
  if (input.conversationId != null) {
    const found = await findOwnConversation(db, owner, input.conversationId);
    if (found.error) {
      logFailure("turn:find", found.error);
      return fail("failed");
    }
    if (!found.data) return fail("not_found");
    conversationId = found.data.id;
    needsTitle = found.data.title === "";
  } else {
    const made = await createYuraConversation(db, owner, { title });
    if (!made.ok) return made;
    conversationId = made.data.id;
    created = true;
  }

  // 회사 값은 줄마다 그대로 적는다 — 조직 조건 검사(lint)가 눈으로 볼 수 있게.
  const base = { conversation_id: conversationId, user_id: owner.userId };
  const withCard = input.proposal
    ? await db.service.rpc("yura_turn_with_proposal", {
        p_ai_run: input.aiRunId ?? null,
        p_answer: answer,
        p_context: context as Json,
        p_conversation: conversationId,
        p_evidence: evidence as Json,
        p_org: owner.organizationId,
        p_proposal: input.proposal,
        p_question: question,
        p_user: owner.userId,
      })
    : null;
  const turn = (withCard?.data ?? null) as YuraTurnWithProposal | null;
  const { data, error } = withCard
    ? { data: turn && [turn.user, turn.assistant], error: withCard.error }
    : await db.service
        .from("yura_messages")
        .insert([
          { ...base, organization_id: owner.organizationId, ai_run_id: null, content: question, context: context as Json, evidence: [] as Json, role: "user" },
          { ...base, organization_id: owner.organizationId, ai_run_id: input.aiRunId ?? null, content: answer, context: null, evidence: evidence as Json, role: "assistant" },
        ])
        .select(MESSAGE_COLUMNS);
  const user = data?.find((row) => row.role === "user");
  const assistant = data?.find((row) => row.role === "assistant");
  if (error || !user || !assistant) {
    logFailure("turn", error);
    if (created) {
      const removed = await deleteYuraConversation(db, owner, conversationId);
      if (!removed.ok) logFailure("turn:cleanup", null);
    }
    return fail("failed");
  }
  if (needsTitle) {
    // 제목 붙이기가 실패해도 글은 이미 저장됐다 — 다음 질문 때 다시 해 본다.
    const titled = await updateOwn(db, owner, conversationId, { title });
    if (!titled.ok && titled.error === "failed") logFailure("turn:title", null);
  }
  const card = turn ? { card: toYuraCardView(turn.proposal, new Date()), closedCardId: turn.closed_id } : {};
  return done({ assistant: toMessage(assistant), ...card, conversationId, created, user: toMessage(user) });
}

type ConversationPatch = Partial<Pick<Database["public"]["Tables"]["yura_conversations"]["Update"], "title" | "archived_at" | "favorited_at">>;

async function updateOwn(db: YuraChatDb, owner: YuraOwner, conversationId: string, patch: ConversationPatch): Promise<YuraResult<YuraConversation>> {
  const { data, error } = await db.service
    .from("yura_conversations")
    .update(patch)
    .eq("organization_id", owner.organizationId)
    .eq("user_id", owner.userId)
    .eq("id", conversationId)
    .select(CONVERSATION_COLUMNS);
  if (error || !data) {
    logFailure("update", error);
    return fail("failed");
  }
  return data.length === 0 ? fail("not_found") : done(toConversation(data[0]));
}

export async function renameYuraConversation(db: YuraChatDb, owner: YuraOwner, conversationId: unknown, title: unknown): Promise<YuraResult<YuraConversation>> {
  const next = normalizeYuraTitle(title);
  if (!isUuid(conversationId) || !next) return fail("invalid");
  return updateOwn(db, owner, conversationId, { title: next });
}

/** 보관 · 보관 풀기. 보관한 대화는 목록에서 빠지고 「보관함」에서 되돌린다. */
export async function setYuraConversationArchived(db: YuraChatDb, owner: YuraOwner, conversationId: unknown, archived: boolean, now = new Date()): Promise<YuraResult<YuraConversation>> {
  if (!isUuid(conversationId) || typeof archived !== "boolean") return fail("invalid");
  return updateOwn(db, owner, conversationId, { archived_at: archived ? now.toISOString() : null });
}

/** 즐겨찾기 · 풀기. 즐겨찾기한 대화는 목록 맨 위. */
export async function setYuraConversationFavorite(db: YuraChatDb, owner: YuraOwner, conversationId: unknown, favorite: boolean, now = new Date()): Promise<YuraResult<YuraConversation>> {
  if (!isUuid(conversationId) || typeof favorite !== "boolean") return fail("invalid");
  return updateOwn(db, owner, conversationId, { favorited_at: favorite ? now.toISOString() : null });
}

/** 대화 지우기 — 되돌릴 수 없다. 글 · 기억이 같이 지워진다(DB cascade). */
export async function deleteYuraConversation(db: YuraChatDb, owner: YuraOwner, conversationId: unknown): Promise<YuraResult<{ id: string }>> {
  if (!isUuid(conversationId)) return fail("invalid");
  const { data, error } = await db.service
    .from("yura_conversations")
    .delete()
    .eq("organization_id", owner.organizationId)
    .eq("user_id", owner.userId)
    .eq("id", conversationId)
    .select("id");
  if (error || !data) {
    logFailure("delete", error);
    return fail("failed");
  }
  return data.length === 0 ? fail("not_found") : done({ id: conversationId });
}

/** 내 대화 찾기 — 제목 · 글에서 글자 그대로(보관한 대화 포함). DB 함수가 부른 사람의 권한으로 돈다. */
export async function searchYuraConversations(db: YuraChatDb, owner: YuraOwner, query: unknown, options: { limit?: number } = {}): Promise<YuraResult<YuraSearchHit[]>> {
  const text = normalizeYuraQuery(query);
  if (text === null) return fail("invalid");
  const { data, error } = await db.read.rpc("yura_conversation_search", {
    p_limit: clampLimit(options.limit, YURA_CHAT_LIMITS.searchDefault, YURA_CHAT_LIMITS.listMax),
    p_organization_id: owner.organizationId,
    p_query: text,
  });
  if (error || !Array.isArray(data)) {
    logFailure("search", error);
    return fail("failed");
  }
  return done(
    data.map((row) => ({
      archivedAt: row.archived_at,
      // 검색 결과에는 만든 시각이 없다 — 목록과 같은 모양을 위해 마지막 글 시각을 쓴다.
      createdAt: row.last_message_at,
      favoritedAt: row.favorited_at,
      id: row.conversation_id,
      lastMessageAt: row.last_message_at,
      matchedMessageId: row.matched_message_id,
      snippet: row.snippet,
      title: row.title,
      titleHit: row.title_hit,
    })),
  );
}

/** 내 기억 목록(「기억 보기」) — 요약 글과 어느 대화에서 나왔는지. 임베딩은 읽지 않는다. */
export async function listYuraMemories(
  db: YuraChatDb,
  owner: YuraOwner,
  options: { limit?: number; offset?: number } = {},
): Promise<YuraResult<{ items: YuraMemory[]; hasMore: boolean }>> {
  const limit = clampLimit(options.limit, YURA_CHAT_LIMITS.listDefault, YURA_CHAT_LIMITS.listMax);
  const offset = normalizeOffset(options.offset);
  if (offset === null) return fail("invalid");
  const { data, error } = await db.read
    .from("yura_memories")
    .select("id, conversation_id, summary, created_at, updated_at")
    .eq("organization_id", owner.organizationId)
    .eq("user_id", owner.userId)
    .order("updated_at", { ascending: false })
    .order("id", { ascending: false })
    .range(offset, offset + limit);
  if (error || !data) {
    logFailure("memories", error);
    return fail("failed");
  }
  const page = data.slice(0, limit);
  const titles = new Map<string, string>();
  if (page.length > 0) {
    const conversations = await db.read
      .from("yura_conversations")
      .select("id, title")
      .eq("organization_id", owner.organizationId)
      .eq("user_id", owner.userId)
      .in("id", page.map((row) => row.conversation_id));
    if (conversations.error || !conversations.data) {
      logFailure("memories:titles", conversations.error);
      return fail("failed");
    }
    for (const row of conversations.data) titles.set(row.id, row.title);
  }
  return done({
    hasMore: data.length > limit,
    items: page.map((row) => ({
      conversationId: row.conversation_id,
      conversationTitle: titles.get(row.conversation_id) ?? "",
      createdAt: row.created_at,
      id: row.id,
      summary: row.summary,
      updatedAt: row.updated_at,
    })),
  });
}

/**
 * 기억 하나 지우기(「기억 지우기」). 대화와 글은 남는다.
 * DB 함수 하나가 기억을 지우고 대화에 「여기까지는 다시 요약하지 않음」 시각을 남긴다 — 둘 다 되거나 둘 다 안 된다.
 */
export async function deleteYuraMemory(db: YuraChatDb, owner: YuraOwner, memoryId: unknown): Promise<YuraResult<{ id: string }>> {
  if (!isUuid(memoryId)) return fail("invalid");
  const { data, error } = await db.service.rpc("yura_memory_forget", {
    p_memory_id: memoryId,
    p_organization_id: owner.organizationId,
    p_user_id: owner.userId,
  });
  if (error || typeof data !== "boolean") {
    logFailure("memory:delete", error);
    return fail("failed");
  }
  return data ? done({ id: memoryId }) : fail("not_found");
}

/**
 * 회사 설정 「유라 기억」. 기본 켜짐 — 설정 줄이 없는 회사(첫날)도 켜짐. 읽지 못하면 null(부르는 쪽은 꺼짐으로 다룬다).
 */
export async function readYuraMemoryEnabled(service: Client, organizationId: string): Promise<boolean | null> {
  const { data, error } = await service.from("ai_org_settings").select("yura_memory_enabled").eq("organization_id", organizationId).maybeSingle();
  if (error) {
    logFailure("memory-setting:read", error);
    return null;
  }
  return data ? data.yura_memory_enabled !== false : true;
}

/**
 * 회사 설정 「유라 기억」 켜기 · 끄기 — AI 설정을 바꿀 수 있는 사람만(`guest_messages.manage`, 설정 › AI 와 같은 문).
 * 끄면 새 기억을 만들지도, 답에 쓰지도 않는다. 이미 있는 기억은 **지우지 않는다**(이 칸만 바꾼다) — 다시 켜면 이어서 쓰고,
 * 꺼져 있는 동안에도 각자 「기억 보기」에서 보고 지울 수 있다. 활동 로그는 부르는 액션(`setYuraMemoryEnabledAction`)이 남긴다.
 */
export async function setYuraMemoryEnabled(
  service: Client,
  actor: { owner: YuraOwner; capabilities: readonly Capability[] },
  enabled: unknown,
): Promise<YuraResult<{ enabled: boolean }>> {
  if (!canManageYura(actor.capabilities)) return fail("forbidden");
  if (typeof enabled !== "boolean") return fail("invalid");
  const { error } = await service
    .from("ai_org_settings")
    .upsert({ organization_id: actor.owner.organizationId, yura_memory_enabled: enabled }, { onConflict: "organization_id" });
  if (error) {
    logFailure("memory-setting:write", error);
    return fail("failed");
  }
  return done({ enabled });
}

export type { YuraEvidenceRef, YuraMessageContext };
