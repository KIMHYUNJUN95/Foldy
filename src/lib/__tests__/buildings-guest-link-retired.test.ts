import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 0-D ⑤ S3-3 — 버린 손님 링크 id 기록(202701240101). 다시 만들어 버린 id 는 어떤 건물도 다시 쓰지 못한다.
 * 문서: docs/engineering/04-data-model.md 「buildings_retired_guest_links」 · 05-rls-permissions.md
 *
 * PGlite 는 이 저장소의 의존성이 아니다 — 설치한 폴더를 `FOLDY_PGLITE_DIR` 로 넘기면 DB 검사가 돈다(없으면 건너뛰고 경고 줄을 남긴다).
 *   mkdir -p /tmp/pg && (cd /tmp/pg && npm i @electric-sql/pglite@0.3.14)
 *   FOLDY_PGLITE_DIR=/tmp/pg npx vitest run src/lib/__tests__/buildings-guest-link-retired.test.ts
 */

const FILE = "202701240101_buildings_guest_link_retired.sql";
const SQL = readFileSync(join(process.cwd(), "supabase/migrations", FILE), "utf8");
const CODE = SQL.replace(/--.*$/gm, "");
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;

describe("버린 손님 링크 id — 파일", () => {
  it("회사 · 건물 이름을 넣지 않는다(스키마만)", () => {
    expect(CODE).not.toMatch(/insert into public\.(organizations|buildings)\b/i);
    expect(CODE).not.toMatch(/slug/i);
  });

  it("RLS 를 켜고 정책은 만들지 않는다 · service_role 은 select 만", () => {
    expect(CODE).toContain("alter table public.buildings_retired_guest_links enable row level security;");
    expect(CODE).not.toMatch(/create policy/i);
    expect(CODE).toContain("revoke all on table public.buildings_retired_guest_links from public, anon, authenticated, service_role;");
    expect(CODE.match(/grant [^;]*;/gi)).toEqual(["grant select on table public.buildings_retired_guest_links to service_role;"]);
  });

  it("트리거 함수는 security definer + 빈 search_path, 실행 권한 회수", () => {
    expect(CODE).toMatch(/security definer\s+set search_path = ''/);
    expect(CODE).toContain("revoke all on function public.buildings_guard_guest_link() from public, anon, authenticated;");
  });
});

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};
type Role = "anon" | "authenticated" | "service_role";

const ORG = "00000000-0000-4000-8000-00000000000a";
const OTHER_ORG = "00000000-0000-4000-8000-00000000000b";
const GONE_ORG = "00000000-0000-4000-8000-00000000000c";

/** 적용 전 운영과 같은 모양 — buildings 는 이 검사에 필요한 칸 · 제약 · grant 만(202612080001 · 202701230101). 건물은 가짜. */
const SCHEMA = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role bypassrls; end if;
  end $$;
  grant usage on schema public to anon, authenticated, service_role;

  create table public.organizations (id uuid primary key);
  create table public.buildings (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    building_key text not null,
    guest_link_id text not null default substr(replace(gen_random_uuid()::text, '-', ''), 1, 10),
    constraint buildings_org_key_unique unique (organization_id, building_key),
    constraint buildings_guest_link_id_format check (guest_link_id ~ '^[a-z0-9][a-z0-9_-]{2,39}$')
  );
  create unique index buildings_guest_link_id_key on public.buildings (guest_link_id);
  alter table public.buildings enable row level security;
  grant select on table public.buildings to authenticated;
  grant all on table public.buildings, public.organizations to service_role;

  -- Supabase 기본 권한: 새 표는 anon · authenticated · service_role 에 전부 열린 채 만들어진다.
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

  insert into public.organizations (id) values ('${ORG}'), ('${OTHER_ORG}'), ('${GONE_ORG}');
  insert into public.buildings (organization_id, building_key, guest_link_id) values
    ('${ORG}', 'tower', 'tower-link'),
    ('${ORG}', 'annex', 'annex-link'),
    ('${OTHER_ORG}', 'tower', 'other-link'),
    ('${GONE_ORG}', 'tower', 'gone-link');
`;

async function asRole<T>(db: Db, role: Role, run: () => Promise<T>): Promise<T> {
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

const write = (db: Db, role: Role, sql: string) => asRole(db, role, () => errorCode(() => db.query(sql)));

/** 한 거래 안에서 해 보고 되돌린다 — 데이터를 바꾸지 않는다. */
async function tryWrite(db: Db, role: Role, sql: string) {
  return asRole(db, role, async () => {
    await db.exec("begin");
    try {
      return await errorCode(() => db.query(sql));
    } finally {
      await db.exec("rollback");
    }
  });
}

type Retired = { guest_link_id: string; organization_id: string | null; building_id: string | null };
const retired = async (db: Db) =>
  (await db.query<Retired>("select guest_link_id, organization_id, building_id from public.buildings_retired_guest_links order by 1")).rows;

async function openDb(): Promise<Db> {
  const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
  const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
  const db = new PGlite() as Db;
  await db.exec(SCHEMA);
  return db;
}

describe("버린 손님 링크 id — PGlite(실제 역할)", () => {
  it.runIf(!PGLITE_DIR)("FOLDY_PGLITE_DIR 없음 — DB 검사를 건너뛴 것을 출력에 남긴다", () => {
    process.stderr.write("[buildings-guest-link-retired] FOLDY_PGLITE_DIR 가 없어 DB 검사를 건너뜁니다 — 파일 머리 주석의 설치 방법을 보세요.\n");
  });

  describe.runIf(Boolean(PGLITE_DIR))("적용 뒤", () => {
    let db: Db;
    let towerId: string;

    beforeAll(async () => {
      db = await openDb();
      await db.exec(SQL);
      // 다시 돌려도 같다(재실행 안전).
      await db.exec(SQL);
      towerId = (await db.query<{ id: string }>(`select id from public.buildings where guest_link_id = 'tower-link'`)).rows[0].id;
    }, 60_000);

    it("적용 직후 버린 목록은 비어 있다", async () => {
      expect(await retired(db)).toEqual([]);
    });

    it("링크 id 를 바꾸면 옛 값이 회사 · 건물과 함께 기록된다", async () => {
      expect(await write(db, "service_role", `update public.buildings set guest_link_id = 'tower-new1' where id = '${towerId}'`)).toBeNull();
      expect(await retired(db)).toEqual([{ guest_link_id: "tower-link", organization_id: ORG, building_id: towerId }]);
    });

    it("다른 칸만 바꾸거나 같은 값으로 쓰면 기록하지 않는다", async () => {
      await write(db, "service_role", `update public.buildings set building_key = building_key, guest_link_id = guest_link_id where id = '${towerId}'`);
      expect(await retired(db)).toHaveLength(1);
    });

    it("버린 id 는 같은 건물 · 같은 회사의 다른 건물 · 다른 회사 · 새 건물 모두 다시 못 쓴다(23505)", async () => {
      const attempts = [
        `update public.buildings set guest_link_id = 'tower-link' where id = '${towerId}'`,
        `update public.buildings set guest_link_id = 'tower-link' where guest_link_id = 'annex-link'`,
        `update public.buildings set guest_link_id = 'tower-link' where guest_link_id = 'other-link'`,
        `insert into public.buildings (organization_id, building_key, guest_link_id) values ('${OTHER_ORG}', 'fresh', 'tower-link')`,
      ];
      for (const sql of attempts) expect(await tryWrite(db, "service_role", sql), sql).toBe("23505");
      // 거절된 쓰기는 아무것도 남기지 않는다.
      expect(await retired(db)).toHaveLength(1);
      expect((await db.query(`select 1 from public.buildings where guest_link_id = 'tower-link'`)).rows).toHaveLength(0);
    });

    it("지금 쓰는 id 는 여전히 유일 인덱스가 막고, 안 쓰던 새 id 는 받는다", async () => {
      expect(await tryWrite(db, "service_role", `update public.buildings set guest_link_id = 'other-link' where id = '${towerId}'`)).toBe("23505");
      expect(await tryWrite(db, "service_role", `insert into public.buildings (organization_id, building_key) values ('${ORG}', 'fresh')`)).toBeNull();
    });

    it("건물을 지우면 그 건물의 id 가 기록된다(건물 칸은 비고 회사는 남는다)", async () => {
      expect(await write(db, "service_role", `delete from public.buildings where guest_link_id = 'annex-link'`)).toBeNull();
      expect(await retired(db)).toContainEqual({ guest_link_id: "annex-link", organization_id: ORG, building_id: null });
      expect(await tryWrite(db, "service_role", `insert into public.buildings (organization_id, building_key, guest_link_id) values ('${ORG}', 'annex', 'annex-link')`)).toBe("23505");
    });

    it("바꾼 건물을 지우면 앞서 기록한 줄의 건물 칸만 비고 줄은 남는다", async () => {
      expect(await write(db, "service_role", `delete from public.buildings where id = '${towerId}'`)).toBeNull();
      const rows = await retired(db);
      expect(rows).toContainEqual({ guest_link_id: "tower-link", organization_id: ORG, building_id: null });
      expect(rows).toContainEqual({ guest_link_id: "tower-new1", organization_id: ORG, building_id: null });
    });

    it("회사가 통째로 지워져도 그 회사 건물의 id 는 기록에 남는다(회사 칸은 빈다)", async () => {
      expect(await write(db, "service_role", `delete from public.organizations where id = '${GONE_ORG}'`)).toBeNull();
      expect(await retired(db)).toContainEqual({ guest_link_id: "gone-link", organization_id: null, building_id: null });
      expect(await tryWrite(db, "service_role", `update public.buildings set guest_link_id = 'gone-link' where guest_link_id = 'other-link'`)).toBe("23505");
    });

    it("anon · authenticated 는 버린 목록을 읽지도 쓰지도 비우지도 못한다(42501)", async () => {
      for (const role of ["anon", "authenticated"] as const) {
        for (const sql of [
          "select * from public.buildings_retired_guest_links",
          "insert into public.buildings_retired_guest_links (guest_link_id) values ('zzz')",
          "update public.buildings_retired_guest_links set retired_at = now()",
          "delete from public.buildings_retired_guest_links",
          "truncate public.buildings_retired_guest_links",
        ]) {
          expect(await tryWrite(db, role, sql), `${role}: ${sql}`).toBe("42501");
        }
        expect(await tryWrite(db, role, "select public.buildings_guard_guest_link()"), role).toBe("42501");
      }
    });

    it("service_role 은 읽기만 — 넣기 · 고치기 · 지우기 · 비우기는 못 한다(기록은 트리거만 넣는다)", async () => {
      expect(await tryWrite(db, "service_role", "select * from public.buildings_retired_guest_links")).toBeNull();
      for (const sql of [
        "insert into public.buildings_retired_guest_links (guest_link_id) values ('zzz')",
        "update public.buildings_retired_guest_links set retired_at = now()",
        "delete from public.buildings_retired_guest_links",
        "truncate public.buildings_retired_guest_links",
        // 건물 표를 통째로 비우면서 기록까지 같이 지우는 길도 막힌다.
        "truncate public.buildings cascade",
      ]) {
        expect(await tryWrite(db, "service_role", sql), sql).toBe("42501");
      }
    });

    it("RLS 켬 · 정책 0개 · 트리거 3개", async () => {
      const rls = await db.query<{ relrowsecurity: boolean }>(`select relrowsecurity from pg_class where oid = 'public.buildings_retired_guest_links'::regclass`);
      expect(rls.rows[0].relrowsecurity).toBe(true);
      expect((await db.query(`select 1 from pg_policies where tablename = 'buildings_retired_guest_links'`)).rows).toHaveLength(0);
      const triggers = await db.query<{ tgname: string }>(`select tgname from pg_trigger where tgrelid = 'public.buildings'::regclass and tgname like 'buildings_guest_link%' order by 1`);
      expect(triggers.rows.map((row) => row.tgname)).toEqual(["buildings_guest_link_check", "buildings_guest_link_retire", "buildings_guest_link_retire_deleted"]);
    });
  });
});
