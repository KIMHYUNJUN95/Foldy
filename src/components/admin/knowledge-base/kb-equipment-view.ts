// 설비 체크표 화면의 순수 계산 — 필터 · 선택 · 낙관적 반영 · 되돌리기 · 검토 패널의 객실 고르기(docs/product/51a §10-18).
import type {
  EquipmentBuilding,
  EquipmentCell,
  EquipmentEvidence,
  EquipmentGroup,
  EquipmentKind,
  EquipmentRoom,
  EquipmentSetInput,
  EquipmentValue,
} from "@/lib/ai/equipment-types";
import { KB_APPROVE_MAX_ROOMS, type KbItemSummary } from "@/lib/ai/kb-types";
import type { KbEquipmentErrorKey } from "@/lib/kb-equipment-i18n";
import { isLive } from "./kb-view";

export type EqStatusFilter = "all" | "unknown" | "conflict";
/** 값을 가져온 곳 — 자료 셋 + 직원 입력. */
export type EqSource = EquipmentEvidence["source"];
export type EqSourceFilter = "all" | EqSource | "human";
export type EqFilter = { buildingId: string; status: EqStatusFilter; source: EqSourceFilter; query: string };
export const EQ_FILTER_ALL: EqFilter = { buildingId: "", status: "all", source: "all", query: "" };
export const EQ_SOURCES: readonly EqSource[] = ["beds24", "listing", "reference"];

/** 자동 채우기가 도는 동안 다시 읽는 간격. */
export const EQ_POLL_MS = 4000;
/** 주소 · 파일을 넣은 뒤 서버가 채우기를 시작할 때까지 더 읽어 보는 횟수. */
export const EQ_POLL_AFTER_ADD = 5;
/** 객실이 이보다 많으면 검토 패널의 객실 고르기에 검색을 보여 준다. */
export const EQ_PICK_SEARCH_FROM = 12;

const EMPTY_CELL: EquipmentCell = { value: null, origin: null, evidence: null, conflict: null, updatedAt: null };

/** 값이 없는 칸 = 미확인. */
export function eqCell(cells: Readonly<Record<string, EquipmentCell>>, kindKey: string): EquipmentCell {
  return cells[kindKey] ?? EMPTY_CELL;
}

/** 화면 선택 키 — 객실 키가 건물끼리 겹쳐도 섞이지 않게. */
export function eqRoomKey(buildingId: string, room: Pick<EquipmentRoom, "key">): string {
  return `${buildingId}/${room.key}`;
}

export function eqKindsOf(kinds: readonly EquipmentKind[]): { building: EquipmentKind[]; room: EquipmentKind[] } {
  return { building: kinds.filter((kind) => kind.level === "building"), room: kinds.filter((kind) => kind.level === "room") };
}

/** 화면 순서의 객실 항목 묶음 — 항목이 하나라도 있는 것만. */
const EQ_GROUPS: readonly EquipmentGroup[] = ["kitchen", "bath", "laundry", "room", "safety", "kids", "custom"];
export function eqGroups(kinds: readonly EquipmentKind[]): EquipmentGroup[] {
  return EQ_GROUPS.filter((group) => kinds.some((kind) => kind.level === "room" && kind.group === group));
}

/** 고른 묶음의 객실 항목 + 건물 항목(건물 줄에는 늘 보인다). 표 · 세기 · 상태 필터가 모두 이 목록만 본다. */
export function eqGroupKinds(kinds: readonly EquipmentKind[], group: EquipmentGroup | null): EquipmentKind[] {
  return kinds.filter((kind) => kind.level === "building" || kind.group === group);
}

/** 칸에 적을 가져온 곳 — 자동 입력한 값에만. 직원이 정한 값은 직원 값이라 자료를 적지 않는다. */
export function eqCellSources(cell: EquipmentCell): EqSource[] {
  if (cell.origin !== "ai" || !cell.evidence) return [];
  const has = new Set([cell.evidence, ...(cell.also ?? [])].map((entry) => entry.source));
  return EQ_SOURCES.filter((source) => has.has(source));
}

/** 이 칸에 대해 말한 자료 전부 — 값과 다르게 말하는 자료 · 자료끼리 달라 미확인인 칸도. 필터가 쓴다. */
function cellSaidBy(cell: EquipmentCell): Set<EqSource> {
  const all = [cell.evidence, ...(cell.also ?? []), cell.conflict?.evidence, ...(cell.conflict?.also ?? [])];
  return new Set(all.flatMap((entry) => (entry ? [entry.source] : [])));
}

/** 표에 실제로 나오는 가져온 곳만 — 쓰지 않는 서비스 이름을 필터에 보이지 않는다. */
export function eqSourcesIn(buildings: readonly EquipmentBuilding[]): EqSource[] {
  const has = new Set<EqSource>();
  const add = (cells: Readonly<Record<string, EquipmentCell>>) => {
    for (const cell of Object.values(cells)) for (const source of cellSaidBy(cell)) has.add(source);
  };
  for (const building of buildings) {
    add(building.cells);
    for (const room of building.rooms) add(room.cells);
  }
  return EQ_SOURCES.filter((source) => has.has(source));
}

export function eqSourceMatches(cell: EquipmentCell, source: EqSourceFilter): boolean {
  if (source === "all") return true;
  if (source === "human") return cell.origin === "human";
  return cellSaidBy(cell).has(source);
}

/** 자동 입력한 칸을 가져온 곳별로 센다 — 두 곳이 같은 값을 말하면 양쪽에 센다. */
export function eqSourceCounts(buildings: readonly EquipmentBuilding[]): Array<{ source: EqSource; n: number }> {
  const counts: Record<EqSource, number> = { beds24: 0, listing: 0, reference: 0 };
  const add = (cells: Readonly<Record<string, EquipmentCell>>) => {
    for (const cell of Object.values(cells)) for (const source of eqCellSources(cell)) counts[source] += 1;
  };
  for (const building of buildings) {
    add(building.cells);
    for (const room of building.rooms) add(room.cells);
  }
  return EQ_SOURCES.flatMap((source) => (counts[source] > 0 ? [{ source, n: counts[source] }] : []));
}

/** 자료가 준 항목 코드(`BATH_COMBO_TUB_SHOWER`)를 읽기 쉽게. 문장은 그대로 둔다. */
export function eqQuoteText(quote: string): string {
  if (!/^[A-Z0-9]+(_[A-Z0-9]+)*$/.test(quote) || !/[A-Z]{3}/.test(quote)) return quote;
  const text = quote.toLowerCase().replaceAll("_", " ");
  return text[0].toUpperCase() + text.slice(1);
}

function cellMatches(cell: EquipmentCell, filter: Pick<EqFilter, "status" | "source">): boolean {
  if (filter.status === "unknown" && cell.value !== null) return false;
  if (filter.status === "conflict" && cell.conflict === null) return false;
  return eqSourceMatches(cell, filter.source);
}

/** 미확인 · 자료와 다름 칸 수 — 낙관적으로 바꾼 표에서도 맞게 화면이 직접 센다. */
export function eqCounts(kinds: readonly EquipmentKind[], buildings: readonly EquipmentBuilding[]): { unknown: number; conflict: number } {
  const split = eqKindsOf(kinds);
  let unknown = 0;
  let conflict = 0;
  const add = (cells: Readonly<Record<string, EquipmentCell>>, list: readonly EquipmentKind[]) => {
    for (const kind of list) {
      const cell = eqCell(cells, kind.key);
      if (cell.value === null) unknown += 1;
      if (cell.conflict) conflict += 1;
    }
  };
  for (const building of buildings) {
    add(building.cells, split.building);
    for (const room of building.rooms) add(room.cells, split.room);
  }
  return { unknown, conflict };
}

/** 검색 비교용 — 전각 · 반각, 대소문자 차이를 없앤다(「１０１」 = 「101」, 「ａ」 = 「A」). */
export function eqNorm(text: string): string {
  return text.normalize("NFKC").toLowerCase();
}

/**
 * 검색어의 낱말이 모두 이름에 들어 있으면 맞는다. 이름은 화면에 보이는 그대로(건물 이름 + 객실 이름)를 넘긴다.
 * 띄어쓰기 차이(「아라키초 A」 ↔ 「아라키초A」)도 같게 본다.
 */
export function eqMatches(query: string, names: readonly (string | null | undefined)[]): boolean {
  const words = eqNorm(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = eqNorm(names.filter(Boolean).join(" "));
  const tight = text.replace(/\s+/g, "");
  return words.every((word) => text.includes(word) || tight.includes(word));
}

export type EqVisibleBuilding = { building: EquipmentBuilding; rooms: EquipmentRoom[] };

/**
 * 필터에 맞는 건물과 객실. 상태 필터는 그 상태인 칸이 있는 줄만, 검색은 화면에 보이는 「건물 이름 + 객실 이름」에서
 * 찾는다(건물 이름만 맞으면 그 건물 객실 전부).
 * 건물 줄은 건물 설비가 맞거나 맞는 객실이 있을 때 보인다.
 */
export function eqVisible(
  buildings: readonly EquipmentBuilding[],
  kinds: readonly EquipmentKind[],
  filter: EqFilter,
  buildingLabel: (building: EquipmentBuilding) => string = (building) => building.name,
): EqVisibleBuilding[] {
  const split = eqKindsOf(kinds);
  const anyCell = filter.status === "all" && filter.source === "all";
  const query = filter.query.trim();
  const out: EqVisibleBuilding[] = [];
  for (const building of buildings) {
    if (filter.buildingId && building.id !== filter.buildingId) continue;
    const names = [buildingLabel(building), building.name];
    const nameHit = eqMatches(query, names);
    const rooms = building.rooms.filter((room) => {
      if (!nameHit && !eqMatches(query, [...names, room.label])) return false;
      return anyCell || split.room.some((kind) => cellMatches(eqCell(room.cells, kind.key), filter));
    });
    const ownHit =
      anyCell
        ? !query || nameHit
        : (!query || nameHit) && split.building.some((kind) => cellMatches(eqCell(building.cells, kind.key), filter));
    if (rooms.length > 0 || ownHit) out.push({ building, rooms });
  }
  return out;
}

export function eqFilterActive(filter: EqFilter): boolean {
  return Boolean(filter.buildingId) || filter.status !== "all" || filter.source !== "all" || filter.query.trim() !== "";
}

/** 건물 체크박스 — 보이는 객실 기준. */
export function eqBuildingCheck(buildingId: string, rooms: readonly EquipmentRoom[], selected: ReadonlySet<string>): "none" | "some" | "all" {
  if (rooms.length === 0) return "none";
  let n = 0;
  for (const room of rooms) if (selected.has(eqRoomKey(buildingId, room))) n += 1;
  return n === 0 ? "none" : n === rooms.length ? "all" : "some";
}

export function eqToggleRoom(selected: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(selected);
  if (!next.delete(key)) next.add(key);
  return next;
}

/** 건물의 「객실 전체 선택」 — 모두 골라져 있으면 모두 풀고, 아니면 모두 고른다. */
export function eqToggleBuilding(selected: ReadonlySet<string>, buildingId: string, rooms: readonly EquipmentRoom[]): Set<string> {
  const next = new Set(selected);
  const all = eqBuildingCheck(buildingId, rooms, selected) === "all";
  for (const room of rooms) {
    const key = eqRoomKey(buildingId, room);
    if (all) next.delete(key);
    else next.add(key);
  }
  return next;
}

/** 고른 객실 중 지금도 표에 있는 것만 — 표가 새로 와서 사라진 객실은 뺀다. */
export function eqSelectedRooms(buildings: readonly EquipmentBuilding[], selected: ReadonlySet<string>): Array<{ buildingId: string; room: EquipmentRoom }> {
  const out: Array<{ buildingId: string; room: EquipmentRoom }> = [];
  if (selected.size === 0) return out;
  for (const building of buildings) {
    for (const room of building.rooms) if (selected.has(eqRoomKey(building.id, room))) out.push({ buildingId: building.id, room });
  }
  return out;
}

/**
 * 묶음 바꾸기의 대상 — 고른 객실 중 **지금 화면에 보이는 줄만**. 필터 · 검색으로 가려진 객실에는 저장하지 않는다.
 * `hidden` = 골라 두었지만 가려져서 빠진 객실 수(막대가 알려 준다).
 */
export function eqBulkTargets(
  buildings: readonly EquipmentBuilding[],
  visible: readonly EqVisibleBuilding[],
  selected: ReadonlySet<string>,
): { picked: Array<{ buildingId: string; room: EquipmentRoom }>; hidden: number } {
  const picked: Array<{ buildingId: string; room: EquipmentRoom }> = [];
  if (selected.size === 0) return { picked, hidden: 0 };
  for (const { building, rooms } of visible) {
    for (const room of rooms) if (selected.has(eqRoomKey(building.id, room))) picked.push({ buildingId: building.id, room });
  }
  return { picked, hidden: eqSelectedRooms(buildings, selected).length - picked.length };
}

/** 값을 바꿀 자리 하나 — 건물 칸 또는 객실 줄. */
export type EqTarget = { buildingId: string; roomKey: string | null };

function setCell(prev: EquipmentCell, value: EquipmentValue | null): EquipmentCell {
  // 미확인으로 = 사람 값을 지운다(자료가 말하는 값은 서버가 다시 넣고, 화면은 곧 새로 받는다).
  if (value === null) return { ...EMPTY_CELL };
  // AI 가 넣은 값을 사람이 반대로 고치면 그 자료가 「자료와 다름」이 된다.
  const fromAi = prev.origin === "ai" && prev.value !== null && prev.evidence ? { value: prev.value, evidence: prev.evidence, ...(prev.also ? { also: prev.also } : {}) } : prev.conflict;
  return { value, origin: "human", evidence: null, conflict: fromAi && fromAi.value !== value ? fromAi : null, updatedAt: prev.updatedAt };
}

/** 서버 답을 기다리지 않고 표에 먼저 반영한다. 바뀐 줄만 새 객체. */
export function eqApply(buildings: readonly EquipmentBuilding[], kindKey: string, value: EquipmentValue | null, targets: readonly EqTarget[]): EquipmentBuilding[] {
  const byBuilding = new Map<string, { own: boolean; rooms: Set<string> }>();
  for (const target of targets) {
    const entry = byBuilding.get(target.buildingId) ?? { own: false, rooms: new Set<string>() };
    if (target.roomKey === null) entry.own = true;
    else entry.rooms.add(target.roomKey);
    byBuilding.set(target.buildingId, entry);
  }
  return buildings.map((building) => {
    const hit = byBuilding.get(building.id);
    if (!hit) return building;
    return {
      ...building,
      cells: hit.own ? { ...building.cells, [kindKey]: setCell(eqCell(building.cells, kindKey), value) } : building.cells,
      rooms:
        hit.rooms.size === 0
          ? building.rooms
          : building.rooms.map((room) => (hit.rooms.has(room.key) ? { ...room, cells: { ...room.cells, [kindKey]: setCell(eqCell(room.cells, kindKey), value) } } : room)),
    };
  });
}

/**
 * 저장이 실패한 자리만 되돌린다 — 그 저장이 먼저 반영해 둔 칸(`applied` 의 칸 그대로)일 때만 `before` 값으로.
 * 그 사이 다른 저장이 같은 칸이나 다른 칸을 바꿨으면 그 값은 건드리지 않는다(뒤에 성공한 값이 사라지지 않게).
 */
export function eqRevert(
  now: readonly EquipmentBuilding[],
  applied: readonly EquipmentBuilding[],
  before: readonly EquipmentBuilding[],
  kindKey: string,
  targets: readonly EqTarget[],
): EquipmentBuilding[] {
  let out = [...now];
  for (const target of targets) {
    const mine = findCell(applied, kindKey, target)?.cell;
    const current = findCell(out, kindKey, target)?.cell;
    const old = findCell(before, kindKey, target)?.cell;
    if (!mine || !old || current !== mine) continue;
    out = out.map((building) => {
      if (building.id !== target.buildingId) return building;
      if (target.roomKey === null) return { ...building, cells: { ...building.cells, [kindKey]: old } };
      return { ...building, rooms: building.rooms.map((room) => (room.key === target.roomKey ? { ...room, cells: { ...room.cells, [kindKey]: old } } : room)) };
    });
  }
  return out;
}

/** 실행 취소 결과 — 요청 여럿 중 일부만 받아 줬으면 `partial`(화면이 서버 값을 다시 읽고 따로 알린다). */
export function eqUndoOutcome(results: readonly { ok: boolean }[]): "ok" | "partial" | "failed" {
  const done = results.filter((result) => result.ok).length;
  return done === results.length ? "ok" : done === 0 ? "failed" : "partial";
}

function findCell(buildings: readonly EquipmentBuilding[], kindKey: string, target: EqTarget): { cell: EquipmentCell; roomIds: string[] | null } | null {
  const building = buildings.find((entry) => entry.id === target.buildingId);
  if (!building) return null;
  if (target.roomKey === null) return { cell: eqCell(building.cells, kindKey), roomIds: null };
  const room = building.rooms.find((entry) => entry.key === target.roomKey);
  return room ? { cell: eqCell(room.cells, kindKey), roomIds: room.roomIds } : null;
}

/** 서버로 보낼 모양 — 건물 칸은 `{ buildingId }`, 객실 줄은 줄마다 `{ roomIds }`. */
export function eqSetInput(buildings: readonly EquipmentBuilding[], kindKey: string, value: EquipmentValue | null, targets: readonly EqTarget[]): EquipmentSetInput {
  const out: EquipmentSetInput["targets"] = [];
  for (const target of targets) {
    const found = findCell(buildings, kindKey, target);
    if (!found) continue;
    out.push(found.roomIds ? { roomIds: found.roomIds } : { buildingId: target.buildingId });
  }
  return { kindKey, value, targets: out };
}

/**
 * 되돌리기 — 바꾸기 전 표(`before`)의 값으로. 사람이 정했던 칸은 그 값으로, AI 가 채웠거나 미확인이던 칸은
 * 「미확인으로」(서버가 자료 값을 다시 넣는다). 되돌릴 값이 같은 자리끼리 묶어 요청 수를 줄인다.
 */
export function eqUndoInputs(before: readonly EquipmentBuilding[], kindKey: string, targets: readonly EqTarget[]): EquipmentSetInput[] {
  const groups = new Map<EquipmentValue | null, EqTarget[]>();
  for (const target of targets) {
    const found = findCell(before, kindKey, target);
    if (!found) continue;
    const value = found.cell.origin === "human" ? found.cell.value : null;
    groups.set(value, [...(groups.get(value) ?? []), target]);
  }
  return [...groups].map(([value, list]) => eqSetInput(before, kindKey, value, list)).filter((input) => input.targets.length > 0);
}

/** 실제로 값이 달라지는 자리만 — 이미 사람이 같은 값으로 정한 칸은 보내지 않는다. */
export function eqChangedTargets(buildings: readonly EquipmentBuilding[], kindKey: string, value: EquipmentValue | null, targets: readonly EqTarget[]): EqTarget[] {
  return targets.filter((target) => {
    const found = findCell(buildings, kindKey, target);
    if (!found) return false;
    if (value === null) return found.cell.origin === "human";
    return !(found.cell.origin === "human" && found.cell.value === value);
  });
}

const KNOWN_ERRORS: ReadonlySet<string> = new Set<KbEquipmentErrorKey>([
  "forbidden",
  "invalid",
  "not_found",
  "failed",
  "duplicate",
  "limit",
  "consent_required",
  "ai_disabled",
  "busy",
  "no_listings",
  "beds24_unavailable",
  "invalid_url",
  "link_exists",
  "links_full",
  "unsupported_type",
  "file_too_large",
  "file_too_many_pages",
  "files_full",
  "bytes_full",
  "upload_failed",
]);

/** 서버 오류 키 → 문구 키. 모르는 키는 `failed`. */
export function eqErrorKey(key: string): KbEquipmentErrorKey {
  return KNOWN_ERRORS.has(key) ? (key as KbEquipmentErrorKey) : "failed";
}

/** 자동 채우기를 못 쓰는 이유 — 표는 그대로 손으로 고칠 수 있다. */
export type EqFillBlock = "consent" | "ai_off" | null;
export function eqFillBlock(error: string | null, consentWithdrawn: boolean): EqFillBlock {
  if (error === "ai_disabled") return "ai_off";
  if (error === "consent_required" || consentWithdrawn) return "consent";
  return null;
}

// ── 검토 패널의 객실 고르기 ────────────────────────────────────────────────

export type KbPickMode = "building" | "rooms";

/** 고른 줄들의 판매 유닛 id 를 모두 펼친다(같은 방을 여러 유닛이 나눠 팔면 유닛마다 답이 하나씩). */
export function pickRoomIds(rooms: readonly EquipmentRoom[], picked: ReadonlySet<string>): string[] {
  const out = new Set<string>();
  for (const room of rooms) if (picked.has(room.key)) for (const id of room.roomIds) out.add(id);
  return [...out];
}

export type KbApproveTarget =
  | { kind: "none" }
  | { kind: "org" }
  | { kind: "building"; buildingId: string }
  | {
      kind: "rooms";
      buildingId: string;
      roomIds: string[];
      rows: number;
      blocked: "empty" | "too_many" | "has_answer" | null;
      /** 고른 줄 중 이미 승인된 답이 있는 객실(줄 키) — 화면이 이름을 알려 주고 한 번에 뺄 수 있게. */
      taken: string[];
    };

/**
 * 승인이 어디로 가는지 — 한 곳에서 정한다.
 * `place`: "" = 아직 안 고름 · "org" = 회사 공통 · 그 밖 = 건물 id. 건물을 고르고 「객실 선택」이면 객실로 간다.
 */
export function kbApproveTarget(input: {
  place: string;
  mode: KbPickMode;
  rooms: readonly EquipmentRoom[];
  picked: ReadonlySet<string>;
  topicKey: string;
  items: readonly KbItemSummary[];
}): KbApproveTarget {
  const { place, mode, rooms, picked } = input;
  if (place === "") return { kind: "none" };
  if (place === "org") return { kind: "org" };
  if (mode === "building") return { kind: "building", buildingId: place };
  const roomIds = pickRoomIds(rooms, picked);
  const rows = rooms.filter((room) => picked.has(room.key)).length;
  const answered = new Set<string>();
  for (const item of input.items) {
    if (item.topicKey === input.topicKey && item.scope === "room" && item.roomId !== null && item.audience === "booked" && isLive(item)) answered.add(item.roomId);
  }
  const taken = rooms.filter((room) => picked.has(room.key) && room.roomIds.some((id) => answered.has(id))).map((room) => room.key);
  const blocked = roomIds.length === 0 ? "empty" : roomIds.length > KB_APPROVE_MAX_ROOMS ? "too_many" : taken.length > 0 ? "has_answer" : null;
  return { kind: "rooms", buildingId: place, roomIds, rows, blocked, taken };
}

/**
 * 이 승인으로 끝나는(바뀌는) 승인 답 — 회사 공통 · 건물 승인만. 객실로 승인하면 건물 · 회사 답은 그대로 남는다.
 */
export function kbReplacedItem(target: KbApproveTarget, topicKey: string, items: readonly KbItemSummary[]): KbItemSummary | null {
  if (target.kind !== "org" && target.kind !== "building") return null;
  const buildingId = target.kind === "building" ? target.buildingId : null;
  return (
    items.find(
      (item) => item.topicKey === topicKey && item.scope === (buildingId ? "building" : "org") && item.buildingId === buildingId && item.audience === "booked" && isLive(item),
    ) ?? null
  );
}

/** 객실 목록 검색 — 설비 표와 같은 비교(전각 · 반각, 대소문자 같게). */
export function pickVisibleRooms(rooms: readonly EquipmentRoom[], query: string): EquipmentRoom[] {
  return rooms.filter((room) => eqMatches(query, [room.label]));
}
