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
 * - 3순위 `reservation.cancelled`(0-I ①): 체크인이 오늘보다 뒤인 취소만, 그리고 취소 시각이 24시간 안일 때만(예전 취소 알림 자동화와
 *   같은 규칙 — 시각을 모르면 알리지 않는다). 직원이 방금 누른 수기 취소는 지금 일어난 일로 본다.
 *   「당일 취소」는 **채널에만** 같은 새 취소 규칙(24시간 · 시각 모름은 채널에 안 감 · 수기 취소는 바로) — 직원 알림은 예전 그대로 시각을 보지 않는다.
 * - 3순위 `reservation.new`(연결 묶음 3-b, 24a §3-3): 같은 배달에서 체크인이 회사 오늘보다 **뒤**인 새 확정 예약만 — 그 건물을 따라가기한
 *   사람 · 개인 설정에서 켠 사람(엔진). 오늘 체크인은 1순위 「당일 새 예약」 하나만(그 받는 사람이 3순위 볼 권한을 다 품는다), 지난 날짜는
 *   늦게 들어온 기록이라 알리지 않는다. 키는 예약마다 하나(`reservation_new:<예약>`).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ActivityChange } from "@/lib/activity-log-model";
import { cancelInstantOf } from "@/lib/automation/reservation-fields";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import { enqueueNotification, type EnqueueResult } from "@/lib/notifications/enqueue";
import { loadBuildingFollowers } from "@/lib/notifications/sources/activity-feed";
import { scheduleNotificationSource } from "@/lib/notifications/sources/run-after";
import { RESERVATION_FILTER_EVENT, parseReservationFilter, reservationMatchesFilter } from "@/lib/notifications/settings-model";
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
  /**
   * Beds24 배달로 우리 표에 처음 들어왔지만 예약 시각(`bookingTime`)이 없거나 `RESERVATION_NEW_BOOKING_WINDOW_MS` 보다 오래됨 —
   * 회사가 막 연결했거나 놓친 웹훅이 나중 수정으로 들어온 것. 3순위 「새 예약」만 막는다(당일 예약 판정은 그대로).
   */
  lateInsert?: boolean;
  actorUserId?: string | null;
};

export type PlannedReservationNotice = {
  eventKey: "reservation.same_day_new" | "reservation.same_day_cancel" | "reservation.checkin_date_changed" | "reservation.cancelled";
  dedupeKey: string;
  payload: { [key: string]: string };
};

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const dateOf = (value: unknown): string | null => (typeof value === "string" && DATE_KEY.test(value) ? value : null);

function placeOf(notice: ReservationNotice, reservationId: string) {
  const building = notice.propertyName?.trim() ?? "";
  // 활동 로그의 방 이름은 「건물 방」을 합친 값 — 알림 글은 건물(번역) · 방을 따로 그린다.
  const room = notice.roomLabel && building && notice.roomLabel.startsWith(`${building} `)
    ? notice.roomLabel.slice(building.length + 1)
    : notice.roomLabel;
  return {
    reservationId,
    buildingName: building,
    roomLabel: room && room !== "(unknown)" ? room : "-",
  };
}

/** 3순위 「새 예약」으로 볼 Beds24 예약 시각 창 — 이보다 오래된 예약이 처음 들어오면 새 예약으로 알리지 않는다. */
export const RESERVATION_NEW_BOOKING_WINDOW_MS = 24 * 60 * 60 * 1000;

export type PlannedReservationNewNotice = {
  eventKey: "reservation.new";
  dedupeKey: string;
  payload: { [key: string]: string };
};

/** 순수 — 3순위 「새 예약」: 확정된 새 예약 중 체크인이 회사 오늘(`todayKey`)보다 뒤인 것만. */
export function planReservationNewNotice(notice: ReservationNotice, todayKey: string): PlannedReservationNewNotice | null {
  const reservationId = notice.reservationId;
  if (notice.kind !== "created" || !reservationId || notice.pendingInquiry || notice.lateInsert) return null;
  const checkIn = dateOf(notice.checkInDate);
  if (!checkIn || checkIn <= todayKey) return null;
  return {
    eventKey: "reservation.new",
    dedupeKey: `reservation_new:${reservationId}`,
    payload: { ...placeOf(notice, reservationId), checkInDate: checkIn },
  };
}

/** 순수 — 회사 오늘(`todayKey`) 기준으로 보낼 사건을 고른다. 없으면 null. */
export function planReservationNotice(notice: ReservationNotice, todayKey: string): PlannedReservationNotice | null {
  const reservationId = notice.reservationId;
  if (!reservationId || notice.pendingInquiry) return null;
  const place = placeOf(notice, reservationId);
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
    // 오늘 체크인이 아닌 취소는 3순위 「예약 취소」(0-I ① — 건물을 따라가는 사람 · 회사가 건 알림 채널).
    // 체크인이 지난 예약의 취소는 늦게 들어온 기록 — 알리지 않는다.
    if (!checkIn || checkIn < todayKey) return null;
    if (checkIn !== todayKey) {
      return {
        eventKey: "reservation.cancelled",
        dedupeKey: `reservation_cancelled:${reservationId}`,
        payload: { ...place, checkInDate: checkIn },
      };
    }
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

/** 「예약 취소」로 알릴 취소 시각 창 — 예전 취소 알림 자동화와 같다(24시간). */
export const RESERVATION_CANCEL_FRESH_MS = 24 * 60 * 60 * 1000;

/** 순수 — 취소 시각(원본의 `cancelTime`, 없으면 수정 시각)이 창 안인가. 시각을 모르면 false(예전 `isFreshCancellation` 과 같다). */
export function isFreshCancelInstant(rawPayload: unknown, now: Date): boolean {
  const raw = rawPayload && typeof rawPayload === "object" && !Array.isArray(rawPayload) ? (rawPayload as Record<string, unknown>) : {};
  const instant = cancelInstantOf(raw, true);
  if (!instant) return false;
  const at = Date.parse(instant);
  return Number.isFinite(at) && at >= now.getTime() - RESERVATION_CANCEL_FRESH_MS;
}

/**
 * 취소(「예약 취소」 · 「당일 취소」)를 알릴 만큼 새 취소인가. 직원이 방금 누른 취소(`actorUserId`)는 지금 일어난 일.
 * Beds24 배달은 예약 원본의 취소 시각으로 본다 — 매일 정합 끝 다시 읽기처럼 오래전에 취소된 예약이 늦게 지나가도 울리지 않는다.
 * 읽기 실패 · 시각 모름은 알리지 않는다.
 */
async function isFreshCancelNotice(service: Service, notice: ReservationNotice, now: Date): Promise<boolean> {
  if (notice.actorUserId) return true;
  const res = await service
    .from("reservations")
    .select("raw_payload")
    .eq("organization_id", notice.organizationId)
    .eq("id", notice.reservationId ?? "")
    .maybeSingle();
  if (res.error) {
    console.error("[notifications] reservation cancel freshness read failed", { code: res.error.code ?? "unknown" });
    return false;
  }
  return isFreshCancelInstant(res.data?.raw_payload, now);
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
  const today = zonedToday(timezone, now);
  const fresh = planReservationNewNotice(notice, today);
  if (fresh) return notifyReservationNew(service, notice, fresh, now);
  const plan = planReservationNotice(notice, today);
  if (!plan) return null;
  if (plan.eventKey === "reservation.cancelled" && !(await isFreshCancelNotice(service, notice, now))) return null;
  // 당일 취소: 직원 알림은 예전 그대로(시각을 보지 않는다). 채널에만 「방금 취소」 규칙 — 예전 취소 알림 자동화가 채널에 걸던 것.
  const skipChannels = plan.eventKey === "reservation.same_day_cancel" && !(await isFreshCancelNotice(service, notice, now));
  const catalog = notice.propertyName ? await getOrgBuildingCatalog(notice.organizationId) : null;
  const buildingId = catalog && notice.propertyName ? (catalog.lookup(notice.propertyName)?.id ?? null) : null;
  const followerUserIds =
    plan.eventKey === "reservation.cancelled" && buildingId
      ? await loadBuildingFollowers(service, notice.organizationId, buildingId, plan.eventKey)
      : undefined;
  return enqueueNotification(service, {
    organizationId: notice.organizationId,
    eventKey: plan.eventKey,
    actorUserId: notice.actorUserId ?? null,
    followerUserIds,
    buildingId,
    buildingUnknown: plan.eventKey === "reservation.cancelled" && !buildingId ? true : undefined,
    href: "/mobile/calendar",
    sourceType: "reservation",
    sourceId: notice.reservationId,
    dedupeKey: plan.dedupeKey,
    payload: plan.payload,
    skipChannels: skipChannels || undefined,
    now,
  });
}

async function notifyReservationNew(
  service: Service,
  notice: ReservationNotice,
  plan: PlannedReservationNewNotice,
  now: Date,
): Promise<EnqueueResult> {
  // 건물 목록을 못 읽거나 건물을 못 찾으면 건물 모름 — 건물 범위로 줄인 사람에게 새지 않게(엔진 `buildingUnknown`).
  const catalog = notice.propertyName
    ? await getOrgBuildingCatalog(notice.organizationId).catch((error: unknown) => {
        console.error("[notifications] reservation.new building catalog read failed", {
          error: error instanceof Error ? error.message : String(error),
        });
        return null;
      })
    : null;
  const building = catalog && notice.propertyName ? catalog.lookup(notice.propertyName) : null;
  const followerUserIds = building
    ? await loadBuildingFollowers(service, notice.organizationId, building.id, plan.eventKey)
    : [];
  const excludeUserIds = await reservationFilterExclusions(service, notice.organizationId, plan.payload.reservationId);
  return enqueueNotification(service, {
    organizationId: notice.organizationId,
    eventKey: plan.eventKey,
    actorUserId: notice.actorUserId ?? null,
    followerUserIds,
    excludeUserIds,
    buildingId: building?.id ?? null,
    buildingUnknown: !building,
    href: `/mobile/calendar?reservationId=${encodeURIComponent(plan.payload.reservationId)}`,
    sourceType: "reservation",
    sourceId: plan.payload.reservationId,
    dedupeKey: plan.dedupeKey,
    payload: plan.payload,
    now,
  });
}

/**
 * 새 예약 개인 조건(묶음 4-b, notification_preferences.filters) — 채널 · 최소 숙박 수가 안 맞는 사람. 조건을 둔 사람만 읽는다.
 * 읽기 실패(칸이 없는 DB 포함)면 아무도 빼지 않는다 — 놓치는 것보다 더 받는 쪽.
 */
async function reservationFilterExclusions(service: Service, organizationId: string, reservationId: string): Promise<string[]> {
  const prefs = await service
    .from("notification_preferences")
    .select("user_id, filters")
    .eq("organization_id", organizationId)
    .eq("event_key", RESERVATION_FILTER_EVENT)
    .not("filters", "is", null);
  if (prefs.error || !prefs.data?.length) return [];
  const reservation = await service
    .from("reservations")
    .select("source, check_in_date, check_out_date")
    .eq("organization_id", organizationId)
    .eq("id", reservationId)
    .maybeSingle();
  if (reservation.error || !reservation.data) return [];
  const facts = { source: reservation.data.source, checkIn: reservation.data.check_in_date, checkOut: reservation.data.check_out_date };
  return prefs.data.filter((row) => !reservationMatchesFilter(parseReservationFilter(row.filters), facts)).map((row) => row.user_id);
}

/** 예약 저장 뒤 응답 다음에(`after`) 넣는다 — 실패해도 예약 저장 · 웹훅 응답은 그대로(로그만). */
export function scheduleReservationNotice(notice: ReservationNotice): void {
  if (!notice.reservationId || notice.pendingInquiry) return;
  scheduleNotificationSource("reservation", () => notifyReservationNotice(getSupabaseServiceClient(), notice));
}
