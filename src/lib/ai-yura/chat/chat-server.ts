// 「유라에게 묻기」 — 세션에서 대화 주인과 DB 클라이언트를 만든다. 서버 액션 · 라우트는 여기로만 들어온다.
// 설계: docs/product/51b-yura-chat-design.md

import "server-only";

import type { Capability } from "@/config/capabilities";
import { yuraOwnerFromSession, type YuraOwner } from "@/lib/ai-yura/chat/chat-model";
import type { YuraChatDb } from "@/lib/ai-yura/chat/chat-store";
import { getCurrentAppSession, type AppSession } from "@/lib/session";
import { getSessionSupabaseClient } from "@/lib/supabase/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

export type YuraChatAccess = {
  owner: YuraOwner;
  /** 활동 로그에 적을 이름(세션의 사용자 이름) — 권한 판정에는 쓰지 않는다. */
  actorName: string | null;
  capabilities: readonly Capability[];
  db: YuraChatDb;
};

/**
 * 지금 로그인한 사람의 유라 채팅 접근. null = forbidden(세션 없음 · 운영자 지원 보기) — 부르는 쪽은 `forbidden` 결과를 돌려준다
 * (redirect 하지 않는다).
 *
 *   const access = await getYuraChatAccess();
 *   if (!access) return { ok: false, error: "forbidden" };
 *   return listYuraConversations(access.db, access.owner);
 */
export async function getYuraChatAccess(): Promise<YuraChatAccess | null> {
  const resolved = await resolveYuraChatAccess();
  return resolved.status === "ok" ? resolved.access : null;
}

/**
 * 라우트용 — 「로그인 안 함」(401)과 「들어올 수 없음」(403 — 운영자 지원 보기 · 회사 없음)을 가르고, 읽기 도구가 권한을 볼 세션도 같이 준다.
 * 세션은 서버 안에서만 쓴다(권한 판정 · 이미 있는 서버 함수 호출) — 응답에 싣지 않는다.
 */
export async function resolveYuraChatAccess(): Promise<
  { status: "unauthenticated" } | { status: "forbidden" } | { status: "ok"; access: YuraChatAccess; session: AppSession }
> {
  const session = await getCurrentAppSession().catch(() => null);
  if (!session) return { status: "unauthenticated" };
  const owner = yuraOwnerFromSession(session);
  if (!owner) return { status: "forbidden" };
  return {
    access: {
      actorName: session.user.name ?? null,
      capabilities: session.capabilities,
      db: { read: await getSessionSupabaseClient(session), service: getSupabaseServiceClient() },
      owner,
    },
    session,
    status: "ok",
  };
}
