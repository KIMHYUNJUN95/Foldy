"use server";

// 「유라에게 묻기」 Y4 — 대화 서랍 · 기억 화면이 부르는 서버 액션(/mobile · /admin 공용). 설계: docs/product/51b-yura-chat-design.md §11
//
// 화면(B)이 알아 둘 실제 모양
// - 모든 액션: { ok: true, data } | { ok: false, error }. error = "forbidden"(세션 없음 · 운영자 지원 보기 · 권한 없음) ·
//   "not_found"(없거나 내 것이 아님 — 둘을 가르지 않는다) · "invalid"(입력 모양) · "failed"(DB). redirect 하지 않는다.
//   "ai_off" 는 여기서 나오지 않는다 — 모델을 부르지 않는 액션이라 AI 가 꺼져 있어도 지난 대화는 읽고 정리할 수 있다
//   (질문 보내기는 /api/ai-yura/chat 이 막는다).
// - 주인(회사 · 사람)은 항상 서버 세션에서 온다. 입력에 organizationId · userId 를 넣어도 읽지 않는다.
// - listYuraConversationsAction 은 data.owner("사람id:회사id" — 서버 세션의 주인)를 같이 준다. 화면이 들고 있던 주인과 다르면
//   (다른 탭에서 계정 · 회사를 바꿈) 화면이 지난 사람 것을 버린다.
// - 목록 이어 읽기: 저장소는 offset 방식이라 cursor 는 「다음 시작 위치」를 적은 글자("50")다. 화면은 받은 nextCursor 를 그대로
//   돌려주기만 한다(null = 끝). 그사이 새 대화가 생기면 한 줄이 겹칠 수 있다 — id 로 걸러 붙인다.
//   limit 은 1 ~ 100 정수(기본 50), 찾기는 1 ~ 30(기본 30).
// - getYuraConversationAction: 글은 오래된 것 → 새것 순서, 최근 50개(최대 100). 더 옛 글은 before = 지금 가진 가장 작은 seq.
//   cards = 그 글들에 붙은 확인 카드(messageId 로 제자리에, 상태는 시계까지 본 지금 것). null = 카드만 읽지 못함. 누르기는 yura-actions.ts.
// - renameYuraConversationAction: 앞뒤 공백 · 줄바꿈을 다듬은 뒤 1 ~ 80자. 넘으면 자르지 않고 invalid.
// - deleteYuraConversationAction: 바로 지운다(글 · 기억 요약 포함, 되돌리기 없음 §6) — 확인 창은 화면이 띄운다.
// - 「유라 기억」은 회사 설정이다(기본 켜짐). 끄고 켜기는 guest_messages.manage 만 — 그 밖에는 forbidden.
//   꺼도 이미 만든 요약은 남는다(각자 지울 수 있다). 쓰지 않을 뿐이다.

import {
  YURA_CHAT_LIMITS,
  isUuid,
  normalizeYuraQuery,
  normalizeYuraTitle,
  type YuraConversation,
  type YuraMemory,
  type YuraMessage,
  type YuraResult,
  type YuraSearchHit,
  yuraChatOwnerKey,
} from "@/lib/ai-yura/chat/chat-model";
import type { YuraCardView } from "@/lib/ai-yura/actions/proposal-model";
import { getYuraChatAccess, type YuraChatAccess } from "@/lib/ai-yura/chat/chat-server";
import {
  deleteYuraConversation,
  deleteYuraMemory,
  getYuraConversation,
  listYuraConversations,
  listYuraMemories,
  readYuraMemoryEnabled,
  renameYuraConversation,
  searchYuraConversations,
  setYuraConversationArchived,
  setYuraConversationFavorite,
  setYuraMemoryEnabled,
} from "@/lib/ai-yura/chat/chat-store";
import { logActivityAfterResponse } from "@/lib/activity-log";
import { canManageYura } from "@/lib/ai-yura/yura-access";

export type YuraPage<T> = { items: T[]; nextCursor: string | null };

const FORBIDDEN = { error: "forbidden", ok: false } as const;
const INVALID = { error: "invalid", ok: false } as const;
const CURSOR = /^\d{1,6}$/;

/** 서버 액션 인자는 화면이 보낸 아무 값일 수 있다 — 객체가 아니면 빈 객체로 보고 칸마다 다시 확인한다. */
const fields = (input: unknown): Record<string, unknown> =>
  typeof input === "object" && input !== null && !Array.isArray(input) ? (input as Record<string, unknown>) : {};

/** undefined · null = 처음부터. 그 밖에는 0 ~ offsetMax 의 숫자 글자만. null = 틀림. */
function offsetOf(cursor: unknown): number | null {
  if (cursor === undefined || cursor === null) return 0;
  if (typeof cursor !== "string" || !CURSOR.test(cursor)) return null;
  const offset = Number(cursor);
  return offset <= YURA_CHAT_LIMITS.offsetMax ? offset : null;
}

/** undefined = 기본값. 그 밖에는 1 ~ max 의 정수만(넘는 값은 max 로). null = 틀림. */
function limitOf(raw: unknown, fallback: number, max: number): number | null {
  if (raw === undefined) return fallback;
  return typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 1 ? Math.min(raw, max) : null;
}

const page = <T,>(result: YuraResult<{ items: T[]; hasMore: boolean }>, offset: number): YuraResult<YuraPage<T>> =>
  result.ok
    ? { data: { items: result.data.items, nextCursor: result.data.hasMore ? String(offset + result.data.items.length) : null }, ok: true }
    : result;

/** 세션이 없으면 언제나 forbidden 이 먼저다(입력이 틀렸는지도 알려 주지 않는다). 그다음 입력 모양 — 틀리면 DB 를 읽지 않는다. */
async function withAccess<T>(valid: boolean, run: (access: YuraChatAccess) => Promise<YuraResult<T>>): Promise<YuraResult<T>> {
  const access = await getYuraChatAccess();
  if (!access) return FORBIDDEN;
  if (!valid) return INVALID;
  return run(access);
}

export async function listYuraConversationsAction(
  input?: { archived?: boolean; cursor?: string | null; limit?: number },
): Promise<YuraResult<YuraPage<YuraConversation> & { owner: string }>> {
  const { archived, cursor, limit } = fields(input);
  const offset = offsetOf(cursor);
  const size = limitOf(limit, YURA_CHAT_LIMITS.listDefault, YURA_CHAT_LIMITS.listMax);
  const valid = offset !== null && size !== null && (archived === undefined || typeof archived === "boolean");
  return withAccess(valid, async ({ db, owner }) => {
    const result = page(
      await listYuraConversations(db, owner, { archived: archived === true, limit: size ?? undefined, offset: offset ?? 0 }),
      offset ?? 0,
    );
    // 주인 표시 — 다른 탭에서 계정 · 회사를 바꾼 뒤에도 화면이 지난 사람 것을 들고 있으면 이 값으로 알아채 비운다(51b §12-1).
    return result.ok ? { data: { ...result.data, owner: yuraChatOwnerKey(owner.userId, owner.organizationId) }, ok: true } : result;
  });
}

export async function getYuraConversationAction(
  input: { id: string; before?: number; limit?: number },
): Promise<YuraResult<{ conversation: YuraConversation; messages: YuraMessage[]; hasMore: boolean; cards: YuraCardView[] | null }>> {
  const { before, id, limit } = fields(input);
  const size = limitOf(limit, YURA_CHAT_LIMITS.messagesDefault, YURA_CHAT_LIMITS.messagesMax);
  const validBefore = before === undefined || (typeof before === "number" && Number.isSafeInteger(before) && before >= 1);
  return withAccess(isUuid(id) && size !== null && validBefore, ({ db, owner }) =>
    getYuraConversation(db, owner, id as string, { before: before as number | undefined, limit: size ?? undefined }),
  );
}

export async function renameYuraConversationAction(input: { id: string; title: string }): Promise<YuraResult<YuraConversation>> {
  const { id, title } = fields(input);
  // 저장소는 80자에서 자른다 — 화면에서 온 긴 제목은 조용히 자르지 않고 돌려보낸다.
  const tidy = typeof title === "string" ? title.replace(/\s+/g, " ").trim() : "";
  const clean = Array.from(tidy).length <= YURA_CHAT_LIMITS.titleMax ? normalizeYuraTitle(title) : null;
  return withAccess(isUuid(id) && !!clean, ({ db, owner }) => renameYuraConversation(db, owner, id as string, clean as string));
}

export async function setYuraConversationArchivedAction(input: { id: string; archived: boolean }): Promise<YuraResult<YuraConversation>> {
  const { archived, id } = fields(input);
  return withAccess(isUuid(id) && typeof archived === "boolean", ({ db, owner }) =>
    setYuraConversationArchived(db, owner, id as string, archived as boolean),
  );
}

export async function setYuraConversationFavoriteAction(input: { id: string; favorite: boolean }): Promise<YuraResult<YuraConversation>> {
  const { favorite, id } = fields(input);
  return withAccess(isUuid(id) && typeof favorite === "boolean", ({ db, owner }) =>
    setYuraConversationFavorite(db, owner, id as string, favorite as boolean),
  );
}

/** 바로 지운다 — 글과 기억 요약도 같이 없어진다(§6). 확인은 화면이 먼저 받는다. */
export async function deleteYuraConversationAction(input: { id: string }): Promise<YuraResult<{ id: string }>> {
  const { id } = fields(input);
  return withAccess(isUuid(id), ({ db, owner }) => deleteYuraConversation(db, owner, id as string));
}

export async function searchYuraConversationsAction(input: { query: string; limit?: number }): Promise<YuraResult<{ items: YuraSearchHit[] }>> {
  const { limit, query } = fields(input);
  const clean = normalizeYuraQuery(query);
  const size = limitOf(limit, YURA_CHAT_LIMITS.searchDefault, YURA_CHAT_LIMITS.searchDefault);
  return withAccess(!!clean && size !== null, async ({ db, owner }) => {
    const result = await searchYuraConversations(db, owner, clean as string, { limit: size ?? undefined });
    return result.ok ? { data: { items: result.data }, ok: true } : result;
  });
}

/** 유라가 나에 대해 기억하는 것(대화마다 요약 한 줄) — 본인만 본다. */
export async function listYuraMemoriesAction(input?: { cursor?: string | null; limit?: number }): Promise<YuraResult<YuraPage<YuraMemory>>> {
  const { cursor, limit } = fields(input);
  const offset = offsetOf(cursor);
  const size = limitOf(limit, YURA_CHAT_LIMITS.listDefault, YURA_CHAT_LIMITS.listMax);
  return withAccess(offset !== null && size !== null, async ({ db, owner }) =>
    page(await listYuraMemories(db, owner, { limit: size ?? undefined, offset: offset ?? 0 }), offset ?? 0),
  );
}

export async function deleteYuraMemoryAction(input: { id: string }): Promise<YuraResult<{ id: string }>> {
  const { id } = fields(input);
  return withAccess(isUuid(id), ({ db, owner }) => deleteYuraMemory(db, owner, id as string));
}

/** 회사 설정 「유라 기억」. canManage = 이 사람이 끄고 켤 수 있는지(설정 › AI 를 바꾸는 권한과 같다). */
export async function getYuraMemoryEnabledAction(): Promise<YuraResult<{ enabled: boolean; canManage: boolean }>> {
  return withAccess(true, async ({ capabilities, db, owner }) => {
    const enabled = await readYuraMemoryEnabled(db.service, owner.organizationId);
    return enabled === null ? { error: "failed", ok: false } : { data: { canManage: canManageYura(capabilities), enabled }, ok: true };
  });
}

export async function setYuraMemoryEnabledAction(input: { enabled: boolean }): Promise<YuraResult<{ enabled: boolean }>> {
  const { enabled } = fields(input);
  return withAccess(typeof enabled === "boolean", async ({ actorName, capabilities, db, owner }) => {
    // 쓰기 전 값 — 이미 같은 값이면 로그를 남기지 않는다. 바꿀 수 없는 사람은 읽지도 않는다(아래에서 forbidden). 못 읽었으면(null) 바뀐 것으로 본다.
    const before = canManageYura(capabilities) ? await readYuraMemoryEnabled(db.service, owner.organizationId) : null;
    const result = await setYuraMemoryEnabled(db.service, { capabilities, owner }, enabled as boolean);
    // 실제로 바뀐 때만 남긴다 — 「AI 답장 멈춤 · 다시 켬」과 같은 기능 · 같은 대상(회사 AI 설정)으로. 기억 자체는 건드리지 않는다.
    if (result.ok && before !== result.data.enabled) {
      await logActivityAfterResponse({
        action: result.data.enabled ? "guest_ai.yura_memory_on" : "guest_ai.yura_memory_off",
        actorName,
        actorUserId: owner.userId,
        feature: "guest_messages",
        organizationId: owner.organizationId,
        targetId: owner.organizationId,
        targetType: "ai_org_settings",
      });
    }
    return result;
  });
}
