import { describe, expect, it } from "vitest";
import { buildingKeyOf as keyOf, cleaningBuildingOrder } from "@/components/admin/cleaning/cleaning-console-data";
import { indexBuildingCatalog } from "@/lib/buildings/catalog-model";
import {
  getDisplayRoomLabel,
  isExcludedOperationalProperty,
  physicalRoomKeyOfSessionLabel,
} from "@/lib/room-label-normalization";
import {
  TEST_BUILDING_CATALOG,
  TEST_BUILDING_ORDER as CALENDAR_BUILDING_ORDER,
  TEST_BUILDING_RECORDS,
  TEST_CANONICAL_TO_KEY as CANONICAL_TO_BUILDING_KEY,
} from "./fixtures/building-catalog";

const BUILDING_ORDER = cleaningBuildingOrder(TEST_BUILDING_CATALOG);
const buildingKeyOf = (name: string) => keyOf(name, TEST_BUILDING_CATALOG);

/**
 * 청소 콘솔(대시보드) · 모바일 청소의 건물 순서 = 예약 캘린더 순서(2026-10-15).
 * 스테이아리가 `BUILDING_ORDER` 에 없어 대시보드 오늘 현황에서 통째로 사라졌던 회귀를 막는다. docs/product/07-cleaning-workflow.md
 */
describe("cleaning building order", () => {
  const operational = CALENDAR_BUILDING_ORDER.filter((name) => !isExcludedOperationalProperty(name));

  it("follows the reservation calendar order (operational buildings only)", () => {
    expect(BUILDING_ORDER).toEqual(operational.map((name) => CANONICAL_TO_BUILDING_KEY[name]));
  });

  it("includes STAY ARI right after Kabukicho", () => {
    expect(BUILDING_ORDER.indexOf("stay_ari")).toBe(BUILDING_ORDER.indexOf("kabukicho") + 1);
    expect(buildingKeyOf("STAY ARI Apartment Hotel")).toBe("stay_ari");
  });

  it("never returns a key the console cannot draw — unknown or non-operational buildings fall to the 'other' group", () => {
    expect(buildingKeyOf("사노")).toBeNull();
    expect(buildingKeyOf("New Building")).toBeNull();
    // 정규 이름과 똑같을 때만 — 방 라벨 · 다른 이름은 「기타」(전과 같은 규칙, 0-D ② 독립 검사 6번).
    const first = TEST_BUILDING_CATALOG.list.find((b) => !isExcludedOperationalProperty(b.canonicalName))!;
    expect(buildingKeyOf(first.canonicalName)).toBe(first.key);
    expect(buildingKeyOf(`${first.canonicalName} 999`)).toBeNull();
    expect(buildingKeyOf(first.key)).toBeNull();
    for (const name of operational) expect(BUILDING_ORDER).toContain(buildingKeyOf(name));
  });

  it("shows STAY ARI rooms as numbers only", () => {
    expect(getDisplayRoomLabel("STAY ARI Apartment Hotel", "O103")).toBe("103");
  });
});

describe("cleaning building order — 회사 카탈로그(0-D ②)", () => {
  it("빈 회사는 건물 칸이 없고, 모든 이름이 「기타」로 간다", () => {
    const empty = indexBuildingCatalog([]);
    expect(cleaningBuildingOrder(empty)).toEqual([]);
    expect(keyOf("아라키초A", empty)).toBeNull();
  });

  it("보관 건물은 순서에서 빠지고 「기타」(이름 그대로)로 간다", () => {
    const archived = indexBuildingCatalog(
      TEST_BUILDING_RECORDS.map((b) => (b.key === "kabukicho" ? { ...b, status: "archived" as const } : b)),
    );
    expect(cleaningBuildingOrder(archived)).not.toContain("kabukicho");
    expect(keyOf("가부키초", archived)).toBeNull();
    expect(keyOf("아라키초A", archived)).toBe("arakicho_a");
  });

  it("다른 회사의 건물은 이 회사 키가 되지 않는다", () => {
    const other = indexBuildingCatalog([
      { ...TEST_BUILDING_RECORDS[0], id: "x", key: "harbor", canonicalName: "Harbor House", names: { ko: null, ja: null, en: "Harbor House" } },
    ]);
    expect(keyOf("아라키초A", other)).toBeNull();
    expect(keyOf("Harbor House", TEST_BUILDING_CATALOG)).toBeNull();
    expect(cleaningBuildingOrder(other)).toEqual(["harbor"]);
  });
});

describe("physicalRoomKeyOfSessionLabel", () => {
  it("folds the Arakicho dual accounts into one physical room (10/15 401 start rejected)", () => {
    const room = physicalRoomKeyOfSessionLabel("아라키초A 401");
    expect(room).not.toBeNull();
    expect(physicalRoomKeyOfSessionLabel("아라키초A 401_2_2")).toBe(room);
    expect(physicalRoomKeyOfSessionLabel("아라키초A 402_2")).toBe(physicalRoomKeyOfSessionLabel("아라키초A 402"));
    expect(physicalRoomKeyOfSessionLabel("아라키초A 402")).not.toBe(room);
  });

  it("keeps other buildings one-to-one and rejects unknown buildings", () => {
    expect(physicalRoomKeyOfSessionLabel("STAY ARI Apartment Hotel O103")).not.toBe(
      physicalRoomKeyOfSessionLabel("STAY ARI Apartment Hotel O104"),
    );
    expect(physicalRoomKeyOfSessionLabel("오쿠보A")).not.toBeNull();
    expect(physicalRoomKeyOfSessionLabel("어딘가 101")).toBeNull();
  });
});
