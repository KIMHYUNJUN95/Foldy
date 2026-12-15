import "server-only";

/**
 * 당일 예약 알림 원본(연결 묶음 2, 24a §3-1) — `reservation.same_day_new` · `same_day_cancel` · `checkin_date_changed`.
 *
 * - 부르는 곳: `processBeds24WebhookBooking` 이 실제로 바뀐 배달(활동이 있는 결과 · 문의/요청 → 확정)을 돌려줄 때, 그리고 수기 취소
 *   (`submitReservationCancel`). 그 함수는 Beds24 웹훅 · 수기 예약 만들기 · 고치기 · 옮기기, 그리고 매일 정합 끝의 「확인 못 함」
 *   다시 읽기(`unverified-recheck.ts` — 웹훅이 이미 저장한 예약을 다시 확인하는 것, 새 폴링 아님)가 지난다. 다시 읽기가 늦게 바뀐 칸을
 *   찾으면 그때 울릴 수 있다(같은 키면 한 번). 문의/요청이 확정되는 배달은 「새 예약」으로 본다(키가 같아 두 번 안 남).
 * - 「당일」 = 회사 시간대(`organizations.timezone`)의 오늘. 새 예약 · 취소는 체크인 날짜가 오늘일 때, 체크인 날짜 바뀜은 바뀌기 전이나
 *   뒤가 오늘일 때.
 * - 받는 사람 = `cleaning.assign` ∪ `ops_calendar.write`(카탈로그, 건물 범위 적용) — 한 사람이 두 권한을 다 가져도 엔진이 한 번만 넣는다.
 *   수기 예약은 바꾼 사람이 빠진다.
 * - 같은 사건(같은 예약 · 같은 날짜 변경)은 키로 한 번 — 수기 저장 뒤 같은 내용 웹훅이 다시 와도(바뀐 칸 없음) 다시 울리지 않는다.
 * - 알림에는 건물(정규 이름) · 방 · 날짜만 — 손님 이름은 싣지 않는다(잠금 화면 푸시).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ActivityChange } from "@/lib/activity-log-model";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import { enqueueNotification, type EnqueueResult } from "@/lib/notifications/enqueue";
import { scheduleNotificationSource } from "@/lib/notifications/sources/run-after";
import { readOrgLocale } from "@/lib/org-locale";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Database } from "@/types/database";
import { zonedToday } from "@/lib/zoned-date";

type Service = SupabaseClient<Database>;

export type ReservationNotice = {
  organizationId: string;
  kind: "created" | "updated" | "cancelled";
  reservationId: string | null | undefined;
  propertyName: string | null;
  roomLabel: string | null;
  checkInDate: string | null;
  changes?: readonly ActivityChange[];
  /** Beds24 문의 · 예약 요청(확정 전) — 알리지 않는다. */
  pendingInquiry?: boolean;
  actorUserId?: string | null;
};

export type PlannedReservationNotice = {
  eventKey: "reservation.same_day_new" | "reservation.same_day_cancel" | "reservation.checkin_date_changed";
  dedupeKey: string;
  payload: { [key: string]: string };
};

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const dateOf = (value: unknown): string | null => (typeof value === "string" && DATE_KEY.test(value) ? value : null);

/** 순수 — 회사 오늘(`todayKey`) 기준으로 보낼 사건을 고른다. 없으면 null. */
export function planReservationNotice(notice: ReservationNotice, todayKey: string): PlannedReservationNotice | null {
  const reservationId = notice.reservationId;
  if (!reservationId || notice.pendingInquiry) return null;
  const building = notice.propertyName?.trim() ?? "";
  // 활동 로그의 방 이름은 「건물 방」을 합친 값 — 알림 글은 건물(번역) · 방을 따로 그린다.
  const room = notice.roomLabel && building && notice.roomLabel.startsWith(`${building} `)
    ? notice.roomLabel.slice(building.length + 1)
    : notice.roomLabel;
  const place = {
    reservationId,
    buildingName: building,
    roomLabel: room && room !== "(unknown)" ? room : "-",
  };
  const checkIn = dateOf(notice.checkInDate);
  if (notice.kind === "created") {
    if (checkIn !== todayKey) return null;
    return {
      eventKey: "reservation.same_day_new",
      dedupeKey: `reservation_same_day_new:${reservationId}`,
      payload: { ...place, checkInDate: checkIn },
    };
  }
  if (notice.kind === "cancelled") {
    if (checkIn !== todayKey) return null;
    return {
      eventKey: "reservation.same_day_cancel",
      dedupeKey: `reservation_same_day_cancel:${reservationId}`,
      payload: { ...place, checkInDate: checkIn },
    };
  }
  const change = (notice.changes ?? []).find((c) => c.field === "check_in_date");
  const fromDate = dateOf(change?.before);
  const toDate = dateOf(change?.after);
  if (!fromDate || !toDate || fromDate === toDate || (fromDate !== todayKey && toDate !== todayKey)) return null;
  return {
    eventKey: "reservation.checkin_date_changed",
    dedupeKey: `reservation_checkin_date_changed:${reservationId}:${fromDate}:${toDate}`,
    payload: { ...place, fromDate, toDate },
  };
}

export async function notifyReservationNotice(
  service: Service,
  notice: ReservationNotice,
  options: { now?: Date } = {},
): Promise<EnqueueResult | null> {
  const now = options.now ?? new Date();
  // 키 · 날짜가 안 맞으면 회사 시간대를 읽지 않는다(웹훅 대부분은 당일이 아니다).
  if (!notice.reservationId || notice.pendingInquiry) return null;
  const { timezone } = await readOrgLocale(service, notice.organizationId);
  const plan = planReservationNotice(notice, zonedToday(timezone, now));
  if (!plan) return null;
  const catalog = notice.propertyName ? await getOrgBuildingCatalog(notice.organizationId) : null;
  return enqueueNotification(service, {
    organizationId: notice.organizationId,
    eventKey: plan.eventKey,
    actorUserId: notice.actorUserId ?? null,
    buildingId: catalog && notice.propertyName ? (catalog.lookup(notice.propertyName)?.id ?? null) : null,
    href: "/mobile/calendar",
    sourceType: "reservation",
    sourceId: notice.reservationId,
    dedupeKey: plan.dedupeKey,
    payload: plan.payload,
    now,
  });
}

/** 예약 저장 뒤 응답 다음에(`after`) 넣는다 — 실패해도 예약 저장 · 웹훅 응답은 그대로(로그만). */
export function scheduleReservationNotice(notice: ReservationNotice): void {
  if (!notice.reservationId || notice.pendingInquiry) return;
  scheduleNotificationSource("reservation same day", () => notifyReservationNotice(getSupabaseServiceClient(), notice));
}
