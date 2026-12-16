import "server-only";

/**
 * 3순위 「따라가기」 알림 원본(연결 묶음 3-a, 24a §3-3) — 기본 꺼짐. 받는 사람은 엔진이 정한다:
 * 따라가기한 사람(볼 권한 다시 판정) 또는 개인 설정에서 켠 사람만, 보낸 사람 본인은 빠진다.
 *
 * - `cleaning.started` · `cleaning.completed` — 청소 시작 · 끝내기 뒤. 그 건물을 따라가기한 `cleaning.read_all`, 건물 범위(N6) 지킴.
 *   세션마다 한 번(끝내기 되돌린 뒤 다시 끝내도 다시 울리지 않음).
 * - `announcement.published` — 일반 공지가 **처음** 게시될 때만(N7: 앱 안만, 푸시 없음). 중요 공지는 `announcement.important` 하나만
 *   (게시 중 일반 → 중요로 올리면 이 알림은 지운다). 수정 · 내렸다 다시 게시는 다시 울리지 않는다(처음 게시 판정 + 공지마다 키 하나).
 *   저장 액션 안에서 기다려 넣는다(바로 내리기와 순서가 꼬여 지운 뒤에 남지 않게) — 실패는 로그만.
 * - `board.new_post` — 새 글. 회사 활성 멤버 중 켠 사람.
 *
 * 청소 · 게시판은 응답 다음에(`after`) 넣는다. 어느 쪽이든 알림 실패가 원본 액션을 막지 않는다(로그만). 손님 이름 · 본문은 싣지 않는다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { loadAnnouncementAudienceMembers } from "@/lib/announcement-audience-server";
import { announcementAudience, type AnnouncementTarget } from "@/lib/announcement-target";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import type { BuildingCatalog, BuildingRecord } from "@/lib/buildings/catalog-model";
import { enqueueNotification, type EnqueueResult } from "@/lib/notifications/enqueue";
import { scheduleNotificationSource } from "@/lib/notifications/sources/run-after";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

type Service = SupabaseClient<Database>;

export type CleaningProgressEvent = "cleaning.started" | "cleaning.completed";

export type CleaningProgressNotice = {
  organizationId: string;
  actorUserId: string;
  event: CleaningProgressEvent;
  sessionId: string;
  /** `cleaning_sessions.room_label` 모양(「건물 방」). */
  sessionRoomLabel: string;
  cleaningDate: string;
};

export function cleaningProgressDedupeKey(event: CleaningProgressEvent, sessionId: string): string {
  return `${event === "cleaning.started" ? "cleaning_started" : "cleaning_completed"}:${sessionId}`;
}

/**
 * 세션 라벨(「건물 방」) → 건물 + 방. 건물 찾기는 공용 `catalog.lookup()`(기준 이름 · 키 · 세 언어 이름, 대소문자 무시) 그대로,
 * 방은 찾은 건물의 이름 중 라벨 앞에 가장 길게 맞는 것을 떼어 낸다(맞는 이름이 없으면 첫 낱말을 건물로 본다).
 */
export function splitSessionRoomLabel(
  label: string,
  catalog: Pick<BuildingCatalog, "lookup">,
): { building: BuildingRecord | null; roomLabel: string } {
  const trimmed = label.trim();
  const building = catalog.lookup(trimmed);
  if (!building) return { building: null, roomLabel: trimmed };
  const folded = trimmed.toLowerCase();
  let cut = -1;
  for (const name of [building.canonicalName, building.key, building.names.ko, building.names.ja, building.names.en]) {
    const n = name?.trim().toLowerCase();
    if (!n || n.length <= cut) continue;
    if (folded === n || folded.startsWith(`${n} `)) cut = n.length;
  }
  if (cut < 0) cut = trimmed.includes(" ") ? trimmed.indexOf(" ") : trimmed.length;
  return { building, roomLabel: trimmed.slice(cut).trim() };
}

/** 이 건물(또는 건물 전체 사건)을 따라가기한 사람 — 이 회사 줄만, 사건 키가 비었으면(모든 사건) 포함. */
export async function loadBuildingFollowers(
  service: Service,
  organizationId: string,
  buildingId: string,
  eventKey: string,
): Promise<string[]> {
  const { data, error } = await service
    .from("notification_follows")
    .select("user_id, event_key")
    .eq("organization_id", organizationId)
    .eq("target_type", "building")
    .eq("target_id", buildingId);
  if (error) throw new Error(`follows read failed: ${error.message}`);
  const ids = new Set<string>();
  for (const row of data ?? []) {
    if (row.event_key === null || row.event_key === eventKey) ids.add(row.user_id);
  }
  return [...ids];
}

/** 이 대상들(예약 · 사람 등 `target_type` 하나)을 따라가기한 사람 — 이 회사 줄만, 사건 키가 비었으면(모든 사건) 포함. */
export async function loadTargetFollowers(
  service: Service,
  organizationId: string,
  targetType: "person" | "reservation" | "maintenance",
  targetIds: readonly string[],
  eventKey: string,
): Promise<string[]> {
  if (targetIds.length === 0) return [];
  const { data, error } = await service
    .from("notification_follows")
    .select("user_id, event_key")
    .eq("organization_id", organizationId)
    .eq("target_type", targetType)
    .in("target_id", [...targetIds]);
  if (error) throw new Error(`follows read failed: ${error.message}`);
  const ids = new Set<string>();
  for (const row of data ?? []) {
    if (row.event_key === null || row.event_key === eventKey) ids.add(row.user_id);
  }
  return [...ids];
}

export async function notifyCleaningProgress(service: Service, notice: CleaningProgressNotice): Promise<EnqueueResult> {
  // 건물 목록을 못 읽으면 건물 모름으로 — 건물 범위로 줄인 사람에게 새지 않게(엔진 `buildingUnknown`).
  const catalog = await getOrgBuildingCatalog(notice.organizationId).catch((error: unknown) => {
    console.error("[notifications] cleaning progress building catalog read failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  });
  const { building, roomLabel } = catalog
    ? splitSessionRoomLabel(notice.sessionRoomLabel, catalog)
    : { building: null, roomLabel: notice.sessionRoomLabel.trim() };
  const followerUserIds = building
    ? await loadBuildingFollowers(service, notice.organizationId, building.id, notice.event)
    : [];
  return enqueueNotification(service, {
    organizationId: notice.organizationId,
    eventKey: notice.event,
    actorUserId: notice.actorUserId,
    followerUserIds,
    buildingId: building?.id ?? null,
    buildingUnknown: !building,
    href: `/mobile/cleaning`,
    sourceType: "cleaning_session",
    sourceId: notice.sessionId,
    dedupeKey: cleaningProgressDedupeKey(notice.event, notice.sessionId),
    payload: {
      sessionId: notice.sessionId,
      buildingName: building?.canonicalName ?? "",
      roomLabel,
      cleaningDate: notice.cleaningDate,
    },
  });
}

export function scheduleCleaningProgress(notice: CleaningProgressNotice): void {
  scheduleNotificationSource(notice.event, () => notifyCleaningProgress(getSupabaseServiceClient(), notice));
}

/**
 * 관리자 대리 완료(강제 완료) → 「청소가 끝났어요」. 그날(청소 운영 날짜) 처리한 것만 — 지난 날을 나중에 채우는 것은 알리지 않는다.
 * 키는 직원 끝내기와 같아(`cleaning_completed:<세션>`) 한 세션에 한 번만 울린다.
 */
export function forceCompleteProgressNotice(input: {
  organizationId: string;
  actorUserId: string;
  sessionId: string;
  sessionRoomLabel: string;
  cleaningDate: string;
  today: string;
}): CleaningProgressNotice | null {
  if (input.cleaningDate !== input.today) return null;
  return {
    organizationId: input.organizationId,
    actorUserId: input.actorUserId,
    event: "cleaning.completed",
    sessionId: input.sessionId,
    sessionRoomLabel: input.sessionRoomLabel,
    cleaningDate: input.cleaningDate,
  };
}

export type AnnouncementPublishedNotice = {
  organizationId: string;
  actorUserId: string;
  announcementId: string;
  announcementTitle: string;
  target: AnnouncementTarget;
};

/**
 * 일반 공지가 처음 게시될 때만 true — 중요 공지는 `announcement.important` 하나만. 전에 게시된 적이 있으면(`published_at`) 다시 안 울리고,
 * 이미 게시 중인 줄(`published_at` 이 빈 예전 줄 포함)을 고치는 것도 처음 게시가 아니다.
 */
export function shouldNotifyAnnouncementPublished(input: {
  nextStatus: string;
  isImportant: boolean;
  previousStatus: string | null;
  previousPublishedAt: string | null;
}): boolean {
  return (
    input.nextStatus === "published" &&
    !input.isImportant &&
    input.previousStatus !== "published" &&
    input.previousPublishedAt === null
  );
}

export async function notifyAnnouncementPublished(service: Service, notice: AnnouncementPublishedNotice): Promise<EnqueueResult> {
  const members = await loadAnnouncementAudienceMembers(service, notice.organizationId);
  const audienceUserIds = announcementAudience(notice.target, members, notice.actorUserId).map((m) => m.userId);
  return enqueueNotification(service, {
    organizationId: notice.organizationId,
    eventKey: "announcement.published",
    actorUserId: notice.actorUserId,
    audienceUserIds,
    href: `/mobile/announcements/${notice.announcementId}`,
    // 공지를 내리거나 지우면 `deleteAnnouncementNotifications`(source_type announcement)가 이 줄도 지운다.
    sourceType: "announcement",
    sourceId: notice.announcementId,
    dedupeKey: `announcement_published:${notice.announcementId}`,
    payload: { announcementId: notice.announcementId, announcementTitle: notice.announcementTitle },
  });
}

/** 저장 액션 안에서 기다려 부른다 — 던지지 않는다(알림 실패가 저장을 막지 않음). */
export async function sendAnnouncementPublished(service: Service, notice: AnnouncementPublishedNotice): Promise<void> {
  try {
    await notifyAnnouncementPublished(service, notice);
  } catch (error) {
    console.error("[notifications] announcement.published failed", {
      announcementId: notice.announcementId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** 게시 중 일반 → 중요로 올리면 「새 공지」 알림은 지운다 — 중요 공지 알림 하나만 남게. 실패는 로그만. */
export async function deleteAnnouncementPublishedNotifications(
  service: Service,
  params: { organizationId: string; announcementId: string },
): Promise<void> {
  const { error } = await service
    .from("notifications")
    .delete()
    .eq("organization_id", params.organizationId)
    .eq("source_type", "announcement")
    .eq("source_id", params.announcementId)
    .like("dedupe_key", `announcement_published:${params.announcementId}:%`);
  if (error) {
    console.error("[notifications] announcement published notification cleanup failed", {
      announcementId: params.announcementId,
      error: error.message,
    });
  }
}

export type BoardNewPostNotice = {
  organizationId: string;
  actorUserId: string;
  postId: string;
  postTitle: string;
};

export async function notifyBoardNewPost(service: Service, notice: BoardNewPostNotice): Promise<EnqueueResult> {
  return enqueueNotification(service, {
    organizationId: notice.organizationId,
    eventKey: "board.new_post",
    actorUserId: notice.actorUserId,
    href: `/mobile/board/${notice.postId}`,
    sourceType: "board_post",
    sourceId: notice.postId,
    dedupeKey: `board_new_post:${notice.postId}`,
    payload: { postId: notice.postId, postTitle: notice.postTitle },
  });
}

/** 글을 지우거나 신고로 내리면 그 글의 「새 글」 알림을 지운다(공지 `deleteAnnouncementNotifications` 와 같은 방식). 실패는 로그만. */
export async function deleteBoardNewPostNotifications(
  service: Service,
  params: { organizationId: string; postId: string },
): Promise<void> {
  const { error } = await service
    .from("notifications")
    .delete()
    .eq("organization_id", params.organizationId)
    .eq("source_type", "board_post")
    .eq("source_id", params.postId)
    .like("dedupe_key", `board_new_post:${params.postId}:%`);
  if (error) {
    console.error("[notifications] board new post notification cleanup failed", { postId: params.postId, error: error.message });
  }
}

export function scheduleBoardNewPost(notice: BoardNewPostNotice): void {
  scheduleNotificationSource("board.new_post", () => notifyBoardNewPost(getSupabaseServiceClient(), notice));
}
