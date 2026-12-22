import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 자동화 건물 목록 · 순서는 회사 데이터에서(2026-12-03 점검 H2) — 활성 객실 카탈로그의 건물.
 * 첫 고객(기본 회사 `PLATFORM_HOME_ORGANIZATION_ID`)만 운영 순서 힌트를 쓰고, 다른 회사는 자기 건물 이름순. 새 열은 만들지 않았다.
 * 일일 리포트 · 관제실 건물 고르기 · 데이터 점검은 현장 운영에서 뺀 건물(사노)도 포함, 청소 명단은 예전처럼 뺀다.
 * 카탈로그 읽기 오류는 「건물 0곳」이 아니라 오류로 올린다(틱 실패 · 재시도 경로).
 * 도메인 계약: docs/product/36-automation-control.md 「점검 수정(2026-12-03)」.
 */

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: vi.fn() }));

import { cleaningRoomCode, computeDailyReportStats, loadAutomationBuildings, orderAutomationBuildings } from "@/lib/automation/data";
import { computeDailyStats } from "@/lib/automation/messages";
import type { AutomationReservation } from "@/lib/automation/reservation-fields";

const OURS = ["아라키초A", "아라키초B", "가부키초", "다카다노바바", "오쿠보A", "오쿠보B", "오쿠보C", "STAY ARI Apartment Hotel", "사노"];
const OWNER = "11111111-1111-4111-8111-111111111111";

let roomSeq = 0;
const room = (propertyName: string) => ({
  external_minimum_stay: null,
  external_provider: null,
  external_room_id: null,
  id: `room-${(roomSeq += 1)}`,
  properties: { name: propertyName },
  property_id: `prop-${propertyName}`,
  room_label: `${100 + roomSeq}`,
  status: "active",
});

/** `rooms` 쪽 읽기만 흉내 낸다 — 판정은 진짜 `buildActiveRoomCatalog`. */
function client(rows: unknown[], error: { message: string } | null = null) {
  const node: Record<string, unknown> = {};
  for (const method of ["select", "eq", "order"]) node[method] = () => node;
  node.range = async () => (error ? { data: null, error } : { data: rows, error: null });
  return { from: () => node } as never;
}

// 객실 행 읽기는 회사 id 로 요청 안에서 접힐 수 있다 — 시험마다 새 id 를 쓴다(첫 고객 id 는 환경변수로 맞춘다).
let orgSeq = 0;
const ownerOrg = () => {
  const id = `00000000-0000-4000-8000-${String((orgSeq += 1)).padStart(12, "0")}`;
  vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", id);
  return id;
};
const otherOrg = () => `other-${(orgSeq += 1)}`;

beforeEach(() => {
  vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", OWNER);
  vi.stubEnv("AUTOMATION_ENV_CHANNELS_ORG_ID", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("건물 순서", () => {
  it("첫 고객(환경변수 채널 회사) 건물은 지금 운영 순서 그대로", () => {
    expect(orderAutomationBuildings([...OURS].reverse(), true)).toEqual(OURS);
  });
  it("힌트를 쓰지 않으면 이름순, 겹친 이름은 한 번", () => {
    expect(orderAutomationBuildings(["Shibuya Loft", "Asakusa House", "Shibuya Loft", "Ginza 3"], false)).toEqual([
      "Asakusa House",
      "Ginza 3",
      "Shibuya Loft",
    ]);
  });
  it("힌트에 없는 건물이 섞이면 힌트 건물 뒤에 이름순", () => {
    expect(orderAutomationBuildings(["새 건물", "가부키초", "아라키초A"], true)).toEqual(["아라키초A", "가부키초", "새 건물"]);
  });
});

describe("loadAutomationBuildings — 회사의 활성 객실 카탈로그(진짜 필터)", () => {
  it("일일 리포트 범위는 사노를 포함하고 사노가 맨 끝", async () => {
    const buildings = await loadAutomationBuildings(client([room("사노"), room("가부키초"), room("아라키초A")]), ownerOrg(), { includeNonOperational: true });
    expect(buildings).toEqual(["아라키초A", "가부키초", "사노"]);
  });
  it("청소 범위(기본)는 예전처럼 사노를 뺀다", async () => {
    const buildings = await loadAutomationBuildings(client([room("사노"), room("가부키초")]), ownerOrg());
    expect(buildings).toEqual(["가부키초"]);
  });
  it("다른 회사는 같은 이름이 있어도 힌트 없이 이름순", async () => {
    const buildings = await loadAutomationBuildings(client([room("사노"), room("아라키초A"), room("Asakusa House")]), otherOrg(), {
      includeNonOperational: true,
    });
    expect(buildings).toEqual([...buildings].sort((a, b) => a.localeCompare(b)));
  });
  it("다른 회사는 우리 건물 이름이 하나도 나오지 않는다", async () => {
    const buildings = await loadAutomationBuildings(client([room("Shibuya Loft"), room("Asakusa House")]), otherOrg());
    expect(buildings).toEqual(["Asakusa House", "Shibuya Loft"]);
    expect(buildings.some((name) => OURS.includes(name))).toBe(false);
  });
  it("방이 하나도 없으면 빈 목록", async () => {
    expect(await loadAutomationBuildings(client([]), otherOrg())).toEqual([]);
  });
  it("읽기 오류는 빈 목록이 아니라 오류(틱이 실패로 잡고 다시 한다)", async () => {
    await expect(loadAutomationBuildings(client([], { message: "boom" }), ownerOrg(), { includeNonOperational: true })).rejects.toThrow();
  });
});

describe("일일 리포트 0건 줄도 그 회사 건물만", () => {
  it("다른 회사 리포트에 우리 건물 줄이 생기지 않는다", () => {
    const stats = computeDailyStats({
      buildingOrder: ["Asakusa House", "Shibuya Loft"],
      canonicalProperty: (name) => name,
      channels: ["airbnb", "booking"],
      timeZone: "Asia/Tokyo",
      excludedProperties: [],
      reportDate: "2026-12-03",
      reservations: [],
    });
    expect(stats.buildings.map((item) => item.propertyName)).toEqual(["Asakusa House", "Shibuya Loft"]);
  });
});

describe("방 코드", () => {
  it("우리 건물은 지금 코드 그대로", () => {
    expect(cleaningRoomCode("아라키초A", "302")).toBe("AA302");
    expect(cleaningRoomCode("가부키초", "802")).toBe("K802");
  });
  it("다른 회사 건물은 방 이름 그대로(접두어를 지어내지 않는다)", () => {
    expect(cleaningRoomCode("Shibuya Loft", "Room 201")).toBe("Room 201");
  });
});

describe("일일 리포트 — 카탈로그 밖 건물의 예약도 자기 줄(줄 합 = 합계, 재검토 M)", () => {
  const reservation = (propertyName: string, raw: Record<string, unknown>, status = "confirmed") =>
    ({
      checkIn: "2026-12-20",
      checkOut: "2026-12-22",
      guestName: "Kim",
      id: `${propertyName}-${JSON.stringify(raw)}`,
      lastKnownAmount: null,
      propertyName,
      raw,
      roomLabel: "201",
      status,
      updatedAt: "2026-12-02T10:00:00Z",
    }) as AutomationReservation;
  const input = {
    // 카탈로그에는 가부키초만(사노는 방이 모두 비활성 · 최소 숙박 50 이상이라 빠졌다고 치자).
    buildingOrder: ["가부키초"],
    canonicalProperty: (name: string) => name,
    channels: ["airbnb", "booking"] as const,
    excludedProperties: [] as string[],
    reportDate: "2026-12-02",
    timeZone: "Asia/Tokyo",
    reservations: [
      reservation("가부키초", { bookingTime: "2026-12-02T03:00:00Z", price: 30000, referer: "Airbnb", status: "confirmed" }),
      reservation("사노", { bookingTime: "2026-12-02T04:00:00Z", price: 50000, referer: "Booking.com", status: "new" }),
      reservation("아라키초A", { cancelTime: "2026-12-01T20:00:00Z", price: 0, referer: "Airbnb", status: "cancelled" }, "cancelled"),
      // 이번 달이지만 어제가 아님 — 줄을 만들지 않는다.
      reservation("Shibuya Loft", { bookingTime: "2026-12-01T03:00:00Z", price: 9000, referer: "Airbnb", status: "confirmed" }),
    ],
  };

  it("어제 신규 · 취소가 있는 카탈로그 밖 건물은 줄이 생기고, 줄 합이 합계와 같다", () => {
    const stats = computeDailyReportStats({ ...input, channels: [...input.channels] }, true);
    expect(stats.buildings.map((item) => item.propertyName)).toEqual(["아라키초A", "가부키초", "사노"]);
    expect(stats.buildings.reduce((sum, item) => sum + item.newCount, 0)).toBe(stats.totalNew);
    expect(stats.buildings.reduce((sum, item) => sum + item.revenue, 0)).toBe(stats.revenue);
    expect(stats.buildings.reduce((sum, item) => sum + item.cancelCount, 0)).toBe(stats.totalCancel);
  });
  it("힌트를 쓰지 않는 회사는 합친 목록도 이름순", () => {
    const stats = computeDailyReportStats({ ...input, channels: [...input.channels] }, false);
    const names = stats.buildings.map((item) => item.propertyName);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(names).toHaveLength(3);
  });
});
