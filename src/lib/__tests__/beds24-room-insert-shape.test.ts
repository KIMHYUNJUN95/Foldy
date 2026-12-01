import { describe, expect, it } from "vitest";
import { buildNewRoomInsert } from "@/lib/beds24/room-identity";

/**
 * 새 방은 **최소숙박 비움 · active** 로 넣는다 (2026-12-01).
 *
 * `/properties` 의 minStay 는 방의 기본값(보통 1)이라 활성/비활성을 가를 수 없다. 그 값으로 넣으면 은퇴 유닛이
 * 1박 · active 로 생긴다. 최소숙박과 상태의 주인은 캘린더(`inventory-sync.ts`)다.
 */
const shared = {
  external_provider: "beds24" as const,
  external_room_id: "648399",
  organization_id: "org",
  property_id: "prop",
};

describe("buildNewRoomInsert", () => {
  it("스냅숏 값과 상관없이 최소숙박은 비우고 상태는 active 로 둔다", () => {
    const row = buildNewRoomInsert(shared, "401", "450096");
    expect(row).toMatchObject({ external_minimum_stay: null, status: "active" });
    expect(row).toMatchObject({ name: "401", room_label: "401", external_price_source_room_id: "450096" });
  });

  it("가격 소스를 모르면(웹훅) null 로 넣는다", () => {
    expect(buildNewRoomInsert(shared, "401", undefined)).toMatchObject({ external_price_source_room_id: null });
  });
});
