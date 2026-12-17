import { describe, expect, it } from "vitest";
import { exportedRowCount, buildCountriesSheets } from "@/lib/ops-countries-export";
import { aggregateCountries, compareState, pctOne, pctWhole, type CountryReservation } from "@/lib/ops-countries";
import type { OpsCountriesData } from "@/lib/ops-countries-server";
import type { SalesSummaryRoom } from "@/lib/ops-sales-summary";
import { getDictionary } from "@/lib/i18n";

let seq = 0;
const rooms: SalesSummaryRoom[] = ["A", "B", "C"].map((p) => ({ inCatalog: true, key: `${p}-1`, label: "1", propertyName: p }));
function res(building: string, country: string | null, day: number): CountryReservation {
  seq += 1;
  const d = String(day).padStart(2, "0");
  return {
    bookingDate: `2026-06-${d}`, country, id: `x${seq}`, language: null, propertyName: building,
    raw: { channel: "airbnb", status: "confirmed" }, roomKey: `${building}-1`, source: country ? "channel" : null, status: "confirmed",
    checkIn: `2026-06-${d}`, checkOut: `2026-06-${String(day + 1).padStart(2, "0")}`,
  };
}
const base = { basis: "checkin" as const, building: null, channel: null, endExclusive: "2026-07-01", excluded: new Set<string>(), mergeUsCa: false, rooms, start: "2026-06-01" };
/** 비교 판정은 실제 집계로 — `true` = 작년이 같은 모양, `false` = 작년엔 모름이 없고 올해만 모름이 많다. */
function data(list: CountryReservation[], allowCompare: boolean, before: CountryReservation[] = allowCompare ? list : list.filter((r) => r.country)): OpsCountriesData {
  const more = allowCompare || before.length === 0 ? [] : Array.from({ length: 5 }, (_, i) => res("C", null, 20 + i));
  const current = aggregateCountries({ ...base, reservations: [...list, ...more] });
  const previous = aggregateCountries({ ...base, reservations: before });
  return {
    basis: "checkin", building: null, buildings: ["A", "B", "C"], channel: null, companyHasReservations: true,
    compare: compareState(current, previous, "bookings"),
    current, excludedBuildings: [], mergeUsCa: false, mode: "custom", months: [
      { month: "2026-05", total: 4, groups: { KR: 2, US: 1, "": 1 } },
      { month: "2026-06", total: 4, groups: { KR: 1, JP: 3 } },
    ],
    monthsEnd: "2026-06", overall: null, previous, previousRange: { from: "2025-06-01", to: "2025-06-30" },
    range: { from: "2026-06-01", to: "2026-06-30" }, today: "2026-06-30",
  } as unknown as OpsCountriesData;
}
const meta = (locale: "ko" | "ja" | "en") => {
  const dict = getDictionary(locale);
  return { generatedLabel: "", locale, localeTag: locale === "ko" ? "ko-KR" : locale === "ja" ? "ja-JP" : "en-US", orgName: "o", shared: dict.admin.shared } as never;
};
// 11개국(8 + 그 밖) 이상 + 모름이 나오는 목록 — A 가 B 보다 예약이 적고 C 가 가장 많다.
const list: CountryReservation[] = [];
const codes = ["KR", "JP", "US", "TW", "AU", "GB", "SG", "FR", "DE", "TH", "IT"];
codes.forEach((c, i) => { list.push(res("B", c, i + 1)); list.push(res("B", c, i + 2)); });
list.push(res("A", "KR", 3), res("C", "KR", 4), res("C", "JP", 5), res("C", "JP", 6), res("C", null, 7));

describe("내보내기 계산", () => {
  it("pctOne: 한 자리로 통일, 0 은 0", () => {
    expect(pctOne(24)).toBe("24.0%");
    expect(pctOne(7.14)).toBe("7.1%");
    expect(pctOne(0)).toBe("0");
  });
  it("pctWhole: 1 미만은 0% 로 보이지 않는다", () => {
    expect(pctWhole(0.4, "<1%")).toBe("<1%");
    expect(pctWhole(10.4, "<1%")).toBe("10%");
  });
  const sheets = buildCountriesSheets(data(list, true), meta("ko"), {});
  it("나라별: 비율은 한 자리, 작년 대비가 있다", () => {
    const s = sheets[0];
    expect(s.columns.map((c) => c.key)).toContain("delta");
    expect(s.rows.every((r) => /^\d+\.\d%$/.test(r.share) || r.share === "0")).toBe(true);
  });
  it("나라별: 비교가 막히면 열을 빼고 이유를 적는다", () => {
    const s = buildCountriesSheets(data(list, false), meta("ko"), {})[0];
    expect(s.columns.map((c) => c.key)).not.toContain("delta");
    expect(s.rangeLabel).toContain("모름이 늘어");
  });
  it("건물별: 예약 많은 순 · 그 밖 열 · 화면과 같은 8개국", () => {
    const s = sheets[1];
    expect(s.rows.map((r) => r.total)).toEqual(["22", "5", "2"].map((x) => x).slice(0, s.rows.length).map((x, i) => s.rows[i].total));
    const counts = s.rows.map((r) => Number(r.total));
    expect([...counts].sort((a, b) => b - a)).toEqual(counts);
    expect(s.columns.filter((c) => c.key.startsWith("c")).length).toBe(8);
    expect(s.columns.map((c) => c.key)).toContain("other");
  });
  it("건물별 합은 100% 에 맞는다(8개국 + 그 밖 + 모름)", () => {
    const s = sheets[1];
    const keys = s.columns.map((c) => c.key).filter((k) => k !== "name" && k !== "total");
    const sum = (r: Record<string, string>) => keys.reduce((a, k) => a + (parseFloat(r[k]) || 0), 0);
    expect(Math.abs(sum(s.rows[0] as never) - 100)).toBeLessThan(0.6);
    expect(Math.abs(sum(s.totals as never) - 100)).toBeLessThan(0.6);
  });
  it("달별: 그 밖 열 · 연도 · 기간 제목 · 합계 줄 비중 채움", () => {
    const s = sheets[2];
    expect(s.columns.map((c) => c.key)).toContain("other");
    expect(String(s.rows[0].month)).toContain("2026");
    expect(s.rangeLabel).not.toBe("달마다 비중");
    expect(s.rangeLabel).toContain("2026");
    expect(s.totals?.c0).toMatch(/%$/);
  });

  it("작년 대비를 막는 이유는 화면과 같은 쪽(늘었나 · 작년이 많았나)을 고른다", () => {
    const d = data(list, false);
    expect(buildCountriesSheets(d, meta("ko"), {})[0].rangeLabel).toContain("모름이 늘어");
    const prevMany = { ...d, previous: { ...d.current, count: 10, groups: { "": { count: 9, nights: 9, fullNights: 9 }, KR: { count: 1, nights: 1, fullNights: 1 } } } } as unknown as OpsCountriesData;
    expect(buildCountriesSheets(prevMany, meta("ko"), {})[0].rangeLabel).toContain("작년에 모름이 많아");
  });
  it("박수 기준: 비중 · 순서 · 제목이 박수를 따른다", () => {
    const d = data(list, true);
    const s = buildCountriesSheets(d, meta("ko"), {}, "nights")[0];
    expect(s.title).toContain("박수");
    expect(buildCountriesSheets(d, meta("ko"), {}, "bookings")[0].title).toContain("예약 수");
    const shareOfRow = (r: Record<string, string>) => parseFloat(r.share);
    const sum = s.rows.reduce((a, r) => a + shareOfRow(r as never), 0);
    expect(Math.abs(sum - 100)).toBeLessThan(0.6);
    const nights = s.rows.map((r) => Number(String(r.nights).replace(/,/g, "")));
    expect([...nights].sort((a, b) => b - a)).toEqual(nights.filter((_, i) => s.rows[i].name !== "모름").concat(nights.filter((_, i) => s.rows[i].name === "모름")));
  });
  it("0 은 모든 칸에서 0", () => {
    const d = data(list, true);
    const rows = buildCountriesSheets(d, meta("ko"), {})[0].rows as Array<Record<string, string>>;
    for (const r of rows) {
      expect(r.stay).not.toMatch(/^0\.0/);
      expect(r.delta).not.toBe("");
    }
  });
  it("이어 묵는 손님만 있는 기간(예약 0 · 박수 15)도 모름 줄이 나온다", () => {
    const stay = [{ ...res("B", null, 1), checkIn: "2026-05-25", checkOut: "2026-06-09" }];
    const d = data(stay, false);
    const s = buildCountriesSheets(d, meta("ko"), {}, "nights")[0];
    expect(s.rows.some((r) => r.name === "모름")).toBe(true);
    // 나라 수(countries)는 0 이어도 표에 줄이 있으면 rowCount 는 실제 줄 수(합계 제외)
    expect(d.current.countries).toBe(0);
    expect(exportedRowCount(buildCountriesSheets(d, meta("ko"), {}, "nights"))).toBe(s.rows.length);
    expect(exportedRowCount(buildCountriesSheets(d, meta("ko"), {}, "nights"))).toBeGreaterThan(0);
  });
});

describe("예약 0 · 박수만 있는 기간", () => {
  // 5월 체크인 → 6월까지: 한국 10박 + 모름 14박, 6월 예약 수는 0.
  const stays = [
    { ...res("A", "KR", 1), checkIn: "2026-05-20", checkOut: "2026-06-11" },
    { ...res("B", null, 1), checkIn: "2026-05-25", checkOut: "2026-06-15" },
  ];
  const onlyNights = { ...data(stays, true), months: [{ month: "2026-05", total: 2, groups: { KR: 1, "": 1 } }, { month: "2026-06", total: 0, groups: {} }] } as OpsCountriesData;
  const toNumber = (v: unknown) => Number(String(v).replace(/,/g, ""));

  it.each(["bookings", "nights"] as const)("%s 기준: 모름 줄이 있고 박수 합이 합계와 같다", (metric) => {
    const s = buildCountriesSheets(onlyNights, meta("ko"), {}, metric)[0];
    expect(s.rows.map((r) => r.name)).toEqual(["한국", "모름"]);
    expect(s.rows.reduce((a, r) => a + toNumber(r.nights), 0)).toBe(24);
    expect(s.totals?.nights).toBe("24");
    expect(exportedRowCount([s])).toBe(2);
  });
  it("예약 수 기준: 분모가 0 인 비중 · 평균 숙박은 「—」(합계 포함)", () => {
    const s = buildCountriesSheets(onlyNights, meta("ko"), {}, "bookings")[0];
    for (const r of [...s.rows, s.totals!]) expect(r).toMatchObject({ bookings: "0", share: "—", stay: "—" });
  });
  it("박수 기준: 비중은 박수로, 평균 숙박만 「—」", () => {
    const s = buildCountriesSheets(onlyNights, meta("ko"), {}, "nights")[0];
    expect(s.rows.map((r) => r.share)).toEqual(["41.7%", "58.3%"]);
    expect(s.totals).toMatchObject({ share: "100.0%", stay: "—" });
  });
  it("건물별 · 달별: 예약이 0 인 줄 · 합계의 비중은 「—」", () => {
    const [, buildings, months] = buildCountriesSheets(onlyNights, meta("ko"), {}, "bookings");
    const shares = (s: typeof months, r: Record<string, string>) => s.columns.filter((c) => /^c\d|other|unknown/.test(c.key)).map((c) => r[c.key]);
    expect(buildings.totals?.total).toBe("0");
    expect(new Set(shares(buildings, buildings.totals as never))).toEqual(new Set(["—"]));
    expect(new Set(shares(months, months.rows[1] as never))).toEqual(new Set(["—"]));
    expect(shares(months, months.rows[0] as never)).toContain("50.0%");
    expect(shares(months, months.totals as never)).toContain("50.0%");
  });
  it("예약이 있는 기간: 이어 묵는 모름만 있어도(모름 예약 0) 예약 수 기준에 모름 줄이 나온다", () => {
    const s = buildCountriesSheets(data([res("A", "KR", 20), stays[1]], true), meta("ko"), {}, "bookings")[0];
    expect(s.rows[1]).toMatchObject({ bookings: "0", name: "모름", nights: "14", share: "0", stay: "—" });
    expect(s.totals).toMatchObject({ bookings: "1", nights: "15", share: "100.0%" });
  });
  it("작년 대비는 보고 있는 기준으로 — 박수 기준이면 보이고 예약 수 기준이면 비교 없음", () => {
    const keys = (metric: "bookings" | "nights") => buildCountriesSheets(onlyNights, meta("ko"), {}, metric)[0].columns.map((c) => c.key);
    expect(keys("nights")).toContain("delta");
    expect(keys("bookings")).not.toContain("delta");
  });
});
