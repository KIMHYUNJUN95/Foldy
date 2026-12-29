import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// 회사를 바꿨는지의 확인은 `yura-company-guard.test.ts` 가 따로 본다.
vi.mock("@/lib/ai-yura/chat/company-guard", () => ({ sameCompany: async () => true }));

/**
 * 유라 Y5-2 매출 묶음 — `revenue_report` · `revenue_compare` · `bookings_by_country`, 그리고 판매 묶음 2개의 낱말 고르기.
 * 문서 51c §8-1. 실제 로더 포장과 도구를 이어서 돌린다 — 화면이 읽는 본체만 가짜다.
 */

const mocks = vi.hoisted(() => ({
  compare: vi.fn(),
  countries: vi.fn(),
  filters: vi.fn(),
  locale: vi.fn(),
  revenue: vi.fn(),
}));
vi.mock("@/lib/admin-calendar-dashboard", () => ({ getAdminCalendarDashboardData: vi.fn(), toJstDateString: () => "2026-12-22" }));
vi.mock("@/lib/ops-calendar", () => ({ getOpsCalendarData: vi.fn(), getOpsRecentBookings: vi.fn(), getOpsRoomLines: vi.fn(), opsCalendarWindow: vi.fn() }));
vi.mock("@/lib/org-locale", () => ({ readOrgLocale: mocks.locale }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({ service: true }) }));
vi.mock("@/lib/home", () => ({ getHomeCheckInOutCounts: vi.fn() }));
vi.mock("@/lib/cleaning", () => ({ canReadAllCleaningSessions: () => false, getCleaningOperatingDateKey: () => "2026-12-22" }));
vi.mock("@/lib/ops-sales-summary-server", () => ({ getOpsSalesSummary: vi.fn() }));
vi.mock("@/actions/ops-calendar-search", () => ({ loadOpsReservationPlacement: vi.fn(), searchOpsReservations: vi.fn() }));
vi.mock("@/actions/ops-calendar", () => ({ loadOpsChangeHistory: vi.fn(), loadReservationDetail: vi.fn(), loadReservationMoveTargets: vi.fn(), loadRoomAvailability: vi.fn() }));
vi.mock("@/actions/ops-ota-links", () => ({ loadRoomOtaLinks: vi.fn() }));
vi.mock("@/lib/admin-cleaning", () => ({ getAdminCleaningToday: vi.fn() }));
vi.mock("@/lib/ai-handoffs/server", () => ({ loadHandoffQueue: vi.fn() }));
vi.mock("@/lib/ops-countries-server", () => ({ getOpsCountriesData: mocks.countries, resolveCountriesFilters: mocks.filters }));
vi.mock("@/lib/ops-revenue-server", () => ({ getOpsRevenueCompareData: mocks.compare, getOpsRevenueData: mocks.revenue }));

import { yuraEvidenceHref } from "@/components/ai/yura-chat/yura-chat-model";
import { normalizeYuraEvidence } from "@/lib/ai-yura/chat/chat-model";
import { yuraToolLoaders } from "@/lib/ai-yura/chat/chat-tool-loaders";
import { runYuraTool, type YuraToolContext } from "@/lib/ai-yura/chat/chat-tools";
import { resolveYuraBundleLevels } from "@/lib/ai-yura/tools/bundle-levels";
import { loadableYuraBundles, pickYuraBundles } from "@/lib/ai-yura/tools/bundle-select";
import { YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";
import { COUNTRIES_MAX, REPORT_AHEAD_DAYS, REPORT_BUILDINGS_MAX, REPORT_FROM_MIN, REPORT_SPAN_DAYS_MAX, YURA_SALES_REPORTS_BUNDLE } from "@/lib/ai-yura/tools/sales-reports-bundle";
import type { YuraToolLoaders } from "@/lib/ai-yura/tools/types";
import { emptyAgg, type CountryAgg } from "@/lib/ops-countries";
import { buildOccupancySummary, defaultIncludedProperties } from "@/lib/ops-occupancy-summary";
import { emptyCell, type RevenueCell } from "@/lib/ops-revenue";
import { totalOf } from "@/lib/ops-revenue-compare";
import { buildRevenueSummary } from "@/lib/ops-revenue-summary";
import { bundleDescriptionChars, BUNDLE_DESCRIPTION_CHARS_MAX } from "../yura-actions/action-coverage";

const TODAY = "2026-12-22";
const addDaysKey = (key: string, days: number) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};
const ADMIN = ["ops_admin.access", "admin_web.access"];
const TOOLS = YURA_SALES_REPORTS_BUNDLE.tools;

function ctx(capabilities: string[], surface: "admin" | "mobile" = "admin"): YuraToolContext {
  return { context: null, session: { capabilities, enabledFeatures: [], organization: { id: "org-1" }, supportMode: null, user: { id: "user-1" } } as never, surface, today: TODAY };
}
const run = (name: string, input: Record<string, unknown>, context = ctx(ADMIN), loaders: YuraToolLoaders = yuraToolLoaders) => runYuraTool(name, input, context, loaders, TOOLS);
const dataOf = (result: Awaited<ReturnType<typeof run>>) => {
  if (!result.ok) throw new Error(`tool failed: ${result.error}`);
  return result.data as Record<string, never>;
};
const round1 = (value: number | null) => (value === null ? null : Math.round(value * 10) / 10);

const cell = (revenue: number, occupiedNights: number, availableNights = 62, over: Partial<RevenueCell> = {}): RevenueCell => ({ ...emptyCell(), airbnb: revenue, availableNights, commission: Math.round(revenue * 0.15), occupiedNights, revenue, ...over });
const property = (name: string, defaultExcluded = false) => ({ defaultExcluded, name, roomCount: 2, rooms: [{ key: `${name}-1`, label: "1" }, { key: `${name}-2`, label: "2" }] });

function revenueData(over: Record<string, unknown> = {}) {
  const months = ["2026-11", "2026-12", "2027-01"];
  return {
    forwardCells: { "2026-12": { North: cell(0, 40), South: cell(0, 31) }, "2027-01": { North: cell(0, 10), South: cell(0, 0) } },
    forwardMonths: ["2026-12", "2027-01"],
    forwardPreviousCells: {},
    mode: "month",
    monthCells: {
      "2025-11": { North: cell(700_000, 40) },
      "2025-12": { North: cell(800_000, 45) },
      "2026-11": { North: cell(900_000, 50, 60), South: cell(300_000, 20, 60) },
      "2026-12": { Hidden: cell(999_999, 60), North: cell(1_000_000, 40), South: cell(500_000.4, 31, 62, { airbnb: 0, booking: 500_000.4 }) },
    },
    monthRoomCells: {},
    months,
    previousRange: { from: "2025-12-01", to: "2025-12-31" },
    previousRangeCells: { North: cell(800_000, 45) },
    previousRangeRoomCells: {},
    properties: [property("North"), property("South"), property("Hidden", true)],
    range: { from: "2026-12-01", to: "2026-12-31" },
    rangeCells: { Hidden: cell(999_999, 60), North: cell(1_000_000, 40), South: cell(500_000.4, 31, 62, { airbnb: 0, booking: 500_000.4 }) },
    rangeRoomCells: { "North-1": cell(600_000, 25, 31), "North-2": cell(400_000, 15, 31), "South-1": cell(300_000, 20, 31), "South-2": cell(200_000, 11, 31) },
    today: TODAY,
    ...over,
  };
}
function compareData(over: Record<string, unknown> = {}) {
  return {
    a: { mode: "month", range: { from: "2026-11-01", to: "2026-11-30" } },
    aCells: { Fresh: cell(200_000, 10), Hidden: cell(999_999, 30), North: cell(900_000, 50), South: cell(300_000, 20) },
    aRoomCells: {},
    b: { mode: "month", range: { from: "2025-11-01", to: "2025-11-30" } },
    bCells: { Gone: cell(100_000, 5), North: cell(700_000, 40), South: cell(400_000, 25) },
    bRoomCells: {},
    properties: [property("North"), property("South"), property("Fresh"), property("Gone"), property("Hidden", true)].map(({ defaultExcluded, name, roomCount }) => ({ defaultExcluded, name, roomCount })),
    roomFirstSale: {},
    rooms: {},
    today: TODAY,
    ...over,
  };
}
const agg = (groups: Record<string, [number, number]>, over: Partial<CountryAgg> = {}): CountryAgg => {
  const cells = Object.fromEntries(Object.entries(groups).map(([key, [count, nights]]) => [key, { count, fullNights: nights, nights }]));
  const count = Object.values(groups).reduce((sum, [value]) => sum + value, 0);
  const nights = Object.values(groups).reduce((sum, [, value]) => sum + value, 0);
  const unknown = groups[""]?.[0] ?? 0;
  const unknownNights = groups[""]?.[1] ?? 0;
  return {
    ...emptyAgg(),
    count,
    countries: Object.keys(groups).filter((key) => key !== "").length,
    fullNights: nights,
    groups: cells,
    nights,
    sourceNights: { confirmed: nights - unknownNights, estimated: 0, phone: 0, unknown: unknownNights },
    sources: { confirmed: count - unknown, estimated: 0, phone: 0, unknown },
    ...over,
  };
};
function countriesData(over: Record<string, unknown> = {}) {
  return {
    basis: "checkin",
    building: null,
    buildings: ["North", "South"],
    channel: null,
    companyHasReservations: true,
    compare: { allowed: true },
    current: agg({ "": [2, 4], KR: [10, 30], US_CA: [6, 24] }),
    excludedBuildings: ["Hidden"],
    mergeUsCa: true,
    mode: "custom",
    months: [],
    monthsEnd: "2026-11",
    overall: null,
    previous: agg({ "": [1, 2], KR: [8, 20] }),
    previousRange: { from: "2024-12-01", to: "2025-11-30" },
    range: { from: "2025-12-01", to: "2026-11-30" },
    today: TODAY,
    ...over,
  };
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.locale.mockResolvedValue({ currencyCode: "USD", timezone: "America/New_York" });
  mocks.revenue.mockResolvedValue(revenueData());
  mocks.compare.mockResolvedValue(compareData());
  mocks.filters.mockImplementation(async (_session: unknown, params: Record<string, string>) => ({ basis: params.basis, building: params.building ?? null, channel: params.channel ?? null, mode: params.mode ?? "custom", range: { from: "2025-12-01", to: "2026-11-30" } }));
  mocks.countries.mockResolvedValue(countriesData());
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("권한 — 화면의 문과 같다(매출 권한 + 관리자 웹 접근), 읽기 전에 거절", () => {
  it.each([
    ["권한 없음", []],
    ["판매 캘린더 권한만", ["ops_calendar.view", "admin_web.access"]],
    ["매출 권한만(관리자 웹 접근 없음)", ["ops_admin.access"]],
    ["관리자 웹 접근만", ["admin_web.access"]],
  ])("%s → 도구 3개 모두 no_permission, 아무것도 읽지 않는다", async (_name, capabilities) => {
    for (const tool of TOOLS) {
      for (const surface of ["admin", "mobile"] as const) expect(await run(tool.name, {}, ctx(capabilities, surface))).toEqual({ error: "no_permission", ok: false });
    }
    for (const mock of Object.values(mocks)) expect(mock).not.toHaveBeenCalled();
  });
  it("국가별 본체가 스스로 거절하면(null) no_permission", async () => {
    mocks.countries.mockResolvedValue(null);
    expect(await run("bookings_by_country", {})).toEqual({ error: "no_permission", ok: false });
  });
});

describe("revenue_report — 한 달의 매출 · 가동률", () => {
  it.each([
    ["달 모양", { month: "2026-12-01" }],
    ["13월", { month: "2026-13" }],
    ["글자 아님", { month: 12 }],
    ["먼 앞날(집계 달을 대량으로 만들게 된다)", { month: "9999-12" }],
    ["오늘부터 3년 뒤를 넘는 달", { month: "2029-12" }],
    ["2000년 전", { month: "1999-12" }],
  ])("잘못된 입력(%s) → invalid_input, 읽지 않는다", async (_name, input) => {
    expect(await run("revenue_report", input)).toEqual({ error: "invalid_input", ok: false });
    expect(mocks.revenue).not.toHaveBeenCalled();
  });

  it("범위의 양끝 달은 받는다 — 2000-01 · 오늘부터 3년 뒤가 든 달의 앞 달", async () => {
    expect((await run("revenue_report", { month: "2000-01" })).ok).toBe(true);
    expect((await run("revenue_report", { month: "2029-11" })).ok).toBe(true);
  });

  it("이번 값이 없으면(판매 박 · 객실박 0) ADR · RevPAR 증감은 -100 이 아니라 null — PC 화면의 「—」", async () => {
    mocks.revenue.mockResolvedValue(revenueData({ rangeCells: { North: cell(0, 0, 0), South: cell(0, 0, 0) }, rangeRoomCells: {} }));
    const out = dataOf(await run("revenue_report", {})) as never as { revenue: { adr: unknown; changePct: Record<string, unknown>; revpar: unknown } };
    expect(out.revenue).toMatchObject({ adr: null, changePct: { adr: null, revpar: null }, revpar: null });
    // 객실박은 있는데 팔린 박이 없는 달: ADR 은 없고 RevPAR 은 0 — RevPAR 증감은 화면처럼 그대로 낸다.
    mocks.revenue.mockResolvedValue(revenueData({ rangeCells: { North: cell(0, 0), South: cell(0, 0) }, rangeRoomCells: {} }));
    const sold0 = dataOf(await run("revenue_report", {})) as never as { revenue: { changePct: Record<string, unknown> } };
    expect(sold0.revenue.changePct).toMatchObject({ adr: null, revpar: -100 });
  });

  type Occupancy = { availableNights: number; forward: Array<{ month: string; pct: number | null; vacantNights: number }>; pct: number | null; vacantNights: number | null };

  it("forward 는 물어본 달도 싣는다 — 예약 없는 앞달의 빈 밤이 거기에만 있다", async () => {
    const out = dataOf(await run("revenue_report", {})) as never as { occupancy: Occupancy };
    expect(out.occupancy.forward.map((row) => row.month)).toEqual(["2026-12", "2027-01"]);
    // 예약이 하나도 없는 앞달: 그 달의 숫자는 분모가 0(예약 있는 건물만 센다)이고, forward 에는 모든 방의 빈 밤이 있다.
    mocks.revenue.mockResolvedValue(
      revenueData({
        forwardCells: { "2026-12": { North: cell(0, 40), South: cell(0, 31) }, "2027-02": { North: cell(0, 0, 28), South: cell(0, 0, 28) } },
        forwardMonths: ["2026-12", "2027-02"],
        previousRange: { from: "2026-02-01", to: "2026-02-28" },
        previousRangeCells: {},
        range: { from: "2027-02-01", to: "2027-02-28" },
        rangeCells: { North: cell(0, 0, 0), South: cell(0, 0, 0) },
        rangeRoomCells: {},
      }),
    );
    const empty = dataOf(await run("revenue_report", { month: "2027-02" })) as never as { occupancy: Occupancy };
    expect(empty.occupancy).toMatchObject({ availableNights: 0, pct: null, vacantNights: null });
    expect(empty.occupancy.forward.find((row) => row.month === "2027-02")).toEqual({ month: "2027-02", pct: 0, vacantNights: 56 });
  });

  it("forward 범위 밖의 앞달도 빈 밤을 0 으로 말하지 않는다 — 분모가 0 이면 null", async () => {
    mocks.revenue.mockResolvedValue(
      revenueData({ previousRange: { from: "2026-09-01", to: "2026-09-30" }, previousRangeCells: {}, range: { from: "2027-09-01", to: "2027-09-30" }, rangeCells: { North: cell(0, 0, 0), South: cell(0, 0, 0) }, rangeRoomCells: {} }),
    );
    const out = dataOf(await run("revenue_report", { month: "2027-09" })) as never as { occupancy: Occupancy };
    expect(out.occupancy.forward.map((row) => row.month)).not.toContain("2027-09");
    expect(out.occupancy).toMatchObject({ availableNights: 0, pct: null, vacantNights: null });
    // 분모가 있으면 화면 값 그대로다.
    mocks.revenue.mockResolvedValue(revenueData());
    expect((dataOf(await run("revenue_report", {})) as never as { occupancy: Occupancy }).occupancy.vacantNights).toBe(124 - 71);
  });

  it("설명: 그 달 숫자는 예약 있는 건물만 · forward 는 모든 방 · 빈 밤은 forward · 없으면 모른다", () => {
    const description = TOOLS.find((tool) => tool.name === "revenue_report")?.description ?? "";
    expect(description).toMatch(/occupancy's own numbers count only properties with a booked night that month/);
    expect(description).toMatch(/forward counts every room/);
    expect(description).toMatch(/vacant nights of this or a coming month use forward/);
    expect(description).toMatch(/not in forward is not known/);
    expect(description).toMatch(/vacantNights null[^.]*never zero/);
    // 설명이 말하는 분모가 본체와 같다: 그 달 팔린 밤이 없는 건물은 분모 0, 「앞으로」는 그 규칙 없이.
    const server = readFileSync(join(process.cwd(), "src/lib/ops-revenue-server.ts"), "utf8");
    expect(server).toContain("open.set(name, raw || cell.occupiedNights > 0);");
    expect(server).toContain("forwardCells[month] = toRecord(summarize(monthPiece(month), true).properties);");
  });

  it("작년에만 팔린 건물은 조용히 빠지지 않는다 — 이름과 작년 매출을 따로 싣는다(회사가 뺀 건물은 제외)", async () => {
    mocks.revenue.mockResolvedValue(
      revenueData({
        previousRangeCells: { Closed: cell(450_000, 20), Hidden: cell(1, 1), North: cell(800_000, 45) },
        properties: [property("North"), property("South"), property("Closed"), property("Hidden", true)],
      }),
    );
    const out = dataOf(await run("revenue_report", {})) as never as { revenue: Record<string, unknown> };
    expect((out.revenue.byProperty as Array<{ property: string }>).map((row) => row.property)).toEqual(["North", "South"]);
    expect(out.revenue.soldOnlyLastYear).toEqual([{ previousYearRevenue: 450_000, property: "Closed" }]);
    expect(out.revenue.soldOnlyLastYearOmitted).toBe(0);
    expect((dataOf(await run("revenue_report", {})) as never as { revenue: { soldOnlyLastYear: unknown[] } }).revenue.soldOnlyLastYear).toHaveLength(1);
  });

  it("화면과 같은 인자: 월 모드 · 그 달 1일 ~ 말일 · 앞으로 달 수(PC 6 · 모바일 3)", async () => {
    await run("revenue_report", {});
    expect(mocks.revenue).toHaveBeenLastCalledWith(expect.anything(), { forward: 6, mode: "month", range: { from: "2026-12-01", to: "2026-12-31" } });
    await run("revenue_report", { month: "2026-02" }, ctx(ADMIN, "mobile"));
    expect(mocks.revenue).toHaveBeenLastCalledWith(expect.anything(), { forward: 3, mode: "month", range: { from: "2026-02-01", to: "2026-02-28" } });
  });

  it("숫자는 화면의 요약 함수가 낸 값 그대로다 — 회사가 뺀 건물은 합계에 없다", async () => {
    const data = revenueData();
    const included = defaultIncludedProperties(data as never);
    const revenue = buildRevenueSummary(data as never, included);
    const occupancy = buildOccupancySummary(data as never, included);
    const result = await run("revenue_report", {});
    const out = dataOf(result) as never as { occupancy: Record<string, unknown>; revenue: Record<string, unknown>; trend: unknown[] } & Record<string, unknown>;
    expect(included).toEqual(["North", "South"]);
    expect(out).toMatchObject({ asOf: TODAY, currencyCode: "USD", excludedProperties: ["Hidden"], includedProperties: 2, period: { from: "2026-12-01", previousFrom: "2025-12-01", previousTo: "2025-12-31", to: "2026-12-31" } });
    // 금액은 손대지 않는다(반올림 없음) — 뺀 건물의 999,999 는 들어가지 않는다.
    expect(out.revenue).toMatchObject({ commission: revenue.commission, net: revenue.net, total: 1_500_000.4 });
    expect(out.revenue.total).toBe(revenue.revenue);
    expect(out.revenue.adr).toBe(round1(revenue.adr));
    expect(out.revenue.revpar).toBe(round1(revenue.revpar));
    expect(out.revenue.changePct).toEqual({ adr: round1(revenue.change.adr), net: round1(revenue.change.net), revenue: round1(revenue.change.revenue), revpar: round1(revenue.change.revpar) });
    expect(out.revenue.byChannel).toEqual(revenue.channels.map((row) => ({ amount: row.amount, channel: row.key, pct: round1(row.pct) })));
    expect(out.revenue.byProperty).toEqual(revenue.buildings.map((row) => ({ changePct: round1(row.change), property: row.name, revenue: row.revenue })));
    expect(JSON.stringify(out.revenue.byProperty)).not.toContain("Hidden");
    expect(out.occupancy).toMatchObject({ availableNights: occupancy.available, occupiedNights: occupancy.occupied, pct: round1(occupancy.pct), roomsUnderLine: occupancy.underLine, vacantNights: occupancy.vacant });
    expect(out.occupancy.forward).toEqual(occupancy.forward.map((row) => ({ month: row.month, pct: round1(row.pct), vacantNights: row.vacant })));
    expect(out.trend).toHaveLength(revenue.trend.length);
    // 객실 키는 결과에 없다.
    expect(JSON.stringify(result)).not.toMatch(/North-1|South-2/);
  });

  it("근거는 묻는 쪽의 매출 분석 · 객실 가동률 화면, 그 달로", async () => {
    for (const surface of ["admin", "mobile"] as const) {
      const result = await run("revenue_report", {}, ctx(ADMIN, surface));
      expect(result.ok && normalizeYuraEvidence(result.evidence)).toEqual(result.ok && result.evidence);
      expect(result.ok && result.evidence.map((item) => yuraEvidenceHref(surface, item))).toEqual([`/${surface}/ops/revenue?ym=2026-12`, `/${surface}/ops/occupancy?ym=2026-12`]);
    }
  });

  it("읽기 실패는 0 이 아니라 failed", async () => {
    mocks.revenue.mockRejectedValue(new Error("db down"));
    expect(await run("revenue_report", {})).toEqual({ error: "failed", ok: false });
  });

  it("건물이 없는 새 회사 → 오류 없이 noProperties", async () => {
    mocks.revenue.mockResolvedValue(revenueData({ forwardCells: {}, forwardMonths: [], monthCells: {}, previousRangeCells: {}, properties: [], rangeCells: {}, rangeRoomCells: {} }));
    expect(await run("revenue_report", {})).toEqual({ data: { noProperties: true, period: { from: "2026-12-01", previousFrom: "2025-12-01", previousTo: "2025-12-31", to: "2026-12-31" } }, evidence: [], ok: true });
  });

  it("건물은 있지만 판매가 없는 달 → 오류 없이 0 과 null(증감을 지어내지 않는다)", async () => {
    mocks.revenue.mockResolvedValue(revenueData({ forwardCells: {}, forwardMonths: [], monthCells: {}, previousRangeCells: {}, rangeCells: {}, rangeRoomCells: {} }));
    const out = dataOf(await run("revenue_report", {})) as never as { revenue: Record<string, unknown> };
    expect(out.revenue).toMatchObject({ adr: null, byProperty: [], changePct: { revenue: null }, total: 0 });
  });

  it("건물 목록 상한 + 나머지 수", async () => {
    const names = Array.from({ length: REPORT_BUILDINGS_MAX + 4 }, (_, index) => `P${String(index).padStart(2, "0")}`);
    mocks.revenue.mockResolvedValue(
      revenueData({
        monthCells: {},
        properties: names.map((name) => property(name)),
        rangeCells: Object.fromEntries(names.map((name, index) => [name, cell(1000 + index, 5)])),
        rangeRoomCells: {},
      }),
    );
    const out = dataOf(await run("revenue_report", {})) as never as { revenue: { byProperty: unknown[]; byPropertyOmitted: number } };
    expect(out.revenue.byProperty).toHaveLength(REPORT_BUILDINGS_MAX);
    expect(out.revenue.byPropertyOmitted).toBe(4);
  });
});

describe("revenue_compare — 두 기간 견주기", () => {
  it.each([
    ["달과 날짜를 같이", { aFrom: "2026-11-01", aMonth: "2026-11", aTo: "2026-11-30" }],
    ["시작만", { aFrom: "2026-11-01" }],
    ["거꾸로", { bFrom: "2026-11-30", bTo: "2026-11-01" }],
    ["달 모양", { bMonth: "2026-1" }],
    ["먼 앞날 달", { aMonth: "9999-12" }],
    ["먼 앞날 날짜", { bFrom: "2100-01-01", bTo: "2100-01-31" }],
    ["2000년 전", { bFrom: "1999-12-01", bTo: "2000-01-31" }],
    ["3년을 넘는 기간(조용히 잘리던 것)", { aFrom: "2022-01-01", aTo: "2025-01-02" }],
  ])("잘못된 입력(%s) → invalid_input, 읽지 않는다", async (_name, input) => {
    expect(await run("revenue_compare", input)).toEqual({ error: "invalid_input", ok: false });
    expect(mocks.compare).not.toHaveBeenCalled();
  });

  it("범위 · 길이의 끝은 받는다 — 딱 3년 · 오늘부터 3년 뒤까지", async () => {
    expect((await run("revenue_compare", { aFrom: "2022-01-01", aTo: addDaysKey("2022-01-01", REPORT_SPAN_DAYS_MAX) })).ok).toBe(true);
    expect((await run("revenue_compare", { bFrom: "2029-12-01", bTo: addDaysKey(TODAY, REPORT_AHEAD_DAYS) })).ok).toBe(true);
    expect((await run("revenue_compare", { bFrom: "2029-12-01", bTo: addDaysKey(TODAY, REPORT_AHEAD_DAYS + 1) })).ok).toBe(false);
    expect(REPORT_FROM_MIN).toBe("2000-01-01");
  });

  it("기본값은 화면과 같다: A = 지난달, B = A 의 전년 같은 기간", async () => {
    await run("revenue_compare", {});
    expect(mocks.compare).toHaveBeenCalledWith(expect.anything(), {
      a: { mode: "month", range: { from: "2026-11-01", to: "2026-11-30" } },
      b: { mode: "month", range: { from: "2025-11-01", to: "2025-11-30" } },
    });
  });

  it("고른 기간을 화면처럼 넘긴다 — 달 · 날짜 범위", async () => {
    await run("revenue_compare", { aFrom: "2026-07-01", aTo: "2026-09-30", bMonth: "2026-06" });
    expect(mocks.compare).toHaveBeenCalledWith(expect.anything(), {
      a: { mode: "custom", range: { from: "2026-07-01", to: "2026-09-30" } },
      b: { mode: "month", range: { from: "2026-06-01", to: "2026-06-30" } },
    });
  });

  it("합계는 화면의 식(totalOf · 회사가 뺀 건물 제외) 그대로, 근거는 PC 비교 화면의 주소 값", async () => {
    const data = compareData();
    const names = ["North", "South", "Fresh", "Gone"];
    const a = totalOf(names, data.aCells);
    const b = totalOf(names, data.bCells);
    const result = await run("revenue_compare", {});
    const out = dataOf(result) as never as Record<string, Record<string, unknown>> & { byProperty: Array<Record<string, unknown>> };
    expect(out.a).toMatchObject({ commission: a.commission, net: a.net, occupiedNights: a.occupiedNights, revenue: 1_400_000 });
    expect(out.b).toMatchObject({ occupiedNights: b.occupiedNights, revenue: 1_200_000 });
    expect(out.changePct).toMatchObject({ revenue: 16.7 });
    expect(out).toMatchObject({ asOf: TODAY, currencyCode: "USD", excludedProperties: ["Hidden"], noComparisonRecord: false, periods: { a: data.a.range, b: data.b.range }, propertyGroups: { onlyInA: ["Fresh"], onlyInB: ["Gone"], soldInBoth: 2 } });
    expect(out.byProperty.map((row) => row.property)).toEqual(["North", "South", "Fresh", "Gone"]);
    expect(JSON.stringify(out.byProperty)).not.toContain("Hidden");
    expect(result.ok && normalizeYuraEvidence(result.evidence)).toEqual(result.ok && result.evidence);
    expect(result.ok && yuraEvidenceHref("admin", result.evidence[0])).toBe("/admin/ops/revenue/compare?af=2026-11-01&am=month&at=2026-11-30&bf=2025-11-01&bm=month&bt=2025-11-30");
  });

  it("비교 화면은 PC 에만 있다 — 모바일에서는 근거 링크 없이 답한다", async () => {
    const result = await run("revenue_compare", {}, ctx(ADMIN, "mobile"));
    expect(result.ok && result.evidence).toEqual([]);
  });

  it("B 에 판매 기록이 없으면 증감을 말하지 않는다", async () => {
    mocks.compare.mockResolvedValue(compareData({ bCells: {} }));
    expect(dataOf(await run("revenue_compare", {}))).toMatchObject({ changePct: null, noComparisonRecord: true });
  });

  it("읽기 실패는 failed, 건물이 없는 새 회사는 noProperties", async () => {
    mocks.compare.mockRejectedValue(new Error("db down"));
    expect(await run("revenue_compare", {})).toEqual({ error: "failed", ok: false });
    mocks.compare.mockResolvedValue(compareData({ aCells: {}, bCells: {}, properties: [] }));
    expect(dataOf(await run("revenue_compare", {}))).toMatchObject({ noProperties: true });
  });

  it("건물 목록 상한 + 나머지 수", async () => {
    const names = Array.from({ length: REPORT_BUILDINGS_MAX + 3 }, (_, index) => `P${index}`);
    mocks.compare.mockResolvedValue(compareData({ aCells: Object.fromEntries(names.map((name) => [name, cell(1000, 5)])), bCells: {}, properties: names.map((name) => ({ defaultExcluded: false, name, roomCount: 1 })) }));
    expect(dataOf(await run("revenue_compare", {}))).toMatchObject({ byPropertyOmitted: 3 });
  });
});

describe("bookings_by_country — 국가별 예약 현황", () => {
  it.each([
    ["기간 종류", { period: "week" }],
    ["달 없음", { period: "month" }],
    ["해 모양", { period: "year", year: "26" }],
    ["거꾸로", { from: "2026-12-10", period: "custom", to: "2026-12-01" }],
    ["기준", { basis: "checkout" }],
    ["세는 값", { metric: "revenue" }],
    ["채널", { channel: "expedia-x" }],
    ["건물 모양", { property: 5 }],
    ["종류가 섞임: 달 + 해", { month: "2026-11", year: "2026" }],
    ["종류가 섞임: 달 + 날짜", { from: "2026-10-01", month: "2026-11", to: "2026-10-31" }],
    ["종류와 값이 다름: month 에 해", { month: "2026-11", period: "month", year: "2026" }],
    ["종류와 값이 다름: year 에 날짜", { from: "2026-10-01", period: "year", to: "2026-10-31", year: "2026" }],
    ["종류와 값이 다름: custom 에 달", { from: "2026-10-01", month: "2026-10", period: "custom", to: "2026-10-31" }],
    ["종류 없이 시작만", { from: "2026-10-01" }],
    ["2000년 전", { year: "1999" }],
    ["2100년 뒤", { month: "2101-01" }],
    ["3년 초과", { from: "2022-01-01", to: "2025-01-02" }],
  ])("잘못된 입력(%s) → invalid_input, 읽지 않는다", async (_name, input) => {
    expect(await run("bookings_by_country", input)).toEqual({ error: "invalid_input", ok: false });
    expect(mocks.filters).not.toHaveBeenCalled();
  });

  it("period 없이 값만 와도 조용히 최근 12개월이 되지 않는다 — 값에서 종류를 정한다", async () => {
    await run("bookings_by_country", { month: "2026-11" });
    expect(mocks.filters).toHaveBeenLastCalledWith(expect.anything(), { basis: "checkin", mode: "month", ym: "2026-11" });
    await run("bookings_by_country", { year: "2026" });
    expect(mocks.filters).toHaveBeenLastCalledWith(expect.anything(), { basis: "checkin", from: "2026-01-01", mode: "year" });
    await run("bookings_by_country", { from: "2026-10-01", to: "2026-10-31" });
    expect(mocks.filters).toHaveBeenLastCalledWith(expect.anything(), { basis: "checkin", from: "2026-10-01", mode: "custom", to: "2026-10-31" });
  });

  it("본체가 고른 기간을 못 읽어 기본 기간으로 바뀌면, 다른 기간의 숫자를 답하지 않는다", async () => {
    // 가짜 본체는 무엇을 물어도 최근 12개월(custom)을 돌려준다.
    expect(await run("bookings_by_country", { month: "2026-11" })).toEqual({ error: "failed", ok: false });
    expect(await run("bookings_by_country", { from: "2026-10-01", to: "2026-10-31" })).toEqual({ error: "failed", ok: false });
  });

  it("근거 링크는 실제로 읽은 종류 · 기간을 연다", async () => {
    mocks.countries.mockResolvedValue(countriesData({ mode: "month", range: { from: "2026-11-01", to: "2026-11-30" } }));
    const month = await run("bookings_by_country", { month: "2026-11" });
    expect(month.ok && month.evidence[0].params).toEqual({ basis: "checkin", mode: "month", ym: "2026-11" });
    mocks.countries.mockResolvedValue(countriesData({ mode: "year", range: { from: "2026-01-01", to: "2026-12-31" } }));
    const year = await run("bookings_by_country", { year: "2026" });
    expect(year.ok && year.evidence[0].params).toEqual({ basis: "checkin", from: "2026-01-01", mode: "year" });
    mocks.countries.mockResolvedValue(countriesData());
    const basic = await run("bookings_by_country", {});
    expect(basic.ok && basic.evidence[0].params).toEqual({ basis: "checkin", from: "2025-12-01", mode: "custom", to: "2026-11-30" });
  });

  it("화면이 주소 값을 푸는 함수에 같은 모양으로 넘긴다 — 기간을 안 고르면 화면 기본", async () => {
    await run("bookings_by_country", {});
    expect(mocks.filters).toHaveBeenLastCalledWith(expect.anything(), { basis: "checkin" });
    await run("bookings_by_country", { basis: "booking", month: "2026-11", period: "month" });
    expect(mocks.filters).toHaveBeenLastCalledWith(expect.anything(), { basis: "booking", mode: "month", ym: "2026-11" });
    await run("bookings_by_country", { period: "year", year: "2026" });
    expect(mocks.filters).toHaveBeenLastCalledWith(expect.anything(), { basis: "checkin", from: "2026-01-01", mode: "year" });
    await run("bookings_by_country", { from: "2026-10-01", period: "custom", to: "2026-10-31" });
    expect(mocks.filters).toHaveBeenLastCalledWith(expect.anything(), { basis: "checkin", from: "2026-10-01", mode: "custom", to: "2026-10-31" });
    // 본체는 푼 값을 그대로 받는다.
    expect(mocks.countries.mock.calls.at(-1)?.[1]).toEqual(await mocks.filters.mock.results.at(-1)?.value);
  });

  it("나라 줄 · 비율 · 모름 · 작년 견주기", async () => {
    const result = await run("bookings_by_country", {});
    expect(dataOf(result)).toMatchObject({
      asOf: TODAY,
      basis: "checkin",
      bookings: 18,
      compareWithPreviousYear: { allowed: true, bookings: 9, nights: 22 },
      countries: [
        { averageStayNights: 3, bookings: 10, code: "KR", nights: 30, sharePct: 55.6 },
        { averageStayNights: 4, bookings: 6, code: "US_CA", nights: 24, sharePct: 33.3 },
      ],
      countriesOmitted: 0,
      countriesTotal: 2,
      excludedProperties: ["Hidden"],
      metric: "bookings",
      nights: 58,
      noReservationsYet: false,
      period: { from: "2025-12-01", previousFrom: "2024-12-01", previousTo: "2025-11-30", to: "2026-11-30" },
      property: null,
      unknown: { bookings: 2, nights: 4, sharePct: 11.1 },
    });
    expect(result.ok && normalizeYuraEvidence(result.evidence)).toEqual(result.ok && result.evidence);
    expect(result.ok && yuraEvidenceHref("admin", result.evidence[0])).toBe("/admin/ops/countries?basis=checkin&from=2025-12-01&mode=custom&to=2026-11-30");
  });

  it("작년과 견줄 수 없으면 이유만 — 증감을 지어내지 않는다", async () => {
    mocks.countries.mockResolvedValue(countriesData({ previous: emptyAgg() }));
    expect(dataOf(await run("bookings_by_country", {})).compareWithPreviousYear).toEqual({ allowed: false, reason: "no_previous" });
  });

  it("건물 이름은 이 회사 건물 목록에서 찾는다 — 전체 숫자를 그 건물 것처럼 답하지 않는다", async () => {
    // 본체는 목록에 없는 이름을 「전체」로 읽는다(building null).
    mocks.countries.mockImplementation(async (_session: unknown, filters: { building: string | null }) => countriesData({ building: filters.building === "North" ? "North" : null }));
    const found = dataOf(await run("bookings_by_country", { property: "north" }));
    expect(mocks.countries).toHaveBeenCalledTimes(2);
    expect(mocks.filters.mock.calls.at(-1)?.[1]).toMatchObject({ building: "North" });
    expect(found).toMatchObject({ excludedProperties: [], property: "North" });
    mocks.countries.mockClear();
    expect(dataOf(await run("bookings_by_country", { property: "West" }))).toEqual({ properties: ["North", "South"], propertyNotFound: true });
    expect(mocks.countries).toHaveBeenCalledTimes(1);
  });

  it("읽기 실패 · 주소 값을 못 푼 경우는 「예약 없음」이 아니라 failed", async () => {
    mocks.countries.mockRejectedValue(new Error("db down"));
    expect(await run("bookings_by_country", {})).toEqual({ error: "failed", ok: false });
    mocks.filters.mockRejectedValue(new Error("locale read failed"));
    expect(await run("bookings_by_country", {})).toEqual({ error: "failed", ok: false });
  });

  it("예약이 하나도 없는 새 회사 → 오류 없이 0 과 noReservationsYet", async () => {
    mocks.countries.mockResolvedValue(countriesData({ buildings: [], companyHasReservations: false, current: emptyAgg(), excludedBuildings: [], previous: emptyAgg() }));
    expect(dataOf(await run("bookings_by_country", {}))).toMatchObject({ averageStayNights: null, bookings: 0, countries: [], countriesTotal: 0, noReservationsYet: true });
  });

  it("나라 목록 상한 + 나머지 수 + 전체 수", async () => {
    const groups = Object.fromEntries(Array.from({ length: COUNTRIES_MAX + 6 }, (_, index) => [`C${String.fromCharCode(65 + index)}`, [30 - index, 60] as [number, number]]));
    mocks.countries.mockResolvedValue(countriesData({ current: agg(groups) }));
    const out = dataOf(await run("bookings_by_country", {})) as never as { countries: Array<{ code: string }> };
    expect(out.countries).toHaveLength(COUNTRIES_MAX);
    expect(out.countries[0].code).toBe("CA");
    expect(out).toMatchObject({ countriesOmitted: 6, countriesTotal: COUNTRIES_MAX + 6 });
  });
});

describe("화면과 같은 식인가 — 화면이 바뀌면 여기서 잡힌다", () => {
  const source = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

  it("매출 · 가동률: 화면이 본체에 넣는 인자와 요약 함수", () => {
    const mobileRevenue = source("src/app/mobile/ops/revenue/page.tsx");
    expect(mobileRevenue).toContain('const range = normalizeRange("month", { ym }, today);');
    expect(mobileRevenue).toContain('getOpsRevenueData(session, { mode: "month", range })');
    expect(mobileRevenue).toContain("const summary = buildRevenueSummary(data, defaultIncludedProperties(data));");
    const mobileOccupancy = source("src/app/mobile/ops/occupancy/page.tsx");
    expect(mobileOccupancy).toContain("const FORWARD_MONTHS = 3;");
    expect(mobileOccupancy).toContain('getOpsRevenueData(session, { forward: FORWARD_MONTHS, mode: "month", range })');
    expect(mobileOccupancy).toContain("const summary = buildOccupancySummary(data, defaultIncludedProperties(data));");
    const pcOccupancy = source("src/app/admin/ops/occupancy/page.tsx");
    expect(pcOccupancy).toContain("const FORWARD_MONTHS = 6;");
    expect(pcOccupancy).toContain("getOpsRevenueData(session, { forward: FORWARD_MONTHS, mode, range })");
    expect(source("src/app/admin/ops/revenue/page.tsx")).toContain("getOpsRevenueData(session, { mode, range })");
  });

  it("매출 비교: 기본 기간과 합계 식", () => {
    const page = source("src/app/admin/ops/revenue/compare/page.tsx");
    expect(page).toContain("const lastMonth = shiftMonthKey(today.slice(0, 7), -1);");
    expect(page).toContain("return { mode, range: normalizeRange(mode, { from, to: one(`${prefix}t`), ym: from?.slice(0, 7) }, today) };");
    expect(page).toContain('const b = period("b", { mode: a.mode, range: previousYearRange(a.range) });');
    expect(page).toContain("const data = await getOpsRevenueCompareData(session, { a, b });");
    const view = source("src/components/admin/ops/ops-revenue-compare.tsx");
    expect(view).toContain("new Set(data.properties.filter((p) => p.defaultExcluded).map((p) => p.name))");
    expect(view).toContain("const groups = groupProperties(inNames, data.aCells, data.bCells);");
    expect(view).toContain("const aTot = totalOf(inNames, data.aCells);");
    expect(view).toContain("const bTot = totalOf(inNames, data.bCells);");
  });

  it("국가별: PC · 모바일 모두 같은 함수로 주소 값을 푼다", () => {
    for (const path of ["src/app/admin/ops/countries/page.tsx", "src/app/mobile/ops/countries/page.tsx"]) {
      expect(source(path)).toContain("await resolveCountriesFilters(session, params);");
    }
  });

  it("기간 상한: 국가별 본체의 범위 · 직접 기간 최장 폭 · PC 의 ADR · RevPAR 증감 조건", () => {
    const countries = source("src/lib/ops-countries-server.ts");
    expect(countries).toContain(`const MIN_DATE = "${REPORT_FROM_MIN}";`);
    expect(countries).toContain('const MAX_DATE = "2100-12-31";');
    expect(countries).toContain("const MAX_DAYS = 365 * 3;");
    expect(source("src/lib/ops-revenue.ts")).toContain("const maxTo = addDays(from, 365 * 3);");
    expect(REPORT_SPAN_DAYS_MAX).toBe(365 * 3);
    const consoleSource = source("src/components/admin/ops/ops-revenue-console.tsx");
    expect(consoleSource).toContain("previous.occupiedNights > 0 && current.occupiedNights > 0 ? changePct(current.adr, previous.adr) : null");
    expect(consoleSource).toContain("previous.availableNights > 0 && current.availableNights > 0 ? changePct(current.revpar, previous.revpar) : null");
  });

  it("화면의 문: 매출 권한 + 관리자 웹 접근(모바일 매출 · 가동률 · 국가별)", () => {
    for (const path of ["src/app/mobile/ops/revenue/page.tsx", "src/app/mobile/ops/occupancy/page.tsx", "src/app/mobile/ops/countries/page.tsx"]) {
      expect(source(path)).toContain('if (!canAccessOpsAdmin(session) || !hasAdminWebAccess(session)) redirect("/mobile");');
    }
  });
});

describe("낱말 고르기 — 실제 등록부에서 물을 만한 문장", () => {
  const session = (capabilities: string[]) => ctx(capabilities).session;
  const loadable = (capabilities: string[], surface: "admin" | "mobile" = "admin") =>
    loadableYuraBundles({ levels: resolveYuraBundleLevels(YURA_BUNDLES, { levels: new Map(), ok: true }), session: session(capabilities), surface });
  const pick = (question: string, capabilities = [...ADMIN, "ops_calendar.view"]) => pickYuraBundles({ context: null, question }, loadable(capabilities), new Set());

  it.each([
    ["ko", "지난달 매출 얼마야?"],
    ["ko", "이번 달 가동률 알려줘"],
    ["ko", "수수료가 얼마나 나갔어?"],
    ["ko", "채널별 비중 보여줘"],
    ["ko", "어느 나라 손님이 제일 많아?"],
    ["ko", "국가별 예약 현황 알려줘"],
    ["ja", "先月の売上はいくら？"],
    ["ja", "今月の稼働率を教えて"],
    ["ja", "手数料はいくらかかった？"],
    ["ja", "国別の予約を見せて"],
    ["ja", "どの国のゲストが多い？"],
    ["ja", "チャネル別の割合は？"],
    ["en", "What was revenue last month?"],
    ["en", "Show me occupancy for December"],
    ["en", "How much commission did we pay?"],
    ["en", "Which countries do our guests come from?"],
    ["en", "What is our ADR and RevPAR?"],
    ["en", "Guest nationality breakdown please"],
  ])("매출 묶음(%s): %s", (_locale, question) => {
    expect(pick(question)).toContain("sales_reports");
  });

  it.each([
    ["ko", "옮길 수 있는 방 있어?"],
    ["ko", "가격 변경 이력 보여줘"],
    ["ko", "최근 예약 뭐 들어왔어?"],
    ["ko", "이 객실 링크 알려줘"],
    ["ko", "최소 숙박 누가 바꿨어?"],
    ["ja", "移動できる部屋はある？"],
    ["ja", "料金の変更履歴を見せて"],
    ["ja", "最近の予約を教えて"],
    ["ja", "この客室のリンクを教えて"],
    ["ja", "最低宿泊を変えたのは誰？"],
    ["en", "Which rooms can I move this booking to?"],
    ["en", "Show the price change history"],
    ["en", "Any recent bookings?"],
    ["en", "Give me the listing link for this room"],
    ["en", "Who changed the minimum stay?"],
  ])("판매 캘린더 묶음(%s): %s", (_locale, question) => {
    expect(pick(question)).toContain("sales_calendar");
  });

  it("상관없는 질문에는 싣지 않는다", () => {
    expect(pick("오늘 체크인 몇 건이야?")).toEqual([]);
    expect(pick("Who is cleaning today?")).toEqual([]);
  });

  // 수리 · 분실물 · 주문 · 불만 묶음(Y5-5) · 내 근무 묶음(Y5-6a)도 회사 사람이면 누구에게나 있다 — 등록부 맨 뒤.
  const REQUEST_KEYS = ["maintenance", "lost_found", "orders", "complaints", "my_work", "news", "my_day"];

  it("매출 권한이 없는 사람에게는 무엇을 물어도 매출 묶음이 실리지 않는다", () => {
    for (const question of ["지난달 매출 얼마야?", "先月の売上はいくら？", "What was revenue last month?"]) {
      expect(pick(question, ["ops_calendar.view", "admin_web.access"])).not.toContain("sales_reports");
      expect(pick(question, [])).toEqual([]);
    }
    // 리넨 묶음(Y5-3)은 회사 사람이면 누구에게나 있다.
    expect(loadable(["ops_calendar.view", "admin_web.access"], "mobile").map((bundle) => bundle.key)).toEqual(["sales_calendar", "linen", ...REQUEST_KEYS, "attendance_roster", "my_pay"]);
  });

  it("관리자 웹 접근이 없으면 권한이 있어도 두 판매 묶음은 이름도 실리지 않는다 — 화면의 문과 같은 판정", () => {
    for (const surface of ["admin", "mobile"] as const) {
      expect(loadable(["ops_calendar.view", "ops_admin.access", "room_links.access"], surface).map((bundle) => bundle.key)).toEqual(["linen", ...REQUEST_KEYS, "my_pay"]);
      expect(loadable(["ops_calendar.view", "ops_admin.access", "admin_web.access"], surface).map((bundle) => bundle.key)).toEqual(["sales_calendar", "sales_reports", "linen", ...REQUEST_KEYS, "attendance_roster", "my_pay", "automation", ...(surface === "admin" ? ["building_guide"] : [])]);
    }
    expect(pick("지난달 매출 얼마야?", ["ops_admin.access"])).toEqual([]);
    // 「모두 필요」 칸은 hasAdminWebAccess 가 보는 그 권한 하나다.
    for (const bundle of YURA_BUNDLES.filter((item) => item.key.startsWith("sales_"))) expect(bundle.allCapability).toEqual(["admin_web.access"]);
    expect(readFileSync(join(process.cwd(), "src/config/capabilities.ts"), "utf8")).toContain('return Boolean(session?.capabilities.includes("admin_web.access"));');
  });

  it("「모두 필요」 칸이 없는 묶음은 예전 그대로다 — 하나만 있어도 실린다", () => {
    const bundle = { ...YURA_SALES_REPORTS_BUNDLE, allCapability: undefined, anyCapability: ["ops_admin.access", "ops_calendar.view"] as const, key: "plain" };
    const levels = new Map([["plain", "read" as const]]);
    const names = (capabilities: string[]) => loadableYuraBundles({ levels, session: ctx(capabilities).session, surface: "admin" }, [bundle]).map((item) => item.key);
    expect(names(["ops_calendar.view"])).toEqual(["plain"]);
    expect(names([])).toEqual([]);
    const strict = { ...bundle, allCapability: ["admin_web.access", "ops_calendar.view"] as const };
    const strictNames = (capabilities: string[]) => loadableYuraBundles({ levels, session: ctx(capabilities).session, surface: "admin" }, [strict]).map((item) => item.key);
    expect(strictNames(["admin_web.access", "ops_admin.access"])).toEqual([]);
    expect(strictNames(["admin_web.access", "ops_calendar.view"])).toEqual(["plain"]);
  });

  it("화면에서 물으면 그 화면의 묶음이 실린다", () => {
    const all = loadable([...ADMIN, "ops_calendar.view"]);
    expect(pickYuraBundles({ context: { kind: "page", path: "/admin/ops/revenue" }, question: "이거 설명해줘" }, all, new Set())).toEqual(["sales_reports"]);
    expect(pickYuraBundles({ context: { kind: "page", path: "/admin/ops/calendar" }, question: "이거 설명해줘" }, all, new Set())).toEqual(["sales_calendar"]);
  });

  it("묶음 하나의 도구 설명은 상한 안이다", () => {
    for (const bundle of YURA_BUNDLES) expect(bundleDescriptionChars(bundle)).toBeLessThanOrEqual(BUNDLE_DESCRIPTION_CHARS_MAX);
  });
});
