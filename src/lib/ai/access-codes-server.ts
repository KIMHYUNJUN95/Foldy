/**
 * 방별 손님용 비밀번호 저장소(결정 11 — Supabase Vault + `access_codes`) 서버 도우미. docs/product/51a §10-9 · 54 §5-1 · §5-2.
 *
 * - 값은 Vault 에만. 표(`access_codes`)에는 참조 · 끝 2자리 · 확인 필요 표시만. 표 · 함수 모두 service_role 만(화면 JWT 불가).
 * - 값을 읽는 길은 `reveal_access_codes` 하나 — 부를 때마다 `access_code_reveals` 에 기록(누가 · 방 · 종류 · 이유). 결과를 로그에 싣지 않는다.
 * - 글 가리기는 `mask_access_codes` — 값을 돌려받지 않고 자리 표시로 바꾼 글만 받는다(기록 없음).
 * - 모든 쿼리에 organization_id 조건(service_role 은 RLS 를 건너뛴다).
 */

import "server-only";

import type { AccessCodeKind, AccessCodeStatus } from "@/lib/ai/kb-types";
import { roomBuildingOf } from "@/lib/ai/rooms-server";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import { pickSingleRoomAccess } from "@/lib/guest-messages/access-codes";
import type { getSupabaseServiceClient } from "@/lib/supabase/service";

type Service = ReturnType<typeof getSupabaseServiceClient>;

export const ACCESS_CODE_KINDS: readonly AccessCodeKind[] = ["entry", "wifi_name", "wifi_password"];
export const ACCESS_CODE_VALUE_MAX = 200;

const COLUMNS = "id, building_id, room_id, kind, last2, needs_review, source_label, updated_at";

export type AccessCodeRow = {
  id: string;
  building_id: string;
  room_id: string | null;
  kind: AccessCodeKind;
  last2: string | null;
  needs_review: boolean;
  source_label: string | null;
  updated_at: string;
};

export function isAccessCodeKind(value: unknown): value is AccessCodeKind {
  return typeof value === "string" && (ACCESS_CODE_KINDS as readonly string[]).includes(value);
}

export function toAccessCodeStatus(row: AccessCodeRow, supportView: boolean): AccessCodeStatus {
  return {
    id: row.id,
    buildingId: row.building_id,
    roomId: row.room_id,
    kind: row.kind,
    last2: supportView ? null : row.last2,
    needsReview: row.needs_review,
    sourceLabel: row.source_label,
    updatedAt: row.updated_at,
  };
}

export async function loadAccessCodeRows(
  service: Service,
  organizationId: string,
  filter: { ids?: readonly string[]; buildingId?: string } = {},
): Promise<AccessCodeRow[]> {
  return readPages<AccessCodeRow>("access codes", (from, to) => {
    let query = service.from("access_codes").select(COLUMNS).eq("organization_id", organizationId).eq("audience", "guest");
    if (filter.ids) query = query.in("id", [...filter.ids]);
    if (filter.buildingId) query = query.eq("building_id", filter.buildingId);
    return query.order("building_id").order("kind").order("id").range(from, to);
  });
}

const PAGE = 1000;

/** PostgREST 1,000행 상한을 넘겨 끝까지 — `page` 는 정렬이 고정된 쿼리에 `.range()` 를 붙여 돌려준다. */
async function readPages<T>(what: string, page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { code?: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(`${what} read failed: ${error.code ?? "unknown"}`);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

export type WriteAccessCodeOutcome = { ok: true; id: string } | { ok: false; error: "forbidden" | "invalid" | "failed" };

/** 쓰기/바꾸기 — DB 함수가 조직 · 건물 · 방 · 권한(view + manage 또는 property_info.edit)을 다시 본다. */
export async function writeAccessCode(
  service: Service,
  organizationId: string,
  input: { buildingId: string; roomId: string | null; kind: AccessCodeKind; value: string },
  actorId: string,
): Promise<WriteAccessCodeOutcome> {
  const { data, error } = await service.rpc("write_access_code", {
    p_organization_id: organizationId,
    p_building_id: input.buildingId,
    p_room_id: input.roomId,
    p_kind: input.kind,
    p_secret: input.value,
    p_actor: actorId,
  });
  if (error) {
    if (error.code === "42501") return { ok: false, error: "forbidden" };
    if (error.code === "22023") return { ok: false, error: "invalid" };
    console.error("[access-codes] write failed", { code: error.code ?? "unknown" });
    return { ok: false, error: "failed" };
  }
  return typeof data === "string" ? { ok: true, id: data } : { ok: false, error: "failed" };
}

/**
 * 값 꺼내기(기록 남김). `staff_view` = 사람이 「보기」(DB 가 view + manage 또는 property_info.edit 를 다시 본다), `ai_fill` = 서버가 손님 답장을 채우거나 가리기 목록을 만들 때.
 * 다른 회사 id 는 빈 결과. 실패하면 던진다 — 기록 없이 값이 나가는 길은 없다.
 */
export async function revealAccessCodes(
  service: Service,
  organizationId: string,
  ids: readonly string[],
  use: { reason: "staff_view" | "ai_fill"; actorId: string | null; conversationId?: string | null },
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const { data, error } = await service.rpc("reveal_access_codes", {
    p_organization_id: organizationId,
    p_code_ids: [...ids],
    p_reason: use.reason,
    p_actor: use.actorId,
    p_conversation_id: use.conversationId ?? null,
  });
  if (error) {
    const reason = error.code === "42501" ? "forbidden" : "failed";
    throw new AccessCodeRevealError(reason);
  }
  const out = new Map<string, string>();
  for (const row of Array.isArray(data) ? (data as Array<{ code_id?: unknown; secret?: unknown }>) : []) {
    if (typeof row.code_id === "string" && typeof row.secret === "string") out.set(row.code_id, row.secret);
  }
  return out;
}

export class AccessCodeRevealError extends Error {
  constructor(readonly reason: "forbidden" | "failed") {
    super(`access code reveal ${reason}`);
  }
}

/** 글 안의 저장된 값 → `{entry_code_room}` · `{wifi}`. 모양이 틀린 답이면 던진다(가리지 못한 글을 저장하지 않게). */
/** `mask_access_codes` 한 번에 받는 글 수 — SQL 함수의 `cardinality(p_texts) > 500` 막기와 같은 값(202701010102). */
export const MASK_ACCESS_CODES_BATCH = 500;

/** 같은 글은 한 번만, 500개씩 나눠 동시에 부르고 원래 순서로 되돌린다. 한 조각이라도 실패하면 던진다(부르는 쪽이 전체를 더 가림). */
export async function maskStoredAccessCodes(service: Service, organizationId: string, texts: readonly string[]): Promise<string[]> {
  if (texts.length === 0) return [];
  const unique = [...new Set(texts)];
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += MASK_ACCESS_CODES_BATCH) batches.push(unique.slice(i, i + MASK_ACCESS_CODES_BATCH));
  const results = await Promise.all(
    batches.map(async (batch) => {
      const { data, error } = await service.rpc("mask_access_codes", { p_organization_id: organizationId, p_texts: batch });
      if (error) throw new Error(`access code mask failed: ${error.code ?? "unknown"}`);
      if (!Array.isArray(data) || data.length !== batch.length) throw new Error("access code mask failed: shape");
      return data.map((value, i) => (typeof value === "string" ? value : batch[i]));
    }),
  );
  const masked = new Map(unique.map((text, i) => [text, results[Math.floor(i / MASK_ACCESS_CODES_BATCH)][i % MASK_ACCESS_CODES_BATCH]]));
  return texts.map((text) => masked.get(text)!);
}

export type GuestAccessValues = {
  /** 이 방 손님용 출입 번호 → 없으면 건물 공용 번호(건물에 방 번호 줄이 있으면 빼고) → 없으면 null. `includeEntry` 가 거짓이면 늘 null. */
  entryCode: string | null;
  wifiName: string | null;
  wifiPassword: string | null;
  /** 이 건물에 방별 손님용 출입 번호 줄이 하나라도 있는지 — 있으면 공용 번호로 대신 채우지 않는다(다른 방 번호 위험, 51a §10-9). */
  buildingHasRoomEntries: boolean;
};

const EMPTY_VALUES: GuestAccessValues = { entryCode: null, wifiName: null, wifiPassword: null, buildingHasRoomEntries: false };

const isRoomEntry = (row: Pick<AccessCodeRow, "kind" | "room_id" | "needs_review">) => row.kind === "entry" && (row.room_id !== null || row.needs_review);

/**
 * 채울 저장소 줄 — 그 방 줄 › 건물 공용 줄(확인 필요 줄은 안 씀). 단 **출입 번호**는 그 방 줄이 없고 그 건물에 방 번호 줄(방 줄 · 확인 필요 줄)이
 * 하나라도 있으면 공용 번호로 대신 채우지 않는다 — 방마다 번호가 다른 건물이라 공용 번호가 그 방 번호가 아닐 수 있다(비워 두면 답장은 자리 표시,
 * 자동 안내는 보내지 않음). 옛 공용 칸(`ai-assist-server` storedOrSharedEntryCode)과 같은 규칙. 답장 채우기 · 자동 안내 공통.
 */
function fillRowFor<R extends Pick<AccessCodeRow, "kind" | "room_id" | "needs_review">>(rows: readonly R[], roomId: string | null, kind: AccessCodeKind): R | null {
  const own = roomId ? rows.find((row) => row.kind === kind && row.room_id === roomId) : undefined;
  if (own) return own;
  if (kind === "entry" && rows.some(isRoomEntry)) return null;
  return rows.find((row) => row.kind === kind && row.room_id === null && !row.needs_review) ?? null;
}

/**
 * 손님 답장 자리 표시 채우기용 — 대화의 방(room_id)이 있으면 그 방 값 먼저, 없으면 건물 공용 값(`fillRowFor` — 출입 번호는
 * 그 건물에 방 번호 줄이 있으면 공용으로 채우지 않는다). 확인 필요 줄은 채우기에 안 쓴다.
 * 실제로 채울 줄만 꺼낸다(`ai_fill` 기록도 그 줄만) — 출입 번호는 `includeEntry`(코드 볼 권한)일 때만.
 * 다른 값 가리기는 `maskStoredAccessCodes`(DB 안)로. `actorId` 는 부르는 쪽이 확인한 지금 사용자여야 한다.
 */
export async function loadGuestAccessValues(
  service: Service,
  organizationId: string,
  target: { roomId: string | null; buildingId: string | null; roomLabel?: string | null },
  use: { actorId: string | null; conversationId: string | null; includeEntry: boolean },
): Promise<GuestAccessValues> {
  let buildingId = target.buildingId;
  if (target.roomId) buildingId = (await roomBuildingOf(service, organizationId, target.roomId))?.buildingId ?? buildingId;
  if (!buildingId) return EMPTY_VALUES;
  const rows = await loadAccessCodeRows(service, organizationId, { buildingId });
  // 방 연결이 없는 대화는 방 이름으로(자동 안내와 같은 규칙 — 후보가 하나일 때만, 51a §10-9).
  let roomId = target.roomId;
  if (!roomId && target.roomLabel?.trim() && rows.some(isRoomEntry)) {
    const buildingRooms = (await loadOrgRooms(service, organizationId)).filter((room) => room.buildingId === buildingId);
    roomId = autoRoomForLabel(buildingRooms, target.roomLabel)?.id ?? null;
  }
  const fillRow = (kind: AccessCodeKind): AccessCodeRow | null => fillRowFor(rows, roomId, kind);
  const picked = {
    entry: use.includeEntry ? fillRow("entry") : null,
    wifi_name: fillRow("wifi_name"),
    wifi_password: fillRow("wifi_password"),
  };
  const buildingHasRoomEntries = rows.some(isRoomEntry);
  const ids = Object.values(picked).flatMap((row) => (row ? [row.id] : []));
  if (ids.length === 0) return { ...EMPTY_VALUES, buildingHasRoomEntries };
  const values = await revealAccessCodes(service, organizationId, ids, {
    reason: "ai_fill",
    actorId: use.actorId,
    conversationId: use.conversationId,
  });
  const valueOf = (row: AccessCodeRow | null): string | null => {
    const value = row ? values.get(row.id)?.trim() : null;
    return value ? value : null;
  };
  return {
    entryCode: valueOf(picked.entry),
    wifiName: valueOf(picked.wifi_name),
    wifiPassword: valueOf(picked.wifi_password),
    buildingHasRoomEntries,
  };
}

// ── 직원 화면(E0g, 51a §10-9) — 옛 room_access 칸 대신 저장소에서. 화면 한 번에 한 번 꺼내고(200개씩), DB 가 권한을 다시 본다. ──

export type StaffRevealReason = "staff_duty" | "staff_calendar" | "staff_conversation";

const REVEAL_BATCH = 200;

/** 직원 화면용 꺼내기 — 200개씩 나눠 부른다(DB 함수 한도). 하나라도 실패하면 던진다. */
export async function revealStaffCodes(
  service: Service,
  organizationId: string,
  ids: readonly string[],
  use: { reason: StaffRevealReason; actorId: string; conversationId?: string | null; buildingId?: string | null },
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < ids.length; i += REVEAL_BATCH) {
    const { data, error } = await service.rpc("reveal_access_codes", {
      p_organization_id: organizationId,
      p_code_ids: ids.slice(i, i + REVEAL_BATCH),
      p_reason: use.reason,
      p_actor: use.actorId,
      p_conversation_id: use.conversationId ?? null,
      // 대화의 건물은 서버가 회사 카탈로그(`lookup` — 별칭 포함)로 찾은 것 — DB 는 회사 · 대화 방 연결과 맞는지 다시 본다.
      ...(use.buildingId ? { p_building_id: use.buildingId } : {}),
    });
    if (error) throw new AccessCodeRevealError(error.code === "42501" ? "forbidden" : "failed");
    for (const row of Array.isArray(data) ? (data as Array<{ code_id?: unknown; secret?: unknown }>) : []) {
      if (typeof row.code_id === "string" && typeof row.secret === "string" && row.secret.trim()) out.set(row.code_id, row.secret);
    }
  }
  return out;
}

type RoomRef = { id: string; buildingId: string; name: string; roomLabel: string };

// 공백 = 반각 공백 · 탭 · 줄바꿈 · NBSP(U+00A0) · 전각 공백(U+3000) — 묶음은 공백 하나로, 앞뒤는 지운다. DB `access_code_label_key` 와 같은 규칙.
const cleanLabel = (value: string) => value.replace(/[ \t\n\r\f\v\u00a0\u3000]+/g, " ").replace(/^ | $/g, "");
const norm = (value: string) => cleanLabel(value).toLowerCase();
const lastToken = (value: string) => cleanLabel(value).replace(/^.* /, "");

/** 방 이름 맞추기 — DB `reveal_access_codes` · E0g 옮기기와 같은 규칙: name · room_label · room_label 마지막 토막 중 하나와 같다(대소문자 · 공백 꼴 무시). */
export function roomMatchesLabel(room: { name: string; roomLabel: string }, label: string): boolean {
  const key = norm(label);
  if (!key) return false;
  return [norm(room.name), norm(room.roomLabel), norm(lastToken(room.roomLabel))].includes(key);
}

/** 그 건물에서 이 이름에 맞는 방이 **정확히 하나**일 때만 그 방. */
export function uniqueRoomForLabel<T extends { name: string; roomLabel: string }>(rooms: readonly T[], label: string): T | null {
  const hits = rooms.filter((room) => roomMatchesLabel(room, label));
  return hits.length === 1 ? hits[0] : null;
}

/** 직원에게 보일 방 이름 — room_label 마지막 토막(독채면 건물 이름), 없으면 name. */
export function staffRoomLabel(room: { name: string; roomLabel: string }): string {
  return lastToken(room.roomLabel) || cleanLabel(room.name);
}

async function loadOrgRooms(service: Service, organizationId: string): Promise<RoomRef[]> {
  const [properties, rooms] = await Promise.all([
    readPages<{ id: string; building_id: string | null }>("properties", (from, to) =>
      service.from("properties").select("id, building_id").eq("organization_id", organizationId).order("id").range(from, to),
    ),
    readPages<{ id: string; property_id: string; name: string | null; room_label: string | null }>("rooms", (from, to) =>
      service.from("rooms").select("id, property_id, name, room_label").eq("organization_id", organizationId).order("id").range(from, to),
    ),
  ]);
  const buildingOf = new Map(properties.map((row) => [row.id, row.building_id]));
  return rooms.flatMap((row) => {
    const buildingId = buildingOf.get(row.property_id);
    return buildingId ? [{ id: row.id, buildingId, name: row.name ?? "", roomLabel: row.room_label ?? "" }] : [];
  });
}

async function loadEntryRows(service: Service, organizationId: string, buildingId?: string): Promise<AccessCodeRow[]> {
  return (await loadAccessCodeRows(service, organizationId, buildingId ? { buildingId } : {})).filter(
    (row) => row.kind === "entry" && (row.room_id !== null || row.needs_review),
  );
}

/** 이 방 이름(오늘 청소 배정 · 대화 방)에 맞는 출입 번호 줄 — 방 하나에만 맞으면 그 방 줄, 아니면 같은 이름의 확인 필요 줄. */
function entryRowForLabel(rows: readonly AccessCodeRow[], buildingRooms: readonly RoomRef[], label: string): AccessCodeRow | null {
  const room = uniqueRoomForLabel(buildingRooms, label);
  const byRoom = room ? rows.find((row) => row.room_id === room.id) : undefined;
  return byRoom ?? rows.find((row) => row.needs_review && norm(row.source_label ?? "") === norm(label)) ?? null;
}

/**
 * 모바일 「오늘 청소」 — 오늘 나에게 배정된 방의 출입 번호(roomKey → 번호). 이유 `staff_duty`, 한 번에 꺼낸다.
 * `buildingIdOf` = 회사 건물 카탈로그(정식 이름 → id). DB 가 같은 배정을 다시 확인한다.
 */
export async function loadDutyRoomCodes(
  service: Service,
  organizationId: string,
  actorId: string,
  assignments: ReadonlyArray<{ roomKey: string; propertyName: string; roomLabel: string }>,
  buildingIdOf: (canonicalName: string) => string | null,
): Promise<Map<string, string>> {
  if (assignments.length === 0) return new Map();
  const [rooms, rows] = await Promise.all([loadOrgRooms(service, organizationId), loadEntryRows(service, organizationId)]);
  const picked = new Map<string, string>();
  for (const assignment of assignments) {
    const buildingId = buildingIdOf(assignment.propertyName);
    if (!buildingId) continue;
    const row = entryRowForLabel(
      rows.filter((item) => item.building_id === buildingId),
      rooms.filter((room) => room.buildingId === buildingId),
      assignment.roomLabel,
    );
    if (row) picked.set(assignment.roomKey, row.id);
  }
  const values = await revealStaffCodes(service, organizationId, [...new Set(picked.values())], { reason: "staff_duty", actorId });
  const out = new Map<string, string>();
  for (const [roomKey, id] of picked) {
    const value = values.get(id);
    if (value) out.set(roomKey, value);
  }
  return out;
}

const byLabel = new Intl.Collator("en", { numeric: true });

/**
 * 모바일 캘린더 방 번호 목록 — 건물 id → [{방 이름, 번호}]. 이유 `staff_calendar`, 한 번에 꺼낸다.
 * `buildingIds` = 화면이 그리는 건물(운영 중 건물 목록)만 — 보관 건물 줄은 꺼내지 않는다.
 */
export async function loadCalendarRoomCodes(
  service: Service,
  organizationId: string,
  actorId: string,
  buildingIds: ReadonlySet<string>,
): Promise<Map<string, Array<{ roomLabel: string; code: string }>>> {
  if (buildingIds.size === 0) return new Map();
  const [rooms, allRows] = await Promise.all([loadOrgRooms(service, organizationId), loadEntryRows(service, organizationId)]);
  const rows = allRows.filter((row) => buildingIds.has(row.building_id));
  const out = new Map<string, Array<{ roomLabel: string; code: string }>>();
  if (rows.length === 0) return out;
  const roomById = new Map(rooms.map((room) => [room.id, room]));
  const values = await revealStaffCodes(service, organizationId, rows.map((row) => row.id), { reason: "staff_calendar", actorId });
  for (const row of rows) {
    const code = values.get(row.id);
    const room = row.room_id ? roomById.get(row.room_id) : null;
    const roomLabel = room ? staffRoomLabel(room) : (row.source_label ?? "").trim();
    if (!code || !roomLabel) continue;
    const list = out.get(row.building_id) ?? [];
    list.push({ roomLabel, code });
    out.set(row.building_id, list);
  }
  for (const list of out.values()) list.sort((a, b) => byLabel.compare(a.roomLabel, b.roomLabel));
  return out;
}

/**
 * 예약 패널 「출입 번호」 · 답장 칸 직원용 번호 — 이 대화 방의 손님용 출입 번호. 이유 `staff_conversation`.
 * 방은 대화의 room_id(Beds24 방 연결), 없으면 대화 방 이름이 건물의 방 하나에만 맞을 때 그 방. 같은 이름의 확인 필요 줄도.
 */
export async function loadConversationRoomCodes(
  service: Service,
  organizationId: string,
  actorId: string,
  conversation: { id: string; roomLabel: string | null },
  buildingId: string | null,
): Promise<Array<{ roomLabel: string; code: string }>> {
  if (!buildingId) return [];
  const [room, rooms, rows] = await Promise.all([
    service.from("guest_conversations").select("room_id").eq("organization_id", organizationId).eq("id", conversation.id).maybeSingle(),
    loadOrgRooms(service, organizationId),
    loadEntryRows(service, organizationId, buildingId),
  ]);
  if (room.error) throw new Error(`conversation room read failed: ${room.error.code ?? "unknown"}`);
  const roomId = (room.data as { room_id?: string | null } | null)?.room_id ?? null;
  const buildingRooms = rooms.filter((item) => item.buildingId === buildingId);
  const label = (conversation.roomLabel ?? "").trim();
  const targetRoom = roomId ? buildingRooms.find((item) => item.id === roomId) ?? null : label ? uniqueRoomForLabel(buildingRooms, label) : null;
  const reviewKeys = label ? new Set([norm(label), norm(lastToken(label))]) : new Set<string>();
  const picked = rows.filter(
    (row) => (targetRoom && row.room_id === targetRoom.id) || (row.needs_review && reviewKeys.has(norm(row.source_label ?? ""))),
  );
  if (picked.length === 0) return [];
  const values = await revealStaffCodes(service, organizationId, picked.map((row) => row.id), {
    reason: "staff_conversation",
    actorId,
    conversationId: conversation.id,
    buildingId,
  });
  return picked.flatMap((row) => {
    const code = values.get(row.id);
    const roomLabel = row.room_id && targetRoom ? staffRoomLabel(targetRoom) : (row.source_label ?? "");
    return code ? [{ roomLabel, code }] : [];
  });
}

/** 대화 방 번호 — 건물 정식 이름으로 부른다. 실패하면 빈 목록 + 로그(공용 번호는 그대로 보인다, 51a §10-9). */
export async function conversationRoomCodes(
  service: Service,
  organizationId: string,
  actorId: string,
  conversation: { id: string; room_label: string | null },
  canonicalName: string,
): Promise<Array<{ roomLabel: string; code: string }>> {
  try {
    const buildingId = (await getOrgBuildingCatalog(organizationId)).byCanonical.get(canonicalName)?.id ?? null;
    return await loadConversationRoomCodes(service, organizationId, actorId, { id: conversation.id, roomLabel: conversation.room_label }, buildingId);
  } catch (error) {
    console.error("[access-codes] conversation room codes unavailable", error instanceof Error ? error.message : "unknown");
    return [];
  }
}

// ── 자동 안내(E0g, 51a §10-9) — 계획 때는 줄 참조만(값 없음), 큐 넣기 직전에 `ai_fill` 로 꺼낸다. ──

export type AutoCodeRefs = { entry: string | null; wifiName: string | null; wifiPassword: string | null };
export type AutoCodeRefResolver = (propertyName: string | null, roomLabel: string | null) => AutoCodeRefs;

const NO_REFS: AutoCodeRefs = { entry: null, wifiName: null, wifiPassword: null };
export const NO_AUTO_CODE_REFS: AutoCodeRefResolver = () => NO_REFS;

/**
 * 예약(건물 정식 이름 · 방 이름) → 채울 저장소 줄 — 답장 채우기와 같은 규칙(`fillRowFor`): 그 방 줄 › 건물 공용 줄, 출입 번호는
 * 그 방 줄이 없고 그 건물에 방 번호 줄이 있으면 없음(→ 자동 안내는 보내지 않음). 확인 필요 줄은 쓰지 않는다.
 */
export function autoCodeRefResolver(
  rows: readonly Pick<AccessCodeRow, "id" | "building_id" | "room_id" | "kind" | "needs_review">[],
  rooms: readonly RoomRef[],
  buildingIdOf: (propertyName: string) => string | null,
): AutoCodeRefResolver {
  return (propertyName, roomLabel) => {
    const buildingId = propertyName ? buildingIdOf(propertyName) : null;
    if (!buildingId) return NO_REFS;
    const buildingRows = rows.filter((row) => row.building_id === buildingId);
    if (buildingRows.length === 0) return NO_REFS;
    const room = roomLabel ? autoRoomForLabel(rooms.filter((item) => item.buildingId === buildingId), roomLabel) : null;
    const pick = (kind: AccessCodeKind): string | null => fillRowFor(buildingRows, room?.id ?? null, kind)?.id ?? null;
    return { entry: pick("entry"), wifiName: pick("wifi_name"), wifiPassword: pick("wifi_password") };
  };
}

/**
 * 예약 방 이름 → 방. 정확히 하나 맞으면 그 방, 정확히 맞는 방이 둘 이상이면 못 찾음, 하나도 없을 때만 예전 자동 안내 규칙(`pickSingleRoomAccess` — `201_2` · `K202` · `2f` 같은 표기)으로
 * 후보가 하나일 때만. 손님에게 나가는 값이라 둘 이상이면 못 찾음(보내지 않음).
 */
function autoRoomForLabel(buildingRooms: readonly RoomRef[], label: string): RoomRef | null {
  const exact = buildingRooms.filter((room) => roomMatchesLabel(room, label));
  if (exact.length > 0) return exact.length === 1 ? exact[0] : null;
  return pickSingleRoomAccess(label, buildingRooms.map((room) => ({ roomLabel: staffRoomLabel(room), room })))?.room ?? null;
}

/** 회사 저장소 줄 · 방 · 건물 카탈로그를 한 번 읽어 참조 찾기를 만든다(값은 꺼내지 않음 — 기록 없음). */
export async function loadAutoCodeRefResolver(service: Service, organizationId: string): Promise<AutoCodeRefResolver> {
  const [rows, rooms, catalog] = await Promise.all([
    loadAccessCodeRows(service, organizationId),
    loadOrgRooms(service, organizationId),
    getOrgBuildingCatalog(organizationId),
  ]);
  if (rows.length === 0) return NO_AUTO_CODE_REFS;
  return autoCodeRefResolver(rows, rooms, (name) => (catalog.byCanonical.get(name) ?? catalog.lookup(name))?.id ?? null);
}
