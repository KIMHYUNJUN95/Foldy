import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/** 「유라에게 묻기」 Y2 — 도구가 쓰는 실제 읽기 포장. 이미 있는 서버 함수의 결과에서 **필요한 칸만** 넘기는지 본다. */

const mocks = vi.hoisted(() => ({
  cleaning: vi.fn(),
  detail: vi.fn(),
  handoffs: vi.fn(),
  home: vi.fn(),
  locale: vi.fn(),
  sales: vi.fn(),
  search: vi.fn(),
}));
vi.mock("@/lib/home", () => ({ getHomeCheckInOutCounts: mocks.home }));
vi.mock("@/lib/cleaning", () => ({ getCleaningOperatingDateKey: () => "2026-12-22" }));
vi.mock("@/lib/ops-sales-summary-server", () => ({ getOpsSalesSummary: mocks.sales }));
vi.mock("@/actions/ops-calendar-search", () => ({ searchOpsReservations: mocks.search }));
vi.mock("@/actions/ops-calendar", () => ({ loadReservationDetail: mocks.detail }));
vi.mock("@/lib/admin-cleaning", () => ({ getAdminCleaningToday: mocks.cleaning }));
vi.mock("@/lib/ai-handoffs/server", () => ({ loadHandoffQueue: mocks.handoffs }));
vi.mock("@/lib/org-locale", () => ({ readOrgLocale: mocks.locale }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({ service: true }) }));
// 청소 하루는 방 목록의 던지는 판을 같이 읽는다(읽기 실패 → failed).
vi.mock("@/lib/rooms", () => ({ getActiveRoomCatalogOrThrow: async () => [] }));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: async () => ({ server: true }) }));

import type { AppSession } from "@/lib/session";
import { yuraToolLoaders } from "@/lib/ai-yura/chat/chat-tool-loaders";

const session = { organization: { id: "org-1" }, user: { id: "user-1" } } as unknown as AppSession;
const metrics = { adr: 100, availableNights: 60, commission: 10, net: 90, occupancyPct: 50, occupiedNights: 30, revenue: 3000, revpar: 50, roomCount: 2, vacantNights: 30 };

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("yuraToolLoaders", () => {
  it("답 도중 회사가 바뀌었는지 보는 확인이 늘 함께 간다", () => expect(yuraToolLoaders.sameCompany).toBeTypeOf("function"));
  it("todayCounts — 홈과 같은 숫자 · 같은 날짜", async () => {
    mocks.home.mockResolvedValue({ data: { checkIns: 3, checkOuts: 2 }, status: "ok" });
    expect(await yuraToolLoaders.todayCounts(session)).toEqual({ checkIns: 3, checkOuts: 2, date: "2026-12-22" });
    mocks.home.mockResolvedValue({ status: "error" });
    expect(await yuraToolLoaders.todayCounts(session)).toBeNull();
  });

  it("salesSummary — 건물 전체 · 통화는 회사 설정에서, 객실 · 채널 · 전년 재료는 넘기지 않는다", async () => {
    mocks.locale.mockResolvedValue({ currencyCode: "USD", timezone: "America/New_York" });
    mocks.sales.mockResolvedValue({
      byChannel: [{ channel: "airbnb" }],
      byProperty: [{ ...metrics, channels: [], propertyName: "P1", rooms: [{ roomLabel: "101" }] }],
      days: 31,
      endExclusive: "2027-01-01",
      previous: { rooms: [] },
      reservationCount: 7,
      start: "2026-12-01",
      totals: metrics,
    });
    const out = await yuraToolLoaders.salesSummary(session, { mode: "monthly", month: "2026-12" });
    expect(mocks.sales).toHaveBeenCalledWith(session, { mode: "monthly", month: "2026-12", properties: [], start: "2026-12-01" });
    expect(mocks.locale).toHaveBeenCalledWith({ service: true }, "org-1");
    expect(out).toEqual({
      byProperty: [{ adr: 100, availableNights: 60, includedInTotals: true, occupancyPct: 50, occupiedNights: 30, propertyName: "P1", revenue: 3000 }],
      currencyCode: "USD",
      days: 31,
      endExclusive: "2027-01-01",
      reservationCount: 7,
      start: "2026-12-01",
      totals: { adr: 100, availableNights: 60, commission: 10, net: 90, occupancyPct: 50, occupiedNights: 30, revenue: 3000, revpar: 50, roomCount: 2 },
    });
  });

  it("salesSummary — 회사가 합계에서 빼 둔 건물은 화면처럼 합계에서 빠진다(건물 줄에는 남고 표시가 붙는다)", async () => {
    mocks.locale.mockResolvedValue({ currencyCode: "USD", timezone: "America/New_York" });
    const row = (propertyName: string, revenue: number, occupiedNights: number, reservationCount: number) => ({
      adr: revenue / occupiedNights,
      availableNights: 31,
      channels: [],
      commission: revenue / 10,
      futureTotalNights: 0,
      futureVacantNights: 0,
      net: revenue - revenue / 10,
      occupancyPct: 0,
      occupiedNights,
      propertyName,
      reservationCount,
      revenue,
      revpar: 0,
      roomCount: 1,
      rooms: [],
      vacantNights: 31 - occupiedNights,
      zeroPriceCount: 0,
    });
    mocks.sales.mockResolvedValue({
      byChannel: [],
      byProperty: [row("North House", 3000, 10, 4), row("Owner Flat", 9000, 20, 3)],
      days: 31,
      endExclusive: "2027-01-01",
      futureVacancy: { days: 0, totalNights: 0, vacantNights: 0 },
      reservationCount: 7,
      salesTotalExcluded: ["Owner Flat"],
      start: "2026-12-01",
      // 서버 합계는 모든 건물을 더한 값이다 — 화면은 이것을 그대로 쓰지 않는다.
      totals: { ...metrics, revenue: 12000 },
    });
    const out = await yuraToolLoaders.salesSummary(session, { mode: "monthly", month: "2026-12" });
    expect(out?.totals).toMatchObject({ availableNights: 31, commission: 300, net: 2700, occupiedNights: 10, revenue: 3000, roomCount: 1 });
    expect(out?.reservationCount).toBe(4);
    expect(out?.byProperty.map((p) => [p.propertyName, p.includedInTotals, p.revenue])).toEqual([
      ["North House", true, 3000],
      ["Owner Flat", false, 9000],
    ]);
  });

  it("salesSummary — 빼 둔 건물만 있는 회사는 빼지 않는다(화면과 같은 규칙)", async () => {
    mocks.locale.mockResolvedValue({ currencyCode: "USD" });
    mocks.sales.mockResolvedValue({
      byProperty: [{ ...metrics, channels: [], propertyName: "Owner Flat" }],
      days: 31,
      endExclusive: "2027-01-01",
      reservationCount: 7,
      salesTotalExcluded: ["Owner Flat"],
      start: "2026-12-01",
      totals: metrics,
    });
    const out = await yuraToolLoaders.salesSummary(session, { mode: "monthly", month: "2026-12" });
    expect(out?.totals.revenue).toBe(3000);
    expect(out?.reservationCount).toBe(7);
    expect(out?.byProperty[0].includedInTotals).toBe(true);
  });

  it("salesSummary — 앞으로 30일은 rolling 으로", async () => {
    mocks.locale.mockResolvedValue({ currencyCode: "JPY" });
    mocks.sales.mockResolvedValue({ byProperty: [], days: 30, endExclusive: "2027-01-21", reservationCount: 0, start: "2026-12-22", totals: metrics });
    await yuraToolLoaders.salesSummary(session, { mode: "rolling", start: "2026-12-22" });
    expect(mocks.sales).toHaveBeenCalledWith(session, { mode: "rolling", month: "2026-12", properties: [], start: "2026-12-22" });
  });

  it("searchReservations — 막대에서 이름 · 날짜 · 채널만", async () => {
    mocks.search.mockResolvedValue({
      ok: true,
      results: [{ bar: { channel: "airbnb", checkIn: "2026-12-24", checkOut: "2026-12-26", guestName: "Kim", id: "r1", isCancelled: false, phone: "+1-415-555-0142" }, propertyName: "P1", roomIds: ["x"], roomLabel: "101" }],
    });
    expect(await yuraToolLoaders.searchReservations("kim")).toEqual({
      ok: true,
      results: [{ channel: "airbnb", checkIn: "2026-12-24", checkOut: "2026-12-26", guestName: "Kim", id: "r1", isCancelled: false, propertyName: "P1", roomLabel: "101" }],
    });
    mocks.search.mockResolvedValue({ error: "forbidden", ok: false });
    expect(await yuraToolLoaders.searchReservations("kim")).toEqual({ error: "forbidden", ok: false });
  });

  it("reservationDetail — 연락처 · 주소 · 메모 · 손님 요청은 넘기지 않는다", async () => {
    mocks.detail.mockResolvedValue({
      detail: {
        address: "1 Main St",
        channelName: "Airbnb",
        channelReference: "HM123",
        checkIn: "2026-12-24",
        checkOut: "2026-12-26",
        commission: 30,
        email: "kim@example.com",
        guestComments: "late",
        guestName: "Kim",
        id: "r1",
        internalNotes: "vip",
        mobile: "+1-415-555-0143",
        numAdult: 2,
        numChild: 0,
        phone: "+1-415-555-0142",
        price: 300,
        propertyName: "P1",
        roomLabel: "101",
        status: "confirmed",
      },
      ok: true,
    });
    const out = await yuraToolLoaders.reservationDetail("r1");
    expect(out).toEqual({
      detail: { channelName: "Airbnb", checkIn: "2026-12-24", checkOut: "2026-12-26", commission: 30, guestName: "Kim", id: "r1", numAdult: 2, numChild: 0, price: 300, propertyName: "P1", roomLabel: "101", status: "confirmed" },
      ok: true,
    });
    mocks.detail.mockResolvedValue({ error: "not_found", ok: false });
    expect(await yuraToolLoaders.reservationDetail("r1")).toEqual({ error: "not_found", ok: false });
  });

  it("cleaningDay — 건물 · 상태만, 읽기 실패 표시가 있으면 null(숫자를 만들지 않는다)", async () => {
    mocks.cleaning.mockResolvedValue({ loadError: false, tasks: [{ buildingRaw: "P1", guest: "Kim", staffName: "Lee", status: "done" }] });
    expect(await yuraToolLoaders.cleaningDay(session, "2026-12-22")).toEqual({ date: "2026-12-22", tasks: [{ building: "P1", status: "done" }] });
    expect(mocks.cleaning).toHaveBeenCalledWith(session, "2026-12-22");
    // 2인 방에서 한 사람만 끝냈으면 화면 숫자(`roomStatusOf`)처럼 「진행 중」으로 센다(Y5-3).
    mocks.cleaning.mockResolvedValue({ loadError: false, tasks: [{ buildingRaw: "P1", partial: { done: 1, need: 2 }, status: "done" }, { buildingRaw: "P1", partial: null, status: "done" }] });
    expect((await yuraToolLoaders.cleaningDay(session, "2026-12-22"))?.tasks.map((task) => task.status)).toEqual(["progress", "done"]);
    mocks.cleaning.mockResolvedValue({ loadError: true, tasks: [] });
    expect(await yuraToolLoaders.cleaningDay(session, "2026-12-22")).toBeNull();
  });

  it("handoffCounts — 세션의 회사 · 사람으로 읽고 열린 묶음 수만", async () => {
    mocks.handoffs.mockResolvedValue({ counts: { done: 9, mine: 1, others: 2, overdue: 1, unclaimed: 3 }, unclaimed: [{ summary: "secret" }] });
    expect(await yuraToolLoaders.handoffCounts(session)).toEqual({ mine: 1, others: 2, overdue: 1, unclaimed: 3 });
    expect(mocks.handoffs).toHaveBeenCalledWith({ service: true }, { organizationId: "org-1", userId: "user-1" });
  });
});
