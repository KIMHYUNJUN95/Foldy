import "server-only";

/**
 * 3순위 「체크아웃 완료」 알림 원본(연결 묶음 4-b, 24a §3-3 `checkout.completed`) — 두 길 중 먼저 온 것 한 번(예약마다 키 하나).
 *
 * 1. 직원 「체크아웃 확인함」(`markCheckinStayCheckedOut`, 활동 로그 `checkin.checkout_completed`)이 처음 바뀐 뒤.
 * 2. Beds24 배달이 예약 상태를 체크아웃으로 **바꿨을 때**(`processBeds24WebhookBooking` — 폴링 없음). 셀프 체크인을 쓰는 회사만,
 *    그 예약의 숙박을 직원이 이미 체크아웃 확인했으면 건너뛴다(확인한 사람에게 되돌아가지 않게).
 *
 * - 받는 사람은 엔진: 그 예약 · 건물을 따라가기한 사람(`checkin.view` 다시 판정, 건물 범위) · 개인 설정에서 켠 사람, 확인한 사람 빠짐.
 * - 키 `checkout_completed:<회사>:<채널 예약 묶음>` — 숙박(`checkin.stays.reservation_group_key`)과 예약(`original_reservation_id`)이
 *   같은 값이라 두 길이 같은 키를 만든다. 여러 방 예약의 방마다 배달이 와도 한 번.
 * - 손님 이름은 싣지 않는다 — 건물(기준 이름) · 첫 방 · 방 수 · 체크아웃 날짜만. 응답 다음에(`after`) — 실패해도 원래 동작은 그대로.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import { enqueueNotification, type EnqueueResult } from "@/lib/notifications/enqueue";
import { selfCheckinEnabled } from "@/lib/notifications/settings-core";
import { loadBuildingFollowers, loadTargetFollowers } from "@/lib/notifications/sources/activity-feed";
import { scheduleNotificationSource } from "@/lib/notifications/sources/run-after";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

type Service = SupabaseClient<Database>;

const EVENT = "checkout.completed";

export function checkoutDedupeKey(organizationId: string, reservationGroupKey: string): string {
  return `checkout_completed:${organizationId}:${reservationGroupKey}`;
}

type CheckoutTarget = {
  organizationId: string;
  actorUserId: string | null;
  reservationGroupKey: string;
  /** 건물 키(숙박 `property_key`) 또는 예약 `property_name` — 공용 `catalog.lookup()` 이 둘 다 찾는다. */
  buildingRef: string | null;
  reservationIds: string[];
  roomLabels: string[];
  checkOutDate: string;
  sourceType: "checkin_stay" | "reservation";
  sourceId: string;
};

async function enqueueCheckout(service: Service, target: CheckoutTarget): Promise<EnqueueResult> {
  const catalog = target.buildingRef
    ? await getOrgBuildingCatalog(target.organizationId).catch((error: unknown) => {
        console.error("[notifications] checkout.completed building catalog read failed", {
          error: error instanceof Error ? error.message : String(error),
        });
        return null;
      })
    : null;
  const building = target.buildingRef ? (catalog?.lookup(target.buildingRef) ?? null) : null;
  const [byReservation, byBuilding] = await Promise.all([
    loadTargetFollowers(service, target.organizationId, "reservation", target.reservationIds, EVENT),
    building ? loadBuildingFollowers(service, target.organizationId, building.id, EVENT) : Promise.resolve([]),
  ]);
  const prefix = building ? `${building.canonicalName} ` : null;
  const labels = target.roomLabels.map((raw) => {
    const label = raw.trim();
    return prefix && label.startsWith(prefix) ? label.slice(prefix.length) : label;
  });
  const first = target.reservationIds[0] ?? null;

  return enqueueNotification(service, {
    organizationId: target.organizationId,
    eventKey: EVENT,
    actorUserId: target.actorUserId,
    followerUserIds: [...new Set([...byReservation, ...byBuilding])],
    buildingId: building?.id ?? null,
    buildingUnknown: !building,
    href: first ? `/mobile/calendar?reservationId=${encodeURIComponent(first)}` : "/mobile/calendar",
    sourceType: target.sourceType,
    sourceId: target.sourceId,
    dedupeKey: checkoutDedupeKey(target.organizationId, target.reservationGroupKey),
    payload: {
      reservationId: first ?? "",
      buildingName: building?.canonicalName ?? "",
      roomLabel: labels[0] || "-",
      roomCount: Math.max(labels.length, 1),
      checkOutDate: target.checkOutDate,
    },
  });
}

export type CheckoutConfirmedNotice = {
  organizationId: string;
  actorUserId: string;
  stayId: string;
  reservationGroupKey: string;
  propertyKey: string;
  checkOutDate: string;
};

/** 길 1 — 직원 「체크아웃 확인함」. */
export async function notifyCheckoutConfirmed(service: Service, notice: CheckoutConfirmedNotice): Promise<EnqueueResult> {
  const { data: rooms, error } = await service
    .schema("checkin")
    .from("stay_rooms")
    .select("reservation_id, room_label")
    .eq("organization_id", notice.organizationId)
    .eq("stay_id", notice.stayId);
  if (error) throw new Error(`stay rooms read failed: ${error.code ?? "unknown"}`);
  return enqueueCheckout(service, {
    organizationId: notice.organizationId,
    actorUserId: notice.actorUserId,
    reservationGroupKey: notice.reservationGroupKey,
    buildingRef: notice.propertyKey,
    reservationIds: [...new Set((rooms ?? []).map((r) => r.reservation_id))],
    roomLabels: (rooms ?? []).map((r) => r.room_label),
    checkOutDate: notice.checkOutDate,
    sourceType: "checkin_stay",
    sourceId: notice.stayId,
  });
}

export function scheduleCheckoutConfirmed(notice: CheckoutConfirmedNotice): void {
  scheduleNotificationSource(EVENT, () => notifyCheckoutConfirmed(getSupabaseServiceClient(), notice));
}

export type ReservationCheckedOutNotice = {
  organizationId: string;
  reservationId: string;
  actorUserId: string | null;
};

/** 길 2 — Beds24 배달이 예약을 체크아웃으로 바꿈. 셀프 체크인을 안 쓰는 회사 · 이미 직원이 확인한 숙박은 null. */
export async function notifyReservationCheckedOut(service: Service, notice: ReservationCheckedOutNotice): Promise<EnqueueResult | null> {
  if (!(await selfCheckinEnabled(notice.organizationId))) return null;
  const { data: reservation, error } = await service
    .from("reservations")
    .select("id, status, original_reservation_id, property_name, room_label, check_out_date")
    .eq("organization_id", notice.organizationId)
    .eq("id", notice.reservationId)
    .maybeSingle();
  if (error) throw new Error(`reservation read failed: ${error.code ?? "unknown"}`);
  if (!reservation || reservation.status !== "checked_out" || !reservation.check_out_date) return null;
  const groupKey = reservation.original_reservation_id || reservation.id;

  // 같은 묶음 번호의 숙박이 여럿일 수 있다 — 하나라도 직원이 이미 확인했으면 길 1 이 보냈다.
  const { data: confirmed, error: stayError } = await service
    .schema("checkin")
    .from("stays")
    .select("id")
    .eq("organization_id", notice.organizationId)
    .eq("reservation_group_key", groupKey)
    .not("checked_out_at", "is", null)
    .limit(1);
  if (stayError) throw new Error(`stay read failed: ${stayError.code ?? "unknown"}`);
  if ((confirmed ?? []).length > 0) return null;

  const { data: siblings, error: siblingError } = await service
    .from("reservations")
    .select("id, room_label")
    .eq("organization_id", notice.organizationId)
    .eq("original_reservation_id", groupKey)
    .neq("status", "cancelled");
  if (siblingError) throw new Error(`reservation group read failed: ${siblingError.code ?? "unknown"}`);
  const rows = siblings && siblings.length > 0 ? siblings : [{ id: reservation.id, room_label: reservation.room_label }];
  const ordered = [rows.find((r) => r.id === reservation.id) ?? rows[0]!, ...rows.filter((r) => r.id !== reservation.id)];

  return enqueueCheckout(service, {
    organizationId: notice.organizationId,
    actorUserId: notice.actorUserId,
    reservationGroupKey: groupKey,
    buildingRef: reservation.property_name,
    reservationIds: [...new Set(ordered.map((r) => r.id))],
    roomLabels: ordered.map((r) => r.room_label ?? ""),
    checkOutDate: reservation.check_out_date,
    sourceType: "reservation",
    sourceId: reservation.id,
  });
}

export function scheduleReservationCheckedOut(notice: ReservationCheckedOutNotice): void {
  scheduleNotificationSource(EVENT, () => notifyReservationCheckedOut(getSupabaseServiceClient(), notice));
}
