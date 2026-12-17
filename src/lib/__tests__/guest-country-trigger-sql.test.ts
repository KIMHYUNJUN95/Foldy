import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 손님 나라 DB 규칙(202701160101) — 트리거를 실제 Postgres(PGlite)에서 돌린다. 문서: docs/product/59-guest-country.md §3 · §7
 * 권한 · 전체 조합은 `scripts/dev/guest-country-role-sim.sql`, 동시 실행은 `guest-country-race-check.sh`(로컬 DB).
 *
 * PGlite 는 이 저장소의 의존성이 아니다 — 설치한 폴더를 `FOLDY_PGLITE_DIR` 로 넘기면 돈다(없으면 건너뛴다).
 *   mkdir -p /tmp/pg && (cd /tmp/pg && npm i @electric-sql/pglite@0.3.14)
 *   FOLDY_PGLITE_DIR=/tmp/pg npx vitest run src/lib/__tests__/guest-country-trigger-sql.test.ts
 */
const SQL = readFileSync(join(process.cwd(), "supabase/migrations/202701160101_guest_country.sql"), "utf8");
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;
const ORG = "00000000-0000-4000-8000-00000000000a";

type Db = {
  exec: (sql: string) => Promise<unknown>;
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
};

const SCHEMA = `
  create role anon; create role authenticated; create role service_role;
  create table public.reservations (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null,
    source text not null,
    source_reservation_id text not null,
    original_reservation_id text generated always as (split_part(source_reservation_id, '::room::', 1)) stored,
    raw_payload jsonb,
    last_known_amount numeric,
    updated_at timestamptz not null default now(),
    unique (organization_id, source, source_reservation_id)
  );
`;

describe.skipIf(!PGLITE_DIR || !existsSync(PGLITE_DIR))("손님 나라 트리거", () => {
  let db: Db;

  beforeAll(async () => {
    const entry = pathToFileURL(join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist/index.js")).href;
    const { PGlite } = (await import(/* @vite-ignore */ entry)) as { PGlite: { create: () => Promise<Db> } };
    db = await PGlite.create();
    await db.exec(SCHEMA);
    await db.exec(SQL);
    await db.exec(SQL); // 다시 돌려도 안전하다.
  }, 60_000);

  const save = (key: string, bookId: string, code: string | null, source: string | null) =>
    db.query(
      `insert into public.reservations (organization_id, source, source_reservation_id, raw_payload, guest_country, guest_country_source)
       values ($1, 'Airbnb', $2, jsonb_build_object('bookId', $3::text), $4, $5)
       on conflict (organization_id, source, source_reservation_id) do update
         set raw_payload = excluded.raw_payload, guest_country = excluded.guest_country, guest_country_source = excluded.guest_country_source`,
      [ORG, key, bookId, code, source],
    );
  const pair = async (key: string) => {
    const { rows } = await db.query<{ guest_country: string | null; guest_country_source: string | null }>(
      "select guest_country, guest_country_source from public.reservations where source_reservation_id = $1",
      [key],
    );
    return [rows[0].guest_country, rows[0].guest_country_source];
  };

  it("빈 값 · 약한 근거는 저장된 나라를 덮지 못하고, 같은 근거의 새 값은 바꾼다", async () => {
    await save("a::room::1", "1", "HK", "phone");
    await save("a::room::1", "1", null, null);
    await save("a::room::1", "1", "KR", "language");
    expect(await pair("a::room::1")).toEqual(["HK", "phone"]);
    await save("a::room::1", "1", "SG", "phone");
    expect(await pair("a::room::1")).toEqual(["SG", "phone"]);
  });

  it("방을 옮긴 새 줄은 같은 Beds24 예약의 옛 줄에서만 이어받는다", async () => {
    await save("b::room::1", "2", "HK", "phone");
    await save("b::room::2", "2", null, null);
    await save("b::room::3", "3", null, null);
    expect(await pair("b::room::2")).toEqual(["HK", "phone"]);
    expect(await pair("b::room::3")).toEqual([null, null]);
  });

  it("같은 줄에 다른 Beds24 예약이 오면 옛 나라를 이어받지 않는다", async () => {
    await save("c::room::1", "4", "US", "channel");
    await save("c::room::1", "5", "KR", "language");
    expect(await pair("c::room::1")).toEqual(["KR", "language"]);
    await save("c::room::1", "6", "KR", "language");
    expect(await pair("c::room::1")).toEqual(["KR", "language"]);
    await db.query(`update public.reservations set raw_payload = '{"bookId":"7"}' where source_reservation_id = 'c::room::1'`);
    expect(await pair("c::room::1")).toEqual([null, null]);
  });

  it("같은 예약의 원본만 바꾸면(취소) 그대로다", async () => {
    await save("d::room::1", "8", "US", "channel");
    await db.query(`update public.reservations set raw_payload = '{"id":8,"status":"cancelled"}' where source_reservation_id = 'd::room::1'`);
    expect(await pair("d::room::1")).toEqual(["US", "channel"]);
  });
});
