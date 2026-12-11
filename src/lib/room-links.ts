import "server-only";
import type { Locale } from "@/lib/i18n";
import { listPropertyMapMeta } from "@/lib/property-operation-info";
import { opsUnitRoomKey, ROOM_AXIS_SEPARATOR } from "@/lib/ops-room-key";
import {
  findDuplicateListingIds,
  groupRoomLinks,
  listedCanonicalBuildingNames,
  mergeManualRoomLinks,
  type RoomLinkChannel,
  ROOM_LINK_SELLING_WINDOW_DAYS,
  type RoomLinkRecord,
} from "@/lib/room-links-model";
import { isActiveUnitMinStay } from "@/lib/ops-gap-detection";
import { fetchRoomCatalogRows } from "@/lib/rooms";
import type { AppSession } from "@/lib/session";
import { canAccessRoomLinks, canViewOpsCalendar } from "@/lib/ops-admin";
import { buildOtaCalendarPayload, type OpsOtaCalendarPayload } from "@/lib/ops-ota-links-model";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { readAllPages } from "@/lib/supabase/read-all-pages";
import { tokyoToday, ymdShift } from "@/lib/tokyo-date";
import { getSessionBuildingCatalog } from "@/lib/buildings/catalog";
import { buildingOrderOf } from "@/lib/buildings/catalog-model";

/**
 * 룸 링크 화면 읽기 — `/admin/settings/properties/room-links`(설정 › 숙소 정보 › 방 링크, 옛 `/admin/ops/room-links` 는 보내기만).
 *
 * 도메인 계약: docs/product/35-room-links.md
 *
 * **호출부가 `room_links.access` 를 먼저 확인한다**(`canAccessRoomLinks`). 여기서는 service-role 로 읽으므로
 * 조직을 직접 건다 — RLS 가 막아 주지 않는다. 표는 수백 줄 안쪽(객실 ~100 × 채널 2)이라 한 번에 읽는다.
 */

export type RoomLinkView = {
  listingId: string | null;
  hostUrl: string | null;
  guestUrl: string | null;
  memo: string | null;
  updatedAt: string | null;
};

export type RoomLinkUnitView = {
  /** Beds24 유닛이면 `rooms.id`, 직접 추가한 객실이면 `room_link_rooms.id`(`manual`). */
  roomId: string;
  unitLabel: string;
  selling: boolean;
  /** 룸 링크에서 직접 추가한 객실 — 판매 중 표시가 없고 「직접 추가」 표시가 붙는다. */
  manual: boolean;
  airbnb: RoomLinkView | null;
};

export type RoomLinkRowView = {
  key: string;
  label: string;
  /** 직접 추가한 객실이면 그 id — 이름 바꾸기 · 지우기에 쓴다. */
  manualRoomId: string | null;
  units: RoomLinkUnitView[];
};

export type RoomLinkBuildingView = {
  name: string;
  /** 직접 추가한 건물이면 그 id(`room_link_buildings.id`) — Beds24 건물은 `null`. */
  manualId: string | null;
  /** 건물 주소(사용자 언어). 건물 정보에 없으면 `null` — 화면이 「주소 미입력」. */
  address: string | null;
  mapUrl: string | null;
  /** Booking.com 은 건물 단위(`building_listing_links`) — 객실마다가 아니다. */
  booking: RoomLinkView | null;
  rows: RoomLinkRowView[];
};

export type RoomLinksPageData = {
  buildings: RoomLinkBuildingView[];
  /** 두 유닛 이상에 붙은 리스팅 ID — 화면이 경고한다. */
  duplicateListingIds: string[];
};

function toView(link: Omit<RoomLinkRecord, "roomId"> | undefined): RoomLinkView | null {
  if (!link) return null;
  return {
    guestUrl: link.guestUrl,
    hostUrl: link.hostUrl,
    listingId: link.listingId,
    memo: link.memo,
    updatedAt: link.updatedAt,
  };
}

export async function getRoomLinksPageData(session: AppSession, locale: Locale): Promise<RoomLinksPageData> {
  const organizationId = session.organization.id;
  const supabase = getSupabaseServiceClient();
  const today = tokyoToday();
  const [roomsResult, linksResult, buildingLinksResult, manualBuildingsResult, manualRoomsResult, metas, rates] = await Promise.all([
    fetchRoomCatalogRows(organizationId, supabase),
    supabase
      .from("room_listing_links")
      .select("room_id, manual_room_id, channel, listing_id, host_url, guest_url, memo, updated_at")
      .eq("organization_id", organizationId)
      .eq("channel", "airbnb"),
    supabase
      .from("building_listing_links")
      .select("canonical_name, manual_building_id, channel, listing_id, host_url, guest_url, memo, updated_at")
      .eq("organization_id", organizationId)
      .eq("channel", "booking"),
    // 룸 링크에서 직접 추가한 건물 · 객실(2026-10-15) — 이 화면에만 보인다.
    supabase
      .from("room_link_buildings")
      .select("id, name, sort_order, created_at")
      .eq("organization_id", organizationId),
    supabase
      .from("room_link_rooms")
      .select("id, name, canonical_name, manual_building_id")
      .eq("organization_id", organizationId),
    listPropertyMapMeta(session).catch(() => []),
    // 「지금 판매 중」은 판매 캘린더와 같은 **날짜별 최소숙박**(활성 1~49)으로, 오늘부터 30일을 본다
    // (`pickSellingUnits`). `rooms.external_minimum_stay` 는 한 시점의 값이라 계정이 바뀌는 날을 못 따라간다.
    // 객실 ~100 × 30일 = 1,000행을 넘으므로 페이지로 읽는다.
    readAllPages<{ room_id: string; stay_date: string; min_stay: number | null }>((from, to) =>
      supabase
        .from("room_daily_rates")
        .select("room_id, stay_date, min_stay")
        .eq("organization_id", organizationId)
        .gte("stay_date", today)
        .lt("stay_date", ymdShift(today, ROOM_LINK_SELLING_WINDOW_DAYS))
        .order("room_id", { ascending: true })
        .order("stay_date", { ascending: true })
        .range(from, to),
    ),
  ]);
  if (roomsResult.error) throw new Error(roomsResult.error.message);
  if (linksResult.error) throw new Error(linksResult.error.message);
  if (buildingLinksResult.error) throw new Error(buildingLinksResult.error.message);
  if (manualBuildingsResult.error) throw new Error(manualBuildingsResult.error.message);
  if (manualRoomsResult.error) throw new Error(manualRoomsResult.error.message);
  // Booking.com 줄 — Beds24 건물은 이름으로, 직접 추가한 건물은 id 로(이름을 바꿔도 따라간다).
  const bookingByBuilding = new Map(
    (buildingLinksResult.data ?? []).map((row) => [
      row.manual_building_id ? `manual:${row.manual_building_id}` : `name:${row.canonical_name}`,
      {
        channel: "booking" as const,
        guestUrl: row.guest_url,
        hostUrl: row.host_url,
        listingId: row.listing_id,
        memo: row.memo,
        updatedAt: row.updated_at,
      },
    ]),
  );
  // 읽기에 실패하면 객실 표 값으로 대신한다(링크 화면이 판매 표시 때문에 죽지 않게).
  const activeNights = new Map<string, number>();
  for (const row of rates.error ? [] : (rates.data ?? [])) {
    activeNights.set(row.room_id, (activeNights.get(row.room_id) ?? 0) + (isActiveUnitMinStay(row.min_stay) ? 1 : 0));
  }

  // 한 줄은 Beds24 유닛(`room_id`) 또는 직접 추가한 객실(`manual_room_id`) 중 하나에 붙는다(체크 제약).
  const toRecord = (row: NonNullable<typeof linksResult.data>[number], roomId: string): RoomLinkRecord => ({
    channel: row.channel as RoomLinkChannel,
    guestUrl: row.guest_url,
    hostUrl: row.host_url,
    listingId: row.listing_id,
    memo: row.memo,
    roomId,
    updatedAt: row.updated_at,
  });
  const links: RoomLinkRecord[] = [];
  const manualLinks: RoomLinkRecord[] = [];
  for (const row of linksResult.data ?? []) {
    if (row.room_id) links.push(toRecord(row, row.room_id));
    else if (row.manual_room_id) manualLinks.push(toRecord(row, row.manual_room_id));
  }

  // 건물 순서: 회사 건물 카탈로그 순서(0-D ②)는 **정렬 힌트**일 뿐 — 카탈로그에 있는 이름만 그 순서, 나머지는 이름순.
  const buildingOrder = buildingOrderOf(await getSessionBuildingCatalog(session));
  // 보이는 건물은 언제나 이 회사의 Beds24 객실 · 직접 추가한 건물에서만 나온다.
  const beds24Grouped = groupRoomLinks({
    buildingOrder,
    links,
    units: roomsResult.data.map((row) => {
      const property = Array.isArray(row.properties) ? row.properties[0] : row.properties;
      return {
        activeNights: activeNights.get(row.id) ?? null,
        externalMinimumStay: row.external_minimum_stay,
        id: row.id,
        propertyName: property?.name,
        roomLabel: row.room_label,
        status: row.status,
      };
    }),
  });
  const grouped = mergeManualRoomLinks({
    buildingOrder,
    buildings: beds24Grouped,
    links: manualLinks,
    manualBuildings: (manualBuildingsResult.data ?? []).map((row) => ({
      createdAt: row.created_at,
      id: row.id,
      name: row.name,
      sortOrder: row.sort_order,
    })),
    manualRooms: (manualRoomsResult.data ?? []).map((row) => ({
      canonicalName: row.canonical_name,
      id: row.id,
      manualBuildingId: row.manual_building_id,
      name: row.name,
    })),
  });

  // 주소 · 지도는 **이 회사가 저장한 건물 정보**(`updatedAt` 있음)만 붙인다 — 코드의 기본 건물 목록(`PROPERTY_MAP_META`)은
  // 한 회사의 것이라, 다른 회사 건물 이름이 우연히 같아도 그 주소가 새어 나가지 않게(2026-12-03 점검).
  const metaByName = new Map(metas.filter((meta) => meta.updatedAt).map((meta) => [meta.canonicalName, meta]));
  return {
    buildings: grouped.map((building) => {
      // 직접 추가한 건물은 건물 정보(주소 · 지도)가 없다 — 이름이 우연히 같아도 붙이지 않는다.
      const meta = building.manualId ? undefined : metaByName.get(building.name);
      const address = meta ? meta.address[locale] || meta.address.ko || null : null;
      return {
        address,
        booking: toView(
          bookingByBuilding.get(building.manualId ? `manual:${building.manualId}` : `name:${building.name}`),
        ),
        manualId: building.manualId,
        mapUrl: meta?.googleMapsUrl || null,
        name: building.name,
        rows: building.rows.map((row) => ({
          key: row.key,
          label: row.label,
          manualRoomId: row.manualRoomId,
          units: row.units.map((unit) => ({
            airbnb: toView(unit.links.airbnb),
            manual: unit.manual,
            roomId: unit.roomId,
            selling: unit.selling,
            unitLabel: unit.unitLabel,
          })),
        })),
      };
    }),
    duplicateListingIds: [...findDuplicateListingIds([...links, ...manualLinks])],
  };
}

/**
 * 이 회사의 Beds24 건물 이름과 건물별 객실(행) 이름 — **회사 자기 객실 목록이 기준**(2026-12-03 점검: 예전엔 한 회사의
 * 건물 9개를 미리 채워, 다른 회사에도 없는 건물이 생기고 그 이름으로 직접 추가가 막혔다).
 * 쓰는 곳: 직접 추가 이름 겹침 검사 · Booking.com 건물 링크 저장 대상 확인 · 객실 직접 추가 대상 건물 확인.
 * 화면과 같은 행 키(`opsUnitRoomKey`)로 계산한다. 운영 종료 유닛도 넣는다(겹치면 헷갈리므로 더 엄격하게).
 * 호출부(서버 액션)가 `room_links.access` 를 먼저 확인한다.
 */
export async function loadBeds24RoomLinkNames(organizationId: string): Promise<Map<string, Set<string>>> {
  const supabase = getSupabaseServiceClient();
  const result = await fetchRoomCatalogRows(organizationId, supabase);
  if (result.error) throw new Error(result.error.message);
  const names = new Map<string, Set<string>>();
  for (const row of result.data) {
    const property = Array.isArray(row.properties) ? row.properties[0] : row.properties;
    const key = opsUnitRoomKey({ propertyName: property?.name, roomLabel: row.room_label });
    if (!key) continue;
    const separator = key.indexOf(ROOM_AXIS_SEPARATOR);
    const building = key.slice(0, separator);
    const labels = names.get(building) ?? new Set<string>();
    labels.add(key.slice(separator + ROOM_AXIS_SEPARATOR.length));
    names.set(building, labels);
  }
  return names;
}

/**
 * 링크 저장 · 객실 직접 추가가 받는 Beds24 쪽 건물 이름 — 화면 목록과 같은 기준(`listedCanonicalBuildingNames`:
 * 이 회사 Beds24 건물 ∪ 직접 추가 객실이 붙은 건물). 호출부(서버 액션)가 `room_links.access` 를 먼저 확인한다.
 */
export async function loadRoomLinkCanonicalBuildings(organizationId: string): Promise<Set<string>> {
  const supabase = getSupabaseServiceClient();
  const [beds24, manualRooms] = await Promise.all([
    loadBeds24RoomLinkNames(organizationId),
    supabase.from("room_link_rooms").select("canonical_name").eq("organization_id", organizationId).not("canonical_name", "is", null),
  ]);
  if (manualRooms.error) throw new Error(manualRooms.error.message);
  return listedCanonicalBuildingNames(
    beds24.keys(),
    (manualRooms.data ?? []).map((row) => ({ canonicalName: row.canonical_name })),
  );
}

/**
 * 판매 캘린더 페이지가 브라우저로 보내는 「OTA 바로가기」 값(2026-12-03) — 건물 → Booking.com 숙소 ID 만.
 * **권한 A 를 여기서 거른다**: 룸 링크 권한(`room_links.access`)이 없으면 표를 읽지도 않고 `null`(페이지는 이미
 * 판매 캘린더 권한으로 막혀 있다). 읽기에 실패해도 캘린더는 그대로 연다(`null` — 예약 버튼만 빠진다).
 */
export async function loadOpsOtaCalendarPayload(session: AppSession): Promise<OpsOtaCalendarPayload | null> {
  // 권한 A 두 개 모두 — 페이지가 이미 판매 캘린더로 막혀 있어도 여기서 다시 본다(방어).
  if (!canViewOpsCalendar(session) || !canAccessRoomLinks(session)) return null;
  const result = await getSupabaseServiceClient()
    .from("building_listing_links")
    .select("canonical_name, listing_id, host_url")
    .eq("organization_id", session.organization.id)
    .eq("channel", "booking")
    .not("canonical_name", "is", null);
  if (result.error) {
    console.error("[room-links] ota payload read failed", { code: result.error.code });
    return buildOtaCalendarPayload({ bookingRows: [], canAccessRoomLinks: true });
  }
  return buildOtaCalendarPayload({ bookingRows: result.data ?? [], canAccessRoomLinks: true });
}

type OtaStoredLink = {
  hostUrl: string | null;
  guestUrl: string | null;
  memo: string | null;
  updatedAt: string | null;
  /** Booking.com 숙소 ID — 관리 화면 주소가 비어 있을 때 주소를 만든다(`resolveBookingHostUrl`). Airbnb 줄은 안 읽는다. */
  listingId?: string | null;
};

export type RoomOtaRowSource = {
  building: { name: string; manualId: string | null; booking: OtaStoredLink | null };
  row: {
    key: string;
    units: { roomId: string; selling: boolean; manual: boolean; airbnb: OtaStoredLink | null }[];
  };
};

/**
 * 판매 캘린더 「OTA 바로가기」용 — **객실 한 줄(키로)과 그 건물의 Booking.com 줄만** 읽는다(2026-12-03 점검: 예전엔
 * 룸 링크 화면 전체(모든 객실 × 30일 요금)를 매번 읽었다). 행 키 · 판매 계정 판정은 룸 링크 화면과 같은
 * `groupRoomLinks` · `pickSellingUnits` 를 이 줄의 유닛에만 돌려 같은 결과를 낸다.
 * service-role 로 읽으므로 모든 읽기에 세션 조직을 건다. 호출부(공용 액션)가 권한 A 를 먼저 확인한다.
 * 없는 키 · 다른 회사 키 → `null`.
 */
export async function loadRoomOtaRowSource(session: AppSession, roomKey: string): Promise<RoomOtaRowSource | null> {
  const organizationId = session.organization.id;
  const supabase = getSupabaseServiceClient();
  const toStored = (row: {
    host_url: string | null;
    guest_url: string | null;
    memo: string | null;
    updated_at: string | null;
    listing_id?: string | null;
  }): OtaStoredLink => ({
    guestUrl: row.guest_url,
    hostUrl: row.host_url,
    listingId: row.listing_id ?? null,
    memo: row.memo,
    updatedAt: row.updated_at,
  });

  // 직접 추가한 객실(`manual:<id>`) — 한 줄 한 유닛, 판매 표시 없음.
  if (roomKey.startsWith("manual:")) {
    const manualRoomId = roomKey.slice("manual:".length);
    const room = await supabase
      .from("room_link_rooms")
      .select("id, name, canonical_name, manual_building_id")
      .eq("organization_id", organizationId)
      .eq("id", manualRoomId)
      .maybeSingle();
    if (room.error) throw new Error(room.error.message);
    if (!room.data) return null;
    // `mergeManualRoomLinks` 와 같은 순서 — Beds24 건물 이름이 있으면 그 건물, 없으면 직접 추가한 건물.
    let buildingName = room.data.canonical_name;
    const manualBuildingId = buildingName ? null : room.data.manual_building_id;
    if (manualBuildingId) {
      const building = await supabase
        .from("room_link_buildings")
        .select("name")
        .eq("organization_id", organizationId)
        .eq("id", manualBuildingId)
        .maybeSingle();
      if (building.error) throw new Error(building.error.message);
      buildingName = building.data?.name ?? null;
    }
    if (!buildingName) return null;
    const bookingRow = manualBuildingId
      ? supabase
          .from("building_listing_links")
          .select("host_url, guest_url, listing_id, memo, updated_at")
          .eq("organization_id", organizationId)
          .eq("channel", "booking")
          .eq("manual_building_id", manualBuildingId)
          .maybeSingle()
      : supabase
          .from("building_listing_links")
          .select("host_url, guest_url, listing_id, memo, updated_at")
          .eq("organization_id", organizationId)
          .eq("channel", "booking")
          .eq("canonical_name", buildingName)
          .is("manual_building_id", null)
          .maybeSingle();
    const [link, booking] = await Promise.all([
      supabase
        .from("room_listing_links")
        .select("host_url, guest_url, memo, updated_at")
        .eq("organization_id", organizationId)
        .eq("channel", "airbnb")
        .eq("manual_room_id", room.data.id)
        .maybeSingle(),
      bookingRow,
    ]);
    if (link.error) throw new Error(link.error.message);
    if (booking.error) throw new Error(booking.error.message);
    return {
      building: { booking: booking.data ? toStored(booking.data) : null, manualId: manualBuildingId, name: buildingName },
      row: {
        key: roomKey,
        units: [{ airbnb: link.data ? toStored(link.data) : null, manual: true, roomId: room.data.id, selling: false }],
      },
    };
  }

  // Beds24 객실 — 이 회사 객실 목록에서 같은 행 키가 나오는 유닛만.
  const rooms = await fetchRoomCatalogRows(organizationId, supabase);
  if (rooms.error) throw new Error(rooms.error.message);
  const candidates = rooms.data
    .map((row) => {
      const property = Array.isArray(row.properties) ? row.properties[0] : row.properties;
      return { property: property?.name, row };
    })
    .filter(({ property, row }) => opsUnitRoomKey({ propertyName: property, roomLabel: row.room_label }) === roomKey);
  if (candidates.length === 0) return null;
  const ids = candidates.map(({ row }) => row.id);
  const buildingName = roomKey.slice(0, roomKey.indexOf(ROOM_AXIS_SEPARATOR));
  const today = tokyoToday();

  const [links, booking, rates] = await Promise.all([
    supabase
      .from("room_listing_links")
      .select("room_id, host_url, guest_url, listing_id, memo, updated_at")
      .eq("organization_id", organizationId)
      .eq("channel", "airbnb")
      .in("room_id", ids),
    supabase
      .from("building_listing_links")
      .select("host_url, guest_url, listing_id, memo, updated_at")
      .eq("organization_id", organizationId)
      .eq("channel", "booking")
      .eq("canonical_name", buildingName)
      .is("manual_building_id", null)
      .maybeSingle(),
    readAllPages<{ room_id: string; stay_date: string; min_stay: number | null }>((from, to) =>
      supabase
        .from("room_daily_rates")
        .select("room_id, stay_date, min_stay")
        .eq("organization_id", organizationId)
        .in("room_id", ids)
        .gte("stay_date", today)
        .lt("stay_date", ymdShift(today, ROOM_LINK_SELLING_WINDOW_DAYS))
        .order("room_id", { ascending: true })
        .order("stay_date", { ascending: true })
        .range(from, to),
    ),
  ]);
  if (links.error) throw new Error(links.error.message);
  if (booking.error) throw new Error(booking.error.message);
  const activeNights = new Map<string, number>();
  for (const row of rates.error ? [] : (rates.data ?? [])) {
    activeNights.set(row.room_id, (activeNights.get(row.room_id) ?? 0) + (isActiveUnitMinStay(row.min_stay) ? 1 : 0));
  }

  const grouped = groupRoomLinks({
    buildingOrder: [],
    links: (links.data ?? []).map((row) => ({
      channel: "airbnb" as const,
      guestUrl: row.guest_url,
      hostUrl: row.host_url,
      listingId: row.listing_id,
      memo: row.memo,
      roomId: row.room_id as string,
      updatedAt: row.updated_at,
    })),
    units: candidates.map(({ property, row }) => ({
      activeNights: activeNights.get(row.id) ?? null,
      externalMinimumStay: row.external_minimum_stay,
      id: row.id,
      propertyName: property,
      roomLabel: row.room_label,
      status: row.status,
    })),
  });
  const row = grouped.flatMap((building) => building.rows).find((candidate) => candidate.key === roomKey);
  if (!row) return null;
  return {
    building: { booking: booking.data ? toStored(booking.data) : null, manualId: null, name: buildingName },
    row: {
      key: row.key,
      units: row.units.map((unit) => {
        const airbnb = unit.links.airbnb;
        return {
          airbnb: airbnb
            ? { guestUrl: airbnb.guestUrl, hostUrl: airbnb.hostUrl, memo: airbnb.memo, updatedAt: airbnb.updatedAt }
            : null,
          manual: false,
          roomId: unit.roomId,
          selling: unit.selling,
        };
      }),
    },
  };
}
