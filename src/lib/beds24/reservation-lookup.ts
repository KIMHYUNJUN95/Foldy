import type { SupabaseClient } from "@supabase/supabase-js";
import { filterRowsOfSameBeds24Booking, toOriginalReservationId } from "@/lib/beds24/reservation-id";
import { isPendingBeds24InquiryStatus } from "@/lib/beds24/reservation-status";
import type { Database } from "@/types/database";

export type ReservationLookupRow = {
  id: string;
  source: string;
  source_reservation_id: string;
  status: Database["public"]["Enums"]["reservation_status"];
  room_label: string;
  /** 활동 로그 「전 → 후」 비교용(2026-12-07). 조회에 없던 옛 모의 데이터면 `undefined`. */
  guest_name?: string | null;
  check_in_date?: string | null;
  check_out_date?: string | null;
  /** `raw_payload` 의 Beds24 자기 예약번호(`bookId` → `id`). 옛 행이면 `null`. */
  bookingId: string | null;
  /** `raw_payload.status` 원문 — 문의 · 요청이 확정으로 바뀐 순간(당일 예약 알림)을 알아본다. */
  rawStatus?: string | null;
};

type ReservationLookupDbRow = Omit<ReservationLookupRow, "bookingId" | "rawStatus"> & {
  raw_status: string | null;
  raw_book_id: string | null;
  raw_id: string | null;
};

const LOOKUP_SELECT =
  "id, source, source_reservation_id, status, room_label, guest_name, check_in_date, check_out_date, raw_book_id:raw_payload->>bookId, raw_id:raw_payload->>id, raw_status:raw_payload->>status";

const ACTIVE_STATUSES = new Set<Database["public"]["Enums"]["reservation_status"]>([
  "confirmed",
  "checked_in",
  "checked_out",
]);

function isActiveReservationStatus(status: Database["public"]["Enums"]["reservation_status"]) {
  return ACTIVE_STATUSES.has(status);
}

/**
 * 채널 소스와 무관하게 같은 원본(채널) id 를 공유하는 예약 행을 찾는다.
 * 원본 id 와 정확히 일치하는 것, 그리고 `originalId::room::*` 접미사 변형과 매치한다.
 *
 * **`beds24BookingId` 를 넘기면 그 Beds24 예약의 행만 돌려준다** (2026-10-01). 채널 번호
 * (`apiReference`)가 같아도 Beds24 id 가 다르면 그룹(다객실) 예약의 **다른 방**이다 — 그 행을
 * 「같은 예약의 옛 방」으로 보고 지우거나 취소하면 형제 예약이 통째로 사라진다
 * (Booking.com 5277809875: O309·O305 두 방 중 O305 가 없어졌다).
 */
export async function findReservationRowsByOriginalBookingId(
  supabase: SupabaseClient<Database>,
  organizationId: string,
  sourceReservationId: string,
  options?: { activeOnly?: boolean; beds24BookingId?: string | null },
): Promise<ReservationLookupRow[]> {
  const originalId = toOriginalReservationId(sourceReservationId).trim();
  if (!originalId) return [];

  // `original_reservation_id` = `::room::` 앞부분(생성 열 · 202610160002). 정확한 번호 행과
  // `<번호>::room::*` 행을 한 번의 `=` 로 찾는다 — 예전 `LIKE '<번호>::room::%'` 는 PostgREST 의
  // 매개변수 계획에서 인덱스를 못 써 예약 전체를 훑었다(웹훅마다 0.3~5초).
  const { data, error } = await supabase
    .from("reservations")
    .select(LOOKUP_SELECT)
    .eq("organization_id", organizationId)
    .eq("original_reservation_id", originalId);

  if (error) {
    throw new Error(`reservation lookup failed: ${error.message}`);
  }

  const byId = new Map<string, ReservationLookupRow>();
  for (const row of (data ?? []) as unknown as ReservationLookupDbRow[]) {
    const { raw_book_id, raw_id, raw_status, ...rest } = row;
    byId.set(row.id, { ...rest, bookingId: raw_book_id?.trim() || raw_id?.trim() || null, rawStatus: raw_status ?? null });
  }

  const rows = filterRowsOfSameBeds24Booking([...byId.values()], options?.beds24BookingId);
  if (options?.activeOnly) {
    return rows.filter((row) => isActiveReservationStatus(row.status));
  }
  return rows;
}

export async function cancelReservationRowsByOriginalBookingId(params: {
  supabase: SupabaseClient<Database>;
  organizationId: string;
  sourceReservationId: string;
  /** 취소된 Beds24 예약 자기 번호. 그룹 형제(같은 채널 번호, 다른 방)를 같이 취소하지 않게 한다. */
  beds24BookingId: string | null;
  rawPayload: Database["public"]["Tables"]["reservations"]["Insert"]["raw_payload"];
}) {
  const originalId = toOriginalReservationId(params.sourceReservationId).trim();
  const matchedRows = await findReservationRowsByOriginalBookingId(
    params.supabase,
    params.organizationId,
    params.sourceReservationId,
    { beds24BookingId: params.beds24BookingId },
  );

  if (matchedRows.length === 0) {
    return {
      originalReservationId: originalId,
      matchedRows: 0,
      updatedRows: 0,
      statusChangedRows: 0,
      reservationIds: [] as string[],
      primaryReservationId: null as string | null,
    };
  }

  const reservationIds = matchedRows.map((row) => row.id);
  const primaryReservationId = pickPrimaryReservationId(matchedRows, params.beds24BookingId);
  // 이번 배달로 실제 「취소」로 바뀐 행 수 — 재배달(이미 취소)이면 0 → 활동 로그를 다시 남기지 않는다.
  const openRows = matchedRows.filter((row) => row.status !== "cancelled");
  const notYetCancelled = openRows.length;
  // 확정된 적 없는 문의 · 예약 요청이 거절 · 만료된 것 — 「취소」 활동은 남기되 당일 취소 알림은 보내지 않는다.
  const pendingInquiryOnly = openRows.length > 0 && openRows.every((row) => isPendingBeds24InquiryStatus(row.rawStatus ?? null));
  const updateResult = await params.supabase
    .from("reservations")
    .update(
      {
        status: "cancelled",
        raw_payload: params.rawPayload,
      },
    )
    .in("id", reservationIds)
    .select("id");

  if (updateResult.error) {
    console.error("[beds24/reservation-lookup] cancel update failed", {
      originalReservationId: originalId,
      reservationIds,
      error: updateResult.error.message,
    });
    return {
      originalReservationId: originalId,
      matchedRows: matchedRows.length,
      updatedRows: 0,
      statusChangedRows: 0,
      reservationIds,
      primaryReservationId,
    };
  }

  return {
    originalReservationId: originalId,
    matchedRows: matchedRows.length,
    updatedRows: updateResult.data?.length ?? 0,
    statusChangedRows: notYetCancelled,
    pendingInquiryOnly,
    reservationIds,
    primaryReservationId,
  };
}

/**
 * 순수 — 취소된 예약의 「대표」 행 id(활동 로그 `target_id` · 판매 캘린더 `?resv=`). 행은 이미 그 Beds24 예약 것만 남아 있다
 * (`filterRowsOfSameBeds24Booking`). 방을 아는 행(「(unknown)」 아님)을 먼저 — 뒤의 `finalizeCancelledBookingConsistency` 가
 * unknown 행을 지운다 — 그 안에서 자기 Beds24 번호가 맞는 행, 없으면 첫 행. 비면 null.
 */
export function pickPrimaryReservationId(
  rows: ReadonlyArray<{ id: string; bookingId: string | null; room_label: string; source_reservation_id: string }>,
  beds24BookingId: string | null | undefined,
): string | null {
  const known = rows.filter((row) => !isUnknownRoomRow(row));
  const pool = known.length > 0 ? known : rows;
  if (pool.length === 0) return null;
  const own = beds24BookingId ? pool.find((row) => row.bookingId === beds24BookingId) : undefined;
  return (own ?? pool[0]).id;
}

/**
 * 취소된 Beds24 예약에 활성 행이 남지 않게 한다 (소스 무관).
 */
export async function cleanupActiveRowsForCancelledBooking(params: {
  supabase: SupabaseClient<Database>;
  organizationId: string;
  sourceReservationId: string;
  beds24BookingId: string | null;
  rawPayload: Database["public"]["Tables"]["reservations"]["Insert"]["raw_payload"];
}) {
  const activeRows = await findReservationRowsByOriginalBookingId(
    params.supabase,
    params.organizationId,
    params.sourceReservationId,
    { activeOnly: true, beds24BookingId: params.beds24BookingId },
  );

  if (activeRows.length === 0) {
    return { cleanedRows: 0 };
  }

  const reservationIds = activeRows.map((row) => row.id);
  const updateResult = await params.supabase
    .from("reservations")
    .update(
      {
        status: "cancelled",
        raw_payload: params.rawPayload,
      },
    )
    .in("id", reservationIds)
    .select("id");

  if (updateResult.error) {
    console.error("[beds24/reservation-lookup] cleanup active rows failed", {
      sourceReservationId: toOriginalReservationId(params.sourceReservationId),
      reservationIds,
      error: updateResult.error.message,
    });
    return { cleanedRows: 0 };
  }

  return { cleanedRows: updateResult.data?.length ?? 0 };
}

function isUnknownRoomRow(row: { room_label: string; source_reservation_id: string }) {
  return row.room_label === "(unknown)" || row.source_reservation_id.includes("::room::(unknown)");
}

function pickPreferredCancelledRow(rows: ReservationLookupRow[], keepReservationId?: string) {
  if (keepReservationId) {
    const kept = rows.find((row) => row.id === keepReservationId);
    if (kept) return kept;
  }
  const resolved = rows.find((row) => !isUnknownRoomRow(row));
  return resolved ?? rows[0] ?? null;
}

/**
 * 취소 후 정합성 점검: 남아 있는 활성 행을 취소하고, 같은 Beds24 예약의
 * 오래된 중복 행(알 수 없음/방 접미사 변형)을 제거한다.
 * 그룹 형제(같은 채널 id, 다른 Beds24 id)는 절대 건드리지 않는다.
 */
export async function finalizeCancelledBookingConsistency(params: {
  supabase: SupabaseClient<Database>;
  organizationId: string;
  sourceReservationId: string;
  beds24BookingId: string | null;
  rawPayload: Database["public"]["Tables"]["reservations"]["Insert"]["raw_payload"];
  keepReservationId?: string;
}) {
  const originalId = toOriginalReservationId(params.sourceReservationId).trim();
  const lookupOptions = { beds24BookingId: params.beds24BookingId };

  const activeCleanup = await cleanupActiveRowsForCancelledBooking({
    supabase: params.supabase,
    organizationId: params.organizationId,
    sourceReservationId: params.sourceReservationId,
    beds24BookingId: params.beds24BookingId,
    rawPayload: params.rawPayload,
  });

  let allRows = await findReservationRowsByOriginalBookingId(
    params.supabase,
    params.organizationId,
    params.sourceReservationId,
    lookupOptions,
  );

  let activeRows = allRows.filter((row) => isActiveReservationStatus(row.status));
  let additionallyCancelled = 0;

  if (activeRows.length > 0) {
    const updateResult = await params.supabase
      .from("reservations")
      .update(
        {
          status: "cancelled",
          raw_payload: params.rawPayload,
        },
      )
      .in(
        "id",
        activeRows.map((row) => row.id),
      )
      .select("id");

    if (!updateResult.error) {
      additionallyCancelled = updateResult.data?.length ?? 0;
    }
    allRows = await findReservationRowsByOriginalBookingId(
      params.supabase,
      params.organizationId,
      params.sourceReservationId,
      lookupOptions,
    );
    activeRows = allRows.filter((row) => isActiveReservationStatus(row.status));
  }

  const cancelledRows = allRows.filter((row) => row.status === "cancelled");
  const preferred = pickPreferredCancelledRow(cancelledRows, params.keepReservationId);
  let staleRemoved = 0;
  const removedIds: string[] = [];

  if (preferred) {
    for (const row of allRows) {
      if (row.id === preferred.id) continue;

      const shouldRemoveStaleUnknown =
        isUnknownRoomRow(row) && cancelledRows.some((candidate) => candidate.id === preferred.id);
      const shouldRemoveStaleActiveDuplicate = isActiveReservationStatus(row.status);

      if (!shouldRemoveStaleUnknown && !shouldRemoveStaleActiveDuplicate) {
        continue;
      }

      console.warn("[beds24/reservation-lookup] removing stale duplicate row after cancel", {
        originalReservationId: originalId,
        staleId: row.id,
        keptId: preferred.id,
        staleSourceReservationId: row.source_reservation_id,
        staleStatus: row.status,
      });

      const deleteResult = await params.supabase.from("reservations").delete().eq("id", row.id);
      if (!deleteResult.error) {
        staleRemoved += 1;
        removedIds.push(row.id);
      }
    }
  } else if (activeRows.length > 0) {
    for (const row of activeRows) {
      console.warn("[beds24/reservation-lookup] removing remaining active row after cancel", {
        originalReservationId: originalId,
        staleId: row.id,
        staleSourceReservationId: row.source_reservation_id,
      });
      const deleteResult = await params.supabase.from("reservations").delete().eq("id", row.id);
      if (!deleteResult.error) {
        staleRemoved += 1;
        removedIds.push(row.id);
      }
    }
  }

  const remainingActive = (
    await findReservationRowsByOriginalBookingId(
      params.supabase,
      params.organizationId,
      params.sourceReservationId,
      { ...lookupOptions, activeOnly: true },
    )
  ).length;

  return {
    originalReservationId: originalId,
    activeCleaned: activeCleanup.cleanedRows + additionallyCancelled,
    staleRemoved,
    activeRemaining: remainingActive,
    /** 남긴 취소 행(지우지 않음). 없으면 null. */
    keptReservationId: preferred?.id ?? null,
    /** 이번에 지운 행 id — 활동 로그 대표 id 로 쓰면 안 된다. */
    removedIds,
  };
}
