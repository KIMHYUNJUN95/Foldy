import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 자동화 관제실 점검 수정(2026-12-03, 202612030401) — 표 권한 회수.
 * 문서: docs/engineering/05-rls-permissions.md 「자동화 관제실 점검 수정(2026-12-03)」 · docs/product/36-automation-control.md
 *
 * PGlite 는 이 저장소의 의존성이 아니다 — 설치한 폴더를 `FOLDY_PGLITE_DIR` 로 넘기면 DB 검사가 돈다(없으면 건너뛴다).
 */

const FILE = "202612030401_automation_hardening.sql";
const PATH = join(process.cwd(), "supabase/migrations", FILE);
const SQL = existsSync(PATH) ? readFileSync(PATH, "utf8") : "";
const CODE = SQL.replace(/--.*$/gm, "");
const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;

const TABLES = [
  "automation_jobs",
  "automation_destinations",
  "automation_runs",
  "automation_setting_logs",
  "cleaning_list_assignees",
  "cleaning_list_extra_rooms",
] as const;

describe("자동화 관제실 점검 수정 — 파일", () => {
  it("마이그레이션 파일이 있다", () => {
    expect(SQL.length).toBeGreaterThan(0);
  });

  it("anon · authenticated 의 쓰기 · truncate · references · trigger 를 표 6개에서 회수한다", () => {
    const stmt = CODE.match(/revoke insert, update, delete, truncate, references, trigger([^;]*)from anon, authenticated;/)?.[1] ?? "";
    for (const t of TABLES) expect(stmt, t).toContain(`public.${t}`);
  });

  it("select 도 anon · authenticated 에서 회수한다 — 모든 읽기는 서버(service_role)", () => {
    const stmt = CODE.match(/revoke select([^;]*)from anon, authenticated;/)?.[1] ?? "";
    for (const t of TABLES) expect(stmt, t).toContain(`public.${t}`);
  });

  it("RLS 정책 · grant 는 건드리지 않는다", () => {
    expect(CODE).not.toMatch(/grant /i);
    expect(CODE).not.toMatch(/policy/i);
    expect(CODE).not.toMatch(/disable row level security/i);
  });
});

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

const ORG = "00000000-0000-4000-8000-00000000000a";

/** 적용 전 운영과 같은 권한 모양(Supabase 기본 grant all + 202610060003 · 202610070001 의 grant). 정책은 줄였다. */
const SCHEMA = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role bypassrls; end if;
  end $$;
  grant usage on schema public to anon, authenticated, service_role;
  ${TABLES.map((t) => `create table public.${t} (id uuid primary key default gen_random_uuid(), organization_id uuid not null);`).join("\n  ")}
  ${TABLES.map((t) => `alter table public.${t} enable row level security;`).join("\n  ")}
  ${TABLES.map((t) => `create policy "read" on public.${t} for select to authenticated using (true);`).join("\n  ")}
  grant all on all tables in schema public to anon, authenticated, service_role;
  ${TABLES.map((t) => `insert into public.${t} (organization_id) values ('${ORG}');`).join("\n  ")}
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

/** 한 거래 안에서 해 보고 되돌린다 — 데이터를 바꾸지 않는다. */
async function tryRun(db: Db, role: "anon" | "authenticated" | "service_role", sql: string): Promise<string | null> {
  return asRole(db, role, async () => {
    await db.exec("begin");
    try {
      await db.query(sql);
      return null;
    } catch (error) {
      return (error as { code?: string }).code ?? "unknown";
    } finally {
      await db.exec("rollback");
    }
  });
}

const STATEMENTS = TABLES.flatMap((t) => [
  `select count(*) from public.${t}`,
  `insert into public.${t} (organization_id) values ('${ORG}')`,
  `update public.${t} set organization_id = organization_id`,
  `delete from public.${t}`,
  `truncate public.${t}`,
]);

describe("자동화 관제실 점검 수정 — PGlite(실제 역할)", () => {
  it.runIf(!PGLITE_DIR)("FOLDY_PGLITE_DIR 없음 — DB 검사를 건너뛴 것을 출력에 남긴다", () => {
    process.stderr.write("[automation-hardening] FOLDY_PGLITE_DIR 가 없어 DB 검사를 건너뜁니다.\n");
  });
});

describe.skipIf(!PGLITE_DIR)("자동화 관제실 점검 수정 — PGlite(실제 역할)", () => {
  let db: Db;
  let truncateBefore: string | null = "x";

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    truncateBefore = await tryRun(db, "authenticated", "truncate public.automation_runs");
    await db.exec(SQL);
  });

  it("적용 전에는 로그인한 사람이 실행 기록을 통째로 비울 수 있었다(빈틈 재현)", () => {
    expect(truncateBefore).toBeNull();
  });

  it("적용 뒤 anon · authenticated 는 읽기 · 쓰기 · truncate 모두 권한 오류(42501)", async () => {
    for (const role of ["authenticated", "anon"] as const) {
      for (const sql of STATEMENTS) expect(await tryRun(db, role, sql), `${role}: ${sql}`).toBe("42501");
    }
  });

  it("service_role 은 그대로 읽고 쓴다", async () => {
    for (const sql of STATEMENTS) expect(await tryRun(db, "service_role", sql), sql).toBeNull();
  });

  it("다시 적용해도 같다", async () => {
    await expect(db.exec(SQL)).resolves.toBeDefined();
  });
});
