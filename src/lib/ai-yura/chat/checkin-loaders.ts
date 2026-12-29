/**
 * 셀프 체크인 읽기(Y5-9b) — 문서 51c 「Y5-9b 에서 정한 세부」.
 *
 * 1. **화면 본체(`loadCheckinArrivals` · `loadCheckinStayDetail`)를 부르지 않는다** — 주소 · 연락처 · 나이 · 성별 · 여권 번호를 읽어 오기 때문이다.
 *    판정은 본체의 순수 함수(`checkin/model.ts`)를 그대로 쓰고, 그 칸들은 값 대신 「채운 사람」 의 번호만 읽는다.
 * 2. `getRingingStaffCalls` 도 부르지 않는다 — 45초 지난 호출을 닫는 **쓰기**가 숨어 있다. 여기서는 아직 안 지난 것만 센다.
 * 3. 표 · 스키마가 없는 환경은 실패가 아니라 「아직 준비 안 됨」. 그 밖의 읽기 실패는 던진다.
 * 4. 문은 화면마다 다르다: 도착 = `checkin.view`, 기기 · 설정 = `checkin.manage`(둘 다 관리자 웹 접근도), 호출 = `checkin.call` 만.
 */
import "server-only";

import { normalizeReservationSource } from "@/lib/beds24/source-normalization";
import { buildingDisplayName, type BuildingCatalog } from "@/lib/buildings/catalog-model";
import { arrivalGroup, checkinPropertiesOf, deviceConnection, isPartyMismatch, isRosterFilled, missingFields, needsStaffCheck, resolveArrivalDate, sortArrivalRows, summarizeArrivals, type CheckinArrivalRow, type StoredGuest } from "@/lib/checkin/model";
import { CheckinNotReadyError, checkinDb, throwOnCheckinError } from "@/lib/checkin/server";
import { CHECKIN_SETTINGS_DEFAULTS, cleanFieldOverrides, cleanLanguages } from "@/lib/checkin/settings-model";
import { roomsText, summarizeDevices } from "@/lib/checkin/staff-view";
import { getDictionary } from "@/lib/i18n";
import { isMissingColumnError } from "@/lib/notifications/b1-schema-fallback";
import { readOrgLocale } from "@/lib/org-locale";
import type { AppSession } from "@/lib/session";
import { SUPABASE_PAGE_SIZE } from "@/lib/supabase/read-all-pages";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Database, Tables } from "@/types/database";
import type { YuraCheckinArrival, YuraCheckinLoaders } from "../tools/checkin-types";
import { checkedCatalog, connectionNames, liveSession, NO_PERMISSION, timeIn } from "./connections-shared";
import { findBuilding } from "./find-building";

const LIST_MAX = 40;
const ID_CHUNK = 100;
const LISTED_STATUSES = ["pending", "pre_registered", "in_progress", "checked_in", "expired"];
const NOT_READY = { ok: true, state: "not_ready" } as const;

type CheckinRow<T extends keyof Database["checkin"]["Tables"]> = Database["checkin"]["Tables"][T]["Row"];
type StayRow = Pick<CheckinRow<"stays">, "check_in_date" | "check_out_date" | "checked_in_at" | "guest_count_expected" | "id" | "party_size" | "property_key" | "reservation_group_key" | "status" | "verified_at"> & { checked_out_at?: string | null };
type GuestRow = Pick<CheckinRow<"guests">, "guest_type" | "has_japan_address" | "id" | "is_representative" | "mrz_valid" | "no_passport_reason" | "stay_id">;

type Page = { count: number | null; data: unknown; error: { code?: string } | null };
/** 끝까지 읽는다 — 덜 오면 던진다. 표가 없으면 `CheckinNotReadyError`. */
async function checkinRows<T>(what: string, page: (from: number, to: number) => PromiseLike<Page>): Promise<T[]> {
  const out: T[] = [];
  for (;;) {
    const { count, data, error } = await page(out.length, out.length + SUPABASE_PAGE_SIZE - 1);
    throwOnCheckinError(error, `yura_${what}`);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (typeof count !== "number") throw new Error(`yura_${what}_count`);
    if (out.length >= count) return out;
    if (rows.length === 0) throw new Error(`yura_${what}_short`);
  }
}
/** 번호가 많으면 나눠 읽는다. */
async function byIds<T>(what: string, ids: readonly string[], page: (ids: string[], from: number, to: number) => PromiseLike<Page>): Promise<T[]> {
  const out: T[] = [];
  for (let at = 0; at < ids.length; at += ID_CHUNK) out.push(...(await checkinRows<T>(what, (from, to) => page(ids.slice(at, at + ID_CHUNK), from, to))));
  return out;
}

/** 준비 안 된 환경이면 그 답으로 바꾼다. */
async function whenReady<T>(read: () => Promise<T>): Promise<T | typeof NOT_READY> {
  try {
    return await read();
  } catch (reason) {
    if (reason instanceof CheckinNotReadyError) return NOT_READY;
    throw reason;
  }
}

async function placeOf(session: AppSession) {
  const [catalog, { timezone }] = await Promise.all([checkedCatalog(session.organization.id), readOrgLocale(getSupabaseServiceClient(), session.organization.id)]);
  return { catalog, locale: session.user.preferredLanguage, timezone };
}
type Place = Awaited<ReturnType<typeof placeOf>>;
const propertyLabel = ({ catalog, locale }: Pick<Place, "catalog" | "locale">, key: string) => {
  const building = catalog.byKey.get(key);
  return building ? buildingDisplayName(building, locale) : key;
};
/** 고를 수 있는 건물(활성 · 운영) 중 하나. undefined = 안 골랐다 · null = 없다. */
function pickKey(catalog: BuildingCatalog, wanted: string | undefined): string | null | undefined {
  if (wanted === undefined) return undefined;
  const key = findBuilding(catalog, wanted)?.key;
  return key !== undefined && checkinPropertiesOf(catalog).some((property) => property.key === key) ? key : null;
}
async function notFound(session: AppSession, place: Place) {
  return { ok: true as const, properties: await connectionNames(session, checkinPropertiesOf(place.catalog).slice(0, LIST_MAX).map((property) => propertyLabel(place, property.key))), state: "property_not_found" as const };
}

// ── 도착 ──────────────────────────────────────────────────────────────────────────
const STAY_COLUMNS = "id, status, reservation_group_key, property_key, check_in_date, check_out_date, guest_count_expected, party_size, checked_in_at, verified_at";
type StayFilter = { date: string; propertyKey?: string } | { stayId: string };
/** 체크아웃 칸이 아직 없는 DB 면 그 칸 없이 다시 읽는다(화면과 같다). */
async function readStays(organizationId: string, filter: StayFilter): Promise<StayRow[]> {
  const read = (withCheckout: boolean) =>
    checkinRows<StayRow>("checkin_stays", async (from, to) => {
      let query = checkinDb()
        .from("stays")
        .select(withCheckout ? `${STAY_COLUMNS}, checked_out_at` : STAY_COLUMNS, { count: "exact" })
        .eq("organization_id", organizationId)
        .in("status", LISTED_STATUSES);
      if ("stayId" in filter) query = query.eq("id", filter.stayId);
      else {
        query = query.eq("check_in_date", filter.date);
        if (filter.propertyKey) query = query.eq("property_key", filter.propertyKey);
      }
      const result = await query.order("id").range(from, to);
      if (withCheckout && isMissingColumnError(result.error)) throw new MissingCheckoutColumn();
      return result;
    });
  try {
    return await read(true);
  } catch (reason) {
    if (reason instanceof MissingCheckoutColumn) return read(false);
    throw reason;
  }
}
class MissingCheckoutColumn extends Error {}

/** 값을 읽지 않고 채웠는지만 볼 칸 — 본체처럼 빈 글자는 안 채운 것이다. */
const HIDDEN_FIELDS = ["address", "contact", "gender", "name_roman", "nationality", "next_dest", "passport_number", "prev_stay"] as const;
type HiddenField = (typeof HIDDEN_FIELDS)[number] | "age";
const FILLED = "filled";

async function readGuests(organizationId: string, stayIds: readonly string[]) {
  const db = checkinDb();
  // 「채운 사람」 을 읽는다 — 읽는 사이에 들어오거나 지워진 손님은 여기 없어 「빠짐」 이 된다(「다 채움」 이 아니라).
  const filledIn = async (field: HiddenField) => {
    const rows = await byIds<Pick<CheckinRow<"guests">, "id">>(`checkin_filled_${field}`, stayIds, (ids, from, to) => {
      const query = db.from("guests").select("id", { count: "exact" }).eq("organization_id", organizationId).in("stay_id", ids).not(field, "is", null);
      // 나이는 숫자, 국적은 세 자리 고정 칸(`char(3)`) — 빈 글자가 공백 셋으로 저장돼 화면은 채운 것으로 본다.
      return (field === "age" || field === "nationality" ? query : query.neq(field, "")).order("id").range(from, to);
    });
    return [field, new Set(rows.map((row) => row.id))] as const;
  };
  const [guests, leads, filledRows] = await Promise.all([
    byIds<GuestRow>("checkin_guests", stayIds, (ids, from, to) =>
      db.from("guests").select("id, stay_id, is_representative, guest_type, has_japan_address, mrz_valid, no_passport_reason", { count: "exact" }).eq("organization_id", organizationId).in("stay_id", ids).order("id").range(from, to),
    ),
    // 이름은 화면 목록이 보이는 대표자 것만.
    byIds<Pick<CheckinRow<"guests">, "id" | "name_roman" | "stay_id">>("checkin_leads", stayIds, (ids, from, to) =>
      db.from("guests").select("id, stay_id, name_roman", { count: "exact" }).eq("organization_id", organizationId).eq("is_representative", true).in("stay_id", ids).order("id").range(from, to),
    ),
    Promise.all([...HIDDEN_FIELDS, "age" as const].map(filledIn)),
  ]);
  // 서류는 있는지만(종류 · 주인) — 크기 · 찍은 시각 · 저장 길은 고르지 않는다.
  const documents = await byIds<Pick<CheckinRow<"guest_documents">, "guest_id" | "kind">>("checkin_documents", guests.map((guest) => guest.id), (ids, from, to) =>
    db.from("guest_documents").select("guest_id, kind", { count: "exact" }).eq("organization_id", organizationId).in("guest_id", ids).is("replaced_by", null).order("id").range(from, to),
  );
  const filled = new Map<HiddenField, Set<string>>(filledRows);
  const has = new Set(documents.map((doc) => `${doc.guest_id}:${doc.kind}`));
  return {
    facts: guests.map((guest) => {
      const text = (field: HiddenField) => (filled.get(field)!.has(guest.id) ? FILLED : null);
      const stored: StoredGuest = {
        address: text("address"),
        age: filled.get("age")!.has(guest.id) ? 0 : null,
        contact: text("contact"),
        gender: text("gender"),
        guest_type: guest.guest_type,
        has_japan_address: guest.has_japan_address,
        is_representative: guest.is_representative,
        name_roman: text("name_roman"),
        nationality: text("nationality"),
        next_dest: text("next_dest"),
        no_passport_reason: guest.no_passport_reason,
        passport_number: text("passport_number"),
        prev_stay: text("prev_stay"),
      };
      const missing = missingFields(stored, has.has(`${guest.id}:passport`));
      return { guest, missing, staffCheck: needsStaffCheck({ hasFaceVideo: has.has(`${guest.id}:face_video`), missing, mrzValid: guest.mrz_valid, noPassportReason: guest.no_passport_reason }) };
    }),
    leads,
  };
}

/** 화면의 `toArrivalRow` 와 같은 판정 — 직원 이름 칸은 비운다. */
async function arrivalRows(organizationId: string, stays: readonly StayRow[], catalog: BuildingCatalog) {
  const db = checkinDb();
  const stayIds = stays.map((stay) => stay.id);
  const [{ facts, leads }, rooms, preConsents, sessions] = await Promise.all([
    readGuests(organizationId, stayIds),
    byIds<Pick<CheckinRow<"stay_rooms">, "reservation_id" | "room_label" | "stay_id">>("checkin_rooms", stayIds, (ids, from, to) =>
      db.from("stay_rooms").select("stay_id, reservation_id, room_label", { count: "exact" }).eq("organization_id", organizationId).in("stay_id", ids).order("id").range(from, to),
    ),
    byIds<Pick<CheckinRow<"consents">, "stay_id">>("checkin_consents", stayIds, (ids, from, to) =>
      db.from("consents").select("stay_id", { count: "exact" }).eq("organization_id", organizationId).in("stay_id", ids).is("device_id", null).order("id").range(from, to),
    ),
    byIds<Pick<CheckinRow<"sessions">, "started_at" | "stay_id">>("checkin_sessions", stayIds, (ids, from, to) =>
      db.from("sessions").select("stay_id, started_at", { count: "exact" }).eq("organization_id", organizationId).in("stay_id", ids).is("finished_at", null).is("abandoned_at", null).order("id").range(from, to),
    ),
  ]);
  const reservations = await byIds<Pick<Tables<"reservations">, "guest_name" | "id" | "source">>("checkin_reservations", [...new Set(rooms.map((room) => room.reservation_id))], (ids, from, to) =>
    getSupabaseServiceClient().from("reservations").select("id, guest_name, source", { count: "exact" }).eq("organization_id", organizationId).in("id", ids).order("id").range(from, to),
  );
  const booked = new Map(reservations.map((row) => [row.id, row]));
  const preRegistered = new Set(preConsents.map((row) => row.stay_id));

  const rows = stays.map((stay): CheckinArrivalRow => {
    const mine = facts.filter((fact) => fact.guest.stay_id === stay.id);
    const myRooms = rooms.filter((room) => room.stay_id === stay.id);
    const reservation = myRooms.map((room) => booked.get(room.reservation_id)).find(Boolean);
    const source = normalizeReservationSource(reservation?.source ?? null);
    const status = stay.status as CheckinArrivalRow["status"];
    const partySize = stay.party_size ?? stay.guest_count_expected;
    const partyMismatch = isPartyMismatch({ guestCountExpected: stay.guest_count_expected, partySize, rosterCount: mine.length, status });
    const staffCheckCount = status === "checked_in" ? mine.filter((fact) => fact.staffCheck).length : 0;
    return {
      channel: source === "Airbnb" ? "airbnb" : source === "Booking.com" ? "booking" : "manual",
      checkInDate: stay.check_in_date,
      checkOutDate: stay.check_out_date,
      checkedInAt: stay.checked_in_at,
      checkedOutAt: stay.checked_out_at ?? null,
      checkedOutByName: null,
      checkoutSupported: stay.checked_out_at !== undefined,
      group: arrivalGroup({ partyMismatch, staffCheckCount, status, verifiedAt: stay.verified_at }),
      guestCountExpected: stay.guest_count_expected,
      leadName: leads.find((lead) => lead.stay_id === stay.id)?.name_roman ?? reservation?.guest_name ?? null,
      partyMismatch,
      partySize,
      propertyKey: stay.property_key,
      propertyName: catalog.byKey.get(stay.property_key)?.canonicalName ?? stay.property_key,
      reservationNumber: stay.reservation_group_key,
      roomLabels: myRooms.map((room) => room.room_label),
      rosterCount: mine.length,
      rosterFilled: mine.filter((fact) => isRosterFilled(fact.missing)).length,
      route: status === "checked_in" || status === "in_progress" ? (preRegistered.has(stay.id) ? "pre_registered" : "tablet") : null,
      staffCheckCount,
      startedAt: status === "in_progress" ? (sessions.filter((item) => item.stay_id === stay.id).map((item) => item.started_at).sort().at(-1) ?? null) : null,
      status,
      stayId: stay.id,
      verifiedAt: stay.verified_at,
      verifiedByName: null,
    };
  });
  return { facts, preRegistered, rows };
}

/** 방 이름 줄의 길이. */
const ROOMS_TEXT_MAX = 80;
async function arrivalsOut(session: AppSession, rows: readonly CheckinArrivalRow[], preRegistered: ReadonlySet<string>, place: Place): Promise<YuraCheckinArrival[]> {
  // 방 이름은 화면 줄과 같게 — 유닛 접미사를 떼고, 못 찾은 방은 문구로, 독채는 건물 이름만.
  const unknownRoomLabel = getDictionary(place.locale).checkinStaff.roomUnknown;
  const roomsOf = (row: CheckinArrivalRow) => roomsText({ localizedProperty: "", propertyName: row.propertyName, roomLabels: row.roomLabels, unknownRoomLabel }).replace(/^ · /, "").split(", ");
  const roomLists = rows.map(roomsOf);
  const texts = rows.flatMap((row, index) => [row.leadName, propertyLabel(place, row.propertyKey), ...roomLists[index]!]);
  const safe = await connectionNames(session, texts);
  let next = 0;
  return rows.map((row, index) => {
    const leadGuest = safe[next++] || null;
    const property = safe[next++]!;
    // 방 단위로 자른다 — 글자 수로 자르면 「1012」 가 「101」 이 된다.
    const all = roomLists[index]!.map(() => safe[next++]!);
    let shown = 1;
    while (shown < all.length && all.slice(0, shown + 1).join(", ").length <= ROOMS_TEXT_MAX) shown += 1;
    return {
      channel: row.channel,
      checkInDate: row.checkInDate,
      checkOutDate: row.checkOutDate,
      checkedInAt: timeIn(row.checkedInAt, place.timezone),
      checkedOutAt: timeIn(row.checkedOutAt, place.timezone),
      expectedGuests: row.guestCountExpected,
      group: row.group,
      leadGuest,
      partyMismatch: row.partyMismatch,
      partySize: row.partySize,
      preRegistered: row.status === "pre_registered" || preRegistered.has(row.stayId),
      property,
      reservationNumber: row.reservationNumber,
      rooms: all.slice(0, shown).join(", "),
      roomsOmitted: all.length - shown,
      rosterCount: row.rosterCount,
      rosterFilled: row.rosterFilled,
      staffCheckCount: row.staffCheckCount,
      startedAt: timeIn(row.startedAt, place.timezone),
      status: row.status,
      stayId: row.stayId,
      verified: row.verifiedAt !== null,
    };
  });
}

/** 설정 · 기기 · 체크인 기록이 하나도 없는가. */
async function neverUsed(organizationId: string): Promise<boolean> {
  const db = checkinDb();
  const reads = await Promise.all([
    db.from("property_settings").select("property_key").eq("organization_id", organizationId).limit(1),
    db.from("devices").select("id").eq("organization_id", organizationId).limit(1),
    db.from("stays").select("id").eq("organization_id", organizationId).limit(1),
  ]);
  for (const { error } of reads) throwOnCheckinError(error, "yura_checkin_used");
  return reads.every(({ data }) => (data ?? []).length === 0);
}

type SettingsRow = Pick<CheckinRow<"property_settings">, "idle_seconds_done" | "idle_seconds_input" | "languages" | "mrz_autofill" | "property_key" | "required_fields" | "updated_at" | "video_seconds_per_guest">;

export const checkinLoaders: YuraCheckinLoaders = {
  async checkinArrivals(session, args) {
    const live = await liveSession(session, "checkin.view", true);
    if (!live) return NO_PERMISSION;
    return whenReady(async () => {
      const organizationId = live.organization.id;
      const place = await placeOf(live);
      const propertyKey = pickKey(place.catalog, args.property);
      if (propertyKey === null) return notFound(live, place);
      // 날짜를 안 주면 화면의 「오늘」.
      const date = resolveArrivalDate(args.date);
      if (!date) throw new Error("yura_checkin_date");
      const stays = await readStays(organizationId, { date, propertyKey });
      const { preRegistered, rows } = stays.length > 0 ? await arrivalRows(organizationId, stays, place.catalog) : { preRegistered: new Set<string>(), rows: [] };
      const sorted = sortArrivalRows(rows);
      return {
        arrivals: await arrivalsOut(live, sorted.slice(0, LIST_MAX), preRegistered, place),
        arrivalsOmitted: Math.max(0, sorted.length - LIST_MAX),
        date,
        neverUsed: rows.length === 0 && (await neverUsed(organizationId)),
        ok: true as const,
        property: propertyKey ? (await connectionNames(live, [propertyLabel(place, propertyKey)]))[0]! : null,
        state: "found" as const,
        summary: summarizeArrivals(rows),
        timeZone: place.timezone,
      };
    });
  },

  async checkinStay(session, stayId) {
    const live = await liveSession(session, "checkin.view", true);
    if (!live) return NO_PERMISSION;
    return whenReady(async () => {
      const organizationId = live.organization.id;
      const [place, stays] = await Promise.all([placeOf(live), readStays(organizationId, { stayId })]);
      if (stays.length === 0) return { ok: true as const, state: "stay_not_found" as const };
      const { facts, preRegistered, rows } = await arrivalRows(organizationId, stays, place.catalog);
      return {
        arrival: (await arrivalsOut(live, rows, preRegistered, place))[0]!,
        guests: [...facts]
          .sort((a, b) => Number(b.guest.is_representative) - Number(a.guest.is_representative))
          .map(({ guest, missing, staffCheck }) => ({ child: guest.guest_type === "child", missing, needsStaffCheck: staffCheck, representative: guest.is_representative })),
        ok: true as const,
        state: "found" as const,
        timeZone: place.timezone,
      };
    });
  },

  async checkinDevices(session, property) {
    const live = await liveSession(session, "checkin.manage", true);
    if (!live) return NO_PERMISSION;
    return whenReady(async () => {
      const organizationId = live.organization.id;
      const place = await placeOf(live);
      const propertyKey = pickKey(place.catalog, property);
      if (propertyKey === null) return notFound(live, place);
      const rows = await checkinRows<Pick<CheckinRow<"devices">, "battery" | "last_seen_at" | "name" | "property_key">>("checkin_devices", (from, to) => {
        let query = checkinDb().from("devices").select("property_key, name, last_seen_at, battery", { count: "exact" }).eq("organization_id", organizationId).is("revoked_at", null);
        if (propertyKey) query = query.eq("property_key", propertyKey);
        return query.order("property_key").order("name").order("id").range(from, to);
      });
      const now = new Date();
      const all = rows.map((row) => ({ connection: deviceConnection(row.last_seen_at, now), row }));
      // 끊긴 것을 앞에 — 잘려도 문제가 먼저 보이게.
      const sorted = [...all].sort((a, b) => Number(a.connection === "connected") - Number(b.connection === "connected")).slice(0, LIST_MAX);
      const safe = await connectionNames(live, sorted.flatMap(({ row }) => [row.name, propertyLabel(place, row.property_key)]));
      return {
        devices: sorted.map(({ connection, row }, index) => ({ batteryPercent: row.battery, connection, lastSeenAt: timeIn(row.last_seen_at, place.timezone), name: safe[index * 2]!, property: safe[index * 2 + 1]! })),
        devicesOmitted: Math.max(0, all.length - LIST_MAX),
        ok: true as const,
        state: "found" as const,
        summary: summarizeDevices(all),
        timeZone: place.timezone,
      };
    });
  },

  async checkinSettings(session, property) {
    const live = await liveSession(session, "checkin.manage", true);
    if (!live) return NO_PERMISSION;
    return whenReady(async () => {
      const organizationId = live.organization.id;
      const place = await placeOf(live);
      const propertyKey = pickKey(place.catalog, property);
      if (propertyKey === null) return notFound(live, place);
      const db = checkinDb();
      const [rows, pins, calls] = await Promise.all([
        checkinRows<SettingsRow>("checkin_settings", (from, to) =>
          db.from("property_settings").select("property_key, languages, required_fields, video_seconds_per_guest, idle_seconds_input, idle_seconds_done, mrz_autofill, updated_at", { count: "exact" }).eq("organization_id", organizationId).order("property_key").range(from, to),
        ),
        // PIN 은 정해 뒀는지만 — 값(해시)은 고르지 않는다.
        checkinRows<Pick<CheckinRow<"property_settings">, "property_key">>("checkin_pins", (from, to) =>
          db.from("property_settings").select("property_key", { count: "exact" }).eq("organization_id", organizationId).not("staff_pin_hash", "is", null).order("property_key").range(from, to),
        ),
        db.from("property_settings").select("property_key").eq("organization_id", organizationId).eq("staff_call_enabled", true),
      ]);
      // 통화 칸이 아직 없는 DB — 화면도 「준비 전」 이다.
      const callsReady = !(calls.error?.code === "42703" || calls.error?.code === "PGRST204");
      if (callsReady) throwOnCheckinError(calls.error, "yura_checkin_calls_setting");
      const saved = new Map(rows.map((row) => [row.property_key, row]));
      const withPin = new Set(pins.map((row) => row.property_key));
      const withCalls = new Set((calls.data ?? []).map((row) => row.property_key));
      const keys = checkinPropertiesOf(place.catalog).map((item) => item.key).filter((key) => propertyKey === undefined || key === propertyKey);
      const shown = keys.slice(0, LIST_MAX);
      const names = await connectionNames(live, shown.map((key) => propertyLabel(place, key)));
      return {
        ok: true as const,
        properties: shown.map((key, index) => {
          const row = saved.get(key);
          return {
            fieldRules: cleanFieldOverrides(row?.required_fields),
            languages: row ? cleanLanguages(row.languages) : CHECKIN_SETTINGS_DEFAULTS.languages,
            passportAutofill: row?.mrz_autofill ?? CHECKIN_SETTINGS_DEFAULTS.mrzAutofill,
            property: names[index]!,
            saved: row !== undefined,
            secondsBeforeReset: { done: row?.idle_seconds_done ?? CHECKIN_SETTINGS_DEFAULTS.idleSecondsDone, input: row?.idle_seconds_input ?? CHECKIN_SETTINGS_DEFAULTS.idleSecondsInput },
            staffCalls: !callsReady ? ("not_ready" as const) : withCalls.has(key) ? ("on" as const) : ("off" as const),
            staffPinSet: withPin.has(key),
            updatedAt: timeIn(row?.updated_at, place.timezone),
            videoSecondsPerGuest: row?.video_seconds_per_guest ?? CHECKIN_SETTINGS_DEFAULTS.videoSecondsPerGuest,
          };
        }),
        propertiesOmitted: Math.max(0, keys.length - LIST_MAX),
        state: "found" as const,
        timeZone: place.timezone,
      };
    });
  },

  async ringingStaffCalls(session) {
    const live = await liveSession(session, "checkin.call", false);
    if (!live) return NO_PERMISSION;
    return whenReady(async () => {
      const organizationId = live.organization.id;
      const place = await placeOf(live);
      const db = checkinDb();
      const calls = await checkinRows<Pick<CheckinRow<"staff_calls">, "created_at" | "device_id" | "language" | "property_key" | "ring_deadline_at" | "step">>("checkin_calls", (from, to) =>
        db.from("staff_calls").select("property_key, device_id, step, language, ring_deadline_at, created_at", { count: "exact" }).eq("organization_id", organizationId).eq("status", "ringing").gt("ring_deadline_at", new Date().toISOString()).order("created_at").order("id").range(from, to),
      );
      const devices = await byIds<Pick<CheckinRow<"devices">, "id" | "name">>("checkin_call_devices", [...new Set(calls.map((call) => call.device_id))], (ids, from, to) =>
        db.from("devices").select("id, name", { count: "exact" }).eq("organization_id", organizationId).in("id", ids).order("id").range(from, to),
      );
      const nameOf = new Map(devices.map((device) => [device.id, device.name]));
      const safe = await connectionNames(live, calls.flatMap((call) => [nameOf.get(call.device_id), propertyLabel(place, call.property_key)]));
      return {
        calls: calls.map((call, index) => ({
          device: safe[index * 2] || null,
          guestLanguage: call.language,
          property: safe[index * 2 + 1]!,
          ringsUntil: timeIn(call.ring_deadline_at, place.timezone)!,
          startedAt: timeIn(call.created_at, place.timezone)!,
          step: call.step,
        })),
        ok: true as const,
        state: "found" as const,
        timeZone: place.timezone,
      };
    });
  },
};
