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

type BuildingTableRow = Database["public"]["Tables"]["buildings"]["Row"];

/** 체크인 칸(202701230101) — 읽는 목록에 따라 줄에 없을 수 있다. */
type BuildingCheckinColumn = "guest_link_id" | "whole_unit" | "room_label_aliases" | "extra_names";

/**
 * 읽어 온 건물 줄. 체크인 칸은 **있을 수도 없을 수도** 있다 — `BUILDING_COLUMNS`(설정 화면) · 42703 대체로 읽으면 없다.
 * DB 타입은 not null 이지만 여기서는 선택 칸으로 둬서, 읽는 쪽이 「항상 있다」고 믿지 못하게 한다.
 */
export type BuildingRow = Omit<BuildingTableRow, BuildingCheckinColumn> & Partial<Pick<BuildingTableRow, BuildingCheckinColumn>>;

export type BuildingKind = "hotel" | "house";
export type BuildingStatus = "active" | "archived";

/**
 * `buildings.room_code_style` — 자동 알림 방 코드를 만드는 방식(0-D ⑤ S2).
 * `raw` 방 이름 그대로 · `digits` 접두어 + 숫자 전부(접두어가 비면 숫자만) · `first_digit` 접두어 + 첫 숫자 하나.
 */
export const ROOM_CODE_STYLES = ["raw", "digits", "first_digit"] as const;
export type RoomCodeStyle = (typeof ROOM_CODE_STYLES)[number];

export function isRoomCodeStyle(value: unknown): value is RoomCodeStyle {
  return typeof value === "string" && (ROOM_CODE_STYLES as readonly string[]).includes(value);
}

/** 0-D ⑤ S2 에서 더한 칸(마이그레이션 202701210101). */
export const BUILDING_COLUMNS_GENERALIZATION =
  "operational_excluded, checkin_enabled, room_code_style, room_code_prefix, payroll_summary_code, name_aliases";

/** 202701210101 전의 칸 — 그 마이그레이션보다 앱이 먼저 나갔을 때 카탈로그 로더가 다시 읽는 목록. */
export const BUILDING_COLUMNS_BASE =
  "id, organization_id, building_key, canonical_name, name_ko, name_ja, name_en, sort_order, kind, status, " +
  "address_ko, address_ja, address_en, map_url, lat, lng, map_style, timezone, country_code, guest_keybox_visible, " +
  "property_client_id, created_at, updated_at";

/**
 * `buildings` 를 읽을 때 고르는 칸 — 설정 화면 · 설정 액션이 쓴다(202701210101 까지의 칸).
 * 카탈로그 로더는 아래 `BUILDING_COLUMNS_ALL` 을 먼저 읽는다.
 */
export const BUILDING_COLUMNS = `${BUILDING_COLUMNS_BASE}, ${BUILDING_COLUMNS_GENERALIZATION}`;

/** 0-D ⑤ S3-1 에서 더한 칸(마이그레이션 202701230101) — 손님 링크 id · 독채 · 방 이름 예외 · 추가 언어 이름. */
export const BUILDING_COLUMNS_CHECKIN = "guest_link_id, whole_unit, room_label_aliases, extra_names";

/**
 * 지금 있는 칸 전부 — 카탈로그 로더가 먼저 읽는 목록. 칸이 없으면(42703) `BUILDING_COLUMNS` → `BUILDING_COLUMNS_BASE` 순으로 다시 읽는다.
 * 설정 화면은 아직 체크인 칸을 쓰지 않아 `BUILDING_COLUMNS` 그대로다(202701230101 전에도 화면 · 저장이 돈다).
 */
export const BUILDING_COLUMNS_ALL = `${BUILDING_COLUMNS}, ${BUILDING_COLUMNS_CHECKIN}`;

/**
 * `buildings.guest_link_id` 모양 — DB check `buildings_guest_link_id_format` 과 같은 정규식.
 * 소문자 · 숫자로 시작, 소문자 · 숫자 · `_` · `-`, 3~40자. 손님 주소 `/p/<id>` 에 그대로 들어간다.
 */
export const GUEST_LINK_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{2,39}$/;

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
  /** 현장 운영에서 빼는 건물 — 청소 · 세팅 명단, 현장 화면, 캘린더, 체크인 · 리뷰 동기화에서 빠진다. 예약 · 매출은 그대로다(지금 `isExcludedOperationalProperty` 범위). */
  operationalExcluded: boolean;
  /** 셀프 체크인을 쓰는 건물. */
  checkinEnabled: boolean;
  /** 자동 알림 방 코드 방식. 기본 `raw`(방 이름 그대로). */
  roomCodeStyle: RoomCodeStyle;
  /** 방 코드 접두어. null = 접두어 없음. */
  roomCodePrefix: string | null;
  /** 급여 내보내기의 건물 코드. null = 방 이름 그대로. */
  payrollSummaryCode: string | null;
  /** 이 건물을 가리키는 다른 표기(이름 맞추기용 — 읽는 쪽은 S5). */
  nameAliases: string[];
  /**
   * 손님 체크인 주소 `/p/<id>` 의 id — 모든 회사를 통틀어 겹치지 않는다(다시 만들 수 있다).
   * **null = 모른다**: 칸을 안 읽었거나(설정 화면 목록 · 202701230101 전 대체 읽기) 값이 비었다. 건물 키로 대신하지 않는다 —
   * 옛 주소(`/p/<건물 키>`) 호환이 필요한 곳은 그쪽에서 드러내 놓고 정한다(체크인 앱 S3-2).
   */
  guestLinkId: string | null;
  /** 건물 하나를 통째로 빌려 주는 숙소(독채) — 손님에게 방 번호 대신 건물 이름을 보여 준다. */
  wholeUnit: boolean;
  /** 방 이름 예외: 예약의 방 이름(원래 글자) → 손님에게 보일 방 번호. 빈 객체 = 예외 없음. */
  roomLabelAliases: Record<string, string>;
  /** ko · ja · en 밖 언어의 건물 이름(키 = 언어 태그, 예 `zh-Hans`). 그 언어가 없으면 영어 이름을 쓴다. */
  extraNames: Record<string, string>;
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

/**
 * 클라이언트로 넘기지 않는 칸(0-D ⑤ S2 · S3-1) — 아직 화면이 쓰지 않는 운영 규칙 값(운영 제외 · 방 코드 · 급여 코드 · 별칭 ·
 * 독채 · 방 이름 예외 · 추가 언어 이름). 모든 로그인 화면의 레이아웃 페이로드에 실리므로 필요한 화면이 생길 때 하나씩 되살린다.
 * `checkinEnabled` · `guestLinkId` 는 남긴다(링크 id 는 손님에게 공개하는 주소 값이다 — 모르면 null 그대로 넘어간다).
 */
export const CLIENT_OMITTED_BUILDING_FIELDS = [
  "operationalExcluded",
  "roomCodeStyle",
  "roomCodePrefix",
  "payrollSummaryCode",
  "nameAliases",
  "wholeUnit",
  "roomLabelAliases",
  "extraNames",
] as const satisfies readonly (keyof BuildingRecord)[];

export type ClientBuildingRecord = Omit<BuildingRecord, (typeof CLIENT_OMITTED_BUILDING_FIELDS)[number]>;

/** 클라이언트로 넘기는 직렬화 가능한 모양 — 함수 · Map 없음. */
export type ClientBuildingCatalog = { buildings: ClientBuildingRecord[] };

/** 클라이언트 모양에서 빠진 칸의 기본값(규칙 없음) — 받은 쪽이 다시 색인할 때 채운다. */
const CLIENT_OMITTED_DEFAULTS: Pick<BuildingRecord, (typeof CLIENT_OMITTED_BUILDING_FIELDS)[number]> = {
  operationalExcluded: false,
  roomCodeStyle: "raw",
  roomCodePrefix: null,
  payrollSummaryCode: null,
  nameAliases: [],
  wholeUnit: false,
  roomLabelAliases: {},
  extraNames: {},
};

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
const trimToNull = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);

function parseNameAliases(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean);
}

/** jsonb 객체에서 글자 → 글자 쌍만 고른다(앞뒤 공백 떼기 · 빈 키 · 빈 값 · 글자가 아닌 값은 버림). */
function parseStringMap(value: unknown, skipKey?: RegExp): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const entries: [string, string][] = [];
  for (const [rawKey, rawValue] of Object.entries(value as Record<string, unknown>)) {
    const key = rawKey.trim();
    const text = typeof rawValue === "string" ? rawValue.trim() : "";
    if (!key || !text || skipKey?.test(key)) continue;
    entries.push([key, text]);
  }
  // fromEntries 는 자기 속성으로 정의한다 — `__proto__` 같은 키가 프로토타입을 바꾸지 못한다.
  return Object.fromEntries(entries);
}

/**
 * 추가 언어 이름에 넣지 않는 키 — 전용 칸(name_ko / name_ja / name_en)이 있는 언어와 그 지역 갈래(`en-US` · `ja-JP` …).
 * DB check `buildings_extra_names_shape` 와 같은 정규식.
 */
export const EXTRA_NAME_RESERVED_LOCALE_PATTERN = /^(ko|ja|en)(-|$)/;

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
    // 아래 칸은 줄에 없을 수 있다(마이그레이션 202701210101 전 · 옛 캐시) — 없으면 기본값(규칙 없음).
    operationalExcluded: row.operational_excluded === true,
    checkinEnabled: row.checkin_enabled === true,
    roomCodeStyle: isRoomCodeStyle(row.room_code_style) ? row.room_code_style : "raw",
    roomCodePrefix: trimToNull(row.room_code_prefix),
    payrollSummaryCode: trimToNull(row.payroll_summary_code),
    nameAliases: parseNameAliases(row.name_aliases),
    // 아래 칸도 줄에 없을 수 있다(마이그레이션 202701230101 전 · 설정 화면 목록 · 옛 캐시). 링크 id 는 없으면 null(모름).
    guestLinkId: trimToNull(row.guest_link_id),
    wholeUnit: row.whole_unit === true,
    roomLabelAliases: parseStringMap(row.room_label_aliases),
    extraNames: parseStringMap(row.extra_names, EXTRA_NAME_RESERVED_LOCALE_PATTERN),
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
export function indexBuildingCatalog(records: readonly (BuildingRecord | ClientBuildingRecord)[]): BuildingCatalog {
  // 클라이언트 모양(운영 규칙 칸 없음)은 기본값으로 채운다. 서버 기록은 그대로 둔다(같은 객체).
  const all = records
    .map((record): BuildingRecord =>
      "roomCodeStyle" in record
        ? record
        : { ...CLIENT_OMITTED_DEFAULTS, nameAliases: [], roomLabelAliases: {}, extraNames: {}, ...record },
    )
    .sort(compareRecords);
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
  return {
    buildings: catalog.all.map((b) => {
      // 운영 규칙 칸은 빼고 넘긴다(CLIENT_OMITTED_BUILDING_FIELDS).
      const copy: Partial<BuildingRecord> = { ...b, names: { ...b.names }, address: { ...b.address }, mapStyle: { ...b.mapStyle } };
      for (const field of CLIENT_OMITTED_BUILDING_FIELDS) delete copy[field];
      return copy as ClientBuildingRecord;
    }),
  };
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
