/**
 * 손님 메시지함 읽기 — 서버 전용(service_role + **조직 필터를 항상 명시**). docs/product/47-guest-messaging.md §5 · §8
 *
 * 권한 확인은 부르는 쪽(서버 액션 · 페이지)이 먼저 한다(`guest_messages.view`). 여기는 그 조직의 줄만 읽는다.
 * Beds24 를 부르지 않는다(크레딧 0 — 화면은 DB 만 읽는다, §4).
 */

import "server-only";
import { buildResolvedDraft, loadThreadLinks } from "@/lib/guest-messages/task-link-server";
import { pickResolvedLink, type ResolvedDraft, type ThreadLinkView } from "@/lib/guest-messages/task-link-model";

import { loadBookingAutoRuns } from "@/lib/guest-messages/auto-rules-server";
import { maskEntryCodes } from "@/lib/guest-messages/auto-model";
import { maskStoredAccessCodes } from "@/lib/ai/access-codes-server";
import {
  buildSearchArgs,
  CODE_LIKE_SOURCE,
  pickSearchMatches,
  SEARCH_FETCH_LIMIT,
  SEARCH_RESULT_LIMIT,
  type InboxSearchMatch,
  type SearchRpcRow,
} from "@/lib/guest-messages/inbox-search";
import {
  afterCursorClauses,
  channelSql,
  combineOrGroups,
  DONE_PAGE_SIZE,
  DONE_RELOAD_MAX,
  encodeDoneCursor,
  statusIncludesDone,
  untilCursorClauses,
  type DoneCursor,
} from "@/lib/guest-messages/inbox-paging";
import { loadBuildingGuestInfos, type BuildingGuestInfo } from "@/lib/guest-messages/guest-info-server";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { GUEST_COUNTRY_PAYLOAD_KEYS } from "@/lib/guest-country";
import { getReservationGuests } from "@/lib/reservation-guests";
import { guestCountryOfPayload } from "@/lib/ops-reservation-detail";
import { GUEST_PAYLOAD_KEYS, slimPayloadOf, slimPayloadSelect } from "@/lib/reservation-payload-slim";
import { signGuestMessageMedia } from "@/lib/guest-messages/media-copy-server";
import { imageViewsFor, outgoingImageViewsFor, providerAttachmentCount } from "@/lib/guest-messages/message-media";
import {
  effectiveRowState,
  isRetryableOutbox,
  nightsBetween,
  normalizeGuestLanguage,
  replyBlockReason,
  sortInboxRows,
  strongestOutboxAlert,
  toChannelKey,
  type InboxConversationRow,
  type InboxListData,
  type InboxMessage,
  type InboxStatusFilter,
  type InboxThread,
  type OutboxDisplayStatus,
  matchesStatusFilter,
  matchesChannelFilter,
  type InboxChannelFilter,
} from "@/lib/guest-messages/inbox-model";
import type { GuestConversationStatus, GuestMessageDirection } from "@/lib/guest-messages/types";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import { getCanonicalPropertyName } from "@/lib/room-label-normalization";

type Client = SupabaseClient<Database>;

export const CONVERSATION_COLUMNS =
  "id, organization_id, provider, provider_booking_id, reservation_id, property_name, room_label, channel, booking_status, check_in_date, check_out_date, guest_name, guest_language, status, snooze_until, last_guest_at, last_reply_at, last_message_at";

export type ConversationDbRow = {
  id: string;
  organization_id: string;
  provider: string;
  provider_booking_id: string;
  reservation_id: string | null;
  property_name: string | null;
  room_label: string | null;
  channel: string | null;
  booking_status: string | null;
  check_in_date: string | null;
  check_out_date: string | null;
  guest_name: string | null;
  guest_language: string | null;
  status: GuestConversationStatus;
  snooze_until: string | null;
  last_guest_at: string | null;
  last_reply_at: string | null;
  last_message_at: string | null;
};

/** 열린 대화(기다림 · 나중에)는 다 읽고, 처리 끝은 한 묶음(`DONE_PAGE_SIZE`)씩 — 더 내리면 `loadDonePage`(2026-11-26). */
const OPEN_LIMIT = 500;
/** 건물 고르기 목록을 만들 때 읽는 대화 수 — 처리 끝을 묶음으로 나눠 읽어도 건물 목록은 그대로 보이게. */
const BUILDING_SCAN_LIMIT = 1000;
const THREAD_MESSAGE_LIMIT = 300;
const IN_CHUNK = 100;

export function toInboxRow(
  row: ConversationDbRow,
  extras: {
    lastLine: InboxConversationRow["lastLine"];
    outboxStatuses: readonly string[];
  },
  now: Date,
): InboxConversationRow {
  const channel = toChannelKey(row.channel);
  return {
    id: row.id,
    guestName: row.guest_name,
    channel,
    state: effectiveRowState(row, now),
    snoozeUntil: row.snooze_until,
    propertyName: row.property_name,
    roomLabel: row.room_label,
    bookingStatus: row.booking_status,
    checkInDate: row.check_in_date,
    checkOutDate: row.check_out_date,
    guestLanguage: normalizeGuestLanguage(row.guest_language),
    lastMessageAt: row.last_message_at,
    lastGuestAt: row.last_guest_at,
    lastLine: extras.lastLine,
    status: row.status,
    lastReplyAt: row.last_reply_at,
    outboxAlert: strongestOutboxAlert(extras.outboxStatuses),
    replyBlock: replyBlockReason(channel),
  };
}

/** 건물의 공용 출입 코드 값. 방 번호는 저장소 안에서 가린다(`maskStoredAccessCodes`, 51a §10-9). */
function codesOf(building: BuildingGuestInfo | null): string[] {
  if (!building) return [];
  return building.sharedAccess.map((access) => access.code).filter((code) => code.trim());
}

/** 코드 값을 못 읽었을 때 — 세 자리 이상 숫자 · 기호 묶음을 모두 가린다(덜 가리는 것보다 더 가리는 쪽). */
function maskAllCodeLike(text: string): string {
  return text.replace(new RegExp(CODE_LIKE_SOURCE, "g"), "••••");
}

/**
 * 출입 코드 가리기(대화에서 코드를 볼 권한이 없는 사람 — `guest_messages.manage` 또는 `property_info.edit` 가 없으면). 47 §5-6 임시 결정.
 * 손님에게 나간 글은 그대로이고, 화면에 싣는 글만 가린다.
 */
export type CodeVisibility = { canSeeCodes: boolean; canManageAuto: boolean };

function chunks<T>(values: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < values.length; i += size) out.push(values.slice(i, i + size));
  return out;
}

/**
 * 대화마다 마지막 손님 말 · 답장 한 줄(내부 메모 · 시스템 줄은 목록에 안 띄운다). DB 함수가 대화마다 한 줄씩 돌려준다.
 * RPC 는 POST 본문이라 URL 길이 걱정이 없다 — 100개씩 나눠 차례로 부르지 않고 **한 번에** 부른다(2026-11-19 성능).
 */
async function loadLastLines(db: Client, organizationId: string, ids: readonly string[]) {
  const out = new Map<string, { direction: GuestMessageDirection; body: string }>();
  if (ids.length === 0) return out;
  const { data, error } = await db.rpc("guest_conversation_last_lines", {
    p_organization_id: organizationId,
    p_conversation_ids: [...ids],
  });
  if (error) throw new Error(`last lines read failed: ${error.message}`);
  for (const row of (data ?? []) as Array<{
    conversation_id: string;
    direction: GuestMessageDirection;
    body: string;
  }>) {
    if (!out.has(row.conversation_id))
      out.set(row.conversation_id, {
        direction: row.direction,
        body: row.body,
      });
  }
  return out;
}

/** 열린 발송 줄 — `.in()` 은 GET 주소에 실리니 100개씩 나누되, 묶음은 **동시에** 읽는다(차례로 기다리지 않는다). */
async function loadOpenOutbox(db: Client, organizationId: string, ids: readonly string[]) {
  const out = new Map<string, string[]>();
  const parts = await Promise.all(
    chunks(ids, IN_CHUNK).map(async (part) => {
      const { data, error } = await db
        .from("guest_message_outbox")
        .select("conversation_id, status")
        .eq("organization_id", organizationId)
        .in("conversation_id", part)
        .in("status", ["queued", "sending", "failed", "uncertain"]);
      if (error) throw new Error(`outbox read failed: ${error.message}`);
      return (data ?? []) as Array<{ conversation_id: string; status: string }>;
    }),
  );
  for (const rows of parts) {
    for (const row of rows) {
      const list = out.get(row.conversation_id) ?? [];
      list.push(row.status);
      out.set(row.conversation_id, list);
    }
  }
  return out;
}

export async function loadInboxList(
  db: Client,
  organizationId: string,
  filter: {
    status: InboxStatusFilter;
    building: string | null;
    channel?: InboxChannelFilter;
  },
  now: Date = new Date(),
  visibility: CodeVisibility = { canSeeCodes: true, canManageAuto: true },
  /** 화면이 이미 「더 불러오기」로 펼친 처리 끝의 끝(커서) — 따라잡기 다시 읽기에서 그 범위까지 다시 채운다. */
  options: { doneUntil?: DoneCursor | null } = {},
): Promise<InboxListData> {
  const fullFilter = { ...filter, channel: filter.channel ?? "all" };
  const [open, donePage, buildingScan] = await Promise.all([
    db
      .from("guest_conversations")
      .select(CONVERSATION_COLUMNS)
      .eq("organization_id", organizationId)
      .in("status", ["awaiting", "snoozed"])
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: true })
      .limit(OPEN_LIMIT),
    readDoneWindow(db, organizationId, fullFilter, options.doneUntil ?? null),
    db
      .from("guest_conversations")
      .select("property_name")
      .eq("organization_id", organizationId)
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(BUILDING_SCAN_LIMIT),
  ]);
  if (open.error) throw new Error(`conversation read failed: ${open.error.message}`);
  if (buildingScan.error) throw new Error(`conversation read failed: ${buildingScan.error.message}`);
  const openRows = (open.data ?? []) as ConversationDbRow[];

  const buildingNames = [
    ...openRows.map((row) => row.property_name),
    ...((buildingScan.data ?? []) as Array<{ property_name: string | null }>).map((row) => row.property_name),
    filter.building,
  ];
  const buildings = [...new Set(buildingNames.filter((name): name is string => !!name))].sort();
  const visible = [...openRows, ...donePage.rows].filter((row) => matchesInboxFilter(row, fullFilter, now));
  const rows = await decorateRows(db, organizationId, visible, now, visibility);

  return {
    rows,
    ...headerCounts(openRows, filter, now),
    buildings,
    doneCursor: donePage.cursor,
    doneHasMore: donePage.hasMore,
  };
}

/** DB 줄 → 목록 줄(마지막 한 줄 · 발송 상태 · 코드 가리기 · 정렬). 목록 · 더 불러오기가 같은 길을 쓴다. */
async function decorateRows(
  db: Client,
  organizationId: string,
  visible: ConversationDbRow[],
  now: Date,
  visibility: CodeVisibility,
): Promise<InboxConversationRow[]> {
  const ids = visible.map((row) => row.id);
  const [lastLines, outbox, buildingMap] = await Promise.all([
    loadLastLines(db, organizationId, ids),
    loadOpenOutbox(db, organizationId, ids),
    visibility.canSeeCodes ? null : loadBuildingMap(db, organizationId),
  ]);
  if (!visibility.canSeeCodes) {
    maskHostLines(buildingMap, visible, lastLines);
    await maskStoredHostLines(db, organizationId, lastLines);
  }
  return sortInboxRows(
    visible.map((row) =>
      toInboxRow(row, { lastLine: lastLines.get(row.id) ?? null, outboxStatuses: outbox.get(row.id) ?? [] }, now),
    ),
  );
}

type DoneFilter = { building: string | null; channel: InboxChannelFilter };

/**
 * 처리 끝 읽기 — 건물 · 채널 필터를 SQL 로(`channelSql`), 커서 범위는 `.or()` 한 번에(`combineOrGroups`).
 * 순서는 목록 창과 같은 `last_message_at desc nulls last, id asc`(인덱스 guest_conversations_org_status_last_message_idx).
 */
function doneQuery(db: Client, organizationId: string, columns: string, filter: DoneFilter, range: string[]) {
  let query = db.from("guest_conversations").select(columns).eq("organization_id", organizationId).eq("status", "done");
  if (filter.building) query = query.eq("property_name", filter.building);
  const channel = channelSql(filter.channel);
  if (channel && "eq" in channel) query = query.eq("channel", channel.eq);
  const expression = combineOrGroups([channel && "clauses" in channel ? channel.clauses : [], range]);
  if (expression) query = query.or(expression);
  return query.order("last_message_at", { ascending: false, nullsFirst: false }).order("id", { ascending: true });
}

type DoneWindowRead = { rows: ConversationDbRow[]; cursor: string | null; hasMore: boolean };

/** 처리 끝 창 — 처음은 첫 묶음, 따라잡기(`until`)는 이미 펼친 범위까지(상한 `DONE_RELOAD_MAX`). 상태 탭이 처리 끝을 빼면 비어 있다. */
async function readDoneWindow(
  db: Client,
  organizationId: string,
  filter: { status: InboxStatusFilter } & DoneFilter,
  until: DoneCursor | null,
): Promise<DoneWindowRead> {
  if (!statusIncludesDone(filter.status)) return { rows: [], cursor: null, hasMore: false };
  if (!until) return readDonePage(db, organizationId, filter, null);
  const [within, beyond] = await Promise.all([
    doneQuery(db, organizationId, CONVERSATION_COLUMNS, filter, untilCursorClauses(until)).limit(DONE_RELOAD_MAX + 1),
    doneQuery(db, organizationId, "id", filter, afterCursorClauses(until)).limit(1),
  ]);
  if (within.error) throw new Error(`conversation read failed: ${within.error.message}`);
  if (beyond.error) throw new Error(`conversation read failed: ${beyond.error.message}`);
  const rows = (within.data ?? []) as unknown as ConversationDbRow[];
  if (rows.length > DONE_RELOAD_MAX) {
    const kept = rows.slice(0, DONE_RELOAD_MAX);
    return { rows: kept, cursor: encodeDoneCursor(kept[kept.length - 1]), hasMore: true };
  }
  return { rows, cursor: encodeDoneCursor({ last_message_at: until.lastMessageAt, id: until.id }), hasMore: (beyond.data ?? []).length > 0 };
}

/** 처리 끝 한 묶음 — 한 줄 더 읽어 다음이 있는지 안다. 커서는 받은 마지막 줄. */
async function readDonePage(
  db: Client,
  organizationId: string,
  filter: DoneFilter,
  after: DoneCursor | null,
): Promise<DoneWindowRead> {
  const result = await doneQuery(db, organizationId, CONVERSATION_COLUMNS, filter, after ? afterCursorClauses(after) : []).limit(
    DONE_PAGE_SIZE + 1,
  );
  if (result.error) throw new Error(`conversation read failed: ${result.error.message}`);
  const all = (result.data ?? []) as unknown as ConversationDbRow[];
  const rows = all.slice(0, DONE_PAGE_SIZE);
  const last = rows[rows.length - 1];
  return {
    rows,
    cursor: last ? encodeDoneCursor(last) : after ? encodeDoneCursor({ last_message_at: after.lastMessageAt, id: after.id }) : null,
    hasMore: all.length > DONE_PAGE_SIZE,
  };
}

export type InboxDonePage = { rows: InboxConversationRow[]; doneCursor: string | null; doneHasMore: boolean };

/**
 * 처리 끝 다음 묶음(무한 스크롤, 2026-11-26) — 목록과 같은 조직 필터 · 코드 가리기 · 줄 모양. 상태 탭이 처리 끝을 빼면 빈 묶음.
 * 열린 대화는 첫 읽기에 다 있으므로 여기서는 처리 끝만.
 */
export async function loadDonePage(
  db: Client,
  organizationId: string,
  filter: { status: InboxStatusFilter; building: string | null; channel?: InboxChannelFilter },
  after: DoneCursor,
  now: Date = new Date(),
  visibility: CodeVisibility = { canSeeCodes: true, canManageAuto: true },
): Promise<InboxDonePage> {
  if (!statusIncludesDone(filter.status)) return { rows: [], doneCursor: null, doneHasMore: false };
  const fullFilter = { ...filter, channel: filter.channel ?? "all" };
  const page = await readDonePage(db, organizationId, fullFilter, after);
  const visible = page.rows.filter((row) => matchesInboxFilter(row, fullFilter, now));
  const rows = await decorateRows(db, organizationId, visible, now, visibility);
  return { rows, doneCursor: page.cursor, doneHasMore: page.hasMore };
}

type InboxFilter = { status: InboxStatusFilter; building: string | null; channel?: InboxChannelFilter };

/** 지금 보는 필터(상태 · 건물 · 채널)에 드는 줄인가 — 목록 · 실시간 줄 다시 읽기가 같은 판정을 쓴다. */
function matchesInboxFilter(row: ConversationDbRow, filter: InboxFilter, now: Date): boolean {
  return (
    matchesStatusFilter(effectiveRowState(row, now), filter.status) &&
    (!filter.building || row.property_name === filter.building) &&
    matchesChannelFilter(toChannelKey(row.channel), filter.channel ?? "all")
  );
}

/** 실시간 줄 다시 읽기가 열린 대화에서 읽는 칸 — 창 판정(id) · 머리 숫자(`headerCounts`)에 쓰는 것만. */
const OPEN_WINDOW_COLUMNS = "id, status, snooze_until, property_name, channel, last_message_at";
type OpenWindowColumn = "id" | "status" | "snooze_until" | "property_name" | "channel" | "last_message_at";

type WindowKey = { id: string; last_message_at: string | null };

/** 시각을 마이크로초까지(Postgres timestamptz 정밀도) — `Date.parse` 는 밀리초에서 자른다. */
function microsOf(value: string): bigint | null {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return null;
  const fraction = /\.(\d+)/.exec(value)?.[1] ?? "";
  return BigInt(ms) * BigInt(1000) + BigInt(Number((fraction + "000000").slice(3, 6)));
}

/**
 * 목록 창 순서(`last_message_at desc nulls last, id asc`)에서 a 가 b 보다 앞이면 음수. `loadInboxList` 의 order 와 같아야 한다.
 * id 는 소문자 uuid 라 글자 순 = Postgres uuid 순.
 */
function compareWindowKey(a: WindowKey, b: WindowKey): number {
  const left = a.last_message_at ? microsOf(a.last_message_at) : null;
  const right = b.last_message_at ? microsOf(b.last_message_at) : null;
  if ((left === null) !== (right === null)) return left === null ? 1 : -1;
  if (left !== null && right !== null && left !== right) return left > right ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** 머리 숫자는 상태 필터와 무관(건물 · 채널 필터는 따른다) — 「답장 기다림 N」 · 「목표 넘음 N」. */
function headerCounts(
  rows: ReadonlyArray<Pick<ConversationDbRow, "status" | "snooze_until" | "property_name" | "channel">>,
  filter: InboxFilter,
  now: Date,
) {
  let awaitingCount = 0;
  for (const row of rows) {
    if (effectiveRowState(row, now) !== "awaiting") continue;
    if (filter.building && row.property_name !== filter.building) continue;
    if (!matchesChannelFilter(toChannelKey(row.channel), filter.channel ?? "all")) continue;
    awaitingCount += 1;
  }
  return { awaitingCount };
}

export type BuildingMap = Map<string, BuildingGuestInfo>;

/**
 * 코드 가리기에 쓸 건물 정보 — 한 요청에 **한 번만** 읽는다. 못 읽으면 null(그때는 코드처럼 보이는 숫자를 모두 가린다).
 * 예약 패널 최근 메시지(`src/actions/reservation-messages.ts`)도 같은 함수로 읽는다(2026-12-03).
 */
export async function loadBuildingMap(db: Client, organizationId: string): Promise<BuildingMap | null> {
  try {
    return new Map((await loadBuildingGuestInfos(db, organizationId)).map((building) => [building.canonicalName, building]));
  } catch {
    return null;
  }
}

/** 목록 한 줄은 자동 안내인지 알 수 없다 — 우리 쪽 말(host)은 모두 그 건물 코드를 가린다. */
export function maskHostLines(
  buildings: BuildingMap | null,
  rows: ReadonlyArray<Pick<ConversationDbRow, "id" | "property_name">>,
  lastLines: Map<string, { direction: GuestMessageDirection; body: string }>,
) {
  for (const row of rows) {
    const line = lastLines.get(row.id);
    if (!line || line.direction !== "host") continue;
    line.body = maskHostText(buildings, row.property_name, line.body);
  }
}

/**
 * 방별 비밀번호 저장소(Vault) 값 가리기 — DB 안에서 바꾼 글만 받는다(값은 서버로 안 옴 · 기록 없음, 51a §10-9).
 * 실패하면 코드처럼 보이는 숫자를 모두 가린다(못 가린 글을 보이지 않게).
 */
export async function maskStoredTexts(db: Client, organizationId: string, texts: readonly string[]): Promise<string[]> {
  if (texts.length === 0) return [];
  try {
    return await maskStoredAccessCodes(db, organizationId, texts);
  } catch {
    return texts.map(maskAllCodeLike);
  }
}

/** 목록 한 줄(우리 쪽 글)에 저장소 값 가리기 — 옛 칸 가리기(`maskHostLines`) 다음에. */
async function maskStoredHostLines(db: Client, organizationId: string, lastLines: Map<string, { direction: GuestMessageDirection; body: string }>) {
  const lines = [...lastLines.values()].filter((line) => line.direction === "host");
  const masked = await maskStoredTexts(db, organizationId, lines.map((line) => line.body));
  lines.forEach((line, i) => (line.body = masked[i]));
}

/**
 * 우리 쪽 글 한 줄에서 그 건물의 출입 코드를 가린다 — 건물 정보를 못 읽었거나(null) 그 건물을 못 찾으면 코드처럼 보이는 숫자를 모두 가린다.
 * 메시지함 목록(`maskHostLines`)과 예약 패널 최근 메시지가 같이 쓴다(2026-12-03).
 */
export function maskHostText(buildings: BuildingMap | null, propertyName: string | null, text: string): string {
  if (!buildings) return maskAllCodeLike(text);
  // 건물을 못 찾거나(목록에 없는 이름 · 다른 회사 건물) 그 건물 정보가 없으면 더 가리는 쪽으로(2026-12-03 점검).
  // `buildings` 는 이 회사 카탈로그로 만든 표(0-D ②) — 정식 이름 그대로 · 이름 맞추기 규칙 순으로 찾는다.
  const trimmed = propertyName?.trim();
  const building = trimmed ? (buildings.get(trimmed) ?? buildings.get(getCanonicalPropertyName(trimmed))) : undefined;
  if (!building) return maskAllCodeLike(text);
  return maskEntryCodes(text, codesOf(building));
}

export type InboxRowsResult = {
  /** 이 조직에 있는 줄 — `matches` 는 지금 필터에 드는지. */
  updates: Array<{ row: InboxConversationRow; matches: boolean }>;
  /** 이 조직에 없는 id(지워짐 · 다른 조직 — 어느 쪽인지 알리지 않는다). */
  missing: string[];
  awaitingCount: number;
};

/**
 * 실시간 — 신호가 온 대화 몇 개만 목록 줄 모양으로 다시 읽는다(47 §5-9). 목록 전체를 다시 읽지 않고, 머리 숫자는 열린 대화만 세어 고친다.
 * 조직 필터는 언제나 여기서(신호의 id 는 힌트일 뿐 — 다른 조직 id 가 와도 `missing`).
 */
export async function loadInboxRowsByIds(
  db: Client,
  organizationId: string,
  ids: readonly string[],
  filter: InboxFilter,
  now: Date = new Date(),
  visibility: CodeVisibility = { canSeeCodes: true, canManageAuto: true },
  /**
   * 화면이 이미 받은 처리 끝 범위(2026-11-26 무한 스크롤). `hasMore` 가 거짓이면 처리 끝 전부가 창 안, 참이면 커서까지.
   * 없으면(예전 화면) 지금 필터의 첫 묶음 경계(`DONE_PAGE_SIZE` 번째 줄)를 읽어 쓴다.
   */
  doneWindow: { cursor: DoneCursor | null; hasMore: boolean } | null = null,
): Promise<InboxRowsResult> {
  // 목록과 같은 창 — 열린 대화는 최근 메시지 500개, 처리 끝은 화면이 받은 범위. 그 밖의 줄은 목록에도 없으니 `matches` 도 아니다.
  // 2026-11-19 성능: 창 전체(전체 칸 500줄 + id 200줄)를 다시 읽지 않는다.
  //  - 열린 대화: 머리 숫자(끝난 · 시각 없는 「나중에」 = 기다림, 건물 · 채널 필터)와 창 판정에 필요한 **좁은 칸**만 — 열린 대화는 작은 집합.
  //  - 처리 끝: 화면이 보낸 커서와 비교(읽기 없음). 커서가 없으면 경계 **한 줄**만 읽는다(목록과 같은 순서 · 같은 동점 규칙).
  const channelFilter = filter.channel ?? "all";
  const [found, open, doneEdge] = await Promise.all([
    db.from("guest_conversations").select(CONVERSATION_COLUMNS).eq("organization_id", organizationId).in("id", [...ids]),
    db
      .from("guest_conversations")
      .select(OPEN_WINDOW_COLUMNS)
      .eq("organization_id", organizationId)
      .in("status", ["awaiting", "snoozed"])
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: true })
      .limit(OPEN_LIMIT),
    doneWindow || !statusIncludesDone(filter.status)
      ? Promise.resolve({ data: null, error: null })
      : doneQuery(db, organizationId, "id, last_message_at", { building: filter.building, channel: channelFilter }, [])
          .range(DONE_PAGE_SIZE - 1, DONE_PAGE_SIZE - 1)
          .maybeSingle(),
  ]);
  if (found.error) throw new Error(`conversation read failed: ${found.error.message}`);
  if (open.error) throw new Error(`conversation read failed: ${open.error.message}`);
  if (doneEdge.error) throw new Error(`conversation read failed: ${doneEdge.error.message}`);
  const openRows = (open.data ?? []) as Array<Pick<ConversationDbRow, OpenWindowColumn>>;
  const openIds = new Set(openRows.map((row) => row.id));
  const edge: WindowKey | null = doneWindow
    ? doneWindow.cursor
      ? { id: doneWindow.cursor.id, last_message_at: doneWindow.cursor.lastMessageAt }
      : null
    : ((doneEdge.data ?? null) as unknown as WindowKey | null);
  // 창 끝이 없으면(처리 끝을 다 받았거나 하나도 없음) 모든 처리 끝이 창 안. 화면이 「더 있음」인데 커서가 없으면 그럴 수 없는 값 — 창 밖으로.
  const doneOpenEnded = doneWindow ? !doneWindow.hasMore : !edge;
  const inWindow = (row: ConversationDbRow) =>
    row.status === "done"
      ? doneOpenEnded || (edge !== null && compareWindowKey(row, edge) <= 0)
      : openIds.has(row.id);
  const rows = (found.data ?? []) as ConversationDbRow[];
  const foundIds = rows.map((row) => row.id);
  const [lastLines, outbox, buildings] = await Promise.all([
    loadLastLines(db, organizationId, foundIds),
    loadOpenOutbox(db, organizationId, foundIds),
    visibility.canSeeCodes ? null : loadBuildingMap(db, organizationId),
  ]);
  if (!visibility.canSeeCodes) {
    maskHostLines(buildings, rows, lastLines);
    await maskStoredHostLines(db, organizationId, lastLines);
  }
  const seen = new Set(foundIds);
  return {
    updates: rows.map((row) => ({
      row: toInboxRow(row, { lastLine: lastLines.get(row.id) ?? null, outboxStatuses: outbox.get(row.id) ?? [] }, now),
      matches: inWindow(row) && matchesInboxFilter(row, filter, now),
    })),
    missing: ids.filter((id) => !seen.has(id)),
    ...headerCounts(openRows, filter, now),
  };
}

export type InboxSearchResult = {
  results: Array<{ row: InboxConversationRow; match: InboxSearchMatch }>;
  /** DB 후보가 받은 만큼 꽉 찼다 — 더 있을 수 있다(말을 더 넣어 좁히기). */
  truncated: boolean;
  /** 2글자 검색어라 메시지 내용은 최근 90일만 봤다(`bodySinceFor`). */
  bodyRecentOnly: boolean;
};

/**
 * 검색 — 그 조직의 대화 전체에서(목록 창 500 · 200 과 무관) 이름 · 예약번호 · 건물 · 방 · 전화 · 이메일 · 메시지 내용. 47 §5-10.
 * `query` 는 `normalizeSearchQuery` 를 거친 값. 결과는 이름이 맞은 대화 먼저, 그다음 나머지(각각 마지막 메시지 최신순) 50개,
 * 줄 모양은 목록과 같다(코드 가리기 포함). **상태 탭은 보지 않는다**(전체 상태에서 — 줄의 상태 표시로 구분), 건물 · 채널 필터는 건다.
 */
/**
 * 저장소 값의 앞부분 조각(「12」「123」…)으로 찾아 결과 유무로 값을 알아내지 못하게 — 우리 쪽 본문을 DB 에서 가린 뒤
 * 가린 본문에 검색어가 더 이상 없으면 그 본문 맞음만 뺀다. 이름 · 예약 번호 등 다른 맞음은 그대로 남는다.
 */
async function withoutStoredValueHits(db: Client, organizationId: string, rows: SearchRpcRow[], query: string): Promise<SearchRpcRow[]> {
  const host = rows.filter((row) => row.body_message_id && row.body !== null && row.body_direction === "host");
  if (host.length === 0) return rows;
  const masked = await maskStoredTexts(db, organizationId, host.map((row) => row.body!));
  const byRow = new Map(host.map((row, i) => [row, masked[i]]));
  const needle = query.toLowerCase();
  return rows.map((row) => {
    const text = byRow.get(row);
    if (text === undefined || text === row.body) return row;
    if (text.toLowerCase().includes(needle)) return { ...row, body: text };
    return { ...row, body_message_id: null, body_direction: null, body: null };
  });
}

async function withMaskedBodies(rows: readonly SearchRpcRow[], maskBodies: (bodies: readonly string[]) => Promise<readonly string[]>) {
  const bodies = rows.flatMap((row) => (row.body ? [row.body] : []));
  if (bodies.length === 0) return rows;
  const masked = await maskBodies(bodies);
  if (masked.length !== bodies.length) throw new Error("conversation search failed: mask length mismatch");
  let next = 0;
  return rows.map((row) => (row.body ? { ...row, body: masked[next++] } : row));
}

export async function searchInbox(
  db: Client,
  organizationId: string,
  query: string,
  // 상태 탭은 받지 않는다 — 검색은 늘 전체 상태(47 §5-10). 건물 · 채널만.
  filter: Pick<InboxFilter, "building" | "channel">,
  now: Date = new Date(),
  visibility: CodeVisibility = { canSeeCodes: true, canManageAuto: true },
  // 유라처럼 화면보다 더 가려야 하는 곳만 준다(51c Y5-4a) — **조각으로 자르기 전에** 글 전체를 가린다. 자른 뒤에 가리면 값이 조각 끝에서
  // 잘려 등록값과 맞지 않아 새어 나간다. 순서 · 개수를 지켜 돌려준다. 화면은 주지 않는다(지금 그대로).
  maskBodies?: (bodies: readonly string[]) => Promise<readonly string[]>,
): Promise<InboxSearchResult> {
  // 코드를 못 보는 사람 — 조직의 모든 건물 코드를 모아 우리 쪽 말에서 가린 뒤에 맞춘다(코드 숫자로 찾아 코드를 알아내지 못하게).
  // 건물 정보는 여기서 한 번만 읽어 검색 조건과 목록 한 줄 가리기에 같이 쓴다(2026-11-20 — 예전엔 두 번 읽었다).
  const buildings = visibility.canSeeCodes ? null : await loadBuildingMap(db, organizationId);
  // 저장소(Vault) 값 자체로 찾는 검색은 결과 없이 — 값은 서버로 가져오지 않고 DB 가 검색어를 가렸는지만 본다.
  if (!visibility.canSeeCodes && (await maskStoredTexts(db, organizationId, [query]))[0] !== query) {
    return { results: [], truncated: false, bodyRecentOnly: false };
  }
  // 못 보는 사람은 숫자 꼴을 모두 가린 글에서 맞춘다(null) — 방 번호는 저장소에 있어 목록으로 줄 수 없다(E0g, 51a §10-9a).
  const codes: string[] | null = visibility.canSeeCodes ? [] : null;
  const args = buildSearchArgs(query, { buildings: (await getOrgBuildingCatalog(organizationId)).all, canSeeCodes: visibility.canSeeCodes, codes, now });
  const bodyRecentOnly = args.p_body_since !== null;
  const { data, error } = await db.rpc("guest_conversation_search", {
    p_organization_id: organizationId,
    ...args,
    p_reference: args.p_reference ?? undefined,
    p_phone_pattern: args.p_phone_pattern ?? undefined,
    p_email: args.p_email ?? undefined,
    p_body_since: args.p_body_since ?? undefined,
    p_code_mask: args.p_code_mask ?? undefined,
    // 검색은 상태 탭과 무관 — 처리 끝 · 나중에 대화도 찾는다(2026-11-20). 건물 · 채널은 그대로.
    p_status: "all",
    p_building: filter.building ?? undefined,
    p_channel: filter.channel ?? "all",
    p_now: now.toISOString(),
    p_limit: SEARCH_FETCH_LIMIT,
  });
  if (error) throw new Error(`conversation search failed: ${error.code ?? "unknown"}`);
  const candidates = (data ?? []) as SearchRpcRow[];
  const stored = visibility.canSeeCodes ? candidates : await withoutStoredValueHits(db, organizationId, candidates, query);
  const matchable = maskBodies ? await withMaskedBodies(stored, maskBodies) : stored;
  const picked = pickSearchMatches(matchable, query, { canSeeCodes: visibility.canSeeCodes, codes });
  if (!visibility.canSeeCodes) {
    const withSnippet = picked.filter((item) => item.match.snippet);
    const masked = await maskStoredTexts(db, organizationId, withSnippet.map((item) => item.match.snippet!.text));
    withSnippet.forEach((item, i) => (item.match.snippet = { ...item.match.snippet!, text: masked[i] }));
  }
  const truncated = candidates.length >= SEARCH_FETCH_LIMIT || picked.length >= SEARCH_RESULT_LIMIT;
  if (picked.length === 0) return { results: [], truncated, bodyRecentOnly };

  // 줄 모양 · 마지막 한 줄 · 보내는 중인 답장 — 서로 기다릴 일이 없어 한꺼번에 읽는다(2026-11-20 — 예전엔 대화 읽기 뒤에 나머지).
  const ids = picked.map((item) => item.id);
  const [found, lastLines, outbox] = await Promise.all([
    db.from("guest_conversations").select(CONVERSATION_COLUMNS).eq("organization_id", organizationId).in("id", ids),
    loadLastLines(db, organizationId, ids),
    loadOpenOutbox(db, organizationId, ids),
  ]);
  if (found.error) throw new Error(`conversation read failed: ${found.error.message}`);
  const rows = (found.data ?? []) as ConversationDbRow[];
  if (!visibility.canSeeCodes) {
    maskHostLines(buildings, rows, lastLines);
    await maskStoredHostLines(db, organizationId, lastLines);
  }
  const byId = new Map(rows.map((row) => [row.id, row]));
  const results: InboxSearchResult["results"] = [];
  for (const item of picked) {
    const row = byId.get(item.id);
    if (!row) continue;
    results.push({
      row: toInboxRow(row, { lastLine: lastLines.get(row.id) ?? null, outboxStatuses: outbox.get(row.id) ?? [] }, now),
      match: item.match,
    });
  }
  return { results, truncated, bodyRecentOnly };
}

/** 메뉴 · 탭 숫자 — 답장 기다림(끝난 「나중에」 포함). 실패하면 0. */
export async function countAwaitingConversations(db: Client, organizationId: string, now: Date = new Date()): Promise<number> {
  return (await countAwaitingOrNull(db, organizationId, now)) ?? 0;
}

/**
 * 메뉴 숫자와 같은 세기 — 못 세면 null(2026-11-20). 손님 메시지 읽기 액션이 같이 돌려주는 `navAwaitingCount` 가 이것이다:
 * 화면이 이 값으로 메뉴 숫자를 덮으므로 0 으로 바꿔 덮지 않게 실패는 null 로 둔다(47 §5-9).
 */
export async function countAwaitingOrNull(db: Client, organizationId: string, now: Date = new Date()): Promise<number | null> {
  try {
    const { count, error } = await db
      .from("guest_conversations")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .or(`status.eq.awaiting,and(status.eq.snoozed,snooze_until.lte.${now.toISOString()})`);
    return error || typeof count !== "number" ? null : count;
  } catch {
    return null;
  }
}

export async function loadConversationRow(db: Client, organizationId: string, conversationId: string): Promise<ConversationDbRow | null> {
  const { data, error } = await db
    .from("guest_conversations")
    .select(CONVERSATION_COLUMNS)
    .eq("organization_id", organizationId)
    .eq("id", conversationId)
    .maybeSingle();
  if (error) throw new Error(`conversation read failed: ${error.message}`);
  return (data as ConversationDbRow | null) ?? null;
}

type MessageDbRow = {
  id: string;
  direction: GuestMessageDirection;
  body: string;
  body_translated: string | null;
  translated_lang: string | null;
  body_lang: string | null;
  sent_at: string;
  author_user_id: string | null;
  attachments: unknown;
  outbox_id: string | null;
};

function readString(record: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return null;
}

/** 작성자 이름 — **이 조직 구성원만**(다른 조직 사람 이름이 새지 않게). 탈퇴한 사람은 이름 없이. */
async function loadMemberNames(db: Client, organizationId: string, userIds: readonly string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (userIds.length === 0) return names;
  // 구성원 확인과 이름 읽기를 **함께**(2026-11-19 성능 — 차례로 두 번 기다리지 않는다). 이름은 이 조직 구성원인 것만 남긴다.
  const [members, profiles] = await Promise.all([
    db.from("memberships").select("user_id").eq("organization_id", organizationId).in("user_id", [...userIds]),
    db.from("profiles").select("id, name").in("id", [...userIds]),
  ]);
  if (members.error) return names;
  const memberIds = new Set(((members.data ?? []) as Array<{ user_id: string }>).map((row) => row.user_id));
  for (const row of (profiles.data ?? []) as Array<{ id: string; name: string }>) if (memberIds.has(row.id)) names.set(row.id, row.name);
  return names;
}

/** 손님 말 번역(보는 사람 언어) — 표가 아직 없으면(202611130001 전) 빈 맵. */
async function loadTranslations(
  db: Client,
  organizationId: string,
  messageIds: readonly string[],
  lang: "ko" | "ja" | "en",
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  // 묶음(100개씩)은 **동시에** 읽고, 결과는 예전 차례대로 — 실패한 묶음부터는 버린다(예전에도 거기서 멈췄다).
  const parts = await Promise.all(
    chunks(messageIds, IN_CHUNK).map((part) =>
      db.from("guest_message_translations").select("message_id, body").eq("organization_id", organizationId).eq("lang", lang).in("message_id", part),
    ),
  );
  for (const { data, error } of parts) {
    if (error) return out;
    for (const row of (data ?? []) as Array<{ message_id: string; body: string }>) out.set(row.message_id, row.body);
  }
  return out;
}

/**
 * 대화 하나에 읽는 예약 원본 키 — 인원(`getReservationGuests`) · 채널 예약 번호 · 손님 이메일(아래 `readString`).
 * 원본을 통째로 받지 않고 JSON 경로로 이 키만 받는다(2026-11-19 성능). **읽는 키가 늘면 여기에도 넣는다** — 빠진 키는 조용히 「값 없음」.
 */
// 나라 판정 키(채널 · 나라 · 언어 · 전화)는 손님 현지 시각에만 쓰고 화면으로는 나라 코드만 나간다.
const THREAD_PAYLOAD_KEYS: readonly string[] = [
  ...GUEST_PAYLOAD_KEYS,
  "apiReference",
  "api_reference",
  "email",
  "guestEmail",
  ...GUEST_COUNTRY_PAYLOAD_KEYS,
];
const THREAD_RESERVATION_SELECT = slimPayloadSelect(THREAD_PAYLOAD_KEYS);

/** 발송 줄 — 최근 것부터 이만큼(보이는 메시지 수와 같다). 꽉 차면 화면이 쓰는 줄(열린 줄 · 보이는 메시지의 줄)을 더 읽는다. */
const THREAD_OUTBOX_LIMIT = THREAD_MESSAGE_LIMIT;
const THREAD_OUTBOX_COLUMNS = "id, kind, status, error_code, next_try_at, reply_group_id";
/** 목록 경고(`strongestOutboxAlert`)가 보는 상태 — 이 줄들은 몇 개든 다 읽는다. */
const ALERT_OUTBOX_STATUSES: OutboxDisplayStatus[] = ["queued", "sending", "failed", "uncertain"];

type ThreadOutboxRow = {
  id: string;
  kind: "reply" | "auto" | "ai";
  status: OutboxDisplayStatus;
  error_code: string | null;
  next_try_at: string | null;
  reply_group_id?: string | null;
};

/** 먼저 출발시킨 읽기가 기다리기 전에 실패해도 「처리 안 된 실패」로 새지 않게 — 결과 · 실패는 돌려준 약속으로 그대로 받는다. */
function quiet<T>(promise: PromiseLike<T>): Promise<T> {
  const started = Promise.resolve(promise);
  started.catch(() => {});
  return started;
}

/**
 * 발송 줄 채우기 — 상한보다 적게 왔으면 그 대화의 줄 전부라 그대로. 꽉 찼으면 잘린 쪽에서 화면이 쓰는 줄만 더 읽는다:
 * 경고 상태 줄 전부 + 보이는 메시지가 가리키는 줄. 읽기 실패는 예전처럼 던진다.
 */
async function completeThreadOutbox(
  db: Client,
  organizationId: string,
  conversationId: string,
  rows: ThreadOutboxRow[],
  messageRows: readonly MessageDbRow[],
): Promise<ThreadOutboxRow[]> {
  if (rows.length < THREAD_OUTBOX_LIMIT) return rows;
  const have = new Set(rows.map((row) => row.id));
  const missing = [...new Set(messageRows.map((row) => row.outbox_id).filter((id): id is string => !!id && !have.has(id)))];
  const base = () =>
    db.from("guest_message_outbox").select(THREAD_OUTBOX_COLUMNS).eq("organization_id", organizationId).eq("conversation_id", conversationId);
  const results = await Promise.all([
    base().in("status", ALERT_OUTBOX_STATUSES),
    ...chunks(missing, IN_CHUNK).map((part) => base().in("id", part)),
  ]);
  const out = [...rows];
  for (const { data, error } of results) {
    if (error) throw new Error(`outbox read failed: ${error.message}`);
    for (const row of (data ?? []) as ThreadOutboxRow[]) {
      if (have.has(row.id)) continue;
      have.add(row.id);
      out.push(row);
    }
  }
  return out;
}

/**
 * 대화 하나 열기 — 직원이 대화를 바꿀 때마다 부른다(2026-11-19 성능: 차례로 기다리는 단계 7 → 3).
 * 1단계: 대화 줄 · 메시지 · 발송 줄 · 업무 링크(대화 id 만 있으면 된다 — 대화가 없으면 버린다).
 * 2단계: 예약(원본은 쓰는 키만) · 자동 안내 / 작성자 이름 · 번역 · 사진 서명 · 건물 코드 / 링크의 업무 줄.
 * 3단계: 자동 안내의 규칙 이름 · 해결 초안 문구. 던지는 것(대화 · 메시지 · 발송 줄 읽기 실패)과 비워 두는 것은 예전 그대로.
 */
export async function loadInboxThread(
  db: Client,
  organizationId: string,
  conversationId: string,
  options: {
    now?: Date;
    sendEnabled: boolean;
    locale?: "ko" | "ja" | "en";
    visibility?: CodeVisibility;
    /** 할 일 제목을 보일지(참여자만) 가리는 데 쓴다. */
    viewerUserId?: string | null;
  },
): Promise<InboxThread | null> {
  const visibility = options.visibility ?? { canSeeCodes: true, canManageAuto: true };
  const now = options.now ?? new Date();

  const conversationP = quiet(loadConversationRow(db, organizationId, conversationId));
  const messagesP = quiet(
    db
      .from("guest_messages")
      .select("id, direction, body, body_translated, translated_lang, body_lang, sent_at, author_user_id, attachments, outbox_id")
      .eq("organization_id", organizationId)
      .eq("conversation_id", conversationId)
      .order("sent_at", { ascending: false })
      .limit(THREAD_MESSAGE_LIMIT),
  );
  const outboxP = quiet(
    db
      .from("guest_message_outbox")
      .select(THREAD_OUTBOX_COLUMNS)
      .eq("organization_id", organizationId)
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .limit(THREAD_OUTBOX_LIMIT),
  );
  const linksP = loadThreadLinks(db, organizationId, conversationId, options.viewerUserId ?? null).catch(() => [] as ThreadLinkView[]);

  // 대화 줄 실패가 먼저 던진다(메시지 읽기 실패보다 앞 — 예전 차례).
  const conversation = await conversationP;
  if (!conversation) return null;

  const reservationP = quiet<{ data: unknown }>(
    conversation.reservation_id
      ? db
          .from("reservations")
          .select(THREAD_RESERVATION_SELECT)
          .eq("organization_id", organizationId)
          .eq("id", conversation.reservation_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  );
  const autoRunsP = quiet(loadBookingAutoRuns(db, organizationId, conversation.provider_booking_id));

  const [messagesRes, outboxRes] = await Promise.all([messagesP, outboxP]);
  if (messagesRes.error) throw new Error(`messages read failed: ${messagesRes.error.message}`);
  if (outboxRes.error) throw new Error(`outbox read failed: ${outboxRes.error.message}`);

  const messageRows = ((messagesRes.data ?? []) as MessageDbRow[]).reverse();
  const authorIds = [...new Set(messageRows.map((row) => row.author_user_id).filter((id): id is string => !!id))];
  const guestIds = messageRows.filter((row) => row.direction === "guest").map((row) => row.id);
  const authorsP = quiet(loadMemberNames(db, organizationId, authorIds));
  const translationsP = quiet(
    options.locale ? loadTranslations(db, organizationId, guestIds, options.locale) : Promise.resolve(new Map<string, string>()),
  );
  // 사진 사본(47 §5-8) — 대화 하나 = 서명 한 번(service_role 저장소). 실패 · 사본 없음이면 Airbnb `?im_w=` 주소로 보인다.
  const signedMediaP = quiet(signGuestMessageMedia(db, organizationId, messageRows));
  // 「해결됐어요」 초안 — 링크와 메시지(방향 · 시각)만 있으면 고를 수 있다.
  const draftInput = messageRows.map((row) => ({ direction: row.direction, sentAt: row.sent_at }));
  const resolvedDraftP = quiet(linksP.then((links) => resolvedDraftFor(db, organizationId, conversation, links, draftInput)));

  const outboxRows = await completeThreadOutbox(db, organizationId, conversationId, (outboxRes.data ?? []) as ThreadOutboxRow[], messageRows);
  const outboxById = new Map(outboxRows.map((row) => [row.id, row]));

  // 우리 쪽 글(자동 안내 · 직원 답장 · AI 초안)의 출입 코드 — 볼 권한이 없으면 메시지함과 같은 기준으로 가린다(2026-12-15 결정 ③):
  // 저장소(Vault) 값은 DB 안에서 먼저, 그다음 옛 건물 정보 칸 코드. 어느 쪽이든 못 읽으면 숫자 묶음을 모두 가린다.
  const hostRows = visibility.canSeeCodes ? [] : messageRows.filter((row) => row.direction === "host");
  const maskP: Promise<((text: string) => string) | null> =
    hostRows.length > 0
      ? loadBuildingMap(db, organizationId).then((buildings) => (text: string) => maskHostText(buildings, conversation.property_name, text))
      : Promise.resolve(null);
  const storedTexts = hostRows.flatMap((row) => [row.body, row.body_translated].filter((text): text is string => !!text));
  const storedP: Promise<Map<string, string>> =
    storedTexts.length > 0
      ? maskStoredTexts(db, organizationId, storedTexts).then((masked) => new Map(storedTexts.map((text, i) => [text, masked[i]])))
      : Promise.resolve(new Map());

  const [authors, translations, signedMedia, mask, storedMasked, reservationRes, autoRuns, links, resolvedDraft] = await Promise.all([
    authorsP,
    translationsP,
    signedMediaP,
    maskP,
    storedP,
    reservationP,
    autoRunsP,
    linksP,
    resolvedDraftP,
  ]);

  const messages: InboxMessage[] = messageRows.map((row) => {
    const outbox = row.outbox_id ? outboxById.get(row.outbox_id) : undefined;
    const isAuto = outbox?.kind === "auto";
    const hide = (text: string | null) => (text && row.direction === "host" && mask ? mask(storedMasked.get(text) ?? text) : text);
    return {
      id: row.id,
      direction: row.direction,
      body: hide(row.body) as string,
      // 손님 말은 보는 사람 언어의 번역(언어별 캐시)을 먼저 — 없으면 옛 칸. 답장은 직원이 쓴 원문(옛 칸 그대로).
      bodyTranslated: hide((row.direction === "guest" ? translations.get(row.id) : undefined) ?? row.body_translated),
      translatedLang: row.direction === "guest" && translations.has(row.id) ? (options.locale ?? null) : row.translated_lang,
      bodyLang: row.direction === "host" ? (row.body_lang ?? null) : null,
      sentAt: row.sent_at,
      authorName: row.author_user_id ? (authors.get(row.author_user_id) ?? null) : null,
      attachmentCount: providerAttachmentCount(row.attachments),
      images: [
        ...imageViewsFor(row.body, signedMedia.get(row.id) ?? null),
        ...outgoingImageViewsFor(row.attachments, signedMedia.get(row.id) ?? null),
      ],
      outbox: outbox
        ? {
            id: outbox.id,
            kind: outbox.kind === "auto" || outbox.kind === "ai" ? outbox.kind : "reply",
            status: outbox.status,
            errorCode: outbox.error_code,
            nextTryAt: outbox.next_try_at,
            retryable: isRetryableOutbox(outbox.status, outbox.error_code),
            locked: isAuto && !visibility.canManageAuto,
            replyGroupId: outbox.reply_group_id ?? null,
          }
        : null,
    };
  });

  const lastLine = [...messages].reverse().find((m) => m.direction === "guest" || m.direction === "host");
  const row = toInboxRow(
    conversation,
    {
      lastLine: lastLine ? { direction: lastLine.direction, body: lastLine.body } : null,
      outboxStatuses: [...outboxById.values()].map((o) => o.status),
    },
    now,
  );

  // 예약 읽기 실패 · 예약 없음 → 빈 원본(인원 · 예약 번호 없이 열린다 — 예전 그대로).
  const reservation = (reservationRes.data ?? null) as Record<string, unknown> | null;
  const payload = reservation ? slimPayloadOf(reservation, THREAD_PAYLOAD_KEYS) : {};
  const guests = getReservationGuests(payload);

  return {
    conversation: row,
    messages,
    reservation: {
      reservationId: conversation.reservation_id,
      propertyName: conversation.property_name,
      roomLabel: conversation.room_label,
      checkInDate: conversation.check_in_date,
      checkOutDate: conversation.check_out_date,
      nights: nightsBetween(conversation.check_in_date, conversation.check_out_date),
      adults: guests.adults,
      children: guests.children,
      totalGuests: guests.total,
      bookingStatus: conversation.booking_status,
      channel: row.channel,
      guestLanguage: row.guestLanguage,
      bookingNumber: conversation.provider_booking_id,
      channelReference: readString(payload, ["apiReference", "api_reference"]),
      // 손님 이메일은 답장할 길이 없을 때(직접 예약)만 보인다 — 개인정보를 필요한 자리에만.
      guestEmail: row.replyBlock === "direct_booking" ? readString(payload, ["email", "guestEmail"]) : null,
      guestCountry: guestCountryOfPayload(payload),
    },
    sendEnabled: options.sendEnabled,
    autoRuns,
    links,
    resolvedDraft,
  };
}

/** 끝난 업무가 있고 그 뒤 답장이 없을 때만 초안을 만든다(실패하면 초안 없이 — 대화는 그대로 열린다). */
async function resolvedDraftFor(
  db: Client,
  organizationId: string,
  conversation: ConversationDbRow,
  links: ThreadLinkView[],
  messages: ReadonlyArray<{ direction: string; sentAt: string }>,
): Promise<ResolvedDraft | null> {
  const link = pickResolvedLink(links, messages);
  if (!link) return null;
  try {
    return await buildResolvedDraft(db, organizationId, conversation, link);
  } catch {
    return null;
  }
}
