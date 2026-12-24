"use server";

import { redirect } from "next/navigation";
import { logActivityAfterResponse } from "@/lib/activity-log";
import type { ActivityChange } from "@/lib/activity-log-model";
import { memberCapabilities } from "@/lib/capabilities-server";
import { getPublicSupabaseEnv } from "@/lib/env";
import { getAnnouncementReadSummary } from "@/lib/announcements";
import type { MemberDescriptor } from "@/lib/member-descriptor";
import { nextPublishedAtOnEdit } from "@/lib/announcement-rules";
import {
  announcementTargetColumns,
  announcementTargetFromInput,
  announcementTargetFromRow,
  announcementTargetsEqual,
  announcementTeamsAllowed,
  announcementTeamsKept,
  type AnnouncementTarget,
} from "@/lib/announcement-target";
import {
  createImportantAnnouncementNotifications,
  deleteAnnouncementNotifications,
} from "@/lib/notifications/create";
import {
  deleteAnnouncementPublishedNotifications,
  sendAnnouncementPublished,
  shouldNotifyAnnouncementPublished,
} from "@/lib/notifications/sources/activity-feed";
import { sessionOrganizationId } from "@/lib/org-scope/organization-id";
import { getCurrentAppSession } from "@/lib/session";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Database } from "@/types/database";

type AnnouncementRow = Database["public"]["Tables"]["announcements"]["Row"];

const announcementImageBucket = "announcement-images";
const maxAnnouncementImages = 5;
// 서버 글자 수 상한(2026-10-26) — 클라이언트 입력 제한만 믿지 않는다.
const maxAnnouncementTitleLength = 200;
const maxAnnouncementContentLength = 10000;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUUID(v: string): boolean {
  return UUID_RE.test(v);
}

const SAFE_FILENAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]*[A-Za-z0-9]$/;

// announcement-images 버킷의 Storage 객체 경로를 파싱하고 검증한다.
// 유효하면 세 경로 조각을, 아니면 null 을 돌려준다.
function parseAnnouncementImagePath(
  path: string,
): { orgId: string; announcementId: string; filename: string } | null {
  const segments = path.split("/");
  if (segments.length !== 3) return null;
  const [orgId, announcementId, filename] = segments as [string, string, string];
  if (
    !isValidUUID(orgId) ||
    !isValidUUID(announcementId) ||
    filename.length < 3 ||
    filename.length > 160 ||
    !SAFE_FILENAME_RE.test(filename)
  ) {
    return null;
  }
  return { orgId, announcementId, filename };
}

async function getCurrentUserId() {
  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return user?.id ?? null;
}

/** 지금 세션의 조직 id — 공지는 이 조직 것만 만들고 고친다(여러 조직에 속한 사람이 다른 조직 공지를 건드리지 못하게, PMS 0-F). */
async function getSessionOrgId(): Promise<string | null> {
  const session = await getCurrentAppSession();
  return session ? sessionOrganizationId(session) : null;
}

async function canCreateInOrganization(
  userId: string,
  organizationId: string,
) {
  if (organizationId !== (await getSessionOrgId())) {
    return false;
  }

  // 권한 키 `announcement.create` — 운영자 따로 통과 없음(0-G G2): 그 회사 활성 멤버인 운영자는 memberCapabilities 가 모든 키를 준다.
  // 권한 키 `announcement.create` — 단계별 키 묶음(17f §3-1).
  return (await memberCapabilities(organizationId, userId)).includes("announcement.create");
}

/**
 * 세션 회사의 공지 한 줄 — `failed` 는 읽기 오류(없는 것과 다르다). 저장 액션은 「없음」과 「모름」을 갈라서 쓴다:
 * 모르면 만들지도 · 사진을 지우지도 않는다(2026-12-24).
 */
async function readAnnouncement(announcementId: string): Promise<{ row: AnnouncementRow | null; failed: boolean }> {
  const sessionOrgId = await getSessionOrgId();
  if (!sessionOrgId) return { row: null, failed: false };

  const { data, error } = await getSupabaseServiceClient()
    .from("announcements")
    .select(
      "id, organization_id, title, content, created_by_user_id, target_scope, target_tiers, target_employment_types, target_team_ids, status, is_important, is_pinned, show_popup_on_app_open, popup_until, allow_comments, image_urls, published_at, archived_at, created_at, updated_at",
    )
    .eq("id", announcementId)
    .eq("organization_id", sessionOrgId)
    .maybeSingle();

  if (error) return { row: null, failed: true };
  return { row: data as AnnouncementRow | null, failed: false };
}

async function getAnnouncement(announcementId: string) {
  return (await readAnnouncement(announcementId)).row;
}

/** 있으면 true, 없으면 false, 읽지 못했으면 null(모름). */
async function announcementExists(announcementId: string, organizationId: string): Promise<boolean | null> {
  const { data, error } = await getSupabaseServiceClient()
    .from("announcements")
    .select("id")
    .eq("id", announcementId)
    .eq("organization_id", organizationId)
    .maybeSingle();

  if (error) return null;
  return Boolean(data);
}

async function canManageAnnouncement(
  userId: string,
  announcement: AnnouncementRow,
) {
  // 운영자 따로 통과 없음(0-G G2, DB 공지 정책과 같음) — 그 회사 활성 멤버인 운영자는 아래 권한 키로 통과한다.
  // 권한 키로 판정(2026-10-21) — 남의 공지까지 = `announcement.manage`(단계별 키 묶음),
  // 내 공지 = 작성 권한 `announcement.create` 이 아직 있을 때. 비활성 · 멤버 아님이면 빈 목록이라 false.
  const caps = await memberCapabilities(announcement.organization_id, userId);
  if (caps.includes("announcement.manage")) return true;
  return announcement.created_by_user_id === userId && caps.includes("announcement.create");
}

async function cleanupStoragePaths(paths: string[]) {
  if (paths.length === 0) return;
  const { error } = await getSupabaseServiceClient()
    .storage.from(announcementImageBucket)
    .remove(paths);
  if (error) {
    // 남은 고아 파일을 지우는 개발자 정리 액션은 0-G G3 에서 지웠다(쓰는 곳 없음) — 필요하면 G5 운영 콘솔에서 다시 만든다.
    console.error("[cleanupStoragePaths] Storage remove failed:", error.message);
  }
}

// Supabase 공개 URL 에서 Storage 객체 경로를 뽑는다.
// announcement-images 버킷에 속하지 않는 URL 은 null 을 돌려준다.
function extractStoragePath(publicUrl: string): string | null {
  try {
    const storageUrl = new URL(publicUrl);
    const supabaseUrl = new URL(getPublicSupabaseEnv().url);
    const prefix = `/storage/v1/object/public/${announcementImageBucket}/`;

    if (
      storageUrl.protocol !== "https:" ||
      storageUrl.hostname !== supabaseUrl.hostname ||
      !storageUrl.pathname.startsWith(prefix)
    ) {
      return null;
    }

    const encodedPath = storageUrl.pathname.slice(prefix.length);

    if (!encodedPath) {
      return null;
    }

    return decodeURIComponent(encodedPath);
  } catch {
    return null;
  }
}

// 클라이언트가 보낸 URL 목록에서 검증된 Storage 경로만 뽑는다.
// 제출된 조직 · 공지 ID 와 구조가 맞는 경로만 남긴다.
function getValidatedAnnouncementImagePaths(
  imageUrls: string[],
  organizationId: string,
  announcementId: string,
): string[] {
  return imageUrls.flatMap((url) => {
    const path = extractStoragePath(url);
    if (!path) return [];
    const parsed = parseAnnouncementImagePath(path);
    if (!parsed) return [];
    if (parsed.orgId !== organizationId || parsed.announcementId !== announcementId)
      return [];
    return [path];
  });
}

// Storage 에는 올라갔지만 DB 에 저장되지 않은 공지 이미지를 지운다.
// 이 Supabase 프로젝트, announcement-images 버킷,
// 제출된 조직 ID, 제출된 공지 ID 에 속하는 경로만 지운다.
async function cleanupSubmittedAnnouncementImages(
  imageUrls: string[],
  organizationId: string,
  announcementId: string,
) {
  if (!isValidUUID(organizationId) || !isValidUUID(announcementId)) return;
  // 없다고 확인됐을 때만 지운다 — 읽지 못했으면(모름) 저장된 공지의 사진일 수 있어 그대로 둔다(2026-12-24).
  if ((await announcementExists(announcementId, organizationId)) !== false) return;
  const paths = getValidatedAnnouncementImagePaths(
    imageUrls,
    organizationId,
    announcementId,
  );
  await cleanupStoragePaths(paths);
}

// 클라이언트가 올린 이미지 URL 이 우리 Supabase 프로젝트,
// announcement-images 버킷에 속하고 제출된 조직 · 공지 ID 와 맞는지 검증한다.
function isValidAnnouncementImageUrl(
  url: string,
  organizationId: string,
  announcementId: string,
): boolean {
  const path = extractStoragePath(url);
  if (!path) return false;
  const parsed = parseAnnouncementImagePath(path);
  if (!parsed) return false;
  return parsed.orgId === organizationId && parsed.announcementId === announcementId;
}

function announcementsRedirect(query: string): never {
  redirect(`/admin/announcements?${query}`);
}

// 업로드 묶음이 중간에 실패했을 때 일부만 올라간 이미지를 정리하려고
// 클라이언트가 호출하는 서버 액션.
// announcementId 매개변수로 정리 범위를 특정 업로드 세션에 고정한다 —
// 그 공지의 경로 중, 사용자가 만들 수 있는 한 조직 아래 것만 지운다.
export async function cleanupAnnouncementImagePaths(
  announcementId: string,
  paths: string[],
) {
  if (paths.length === 0) return;
  if (paths.length > maxAnnouncementImages) return;
  if (!isValidUUID(announcementId)) return;

  const userId = await getCurrentUserId();
  if (!userId) return;

  // 이미 있는 공지(수정 중 업로드 실패)면: 관리 권한이 있고, 지금 공지가 쓰는 사진이 아닌 경로만 지운다(2026-10-26).
  const existing = await getAnnouncement(announcementId);
  if (existing) {
    if (!(await canManageAnnouncement(userId, existing))) return;
    const inUse = new Set(
      existing.image_urls
        .map((u) => extractStoragePath(u))
        .filter((p): p is string => !!p),
    );
    if (paths.some((p) => inUse.has(p) || p.split("/")[0] !== existing.organization_id)) return;
  }

  // 모든 경로가 구조상 유효하고 제출된 announcementId 에 속해야 한다.
  // 경로 하나라도 검증에 실패하면 요청 전체를 거부한다 — 아무것도 지우지 않는다.
  const parsedPaths = paths.map((p) => {
    const parsed = parseAnnouncementImagePath(p);
    return parsed !== null && parsed.announcementId === announcementId ? p : null;
  });
  if (parsedPaths.some((p) => p === null)) return;
  const validPaths = parsedPaths as string[];

  // 모든 경로는 정확히 한 조직에 속해야 한다.
  // 여러 조직이 섞여 있으면 조직 간 정리를 막으려고 거부한다.
  const orgIds = [...new Set(validPaths.map((p) => p.split("/")[0]!))];
  if (orgIds.length !== 1) return;

  const orgId = orgIds[0]!;

  // 현재 사용자가 그 조직에서 공지를 만들 수 있는지 확인한다.
  if (!(await canCreateInOrganization(userId, orgId))) return;

  await cleanupStoragePaths(validPaths);
}

/**
 * 활동 로그(docs/product/57) — 본문은 넣지 않는다(제목만 대상 이름). 회사는 권한을 확인한 조직
 * (`canCreateInOrganization` = 세션 조직 · 저장된 공지의 조직)이다.
 */
async function logAnnouncement(
  userId: string,
  organizationId: string,
  action: string,
  announcementId: string,
  title: string,
  changes: ActivityChange[] = [],
  result: "succeeded" | "failed" = "succeeded",
) {
  await logActivityAfterResponse({
    organizationId,
    actorUserId: userId,
    feature: "announcements",
    action,
    targetType: "announcement",
    targetId: announcementId,
    targetLabel: title,
    changes,
    result,
    errorCode: result === "failed" ? "save_failed" : null,
  });
}

export async function deleteAnnouncement(formData: FormData) {
  const userId = await getCurrentUserId();
  if (!userId) {
    redirect("/auth/login?next=/admin/announcements");
  }

  const announcementId = String(formData.get("announcementId") ?? "");

  if (!announcementId || !isValidUUID(announcementId)) {
    announcementsRedirect("error=invalid_announcement");
  }

  const announcement = await getAnnouncement(announcementId);
  if (!announcement) {
    announcementsRedirect("error=invalid_announcement");
  }

  if (!(await canManageAnnouncement(userId, announcement))) {
    announcementsRedirect("error=forbidden");
  }

  const { error } = await getSupabaseServiceClient()
    .from("announcements")
    .delete()
    .eq("id", announcementId)
    .eq("organization_id", announcement.organization_id);

  if (error) {
    await logAnnouncement(userId, announcement.organization_id, "announcement.delete", announcement.id, announcement.title, [], "failed");
    announcementsRedirect("error=save_failed");
  }

  await logAnnouncement(userId, announcement.organization_id, "announcement.delete", announcement.id, announcement.title);
  await deleteAnnouncementNotifications(getSupabaseServiceClient(), {
    organizationId: announcement.organization_id,
    announcementId: announcement.id,
  });

  // DB 행 삭제 성공. 이제 붙어 있던 Storage 이미지를 정리한다.
  // 이미 지워진 파일을 가리키는 행이 남지 않도록
  // Storage 정리는 DB 삭제 뒤에 한다. 정리에 실패해도 삭제를 되돌리지 않는다.
  if (announcement.image_urls.length > 0) {
    const storagePaths = getValidatedAnnouncementImagePaths(
      announcement.image_urls,
      announcement.organization_id,
      announcement.id,
    );

    if (storagePaths.length > 0) {
      const { error: storageError } = await getSupabaseServiceClient()
        .storage.from(announcementImageBucket)
        .remove(storagePaths);

      if (storageError) {
        // TODO: 로깅 시스템이 갖춰지면 구조화된 로깅으로 바꾼다.
        console.error(
          "[deleteAnnouncement] Storage cleanup failed for announcement",
          announcementId,
          storageError.message,
        );
      }
    }
  }

  announcementsRedirect("deleted=1");
}

// ===========================================================================
// Admin 공지 관리 콘솔 — 클라이언트 구동 액션 (리다이렉트 대신
// 리다이렉트 대신 결과를 돌려준다(콘솔이 토스트 + router.refresh() 를 제자리에서 하도록).
// 위와 같은 검증 · 권한 · 알림 헬퍼를 재사용한다.
// ===========================================================================

export type AnnouncementConsoleResult =
  | { ok: true }
  | { ok: false; error: string };

type SaveAnnouncementConsoleInput = {
  announcementId: string;
  organizationId: string;
  title: string;
  content: string;
  status: "draft" | "published";
  targetScope: "everyone" | "roles";
  /** J5 ⑤ — 단계 · 고용 형태 · 팀 세 칸(칸 안 OR, 칸끼리 AND). 「전체」면 비운다. */
  targetTiers: string[];
  targetEmploymentTypes: string[];
  targetTeamIds: string[];
  /** 수정할 때 사용자가 직접 뺀 원래 팀 id — 이 밖에서 원래 팀이 사라지면 거절(M2). */
  removedTargetTeamIds?: string[];
  imageUrls: string[];
  isImportant: boolean;
  isPinned: boolean;
  showPopup: boolean;
  popupUntil: string | null;
  /**
   * 새 공지 작성 창이 보낸 요청(2026-12-24). 작성 창은 열려 있는 동안 같은 id 를 쓰므로, 응답이 사라져 다시 누르면 같은 id 가 또 온다.
   * 그 id 의 줄이 이미 있으면 내가 방금 만든 줄일 때만 이어서 저장한다(아래 `judgeResentCreate`). 수정 요청은 보내지 않는다.
   */
  isNew?: boolean;
  /** 수정할 때 불러온 행의 updated_at — 그사이 남이 고쳤으면 저장하지 않고 `conflict`(2026-11-12). 수정인데 없으면 `invalid_announcement`(J6a). 새 공지는 필요 없음. */
  expectedUpdatedAt?: string | null;
};

/**
 * 고른 팀이 이 회사 팀인가(J5 ⑤) — 지금 이 회사 팀이거나 이 공지에 이미 있던 팀(지워진 팀)만 통과.
 * DB 트리거도 같은 규칙으로 막지만(23514) 먼저 서버에서 보고 `invalid_target` 으로 돌려준다.
 * 팀 표를 못 읽으면 `"failed"` — 사용자 잘못이 아니라 `save_failed`(L4).
 */
async function targetTeamsBelongToOrganization(
  organizationId: string,
  teamIds: readonly string[],
  previousTeamIds: readonly string[],
): Promise<"ok" | "invalid" | "failed"> {
  if (teamIds.length === 0) return "ok";
  const { data, error } = await getSupabaseServiceClient()
    .from("teams")
    .select("id")
    .eq("organization_id", organizationId)
    .in("id", [...teamIds]);
  if (error) return "failed";
  return announcementTeamsAllowed(teamIds, new Set((data ?? []).map((row) => row.id)), previousTeamIds) ? "ok" : "invalid";
}

/**
 * 게시 전에 받는 사람을 다시 센다(J5 ⑤ 고치기 M1) — 작성 창 · 패널 단추를 건너뛴 요청도 0명 공지를 게시하지 못하게.
 * 로그인 사용자 클라이언트로 `count_announcement_recipients` 를 부른다(작성 창 수와 같은 함수 · 같은 권한 확인).
 * 쓴 사람은 함수가 뺀다(수 줄 · 패널 분모와 같게) — 새 공지(`announcementId` null)는 부른 사람, 있는 공지는 그 작성자.
 * 0명이면 `no_recipients`, 세지 못하면 `count_failed`(모르면 게시하지 않는다). 초안 저장은 부르지 않는다.
 */
async function publishRecipientCheck(
  organizationId: string,
  target: AnnouncementTarget,
  announcementId: string | null,
): Promise<"ok" | "no_recipients" | "count_failed"> {
  try {
    const supabase = await getSupabaseServerClient();
    const { data, error } = await supabase.rpc("count_announcement_recipients", {
      p_organization_id: organizationId,
      p_target_scope: target.scope,
      p_target_tiers: target.tiers,
      p_target_employment_types: target.employmentTypes,
      p_target_team_ids: target.teamIds,
      p_announcement_id: announcementId,
    });
    if (error || typeof data !== "number") return "count_failed";
    return data > 0 ? "ok" : "no_recipients";
  } catch {
    return "count_failed";
  }
}

/** 저장 오류 → 결과 코드. 팀 회사 확인 트리거 · 대상 check 제약(23514)은 「대상을 다시 골라 주세요」. */
function saveErrorCode(error: { code?: string } | null): string {
  return error?.code === "23514" ? "invalid_target" : "save_failed";
}

// datetime-local 값("YYYY-MM-DDTHH:mm", 초는 있어도 됨)에는 시간대 정보가 없어서
// `new Date()` 는 *서버* 타임존(운영에서는 UTC) 기준으로 해석한다. 콘솔 폼은
// 도쿄 벽시계 시각("팝업 노출 종료일")을 묻기 때문에, 시간대 정보 없는 값은
// 여기서 Asia/Tokyo(+09:00)로 해석하고, 이미 명시적 오프셋이나
// `Z` 가 붙은 값은 그대로 통과시킨다.
const NAIVE_LOCAL_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;

function normalizeConsolePopupUntil(
  showPopup: boolean,
  popupUntil: string | null,
): string | null {
  if (!showPopup || !popupUntil) return null;
  const value = NAIVE_LOCAL_DATETIME_RE.test(popupUntil)
    ? `${popupUntil}+09:00`
    : popupUntil;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

const sameInstant = (a: string | null, b: string | null) =>
  a === b || (a !== null && b !== null && new Date(a).getTime() === new Date(b).getTime());

/** 저장된 줄이 이번에 보낸 내용과 같은가 — 작성 창이 정하는 칸 전부(제목 · 본문 · 상태 · 대상 · 사진 · 중요 · 고정 · 팝업). */
function storedAnnouncementMatches(
  row: AnnouncementRow,
  sent: {
    title: string;
    content: string;
    status: "draft" | "published";
    target: AnnouncementTarget;
    imageUrls: string[];
    isImportant: boolean;
    isPinned: boolean;
    showPopup: boolean;
    popupUntil: string | null;
  },
): boolean {
  return (
    row.title === sent.title &&
    row.content === sent.content &&
    row.status === sent.status &&
    announcementTargetsEqual(announcementTargetFromRow(row), sent.target) &&
    row.image_urls.length === sent.imageUrls.length &&
    row.image_urls.every((url, index) => url === sent.imageUrls[index]) &&
    row.is_important === sent.isImportant &&
    row.is_pinned === sent.isPinned &&
    row.show_popup_on_app_open === sent.showPopup &&
    sameInstant(row.popup_until, sent.popupUntil)
  );
}

/**
 * 이 공지로 만든 알림 줄이 하나도 없는가 — 첫 요청이 저장 뒤 · 알림 전에 끊겼는지 본다. 읽지 못하면 false(모르면 다시 보내지 않는다).
 * 알림은 사람마다 중복 키가 있어 다시 불러도 같은 사람에게 두 번 가지 않지만, 받은 알림을 지운 사람은 키가 풀려 다시 받을 수 있다.
 * 그래서 「아무도 아직 받지 않았을 때」만 다시 부른다.
 */
async function announcementHasNoNotifications(organizationId: string, announcementId: string): Promise<boolean> {
  const { count, error } = await getSupabaseServiceClient()
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("source_type", "announcement")
    .eq("source_id", announcementId);
  return !error && count === 0;
}

export async function saveAnnouncementConsole(
  input: SaveAnnouncementConsoleInput,
): Promise<AnnouncementConsoleResult> {
  return saveAnnouncement(input, false);
}

/** `afterRace` — insert 가 23505 로 진 뒤 한 번만 다시 도는 길(다시 읽어 같은 판정을 한다). */
async function saveAnnouncement(
  input: SaveAnnouncementConsoleInput,
  afterRace: boolean,
): Promise<AnnouncementConsoleResult> {
  const userId = await getCurrentUserId();
  if (!userId) return { ok: false, error: "forbidden" };

  const title = input.title.trim();
  const content = input.content.trim();
  const status = input.status;
  // J5 ⑤: 작성 창이 단계 · 고용 형태 · 팀을 바로 보낸다. 모양 검사는 여기, 팀이 이 회사 것인지는 아래 경로마다.
  const target = announcementTargetFromInput({
    scope: input.targetScope,
    tiers: input.targetTiers ?? [],
    employmentTypes: input.targetEmploymentTypes ?? [],
    teamIds: input.targetTeamIds ?? [],
  });
  const imageUrls = input.imageUrls.filter(Boolean);
  const announcementId = input.announcementId;

  if (!announcementId || !isValidUUID(announcementId)) {
    return { ok: false, error: "invalid_announcement" };
  }
  if (
    !title ||
    !content ||
    title.length > maxAnnouncementTitleLength ||
    content.length > maxAnnouncementContentLength ||
    !["draft", "published"].includes(status) ||
    !target
  ) {
    // 방금 올린 사진이 고아가 되지 않게 치운다. 새 글이면 그 폴더 전체, 수정이면(권한 확인 뒤) 원래 목록에 없던 것만.
    const current = await getAnnouncement(announcementId);
    if (current) {
      if (await canManageAnnouncement(userId, current)) {
        await cleanupStoragePaths(
          getValidatedAnnouncementImagePaths(
            imageUrls.filter((u) => !current.image_urls.includes(u)),
            current.organization_id,
            announcementId,
          ),
        );
      }
    } else if (
      input.organizationId &&
      isValidUUID(input.organizationId) &&
      (await canCreateInOrganization(userId, input.organizationId))
    ) {
      // 그 조직에 쓸 권한이 있을 때만 — 권한 없는 사람이 남의 업로드 폴더를 지우는 통로가 되지 않게.
      await cleanupSubmittedAnnouncementImages(imageUrls, input.organizationId, announcementId);
    }
    return { ok: false, error: target ? "invalid_announcement" : "invalid_target" };
  }

  const service = getSupabaseServiceClient();
  const read = await readAnnouncement(announcementId);
  // 있는지 모르면 만들지도 · 사진을 지우지도 않는다 — 다시 누르면 같은 id 로 이어진다.
  if (read.failed) return { ok: false, error: "save_failed" };
  const existing = read.row;
  const now = new Date().toISOString();
  const popupUntil = normalizeConsolePopupUntil(input.showPopup, input.popupUntil);

  // 새 공지 요청인데 그 id 의 줄이 이미 있다 = 응답이 사라진 뒤 다시 누른 것(또는 거의 동시에 두 번). 새로 만들지 않는다.
  // `resent` 면 아래 수정 경로를 타되, 잠금 값은 서버가 방금 읽은 줄의 updated_at 이다.
  let resent = false;
  if (existing && input.isNew === true) {
    // 권한 확인은 새 공지와 같은 순서 · 같은 답 — 없는 id 와 구별되지 않는다.
    if (!input.organizationId || !isValidUUID(input.organizationId)) return { ok: false, error: "invalid_organization" };
    if (!(await canCreateInOrganization(userId, input.organizationId))) return { ok: false, error: "forbidden" };
    // 내가 만든 줄이 아니면 다른 회사 id(23505)와 같은 답. 그 줄 · 사진은 건드리지 않는다.
    if (existing.created_by_user_id !== userId || existing.organization_id !== input.organizationId) {
      return { ok: false, error: "save_failed" };
    }
    if (
      imageUrls.length > maxAnnouncementImages ||
      imageUrls.some((url) => !isValidAnnouncementImageUrl(url, existing.organization_id, announcementId))
    ) {
      return { ok: false, error: "invalid_images" };
    }
    if (
      storedAnnouncementMatches(existing, {
        title,
        content,
        status,
        target,
        imageUrls,
        isImportant: input.isImportant,
        isPinned: input.isPinned,
        showPopup: input.showPopup,
        popupUntil,
      })
    ) {
      // 이미 저장된 그대로 — 쓰지 않고 성공. 활동 로그는 첫 요청 몫이라 다시 남기지 않는다.
      if (status === "published" && (await announcementHasNoNotifications(existing.organization_id, announcementId))) {
        if (input.isImportant) {
          await createImportantAnnouncementNotifications(service, {
            organizationId: existing.organization_id,
            announcementId,
            announcementTitle: title,
            actorUserId: userId,
            target,
          });
        } else {
          await sendAnnouncementPublished(service, {
            organizationId: existing.organization_id,
            actorUserId: userId,
            announcementId,
            announcementTitle: title,
            target,
          });
        }
      }
      return { ok: true };
    }
    // 내용이 다르다(응답이 사라진 뒤 고쳤거나 임시 저장 → 게시). 만든 뒤 누가 고친 줄이면 덮어쓰지 않는다.
    if (!sameInstant(existing.created_at, existing.updated_at)) {
      await cleanupStoragePaths(
        getValidatedAnnouncementImagePaths(
          imageUrls.filter((u) => !existing.image_urls.includes(u)),
          existing.organization_id,
          announcementId,
        ),
      );
      return { ok: false, error: "conflict" };
    }
    resent = true;
  }
  const expectedUpdatedAt = resent && existing ? existing.updated_at : input.expectedUpdatedAt;

  if (existing) {
    // 수정 경로 — 조직은 바꿀 수 없으므로 저장된 조직 기준으로 검증한다.
    const organizationId = existing.organization_id;
    // 이번 저장에서 새로 올라온 사진(원래 목록에 없던 것) — 저장이 실패하면 고아가 되므로 치운다(2026-10-26).
    const newlyUploaded = getValidatedAnnouncementImagePaths(
      imageUrls.filter((u) => !existing.image_urls.includes(u)),
      organizationId,
      announcementId,
    );
    if (
      imageUrls.length > maxAnnouncementImages ||
      imageUrls.some(
        (url) => !isValidAnnouncementImageUrl(url, organizationId, announcementId),
      )
    ) {
      // 권한 확인 전에는 지우지 않는다 — 남의 공지 폴더를 지우는 통로가 되면 안 된다.
      if (await canManageAnnouncement(userId, existing)) await cleanupStoragePaths(newlyUploaded);
      return { ok: false, error: "invalid_images" };
    }
    if (!(await canManageAnnouncement(userId, existing))) {
      return { ok: false, error: "forbidden" };
    }
    // 동시 수정 잠금 값(`expectedUpdatedAt`)을 빠뜨린 수정 요청은 잠금 없이 덮어쓰게 두지 않고 잘못된 요청으로 거절한다(J6a).
    // `conflict` 는 값이 있는데 그사이 바뀐 경우에만. 새 공지(아래 insert 경로)는 불러온 행이 없어 이 값이 필요 없다.
    if (typeof expectedUpdatedAt !== "string" || expectedUpdatedAt === "") {
      await cleanupStoragePaths(newlyUploaded);
      return { ok: false, error: "invalid_announcement" };
    }
    // 원래 팀이 사용자가 빼지 않았는데 사라졌으면 거절 — 화면이 이름 없는 id 를 버려 대상이 넓어지는 것을 막는다(M2).
    // 다시 보낸 새 공지는 「원래 팀」이 없다 — 작성 창이 고른 팀이 전부라 이 확인을 건너뛴다.
    if (
      !resent &&
      target.scope === "roles" &&
      !announcementTeamsKept(existing.target_team_ids ?? [], target.teamIds, input.removedTargetTeamIds)
    ) {
      await cleanupStoragePaths(newlyUploaded);
      return { ok: false, error: "invalid_target" };
    }
    const teamsCheck = await targetTeamsBelongToOrganization(organizationId, target.teamIds, existing.target_team_ids ?? []);
    if (teamsCheck !== "ok") {
      await cleanupStoragePaths(newlyUploaded);
      return { ok: false, error: teamsCheck === "failed" ? "save_failed" : "invalid_target" };
    }
    // 게시 중 → 게시 중이고 대상이 DB 값 그대로면 다시 세지 않는다(본문 · 제목만 고치기 — 그 사이 0명이 됐어도 막지 않음).
    // 새로 게시 · 초안/보관 → 게시 · 대상 바꾸기는 센다. 「같은가」는 화면 표시가 아니라 저장된 행과 비교(J5 ⑤ 고치기 2).
    const keepsPublishedTarget =
      existing.status === "published" && announcementTargetsEqual(announcementTargetFromRow(existing), target);
    if (status === "published" && !keepsPublishedTarget) {
      const recipients = await publishRecipientCheck(organizationId, target, existing.id);
      if (recipients !== "ok") {
        await cleanupStoragePaths(newlyUploaded);
        return { ok: false, error: recipients };
      }
    }

    const wasPublished = existing.status === "published";
    // 수정 폼은 draft/published 만 만들므로 행이 보관됨으로 남지 않는다.
    // 오래된 타임스탬프가 남지 않도록 수정 뒤에는 archived_at 을 무조건 비운다.
    let update = service
      .from("announcements")
      .update({
        archived_at: null,
        content,
        image_urls: imageUrls,
        is_important: input.isImportant,
        is_pinned: input.isPinned,
        popup_until: popupUntil,
        published_at: nextPublishedAtOnEdit(existing, status, now),
        show_popup_on_app_open: input.showPopup,
        status,
        ...announcementTargetColumns(target),
        title,
      })
      .eq("id", announcementId)
      .eq("organization_id", existing.organization_id);
    // 동시 수정 막기 — 불러온 뒤 누가 고치거나 보관했으면 0줄이 되어 덮어쓰지 않는다(보관 공지를 몰래 되살리지 않음).
    update = update.eq("updated_at", expectedUpdatedAt);
    const { data: updatedRows, error } = await update.select("id");

    if (error) {
      await cleanupStoragePaths(newlyUploaded);
      return { ok: false, error: saveErrorCode(error) };
    }
    if (!updatedRows || updatedRows.length === 0) {
      await cleanupStoragePaths(newlyUploaded);
      return { ok: false, error: "conflict" };
    }

    // 편집에서 뺀 사진은 DB가 더 이상 가리키지 않게 된 뒤에 서버에서 지운다(2026-10-26) —
    // 우리 조직 · 이 공지 폴더 경로만.
    const removedPaths = getValidatedAnnouncementImagePaths(
      existing.image_urls.filter((u) => !imageUrls.includes(u)),
      organizationId,
      announcementId,
    );
    await cleanupStoragePaths(removedPaths);

    // 게시 중이던 공지가 초안이 되면 알림함에서도 내린다 — `setAnnouncementStatusConsole` 과 같은 방식(2026-12-24).
    // 게시 응답을 잃은 뒤 「초안 저장」으로 다시 누른 새 공지도 이 길로 온다.
    if (wasPublished && status !== "published") {
      await deleteAnnouncementNotifications(service, { organizationId, announcementId });
    }

    // 게시된 공지를 «중요»로 올리거나 대상을 바꾸면 새로 대상이 된 사람에게도 알린다(2026-10-26).
    // 알림 중복 키가 사람마다 있어 이미 받은 사람에게는 다시 가지 않는다. 대상 비교는 0-J J4 새 칸(단계 · 고용 형태 · 팀).
    const before = announcementTargetFromRow(existing);
    const sameSet = (a: readonly string[], b: readonly string[]) =>
      a.length === b.length && a.every((value) => b.includes(value));
    const targetChanged =
      before.scope !== target.scope ||
      !sameSet(before.tiers, target.tiers) ||
      !sameSet(before.employmentTypes, target.employmentTypes) ||
      !sameSet(before.teamIds, target.teamIds);
    // 다시 보낸 새 공지가 이미 게시 중이던 줄이면, 첫 요청이 알림 전에 끊겼을 수 있다 — 알림 줄이 하나도 없을 때만 처음 게시 알림을 채운다.
    const fillFirstNotice =
      resent &&
      wasPublished &&
      status === "published" &&
      existing.is_important === input.isImportant &&
      (await announcementHasNoNotifications(organizationId, announcementId));
    if (
      status === "published" &&
      input.isImportant &&
      (!wasPublished || !existing.is_important || targetChanged || fillFirstNotice)
    ) {
      if (wasPublished && !existing.is_important) {
        await deleteAnnouncementPublishedNotifications(service, { organizationId, announcementId });
      }
      await createImportantAnnouncementNotifications(service, {
        organizationId,
        announcementId,
        announcementTitle: title,
          actorUserId: userId,
        target,
      });
    }
    if (
      (fillFirstNotice && !input.isImportant) ||
      shouldNotifyAnnouncementPublished({
        nextStatus: status,
        isImportant: input.isImportant,
        previousStatus: existing.status,
        previousPublishedAt: existing.published_at,
      })
    ) {
      await sendAnnouncementPublished(service, { organizationId, actorUserId: userId, announcementId, announcementTitle: title, target });
    }
    await logAnnouncement(
      userId,
      organizationId,
      "announcement.update",
      announcementId,
      title,
      existing.status !== status ? [{ field: "status", before: existing.status, after: status }] : [],
    );
    return { ok: true };
  }

  // 생성 경로.
  const organizationId = input.organizationId;
  if (!organizationId || !isValidUUID(organizationId)) {
    await cleanupSubmittedAnnouncementImages(imageUrls, organizationId, announcementId);
    return { ok: false, error: "invalid_organization" };
  }
  if (
    imageUrls.length > maxAnnouncementImages ||
    imageUrls.some(
      (url) => !isValidAnnouncementImageUrl(url, organizationId, announcementId),
    )
  ) {
    await cleanupSubmittedAnnouncementImages(imageUrls, organizationId, announcementId);
    return { ok: false, error: "invalid_images" };
  }
  if (!(await canCreateInOrganization(userId, organizationId))) {
    await cleanupSubmittedAnnouncementImages(imageUrls, organizationId, announcementId);
    return { ok: false, error: "forbidden" };
  }
  const teamsCheck = await targetTeamsBelongToOrganization(organizationId, target.teamIds, []);
  if (teamsCheck !== "ok") {
    await cleanupSubmittedAnnouncementImages(imageUrls, organizationId, announcementId);
    return { ok: false, error: teamsCheck === "failed" ? "save_failed" : "invalid_target" };
  }
  if (status === "published") {
    const recipients = await publishRecipientCheck(organizationId, target, null);
    if (recipients !== "ok") {
      await cleanupSubmittedAnnouncementImages(imageUrls, organizationId, announcementId);
      return { ok: false, error: recipients };
    }
  }

  const { error } = await service.from("announcements").insert({
    // 대상 칸을 먼저 펼친다 — organization_id 뒤에 펼침이 오면 조직 조건 가드가 확인하지 못한다.
    ...announcementTargetColumns(target),
    allow_comments: false,
    content,
    created_by_user_id: userId,
    id: announcementId,
    image_urls: imageUrls,
    is_important: input.isImportant,
    is_pinned: input.isPinned,
    organization_id: organizationId,
    popup_until: popupUntil,
    published_at: status === "published" ? now : null,
    show_popup_on_app_open: input.showPopup,
    status,
    title,
  });

  if (error) {
    // 같은 id 로 거의 동시에 온 다른 요청이 먼저 만들었다(23505) — 진 쪽은 다시 읽어 위의 판정을 그대로 탄다(한 번만).
    // 이긴 쪽 사진을 지우지 않게, 정리는 그 판정에 맡긴다. 다시 읽어도 안 보이면(다른 회사 id) 아래로 내려가 지금처럼 거절한다.
    if (error.code === "23505" && input.isNew === true && !afterRace) {
      const again = await readAnnouncement(announcementId);
      if (again.failed) return { ok: false, error: "save_failed" };
      if (again.row) return saveAnnouncement(input, true);
    }
    await cleanupSubmittedAnnouncementImages(imageUrls, organizationId, announcementId);
    return { ok: false, error: saveErrorCode(error) };
  }

  if (status === "published" && input.isImportant) {
    await createImportantAnnouncementNotifications(service, {
      organizationId,
      announcementId,
      announcementTitle: title,
      actorUserId: userId,
      target,
    });
  }
  if (shouldNotifyAnnouncementPublished({ nextStatus: status, isImportant: input.isImportant, previousStatus: null, previousPublishedAt: null })) {
    await sendAnnouncementPublished(service, { organizationId, actorUserId: userId, announcementId, announcementTitle: title, target });
  }
  await logAnnouncement(userId, organizationId, "announcement.create", announcementId, title, [
    { field: "status", before: null, after: status },
  ]);
  return { ok: true };
}

export async function setAnnouncementStatusConsole(
  announcementId: string,
  nextStatus: "draft" | "published" | "archived",
): Promise<AnnouncementConsoleResult> {
  const userId = await getCurrentUserId();
  if (!userId) return { ok: false, error: "forbidden" };
  if (
    !announcementId ||
    !isValidUUID(announcementId) ||
    !["draft", "published", "archived"].includes(nextStatus)
  ) {
    return { ok: false, error: "invalid_announcement" };
  }

  const announcement = await getAnnouncement(announcementId);
  if (!announcement) return { ok: false, error: "invalid_announcement" };
  if (!(await canManageAnnouncement(userId, announcement))) {
    return { ok: false, error: "forbidden" };
  }
  // 패널의 「게시」 · 「다시 게시」도 받는 사람을 다시 센다 — 0명 · 세기 실패면 게시하지 않는다(M1). 보관 · 초안은 그대로.
  if (nextStatus === "published" && announcement.status !== "published") {
    const recipients = await publishRecipientCheck(
      announcement.organization_id,
      announcementTargetFromRow(announcement),
      announcement.id,
    );
    if (recipients !== "ok") return { ok: false, error: recipients };
  }

  const now = new Date().toISOString();
  const service = getSupabaseServiceClient();
  const { error } = await service
    .from("announcements")
    .update({
      archived_at: nextStatus === "archived" ? now : null,
      published_at:
        nextStatus === "published" ? now : announcement.published_at,
      status: nextStatus,
    })
    .eq("id", announcementId)
    .eq("organization_id", announcement.organization_id);

  if (error) return { ok: false, error: "save_failed" };

  // 게시 중이던 공지를 내리면(보관 · 초안으로) 알림함에서도 내린다 — 대상 직원은 더 이상 열 수 없다.
  if (announcement.status === "published" && nextStatus !== "published") {
    await deleteAnnouncementNotifications(service, {
      organizationId: announcement.organization_id,
      announcementId: announcement.id,
    });
  }

  if (
    nextStatus === "published" &&
    announcement.status !== "published" &&
    announcement.is_important
  ) {
    await createImportantAnnouncementNotifications(service, {
      organizationId: announcement.organization_id,
      announcementId: announcement.id,
      announcementTitle: announcement.title,
      actorUserId: userId,
      target: announcementTargetFromRow(announcement),
    });
  }
  if (
    shouldNotifyAnnouncementPublished({
      nextStatus,
      isImportant: announcement.is_important,
      previousStatus: announcement.status,
      previousPublishedAt: announcement.published_at,
    })
  ) {
    await sendAnnouncementPublished(service, {
      organizationId: announcement.organization_id,
      actorUserId: userId,
      announcementId: announcement.id,
      announcementTitle: announcement.title,
      target: announcementTargetFromRow(announcement),
    });
  }
  await logAnnouncement(userId, announcement.organization_id, "announcement.status", announcement.id, announcement.title, [
    { field: "status", before: announcement.status, after: nextStatus },
  ]);
  return { ok: true };
}

export async function deleteAnnouncementConsole(
  announcementId: string,
): Promise<AnnouncementConsoleResult> {
  const userId = await getCurrentUserId();
  if (!userId) return { ok: false, error: "forbidden" };
  if (!announcementId || !isValidUUID(announcementId)) {
    return { ok: false, error: "invalid_announcement" };
  }

  const announcement = await getAnnouncement(announcementId);
  if (!announcement) return { ok: false, error: "invalid_announcement" };
  if (!(await canManageAnnouncement(userId, announcement))) {
    return { ok: false, error: "forbidden" };
  }

  const { error } = await getSupabaseServiceClient()
    .from("announcements")
    .delete()
    .eq("id", announcementId)
    .eq("organization_id", announcement.organization_id);

  if (error) {
    await logAnnouncement(userId, announcement.organization_id, "announcement.delete", announcement.id, announcement.title, [], "failed");
    return { ok: false, error: "save_failed" };
  }
  await logAnnouncement(userId, announcement.organization_id, "announcement.delete", announcement.id, announcement.title);

  // 공지가 지워진 뒤에 알림도 지운다(2026-11-12).
  await deleteAnnouncementNotifications(getSupabaseServiceClient(), {
    organizationId: announcement.organization_id,
    announcementId: announcement.id,
  });

  if (announcement.image_urls.length > 0) {
    const storagePaths = getValidatedAnnouncementImagePaths(
      announcement.image_urls,
      announcement.organization_id,
      announcement.id,
    );
    if (storagePaths.length > 0) {
      const { error: storageError } = await getSupabaseServiceClient()
        .storage.from(announcementImageBucket)
        .remove(storagePaths);
      if (storageError) {
        console.error(
          "[deleteAnnouncementConsole] Storage cleanup failed for announcement",
          announcementId,
          storageError.message,
        );
      }
    }
  }
  return { ok: true };
}

export type AnnouncementReadStatusResult =
  | {
      ok: true;
      readers: { id: string; name: string; readAt: string | null; member: MemberDescriptor }[];
      unreadUsers: { id: string; name: string; member: MemberDescriptor }[];
    }
  | { ok: false; error: string };

export async function getAnnouncementReadStatusConsole(
  announcementId: string,
): Promise<AnnouncementReadStatusResult> {
  const userId = await getCurrentUserId();
  if (!userId) return { ok: false, error: "forbidden" };
  if (!announcementId || !isValidUUID(announcementId)) {
    return { ok: false, error: "invalid_announcement" };
  }

  const announcement = await getAnnouncement(announcementId);
  if (!announcement) return { ok: false, error: "invalid_announcement" };
  if (!(await canManageAnnouncement(userId, announcement))) {
    return { ok: false, error: "forbidden" };
  }

  const summary = await getAnnouncementReadSummary(announcement);
  return {
    ok: true,
    readers: summary.readers.map((reader) => ({
      id: reader.id,
      name: reader.name,
      readAt: reader.readAt,
      member: reader.member,
    })),
    unreadUsers: summary.unreadUsers.map((user) => ({
      id: user.id,
      name: user.name,
      member: user.member,
    })),
  };
}

// ===========================================================================
// J5 ⑤ — 작성 창 「N명에게 보내요」. 숫자 하나만 돌려준다(멤버 · 단계 · 고용 형태는 화면으로 보내지 않는다).
// 세는 일은 DB 함수 `count_announcement_recipients` 가 한다(받는 사람 판정 `announcement_target_member_matches` 와 같은 규칙).
// 로그인 사용자 클라이언트로 부른다 — 함수가 그 회사 `announcement.create` · `announcement.manage` 를 직접 확인한다(아니면 42501).
// ===========================================================================

export type CountAnnouncementRecipientsInput = {
  organizationId: string;
  targetScope: "everyone" | "roles";
  targetTiers: string[];
  targetEmploymentTypes: string[];
  targetTeamIds: string[];
  /** 수정 중이면 그 공지 id — 쓴 사람을 뺀다(목록 · 읽음 분모와 같게). 새 공지면 지금 사람을 뺀다. */
  announcementId?: string | null;
};

export type CountAnnouncementRecipientsResult =
  | { ok: true; count: number }
  | { ok: false; error: "forbidden" | "invalid_target" | "count_failed" };

export async function countAnnouncementRecipients(
  input: CountAnnouncementRecipientsInput,
): Promise<CountAnnouncementRecipientsResult> {
  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "forbidden" };

  const organizationId = input.organizationId;
  if (!organizationId || !isValidUUID(organizationId) || organizationId !== (await getSessionOrgId())) {
    return { ok: false, error: "forbidden" };
  }
  const target = announcementTargetFromInput({
    scope: input.targetScope,
    tiers: input.targetTiers ?? [],
    employmentTypes: input.targetEmploymentTypes ?? [],
    teamIds: input.targetTeamIds ?? [],
  });
  if (!target) return { ok: false, error: "invalid_target" };

  // 고치는 공지면 그 id 를 넘겨 함수가 작성자를 뺀다(같은 회사 공지만 · 남의 공지는 관리 권한 — DB 함수도 같은 규칙).
  // 그 공지를 고칠 수 없으면 새 공지처럼 센다(나를 뺌). 빼는 사람 id 는 넘기지 않는다(J5 ⑤ 고치기 2).
  let announcementId: string | null = null;
  if (input.announcementId && isValidUUID(input.announcementId)) {
    const existing = await getAnnouncement(input.announcementId);
    if (existing && existing.organization_id === organizationId && (await canManageAnnouncement(user.id, existing))) {
      announcementId = existing.id;
    }
  }

  const { data, error } = await supabase.rpc("count_announcement_recipients", {
    p_organization_id: organizationId,
    p_target_scope: target.scope,
    p_target_tiers: target.tiers,
    p_target_employment_types: target.employmentTypes,
    p_target_team_ids: target.teamIds,
    p_announcement_id: announcementId,
  });
  if (error) return { ok: false, error: error.code === "42501" ? "forbidden" : "count_failed" };
  return { ok: true, count: typeof data === "number" ? data : 0 };
}
