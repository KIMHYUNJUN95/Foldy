import { describe, expect, it } from "vitest";
import { hasOpsLargeRooms, isOpsLargeRoom, orderOpsLargeRoomsFirst } from "@/lib/ops-large-rooms";

/**
 * 큰방 위쪽 정렬.
 *
 * 계약: `src/lib/ops-large-rooms.ts` — 어느 방이 큰방인지는 회사 데이터(`rooms.is_large` → 행의 `isLarge`, 2026-12-07).
 * 정렬은 그 건물 안에서만.
 */
const SA = "STAY ARI Apartment Hotel";
const room = (propertyName: string, displayRoomLabel: string, isLarge?: true) => ({ displayRoomLabel, isLarge, propertyName });
const labels = (rooms: ReadonlyArray<{ propertyName: string; displayRoomLabel: string }>) =>
  rooms.map((r) => `${r.propertyName === SA ? "SA" : r.propertyName}:${r.displayRoomLabel}`);

describe("ops large rooms", () => {
  it("큰방은 데이터 표시(isLarge)만 본다 — 건물 이름 · 방 번호로 정하지 않는다", () => {
    expect(isOpsLargeRoom({ isLarge: true })).toBe(true);
    expect(isOpsLargeRoom({})).toBe(false);
    expect(isOpsLargeRoom({ isLarge: false })).toBe(false);
  });

  it("새 회사(큰방 표시 없음)는 우리 회사의 예전 큰방 번호라도 큰방이 아니고 순서가 그대로다", () => {
    const rooms = [room(SA, "O101"), room(SA, "O103"), room(SA, "O201")];
    expect(hasOpsLargeRooms(rooms)).toBe(false);
    expect(orderOpsLargeRoomsFirst(rooms)).toBe(rooms);
  });

  it("우리 회사 값(STAY ARI 101·102·201·202·302 표시) — 예전과 같은 순서", () => {
    const rooms = [
      room("가부키초", "K202"),
      room(SA, "O101", true),
      room(SA, "O103"),
      room(SA, "O201", true),
      room(SA, "O203"),
      room(SA, "O302", true),
      room(SA, "O303"),
      room("다카다노바바", "2"),
    ];
    expect(hasOpsLargeRooms(rooms)).toBe(true);
    expect(labels(orderOpsLargeRoomsFirst(rooms))).toEqual([
      "가부키초:K202",
      "SA:O101",
      "SA:O201",
      "SA:O302",
      "SA:O103",
      "SA:O203",
      "SA:O303",
      "다카다노바바:2",
    ]);
  });

  it("큰방이 없으면 받은 배열을 그대로 돌려준다", () => {
    const rooms = [room("아라키초A", "201"), room("아라키초A", "202")];
    expect(orderOpsLargeRoomsFirst(rooms)).toBe(rooms);
  });
});
