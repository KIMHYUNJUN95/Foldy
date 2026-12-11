import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import type { OrgTier } from "@/config/capabilities";
import type { OrganizationRole } from "@/config/roles";
import type { AnnouncementAudienceMember } from "@/lib/announcement-target";
import { loadEmploymentHistoryByUser } from "@/lib/employment-type-server";
import { resolveEmploymentType } from "@/lib/employment-type";
import { zonedToday } from "@/lib/zoned-date";

/**
 * 공지 받는 사람 후보 읽기 — 0-J J4. 회사의 활성 멤버(단계 · 팀) + 고용 형태 이력(회사당 한 번) + 회사 시간대의 오늘(`zonedToday`)로
 * `AnnouncementAudienceMember` 를 만든다. 판정은 순수 함수(`isAnnouncementTarget` · `announcementAudience`)가 한다 —
 * DB 쪽 `public.is_announcement_target` 과 같은 규칙(그날 = `organizations.timezone` 의 오늘).
 * service-role 클라이언트를 받는다(고용 형태 이력은 급여 권한자만 읽는 표라, 회사로 걸러 서버가 판정한다). 읽기 실패는 던진다.
 */

type Client = SupabaseClient<Database>;

export type AnnouncementAudienceMemberWithRole = AnnouncementAudienceMember & { role: OrganizationRole };

export class AnnouncementAudienceReadError extends Error {
  constructor(cause?: unknown) {
    super("announcement audience read failed");
    this.name = "AnnouncementAudienceReadError";
    this.cause = cause;
  }
}

async function organizationToday(client: Client, organizationId: string, now: Date): Promise<string> {
  const { data, error } = await client.from("organizations").select("timezone").eq("id", organizationId).maybeSingle();
  const timezone = (data as { timezone: string | null } | null)?.timezone;
  // 기본 시간대로 떨어지지 않는다(0-E 원칙 1) — DB 판정도 `organizations.timezone` 을 그대로 쓴다.
  if (error || !timezone) throw new AnnouncementAudienceReadError(error ?? "organization_timezone_missing");
  try {
    return zonedToday(timezone, now);
  } catch (cause) {
    throw new AnnouncementAudienceReadError(cause);
  }
}

type MembershipAudienceRow = { user_id: string; role: string; tier: string; team_id: string | null };

/** 한 번에 읽는 행 수 · `.in` 에 넣는 사람 수 — 1,000행 넘는 회사도 끝까지 읽는다(0-J J4 리뷰 L6). */
const PAGE_SIZE = 1000;
const ID_CHUNK = 200;

async function loadActiveMemberships(
  client: Client,
  organizationId: string,
  userIds: readonly string[] | undefined,
): Promise<MembershipAudienceRow[]> {
  const chunks: (readonly string[] | null)[] = [];
  if (userIds) {
    const ids = [...new Set(userIds)];
    for (let i = 0; i < ids.length; i += ID_CHUNK) chunks.push(ids.slice(i, i + ID_CHUNK));
  } else {
    chunks.push(null);
  }
  const out: MembershipAudienceRow[] = [];
  for (const ids of chunks) {
    for (let from = 0; ; from += PAGE_SIZE) {
      let query = client
        .from("memberships")
        .select("user_id, role, tier, team_id")
        .eq("organization_id", organizationId)
        .eq("status", "active");
      if (ids) query = query.in("user_id", [...ids]);
      const { data, error } = await query.order("user_id", { ascending: true }).range(from, from + PAGE_SIZE - 1);
      if (error) throw new AnnouncementAudienceReadError(error);
      const rows = (data ?? []) as MembershipAudienceRow[];
      out.push(...rows);
      if (rows.length < PAGE_SIZE) break;
    }
  }
  return out;
}

/**
 * 회사의 활성 멤버 전부(또는 `userIds` 만)를 받는 사람 후보로. 멤버가 아니면 목록에 없다 — 대상 아님.
 */
export async function loadAnnouncementAudienceMembers(
  client: Client,
  organizationId: string,
  options: { userIds?: readonly string[]; now?: Date } = {},
): Promise<AnnouncementAudienceMemberWithRole[]> {
  if (options.userIds && options.userIds.length === 0) return [];
  const [rows, today] = await Promise.all([
    loadActiveMemberships(client, organizationId, options.userIds),
    organizationToday(client, organizationId, options.now ?? new Date()),
  ]);
  if (rows.length === 0) return [];
  let history;
  try {
    // 사람이 많으면 `.in` 대신 회사 전체 이력을 읽는다(주소 길이 — 이력 읽기는 1,000행씩 끝까지).
    const byIds = options.userIds && rows.length <= ID_CHUNK ? rows.map((row) => row.user_id) : undefined;
    history = await loadEmploymentHistoryByUser(client, organizationId, byIds);
  } catch (cause) {
    throw new AnnouncementAudienceReadError(cause);
  }
  return rows.map((row) => ({
    userId: row.user_id,
    role: row.role as OrganizationRole,
    tier: row.tier as OrgTier,
    teamId: row.team_id,
    employmentType: resolveEmploymentType(history.get(row.user_id) ?? [], row.role, today),
  }));
}
