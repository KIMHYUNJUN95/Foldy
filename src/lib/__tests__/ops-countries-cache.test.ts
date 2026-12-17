import type { OrganizationId } from "@/lib/org-scope/organization-id";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
/** 열쇠 → 값. 실패(던짐)는 보관하지 않는다 — 진짜 `unstable_cache` 와 같다. JSON 왕복도 한다. */
const store = new Map<string, string>();
vi.mock("next/cache", () => ({
  unstable_cache: (fn: () => Promise<unknown>, key: string[]) => async () => {
    const id = JSON.stringify(key);
    if (!store.has(id)) store.set(id, JSON.stringify(await fn()));
    return JSON.parse(store.get(id)!);
  },
}));

import { readOpsSalesInputs } from "@/lib/ops-calendar";
import { countryRangeCache } from "@/lib/ops-countries-cache";

/*
 * 「국가별 예약」 달별 보관(2026-12-17 속도 2단계) — 보관을 거쳐도 같은 예약이 나오고, 회사가 섞이지 않고, 예약이 바뀌면 다시 읽는다.
 * 계약: docs/product/59-guest-country.md §4
 */
type Row = { id: string; organization_id: string; check_in_date: string; check_out_date: string; updated_at: string } & Record<string, unknown>;
let rows: Row[] = [];
let reads: string[] = [];
let failReads = false;
let failFreshness = false;

const client = {
  from: (table: string) => {
    let list: Row[] = table === "reservations" ? rows : [];
    let columns = "";
    let filters = "";
    let range: [number, number] = [0, 999];
    const keep = (op: string, c: string, v: string, ok: (cell: string) => boolean) => {
      filters += ` ${op}:${c}:${v}`;
      list = list.filter((row) => ok(String(row[c])));
      return q;
    };
    const q = {
      eq: (c: string, v: string) => keep("eq", c, v, (cell) => cell === v),
      gt: (c: string, v: string) => keep("gt", c, v, (cell) => cell > v),
      gte: (c: string, v: string) => keep("gte", c, v, (cell) => cell >= v),
      in: () => q,
      limit: () => q,
      lt: (c: string, v: string) => keep("lt", c, v, (cell) => cell < v),
      order: () => q,
      range: (a: number, b: number) => { range = [a, b]; return q; },
      select: (c: string) => { columns = c; return q; },
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => {
        const fresh = columns === "updated_at";
        if (table === "reservations" && !fresh) reads.push(filters);
        const broken = table === "reservations" && (fresh ? failFreshness : failReads);
        const sorted = [...list].sort((a, b) => (fresh ? b.updated_at.localeCompare(a.updated_at) : a.check_in_date.localeCompare(b.check_in_date) || a.id.localeCompare(b.id)));
        return Promise.resolve(broken ? { count: null, data: null, error: { message: "boom" } } : { count: list.length, data: sorted.slice(range[0], range[1] + 1), error: null }).then(ok, bad);
      },
    };
    return q;
  },
} as never;

const stay = (id: string, checkIn: string, checkOut: string, organization = "org-1"): Row => ({
  check_in_date: checkIn, check_out_date: checkOut, created_at: null, guest_country: "KR", id, organization_id: organization,
  property_name: "A", room_label: "101", status: "confirmed", updated_at: "2026-06-01T00:00:00Z",
});
const read = (start: string, endExclusive: string, options: { cached?: boolean; organizationId?: string } = {}) => {
  const { cached = true } = options;
  const organizationId = (options.organizationId ?? "org-1") as OrganizationId;
  return readOpsSalesInputs({
    concurrency: 6,
    countryColumns: { organizationId, splitUntil: "2026-12-31", ...(cached ? { rangeCache: countryRangeCache(organizationId, client) } : {}) },
    organizationId, properties: [], supabase: client, window: { endExclusive, start }, withBlocks: false,
  });
};
const ids = (result: Awaited<ReturnType<typeof read>>) => result.reservations.map((row) => row.id).sort();

beforeEach(() => {
  store.clear();
  reads = [];
  failReads = failFreshness = false;
  rows = [
    stay("long", "2026-01-05", "2026-05-20"),
    stay("edge-out", "2026-03-20", "2026-04-10"),
    stay("apr", "2026-04-12", "2026-04-15"),
    stay("may", "2026-05-10", "2026-05-12"),
    stay("jun", "2026-06-10", "2026-06-12"),
    stay("zero", "2026-05-01", "2026-05-01"),
    stay("other-org", "2026-05-10", "2026-05-12", "org-2"),
  ];
});

describe("달별 보관", () => {
  it("보관을 거친 결과가 바로 읽은 결과와 같다 — 첫 번째도 두 번째도", async () => {
    for (const [from, to] of [["2026-04-10", "2026-06-15"], ["2026-05-11", "2026-06-11"], ["2026-01-01", "2026-12-01"], ["2026-05-20", "2026-05-21"]]) {
      const direct = await read(from, to, { cached: false });
      expect(await read(from, to)).toEqual(direct);
      expect(await read(from, to)).toEqual(direct);
    }
  });

  it("같은 기간은 다시 읽지 않고, 다른 기간은 겹친 달을 빼고 읽는다", async () => {
    await read("2026-03-31", "2026-07-01");
    reads = [];
    await read("2026-03-31", "2026-07-01");
    expect(reads).toEqual([]);
    await read("2026-04-30", "2026-07-01");
    // 5 · 6월은 보관한 것을 쓰고, 아래가 열린 첫 구간만 새로 읽는다.
    expect(reads).toHaveLength(1);
    expect(reads[0]).toContain("gt:check_out_date:2026-04-30");
  });

  it("회사마다 따로 — 같은 기간이어도 다른 회사 예약이 나오지 않는다", async () => {
    expect(ids(await read("2026-05-01", "2026-06-01"))).not.toContain("other-org");
    expect(ids(await read("2026-05-01", "2026-06-01", { organizationId: "org-2" }))).toEqual(["other-org"]);
  });

  it("예약이 새로 오거나 바뀌거나 지워지면 다시 읽는다", async () => {
    await read("2026-05-01", "2026-06-01");
    rows.push({ ...stay("new", "2026-05-25", "2026-05-27"), updated_at: "2026-06-02T00:00:00Z" });
    expect(ids(await read("2026-05-01", "2026-06-01"))).toContain("new");
    rows = rows.filter((row) => row.id !== "may");
    expect(ids(await read("2026-05-01", "2026-06-01"))).not.toContain("may");
  });

  it("방금(1분 안) 바뀐 회사는 보관하지 않는다 — 먼저 시작해 늦게 끝난 쓰기를 놓치지 않게", async () => {
    vi.useFakeTimers({ now: new Date("2026-06-01T00:00:30Z"), toFake: ["Date"] });
    try {
      await read("2026-05-01", "2026-06-01");
      expect(store.size).toBe(0);
      // 마지막 변경 시각 · 건수는 그대로인데 내용만 바뀐 경우
      rows.find((row) => row.id === "may")!.check_out_date = "2026-05-14";
      const again = await read("2026-05-01", "2026-06-01");
      expect(again.reservations.find((row) => row.id === "may")).toMatchObject({ checkOut: "2026-05-14" });
      vi.setSystemTime(new Date("2026-06-01T00:02:00Z"));
      await read("2026-05-01", "2026-06-01");
      expect(store.size).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("5분이 지나면 변경 시각이 그대로여도 다시 읽는다", async () => {
    vi.useFakeTimers({ now: new Date("2026-06-01T01:00:00Z"), toFake: ["Date"] });
    try {
      await read("2026-05-01", "2026-06-01");
      reads = [];
      vi.setSystemTime(new Date("2026-06-01T01:05:00Z"));
      await read("2026-05-01", "2026-06-01");
      expect(reads.length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("실패는 던지고 보관하지 않는다 · 변경 시각을 못 읽어도 던진다", async () => {
    failReads = true;
    await expect(read("2026-05-01", "2026-06-01")).rejects.toThrow("boom");
    failReads = false;
    expect(ids(await read("2026-05-01", "2026-06-01"))).toContain("may");
    failFreshness = true;
    await expect(read("2026-05-01", "2026-06-01")).rejects.toThrow("boom");
  });
});
