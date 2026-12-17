import "server-only";

import { readOpsSalesInputs } from "@/lib/ops-calendar";
import {
  COUNTRY_BASES,
  COUNTRY_MODES,
  aggregateCountries,
  compareState,
  lastTwelveFullMonths,
  lastTwelveMonths,
  US_CA_KEY,
  type CompareState,
  type CountryAgg,
  type CountryBasis,
  type CountryMonth,
  type CountryReservation,
  type CountrySourceDb,
} from "@/lib/ops-countries";
import { guestCountryFromPayload } from "@/lib/guest-country";
import { canAccessOpsAdmin } from "@/lib/ops-admin";
import { isOpsDay, isOpsMonthKey, isOpsPeriod } from "@/lib/ops-export-labels";
import { addDays, lastDayOfMonth, normalizeRange, previousYearRange, type RevenueMode, type RevenueRange } from "@/lib/ops-revenue";
import {
  defaultSalesExcluded,
  SALES_CHANNELS,
  type SalesChannel,
  type SalesRawPayload,
  type SalesSummaryRoom,
} from "@/lib/ops-sales-summary";
import { getOrgLocale } from "@/lib/org-locale";
import { readOrgBuildingRules } from "@/lib/org-building-rules";
import type { AppSession } from "@/lib/session";
import { readAllPages } from "@/lib/supabase/read-all-pages";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { zonedDateOf, zonedToday } from "@/lib/zoned-date";

/**
 * 손님 나라 화면의 읽기 — 가동률과 **같은 읽기(`readOpsSalesInputs`) · 같은 판정**에 나라 칸만 더한다.
 *
 * 도메인 계약: docs/product/59-guest-country.md §4 · docs/product/34-metrics-and-automation.md 「손님 나라」
 *
 * 브라우저로 가는 것은 **합계뿐**이다 — 예약 id · 손님 이름 · 전화번호 · 이메일 · 원본은 이 모듈 밖으로 나가지 않는다
 * (나라 칸 `guest_country` / `guest_country_source` 와 언어 칸만 예약 한 줄에 붙여 읽고, 곧바로 합계로 접는다).
 * 회사 구분은 세션의 조직으로만 — 주소 · 본문의 조직 값은 보지 않는다.
 */

export type CountriesFilters = {
  mode: RevenueMode;
  range: RevenueRange;
  basis: CountryBasis;
  channel: SalesChannel | null;
  /** 고른 건물(정규 이름). null = 전체(회사 설정의 제외 건물은 뺀다). */
  building: string | null;
};

export type OpsCountriesData = {
  today: string;
  mode: RevenueMode;
  range: RevenueRange;
  previousRange: RevenueRange;
  basis: CountryBasis;
  channel: SalesChannel | null;
  building: string | null;
  /** 고를 수 있는 건물(탭 순서). */
  buildings: string[];
  /** 합계에서 빼는 건물(회사 설정). */
  excludedBuildings: string[];
  /** 이 기간 집계에 「미국 · 캐나다」 칸이 있는가 — 화면 각주용(묶기는 항상 한다). */
  mergeUsCa: boolean;
  /** 이 회사에 예약이 하나라도 있나 — 빈 화면 문구를 가른다(기간 안에 예약이 있으면 항상 true). */
  companyHasReservations: boolean;
  current: CountryAgg;
  previous: CountryAgg;
  /** 건물을 하나 골랐을 때만 — 같은 기간 · 채널의 전체 건물 집계(「전체 건물과 비교」용). */
  overall: CountryAgg | null;
  /** **예약 수 기준** 판정(서버는 화면의 예약 수 | 박수 전환을 모른다). 전환이 있는 곳은 `compareState(current, previous, metric)` 를 쓴다. */
  compare: CompareState;
  /** 12달(기간의 마지막 달까지) — 나라 칸별 예약 수. */
  monthsEnd: string;
  months: CountryMonth[];
};

/** 주소 · 본문 값 → 안전한 필터. 모르는 값은 기본으로(채널 · 건물은 서버에서 한 번 더 목록과 맞춘다). */
export function parseChannel(value: unknown): SalesChannel | null {
  return typeof value === "string" && (SALES_CHANNELS as readonly string[]).includes(value) ? (value as SalesChannel) : null;
}
export function parseBasis(value: unknown): CountryBasis {
  return value === "booking" ? "booking" : "checkin";
}

const FAR_FUTURE = "9999-12-31";

type ExtraRow = {
  id: string;
  guest_country: string | null;
  guest_country_source: string | null;
  created_at: string | null;
  bookingTime: string | null;
  country: string | null;
  country2: string | null;
  lang: string | null;
};

// 전화번호는 읽지 않는다. 채널 칸은 공용 읽기의 `raw` 에 이미 있다.
const EXTRA_COLUMNS =
  "id, guest_country, guest_country_source, created_at, bookingTime:raw_payload->>bookingTime, country:raw_payload->>country, country2:raw_payload->>country2, lang:raw_payload->>lang";
const ID_CHUNK = 200;

/** 예약한 날 — `bookingTime` 이 날짜뿐이거나 이상하면(`zonedDateOf` 가 던지거나 null) `created_at`, 그것도 안 되면 null. */
function bookingDateOf(row: ExtraRow, timezone: string): string | null {
  for (const instant of [row.bookingTime, row.created_at]) {
    if (!instant) continue;
    try {
      const date = zonedDateOf(instant, timezone);
      if (date) return date;
    } catch {
      // 다음 값으로.
    }
  }
  return null;
}

const SOURCES: readonly CountrySourceDb[] = ["passport", "channel", "phone", "language"];

/** 권한 문 — 서버 액션 · 읽기 모두 여기서. `ops_admin.access` 없으면 null. */
export function countriesOrganizationId(session: AppSession): string | null {
  return canAccessOpsAdmin(session) ? session.organization.id : null;
}

export async function getOpsCountriesData(session: AppSession, filters: CountriesFilters): Promise<OpsCountriesData | null> {
  const organizationId = countriesOrganizationId(session);
  if (!organizationId) return null;
  const supabase = getSupabaseServiceClient();
  const { timezone } = await getOrgLocale(organizationId);
  const today = zonedToday(timezone);

  const { range, basis, channel } = filters;
  const previousRange = previousYearRange(range);
  const monthsEnd = range.to.slice(0, 7);
  const months = lastTwelveMonths(monthsEnd);
  const windowStart = [range.from, previousRange.from, `${months[0]}-01`].sort()[0];
  const windowEnd = [range.to, lastDayOfMonth(monthsEnd)].sort().reverse()[0];
  // 예약일 기준은 체크인이 기간 뒤일 수 있다 — 위쪽을 열어 둔다(체크인 ≥ 예약일 ≥ 기간 시작이라 아래쪽은 그대로 맞는다).
  const endExclusive = basis === "booking" ? FAR_FUTURE : addDays(windowEnd, 1);

  // 두 읽기의 조건은 「체크아웃 > 시작」이라 창 첫날의 0박 예약이 빠진다 — 하루 앞에서 읽고, 창 앞에서 끝난 예약은 아래에서 버린다.
  const readStart = addDays(windowStart, -1);

  const [inputs, rules] = await Promise.all([
    readOpsSalesInputs({
      concurrency: 4,
      organizationId,
      properties: [],
      supabase,
      window: { endExclusive, start: readStart },
      withBlocks: false,
    }),
    readOrgBuildingRules(supabase, organizationId),
  ]);
  const extra = await readAllPages<ExtraRow>(
    (from, to) =>
      supabase
        .from("reservations")
        .select(EXTRA_COLUMNS)
        .eq("organization_id", organizationId)
        .lt("check_in_date", endExclusive)
        .gt("check_out_date", readStart)
        .order("check_in_date", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: ExtraRow[] | null; error: { message: string } | null }>,
    { concurrency: 4 },
  );
  if (extra.error) throw new Error(extra.error.message);
  const extraById = new Map(extra.data.map((row) => [row.id, row]));

  const isInWindow = (r: { checkIn: string; checkOut: string }) => r.checkOut > windowStart || r.checkIn >= windowStart;
  const inWindow = inputs.reservations.filter(isInWindow);
  // 두 읽기 사이에 날짜가 옮겨졌거나 쪽 경계에서 밀린 예약 — 「모름」으로 세지 않게 id 로 다시 읽는다.
  const missing = inWindow.filter((r) => !extraById.has(r.id)).map((r) => r.id);
  for (let i = 0; i < missing.length; i += ID_CHUNK) {
    const again = (await supabase
      .from("reservations")
      .select(EXTRA_COLUMNS)
      .eq("organization_id", organizationId)
      .in("id", missing.slice(i, i + ID_CHUNK))) as unknown as { data: ExtraRow[] | null; error: { message: string } | null };
    if (again.error) throw new Error(again.error.message);
    for (const row of again.data ?? []) extraById.set(row.id, row);
  }

  const reservations: CountryReservation[] = inWindow.flatMap((r) => {
    const e = extraById.get(r.id);
    if (!e) return []; // 그사이 지워진 예약.
    const country = e.guest_country && /^[A-Z]{2}$/.test(e.guest_country) ? e.guest_country : null;
    const source = SOURCES.find((s) => s === e.guest_country_source) ?? null;
    return {
      bookingDate: bookingDateOf(e, timezone),
      checkIn: r.checkIn,
      checkOut: r.checkOut,
      country,
      id: r.id,
      language: guestCountryFromPayload({ ...r.raw, country: e.country, country2: e.country2, lang: e.lang }).language,
      propertyName: r.propertyName,
      raw: r.raw as SalesRawPayload,
      roomKey: r.roomKey,
      source: country ? source : null,
      status: r.status,
    };
  });

  const rooms: SalesSummaryRoom[] = inputs.rooms;
  const excluded = defaultSalesExcluded(inputs.properties, rules.salesTotalExcluded);
  // 하루 앞에서 읽느라 딸려 온 예약만 있는 건물은 목록에 올리지 않는다.
  const dropped = new Set(inputs.reservations.filter((r) => !isInWindow(r)).map((r) => r.propertyName));
  const shown = new Set([...rooms.map((room) => room.propertyName), ...inWindow.map((r) => r.propertyName)]);
  const buildings = inputs.properties.filter((name) => !dropped.has(name) || shown.has(name));
  // 모르는 건물 이름은 전체로 — 다른 회사의 건물 이름을 넣어 봐야 이 회사 목록에 없다.
  const building = filters.building && buildings.includes(filters.building) ? filters.building : null;
  const common = { basis, building, channel, excluded: new Set(excluded), reservations, rooms };

  const current = aggregateCountries({ ...common, endExclusive: addDays(range.to, 1), start: range.from });
  const previous = aggregateCountries({ ...common, endExclusive: addDays(previousRange.to, 1), start: previousRange.from });
  const overall = building ? aggregateCountries({ ...common, building: null, endExclusive: addDays(range.to, 1), start: range.from }) : null;
  const monthRows: CountryMonth[] = months.map((month) => {
    const agg = aggregateCountries({ ...common, endExclusive: addDays(lastDayOfMonth(month), 1), start: `${month}-01`, withNights: false });
    return { groups: Object.fromEntries(Object.entries(agg.groups).map(([key, cell]) => [key, cell.count])), month, total: agg.count };
  });

  // 기간 · 조건에 예약도 박수도 없을 때만 「이 회사에 예약이 하나라도 있나」를 본다(회사로 나눠서, 한 줄만).
  let companyHasReservations = current.count > 0 || current.nights > 0;
  if (!companyHasReservations) {
    const any = await supabase.from("reservations").select("id").eq("organization_id", organizationId).limit(1);
    if (any.error) throw new Error(any.error.message);
    companyHasReservations = (any.data?.length ?? 0) > 0;
  }

  return {
    basis,
    building,
    buildings,
    channel,
    companyHasReservations,
    compare: compareState(current, previous, "bookings"),
    current,
    excludedBuildings: excluded,
    mergeUsCa: US_CA_KEY in current.groups,
    mode: filters.mode,
    months: monthRows,
    monthsEnd,
    overall,
    previous,
    previousRange,
    range,
    today,
  };
}

/** 다룰 수 있는 해 — 이 밖이면 작년 · 다음 날 계산이 날짜 모양을 벗어난다. */
const MIN_DATE = "2000-01-01";
const MAX_DATE = "2100-12-31";
const MAX_DAYS = 365 * 3;

/** 내보내기 · 화면 · 액션이 같은 기간 검사를 쓴다 — 모양이 틀리거나, 거꾸로이거나, 3년이 넘거나, 다룰 수 없는 해면 null. */
export function parsePeriod(value: unknown): { mode: RevenueMode; range: RevenueRange } | null {
  if (!isOpsPeriod(value)) return null;
  const { from, to } = value.range;
  if (from < MIN_DATE || to > MAX_DATE || from > to || to > addDays(from, MAX_DAYS)) return null;
  return value;
}

type PeriodParams = Parameters<typeof normalizeRange>[1];

/**
 * 그 모드가 쓰는 주소 값이 진짜 날짜 · 달인가. 공용 `normalizeRange` 는 못 읽는 값을 조용히 「지금」(이번 달 · 올해)으로 바꾸므로 그 앞에서 본다.
 * 값이 아예 없는 달 · 해 · 주는 그 모드의 「지금」이 맞다. 직접 기간은 양끝이 다 있어야 한다.
 */
function readablePeriodParams(mode: RevenueMode, { from, to, ym }: PeriodParams): boolean {
  if (mode === "custom") return isOpsDay(from) && isOpsDay(to);
  if (mode === "month") return ym === undefined || isOpsMonthKey(ym);
  return from === undefined || isOpsDay(from);
}

/** 주소의 기간 → 검사를 지난 기간. 읽을 수 없으면 null(부르는 쪽이 기본 기간을 쓴다). 거꾸로인 직접 기간은 바로잡고, 3년이 넘으면 3년까지만. */
function periodFromParams(mode: RevenueMode, params: PeriodParams, today: string) {
  if (!readablePeriodParams(mode, params)) return null;
  try {
    return parsePeriod({ mode, range: normalizeRange(mode, params, today) });
  } catch {
    return null;
  }
}

/**
 * 주소의 값 → 안전한 필터. 오늘은 **회사 시간대** 기준(도쿄 고정 아님). 건물은 읽기 쪽에서 목록과 한 번 더 맞춘다.
 * 화면(PC · 모바일)이 같은 해석을 쓰도록 여기 한 곳.
 */
export async function resolveCountriesFilters(
  session: AppSession,
  params: Record<string, string | string[] | undefined>,
): Promise<CountriesFilters> {
  const one = (key: string) => (typeof params[key] === "string" ? (params[key] as string) : undefined);
  // 같은 이름이 두 번 온 주소(배열)는 「값 없음」이 아니라 「읽을 수 없음」이다.
  const dateParam = (key: string) => (Array.isArray(params[key]) ? "" : one(key));
  const { timezone } = await getOrgLocale(session.organization.id);
  const today = zonedToday(timezone);
  const requested = one("mode");
  const picked = COUNTRY_MODES.find((m) => m === requested);
  // 주소에 기간이 없거나 읽을 수 없으면 「최근 12개월」(지난달까지 꽉 찬 12달) — 시안의 기본 화면.
  const { mode, range } = (picked && periodFromParams(picked, { from: dateParam("from"), to: dateParam("to"), ym: dateParam("ym") }, today)) ?? {
    mode: "custom" as const,
    range: lastTwelveFullMonths(today),
  };

  const building = one("building");
  return {
    basis: parseBasis(one("basis")),
    building: building && building !== "all" ? building : null,
    channel: parseChannel(one("channel")),
    mode,
    range,
  };
}

export { COUNTRY_BASES, COUNTRY_MODES };
