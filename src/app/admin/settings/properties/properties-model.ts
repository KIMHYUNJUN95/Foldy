// 설정 › 숙소 정보(0-D ④) — 순수 규칙(DB · React 없음). 화면 · 서버 액션 · 테스트가 같은 판정을 쓴다.
// 문서: docs/engineering/17-appendix/17c-0D.md ④ · docs/product/05-admin-web-ia.md 「설정 › 숙소 정보」.

import { indexBuildingCatalog, isRoomCodeStyle, type BuildingRecord, type RoomCodeStyle } from "@/lib/buildings/catalog-model";

/** 건물 키 — DB 제약(buildings_key_format)과 같다. 만든 뒤에는 바뀌지 않는다(트리거). */
export const BUILDING_KEY_RE = /^[a-z0-9_]{1,40}$/;

export const NAME_MAX = 120;
export const ADDRESS_MAX = 500;
export const MAP_URL_MAX = 2048;

/** 방 코드 접두어 · 급여 집계 코드 — DB 제약(buildings_room_code_prefix_format · buildings_payroll_summary_code_format)과 같다. */
export const BUILDING_CODE_RE = /^[A-Za-z0-9]{1,8}$/;
export const BUILDING_CODE_MAX = 8;

export type BuildingKind = "hotel" | "house";
export type LocaleTriple = { ko: string; ja: string; en: string };

/**
 * 설정 › 숙소 정보의 「운영 설정」 묶음을 보일지. **지금은 끈다** — 이 값들을 읽는 곳(자동 알림 · 급여 · 체크인)이 아직 없어
 * 화면에서 바꿔도 아무 동작이 달라지지 않는다. 0-D ⑤ S3 · S4 가 소비자를 붙인 뒤 true 로 켠다.
 * 꺼져 있으면 화면은 보기 · 고치기 모두에서 묶음을 그리지 않고 저장 요청에도 `operations` 를 싣지 않는다(칸을 건드리지 않음).
 * 서버 액션의 `operations` 처리 · 검사는 그대로 있다.
 */
export const OPERATIONS_SETTINGS_VISIBLE: boolean = false;

/** 저장 요청에 실을 운영 설정 — 묶음이 꺼져 있으면 싣지 않는다. */
export function operationsForSave(
  operations: BuildingOperationsInput,
  visible: boolean = OPERATIONS_SETTINGS_VISIBLE,
): BuildingOperationsInput | undefined {
  return visible ? operations : undefined;
}

/** 운영 설정 칸(0-D ⑤ S2) — 화면이 보내는 모양. 접두어 · 코드는 글자 그대로(빈칸 = 없음). */
export type BuildingOperationsInput = {
  operationalExcluded: boolean;
  checkinEnabled: boolean;
  roomCodeStyle: RoomCodeStyle;
  roomCodePrefix: string;
  payrollSummaryCode: string;
};

/** 화면이 보내는 건물 칸(고치기 · 만들기 공통). */
export type BuildingFormInput = {
  names: LocaleTriple;
  kind: BuildingKind;
  mapUrl: string;
  /** 지도 링크에서 못 읽었을 때 직접 넣은 값(문자열 그대로 — 빈칸이면 없음). */
  lat: string;
  lng: string;
  addresses: LocaleTriple;
  /** 운영 설정. 없으면(옛 화면 · 새 건물 기본) 그 칸을 건드리지 않는다. */
  operations?: BuildingOperationsInput;
};

/** DB 에 넣을 모양으로 다듬은 운영 설정 칸. */
export type BuildingOperationsPatch = {
  operational_excluded: boolean;
  checkin_enabled: boolean;
  room_code_style: RoomCodeStyle;
  room_code_prefix: string | null;
  payroll_summary_code: string | null;
};

/** DB 에 넣을 모양으로 다듬은 칸. */
export type BuildingPatch = {
  name_ko: string | null;
  name_ja: string | null;
  name_en: string | null;
  kind: BuildingKind;
  map_url: string | null;
  lat: number | null;
  lng: number | null;
  address_ko: string | null;
  address_ja: string | null;
  address_en: string | null;
} & Partial<BuildingOperationsPatch>;

export type BuildingFieldError =
  | "name_required"
  | "name_long"
  | "map_url"
  | "coords"
  | "address_long"
  | "kind"
  | "operations"
  | "room_code_prefix"
  | "payroll_code";

const trimOrNull = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

function parseCoordinate(raw: string, min: number, max: number): number | null | "bad" {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^-?\d{1,3}(\.\d+)?$/.test(trimmed)) return "bad";
  const value = Number(trimmed);
  return Number.isFinite(value) && value >= min && value <= max ? value : "bad";
}

/** 지도 링크 → 위도 · 경도. 구글 지도 · 애플 지도에서 흔한 모양만 읽는다. 못 읽으면 null(직접 입력으로). */
export function parseMapCoordinates(url: string | null | undefined): { lat: number; lng: number } | null {
  if (!url) return null;
  const text = url.trim();
  if (!text) return null;
  let decoded = text;
  try {
    decoded = decodeURIComponent(text);
  } catch {
    decoded = text;
  }
  const num = String.raw`(-?\d{1,3}(?:\.\d+)?)`;
  // 장소 핀(!3d · !4d)이 화면 가운데(@)보다 정확하다 — 먼저 본다.
  const patterns = [
    new RegExp(String.raw`!3d${num}!4d${num}`),
    new RegExp(String.raw`[?&](?:q|query|ll|destination|daddr|center)=${num}\s*,\s*${num}`),
    new RegExp(String.raw`@${num},${num}`),
  ];
  for (const pattern of patterns) {
    const match = decoded.match(pattern);
    if (!match) continue;
    const lat = Number(match[1]);
    const lng = Number(match[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return { lat, lng };
    }
  }
  return null;
}

/**
 * 모바일 건물 지도(신주쿠 그림)에 들어가는가 — `src/components/calendar/building-map/shinjuku-geo.ts` 의 `geoToMap` 과
 * 같은 식 · 같은 숫자(그 파일을 클라이언트에 끌어오지 않으려고 숫자만 옮겼다 — 같은지는 테스트가 본다).
 * 밖이어도 저장은 된다 — 모바일 지도에만 안 나온다.
 */
export const SHINJUKU_MAP_BOUNDS = { width: 348, height: 333, lon0: 139.6703592219, lat1: 35.73201995, kx: 0.8120684887, unit: 20 } as const;

export function shinjukuMapPoint(lat: number, lng: number): [number, number] {
  const g = SHINJUKU_MAP_BOUNDS;
  return [((lng - g.lon0) * g.kx * 111320) / g.unit, ((g.lat1 - lat) * 111320) / g.unit];
}

export function isInsideShinjukuMap(lat: number, lng: number): boolean {
  const [x, y] = shinjukuMapPoint(lat, lng);
  return x >= 0 && x <= SHINJUKU_MAP_BOUNDS.width && y >= 0 && y <= SHINJUKU_MAP_BOUNDS.height;
}

/**
 * 운영 설정 다듬기 + 검사. 접두어 · 급여 코드는 영문 · 숫자 1~8자(빈칸 = null).
 * 방식이 `raw`(방 이름 그대로)면 접두어는 쓰이지 않으니 null 로 저장한다.
 */
export function normalizeBuildingOperations(
  raw: unknown,
): { ok: true; patch: BuildingOperationsPatch } | { ok: false; error: BuildingFieldError } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "operations" };
  const input = raw as Partial<Record<keyof BuildingOperationsInput, unknown>>;
  if (typeof input.operationalExcluded !== "boolean" || typeof input.checkinEnabled !== "boolean") return { ok: false, error: "operations" };
  if (!isRoomCodeStyle(input.roomCodeStyle)) return { ok: false, error: "operations" };
  if (typeof input.roomCodePrefix !== "string" || typeof input.payrollSummaryCode !== "string") return { ok: false, error: "operations" };

  const prefix = input.roomCodeStyle === "raw" ? null : trimOrNull(input.roomCodePrefix);
  if (prefix && !BUILDING_CODE_RE.test(prefix)) return { ok: false, error: "room_code_prefix" };
  const payroll = trimOrNull(input.payrollSummaryCode);
  if (payroll && !BUILDING_CODE_RE.test(payroll)) return { ok: false, error: "payroll_code" };

  return {
    ok: true,
    patch: {
      operational_excluded: input.operationalExcluded,
      checkin_enabled: input.checkinEnabled,
      room_code_style: input.roomCodeStyle,
      room_code_prefix: prefix,
      payroll_summary_code: payroll,
    },
  };
}

/** 칸 다듬기 + 검사. 좌표는 직접 넣은 값이 있으면 그것, 없으면 지도 링크에서 읽은 값. */
export function normalizeBuildingInput(raw: unknown): { ok: true; patch: BuildingPatch } | { ok: false; error: BuildingFieldError } {
  if (!raw || typeof raw !== "object") return { ok: false, error: "name_required" };
  const input = raw as Partial<BuildingFormInput>;
  const names = input.names ?? { ko: "", ja: "", en: "" };
  const name_ko = trimOrNull(names.ko);
  const name_ja = trimOrNull(names.ja);
  const name_en = trimOrNull(names.en);
  if (!name_ko && !name_ja && !name_en) return { ok: false, error: "name_required" };
  if ([name_ko, name_ja, name_en].some((n) => n && n.length > NAME_MAX)) return { ok: false, error: "name_long" };

  if (input.kind !== "hotel" && input.kind !== "house") return { ok: false, error: "kind" };

  const map_url = trimOrNull(input.mapUrl);
  if (map_url && (!/^https:\/\/\S+$/.test(map_url) || map_url.length > MAP_URL_MAX)) return { ok: false, error: "map_url" };

  const latRaw = typeof input.lat === "string" ? input.lat : "";
  const lngRaw = typeof input.lng === "string" ? input.lng : "";
  const lat = parseCoordinate(latRaw, -90, 90);
  const lng = parseCoordinate(lngRaw, -180, 180);
  if (lat === "bad" || lng === "bad" || (lat === null) !== (lng === null)) return { ok: false, error: "coords" };
  const coords = lat !== null && lng !== null ? { lat, lng } : parseMapCoordinates(map_url);

  const addresses = input.addresses ?? { ko: "", ja: "", en: "" };
  const address_ko = trimOrNull(addresses.ko);
  const address_ja = trimOrNull(addresses.ja);
  const address_en = trimOrNull(addresses.en);
  if ([address_ko, address_ja, address_en].some((a) => a && a.length > ADDRESS_MAX)) return { ok: false, error: "address_long" };

  // 운영 설정은 보냈을 때만 — 안 보낸 요청은 그 칸을 그대로 둔다.
  let operations: BuildingOperationsPatch | null = null;
  if (input.operations !== undefined) {
    const normalized = normalizeBuildingOperations(input.operations);
    if (!normalized.ok) return normalized;
    operations = normalized.patch;
  }

  return {
    ok: true,
    patch: {
      name_ko,
      name_ja,
      name_en,
      kind: input.kind,
      map_url,
      lat: coords?.lat ?? null,
      lng: coords?.lng ?? null,
      address_ko,
      address_ja,
      address_en,
      ...(operations ?? {}),
    },
  };
}

/** DB 오류를 화면 오류로 — 겹침(23505)은 어느 유일 제약인지 이름으로 가른다. 모르는 제약이면 그냥 저장 실패. */
export type BuildingDbErrorKind = "duplicate_name" | "duplicate_key" | "invalid" | "save_failed";

export function buildingDbError(error: { code?: string | null; message?: string | null; details?: string | null } | null | undefined): BuildingDbErrorKind {
  const code = error?.code;
  if (code === "23505") {
    const text = `${error?.message ?? ""} ${error?.details ?? ""}`;
    if (text.includes("buildings_org_canonical_unique")) return "duplicate_name";
    if (text.includes("buildings_org_key_unique")) return "duplicate_key";
    return "save_failed";
  }
  if (code === "23514" || code === "22P02") return "invalid";
  return "save_failed";
}

/** 기준 이름 — 만들 때 한 번 정하고 바꾸지 않는다. 한국어 → 일본어 → 영어 중 처음 있는 이름. */
export function canonicalNameFor(patch: Pick<BuildingPatch, "name_ko" | "name_ja" | "name_en">): string {
  return (patch.name_ko ?? patch.name_ja ?? patch.name_en ?? "").trim();
}

/** 키 추천 — 영어(없으면 다른) 이름을 소문자 · 숫자 · _ 로. 못 만들면 빈 문자열(직접 입력). */
export function suggestBuildingKey(names: Partial<LocaleTriple>, taken: ReadonlySet<string> = new Set()): string {
  const source = [names.en, names.ja, names.ko].find((n) => n && /[a-z0-9]/i.test(n)) ?? "";
  const base = source
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40)
    .replace(/_+$/g, "");
  if (!base) return "";
  if (!taken.has(base)) return base;
  for (let n = 2; n < 100; n += 1) {
    const suffix = `_${n}`;
    const candidate = `${base.slice(0, 40 - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
  return "";
}

/** 활성 건물 순서 저장값 — 10, 20, 30 …(사이에 끼울 자리를 남긴다). */
export function sortOrderFor(index: number): number {
  return (index + 1) * 10;
}

/** 순서 바꾸기 요청이 지금 활성 건물 묶음과 정확히 같은가(빠짐 · 더함 · 겹침 없음). */
export function isSameIdSet(requested: readonly string[], current: readonly string[]): boolean {
  if (requested.length !== current.length) return false;
  const set = new Set(requested);
  if (set.size !== requested.length) return false;
  return current.every((id) => set.has(id));
}

/** 목록 안에서 한 칸 옮기기(위로 · 아래로 · 맨 위로 · 끌기). 범위 밖이면 그대로. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length) return [...list];
  const target = Math.max(0, Math.min(list.length - 1, to));
  if (target === from) return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(target, 0, item);
  return next;
}

export type AutoLinkProperty = { id: string; name: string };
export type AutoLinkLine = { propertyId: string; propertyName: string; buildingId: string | null };

/**
 * 자동 연결 계획 — 연결 안 된 숙소마다 이름이 비슷한 **활성** 건물(카탈로그 찾기 규칙과 같음). 못 찾으면 buildingId = null(그대로 둠).
 * 미리 보기(화면)와 실행(서버)이 같은 함수를 부른다 — 실행은 서버에서 다시 계산해 미리 본 것과 다르면 `stale`.
 */
export function planAutoLink(unlinked: readonly AutoLinkProperty[], buildings: readonly BuildingRecord[]): AutoLinkLine[] {
  const catalog = indexBuildingCatalog(buildings.filter((b) => b.status === "active"));
  return unlinked.map((property) => ({
    propertyId: property.id,
    propertyName: property.name,
    buildingId: catalog.lookup(property.name)?.id ?? null,
  }));
}

/** 계획에서 실제로 붙일 짝만(건물을 찾은 줄). 정렬해서 비교하기 쉽게. */
export function autoLinkPairs(lines: readonly AutoLinkLine[]): { propertyId: string; buildingId: string }[] {
  return lines
    .filter((line): line is AutoLinkLine & { buildingId: string } => line.buildingId !== null)
    .map((line) => ({ propertyId: line.propertyId, buildingId: line.buildingId }))
    .sort((a, b) => a.propertyId.localeCompare(b.propertyId));
}

const pairKey = (p: { propertyId: string; buildingId: string }) => `${p.propertyId}>${p.buildingId}`;

/** 같은 숙소가 두 번 들어 있는가(미리 보기 짝은 숙소마다 하나뿐이다 — 겹치면 거절). */
export function hasDuplicateProperty(pairs: readonly { propertyId: string }[]): boolean {
  return new Set(pairs.map((p) => p.propertyId)).size !== pairs.length;
}

/** 미리 본 짝 = 실행할 짝 — 정렬한 키 목록이 한 칸도 빠짐없이 같아야 한다(겹친 짝 · 빠진 짝 모두 다르다고 본다). */
export function samePairs(
  a: readonly { propertyId: string; buildingId: string }[],
  b: readonly { propertyId: string; buildingId: string }[],
): boolean {
  if (a.length !== b.length) return false;
  const left = a.map(pairKey).sort();
  const right = b.map(pairKey).sort();
  return left.every((key, index) => key === right[index]);
}

export type OrderSnapshotEntry = { id: string; sortOrder: number };

/**
 * 순서 저장 전 확인 — 화면이 본 순서(id → sort_order)가 지금 DB 와 똑같은가. 하나라도 다르면 그사이 누가 바꾼 것(`stale`).
 */
export function sameOrderSnapshot(seen: readonly OrderSnapshotEntry[], current: readonly OrderSnapshotEntry[]): boolean {
  if (seen.length !== current.length) return false;
  const now = new Map(current.map((row) => [row.id, row.sortOrder] as const));
  if (new Set(seen.map((row) => row.id)).size !== seen.length) return false;
  return seen.every((row) => now.get(row.id) === row.sortOrder);
}

/**
 * 순서 겹침 고치기 계획 — 활성 건물 중 sort_order 가 같은 줄이 있으면(동시에 만들기 · 복원 · 순서 저장) 지금 순서
 * (sort_order → 기준 이름 → id)를 그대로 두고 10, 20 … 으로 다시 매긴다. 겹침이 없으면 빈 목록(아무것도 안 함).
 */
export function orderRepairPlan(rows: readonly { id: string; sortOrder: number; name: string }[]): OrderSnapshotEntry[] {
  const values = rows.map((row) => row.sortOrder);
  if (new Set(values).size === values.length) return [];
  return [...rows]
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .map((row, index) => ({ id: row.id, sortOrder: sortOrderFor(index), before: row.sortOrder }))
    .filter((row) => row.before !== row.sortOrder)
    .map(({ id, sortOrder }) => ({ id, sortOrder }));
}
