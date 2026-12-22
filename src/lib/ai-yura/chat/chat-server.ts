// 「유라에게 묻기」 — 세션에서 대화 주인과 DB 클라이언트를 만든다. 서버 액션 · 라우트는 여기로만 들어온다.
// 설계: docs/product/51b-yura-chat-design.md

import "server-only";

import type { Capability } from "@/config/capabilities";
import { yuraOwnerFromSession, type YuraOwner } from "@/lib/ai-yura/chat/chat-model";
import type { YuraChatDb } from "@/lib/ai-yura/chat/chat-store";
import { getCurrentAppSession } from "@/lib/session";
import { getSessionSupabaseClient } from "@/lib/supabase/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

export type YuraChatAccess = { owner: YuraOwner; capabilities: readonly Capability[]; db: YuraChatDb };

/**
 * 지금 로그인한 사람의 유라 채팅 접근. null = forbidden(세션 없음 · 운영자 지원 보기) — 부르는 쪽은 `forbidden` 결과를 돌려준다
 * (redirect 하지 않는다).
 *
 *   const access = await getYuraChatAccess();
 *   if (!access) return { ok: false, error: "forbidden" };
 *   return listYuraConversations(access.db, access.owner);
 */
export async function getYuraChatAccess(): Promise<YuraChatAccess | null> {
  const session = await getCurrentAppSession().catch(() => null);
  const owner = yuraOwnerFromSession(session);
  if (!session || !owner) return null;
  return {
    capabilities: session.capabilities,
    db: { read: await getSessionSupabaseClient(session), service: getSupabaseServiceClient() },
    owner,
  };
}
