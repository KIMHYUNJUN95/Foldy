import { hasAdminWebAccess } from "@/config/capabilities";
import { canAccessOpsAdmin } from "@/lib/ops-admin";
import { averageStay, compareState, knownBreakdown, rankCountries, shareOf, unknownShare, type CountryAgg, type CountryMetric } from "@/lib/ops-countries";
import { buildOccupancySummary, defaultIncludedProperties } from "@/lib/ops-occupancy-summary";
import { addDays, lastDayOfMonth } from "@/lib/ops-revenue";
import { changePctOrNull, groupProperties, hasComparisonRecord, totalOf } from "@/lib/ops-revenue-compare";
import { buildRevenueSummary } from "@/lib/ops-revenue-summary";
import { SALES_CHANNELS } from "@/lib/ops-sales-summary";
import type { AppSession } from "@/lib/session";
import { isDateKey, matchProperty, MONTH_KEY, propertyInput, refuse } from "./core-bundle";
import type { YuraBundle, YuraRevenuePeriod, YuraTool, YuraToolResult } from "./types";

/**
 * 매출 묶음(Y5-2) — 매출 분석 · 객실 가동률 · 매출 비교 · 국가별 예약 현황 화면의 읽기(문서 51c §4 · §8-1).
 *
 * - 화면이 읽는 본체를 화면과 같은 인자로 부르고, 화면이 쓰는 요약 함수로 줄인다. 새 계산을 만들지 않는다.
 * - 화면의 문과 같다: 매출 권한(`ops_admin.access`) + 관리자 웹 접근. 권한이 없으면 읽기 전에 거절한다.
 * - 이 파일은 순수하다(DB · 네트워크 없음) — 실제 읽기는 `chat/chat-tool-loaders.ts` 가 넣어 준다.
 */

export const COUNTRIES_MAX = 15;
export const REPORT_BUILDINGS_MAX = 40;
/**
 * 매출 · 비교가 받는 날짜 범위. 아래 끝은 국가별 화면과 같다(`MIN_DATE`).
 * 위 끝은 국가별의 2100년이 아니라 「오늘부터 3년」 — 매출 본체는 첫 예약 달부터 물어본 달까지의 집계 달을 계산해 저장하므로,
 * 먼 앞날을 받으면 달 수백 개를 만든다. 3년은 화면의 직접 기간 최장 폭(`normalizeRange` 의 365 × 3)과 같은 숫자다.
 */
export const REPORT_FROM_MIN = "2000-01-01";
export const REPORT_AHEAD_DAYS = 365 * 3;
/** 직접 기간의 가장 긴 폭 — 본체는 넘는 기간을 조용히 자른다. 여기서는 읽기 전에 거절한다. */
export const REPORT_SPAN_DAYS_MAX = 365 * 3;
/** 국가별 화면이 다루는 마지막 날(`MAX_DATE`). */
const COUNTRIES_TO_MAX = "2100-12-31";
/** 가동률 화면의 「앞으로」 달 수 — 모바일 3 · PC 6(`FORWARD_MONTHS`). */
const FORWARD_MONTHS = { admin: 6, mobile: 3 } as const;
const COUNTRY_MODES = ["month", "year", "custom"] as const;
const COUNTRY_BASES = ["checkin", "booking"] as const;
const COUNTRY_METRICS = ["bookings", "nights"] as const;

const canSeeReports = (session: AppSession) => canAccessOpsAdmin(session) && hasAdminWebAccess(session);

/** 비율 · 평균은 소수 한 자리까지(화면 표기보다 거칠지 않다). 금액 · 건수는 그대로. */
const round1 = (value: number | null): number | null => (value === null ? null : Math.round(value * 10) / 10);

/** 목록 상한 — 나머지 수와 전체 수를 같이 돌려준다. */
function capped<T>(items: readonly T[], max: number): { list: T[]; omitted: number; total: number } {
  return { list: items.slice(0, max), omitted: Math.max(0, items.length - max), total: items.length };
}

const inReportRange = (from: string, to: string, today: string) => from >= REPORT_FROM_MIN && to <= addDays(today, REPORT_AHEAD_DAYS);

/** 견줄 기간 한쪽 — undefined = 안 골랐다 · null = 모양이 틀렸거나 받는 범위 · 길이를 넘는다. */
function periodInput(month: unknown, from: unknown, to: unknown, today: string): YuraRevenuePeriod | null | undefined {
  if (month === undefined && from === undefined && to === undefined) return undefined;
  if (month !== undefined) {
    if (from !== undefined || to !== undefined || typeof month !== "string" || !MONTH_KEY.test(month)) return null;
    const range = { from: `${month}-01`, to: lastDayOfMonth(month) };
    return inReportRange(range.from, range.to, today) ? { ...range, mode: "month" } : null;
  }
  if (!isDateKey(from) || !isDateKey(to) || to < from) return null;
  if (!inReportRange(from, to, today) || to > addDays(from, REPORT_SPAN_DAYS_MAX)) return null;
  return { from, mode: "custom", to };
}

type CountryPeriod = { mode: (typeof COUNTRY_MODES)[number]; from: string; to: string };
/**
 * 국가별 기간 — undefined = 안 골랐다(화면 기본) · null = 받을 수 없다.
 * period 가 없으면 값에서 종류를 정한다. 종류가 섞였거나 본체가 못 읽는 기간(범위 밖 · 3년 초과)은 본체가 조용히 기본 기간으로 바꾸므로 여기서 거절한다.
 */
function countryPeriod(input: Record<string, unknown>): CountryPeriod | null | undefined {
  const given = { custom: input.from !== undefined || input.to !== undefined, month: input.month !== undefined, year: input.year !== undefined };
  const kinds = COUNTRY_MODES.filter((item) => given[item]);
  if (input.period !== undefined && !COUNTRY_MODES.some((item) => item === input.period)) return null;
  if (kinds.length > 1) return null;
  const mode = (input.period as CountryPeriod["mode"] | undefined) ?? kinds[0];
  if (mode === undefined) return undefined;
  if (kinds[0] !== mode) return null;
  let range: { from: string; to: string };
  if (mode === "month") {
    if (typeof input.month !== "string" || !MONTH_KEY.test(input.month)) return null;
    range = { from: `${input.month}-01`, to: lastDayOfMonth(input.month) };
  } else if (mode === "year") {
    if (typeof input.year !== "string" || !/^\d{4}$/.test(input.year)) return null;
    range = { from: `${input.year}-01-01`, to: `${input.year}-12-31` };
  } else {
    if (!isDateKey(input.from) || !isDateKey(input.to) || input.to < input.from) return null;
    range = { from: input.from, to: input.to };
  }
  if (range.from < REPORT_FROM_MIN || range.to > COUNTRIES_TO_MAX || range.to > addDays(range.from, REPORT_SPAN_DAYS_MAX)) return null;
  return { mode, ...range };
}

const RUN = {
  async revenue_report(input, ctx, loaders) {
    if (!canSeeReports(ctx.session)) return refuse("no_permission");
    if (input.month !== undefined && (typeof input.month !== "string" || !MONTH_KEY.test(input.month))) return refuse("invalid_input");
    if (typeof input.month === "string" && !inReportRange(`${input.month}-01`, lastDayOfMonth(input.month), ctx.today)) return refuse("invalid_input");
    const { currencyCode, data } = await loaders.revenueMonth(ctx.session, { forward: FORWARD_MONTHS[ctx.surface], month: input.month as string | undefined });
    const month = data.range.from.slice(0, 7);
    const period = { from: data.range.from, previousFrom: data.previousRange.from, previousTo: data.previousRange.to, to: data.range.to };
    if (data.properties.length === 0) return { data: { noProperties: true, period }, evidence: [], ok: true };
    // 화면과 같은 묶음: 회사 설정에서 뺀 건물은 합계에 넣지 않는다.
    const included = defaultIncludedProperties(data);
    const revenue = buildRevenueSummary(data, included);
    const occupancy = buildOccupancySummary(data, included);
    const revenueBuildings = capped(revenue.buildings, REPORT_BUILDINGS_MAX);
    const occupancyBuildings = capped(occupancy.buildings, REPORT_BUILDINGS_MAX);
    // byProperty 는 이번 매출이 있는 건물만이다 — 작년에만 팔린 건물(PC 표에는 있다)이 조용히 빠지지 않게 따로 싣는다.
    const onlyLastYear = capped(
      included
        .map((name) => ({ previousYearRevenue: data.previousRangeCells[name]?.revenue ?? 0, property: name, revenue: data.rangeCells[name]?.revenue ?? 0 }))
        .filter((row) => row.revenue <= 0 && row.previousYearRevenue > 0)
        .sort((a, b) => b.previousYearRevenue - a.previousYearRevenue)
        .map(({ previousYearRevenue, property }) => ({ previousYearRevenue, property })),
      REPORT_BUILDINGS_MAX,
    );
    return {
      data: {
        asOf: data.today,
        currencyCode,
        excludedProperties: revenue.excluded,
        includedProperties: revenue.includedCount,
        occupancy: {
          availableNights: occupancy.available,
          byProperty: occupancyBuildings.list.map((row) => ({ pct: round1(row.pct), property: row.name })),
          byPropertyOmitted: occupancyBuildings.omitted,
          // 이 달의 숫자(pct · availableNights …)는 그 달 팔린 밤이 있는 건물만 센다. forward 는 모든 방 × 일수라
          // 예약 없는 앞달의 빈 밤은 여기에만 있다 — 물어본 달도 빼지 않는다.
          forward: occupancy.forward.map((row) => ({ month: row.month, pct: round1(row.pct), vacantNights: row.vacant })),
          occupiedNights: occupancy.occupied,
          pct: round1(occupancy.pct),
          previousYearPct: round1(occupancy.previousPct),
          roomsUnderLine: occupancy.underLine,
          // 분모가 0 이면 「빈 밤 0 = 만실」이 아니라 「여기서는 모른다」.
          vacantNights: occupancy.available > 0 ? occupancy.vacant : null,
        },
        period,
        revenue: {
          adr: round1(revenue.adr),
          byChannel: revenue.channels.map((row) => ({ amount: row.amount, channel: row.key, pct: round1(row.pct) })),
          byProperty: revenueBuildings.list.map((row) => ({ changePct: round1(row.change), property: row.name, revenue: row.revenue })),
          byPropertyOmitted: revenueBuildings.omitted,
          // 이번 값이 없으면(화면의 「—」) 증감도 없다 — PC 화면과 같은 조건. 공용 요약은 이때 -100 을 준다.
          changePct: {
            adr: revenue.adr === null ? null : round1(revenue.change.adr),
            net: round1(revenue.change.net),
            revenue: round1(revenue.change.revenue),
            revpar: revenue.revpar === null ? null : round1(revenue.change.revpar),
          },
          commission: revenue.commission,
          commissionSharePct: round1(revenue.commissionShare),
          net: revenue.net,
          revpar: round1(revenue.revpar),
          soldOnlyLastYear: onlyLastYear.list,
          soldOnlyLastYearOmitted: onlyLastYear.omitted,
          total: revenue.revenue,
        },
        trend: revenue.trend.map((row) => ({ month: row.month, occupancyPct: round1(row.occupancyPct), phase: row.phase, previousYearRevenue: row.previous, revenue: row.revenue })),
      },
      evidence: [
        { href: `/${ctx.surface}/ops/revenue`, kind: "revenue", label: month, params: { ym: month } },
        { href: `/${ctx.surface}/ops/occupancy`, kind: "occupancy", label: month, params: { ym: month } },
      ],
      ok: true,
    };
  },

  async revenue_compare(input, ctx, loaders) {
    if (!canSeeReports(ctx.session)) return refuse("no_permission");
    const a = periodInput(input.aMonth, input.aFrom, input.aTo, ctx.today);
    const b = periodInput(input.bMonth, input.bFrom, input.bTo, ctx.today);
    if (a === null || b === null) return refuse("invalid_input");
    const { currencyCode, data } = await loaders.revenueCompare(ctx.session, { a, b });
    const periods = { a: data.a.range, b: data.b.range };
    if (data.properties.length === 0) return { data: { noProperties: true, periods }, evidence: [], ok: true };
    // 화면이 처음 열릴 때와 같은 묶음: 회사 설정에서 뺀 건물은 합계에 넣지 않는다.
    const inNames = data.properties.filter((property) => !property.defaultExcluded).map((property) => property.name);
    const groups = groupProperties(inNames, data.aCells, data.bCells);
    const aTot = totalOf(inNames, data.aCells);
    const bTot = totalOf(inNames, data.bCells);
    const side = (total: typeof aTot) => ({
      adr: round1(total.adr),
      commission: total.commission,
      net: total.net,
      occupancyPct: round1(total.occupancyPct),
      occupiedNights: total.occupiedNights,
      revenue: total.revenue,
      revpar: round1(total.revpar),
    });
    const rows = inNames
      .map((name) => {
        const aRevenue = data.aCells[name]?.revenue ?? 0;
        const bRevenue = data.bCells[name]?.revenue ?? 0;
        return { a: aRevenue, b: bRevenue, changePct: round1(changePctOrNull(aRevenue, bRevenue)), property: name };
      })
      .filter((row) => row.a !== 0 || row.b !== 0)
      .sort((x, y) => y.a - x.a);
    const byProperty = capped(rows, REPORT_BUILDINGS_MAX);
    const hasB = hasComparisonRecord(bTot.revenue);
    return {
      data: {
        a: side(aTot),
        asOf: data.today,
        b: side(bTot),
        byProperty: byProperty.list,
        byPropertyOmitted: byProperty.omitted,
        // B 에 판매 기록이 없으면 증감을 말하지 않는다(화면의 「비교할 기록 없음」).
        changePct: hasB
          ? {
              adr: round1(changePctOrNull(aTot.adr, bTot.adr)),
              occupiedNights: round1(changePctOrNull(aTot.occupiedNights, bTot.occupiedNights)),
              revenue: round1(changePctOrNull(aTot.revenue, bTot.revenue)),
              revpar: round1(changePctOrNull(aTot.revpar, bTot.revpar)),
            }
          : null,
        currencyCode,
        excludedProperties: data.properties.filter((property) => property.defaultExcluded).map((property) => property.name),
        noComparisonRecord: !hasB,
        periods,
        propertyGroups: { onlyInA: groups.fresh, onlyInB: groups.closed, soldInBoth: groups.existing.length },
      },
      // 비교 화면은 PC 에만 있다 — 모바일에서 물으면 근거 링크 없이 답한다.
      evidence:
        ctx.surface === "admin"
          ? [
              {
                href: "/admin/ops/revenue/compare",
                kind: "revenue",
                label: `${data.a.range.from} – ${data.a.range.to} / ${data.b.range.from} – ${data.b.range.to}`,
                params: { af: data.a.range.from, am: data.a.mode, at: data.a.range.to, bf: data.b.range.from, bm: data.b.mode, bt: data.b.range.to },
              },
            ]
          : [],
      ok: true,
    };
  },

  async bookings_by_country(input, ctx, loaders) {
    if (!canSeeReports(ctx.session)) return refuse("no_permission");
    const period = countryPeriod(input);
    if (period === null) return refuse("invalid_input");
    const basis = input.basis ?? "checkin";
    const metric = (input.metric ?? "bookings") as CountryMetric;
    if (!COUNTRY_BASES.some((item) => item === basis) || !COUNTRY_METRICS.some((item) => item === metric)) return refuse("invalid_input");
    if (input.channel !== undefined && !SALES_CHANNELS.some((item) => item === input.channel)) return refuse("invalid_input");
    const wanted = propertyInput(input.property);
    if (wanted === null) return refuse("invalid_input");
    // 화면이 주소에서 읽는 값과 같은 모양으로 만든다. 기간을 안 고르면 화면 기본(최근 12개월).
    const params: Record<string, string> = { basis: basis as string };
    if (period?.mode === "month") Object.assign(params, { mode: period.mode, ym: period.from.slice(0, 7) });
    else if (period?.mode === "year") Object.assign(params, { from: period.from, mode: period.mode });
    else if (period) Object.assign(params, { from: period.from, mode: period.mode, to: period.to });
    // 본체는 못 읽는 기간을 조용히 기본 기간(최근 12개월)으로 바꾼다 — 읽은 기간이 물어본 것과 다르면 그 숫자를 답하지 않는다.
    const asAsked = (read: { mode: string; range: { from: string; to: string } }) => !period || (read.mode === period.mode && read.range.from === period.from && read.range.to === period.to);
    if (input.channel !== undefined) params.channel = input.channel as string;
    if (wanted !== undefined) params.building = wanted;
    let data = await loaders.countries(ctx.session, params);
    if (!data) return refuse("no_permission");
    if (!asAsked(data)) return refuse("failed");
    if (wanted !== undefined && data.building === null) {
      // 본체는 목록에 없는 건물을 「전체」로 읽는다 — 전체 숫자를 그 건물 것처럼 답하지 않게 이름을 다시 맞춘다.
      const match = matchProperty(wanted, data.buildings);
      if (!match) return { data: { properties: data.buildings, propertyNotFound: true }, evidence: [], ok: true };
      data = await loaders.countries(ctx.session, { ...params, building: match });
      if (!data) return refuse("no_permission");
      if (data.building === null || !asAsked(data)) return refuse("failed");
    }
    const current: CountryAgg = data.current;
    const ranked = rankCountries(current, metric);
    const total = metric === "nights" ? current.nights : current.count;
    const value = (cell: { count: number; nights: number }) => (metric === "nights" ? cell.nights : cell.count);
    const countries = capped(ranked.known, COUNTRIES_MAX);
    const compare = compareState(current, data.previous, metric);
    const known = knownBreakdown(current, metric);
    // 화면이 주소에서 읽는 값만(기간 · 기준) — 건물 · 채널은 화면에서 고른다. 실제로 읽은 종류 · 기간으로 만든다.
    const where: Record<string, string> = { basis: data.basis, mode: data.mode };
    if (data.mode === "month") where.ym = data.range.from.slice(0, 7);
    else if (data.mode === "year") where.from = data.range.from;
    else Object.assign(where, { from: data.range.from, to: data.range.to });
    return {
      data: {
        asOf: data.today,
        averageStayNights: round1(averageStay(current)),
        basis: data.basis,
        bookings: current.count,
        channel: data.channel,
        // 작년과 견줄 수 없으면 이유만 — 증감을 지어내지 않는다.
        compareWithPreviousYear: compare.allowed ? { allowed: true, bookings: data.previous.count, nights: data.previous.nights } : compare,
        // code = 나라 코드(ISO 두 글자). US_CA = 미국 · 캐나다 묶음.
        countries: countries.list.map((row) => ({ averageStayNights: round1(averageStay(row)), bookings: row.count, code: row.key, nights: row.nights, sharePct: round1(shareOf(value(row), total)) })),
        countriesOmitted: countries.omitted,
        countriesTotal: countries.total,
        excludedProperties: data.building ? [] : data.excludedBuildings,
        knownSharePct: { byPassportOrChannel: round1(known.confirmed), byPhone: round1(known.phone), estimatedFromLanguage: round1(known.estimated), total: round1(known.known) },
        metric,
        nights: current.nights,
        // 이 회사에 예약이 하나도 없다(새 회사) — 기간에 맞는 예약이 없는 것과 다르다.
        noReservationsYet: !data.companyHasReservations,
        period: { from: data.range.from, previousFrom: data.previousRange.from, previousTo: data.previousRange.to, to: data.range.to },
        property: data.building,
        unknown: { bookings: ranked.unknown.count, nights: ranked.unknown.nights, sharePct: round1(unknownShare(current, metric)) },
      },
      evidence: [{ href: `/${ctx.surface}/ops/countries`, kind: "countries", label: `${data.range.from} – ${data.range.to}`, params: where }],
      ok: true,
    };
  },
} satisfies Record<string, (...args: Parameters<YuraTool["run"]>) => Promise<YuraToolResult>>;

const SALES_REPORT_TOOLS: readonly YuraTool[] = [
  {
    description:
      "One month's revenue and occupancy as the Revenue Analytics and Occupancy screens show them: total, commission, net, ADR, RevPAR, change against the same month last year, split by channel and by property, a 15-month trend (phase past / current / future) and occupancy for the coming months (forward). occupancy's own numbers count only properties with a booked night that month; forward counts every room, so for vacant nights of this or a coming month use forward; a month not in forward is not known here. vacantNights null = no figure, never zero. Use for year-on-year change, channel mix, ranking or trends. For a quick total of this month or the next 30 days, sales_summary is enough; it follows the sales calendar, so never mix numbers from the two. excludedProperties are left out of totals. byProperty lists only properties with revenue this month; soldOnlyLastYear = those that sold only in the same month last year. changePct null = no figure to compare; say so. Amounts are in currencyCode. A month still running or ahead holds bookings so far. Months from 2000-01 up to 3 years ahead.",
    input_schema: {
      additionalProperties: false,
      properties: { month: { description: "Month, YYYY-MM. Defaults to this month.", type: "string" } },
      type: "object",
    },
    name: "revenue_report",
    action: "src/lib/ops-revenue-server.ts#getOpsRevenueData",
    // 미리 거르는 칸으로는 「관리자 웹 접근도」를 적을 수 없다 — 그 조건은 run 이 본다(이 묶음의 다른 도구도 같다).
    capability: ["ops_admin.access"],
    guard: "loader",
    outside: "none",
    permissionSource: "session",
    risk: "read",
    run: RUN.revenue_report,
    secretOutput: false,
  },
  {
    description:
      "Compares revenue between two periods A and B, as the revenue comparison screen does: totals, occupied nights, ADR, RevPAR, change of A against B, and revenue per property. Use for any period longer than a month (a quarter, a year, custom dates) or for a custom comparison. Give each period as a month (aMonth) or as dates (aFrom + aTo). Dates from 2000-01-01 up to 3 years ahead, each period at most 3 years; anything else is refused. Without A it is last month; without B it is the same period one year before A. noComparisonRecord true = B has no sales, so state no change. propertyGroups: onlyInA sold only in A, onlyInB sold only in B. excludedProperties are left out of totals.",
    input_schema: {
      additionalProperties: false,
      properties: {
        aFrom: { description: "Period A first day, YYYY-MM-DD.", type: "string" },
        aMonth: { description: "Period A as one month, YYYY-MM.", type: "string" },
        aTo: { description: "Period A last day, YYYY-MM-DD.", type: "string" },
        bFrom: { description: "Period B first day, YYYY-MM-DD.", type: "string" },
        bMonth: { description: "Period B as one month, YYYY-MM.", type: "string" },
        bTo: { description: "Period B last day, YYYY-MM-DD.", type: "string" },
      },
      type: "object",
    },
    name: "revenue_compare",
    action: "src/lib/ops-revenue-server.ts#getOpsRevenueCompareData",
    capability: ["ops_admin.access"],
    guard: "loader",
    outside: "none",
    permissionSource: "session",
    risk: "read",
    run: RUN.revenue_compare,
    secretOutput: false,
  },
  {
    description:
      "Reservations by guest country, as the Bookings by Country screen shows: per country code the bookings, nights, share and average stay, plus unknown (country not known) and how the known ones were learned. Without any period value it covers the last 12 full months; give period with its values (or just the values, one kind only). Dates 2000 to 2100, custom at most 3 years. basis checkin counts by check-in date, booking by the date booked. metric picks what ranks and shares use. compareWithPreviousYear.allowed false means no fair comparison (reason); do not state a change then. noReservationsYet true = the company has no reservations at all. On propertyNotFound, choose from properties.",
    input_schema: {
      additionalProperties: false,
      properties: {
        basis: { description: "Defaults to checkin.", enum: [...COUNTRY_BASES], type: "string" },
        channel: { description: "Only one booking channel.", enum: [...SALES_CHANNELS], type: "string" },
        from: { description: "First day for period custom, YYYY-MM-DD.", type: "string" },
        metric: { description: "Defaults to bookings.", enum: [...COUNTRY_METRICS], type: "string" },
        month: { description: "Month for period month, YYYY-MM.", type: "string" },
        period: { description: "month needs month; year needs year; custom needs from and to.", enum: [...COUNTRY_MODES], type: "string" },
        property: { description: "Property name, to narrow to one.", type: "string" },
        to: { description: "Last day for period custom, YYYY-MM-DD.", type: "string" },
        year: { description: "Year for period year, YYYY.", type: "string" },
      },
      type: "object",
    },
    name: "bookings_by_country",
    action: "src/lib/ops-countries-server.ts#getOpsCountriesData",
    capability: ["ops_admin.access"],
    guard: "in-lib",
    outside: "none",
    permissionSource: "session",
    risk: "read",
    run: RUN.bookings_by_country,
    secretOutput: false,
  },
];

export const YURA_SALES_REPORTS_BUNDLE: YuraBundle = {
  // 화면의 문(`hasAdminWebAccess`)과 같다 — 관리자 웹 접근이 없으면 묶음 이름도 싣지 않는다.
  allCapability: ["admin_web.access"],
  anyCapability: ["ops_admin.access"],
  defaultLevel: "read",
  key: "sales_reports",
  keywords: {
    en: ["revenue", "sales", "occupancy", "adr", "revpar", "commission", "year over year", "last year", "compare", "trend", "channel", "country", "countries", "nationality"],
    ja: ["売上", "稼働率", "手数料", "前年", "昨年", "去年", "比較", "推移", "チャネル別", "国別", "国籍", "どの国"],
    ko: ["매출", "가동률", "수수료", "작년", "전년", "지난해", "비교", "견줘", "추이", "채널별", "국가별", "나라별", "국적", "어느 나라"],
  },
  screens: ["/admin/ops/revenue", "/admin/ops/occupancy", "/admin/ops/countries", "/mobile/ops/revenue", "/mobile/ops/occupancy", "/mobile/ops/countries"],
  summary: "Revenue analytics: a month's revenue and occupancy with year-on-year change, channel mix, per-property ranking and trend; comparison of two periods; reservations by guest country.",
  surfaces: ["admin", "mobile"],
  tools: SALES_REPORT_TOOLS,
};
