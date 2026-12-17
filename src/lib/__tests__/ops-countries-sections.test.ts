import { describe, expect, it } from "vitest";
import { buildingTopRows, compareNums, kpiItems, languageRows, periodState, rankModel, type Ctx } from "@/components/ops/countries-sections";
import { aggregateCountries, type CountryReservation } from "@/lib/ops-countries";
import type { OpsCountriesData } from "@/lib/ops-countries-server";
import type { SalesSummaryRoom } from "@/lib/ops-sales-summary";
import { getDictionary } from "@/lib/i18n";

let seq = 0;
const rooms: SalesSummaryRoom[] = [
  { inCatalog: true, key: "A-1", label: "1", propertyName: "A" },
  { inCatalog: true, key: "A-2", label: "2", propertyName: "A" },
];
function res(country: string | null, checkIn: string, checkOut: string, roomKey = "A-1"): CountryReservation {
  seq += 1;
  return {
    bookingDate: checkIn, checkIn, checkOut, country, id: `s${seq}`, language: null, propertyName: "A",
    raw: { channel: "airbnb", status: "confirmed" }, roomKey, source: country ? "channel" : null, status: "confirmed",
  };
}
const base = { basis: "checkin" as const, building: null, channel: null, excluded: new Set<string>(), mergeUsCa: false, rooms };
const cur = (list: CountryReservation[]) => aggregateCountries({ ...base, endExclusive: "2026-07-01", reservations: list, start: "2026-06-01" });
const prev = (list: CountryReservation[]) => aggregateCountries({ ...base, endExclusive: "2025-07-01", reservations: list, start: "2025-06-01" });
function data(now: CountryReservation[], before: CountryReservation[], allowed = true): OpsCountriesData {
  return {
    compare: allowed ? { allowed: true } : { allowed: false, reason: "unknown_gap" },
    companyHasReservations: true, current: cur(now), previous: prev(before), mergeUsCa: false,
  } as unknown as OpsCountriesData;
}

describe("이어 묵는 손님(예약 0 · 박수 있음)", () => {
  // 5월 말 체크인 → 6월 8일 체크아웃 : 6월 창 안의 박수만 있고 예약 수는 0
  const stay = [res(null, "2026-05-25", "2026-06-09")];
  it("예약도 박수도 0 일 때만 빈 화면", () => {
    expect(periodState(data(stay, []))).not.toBe("empty");
    expect(periodState(data([], []))).toBe("empty");
  });
  it("박수 기준이면 모름 줄이 나오고 비중 합이 100%", () => {
    const d = data(stay, []);
    const m = rankModel(d, "nights", 8);
    expect(m.unknown).not.toBeNull();
    expect(m.unknown!.share).toBeCloseTo(100, 5);
  });
  it("예약 수 기준으로 열어도 모름 줄은 남고 비중은 「–」(0.0% 아님)", () => {
    const m = rankModel(data(stay, []), "bookings", 8);
    expect(m.unknown).not.toBeNull();
    expect(m.unknown!.share).toBeNull();
  });
});

describe("예약 0 · 박수만 있는 기간을 예약 수 기준으로 볼 때", () => {
  const stay = [res("KR", "2026-05-25", "2026-06-09"), res(null, "2026-05-26", "2026-06-05", "A-2")];
  const copyOf = (l: "ko" | "ja" | "en") => getDictionary(l).opsCountries;
  const ctx = (l: "ko" | "ja" | "en" = "ko"): Ctx => ({ bName: (n) => n, copy: copyOf(l), tag: l });
  it("모든 나라 비중이 0.0% 가 아니라 「–」", () => {
    const m = rankModel(data(stay, []), "bookings", 8);
    expect(m.top.length).toBeGreaterThan(0);
    for (const r of m.top) expect(r.share).toBeNull();
    // 박수로 바꾸면 정상
    const n = rankModel(data(stay, []), "nights", 8);
    expect(n.top[0].share).not.toBeNull();
    expect(n.top[0].share! + n.unknown!.share!).toBeCloseTo(100, 5);
  });
  it("평균 숙박 · 아는 비율은 「–」 만(단위 없이), 박수 기준 아는 비율은 숫자", () => {
    for (const l of ["ko", "ja", "en"] as const) {
      const items = kpiItems(ctx(l), data(stay, []), "pc", "bookings");
      const stayItem = items.find((i) => i.id === "stay")!;
      const known = items.find((i) => i.id === "known")!;
      expect(stayItem).toMatchObject({ unit: "", value: "–" });
      expect(known).toMatchObject({ unit: "", value: "–" });
      const byNights = kpiItems(ctx(l), data(stay, []), "pc", "nights").find((i) => i.id === "known")!;
      expect(byNights.value).not.toBe("–");
      expect(byNights.unit).toBe("%");
    }
  });
  it("건물별은 줄이 없으면 구역 자체를 숨길 수 있도록 빈 목록", () => {
    expect(buildingTopRows(data(stay, []))).toEqual([]);
  });
});

describe("모름을 언어로 펼칠 때 기준", () => {
  const withLang = (country: string | null, lang: string | null, ci: string, co: string): CountryReservation => ({ ...res(country, ci, co), language: lang });
  // 영어 모름 1건(박수 3) + 일본어 모름 2건(박수 2) + 아는 나라 1건
  const list = [
    withLang(null, "en", "2026-06-01", "2026-06-04"),
    withLang(null, "ja", "2026-06-10", "2026-06-11"),
    withLang(null, "ja", "2026-06-12", "2026-06-13"),
    withLang("KR", null, "2026-06-20", "2026-06-22"),
  ];
  it("예약 수 기준: 언어 줄 합 = 모름 줄", () => {
    const d = data(list, []);
    const rows = languageRows(d, "bookings");
    const unk = rankModel(d, "bookings", 8).unknown!;
    expect(rows.reduce((s, r) => s + r.value, 0)).toBe(unk.value);
    expect(rows.reduce((s, r) => s + (r.share ?? 0), 0)).toBeCloseTo(unk.share!, 5);
  });
  it("박수 기준: 비중 · 값이 박수이고 합이 모름 줄과 같다", () => {
    const d = data(list, []);
    const rows = languageRows(d, "nights");
    const unk = rankModel(d, "nights", 8).unknown!;
    expect(rows[0]).toMatchObject({ language: "en", value: 3 });
    expect(rows.reduce((s, r) => s + r.value, 0)).toBe(unk.value);
    expect(rows.reduce((s, r) => s + (r.share ?? 0), 0)).toBeCloseTo(unk.share!, 5);
    // 예약 수 기준과 다른 값(일본어가 2건이지만 박수는 2)
    expect(languageRows(d, "bookings")[0].language).toBe("ja");
  });
});

describe("그 밖 작년 대비", () => {
  const codes = ["KR", "JP", "US", "TW"];
  const now = codes.flatMap((c, i) => [res(c, `2026-06-0${i + 1}`, `2026-06-0${i + 2}`), res(c, `2026-06-1${i}`, `2026-06-1${i + 1}`)]);
  // 작년에는 FR 이 있었지만 올해는 없다 — 그 밖 칸의 작년 몫에 들어가야 한다
  const before = [res("FR", "2025-06-01", "2025-06-02"), res("FR", "2025-06-03", "2025-06-04"), res("KR", "2025-06-05", "2025-06-06"), res("JP", "2025-06-07", "2025-06-08")];
  it("올해 없고 작년에만 있던 나라를 그 밖 작년 몫에 넣는다", () => {
    const d = data(now, before);
    const m = rankModel(d, "bookings", 2);
    expect(m.other).not.toBeNull();
    const nowShare = m.other!.share!;
    // 작년 그 밖 = (FR 2 + 위 둘에 안 든 나라) ÷ 4
    const topKeys = new Set(m.top.map((r) => r.key));
    const prevOther = ((d.previous.count - [...topKeys].reduce((s, k) => s + (d.previous.groups[k]?.count ?? 0), 0)) / d.previous.count) * 100;
    expect(m.other!.delta).toBeCloseTo(nowShare - prevOther, 5);
    expect(prevOther).toBeGreaterThanOrEqual(50);
  });
});

describe("모름 비율 안내 문구에 % 가 두 번 붙지 않는다", () => {
  for (const locale of ["ko", "ja", "en"] as const) {
    it(locale, () => {
      const text = compareNums(getDictionary(locale).opsCountries, 31.2, 4);
      expect(text).not.toContain("%%");
      expect(text.match(/%/g)?.length).toBe(2);
    });
  }
});
