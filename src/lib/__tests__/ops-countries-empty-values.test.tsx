import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  BuildingBody,
  BuildingTop,
  CompareAll,
  Heatmap,
  MonthBars,
  kpiItems,
  rankModel,
  detailSubText,
  type Ctx,
} from "@/components/ops/countries-sections";
import {
  EMPTY_MARK,
  aggregateCountries,
  averageStay,
  barSize,
  fixedText,
  knownBreakdown,
  monthShare,
  pctOne,
  pctText,
  pctWhole,
  shareOf,
  type CountryMetric,
  type CountryReservation,
} from "@/lib/ops-countries";
import type { OpsCountriesData } from "@/lib/ops-countries-server";
import type { SalesSummaryRoom } from "@/lib/ops-sales-summary";
import { getDictionary } from "@/lib/i18n";

let seq = 0;
const rooms: SalesSummaryRoom[] = [
  { inCatalog: true, key: "A-1", label: "1", propertyName: "A" },
  { inCatalog: true, key: "A-2", label: "2", propertyName: "A" },
  { inCatalog: true, key: "A-3", label: "3", propertyName: "A" },
];
type Src = "channel" | "phone" | "language" | null;
function res(country: string | null, checkIn: string, checkOut: string, roomKey: string, source: Src = country ? "channel" : null, language: string | null = null): CountryReservation {
  seq += 1;
  return {
    bookingDate: checkIn, checkIn, checkOut, country, id: `e${seq}`, language, propertyName: "A",
    raw: { channel: "airbnb", status: "confirmed" }, roomKey, source, status: "confirmed",
  };
}
const base = { building: null, channel: null, excluded: new Set<string>(), mergeUsCa: false, rooms };
const period = { endExclusive: "2026-07-01", start: "2026-06-01" };
const agg = (basis: "checkin" | "booking", list: CountryReservation[]) => aggregateCountries({ ...base, ...period, basis, reservations: list });
const emptyPrev = aggregateCountries({ ...base, basis: "checkin", endExclusive: "2025-07-01", reservations: [], rooms, start: "2025-06-01" });
const dataOf = (basis: "checkin" | "booking", list: CountryReservation[]): OpsCountriesData =>
  ({ buildings: ["A"], companyHasReservations: true, current: agg(basis, list), mergeUsCa: false, previous: emptyPrev }) as unknown as OpsCountriesData;
const ctx = (l: "ko" | "ja" | "en"): Ctx => ({ bName: (n) => n, copy: getDictionary(l).opsCountries, tag: l });

// 5월 말에 체크인해 6월로 이어 묵는 손님만 — 6월 창 안에 예약 수 0, 박수만 있다.
const stayOnly = [res("KR", "2026-05-25", "2026-06-09", "A-1"), res(null, "2026-05-26", "2026-06-05", "A-2")];
// 확인 · 번호 · 추정 · 모름이 섞인 6월 예약.
const mixed = [
  res("KR", "2026-06-02", "2026-06-05", "A-1", "channel"),
  res("JP", "2026-06-03", "2026-06-10", "A-2", "phone"),
  res("US", "2026-06-04", "2026-06-06", "A-3", "language"),
  res(null, "2026-06-12", "2026-06-13", "A-1", null, "en"),
  res("KR", "2026-06-15", "2026-06-25", "A-2", "channel"),
];

describe("(가) 예약 0 · 박수만 있는 자료 — 0.0 이나 단위만 붙은 값이 없다", () => {
  const bad = (text: string) => /(^|[^\d])0\.0(%|p|박|泊| nights)?/.test(text) || /–\s?(%|박|泊|건|件)/.test(text) || /%%/.test(text);

  it("공용 계산: 분모 0 은 null, 표시는 「–」 한 글자", () => {
    expect(shareOf(0, 0)).toBeNull();
    expect(averageStay({ count: 0, fullNights: 0 })).toBeNull();
    expect(barSize(null, 10, 100)).toBe(0);
    for (const text of [pctText(null), pctText(null, 1), pctWhole(null, "<1%"), fixedText(null)]) expect(text).toBe(EMPTY_MARK);
    expect(pctOne(null)).toBe("—");
  });

  it("KPI · 순위 · 건물 · 달 막대 · 건물 비교가 모든 언어 · 두 기준에서 0.0 이나 단위만 값을 내지 않는다", () => {
    const d = dataOf("checkin", stayOnly);
    expect(d.current.count).toBe(0);
    expect(d.current.nights).toBeGreaterThan(0);
    for (const l of ["ko", "ja", "en"] as const) {
      const c = ctx(l);
      for (const variant of ["pc", "mobile"] as const) {
        const items = kpiItems(c, d, variant, "bookings");
        for (const i of items) expect(bad(`${i.value}${i.unit}${i.sub}`), `${l} ${variant} ${i.id}`).toBe(false);
        // 분모 0 인 값은 단위 없이 「–」
        for (const id of ["stay", "known"]) {
          const item = items.find((i) => i.id === id);
          if (item) expect(item).toMatchObject({ unit: "", value: EMPTY_MARK });
        }
      }
      for (const metric of ["bookings", "nights"] as CountryMetric[]) {
        const m = rankModel(d, metric, 8);
        const rows = [...m.top, ...(m.other ? [m.other] : []), ...(m.unknown ? [m.unknown] : [])];
        for (const r of rows) {
          if (metric === "bookings") expect(r.share).toBeNull();
          expect(r.stay).toBeNull();
        }
      }
      const html = [
        renderToStaticMarkup(<Heatmap ctx={c} data={d} />),
        renderToStaticMarkup(<BuildingTop ctx={c} data={d} onPick={() => {}} />),
        renderToStaticMarkup(<BuildingBody ctx={c} data={d} building="A" />),
        renderToStaticMarkup(<CompareAll building="A" ctx={c} current={d.current.byBuilding.A ? { ...d.current } : d.current} overall={d.current} />),
        renderToStaticMarkup(<MonthBars countryKey="KR" ctx={c} months={[{ groups: {}, month: "2026-05", total: 0 }, { groups: { KR: 1 }, month: "2026-06", total: 4 }]} />),
      ].join("\n");
      // 태그를 지우고 글자만 본다
      const text = html.replace(/<[^>]+>/g, " ").replace(/aria-label="[^"]*"/g, "");
      expect(bad(text), `${l}: ${text.slice(0, 300)}`).toBe(false);
      expect(/aria-label="[^"]*(0\.0|%%)/.test(html)).toBe(false);
    }
  });

  it("건물 분포 표 — 예약 0 인 건물 줄은 전부 「–」, 예약이 있는 건물의 0 은 「0」", () => {
    const html = renderToStaticMarkup(<Heatmap ctx={ctx("ko")} data={dataOf("checkin", stayOnly)} />);
    expect(html).toContain(EMPTY_MARK);
    expect(html).not.toContain('<i class="z">0</i>');
    const live = renderToStaticMarkup(<Heatmap ctx={ctx("ko")} data={dataOf("checkin", mixed)} />);
    expect(live).toContain('<i class="z">0</i>');
  });

  it("달 비중: 예약 없는 달은 null → 막대 높이 0 · 숫자 「–」", () => {
    expect(monthShare({ groups: {}, month: "2026-05", total: 0 }, "KR")).toBeNull();
    const html = renderToStaticMarkup(<MonthBars countryKey="KR" ctx={ctx("ko")} months={[{ groups: {}, month: "2026-05", total: 0 }]} />);
    expect(html).toContain(">–<");
    expect(html).toContain("height:0px");
  });

  it("고른 칸의 예약이 0 이면 평균 숙박 줄은 「0.0박」이 아니라 예약 수만", () => {
    for (const l of ["ko", "ja", "en"] as const) {
      const text = detailSubText(ctx(l).copy, l, { count: 0, fullNights: 0 });
      expect(bad(text)).toBe(false);
      expect(text).not.toContain("{");
    }
    expect(detailSubText(ctx("ko").copy, "ko", { count: 2, fullNights: 7 })).toContain("3.5");
  });
});

describe("(나) 두 기준 모두에서 확인 + 번호 + 추정 = 아는 비율, 나라 줄 합 = 100%", () => {
  for (const basis of ["checkin", "booking"] as const) {
    for (const metric of ["bookings", "nights"] as CountryMetric[]) {
      it(`${basis} 집계 · ${metric} 기준`, () => {
        const d = dataOf(basis, mixed);
        const b = knownBreakdown(d.current, metric);
        expect(b.known).not.toBeNull();
        expect(b.confirmed! + b.phone! + b.estimated!).toBeCloseTo(b.known!, 9);
        const m = rankModel(d, metric, 2);
        const sum = [...m.top, ...(m.other ? [m.other] : []), ...(m.unknown ? [m.unknown] : [])].reduce((s, r) => s + (r.share ?? 0), 0);
        expect(sum).toBeCloseTo(100, 9);
        // 아는 비율 = 100 − 모름 비율, 화면 KPI 의 큰 숫자와 같은 값
        expect(b.known! + (m.unknown?.share ?? 0)).toBeCloseTo(100, 9);
        const kpi = kpiItems(ctx("en"), d, "pc", metric).find((i) => i.id === "known")!;
        expect(kpi.value).toBe(b.known!.toFixed(1));
      });
    }
  }
  it("출처별 박수 합 = 박수 합계(두 집계 기준)", () => {
    for (const basis of ["checkin", "booking"] as const) {
      const a = agg(basis, mixed);
      const s = a.sourceNights;
      expect(s.confirmed + s.phone + s.estimated + s.unknown).toBe(a.nights);
    }
  });
});

describe("(나) 아는 비율 아랫줄 글자를 기대값과 직접 비교", () => {
  // 예약 수 비율과 박수 비율이 서로 다르다: 확인 2건 · 1박씩 / 번호 1건 · 7박 / 추정 1건 · 1박.
  const skewed = [
    res("KR", "2026-06-02", "2026-06-03", "A-1", "channel"),
    res("KR", "2026-06-05", "2026-06-06", "A-1", "channel"),
    res("JP", "2026-06-10", "2026-06-17", "A-2", "phone"),
    res("US", "2026-06-20", "2026-06-21", "A-3", "language"),
  ];
  const percents = (text: string) => text.match(/\d+(?:\.\d+)?%/g);
  it("예약 수 기준: 확인 50.0 · 번호 25.0 · 추정 25.0, 아는 비율 100.0", () => {
    const kpi = kpiItems(ctx("en"), dataOf("checkin", skewed), "pc", "bookings").find((i) => i.id === "known")!;
    expect(percents(kpi.sub)).toEqual(["50.0%", "25.0%", "25.0%"]);
    expect(kpi.value).toBe("100.0");
  });
  it("박수 기준: 확인 20.0 · 번호 70.0 · 추정 10.0, 아는 비율 100.0", () => {
    const kpi = kpiItems(ctx("en"), dataOf("checkin", skewed), "pc", "nights").find((i) => i.id === "known")!;
    expect(percents(kpi.sub)).toEqual(["20.0%", "70.0%", "10.0%"]);
    expect(kpi.value).toBe("100.0");
  });
  it("모바일(정수)도 같은 기준", () => {
    const d = dataOf("checkin", skewed);
    expect(percents(kpiItems(ctx("en"), d, "mobile", "bookings").find((i) => i.id === "known")!.sub)).toEqual(["50%", "25%", "25%"]);
    expect(percents(kpiItems(ctx("en"), d, "mobile", "nights").find((i) => i.id === "known")!.sub)).toEqual(["20%", "70%", "10%"]);
  });
});

describe("(가) 고른 칸의 평균 숙박은 PC · 모바일 모두 detailSubText 를 거친다", () => {
  // 두 화면은 useRouter · 서버 액션 등 클라이언트 전용 의존이 많아 시험에서 그대로 그리기 어렵다 — 그 자리만 소스로 검사하고,
  // 실제 글자는 공용 detailSubText 를 예약 0 · 박수만 있는 칸으로 그려 확인한다.
  const root = process.cwd();
  const files = {
    console: readFileSync(`${root}/src/components/admin/ops/ops-countries-console.tsx`, "utf8"),
    mobile: readFileSync(`${root}/src/components/mobile/ops/mobile-countries.tsx`, "utf8"),
  };
  it("PC 1곳 · 모바일 2곳이 detailSubText 를 부르고 직접 나누지 않는다", () => {
    expect(files.console.match(/detailSubText\(copy, localeTag,/g)).toHaveLength(1);
    expect(files.mobile.match(/detailSubText\(copy, localeTag,/g)).toHaveLength(2);
    for (const src of Object.values(files)) {
      expect(src).not.toMatch(/averageStay\(/);
      expect(src).not.toMatch(/fullNights\s*\/|\.toFixed\(/);
      expect(src).not.toMatch(/copy\.detailSub\b/);
    }
  });
  it("예약 0 · 박수만 있는 칸은 세 언어 모두 「예약 0」만, 평균 · NaN · Infinity 없음", () => {
    const d = dataOf("checkin", stayOnly);
    const cell = d.current.byBuilding.A ?? { count: 0, fullNights: 0 };
    expect(cell.count).toBe(0);
    for (const l of ["ko", "ja", "en"] as const) {
      const text = detailSubText(ctx(l).copy, l, cell);
      expect(text).toMatch(/0/);
      expect(text).not.toMatch(/NaN|Infinity|0\.0|\d\.\d/);
      expect(text).toBe(detailSubText(ctx(l).copy, l, { count: 0, fullNights: 0 }));
    }
  });
});
