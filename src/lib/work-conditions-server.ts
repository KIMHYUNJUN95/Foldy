import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { buildWorkConditions, isTeamKind, type MemberWorkContext, type WorkConditions } from "@/lib/work-conditions";
import type { Database } from "@/types/database";

/**
 * 회사 근무 조건 읽기 — **회사당 한 번**(사람마다 읽지 않는다). 회사 기본 줄 + 지점별 줄 전부(17f §3-5).
 * 읽기 실패는 던진다 — 09:00 으로 조용히 내려가지 않는다(청소 배정의 다른 읽기 실패와 같이).
 */
export async function loadWorkConditions(supabase: SupabaseClient<Database>, organizationId: string): Promise<WorkConditions> {
  const result = await supabase.from("work_conditions").select("site_id, team_kind, first_start_time").eq("organization_id", organizationId);
  if (result.error) throw new Error(result.error.message);
  return buildWorkConditions(result.data ?? []);
}

/**
 * 사람들의 팀 종류(`memberships.team_id → teams.kind`) · 소속 지점(`memberships.home_site_id`) — 상태와 상관없이(나간 사람 ·
 * 목록 밖 사람도 같은 규칙). 멤버가 아니면 지도에 없다(부르는 쪽이 NO_MEMBER_CONTEXT). 읽기 실패는 던진다.
 */
export async function loadMemberWorkContexts(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  userIds: readonly string[],
): Promise<Map<string, MemberWorkContext>> {
  const out = new Map<string, MemberWorkContext>();
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return out;
  const memberships = await supabase.from("memberships").select("user_id, team_id, home_site_id").eq("organization_id", organizationId).in("user_id", ids);
  if (memberships.error) throw new Error(memberships.error.message);
  const teamIds = [...new Set((memberships.data ?? []).map((row) => row.team_id).filter((id): id is string => Boolean(id)))];
  const kindOf = new Map<string, string>();
  if (teamIds.length > 0) {
    const teams = await supabase.from("teams").select("id, kind").eq("organization_id", organizationId).in("id", teamIds);
    if (teams.error) throw new Error(teams.error.message);
    for (const team of teams.data ?? []) kindOf.set(team.id, team.kind);
  }
  for (const row of memberships.data ?? []) {
    const kind = row.team_id ? kindOf.get(row.team_id) : undefined;
    out.set(row.user_id, { homeSiteId: row.home_site_id ?? null, teamKind: isTeamKind(kind) ? kind : null });
  }
  return out;
}
