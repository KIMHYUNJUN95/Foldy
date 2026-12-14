import "server-only";

import { getSupabaseServerClient } from "@/lib/supabase/server";

/**
 * 운영자 관리(`/ops/operators`) 읽기 — 사용자 클라이언트로 RPC 를 불러 DB 가 is_platform_admin() 을 본다(service role 없음).
 * 읽기 실패면 `null` — 화면은 빈 목록을 지어내지 않고 운영 콘솔로 돌려보낸다.
 */

export type OpsOperatorRow = {
  userId: string;
  name: string | null;
  email: string | null;
  addedAt: string;
  isSelf: boolean;
};

export type OpsOperatorEvent = {
  id: number;
  action: "add" | "remove";
  targetName: string | null;
  targetEmail: string | null;
  actorName: string | null;
  createdAt: string;
};

export const OPS_OPERATOR_EVENTS_LIMIT = 50;

export async function loadOpsOperators(): Promise<{ operators: OpsOperatorRow[]; events: OpsOperatorEvent[] } | null> {
  const supabase = await getSupabaseServerClient();
  const [list, log] = await Promise.all([
    supabase.rpc("ops_list_operators"),
    supabase.rpc("ops_list_operator_events", { p_limit: OPS_OPERATOR_EVENTS_LIMIT }),
  ]);
  if (list.error || !list.data) return null;
  return {
    operators: list.data.map((row) => ({
      userId: row.user_id,
      name: row.name,
      email: row.email,
      addedAt: row.added_at,
      isSelf: row.is_self,
    })),
    // 기록은 덤 — 못 읽으면 빈 기록으로(목록 · 추가 · 해제는 그대로 쓸 수 있게).
    events: (log.error || !log.data ? [] : log.data)
      .filter((row) => row.action === "add" || row.action === "remove")
      .map((row) => ({
        id: row.id,
        action: row.action as "add" | "remove",
        targetName: row.target_name,
        targetEmail: row.target_email,
        actorName: row.actor_name,
        createdAt: row.created_at,
      })),
  };
}
