import type { OrganizationId } from "@/lib/org-scope/organization-id";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { readOpsSalesInputs, splitCheckInRanges } from "@/lib/ops-calendar";

/*
 * 「국가별 예약」 읽기(2026-12-17 속도) — 체크인 달마다 나눠 한 번만 읽는다. 나눠 읽어도 빠지거나 겹치는 예약이 없어야 하고,
 * 다른 화면(매출 · 가동률)의 읽기는 그대로여야 한다. 계약: docs/product/59-guest-country.md §4
 */

type Row = { id: string; check_in_date: string; check_out_date: string };
type Request = { select: string; filters: string[]; range: [number, number] };

/** 조건 · 정렬 · 1,000행 자르기를 실제로 하는 가짜 예약 표. 다른 표는 비어 있다. */
function fakeDb(rows: Row[], failOn?: (request: Request) => boolean) {
  const requests: Request[] = [];
  let running = 0;
  let peak = 0;
  const from = (table: string) => {
    const request: Request = { filters: [], range: [0, 999], select: "" };
    let list = table === "reservations" ? rows : [];
    const keep = (op: string, column: string, value: string, ok: (cell: string) => boolean) => {
      request.filters.push(`${op}:${column}:${value}`);
      if (column !== "organization_id") list = list.filter((row) => ok((row as unknown as Record<string, string>)[column]));
      return q;
    };
    const q = {
      eq: (c: string, v: string) => keep("eq", c, v, (cell) => cell === v),
      gt: (c: string, v: string) => keep("gt", c, v, (cell) => cell > v),
      gte: (c: string, v: string) => keep("gte", c, v, (cell) => cell >= v),
      in: () => q,
      lt: (c: string, v: string) => keep("lt", c, v, (cell) => cell < v),
      order: () => q,
      range: (a: number, b: number) => { request.range = [a, b]; return q; },
      select: (columns: string) => { request.select = columns; return q; },
      then: async (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => {
        if (table === "reservations") requests.push(request);
        running += 1;
        peak = Math.max(peak, running);
        await new Promise((resolve) => setTimeout(resolve, 0));
        running -= 1;
        const sorted = [...list].sort((a, b) => a.check_in_date.localeCompare(b.check_in_date) || a.id.localeCompare(b.id));
        const error = failOn?.(request) ? { message: "boom" } : null;
        return Promise.resolve({ data: error ? null : sorted.slice(request.range[0], request.range[1] + 1), error }).then(ok, bad);
      },
    };
    return q;
  };
  return { client: { from } as never, peak: () => peak, requests };
}

const stay = (id: string, checkIn: string, checkOut: string, extra: object = {}) =>
  ({ check_in_date: checkIn, check_out_date: checkOut, guest_name: "", id, property_name: "A", room_label: "101", status: "confirmed", ...extra }) as Row;
const read = (db: ReturnType<typeof fakeDb>, window: { start: string; endExclusive: string }, splitUntil?: string) =>
  readOpsSalesInputs({
    concurrency: 6,
    ...(splitUntil ? { countryColumns: { organizationId: "org-1" as OrganizationId, splitUntil } } : {}),
    organizationId: "org-1",
    properties: [],
    supabase: db.client,
    window,
    withBlocks: false,
  });

describe("체크인 달마다 나누기", () => {
  it("구간이 서로 이어지고 창을 빈틈없이 덮는다", () => {
    expect(splitCheckInRanges({ endExclusive: "2026-04-16", start: "2026-01-31" }, "2026-12-31")).toEqual([
      { before: "2026-02-01", from: null },
      { before: "2026-03-01", from: "2026-02-01" },
      { before: "2026-04-01", from: "2026-03-01" },
      { before: "2026-04-16", from: "2026-04-01" },
    ]);
  });

  it("한 달 안의 창 · 첫날에 끝나는 창은 한 구간", () => {
    expect(splitCheckInRanges({ endExclusive: "2026-01-20", start: "2026-01-05" }, "2026-12-31")).toEqual([{ before: "2026-01-20", from: null }]);
    expect(splitCheckInRanges({ endExclusive: "2026-02-01", start: "2026-01-05" }, "2026-12-31")).toEqual([{ before: "2026-02-01", from: null }]);
  });

  it("위쪽이 열린 창(예약일 기준)은 splitUntil 뒤를 한 구간으로 읽는다", () => {
    expect(splitCheckInRanges({ endExclusive: "9999-12-31", start: "2025-12-10" }, "2026-02-15")).toEqual([
      { before: "2026-01-01", from: null },
      { before: "2026-02-01", from: "2026-01-01" },
      { before: "9999-12-31", from: "2026-02-01" },
    ]);
  });
});

describe("아주 옛 기간", () => {
  it("구간 수에 상한이 있고 옛 달은 첫 구간에 합친다", () => {
    const ranges = splitCheckInRanges({ endExclusive: "9999-12-31", start: "2000-01-01" }, "2027-06-15");
    expect(ranges).toHaveLength(62);
    expect(ranges[0]).toEqual({ before: "2022-06-01", from: null });
    ranges.slice(1).forEach((range, i) => expect(range.from).toBe(ranges[i].before));
    expect(ranges.at(-1)).toEqual({ before: "9999-12-31", from: "2027-06-01" });
  });
});

describe("국가별 예약 읽기", () => {
  const rows: Row[] = [
    stay("long", "2025-03-01", "2026-03-10"), // 창 훨씬 앞에 들어와 아직 있는 손님
    stay("out", "2025-12-20", "2025-12-31"), // 창 앞에서 나감
    stay("eom", "2026-01-31", "2026-02-02"),
    stay("bom", "2026-02-01", "2026-02-02"),
    ...Array.from({ length: 2300 }, (_, i) => stay(`feb-${String(i).padStart(4, "0")}`, `2026-02-${String(1 + (i % 28)).padStart(2, "0")}`, "2026-03-05")), // 한 달 1,000건 초과
    stay("last", "2026-04-30", "2026-05-01"),
    stay("after", "2026-05-01", "2026-05-02"),
    stay("far", "2029-08-01", "2029-08-03"),
  ];
  let db: ReturnType<typeof fakeDb>;
  beforeEach(() => {
    db = fakeDb(rows);
  });

  it.each([
    ["체크인 기준", "2026-05-01"],
    ["예약일 기준", "9999-12-31"],
  ])("%s — 한 번에 읽은 것과 같은 예약이 같은 순서로, 겹침 없이", async (_name, endExclusive) => {
    const window = { endExclusive, start: "2025-12-31" };
    const whole = await read(fakeDb(rows), window);
    const split = await read(db, window, "2026-10-28");
    const ids = split.reservations.map((r) => r.id);
    expect(ids).toEqual(whole.reservations.map((r) => r.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("long");
    expect(ids.includes("far")).toBe(endExclusive === "9999-12-31");
    expect(db.peak()).toBeLessThanOrEqual(7); // 예약 6 + 객실 목록 1
  });

  it("전화번호 · 손님 이름 · 금액은 읽지 않고 나라 칸을 예약에 붙인다", async () => {
    db = fakeDb([stay("a", "2026-01-02", "2026-01-03", { bookingTime: "2026-01-01T00:00:00Z", country: "TW", guest_country: "HK", guest_country_source: "phone", sp_referer: "Airbnb" })]);
    const { reservations } = await read(db, { endExclusive: "2026-02-01", start: "2025-12-31" }, "2026-02-01");
    expect(db.requests[0].select).not.toMatch(/phone|mobile|guest_name|email|price|amount|commission|invoiceItems/);
    for (const request of db.requests) expect(request.filters).toContain("eq:organization_id:org-1");
    expect(reservations[0]).toMatchObject({
      countryColumns: { bookingTime: "2026-01-01T00:00:00Z", country: "TW", country2: null, created_at: null, guest_country: "HK", guest_country_source: "phone", lang: null },
      raw: { referer: "Airbnb" },
    });
  });

  it("방 매칭 · 상태 · 채널 키는 매출 읽기에서 빠짐없이 가져온다", async () => {
    const window = { endExclusive: "2026-02-01", start: "2025-12-31" };
    const sales = fakeDb([]);
    await read(sales, window);
    await read(db, window, "2026-02-01");
    const keys = (select: string) => select.split(", ").filter((column) => /^(rp|sp)_/.test(column));
    // 빼도 되는 것은 금액과, 나라 칸 · status 로 따로 읽는 둘뿐이다.
    const dropped = keys(sales.requests[0].select).filter((column) => !keys(db.requests[0].select).includes(column)).map((column) => column.split(":")[0]);
    expect(dropped.sort()).toEqual(["rp_bookingTime", "rp_status", "sp_amount", "sp_commission", "sp_invoiceItems", "sp_price"]);
  });

  it("읽는 사이 체크인이 다음 달로 옮겨져 두 구간에 나온 예약은 한 번만 센다", async () => {
    db = fakeDb([stay("moved", "2026-01-20", "2026-01-22"), stay("moved", "2026-02-03", "2026-02-05")]);
    const { reservations } = await read(db, { endExclusive: "2026-03-01", start: "2025-12-31" }, "2026-03-01");
    expect(reservations.map((r) => r.id)).toEqual(["moved"]);
  });

  it("한 구간이라도 실패하면 일부만 보여 주지 않고 던진다", async () => {
    db = fakeDb(rows, (request) => request.filters.includes("gte:check_in_date:2026-03-01"));
    await expect(read(db, { endExclusive: "2026-05-01", start: "2025-12-31" }, "2026-10-28")).rejects.toThrow("boom");
  });

  it("다른 화면의 읽기는 그대로 — 나누지 않고, 금액까지, 나라 칸 없이", async () => {
    const { reservations } = await read(db, { endExclusive: "2026-05-01", start: "2025-12-31" });
    expect(db.requests.every((request) => !request.filters.some((f) => f.startsWith("gte:")))).toBe(true);
    expect(db.requests[0].select).toContain("guest_name");
    expect(db.requests[0].select).toContain("sp_price:raw_payload->price");
    expect(db.requests[0].select).not.toContain("guest_country");
    expect(reservations[0]).not.toHaveProperty("countryColumns");
  });
});
