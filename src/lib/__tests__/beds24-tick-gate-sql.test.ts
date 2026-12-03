import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * PMS 0-C-2b-2 마지막 수정 2 — pg_cron Beds24 틱 판단(202612030402)이 앱 `planPriceJobOrganizations` 와 같은 기준인지.
 * 앞 절은 파일만, 뒤 절은 실제 Postgres(PGlite)에서 옛 판단(202612020002)과 새 판단을 같은 상황에 돌려 비교한다.
 *
 *   FOLDY_PGLITE_DIR=/path/to/pglite-install npx vitest run src/lib/__tests__/beds24-tick-gate-sql.test.ts
 */

const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;
const read = (name: string) => readFileSync(join(process.cwd(), "supabase/migrations", name), "utf8");
const FILE = "202612030402_beds24_tick_gate_per_connection.sql";
const raw = read(FILE);
const sql = raw.replace(/--.*$/gm, "");

describe("202612030402 파일 — PGlite 없이", () => {
  it("함수 하나만 create or replace · 회사 id 없음 · 표 안 바꿈 · 권한은 service_role 만 · 되돌리기 안내", () => {
    expect(sql.match(/create or replace function/g)).toHaveLength(1);
    expect(sql).toContain("create or replace function public.beds24_tick_if_needed()");
    expect(sql).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    expect(sql).not.toMatch(/create table|alter table|drop |delete from|insert into|update public/i);
    expect(sql).toContain("revoke all on function public.beds24_tick_if_needed() from public, anon, authenticated;");
    expect(sql).toContain("grant execute on function public.beds24_tick_if_needed() to service_role;");
    expect(raw).toMatch(/되돌리기/);
  });
});

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";

const SCHEMA = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role bypassrls; end if;
  end $$;
  create schema auth;
  create table auth.users (id uuid primary key);
  create or replace function auth.uid() returns uuid language sql stable as
    $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
  grant usage on schema public, auth to anon, authenticated, service_role;
  create schema vault;
  create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, description text, secret text not null);
  create view vault.decrypted_secrets as select id, name, description, secret as decrypted_secret from vault.secrets;
  create schema net;
  create table net.calls (url text, headers jsonb);
  create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds integer) returns bigint
    language sql as $f$ insert into net.calls values (url, headers) returning 1::bigint $f$;
  insert into vault.secrets (name, secret) values ('beds24_tick_url', 'https://app.test/api/beds24/tick'), ('beds24_tick_token', 'tok');

  create table public.organizations (id uuid primary key, name text);
  create function public.set_updated_at() returns trigger language plpgsql as $f$ begin new.updated_at = now(); return new; end $f$;
  create function public.current_user_active_organization_ids() returns uuid[] language sql stable as $f$ select '{}'::uuid[] $f$;
  create function public.capability_organization_ids(target_capability text) returns uuid[] language sql stable as $f$ select '{}'::uuid[] $f$;
  create table public.beds24_credit_usage (
    id bigint generated always as identity primary key,
    called_at timestamptz not null default now(),
    organization_id uuid references public.organizations(id) on delete cascade,
    credential_key text not null default 'main',
    feature text not null,
    action text not null
  );
  create table public.beds24_sync_locks (
    name text primary key,
    locked_by text,
    locked_at timestamptz not null default now(),
    expires_at timestamptz not null,
    reason text,
    metadata jsonb not null default '{}'::jsonb,
    updated_at timestamptz not null default now()
  );
  create table public.beds24_sync_state (id boolean primary key default true);
  create table public.beds24_price_jobs (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    status text not null default 'queued',
    started_at timestamptz,
    created_at timestamptz not null default now()
  );
  create table public.beds24_deferred_refreshes (
    external_property_id text primary key,
    organization_id uuid not null references public.organizations(id) on delete cascade,
    attempts integer not null default 0
  );
`;

describe.skipIf(!PGLITE_DIR)("202612030402 Beds24 틱 판단 — PGlite", () => {
  let db: Db;

  const gate = async () => (await db.query<{ r: string }>(`select public.beds24_tick_if_needed() as r`)).rows[0].r;
  async function connect(org: string, status: string): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `insert into public.organization_integrations (organization_id, provider, purpose, method, status, external_account_id)
       values ($1, 'beds24', 'reservations', 'invite_code', $2, $3) returning id`,
      [org, status, `acct-${org.slice(0, 4)}-${status}`],
    );
    return rows[0].id;
  }
  const job = (org: string) => db.query(`insert into public.beds24_price_jobs (organization_id) values ($1)`, [org]);
  const cool = (name: string) =>
    db.query(`insert into public.beds24_sync_locks (name, expires_at) values ($1, now() + interval '5 minutes')
              on conflict (name) do update set expires_at = excluded.expires_at`, [name]);

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    await db.exec(read("202612020007_organization_settings.sql"));
    await db.exec(`insert into public.organizations values ('${ORG_A}', 'A'), ('${ORG_B}', 'B');`);
    await db.exec(read("202612020009_organization_integrations.sql"));
    await db.exec(read("202612020012_beds24_integration.sql"));
    await db.exec(read("202612020002_cron_base_url_vault.sql"));
  });

  beforeEach(async () => {
    await db.exec(`delete from public.beds24_price_jobs; delete from public.beds24_deferred_refreshes;
      delete from public.beds24_sync_locks; delete from public.organization_integrations; delete from net.calls;`);
    await db.exec(read("202612020002_cron_base_url_vault.sql"));
  });

  it("옛 판단의 문제(고치기 전): 한 연결의 쿨다운이 전역이 아니어도 · 다시 연결 필요 회사 작업이 매분 틱을 부른다", async () => {
    // 다시 연결 필요 회사의 작업만 있음 → 옛 판단은 'fired'(앱은 그 회사를 건너뛰니 헛 호출)
    await connect(ORG_B, "needs_reconnect");
    await job(ORG_B);
    expect(await gate()).toBe("fired");
  });

  describe("새 판단", () => {
    beforeEach(async () => {
      await db.exec(raw);
    });

    it("다시 연결 필요 회사의 작업만 → idle(틱을 부르지 않음)", async () => {
      await connect(ORG_B, "needs_reconnect");
      await job(ORG_B);
      expect(await gate()).toBe("idle");
      expect((await db.query(`select * from net.calls`)).rows).toHaveLength(0);
    });

    it("A 연결 쿨다운이어도 B 연결이 쉬지 않으면 fired — 옛 전역 api_cooldown 은 보지 않는다(연결이 있으면)", async () => {
      const a = await connect(ORG_A, "connected");
      const b = await connect(ORG_B, "error");
      await job(ORG_A);
      await job(ORG_B);
      await cool(`api_cooldown:${a}`);
      await cool("api_cooldown");
      expect(await gate()).toBe("fired");
      await cool(`api_cooldown:${b}`);
      expect(await gate()).toBe("cooldown");
    });

    it("연결 없는 회사(기본 회사 env · 앱이 끝낼 회사)는 env 쿨다운으로 판단", async () => {
      await job(ORG_A);
      expect(await gate()).toBe("fired");
      await cool("api_cooldown");
      expect(await gate()).toBe("cooldown");
    });

    it("끊긴 연결만 있는 회사 = 연결 없음과 같다", async () => {
      await connect(ORG_A, "disconnected");
      await job(ORG_A);
      expect(await gate()).toBe("fired");
    });

    it("미뤄 둔 재조회가 있으면 쿨다운이어도 fired(앱 틱과 같다) · 5번 넘긴 줄은 세지 않음", async () => {
      const a = await connect(ORG_A, "connected");
      await job(ORG_A);
      await cool(`api_cooldown:${a}`);
      await db.exec(`insert into public.beds24_deferred_refreshes values ('P9', '${ORG_A}', 5)`);
      expect(await gate()).toBe("cooldown");
      await db.exec(`insert into public.beds24_deferred_refreshes values ('P1', '${ORG_A}', 0)`);
      expect(await gate()).toBe("fired");
    });

    it("멈춘 processing(15분 넘음)도 센다 · 틱 잠금이면 busy · 할 일 없으면 idle", async () => {
      expect(await gate()).toBe("idle");
      await db.query(`insert into public.beds24_price_jobs (organization_id, status, started_at) values ($1, 'processing', now() - interval '20 minutes')`, [ORG_A]);
      expect(await gate()).toBe("fired");
      await cool("beds24_tick");
      expect(await gate()).toBe("busy");
    });

    it("부르는 모양은 그대로 — 옛 주소 · Bearer 토큰", async () => {
      await job(ORG_A);
      await gate();
      const calls = (await db.query<{ url: string; headers: Record<string, string> }>(`select * from net.calls`)).rows;
      expect(calls).toEqual([{ url: "https://app.test/api/beds24/tick", headers: { "Content-Type": "application/json", Authorization: "Bearer tok" } }]);
    });
  });
});
