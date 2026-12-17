import "server-only";

import { sessionOrganizationId, type OrganizationId } from "@/lib/org-scope/organization-id";
import { readOpsSalesInputs, type OpsReservationCountryColumns } from "@/lib/ops-calendar";
import {
  COUNTRY_BASES,
  COUNTRY_MODES,
  lastTwelveFullMonths,
  lastTwelveMonths,
  type CountryBasis,
  type CountryReservation,
  type CountrySourceDb,
} from "@/lib/ops-countries";
import {
  buildCountriesBase,
  parseChannel,
  selectCountries,
  type CountriesBase,
  type CountriesFilters,
  type OpsCountriesData,
} from "@/lib/ops-countries-view";
import { countryRangeCache } from "@/lib/ops-countries-cache";
import { guestCountryFromPayload } from "@/lib/guest-country";
import { canAccessOpsAdmin } from "@/lib/ops-admin";
import { isOpsDay, isOpsMonthKey, isOpsPeriod } from "@/lib/ops-export-labels";
import { addDays, lastDayOfMonth, normalizeRange, previousYearRange, type RevenueMode, type RevenueRange } from "@/lib/ops-revenue";
import {
  defaultSalesExcluded,
  type SalesRawPayload,
  type SalesSummaryRoom,
} from "@/lib/ops-sales-summary";
import { getOrgLocale } from "@/lib/org-locale";
import { readOrgBuildingRules } from "@/lib/org-building-rules";
import type { AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { zonedDateOf, zonedToday } from "@/lib/zoned-date";

/**
 * 손님 나라 화면의 읽기 — 가동률과 **같은 읽기(`readOpsSalesInputs`) · 같은 판정**에 나라 칸만 더한다.
 *
 * 도메인 계약: docs/product/59-guest-country.md §4 · docs/product/34-metrics-and-automation.md 「손님 나라」
 *
 * 브라우저로 가는 것은 **합계뿐**이다 — 예약 id · 손님 이름 · 전화번호 · 이메일 · 원본은 이 모듈 밖으로 나가지 않는다
 * (금액 · 손님 이름 대신 나라 칸 `guest_country` / `guest_country_source` 와 언어 칸을 **같은 읽기에** 붙여 받고, 곧바로 합계로 접는다).
 * 회사 구분은 세션의 조직으로만 — 주소 · 본문의 조직 값은 보지 않는다.
 */

export { parseChannel };
export type { CountriesFilters, OpsCountriesData };

/** 주소 · 본문 값 → 안전한 기준. 모르는 값은 체크인일. */
export function parseBasis(value: unknown): CountryBasis {
  return value === "booking" ? "booking" : "checkin";
}

const FAR_FUTURE = "9999-12-31";

/**
 * 예약일 기준은 위쪽이 열려 있다 — 기간 끝(지난 기간이면 오늘) 뒤 이만큼까지는 체크인 달마다 나눠 읽고, 그 뒤(몇 건 안 되는 먼 예약)는 한 번에 읽는다.
 * 결과는 같고 속도만 다르다.
 */
const BOOKING_SPLIT_AHEAD_DAYS = 180;

/** 예약한 날 — `bookingTime` 이 날짜뿐이거나 이상하면(`zonedDateOf` 가 던지거나 null) `created_at`, 그것도 안 되면 null. */
function bookingDateOf(row: OpsReservationCountryColumns, timezone: string): string | null {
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
export function countriesOrganizationId(session: AppSession): OrganizationId | null {
  return canAccessOpsAdmin(session) ? sessionOrganizationId(session) : null;
}

/**
 * 한 기간 · 기준의 합계 묶음 — 건물 × 채널 조각까지 담아, 화면이 건물 · 채널을 바꿀 때 서버에 다시 묻지 않는다.
 * 회사는 세션에서만 정한다. 권한이 없으면 null.
 */
export async function getOpsCountriesBase(session: AppSession, filters: Pick<CountriesFilters, "mode" | "range" | "basis">): Promise<CountriesBase | null> {
  const organizationId = countriesOrganizationId(session);
  if (!organizationId) return null;
  const supabase = getSupabaseServiceClient();
  const { timezone } = await getOrgLocale(organizationId);
  const today = zonedToday(timezone);

  const { range, basis } = filters;
  const previousRange = previousYearRange(range);
  const monthsEnd = range.to.slice(0, 7);
  const months = lastTwelveMonths(monthsEnd);
  const windowStart = [range.from, previousRange.from, `${months[0]}-01`].sort()[0];
  const windowEnd = [range.to, lastDayOfMonth(monthsEnd)].sort().reverse()[0];
  // 예약일 기준은 체크인이 기간 뒤일 수 있다 — 위쪽을 열어 둔다(체크인 ≥ 예약일 ≥ 기간 시작이라 아래쪽은 그대로 맞는다).
  const endExclusive = basis === "booking" ? FAR_FUTURE : addDays(windowEnd, 1);

  // 읽기 조건은 「체크아웃 > 시작」이라 창 첫날의 0박 예약이 빠진다 — 하루 앞에서 읽고, 창 앞에서 끝난 예약은 아래에서 버린다.
  const readStart = addDays(windowStart, -1);

  const [inputs, rules] = await Promise.all([
    readOpsSalesInputs({
      concurrency: 6,
      countryColumns: {
        organizationId,
        rangeCache: countryRangeCache(organizationId, supabase),
        splitUntil: addDays(windowEnd > today ? windowEnd : today, BOOKING_SPLIT_AHEAD_DAYS),
      },
      organizationId,
      properties: [],
      supabase,
      window: { endExclusive, start: readStart },
      withBlocks: false,
    }),
    readOrgBuildingRules(supabase, organizationId),
  ]);

  const isInWindow = (r: { checkIn: string; checkOut: string }) => r.checkOut > windowStart || r.checkIn >= windowStart;
  const inWindow = inputs.reservations.filter(isInWindow);

  const reservations: CountryReservation[] = inWindow.map((r) => {
    const e = r.countryColumns;
    if (!e) throw new Error("ops_countries_columns_missing");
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

  const { hasAny, ...base } = buildCountriesBase({
    basis,
    buildings,
    endExclusive: addDays(range.to, 1),
    excludedBuildings: excluded,
    mode: filters.mode,
    monthKeys: months,
    monthsEnd,
    previousEndExclusive: addDays(previousRange.to, 1),
    previousRange,
    range,
    reservations,
    rooms,
    today,
  });

  // 기간에 예약도 박수도 없을 때만 「이 회사에 예약이 하나라도 있나」를 본다(회사로 나눠서, 한 줄만).
  let companyHasReservations = hasAny;
  if (!companyHasReservations) {
    const any = await supabase.from("reservations").select("id").eq("organization_id", organizationId).limit(1);
    if (any.error) throw new Error(any.error.message);
    companyHasReservations = (any.data?.length ?? 0) > 0;
  }

  return { ...base, companyHasReservations };
}

/** 고른 건물 · 채널까지 적용한 값 — 내보내기용. 화면과 같은 함수(`selectCountries`)로 고르므로 숫자가 갈리지 않는다. */
export async function getOpsCountriesData(session: AppSession, filters: CountriesFilters): Promise<OpsCountriesData | null> {
  const base = await getOpsCountriesBase(session, filters);
  return base ? selectCountries(base, filters) : null;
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
