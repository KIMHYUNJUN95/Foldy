/**
 * 유라 수리 · 분실물 · 주문 · 불만 · 리뷰 읽기(Y5-5) — 문서 51c 「Y5-5 에서 정한 세부」.
 *
 * 1. **읽기만 한다.** 쓰는 액션 · 함수는 불러오지 않는다.
 * 2. **회사 것만.** 모든 읽기는 세션 클라이언트 + `organization_id` 조건으로 한다. 권한은 도구가 먼저 본다.
 * 3. **실패는 던진다.** 화면의 lib 는 몇 군데서 실패를 빈 목록 · 「없음」으로 바꾼다(이름 읽기 · 댓글 · 한 건 읽기 · 이어진 대화 ·
 *    리뷰 비공개 의견). 유라가 「없다」고 단정하면 안 되므로 수리 · 분실물 · 주문 · 불만은 같은 표 · 같은 조건을 여기서 직접 읽는다.
 *    1,000줄 상한에 조용히 잘리지 않게 쪽으로 읽고, 읽기 상한에 닿으면 `readCapped` 로 알린다.
 * 4. **여기서 나가는 글은 모두 가린 글이다.** 제목 · 설명 · 메모 · 댓글 · 물건 이름 · 손님 이름 · 리뷰 글을 자르기 전에 가린다(`maskTexts`).
 *    회사 데이터에 없는 건물 · 방 이름(직원이 손으로 쓴 것)도 가린다. 가리기가 실패하면 던진다.
 *    위치 풀이는 `tools/requests-places.ts` — 화면의 이름 정규화가 다른 회사의 건물을 합치므로 그대로 쓰지 않는다.
 * 5. 사진 주소 · 전화 · 메일 · 원본 응답 · 사람 id 는 고르지도 내보내지도 않는다(사진은 장 수만 · 주문 링크는 도메인만).
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { getExternalReview, listExternalReviewPage, summarizeReviewsByPlace, type ExternalReview, type PlaceSummary } from "@/lib/external-reviews";
import {
  isLostItemTerminal,
  LOST_FOUND_DISPOSAL_RETENTION_DAYS,
  LOST_FOUND_PURGE_SOON_DAYS,
  lostItemClock,
  type LostItemCategory,
  type LostItemStatus,
  type LostReturnMethod,
} from "@/lib/lost-found-constants";
import { localizeLostFoundMemo } from "@/lib/lost-found-memo";
import { isMaintenanceTerminal, MAINTENANCE_AGING_HOURS, type MaintenanceCategory, type MaintenancePriority, type MaintenanceStatus } from "@/lib/maintenance-constants";
import { parseOrderItems } from "@/lib/order-requests";
import { getActiveRoomCatalogOrThrow } from "@/lib/rooms";
import type { AppSession } from "@/lib/session";
import { getSessionSupabaseClient } from "@/lib/supabase/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { tokyoDateOf, tokyoDayEndExclusive, tokyoDayStart, ymdShift } from "@/lib/tokyo-date";
import type { Json } from "@/types/database";
import type { OutsideMaskOptions } from "../tools/outside-text";
import {
  buildSites,
  findRoom,
  findRoomsAcross,
  findSites,
  knownRoomKey,
  looseRoomKey,
  resolveAskedProperty,
  resolveStoredPlace,
  siteNameKey,
  splitSitePrefix,
  type PlaceBuildingRow,
  type PlacePropertyRow,
  type RawPlace,
  type Site,
  type Sites,
} from "../tools/requests-places";
import type {
  YuraBuildingScore,
  YuraComplaintComment,
  YuraComplaintRow,
  YuraComplaintStatus,
  YuraLinkedConversation,
  YuraLostItemRow,
  YuraMaintenanceRow,
  YuraOrderItem,
  YuraOrderRow,
  YuraOrderStatus,
  YuraPeriod,
  YuraPeriodBy,
  YuraPlaceScore,
  YuraRequestList,
  YuraRequestsLoaders,
  YuraReviewRow,
} from "../tools/requests-types";
import { maskTexts, type MaskItem } from "./guest-messages-loaders";
import { screenLocalTime } from "./screen-time";

/** PostgREST 응답 한 번의 줄 상한 — 넘으면 오류 없이 잘리므로 쪽으로 읽는다. */
const PAGE = 1000;
/** 한 번의 질문이 읽는 줄 상한. 닿으면 `readCapped`. */
export const REQUESTS_READ_MAX = 5000;
/** 글을 가려서 싣는 줄 상한(최근 것부터). 건수(`matched`) · 상태별 수는 전체로 센다. */
export const REQUESTS_SCAN_MAX = 200;
export const ORDER_ITEMS_MAX = 30;
export const COMPLAINT_COMMENTS_MAX = 30;

/** 회사 사람이 쓴 짧은 글(건물 · 방 이름 · 송장 번호) — 숙소 주소는 남긴다. */
const ORG: OutsideMaskOptions = { source: "org" };
const at = (value: string | null | undefined) => (value ? screenLocalTime(value) : null);
const has = (session: AppSession, capability: string) => (session.capabilities as readonly string[]).includes(capability);
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
const count = (list: readonly unknown[] | null | undefined) => (Array.isArray(list) ? list.length : 0);

// 스키마 제네릭을 떼어 select 문자열 추론 없이 표에 접근한다(줄 모양은 아래 타입으로 명시).
async function sessionDb(session: AppSession): Promise<SupabaseClient> {
  return (await getSessionSupabaseClient(session)) as unknown as SupabaseClient;
}
/** 표마다 이름을 글자로 적는다 — 회사 조건 가드(`org-scoped-queries.test.ts`)가 표마다 조건을 확인할 수 있게. */
const SCOPED = {
  buildings: (db: SupabaseClient, cols: string, organizationId: string) => db.from("buildings").select(cols).eq("organization_id", organizationId),
  complaint_comments: (db: SupabaseClient, cols: string, organizationId: string) => db.from("complaint_comments").select(cols).eq("organization_id", organizationId),
  customer_complaints: (db: SupabaseClient, cols: string, organizationId: string) => db.from("customer_complaints").select(cols).eq("organization_id", organizationId),
  lost_items: (db: SupabaseClient, cols: string, organizationId: string) => db.from("lost_items").select(cols).eq("organization_id", organizationId),
  maintenance_reports: (db: SupabaseClient, cols: string, organizationId: string) => db.from("maintenance_reports").select(cols).eq("organization_id", organizationId),
  order_requests: (db: SupabaseClient, cols: string, organizationId: string) => db.from("order_requests").select(cols).eq("organization_id", organizationId),
  properties: (db: SupabaseClient, cols: string, organizationId: string) => db.from("properties").select(cols).eq("organization_id", organizationId),
};
type ScopedTable = keyof typeof SCOPED;
const scoped = (db: SupabaseClient, table: ScopedTable, cols: string, organizationId: string) => SCOPED[table](db, cols, organizationId);
type Query = ReturnType<typeof scoped>;

/** 조건에 맞는 줄을 쪽으로 읽는다(최근 것부터 · id 로 순서 고정). 실패는 던진다. */
async function readPaged<R extends { id: string }>(make: () => Query, dateCol: string): Promise<{ rows: R[]; capped: boolean }> {
  const rows: R[] = [];
  const seen = new Set<string>();
  for (let start = 0; start < REQUESTS_READ_MAX; start += PAGE) {
    const { data, error } = await make()
      .order(dateCol, { ascending: false })
      .order("id", { ascending: false })
      .range(start, start + PAGE - 1);
    if (error) throw new Error("yura_requests_read_failed");
    const page = (data ?? []) as unknown as R[];
    for (const row of page) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      rows.push(row);
    }
    if (page.length < PAGE) return { capped: false, rows };
  }
  return { capped: true, rows };
}

type ReadArgs = { statuses: readonly string[]; period: YuraPeriod | null; periodOn: "all" | "closed"; periodBy: YuraPeriodBy };
type ReadSpec = {
  table: ScopedTable;
  cols: string;
  /** 올린 날(분실물은 찾은 날) 칸. */
  dateCol: string;
  /** 끝난 날 칸. 값이 비면 `updated_at` 으로 본다. 칸이 없으면(null) 늘 `updated_at`(근사). */
  closedCol: string | null;
  closed: (status: string) => boolean;
  extra?: (query: Query) => Query;
};

/** 끝난 날이 기간 안인가 — DB 조건과 같은 판정(끝난 날 칸이 비면 마지막으로 바뀐 때). */
function closedDateFilter(query: Query, closedCol: string | null, period: YuraPeriod): Query {
  const from = tokyoDayStart(period.from);
  const to = tokyoDayEndExclusive(period.to);
  if (closedCol === null) return query.gte("updated_at", from).lt("updated_at", to);
  return query.or(`and(${closedCol}.gte."${from}",${closedCol}.lt."${to}"),and(${closedCol}.is.null,updated_at.gte."${from}",updated_at.lt."${to}")`);
}

/**
 * 상태 · 기간으로 읽는다. `periodOn: "closed"` 면 안 끝난 건은 기간 없이, 끝난 건만 기간으로 따로 읽어 합친다 —
 * 오래된 미해결 건이 기간에 잘려 빠지지 않는다. `periodBy: "closed"` 는 끝난 날로 잰다(120일 전에 찾아 이틀 전에 폐기한 물건이 들어간다).
 * 끝난 날로 읽을 때 쪽 나누기는 `updated_at` + id 순서다 — 비지 않는 칸이라 순서가 흔들리지 않고 null 줄이 빠지지 않는다.
 */
async function readByStatus<R extends { id: string }>(session: AppSession, spec: ReadSpec, args: ReadArgs): Promise<{ rows: R[]; capped: boolean }> {
  const db = await sessionDb(session);
  const organizationId = session.organization.id;
  const groups: { statuses: string[]; period: YuraPeriod | null }[] =
    args.period && args.periodOn === "closed"
      ? [
          { period: null, statuses: args.statuses.filter((status) => !spec.closed(status)) },
          { period: args.period, statuses: args.statuses.filter((status) => spec.closed(status)) },
        ]
      : [{ period: args.period, statuses: [...args.statuses] }];
  const byClosed = args.periodBy === "closed";
  const parts = await Promise.all(
    groups
      .filter((group) => group.statuses.length > 0)
      .map((group) =>
        readPaged<R>(
          () => {
            let query = scoped(db, spec.table, spec.cols, organizationId).in("status", group.statuses);
            if (group.period) query = byClosed ? closedDateFilter(query, spec.closedCol, group.period) : query.gte(spec.dateCol, tokyoDayStart(group.period.from)).lt(spec.dateCol, tokyoDayEndExclusive(group.period.to));
            return spec.extra ? spec.extra(query) : query;
          },
          group.period && byClosed ? "updated_at" : spec.dateCol,
        ),
      ),
  );
  return { capped: parts.some((part) => part.capped), rows: parts.flatMap((part) => part.rows) };
}

async function readOne<R>(session: AppSession, table: ScopedTable, cols: string, id: string): Promise<R | null> {
  const db = await sessionDb(session);
  const { data, error } = await scoped(db, table, cols, session.organization.id).eq("id", id).maybeSingle();
  if (error) throw new Error("yura_requests_read_failed");
  return (data as unknown as R | null) ?? null;
}

/** 사람 이름 — 실패는 던진다(이름 없는 줄을 「모름」으로 내보내지 않는다). id 는 밖으로 나가지 않는다. */
async function readNames(session: AppSession, ids: readonly (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const names = new Map<string, string>();
  if (unique.length === 0) return names;
  const db = await sessionDb(session);
  for (let start = 0; start < unique.length; start += 200) {
    // 회사 조건을 따로 걸지 않는다 — id 가 모두 이 회사 줄(회사 조건으로 읽은 줄)에서 온 것이고, 프로필 읽기는 세션의 RLS 를 그대로 탄다.
    const { data, error } = await db.from("profiles").select("id, name").in("id", unique.slice(start, start + 200));
    if (error) throw new Error("yura_requests_names_failed");
    for (const row of (data ?? []) as { id: string; name: string | null }[]) if (row.name) names.set(row.id, row.name);
  }
  // 이름 칸도 사람이 쓴 글이다 — 전화 · 메일 · 등록된 값이 섞여 있으면 가린다(보통 이름은 그대로 남는다).
  const entries = [...names.entries()];
  const safe = await maskShort(session, entries.map(([, name]) => name));
  entries.forEach(([id], index) => names.set(id, safe[index]!.text));
  return names;
}

/** 손님 메시지 대화에서 만든 건이면 그 대화 — 손님 메시지를 볼 수 있는 사람에게만(화면의 「대화 보기」와 같다). 실패는 던진다. */
async function linkedConversation(session: AppSession, targetType: "maintenance" | "lost_found" | "complaint", targetId: string): Promise<YuraLinkedConversation | null | undefined> {
  if (!has(session, "guest_messages.view")) return undefined;
  const { data, error } = await (getSupabaseServiceClient() as unknown as SupabaseClient)
    .from("guest_message_links")
    .select("conversation_id")
    .eq("organization_id", session.organization.id)
    .eq("target_type", targetType)
    .eq("target_id", targetId)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw new Error("yura_requests_link_failed");
  const row = ((data ?? []) as { conversation_id: string }[])[0];
  return row ? { conversationId: row.conversation_id } : null;
}

/** 가린 위치. `hidden` = 회사 데이터에 없는 이름에 가릴 값이 섞여 통째로 숨겼다(맞추기 · 후보에도 쓰지 않는다 — 키도 지운다). */
type Place = { property: string | null; room: string | null; hidden: boolean; siteKey: string | null; roomKey: string | null };
type Catalog = Sites;
const HIDDEN_LABEL = "[…]";

const BUILDING_NAME_COLS = "id, building_key, canonical_name, name_ko, name_ja, name_en";
type BuildingRaw = { id: string; building_key: string | null; canonical_name: string | null; name_ko: string | null; name_ja: string | null; name_en: string | null; name_aliases?: unknown };

/**
 * 위치 풀이에 쓰는 회사 데이터 — 방 목록 · 숙소(연동 원본 이름) · 건물 표(기준 이름 · 다른 이름). 모두 세션 클라이언트 + 회사 조건으로 읽고 실패는 던진다.
 * 화면의 건물 목록 읽기(`getSessionBuildingCatalog`)는 실패를 빈 목록으로 바꾸므로 쓰지 않는다.
 */
async function readCatalog(session: AppSession): Promise<Catalog> {
  const organizationId = session.organization.id;
  const db = await sessionDb(session);
  const readBuildings = (cols: string) => readPaged<BuildingRaw>(() => scoped(db, "buildings", cols, organizationId), "id");
  const [items, properties, buildings] = await Promise.all([
    getActiveRoomCatalogOrThrow(organizationId, await getSessionSupabaseClient(session)),
    readPaged<PlacePropertyRow>(() => scoped(db, "properties", "id, name, building_id", organizationId), "id"),
    // 다른 이름 칸이 아직 없는 DB 에서는 그 칸 없이 다시 읽는다. 그래도 실패하면 던진다.
    readBuildings(`${BUILDING_NAME_COLS}, name_aliases`).catch(() => readBuildings(BUILDING_NAME_COLS)),
  ]);
  return buildSites({
    buildings: buildings.rows.map((row): PlaceBuildingRow => ({
      canonicalName: row.canonical_name ?? "",
      id: row.id,
      key: row.building_key ?? "",
      otherNames: [row.name_ko, row.name_ja, row.name_en, ...(Array.isArray(row.name_aliases) ? row.name_aliases : [])].filter((name): name is string => typeof name === "string" && name.trim() !== ""),
    })),
    items,
    properties: properties.rows,
  });
}

/** 기록 한 줄의 위치 — 저장된 글의 주소는 먼저 도메인만 남긴다(위치 칸에도 토큰이 섞일 수 있다). */
function requestPlace(catalog: Catalog, roomLabel: string | null, storedProperty: string | null, buildingOnly = false): RawPlace {
  return resolveStoredPlace(catalog, roomLabel === null ? null : hostOnlyUrls(roomLabel), storedProperty === null ? null : hostOnlyUrls(storedProperty), buildingOnly);
}

/** 짧은 글이 「숫자뿐인 짧은 글」 규칙에 걸리지 않게 덧붙이는 뜻 없는 줄 — 가린 뒤 떼어 낸다. */
const SHORT_PAD = `\n${"·".repeat(48)}`;
/**
 * 이름 · 위치처럼 짧은 글을 가린다. 등록된 비밀값(출입 번호 · 와이파이 · 건물 값) · 전화 · 메일은 가리되,
 * 「999」 「1204」 처럼 짧은 번호 모양이라는 이유만으로는 가리지 않는다(`outside-text.ts` 의 동작은 그대로 두고 여기서만 덧줄을 붙인다).
 * `changed` = 가리면서 글이 바뀌었다.
 */
async function maskShort(session: AppSession, labels: readonly string[]): Promise<{ text: string; changed: boolean }[]> {
  const masked = await maskTexts(session, labels.map((label): MaskItem => (label ? { options: ORG, text: `${label}${SHORT_PAD}` } : "")));
  return masked.map((text, index) => {
    const label = labels[index]!;
    if (!label) return { changed: false, text: "" };
    if (!text.endsWith(SHORT_PAD)) return { changed: true, text: HIDDEN_LABEL };
    const out = text.slice(0, -SHORT_PAD.length);
    return { changed: out !== label, text: out || HIDDEN_LABEL };
  });
}

/**
 * 위치 이름을 가린다. 회사 데이터의 이름은 그대로, 거기 없는 이름은 가려 보고 **조금이라도 바뀌면 통째로 숨긴다** —
 * 반쯤 가린 이름으로 맞추거나 후보에 내면 등록된 값을 알아낼 수 있다. 원문으로 돌아가는 길은 없다.
 */
async function maskPlaces(session: AppSession, raws: readonly RawPlace[]): Promise<Place[]> {
  const loose = new Set<string>();
  for (const raw of raws) {
    if (raw.property !== null && !raw.propertyKnown) loose.add(raw.property);
    if (raw.room !== null && !raw.roomKnown) loose.add(raw.room);
  }
  const labels = [...loose];
  const masked = await maskShort(session, labels);
  const unsafe = new Set(labels.filter((_, index) => masked[index]!.changed));
  return raws.map((raw) => {
    const propertyHidden = raw.property !== null && unsafe.has(raw.property);
    const roomHidden = raw.room !== null && unsafe.has(raw.room);
    return {
      hidden: propertyHidden || roomHidden,
      property: propertyHidden ? HIDDEN_LABEL : raw.property,
      room: roomHidden ? HIDDEN_LABEL : raw.room,
      roomKey: roomHidden ? null : raw.roomKey,
      siteKey: propertyHidden ? null : raw.siteKey,
    };
  });
}

type ListInput<Raw extends { id: string }, Out> = {
  raw: Raw[];
  capped: boolean;
  property?: string;
  room?: string;
  catalog: Catalog;
  statusOf: (row: Raw) => string;
  placeOf: (row: Raw) => RawPlace;
  /** 가릴 글(순서대로) — `toRow` 가 같은 순서로 받는다. */
  texts: (row: Raw) => MaskItem[];
  userIds: (row: Raw) => (string | null)[];
  toRow: (row: Raw, place: Place, texts: string[], names: Map<string, string>) => Out;
};

const unique = <T,>(list: readonly T[]) => [...new Set(list)];

/** 위치를 가리고 → 건물 · 방으로 거르고 → 세고 → 최근 것부터 상한까지만 글을 가려서 싣는다. 맞추기 · 후보 · 최상위 칸은 모두 가린 뒤의 이름만 쓴다. */
async function buildList<Raw extends { id: string }, Out>(session: AppSession, input: ListInput<Raw, Out>): Promise<YuraRequestList<Out>> {
  const sites = input.catalog;
  const places = await maskPlaces(session, input.raw.map(input.placeOf));
  let placed = input.raw.map((row, index) => ({ place: places[index]!, row }));
  // 회사 데이터에 없는 옛 건물의 기록도 찾을 수 있게, 기록에 적힌(가려지지 않은) 건물 이름도 후보에 넣는다.
  const loose = unique(placed.flatMap(({ place }) => (place.siteKey?.startsWith("l:") && place.property !== null ? [place.property] : [])));
  const properties = unique([...sites.list.map((site) => site.name), ...loose]);
  const empty = (placeMiss: "property" | "property_ambiguous" | "room", property: string | null, names = properties): YuraRequestList<Out> => ({ matched: 0, placeMiss, properties: names, property, readCapped: input.capped, rooms: null, rows: [], statusCounts: {} });

  let property: string | null = null;
  let scope: Site[] = sites.list;
  const narrow = (keys: readonly string[]) => {
    const wanted = new Set(keys);
    scope = sites.list.filter((site) => wanted.has(site.key));
    placed = placed.filter(({ place }) => place.siteKey !== null && wanted.has(place.siteKey));
  };
  if (input.property !== undefined) {
    const asked = resolveAskedProperty(sites, loose, input.property);
    if (asked.kind === "none") return empty("property", null);
    // 물은 이름이 건물 둘 이상에 맞는다 — 고르지 않고 후보를 돌려준다.
    if (asked.kind === "ambiguous") return empty("property_ambiguous", null, asked.names);
    property = asked.name;
    narrow(asked.keys);
  }
  let rooms: string[] | null = null;
  if (input.room !== undefined) {
    let wanted = input.room.trim();
    if (property === null) {
      // 건물 없이 「North House 201」 처럼 물으면 앞의 건물 이름으로 좁힌다.
      const split = splitSitePrefix(sites.list, wanted);
      if (split && split.rest) {
        property = split.site.name;
        narrow([split.site.key]);
        wanted = split.rest;
      }
    }
    // 그대로 → 앞의 낱말(「건물 201」)을 뗀 것. 앞에서 맞으면 뒤는 보지 않는다.
    const tail = /^[^\d\s]{2,}\s+(\S*\d.*)$/.exec(wanted)?.[1];
    let found: typeof placed | null = null;
    for (const candidate of tail ? [wanted, tail] : [wanted]) {
      const known = findRoomsAcross(scope, candidate);
      const pairs = new Set(known.map(({ site, room }) => `${site.key}\n${knownRoomKey(room)}`));
      const looseKey = looseRoomKey(candidate);
      const rows = placed.filter(({ place }) => place.roomKey !== null && (pairs.has(`${place.siteKey}\n${place.roomKey}`) || place.roomKey === looseKey));
      if (known.length === 0 && rows.length === 0) continue;
      found = rows;
      rooms = unique([...known.map(({ room }) => room.name), ...rows.flatMap(({ place }) => (place.room !== null ? [place.room] : []))]);
      break;
    }
    if (found === null) return empty("room", property);
    placed = found;
  }

  const statusCounts: Record<string, number> = {};
  for (const item of placed) statusCounts[input.statusOf(item.row)] = (statusCounts[input.statusOf(item.row)] ?? 0) + 1;
  const built = await fillRows(session, placed.slice(0, REQUESTS_SCAN_MAX), input);
  return { matched: placed.length, placeMiss: null, properties, property, readCapped: input.capped, rooms, rows: built, statusCounts };
}

const URL_TAIL = /[.,;:!?)\]}>"'`”’。、！？）」』]+$/;
/** 주소 글자 — 따옴표에서 끊지 않는다(끊기면 따옴표 뒤의 토큰이 남는다). 공백 · 꺾쇠 · 전각 문장부호에서 끝난다. */
const URL_BODY = String.raw`[^\s<>「」『』、。]`;
const URL_PATTERN = new RegExp(
  [
    // ① 프로토콜이 있는 주소(http · https · ftp 등)와 `//host` 꼴 — 빗금을 거꾸로 적은 것(`https:\\host\…`)도 같다
    String.raw`(?:[a-z][a-z0-9+.-]{1,15}:)?(?:\/\/|\\\\)${URL_BODY}+`,
    // ② www. 로 시작하는 주소
    String.raw`(?<![a-z0-9@._-])www\.${URL_BODY}+`,
    // ③ 프로토콜 없는 「도메인/경로」 · 「도메인?쿼리」 — 끝 마디가 글자 2자 이상일 때만(「3/5」 「1.5L/개」 「a.m./p.m.」 는 아니다)
    String.raw`(?<![a-z0-9@._/-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?[/?#]${URL_BODY}*`,
  ].join("|"),
  "gi",
);
/** 글 속 주소는 도메인만 남긴다 — 주소 뒤쪽 · 사용자 정보(user:pass@)에 토큰이 섞일 수 있다. 끝의 문장부호는 그대로 둔다. 도메인을 못 읽으면 통째로 숨긴다. */
function hostOnlyUrls(text: string): string {
  return text.replace(URL_PATTERN, (found) => {
    const tail = URL_TAIL.exec(found)?.[0] ?? "";
    const body = tail ? found.slice(0, -tail.length) : found;
    if (!body) return found;
    const host = textHost(body);
    // `//` 뒤가 도메인 꼴이 아니면 주소가 아니다(「//참고」).
    if (/^(?:\/\/|\\\\)/.test(body) && !host?.includes(".")) return found;
    const rest = urlRest(body);
    // 프로토콜도 www. 도 없는 「낱말.낱말/…」 은 주소 꼴일 때만 자른다 — 「Mr.Kim/Ms.Lee」 「node.js/react」 「report.final/v2.pdf」 는 글이다.
    const bare = rest === body && !/^www\./i.test(body);
    if (bare && !(host && COMMON_TLDS.has(host.slice(host.lastIndexOf(".") + 1).toLowerCase())) && !/[?=]/.test(body)) return found;
    if (!host) return `${HIDDEN_LABEL}${tail}`;
    // 자른 자리에는 「/…」 를 남긴다(주소 뒤가 있었다는 표시).
    const after = rest.replace(/^[^/?#]*/, "");
    return `${host}${after && after !== "/" ? "/…" : ""}${tail}`;
  });
}
/** 프로토콜 없는 「도메인/경로」 를 주소로 보는 끝 마디 — 흔한 것만(전부가 아니다). */
const COMMON_TLDS = new Set(["com", "net", "org", "jp", "kr", "io", "co", "ly", "me", "app", "dev", "ai", "cn", "tw", "hk", "uk", "us", "de", "fr", "edu", "gov", "info", "biz", "xyz", "link", "page", "site", "shop", "tv", "cc", "gl", "gg"]);
/** 주소에서 프로토콜 · `//` 를 뗀 나머지(거꾸로 적은 빗금은 바로 세운다). 뗄 것이 없으면 그대로 돌려준다. */
const urlRest = (found: string) => (/^(?:[a-z][a-z0-9+.-]*:)?(?:\/\/|\\\\)/i.test(found) ? found.replace(/\\/g, "/").replace(/^(?:[a-z][a-z0-9+.-]*:)?\/\//i, "") : found);
/** 글에서 찾은 주소의 도메인(적힌 대소문자 그대로). 프로토콜이 없으면 붙여서 읽는다. */
function textHost(found: string): string | null {
  const rest = urlRest(found).replace(/\\/g, "/");
  try {
    const host = new URL(`https://${rest}`).hostname.toLowerCase();
    if (!host || /[^a-z0-9.\-[\]:]/.test(host)) return null;
    // 적힌 글에서 같은 도메인을 찾아 그 대소문자로 돌려준다(사용자 정보 · 포트는 뺀다).
    const written = rest.replace(/[/?#].*$/, "").replace(/^.*@/, "");
    const at = written.toLowerCase().indexOf(host);
    return at >= 0 ? written.slice(at, at + host.length) : host;
  } catch {
    return null;
  }
}
/** 이 묶음의 자유 글 가리기 — 주소를 도메인만 남긴 뒤 공용 가리기를 거친다. */
function maskFree(session: AppSession, items: readonly MaskItem[]): Promise<string[]> {
  return maskTexts(
    session,
    items.map((item): MaskItem => (typeof item === "string" ? hostOnlyUrls(item) : item && typeof item === "object" && typeof item.text === "string" ? { ...item, text: hostOnlyUrls(item.text) } : item)),
  );
}

/** 글을 가리고 이름을 붙여 내보낼 줄로 만든다(위치는 이미 가린 것). */
async function fillRows<Raw extends { id: string }, Out>(
  session: AppSession,
  placed: readonly { row: Raw; place: Place }[],
  input: Pick<ListInput<Raw, Out>, "texts" | "userIds" | "toRow">,
): Promise<Out[]> {
  const perRow = placed.map(({ row }) => input.texts(row));
  const [masked, names] = await Promise.all([maskFree(session, perRow.flat()), readNames(session, placed.flatMap(({ row }) => input.userIds(row)))]);
  let next = 0;
  return placed.map(({ row, place }, index) => {
    const mine = masked.slice(next, next + perRow[index]!.length);
    next += perRow[index]!.length;
    return input.toRow(row, place, mine, names);
  });
}

/** 한 건 — 위치를 가린 뒤 글을 가린다. */
async function finishRows<Raw extends { id: string }, Out>(session: AppSession, rows: readonly Raw[], input: Pick<ListInput<Raw, Out>, "placeOf" | "texts" | "userIds" | "toRow">): Promise<Out[]> {
  const places = await maskPlaces(session, rows.map(input.placeOf));
  return fillRows(session, rows.map((row, index) => ({ place: places[index]!, row })), input);
}

function byDateDesc<R extends { id: string }>(rows: R[], dateOf: (row: R) => string): R[] {
  return [...rows].sort((a, b) => (dateOf(a) < dateOf(b) ? 1 : dateOf(a) > dateOf(b) ? -1 : a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}

// ── 수리 ──────────────────────────────────────────────────────────────────

type MaintenanceRaw = {
  id: string;
  status: MaintenanceStatus;
  priority: MaintenancePriority;
  category: MaintenanceCategory;
  property_name: string | null;
  room_label: string;
  is_building_only: boolean;
  issue_title: string;
  description: string | null;
  guest_name: string | null;
  reported_by_user_id: string;
  created_at: string;
  completed_at: string | null;
  completed_by: string | null;
  image_urls: string[] | null;
  resolution_image_urls: string[] | null;
  resolution_memo: string | null;
};
const MAINTENANCE_COLS =
  "id, status, priority, category, property_name, room_label, is_building_only, issue_title, description, guest_name, reported_by_user_id, created_at, completed_at, completed_by, image_urls, resolution_image_urls, resolution_memo";
/** 화면(`admin-maintenance.ts`)과 같은 판정 — 접수 상태로 정해 둔 시간을 넘겼다. */
const isAging = (row: MaintenanceRaw, nowMs: number) => row.status === "open" && nowMs - new Date(row.created_at).getTime() > MAINTENANCE_AGING_HOURS * 60 * 60 * 1000;

const maintenanceShape = (catalog: Catalog, nowMs: number): Pick<ListInput<MaintenanceRaw, YuraMaintenanceRow>, "statusOf" | "placeOf" | "texts" | "userIds" | "toRow"> => ({
  placeOf: (row) => requestPlace(catalog, row.room_label, row.property_name, row.is_building_only),
  statusOf: (row) => row.status,
  texts: (row) => [row.issue_title, row.description, row.resolution_memo, row.guest_name],
  toRow: (row, place, [title, description, resolutionMemo, guest], names) => ({
    aging: isAging(row, nowMs),
    buildingOnly: row.is_building_only,
    by: names.get(row.reported_by_user_id) ?? null,
    category: row.category,
    completedAt: at(row.completed_at),
    completedBy: row.completed_by ? (names.get(row.completed_by) ?? null) : null,
    createdAt: screenLocalTime(row.created_at),
    description: description ?? "",
    guest: guest ?? "",
    id: row.id,
    photos: count(row.image_urls),
    priority: row.priority,
    placeHidden: place.hidden,
    property: place.property,
    resolutionMemo: resolutionMemo ?? "",
    resolutionPhotos: count(row.resolution_image_urls),
    room: place.room,
    status: row.status,
    title: title ?? "",
  }),
  userIds: (row) => [row.reported_by_user_id, row.completed_by],
});

// ── 분실물 ────────────────────────────────────────────────────────────────

type LostRaw = {
  id: string;
  status: LostItemStatus;
  category: LostItemCategory;
  property_name: string | null;
  room_label: string;
  item_name: string;
  memo: string | null;
  guest_name: string | null;
  found_at: string;
  hold_until: string | null;
  hold_reason: string | null;
  handled_at: string | null;
  handled_by: string | null;
  handling_memo: string | null;
  handling_image_urls: string[] | null;
  image_urls: string[] | null;
  reported_by_user_id: string;
  return_method: LostReturnMethod | null;
  return_tracking_no: string | null;
  updated_at: string;
};
const LOST_COLS =
  "id, status, category, property_name, room_label, item_name, memo, guest_name, found_at, hold_until, hold_reason, handled_at, handled_by, handling_memo, handling_image_urls, image_urls, reported_by_user_id, return_method, return_tracking_no, updated_at";
/** 저장된 표시 줄을 사람 말로 — 화면과 같은 함수, 말만 한 언어로 고정(모델이 읽는 자료). */
const handlingMemo = (memo: string | null) => localizeLostFoundMemo(memo, "Restored by an admin", "Disposed automatically after the storage period");

const lostShape = (catalog: Catalog, today: string): Pick<ListInput<LostRaw, YuraLostItemRow>, "statusOf" | "placeOf" | "texts" | "userIds" | "toRow"> => ({
  placeOf: (row) => requestPlace(catalog, row.room_label, row.property_name),
  statusOf: (row) => row.status,
  texts: (row) => [row.item_name, row.memo, row.guest_name, row.hold_reason, handlingMemo(row.handling_memo), { options: ORG, text: row.return_tracking_no }],
  toRow: (row, place, [item, memo, guest, holdReason, handling, tracking], names) => {
    const clock = lostItemClock(row, today);
    // 삭제 시계 — `admin-lost-found.ts` 와 같은 규칙(폐기 처리한 날 + 보존 일수).
    const disposed = row.status === "disposed";
    const disposedDate = disposed ? tokyoDateOf(row.handled_at ?? row.updated_at) : null;
    const deleteDate = disposedDate ? ymdShift(disposedDate, LOST_FOUND_DISPOSAL_RETENTION_DAYS) : null;
    const deleteDaysLeft = deleteDate ? dayDiff(deleteDate, today) : null;
    const rawTracking = row.return_tracking_no?.trim() ?? "";
    const trackingShown = rawTracking !== "" && tracking === row.return_tracking_no;
    return {
      autoDisposed: disposed && row.handled_by === null,
      by: names.get(row.reported_by_user_id) ?? null,
      category: row.category,
      daysLeft: clock?.daysLeft ?? null,
      deleteDate,
      deleteDaysLeft,
      deleteSoon: deleteDaysLeft !== null && deleteDaysLeft >= 0 && deleteDaysLeft <= LOST_FOUND_PURGE_SOON_DAYS,
      dueDate: clock?.dueDate ?? null,
      dueSoon: clock?.isDueSoon ?? false,
      expired: clock?.isExpired ?? false,
      extended: clock?.isExtended ?? false,
      foundDate: tokyoDateOf(row.found_at),
      guest: guest ?? "",
      handledAt: at(row.handled_at),
      handledBy: row.handled_by ? (names.get(row.handled_by) ?? null) : null,
      handlingMemo: handling ?? "",
      handlingPhotos: count(row.handling_image_urls),
      holdReason: holdReason ?? "",
      id: row.id,
      item: item ?? "",
      memo: memo ?? "",
      photos: count(row.image_urls),
      placeHidden: place.hidden,
    property: place.property,
      returnMethod: row.return_method,
      room: place.room,
      status: row.status,
      tracking: trackingShown ? rawTracking : null,
      trackingHidden: rawTracking !== "" && !trackingShown,
    };
  },
  userIds: (row) => [row.reported_by_user_id, row.handled_by],
});

// ── 주문 ──────────────────────────────────────────────────────────────────

type OrderRaw = {
  id: string;
  status: string;
  urgency: string;
  building_name: string;
  room_label: string;
  title: string;
  description: string | null;
  reason: string | null;
  admin_memo: string | null;
  items: Json;
  delivery_date: string | null;
  delivery_start_date: string | null;
  delivery_end_date: string | null;
  reported_by_user_id: string;
  created_at: string;
};
const ORDER_COLS = "id, status, urgency, building_name, room_label, title, description, reason, admin_memo, items, delivery_date, delivery_start_date, delivery_end_date, reported_by_user_id, created_at";
/** 화면처럼 `received` 는 `ordered` 로 접는다. */
const orderStatus = (status: string): YuraOrderStatus => (status === "received" ? "ordered" : status === "requested" || status === "approved" || status === "ordered" ? status : "closed");
const orderDbStatuses = (statuses: readonly YuraOrderStatus[]) => statuses.flatMap((status) => (status === "ordered" ? ["ordered", "received"] : [status]));
/** 납품일 — 화면(`admin-orders.ts` · 납품 달력)과 같다: 시작 · 끝이 모두 있으면 기간, 아니면 하루. */
function orderDelivery(row: OrderRaw): YuraOrderRow["delivery"] {
  if (row.delivery_start_date && row.delivery_end_date) return { from: row.delivery_start_date, to: row.delivery_end_date };
  return row.delivery_date ? { date: row.delivery_date } : null;
}
function deliveryOverlaps(row: OrderRaw, window: YuraPeriod): boolean {
  const delivery = orderDelivery(row);
  if (!delivery) return false;
  return "date" in delivery ? delivery.date >= window.from && delivery.date <= window.to : delivery.from <= window.to && delivery.to >= window.from;
}
/** 링크는 도메인만 — 주소 뒤쪽에 로그인 · 주문 토큰이 섞일 수 있다. */
function linkHost(link: string): string | null {
  try {
    const url = new URL(link.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}
const ORDER_FIXED_TEXTS = 4;
const ITEM_TEXTS = 3;

const orderShape = (catalog: Catalog): Pick<ListInput<OrderRaw, YuraOrderRow>, "statusOf" | "placeOf" | "texts" | "userIds" | "toRow"> => ({
  placeOf: (row) => requestPlace(catalog, row.room_label, row.building_name),
  statusOf: (row) => orderStatus(row.status),
  texts: (row) => [row.title, row.description, row.reason, row.admin_memo, ...parseOrderItems(row.items).slice(0, ORDER_ITEMS_MAX).flatMap((item) => [item.name, item.quantity, item.memo])],
  toRow: (row, place, texts, names) => {
    const items: YuraOrderItem[] = parseOrderItems(row.items)
      .slice(0, ORDER_ITEMS_MAX)
      .map((item, index) => ({
        linkHost: item.link ? linkHost(item.link) : null,
        memo: texts[ORDER_FIXED_TEXTS + index * ITEM_TEXTS + 2] ?? "",
        name: texts[ORDER_FIXED_TEXTS + index * ITEM_TEXTS] ?? "",
        photos: count(item.imageUrls),
        quantity: texts[ORDER_FIXED_TEXTS + index * ITEM_TEXTS + 1] ?? "",
      }));
    return {
      by: names.get(row.reported_by_user_id) ?? null,
      closeMemo: texts[3] ?? "",
      createdAt: screenLocalTime(row.created_at),
      delivery: orderDelivery(row),
      description: texts[1] ?? "",
      id: row.id,
      items,
      itemsOmitted: Math.max(0, parseOrderItems(row.items).length - ORDER_ITEMS_MAX),
      placeHidden: place.hidden,
    property: place.property,
      reason: texts[2] ?? "",
      room: place.room,
      status: orderStatus(row.status),
      title: texts[0] ?? "",
      urgency: row.urgency,
    };
  },
  userIds: (row) => [row.reported_by_user_id],
});

// ── 불만 ──────────────────────────────────────────────────────────────────

type ComplaintRaw = {
  id: string;
  status: string;
  platform: string;
  platform_ref: string | null;
  rating: number | null;
  property_name: string | null;
  room_label: string | null;
  title: string;
  description: string | null;
  guest_name: string | null;
  image_urls: string[] | null;
  external_review_id: string | null;
  created_by_user_id: string;
  resolved_at: string | null;
  resolved_by_user_id: string | null;
  created_at: string;
};
const COMPLAINT_COLS =
  "id, status, platform, platform_ref, rating, property_name, room_label, title, description, guest_name, image_urls, external_review_id, created_by_user_id, resolved_at, resolved_by_user_id, created_at";
const complaintStatus = (status: string): YuraComplaintStatus => (status === "resolved" ? "resolved" : "open");

const complaintShape = (catalog: Catalog): Pick<ListInput<ComplaintRaw, YuraComplaintRow>, "statusOf" | "placeOf" | "texts" | "userIds" | "toRow"> => ({
  placeOf: (row) => requestPlace(catalog, row.room_label, row.property_name),
  statusOf: (row) => complaintStatus(row.status),
  texts: (row) => [row.title, row.description, row.guest_name, { options: ORG, text: row.platform_ref }],
  toRow: (row, place, [title, description, guest, platformRef], names) => ({
    by: names.get(row.created_by_user_id) ?? null,
    createdAt: screenLocalTime(row.created_at),
    description: description ?? "",
    guest: guest ?? "",
    id: row.id,
    photos: count(row.image_urls),
    platform: row.platform,
    platformRef: platformRef === row.platform_ref ? (platformRef ?? "") : "",
    platformRefHidden: Boolean(row.platform_ref?.trim()) && platformRef !== row.platform_ref,
    placeHidden: place.hidden,
    property: place.property,
    rating: row.rating,
    resolvedAt: at(row.resolved_at),
    resolvedBy: row.resolved_by_user_id ? (names.get(row.resolved_by_user_id) ?? null) : null,
    reviewId: row.external_review_id,
    room: place.room,
    status: complaintStatus(row.status),
    title: title ?? "",
  }),
  userIds: (row) => [row.created_by_user_id, row.resolved_by_user_id],
});

// ── 리뷰 ──────────────────────────────────────────────────────────────────

const reviewTexts = (review: ExternalReview): MaskItem[] => [review.guestDisplayName, review.headline, review.reviewText, review.positiveReviewText, review.negativeReviewText, review.otaReplyText];
const REVIEW_TEXTS = 6;
const onlyOne = <T,>(list: readonly T[]): T | undefined => (list.length === 1 ? list[0] : undefined);
/** 리뷰의 건물 — 숙소 id 로 먼저, 없으면 저장된 이름으로(하나로 정해질 때만). */
const reviewSite = (sites: Sites, review: Pick<ExternalReview, "propertyId" | "propertyName">): Site | undefined =>
  (review.propertyId ? sites.byPropertyId.get(review.propertyId) : undefined) ?? (review.propertyName?.trim() ? onlyOne(findSites(sites, review.propertyName)) : undefined);
function reviewRow(review: ExternalReview, texts: string[], sites: Sites): YuraReviewRow {
  // 리뷰의 건물 · 방 이름은 채널 연동이 넣은 값이다(사람이 손으로 쓰지 않는다). 회사 데이터의 건물 · 방이면 그 이름, 아니면 저장된 이름 그대로.
  const site = reviewSite(sites, review);
  const roomLabel = review.roomLabel?.trim() || null;
  return {
    complaintId: review.linkedComplaintId,
    guest: texts[0] ?? "",
    headline: texts[1] ?? "",
    id: review.id,
    negative: texts[4] ?? "",
    positive: texts[3] ?? "",
    property: site?.name ?? (review.propertyName?.trim() || null),
    provider: review.provider,
    rating: review.ratingValue,
    repliedDate: tokyoDateOf(review.otaRepliedAt),
    reply: texts[5] ?? "",
    reviewedDate: tokyoDateOf(review.reviewedAt),
    risk: review.riskLevel,
    room: (site && roomLabel ? findRoom(site, roomLabel)?.name : undefined) ?? roomLabel ?? review.displayRoomLabel ?? null,
    scale: review.ratingScale,
    text: texts[2] ?? "",
  };
}
const placeScore = (place: PlaceSummary, name: string): YuraPlaceScore => ({
  airbnb: { average: place.airbnb.average, reviewCount: place.airbnb.reviewCount, riskCount: place.airbnb.riskCount },
  booking: { average: place.booking.average, reviewCount: place.booking.reviewCount, riskCount: place.booking.riskCount },
  name,
  reviewCount: place.reviewCount,
  riskCount: place.riskCount,
  riskRatio: place.riskRatio,
  unratedCount: place.unratedCount,
});

/** 평균을 합칠 때의 무게 — 점수가 매겨진 리뷰 수. 두 채널에 다 리뷰가 있고 점수 없는 리뷰가 있으면 어느 채널 것인지 알 수 없어 리뷰 수를 쓴다(근사). */
function ratedCounts(place: YuraPlaceScore): { airbnb: number; booking: number; approx: boolean } {
  const { airbnb, booking, unratedCount } = place;
  if (unratedCount === 0) return { airbnb: airbnb.reviewCount, approx: false, booking: booking.reviewCount };
  if (booking.reviewCount === 0) return { airbnb: airbnb.reviewCount - unratedCount, approx: false, booking: 0 };
  if (airbnb.reviewCount === 0) return { airbnb: 0, approx: false, booking: booking.reviewCount - unratedCount };
  return { airbnb: airbnb.reviewCount, approx: true, booking: booking.reviewCount };
}
/** 같은 건물 · 같은 방의 두 줄을 하나로 — 평균은 리뷰 수로 가중하고(화면과 같은 반올림), 채널끼리는 섞지 않는다. */
function mergePlaceScores(left: YuraPlaceScore, right: YuraPlaceScore): YuraPlaceScore {
  const weights = [ratedCounts(left), ratedCounts(right)] as const;
  const stat = (provider: "airbnb" | "booking") => {
    const parts = [{ stat: left[provider], weight: weights[0][provider] }, { stat: right[provider], weight: weights[1][provider] }].filter((part) => part.stat.average !== null && part.weight > 0);
    const weight = parts.reduce((sum, part) => sum + part.weight, 0);
    return {
      average: weight > 0 ? Math.round((parts.reduce((sum, part) => sum + (part.stat.average ?? 0) * part.weight, 0) / weight) * 100) / 100 : null,
      reviewCount: left[provider].reviewCount + right[provider].reviewCount,
      riskCount: left[provider].riskCount + right[provider].riskCount,
    };
  };
  const reviewCount = left.reviewCount + right.reviewCount;
  const riskCount = left.riskCount + right.riskCount;
  const unratedCount = left.unratedCount + right.unratedCount;
  const approx = left.averageApprox === true || right.averageApprox === true || ((weights[0].approx || weights[1].approx) && left.reviewCount > 0 && right.reviewCount > 0);
  return {
    airbnb: stat("airbnb"),
    booking: stat("booking"),
    name: left.name,
    reviewCount,
    riskCount,
    riskRatio: reviewCount - unratedCount > 0 ? Math.round((riskCount / (reviewCount - unratedCount)) * 1000) / 10 : null,
    unratedCount,
    ...(approx ? { averageApprox: true } : {}),
  };
}
function mergeBuildingScores(left: YuraBuildingScore, right: YuraBuildingScore): YuraBuildingScore {
  const rooms = new Map<string, YuraPlaceScore>();
  for (const room of [...left.rooms, ...right.rooms]) {
    const before = rooms.get(room.name);
    rooms.set(room.name, before ? mergePlaceScores(before, room) : room);
  }
  return {
    ...mergePlaceScores(left, right),
    // 화면처럼 낮은 점수 비율이 높은 방부터.
    rooms: [...rooms.values()].sort((a, b) => (b.riskRatio ?? -1) - (a.riskRatio ?? -1)),
    standalone: left.standalone && right.standalone,
    unmappedCount: left.unmappedCount + right.unmappedCount,
    ...(left.unknownPlace ? { unknownPlace: true } : {}),
  };
}

export const requestsLoaders: YuraRequestsLoaders = {
  async maintenanceReports(session, args) {
    const [read, catalog] = await Promise.all([
      readByStatus<MaintenanceRaw>(
        session,
        { closed: (status) => isMaintenanceTerminal(status as MaintenanceStatus), closedCol: "completed_at", cols: MAINTENANCE_COLS, dateCol: "created_at", extra: args.priority ? (query) => query.eq("priority", args.priority!) : undefined, table: "maintenance_reports" },
        args,
      ),
      readCatalog(session),
    ]);
    const nowMs = Date.now();
    const raw = byDateDesc(read.rows, (row) => row.created_at).filter((row) => !args.agingOnly || isAging(row, nowMs));
    return buildList(session, { ...maintenanceShape(catalog, nowMs), capped: read.capped, catalog, property: args.property, raw, room: args.room });
  },

  async maintenanceReport(session, id) {
    const row = await readOne<MaintenanceRaw>(session, "maintenance_reports", MAINTENANCE_COLS, id);
    if (!row) return null;
    const catalog = await readCatalog(session);
    const shape = maintenanceShape(catalog, Date.now());
    const [[out], conversation] = await Promise.all([finishRows(session, [row], shape), linkedConversation(session, "maintenance", row.id)]);
    return { ...out!, conversation };
  },

  async lostItems(session, args) {
    const [read, catalog] = await Promise.all([
      readByStatus<LostRaw>(session, { closed: (status) => isLostItemTerminal(status as LostItemStatus), closedCol: "handled_at", cols: LOST_COLS, dateCol: "found_at", table: "lost_items" }, args),
      readCatalog(session),
    ]);
    const raw = byDateDesc(read.rows, (row) => row.found_at).filter((row) => {
      if (!args.due) return true;
      // 보관 기한은 화면과 같은 시계로 — 끝난 건(반환 · 폐기)에는 기한이 없다.
      const clock = lostItemClock(row, args.today);
      if (!clock) return false;
      return args.due === "soon" ? clock.isDueSoon : args.due === "expired" ? clock.isExpired : clock.isDueSoon || clock.isExpired;
    });
    return buildList(session, { ...lostShape(catalog, args.today), capped: read.capped, catalog, property: args.property, raw, room: args.room });
  },

  async lostItem(session, { id, today }) {
    const row = await readOne<LostRaw>(session, "lost_items", LOST_COLS, id);
    if (!row) return null;
    const catalog = await readCatalog(session);
    const shape = lostShape(catalog, today);
    const [[out], conversation] = await Promise.all([finishRows(session, [row], shape), linkedConversation(session, "lost_found", row.id)]);
    return { ...out!, conversation };
  },

  async orderRequests(session, args) {
    const { delivery } = args;
    const [read, catalog] = await Promise.all([
      readByStatus<OrderRaw>(
        session,
        {
          closed: (status) => status === "closed",
          cols: ORDER_COLS,
          // 주문에는 끝난 날 칸이 없다 — 마지막으로 바뀐 때로 대신 본다(결과에 근사라고 적는다).
          closedCol: null,
          dateCol: "created_at",
          // 납품일로 찾을 때는 DB 에서 넓게 거른 뒤(기간 겹침 또는 하루) 화면과 같은 규칙으로 다시 거른다.
          extra: delivery
            ? (query) => query.or(`and(delivery_start_date.lte.${delivery.to},delivery_end_date.gte.${delivery.from}),and(delivery_date.gte.${delivery.from},delivery_date.lte.${delivery.to})`)
            : undefined,
          table: "order_requests",
        },
        { ...args, statuses: orderDbStatuses(args.statuses) },
      ),
      readCatalog(session),
    ]);
    const raw = byDateDesc(read.rows, (row) => row.created_at).filter((row) => !delivery || deliveryOverlaps(row, delivery));
    return buildList(session, { ...orderShape(catalog), capped: read.capped, catalog, property: args.property, raw, room: args.room });
  },

  async orderRequest(session, id) {
    const row = await readOne<OrderRaw>(session, "order_requests", ORDER_COLS, id);
    if (!row) return null;
    const catalog = await readCatalog(session);
    const shape = orderShape(catalog);
    const [out] = await finishRows(session, [row], shape);
    return out!;
  },

  async complaints(session, args) {
    const [read, catalog] = await Promise.all([
      readByStatus<ComplaintRaw>(
        session,
        { closed: (status) => status === "resolved", closedCol: "resolved_at", cols: COMPLAINT_COLS, dateCol: "created_at", extra: args.platform ? (query) => query.eq("platform", args.platform!) : undefined, table: "customer_complaints" },
        args,
      ),
      readCatalog(session),
    ]);
    return buildList(session, { ...complaintShape(catalog), capped: read.capped, catalog, property: args.property, raw: byDateDesc(read.rows, (row) => row.created_at), room: args.room });
  },

  async complaint(session, id) {
    const row = await readOne<ComplaintRaw>(session, "customer_complaints", COMPLAINT_COLS, id);
    if (!row) return null;
    const db = await sessionDb(session);
    const [catalog, commentRead, conversation] = await Promise.all([
      readCatalog(session),
      readPaged<{ id: string; content: string; created_at: string; created_by_user_id: string; image_urls: string[] | null }>(
        () => scoped(db, "complaint_comments", "id, content, created_at, created_by_user_id, image_urls", session.organization.id).eq("complaint_id", row.id).is("deleted_at", null),
        "created_at",
      ),
      linkedConversation(session, "complaint", row.id),
    ]);
    // 최근 댓글부터 읽었다 — 상한만큼 남기고 시간순으로 돌려준다.
    const recent = commentRead.rows.slice(0, COMPLAINT_COMMENTS_MAX).reverse();
    const [[out], maskedComments, names] = await Promise.all([
      finishRows(session, [row], complaintShape(catalog)),
      maskFree(session, recent.map((comment) => comment.content)),
      readNames(session, recent.map((comment) => comment.created_by_user_id)),
    ]);
    const comments: YuraComplaintComment[] = recent.map((comment, index) => ({ at: screenLocalTime(comment.created_at), by: names.get(comment.created_by_user_id) ?? null, photos: count(comment.image_urls), text: maskedComments[index] ?? "" }));
    return { ...out!, comments, commentsOmitted: commentRead.rows.length - recent.length, commentsReadCapped: commentRead.capped, conversation };
  },

  async guestReviews(session, args) {
    const sites = await readCatalog(session);
    const properties = unique(sites.list.map((site) => site.name));
    let property: string | null = null;
    let propertyIds: string[] | undefined;
    if (args.property !== undefined) {
      const asked = resolveAskedProperty(sites, [], args.property);
      if (asked.kind === "none") return { placeMiss: "property", properties, property: null, rows: [], total: 0 };
      if (asked.kind === "ambiguous") return { placeMiss: "property_ambiguous", properties: asked.names, property: null, rows: [], total: 0 };
      property = asked.name;
      propertyIds = sites.list.filter((site) => asked.keys.includes(site.key)).flatMap((site) => site.propertyIds);
    }
    const page = await listExternalReviewPage({
      filter: { from: args.from, propertyIds, provider: args.provider, riskOnly: args.lowOnly, to: args.to },
      page: args.page,
      pageSize: args.pageSize,
      session,
    });
    const masked = await maskFree(session, page.rows.flatMap(reviewTexts));
    return { placeMiss: null, properties, property, rows: page.rows.map((review, index) => reviewRow(review, masked.slice(index * REVIEW_TEXTS, (index + 1) * REVIEW_TEXTS), sites)), total: page.total };
  },

  async guestReview(session, id) {
    // 본체는 비공개 의견 읽기 실패를 「없음」으로 바꾼다 — 본체가 준 값은 쓰지 않고 여기서 따로 읽어 실패하면 던진다.
    const detail = await getExternalReview({ id, session });
    if (!detail) return null;
    const review: ExternalReview = { ...detail };
    let privateFeedback: string | null | undefined;
    // 비공개 의견은 화면처럼 이 채널에만 있다.
    if (review.provider === "airbnb") {
      const { data, error } = await (getSupabaseServiceClient() as unknown as SupabaseClient).from("external_reviews").select("private_feedback").eq("organization_id", session.organization.id).eq("id", review.id).maybeSingle();
      if (error) throw new Error("yura_review_private_feedback_failed");
      privateFeedback = (data as { private_feedback: string | null } | null)?.private_feedback ?? null;
    }
    const [masked, sites] = await Promise.all([maskFree(session, [...reviewTexts(review), privateFeedback]), readCatalog(session)]);
    const row = reviewRow(review, masked.slice(0, REVIEW_TEXTS), sites);
    return privateFeedback === undefined ? row : { ...row, privateFeedback: masked[REVIEW_TEXTS] ?? "" };
  },

  async reviewScores(session, { from, to, property: wanted }) {
    // 회사의 건물도 같이 읽는다 — 실제 건물인데 리뷰가 0건인 것과 없는 건물을 가르고, 화면 집계가 바꾼 이름 대신 회사 데이터의 이름을 쓰기 위해서다.
    const [summary, sites] = await Promise.all([summarizeReviewsByPlace({ from, locale: session.user.preferredLanguage, session, to }), readCatalog(session)]);
    // 화면 집계는 숙소(id) · 저장된 이름별로 나눠 센다 — 줄마다 회사 데이터의 건물을 다시 찾아, 같은 건물의 줄은 하나로 합친다.
    const grouped = new Map<string, { key: string; name: string; score: YuraBuildingScore }>();
    for (const building of summary) {
      const raw = (building.propertyId ?? null) === null && building.key.startsWith("name:") && building.key !== "name:unknown" ? building.key.slice("name:".length).trim() : "";
      const site = reviewSite(sites, { propertyId: building.propertyId ?? null, propertyName: raw || null });
      // 이름을 알 수 없는 줄(지워진 숙소 · 이름 없이 온 리뷰)은 화면 집계가 붙인 이름을 쓰지 않고 「알 수 없음」 한 줄로 모은다.
      const name = site?.name ?? raw;
      const key = site?.key ?? (name ? `l:${siteNameKey(name)}` : "u:");
      const score: YuraBuildingScore = {
        ...placeScore(building, name),
        rooms: building.rooms.map((room) => placeScore(room, (site ? findRoom(site, room.name)?.name : undefined) ?? room.name)),
        standalone: building.standalone,
        unmappedCount: building.unmappedCount,
        ...(name ? {} : { unknownPlace: true }),
      };
      const before = grouped.get(key);
      grouped.set(key, before ? { ...before, score: mergeBuildingScores(before.score, score) } : { key, name, score });
    }
    const scored = [...grouped.values()];
    const properties = unique([...sites.list.map((site) => site.name), ...scored.flatMap((item) => (item.name ? [item.name] : []))]);
    const all = scored.map((item) => item.score);
    if (wanted === undefined) return { buildings: all, placeMiss: null, properties, property: null };
    const asked = resolveAskedProperty(sites, scored.flatMap((item) => (item.key.startsWith("l:") ? [item.name] : [])), wanted);
    if (asked.kind === "none") return { buildings: [], placeMiss: "property", properties, property: null };
    if (asked.kind === "ambiguous") return { buildings: [], placeMiss: "property_ambiguous", properties: asked.names, property: null };
    return { buildings: scored.filter((item) => asked.keys.includes(item.key)).map((item) => item.score), placeMiss: null, properties, property: asked.name };
  },
};
