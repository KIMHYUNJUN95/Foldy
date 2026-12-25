import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// 회사를 바꿨는지의 확인은 `yura-company-guard.test.ts` 가 따로 본다.
vi.mock("@/lib/ai-yura/chat/company-guard", () => ({ sameCompany: async () => true }));

/**
 * 유라 Y5-1 「빈방」 — `vacant_rooms`(예약 캘린더와 같은 숫자) · `vacant_gaps`(판매 캘린더와 같은 숫자). 문서 51c §8-1.
 * 실제 로더 포장(`chat-tool-loaders.ts`)과 도구(`core-bundle.ts`)를 이어서 돌린다 — 화면 함수만 가짜다.
 */

const mocks = vi.hoisted(() => ({ dashboard: vi.fn(), locale: vi.fn(), ops: vi.fn() }));
vi.mock("@/lib/admin-calendar-dashboard", () => ({ getAdminCalendarDashboardData: mocks.dashboard, toJstDateString: () => "2026-12-22" }));
vi.mock("@/lib/ops-calendar", () => ({ getOpsCalendarData: mocks.ops }));
vi.mock("@/lib/org-locale", () => ({ readOrgLocale: mocks.locale }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({ service: true }) }));
vi.mock("@/lib/home", () => ({ getHomeCheckInOutCounts: vi.fn() }));
vi.mock("@/lib/cleaning", () => ({ canReadAllCleaningSessions: () => false, getCleaningOperatingDateKey: () => "2026-12-22" }));
vi.mock("@/lib/ops-sales-summary-server", () => ({ getOpsSalesSummary: vi.fn() }));
vi.mock("@/actions/ops-calendar-search", () => ({ searchOpsReservations: vi.fn() }));
vi.mock("@/actions/ops-calendar", () => ({ loadReservationDetail: vi.fn() }));
vi.mock("@/lib/admin-cleaning", () => ({ getAdminCleaningToday: vi.fn() }));
vi.mock("@/lib/ai-handoffs/server", () => ({ loadHandoffQueue: vi.fn() }));

import { yuraToolLoaders } from "@/lib/ai-yura/chat/chat-tool-loaders";
import { normalizeYuraEvidence } from "@/lib/ai-yura/chat/chat-model";
import { runYuraTool, type YuraToolContext } from "@/lib/ai-yura/chat/chat-tools";
import { URGENT_ROOMS_MAX, VACANT_GAPS_MAX, VACANT_ROOM_NAMES_MAX } from "@/lib/ai-yura/tools/core-bundle";
import { salesVacancyFromRows } from "@/lib/ai-yura/tools/sales-vacancy";
import { buildGridRowData, type OpsGridRowData } from "@/lib/ops-calendar-rows";
import { collectBlockedRooms } from "@/lib/room-blocks";
import { splitVacantRooms } from "@/lib/vacant-rooms";

const SECRET = "SECRET-GUEST";
const PHONE = "+1-415-555-0142";
const TODAY = "2026-12-22";
const VIEWER = ["ops_calendar.view", "admin_web.access"];

function ctx(capabilities: string[], surface: "admin" | "mobile" = "admin", today = TODAY): YuraToolContext {
  return { context: null, session: { capabilities, organization: { id: "org-1" }, user: { id: "user-1" } } as never, surface, today };
}
const run = (name: string, input: Record<string, unknown>, context = ctx(VIEWER)) => runYuraTool(name, input, context, yuraToolLoaders);
const dataOf = (result: Awaited<ReturnType<typeof run>>) => {
  if (!result.ok) throw new Error(`tool failed: ${result.error}`);
  return result.data as Record<string, never>;
};

type Room = { displayRoomLabel: string; key: string; propertyName: string };
const room = (propertyName: string, label: string): Room => ({ displayRoomLabel: label, key: `${propertyName}::${label}`, propertyName });
const stay = (roomKey: string, checkInDate: string, checkOutDate: string, status = "confirmed") => ({
  checkInDate,
  checkOutDate,
  guestCount: 2,
  guestName: SECRET,
  id: `res-${roomKey}-${checkInDate}`,
  phone: PHONE,
  propertyName: roomKey.split("::")[0],
  roomKey,
  status,
});
const block = (roomKey: string, startDate: string, endDate: string) => ({ endDate, id: `b-${roomKey}`, propertyName: roomKey.split("::")[0], roomKey, startDate });

const ROOMS = [room("North House", "101"), room("North House", "102"), room("North House", "103"), room("South House", "201"), room("South House", "202")];
function dashboard(over: Record<string, unknown> = {}) {
  return {
    blocksLoadFailed: false,
    operationalWindow: { endExclusive: "2027-02-01", start: "2026-12-01" },
    reservationNotes: { [`res-North House::101-${TODAY}`]: SECRET },
    reservations: [
      stay("North House::101", "2026-12-20", "2026-12-24"), // 묵는 중
      stay("North House::102", "2026-12-19", TODAY), // 오늘 체크아웃 — 오늘 밤은 빈다
      stay("South House::201", TODAY, "2026-12-23"), // 오늘 체크인 — 오늘 밤을 차지한다
      stay("South House::202", "2026-12-21", "2026-12-25", "cancelled"),
    ],
    roomBlocks: [block("North House::103", "2026-12-20", TODAY)], // 차단 끝날 = 오늘(끝날 포함)
    roomRows: ROOMS,
    roomsLoadFailed: false,
    today: TODAY,
    ...over,
  };
}

/** PC 예약 캘린더(`admin-reservation-console.tsx`)의 「오늘 빈방」 식 그대로. */
function screenVacant(data: ReturnType<typeof dashboard>, date: string, selectedProperty: string | null) {
  const blockedRoomKeys = collectBlockedRooms(data.roomBlocks as ReturnType<typeof block>[], date, (b) => b.roomKey);
  const activeReservations = (data.reservations as ReturnType<typeof stay>[]).filter(
    (r) => (!selectedProperty || r.propertyName === selectedProperty) && r.status !== "cancelled" && r.status !== "no_show",
  );
  const inHouse = activeReservations.filter((r) => r.checkInDate <= date && r.checkOutDate > date);
  return splitVacantRooms(
    (data.roomRows as Room[]).filter((r) => !selectedProperty || r.propertyName === selectedProperty).map((r) => r.key),
    new Set(inHouse.map((r) => r.roomKey)),
    blockedRoomKeys,
  );
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.locale.mockResolvedValue({ currencyCode: "USD", timezone: "America/New_York" });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("vacant_rooms — 예약 캘린더와 같은 숫자", () => {
  it("권한이 없으면 화면 함수를 부르지도 않는다", async () => {
    expect(await run("vacant_rooms", {}, ctx([]))).toEqual({ error: "no_permission", ok: false });
    expect(await run("vacant_gaps", {}, ctx(["cleaning.read_all"], "mobile"))).toEqual({ error: "no_permission", ok: false });
    expect(mocks.dashboard).not.toHaveBeenCalled();
    expect(mocks.ops).not.toHaveBeenCalled();
  });

  it("오늘 — 팔 수 있는 빈방 · 막아 둔 빈방을 화면 식과 같은 수로, 당일 체크아웃 · 체크인 · 차단 끝날을 화면처럼", async () => {
    const data = dashboard();
    mocks.dashboard.mockResolvedValue(data);
    const result = await run("vacant_rooms", {});
    const screen = screenVacant(data, TODAY, null);
    expect(dataOf(result)).toEqual({
      blockedVacant: screen.blockedEmpty.length,
      byProperty: [
        { blockedRooms: ["103"], blockedVacant: 1, property: "North House", sellableRooms: ["102"], sellableVacant: 1, totalRooms: 3 },
        { blockedRooms: [], blockedVacant: 0, property: "South House", sellableRooms: ["202"], sellableVacant: 1, totalRooms: 2 },
      ],
      date: TODAY,
      roomNamesOmitted: 0,
      sellableVacant: screen.vacant.length,
      today: TODAY,
      totalRooms: 5,
    });
    expect(screen.vacant).toEqual(["North House::102", "South House::202"]);
    expect(screen.blockedEmpty).toEqual(["North House::103"]);
    // 건물을 고르지 않고 읽는다 — 화면의 전체 보기와 같은 읽기.
    expect(mocks.dashboard).toHaveBeenCalledWith(expect.anything(), {});
  });

  it("손님 이름 · 전화번호 · 메모는 로더에서도, 결과에서도 나가지 않는다", async () => {
    mocks.dashboard.mockResolvedValue(dashboard());
    const snapshot = await yuraToolLoaders.vacantRooms(ctx(VIEWER).session);
    const result = await run("vacant_rooms", {});
    for (const text of [JSON.stringify(snapshot), JSON.stringify(result)]) {
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain(PHONE);
      expect(text).not.toContain("guest");
    }
    expect(Object.keys(snapshot?.stays[0] ?? {}).sort()).toEqual(["checkInDate", "checkOutDate", "roomKey"]);
  });

  it("다른 날 · 건물 하나 — 화면에서 그 건물을 고른 것과 같은 수, 근거는 묻는 쪽 예약 캘린더", async () => {
    const data = dashboard();
    mocks.dashboard.mockResolvedValue(data);
    for (const [date, property] of [["2026-12-23", "North House"], ["2026-12-05", "South House"], ["2027-01-31", "North House"]] as const) {
      const out = dataOf(await run("vacant_rooms", { date, property }));
      const screen = screenVacant(data, date, property);
      expect([out.sellableVacant, out.blockedVacant]).toEqual([screen.vacant.length, screen.blockedEmpty.length]);
      expect(out.byProperty).toHaveLength(1);
    }
    // 차단 끝날 다음 날에는 그 방이 다시 팔 수 있는 빈방이다.
    expect(dataOf(await run("vacant_rooms", { date: "2026-12-23", property: "north house" }))).toMatchObject({ blockedVacant: 0, sellableVacant: 2, totalRooms: 3 });
    for (const [surface, href] of [["admin", "/admin/calendar"], ["mobile", "/mobile/calendar"]] as const) {
      const result = await run("vacant_rooms", { date: "2027-01-03", property: "South House" }, ctx(VIEWER, surface));
      expect(result.ok && result.evidence).toEqual([{ href, kind: "vacancy", label: "2027-01-03", params: { month: "2027-01", property: "South House" } }]);
      expect(result.ok && normalizeYuraEvidence(result.evidence)).toEqual(result.ok && result.evidence);
    }
  });

  it("모르는 건물 — 전체 숫자를 그 건물 것처럼 답하지 않고, 있는 건물 이름을 돌려준다", async () => {
    mocks.dashboard.mockResolvedValue(dashboard());
    expect(await run("vacant_rooms", { property: "West House" })).toEqual({ data: { properties: ["North House", "South House"], propertyNotFound: true }, evidence: [], ok: true });
  });

  it("화면이 읽지 않은 기간의 밤은 숫자 대신 볼 수 있는 기간을 돌려준다", async () => {
    mocks.dashboard.mockResolvedValue(dashboard());
    for (const date of ["2026-11-30", "2027-02-01", "2027-06-01"]) {
      expect(await run("vacant_rooms", { date })).toEqual({ data: { availableBefore: "2027-02-01", availableFrom: "2026-12-01", date, outOfRange: true }, evidence: [], ok: true });
    }
  });

  it("방이 없는 회사는 오류가 아니라 「숙소 없음」, 방 · 차단을 못 읽었으면 숫자 없이 failed", async () => {
    mocks.dashboard.mockResolvedValue(dashboard({ reservations: [], roomBlocks: [], roomRows: [] }));
    expect(await run("vacant_rooms", {})).toEqual({ data: { date: TODAY, noRooms: true }, evidence: [], ok: true });
    // 방 목록을 못 읽으면 화면 데이터는 빈 회사와 똑같이 생겼다 — 표시 값으로만 가른다.
    mocks.dashboard.mockResolvedValue(dashboard({ reservations: [], roomBlocks: [], roomRows: [], roomsLoadFailed: true }));
    expect(await run("vacant_rooms", {})).toEqual({ error: "failed", ok: false });
    mocks.dashboard.mockResolvedValue(dashboard({ blocksLoadFailed: true, roomBlocks: [] }));
    expect(await run("vacant_rooms", {})).toEqual({ error: "failed", ok: false });
    mocks.dashboard.mockRejectedValue(new Error(`reservation read failed ${SECRET}`));
    expect(await run("vacant_rooms", {})).toEqual({ error: "failed", ok: false });
  });

  it("보관한 건물은 화면이 방 목록에서 이미 뺀다 — 그 건물의 방은 세지도, 이름을 찾지도 못한다", async () => {
    // 화면 함수는 보관 건물의 방을 `roomRows` 에서 빼고, 남은 예약 · 차단만 돌려줄 수 있다.
    mocks.dashboard.mockResolvedValue(dashboard({ reservations: [stay("Old House::1", "2026-12-20", "2026-12-25")], roomBlocks: [block("Old House::2", "2026-12-01", "2026-12-31")] }));
    expect(dataOf(await run("vacant_rooms", {}))).toMatchObject({ blockedVacant: 0, sellableVacant: 5, totalRooms: 5 });
    expect(dataOf(await run("vacant_rooms", { property: "Old House" }))).toMatchObject({ propertyNotFound: true });
  });

  it("방 이름은 상한까지만 — 건수는 줄이지 않고 남은 수를 알린다", async () => {
    const many = Array.from({ length: VACANT_ROOM_NAMES_MAX + 7 }, (_, i) => room(i % 2 ? "North House" : "South House", String(100 + i)));
    mocks.dashboard.mockResolvedValue(dashboard({ reservations: [], roomBlocks: [block(many[0].key, TODAY, TODAY)], roomRows: many }));
    const out = dataOf(await run("vacant_rooms", {})) as unknown as { sellableVacant: number; blockedVacant: number; roomNamesOmitted: number; byProperty: Array<{ sellableRooms: string[]; blockedRooms: string[] }> };
    expect([out.sellableVacant, out.blockedVacant]).toEqual([VACANT_ROOM_NAMES_MAX + 6, 1]);
    expect(out.byProperty.reduce((sum, row) => sum + row.sellableRooms.length + row.blockedRooms.length, 0)).toBe(VACANT_ROOM_NAMES_MAX);
    expect(out.roomNamesOmitted).toBe(7);
  });

  it("회사 달력의 오늘과 화면의 오늘이 다른 날이면 화면의 오늘로 답하고, 어느 밤인지 date 로 알린다", async () => {
    // 화면(예약 캘린더)의 오늘은 22일, 묻는 회사의 달력으로는 아직 21일인 순간.
    const data = dashboard();
    mocks.dashboard.mockResolvedValue(data);
    const out = dataOf(await run("vacant_rooms", {}, ctx(VIEWER, "admin", "2026-12-21")));
    expect(out).toMatchObject({ date: TODAY, sellableVacant: screenVacant(data, TODAY, null).vacant.length, today: TODAY });
    // 날짜를 직접 주면 그 밤이다.
    expect(dataOf(await run("vacant_rooms", { date: "2026-12-21" }, ctx(VIEWER, "admin", "2026-12-21")))).toMatchObject({ date: "2026-12-21", sellableVacant: screenVacant(data, "2026-12-21", null).vacant.length });
  });

  it("틀린 입력은 읽지 않고 invalid_input", async () => {
    for (const [name, input] of [
      ["vacant_rooms", { date: "tomorrow" }],
      ["vacant_rooms", { date: "2026-02-31" }],
      ["vacant_rooms", { property: " " }],
      ["vacant_rooms", { property: 7 }],
      ["vacant_gaps", { minNights: 0 }],
      ["vacant_gaps", { minNights: 31 }],
      ["vacant_gaps", { minNights: 1.5 }],
      ["vacant_gaps", { minNights: "2" }],
      ["vacant_gaps", { property: "x".repeat(101) }],
    ] as Array<[string, Record<string, unknown>]>) {
      expect(await run(name, input)).toEqual({ error: "invalid_input", ok: false });
    }
    expect(mocks.dashboard).not.toHaveBeenCalled();
    expect(mocks.ops).not.toHaveBeenCalled();
  });

  it("판매 캘린더 화면은 관리자 웹 접근도 본다 — vacant_gaps 만 같이 보고, vacant_rooms 는 그대로다", async () => {
    mocks.dashboard.mockResolvedValue(dashboard());
    const noWeb = ctx(["ops_calendar.view"], "mobile");
    expect(await run("vacant_gaps", {}, noWeb)).toEqual({ error: "no_permission", ok: false });
    expect(mocks.ops).not.toHaveBeenCalled();
    expect((await run("vacant_rooms", {}, noWeb)).ok).toBe(true);
  });
});

/* ───────────────────────── 판매 캘린더 ───────────────────────── */

const DATES = Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2026, 11, 22 + i)).toISOString().slice(0, 10));
function gridRow(
  key: string,
  opts: { stays?: Array<[string, string]>; blocks?: Array<[string, string]>; price?: (date: string) => number | null; minStay?: number; noRateOn?: string[] } = {},
): OpsGridRowData {
  const [propertyName, displayRoomLabel] = key.split("::");
  const stays = (opts.stays ?? []).map(([checkIn, checkOut], i) => ({ channel: "airbnb", checkIn, checkOut, guestName: SECRET, id: `${key}-${i}`, isCancelled: false, kind: "confirmed", roomKey: key }));
  return buildGridRowData({
    bars: stays as never,
    blocks: (opts.blocks ?? []).map(([startDate, endDate], i) => ({ endDate, id: `${key}-b${i}`, memo: SECRET, roomKey: key, startDate })),
    dates: DATES,
    hasHistory: () => false,
    isGap: () => false,
    rateAt: (date) => (opts.noRateOn?.includes(date) ? undefined : ({ bookingPrice: null, minStay: opts.minStay ?? 2, price: opts.price ? opts.price(date) : 100 } as never)),
    room: { displayRoomLabel, key, propertyName, roomIds: [] } as never,
    stays: stays as never,
  });
}
const FULL: Array<[string, string]> = [["2026-12-01", "2027-02-01"]];
function ops(rows: OpsGridRowData[], over: Record<string, unknown> = {}) {
  return {
    days: DATES.map((date) => ({ date })),
    hasRates: true,
    readFailed: [],
    roomsLoadFailed: false,
    rows,
    today: TODAY,
    urgentVacantExcluded: [],
    window: { endExclusive: "2027-01-21", start: TODAY },
    ...over,
  };
}

describe("vacant_gaps — 판매 캘린더와 같은 숫자", () => {
  const rows = [
    // 22 · 23일 밤이 비고 24일부터 팔렸다. 1월 10일부터 끝까지 다시 빈다.
    gridRow("North House::101", { price: (date) => (date === "2026-12-22" ? 100 : 200), stays: [["2026-12-24", "2027-01-10"]] }),
    // 22일 차단(끝날 포함), 23일은 요금 칸이 없다(안 판다), 24일 하룻밤만 빈다.
    gridRow("North House::102", { blocks: [["2026-12-20", "2026-12-22"]], noRateOn: ["2026-12-23"], stays: [["2026-12-25", "2027-02-01"]] }),
    gridRow("South House::201", { stays: FULL }),
  ];

  it("임박 빈방 · 빈 구간이 화면 판정과 같고, 화면의 오늘부터 30일을 읽는다", async () => {
    mocks.ops.mockResolvedValue(ops(rows));
    const result = await run("vacant_gaps", {});
    expect(mocks.ops).toHaveBeenCalledWith(expect.anything(), { mode: "rolling", start: TODAY });
    const screen = salesVacancyFromRows({ dates: DATES, rows, today: TODAY, urgentVacantExcluded: [] });
    expect(screen.urgent).toEqual([
      { date: "2026-12-22", roomKey: "North House::101" },
      { date: "2026-12-23", roomKey: "North House::101" },
      { date: "2026-12-24", roomKey: "North House::102" },
    ]);
    expect(dataOf(result)).toEqual({
      currencyCode: "USD",
      gaps: {
        list: [
          { averagePrice: 150, checkOut: "2026-12-24", minStay: 2, nights: 2, openEnded: false, property: "North House", room: "101", start: "2026-12-22" },
          { averagePrice: 100, checkOut: "2026-12-25", minStay: 2, nights: 1, openEnded: false, property: "North House", room: "102", start: "2026-12-24" },
          { averagePrice: 200, checkOut: "2027-01-21", minStay: 2, nights: 11, openEnded: true, property: "North House", room: "101", start: "2027-01-10" },
        ],
        minNights: 1,
        omitted: 0,
        total: screen.gaps.length,
        totalNights: 14,
      },
      period: { lastNight: "2027-01-20", start: TODAY },
      ratesMissing: false,
      roomsWithoutRates: 0,
      today: TODAY,
      urgent: {
        byRoom: [
          { dates: ["2026-12-22", "2026-12-23"], property: "North House", room: "101" },
          { dates: ["2026-12-24"], property: "North House", room: "102" },
        ],
        days: 3,
        excludedProperties: [],
        nights: screen.urgent.length,
        roomsOmitted: 0,
      },
    });
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(JSON.stringify(await yuraToolLoaders.vacantGaps(ctx(VIEWER).session))).not.toContain(SECRET);
  });

  it("밤 수 · 건물로 거르고, 근거는 같은 시작일의 판매 캘린더(묻는 쪽)", async () => {
    mocks.ops.mockResolvedValue(ops([...rows, gridRow("South House::202")]));
    const long = dataOf(await run("vacant_gaps", { minNights: 3 })) as unknown as { gaps: { total: number; list: Array<{ nights: number }> }; urgent: { nights: number } };
    expect(long.gaps.list.map((gap) => gap.nights)).toEqual([30, 11]);
    expect(long.urgent.nights).toBe(6); // 임박 빈방은 밤 수로 거르지 않는다.
    const south = dataOf(await run("vacant_gaps", { property: "South House" })) as unknown as { gaps: { total: number }; urgent: { nights: number } };
    expect([south.gaps.total, south.urgent.nights]).toEqual([1, 3]);
    expect(await run("vacant_gaps", { property: "West House" })).toEqual({ data: { properties: ["North House", "South House"], propertyNotFound: true }, evidence: [], ok: true });
    for (const [surface, href] of [["admin", "/admin/ops/calendar"], ["mobile", "/mobile/ops/calendar"]] as const) {
      const result = await run("vacant_gaps", { property: "South House" }, ctx(VIEWER, surface));
      expect(result.ok && result.evidence).toEqual([{ href, kind: "vacancy", label: `${TODAY} – 2027-01-20`, params: { mode: "rolling", property: "South House", start: TODAY } }]);
      expect(result.ok && normalizeYuraEvidence(result.evidence)).toEqual(result.ok && result.evidence);
    }
  });

  it("회사가 「임박 빈방」에서 뺀 건물은 임박에서만 빠진다", async () => {
    mocks.ops.mockResolvedValue(ops([gridRow("North House::101"), gridRow("South House::201")], { urgentVacantExcluded: ["South House"] }));
    type Out = { gaps: { total: number }; urgent: { nights: number; excludedProperties: string[] } };
    const out = dataOf(await run("vacant_gaps", {})) as unknown as Out;
    expect([out.urgent.nights, out.gaps.total]).toEqual([3, 2]);
    expect(out.urgent.excludedProperties).toEqual(["South House"]);
    // 뺀 건물만 물으면 임박 0 — 이유(뺀 건물)를 같이 알린다. 범위 밖의 뺀 건물은 싣지 않는다.
    const south = dataOf(await run("vacant_gaps", { property: "South House" })) as unknown as Out;
    expect([south.urgent.nights, south.urgent.excludedProperties]).toEqual([0, ["South House"]]);
    const north = dataOf(await run("vacant_gaps", { property: "North House" })) as unknown as Out;
    expect([north.urgent.nights, north.urgent.excludedProperties]).toEqual([3, []]);
  });

  it("요금이 아직 없으면 0 이 아니라 「판단할 수 없다」를 알린다 — 묻는 범위 기준", async () => {
    mocks.ops.mockResolvedValue(ops([gridRow("North House::101", { noRateOn: DATES })], { hasRates: false }));
    expect(dataOf(await run("vacant_gaps", {}))).toMatchObject({ gaps: { total: 0 }, ratesMissing: true, roomsWithoutRates: 1, urgent: { nights: 0 } });
    // 회사에 요금은 있지만 South House 에는 아직 없다.
    mocks.ops.mockResolvedValue(ops([gridRow("North House::101"), gridRow("South House::201", { noRateOn: DATES }), gridRow("South House::202", { noRateOn: DATES })]));
    expect(dataOf(await run("vacant_gaps", { property: "South House" }))).toMatchObject({ gaps: { total: 0 }, ratesMissing: true, roomsWithoutRates: 2 });
    expect(dataOf(await run("vacant_gaps", {}))).toMatchObject({ gaps: { total: 1 }, ratesMissing: false, roomsWithoutRates: 2 });
    expect(dataOf(await run("vacant_gaps", { property: "North House" }))).toMatchObject({ ratesMissing: false, roomsWithoutRates: 0 });
  });

  it("방이 없는 회사는 「숙소 없음」, 방 · 차단 · 요금을 못 읽었으면 failed", async () => {
    mocks.ops.mockResolvedValue(ops([], { hasRates: false }));
    expect(await run("vacant_gaps", {})).toEqual({ data: { noRooms: true, period: { lastNight: "2027-01-20", start: TODAY } }, evidence: [], ok: true });
    mocks.ops.mockResolvedValue(ops([], { roomsLoadFailed: true }));
    expect(await run("vacant_gaps", {})).toEqual({ error: "failed", ok: false });
    for (const readFailed of [["blocks"], ["rates"]]) {
      mocks.ops.mockResolvedValue(ops(rows, { readFailed }));
      expect(await run("vacant_gaps", {})).toEqual({ error: "failed", ok: false });
    }
    mocks.locale.mockRejectedValue(new Error("org_locale_read_failed"));
    mocks.ops.mockResolvedValue(ops(rows));
    expect(await run("vacant_gaps", {})).toEqual({ error: "failed", ok: false });
  });

  it("구간 · 임박 방은 상한까지만 싣고 남은 수를 알린다", async () => {
    const many = Array.from({ length: VACANT_GAPS_MAX + 4 }, (_, i) => gridRow(`North House::${100 + i}`));
    mocks.ops.mockResolvedValue(ops(many));
    const out = dataOf(await run("vacant_gaps", {})) as unknown as { gaps: { total: number; omitted: number; list: unknown[] }; urgent: { nights: number; roomsOmitted: number; byRoom: unknown[] } };
    expect([out.gaps.total, out.gaps.list.length, out.gaps.omitted]).toEqual([VACANT_GAPS_MAX + 4, VACANT_GAPS_MAX, 4]);
    expect([out.urgent.nights, out.urgent.byRoom.length, out.urgent.roomsOmitted]).toEqual([(VACANT_GAPS_MAX + 4) * 3, URGENT_ROOMS_MAX, VACANT_GAPS_MAX + 4 - URGENT_ROOMS_MAX]);
  });
});

describe("화면과 같은 식인가 — 화면 쪽이 바뀌면 여기서 걸린다", () => {
  const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
  /** `fn({ … })` 에 넣는 값들을 한 줄씩(이름 순). 건물 빼기 값은 만드는 자리만 달라 뺀다. */
  function callArgs(source: string, fn: string): string[] {
    const at = source.indexOf(`${fn}({`);
    expect(at).toBeGreaterThan(-1);
    const body = source
      .slice(at + fn.length + 2, source.indexOf("})", at))
      .replace(/\s+/g, " ")
      .replace(/blockedCellKeys/g, "blockedCells")
      .trim()
      .replace(/,$/, "");
    return body
      .split(/,\s*(?=[A-Za-z]+\s*(?::|,|$))/)
      .map((part) => part.trim())
      .filter((part) => !part.startsWith("excludedProperties"))
      .sort();
  }
  const mine = read("src/lib/ai-yura/tools/sales-vacancy.ts");

  it.each(["src/components/admin/ops/ops-calendar-grid.tsx", "src/components/mobile/ops/mobile-ops-calendar.tsx"])("%s 의 임박 빈방 · 빈 구간 판정과 같은 값을 넣는다", (path) => {
    const screen = read(path);
    for (const fn of ["opsUrgentVacantCells", "opsVacantGaps"]) {
      const args = callArgs(mine, fn);
      expect(args.length).toBeGreaterThan(4);
      expect(args).toEqual(callArgs(screen, fn));
    }
  });

  it("PC 예약 캘린더의 빈방 식 — 묵는 밤 · 차단 · 나누기 함수가 그대로다", () => {
    const screen = read("src/components/admin/calendar/admin-reservation-console.tsx").replace(/\s+/g, " ");
    expect(screen).toContain("collectBlockedRooms(roomBlocks, today, (block) => block.roomKey)");
    expect(screen).toContain("reservation.checkInDate <= today && reservation.checkOutDate > today");
    expect(screen).toContain("splitVacantRooms(");
  });
});
