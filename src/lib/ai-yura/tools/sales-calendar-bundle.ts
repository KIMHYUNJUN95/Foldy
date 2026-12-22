import { hasAdminWebAccess } from "@/config/capabilities";
import { canAccessRoomLinks, canViewOpsCalendar } from "@/lib/ops-admin";
import { stayNights } from "@/lib/ops-manual-booking";
import { addDays } from "@/lib/ops-revenue";
import { getCanonicalRoomLabel } from "@/lib/room-label-normalization";
import type { AppSession } from "@/lib/session";
import { isUuid } from "../chat/chat-model";
import { hrefs, isDateKey, matchProperty, MONTH_KEY, propertyInput, propertyNames, refuse, reservationEvidence } from "./core-bundle";
import type { YuraBundle, YuraOpsRoom, YuraRecentBooking, YuraTool, YuraToolResult } from "./types";

/**
 * 판매 캘린더 묶음(Y5-2) — 판매 캘린더 화면의 읽기(문서 51c §4 · §8-1).
 *
 * - 화면이 부르는 액션 · 본체를 화면과 같은 인자로 부른다. 새 계산을 만들지 않는다.
 * - 모델은 줄 키 · 유닛 id 를 모른다. 사람이 말한 건물 · 객실 이름을 이 회사 판매 캘린더의 줄에서 찾고, 결과에도 이름만 싣는다.
 * - 화면의 문과 같다: 판매 캘린더 권한 + 관리자 웹 접근. 권한이 없으면 읽기 전에 거절한다.
 * - 이 파일은 순수하다(DB · 네트워크 없음) — 실제 읽기는 `chat/chat-tool-loaders.ts` 가 넣어 준다.
 */

/** `loadRoomAvailability` · `loadReservationMoveTargets` 가 받는 가장 긴 기간(`AVAILABILITY_MAX_DAYS`). */
export const AVAILABILITY_NIGHTS_MAX = 62;
/** 기간을 안 주면 판매 캘린더의 30일 보기만큼. */
const AVAILABILITY_DEFAULT_NIGHTS = 30;
export const ROOM_NAMES_MAX = 60;
export const MOVE_TARGETS_MAX = 80;
export const CHANGE_GROUPS_MAX = 20;
const CHANGE_ROOMS_MAX = 8;
export const RECENT_BOOKINGS_MAX = 20;
/** 화면의 창 밖 숙박을 어디까지 보나 — 오늘부터 이만큼의 숙박 날짜. 그 뒤는 보지 않는다(결과에 본 범위를 싣는다). */
export const RECENT_OUTSIDE_STAY_DAYS = 365;
export const RECENT_OUTSIDE_MAX = 10;
const RECENT_EVIDENCE_MAX = 3;
/** 최근 예약에서 직접 고르는 기간의 가장 긴 폭(`RECENT_BOOKINGS_MAX_SPAN_DAYS`). */
const RECENT_SPAN_DAYS_MAX = 31;

const canSeeSalesCalendar = (session: AppSession) => canViewOpsCalendar(session) && hasAdminWebAccess(session);

function nameInput(raw: unknown): string | null {
  return typeof raw === "string" && raw.trim() && raw.length <= 100 ? raw.trim() : null;
}

/** 사람이 말한 건물 · 객실 → 판매 캘린더의 줄. 못 찾으면 숫자 대신 후보 이름을 돌려준다. */
export function findOpsRoom(rooms: readonly YuraOpsRoom[], wantedProperty: string, wantedRoom: string): { room: YuraOpsRoom } | { miss: Record<string, unknown> } {
  const names = propertyNames(rooms);
  const property = matchProperty(wantedProperty, names);
  if (!property) return { miss: { properties: names, propertyNotFound: true } };
  const inProperty = rooms.filter((room) => room.propertyName === property);
  // 적힌 이름 그대로(대소문자만 무시)가 먼저다. 없을 때만 화면과 같은 객실 이름 정규화로 다시 맞춘다.
  const key = (label: string) => getCanonicalRoomLabel(property, label).toLowerCase();
  const exact = inProperty.filter((room) => room.roomLabel.toLowerCase() === wantedRoom.toLowerCase());
  const hits = exact.length > 0 ? exact : inProperty.filter((room) => key(room.roomLabel) === key(wantedRoom));
  if (hits.length === 1) return { room: hits[0] };
  const candidates = hits.length > 1 ? hits : inProperty;
  return {
    miss: {
      property,
      [hits.length > 1 ? "roomAmbiguous" : "roomNotFound"]: true,
      rooms: candidates.slice(0, ROOM_NAMES_MAX).map((room) => room.roomLabel),
      roomsOmitted: Math.max(0, candidates.length - ROOM_NAMES_MAX),
    },
  };
}

const salesEvidence = (surface: "admin" | "mobile", kind: string, start: string, label: string) => ({ href: hrefs.sales[surface], kind, label, params: { mode: "rolling", start } });

const RUN = {
  async room_availability(input, ctx, loaders) {
    if (!canSeeSalesCalendar(ctx.session)) return refuse("no_permission");
    const wantedProperty = nameInput(input.property);
    const wantedRoom = nameInput(input.room);
    if (!wantedProperty || !wantedRoom) return refuse("invalid_input");
    if (input.start !== undefined && !isDateKey(input.start)) return refuse("invalid_input");
    if (input.lastNight !== undefined && !isDateKey(input.lastNight)) return refuse("invalid_input");
    const snapshot = await loaders.opsRooms(ctx.session);
    if (!snapshot) return refuse("failed");
    if (snapshot.rooms.length === 0) return { data: { noRooms: true }, evidence: [], ok: true };
    const start = (input.start as string | undefined) ?? snapshot.today;
    const lastNight = (input.lastNight as string | undefined) ?? addDays(start, AVAILABILITY_DEFAULT_NIGHTS - 1);
    const toExclusive = addDays(lastNight, 1);
    if (lastNight < start || stayNights(start, toExclusive).length > AVAILABILITY_NIGHTS_MAX) return refuse("invalid_input");
    const found = findOpsRoom(snapshot.rooms, wantedProperty, wantedRoom);
    if ("miss" in found) return { data: found.miss, evidence: [], ok: true };
    const result = await loaders.roomAvailability({ from: start, roomIds: found.room.roomIds, roomKey: found.room.key, toExclusive });
    // 기간은 위에서 이미 봤다 — 여기서 `bad_range` 가 오면 입력이 아니라 읽기 쪽 문제다.
    if (!result.ok) return refuse(result.error === "forbidden" ? "no_permission" : "failed");
    const nights = stayNights(start, toExclusive);
    const taken = new Set([...result.booked, ...result.unsellable]);
    const free = nights.filter((night) => !taken.has(night));
    return {
      data: {
        allFree: free.length === nights.length,
        booked: result.booked,
        // 본체는 「판매를 막은 밤」과 「요금을 아직 받지 못한 밤」을 나눠 주지 않는다 — 어느 쪽인지 모르는 채로 싣는다.
        closedOrNoRate: result.unsellable,
        free,
        nights: nights.length,
        period: { lastNight, start },
        property: found.room.propertyName,
        room: found.room.roomLabel,
      },
      evidence: [salesEvidence(ctx.surface, "vacancy", start, `${start} – ${lastNight}`)],
      ok: true,
    };
  },

  async reservation_move_targets(input, ctx, loaders) {
    if (!canSeeSalesCalendar(ctx.session)) return refuse("no_permission");
    const fromScreen = ctx.context?.kind === "reservation" ? ctx.context.id : undefined;
    const reservationId = input.reservationId ?? fromScreen;
    if (!isUuid(reservationId)) return refuse("invalid_input");
    if (input.arrival !== undefined && !isDateKey(input.arrival)) return refuse("invalid_input");
    const found = await loaders.moveTargets(ctx.session, { arrival: input.arrival as string | undefined, reservationId });
    if (!found.ok) return refuse(found.error === "forbidden" ? "no_permission" : found.error);
    // 체크아웃 날 밤은 묵지 않는다 — 마지막 밤은 체크아웃 전날.
    const asked = { checkIn: found.arrival, checkOut: found.departure, datesChanged: found.datesChanged, lastNight: addDays(found.departure, -1) };
    const reservation = {
      checkIn: found.reservation.checkIn,
      checkOut: found.reservation.checkOut,
      id: found.reservation.id,
      isCancelled: found.reservation.isCancelled,
      property: found.reservation.propertyName,
      room: found.reservation.roomLabel,
    };
    const evidence = [reservationEvidence(ctx.surface, found.reservation)];
    const blocked = "blocked" in found ? found.blocked : null;
    // 화면이 옮기기를 내지 않는 예약 — 방 목록 대신 사유만.
    if (blocked === "cancelled" || blocked === "inquiry_or_request") return { data: { asked, cannotMove: blocked, reservation }, evidence, ok: true };
    // 화면은 지난 날짜로 옮기는 것을 막는다.
    if (found.datesChanged && found.arrival < ctx.today) return refuse("invalid_input");
    if ("blocked" in found) {
      const limit = blocked === "too_many_rooms" ? { max: MOVE_TARGETS_MAX, roomsTotal: found.roomsTotal } : blocked === "stay_too_long" ? { maxNights: AVAILABILITY_NIGHTS_MAX } : {};
      return { data: { asked, cannotMove: blocked, ...limit, reservation }, evidence, ok: true };
    }
    const list = found.targets.slice(0, MOVE_TARGETS_MAX);
    const count = (state: string) => found.targets.filter((target) => target.state === state).length;
    return {
      data: {
        asked,
        counts: { booked: count("booked"), free: count("free"), unsellable: count("unsellable") },
        reservation,
        rooms: list.map((target) => ({ clashGuest: target.clashGuest, room: target.roomLabel, state: target.state })),
        roomsOmitted: found.targets.length - list.length,
        roomsTotal: found.targets.length,
      },
      evidence,
      ok: true,
    };
  },

  async price_change_history(_input, ctx, loaders) {
    if (!canSeeSalesCalendar(ctx.session)) return refuse("no_permission");
    const found = await loaders.changeHistory();
    if (!found.ok) return refuse(found.error === "forbidden" ? "no_permission" : "failed");
    const list = found.groups.slice(0, CHANGE_GROUPS_MAX);
    return {
      data: {
        changes: list.map((group) => ({
          at: group.at,
          by: group.by,
          cells: group.cellCount,
          dates: { from: group.dateFrom, to: group.dateTo },
          fields: group.fields,
          rooms: group.rooms.slice(0, CHANGE_ROOMS_MAX),
          roomsOmitted: Math.max(0, group.rooms.length - CHANGE_ROOMS_MAX),
          source: group.source,
        })),
        changesOmitted: found.groups.length - list.length,
        changesTotal: found.groups.length,
        hasOlder: found.hasOlder,
        // 한 번에 읽는 칸 수를 넘었다 — 이 기간의 기록이 다 실리지 않았다.
        incomplete: found.truncated,
        window: { from: found.windowFrom, to: "now" },
      },
      evidence: [salesEvidence(ctx.surface, "sales", ctx.today, ctx.today)],
      ok: true,
    };
  },

  async recent_bookings(input, ctx, loaders) {
    if (!canSeeSalesCalendar(ctx.session)) return refuse("no_permission");
    const wanted = propertyInput(input.property);
    if (wanted === null) return refuse("invalid_input");
    if (input.stayMonth !== undefined && (typeof input.stayMonth !== "string" || !MONTH_KEY.test(input.stayMonth))) return refuse("invalid_input");
    const { bookedFrom, bookedTo } = input;
    if ((bookedFrom === undefined) !== (bookedTo === undefined)) return refuse("invalid_input");
    let booked: { from: string; to: string } | undefined;
    if (bookedFrom !== undefined) {
      if (!isDateKey(bookedFrom) || !isDateKey(bookedTo) || bookedTo < bookedFrom || bookedFrom > ctx.today) return refuse("invalid_input");
      if (stayNights(bookedFrom, addDays(bookedTo, 1)).length > RECENT_SPAN_DAYS_MAX) return refuse("invalid_input");
      booked = { from: bookedFrom, to: bookedTo };
    }
    let property: string | undefined;
    if (wanted !== undefined) {
      const rooms = await loaders.opsRooms(ctx.session);
      if (!rooms) return refuse("failed");
      const names = propertyNames(rooms.rooms);
      const match = matchProperty(wanted, names);
      if (!match) return { data: { properties: names, propertyNotFound: true }, evidence: [], ok: true };
      property = match;
    }
    const window = input.stayMonth ? ({ mode: "monthly", month: input.stayMonth as string } as const) : ({ mode: "rolling" } as const);
    const snapshot = await loaders.recentBookings(ctx.session, { booked, properties: property ? [property] : [], window });
    // 고른 기간을 쓸 수 없어 기본(48시간)으로 돌아갔다 — 다른 기간의 목록을 물어본 기간 것처럼 답하지 않는다.
    if (booked && snapshot.isDefault) return refuse("invalid_input");
    const list = snapshot.bookings.slice(0, RECENT_BOOKINGS_MAX);
    const line = (booking: YuraRecentBooking) => ({
      amount: booking.amount,
      bookedAt: booking.bookedAt,
      channel: booking.channel,
      checkIn: booking.checkIn,
      checkOut: booking.checkOut,
      guestName: booking.guestName,
      id: booking.id,
      property: booking.propertyName,
      room: booking.roomLabel,
    });
    const outside = snapshot.outsideStayWindow;
    const outsideList = outside?.bookings.slice(0, RECENT_OUTSIDE_MAX) ?? [];
    const where: Record<string, string> = window.mode === "monthly" ? { mode: "monthly", ym: window.month } : { mode: "rolling", start: snapshot.stayStart };
    return {
      data: {
        booked: { defaultLast48Hours: snapshot.isDefault, from: snapshot.bookedFrom, to: snapshot.bookedTo },
        // 화면 목록에 없는 예약 — 같은 시간대에 들어왔지만 숙박이 stayWindow 밖이다. 화면 숫자(bookings)와 섞지 않는다.
        bookedOutsideStayWindow: outside
          ? {
              count: outside.bookings.length,
              list: outsideList.map(line),
              listOmitted: outside.bookings.length - outsideList.length,
              // 숙박이 이 기간에 걸친 예약만 봤다. 그 밖은 모른다.
              staysChecked: { lastNight: outside.checkedLastNight, start: outside.checkedStart },
            }
          : { unknown: true },
        bookings: list.map((booking) => ({ ...line(booking), priceWin: booking.priceWin })),
        bookingsOmitted: snapshot.bookings.length - list.length,
        bookingsTotal: snapshot.bookings.length,
        currencyCode: snapshot.currencyCode,
        ...(property ? { property } : {}),
        // 화면과 같은 범위 — 이 기간에 숙박이 걸친 예약만 센다.
        stayWindow: { lastNight: snapshot.stayLastNight, start: snapshot.stayStart },
      },
      evidence: [
        { href: hrefs.sales[ctx.surface], kind: "sales", label: `${snapshot.stayStart} – ${snapshot.stayLastNight}`, params: { ...where, ...(property ? { property } : {}) } },
        ...list.slice(0, RECENT_EVIDENCE_MAX).map((booking) => reservationEvidence(ctx.surface, booking)),
      ],
      ok: true,
    };
  },

  async room_ota_links(input, ctx, loaders) {
    // 화면의 문과 같다 — 판매 캘린더 권한과 객실 링크 권한 둘 다.
    if (!canSeeSalesCalendar(ctx.session) || !canAccessRoomLinks(ctx.session)) return refuse("no_permission");
    const wantedProperty = nameInput(input.property);
    const wantedRoom = nameInput(input.room);
    if (!wantedProperty || !wantedRoom) return refuse("invalid_input");
    const snapshot = await loaders.opsRooms(ctx.session);
    if (!snapshot) return refuse("failed");
    if (snapshot.rooms.length === 0) return { data: { noRooms: true }, evidence: [], ok: true };
    const found = findOpsRoom(snapshot.rooms, wantedProperty, wantedRoom);
    if ("miss" in found) return { data: found.miss, evidence: [], ok: true };
    const links = await loaders.roomOtaLinks(found.room.key);
    if (!links.ok) return refuse(links.error === "forbidden" ? "no_permission" : links.error);
    // 손님이 보는 주소만. 관리 화면 주소는 로더가 이미 버렸다.
    const site = (link: { guestUrl: string | null } | null) => (link ? { connected: true, guestUrl: link.guestUrl } : { connected: false, guestUrl: null });
    return {
      data: { airbnb: site(links.airbnb), booking: site(links.booking), property: found.room.propertyName, room: found.room.roomLabel },
      evidence: [salesEvidence(ctx.surface, "sales", snapshot.today, `${found.room.propertyName} ${found.room.roomLabel}`)],
      ok: true,
    };
  },
} satisfies Record<string, (...args: Parameters<YuraTool["run"]>) => Promise<YuraToolResult>>;

const SALES_CALENDAR_TOOLS: readonly YuraTool[] = [
  {
    description:
      "Whether one room is free over a period, as the sales calendar judges it: booked = nights with a reservation, closedOrNoRate = nights not sellable, either closed for sale or with no rate information yet (which one is not known; say so), free = the rest, allFree = every night is free. Give the property and room names the user said. Without dates: 30 nights from today; at most 62. lastNight = the last night slept (the day before check-out). On propertyNotFound / roomNotFound / roomAmbiguous, ask the user to choose from the returned names; do not guess.",
    input_schema: {
      additionalProperties: false,
      properties: {
        lastNight: { description: "Last night to check, YYYY-MM-DD.", type: "string" },
        property: { description: "Property name.", type: "string" },
        room: { description: "Room name or number.", type: "string" },
        start: { description: "First night to check, YYYY-MM-DD. Defaults to today.", type: "string" },
      },
      required: ["property", "room"],
      type: "object",
    },
    name: "room_availability",
    action: "src/actions/ops-calendar.ts#loadRoomAvailability",
    // 미리 거르는 칸으로는 「관리자 웹 접근도」를 적을 수 없다 — 그 조건은 run 이 본다(이 묶음의 다른 도구도 같다).
    capability: ["ops_calendar.view", "ops_admin.access"],
    guard: "in-action",
    outside: "none",
    permissionSource: "session",
    risk: "read",
    run: RUN.room_availability,
    secretOutput: false,
  },
  {
    description:
      "Rooms in the same property a reservation could move to, as the sales calendar's move panel shows: state free / booked (clashGuest = the guest in the way) / unsellable (closed or no rate information yet; which one is not known) / current. Read only. Without reservationId it uses the reservation open on screen. arrival = a new check-in date to test (same number of nights); without it the reservation's own dates. Nights already past are not checked. cannotMove = no room list, and not an input error: cancelled, inquiry_or_request, stay_ended, stay_too_long or too_many_rooms (too large here; point to the sales calendar).",
    input_schema: {
      additionalProperties: false,
      properties: {
        arrival: { description: "New check-in date to test, YYYY-MM-DD.", type: "string" },
        reservationId: { description: "Reservation id from find_reservations.", type: "string" },
      },
      type: "object",
    },
    name: "reservation_move_targets",
    action: "src/actions/ops-calendar.ts#loadReservationMoveTargets",
    capability: ["ops_calendar.view", "ops_admin.access"],
    guard: "in-action",
    outside: "none",
    permissionSource: "session",
    risk: "read",
    run: RUN.reservation_move_targets,
    secretOutput: false,
  },
  {
    description:
      "Changes to price, minimum stay and sales blocks in the last 7 days, newest first, as the sales calendar's change history shows: who (by), when (at, local time with UTC offset), source (app or beds24), cells, rooms, dates, and per field the value range before (from) and after (to). Field block: 1 = blocked, 0 = open. hasOlder = older records exist. incomplete = too many to read; say the list is partial.",
    input_schema: { additionalProperties: false, properties: {}, type: "object" },
    name: "price_change_history",
    action: "src/actions/ops-calendar.ts#loadOpsChangeHistory",
    capability: ["ops_calendar.view", "ops_admin.access"],
    guard: "in-action",
    outside: "none",
    permissionSource: "session",
    risk: "read",
    run: RUN.price_change_history,
    secretOutput: false,
  },
  {
    description:
      "Reservations that came in recently, newest first, as the sales calendar's recent bookings panel shows: guest, room, stay dates, channel, bookedAt (local time with UTC offset), amount (currencyCode) and priceWin (booked after a price change: average before and after). Default = booked in the last 48 hours; bookedFrom + bookedTo pick booking dates instead (both, at most 31 days). Like the screen, bookings counts only stays touching stayWindow (30 days from today, or stayMonth); say that range. bookedOutsideStayWindow = booked in the same period but staying outside stayWindow; not on the screen, so report it separately and never add it into bookings. It covers only stays within staysChecked (others are unknown); unknown true = not read. Cancelled reservations are left out.",
    input_schema: {
      additionalProperties: false,
      properties: {
        bookedFrom: { description: "First booking date, YYYY-MM-DD.", type: "string" },
        bookedTo: { description: "Last booking date, YYYY-MM-DD.", type: "string" },
        property: { description: "Property name, to narrow to one.", type: "string" },
        stayMonth: { description: "Month of the stay window, YYYY-MM, instead of the next 30 days.", type: "string" },
      },
      type: "object",
    },
    name: "recent_bookings",
    action: "src/lib/ops-calendar.ts#getOpsRecentBookings",
    capability: ["ops_calendar.view", "ops_admin.access"],
    guard: "loader",
    outside: "none",
    permissionSource: "session",
    risk: "read",
    run: RUN.recent_bookings,
    secretOutput: false,
  },
  {
    description:
      "One room's public listing pages on booking sites (Airbnb, Booking.com): guestUrl = the address a guest sees. connected false = site not linked for the room; guestUrl null = linked, no public address known. Give the names the user said. On propertyNotFound / roomNotFound / roomAmbiguous, ask the user to choose from the returned names.",
    input_schema: {
      additionalProperties: false,
      properties: {
        property: { description: "Property name.", type: "string" },
        room: { description: "Room name or number.", type: "string" },
      },
      required: ["property", "room"],
      type: "object",
    },
    name: "room_ota_links",
    action: "src/actions/ops-ota-links.ts#loadRoomOtaLinks",
    capability: ["ops_calendar.view", "room_links.access"],
    capabilityMode: "all",
    guard: "in-action",
    outside: "none",
    permissionSource: "session",
    risk: "read",
    run: RUN.room_ota_links,
    secretOutput: true,
  },
];

export const YURA_SALES_CALENDAR_BUNDLE: YuraBundle = {
  // 화면의 문(`hasAdminWebAccess`)과 같다 — 관리자 웹 접근이 없으면 묶음 이름도 싣지 않는다.
  allCapability: ["admin_web.access"],
  anyCapability: ["ops_calendar.view", "ops_admin.access"],
  defaultLevel: "read",
  key: "sales_calendar",
  keywords: {
    en: ["available", "availability", "free room", "move", "switch room", "price change", "rate change", "minimum stay", "min stay", "blocked", "history", "recent booking", "new booking", "came in", "listing", "airbnb", "booking.com", "link"],
    ja: ["空いて", "空き", "移動", "移せ", "部屋替え", "料金変更", "価格変更", "最低宿泊", "ブロック", "変更履歴", "最近の予約", "新しい予約", "入った予約", "リンク", "掲載ページ", "airbnb", "booking.com"],
    ko: ["비었", "비어", "옮길", "옮기", "방 이동", "가격 변경", "가격 바꾼", "요금 변경", "최소 숙박", "차단", "바꾼 기록", "변경 기록", "변경 이력", "최근 예약", "새 예약", "들어온 예약", "링크", "에어비앤비", "부킹닷컴"],
  },
  screens: ["/admin/ops/calendar", "/mobile/ops/calendar"],
  summary: "Sales calendar lookups: whether a room is free over dates, rooms a reservation could move to, price / minimum-stay / block change history, recently received reservations, a room's booking-site listing links.",
  surfaces: ["admin", "mobile"],
  tools: SALES_CALENDAR_TOOLS,
};
