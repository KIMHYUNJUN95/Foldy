import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { MapOccupancy } from "../dashboard-building-map";

vi.mock("@/components/calendar/building-map/map-places", () => ({ useBuildingMapPlaces: vi.fn() }));

it.each([
  ["ko", "객실 가동률"],
  ["ja", "客室稼働率"],
  ["en", "Occupancy"],
  ["ko-KR", "객실 가동률"],
  ["ja-JP", "客室稼働率"],
  ["en-US", "Occupancy"],
])("건물 지도는 현재 객실 수와 공실을 바탕으로 가동률을 표시한다 (%s)", (locale, label) => {
  const render = (rooms: number, empty: number) => renderToStaticMarkup(
    <MapOccupancy locale={locale} rooms={rooms} empty={empty} />,
  );
  expect(render(67, 9)).toContain(label);
  expect(render(67, 9)).toContain("86.6%");
  expect(render(67, 8)).toContain("88.1%");
  expect(render(3, 3)).toContain(">0%<");
  expect(render(0, 0)).toContain(">—<");
});
