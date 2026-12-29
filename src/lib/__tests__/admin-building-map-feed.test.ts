import { expect, it, vi } from "vitest";
import { buildDashboardBuildingMap } from "@/lib/admin-building-map";
import { indexBuildingCatalog } from "@/lib/buildings/catalog-model";
import { TEST_BUILDING_RECORDS } from "./fixtures/building-catalog";

vi.mock("server-only", () => ({}));

// 「오늘의 건물」 소식의 시각 — DB 는 `+00:00`(소수 초는 있을 때만)로 주고 오늘의 시작은 `+09:00` 이라 글자로는 견줄 수 없다.
// PC 대시보드 · 모바일 웹 · 직원 앱이 모두 이 함수를 쓴다.
const TODAY = "2026-12-30";
const [building] = TEST_BUILDING_RECORDS;
const property = building.canonicalName;
type Source = Parameters<typeof buildDashboardBuildingMap>[0];
type Session = Parameters<typeof buildDashboardBuildingMap>[1][number];

function feedIds(bookings: Record<string, string>, cleanings: Record<string, string> = {}) {
  const reservations = Object.entries(bookings).map(([id, created_at]) => ({
    id, created_at, property_name: property, room_label: "101", source: "Airbnb",
    check_in_date: "2027-01-05", check_out_date: "2027-01-07", status: "confirmed", raw_payload: {},
  })) as Source["reservations"];
  const sessions = Object.entries(cleanings).map(([id, completed_at]) => ({
    id, room_label: `${property} 101`, cleaning_date: TODAY, status: "completed", completed_at,
  })) as Session[];
  const catalog = [{ propertyName: property, roomLabel: "101", canonicalRoomLabel: "101", displayRoomLabel: "101", roomId: "r", propertyId: "p", externalRoomId: null }];
  return buildDashboardBuildingMap({ catalog, reservations }, sessions, TODAY, {}, indexBuildingCatalog([building])).feed.map(({ id }) => id);
}

it("도쿄 새벽에 들어온 예약도 오늘 소식이다 — 어제 23:59 는 아니다", () => {
  expect(feedIds({
    dawn: "2026-12-29T15:30:00+00:00", // 도쿄 00:30
    dawnFraction: "2026-12-29T15:29:00.123456+00:00",
    midnight: "2026-12-29T15:00:00+00:00",
    yesterday: "2026-12-29T14:59:00+00:00", // 도쿄 어제 23:59
    yesterdayFraction: "2026-12-29T14:59:59.999999+00:00",
  })).toEqual(["booking-dawn", "booking-dawnFraction", "booking-midnight"]);
});

it("소식은 늦은 시각부터 — 소수 초 · 시간대 모양이 섞여도", () => {
  expect(feedIds(
    { whole: "2026-12-30T01:00:00+00:00", half: "2026-12-30T01:00:00.5+00:00", tokyo: "2026-12-30T10:00:02+09:00" },
    { latest: "2026-12-30T01:00:03Z", between: "2026-12-30T01:00:00.25+00:00" },
  )).toEqual(["clean-latest", "booking-tokyo", "booking-half", "clean-between", "booking-whole"]);
});
