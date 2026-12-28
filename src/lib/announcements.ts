import type { SupabaseClient } from "@supabase/supabase-js";

import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { AppSession } from "@/lib/session";
import type { Database } from "@/types/database";
import { EMPTY_MEMBER_DESCRIPTOR, type MemberDescriptor } from "@/lib/member-descriptor";
import { loadMemberDescriptors } from "@/lib/member-descriptor-server";
import { bestEffortWrite } from "@/lib/db-write-guard";
import { selectPopupCandidates } from "@/lib/announcement-rules";
import {
  announcementAudience,
  announcementTargetFromRow,
  isAnnouncementTarget,
  type AnnouncementAudienceMember,
} from "@/lib/announcement-target";
import { loadAnnouncementAudienceMembers } from "@/lib/announcement-audience-server";
import { getAnnouncementDictionary } from "@/lib/announcement-i18n";
import {
  announcementTargetText,
  parseTeamSnapshot,
  targetTeamLabels,
  type TargetLabelCopy,
} from "@/lib/announcement-target-label";
import { getDictionary, resolveLocale } from "@/lib/i18n";
import { getOrgTeams } from "@/lib/teams";

/**
 * 대상(전체 · 단계 · 고용 형태 · 팀 — 0-J J4)으로 사용자에게 보이는 공지만 반환한다.
 * 운영자 따로 통과 없음(0-G G2) — 운영자도 그 회사 멤버십으로만 본다(DB 공지 읽기 정책 `is_announcement_target` 과 같음).
 * `memberByOrgId` = 조직별 이 사용자의 받는 사람 후보(활성 멤버십 · 그날 고용 형태 · 팀). 없으면 그 조직 공지는 안 보인다.
 */
export function filterAnnouncementsByTargetVisibility<
  T extends Pick<
    AnnouncementRow,
    "organization_id" | "target_scope" | "target_tiers" | "target_employment_types" | "target_team_ids"
  >,
>(
  announcements: T[],
  memberByOrgId: ReadonlyMap<string, AnnouncementAudienceMember>,
): T[] {
  return announcements.filter((a) =>
    isAnnouncementTarget(announcementTargetFromRow(a), memberByOrgId.get(a.organization_id) ?? null),
  );
}

type AnnouncementRow = Pick<
  Database["public"]["Tables"]["announcements"]["Row"],
  | "id"
  | "image_urls"
  | "organization_id"
  | "title"
  | "content"
  | "created_by_user_id"
  | "target_scope"
  | "target_tiers"
  | "target_employment_types"
  | "target_team_ids"
  | "target_team_snapshot"
  | "status"
  | "is_important"
  | "is_pinned"
  | "show_popup_on_app_open"
  | "popup_until"
  | "allow_comments"
  | "published_at"
  | "archived_at"
  | "created_at"
  | "updated_at"
>;

type ProfileRow = Pick<
  Database["public"]["Tables"]["profiles"]["Row"],
  "id" | "name"
>;
type AnnouncementCommentRow = Pick<
  Database["public"]["Tables"]["announcement_comments"]["Row"],
  | "announcement_id"
  | "content"
  | "created_at"
  | "deleted_at"
  | "id"
  | "organization_id"
  | "updated_at"
  | "user_id"
>;
type AnnouncementReadRow = Pick<
  Database["public"]["Tables"]["announcement_reads"]["Row"],
  "read_at" | "user_id"
>;
type PopupDismissalRow = Pick<
  Database["public"]["Tables"]["announcement_popup_dismissals"]["Row"],
  "announcement_id" | "hide_until"
>;

export type AnnouncementReaderItem = AnnouncementRow & {
  author_name: string;
  comment_count: number;
  organization_name: string;
};

export type AnnouncementReadSummary = {
  readCount: number;
  readers: AnnouncementReadUser[];
  unreadCount: number;
  unreadUsers: AnnouncementReadUser[];
};

export type AnnouncementReadUser = {
  id: string;
  name: string;
  readAt: string | null;
  /** 「단계 · 팀」 표시용(17g §7-1). */
  member: MemberDescriptor;
};

const announcementSelect =
  "id, organization_id, title, content, created_by_user_id, target_scope, target_tiers, target_employment_types, target_team_ids, target_team_snapshot, status, is_important, is_pinned, show_popup_on_app_open, popup_until, allow_comments, image_urls, published_at, archived_at, created_at, updated_at";

/** 대상 글자에 쓰는 문구(공지 사전 + 기본 팀 이름) — 목록 · 상세 · 모바일이 같은 묶음. */
export function announcementTargetLabelCopy(locale: string | null | undefined): TargetLabelCopy {
  const resolved = resolveLocale(locale);
  const dictionary = getDictionary(resolved);
  const white = getAnnouncementDictionary(resolved).white;
  const users = dictionary.admin.users.console;
  return { ...white, teamFieldOption: users.teamFieldOption, teamOfficeOption: users.teamOfficeOption };
}

/**
 * 공지마다 대상 글자(J5 ⑥) — 보는 사람 언어. 팀은 이 회사의 지금 팀 이름, 지워진 팀은 스냅숏 이름 + 「(삭제됨)」.
 * 팀 목록은 한 번만 읽는다(서비스 키 — 이름 · 종류만, 회사 범위). 모바일 목록 · 상세가 쓴다.
 */
export async function getAnnouncementTargetTexts(
  session: AppSession,
  rows: readonly Pick<
    AnnouncementRow,
    "id" | "target_scope" | "target_tiers" | "target_employment_types" | "target_team_ids" | "target_team_snapshot"
  >[],
): Promise<Map<string, string>> {
  const copy = announcementTargetLabelCopy(session.user.preferredLanguage);
  const needsTeams = rows.some((row) => row.target_scope !== "everyone" && (row.target_team_ids ?? []).length > 0);
  const orgId = session.organization?.id ?? null;
  const orgTeams = needsTeams && orgId ? await getOrgTeams(orgId) : [];
  const liveTeams = new Map(orgTeams.map((team) => [team.id, team]));
  const out = new Map<string, string>();
  for (const row of rows) {
    const target = announcementTargetFromRow(row);
    const teams = targetTeamLabels(target.teamIds, parseTeamSnapshot(row.target_team_snapshot), liveTeams, copy);
    out.set(row.id, announcementTargetText(target, teams, copy));
  }
  return out;
}

async function getAuthorNames(authorIds: string[]) {
  if (authorIds.length === 0) {
    return new Map<string, string>();
  }

  const service = getSupabaseServiceClient();
  const { data } = await service
    .from("profiles")
    .select("id, name")
    .in("id", authorIds);
  const profiles = (data ?? []) as ProfileRow[];

  return new Map(profiles.map((profile) => [profile.id, profile.name]));
}

async function getAnnouncementCommentCounts(announcementIds: string[], organizationId: string) {
  if (announcementIds.length === 0) {
    return new Map<string, number>();
  }

  const service = getSupabaseServiceClient();
  const { data } = await service
    .from("announcement_comments")
    .select("announcement_id")
    .eq("organization_id", organizationId)
    .in("announcement_id", announcementIds)
    .is("deleted_at", null);
  const rows = (data ?? []) as Pick<AnnouncementCommentRow, "announcement_id">[];
  const counts = new Map<string, number>();

  for (const row of rows) {
    counts.set(row.announcement_id, (counts.get(row.announcement_id) ?? 0) + 1);
  }

  return counts;
}

function withAnnouncementMeta(
  announcements: AnnouncementRow[],
  authorNames: Map<string, string>,
  commentCounts: Map<string, number>,
  organizationName: string,
) {
  return announcements.map((announcement) => ({
    ...announcement,
    author_name: authorNames.get(announcement.created_by_user_id) ?? "",
    comment_count: commentCounts.get(announcement.id) ?? 0,
    organization_name: organizationName,
  }));
}

export async function getVisibleAnnouncements(session: AppSession) {
  if (!session.organization.id) {
    return [] as AnnouncementReaderItem[];
  }

  const supabase = await getSupabaseServerClient();
  const { data } = await supabase
    .from("announcements")
    .select(announcementSelect)
    .eq("organization_id", session.organization.id)
    .eq("status", "published")
    .order("is_pinned", { ascending: false })
    .order("published_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false });
  const announcements = (data ?? []) as AnnouncementRow[];
  const [authorNames, commentCounts] = await Promise.all([
    getAuthorNames([...new Set(announcements.map((announcement) => announcement.created_by_user_id))]),
    getAnnouncementCommentCounts(announcements.map((announcement) => announcement.id), session.organization.id),
  ]);

  return withAnnouncementMeta(
    announcements,
    authorNames,
    commentCounts,
    session.organization.name,
  );
}

/**
 * 홈 공지 읽기의 선택 값. `db` — 사용자 권한(RLS) 클라이언트(쿠키가 없는 앱 API 가 넘긴다, 없으면 쿠키 클라이언트).
 * `onReadError` — 읽기가 실패했을 때 부른다. 돌려주는 값은 그대로라 웹 홈은 지금처럼 조용히 숨긴다.
 * `now` — 팝업이 끝났는지 볼 시각(없으면 지금).
 */
type HomeAnnouncementReadOptions = { db?: SupabaseClient<Database>; onReadError?: () => void; now?: Date };

export async function getHomeImportantAnnouncement(session: AppSession, options: HomeAnnouncementReadOptions = {}) {
  if (!session.organization.id) {
    return null;
  }

  const supabase = options.db ?? (await getSupabaseServerClient());
  const { data, error } = await supabase
    .from("announcements")
    .select("id, title, content")
    .eq("organization_id", session.organization.id)
    .eq("status", "published")
    .eq("is_important", true)
    .order("published_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) options.onReadError?.();

  return (
    (data as Pick<AnnouncementRow, "id" | "title" | "content"> | null) ?? null
  );
}

/**
 * 앱을 켰을 때(홈) 띄울 팝업 공지(2026-11-12) — 게시 중 · 나를 대상으로 하는(읽기 정책) 팝업 공지 중
 * 끝나지 않았고 · 읽지 않았고 · 7일 숨기지 않은 것. 목록 화면과 같은 규칙(selectPopupCandidates).
 * 실패하면 빈 목록 — 홈을 막지 않는다.
 */
export async function getHomePopupAnnouncements(session: AppSession, options: HomeAnnouncementReadOptions = {}) {
  if (!session.organization.id) return [];
  try {
    const supabase = options.db ?? (await getSupabaseServerClient());
    const { data, error } = await supabase
      .from("announcements")
      .select("id, organization_id, title, content, image_urls, is_important, published_at, show_popup_on_app_open, popup_until")
      .eq("organization_id", session.organization.id)
      .eq("status", "published")
      .eq("show_popup_on_app_open", true)
      .order("is_pinned", { ascending: false })
      .order("published_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false });
    if (error) options.onReadError?.();
    const rows = (data ?? []) as Pick<
      AnnouncementRow,
      | "id"
      | "organization_id"
      | "title"
      | "content"
      | "image_urls"
      | "is_important"
      | "published_at"
      | "show_popup_on_app_open"
      | "popup_until"
    >[];
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const [dismissedIds, readIds] = await Promise.all([
      getPopupDismissals(session.user.id, ids, session.organization.id, options.onReadError),
      getReadAnnouncementIds(session.user.id, ids, session.organization.id, options.onReadError),
    ]);
    return selectPopupCandidates(rows, { dismissedIds, readIds, now: options.now ?? new Date() }).map((row) => ({
      content: row.content,
      id: row.id,
      imageUrls: row.image_urls,
      isImportant: row.is_important,
      organizationId: row.organization_id,
      publishedAt: row.published_at,
      title: row.title,
    }));
  } catch {
    options.onReadError?.();
    return [];
  }
}

export async function getVisibleAnnouncementById(
  session: AppSession,
  id: string,
) {
  if (!session.organization.id) {
    return null;
  }

  const supabase = await getSupabaseServerClient();
  const { data } = await supabase
    .from("announcements")
    .select(announcementSelect)
    .eq("organization_id", session.organization.id)
    .eq("status", "published")
    .eq("id", id)
    .maybeSingle();
  const announcement = data as AnnouncementRow | null;

  if (!announcement) {
    return null;
  }

  const [authorNames, commentCounts] = await Promise.all([
    getAuthorNames([announcement.created_by_user_id]),
    getAnnouncementCommentCounts([announcement.id], session.organization.id),
  ]);
  const [readerAnnouncement] = withAnnouncementMeta(
    [announcement],
    authorNames,
    commentCounts,
    session.organization.name,
  );

  return readerAnnouncement;
}

export async function getAnnouncementReadAt(
  announcementId: string,
  userId: string,
  organizationId: string,
) {
  // 0-F: 호출부가 세션 조직을 직접 넘긴다(현재 세션을 다시 찾지 않음).
  const orgId = organizationId;
  if (!orgId) return null;
  const service = getSupabaseServiceClient();
  const { data } = await service
    .from("announcement_reads")
    .select("read_at")
    .eq("organization_id", orgId)
    .eq("announcement_id", announcementId)
    .eq("user_id", userId)
    .maybeSingle();
  const read = data as Pick<AnnouncementReadRow, "read_at"> | null;

  return read?.read_at ?? null;
}

/** 이 사람이 이미 읽은 공지 id — 모바일 목록의 안 읽음 점(2026-10-15 화이트 리디자인). 본인 기록만 읽는다. */
export async function getReadAnnouncementIds(
  userId: string,
  announcementIds: string[],
  organizationId: string,
  onReadError?: () => void,
): Promise<Set<string>> {
  if (announcementIds.length === 0) return new Set();
  const orgId = organizationId;
  if (!orgId) return new Set();
  const service = getSupabaseServiceClient();
  const { data, error } = await service
    .from("announcement_reads")
    .select("announcement_id")
    .eq("organization_id", orgId)
    .eq("user_id", userId)
    .in("announcement_id", announcementIds);
  if (error) onReadError?.();
  return new Set(((data ?? []) as { announcement_id: string }[]).map((row) => row.announcement_id));
}

export async function ensureAnnouncementRead(
  announcement: Pick<AnnouncementRow, "id" | "organization_id">,
  userId: string,
) {
  const existingReadAt = await getAnnouncementReadAt(announcement.id, userId, announcement.organization_id);

  if (existingReadAt) {
    return existingReadAt;
  }

  const service = getSupabaseServiceClient();
  const readAt = new Date().toISOString();

  await bestEffortWrite(
    "announcement_reads: upsert",
    service.from("announcement_reads").upsert(
      {
        announcement_id: announcement.id,
        organization_id: announcement.organization_id,
        read_at: readAt,
        user_id: userId,
      },
      {
        ignoreDuplicates: true,
        onConflict: "announcement_id,user_id",
      },
    )
  );

  return (await getAnnouncementReadAt(announcement.id, userId, announcement.organization_id)) ?? readAt;
}

export async function getAnnouncementReadSummary(
  announcement: AnnouncementRow,
): Promise<AnnouncementReadSummary> {
  const service = getSupabaseServiceClient();
  // 대상 판정 — 0-J J4: 단계 · 고용 형태 · 팀(공지 읽기 RLS `is_announcement_target` 과 같은 규칙). 쓴 사람은 「안 읽음」 목록 ·
  // 읽음 분모에서 빠진다(2026-11-20, countsTowardRead — announcementAudience 가 같은 판정).
  const members = await loadAnnouncementAudienceMembers(service, announcement.organization_id);
  const memberships = announcementAudience(
    announcementTargetFromRow(announcement),
    members,
    announcement.created_by_user_id,
  );
  const userIds = memberships.map((membership) => membership.userId);

  if (userIds.length === 0) {
    return {
      readCount: 0,
      readers: [],
      unreadCount: 0,
      unreadUsers: [],
    };
  }

  const [{ data: profileData }, { data: readData }, descriptors] = await Promise.all([
    service.from("profiles").select("id, name").in("id", userIds),
    service
      .from("announcement_reads")
      .select("user_id, read_at")
      .eq("organization_id", announcement.organization_id)
      .eq("announcement_id", announcement.id)
      .in("user_id", userIds),
    loadMemberDescriptors(service, announcement.organization_id, userIds),
  ]);
  const profiles = (profileData ?? []) as ProfileRow[];
  const reads = (readData ?? []) as AnnouncementReadRow[];
  const names = new Map(profiles.map((profile) => [profile.id, profile.name]));
  const readUserIds = new Set(reads.map((read) => read.user_id));
  const readByUserId = new Map(reads.map((read) => [read.user_id, read.read_at]));
  const readers = userIds
    .filter((userId) => readUserIds.has(userId))
    .map((userId) => ({
      id: userId,
      name: names.get(userId) ?? "",
      readAt: readByUserId.get(userId) ?? null,
      member: descriptors.get(userId) ?? EMPTY_MEMBER_DESCRIPTOR,
    }))
    .filter((user) => user.name);
  const unreadUsers = userIds
    .filter((userId) => !readUserIds.has(userId))
    .map((userId) => ({
      id: userId,
      name: names.get(userId) ?? "",
      readAt: null,
      member: descriptors.get(userId) ?? EMPTY_MEMBER_DESCRIPTOR,
    }))
    .filter((user) => user.name);

  return {
    readCount: readers.length,
    readers,
    unreadCount: unreadUsers.length,
    unreadUsers,
  };
}

export async function getPopupDismissals(
  userId: string,
  announcementIds: string[],
  organizationId: string,
  onReadError?: () => void,
): Promise<Set<string>> {
  if (announcementIds.length === 0) return new Set();
  const orgId = organizationId;
  if (!orgId) return new Set();

  const service = getSupabaseServiceClient();
  const now = new Date().toISOString();
  const { data, error } = await service
    .from("announcement_popup_dismissals")
    .select("announcement_id, hide_until")
    .eq("organization_id", orgId)
    .eq("user_id", userId)
    .in("announcement_id", announcementIds)
    .gt("hide_until", now);
  if (error) onReadError?.();
  const rows = (data ?? []) as PopupDismissalRow[];

  return new Set(rows.map((row) => row.announcement_id));
}
