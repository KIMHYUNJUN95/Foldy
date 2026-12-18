import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { ORG_TIERS, type OrgTier } from "@/config/capabilities";
import { resolveEmploymentType } from "@/lib/employment-type";
import { loadEmploymentHistoryByUser } from "@/lib/employment-type-server";
import type { MemberDescriptor } from "@/lib/member-descriptor";
import { readActiveOperatorIds } from "@/lib/platform-operator-flags";
import { isTeamKind } from "@/lib/work-conditions";
import type { Database } from "@/types/database";

type Client = SupabaseClient<Database>;

function asTier(value: unknown): OrgTier | null {
  return (ORG_TIERS as readonly unknown[]).includes(value) ? (value as OrgTier) : null;
}

/**
 * 사람들의 단계 · 팀 종류 · (선택) 그날 고용 형태 · 개발자 표시를 한 번에 읽는다. 회사로 거른다(service-role).
 * `employmentOn`(도쿄 운영일)을 주면 고용 이력을 읽는다 — 이력이 없으면 월급. 멤버십이 없는 사람은 결과에 없다.
 * 표시 전용이라 읽기 실패는 던지지 않고 그 부분을 비운다(멤버십 실패 → 빈 결과, 팀 · 이력 실패 → 그 칸 null). 권한 판정에 쓰지 않는다.
 */
export async function loadMemberDescriptors(
  service: Client,
  organizationId: string,
  userIds: readonly string[],
  options: { employmentOn?: string } = {},
): Promise<Map<string, MemberDescriptor>> {
  const out = new Map<string, MemberDescriptor>();
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length === 0) return out;

  const [membershipsRes, operatorIds, history] = await Promise.all([
    service.from("memberships").select("user_id, tier, team_id").eq("organization_id", organizationId).in("user_id", ids),
    readActiveOperatorIds(service, ids),
    options.employmentOn ? loadEmploymentHistoryByUser(service, organizationId, ids).catch(() => null) : Promise.resolve(null),
  ]);
  if (membershipsRes.error) return out;
  const memberships = membershipsRes.data ?? [];

  const teamIds = [...new Set(memberships.map((row) => row.team_id).filter((id): id is string => Boolean(id)))];
  const kindOf = new Map<string, string>();
  if (teamIds.length > 0) {
    const teams = await service.from("teams").select("id, kind").eq("organization_id", organizationId).in("id", teamIds);
    for (const team of teams.data ?? []) kindOf.set(team.id, team.kind);
  }

  for (const row of memberships) {
    const kind = row.team_id ? kindOf.get(row.team_id) : undefined;
    out.set(row.user_id, {
      tier: asTier(row.tier),
      teamKind: isTeamKind(kind) ? kind : null,
      employmentType:
        history && options.employmentOn ? resolveEmploymentType(history.get(row.user_id) ?? [], options.employmentOn) : null,
      isDeveloper: operatorIds.has(row.user_id),
    });
  }
  return out;
}
