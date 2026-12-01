import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "./fake-supabase";

vi.mock("server-only", () => ({}));
const fetchSpy = vi.fn();
vi.mock("@/lib/beds24/credit-ledger", () => ({ beds24Fetch: (...args: unknown[]) => fetchSpy(...args) }));
vi.mock("@/lib/env", () => ({
  getOptionalBeds24ApiEnv: () => ({ baseUrl: "https://beds24.test/api/v2/", accessToken: "t", refreshToken: null }),
}));

const { backfillBeds24RoomMaster } = await import("@/lib/beds24/properties-room-master-sync");
const { syncBeds24PropertyRoomSnapshotForOrganization } = await import("@/lib/beds24/room-sync");

beforeEach(() => {
  fetchSpy.mockReset();
});

/**
 * 방 마스터 백필은 **회사를 꼭 지정**해야 돈다 (2026-12-01).
 *
 * 예전엔 지정하지 않으면 활성 회사 전부에 같은 Beds24 계정의 방을 썼다 — 다른 회사에 남의 방이 생길 수 있다.
 */
describe("backfillBeds24RoomMaster — 대상 회사", () => {
  it("회사를 지정하지 않으면 Beds24 도 회사 목록도 부르지 않고 멈춘다", async () => {
    const fake = createFakeSupabase({ organizations: [{ id: "org-a", status: "active" }] });
    const from = vi.spyOn(fake.client, "from");
    await expect(
      // @ts-expect-error — 회사 없이 부르는 예전 호출을 흉내
      backfillBeds24RoomMaster(fake.client, {}),
    ).rejects.toThrow(/organizationId/);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalledWith("organizations");
  });
});

/**
 * 보고 숫자는 **저장된 방**에서 센다 (2026-12-01). 스냅숏의 minStay 는 기본값이라 은퇴 유닛도 1로 보인다.
 */
describe("syncBeds24PropertyRoomSnapshotForOrganization", () => {
  const property = { id: "prop-1", organization_id: "org", external_provider: "beds24", external_property_id: "P1", name: "A", status: "active" };

  it("저장된 50박 · 비활성 방은 스냅숏이 1이어도 그대로 두고 비활성으로 센다", async () => {
    const fake = createFakeSupabase({
      properties: [{ ...property }],
      rooms: [
        { id: "r1", organization_id: "org", property_id: "prop-1", external_provider: "beds24", external_room_id: "101", room_label: "101", external_minimum_stay: 50, status: "inactive" },
      ],
    });
    const syncMinimumStay = vi.fn();
    const result = await syncBeds24PropertyRoomSnapshotForOrganization(
      "org",
      [{ externalPropertyId: "P1", propertyName: "A", rooms: [{ externalRoomId: "101", minimumStay: 1, roomLabel: "101" }] }],
      // @ts-expect-error — 가짜 클라이언트
      fake.client,
      { syncMinimumStay },
    );
    expect(result).toMatchObject({ activeRooms: 0, inactiveRooms: 1, processedRooms: 1 });
    expect(fake.tables.rooms[0]).toMatchObject({ external_minimum_stay: 50, status: "inactive" });
    expect(syncMinimumStay).not.toHaveBeenCalled();
  });

  it("새 방이 생기면 비움 · active 로 넣고 그 건물만 캘린더 동기화를 한 번 돌린 뒤 저장값으로 센다", async () => {
    const fake = createFakeSupabase({ properties: [{ ...property }], rooms: [] });
    const syncMinimumStay = vi.fn(async () => {
      // 캘린더가 이 방을 99박으로 알려 준 상황
      for (const row of fake.tables.rooms) Object.assign(row, { external_minimum_stay: 99, status: "inactive" });
      return { status: "synced" as const, reason: null };
    });
    const result = await syncBeds24PropertyRoomSnapshotForOrganization(
      "org",
      [{ externalPropertyId: "P1", propertyName: "A", rooms: [{ externalRoomId: "202", minimumStay: 1, roomLabel: "202" }] }],
      // @ts-expect-error — 가짜 클라이언트
      fake.client,
      { syncMinimumStay },
    );
    const insert = fake.writes.find((w) => w.table === "rooms" && w.op === "insert");
    expect((insert?.payload as Array<Record<string, unknown>>)[0]).toMatchObject({ external_minimum_stay: null, status: "active" });
    expect(syncMinimumStay).toHaveBeenCalledTimes(1);
    expect(syncMinimumStay).toHaveBeenCalledWith("org", "P1", fake.client);
    expect(result).toMatchObject({ activeRooms: 0, inactiveRooms: 1, calendarFollowUp: [{ externalPropertyId: "P1", status: "synced" }] });
  });

  it("후속 동기화가 예외를 내면 failed 로 남기고 경고한다", async () => {
    const fake = createFakeSupabase({ properties: [{ ...property }], rooms: [] });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await syncBeds24PropertyRoomSnapshotForOrganization(
      "org",
      [{ externalPropertyId: "P1", propertyName: "A", rooms: [{ externalRoomId: "202", minimumStay: 1, roomLabel: "202" }] }],
      // @ts-expect-error — 가짜 클라이언트
      fake.client,
      { syncMinimumStay: async () => { throw new Error("boom"); } },
    );
    expect(result.calendarFollowUp).toEqual([{ externalPropertyId: "P1", status: "failed", reason: "inventory:exception" }]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("같은 방이 스냅숏에 두 번 나와도 한 번만 센다", async () => {
    const fake = createFakeSupabase({
      properties: [{ ...property }],
      rooms: [
        { id: "r1", organization_id: "org", property_id: "prop-1", external_provider: "beds24", external_room_id: "101", room_label: "101", external_minimum_stay: 2, status: "active" },
      ],
    });
    const result = await syncBeds24PropertyRoomSnapshotForOrganization(
      "org",
      [{ externalPropertyId: "P1", propertyName: "A", rooms: [
        { externalRoomId: "101", minimumStay: 1, roomLabel: "101" },
        { externalRoomId: "101", minimumStay: 1, roomLabel: "101" },
      ] }],
      // @ts-expect-error — 가짜 클라이언트
      fake.client,
      { syncMinimumStay: vi.fn() },
    );
    expect(result).toMatchObject({ activeRooms: 1, inactiveRooms: 0, processedRooms: 1 });
  });

  it("방 번호 없는 방(라벨로 맞춤)이 이미 있으면 최소숙박 · 상태를 덮지 않는다", async () => {
    const fake = createFakeSupabase({
      properties: [{ ...property }],
      rooms: [
        { id: "r1", organization_id: "org", property_id: "prop-1", external_provider: "beds24", external_room_id: null, room_label: "301", external_minimum_stay: 99, status: "inactive" },
      ],
    });
    const { syncBeds24PropertyAndRoom } = await import("@/lib/beds24/room-sync");
    await syncBeds24PropertyAndRoom(
      "org",
      { externalPropertyId: "P1", propertyName: "A", roomLabel: "301", externalRoomId: null },
      // @ts-expect-error — 가짜 클라이언트
      fake.client,
    );
    expect(fake.tables.rooms[0]).toMatchObject({ external_minimum_stay: 99, status: "inactive" });
  });
});
