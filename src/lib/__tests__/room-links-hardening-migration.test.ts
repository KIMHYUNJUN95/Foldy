import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 룸 링크 점검 수정(2026-12-03, 202612030201) — 표 권한 회수 · 대소문자 무시 이름 중복 · 주소 길이.
 * 문서: docs/engineering/05-rls-permissions.md 「룸 링크 점검 수정(2026-12-03)」 · docs/product/35-room-links.md
 *
 * PGlite 는 이 저장소의 의존성이 아니다 — 설치한 폴더를 `FOLDY_PGLITE_DIR` 로 넘기면 DB 검사가 돈다(없으면 건너뛰고 경고 줄을 남긴다).
 *   mkdir -p /tmp/pg && (cd /tmp/pg && npm i @electric-sql/pglite@0.3.14)
 *   FOLDY_PGLITE_DIR=/tmp/pg npx vitest run src/lib/__tests__/room-links-hardening-migration.test.ts
 */

const FILE = "202612030201_room_links_hardening.sql";
const SQL = readFileSync(join(process.cwd(), "supabase/migrations", FILE), "utf8");
const CODE = SQL.replace(/--.*$/gm, "");
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;

const TABLES = ["room_listing_links", "building_listing_links", "room_link_buildings", "room_link_rooms"] as const;

describe("룸 링크 점검 수정 — 파일", () => {
  it("anon · authenticated 의 쓰기 · truncate · references · trigger 를 표 4개에서 회수하고 select 는 건드리지 않는다", () => {
    const stmt = CODE.match(/revoke insert, update, delete, truncate, references, trigger([^;]*)from anon, authenticated;/)?.[1] ?? "";
    for (const t of TABLES) expect(stmt, t).toContain(`public.${t}`);
    expect(CODE).not.toMatch(/revoke[^;]*select/i);
    expect(CODE).not.toMatch(/grant /i);
    expect(CODE).not.toMatch(/policy/i);
  });

  it("주소 길이 제약은 not valid 로 붙인 뒤 validate 한다", () => {
    for (const t of ["room_listing_links", "building_listing_links"]) {
      expect(CODE).toMatch(new RegExp(`add constraint ${t}_url_length[^;]*<= 2048[^;]*not valid;`));
      expect(CODE).toContain(`alter table public.${t} validate constraint ${t}_url_length;`);
    }
  });
});

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

const ORG = "00000000-0000-4000-8000-00000000000a";
const OTHER_ORG = "00000000-0000-4000-8000-00000000000b";
const MB = "10000000-0000-4000-8000-000000000001";

/** 적용 전 운영과 같은 모양(202610020001 · 03 · 202610150002 의 표 · 제약 · grant — RLS 정책은 줄였다: 이 검사는 권한을 본다). */
const SCHEMA = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role bypassrls; end if;
  end $$;
  grant usage on schema public to anon, authenticated, service_role;

  create table public.room_link_buildings (id uuid primary key default gen_random_uuid(), organization_id uuid not null,
    name text not null, constraint room_link_buildings_org_name_key unique (organization_id, name));
  create table public.room_link_rooms (id uuid primary key default gen_random_uuid(), organization_id uuid not null,
    manual_building_id uuid references public.room_link_buildings(id) on delete cascade, canonical_name text, name text not null,
    constraint room_link_rooms_one_building check (num_nonnulls(manual_building_id, canonical_name) = 1));
  create unique index room_link_rooms_manual_building_name_key on public.room_link_rooms (manual_building_id, name) where manual_building_id is not null;
  create unique index room_link_rooms_canonical_name_key on public.room_link_rooms (organization_id, canonical_name, name) where canonical_name is not null;
  create table public.room_listing_links (id uuid primary key default gen_random_uuid(), organization_id uuid not null,
    room_id text, manual_room_id uuid, channel text not null, listing_id text, host_url text, guest_url text);
  create table public.building_listing_links (id uuid primary key default gen_random_uuid(), organization_id uuid not null,
    canonical_name text, manual_building_id uuid, channel text not null, listing_id text, host_url text, guest_url text);

  alter table public.room_link_buildings enable row level security;
  alter table public.room_link_rooms enable row level security;
  alter table public.room_listing_links enable row level security;
  alter table public.building_listing_links enable row level security;
  create policy "read" on public.room_link_buildings for select to authenticated using (true);
  create policy "read" on public.room_link_rooms for select to authenticated using (true);
  create policy "read" on public.room_listing_links for select to authenticated using (true);
  create policy "read" on public.building_listing_links for select to authenticated using (true);

  -- Supabase 기본 권한(표마다 anon · authenticated 에 전부) + 마이그레이션의 grant
  grant all on all tables in schema public to anon, authenticated, service_role;

  insert into public.room_link_buildings (id, organization_id, name) values ('${MB}', '${ORG}', 'Annex');
  insert into public.room_link_rooms (organization_id, manual_building_id, name) values ('${ORG}', '${MB}', 'Room A');
  insert into public.room_link_rooms (organization_id, canonical_name, name) values ('${ORG}', 'Tower', 'Room B');
  insert into public.room_listing_links (organization_id, room_id, channel, guest_url) values ('${ORG}', '1', 'airbnb', 'https://www.airbnb.com/h/x');
  insert into public.building_listing_links (organization_id, canonical_name, channel, guest_url) values ('${ORG}', 'Tower', 'booking', 'https://www.booking.com/hotel/jp/x.html');
`;

async function asRole<T>(db: Db, role: "anon" | "authenticated" | "service_role", run: () => Promise<T>): Promise<T> {
  await db.exec("reset role");
  await db.exec(`set role ${role}`);
  try {
    return await run();
  } finally {
    await db.exec("reset role");
  }
}

async function errorCode(run: () => Promise<unknown>): Promise<string | null> {
  try {
    await run();
    return null;
  } catch (error) {
    return (error as { code?: string }).code ?? "unknown";
  }
}

/** 한 거래 안에서 해 보고 되돌린다 — 데이터를 바꾸지 않는다. */
async function tryWrite(db: Db, role: "anon" | "authenticated" | "service_role", sql: string) {
  return asRole(db, role, async () => {
    await db.exec("begin");
    try {
      return await errorCode(() => db.query(sql));
    } finally {
      await db.exec("rollback");
    }
  });
}

const WRITES = [
  `insert into public.room_link_buildings (organization_id, name) values ('${ORG}', 'New')`,
  `update public.room_link_rooms set name = 'x'`,
  `delete from public.room_listing_links`,
  `update public.building_listing_links set guest_url = null`,
  `truncate public.room_listing_links`,
  `truncate public.building_listing_links`,
  `truncate public.room_link_rooms`,
  `truncate public.room_link_buildings cascade`,
];

async function openDb(): Promise<Db> {
  const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
  const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
  const db = new PGlite() as Db;
  await db.exec(SCHEMA);
  return db;
}

describe("룸 링크 점검 수정 — PGlite(실제 역할)", () => {
  it.runIf(!PGLITE_DIR)("FOLDY_PGLITE_DIR 없음 — DB 검사를 건너뛴 것을 출력에 남긴다", () => {
    process.stderr.write("[room-links-hardening] FOLDY_PGLITE_DIR 가 없어 DB 검사를 건너뜁니다 — 파일 머리 주석의 설치 방법을 보세요.\n");
  });
});

describe.skipIf(!PGLITE_DIR)("룸 링크 점검 수정 — PGlite(실제 역할)", () => {
  let db: Db;
  let before: (string | null)[] = [];

  beforeAll(async () => {
    db = await openDb();
    before = [];
    for (const sql of WRITES) before.push(await tryWrite(db, "authenticated", sql));
    await db.exec(SQL);
  });

  it("적용 전에는 로그인한 사람이 표를 고치고 통째로 비울 수 있었다(빈틈 재현)", () => {
    // insert · update · delete 는 RLS 정책이 없어 0줄로 끝나도 오류는 없다 — truncate 는 RLS 를 거치지 않고 지운다.
    expect(before.slice(4)).toEqual([null, null, null, null]);
  });

  it("적용 뒤 authenticated · anon 의 쓰기 · truncate 는 모두 권한 오류(42501)", async () => {
    for (const role of ["authenticated", "anon"] as const) {
      for (const sql of WRITES) expect(await tryWrite(db, role, sql), `${role}: ${sql}`).toBe("42501");
    }
  });

  it("authenticated 는 여전히 읽을 수 있고, service_role 은 쓸 수 있다", async () => {
    const rows = await asRole(db, "authenticated", () => db.query<{ n: number }>("select count(*)::int as n from public.room_listing_links"));
    expect(rows.rows[0].n).toBe(1);
    expect(await tryWrite(db, "service_role", `update public.room_link_rooms set name = name`)).toBeNull();
  });

  it("직접 추가 건물 이름은 회사 안에서 대소문자 무시로 하나 — 다른 회사는 같은 이름 가능", async () => {
    expect(await tryWrite(db, "service_role", `insert into public.room_link_buildings (organization_id, name) values ('${ORG}', 'annex')`)).toBe("23505");
    expect(await tryWrite(db, "service_role", `insert into public.room_link_buildings (organization_id, name) values ('${OTHER_ORG}', 'ANNEX')`)).toBeNull();
  });

  it("직접 추가 객실 이름은 붙은 건물 안에서 대소문자 무시로 하나 — 다른 건물은 같은 이름 가능", async () => {
    expect(await tryWrite(db, "service_role", `insert into public.room_link_rooms (organization_id, manual_building_id, name) values ('${ORG}', '${MB}', 'ROOM A')`)).toBe("23505");
    expect(await tryWrite(db, "service_role", `insert into public.room_link_rooms (organization_id, canonical_name, name) values ('${ORG}', 'Tower', 'room b')`)).toBe("23505");
    expect(await tryWrite(db, "service_role", `insert into public.room_link_rooms (organization_id, canonical_name, name) values ('${ORG}', 'Other', 'room b')`)).toBeNull();
    expect(await tryWrite(db, "service_role", `insert into public.room_link_rooms (organization_id, canonical_name, name) values ('${OTHER_ORG}', 'Tower', 'room b')`)).toBeNull();
  });

  it("2048자를 넘는 주소는 DB 가 막는다(23514) — 2048자는 된다", async () => {
    const long = `https://www.airbnb.com/h/${"x".repeat(2048)}`;
    const exact = "x".repeat(2048);
    expect(await tryWrite(db, "service_role", `update public.room_listing_links set guest_url = '${long}'`)).toBe("23514");
    expect(await tryWrite(db, "service_role", `update public.building_listing_links set host_url = '${long}'`)).toBe("23514");
    expect(await tryWrite(db, "service_role", `update public.room_listing_links set host_url = '${exact}'`)).toBeNull();
  });

  it("다시 적용해도 같다", async () => {
    await expect(db.exec(SQL)).resolves.toBeDefined();
  });

  it("대소문자만 다른 이름이 이미 있으면 색인을 만들지 않고 멈춘다", async () => {
    const fresh = await openDb();
    await fresh.exec(`insert into public.room_link_buildings (organization_id, name) values ('${ORG}', 'ANNEX')`);
    await expect(fresh.exec(SQL)).rejects.toThrow(/differ only by case/);
  });
});
