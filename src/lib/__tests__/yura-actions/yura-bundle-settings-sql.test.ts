import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { YURA_BUNDLE_LEVELS } from "@/lib/ai-yura/tools/bundle-levels";
import { YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";

vi.mock("server-only", () => ({}));

/**
 * 유라 Y5-0 회사 스위치 표(202701290101) — 파일 검사 + 실제 Postgres(PGlite)의 역할별 읽기 · 쓰기. 문서 51c §6-2.
 *   FOLDY_PGLITE_DIR=/path/to/pglite-install npx vitest run src/lib/__tests__/yura-actions
 */

const read = (name: string) => readFileSync(join(process.cwd(), "supabase/migrations", name), "utf8");
const SQL = read("202701290101_yura_bundle_settings.sql");
const CODE = SQL.replace(/--.*$/gm, "");
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;
const KEY_SHAPE = /^[a-z][a-z0-9_]{1,40}$/;

/** 실제 마이그레이션에 있는 함수 본문을 그대로 쓴다(흉내가 진짜와 달라지지 않게). */
function functionFrom(file: string, name: string): string {
  const found = read(file).match(new RegExp(`create or replace function public\\.${name}\\(\\)[\\s\\S]*?as (\\$\\w*\\$)[\\s\\S]*?\\1;`));
  if (!found) throw new Error(`${name} not found in ${file}`);
  return found[0];
}

describe("회사 스위치 표 — 파일", () => {
  it("회사 데이터를 넣지 않고, 전체 · TRUNCATE 권한을 주지 않는다", () => {
    expect(CODE).not.toMatch(/insert into/i);
    const grants = CODE.match(/\bgrant [^;]*;/gi) ?? [];
    expect(grants).toEqual(["grant select, insert, update, delete on table public.yura_bundle_settings to service_role;"]);
  });
  it("DB 의 값 목록 · 키 모양이 앱과 같다", () => {
    const levels = CODE.match(/level in \(([^)]*)\)/)?.[1].match(/\w+/g);
    expect(levels).toEqual([...YURA_BUNDLE_LEVELS]);
    expect(CODE).toContain(KEY_SHAPE.source);
    for (const bundle of YURA_BUNDLES) expect(bundle.key).toMatch(KEY_SHAPE);
  });
});

type Db = {
  exec: (sql: string) => Promise<unknown>;
  query: <T = Record<string, unknown>>(sql: string) => Promise<{ affectedRows?: number; rows: T[] }>;
};
const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const ANNA = "a1a1a1a1-0000-4000-8000-00000000000a";
const GONE = "a1a1a1a1-0000-4000-8000-00000000000b";
const T = "public.yura_bundle_settings";

const schema = () => `
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth;
  grant usage on schema public, auth to anon, authenticated, service_role;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $f$ select nullif(current_setting('test.uid', true), '')::uuid $f$;
  create table public.organizations (id uuid primary key);
  create table public.memberships (organization_id uuid, user_id uuid, status text);
  ${functionFrom("202605090001_initial_foundation.sql", "set_updated_at")}
  ${functionFrom("202610280002_security_hardening.sql", "forbid_organization_id_change")}
  ${functionFrom("202610160003_rls_org_ids_once_per_query.sql", "current_user_active_organization_ids")}
  -- Supabase 기본 권한: 새 표는 세 역할에 전부 열린 채 만들어진다.
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  insert into public.organizations values ('${A}'), ('${B}');
  insert into auth.users values ('${ANNA}'), ('${GONE}');
  insert into public.memberships values ('${A}', '${ANNA}', 'active'), ('${A}', '${GONE}', 'suspended');
`;

describe.skipIf(!PGLITE_DIR)("회사 스위치 표 — PGlite(실제 역할)", () => {
  let db: Db;
  beforeAll(async () => {
    const { PGlite } = await import(pathToFileURL(join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist/index.js")).href);
    db = new PGlite() as Db;
    await db.exec(schema());
    await db.exec(SQL);
    await db.exec(`insert into ${T} (organization_id, bundle_key, level, updated_by) values ('${A}', 'tasks', 'write', '${ANNA}'), ('${B}', 'tasks', 'off', null)`);
    // 다시 돌려도 오류 없이 값이 남는다.
    await db.exec(SQL);
  });

  /** 한 거래 안에서 해 보고 되돌린다. 성공 = 줄 · 바뀐 수, 실패 = 오류 코드. */
  async function as(role: string, uid: string, sql: string, before = "") {
    await db.exec("begin");
    try {
      if (before) await db.exec(before);
      await db.exec(`set local test.uid = '${uid}'; set local role ${role};`);
      const result = await db.query(sql);
      return { changed: result.affectedRows ?? 0, code: null, rows: result.rows };
    } catch (error) {
      return { changed: 0, code: (error as { code?: string }).code ?? "unknown", rows: [] };
    } finally {
      await db.exec("rollback");
    }
  }

  it("다시 돌려도 회사가 정한 값이 남는다", async () => {
    expect((await db.query(`select level from ${T} order by level`)).rows).toEqual([{ level: "off" }, { level: "write" }]);
  });

  it.each(["anon", "authenticated"])("%s 는 읽기 · 쓰기 · TRUNCATE 모두 권한 없음", async (role) => {
    for (const sql of [
      `select * from ${T}`,
      `insert into ${T} (organization_id, bundle_key, level) values ('${A}', 'payroll', 'high')`,
      `update ${T} set level = 'high'`,
      `delete from ${T}`,
      `truncate ${T}`,
    ]) {
      expect((await as(role, ANNA, sql)).code, sql).toBe("42501");
    }
  });

  it("이중 잠금: GRANT 가 되돌아가도 활성 구성원만 · 자기 회사 줄만 보고, 쓰지는 못한다", async () => {
    const grant = `grant all on table ${T} to authenticated`;
    expect((await as("authenticated", ANNA, `select organization_id from ${T}`, grant)).rows).toEqual([{ organization_id: A }]);
    expect((await as("authenticated", GONE, `select organization_id from ${T}`, grant)).rows).toEqual([]);
    expect((await as("authenticated", ANNA, `update ${T} set level = 'high'`, grant)).changed).toBe(0);
    expect((await as("authenticated", ANNA, `insert into ${T} (organization_id, bundle_key, level) values ('${A}', 'payroll', 'high')`, grant)).code).toBe("42501");
  });

  it("서비스 키는 넣기 · 고치기 · 지우기만 되고, 회사 바꾸기 · TRUNCATE 는 막힌다", async () => {
    const insert = `insert into ${T} (organization_id, bundle_key, level) values`;
    expect((await as("service_role", "", `${insert} ('${A}', 'payroll', 'high')`)).changed).toBe(1);
    expect((await as("service_role", "", `update ${T} set level = 'read' where organization_id = '${A}'`)).changed).toBe(1);
    expect((await as("service_role", "", `delete from ${T} where organization_id = '${A}'`)).changed).toBe(1);
    expect((await as("service_role", "", `update ${T} set organization_id = '${B}' where organization_id = '${A}'`)).code).toBe("42501");
    expect((await as("service_role", "", `truncate ${T}`)).code).toBe("42501");
  });

  it("모르는 값 · 이상한 키 · 같은 묶음 두 줄은 DB 가 막는다", async () => {
    const insert = (key: string, level: string) => as("service_role", "", `insert into ${T} (organization_id, bundle_key, level) values ('${A}', '${key}', '${level}')`);
    expect((await insert("payroll", "everything")).code).toBe("23514");
    expect((await insert("Payroll", "read")).code).toBe("23514");
    expect((await insert("", "read")).code).toBe("23514");
    expect((await insert("tasks", "read")).code).toBe("23505");
  });

  it("고치면 시각이 새로 찍히고, 사람이 지워지면 비고, 회사가 지워지면 줄도 지워진다", async () => {
    const old = `update ${T} set updated_at = '2000-01-01' where organization_id = '${A}'`;
    expect((await as("service_role", "", `${old} returning updated_at > '2020-01-01' as fresh`)).rows).toEqual([{ fresh: true }]);
    expect((await as("service_role", "", `select updated_by, level from ${T} where organization_id = '${A}'`, `delete from auth.users where id = '${ANNA}'`)).rows).toEqual([{ level: "write", updated_by: null }]);
    expect((await as("service_role", "", `select 1 from ${T} where organization_id = '${A}'`, `delete from public.organizations where id = '${A}'`)).rows).toEqual([]);
  });
});
