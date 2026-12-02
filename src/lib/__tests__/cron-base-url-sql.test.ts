import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 크론 주소 마이그레이션(202612020002, PMS 0-A ②)을 **실제 Postgres(PGlite)** 에 두 번 올려 돌린다.
 * Vault · pg_net · pg_cron 은 이 검사에 필요한 모양만 흉내 낸다.
 *
 *   FOLDY_PGLITE_DIR=/tmp/pg npx vitest run src/lib/__tests__/cron-base-url-sql.test.ts
 */

const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;
const FILE = "202612020002_cron_base_url_vault.sql";
const LEGACY = "https://legacy.example.test";
const BASE = "https://ops.example.test";

const read = (name: string) => readFileSync(join(process.cwd(), "supabase/migrations", name), "utf8");

describe("크론 주소 마이그레이션 파일 — PGlite 없이", () => {
  const sql = read(FILE).replace(/--.*$/gm, "");

  it("크론 작업 · 비밀값을 만들거나 바꾸지 않는다", () => {
    expect(sql).not.toMatch(/cron\.(un)?schedule/);
    expect(sql).not.toMatch(/vault\.(create|update)_secret/);
    expect(sql).not.toMatch(/drop function/i);
  });

  it("security definer · search_path 고정 · service_role 만 실행", () => {
    expect(sql).toMatch(/function public\.app_cron_base_url\(\)[\s\S]*?security definer\s+set search_path = ''/);
    expect(sql).toMatch(/revoke all on function public\.app_cron_base_url\(\) from public, anon, authenticated;/);
    expect(sql).toMatch(/grant execute on function public\.app_cron_base_url\(\) to service_role;/);
    expect(sql).not.toMatch(/to (anon|authenticated)/);
  });
});

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

const SCHEMA = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
  end $$;

  create schema vault;
  create table vault.secrets (name text primary key, secret text not null);
  create view vault.decrypted_secrets as select name, secret as decrypted_secret from vault.secrets;

  create schema net;
  create table net.calls (url text, headers jsonb);
  create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds integer)
  returns bigint language sql as $f$ insert into net.calls values (url, headers) returning 1::bigint $f$;

  create schema cron;
  create table cron.job (jobid serial primary key, jobname text unique, schedule text, command text);
  insert into cron.job (jobname, schedule, command) values
    ('beds24-tick', '* * * * *', 'select public.beds24_tick_if_needed()'),
    ('automation-tick', '* * * * *', 'select public.automation_tick_if_needed()'),
    ('ops-stats-tick', '* * * * *', 'select public.ops_stats_tick_if_needed()'),
    ('task-report-tick', '* * * * *', 'select public.task_report_tick_if_needed()');

  create table public.beds24_sync_locks (name text primary key, expires_at timestamptz);
  create table public.beds24_price_jobs (status text, started_at timestamptz);
  create table public.beds24_deferred_refreshes (attempts integer);
  create table public.automation_jobs (
    organization_id uuid, enabled boolean, next_wake_at timestamptz, job_key text, event_cursor timestamptz
  );
  create table public.reservations (organization_id uuid, updated_at timestamptz);
  create table public.ops_stats_months (dirty boolean);
  create table public.task_report_schedules (status text, send_at timestamptz, claimed_at timestamptz);

  insert into public.beds24_price_jobs values ('queued', null);
  insert into public.automation_jobs values (gen_random_uuid(), true, now() - interval '1 minute', 'daily', null);
  insert into public.ops_stats_months values (true);
  insert into public.task_report_schedules values ('scheduled', now() - interval '1 minute', null);
`;

const TICKS = [
  ["beds24_tick_if_needed", "beds24_tick_token", "beds24_tick_url", "/api/beds24/tick"],
  ["automation_tick_if_needed", "automation_tick_token", "automation_tick_url", "/api/automation/tick"],
  ["ops_stats_tick_if_needed", "beds24_tick_token", "ops_stats_tick_url", "/api/ops/stats-tick"],
  ["task_report_tick_if_needed", "task_report_tick_token", "task_report_tick_url", "/api/tasks/report-tick"],
] as const;

describe.skipIf(!PGLITE_DIR)("크론 주소 DB 함수 — PGlite", () => {
  let db: Db;
  let jobsBefore: unknown[];

  const setSecret = (name: string, value: string | null) =>
    value === null
      ? db.query("delete from vault.secrets where name = $1", [name])
      : db.query(
          "insert into vault.secrets values ($1, $2) on conflict (name) do update set secret = excluded.secret",
          [name, value],
        );
  const baseUrl = async () =>
    (await db.query<{ v: string | null }>("select public.app_cron_base_url() as v")).rows[0].v;

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    jobsBefore = (await db.query("select * from cron.job order by jobid")).rows;
    await db.exec(read(FILE));
    await db.exec(read(FILE));
  });

  it("크론 작업은 이름 · 일정 · 본문 · jobid 그대로", async () => {
    expect((await db.query("select * from cron.job order by jobid")).rows).toEqual(jobsBefore);
  });

  const fire = async (fn: string) => {
    await db.query("delete from net.calls");
    const r = (await db.query<{ r: string }>(`select public.${fn}() as r`)).rows[0].r;
    const urls = (await db.query<{ url: string }>("select url from net.calls")).rows.map((row) => row.url);
    return { r, urls };
  };

  it("app_cron_base_url — 없거나 비면 null, 있으면 앞뒤 공백 · 끝 / 뗀 값", async () => {
    await setSecret("app_cron_base_url", null);
    expect(await baseUrl()).toBeNull();
    await setSecret("app_cron_base_url", "  ");
    expect(await baseUrl()).toBeNull();
    await setSecret("app_cron_base_url", "/");
    expect(await baseUrl()).toBeNull();
    await setSecret("app_cron_base_url", ` ${BASE}// `);
    expect(await baseUrl()).toBe(BASE);
    await setSecret("app_cron_base_url", null);
  });

  it("기본 주소 없음 — 작업별 옛 주소를 그대로 부른다(적용 직후 동작 변화 0)", async () => {
    for (const [fn, token, legacyName, path] of TICKS) {
      await setSecret(token, "t".repeat(64));
      await setSecret(legacyName, `${LEGACY}${path}?keep=1`);
      expect(await fire(fn)).toEqual({ r: "fired", urls: [`${LEGACY}${path}?keep=1`] });
    }
  });

  it("기본 주소도 옛 주소도 없음 — 예전처럼 not_configured, 부르지 않음", async () => {
    for (const [fn, , legacyName] of TICKS) {
      await setSecret(legacyName, null);
      expect(await fire(fn)).toEqual({ r: "not_configured", urls: [] });
    }
  });

  it("기본 주소가 있으면 4개 모두 그 값 + 경로(옛 주소보다 먼저)", async () => {
    await setSecret("app_cron_base_url", `${BASE}/`);
    for (const [fn, , legacyName, path] of TICKS) {
      await setSecret(legacyName, `${LEGACY}${path}`);
      expect(await fire(fn)).toEqual({ r: "fired", urls: [`${BASE}${path}`] });
      await setSecret(legacyName, null);
      expect(await fire(fn)).toEqual({ r: "fired", urls: [`${BASE}${path}`] });
    }
    await setSecret("app_cron_base_url", null);
  });

  it("토큰이 없으면 부르지 않는다(not_configured)", async () => {
    await setSecret("app_cron_base_url", BASE);
    for (const [fn, token] of TICKS) {
      await setSecret(token, null);
      expect(await fire(fn)).toEqual({ r: "not_configured", urls: [] });
    }
    await setSecret("app_cron_base_url", null);
  });

  it("anon · authenticated 는 실행할 수 없고 service_role 은 된다", async () => {
    const rows = (
      await db.query<{ anon: boolean; auth: boolean; svc: boolean }>(`
        select has_function_privilege('anon', 'public.app_cron_base_url()', 'execute') as anon,
               has_function_privilege('authenticated', 'public.app_cron_base_url()', 'execute') as auth,
               has_function_privilege('service_role', 'public.app_cron_base_url()', 'execute') as svc`)
    ).rows[0];
    expect(rows).toEqual({ anon: false, auth: false, svc: true });
  });
});
