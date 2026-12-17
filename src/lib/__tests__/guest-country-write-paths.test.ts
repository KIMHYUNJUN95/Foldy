/**
 * 손님 나라 저장 — 예약을 쓰는 길 둘(웹훅 · 매일 정합/백필)이 같은 판정으로 두 칸을 같이 쓰는지.
 * 「약한 근거가 강한 근거를 덮지 않는다」는 DB 트리거 몫이라 `guest-country-trigger-sql.test.ts` · `scripts/dev/guest-country-role-sim.sql` 이 본다.
 * 계약: docs/product/59-guest-country.md §3
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (task: () => unknown) => void task() }));
vi.mock("@/lib/beds24/room-sync", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/beds24/room-sync")>()),
  syncBeds24PropertyAndRoom: async () => ({ propertyId: null, roomId: null, roomStatus: null, skipped: [] }),
}));
vi.mock("@/lib/beds24/live-signal", () => ({ signalBeds24Change: async () => {} }));
vi.mock("@/lib/beds24/inventory-sync", () => ({ syncBeds24InventoryMinimumStayThrottled: async () => {} }));

import { withBeds24Credential } from "@/lib/beds24/credential-context";
import { processBeds24WebhookBooking } from "@/lib/beds24/process-webhook-booking";
import { backfillBeds24Reservations } from "@/lib/beds24/reservations-backfill";
import { GUEST_COUNTRY_SOURCES } from "@/lib/guest-country";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
type Written = Record<string, unknown>;

/** `reservations` 에 쓰인 줄만 모으는 가짜. `existing` 이 있으면 그 줄이 이미 저장돼 있던 것으로 읽힌다. */
function recordingDb(existing: Written[] = []) {
  const written: Written[] = [];
  const from = (table: string) => {
    let data: unknown[] = table === "reservations" ? existing : [];
    const chain: Record<string, unknown> = {};
    for (const op of ["select", "eq", "neq", "in", "not", "is", "limit", "order", "or", "gt", "gte", "lt", "lte", "like", "range"]) {
      chain[op] = () => chain;
    }
    for (const op of ["insert", "update", "upsert", "delete"]) {
      chain[op] = (values?: Written | Written[]) => {
        data = op === "delete" ? [] : [{ id: "r-1" }];
        if (table === "reservations" && values) written.push(...(Array.isArray(values) ? values : [values]));
        return chain;
      };
    }
    chain.single = async () => ({ data: data[0] ?? null, error: null });
    chain.maybeSingle = async () => ({ data: data[0] ?? null, error: null });
    chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve({ count: data.length, data, error: null }).then(resolve, reject);
    return chain;
  };
  const db = { from, rpc: async () => ({ data: null, error: null }) } as unknown as SupabaseClient<Database>;
  return { db, written };
}

const booking = (extra: Written) => ({
  apiReference: "TESTREF1",
  arrival: "2026-12-20",
  departure: "2026-12-22",
  firstName: "Test",
  id: 900001,
  lastName: "Guest",
  propName: "Harbor A",
  propertyId: 11,
  roomId: 22,
  roomName: "201",
  status: "confirmed",
  ...extra,
});

const AIRBNB_HK = { country: "TW", country2: "TW", lang: "zh", phone: "+85251234567", referer: "Airbnb" };
const BOOKING_FR = { country2: "FR", phone: "+85251234567", referer: "Booking.com" };
const UNKNOWN = { country: "", country2: "", lang: "en", phone: "", referer: "Airbnb" };

const CASES: Array<[string, Written, string | null, string | null]> = [
  ["Airbnb 홍콩 번호 + 대만 지역값 → 홍콩", AIRBNB_HK, "HK", "phone"],
  ["Booking.com 은 채널 값", BOOKING_FR, "FR", "channel"],
  ["채널을 모르는 본문의 country2 는 저장하지 않는다", { country: "TW", country2: "TW" }, null, null],
  ["모르면 두 칸 모두 null 로 보낸다", UNKNOWN, null, null],
];

beforeEach(() => {
  vi.stubGlobal("fetch", async () => {
    throw new Error("no network in tests");
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("웹훅", () => {
  it.each(CASES)("새 예약 — %s", async (_name, extra, code, source) => {
    const { db, written } = recordingDb();
    const result = await processBeds24WebhookBooking({ envTokenAllowed: false, organizationIdDefault: ORG, payload: booking(extra), supabase: db });
    expect(result.ok).toBe(true);
    expect(written.length).toBeGreaterThan(0);
    expect(written[0]).toMatchObject({ guest_country: code, guest_country_source: source });
  });

  it("확인하지 못한 본문이면 나라를 남기지 않는다", async () => {
    const { db, written } = recordingDb();
    await processBeds24WebhookBooking({
      envTokenAllowed: false,
      organizationIdDefault: ORG,
      payload: booking(BOOKING_FR),
      supabase: db,
      unverifiedAt: "2026-12-17T00:00:00.000Z",
    });
    expect(written[0]).toMatchObject({ guest_country: null, guest_country_source: null });
  });
});

describe("매일 정합 · 백필", () => {
  it("묶음의 모든 줄이 같은 칸을 갖고 같은 판정을 쓴다", async () => {
    const bookings = CASES.map(([, extra], index) => booking({ ...extra, apiReference: `TESTREF${index}`, id: 900001 + index }));
    vi.stubGlobal("fetch", async () =>
      new Response(JSON.stringify({ count: bookings.length, data: bookings, pages: { nextPageExists: false }, success: true, type: "bookings" }), {
        headers: { "content-type": "application/json" },
      }),
    );
    const { db, written } = recordingDb();
    const credential = {
      baseUrl: "https://beds24.test",
      integrationId: "c0ffee00-0000-4000-8000-00000000000a",
      organizationId: ORG,
      resolveToken: async () => ({ ok: true as const, token: "t" }),
    };
    await withBeds24Credential(credential, () => backfillBeds24Reservations(db, { organizationId: ORG }));
    const rows = written.filter((row) => "raw_payload" in row);
    expect(rows.map((row) => [row.guest_country, row.guest_country_source])).toEqual(CASES.map(([, , code, source]) => [code, source]));
  });
});

describe("마이그레이션과 앱의 약속", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/202701160101_guest_country.sql"), "utf8");

  it("근거 이름이 DB check 와 같다", () => {
    const check = sql.match(/guest_country_source in \(([^)]*)\)/)?.[1] ?? "";
    expect([...check.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort()).toEqual([...GUEST_COUNTRY_SOURCES].sort());
  });

  it("근거의 센 순서가 DB 트리거와 같다", () => {
    const strength = sql.match(/c_strength constant text\[\] := array\[([^\]]*)\]/)?.[1] ?? "";
    expect([...strength.matchAll(/'(\w+)'/g)].map((m) => m[1])).toEqual([...GUEST_COUNTRY_SOURCES]);
  });
});
