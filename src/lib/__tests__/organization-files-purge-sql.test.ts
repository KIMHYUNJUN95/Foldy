import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * 202702130101_organization_file_purge.sql — 회사 삭제와 같은 거래로 파일 정리 작업이 생기는지, 권한은 맞는지.
 *   FOLDY_PGLITE_DIR=/path/to/pglite-install npx vitest run src/lib/__tests__/organization-files-purge-sql.test.ts
 */
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;
const read = (file: string) => readFileSync(join(process.cwd(), "supabase/migrations", file), "utf8");
const sql = read("202702130101_organization_file_purge.sql");

const deleteFunction = (source: string) => {
  const start = source.indexOf("create or replace function public.ops_delete_empty_organization");
  return source.slice(start, source.indexOf("$function$;", start) + "$function$;".length);
};

describe("파일", () => {
  it("삭제 함수는 202702110102 본문에 작업 한 줄 넣기만 더했다", () => {
    const added = /  -- 파일 정리는[^\n]*\n  insert into public\.organization_file_purge_jobs [^;]*;\n/;
    expect(deleteFunction(sql)).toMatch(added);
    expect(deleteFunction(sql).replace(added, "")).toBe(deleteFunction(read("202702110102_organization_delete_unblocked.sql")));
  });
});

type Db = {
  query: <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (text: string) => Promise<unknown>;
};

const OPERATOR = "00000000-0000-4000-8000-000000000001";
const MEMBER = "00000000-0000-4000-8000-000000000002";
const EMPTY = "00000000-0000-4000-8000-00000000000a";
const STAFFED = "00000000-0000-4000-8000-00000000000b";

const SCHEMA = `
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
  grant usage on schema public, auth to anon, authenticated, service_role;
  -- Supabase 기본 권한과 같게 — 새 표에 모든 역할 권한이 붙은 상태에서 회수하는지 본다.
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  create table public.organizations (id uuid primary key, name text not null, slug text not null);
  create table public.profiles (id uuid primary key, name text);
  create table public.memberships (organization_id uuid references public.organizations (id) on delete cascade, user_id uuid);
  create table public.linen_return_records (organization_id uuid references public.organizations (id) on delete cascade);
  create table public.platform_admin_events (
    action text, actor_id uuid, actor_name text, organization_id uuid, organization_name text not null, organization_slug text);
  create function public.is_platform_admin() returns boolean language sql stable as $f$ select auth.uid() = '${OPERATOR}'::uuid $f$;
`;

if (!PGLITE_DIR) process.stderr.write("[organization-files-purge-sql] FOLDY_PGLITE_DIR 가 없어 DB 검사를 건너뜁니다.\n");

describe.skipIf(!PGLITE_DIR)("실제 SQL — PGlite", () => {
  let db: Db;

  async function as<T>(role: string, uid: string | null, run: () => Promise<T>): Promise<T> {
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [uid ?? ""]);
    await db.exec(`set role ${role}`);
    try {
      return await run();
    } finally {
      await db.exec("reset role");
    }
  }
  const remove = (id: string, uid = OPERATOR) =>
    as("authenticated", uid, async () => (await db.query<{ r: string }>("select public.ops_delete_empty_organization($1) as r", [id])).rows[0].r);
  const jobs = async () => (await db.query("select * from public.organization_file_purge_jobs")).rows;
  const count = async (table: string) => (await db.query<{ n: number }>(`select count(*)::int as n from public.${table}`)).rows[0].n;

  beforeAll(async () => {
    const entry = pathToFileURL(join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist/index.js")).href;
    const { PGlite } = (await import(/* @vite-ignore */ entry)) as { PGlite: new () => Db };
    db = new PGlite();
    await db.exec(SCHEMA);
    await db.exec(sql);
    await db.exec(sql); // 다시 돌려도 같다
  }, 60_000);

  beforeEach(async () => {
    await db.exec(`
      truncate public.organizations, public.profiles, public.memberships, public.linen_return_records,
        public.platform_admin_events, public.organization_file_purge_jobs cascade;
      insert into public.organizations values ('${EMPTY}', 'Empty Co', 'empty'), ('${STAFFED}', 'Staffed Co', 'staffed');
      insert into public.profiles values ('${OPERATOR}', 'Op');
      insert into public.memberships values ('${STAFFED}', '${MEMBER}');
    `);
  });

  it("지우면 작업 한 줄이 생긴다 — 회사 이름 칸은 없다", async () => {
    expect(await remove(EMPTY)).toBe("deleted");
    const rows = await jobs();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ organization_id: EMPTY, attempts: 0, completed_at: null, last_attempt_at: null, last_error_code: null });
    expect(Object.keys(rows[0]).sort()).toEqual(["attempts", "completed_at", "last_attempt_at", "last_error_code", "organization_id", "requested_at"]);
  });

  it("거절되면 생기지 않는다 — 직원 있음 · 없는 회사 · 운영자 아님", async () => {
    expect(await remove(STAFFED)).toBe("org_not_empty");
    expect(await remove(MEMBER)).toBe("not_found");
    await expect(remove(EMPTY, MEMBER)).rejects.toMatchObject({ code: "42501" });
    expect(await jobs()).toEqual([]);
    expect(await count("organizations")).toBe(2);
  });

  it("한 거래다 — 뒤 단계가 실패하면 삭제도 작업도 되돌아가고, 작업을 못 남기면 삭제도 안 된다", async () => {
    await db.exec("begin");
    await remove(EMPTY);
    expect(await jobs()).toHaveLength(1);
    await db.exec("rollback");
    expect(await jobs()).toEqual([]);
    expect(await count("organizations")).toBe(2);

    await db.exec("alter table public.organization_file_purge_jobs add constraint test_block check (false) not valid");
    try {
      await expect(remove(EMPTY)).rejects.toMatchObject({ code: "23514" });
    } finally {
      await db.exec("alter table public.organization_file_purge_jobs drop constraint test_block");
    }
    expect(await count("organizations")).toBe(2);
    expect(await count("platform_admin_events")).toBe(0);
  });

  it("같은 id 를 되살렸다 다시 지우면 처음부터 다시 센다", async () => {
    await db.exec(`insert into public.organization_file_purge_jobs values ('${EMPTY}', now() - interval '9 days', now(), 5, now(), 'list_failed')`);
    expect(await remove(EMPTY)).toBe("deleted");
    const [row] = (await db.query("select attempts, completed_at, last_error_code, requested_at > now() - interval '1 minute' as fresh from public.organization_file_purge_jobs")).rows;
    expect(row).toEqual({ attempts: 0, completed_at: null, last_error_code: null, fresh: true });
  });

  it("표 권한 — 브라우저 역할은 전부 없음, 서버 키는 읽기 · 고치기만, RLS 켜짐", async () => {
    const { rows } = await db.query<{ role: string; privilege: string }>(`
      select r.role, p.privilege from unnest(array['anon', 'authenticated', 'service_role']) r(role),
        unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p(privilege)
      where has_table_privilege(r.role, 'public.organization_file_purge_jobs', p.privilege) order by 1, 2`);
    expect(rows).toEqual([
      { role: "service_role", privilege: "SELECT" },
      { role: "service_role", privilege: "UPDATE" },
    ]);
    const rls = await db.query("select relrowsecurity as on from pg_class where oid = 'public.organization_file_purge_jobs'::regclass");
    expect(rls.rows).toEqual([{ on: true }]);
    await expect(as("authenticated", OPERATOR, () => db.query("select 1 from public.organization_file_purge_jobs"))).rejects.toMatchObject({ code: "42501" });
    await expect(
      as("service_role", null, () => db.query("insert into public.organization_file_purge_jobs (organization_id) values ($1)", [STAFFED])),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("함수 — anon 실행 없음 · security definer · search_path 비움 · 제한 120초 그대로", async () => {
    const { rows } = await db.query(`
      select prosecdef, proconfig, has_function_privilege('anon', oid, 'execute') as anon, has_function_privilege('authenticated', oid, 'execute') as auth
      from pg_proc where proname = 'ops_delete_empty_organization'`);
    expect(rows).toEqual([{ prosecdef: true, proconfig: ['search_path=""', "statement_timeout=120s"], anon: false, auth: true }]);
  });

  it("남은 작업 목록 — 끝난 작업은 빼고, 손대지 않은 것 · 오래된 것부터, 상한은 1~50", async () => {
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    await db.exec(`
      insert into public.organization_file_purge_jobs (organization_id, last_attempt_at, completed_at) values
        ('${id(901)}', now() - interval '1 hour', null), ('${id(902)}', null, null),
        ('${id(903)}', now() - interval '2 days', null), ('${id(904)}', null, now())`);
    const pending = (arg: string) =>
      as("service_role", null, async () =>
        (await db.query<{ organization_id: string }>(`select * from public.organization_file_purge_pending(${arg})`)).rows.map((row) => row.organization_id),
      );
    expect(await pending("")).toEqual([id(902), id(903), id(901)]);
    expect(await pending("2")).toEqual([id(902), id(903)]);
    await db.exec(`insert into public.organization_file_purge_jobs (organization_id)
      select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid from generate_series(1, 60) n`);
    for (const [arg, size] of [["0", 1], ["-5", 1], ["1000", 50], ["null", 50], ["", 50]] as const) expect(await pending(arg), arg).toHaveLength(size);
  });

  it("목록 함수 권한 — service_role 만 · security invoker · search_path 비움", async () => {
    const { rows } = await db.query(`
      select prosecdef, proconfig, has_function_privilege('anon', oid, 'execute') as anon,
        has_function_privilege('authenticated', oid, 'execute') as auth, has_function_privilege('service_role', oid, 'execute') as service
      from pg_proc where proname = 'organization_file_purge_pending'`);
    expect(rows).toEqual([{ prosecdef: false, proconfig: ['search_path=""'], anon: false, auth: false, service: true }]);
    await expect(
      as("authenticated", OPERATOR, () => db.query("select * from public.organization_file_purge_pending(1)")),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("오류 코드 칸에는 짧은 코드만 — 경로 · 문장은 거절", async () => {
    await remove(EMPTY);
    const save = (code: string) =>
      as("service_role", null, () => db.query("update public.organization_file_purge_jobs set last_error_code = $1 where organization_id = $2", [code, EMPTY]));
    await save("list_failed");
    await expect(save(`${EMPTY}/a.jpg`)).rejects.toMatchObject({ code: "23514" });
  });
});
