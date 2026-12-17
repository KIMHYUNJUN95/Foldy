import {
  UNKNOWN_KEY,
  US_CA_KEY,
  aggregateCountries,
  compareState,
  eligibleReservations,
  emptyAgg,
  groupKeyOf,
  type CompareState,
  type CountryAgg,
  type CountryBasis,
  type CountryMonth,
  type CountryReservation,
  type CountrySources,
} from "@/lib/ops-countries";
import type { RevenueMode, RevenueRange } from "@/lib/ops-revenue";
import { SALES_CHANNELS, legacyChannelKey, type SalesChannel, type SalesSummaryRoom } from "@/lib/ops-sales-summary";

/**
 * 국가별 예약 — **건물 · 채널을 화면에서 바로 바꾸기 위한 합계 묶음**(순수 모듈, 서버 · 브라우저 둘 다 쓴다).
 *
 * 도메인 계약: docs/product/59-guest-country.md §4
 *
 * 서버가 한 번 읽은 예약을 건물 × 채널 조각으로 접어 보내고(`buildCountriesBase`), 화면은 고른 조각만 더한다
 * (`selectCountries`). 결과는 `aggregateCountries` 를 필터와 함께 직접 부른 것과 **같은 값**이다(시험으로 고정).
 * - 예약 수는 건물 · 채널 어느 쪽으로도 더해진다. 박수는 건물끼리만 더해진다 — 같은 방 · 같은 날에 채널이 다른 예약이 겹치면
 *   「전체」에서는 1박, 채널별로는 각각 1박이라서, 「전체 채널」 조각을 따로 만든다.
 * - 브라우저로 가는 것은 **합계뿐**이다 — 예약 id · 손님 이름 · 전화번호 · 원본은 없다.
 */

export type CountriesFilters = {
  mode: RevenueMode;
  range: RevenueRange;
  basis: CountryBasis;
  channel: SalesChannel | null;
  /** 고른 건물(정규 이름). null = 전체(회사 설정의 제외 건물은 뺀다). */
  building: string | null;
};

export type CountriesPick = Pick<CountriesFilters, "building" | "channel">;

/** 건물 · 채널과 상관없는 값 — 기간과 기준이 같으면 그대로다. */
type CountriesFrame = {
  today: string;
  mode: RevenueMode;
  range: RevenueRange;
  previousRange: RevenueRange;
  basis: CountryBasis;
  /** 고를 수 있는 건물(탭 순서). */
  buildings: string[];
  /** 합계에서 빼는 건물(회사 설정). */
  excludedBuildings: string[];
  /** 12달의 마지막 달. */
  monthsEnd: string;
};

export type OpsCountriesData = CountriesFrame & {
  channel: SalesChannel | null;
  building: string | null;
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
  months: CountryMonth[];
};

type SourceTuple = [confirmed: number, phone: number, estimated: number, unknown: number];
/** 건물 하나 × 채널 하나의 합계. 보내는 양을 줄이려고 칸은 숫자 묶음으로 둔다. */
type Piece = {
  /** [예약 수, 박수, 전체 숙박일] */
  t: [number, number, number];
  g: Record<string, [number, number, number]>;
  s: SourceTuple;
  sn: SourceTuple;
  /** 모름 언어 → [예약 수, 박수] */
  l: Record<string, [number, number]>;
};
/** 건물 → 조각. 예약도 박수도 없는 건물은 없다. */
type Pieces = Record<string, Piece>;
/** 건물 → 나라 칸 → [달 순번, 예약 수, 달 순번, 예약 수, …] */
type MonthPieces = Record<string, Record<string, number[]>>;

const ALL_CHANNELS = "all";
type Slice = SalesChannel | typeof ALL_CHANNELS;
const SLICES: readonly Slice[] = [ALL_CHANNELS, ...SALES_CHANNELS];

export type CountriesBase = CountriesFrame & {
  /** 이 회사에 예약이 하나라도 있나. */
  companyHasReservations: boolean;
  monthKeys: string[];
  slices: Record<Slice, { current: Pieces; previous: Pieces; months: MonthPieces }>;
};

const sourceTuple = (s: CountrySources): SourceTuple => [s.confirmed, s.phone, s.estimated, s.unknown];

function toPiece(agg: CountryAgg): Piece {
  return {
    g: Object.fromEntries(Object.entries(agg.groups).map(([key, c]) => [key, [c.count, c.nights, c.fullNights]])),
    l: Object.fromEntries(Object.entries(agg.unknownLanguages).map(([key, c]) => [key, [c.count, c.nights]])),
    s: sourceTuple(agg.sources),
    sn: sourceTuple(agg.sourceNights),
    t: [agg.count, agg.nights, agg.fullNights],
  };
}

function groupBy<T>(rows: readonly T[], keyOf: (row: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const list = out.get(key);
    if (list) list.push(row);
    else out.set(key, [row]);
  }
  return out;
}

export function buildCountriesBase(
  input: CountriesFrame & {
    monthKeys: string[];
    reservations: readonly CountryReservation[];
    rooms: readonly SalesSummaryRoom[];
    /** 기간 끝 다음 날(제외) — 이번 · 작년. */
    endExclusive: string;
    previousEndExclusive: string;
  },
): Omit<CountriesBase, "companyHasReservations"> & { hasAny: boolean } {
  const { reservations, rooms, endExclusive, previousEndExclusive, ...frame } = input;
  const none: ReadonlySet<string> = new Set();
  const list = eligibleReservations({ building: null, channel: null, excluded: none, reservations });
  const byChannel = groupBy(list, (r) => legacyChannelKey(r.raw));
  const roomsOf = groupBy(rooms, (room) => room.propertyName);
  const monthIndex = new Map(frame.monthKeys.map((month, index) => [month, index]));
  let hasAny = false;

  const slice = (rows: readonly CountryReservation[]) => {
    const current: Pieces = {};
    const previous: Pieces = {};
    const months: MonthPieces = {};
    for (const [name, own] of groupBy(rows, (r) => r.propertyName)) {
      const common = { basis: frame.basis, building: null, channel: null, excluded: none, reservations: own, rooms: roomsOf.get(name) ?? [] };
      const now = aggregateCountries({ ...common, endExclusive, start: frame.range.from });
      const before = aggregateCountries({ ...common, endExclusive: previousEndExclusive, start: frame.previousRange.from });
      if (now.count > 0 || now.nights > 0) {
        current[name] = toPiece(now);
        hasAny = true;
      }
      if (before.count > 0 || before.nights > 0) previous[name] = toPiece(before);

      const counts = new Map<string, Map<number, number>>();
      for (const r of own) {
        const index = monthIndex.get((frame.basis === "checkin" ? r.checkIn : (r.bookingDate ?? "")).slice(0, 7));
        if (index === undefined) continue;
        const key = groupKeyOf(r.country);
        const row = counts.get(key) ?? new Map<number, number>();
        row.set(index, (row.get(index) ?? 0) + 1);
        counts.set(key, row);
      }
      if (counts.size > 0) months[name] = Object.fromEntries([...counts].map(([key, row]) => [key, [...row].flat()]));
    }
    return { current, months, previous };
  };

  const slices = Object.fromEntries(
    SLICES.map((key) => [key, slice(key === ALL_CHANNELS ? list : (byChannel.get(key) ?? []))]),
  ) as CountriesBase["slices"];
  return { ...frame, hasAny, slices };
}

function addSources(to: CountrySources, from: SourceTuple) {
  to.confirmed += from[0];
  to.phone += from[1];
  to.estimated += from[2];
  to.unknown += from[3];
}

function mergePieces(pieces: Pieces, names: readonly string[]): CountryAgg {
  const agg = emptyAgg();
  for (const name of names) {
    const piece = pieces[name];
    if (!piece) continue;
    const groups: Record<string, number> = {};
    for (const [key, [count, nights, fullNights]] of Object.entries(piece.g)) {
      const cell = (agg.groups[key] ??= { count: 0, fullNights: 0, nights: 0 });
      cell.count += count;
      cell.nights += nights;
      cell.fullNights += fullNights;
      if (count > 0) groups[key] = count;
    }
    for (const [language, [count, nights]] of Object.entries(piece.l)) {
      const cell = (agg.unknownLanguages[language] ??= { count: 0, nights: 0 });
      cell.count += count;
      cell.nights += nights;
    }
    addSources(agg.sources, piece.s);
    addSources(agg.sourceNights, piece.sn);
    const [count, nights, fullNights] = piece.t;
    agg.count += count;
    agg.nights += nights;
    agg.fullNights += fullNights;
    agg.byBuilding[name] = { count, fullNights, groups, nights };
  }
  agg.countries = Object.entries(agg.groups).filter(([key, cell]) => key !== UNKNOWN_KEY && cell.count > 0).length;
  return agg;
}

function mergeMonths(base: CountriesBase, pieces: MonthPieces, names: readonly string[]): CountryMonth[] {
  const rows: CountryMonth[] = base.monthKeys.map((month) => ({ groups: {}, month, total: 0 }));
  for (const name of names) {
    for (const [key, pairs] of Object.entries(pieces[name] ?? {})) {
      for (let i = 0; i < pairs.length; i += 2) {
        const row = rows[pairs[i]];
        row.groups[key] = (row.groups[key] ?? 0) + pairs[i + 1];
        row.total += pairs[i + 1];
      }
    }
  }
  return rows;
}

/** 고른 건물 · 채널의 화면 값. 목록에 없는 건물 이름은 전체로 본다(주소에 아무 값이나 올 수 있다). */
export function selectCountries(base: CountriesBase, pick: CountriesPick): OpsCountriesData {
  const { companyHasReservations, slices, ...frame } = base;
  const building = pick.building && base.buildings.includes(pick.building) ? pick.building : null;
  const slice = slices[pick.channel ?? ALL_CHANNELS];
  const excluded = new Set(base.excludedBuildings);
  const namesOf = (pieces: Record<string, unknown>, only: string | null) => (only ? [only] : Object.keys(pieces).filter((name) => !excluded.has(name)));

  const current = mergePieces(slice.current, namesOf(slice.current, building));
  const previous = mergePieces(slice.previous, namesOf(slice.previous, building));
  return {
    ...frame,
    building,
    channel: pick.channel,
    companyHasReservations,
    compare: compareState(current, previous, "bookings"),
    current,
    mergeUsCa: US_CA_KEY in current.groups,
    months: mergeMonths(base, slice.months, namesOf(slice.months, building)),
    overall: building ? mergePieces(slice.current, namesOf(slice.current, null)) : null,
    previous,
  };
}

/** 주소 · 본문 값 → 안전한 채널. 모르는 값은 전체(null). */
export function parseChannel(value: unknown): SalesChannel | null {
  return typeof value === "string" && (SALES_CHANNELS as readonly string[]).includes(value) ? (value as SalesChannel) : null;
}
