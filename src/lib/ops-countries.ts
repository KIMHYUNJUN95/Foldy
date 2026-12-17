import {
  isSalesCountedReservation,
  legacyChannelKey,
  type SalesChannel,
  type SalesSummaryReservation,
  type SalesSummaryRoom,
} from "@/lib/ops-sales-summary";
import { shiftMonthKey } from "@/components/admin/shared/admin-month-key";
import { REVENUE_MODES, lastDayOfMonth, shiftRange, type RevenueMode, type RevenueRange } from "@/lib/ops-revenue";

/**
 * 손님 나라 집계 — **순수 모듈**(서버 · 클라이언트 둘 다 불러도 된다).
 *
 * 도메인 계약: docs/product/59-guest-country.md §4 · docs/product/34-metrics-and-automation.md 「손님 나라」
 *
 * 숫자가 가동률과 어긋나면 안 된다. 그래서 예약 판정(문의 · 취소 · 차단 제외, 채널 판별)은 가동률이 쓰는
 * 함수(`isSalesCountedReservation` · `legacyChannelKey`)를 그대로 쓰고, 박수는 가동률과 같은 규칙(객실 목록의 방만 ·
 * 방별 날짜 중복 제거)으로 센다 — 「나라별 박수 + 모름」의 합 = 가동률 판매 객실박(시험으로 고정).
 *
 * 브라우저로 가는 것은 **합계뿐**이다 — 손님 이름 · 전화번호 · 이메일 · 예약 id · 원본은 이 모듈의 출력에 없다.
 */

export type CountrySourceDb = "passport" | "channel" | "phone" | "language";

/** 집계 한 줄의 입력 — 예약 한 건. 손님 신상은 들어오지 않는다(나라 · 언어 · 날짜만). */
export type CountryReservation = SalesSummaryReservation & {
  /** `reservations.guest_country`(ISO 2글자, 모르면 null). */
  country: string | null;
  source: CountrySourceDb | null;
  /** 예약한 날(회사 시간대로 자른 YYYY-MM-DD). 없으면 null — 예약일 기준에서 빠진다. */
  bookingDate: string | null;
  /** 손님 언어(`guestCountryFromPayload().language`). 「모름」 펼침용 — 소문자 언어 코드 또는 null. */
  language: string | null;
};

export type CountryBasis = "checkin" | "booking";
export type CountryMetric = "bookings" | "nights";

/** 미국 · 캐나다 칸 — 같은 국가번호(+1)를 써서 **항상** 한 칸으로 묶고 한 나라로 센다(59 §4). */
export const US_CA_KEY = "US_CA";
/** 「모름」 칸의 키. */
export const UNKNOWN_KEY = "";
/** 건물을 고르지 않았을 때 건물 칸을 가리키는 값. */
export const ALL = "all";

/** 이 수보다 예약이 적은 건물은 분포 표에서 색을 칠하지 않는다. */
export const FEW_BOOKINGS = 20;
/** 작년과 비교하려면 「모름」 비율 차이가 이 값(퍼센트포인트) 이하여야 한다. */
export const COMPARE_UNKNOWN_GAP_PP = 10;

export type CountryCell = { count: number; nights: number; fullNights: number };
export type CountryBuildingCell = { count: number; nights: number; fullNights: number; groups: Record<string, number> };

export type CountrySources = { confirmed: number; phone: number; estimated: number; unknown: number };

export type CountryAgg = {
  /** 센 예약 수(기준 = 체크인일 또는 예약일). */
  count: number;
  /** 박수 — 체크인일 기준은 기간 안 판매 객실박(가동률과 같은 규칙), 예약일 기준은 전체 숙박일. */
  nights: number;
  /** 센 예약들의 전체 숙박일 합(평균 숙박 = fullNights ÷ count). */
  fullNights: number;
  /** 나라 칸 → 합. 「모름」은 키 `""`. 미국 · 캐나다 묶음은 `US_CA`. */
  groups: Record<string, CountryCell>;
  /** 나라 칸 수 — 묶은 뒤(미국 · 캐나다 = 하나), 모름 제외, 예약이 1건 이상인 칸만. */
  countries: number;
  /** 알게 된 경로. confirmed = 여권 · 채널, phone = 전화번호, estimated = 언어로 추정. */
  sources: CountrySources;
  /** 같은 출처 구분의 박수 — 박수 기준으로 볼 때 「확인 · 번호 · 추정」 줄과 아는 비율이 같은 분모를 쓰게 한다. */
  sourceNights: CountrySources;
  /** 「모름」을 언어별로(`""` = 언어도 없음). 예약 수 · 박수의 합은 모름 칸과 같다. */
  unknownLanguages: Record<string, { count: number; nights: number }>;
  byBuilding: Record<string, CountryBuildingCell>;
};

export function emptyAgg(): CountryAgg {
  return {
    byBuilding: {},
    count: 0,
    countries: 0,
    fullNights: 0,
    groups: {},
    nights: 0,
    sources: { confirmed: 0, estimated: 0, phone: 0, unknown: 0 },
    sourceNights: { confirmed: 0, estimated: 0, phone: 0, unknown: 0 },
    unknownLanguages: {},
  };
}

const DAY = 86_400_000;
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const dayNumber = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY);

export function groupKeyOf(country: string | null): string {
  if (!country) return UNKNOWN_KEY;
  return country === "US" || country === "CA" ? US_CA_KEY : country;
}

type AggregateInput = {
  /** 기간 첫날(포함) · 끝 다음 날(제외). */
  start: string;
  endExclusive: string;
  basis: CountryBasis;
  reservations: readonly CountryReservation[];
  rooms: readonly SalesSummaryRoom[];
  /** 건물을 고르지 않았을 때 합계에서 빼는 건물(회사 설정). */
  excluded: ReadonlySet<string>;
  /** 고른 건물 — 있으면 이 건물만(기본 제외 건물도 고르면 보인다). */
  building: string | null;
  channel: SalesChannel | null;
  /** `false` 면 박수 계산을 건너뛴다(달마다 비중처럼 예약 수만 쓸 때). */
  withNights?: boolean;
};

/** 건물 · 채널 필터와 센 예약 판정을 통과한 예약만. 가동률과 같은 판정이다. */
export function eligibleReservations(input: Pick<AggregateInput, "reservations" | "building" | "excluded" | "channel">): CountryReservation[] {
  const out: CountryReservation[] = [];
  for (const r of input.reservations) {
    if (!isDate(r.checkIn) || !isDate(r.checkOut)) continue;
    if (r.status !== "cancelled" && String(r.raw.status).toLowerCase() === "black") continue;
    if (!isSalesCountedReservation(r)) continue;
    if (input.building ? r.propertyName !== input.building : input.excluded.has(r.propertyName)) continue;
    if (input.channel && legacyChannelKey(r.raw) !== input.channel) continue;
    out.push(r);
  }
  return out;
}

/** 예약의 출처 구분 — 나라를 모르면 unknown. */
const sourceKeyOf = (r: CountryReservation): keyof CountrySources => (!r.country ? "unknown" : r.source === "phone" ? "phone" : r.source === "language" ? "estimated" : "confirmed");

const bump = (cells: Record<string, CountryCell>, key: string): CountryCell => (cells[key] ??= { count: 0, fullNights: 0, nights: 0 });
const languageCell = (agg: CountryAgg, language: string | null) => (agg.unknownLanguages[language ?? ""] ??= { count: 0, nights: 0 });
const buildingCell = (agg: CountryAgg, name: string): CountryBuildingCell => (agg.byBuilding[name] ??= { count: 0, fullNights: 0, groups: {}, nights: 0 });

export function aggregateCountries(input: AggregateInput): CountryAgg {
  const agg = emptyAgg();
  const startDay = dayNumber(input.start);
  const endDay = dayNumber(input.endExclusive);
  const list = eligibleReservations(input);

  const counted: CountryReservation[] = [];
  for (const r of list) {
    const inPeriod =
      input.basis === "checkin"
        ? dayNumber(r.checkIn) >= startDay && dayNumber(r.checkIn) < endDay
        : r.bookingDate !== null && r.bookingDate >= input.start && r.bookingDate < input.endExclusive;
    if (!inPeriod) continue;
    // 0박 예약(체크인 = 체크아웃)도 예약 수에는 넣는다(체크인 수와 같은 판정). 박수는 아래에서 가동률처럼 0이다.
    counted.push(r);
    const key = groupKeyOf(r.country);
    const full = Math.max(1, dayNumber(r.checkOut) - dayNumber(r.checkIn));
    const cell = bump(agg.groups, key);
    cell.count += 1;
    cell.fullNights += full;
    agg.count += 1;
    agg.fullNights += full;
    const b = buildingCell(agg, r.propertyName);
    b.count += 1;
    b.fullNights += full;
    b.groups[key] = (b.groups[key] ?? 0) + 1;
    if (r.country) {
      if (r.source === "phone") agg.sources.phone += 1;
      else if (r.source === "language") agg.sources.estimated += 1;
      else agg.sources.confirmed += 1;
    } else {
      agg.sources.unknown += 1;
      languageCell(agg, r.language).count += 1;
    }
    if (input.basis === "booking" && input.withNights !== false) {
      cell.nights += full;
      agg.sourceNights[sourceKeyOf(r)] += full;
      agg.nights += full;
      b.nights += full;
      if (key === UNKNOWN_KEY) languageCell(agg, r.language).nights += full;
    }
  }
  agg.countries = Object.entries(agg.groups).filter(([key, cell]) => key !== UNKNOWN_KEY && cell.count > 0).length;

  if (input.basis === "checkin" && input.withNights !== false) {
    // 가동률과 같은 규칙 — 객실 목록의 방만, 방 × 날짜 칸마다 한 번(겹친 예약 = 1박). 같은 칸은 먼저 들어온 예약의 나라로.
    const catalog = new Set(input.rooms.filter((room) => room.inCatalog).map((room) => room.key));
    const taken = new Map<string, Set<number>>();
    const ordered = [...list].sort((a, b) => (a.checkIn === b.checkIn ? (a.id < b.id ? -1 : 1) : a.checkIn < b.checkIn ? -1 : 1));
    for (const r of ordered) {
      if (!catalog.has(r.roomKey)) continue;
      const from = Math.max(dayNumber(r.checkIn), startDay);
      const to = Math.min(dayNumber(r.checkOut), endDay);
      if (to <= from) continue;
      let days = taken.get(r.roomKey);
      if (!days) taken.set(r.roomKey, (days = new Set()));
      const key = groupKeyOf(r.country);
      for (let day = from; day < to; day += 1) {
        if (days.has(day)) continue;
        days.add(day);
        bump(agg.groups, key).nights += 1;
        buildingCell(agg, r.propertyName).nights += 1;
        agg.sourceNights[sourceKeyOf(r)] += 1;
        if (key === UNKNOWN_KEY) languageCell(agg, r.language).nights += 1;
        agg.nights += 1;
      }
    }
  }
  return agg;
}

// ── 화면용 파생값 ────────────────────────────────────────────────────

/**
 * 비율(%)의 유일한 계산 — 나눌 값(분모)이 0 이하면 0 이 아니라 null(「값 없음」).
 * 화면 · 내보내기의 모든 비율 · 평균 · 증감은 이 함수를 거치고, 표시는 `pctText` 계열이 null 을 「–」 한 글자로 쓴다.
 */
export const shareOf = (part: number, total: number): number | null => (total > 0 ? (part / total) * 100 : null);

/** 빈 값 표시 — 단위 없이 이 한 글자만. */
export const EMPTY_MARK = "–";

/** 두 비율의 차(%p) — 한쪽이라도 값이 없으면 null. */
export const diffOf = (a: number | null, b: number | null): number | null => (a === null || b === null ? null : a - b);

/** 「모름」 비율(%) — 보고 있는 기준(예약 수 | 박수)의 합계로 나눈다. */
export function unknownShare(agg: CountryAgg, metric: CountryMetric): number | null {
  return shareOf(metricOf(agg.groups[UNKNOWN_KEY], metric), metricOf(agg, metric));
}

/** 작년과 비교해도 되는가 — **보고 있는 기준**의 합계가 두 기간 모두 0 이 아니고 「모름」 비율이 10%p 넘게 다르지 않을 때만. */
export type CompareState = { allowed: true } | { allowed: false; reason: "no_previous" | "unknown_gap" };
export function compareState(current: CountryAgg, previous: CountryAgg | null, metric: CountryMetric): CompareState {
  if (!previous || metricOf(previous, metric) === 0 || metricOf(current, metric) === 0) return { allowed: false, reason: "no_previous" };
  const gap = diffOf(unknownShare(current, metric), unknownShare(previous, metric));
  if (gap !== null && Math.abs(gap) > COMPARE_UNKNOWN_GAP_PP) return { allowed: false, reason: "unknown_gap" };
  return { allowed: true };
}

export type CountryRank = { key: string; count: number; nights: number; fullNights: number };

/** 나라 줄 — 기준(예약 수 | 박수) 큰 순. 모름은 따로 빼서 준다(맨 아래 고정). */
export function rankCountries(agg: CountryAgg, metric: CountryMetric): { known: CountryRank[]; unknown: CountryRank } {
  const value = (c: CountryCell) => (metric === "nights" ? c.nights : c.count);
  const known = Object.entries(agg.groups)
    .filter(([key]) => key !== UNKNOWN_KEY)
    .map(([key, c]) => ({ key, ...c }))
    .sort((a, b) => value(b) - value(a) || b.count - a.count || (a.key < b.key ? -1 : 1));
  const u = agg.groups[UNKNOWN_KEY] ?? { count: 0, fullNights: 0, nights: 0 };
  return { known, unknown: { key: UNKNOWN_KEY, ...u } };
}

/** 평균 숙박(박) — 센 예약들의 전체 숙박일 ÷ 예약 수. */
export const averageStay = (cell: Pick<CountryCell, "count" | "fullNights">): number | null => (cell.count > 0 ? cell.fullNights / cell.count : null);

/** 「나라를 아는 비율」과 아래 출처 줄 — 모두 지금 고른 기준(예약 수 | 박수)의 합계로 나눈다. known = 확인 + 번호 + 추정. */
export function knownBreakdown(agg: CountryAgg, metric: CountryMetric): { known: number | null; confirmed: number | null; phone: number | null; estimated: number | null; hasAny: boolean } {
  const src = metric === "nights" ? agg.sourceNights : agg.sources;
  const total = metricOf(agg, metric);
  const known = src.confirmed + src.phone + src.estimated;
  return {
    confirmed: shareOf(src.confirmed, total),
    estimated: shareOf(src.estimated, total),
    hasAny: known > 0,
    known: shareOf(known, total),
    phone: shareOf(src.phone, total),
  };
}

/** 작년 대비 비중 차이(%p). */
export function shareDelta(current: CountryAgg, previous: CountryAgg, key: string, metric: CountryMetric): number | null {
  const pick = (agg: CountryAgg) => {
    const cell = agg.groups[key];
    const part = metric === "nights" ? (cell?.nights ?? 0) : (cell?.count ?? 0);
    const whole = metric === "nights" ? agg.nights : agg.count;
    return shareOf(part, whole);
  };
  return diffOf(pick(current), pick(previous));
}

export const metricOf = (cell: Pick<CountryCell, "count" | "nights"> | undefined, metric: CountryMetric): number =>
  cell ? (metric === "nights" ? cell.nights : cell.count) : 0;

/** 건물 한 줄의 「가장 많은 나라 N」 — 모름 제외. */
export function topCountriesOfBuilding(cell: CountryBuildingCell, limit = 3): Array<{ key: string; count: number }> {
  return Object.entries(cell.groups)
    .filter(([key]) => key !== UNKNOWN_KEY)
    .map(([key, count]) => ({ count, key }))
    .sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : 1))
    .slice(0, limit);
}

export type HeatmapRow = {
  building: string;
  count: number;
  /** 열마다 % (건물 예약을 100으로). `few` 면 색을 칠하지 않는다. level 은 고정 단계(0~5). */
  cells: Array<{ key: string; count: number; pct: number | null; level: number }>;
  other: { count: number; pct: number | null };
  unknown: { count: number; pct: number | null };
  few: boolean;
};

/**
 * 색 단계 — 시안대로 고정 경계(2 · 6 · 12 · 20 · 30%). 기간이 바뀌어도 같은 %는 같은 색이라 화면끼리 비교된다.
 * 0 = 색 없음(2% 미만).
 */
export const HEAT_CUTS: readonly number[] = [2, 6, 12, 20, 30];
export function heatLevel(pct: number): number {
  let level = 0;
  for (const cut of HEAT_CUTS) if (pct >= cut) level += 1;
  return level;
}

/** 건물 × 나라 분포 — 전체 상위 `columns` 나라를 열로. 전체 줄도 칠한다(예약이 20건 미만인 건물만 색 없음). */
export function buildHeatmap(agg: CountryAgg, columns: number, buildingOrder: readonly string[]): { keys: string[]; total: HeatmapRow; rows: HeatmapRow[] } {
  const keys = rankCountries(agg, "bookings").known.slice(0, columns).map((row) => row.key);
  const make = (building: string, cell: CountryBuildingCell): HeatmapRow => {
    const cells = keys.map((key) => {
      const count = cell.groups[key] ?? 0;
      const pct = shareOf(count, cell.count);
      return { count, key, level: cell.count < FEW_BOOKINGS || pct === null ? 0 : heatLevel(pct), pct };
    });
    const known = cells.reduce((sum, c) => sum + c.count, 0);
    const unknown = cell.groups[UNKNOWN_KEY] ?? 0;
    const other = Math.max(0, cell.count - known - unknown);
    return {
      building,
      cells,
      count: cell.count,
      few: cell.count < FEW_BOOKINGS,
      other: { count: other, pct: shareOf(other, cell.count) },
      unknown: { count: unknown, pct: shareOf(unknown, cell.count) },
    };
  };
  const rows = Object.entries(agg.byBuilding)
    .map(([name, cell]) => make(name, cell))
    .sort((a, b) => {
      const ia = buildingOrder.indexOf(a.building);
      const ib = buildingOrder.indexOf(b.building);
      return b.count - a.count || (ia < 0 ? 1e6 : ia) - (ib < 0 ? 1e6 : ib);
    });
  const total = make("", { count: agg.count, fullNights: agg.fullNights, groups: Object.fromEntries(Object.entries(agg.groups).map(([k, c]) => [k, c.count])), nights: agg.nights });
  return { keys, rows, total };
}

// ── 달마다 비중 ─────────────────────────────────────────────────────

export type CountryMonth = { month: string; total: number; groups: Record<string, number> };

/** 달 키 12개 — `end` 달을 마지막으로. */
export function lastTwelveMonths(end: string): string[] {
  return Array.from({ length: 12 }, (_, i) => shiftMonthKey(end, i - 11));
}

export function monthShare(month: CountryMonth, key: string): number | null {
  return shareOf(month.groups[key] ?? 0, month.total);
}

/** 달의 「모름」 비중이 이 값 이상이면 그래프 아래에 「실제보다 낮게 보일 수 있어요」를 붙인다. */
export const MONTH_UNKNOWN_NOTE_PCT = 10;

export type MonthNote = { kind: "none" } | { kind: "one"; month: string; percent: number } | { kind: "many"; months: string[] };

/** 모름이 큰 달 안내 — 한 달이면 그 달 비중까지, 여러 달이면 달 이름만 모아 한 문장. */
export function monthNoteModel(months: CountryMonth[]): MonthNote {
  const noted = months.filter((m) => (shareOf(m.groups[UNKNOWN_KEY] ?? 0, m.total) ?? 0) >= MONTH_UNKNOWN_NOTE_PCT);
  if (noted.length === 0) return { kind: "none" };
  if (noted.length === 1) return { kind: "one", month: noted[0].month, percent: Math.round(shareOf(noted[0].groups[UNKNOWN_KEY] ?? 0, noted[0].total) ?? 0) };
  return { kind: "many", months: noted.map((m) => m.month) };
}

export type EmptyKind = "noReservations" | "noMatch";

/** 빈 화면 두 가지 — 회사에 예약이 아예 없을 때만 「채널 연결」을 권한다. 예약은 있는데 이 기간 · 조건에 없으면 중립 문구.
 *  기간 전에 체크인해 이어 묵는 박수만 있어도 빈 화면이 아니다. */
export function emptyKind(input: { companyHasReservations: boolean; periodCount: number; periodNights?: number }): EmptyKind | null {
  if (input.periodCount > 0 || (input.periodNights ?? 0) > 0) return null;
  return input.companyHasReservations ? "noMatch" : "noReservations";
}

// ── 건물 비교 · 언어 표시 ───────────────────────────────────────────

/** 「모름」 펼침 줄의 언어 이름 자리 — 언어 코드 → 표시 대상. 비었으면 「언어도 없음」. 고른 기준이 큰 순. */
export function sortedUnknownLanguages(agg: CountryAgg, metric: CountryMetric = "bookings"): Array<{ language: string; count: number; nights: number }> {
  return Object.entries(agg.unknownLanguages)
    .map(([language, cell]) => ({ count: cell.count, language, nights: cell.nights }))
    .sort((a, b) => {
      // 「언어도 없음」은 맨 아래.
      if ((a.language === "") !== (b.language === "")) return a.language === "" ? 1 : -1;
      return metricOf(b, metric) - metricOf(a, metric) || b.count - a.count || (a.language < b.language ? -1 : 1);
    });
}

const displayNames = new Map<string, Intl.DisplayNames>();
function displayNamesFor(localeTag: string, type: "region" | "language"): Intl.DisplayNames | null {
  const cacheKey = `${type}:${localeTag}`;
  const cached = displayNames.get(cacheKey);
  if (cached) return cached;
  try {
    const made = new Intl.DisplayNames([localeTag], { fallback: "code", ...(type === "region" ? { style: "short" as const } : {}), type });
    displayNames.set(cacheKey, made);
    return made;
  } catch {
    return null;
  }
}

/** 나라 이름 — `Intl.DisplayNames`(회사 언어). 못 만들면 코드 그대로. */
export function countryName(code: string, localeTag: string): string {
  try {
    return displayNamesFor(localeTag, "region")?.of(code) ?? code;
  } catch {
    return code;
  }
}

export function languageName(code: string, localeTag: string): string {
  try {
    return displayNamesFor(localeTag, "language")?.of(code) ?? code;
  } catch {
    return code;
  }
}

/** 시안의 표기 — 한국어 호주 · 일본어 영국은 흔히 쓰는 이름으로(Intl 은 「오스트레일리아」 · 「英国」). */
const NAME_OVERRIDE: Record<string, Record<string, string>> = { ja: { GB: "イギリス" }, ko: { AU: "호주" } };

/** 화면에 그리는 나라 칸 이름 — 미국 · 캐나다 묶음은 `usCa`(사전), 나머지는 `Intl.DisplayNames`. */
export function countryLabel(key: string, localeTag: string, usCa: string): string {
  if (key === US_CA_KEY) return usCa;
  const override = NAME_OVERRIDE[localeTag.slice(0, 2)]?.[key];
  return override ?? countryName(key, localeTag);
}

/** 숫자 칸의 소수 자리 — 10 이상은 정수, 미만은 한 자리(draft 와 같다). null 이면 「–」 만(단위 없이). */
export function pctText(value: number | null, digits?: number): string {
  if (value === null) return EMPTY_MARK;
  return `${value.toFixed(digits ?? (value >= 10 ? 0 : 1))}%`;
}

/** 내보내기용 — 항상 소수 한 자리(24.0%), 0 은 그냥 0 (화면의 0 과 같다). null 은 「—」. */
export function pctOne(value: number | null): string {
  if (value === null) return "—";
  return value <= 0 ? "0" : `${value.toFixed(1)}%`;
}

/** 정수 % — 0 초과 1 미만은 0% 로 보이지 않게 `under`(「1% 미만」) 문구로. null 이면 「–」. */
export function pctWhole(value: number | null, under: string): string {
  if (value === null) return EMPTY_MARK;
  if (value <= 0) return "0%";
  if (value < 1) return under;
  return `${Math.round(value)}%`;
}

/** 소수 한 자리 숫자(평균 숙박 등) — null 이면 「–」. */
export function fixedText(value: number | null, digits = 1): string {
  return value === null ? EMPTY_MARK : value.toFixed(digits);
}

/** 막대 높이 · 너비(0~max 를 length 로) — null 이면 0 (막대 없음). */
export function barSize(value: number | null, max: number, length: number, min = 0): number {
  if (value === null || value <= 0 || max <= 0) return 0;
  return Math.max(min, (value / max) * length);
}

/** 화면 · 서버가 함께 쓰는 고르기 값(클라이언트에서 서버 파일을 부르지 않게 여기 둔다). */
export const COUNTRY_BASES: readonly CountryBasis[] = ["checkin", "booking"];
/** 기간 고르기는 가동률 · 매출과 같은 다섯 가지(기수 · 연 · 월 · 주 · 직접) — 같은 계산(`normalizeRange`)을 쓴다. */
export const COUNTRY_MODES = REVENUE_MODES;

/** 오늘이 속한 달 앞 12달 — 지난달 말일까지, 시작은 12달 전 1일(회사 시간대의 오늘 기준). 화면 기본 기간 「최근 12개월」. */
export function lastTwelveFullMonths(today: string): RevenueRange {
  const thisMonth = today.slice(0, 7);
  return { from: `${shiftMonthKey(thisMonth, -12)}-01`, to: lastDayOfMonth(shiftMonthKey(thisMonth, -1)) };
}

/**
 * 앞 · 뒤 기간으로 옮기기. 「최근 12개월」처럼 온전한 달로 된 직접 기간은 그 달 수만큼 옮기고(날 수로 옮기면 달 경계가 어긋난다),
 * 나머지는 가동률 · 매출과 같은 공용 `shiftRange` 그대로. `today` 는 화면 쪽 약속(부르는 모양)이며 지금 계산에는 쓰지 않는다.
 */
export function shiftCountriesRange(mode: RevenueMode, range: RevenueRange, direction: -1 | 1, today: string): RevenueRange {
  void today;
  const first = range.from.slice(0, 7);
  const last = range.to.slice(0, 7);
  const wholeMonths = mode === "custom" && first <= last && range.from === `${first}-01` && range.to === lastDayOfMonth(last);
  if (!wholeMonths) return shiftRange(mode, range, direction);
  const index = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7));
  const step = (index(last) - index(first) + 1) * direction;
  return { from: `${shiftMonthKey(first, step)}-01`, to: lastDayOfMonth(shiftMonthKey(last, step)) };
}
