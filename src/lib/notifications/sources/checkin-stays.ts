import "server-only";

/**
 * 3순위 「체크인 완료」 알림 원본(연결 묶음 3-b, 24a §3-3 `checkin.completed`) — 직원이 셀프 체크인 건을 「확인함」으로 처음 표시할 때
 * (`markCheckinStayVerified`, 활동 로그 `checkin.stay_verified`). 이미 확인된 건은 다시 울리지 않는다(숙박마다 키 하나).
 *
 * - 받는 사람은 엔진: 그 숙박의 예약이나 건물을 따라가기한 사람(`checkin.view` 다시 판정, 건물 범위 지킴) · 개인 설정에서 켠 사람,
 *   확인한 사람 본인은 빠진다.
 * - 손님 이름은 싣지 않는다 — 건물(기준 이름) · 방 · 방 수 · 체크인 날짜만.
 * - 응답 다음에(`after`) 넣는다 — 실패해도 「확인함」은 그대로(로그만).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import { enqueueNotification, type EnqueueResult } from "@/lib/notifications/enqueue";
import { loadBuildingFollowers, loadTargetFollowers } from "@/lib/notifications/sources/activity-feed";
import { scheduleNotificationSource } from "@/lib/notifications/sources/run-after";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

type Service = SupabaseClient<Database>;

const EVENT = "checkin.completed";

export type CheckinCompletedNotice = {
  organizationId: string;
  actorUserId: string;
  stayId: string;
  /** `checkin.stays.property_key` — 건물 키. */
  propertyKey: string;
  checkInDate: string;
};

export async function notifyCheckinCompleted(service: Service, notice: CheckinCompletedNotice): Promise<EnqueueResult> {
  const { data: rooms, error } = await service
    .schema("checkin")
    .from("stay_rooms")
    .select("reservation_id, room_label")
    .eq("organization_id", notice.organizationId)
    .eq("stay_id", notice.stayId);
  if (error) throw new Error(`stay rooms read failed: ${error.message}`);

  // 건물 목록을 못 읽으면 건물 모름으로 — 건물 범위로 줄인 사람에게 새지 않게(엔진 `buildingUnknown`).
  const catalog = await getOrgBuildingCatalog(notice.organizationId).catch((error: unknown) => {
    console.error("[notifications] checkin.completed building catalog read failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  });
  const building = catalog?.lookup(notice.propertyKey) ?? null;

  const reservationIds = [...new Set((rooms ?? []).map((r) => r.reservation_id))];
  // 카탈로그 따라가기 대상은 예약이지만 24a §3-3 은 「예약 · 건물」 — 건물을 따라가기(모든 사건 또는 이 사건)한 사람도 받는다.
  const [byReservation, byBuilding] = await Promise.all([
    loadTargetFollowers(service, notice.organizationId, "reservation", reservationIds, EVENT),
    building ? loadBuildingFollowers(service, notice.organizationId, building.id, EVENT) : Promise.resolve([]),
  ]);

  const prefix = building ? `${building.canonicalName} ` : null;
  const labels = (rooms ?? []).map((r) => {
    const label = r.room_label.trim();
    return prefix && label.startsWith(prefix) ? label.slice(prefix.length) : label;
  });

  return enqueueNotification(service, {
    organizationId: notice.organizationId,
    eventKey: EVENT,
    actorUserId: notice.actorUserId,
    followerUserIds: [...new Set([...byReservation, ...byBuilding])],
    buildingId: building?.id ?? null,
    buildingUnknown: !building,
    // 모바일에는 셀프 체크인 화면이 없다 — 첫 예약을 연 캘린더로. 대시보드는 payload 로 그날 체크인 화면(admin-href).
    href: reservationIds[0] ? `/mobile/calendar?reservationId=${encodeURIComponent(reservationIds[0])}` : "/mobile/calendar",
    sourceType: "checkin_stay",
    sourceId: notice.stayId,
    dedupeKey: `checkin_completed:${notice.stayId}`,
    payload: {
      stayId: notice.stayId,
      buildingName: building?.canonicalName ?? "",
      roomLabel: labels[0] || "-",
      roomCount: labels.length,
      checkInDate: notice.checkInDate,
    },
  });
}

export function scheduleCheckinCompleted(notice: CheckinCompletedNotice): void {
  scheduleNotificationSource(EVENT, () => notifyCheckinCompleted(getSupabaseServiceClient(), notice));
}
