import "server-only";

import {
  reservationIdOfRow,
  type ActivityDetailExtras,
  type ActivityDetailExtrasResult,
  type ActivityReservationExtras,
} from "@/lib/activity-log-detail-model";
import { getActivityLog } from "@/lib/activity-log-query";
import { normalizeReservationSource } from "@/lib/beds24/source-normalization";
import { getDictionary } from "@/lib/i18n";
import { canAccessOpsAdmin } from "@/lib/ops-admin";
import { getCalendarReservationNumbers } from "@/lib/reservation-display-id";
import { getReservationGuests } from "@/lib/reservation-guests";
import type { AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 로그 자세히를 열 때 덧붙여 읽는 것 — 예약 묶음(채널 번호 · 지금 상태 · 손님 · 객실 · 숙박 · 금액)과 기록한 직원의 지금 역할.
 *
 * - 줄은 `getActivityLog` 로 다시 읽는다 — `activity_log.view` · 민감 키(required_capability) · 회사 거르기를 목록과 같은 규칙으로
 *   한 번 더 건다. 못 읽으면 `not_found`(있는지 여부도 알리지 않는다).
 * - 예약 · 멤버십 조회는 늘 `organization_id = session.organization.id` 로 좁힌다.
 * - 권한 없는 칸은 **서버에서 뺀다**: 손님 이름 · 인원 = `ops_admin.access`(판매 캘린더 예약 상세에서 손님을 보는 사람) 또는
 *   `guest_messages.view`(손님 메시지를 보는 사람), 금액 = `ops_admin.access`(판매 · 매출을 보는 사람).
 * 설계: docs/product/57-activity-log.md §5 「자세히」.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const RESERVATION_DETAIL_SELECT =
  "id, status, source, guest_name, check_in_date, check_out_date, property_name, room_label, last_known_amount, source_reservation_id, raw_payload";

export type ReservationDetailSource = {
  id: string;
  status: string;
  source: string | null;
  guest_name: string | null;
  check_in_date: string;
  check_out_date: string;
  property_name: string;
  room_label: string;
  last_known_amount: number | null;
  source_reservation_id: string;
  raw_payload: unknown;
};

export function canSeeActivityGuest(session: Pick<AppSession, "capabilities">): boolean {
  return session.capabilities.includes("ops_admin.access") || session.capabilities.includes("guest_messages.view");
}

export function canSeeActivityAmount(session: AppSession): boolean {
  return canAccessOpsAdmin(session);
}

function rawText(raw: Record<string, unknown>, key: string): string | null {
  const value = raw[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** 「건물 객실」 — 객실 이름에 이미 건물 이름이 들어 있으면(정규화된 이름) 그대로. */
export function roomPlaceOf(propertyName: string | null, roomLabel: string | null): string {
  const property = (propertyName ?? "").trim();
  const room = (roomLabel ?? "").trim();
  if (!property) return room;
  if (!room) return property;
  return room.startsWith(property) ? room : `${property} ${room}`;
}

/** 순수 — 예약 행 → 묶음. 권한 없는 칸은 키째 뺀다. 원본(raw_payload)은 밖으로 내보내지 않는다. */
export function buildActivityReservationExtras(
  row: ReservationDetailSource,
  access: { guest: boolean; amount: boolean },
): ActivityReservationExtras {
  const raw = row.raw_payload && typeof row.raw_payload === "object" && !Array.isArray(row.raw_payload) ? (row.raw_payload as Record<string, unknown>) : {};
  const numbers = getCalendarReservationNumbers({ raw_payload: raw, source_reservation_id: row.source_reservation_id });
  const normalized = normalizeReservationSource(rawText(raw, "referer") ?? rawText(raw, "channel") ?? row.source);
  const channelKey = normalized === "Airbnb" ? "airbnb" : normalized === "Booking.com" ? "booking" : "manual";
  // 「beds24」 = 출처가 비어 있던 것, 「Direct」 = 직접 예약 — 둘 다 화면이 사전 말로 그린다.
  const channelName = normalized === "beds24" || normalized === "Direct" ? null : normalized;
  const out: ActivityReservationExtras = {
    state: "found",
    channelName,
    channelKey,
    number: numbers.primary,
    beds24Id: numbers.beds24Id,
    status: row.status,
    roomLabel: roomPlaceOf(row.property_name, row.room_label),
    checkIn: row.check_in_date,
    checkOut: row.check_out_date,
  };
  if (access.guest) {
    const guests = getReservationGuests(raw);
    out.guestName = (row.guest_name ?? "").trim();
    out.adults = guests.adults;
    out.children = guests.children;
  }
  if (access.amount) out.amount = typeof row.last_known_amount === "number" && Number.isFinite(row.last_known_amount) ? row.last_known_amount : null;
  return out;
}

type Deps = {
  getLog: typeof getActivityLog;
  // 테스트가 가짜 클라이언트를 넣는다(supabase-js 빌더의 아주 작은 부분만 쓴다).
  client: () => { from: (table: string) => unknown };
};

const defaultDeps: Deps = { getLog: getActivityLog, client: () => getSupabaseServiceClient() };

type EqBuilder = { eq: (column: string, value: string) => EqBuilder; maybeSingle: () => PromiseLike<{ data: unknown; error: unknown }> };
type SelectBuilder = { select: (columns: string) => EqBuilder };

async function readReservation(deps: Deps, organizationId: string, id: string): Promise<ReservationDetailSource | null | "error"> {
  const query = (deps.client().from("reservations") as SelectBuilder)
    .select(RESERVATION_DETAIL_SELECT)
    .eq("organization_id", organizationId)
    .eq("id", id);
  const { data, error } = await query.maybeSingle();
  if (error) return "error";
  return (data as ReservationDetailSource | null) ?? null;
}

async function readActorRole(deps: Deps, organizationId: string, userId: string): Promise<string | null> {
  const query = (deps.client().from("memberships") as SelectBuilder)
    .select("role")
    .eq("organization_id", organizationId)
    .eq("user_id", userId);
  const { data, error } = await query.maybeSingle();
  if (error || !data) return null;
  const role = (data as { role?: unknown }).role;
  return typeof role === "string" ? role : null;
}

export async function loadActivityDetailExtras(session: AppSession, logId: string, deps: Deps = defaultDeps): Promise<ActivityDetailExtrasResult> {
  if (!session.organization?.id || !session.capabilities.includes("activity_log.view")) return { ok: false, reason: "forbidden" };
  if (typeof logId !== "string" || !UUID_RE.test(logId)) return { ok: false, reason: "not_found" };
  const row = await deps.getLog(session, logId, { reservationLinks: "always" });
  if (!row) return { ok: false, reason: "not_found" };
  const organizationId = session.organization.id;
  const isReservation = row.feature === "reservations";
  const reservationId = isReservation ? reservationIdOfRow(row) : null;
  const [reservation, role] = await Promise.all([
    reservationId ? readReservation(deps, organizationId, reservationId) : Promise.resolve(null),
    row.actor_kind === "user" && row.actor_user_id ? readActorRole(deps, organizationId, row.actor_user_id) : Promise.resolve(null),
  ]);
  if (reservation === "error") return { ok: false, reason: "error" };
  const roles = getDictionary(session.user.preferredLanguage).roles as Record<string, string>;
  const extras: ActivityDetailExtras = {
    actorRole: role ? (roles[role] ?? null) : null,
    reservation: !isReservation
      ? null
      : reservation
        ? buildActivityReservationExtras(reservation, { guest: canSeeActivityGuest(session), amount: canSeeActivityAmount(session) })
        : { state: "missing" },
  };
  return { ok: true, extras };
}
