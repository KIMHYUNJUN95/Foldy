/**
 * 판매 캘린더 「OTA 바로가기」 — 순수 규칙(2026-12-03). DB · 세션을 모른다 — 테스트로 고정한다(`ops-ota-links-model.test.ts`).
 *
 * 도메인 계약: docs/product/35-room-links.md → 「판매 캘린더 OTA 바로가기」
 *
 * - 객실 → Airbnb(객실 · 계정마다)와 Booking.com(건물 공통) 링크를 고른다(`selectRoomOtaLinks`).
 * - 복사한 주소를 읽어 채널 · ID 를 알아낸다(`detectPastedOtaLink`) → 저장 입력으로 바꾼다(`otaConnectInput`).
 * - 예약 → 채널의 예약 상세 주소(`buildOtaReservationUrl`).
 * - 페이지가 브라우저로 보내는 값(`buildOtaCalendarPayload`) — **`room_links.access` 가 없으면 `null`**(권한 A, 서버에서 거른다).
 */
import { ROOM_AXIS_SEPARATOR } from "@/lib/ops-room-key";
import {
  bookingExtranetUrlFor,
  isChannelUrl,
  isInsecureLinkUrl,
  normalizeLinkUrl,
  parseAirbnbListingId,
  parseBookingHotelId,
  pickRowCopyUnit,
  type RoomLinkChannel,
} from "@/lib/room-links-model";

// ── 페이지가 보내는 값 ───────────────────────────────────────────────────

/** 판매 캘린더 페이지 → 브라우저. 없으면(`null`) 바로가기 · 예약 버튼을 아예 그리지 않는다. */
export type OpsOtaCalendarPayload = {
  /** 캘린더 건물 이름(행 키 앞부분) → Booking.com 숙소 ID(`hotel_id`). 예약 상세 주소에 쓴다. */
  bookingHotelIds: Record<string, string>;
};

export type OtaBookingBuildingRow = {
  canonical_name: string | null;
  listing_id: string | null;
  host_url: string | null;
};

const HOTEL_ID = /^\d{4,}$/;

/**
 * 권한 A(판매 캘린더 `ops_admin.access` **그리고** 룸 링크 `room_links.access`)를 통과했을 때만 값을 만든다.
 * 페이지는 이미 판매 캘린더 권한으로 막혀 있으니 여기선 룸 링크 권한만 받는다 — 없으면 링크 데이터를 한 글자도 보내지 않는다.
 */
export function buildOtaCalendarPayload(args: {
  canAccessRoomLinks: boolean;
  bookingRows: readonly OtaBookingBuildingRow[];
}): OpsOtaCalendarPayload | null {
  if (!args.canAccessRoomLinks) return null;
  const bookingHotelIds: Record<string, string> = {};
  for (const row of args.bookingRows) {
    const building = row.canonical_name?.trim();
    if (!building) continue;
    const id = row.listing_id && HOTEL_ID.test(row.listing_id) ? row.listing_id : parseBookingHotelId(row.host_url);
    if (id) bookingHotelIds[building] = id;
  }
  return { bookingHotelIds };
}

/** 행 키(`건물::객실`) → 건물 이름. 룸 링크 · 캘린더가 같은 키를 쓴다(`opsUnitRoomKey`). */
export function otaBuildingOfRoomKey(roomKey: string): string {
  const at = roomKey.indexOf(ROOM_AXIS_SEPARATOR);
  return at < 0 ? roomKey : roomKey.slice(0, at);
}

// ── 객실 하나의 링크 고르기 ─────────────────────────────────────────────

type LinkView = { hostUrl: string | null; guestUrl: string | null };
/**
 * 저장된 줄 — 서버만 `updatedAt` · `memo` 를 채운다(낙관적 동시성 · 메모 보존용, 브라우저로 보내지 않는다).
 * `listingId` 는 Booking.com 숙소 ID(`building_listing_links.listing_id`) — 관리 화면 주소가 비어 있을 때 주소를 만든다.
 */
type StoredLink = LinkView & { updatedAt?: string | null; memo?: string | null; listingId?: string | null };
type UnitView = { roomId: string; selling: boolean; manual: boolean; airbnb: StoredLink | null };
type RowView = { key: string; units: readonly UnitView[] };
type BuildingView = { name: string; manualId: string | null; booking: StoredLink | null };

/** 바로가기 시트 · 팝오버가 그리는 값 — 링크 주소만(메모 · 수정 시각 · 계정 id 는 안 싣는다). */
export type RoomOtaLinks = {
  roomKey: string;
  airbnb: LinkView | null;
  booking: LinkView | null;
  /** 붙여 넣은 Airbnb 주소를 연결할 계정이 정해져 있나 — 여러 계정이 다 쉬는 중이면 `false`(룸 링크에서 계정을 골라야 한다). */
  canConnectAirbnb: boolean;
  /**
   * Booking.com 묶음에 손님 페이지는 있는데 관리 화면 주소가(숙소 ID 로도) 없나 — 그러면 묶음 안에 「관리 화면 연결」 줄을 보인다.
   * 이 값은 권한 A 를 통과한 읽기에서만 온다(연결 권한 = 읽기 권한).
   */
  canConnectBookingHost: boolean;
};

/**
 * 저장 대상에 이미 있는 줄 — 주소가 **비어 있는** 줄(메모만 남은 줄)이면 그 줄의 `updatedAt` 으로 고친다
 * (낙관적 동시성 유지, 메모는 그대로). 줄이 없으면 `null` → 새로 만든다.
 */
export type RoomOtaExistingRow = { updatedAt: string | null; memo: string; guestUrl: string | null };

/** 서버가 저장할 때 쓰는 대상 — 브라우저로 보내지 않는다. `hasLink` 는 **실제 주소가 있나**(빈 줄은 없는 것). */
export type RoomOtaConnectTargets = {
  airbnbUnit: { roomId: string; manual: boolean; hasLink: boolean; existing: RoomOtaExistingRow | null } | null;
  booking: {
    building: string;
    manualBuildingId: string | null;
    hasLink: boolean;
    /** 관리 화면 주소가 있나(저장된 주소 또는 숙소 ID 로 만든 주소) — 「관리 화면 연결」은 이게 `false` 일 때만. */
    hasHost: boolean;
    existing: RoomOtaExistingRow | null;
  };
};

const existingRow = (link: StoredLink | null): RoomOtaExistingRow | null =>
  link ? { guestUrl: link.guestUrl || null, memo: link.memo ?? "", updatedAt: link.updatedAt ?? null } : null;

const nonEmpty = (link: StoredLink | null): LinkView | null =>
  link && (link.hostUrl || link.guestUrl) ? { guestUrl: link.guestUrl || null, hostUrl: link.hostUrl || null } : null;

/**
 * Booking.com 관리 화면 주소 — 저장된 주소가 있으면 그대로, 비어 있으면 숙소 ID(`listing_id`, 숫자 4자리 이상)로
 * 엑스트라넷 홈 주소를 만든다(룸 링크 저장과 같은 `bookingExtranetUrlFor`). 둘 다 없으면 `null`.
 */
export function resolveBookingHostUrl(link: { hostUrl?: string | null; listingId?: string | null } | null): string | null {
  if (!link) return null;
  if (link.hostUrl) return link.hostUrl;
  const id = link.listingId?.trim();
  return id && HOTEL_ID.test(id) ? bookingExtranetUrlFor(id) : null;
}

const bookingView = (link: StoredLink | null): LinkView | null => {
  if (!link) return null;
  return nonEmpty({ guestUrl: link.guestUrl, hostUrl: resolveBookingHostUrl(link) });
};

/**
 * 객실 한 줄에서 Airbnb · Booking.com 링크를 고른다.
 * - Airbnb 는 **지금 파는 계정**(룸 링크 「복사」와 같은 `pickRowCopyUnit`). 다 쉬는 중이면 링크가 있는 첫 계정의
 *   **호스트 화면만** 보인다 — 쉬는 계정의 손님 페이지는 손님에게 보내지 않는다(룸 링크와 같은 규칙).
 * - Booking.com 은 건물 공통 한 줄.
 * - 빈 링크(호스트 · 손님 둘 다 없음)는 `null` — 화면이 그 묶음을 빼고, 둘 다 없으면 「붙여 넣기」를 보인다.
 */
export function selectRoomOtaLinks(
  building: BuildingView,
  row: RowView,
): { view: RoomOtaLinks; targets: RoomOtaConnectTargets } {
  const copyUnit = pickRowCopyUnit(row);
  const shown = copyUnit ?? row.units.find((unit) => nonEmpty(unit.airbnb)) ?? null;
  const shownLink = shown ? nonEmpty(shown.airbnb) : null;
  const airbnb = shownLink
    ? { guestUrl: shown === copyUnit ? shownLink.guestUrl : null, hostUrl: shownLink.hostUrl }
    : null;
  // 연결 대상: 파는 계정, 아니면 계정이 하나뿐일 때 그 계정.
  const connectUnit = copyUnit ?? (row.units.length === 1 ? row.units[0] : null);

  const booking = bookingView(building.booking);

  return {
    targets: {
      airbnbUnit: connectUnit
        ? {
            existing: existingRow(connectUnit.airbnb),
            hasLink: nonEmpty(connectUnit.airbnb) !== null,
            manual: connectUnit.manual,
            roomId: connectUnit.roomId,
          }
        : null,
      booking: {
        building: building.name,
        existing: existingRow(building.booking),
        hasHost: Boolean(booking?.hostUrl),
        hasLink: booking !== null,
        manualBuildingId: building.manualId,
      },
    },
    view: {
      airbnb: airbnb && (airbnb.hostUrl || airbnb.guestUrl) ? airbnb : null,
      booking,
      canConnectAirbnb: connectUnit !== null,
      canConnectBookingHost: Boolean(booking && booking.guestUrl && !booking.hostUrl),
      roomKey: row.key,
    },
  };
}

// ── 복사한 주소 읽기 ────────────────────────────────────────────────────

export type PastedOtaLinkError = "empty" | "invalid" | "insecure" | "not_ota";

export type PastedOtaLink = {
  channel: RoomLinkChannel;
  /** Airbnb 리스팅 ID · Booking.com 숙소 ID. 짧은 공유 링크(`abnb.me`, `/h/…`)엔 없다 — `null`. */
  id: string | null;
  url: string;
};

const URL_IN_TEXT = /https?:\/\/[^\s<>"'「」]+/i;

/**
 * 앱의 「공유 → 링크 복사」 글을 읽는다. 공유 글엔 숙소 이름 · 설명이 섞여 오므로 **첫 주소만** 꺼낸다.
 * https 만 받고(`normalizeLinkUrl`), 채널 도메인(`isChannelUrl`)이 아니면 `not_ota`.
 */
export function detectPastedOtaLink(text: string | null | undefined): { ok: true; link: PastedOtaLink } | { ok: false; error: PastedOtaLinkError } {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return { error: "empty", ok: false };
  const candidate = (URL_IN_TEXT.exec(trimmed)?.[0] ?? trimmed).replace(/[),.。、]+$/, "");
  if (isInsecureLinkUrl(candidate)) return { error: "insecure", ok: false };
  const url = normalizeLinkUrl(candidate);
  if (!url) return { error: "invalid", ok: false };
  if (isChannelUrl(url, "airbnb")) return { link: { channel: "airbnb", id: parseAirbnbListingId(url), url }, ok: true };
  if (isChannelUrl(url, "booking")) return { link: { channel: "booking", id: parseBookingHotelId(url), url }, ok: true };
  return { error: "not_ota", ok: false };
}

/**
 * 읽은 주소 → 룸 링크 저장 입력(`parseRoomLinkInput` 의 host · guest). 서버가 이 결과를 다시 검증한다.
 * - Airbnb: ID 가 있으면 호스트 = ID(편집 화면 주소가 만들어진다). 손님 페이지 = 공개 주소(호스트 주소를 붙였으면
 *   `www.airbnb.com/rooms/<ID>`). ID 가 없는 짧은 링크는 손님 페이지로만.
 * - Booking.com: 엑스트라넷 주소(`hotel_id`)면 호스트 = 숙소 ID, 아니면 손님 페이지.
 */
export function otaConnectInput(link: PastedOtaLink): { channel: RoomLinkChannel; host: string; guest: string } {
  if (link.channel === "airbnb") {
    if (!link.id) return { channel: "airbnb", guest: link.url, host: "" };
    const isHostScreen = /\/(?:hosting|manage-your-space)\//.test(new URL(link.url).pathname);
    return {
      channel: "airbnb",
      guest: isHostScreen ? `https://www.airbnb.com/rooms/${link.id}` : link.url,
      host: link.id,
    };
  }
  if (link.id) return { channel: "booking", guest: "", host: link.id };
  return { channel: "booking", guest: link.url, host: "" };
}

/** 「관리 화면 연결」에 붙인 주소가 Booking.com 관리 화면(숙소 ID 가 있는 주소)이 아닐 때. */
export type BookingHostPasteError = PastedOtaLinkError | "not_booking_host";

/**
 * 「관리 화면 연결」(Booking.com 묶음 안) — 붙인 글에서 **숙소 ID(`hotel_id`)가 있는 Booking.com 관리 화면 주소**만 받는다.
 * 손님 페이지 주소 · Airbnb 주소 · ID 없는 주소는 `not_booking_host`. 화면 · 서버가 같이 쓴다(서버가 다시 검증).
 */
export function detectBookingHostPaste(
  text: string | null | undefined,
): { ok: true; link: PastedOtaLink & { channel: "booking"; id: string } } | { ok: false; error: BookingHostPasteError } {
  const detected = detectPastedOtaLink(text);
  if (!detected.ok) return detected;
  const { link } = detected;
  if (link.channel !== "booking" || !link.id) return { error: "not_booking_host", ok: false };
  return { link: { ...link, channel: "booking", id: link.id }, ok: true };
}

/**
 * 「관리 화면 연결」 저장 오류 → 화면 오류 코드. 이 경로는 **저장돼 있던 손님 주소를 그대로 다시 넣으므로**, 손님 주소 검사
 * 오류(`guest_*`)는 붙인 주소가 아니라 옛 손님 주소 문제다 — `stored_guest_invalid`(룸 링크에서 고치라고 안내). 나머지는 그대로.
 */
export function bookingHostSaveError<E extends string>(error: E): E | "stored_guest_invalid" {
  return error === "guest_invalid" || error === "guest_insecure" || error === "guest_channel" ? "stored_guest_invalid" : error;
}

// ── 예약 → 채널 예약 상세 ───────────────────────────────────────────────

const RESERVATION_REF = /^[A-Za-z0-9-]{4,40}$/;

/**
 * 채널의 예약 상세 주소. 수기 예약 · 예약번호 없음 · (Booking.com 인데) 숙소 ID 모름이면 `null` — 버튼을 그리지 않는다.
 * - Airbnb: `https://www.airbnb.com/hosting/reservations/details/<HM…>`
 * - Booking.com: 엑스트라넷 예약 상세(`res_id` + `hotel_id`)
 */
export function buildOtaReservationUrl(args: {
  channel: "airbnb" | "booking" | "manual" | string | null | undefined;
  reference: string | null | undefined;
  hotelId?: string | null;
}): string | null {
  const reference = String(args.reference ?? "").trim();
  if (!RESERVATION_REF.test(reference)) return null;
  if (args.channel === "airbnb") {
    return `https://www.airbnb.com/hosting/reservations/details/${encodeURIComponent(reference)}`;
  }
  if (args.channel === "booking") {
    const hotelId = String(args.hotelId ?? "").trim();
    if (!HOTEL_ID.test(hotelId) || !/^\d+$/.test(reference)) return null;
    return `https://admin.booking.com/hotel/hoteladmin/extranet_ng/manage/booking.html?res_id=${reference}&hotel_id=${hotelId}`;
  }
  return null;
}
