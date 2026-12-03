import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "./fake-supabase";

vi.mock("server-only", () => ({}));
const fetchSpy = vi.fn();
vi.mock("@/lib/beds24/credit-ledger", () => ({ beds24Fetch: (...args: unknown[]) => fetchSpy(...args) }));
// 회사 범위 고르기는 beds24-inventory-scope 시험이 본다 — 여기서는 범위 안이라고 치고 동기화 내용만.
vi.mock("@/lib/beds24/sync-targets-server", () => ({
  ensureBeds24OrganizationScope: (_db: unknown, _org: string, fn: () => Promise<unknown>) => fn(),
}));
vi.mock("@/lib/env", () => ({
  getOptionalBeds24ApiEnv: () => ({ baseUrl: "https://beds24.test/api/v2/", accessToken: "t", refreshToken: null }),
}));

const { syncBeds24InventoryMinimumStay } = await import("@/lib/beds24/inventory-sync");
const { syncBeds24PropertyRoomSnapshotForOrganization } = await import("@/lib/beds24/room-sync");

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

/** Beds24 응답 흉내: 캘린더 · `/properties` 를 URL 로 나눠 돌려준다. 진짜 API 는 부르지 않는다. */
function mockBeds24({ calendar, properties }: { calendar: ReturnType<typeof jsonResponse>; properties?: ReturnType<typeof jsonResponse> }) {
  fetchSpy.mockImplementation(async (url: string) => {
    if (url.includes("/inventory/rooms/calendar")) return calendar;
    if (url.includes("/properties")) return properties ?? jsonResponse(500, {});
    throw new Error(`unexpected url ${url}`);
  });
}

const room = (id: string, extId: string, minStay: number | null, status: string) => ({
  id,
  organization_id: "org",
  property_id: "prop-1",
  external_provider: "beds24",
  external_room_id: extId,
  room_label: extId,
  external_minimum_stay: minStay,
  status,
});

// 중괄호 필수: 화살표가 spy 를 돌려주면 vitest 가 그것을 정리 함수로 불러 버린다.
beforeEach(() => {
  fetchSpy.mockReset();
});

/**
 * 진짜 `syncBeds24InventoryMinimumStay` 를 가짜 DB 위에서 돌린다 — UPDATE 가 실제로 `.is(null)` 로 걸리는지 (2026-12-01).
 */
describe("syncBeds24InventoryMinimumStay — 캘린더 실패 시 방 기본값", () => {
  it("비어 있던 방만 기본값으로 채우고, 저장된 99박 · 비활성 방은 그대로 둔다", async () => {
    mockBeds24({
      calendar: jsonResponse(500, {}),
      properties: jsonResponse(200, { data: [{ id: "P1", roomTypes: [{ id: "101", minStay: 1 }, { id: "102", minStay: 1 }] }] }),
    });
    const fake = createFakeSupabase({ rooms: [room("r1", "101", null, "active"), room("r2", "102", 99, "inactive")] });

    // @ts-expect-error — 가짜 클라이언트
    const result = await syncBeds24InventoryMinimumStay("org", "P1", fake.client);

    expect(result.source).toBe("room_default");
    expect(fake.tables.rooms.find((r) => r.id === "r1")).toMatchObject({ external_minimum_stay: 1, status: "active" });
    expect(fake.tables.rooms.find((r) => r.id === "r2")).toMatchObject({ external_minimum_stay: 99, status: "inactive" });
    expect(result.updatedRooms).toBe(1);
  });
});

/**
 * 새 방 → 진짜 캘린더 동기화(락 포함) → 저장값으로 세기. 캘린더 응답만 흉내 낸다 (2026-12-01).
 */
describe("syncBeds24PropertyRoomSnapshotForOrganization — 새 방 캘린더 후속 동기화", () => {
  const property = { id: "prop-1", organization_id: "org", external_provider: "beds24", external_property_id: "P1", name: "A", status: "active" };
  const snapshot = [{ externalPropertyId: "P1", propertyName: "A", rooms: [{ externalRoomId: "202", minimumStay: 1, roomLabel: "202" }] }];

  it("락을 잡고 캘린더 99박을 써서 비활성으로 센다", async () => {
    mockBeds24({ calendar: jsonResponse(200, { data: [{ roomId: "202", calendar: [{ from: "2026-12-01", to: "2026-12-01", minStay: 99 }] }] }) });
    const fake = createFakeSupabase({ properties: [{ ...property }], rooms: [] }, { beds24_try_lock: () => ({ data: true, error: null }) });

    // @ts-expect-error — 가짜 클라이언트
    const result = await syncBeds24PropertyRoomSnapshotForOrganization("org", snapshot, fake.client);

    expect(fake.rpcCalls.filter((c) => c.name === "beds24_try_lock")).toHaveLength(1);
    expect(fake.rpcCalls[0].args).toMatchObject({ p_name: "inventory_min_stay:org:P1" });
    expect(fake.tables.rooms[0]).toMatchObject({ external_minimum_stay: 99, status: "inactive" });
    expect(result).toMatchObject({ activeRooms: 0, inactiveRooms: 1, calendarFollowUp: [{ externalPropertyId: "P1", status: "synced", reason: null }] });
  });

  it("10분 락이 잡혀 있으면 캘린더를 부르지 않고 skipped 로 알린다(새 방은 비움 · active)", async () => {
    const fake = createFakeSupabase({ properties: [{ ...property }], rooms: [] }, { beds24_try_lock: () => ({ data: false, error: null }) });

    // @ts-expect-error — 가짜 클라이언트
    const result = await syncBeds24PropertyRoomSnapshotForOrganization("org", snapshot, fake.client);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(fake.tables.rooms[0]).toMatchObject({ external_minimum_stay: null, status: "active" });
    expect(result.calendarFollowUp).toEqual([{ externalPropertyId: "P1", status: "skipped", reason: "inventory:lock-held" }]);
  });

  it("캘린더가 실패해 기본값만 채웠으면 default_only 로 알린다", async () => {
    mockBeds24({
      calendar: jsonResponse(500, {}),
      properties: jsonResponse(200, { data: [{ id: "P1", roomTypes: [{ id: "202", minStay: 1 }] }] }),
    });
    const fake = createFakeSupabase({ properties: [{ ...property }], rooms: [] }, { beds24_try_lock: () => ({ data: true, error: null }) });

    // @ts-expect-error — 가짜 클라이언트
    const result = await syncBeds24PropertyRoomSnapshotForOrganization("org", snapshot, fake.client);

    expect(fake.tables.rooms[0]).toMatchObject({ external_minimum_stay: 1, status: "active" });
    expect(result.calendarFollowUp).toEqual([{ externalPropertyId: "P1", status: "default_only", reason: "inventory:calendar-unavailable" }]);
  });
});
