import type { SupabaseClient } from "@supabase/supabase-js";
import { withUnverifiedMarker } from "@/lib/beds24/unverified-marker";
import { after } from "next/server";
import {
  beds24LastNightToCheckout,
  isLikelyNumericRoomLabel,
  readBeds24ExternalRoomId,
  readBeds24String,
  toBeds24IsoDate,
  type Beds24JsonRecord,
} from "@/lib/beds24/booking-payload";
import { syncBeds24InventoryMinimumStayThrottled } from "@/lib/beds24/inventory-sync";
import {
  cancelReservationRowsByOriginalBookingId,
  finalizeCancelledBookingConsistency,
  findReservationRowsByOriginalBookingId,
} from "@/lib/beds24/reservation-lookup";
import {
  chooseStoredReservationId,
  isSameBeds24Booking,
  readBeds24OwnBookingId,
  toOriginalReservationId,
} from "@/lib/beds24/reservation-id";
import { recoverReservationRoomLabelById } from "@/lib/beds24/reservations-backfill";
import {
  isPendingBeds24Inquiry,
  isPendingBeds24InquiryStatus,
  resolveReservationStatusFromBeds24Record,
} from "@/lib/beds24/reservation-status";
import {
  RESERVATION_NEW_BOOKING_WINDOW_MS,
  scheduleReservationNotice,
  type ReservationNotice,
} from "@/lib/notifications/sources/reservations";
import { scheduleCleaningRoomCancelled } from "@/lib/notifications/sources/cleaning";
import { scheduleReservationCheckedOut } from "@/lib/notifications/sources/checkout";
import { extractBeds24RoomSyncFields, syncBeds24PropertyAndRoom } from "@/lib/beds24/room-sync";
import { normalizeReservationSource } from "@/lib/beds24/source-normalization";
import { guestCountryColumns } from "@/lib/guest-country";
import type { Database } from "@/types/database";
import { signalBeds24Change } from "@/lib/beds24/live-signal";
import { reservationFieldChanges, type ActivityChange } from "@/lib/activity-log-model";
import {
  pickWebhookOrganizationId,
  readMappedOrganizationIds,
  readRoomOrganizationIds,
  type WebhookOrganizationPin,
} from "@/lib/beds24/webhook-organization";

/** 활동 로그 대상 방 — 「건물 방」(정규 이름, 화면이 번역). 방을 모르면 null. */
function activityPlaceLabel(propertyName: string | null | undefined, roomLabel: string): string | null {
  if (!roomLabel || roomLabel === "(unknown)") return null;
  const building = propertyName?.trim();
  return building && !roomLabel.startsWith(`${building} `) ? `${building} ${roomLabel}` : roomLabel;
}

export type WebhookBookingActivity = {
  organizationId: string;
  kind: "created" | "updated" | "cancelled";
  guestName: string | null;
  roomLabel: string | null;
  checkInDate: string | null;
  checkOutDate: string | null;
  /** 변경(updated)일 때 저장돼 있던 값과 실제로 다른 칸만. 비어 있으면 활동을 남기지 않는다. */
  changes?: ActivityChange[];
  /** 건물 정규 이름(프로퍼티 마스터 우선) — 당일 예약 알림의 건물 범위용. */
  propertyName?: string | null;
};

export type ProcessWebhookBookingResult =
  | {
      ok: true;
      mode:
        | "upserted"
        | "cancelled_existing_rows"
        | "cancelled_fallback_upsert"
        | "cancelled_no_local_row";
      sourceReservationId: string;
      originalReservationId: string;
      mappedStatus: Database["public"]["Enums"]["reservation_status"];
      reservationId?: string;
      updatedRows?: number;
      cleanedRows?: number;
      roomLabelResolvedFrom?: "payload" | "room_master" | "recovery" | "unknown_fallback";
      roomSync?: {
        propertyId: string | null;
        roomId: string | null;
        roomStatus: string | null;
        skipped: string[];
      };
      /** 활동 로그용(docs/product/57) — 무엇이 바뀌었는지 · 어느 회사. 웹훅 처리기가 응답 뒤에 한 번에 남긴다. */
      activity?: WebhookBookingActivity;
      /** 확정된 적 없는 문의 · 예약 요청이 이번 배달로 취소(거절 · 만료)됨 — 당일 취소 알림을 보내지 않는다(활동 로그는 남김). */
      cancelledPendingInquiry?: boolean;
      /** 문의 · 예약 요청이던 예약이 이번 배달로 확정됨 — 당일 예약 알림은 「새 예약」으로 본다(활동 로그와 별개). */
      confirmedFromInquiry?: Pick<WebhookBookingActivity, "organizationId" | "propertyName" | "roomLabel" | "checkInDate">;
    }
  | {
      /** 저장된 것보다 오래된 배달(`modifiedTime`) — 덮어쓰지 않고 건너뛴다(`webhook-booking-guard.ts`). */
      ok: true;
      mode: "skipped_stale";
      sourceReservationId: string;
      originalReservationId: string;
      mappedStatus: Database["public"]["Enums"]["reservation_status"];
      reservationId?: undefined;
    }
  | {
      ok: false;
      mode:
        | "missing_required_fields"
        | "upsert_failed"
        | "verify_not_found"
        | "over_delivery_cap";
      sourceReservationId: string | null;
      missing?: string[];
      error?: string;
    };

/**
 * 응답 뒤로 미룬다(`after()`). 요청 밖(스크립트 · 테스트)에서 불리면 `after()` 가 던지므로 그때는 바로 기다린다.
 */
async function runAfterResponse(label: string, task: () => Promise<unknown>) {
  const guarded = async () => {
    try {
      await task();
    } catch (error) {
      console.error(`[beds24/webhook] deferred ${label} failed`, error);
    }
  };
  try {
    after(guarded);
  } catch {
    await guarded();
  }
}

function sanitizeRawPayload(value: unknown) {
  try {
    return JSON.parse(JSON.stringify(value)) as Database["public"]["Tables"]["reservations"]["Insert"]["raw_payload"];
  } catch {
    return {};
  }
}

async function resolveRoomLabel(params: {
  supabase: SupabaseClient<Database>;
  organizationId: string;
  payload: Beds24JsonRecord;
  syncFields: ReturnType<typeof extractBeds24RoomSyncFields>;
}) {
  const payloadRoomLabelRaw = readBeds24String(params.payload, [
    "unitName",
    "unit_name",
    "unitLabel",
    "unit_label",
    "roomName",
    "room_name",
    "roomLabel",
    "room",
  ]);
  const payloadRoomLabel =
    payloadRoomLabelRaw && !isLikelyNumericRoomLabel(payloadRoomLabelRaw) ? payloadRoomLabelRaw : null;

  const externalRoomId = readBeds24ExternalRoomId(params.payload) ?? params.syncFields.externalRoomId;
  let resolvedRoomLabel = payloadRoomLabel ?? params.syncFields.roomLabel;
  let resolvedFromValue: "payload" | "room_master" | "unknown_fallback" = payloadRoomLabel
    ? "payload"
    : "unknown_fallback";

  if (externalRoomId) {
    const existingRoomResult = await params.supabase
      .from("rooms")
      .select("room_label")
      .eq("organization_id", params.organizationId)
      .eq("external_room_id", externalRoomId)
      .limit(1)
      .maybeSingle();

    const existingRoom = existingRoomResult.data as { room_label: string } | null;
    if (existingRoom?.room_label) {
      resolvedRoomLabel = existingRoom.room_label;
      params.syncFields.roomLabel = existingRoom.room_label;
      params.syncFields.externalRoomId = externalRoomId;
      resolvedFromValue = "room_master";
    }
  }

  return {
    payloadRoomLabel,
    externalRoomId,
    resolvedRoomLabel,
    resolvedFromValue,
  };
}

/**
 * 같은 Beds24 예약의 **옛 방** 행을 지운다 (방 이동·`(unknown)` 정리).
 *
 * 「같은 예약」은 Beds24 자기 예약번호로만 판단한다 (2026-10-01). 채널 번호(`apiReference`)만
 * 같은 행은 그룹 예약의 다른 방이라 절대 지우지 않는다 — 예전엔 그걸 지워서 다객실 예약이 마지막
 * 웹훅의 방 하나로 쪼그라들었다.
 */
async function deleteStaleRowsForSameBooking(params: {
  supabase: SupabaseClient<Database>;
  organizationId: string;
  originalId: string;
  beds24BookingId: string | null;
  keepReservationId: string;
}) {
  const keptRow = await params.supabase
    .from("reservations")
    .select("source_reservation_id")
    .eq("id", params.keepReservationId)
    .maybeSingle();
  const keepStoredReservationId =
    (keptRow.data as { source_reservation_id: string } | null)?.source_reservation_id ?? null;

  const relatedRows = await findReservationRowsByOriginalBookingId(
    params.supabase,
    params.organizationId,
    params.originalId,
    { beds24BookingId: params.beds24BookingId },
  );

  for (const staleRow of relatedRows) {
    if (staleRow.id === params.keepReservationId) continue;
    if (keepStoredReservationId && staleRow.source_reservation_id === keepStoredReservationId) continue;
    if (!isSameBeds24Booking(staleRow.bookingId, params.beds24BookingId)) continue;

    const isUnknownRow =
      staleRow.room_label === "(unknown)" || staleRow.source_reservation_id.includes("::room::(unknown)");
    const isActiveDuplicate =
      staleRow.status === "confirmed" ||
      staleRow.status === "checked_in" ||
      staleRow.status === "checked_out";

    if (!isUnknownRow && !isActiveDuplicate) continue;

    console.warn("[beds24/webhook] dedup: deleting stale row for same booking", {
      staleId: staleRow.id,
      keptId: params.keepReservationId,
      originalId: params.originalId,
      staleSourceReservationId: staleRow.source_reservation_id,
      staleStatus: staleRow.status,
    });
    await params.supabase.from("reservations").delete().eq("id", staleRow.id);
  }
}

async function processCancelledWebhookBooking(params: {
  supabase: SupabaseClient<Database>;
  organizationId: string;
  sourceReservationId: string;
  originalReservationId: string;
  beds24BookingId: string | null;
  source: string;
  sanitizedPayload: Database["public"]["Tables"]["reservations"]["Insert"]["raw_payload"];
  payload: Beds24JsonRecord;
  storedRoomLabel: string;
  propertyName: string | null;
  guestName: string | null;
  checkInDate: string | null;
  checkOutDate: string | null;
  roomSync: {
    propertyId: string | null;
    roomId: string | null;
    roomStatus: string | null;
    skipped: string[];
  };
}): Promise<{ result: ProcessWebhookBookingResult; statusChanged: boolean }> {
  const cancelledExisting = await cancelReservationRowsByOriginalBookingId({
    organizationId: params.organizationId,
    sourceReservationId: params.sourceReservationId,
    beds24BookingId: params.beds24BookingId,
    supabase: params.supabase,
    rawPayload: params.sanitizedPayload,
  });

  const finalized = await finalizeCancelledBookingConsistency({
    organizationId: params.organizationId,
    sourceReservationId: params.sourceReservationId,
    beds24BookingId: params.beds24BookingId,
    supabase: params.supabase,
    rawPayload: params.sanitizedPayload,
  });

  const hadLocalImpact =
    cancelledExisting.updatedRows > 0 ||
    finalized.activeCleaned > 0 ||
    finalized.staleRemoved > 0;

  if (hadLocalImpact) {
    // 활동 로그 대표 id — 정합성 점검이 지운 행은 쓰지 않는다(audit_logs target_id 는 고칠 수 없다).
    const primary = cancelledExisting.primaryReservationId;
    const linkedReservationId =
      primary && !finalized.removedIds.includes(primary) ? primary : finalized.keptReservationId;
    return {
      result: {
        ok: true,
        mode: "cancelled_existing_rows",
        sourceReservationId: params.sourceReservationId,
        originalReservationId: params.originalReservationId,
        mappedStatus: "cancelled",
        ...(linkedReservationId ? { reservationId: linkedReservationId } : {}),
        updatedRows: cancelledExisting.updatedRows + finalized.activeCleaned,
        cleanedRows: finalized.activeCleaned + finalized.staleRemoved,
        ...(cancelledExisting.pendingInquiryOnly ? { cancelledPendingInquiry: true } : {}),
        roomSync: params.roomSync,
      },
      // 재배달(이미 취소된 행만 다시 덮음)이면 상태가 바뀌지 않았다 → 활동 줄을 또 남기지 않는다.
      statusChanged: cancelledExisting.statusChangedRows > 0 || finalized.activeCleaned > 0,
    };
  }

  if (!params.checkInDate || !params.checkOutDate || !params.guestName || !params.propertyName) {
    console.warn("[beds24/webhook] cancel: sparse payload with no local rows", {
      sourceReservationId: params.originalReservationId,
      hasCheckIn: !!params.checkInDate,
      hasCheckOut: !!params.checkOutDate,
      hasGuest: !!params.guestName,
      hasProperty: !!params.propertyName,
    });
    return {
      result: {
        ok: true,
        mode: "cancelled_no_local_row",
        sourceReservationId: params.sourceReservationId,
        originalReservationId: params.originalReservationId,
        mappedStatus: "cancelled",
        updatedRows: 0,
        cleanedRows: 0,
        roomSync: params.roomSync,
      },
      statusChanged: false,
    };
  }

  const upsertResult = await upsertReservationByBookingIdentity({
    supabase: params.supabase,
    organizationId: params.organizationId,
    source: params.source,
    sourceReservationId: params.sourceReservationId,
    beds24BookingId: params.beds24BookingId,
    storedRoomLabel: params.storedRoomLabel,
    propertyName: params.propertyName,
    guestName: params.guestName,
    checkInDate: params.checkInDate,
    checkOutDate: params.checkOutDate,
    status: "cancelled",
    rawPayload: params.sanitizedPayload,
  });

  const saved = upsertResult.saved;
  if (upsertResult.error || !saved?.id) {
    console.error("[beds24/webhook] cancelled fallback upsert failed", upsertResult.error);
    return {
      result: {
        ok: false,
        mode: "upsert_failed",
        sourceReservationId: params.sourceReservationId,
        error: upsertResult.error?.message ?? "upsert_failed",
      },
      statusChanged: false,
    };
  }

  const postFinalized = await finalizeCancelledBookingConsistency({
    organizationId: params.organizationId,
    sourceReservationId: params.sourceReservationId,
    beds24BookingId: params.beds24BookingId,
    supabase: params.supabase,
    rawPayload: params.sanitizedPayload,
    keepReservationId: saved.id,
  });

  return {
    result: {
      ok: true,
      mode: "cancelled_fallback_upsert",
      sourceReservationId: params.sourceReservationId,
      originalReservationId: params.originalReservationId,
      mappedStatus: "cancelled",
      reservationId: saved.id,
      updatedRows: 1,
      cleanedRows: postFinalized.activeCleaned + postFinalized.staleRemoved,
      roomSync: params.roomSync,
    },
    // 새로 넣었거나(처음 보는 예약이 취소로 옴) 살아 있던 행을 취소로 바꿨을 때만.
    statusChanged: upsertResult.mode === "inserted" || upsertResult.changes.some((change) => change.field === "status"),
  };
}

async function upsertReservationByBookingIdentity(params: {
  supabase: SupabaseClient<Database>;
  organizationId: string;
  source: string;
  sourceReservationId: string;
  beds24BookingId: string | null;
  storedRoomLabel: string;
  propertyName: string;
  guestName: string;
  checkInDate: string;
  checkOutDate: string;
  status: Database["public"]["Enums"]["reservation_status"];
  rawPayload: Database["public"]["Tables"]["reservations"]["Insert"]["raw_payload"];
}) {
  // 같은 채널 번호의 행을 모두 보고 키를 고른다 — 같은 방을 **다른 Beds24 예약**(그룹 형제)이
  // 이미 쓰고 있으면 덮어쓰지 않고 `::bid::` 꼬리표 키로 따로 저장한다(`chooseStoredReservationId`).
  const siblingRows = await findReservationRowsByOriginalBookingId(
    params.supabase,
    params.organizationId,
    params.sourceReservationId,
  );
  const storedReservationId = chooseStoredReservationId({
    sourceReservationId: params.sourceReservationId,
    roomLabel: params.storedRoomLabel,
    bookingId: params.beds24BookingId,
    existingRows: siblingRows,
  });

  const existing =
    siblingRows.find(
      (row) =>
        row.source_reservation_id === storedReservationId &&
        isSameBeds24Booking(row.bookingId, params.beds24BookingId),
    ) ?? null;
  // 활동 로그 「전 → 후」 — 같은 키 행이 없어도 같은 Beds24 예약의 다른 키 행(방을 옮겨 키가 바뀐 경우)과 비교한다.
  const previous =
    existing ??
    siblingRows.find((row) => row.bookingId !== null && isSameBeds24Booking(row.bookingId, params.beds24BookingId)) ??
    null;
  const changes = previous
    ? reservationFieldChanges(previous, {
        room_label: params.storedRoomLabel,
        guest_name: params.guestName,
        check_in_date: params.checkInDate,
        check_out_date: params.checkOutDate,
        status: params.status,
      })
    : [];
  // 문의 · 예약 요청이던 예약이 확정으로 바뀐 배달 — 당일 예약 알림에서는 「새 예약」이다(우리 상태 칸은 둘 다 confirmed 일 수 있음).
  const wasPendingInquiry = isPendingBeds24InquiryStatus(previous?.rawStatus ?? null);
  const reservationFields = {
    property_name: params.propertyName,
    room_label: params.storedRoomLabel,
    guest_name: params.guestName,
    check_in_date: params.checkInDate,
    check_out_date: params.checkOutDate,
    status: params.status,
    raw_payload: params.rawPayload,
    // 약한 근거 · 빈 값은 DB 트리거가 막는다. 방을 옮겨 줄이 새로 생기면 옛 줄의 나라도 트리거가 이어준다.
    ...guestCountryColumns(params.rawPayload),
  };

  if (existing?.id) {
    const updateResult = await params.supabase
      .from("reservations")
      .update(reservationFields)
      .eq("id", existing.id)
      .eq("organization_id", params.organizationId)
      .select("id")
      .single();

    return {
      saved: updateResult.data as { id: string } | null,
      error: updateResult.error,
      mode: "updated_existing" as const,
      preservedSource: existing.source,
      changes,
      wasPendingInquiry,
    };
  }

  const upsertResult = await params.supabase
    .from("reservations")
    .upsert(
      {
        source: params.source,
        source_reservation_id: storedReservationId,
        ...reservationFields,
        organization_id: params.organizationId,
      },
      { onConflict: "organization_id,source,source_reservation_id" },
    )
    .select("id")
    .single();

  return {
    saved: upsertResult.data as { id: string } | null,
    error: upsertResult.error,
    mode: (previous ? "moved_existing" : "inserted") as "moved_existing" | "inserted",
    preservedSource: params.source,
    changes,
    wasPendingInquiry,
  };
}

/**
 * 조직은 **우리 DB 매핑**이 정한다. 페이로드의 조직 id 는 믿지 않는다(`webhook-organization.ts`).
 * `pinOrganization` = 연결 주소(0-C-2a) — 연결 줄의 회사만. 같은 회사 매핑이거나 매핑 없이 연결이 본 숙소 번호일 때만,
 * 그 밖은 null(쓰지 않음 · 숙소 자동 생성 없음) + 코드만 로그.
 */
export async function resolveWebhookOrganizationId(params: {
  payload: Beds24JsonRecord;
  organizationIdDefault: string | null;
  supabase: SupabaseClient<Database>;
  syncFields?: ReturnType<typeof extractBeds24RoomSyncFields>;
  pinOrganization?: WebhookOrganizationPin;
}): Promise<string | null> {
  const syncFields = params.syncFields ?? extractBeds24RoomSyncFields(params.payload);
  const externalRoomId = readBeds24ExternalRoomId(params.payload) ?? syncFields.externalRoomId;
  const mappedOrganizationIds = await readMappedOrganizationIds(params.supabase, {
    externalPropertyId: syncFields.externalPropertyId,
    externalRoomId,
  });
  if (!params.pinOrganization) {
    return pickWebhookOrganizationId({ fallbackOrganizationId: params.organizationIdDefault, mappedOrganizationIds });
  }
  // 연결 주소: 숙소 매핑이 있으면 방을 읽지 않는 `readMappedOrganizationIds` 와 따로 방 번호의 주인도 본다.
  let roomOrganizationIds: string[];
  try {
    roomOrganizationIds = await readRoomOrganizationIds(params.supabase, externalRoomId);
  } catch {
    console.warn("[beds24/webhook] pinned_room_read_failed");
    return null;
  }
  const organizationId = pickWebhookOrganizationId({
    pinned: { propertyIds: params.pinOrganization.propertyIds, externalPropertyId: syncFields.externalPropertyId, roomOrganizationIds },
    fallbackOrganizationId: params.organizationIdDefault,
    mappedOrganizationIds,
  });
  if (!organizationId) {
    const fallback = params.organizationIdDefault?.trim();
    const roomElsewhere = Boolean(fallback) && roomOrganizationIds.some((id) => id !== fallback);
    console.warn(roomElsewhere ? "[beds24/webhook] pinned_room_other_organization" : "[beds24/webhook] pinned_property_not_allowed");
  }
  return organizationId;
}

export function readWebhookSourceReservationId(payload: Beds24JsonRecord): string | null {
  return readBeds24String(payload, [
    "bookId",
    "book_id",
    "apiReference",
    "api_reference",
    "reservationId",
    "reservation_id",
    "bookingId",
    "booking_id",
    "id",
  ]);
}

export function readWebhookStayDates(payload: Beds24JsonRecord): {
  checkInDate: string | null;
  checkOutDate: string | null;
} {
  const checkInDate = toBeds24IsoDate(
    readBeds24String(payload, [
      "firstNight",
      "first_night",
      "checkIn",
      "check_in",
      "arrival",
      "arrivalDate",
      "startDate",
    ]),
  );
  const checkOutDate =
    beds24LastNightToCheckout(readBeds24String(payload, ["lastNight", "last_night"])) ??
    toBeds24IsoDate(
      readBeds24String(payload, ["checkOut", "check_out", "departure", "departureDate", "endDate"]),
    );
  return { checkInDate, checkOutDate };
}

type ProcessWebhookBookingParams = {
  payload: Beds24JsonRecord;
  organizationIdDefault: string | null;
  supabase: SupabaseClient<Database>;
  /** Beds24 에서 확인하지 못하고 본문으로 쓸 때만 — 저장 행에 「확인 못 함」 표시를 남긴다(`unverified-marker.ts`). */
  unverifiedAt?: string | null;
  /** 연결 주소(0-C-2a) — 연결 줄의 회사로 고정 · 연결이 본 숙소 번호. */
  pinOrganization?: WebhookOrganizationPin;
  /** false = env 토큰(기본 회사 Beds24 계정)을 쓰는 단계(최소숙박 읽기)를 건너뛴다 — 다른 회사 연결 주소. 기본 true. */
  envTokenAllowed?: boolean;
  /** 수기 예약(만들기 · 고치기 · 옮기기 · 취소)을 한 사람 — 당일 예약 알림에서 본인을 뺀다. 웹훅은 비움. */
  notificationActorUserId?: string | null;
};

/**
 * 저장 결과 → 당일 예약 알림 재료. 실제로 바뀐 배달(`activity`)이거나 문의 · 요청이 확정된 배달(`confirmedFromInquiry` —
 * 「새 예약」으로 본다, 키가 예약마다 하나라 두 번 울리지 않는다)일 때만. 확정된 적 없는 문의 · 요청의 취소(거절 · 만료)는
 * `pendingInquiry` 로 표시해 알리지 않는다.
 *
 * 3순위 「새 예약」 홍수 막기(`lateInsert`): Beds24 배달로 처음 들어온 예약은 Beds24 `bookingTime` 이 `now` 기준 창 안일 때만 새 예약 —
 * 회사가 막 연결했거나 놓친 웹훅이 나중 수정으로 와서 처음 저장되는 오래된 예약은 알리지 않는다(시각이 없으면 조용히 건너뜀).
 * 수기 만들기는 늘 새 예약, 문의 · 요청 → 확정은 확정 시점이 기준이라 예약 시각을 보지 않는다.
 */
export function reservationNoticeFromResult(
  result: ProcessWebhookBookingResult,
  params: Pick<ProcessWebhookBookingParams, "payload" | "notificationActorUserId">,
  now: number = Date.now(),
): ReservationNotice | null {
  if (!result.ok || result.mode === "skipped_stale") return null;
  const confirmed = result.confirmedFromInquiry;
  const activity = result.activity;
  const source = confirmed ?? activity;
  if (!source) return null;
  return {
    organizationId: source.organizationId,
    kind: confirmed ? "created" : activity!.kind,
    reservationId: result.reservationId,
    propertyName: source.propertyName ?? null,
    roomLabel: source.roomLabel,
    checkInDate: source.checkInDate,
    changes: confirmed ? undefined : activity!.changes,
    pendingInquiry: isPendingBeds24Inquiry(params.payload) || result.cancelledPendingInquiry === true,
    lateInsert: !confirmed && activity!.kind === "created" && !params.notificationActorUserId
      ? !isRecentBeds24Booking(params.payload, now)
      : undefined,
    actorUserId: params.notificationActorUserId ?? null,
  };
}

function isRecentBeds24Booking(payload: Beds24JsonRecord, now: number): boolean {
  const raw = payload.bookingTime;
  const bookedAt = typeof raw === "string" ? Date.parse(raw) : NaN;
  return Number.isFinite(bookedAt) && now - bookedAt <= RESERVATION_NEW_BOOKING_WINDOW_MS;
}

/**
 * 예약 한 건 저장(웹훅 · 수기 예약 공용). 실제로 바뀐 배달이면 응답 뒤에 예약 알림을 넣는다
 * (`src/lib/notifications/sources/reservations.ts` — 당일 예약 · 앞으로 체크인하는 새 예약(3순위)만, 나머지는 아무것도 안 한다). 취소면 배정 방이 사라졌는지도 본다
 * (`scheduleCleaningRoomCancelled`).
 */
export async function processBeds24WebhookBooking(params: ProcessWebhookBookingParams): Promise<ProcessWebhookBookingResult> {
  const result = await storeBeds24WebhookBooking(params);
  const notice = reservationNoticeFromResult(result, params);
  if (notice) scheduleReservationNotice(notice);
  // 확정된 예약이 실제로 취소된 배달만 — 그 방 배정이 사라졌으면 배정된 사람에게(문의 · 요청의 취소는 배정 대상이 아니었다).
  if (notice?.kind === "cancelled" && !notice.pendingInquiry && notice.reservationId) {
    scheduleCleaningRoomCancelled({ organizationId: notice.organizationId, reservationId: notice.reservationId, actorUserId: notice.actorUserId ?? null });
  }
  const checkedOut = checkedOutTransition(result);
  if (checkedOut) scheduleReservationCheckedOut({ ...checkedOut, actorUserId: params.notificationActorUserId ?? null });
  return result;
}

/** 이번 배달이 저장돼 있던 예약의 상태를 체크아웃으로 바꿨을 때만(처음 저장 · 같은 상태 재배달은 아님) — 체크아웃 완료 알림 길 2. */
export function checkedOutTransition(result: ProcessWebhookBookingResult): { organizationId: string; reservationId: string } | null {
  if (!result.ok || result.mode !== "upserted" || result.mappedStatus !== "checked_out" || !result.reservationId) return null;
  const activity = result.activity;
  if (!activity || activity.kind !== "updated" || !activity.changes?.some((change) => change.field === "status")) return null;
  return { organizationId: activity.organizationId, reservationId: result.reservationId };
}

async function storeBeds24WebhookBooking(params: ProcessWebhookBookingParams): Promise<ProcessWebhookBookingResult> {
  const { payload, supabase } = params;
  const sanitizedPayload = withUnverifiedMarker(sanitizeRawPayload(payload), params.unverifiedAt);

  const syncFields = extractBeds24RoomSyncFields(payload);
  const organizationId = await resolveWebhookOrganizationId({
    payload,
    organizationIdDefault: params.organizationIdDefault,
    supabase,
    syncFields,
    ...(params.pinOrganization ? { pinOrganization: params.pinOrganization } : {}),
  });

  const sourceReservationId = readWebhookSourceReservationId(payload);
  const { checkInDate, checkOutDate } = readWebhookStayDates(payload);

  const guestFirstName = readBeds24String(payload, ["guestFirstName", "guest_first_name", "firstName", "first_name"]);
  const guestLastName = readBeds24String(payload, ["guestLastName", "guest_last_name", "lastName", "last_name"]);
  const guestFullName = [guestFirstName, guestLastName].filter(Boolean).join(" ").trim();
  const guestName =
    (guestFullName.length > 0 ? guestFullName : null) ??
    readBeds24String(payload, ["guestName", "guest_name", "customerName", "customer_name", "name"]);

  // 페이로드에서 사람이 읽는 프로퍼티 이름만 읽는다. 원본 property id
  // (propId)는 여기서 일부러 대체값으로 쓰지 않는다 — 예약의
  // property_name 으로 쓰면 한 건물이 원본 id 건물("176431")로 중복 분리됐다.
  // 표준 이름은 아래 방 동기화 뒤에 프로퍼티 마스터에서 해석한다.
  const payloadPropertyName = readBeds24String(payload, [
    "propName",
    "prop_name",
    "propertyName",
    "property_name",
  ]);

  const source = normalizeReservationSource(
    readBeds24String(payload, ["referer", "source", "channel", "bookingSource", "booking_source"]) ?? "beds24",
  );
  const status = resolveReservationStatusFromBeds24Record(payload);
  const originalReservationId = sourceReservationId ? toOriginalReservationId(sourceReservationId) : null;
  // 「같은 예약인가」의 기준. `sourceReservationId` 는 채널 번호라 그룹 예약의 방들이 공유한다.
  const beds24BookingId = readBeds24OwnBookingId(payload);

  if (!organizationId || !sourceReservationId || !originalReservationId) {
    const missing = [
      !organizationId && "organizationId",
      !sourceReservationId && "sourceReservationId",
    ].filter(Boolean) as string[];

    console.warn("[beds24/webhook] skip:missing_required_fields", {
      sourceReservationId,
      missing,
      payloadKeys: Object.keys(payload),
    });

    return {
      ok: false,
      mode: "missing_required_fields",
      sourceReservationId,
      missing,
    };
  }

  const roomResolution = await resolveRoomLabel({
    supabase,
    organizationId,
    payload,
    syncFields,
  });

  syncFields.roomLabel =
    syncFields.roomLabel && !isLikelyNumericRoomLabel(syncFields.roomLabel) ? syncFields.roomLabel : null;

  const roomSync = await syncBeds24PropertyAndRoom(organizationId, syncFields, supabase);
  if (roomSync.skipped.length > 0) {
    console.log("[beds24/webhook] room sync skipped", roomSync.skipped);
  }

  // 최소숙박은 예약과 무관하다 — 응답 뒤에, 건물마다 10분에 한 번만 돈다(`inventory-sync.ts`).
  const externalPropertyIdForInventory = syncFields.externalPropertyId;
  if (params.envTokenAllowed !== false) {
    await runAfterResponse("inventory sync", () =>
      syncBeds24InventoryMinimumStayThrottled(organizationId, externalPropertyIdForInventory, supabase),
    );
  }

  // 예약의 property_name 을 운영자가 관리하는 프로퍼티
  // 마스터(방금 동기화한 property id 기준)에서 해석하며, 페이로드 propName 보다 우선한다.
  // 원본 외부 property id 로는 절대 대체하지 않는다 — 마스터가 건물 이름의 유일한
  // 단일 진실 공급원이다. decision-log 2026-07-22 참고.
  let propertyName = payloadPropertyName;
  if (roomSync.propertyId) {
    const masterProperty = await supabase
      .from("properties")
      .select("name")
      .eq("id", roomSync.propertyId)
      .maybeSingle();
    const masterName = (masterProperty.data as { name: string } | null)?.name ?? null;
    if (masterName) propertyName = masterName;
  }

  let storedRoomLabel = roomResolution.resolvedRoomLabel ?? "(unknown)";
  let roomLabelResolvedFrom: "payload" | "room_master" | "recovery" | "unknown_fallback" = roomResolution.resolvedFromValue;

  if (!roomResolution.resolvedRoomLabel) {
    console.warn("[beds24/webhook] warn:room_label_unresolved — storing as (unknown)", {
      sourceReservationId: originalReservationId,
      propertyName,
      guestName,
      payloadRoomLabel: roomResolution.payloadRoomLabel,
      externalRoomId: roomResolution.externalRoomId,
      checkInDate,
      checkOutDate,
    });
  }

  const roomSyncSummary = {
    propertyId: roomSync.propertyId,
    roomId: roomSync.roomId,
    roomStatus: roomSync.roomStatus,
    skipped: roomSync.skipped,
  };

  if (status === "cancelled") {
    const cancelled = await processCancelledWebhookBooking({
      supabase,
      organizationId,
      sourceReservationId,
      originalReservationId,
      beds24BookingId,
      source,
      sanitizedPayload,
      payload,
      storedRoomLabel,
      propertyName,
      guestName,
      checkInDate,
      checkOutDate,
      roomSync: roomSyncSummary,
    });
    const cancelledResult = cancelled.result;
    if (!cancelledResult.ok || cancelledResult.mode === "skipped_stale") return cancelledResult;
    // 상태가 실제로 바뀐 배달만 「취소」 활동(재배달 · 이미 취소된 예약은 남기지 않음).
    if (!cancelled.statusChanged) return cancelledResult;
    return {
      ...cancelledResult,
      activity: {
        organizationId,
        kind: "cancelled",
        guestName: guestName ?? null,
        roomLabel: activityPlaceLabel(propertyName, storedRoomLabel),
        propertyName: propertyName ?? null,
        checkInDate: checkInDate ?? null,
        checkOutDate: checkOutDate ?? null,
      },
    };
  }

  if (!checkInDate || !checkOutDate || !guestName || !propertyName) {
    const missing = [
      !checkInDate && "checkInDate",
      !checkOutDate && "checkOutDate",
      !guestName && "guestName",
      !propertyName && "propertyName",
    ].filter(Boolean) as string[];

    console.warn("[beds24/webhook] skip:missing_required_fields", {
      sourceReservationId,
      propertyName,
      guestName,
      checkInDate,
      checkOutDate,
      missing,
      payloadKeys: Object.keys(payload),
    });

    return {
      ok: false,
      mode: "missing_required_fields",
      sourceReservationId,
      missing,
    };
  }

  const upsertResult = await upsertReservationByBookingIdentity({
    supabase,
    organizationId,
    source,
    sourceReservationId,
    beds24BookingId,
    storedRoomLabel,
    propertyName,
    guestName,
    checkInDate,
    checkOutDate,
    status,
    rawPayload: sanitizedPayload,
  });

  const saved = upsertResult.saved;
  if (upsertResult.error || !saved?.id) {
    console.error("[beds24/webhook] reservation upsert failed", upsertResult.error);
    return {
      ok: false,
      mode: "upsert_failed",
      sourceReservationId,
      error: upsertResult.error?.message ?? "upsert_failed",
    };
  }

  if (storedRoomLabel === "(unknown)") {
    const recovery = await recoverReservationRoomLabelById(supabase, saved.id, organizationId);
    if (recovery.recovered && recovery.roomLabel) {
      storedRoomLabel = recovery.roomLabel;
      roomLabelResolvedFrom = "recovery";
    }
  }

  await deleteStaleRowsForSameBooking({
    supabase,
    organizationId,
    originalId: originalReservationId,
    beds24BookingId,
    keepReservationId: saved.id,
  });

  // 열려 있는 캘린더·홈·청소 화면이 새로고침 없이 다시 읽는다(`src/lib/beds24-live.ts`). 예약은 이미 저장됐으니
  // 신호는 응답 뒤에 보내도 순서가 같다(저장 → 신호).
  await runAfterResponse("live signal", () => signalBeds24Change(organizationId, "reservations"));

  return {
    ok: true,
    mode: "upserted",
    sourceReservationId,
    originalReservationId,
    mappedStatus: status,
    reservationId: saved.id,
    roomLabelResolvedFrom,
    // 새 예약 = created. 변경은 저장돼 있던 값과 실제로 다른 칸이 있을 때만(같은 내용 재배달 · 변경 없는 modify 는 남기지 않음).
    activity:
      upsertResult.mode === "inserted"
        ? {
            organizationId,
            kind: "created",
            guestName,
            roomLabel: activityPlaceLabel(propertyName, storedRoomLabel),
            propertyName,
            checkInDate,
            checkOutDate,
          }
        : upsertResult.changes.length > 0
          ? {
              organizationId,
              kind: "updated",
              guestName,
              roomLabel: activityPlaceLabel(propertyName, storedRoomLabel),
              propertyName,
              checkInDate,
              checkOutDate,
              changes: upsertResult.changes,
            }
          : undefined,
    confirmedFromInquiry:
      upsertResult.mode !== "inserted" && upsertResult.wasPendingInquiry && !isPendingBeds24Inquiry(payload)
        ? { organizationId, propertyName, roomLabel: activityPlaceLabel(propertyName, storedRoomLabel), checkInDate }
        : undefined,
    roomSync: {
      propertyId: roomSync.propertyId,
      roomId: roomSync.roomId,
      roomStatus: roomSync.roomStatus,
      skipped: roomSync.skipped,
    },
  };
}
