import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/**
 * `getOpsRoomLines` — 판매 캘린더의 방 줄만 읽는 함수(유라 Y5-2).
 * 줄 키 · 유닛 · 이름 · 순서가 `getOpsCalendarData` 의 줄과 같아야 한다 — 화면이 액션에 넘기는 값이 여기서 온다.
 * 두 함수를 같은 가짜 DB 로 돌려 견준다(예약 · 요금 · 차단은 비어 있다).
 */

const state = vi.hoisted(() => ({ buildings: [] as unknown[], roomsError: null as { message: string } | null, tables: {} as Record<string, unknown[]>, read: [] as string[] }));

function fakeClient() {
  const chain = (table: string): unknown => {
    const proxy: unknown = new Proxy(function () {}, {
      get(_target, prop) {
        if (prop === "then") {
          return (resolve: (value: unknown) => unknown) => {
            state.read.push(table);
            return resolve(table === "rooms" && state.roomsError ? { data: null, error: state.roomsError } : { data: state.tables[table] ?? [], error: null });
          };
        }
        return () => proxy;
      },
    });
    return proxy;
  };
  return { from: chain, rpc: () => chain("rpc") };
}

vi.mock("@/lib/supabase/server", () => ({ getSessionSupabaseClient: async () => fakeClient() }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => fakeClient() }));
vi.mock("@/lib/buildings/catalog", async () => {
  const model = await vi.importActual<typeof import("@/lib/buildings/catalog-model")>("@/lib/buildings/catalog-model");
  const catalog = () => model.indexBuildingCatalog(state.buildings as never);
  return { getOrgBuildingCatalog: async () => catalog(), getSessionBuildingCatalog: async () => catalog() };
});

import { getOpsCalendarData, getOpsRecentBookings, getOpsRoomLines } from "@/lib/ops-calendar";

const building = (name: string, status: "active" | "archived", sortOrder: number) => ({ address: {}, canonicalName: name, id: `b-${name}`, key: name.toLowerCase().replace(/\s+/g, "-"), kind: "hotel", names: {}, sortOrder, status });

let orgSeq = 0;
// 방 목록 읽기는 회사 id 로 한 번만 읽고 접어 둔다 — 테스트마다 다른 회사로 부른다.
const session = () => ({ capabilities: [], organization: { id: `org-${++orgSeq}` }, user: { id: "user-1" } }) as never;

const room = (id: string, property: string, label: string, over: Record<string, unknown> = {}) => ({
  external_minimum_stay: null,
  external_provider: "beds24",
  external_room_id: `ext-${id}`,
  id,
  properties: { name: property },
  property_id: `p-${property}`,
  room_label: label,
  status: "active",
  ...over,
});

beforeEach(() => {
  state.buildings = [];
  state.roomsError = null;
  state.read = [];
  state.tables = {
    rooms: [
      room("u-3", "South House", "201"),
      room("u-1", "North House", "102"),
      room("u-2", "North House", "101"),
      room("u-4", "North House", "10"),
      room("u-5", "North House", "101_2"),
      room("u-6", "South House", "305", { status: "inactive" }),
    ],
  };
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("getOpsRoomLines — 판매 캘린더의 방 줄만", () => {
  it("줄 키 · 유닛 · 이름 · 순서가 getOpsCalendarData 의 줄과 같다", async () => {
    const who = session();
    const lines = await getOpsRoomLines(who);
    const data = await getOpsCalendarData(who, { mode: "rolling", start: "2026-12-22" });
    expect(lines).not.toBeNull();
    expect(lines!.length).toBeGreaterThan(0);
    expect(lines!.map((line) => ({ displayRoomLabel: line.displayRoomLabel, key: line.key, propertyName: line.propertyName, roomIds: [...line.roomIds].sort() }))).toEqual(
      data.rows.map((row) => ({ displayRoomLabel: row.room.displayRoomLabel, key: row.room.key, propertyName: row.room.propertyName, roomIds: [...row.room.roomIds].sort() })),
    );
  });

  it("보관한 건물이 있어도 같다 — 두 쪽 모두 그 건물의 방을 빼고, 회사 건물 순서를 따른다", async () => {
    state.buildings = [building("South House", "active", 1), building("North House", "archived", 2), building("East House", "active", 3)];
    state.tables.rooms = [...(state.tables.rooms ?? []), room("u-7", "East House", "1")];
    const who = session();
    const lines = await getOpsRoomLines(who);
    const data = await getOpsCalendarData(who, { mode: "rolling", start: "2026-12-22" });
    const shape = (line: { displayRoomLabel: string; key: string; propertyName: string; roomIds: string[] }) => ({ displayRoomLabel: line.displayRoomLabel, key: line.key, propertyName: line.propertyName, roomIds: [...line.roomIds].sort() });
    expect(lines!.map(shape)).toEqual(data.rows.map((row) => shape(row.room)));
    expect([...new Set(lines!.map((line) => line.propertyName))]).toEqual(["South House", "East House"]);
  });

  it("방 목록과 건물 목록만 읽는다 — 예약 · 요금 · 차단은 읽지 않는다", async () => {
    await getOpsRoomLines(session());
    expect(state.read).toEqual(["rooms"]);
  });

  it("방 목록을 못 읽으면 null — 「방이 없는 회사」가 아니다", async () => {
    state.roomsError = { message: "boom" };
    expect(await getOpsRoomLines(session())).toBeNull();
  });

  it("방이 없는 새 회사는 빈 목록", async () => {
    state.tables = {};
    expect(await getOpsRoomLines(session())).toEqual([]);
  });
});

describe("getOpsRecentBookings — 가격 개입 계산 건너뛰기(유라의 넓은 읽기용)", () => {
  const filters = { end: "2027-01-20", fromMs: 0, start: "2026-12-22", toMs: 1 };

  it("기본(화면 호출)은 그대로 가격 변경 기록까지 읽는다", async () => {
    await getOpsRecentBookings(session(), filters);
    expect(state.read).toContain("reservations");
    expect(state.read).toContain("price_change_logs");
  });

  it("skipPriceWins 면 가격 변경 기록을 읽지 않는다 — 예약은 그대로 읽는다", async () => {
    expect(await getOpsRecentBookings(session(), { ...filters, skipPriceWins: true })).toEqual([]);
    expect(state.read).toContain("reservations");
    expect(state.read).not.toContain("price_change_logs");
  });
});
