import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (task: () => unknown) => void task() }));
vi.mock("@/lib/notifications/enqueue", () => ({ enqueueNotification: vi.fn(), closeNotificationIncident: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: vi.fn() }));

import { physicalKeyOf } from "@/lib/cleaning-assign/room-key";
import { reservationRoomKey } from "@/lib/notifications/sources/cleaning";
import { getCanonicalPropertyName, getCanonicalRoomLabel } from "@/lib/room-label-normalization";

// 배정 `room_key` 는 배정 화면이 만든 방 키 — `getCleaningTargets` 의 정규 건물 · 방 → `physicalKeyOf(정규 건물, 정규 방)`.
// 취소된 예약의 원래 이름(Beds24 표기)으로도 같은 키가 나와야 그 방 배정을 찾는다(실제 정규화 · 키 함수, 모의 없음).
function assignScreenKey(propertyName: string, roomLabel: string): string {
  const cp = getCanonicalPropertyName(propertyName);
  return physicalKeyOf(cp, getCanonicalRoomLabel(cp, roomLabel)).roomKey;
}

describe("예약 취소 → 배정 방 키는 배정 화면과 같은 정규 이름으로", () => {
  it.each([
    ["Kabukicho Stay", "Room 301"],
    ["歌舞伎町 ハウス", "301号室"],
    ["  Harbor Lofts  ", " 12B "],
  ])("원래 이름 %s / %s", (property, room) => {
    expect(reservationRoomKey(property, room)).toBe(assignScreenKey(property, room));
  });

  it("원래 이름과 정규 이름이 달라도(표기 · 공백) 같은 방이면 같은 키", () => {
    expect(reservationRoomKey("Kabukicho Stay", "Room 301")).toBe(reservationRoomKey("가부키초", "301"));
    expect(reservationRoomKey("  Harbor Lofts  ", " 12B ")).toBe(reservationRoomKey("Harbor Lofts", "12B"));
  });
});
