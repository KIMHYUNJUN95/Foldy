import { describe, expect, it } from "vitest";

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { buildingMapPlaces, hasBuildingMapPlaces, mapLabelNudges } from "@/components/calendar/building-map/map-places-model";
import type { BuildingRecord } from "@/lib/buildings/catalog-model";
import { TEST_BUILDING_CATALOG, TEST_BUILDING_RECORDS } from "./fixtures/building-catalog";

// 건물 지도 자리 — 회사 카탈로그에서(0-D ②). 좌표 있는 활성 건물만, 하나라도 신주쿠 밖이면 지도 없음.
const located = TEST_BUILDING_RECORDS.filter((b) => b.location !== null);

function withBuilding(over: Partial<BuildingRecord>): BuildingRecord[] {
  return [...TEST_BUILDING_RECORDS, { ...located[0], id: "x", key: "x", canonicalName: "X", ...over }];
}

describe("buildingMapPlaces", () => {
  it("빈 회사 — 자리 없음(지도 숨김)", () => {
    expect(buildingMapPlaces([]).size).toBe(0);
  });

  it("좌표 있는 활성 건물만 선다", () => {
    const places = buildingMapPlaces(TEST_BUILDING_RECORDS);
    expect(places.size).toBe(located.filter((b) => b.status === "active").length);
    for (const b of TEST_BUILDING_RECORDS.filter((r) => r.location === null)) expect(places.has(b.canonicalName)).toBe(false);
  });

  it("좌표 없는 건물은 목록에만 — 지도는 그대로", () => {
    const places = buildingMapPlaces(withBuilding({ location: null }));
    expect(places.has("X")).toBe(false);
    expect(places.size).toBeGreaterThan(0);
  });

  it("보관한 건물은 지도에 서지 않는다", () => {
    expect(buildingMapPlaces(withBuilding({ status: "archived" })).has("X")).toBe(false);
  });

  it("한 건물이라도 신주쿠 밖이면 지도를 통째로 숨긴다", () => {
    const osaka = withBuilding({ location: { lat: 34.6937, lng: 135.5023 } });
    expect(buildingMapPlaces(osaka).size).toBe(0);
  });

  it("이름표 보정은 map_style.labelNudge 에서", () => {
    const places = buildingMapPlaces(withBuilding({ mapStyle: { ...located[0].mapStyle, labelNudge: [4, -2] } }));
    expect(mapLabelNudges(places).X).toEqual([4, -2]);
  });
});

describe("hasBuildingMapPlaces — 대시보드 지도 카드 판정(서버)", () => {
  const first = located.find((b) => b.status === "active")!;

  it("지도 자리가 있는 건물이 하나라도 있으면 true", () => {
    expect(hasBuildingMapPlaces(TEST_BUILDING_CATALOG, ["없는 건물", first.canonicalName])).toBe(true);
  });

  it("빈 회사 · 빈 목록 · 모르는 이름만이면 false", () => {
    expect(hasBuildingMapPlaces(TEST_BUILDING_CATALOG, [])).toBe(false);
    expect(hasBuildingMapPlaces(TEST_BUILDING_CATALOG, ["없는 건물"])).toBe(false);
    expect(hasBuildingMapPlaces({ all: [], lookup: () => null }, [first.canonicalName])).toBe(false);
  });
});

// 회귀(0-D ② 독립 검사): 서버 컴포넌트가 클라이언트 훅 모듈을 불러 /admin 이 「useBuildingCatalog() from the server」 로 깨졌다.
// "use client" 가 없는 파일은 훅 모듈(map-places · building-names)에서 훅을 가져오지 않는다 — 공급자(`BuildingNamesProvider`)만 허용.
describe("서버 파일은 건물 훅을 가져오지 않는다", () => {
  const HOOK_MODULE = /import\s*\{([^}]*)\}\s*from\s*"@\/components\/(?:shared\/building-names|calendar\/building-map\/map-places)"/g;
  function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (name === "__tests__" || name === "node_modules") continue;
      if (statSync(full).isDirectory()) walk(full, out);
      else if (/\.(tsx?|mts)$/.test(name)) out.push(full);
    }
    return out;
  }

  it("dashboard-home(서버 컴포넌트)을 포함해 위반 없음", () => {
    const offenders: string[] = [];
    for (const file of walk(join(process.cwd(), "src"))) {
      const text = readFileSync(file, "utf8");
      if (/^\s*["']use client["']/.test(text)) continue;
      for (const m of text.matchAll(HOOK_MODULE)) {
        const names = m[1].split(",").map((n) => n.trim().replace(/^type\s+/, "")).filter(Boolean);
        const hooks = names.filter((n) => /^use[A-Z]/.test(n));
        if (hooks.length) offenders.push(`${file}: ${hooks.join(", ")}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("대시보드 홈은 판정을 prop 으로 받는다", () => {
    const text = readFileSync(join(process.cwd(), "src/components/admin/dashboard-home.tsx"), "utf8");
    expect(text).not.toMatch(/useBuildingMapPlaces|useBuildingCatalog/);
    expect(text).toMatch(/hasMapPlaces/);
  });
});
