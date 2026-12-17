import { describe, expect, it } from "vitest";
import { aggregateCountries, lastTwelveMonths, type CountryBasis, type CountryReservation } from "@/lib/ops-countries";
import { buildCountriesBase, parseChannel, selectCountries } from "@/lib/ops-countries-view";
import { addDays, lastDayOfMonth, previousYearRange } from "@/lib/ops-revenue";
import { SALES_CHANNELS, type SalesSummaryRoom } from "@/lib/ops-sales-summary";

/** 씨앗이 고정된 난수 — 실패하면 같은 자료로 다시 돌릴 수 있다. */
function random(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

const BUILDINGS = ["A", "B", "C", "제외", "목록에 없는 방만"];
const rooms: SalesSummaryRoom[] = BUILDINGS.slice(0, 4).flatMap((name) =>
  ["1", "2"].map((label) => ({ inCatalog: true, key: `${name}-${label}`, label, propertyName: name })),
);
const range = { from: "2026-03-10", to: "2026-04-20" };
const previousRange = previousYearRange(range);
const monthKeys = lastTwelveMonths("2026-04");

function makeReservations(seed: number, size: number): CountryReservation[] {
  const next = random(seed);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
  return Array.from({ length: size }, (_, index) => {
    const checkIn = addDays("2025-02-20", Math.floor(next() * 460));
    const propertyName = pick(BUILDINGS);
    const country = pick(["KR", "US", "CA", "FR", null, null]);
    return {
      bookingDate: next() < 0.1 ? null : addDays(checkIn, -Math.floor(next() * 90)),
      checkIn,
      checkOut: addDays(checkIn, Math.floor(next() * 12)),
      country,
      id: `r${String(index).padStart(5, "0")}`,
      language: pick(["en", "ko", null]),
      propertyName,
      raw: { channel: pick(["airbnb", "booking", "direct", "expedia"]), status: pick(["confirmed", "confirmed", "confirmed", "new", "inquiry", "black"]) },
      roomKey: `${propertyName}-${pick(["1", "2", "없음"])}`,
      source: country ? pick(["passport", "channel", "phone", "language"] as const) : null,
      status: next() < 0.1 ? "cancelled" : "confirmed",
    };
  });
}

function make(basis: CountryBasis, reservations: CountryReservation[]) {
  const { hasAny, ...rest } = buildCountriesBase({
    basis,
    buildings: BUILDINGS,
    endExclusive: addDays(range.to, 1),
    excludedBuildings: ["제외"],
    mode: "month",
    monthKeys,
    monthsEnd: "2026-04",
    previousEndExclusive: addDays(previousRange.to, 1),
    previousRange,
    range,
    reservations,
    rooms,
    today: "2026-12-17",
  });
  return { base: { ...rest, companyHasReservations: hasAny }, hasAny };
}

describe("selectCountries — 필터를 넣고 직접 센 값과 같다", () => {
  for (const basis of ["checkin", "booking"] as const) {
    it(`건물 · 채널 모든 조합(${basis})`, () => {
      // 방 8개에 예약 1,500건 — 같은 방 · 같은 날이 채널을 넘어 많이 겹친다.
      const reservations = makeReservations(basis === "checkin" ? 7 : 11, 3000);
      const { base } = make(basis, reservations);
      for (const building of [null, ...BUILDINGS]) {
        for (const channel of [null, ...SALES_CHANNELS]) {
          const common = { basis, building, channel, excluded: new Set(["제외"]), reservations, rooms };
          const current = { ...common, endExclusive: addDays(range.to, 1), start: range.from };
          const got = selectCountries(base, { building, channel });
          expect(got.current).toEqual(aggregateCountries(current));
          expect(got.previous).toEqual(aggregateCountries({ ...common, endExclusive: addDays(previousRange.to, 1), start: previousRange.from }));
          expect(got.overall).toEqual(building ? aggregateCountries({ ...current, building: null }) : null);
          expect(got.months).toEqual(
            monthKeys.map((month) => {
              const agg = aggregateCountries({ ...common, endExclusive: addDays(lastDayOfMonth(month), 1), start: `${month}-01`, withNights: false });
              return { groups: Object.fromEntries(Object.entries(agg.groups).map(([key, cell]) => [key, cell.count])), month, total: agg.count };
            }),
          );
          if (!building) expect(got.current.count).toBeGreaterThan(5);
        }
      }
    });
  }

  it("겹친 예약은 전체 채널에서 1박, 채널별로는 각각 1박이다", () => {
    const common = { bookingDate: "2026-03-01", checkIn: "2026-03-11", checkOut: "2026-03-12", country: "KR", language: null, propertyName: "A", roomKey: "A-1", source: "channel" as const, status: "confirmed" };
    const { base } = make("checkin", [
      { ...common, id: "1", raw: { channel: "airbnb", status: "confirmed" } },
      { ...common, id: "2", raw: { channel: "booking", status: "confirmed" } },
    ]);
    expect(selectCountries(base, { building: null, channel: null }).current.nights).toBe(1);
    expect(selectCountries(base, { building: null, channel: "airbnb" }).current.nights).toBe(1);
    expect(selectCountries(base, { building: null, channel: "booking" }).current.nights).toBe(1);
  });

  it("목록에 없는 건물 이름은 전체로 본다 · 예약이 없는 회사도 된다", () => {
    const { base, hasAny } = make("checkin", []);
    const got = selectCountries(base, { building: "다른 회사 건물", channel: null });
    expect(hasAny).toBe(false);
    expect(got.building).toBeNull();
    expect(got.current.count).toBe(0);
    expect(got.months).toHaveLength(12);
    expect(got.compare).toEqual({ allowed: false, reason: "no_previous" });
  });

  it("브라우저로 가는 묶음에 예약 id · 방 · 예약별 날짜가 없다", () => {
    const { base } = make("checkin", makeReservations(3, 200));
    const text = JSON.stringify(base);
    expect(text).not.toMatch(/r0\d{4}|A-1|roomKey|checkIn"|raw/);
  });
});

it("모르는 채널 값은 전체", () => {
  expect(parseChannel("airbnb")).toBe("airbnb");
  expect(parseChannel("__proto__")).toBeNull();
  expect(parseChannel(["airbnb"])).toBeNull();
});
