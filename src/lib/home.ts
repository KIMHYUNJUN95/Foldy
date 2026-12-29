import type { SupabaseClient } from "@supabase/supabase-js";

import { joinBuildingRoom } from "@/lib/home-activity";
import type { AppSession } from "@/lib/session";
import { getCleaningOperatingDateKey } from "@/lib/cleaning";
import { excludePendingInquiries } from "@/lib/beds24/reservation-status";
import {
  getCanonicalPropertyName,
  getCanonicalRoomLabel,
  getDisplayRoomLabel,
  isExcludedOperationalProperty,
  isExcludedOperationalRoom,
} from "@/lib/room-label-normalization";
import {
  buildGlobalExternalRoomToCanonical,
  buildPropertyRoomLookups,
  getActiveRoomCatalog,
  getActiveRoomCatalogOrThrow,
  resolveReservationCanonicalRoomLabel,
} from "@/lib/rooms";
import { getSessionSupabaseClient } from "@/lib/supabase/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Database } from "@/types/database";

type ReservationStatus = Database["public"]["Enums"]["reservation_status"];

const EXCLUDED_RESERVATION_STATUSES: readonly ReservationStatus[] = [
  "cancelled",
  "no_show",
];

type ReservationCountRow = {
  check_in_date: string;
  check_out_date: string;
  status: ReservationStatus;
};

export type HomeActivityEventType =
  | "cleaning_completed"
  | "lost_item_reported"
  | "maintenance_reported"
  | "order_requested"
  | "linen_returned";

export type HomeActivityEvent = {
  id: string;
  room: string;
  taskLabel?: string; // cleaning_completed 이벤트에만 존재
  timestamp: string; // ISO UTC
  type: HomeActivityEventType;
};

export type HomeCheckInOutCounts = {
  checkIns: number;
  checkOuts: number;
};

/** 오늘 체크인 / 체크아웃하는 예약 한 건 (홈 상세 시트용). */
export type HomeReservationRow = {
  id: string;
  guestName: string;
  propertyName: string;
  roomLabel: string;
  source: string;
};

export type HomeCheckInOutLists = {
  checkIns: HomeReservationRow[];
  checkOuts: HomeReservationRow[];
};

export type HomeActiveSession = {
  id: string;
  room_label: string;
  started_at: string;
  task_label: string;
};

export type HomeResult<T> =
  | { status: "ok"; data: T }
  | { status: "empty" }
  | { status: "error" };

/** 아래 읽기 함수의 선택 값 — `db` · `now` 는 앱 API 만 넘긴다. */
type HomeReadOptions = {
  /** 사용자 권한(RLS) 클라이언트. 없으면 쿠키 클라이언트 — 쿠키가 없는 앱 API 는 꼭 넘긴다(안 넘기면 오류 대신 「기록 없음」이 된다). */
  db?: SupabaseClient<Database>;
  /** 「오늘」을 정하는 시각. 한 요청의 여러 읽기가 자정을 사이에 두고 다른 날을 보지 않게. */
  now?: Date;
};

/** JST(Asia/Tokyo = UTC+9) 기준 오늘 00:00–24:00 을 덮는 UTC 구간. */
function getTodayJstUtcRange(now?: Date) {
  const today = getCleaningOperatingDateKey(now);
  const start = new Date(`${today}T00:00:00+09:00`);
  const end = new Date(start.getTime() + 86_400_000);
  return { end: end.toISOString(), start: start.toISOString() };
}

export async function getHomeCheckInOutCounts(
  session: AppSession,
): Promise<HomeResult<HomeCheckInOutCounts>> {
  try {
    const today = getCleaningOperatingDateKey();
    // 문의 · 예약 요청은 오늘 체크인 · 체크아웃 수에 넣지 않는다(2026-11-19).
    // 서버 키 + 조직 칸 — 문의 거르기가 `raw_payload` 를 읽는데, 이 칸은 일반 사용자 칸 권한에서 빠진다(202611200003).
    const { data, error } = await excludePendingInquiries(
      getSupabaseServiceClient()
        .from("reservations")
        .select("check_in_date, check_out_date, status")
        .eq("organization_id", session.organization.id)
        .or(`check_in_date.eq.${today},check_out_date.eq.${today}`),
    );
    if (error) return { status: "error" };
    const rows = ((data ?? []) as ReservationCountRow[]).filter(
      (r) => !EXCLUDED_RESERVATION_STATUSES.includes(r.status),
    );
    return {
      status: "ok",
      data: {
        checkIns: rows.filter((r) => r.check_in_date === today).length,
        checkOuts: rows.filter((r) => r.check_out_date === today).length,
      },
    };
  } catch {
    return { status: "error" };
  }
}

/**
 * 오늘의 체크인 / 체크아웃 예약 (홈 카운트 카드 뒤의 실제 게스트
 * 목록). 정렬된 목록을 반환하며 카운트는 길이일 뿐이다. 취소 / 노쇼는
 * `getHomeCheckInOutCounts` 와 같게 제외한다. 방/숙소 현지화는
 * 호출자에게 맡긴다 (건물 라벨 사전은 호출자가 가지고 있다).
 */
export async function getHomeCheckInOutReservations(
  session: AppSession,
  /** `strict` — 방 목록을 못 읽으면 `error`. 방 목록 없이는 저장된 방 이름으로 대신하는데, Beds24 유닛과 다르면 손님이 다른 방에 붙는다. 앱 API 와 웹 모바일 홈이 켠다. */
  options: HomeReadOptions & { strict?: boolean } = {},
): Promise<HomeResult<HomeCheckInOutLists>> {
  try {
    const supabase = options.db ?? (await getSessionSupabaseClient(session));
    const today = getCleaningOperatingDateKey(options.now);
    // 예약 + 방 마스터 카탈로그를 함께 가져와 각 예약을
    // 캘린더와 똑같이 정식 방으로 해석한다 (카탈로그가
    // 권위 있는 방 축이며, `raw_payload.roomId` 로 계정 2개짜리 방을 구분한다).
    const [{ data, error }, catalog] = await Promise.all([
      // 서버 키 + 조직 칸 — `raw_payload` 는 일반 사용자 칸 권한에서 빠진다(202611200003, 05 → reservations).
      excludePendingInquiries(
        getSupabaseServiceClient()
          .from("reservations")
          .select(
            "id, guest_name, property_name, room_label, source, check_in_date, check_out_date, status, raw_payload",
          )
          .eq("organization_id", session.organization.id)
          .or(`check_in_date.eq.${today},check_out_date.eq.${today}`),
      ),
      (options.strict ? getActiveRoomCatalogOrThrow : getActiveRoomCatalog)(session.organization.id, supabase),
    ]);
    if (error) return { status: "error" };

    type ReservationListRow = {
      id: string;
      guest_name: string | null;
      property_name: string | null;
      room_label: string | null;
      source: string | null;
      check_in_date: string;
      check_out_date: string;
      status: ReservationStatus;
      raw_payload: Database["public"]["Tables"]["reservations"]["Row"]["raw_payload"];
    };

    // 캘린더의 해석을 따른다: 카탈로그가 분류된 뒤에는 확정(string[] / undefined 아님),
    // 그 전에는 임시(정규화된 폴백).
    const lookups = buildPropertyRoomLookups(catalog ?? []);
    const globalExternalRoomToCanonical = buildGlobalExternalRoomToCanonical(catalog ?? []);
    const isAuthoritative = catalog !== undefined;

    const rows = ((data ?? []) as ReservationListRow[]).filter(
      (r) =>
        !EXCLUDED_RESERVATION_STATUSES.includes(r.status) &&
        !isExcludedOperationalProperty(r.property_name ?? "") &&
        !isExcludedOperationalRoom(r.property_name ?? "", r.room_label ?? ""),
    );

    // 캘린더가 그리는 것과 같은 정식 숙소 + 표시용 방 라벨로 해석한다.
    // 절대 버리지 않는다: 예약이 활성 방 마스터 행과 매핑되지 않으면
    // 정규화된 방 라벨로 대체해 게스트가 계속 보이게 한다 (캘린더 + 사내
    // 참조 시스템과 동일하며, 예약을 버리지 않는다).
    const toItem = (r: ReservationListRow): HomeReservationRow => {
      const canonicalProperty = getCanonicalPropertyName((r.property_name ?? "").trim());
      const internalKey =
        resolveReservationCanonicalRoomLabel(
          {
            property_name: r.property_name ?? "",
            room_label: r.room_label ?? "",
            raw_payload: r.raw_payload,
          },
          { lookups, globalExternalRoomToCanonical, isAuthoritative },
        ) || getCanonicalRoomLabel(canonicalProperty, (r.room_label ?? "").trim());
      // 오쿠보(방 키 == 숙소)이거나 빈 폴백 → 건물만 표시.
      const roomLabel =
        !internalKey || internalKey === canonicalProperty
          ? ""
          : getDisplayRoomLabel(canonicalProperty, internalKey);
      return {
        id: r.id,
        guestName: (r.guest_name ?? "").trim(),
        propertyName: canonicalProperty,
        roomLabel,
        source: (r.source ?? "").trim(),
      };
    };

    const byPlace = (a: HomeReservationRow, b: HomeReservationRow) =>
      a.propertyName.localeCompare(b.propertyName) ||
      a.roomLabel.localeCompare(b.roomLabel, undefined, { numeric: true });

    return {
      status: "ok",
      data: {
        checkIns: rows
          .filter((r) => r.check_in_date === today)
          .map(toItem)
          .sort(byPlace),
        checkOuts: rows
          .filter((r) => r.check_out_date === today)
          .map(toItem)
          .sort(byPlace),
      },
    };
  } catch (error) {
    // 회사와 오류 종류만 — 오류 글에는 예약 내용이 섞일 수 있다.
    const roomsFailed = error instanceof Error && error.message === "room_catalog_read_failed";
    console.error("[home] check-in/out read failed", {
      organizationId: session.organization.id,
      kind: roomsFailed ? "room_catalog_read_failed" : error instanceof Error ? error.name : typeof error,
    });
    return { status: "error" };
  }
}

export async function getHomeTodayActivity(
  session: AppSession,
  limit = 5,
  options: HomeReadOptions = {},
): Promise<HomeResult<HomeActivityEvent[]>> {
  try {
    const supabase = options.db ?? (await getSessionSupabaseClient(session));
    const today = getCleaningOperatingDateKey(options.now);
    const { start, end } = getTodayJstUtcRange(options.now);

    const [cleaningRes, lostRes, maintRes, orderRes, linenRes] = await Promise.all([
      supabase
        .from("cleaning_sessions")
        .select("id, room_label, task_label, completed_at")
        .eq("organization_id", session.organization.id)
        .eq("cleaning_date", today)
        .eq("status", "completed")
        // 활동 피드는 「청소한 기록」만 (docs/product/45 표 3 C3) — 처리 끝 제외.
        .eq("closed_without_cleaning", false)
        .not("completed_at", "is", null)
        .order("completed_at", { ascending: false })
        .limit(limit),
      supabase
        .from("lost_items")
        .select("id, room_label, created_at")
        .eq("organization_id", session.organization.id)
        .gte("created_at", start)
        .lt("created_at", end)
        .order("created_at", { ascending: false })
        .limit(limit),
      supabase
        .from("maintenance_reports")
        .select("id, room_label, created_at, property_name, is_building_only")
        .eq("organization_id", session.organization.id)
        .gte("created_at", start)
        .lt("created_at", end)
        .order("created_at", { ascending: false })
        .limit(limit),
      supabase
        .from("order_requests")
        .select("id, building_name, room_label, created_at")
        .eq("organization_id", session.organization.id)
        .gte("created_at", start)
        .lt("created_at", end)
        .order("created_at", { ascending: false })
        .limit(limit),
      supabase
        .from("linen_return_records")
        .select("id, building_name, created_at")
        .eq("organization_id", session.organization.id)
        .gte("created_at", start)
        .lt("created_at", end)
        .order("created_at", { ascending: false })
        .limit(limit),
    ]);

    if (cleaningRes.error || lostRes.error || maintRes.error || orderRes.error || linenRes.error) {
      return { status: "error" };
    }

    type CleaningActivityRow = { id: string; room_label: string; task_label: string; completed_at: string | null };
    type SimpleActivityRow = { id: string; room_label: string; created_at: string };
    type OrderActivityRow = { id: string; building_name: string; room_label: string; created_at: string };
    type LinenActivityRow = { id: string; building_name: string; created_at: string };

    const events: HomeActivityEvent[] = [];

    for (const row of (cleaningRes.data ?? []) as CleaningActivityRow[]) {
      if (row.completed_at) {
        events.push({
          id: `cleaning-${row.id}`,
          room: row.room_label,
          taskLabel: row.task_label,
          timestamp: row.completed_at,
          type: "cleaning_completed",
        });
      }
    }
    for (const row of (lostRes.data ?? []) as SimpleActivityRow[]) {
      events.push({
        id: `lost-${row.id}`,
        room: row.room_label,
        timestamp: row.created_at,
        type: "lost_item_reported",
      });
    }
    for (const row of (maintRes.data ?? []) as (SimpleActivityRow & {
      property_name: string | null;
      is_building_only: boolean | null;
    })[]) {
      events.push({
        id: `maint-${row.id}`,
        // 건물 전체 신고는 room_label 이 "-" 라(2026-10-26) 건물 이름을 자리 라벨로 쓴다 — 그리는 곳에서 번역된다.
        room: row.is_building_only && row.property_name ? row.property_name : row.room_label,
        timestamp: row.created_at,
        type: "maintenance_reported",
      });
    }
    for (const row of (orderRes.data ?? []) as OrderActivityRow[]) {
      events.push({
        id: `order-${row.id}`,
        // 건물 + 방으로 두어 홈 로그가 다른 이벤트와 같은 방식으로 현지화하게 한다.
        room: joinBuildingRoom(row.building_name, row.room_label),
        timestamp: row.created_at,
        type: "order_requested",
      });
    }
    for (const row of (linenRes.data ?? []) as LinenActivityRow[]) {
      events.push({
        id: `linen-${row.id}`,
        room: row.building_name,
        timestamp: row.created_at,
        type: "linen_returned",
      });
    }

    const sorted = events
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
      .slice(0, limit);

    if (sorted.length === 0) return { status: "empty" };
    return { status: "ok", data: sorted };
  } catch {
    return { status: "error" };
  }
}

export async function getHomeActiveCleaningSession(
  session: AppSession,
  options: HomeReadOptions = {},
): Promise<HomeResult<HomeActiveSession>> {
  try {
    const supabase = options.db ?? (await getSessionSupabaseClient(session));
    const today = getCleaningOperatingDateKey(options.now);
    const { data, error } = await supabase
      .from("cleaning_sessions")
      .select("id, room_label, task_label, started_at")
      .eq("organization_id", session.organization.id)
      .eq("staff_user_id", session.user.id)
      .eq("cleaning_date", today)
      .eq("status", "in_progress")
      .maybeSingle();
    if (error) return { status: "error" };
    if (!data) return { status: "empty" };
    return { status: "ok", data: data as HomeActiveSession };
  } catch {
    return { status: "error" };
  }
}

/** ISO UTC 타임스탬프를 JST 의 HH:MM 으로 포맷. */
export function formatActivityTimeJst(isoTimestamp: string): string {
  return new Intl.DateTimeFormat("en-US", {
    hour: "2-digit",
    hour12: false,
    minute: "2-digit",
    timeZone: "Asia/Tokyo",
  }).format(new Date(isoTimestamp));
}
