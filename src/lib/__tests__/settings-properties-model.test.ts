import { describe, expect, it } from "vitest";

import {
  BUILDING_KEY_RE,
  SHINJUKU_MAP_BOUNDS,
  autoLinkPairs,
  buildingDbError,
  hasDuplicateProperty,
  isInsideShinjukuMap,
  isSameIdSet,
  moveItem,
  normalizeBuildingInput,
  orderRepairPlan,
  parseMapCoordinates,
  planAutoLink,
  sameOrderSnapshot,
  samePairs,
  shinjukuMapPoint,
  suggestBuildingKey,
} from "@/app/admin/settings/properties/properties-model";
import { SHINJUKU_GEO, geoToMap } from "@/components/calendar/building-map/shinjuku-geo";
import type { BuildingRecord } from "@/lib/buildings/catalog-model";

// 설정 › 숙소 정보(0-D ④) 순수 규칙. 예시 건물 · 숙소 이름은 가짜(어느 회사 것도 아님).

function building(id: string, key: string, canonicalName: string, en: string | null, status: "active" | "archived" = "active"): BuildingRecord {
  return {
    id,
    key,
    canonicalName,
    names: { ko: canonicalName, ja: null, en },
    sortOrder: 10,
    kind: "hotel",
    status,
    address: { ko: null, ja: null, en: null },
    mapUrl: null,
    location: null,
    mapStyle: {},
    timezone: "Asia/Tokyo",
    countryCode: "JP",
    guestKeyboxVisible: false,
    operationalExcluded: false,
    checkinEnabled: false,
    roomCodeStyle: "raw",
    roomCodePrefix: null,
    payrollSummaryCode: null,
    nameAliases: [],
    guestLinkId: key,
    wholeUnit: false,
    roomLabelAliases: {},
    extraNames: {},
  };
}

describe("건물 키", () => {
  it("소문자 · 숫자 · _ 만, 1~40자", () => {
    expect(BUILDING_KEY_RE.test("maple_house_2")).toBe(true);
    expect(BUILDING_KEY_RE.test("Maple")).toBe(false);
    expect(BUILDING_KEY_RE.test("maple-house")).toBe(false);
    expect(BUILDING_KEY_RE.test("")).toBe(false);
    expect(BUILDING_KEY_RE.test("a".repeat(41))).toBe(false);
  });

  it("추천은 영어 이름에서, 겹치면 _2", () => {
    expect(suggestBuildingKey({ en: "Maple House A" })).toBe("maple_house_a");
    expect(suggestBuildingKey({ en: "Maple House A" }, new Set(["maple_house_a"]))).toBe("maple_house_a_2");
    expect(suggestBuildingKey({ ko: "단풍집" })).toBe("");
  });
});

describe("지도 링크 → 좌표", () => {
  it("구글 장소 핀(!3d!4d)을 화면 가운데(@)보다 먼저", () => {
    expect(
      parseMapCoordinates("https://www.google.com/maps/place/X/@35.70,139.70,17z/data=!3m1!4b1!4m6!3m5!3d35.6938!4d139.7034"),
    ).toEqual({ lat: 35.6938, lng: 139.7034 });
  });
  it("@ 만 있으면 @", () => {
    expect(parseMapCoordinates("https://www.google.com/maps/@35.6895,139.6917,15z")).toEqual({ lat: 35.6895, lng: 139.6917 });
  });
  it("애플 지도 ll · q", () => {
    expect(parseMapCoordinates("https://maps.apple.com/?ll=35.6812,139.7671&q=Pin")).toEqual({ lat: 35.6812, lng: 139.7671 });
    expect(parseMapCoordinates("https://maps.google.com/?q=35.1,139.2")).toEqual({ lat: 35.1, lng: 139.2 });
  });
  it("인코딩된 쉼표도", () => {
    expect(parseMapCoordinates("https://maps.google.com/?q=35.1%2C139.2")).toEqual({ lat: 35.1, lng: 139.2 });
  });
  it("짧은 링크 · 빈값 · 범위 밖은 못 읽음", () => {
    expect(parseMapCoordinates("https://maps.app.goo.gl/AbCdEf")).toBeNull();
    expect(parseMapCoordinates("")).toBeNull();
    expect(parseMapCoordinates(null)).toBeNull();
    expect(parseMapCoordinates("https://maps.google.com/?q=95.0,139.2")).toBeNull();
  });
});

describe("신주쿠 지도 안인가 — geoToMap 과 같은 식", () => {
  it("숫자가 shinjuku-geo.ts 와 같다", () => {
    expect(SHINJUKU_MAP_BOUNDS.width).toBe(SHINJUKU_GEO.box[0]);
    expect(SHINJUKU_MAP_BOUNDS.height).toBe(SHINJUKU_GEO.box[1]);
    expect(SHINJUKU_MAP_BOUNDS.lon0).toBe(SHINJUKU_GEO.lon0);
    expect(SHINJUKU_MAP_BOUNDS.lat1).toBe(SHINJUKU_GEO.lat1);
    expect(SHINJUKU_MAP_BOUNDS.kx).toBe(SHINJUKU_GEO.kx);
    expect(SHINJUKU_MAP_BOUNDS.unit).toBe(SHINJUKU_GEO.unitMeters);
  });
  it("여러 점에서 좌표가 geoToMap 과 같다", () => {
    for (const [lat, lng] of [
      [35.6938, 139.7034],
      [35.7, 139.68],
      [35.65, 139.75],
      [34.69, 135.5],
    ]) {
      const [x, y] = shinjukuMapPoint(lat, lng);
      const [gx, gy] = geoToMap(lng, lat);
      expect(x).toBeCloseTo(gx, 9);
      expect(y).toBeCloseTo(gy, 9);
    }
  });
  it("신주쿠역 근처는 안, 오사카는 밖", () => {
    expect(isInsideShinjukuMap(35.6938, 139.7034)).toBe(true);
    expect(isInsideShinjukuMap(34.69, 135.5)).toBe(false);
  });
});

describe("칸 다듬기", () => {
  const base = { names: { ko: "", ja: "", en: "Maple" }, kind: "hotel", mapUrl: "", lat: "", lng: "", addresses: { ko: "", ja: "", en: "" } };
  it("이름 하나는 있어야", () => {
    expect(normalizeBuildingInput({ ...base, names: { ko: " ", ja: "", en: "" } })).toEqual({ ok: false, error: "name_required" });
  });
  it("지도 링크는 https 만", () => {
    expect(normalizeBuildingInput({ ...base, mapUrl: "javascript:alert(1)" })).toEqual({ ok: false, error: "map_url" });
  });
  it("직접 넣은 좌표가 링크보다 먼저, 한쪽만이면 오류", () => {
    const withBoth = normalizeBuildingInput({ ...base, mapUrl: "https://maps.google.com/?q=35.1,139.2", lat: "35.5", lng: "139.5" });
    expect(withBoth.ok && [withBoth.patch.lat, withBoth.patch.lng]).toEqual([35.5, 139.5]);
    const fromUrl = normalizeBuildingInput({ ...base, mapUrl: "https://maps.google.com/?q=35.1,139.2" });
    expect(fromUrl.ok && [fromUrl.patch.lat, fromUrl.patch.lng]).toEqual([35.1, 139.2]);
    expect(normalizeBuildingInput({ ...base, lat: "35.5" })).toEqual({ ok: false, error: "coords" });
  });
  it("종류는 hotel · house 만", () => {
    expect(normalizeBuildingInput({ ...base, kind: "castle" })).toEqual({ ok: false, error: "kind" });
  });
});

describe("순서", () => {
  it("moveItem — 위 · 아래 · 맨 위 · 범위 밖", () => {
    expect(moveItem(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(moveItem(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
    expect(moveItem(["a", "b", "c"], 0, 99)).toEqual(["b", "c", "a"]);
    expect(moveItem(["a", "b", "c"], 5, 0)).toEqual(["a", "b", "c"]);
  });
  it("isSameIdSet — 빠짐 · 겹침 · 더함은 거절", () => {
    expect(isSameIdSet(["b", "a"], ["a", "b"])).toBe(true);
    expect(isSameIdSet(["a", "a"], ["a", "b"])).toBe(false);
    expect(isSameIdSet(["a"], ["a", "b"])).toBe(false);
    expect(isSameIdSet(["a", "c"], ["a", "b"])).toBe(false);
  });
});

describe("자동 연결 계획", () => {
  const buildings = [
    building("b1", "maple", "메이플", "Maple House"),
    building("b2", "cedar", "시더", "Cedar Hotel"),
    building("b3", "old", "올드", "Old Inn", "archived"),
  ];
  it("이름이 비슷한 활성 건물에만, 보관 건물에는 안 붙인다", () => {
    const plan = planAutoLink(
      [
        { id: "p1", name: "Maple House" },
        { id: "p2", name: "Old Inn" },
        { id: "p3", name: "Something Else" },
      ],
      buildings,
    );
    expect(plan.find((l) => l.propertyId === "p1")?.buildingId).toBe("b1");
    expect(plan.find((l) => l.propertyId === "p2")?.buildingId).toBeNull();
    expect(plan.find((l) => l.propertyId === "p3")?.buildingId).toBeNull();
    expect(autoLinkPairs(plan)).toEqual([{ propertyId: "p1", buildingId: "b1" }]);
  });
  it("samePairs 는 순서와 상관없이 같은 짝인지", () => {
    expect(samePairs([{ propertyId: "a", buildingId: "x" }, { propertyId: "b", buildingId: "y" }], [{ propertyId: "b", buildingId: "y" }, { propertyId: "a", buildingId: "x" }])).toBe(true);
    expect(samePairs([{ propertyId: "a", buildingId: "x" }], [{ propertyId: "a", buildingId: "y" }])).toBe(false);
  });
});

describe("짝 비교 — 겹친 짝", () => {
  const a = { propertyId: "a", buildingId: "x" };
  const b = { propertyId: "b", buildingId: "y" };
  it("hasDuplicateProperty 는 같은 숙소가 두 번이면 true", () => {
    expect(hasDuplicateProperty([a, b])).toBe(false);
    expect(hasDuplicateProperty([a, { propertyId: "a", buildingId: "y" }])).toBe(true);
  });
  it("samePairs 는 개수까지 본다 — [a, a, b] 와 [a, b, b] 는 다르다", () => {
    expect(samePairs([a, a, b], [a, b, b])).toBe(false);
    expect(samePairs([a, b], [a, b, b])).toBe(false);
    expect(samePairs([b, a], [a, b])).toBe(true);
  });
});

describe("순서 스냅샷 · 같은 번호 다시 매기기", () => {
  it("sameOrderSnapshot — id 집합 · 번호가 모두 같아야 true", () => {
    const now = [
      { id: "1", sortOrder: 10 },
      { id: "2", sortOrder: 20 },
    ];
    expect(sameOrderSnapshot([...now].reverse(), now)).toBe(true);
    expect(sameOrderSnapshot([{ id: "1", sortOrder: 10 }, { id: "2", sortOrder: 30 }], now)).toBe(false);
    expect(sameOrderSnapshot([{ id: "1", sortOrder: 10 }], now)).toBe(false);
    expect(sameOrderSnapshot([{ id: "1", sortOrder: 10 }, { id: "1", sortOrder: 10 }], now)).toBe(false);
  });
  it("orderRepairPlan — 번호가 겹치지 않으면 아무것도 안 바꾼다", () => {
    expect(orderRepairPlan([{ id: "1", sortOrder: 10, name: "A" }, { id: "2", sortOrder: 20, name: "B" }])).toEqual([]);
  });
  it("orderRepairPlan — 겹치면 번호 → 이름 → id 순으로 10, 20 … 다시 매기고 바뀐 줄만 돌려준다", () => {
    const plan = orderRepairPlan([
      { id: "1", sortOrder: 10, name: "A" },
      { id: "3", sortOrder: 30, name: "Zed" },
      { id: "2", sortOrder: 30, name: "Bee" },
    ]);
    // A 10 · Bee 20 · Zed 30 — Zed 는 이미 30 이라 그대로, Bee 만 바뀐다.
    expect(plan).toEqual([{ id: "2", sortOrder: 20 }]);
  });
});

describe("DB 오류 → 화면 오류", () => {
  it("23505 는 제약 이름으로 이름 · 키를 가르고, 모르는 제약은 save_failed", () => {
    expect(buildingDbError({ code: "23505", message: 'violates unique constraint "buildings_org_canonical_unique"' })).toBe("duplicate_name");
    expect(buildingDbError({ code: "23505", details: "Key (organization_id, building_key)=… buildings_org_key_unique" })).toBe("duplicate_key");
    expect(buildingDbError({ code: "23505", message: 'violates unique constraint "something_else"' })).toBe("save_failed");
  });
  it("체크 · 형식 오류는 invalid, 그 밖은 save_failed", () => {
    expect(buildingDbError({ code: "23514" })).toBe("invalid");
    expect(buildingDbError({ code: "22P02" })).toBe("invalid");
    expect(buildingDbError({ code: "XX000" })).toBe("save_failed");
    expect(buildingDbError(null)).toBe("save_failed");
  });
});

describe("운영 설정 묶음 숨김(0-D ⑤ S2 — S3 · S4 가 켠다)", () => {
  const operations = { operationalExcluded: true, checkinEnabled: true, roomCodeStyle: "digits" as const, roomCodePrefix: "MP", payrollSummaryCode: "M2" };

  it("지금은 꺼져 있고, 꺼져 있으면 저장 요청에 싣지 않는다", async () => {
    const model = await import("@/app/admin/settings/properties/properties-model");
    expect(model.OPERATIONS_SETTINGS_VISIBLE).toBe(false);
    expect(model.operationsForSave(operations)).toBeUndefined();
    expect(model.operationsForSave(operations, true)).toEqual(operations);
  });

  it("화면은 보기 · 고치기 두 묶음 모두 같은 상수 뒤에서만 그린다", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync("src/app/admin/settings/properties/properties-console.tsx", "utf8");
    // 고치기 묶음(제목) · 보기 전용 묶음(첫 줄) 바로 앞에 상수 조건이 있다.
    expect(source).toMatch(/\{OPERATIONS_SETTINGS_VISIBLE && selection\.mode === "building" \? \(\s*<fieldset[^>]*>\s*<legend>\{copy\.opsTitle\}<\/legend>/);
    expect(source).toMatch(/\{OPERATIONS_SETTINGS_VISIBLE \? \(\s*<div className="pp-ro__grid">\s*<div>\s*<dt>\{copy\.opsExcluded\}<\/dt>/);
    // 운영 설정 글은 이 두 묶음 안에서만 쓴다.
    expect(source.match(/copy\.opsTitle/g)).toHaveLength(1);
    expect(source).toContain("operations: operationsForSave(current.operations)");
  });
});
