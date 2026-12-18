import { expect, it, vi } from "vitest";
import { buildDashboardBuildingMap } from "@/lib/admin-building-map";
import { indexBuildingCatalog } from "@/lib/buildings/catalog-model";
import { TEST_BUILDING_RECORDS } from "./fixtures/building-catalog";

vi.mock("server-only", () => ({}));

it("모형 단지는 좌표가 없거나 지도 밖인 활성 건물을 포함하고 보관·미등록 건물은 제외한다", () => {
  const [a, b, c] = TEST_BUILDING_RECORDS;
  const buildings = indexBuildingCatalog([
    { ...a, location: null },
    { ...b, location: { lat: 37, lng: 127 } },
    { ...c, status: "archived" },
  ]);
  const catalog = [a.canonicalName, b.canonicalName, c.canonicalName, "Unlisted"].map((propertyName, i) => ({
    propertyName, roomLabel: "101", canonicalRoomLabel: "101", displayRoomLabel: "101",
    roomId: String(i), propertyId: String(i), externalRoomId: null,
  }));
  const data = buildDashboardBuildingMap({ catalog, reservations: [] }, [], "2026-12-18", {}, buildings);
  expect(data.buildings.map(row => row.property)).toEqual([a.canonicalName, b.canonicalName]);
});

it("보관된 건물의 정비를 이름 앞부분이 같은 활성 건물에 합산하지 않는다", () => {
  const [a, b] = TEST_BUILDING_RECORDS;
  const buildings = indexBuildingCatalog([
    { ...a, canonicalName: "Park" },
    { ...b, canonicalName: "Park Annex", status: "archived" },
  ]);
  const catalog = ["Park", "Park Annex"].map((propertyName, i) => ({
    propertyName, roomLabel: "101", canonicalRoomLabel: "101", displayRoomLabel: "101",
    roomId: String(i), propertyId: String(i), externalRoomId: null,
  }));
  const sessions = [{
    id: "archived", room_label: "Park Annex 102", cleaning_date: "2026-12-18",
    status: "completed", completed_at: "2026-12-18T03:00:00Z",
  } as Parameters<typeof buildDashboardBuildingMap>[1][number]];
  const data = buildDashboardBuildingMap({ catalog, reservations: [] }, sessions, "2026-12-18", {}, buildings);
  expect(data.feed).toEqual([]);
  expect(data.buildings).toMatchObject([{ property: "Park", cleanTotal: 0 }]);
});
