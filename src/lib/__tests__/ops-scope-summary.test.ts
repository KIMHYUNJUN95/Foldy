import { expect, it, vi } from "vitest";
import { buildOpsScopeSummary } from "@/lib/ops-scope-summary";

const rooms = [
  { key: "a", propertyName: "집", displayRoomLabel: "집" },
  { key: "b", propertyName: "동", displayRoomLabel: "101" },
  { key: "c", propertyName: "동", displayRoomLabel: "102" },
];
const selection = [
  { roomKey: "b", date: "2026-12-18" },
  { roomKey: "a", date: "2026-12-17" },
  { roomKey: "a", date: "2026-12-18" },
];
const args = { rooms, selection, andMore: "+{count}" };

it("선택한 객실만 한 번씩 이름을 바꾸고 격자 순서와 독채 표기를 유지한다", () => {
  const buildingName = vi.fn((name: string) => name === "집" ? "House" : "Wing");
  expect(buildOpsScopeSummary({ ...args, selection: [], buildingName })).toBeNull();
  expect(buildingName).not.toHaveBeenCalled();
  expect(buildOpsScopeSummary({ ...args, buildingName })).toEqual({
    rooms: "House House / Wing 101", dates: "12/17 → 12/18",
  });
  expect(buildingName.mock.calls).toEqual([["집"], ["동"]]);
  expect(buildOpsScopeSummary({ ...args, roomLimit: 1 })?.rooms).toBe("집 집 +1");
});
