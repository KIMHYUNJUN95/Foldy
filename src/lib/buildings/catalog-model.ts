// 건물 카탈로그 — 순수 모델(0-D ①). 서버 로더(`catalog.ts`)와 클라이언트(②) · 시드 동등성 테스트가 같이 쓴다.
//
//   * DB 줄(`buildings`) → `BuildingRecord` → `indexBuildingCatalog()` = { all · list · byKey · byCanonical · byId · lookup }.
//   * `list` = 활성(active) 건물만, sort_order 순 — 캘린더 · 목록용. 보관(archived) 건물은 빠진다(결정 6-1).
//     `all` · `byKey` · `byCanonical` · `byId` · `lookup` 은 보관 건물도 찾는다 — 예전 예약 · 이력의 이름이 계속 풀리게.
//   * `lookup(label)` — 방 · 예약 라벨(`아라키초A 201`, `Okubo_A`, `STAY ARI Apartment Hotel 101` …)에서 건물을 찾는다.
//       1) 지금 정규식 매처(`getCanonicalPropertyName`)의 답이 **이 회사 카탈로그에 있으면** 그 건물(결정 5 — 매처 유지).
//       2) 기준 이름(canonical_name) · 키 · 세 언어 이름과 정확히 같으면(대소문자 · 앞뒤 공백 무시).
//       3) 위 이름 중 하나 + 공백으로 시작하면(가장 긴 이름 먼저) — 「건물 객실」 한 덩어리 라벨.
//       모르면 null(빈 회사 포함).
//   * 서버 전용 코드 없음 — 클라이언트로는 `toClientBuildingCatalog()` 의 평범한 배열을 넘기고, 받은 쪽이 다시 `indexBuildingCatalog()` 한다.
// 문서: docs/engineering/17-appendix/17c-0D.md §3.

import { getCanonicalPropertyName } from "@/lib/room-label-normalization";
import type { Locale } from "@/lib/i18n";
import type { Database, Json } from "@/types/database";

export type BuildingRow = Database["public"]["Tables"]["buildings"]["Row"];

export type BuildingKind = "hotel" | "house";
export type BuildingStatus = "active" | "archived";

/** `buildings.map_style` — 지도 표시 보조. 모두 선택. */
export type BuildingMapStyle = {
  /** 지도 이름표 화면 자리 보정(px). */
  labelNudge?: [number, number];
  /** 실제 층수 — 지도 블록 높이. */
  floors?: number;
  /** 바닥 가로 · 세로 배율(1 = 보통 빌딩). */
  size?: [number, number];
  /** 지도 이름표에 쓸 짧은 이름. */
  mapLabel?: string;
  /** 동네 — 같은 동네는 지도에서 가깝게. */
  area?: string;
  /** 바로 옆에 붙은 건물끼리 같은 값. */
  adjoin?: string;
};

export type LocalizedOptional = { ko: string | null; ja: string | null; en: string | null };

export type BuildingRecord = {
  id: string;
  key: string;
  canonicalName: string;
  names: LocalizedOptional;
  sortOrder: number;
  kind: BuildingKind;
  status: BuildingStatus;
  address: LocalizedOptional;
  mapUrl: string | null;
  location: { lat: number; lng: number } | null;
  mapStyle: BuildingMapStyle;
  /** null = 회사 시간대를 따른다. */
  timezone: string | null;
  /** null = 회사 나라를 따른다. */
  countryCode: string | null;
  guestKeyboxVisible: boolean;
};

export type BuildingCatalog = {
  /** 보관 포함, sort_order → 기준 이름 순. */
  all: readonly BuildingRecord[];
  /** 활성만, sort_order 순 — 캘린더 · 목록. */
  list: readonly BuildingRecord[];
  byKey: ReadonlyMap<string, BuildingRecord>;
  byCanonical: ReadonlyMap<string, BuildingRecord>;
  byId: ReadonlyMap<string, BuildingRecord>;
  lookup: (label: string | null | undefined) => BuildingRecord | null;
};

/** 클라이언트로 넘기는 직렬화 가능한 모양 — 함수 · Map 없음. */
export type ClientBuildingCatalog = { buildings: BuildingRecord[] };

function isPair(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 && value.every((n) => typeof n === "number" && Number.isFinite(n));
}

/** jsonb 를 믿지 않고 아는 칸만 고른다(모양이 틀린 칸은 버림). */
export function parseBuildingMapStyle(value: Json | null | undefined): BuildingMapStyle {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const raw = value as Record<string, unknown>;
  const style: BuildingMapStyle = {};
  if (isPair(raw.labelNudge)) style.labelNudge = [raw.labelNudge[0], raw.labelNudge[1]];
  if (typeof raw.floors === "number" && Number.isFinite(raw.floors) && raw.floors > 0) style.floors = raw.floors;
  if (isPair(raw.size)) style.size = [raw.size[0], raw.size[1]];
  if (typeof raw.mapLabel === "string" && raw.mapLabel.trim()) style.mapLabel = raw.mapLabel;
  if (typeof raw.area === "string" && raw.area.trim()) style.area = raw.area;
  if (typeof raw.adjoin === "string" && raw.adjoin.trim()) style.adjoin = raw.adjoin;
  return style;
}

const blankToNull = (value: string | null | undefined) => (value && value.trim() ? value : null);

export function buildingRowToRecord(row: BuildingRow): BuildingRecord {
  return {
    id: row.id,
    key: row.building_key,
    canonicalName: row.canonical_name,
    names: { ko: blankToNull(row.name_ko), ja: blankToNull(row.name_ja), en: blankToNull(row.name_en) },
    sortOrder: row.sort_order,
    kind: row.kind === "house" ? "house" : "hotel",
    status: row.status === "archived" ? "archived" : "active",
    address: { ko: blankToNull(row.address_ko), ja: blankToNull(row.address_ja), en: blankToNull(row.address_en) },
    mapUrl: blankToNull(row.map_url),
    location: row.lat !== null && row.lng !== null ? { lat: row.lat, lng: row.lng } : null,
    mapStyle: parseBuildingMapStyle(row.map_style),
    timezone: row.timezone,
    countryCode: row.country_code,
    guestKeyboxVisible: row.guest_keybox_visible,
  };
}

/** 보는 사람 언어 이름. 그 언어가 비면 기준 이름(지금 `localizePropertyName` 의 「모르면 원래 이름」과 같은 자리). */
export function buildingDisplayName(building: Pick<BuildingRecord, "names" | "canonicalName">, locale: Locale): string {
  return building.names[locale] ?? building.canonicalName;
}

/** 보는 사람 언어 주소. 그 언어가 비면 ko → ja → en 순(지금 `getPropertyAddress` 는 ko 로 떨어진다). */
export function buildingAddress(building: Pick<BuildingRecord, "address">, locale: Locale): string | null {
  return building.address[locale] ?? building.address.ko ?? building.address.ja ?? building.address.en;
}

const fold = (value: string) => value.trim().toLowerCase();

function compareRecords(a: BuildingRecord, b: BuildingRecord) {
  return a.sortOrder - b.sortOrder || a.canonicalName.localeCompare(b.canonicalName);
}

/** 기록 배열 → 찾기 묶음. 빈 배열(건물 없는 새 회사)도 그대로 동작한다. */
export function indexBuildingCatalog(records: readonly BuildingRecord[]): BuildingCatalog {
  const all = [...records].sort(compareRecords);
  const list = all.filter((b) => b.status === "active");
  const byKey = new Map(all.map((b) => [b.key, b] as const));
  const byCanonical = new Map(all.map((b) => [b.canonicalName, b] as const));
  const byId = new Map(all.map((b) => [b.id, b] as const));

  // 이름(기준 · 키 · 세 언어) → 건물. 같은 이름이 두 건물에 있으면 sort 가 앞선 쪽(먼저 넣은 쪽)이 이긴다.
  const byName = new Map<string, BuildingRecord>();
  const names: { name: string; building: BuildingRecord }[] = [];
  for (const building of all) {
    for (const name of [building.canonicalName, building.key, building.names.ko, building.names.ja, building.names.en]) {
      if (!name || !name.trim()) continue;
      const folded = fold(name);
      if (!byName.has(folded)) byName.set(folded, building);
      names.push({ name: folded, building });
    }
  }
  names.sort((a, b) => b.name.length - a.name.length);

  const lookup = (label: string | null | undefined): BuildingRecord | null => {
    if (!label || !label.trim() || all.length === 0) return null;
    const matched = byCanonical.get(getCanonicalPropertyName(label));
    if (matched) return matched;
    const folded = fold(label);
    const exact = byName.get(folded);
    if (exact) return exact;
    for (const { name, building } of names) {
      if (folded.startsWith(`${name} `)) return building;
    }
    return null;
  };

  return { all, list, byKey, byCanonical, byId, lookup };
}

export function toClientBuildingCatalog(catalog: Pick<BuildingCatalog, "all">): ClientBuildingCatalog {
  return { buildings: catalog.all.map((b) => ({ ...b, names: { ...b.names }, address: { ...b.address }, mapStyle: { ...b.mapStyle } })) };
}

export const EMPTY_BUILDING_CATALOG: BuildingCatalog = indexBuildingCatalog([]);

/**
 * 화면에 그릴 건물 이름 표(0-D ②) — `localizeBuildingName(raw, names)` · `localizeRoomPlaceLabel(label, names)` 가 받는 모양.
 * 키 = 건물의 기준 이름 · 건물 키 · 세 언어 이름(원래 글자 + 소문자), 값 = 보는 사람 언어 이름. 평범한 객체라 클라이언트로 그대로 넘긴다.
 * 빈 회사 = 빈 표 → 이름을 들어온 그대로 그린다.
 */
export type BuildingNames = Readonly<Record<string, string>>;

export const EMPTY_BUILDING_NAMES: BuildingNames = Object.freeze({});

export function buildingNamesFor(buildings: readonly BuildingRecord[], locale: Locale): BuildingNames {
  const out: Record<string, string> = {};
  for (const building of buildings) {
    const display = buildingDisplayName(building, locale);
    for (const name of [building.canonicalName, building.key, building.names.ko, building.names.ja, building.names.en]) {
      if (!name || !name.trim()) continue;
      const trimmed = name.trim();
      if (!Object.hasOwn(out, trimmed)) out[trimmed] = display;
      const lower = trimmed.toLowerCase();
      if (!Object.hasOwn(out, lower)) out[lower] = display;
    }
  }
  return out;
}

/** 활성 건물의 기준 이름 — 캘린더 · 목록 순서(`sort_order`). 보관 건물은 빠진다. */
export function buildingOrderOf(catalog: Pick<BuildingCatalog, "list">): string[] {
  return catalog.list.map((b) => b.canonicalName);
}

/** 순서 표에서의 자리. 목록에 없는 이름(보관 · 모르는 건물)은 맨 뒤. */
export function buildingOrderIndex(order: readonly string[], canonicalName: string): number {
  const index = order.indexOf(canonicalName);
  return index === -1 ? order.length : index;
}

/** 세 언어 이름 표(빈 카탈로그면 모두 빈 표). */
export function buildingNameSetsOf(catalog: Pick<BuildingCatalog, "all">): Record<Locale, BuildingNames> {
  if (catalog.all.length === 0) return { ko: EMPTY_BUILDING_NAMES, ja: EMPTY_BUILDING_NAMES, en: EMPTY_BUILDING_NAMES };
  return { ko: buildingNamesFor(catalog.all, "ko"), ja: buildingNamesFor(catalog.all, "ja"), en: buildingNamesFor(catalog.all, "en") };
}

/**
 * 아무 표기의 건물 이름 → 캘린더 · 목록 자리(활성 건물 `sort_order` 순). 모르는 · 보관 건물은 `list.length`(맨 뒤).
 * 예전 `CALENDAR_BUILDING_ORDER.indexOf(getCanonicalPropertyName(name))` 자리.
 */
export function buildingSortIndex(catalog: Pick<BuildingCatalog, "list" | "lookup">, name: string | null | undefined): number {
  const building = catalog.lookup(name);
  if (!building) return catalog.list.length;
  const index = catalog.list.indexOf(building);
  return index === -1 ? catalog.list.length : index;
}

/** 건물 이름 목록을 회사 순서로(활성 건물 `sort_order` → 모르는 · 보관 건물은 뒤에 한국어 이름순). 예전 `sortBuildings`. */
export function sortBuildingNames(values: readonly string[], catalog: Pick<BuildingCatalog, "list" | "lookup">): string[] {
  return [...values].sort(
    (a, b) => buildingSortIndex(catalog, a) - buildingSortIndex(catalog, b) || a.localeCompare(b, "ko"),
  );
}

/** 보관한 건물인가(캘린더 · 고르기 목록에서 뺀다 — 결정 6-1). 모르는 건물은 false(지금처럼 보인다). */
export function isArchivedBuildingName(catalog: Pick<BuildingCatalog, "lookup">, name: string | null | undefined): boolean {
  return catalog.lookup(name)?.status === "archived";
}
