import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const readInputs = vi.fn();
vi.mock("@/lib/ops-calendar", () => ({ readOpsSalesInputs: (...a: unknown[]) => readInputs(...a) }));
const serviceClient = vi.fn((): unknown => {
  throw new Error("DB 에 닿으면 안 된다");
});
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => serviceClient() }));
vi.mock("@/lib/org-locale", () => ({ getOrgLocale: async () => ({ timezone: "Asia/Tokyo" }) }));
vi.mock("@/lib/org-building-rules", () => ({ readOrgBuildingRules: async () => ({ salesTotalExcluded: [] }) }));
const requireAdmin = vi.fn();
vi.mock("@/lib/admin-session", () => ({ requireAdminSession: () => requireAdmin() }));

import { exportOpsCountriesReport, exportOpsCountriesWorkbook } from "@/app/admin/ops/countries/actions";
import { guestCountryFromPayload } from "@/lib/guest-country";
import { getDictionary, locales } from "@/lib/i18n";
import { lastTwelveFullMonths, US_CA_KEY } from "@/lib/ops-countries";
import { countriesOrganizationId, getOpsCountriesData, parsePeriod, resolveCountriesFilters, type CountriesFilters } from "@/lib/ops-countries-server";
import type { AppSession } from "@/lib/session";

const session = (capabilities: string[]) => ({ capabilities, organization: { id: "org-1" } }) as unknown as AppSession;
const filters = { basis: "checkin", building: null, channel: null, mode: "month", range: { from: "2026-06-01", to: "2026-06-30" } } as const;

describe("손님 나라 권한", () => {
  it("ops_admin.access 가 없으면 읽기는 null — DB 에 닿지 않는다", async () => {
    expect(countriesOrganizationId(session(["ops_calendar.view"]))).toBeNull();
    expect(countriesOrganizationId(session(["ops_admin.access"]))).toBe("org-1");
    expect(await getOpsCountriesData(session([]), filters as never)).toBeNull();
    expect(readInputs).not.toHaveBeenCalled();
  });

  it("내보내기 액션도 권한 없으면 error 로 막는다", async () => {
    requireAdmin.mockResolvedValue(session(["ops_calendar.view"]));
    const input = { ...filters, range: { ...filters.range } };
    expect(await exportOpsCountriesWorkbook(input)).toEqual({ ok: false, reason: "error" });
    expect(await exportOpsCountriesReport(input)).toEqual({ ok: false, reason: "error" });
    expect(readInputs).not.toHaveBeenCalled();
  });
});

describe("opsCountries 사전", () => {
  it("ko · ja · en 키가 같고 빈 값이 없다", () => {
    const keys = (v: unknown, path = ""): string[] =>
      v && typeof v === "object" ? Object.entries(v).flatMap(([k, c]) => keys(c, `${path}.${k}`)) : [path];
    const [first, ...rest] = locales.map((l) => keys(getDictionary(l).opsCountries));
    for (const other of rest) expect(other).toEqual(first);
    for (const l of locales) {
      const flat = JSON.stringify(getDictionary(l).opsCountries);
      expect(flat).not.toContain('""');
    }
  });
});

describe("나라 판정 — 집계가 읽는 값", () => {
  it("전화번호가 비어 있어도 채널이 준 나라는 살아남는다", () => {
    expect(guestCountryFromPayload({ referer: "Booking.com", country: "TW", country2: "TW", phone: "" })).toMatchObject({ code: "TW", source: "channel" });
  });
  it("Airbnb 홍콩 번호 + 대만 지역값 → 홍콩", () => {
    expect(guestCountryFromPayload({ referer: "Airbnb", country: "TW", country2: "TW", phone: "+85251234567" })).toMatchObject({ code: "HK" });
  });
});

// ── 읽기(가짜 DB) ────────────────────────────────────────────────────
// 가짜 DB 는 창 조건(체크인 · 체크아웃 · id)을 실제로 걸러 준다 — 창을 잘못 잡으면 행이 빠진다.

type Row = {
  id: string;
  checkIn: string;
  checkOut: string;
  country?: string | null;
  createdAt?: string | null;
  bookingTime?: string | null;
  payload?: Record<string, unknown>;
  roomKey?: string;
  building?: string;
};
const PHONE = "+16045550123";

/** `late` 의 id 는 창 읽기에서 빠진다 — 두 읽기 사이에 날짜가 옮겨진 예약처럼. */
function setup(rows: Row[], late: string[] = []) {
  const selects: string[] = [];
  const raw = (r: Row): Record<string, unknown> => ({ channel: "booking", referer: "Booking.com", status: "confirmed", ...r.payload });
  readInputs.mockImplementation(async ({ window }: { window: { start: string; endExclusive: string } }) => {
    const inWindow = rows.filter((r) => r.checkIn < window.endExclusive && r.checkOut > window.start);
    return {
      blocks: [],
      properties: [...new Set(["A", ...inWindow.map((r) => r.building ?? "A")])],
      reservations: inWindow.map((r) => ({
        checkIn: r.checkIn, checkOut: r.checkOut, id: r.id, propertyName: r.building ?? "A", raw: raw(r), roomKey: r.roomKey ?? "A-101", status: "confirmed",
      })),
      rooms: [{ inCatalog: true, key: "A-101", label: "101", propertyName: "A" }],
    };
  });
  serviceClient.mockImplementation(() => ({
    from: () => {
      let list = rows;
      let windowed = false;
      const q = {
        eq: () => q,
        gt: (_c: string, v: string) => { windowed = true; list = list.filter((r) => r.checkOut > v); return q; },
        in: (_c: string, ids: string[]) => { list = list.filter((r) => ids.includes(r.id)); return q; },
        limit: () => q,
        lt: (_c: string, v: string) => { windowed = true; list = list.filter((r) => r.checkIn < v); return q; },
        order: () => q,
        range: () => q,
        select: (cols: string) => { selects.push(cols); return q; },
        then: (ok: (v: unknown) => unknown) =>
          Promise.resolve({
            data: list.filter((r) => !windowed || !late.includes(r.id)).map((r) => ({
              bookingTime: r.bookingTime ?? null,
              country: raw(r).country ?? null,
              country2: raw(r).country2 ?? null,
              created_at: r.createdAt ?? null,
              guest_country: r.country ?? null,
              guest_country_source: r.country ? "channel" : null,
              id: r.id,
              lang: raw(r).lang ?? null,
            })),
            error: null,
          }).then(ok),
      };
      return q;
    },
  }));
  return { selects };
}
const read = async (over: Partial<CountriesFilters> = {}) => (await getOpsCountriesData(session(["ops_admin.access"]), { ...filters, ...over } as CountriesFilters))!;

describe("읽기", () => {
  beforeEach(() => {
    readInputs.mockReset();
    serviceClient.mockReset();
  });

  it("모름의 언어 — Airbnb 지역값은 언어가 아니다, 전화번호는 읽지도 내보내지도 않는다", async () => {
    const airbnb = { channel: "airbnb", phone: PHONE, referer: "Airbnb" };
    const { selects } = setup([
      { checkIn: "2026-06-02", checkOut: "2026-06-03", id: "a", payload: { ...airbnb, country: "CA", country2: "CA" } },
      { checkIn: "2026-06-03", checkOut: "2026-06-04", id: "b", payload: { ...airbnb, country: "US", country2: "US", lang: "en-US" } },
      { checkIn: "2026-06-04", checkOut: "2026-06-05", id: "c", payload: { country: "fr" } },
    ]);
    const data = await read();
    expect(data.current.unknownLanguages).toEqual({ "": { count: 1, nights: 1 }, en: { count: 1, nights: 1 }, fr: { count: 1, nights: 1 } });
    expect(JSON.stringify(data)).not.toContain(PHONE);
    expect(selects.join()).not.toMatch(/phone|mobile|guest_name|email/);
  });

  it("미국 · 캐나다 칸이 current 에 있을 때만 mergeUsCa", async () => {
    setup([{ checkIn: "2026-06-02", checkOut: "2026-06-03", country: "CA", id: "a" }]);
    const data = await read();
    expect(data.mergeUsCa).toBe(true);
    expect(data.current.groups[US_CA_KEY].count).toBe(1);
    setup([{ checkIn: "2025-06-02", checkOut: "2025-06-03", country: "CA", id: "a" }]);
    expect((await read()).mergeUsCa).toBe(false);
  });

  it("bookingTime 이 날짜뿐이거나 이상하면 그 예약만 created_at, 그것도 안 되면 뺀다", async () => {
    const stay = { checkIn: "2026-06-20", checkOut: "2026-06-21", country: "KR" };
    setup([
      { ...stay, bookingTime: "2026-06-10", createdAt: "2026-06-11T00:00:00Z", id: "a" },
      { ...stay, bookingTime: "garbage", createdAt: "2026-06-12T00:00:00Z", id: "b" },
      { ...stay, bookingTime: "2026-06-10", createdAt: null, id: "c" },
      { ...stay, bookingTime: "2026-06-30T15:30:00Z", createdAt: "2026-06-12T00:00:00Z", id: "d" }, // 도쿄로는 7/1
    ]);
    expect((await read({ basis: "booking" })).current.count).toBe(2);
  });

  it("창 첫날의 0박 예약도 세고, 창 앞에서 끝난 예약은 다른 숫자를 바꾸지 않는다", async () => {
    // 창 시작 = 작년 같은 기간 첫날(2025-06-01)
    const zero: Row = { checkIn: "2025-06-01", checkOut: "2025-06-01", country: "KR", id: "z" };
    const ended: Row = { building: "OLD", checkIn: "2025-05-30", checkOut: "2025-06-01", country: "FR", createdAt: "2025-06-02T00:00:00Z", id: "e", roomKey: "OLD-1" };
    const now: Row = { checkIn: "2026-06-02", checkOut: "2026-06-04", country: "KR", createdAt: "2026-06-01T00:00:00Z", id: "n" };
    setup([zero, ended, now]);
    const data = await read();
    expect(data.previous).toMatchObject({ count: 1, nights: 0 });
    expect(data.current).toMatchObject({ count: 1, nights: 2 });
    expect(data.buildings).toEqual(["A"]);
    expect((await read({ basis: "booking" })).previous.count).toBe(0);
  });

  it("두 읽기 사이에 창을 벗어난 예약은 id 로 다시 읽는다 — 모름으로 세지 않는다", async () => {
    setup([{ checkIn: "2026-06-02", checkOut: "2026-06-03", country: "KR", id: "a" }], ["a"]);
    expect((await read()).current.groups).toMatchObject({ KR: { count: 1 } });
  });

  it("박수만 있는 기간 — 회사에 예약이 있다고 본다(추가 조회 없이)", async () => {
    const { selects } = setup([{ checkIn: "2026-05-20", checkOut: "2026-06-16", country: "KR", id: "a" }]);
    const data = await read();
    expect(data.current).toMatchObject({ count: 0, nights: 15 });
    expect(data.companyHasReservations).toBe(true);
    expect(selects).toHaveLength(1);
  });
});

describe("기간 검사", () => {
  const who = session(["ops_admin.access"]);
  const period = (from: string, to: string) => parsePeriod({ mode: "custom", range: { from, to } });

  it("거꾸로 · 3년 넘는 기간 · 다룰 수 없는 해는 null", () => {
    expect(period("2026-01-01", "2026-06-30")).toEqual({ mode: "custom", range: { from: "2026-01-01", to: "2026-06-30" } });
    expect(period("2026-06-30", "2026-01-01")).toBeNull();
    expect(period("2023-01-01", "2025-12-31")).not.toBeNull(); // 꽉 찬 3년
    expect(period("2023-01-01", "2026-01-02")).toBeNull();
    expect(period("9999-12-01", "9999-12-31")).toBeNull();
    expect(period("0001-01-01", "0001-01-31")).toBeNull();
    expect(period("2026-02-01", "2026-02-31")).toBeNull();
  });

  it.each<Record<string, string>>([
    { from: "9999-12-31", mode: "week" },
    { from: "9999-99-99", mode: "week" },
    { mode: "month", ym: "9999-12" },
    { mode: "month", ym: "0000-01" },
    { from: "9999-12-31", mode: "fiscal" },
    { from: "0000-01-01", mode: "year" },
    { from: "9999-01-01", mode: "custom", to: "9999-12-31" },
    { from: "2026-02-01", mode: "custom", to: "2026-02-31" },
    { ym: "2026-99" },
    { mode: "month", ym: "2026-99" },
    { mode: "month", ym: "" },
    { from: "abc", to: "2026-13-45" },
    { from: "abc", mode: "custom", to: "2026-13-45" },
    { from: "2026-01-01", mode: "custom" },
    { mode: "custom" },
    { from: "abc", mode: "year" },
    { from: "2026-02-31", mode: "week" },
    { from: "2026-13-45", mode: "fiscal" },
  ])("읽을 수 없는 주소 %j 는 기본 기간으로", async (params) => {
    const basic = await resolveCountriesFilters(who, {});
    const got = await resolveCountriesFilters(who, params);
    expect({ mode: got.mode, range: got.range }).toEqual({ mode: basic.mode, range: basic.range });
  });

  it("기본 기간은 최근 12개월, 맞는 주소는 그대로", async () => {
    const basic = await resolveCountriesFilters(who, {});
    expect(basic.mode).toBe("custom");
    expect(basic.range).toEqual(lastTwelveFullMonths(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" }).format(new Date())));
    expect(await resolveCountriesFilters(who, { mode: "month", ym: "2026-02" })).toMatchObject({ mode: "month", range: { from: "2026-02-01", to: "2026-02-28" } });
    expect(await resolveCountriesFilters(who, { from: "2026-02-11", mode: "week" })).toMatchObject({ mode: "week", range: { from: "2026-02-09", to: "2026-02-15" } });
    expect(await resolveCountriesFilters(who, { from: "2026-07-01", mode: "fiscal" })).toMatchObject({ mode: "fiscal", range: { from: "2026-07-01", to: "2027-06-30" } });
    expect(await resolveCountriesFilters(who, { from: "2026-01-01", mode: "year", to: "x" })).toMatchObject({ mode: "year", range: { from: "2026-01-01", to: "2026-12-31" } });
  });

  it("같은 이름이 두 번 온 주소도 읽을 수 없는 주소다", async () => {
    const basic = await resolveCountriesFilters(who, {});
    expect((await resolveCountriesFilters(who, { mode: "month", ym: ["2026-01", "2026-02"] })).range).toEqual(basic.range);
  });

  it("거꾸로인 주소는 바로잡고, 3년이 넘는 주소는 첫날부터 3년까지만 연다(매출 · 가동률과 같다)", async () => {
    expect(await resolveCountriesFilters(who, { from: "2026-06-30", mode: "custom", to: "2026-01-01" })).toMatchObject({ mode: "custom", range: { from: "2026-01-01", to: "2026-06-30" } });
    expect(await resolveCountriesFilters(who, { from: "2022-01-01", mode: "custom", to: "2026-06-30" })).toMatchObject({ mode: "custom", range: { from: "2022-01-01", to: "2024-12-31" } });
  });
});
