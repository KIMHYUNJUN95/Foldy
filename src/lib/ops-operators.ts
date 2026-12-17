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

/** 기록 종류 — 운영자 추가 · 해제 · 회사 삭제(202701150101). 모르는 종류는 화면에 그리지 않는다. */
const EVENT_ACTIONS = ["add", "remove", "organization_delete"] as const;

export type OpsOperatorEvent = {
  id: number;
  action: (typeof EVENT_ACTIONS)[number];
  targetName: string | null;
  targetEmail: string | null;
  actorName: string | null;
  /** 지운 회사의 그때 이름(회사 삭제 줄에만). */
  organizationName: string | null;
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
      .filter((row) => (EVENT_ACTIONS as readonly string[]).includes(row.action))
      .map((row) => ({
        id: row.id,
        action: row.action as OpsOperatorEvent["action"],
        targetName: row.target_name,
        targetEmail: row.target_email,
        actorName: row.actor_name,
        organizationName: row.organization_name ?? null,
        createdAt: row.created_at,
      })),
  };
}
