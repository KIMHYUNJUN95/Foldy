/**
 * 채널이 주는 편의시설 코드 → 편의시설 항목(docs/product/51a §10-18). 순수 표 · 규칙만 — DB · 네트워크 · 모델을 모른다.
 *
 * 두 곳 모두 코드 목록을 공개하지 않는다. 그래서 **실제 응답에서 확인한 코드만** 적는다(2026-12-24). 모르는 에어비앤비 이름은 예전처럼
 * AI 가 맞추고, 모르는 Beds24 코드는 항목 키와 글자 그대로 같을 때만 받는다(예: `MICROWAVE` = `microwave`). 나머지는 미확인으로 둔다.
 */
import type { KbEquipmentKindKey } from "@/lib/kb-equipment-i18n";

type AirbnbCode = { kind: KbEquipmentKindKey; /** 없다고 해도 항목이 없는 것은 아닌 이름(예: 소형 냉장고) — 있음일 때만 쓴다. */ presentOnly?: true } | null;

/** `null` = 비슷해 보여도 어느 항목도 아닌 이름(AI 에도 묻지 않는다). */
const AIRBNB: Readonly<Record<string, AirbnbCode>> = {
  ELEVATOR: { kind: "elevator" },
  FREE_PARKING: { kind: "parking", presentOnly: true },
  PAID_PARKING_ON_PREMISES: { kind: "parking", presentOnly: true },
  PAID_PARKING: null,
  LUGGAGE_DROPOFF_ALLOWED: { kind: "luggage_storage" },
  POOL: { kind: "pool" },
  BBQ_AREA: { kind: "bbq" },
  KITCHEN: { kind: "kitchen" },
  KITCHENETTE: { kind: "kitchen", presentOnly: true },
  REFRIGERATOR: { kind: "refrigerator" },
  MINI_FRIDGE: { kind: "refrigerator", presentOnly: true },
  FREEZER: { kind: "freezer" },
  MICROWAVE: { kind: "microwave" },
  STOVE: { kind: "stove" },
  RICE_MAKER: { kind: "rice_cooker" },
  HOT_WATER_KETTLE: { kind: "kettle" },
  COFFEE_MAKER: { kind: "coffee_maker" },
  COFFEE: null,
  DISHES_AND_SILVERWARE: { kind: "cookware", presentOnly: true },
  COOKING_BASICS: { kind: "cookware", presentOnly: true },
  BATHTUB: { kind: "bathtub" },
  BABY_BATH: null,
  BIDET: { kind: "bidet" },
  HAIR_DRYER: { kind: "hair_dryer" },
  SHAMPOO: { kind: "toiletries", presentOnly: true },
  BODY_SOAP: { kind: "toiletries", presentOnly: true },
  SHOWER_GEL: { kind: "toiletries", presentOnly: true },
  CONDITIONER: null,
  // 에어비앤비의 「필수품목」 = 수건 · 침대 시트 · 비누 · 화장지.
  ESSENTIALS: { kind: "towels", presentOnly: true },
  WASHER: { kind: "washer" },
  DRYER: { kind: "dryer" },
  LAUNDROMAT_NEARBY: null,
  CLOTHES_DRYING_RACK: { kind: "drying_rack" },
  IRON: { kind: "iron" },
  AC: { kind: "air_conditioning" },
  HEATING: { kind: "heating" },
  TV: { kind: "tv" },
  TV_NETFLIX: { kind: "netflix" },
  WIRELESS_INTERNET: { kind: "wifi", presentOnly: true },
  // 객실에 두고 쓰는 휴대용 와이파이도 와이파이다.
  POCKET_WIFI: { kind: "wifi", presentOnly: true },
  LAPTOP_FRIENDLY_WORKSPACE: { kind: "desk" },
  PATIO_OR_BELCONY: { kind: "balcony" },
  EXTRA_PILLOWS_AND_BLANKETS: { kind: "extra_bedding" },
  BED_LINENS: null,
  HANGERS: null,
  SMOKE_DETECTOR: { kind: "smoke_detector" },
  CARBON_MONOXIDE_DETECTOR: { kind: "co_detector" },
  FIRE_EXTINGUISHER: { kind: "fire_extinguisher" },
  CRIB: { kind: "crib" },
  HIGH_CHAIR: { kind: "high_chair" },
};

/**
 * 코드 표로 정해지는 에어비앤비 이름인가. 표에 있어도 회사의 항목 목록(`keys`)에 그 항목이 없으면(회사가 같은 이름을 직접 추가함)
 * 아니라고 본다 — 그 이름은 AI 가 회사 항목에 맞춘다.
 */
export function isCodedAirbnbName(name: string, keys: ReadonlySet<string>): boolean {
  const id = name.toUpperCase();
  if (!Object.hasOwn(AIRBNB, id)) return false;
  const code = AIRBNB[id];
  return code === null || keys.has(code.kind);
}

export function codedAirbnbMatches(amenities: ReadonlyArray<{ name: string; present: boolean }>, keys: ReadonlySet<string>): Array<{ name: string; kind: string }> {
  return amenities.flatMap(({ name, present }) => {
    const id = name.toUpperCase();
    const code = Object.hasOwn(AIRBNB, id) ? AIRBNB[id] : null;
    return code && keys.has(code.kind) && (present || !code.presentOnly) ? [{ name, kind: code.kind }] : [];
  });
}

const BEDS24: Readonly<Record<string, KbEquipmentKindKey>> = {
  SHAMPOO: "toiletries",
  DISHES_UTENSILS: "cookware",
  BATH_COMBO_TUB_SHOWER: "bathtub",
};

/** Beds24 코드 하나 → 항목 키. 모르는 코드는 null. */
export function beds24CodeKind(code: string, keys: ReadonlySet<string>): string | null {
  const id = code.trim().toUpperCase();
  const kind = Object.hasOwn(BEDS24, id) ? BEDS24[id] : id.toLowerCase();
  return keys.has(kind) ? kind : null;
}

/** 숙소 하나 또는 객실 하나에 적힌 코드. `externalRoomId` null = 숙소 전체. */
export type Beds24FeatureRow = { externalPropertyId: string; externalRoomId: string | null; codes: string[] };

const idOf = (value: unknown): string | null => {
  const text = typeof value === "number" && Number.isSafeInteger(value) ? String(value) : typeof value === "string" ? value.trim() : "";
  return /^\d{1,24}$/.test(text) ? text : null;
};
const codesOf = (value: unknown): string[] =>
  Array.isArray(value) ? [...new Set(value.flat(2).filter((code): code is string => typeof code === "string" && /^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(code.trim())).map((code) => code.trim().toUpperCase()))] : [];

/** `GET /properties?includeAllRooms=true` 응답에서 번호와 `featureCodes` 만 — 같은 응답의 주소 · 연락처 · 요금 · 안내 글은 읽지 않는다. */
export function readBeds24Features(json: unknown): Beds24FeatureRow[] {
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  const out: Beds24FeatureRow[] = [];
  for (const property of data as Array<{ id?: unknown; featureCodes?: unknown; roomTypes?: unknown } | null>) {
    const externalPropertyId = idOf(property?.id);
    if (!property || !externalPropertyId) continue;
    out.push({ externalPropertyId, externalRoomId: null, codes: codesOf(property.featureCodes) });
    for (const room of Array.isArray(property.roomTypes) ? (property.roomTypes as Array<{ id?: unknown; featureCodes?: unknown } | null>) : []) {
      const externalRoomId = idOf(room?.id);
      if (externalRoomId) out.push({ externalPropertyId, externalRoomId, codes: codesOf(room?.featureCodes) });
    }
  }
  return out;
}

/**
 * Beds24 코드 → 넣을 값. Beds24 는 있는 것만 적으므로 값은 늘 「있음」이다(없음을 지어내지 않는다).
 * 객실에 적힌 코드 → 그 객실의 객실 항목. 숙소에 적힌 코드 → **건물 항목만**(어느 객실의 세탁기인지 알 수 없다).
 */
export function planBeds24Findings(input: {
  rows: readonly Beds24FeatureRow[];
  kinds: ReadonlyArray<{ key: string; level: "building" | "room" }>;
  properties: ReadonlyArray<{ externalPropertyId: string; buildingId: string }>;
  /** `roomIds` = 같은 실제 객실의 모든 판매 유닛. */
  rooms: ReadonlyArray<{ externalPropertyId: string; externalRoomId: string; roomIds: readonly string[] }>;
}): Array<{ kindKey: string; value: "present"; quote: string; buildingId: string | null; roomId: string | null }> {
  const keys = new Set(input.kinds.map((kind) => kind.key));
  const levelOf = new Map(input.kinds.map((kind) => [kind.key, kind.level]));
  const buildingOf = new Map(input.properties.map((property) => [property.externalPropertyId, property.buildingId]));
  const roomsOf = new Map(input.rooms.map((room) => [`${room.externalPropertyId}/${room.externalRoomId}`, room.roomIds]));
  const out = new Map<string, { kindKey: string; value: "present"; quote: string; buildingId: string | null; roomId: string | null }>();
  for (const row of input.rows) {
    for (const code of row.codes) {
      const kindKey = beds24CodeKind(code, keys);
      if (!kindKey) continue;
      const level = levelOf.get(kindKey);
      if (row.externalRoomId === null) {
        const buildingId = buildingOf.get(row.externalPropertyId);
        if (level === "building" && buildingId) out.set(`${kindKey}/${buildingId}`, { kindKey, value: "present", quote: code, buildingId, roomId: null });
      } else if (level === "room") {
        for (const roomId of roomsOf.get(`${row.externalPropertyId}/${row.externalRoomId}`) ?? []) out.set(`${kindKey}/${roomId}`, { kindKey, value: "present", quote: code, buildingId: null, roomId });
      }
    }
  }
  return [...out.values()];
}
