import { describe, expect, it } from "vitest";
import {
  aggregateCountries,
  buildHeatmap,
  compareState,
  groupKeyOf,
  heatLevel,
  emptyKind,
  lastTwelveMonths,
  monthNoteModel,
  rankCountries,
  shareDelta,
  shiftCountriesRange,
  sortedUnknownLanguages,
  UNKNOWN_KEY,
  unknownShare,
  US_CA_KEY,
  type CountryReservation,
} from "@/lib/ops-countries";
import { shiftRange } from "@/lib/ops-revenue";
import { buildOpsSalesSummary, type SalesSummaryRoom } from "@/lib/ops-sales-summary";

let seq = 0;
function res(over: Partial<CountryReservation> & { checkIn: string; checkOut: string }): CountryReservation {
  seq += 1;
  return {
    bookingDate: over.checkIn,
    country: null,
    id: `r${String(seq).padStart(4, "0")}`,
    language: null,
    propertyName: "A",
    raw: { channel: "airbnb", status: "confirmed" },
    roomKey: "A-101",
    source: null,
    status: "confirmed",
    ...over,
  };
}

const rooms: SalesSummaryRoom[] = [
  { inCatalog: true, key: "A-101", label: "101", propertyName: "A" },
  { inCatalog: true, key: "A-102", label: "102", propertyName: "A" },
  { inCatalog: true, key: "B-201", label: "201", propertyName: "B" },
];

const base = { basis: "checkin" as const, building: null, channel: null, excluded: new Set<string>(), rooms };
const june = { endExclusive: "2026-07-01", start: "2026-06-01" };

describe("aggregateCountries — 센 예약", () => {
  it("문의 · 취소 · 차단은 세지 않는다", () => {
    const list = [
      res({ checkIn: "2026-06-02", checkOut: "2026-06-04", country: "KR", source: "channel" }),
      res({ checkIn: "2026-06-05", checkOut: "2026-06-06", country: "KR", source: "channel", status: "cancelled" }),
      res({ checkIn: "2026-06-07", checkOut: "2026-06-08", country: "KR", raw: { channel: "airbnb", status: "inquiry" } }),
      res({ checkIn: "2026-06-09", checkOut: "2026-06-10", country: "KR", raw: { channel: "airbnb", status: "black" } }),
    ];
    const agg = aggregateCountries({ ...base, ...june, reservations: list });
    expect(agg.count).toBe(1);
    expect(agg.groups.KR.count).toBe(1);
  });

  it("나라 + 모름 = 100%, 나라 가짓수는 모름 제외", () => {
    const list = [
      res({ checkIn: "2026-06-02", checkOut: "2026-06-03", country: "KR", source: "channel", roomKey: "A-101" }),
      res({ checkIn: "2026-06-02", checkOut: "2026-06-03", country: "TW", source: "phone", roomKey: "A-102" }),
      res({ checkIn: "2026-06-05", checkOut: "2026-06-06", country: null, language: "en" }),
      res({ checkIn: "2026-06-06", checkOut: "2026-06-07", country: null, language: null }),
    ];
    const agg = aggregateCountries({ ...base, ...june, reservations: list });
    const total = Object.values(agg.groups).reduce((s, c) => s + c.count, 0);
    expect(total).toBe(agg.count);
    expect(agg.countries).toBe(2);
    expect(agg.sources).toEqual({ confirmed: 1, estimated: 0, phone: 1, unknown: 2 });
    expect(sortedUnknownLanguages(agg)).toEqual([
      { count: 1, language: "en", nights: 1 },
      { count: 1, language: "", nights: 1 },
    ]);
  });

  it.each(["checkin", "booking"] as const)("%s 기준: 언어별 박수 합 = 모름 박수(겹침 · 이어 묵는 손님 포함)", (basis) => {
    const list = [
      res({ bookingDate: "2026-06-01", checkIn: "2026-05-28", checkOut: "2026-06-05", language: "en" }),
      res({ checkIn: "2026-06-03", checkOut: "2026-06-08", language: "fr" }), // 6/3 · 6/4 는 위 예약과 겹침
      res({ checkIn: "2026-06-10", checkOut: "2026-06-12", roomKey: "A-102" }),
      res({ checkIn: "2026-06-10", checkOut: "2026-06-12", country: "KR", language: "ko", roomKey: "B-201", propertyName: "B" }),
    ];
    const agg = aggregateCountries({ ...base, ...june, basis, reservations: list });
    const languages = sortedUnknownLanguages(agg);
    expect(languages.reduce((s, l) => s + l.nights, 0)).toBe(agg.groups[UNKNOWN_KEY].nights);
    expect(languages.reduce((s, l) => s + l.count, 0)).toBe(agg.groups[UNKNOWN_KEY].count);
    expect(languages.find((l) => l.language === "en")).toEqual(basis === "checkin" ? { count: 0, language: "en", nights: 4 } : { count: 1, language: "en", nights: 8 });
    expect(languages.at(-1)?.language).toBe("");
  });
  it("언어 순서는 고른 기준을 따른다", () => {
    const list = [
      res({ checkIn: "2026-06-01", checkOut: "2026-06-02", language: "fr" }),
      res({ checkIn: "2026-06-02", checkOut: "2026-06-03", language: "fr" }),
      res({ checkIn: "2026-06-03", checkOut: "2026-06-13", language: "en" }),
    ];
    const agg = aggregateCountries({ ...base, ...june, reservations: list });
    expect(sortedUnknownLanguages(agg).map((l) => l.language)).toEqual(["fr", "en"]);
    expect(sortedUnknownLanguages(agg, "nights").map((l) => l.language)).toEqual(["en", "fr"]);
  });

  it("달을 넘기는 숙박 — 체크인한 달에만 예약 1건, 박수는 기간 안 밤만", () => {
    const list = [res({ checkIn: "2026-05-30", checkOut: "2026-06-03", country: "KR" }), res({ checkIn: "2026-06-29", checkOut: "2026-07-02", country: "KR", roomKey: "A-102" })];
    const june_ = aggregateCountries({ ...base, ...june, reservations: list });
    expect(june_.count).toBe(1);
    expect(june_.nights).toBe(2 + 2); // 5/30 건: 6/1~6/2 두 밤(체크인이 5월이라 예약 수에는 없음), 6/29 건: 6/29 · 6/30
    expect(june_.groups.KR.nights).toBe(4);
    expect(june_.groups.KR.fullNights).toBe(3);
  });

  it("예약일 기준 — 전체 박수, 예약일이 없으면 뺀다", () => {
    const list = [
      res({ bookingDate: "2026-06-10", checkIn: "2026-08-01", checkOut: "2026-08-05", country: "US" }),
      res({ bookingDate: null, checkIn: "2026-06-12", checkOut: "2026-06-13", country: "US" }),
    ];
    const agg = aggregateCountries({ ...base, ...june, basis: "booking", reservations: list });
    expect(agg.count).toBe(1);
    expect(agg.nights).toBe(4);
  });

  it("건물 · 채널 필터, 제외 건물은 건물을 직접 고르면 보인다", () => {
    const list = [
      res({ checkIn: "2026-06-02", checkOut: "2026-06-03", country: "KR", propertyName: "A", roomKey: "A-101" }),
      res({ checkIn: "2026-06-02", checkOut: "2026-06-03", country: "KR", propertyName: "B", roomKey: "B-201", raw: { channel: "booking", status: "confirmed" } }),
    ];
    const excluded = new Set(["B"]);
    expect(aggregateCountries({ ...base, ...june, excluded, reservations: list }).count).toBe(1);
    expect(aggregateCountries({ ...base, ...june, building: "B", excluded, reservations: list }).count).toBe(1);
    expect(aggregateCountries({ ...base, ...june, channel: "booking", reservations: list }).count).toBe(1);
  });

  it("빈 회사 · 전부 모름", () => {
    const empty = aggregateCountries({ ...base, ...june, reservations: [] });
    expect(empty.count).toBe(0);
    expect(rankCountries(empty, "bookings").known).toEqual([]);
    const unknown = aggregateCountries({ ...base, ...june, reservations: [res({ checkIn: "2026-06-02", checkOut: "2026-06-03" })] });
    expect(unknown.countries).toBe(0);
    expect(unknown.groups[UNKNOWN_KEY].count).toBe(1);
  });

  it("1000건이 넘어도 같은 규칙", () => {
    const list = Array.from({ length: 1500 }, (_, i) => res({ checkIn: "2026-06-02", checkOut: "2026-06-03", country: i % 3 ? "KR" : null, roomKey: `A-${i}` }));
    const agg = aggregateCountries({ ...base, ...june, reservations: list });
    expect(agg.count).toBe(1500);
    expect(agg.groups.KR.count).toBe(1000);
  });
});

describe("가동률과 맞는다", () => {
  it("나라별 박수 + 모름 = 판매 객실박(겹침 · 목록 밖 방 포함)", () => {
    const list = [
      res({ checkIn: "2026-05-28", checkOut: "2026-06-03", country: "KR", roomKey: "A-101" }),
      res({ checkIn: "2026-06-02", checkOut: "2026-06-06", country: "US", roomKey: "A-101" }), // 겹침
      res({ checkIn: "2026-06-10", checkOut: "2026-06-12", country: null, roomKey: "A-102" }),
      res({ checkIn: "2026-06-10", checkOut: "2026-06-13", country: "TW", roomKey: "ZZ-1" }), // 목록 밖
      res({ checkIn: "2026-06-20", checkOut: "2026-07-05", country: "FR", roomKey: "B-201", propertyName: "B" }),
      res({ checkIn: "2026-06-21", checkOut: "2026-06-22", country: "FR", status: "cancelled", roomKey: "B-201", propertyName: "B" }),
    ];
    const agg = aggregateCountries({ ...base, ...june, reservations: list });
    const summary = buildOpsSalesSummary({
      blocks: [],
      endExclusive: june.endExclusive,
      reservations: list,
      rooms,
      start: june.start,
      today: "2026-06-15",
    });
    expect(agg.nights).toBe(summary.totals.occupiedNights);
    const sum = Object.values(agg.groups).reduce((s, c) => s + c.nights, 0);
    expect(sum).toBe(summary.totals.occupiedNights);
    // 겹친 밤(6/2)은 먼저 체크인한 예약의 나라로
    expect(agg.groups.KR.nights).toBe(2);
  });
});

describe("미국 · 캐나다 묶음", () => {
  it("어떻게 알았든 항상 한 칸", () => {
    expect(groupKeyOf("US")).toBe(US_CA_KEY);
    expect(groupKeyOf("CA")).toBe(US_CA_KEY);
    expect(groupKeyOf("KR")).toBe("KR");
    expect(groupKeyOf(null)).toBe(UNKNOWN_KEY);
  });
  it("여권 · 채널로만 알아도 묶고 한 나라로 센다", () => {
    const list = [
      res({ checkIn: "2026-06-02", checkOut: "2026-06-03", country: "US", source: "channel" }),
      res({ checkIn: "2026-06-03", checkOut: "2026-06-04", country: "CA", source: "passport" }),
      res({ checkIn: "2026-06-04", checkOut: "2026-06-05", country: "KR", source: "phone" }),
      res({ checkIn: "2026-06-05", checkOut: "2026-06-06" }),
    ];
    const agg = aggregateCountries({ ...base, ...june, reservations: list });
    expect(agg.groups[US_CA_KEY].count).toBe(2);
    expect(agg.groups.US).toBeUndefined();
    expect(agg.countries).toBe(2);
    expect(agg.countries).toBe(rankCountries(agg, "bookings").known.length);
  });
  it("기간 전에 체크인해 박수만 있는 나라는 나라 수에 넣지 않는다", () => {
    const agg = aggregateCountries({ ...base, ...june, reservations: [res({ checkIn: "2026-05-30", checkOut: "2026-06-03", country: "FR" })] });
    expect(agg.groups.FR).toMatchObject({ count: 0, nights: 2 });
    expect(agg.countries).toBe(0);
  });
});

describe("기간 옮기기", () => {
  const today = "2026-12-17";
  it("온전한 달로 된 직접 기간은 그 달 수만큼", () => {
    const year = { from: "2025-12-01", to: "2026-11-30" };
    expect(shiftCountriesRange("custom", year, -1, today)).toEqual({ from: "2024-12-01", to: "2025-11-30" });
    expect(shiftCountriesRange("custom", year, 1, today)).toEqual({ from: "2026-12-01", to: "2027-11-30" });
  });
  it("2월 · 윤년 말일도 그 달의 말일로", () => {
    expect(shiftCountriesRange("custom", { from: "2024-01-01", to: "2024-01-31" }, 1, today)).toEqual({ from: "2024-02-01", to: "2024-02-29" });
    expect(shiftCountriesRange("custom", { from: "2026-02-01", to: "2026-02-28" }, 1, today)).toEqual({ from: "2026-03-01", to: "2026-03-31" });
  });
  it("달 중간에 걸친 직접 기간과 다른 모드는 공용 계산 그대로", () => {
    const part = { from: "2026-06-05", to: "2026-06-14" };
    expect(shiftCountriesRange("custom", part, 1, today)).toEqual({ from: "2026-06-15", to: "2026-06-24" });
    for (const [mode, range] of [
      ["month", { from: "2026-06-01", to: "2026-06-30" }],
      ["year", { from: "2026-01-01", to: "2026-12-31" }],
      ["fiscal", { from: "2026-07-01", to: "2027-06-30" }],
      ["week", { from: "2026-06-01", to: "2026-06-07" }],
    ] as const) {
      expect(shiftCountriesRange(mode, range, -1, today)).toEqual(shiftRange(mode, range, -1));
    }
  });
});

describe("작년 비교", () => {
  const mk = (unknown: number, known: number) =>
    aggregateCountries({
      ...base,
      ...june,
      reservations: [
        ...Array.from({ length: unknown }, (_, i) => res({ checkIn: "2026-06-02", checkOut: "2026-06-03", roomKey: `A-u${i}` })),
        ...Array.from({ length: known }, (_, i) => res({ checkIn: "2026-06-02", checkOut: "2026-06-03", country: "KR", roomKey: `A-k${i}` })),
      ],
    });
  it("모름 비율이 10%p 넘게 다르면 숨긴다", () => {
    expect(compareState(mk(2, 98), mk(20, 80), "bookings")).toEqual({ allowed: false, reason: "unknown_gap" });
    expect(compareState(mk(2, 98), mk(8, 92), "bookings")).toEqual({ allowed: true });
  });
  it("작년이 비었으면 비교 없음", () => {
    expect(compareState(mk(1, 9), mk(0, 0), "bookings")).toEqual({ allowed: false, reason: "no_previous" });
    expect(compareState(mk(1, 9), null, "nights").allowed).toBe(false);
  });
  it("보고 있는 기준의 분모와 모름 비율로 판단한다", () => {
    const agg = (cells: Record<string, [number, number]>) => {
      const groups = Object.fromEntries(Object.entries(cells).map(([k, [count, nights]]) => [k, { count, fullNights: nights, nights }]));
      const sum = (i: 0 | 1) => Object.values(cells).reduce((s, c) => s + c[i], 0);
      return { ...aggregateCountries({ ...base, ...june, reservations: [] }), count: sum(0), groups, nights: sum(1) };
    };
    const even = agg({ "": [10, 10], KR: [90, 90] });
    const longUnknown = agg({ "": [10, 60], KR: [90, 40] });
    expect(unknownShare(longUnknown, "bookings")).toBe(10);
    expect(unknownShare(longUnknown, "nights")).toBe(60);
    expect(compareState(longUnknown, even, "bookings")).toEqual({ allowed: true });
    expect(compareState(longUnknown, even, "nights")).toEqual({ allowed: false, reason: "unknown_gap" });
    // 예약 0 · 박수만 있는 기간
    const onlyNights = agg({ "": [0, 1], KR: [0, 9] });
    expect(compareState(onlyNights, even, "nights")).toEqual({ allowed: true });
    expect(compareState(onlyNights, even, "bookings")).toEqual({ allowed: false, reason: "no_previous" });
    expect(compareState(even, onlyNights, "bookings")).toEqual({ allowed: false, reason: "no_previous" });
  });
  it("비중 차이(%p)", () => {
    expect(shareDelta(mk(0, 10), mk(5, 5), "KR", "bookings")).toBeCloseTo(50);
  });
});

describe("건물 분포 · 달", () => {
  it("20건 미만 건물은 색을 안 칠하고 그 밖 + 모름 + 나라 = 건물 합계", () => {
    const list = [
      ...Array.from({ length: 25 }, (_, i) => res({ checkIn: "2026-06-02", checkOut: "2026-06-03", country: i < 20 ? "KR" : null, roomKey: `A-${i}` })),
      ...Array.from({ length: 5 }, (_, i) => res({ checkIn: "2026-06-02", checkOut: "2026-06-03", country: "TW", propertyName: "B", roomKey: `B-${i}` })),
    ];
    const agg = aggregateCountries({ ...base, ...june, reservations: list });
    const heat = buildHeatmap(agg, 1, ["A", "B"]);
    const a = heat.rows.find((r) => r.building === "A")!;
    const b = heat.rows.find((r) => r.building === "B")!;
    expect(b.few).toBe(true);
    expect(a.few).toBe(false);
    expect(a.cells[0].count + a.other.count + a.unknown.count).toBe(a.count);
    expect(b.other.count).toBe(5);
  });
  it("색 단계는 고정 경계(2 · 6 · 12 · 20 · 30%) — 기간이 바뀌어도 같은 %는 같은 색", () => {
    expect([0, 1.9, 2, 5.9, 6, 11.9, 12, 19.9, 20, 29.9, 30, 100].map(heatLevel)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
  });
  it("전체 줄도 칠하고(20건 이상) 건물 줄은 20건 미만이면 색 없음", () => {
    const list = Array.from({ length: 30 }, (_, i) => res({ checkIn: "2026-06-02", checkOut: "2026-06-03", country: i < 15 ? "KR" : "TW", roomKey: `A-${i}` }));
    const heat = buildHeatmap(aggregateCountries({ ...base, ...june, reservations: list }), 2, ["A"]);
    expect(heat.total.cells[0].level).toBe(5);
    expect(heat.total.few).toBe(false);
  });
  it("12개월 키", () => {
    expect(lastTwelveMonths("2026-02")[0]).toBe("2025-03");
    expect(lastTwelveMonths("2026-02")[11]).toBe("2026-02");
  });
});

describe("달마다 비중 안내 문장 — 한 줄로", () => {
  const mk = (month: string, unknown: number, total = 100) => ({ groups: { [UNKNOWN_KEY]: unknown, US: total - unknown }, month, total });
  it("10% 넘는 달이 없으면 안내 없음", () => {
    expect(monthNoteModel([mk("2026-01", 5), mk("2026-02", 9)])).toEqual({ kind: "none" });
  });
  it("한 달이면 그 달 이름과 비중을 반올림해 낸다", () => {
    expect(monthNoteModel([mk("2026-01", 5), mk("2026-12", 16)])).toEqual({ kind: "one", month: "2026-12", percent: 16 });
  });
  it("여러 달이면 한 문장으로 합친다(달 목록은 시간 순)", () => {
    expect(monthNoteModel([mk("2026-01", 12), mk("2026-02", 30), mk("2026-03", 4), mk("2026-04", 10)])).toEqual({
      kind: "many",
      months: ["2026-01", "2026-02", "2026-04"],
    });
  });
});

describe("빈 화면 구분", () => {
  it("회사에 예약이 하나도 없으면 연결 안내", () => {
    expect(emptyKind({ companyHasReservations: false, periodCount: 0 })).toBe("noReservations");
  });
  it("예약은 있는데 이 기간 · 조건에 없으면 따로", () => {
    expect(emptyKind({ companyHasReservations: true, periodCount: 0 })).toBe("noMatch");
  });
  it("기간에 예약이 있으면 빈 화면이 아니다", () => {
    expect(emptyKind({ companyHasReservations: true, periodCount: 3 })).toBeNull();
    expect(emptyKind({ companyHasReservations: false, periodCount: 3 })).toBeNull();
  });
  it("예약 0 · 박수만 있는 기간도 빈 화면이 아니다", () => {
    expect(emptyKind({ companyHasReservations: true, periodCount: 0, periodNights: 15 })).toBeNull();
    expect(emptyKind({ companyHasReservations: true, periodCount: 0, periodNights: 0 })).toBe("noMatch");
  });
});
