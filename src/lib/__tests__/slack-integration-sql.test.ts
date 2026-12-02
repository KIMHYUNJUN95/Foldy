import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * 0-A-2 Slack 마이그레이션(202612020011) — 같은 워크스페이스(team)는 살아 있는 연결 한 회사만.
 * 앞 절은 파일만, 뒤 절은 실제 Postgres(PGlite)에 0009 → 0011 을 올려 본다.
 *   FOLDY_PGLITE_DIR=/path/to/pglite-install npx vitest run src/lib/__tests__/slack-integration-sql.test.ts
 */

const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;
const read = (name: string) => readFileSync(join(process.cwd(), "supabase/migrations", name), "utf8");
const FILE = "202612020011_slack_integration.sql";
const body = read(FILE).replace(/--.*$/gm, "");

describe("0011 파일 — PGlite 없이", () => {
  it("부분 유니크 색인 하나만 만든다(표 · 함수 · 권한 변화 없음)", () => {
    expect(body).toMatch(/create unique index if not exists organization_integrations_slack_team_uidx/);
    expect(body).toMatch(/where provider = 'slack' and purpose = 'workspace' and status <> 'disconnected' and external_account_id is not null/);
    expect(body).not.toMatch(/\b(create|alter|drop) (table|function|policy)\b/i);
    expect(body).not.toMatch(/\bgrant\b|\brevoke\b/i);
  });
  it("머리말에 되돌리기가 있다", () => {
    expect(read(FILE)).toMatch(/drop index if exists public\.organization_integrations_slack_team_uidx/);
  });
});

type Db = { query: (sql: string) => Promise<{ rows: unknown[] }>; exec: (sql: string) => Promise<unknown> };

const SCHEMA = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role bypassrls; end if;
  end $$;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $f$ select null::uuid $f$;
  create schema vault;
  create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, description text, secret text not null);
  create view vault.decrypted_secrets as select id, name, description, secret as decrypted_secret from vault.secrets;
  create function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null)
  returns uuid language sql as $f$ insert into vault.secrets (name, description, secret) values (new_name, new_description, new_secret) returning id $f$;
  create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null, new_key_id uuid default null)
  returns void language sql as $f$ update vault.secrets set secret = coalesce(new_secret, secret) where id = secret_id $f$;
  create table public.organizations (id uuid primary key, name text);
  create function public.set_updated_at() returns trigger language plpgsql as $f$ begin new.updated_at = now(); return new; end $f$;
  create table public.organization_settings (organization_id uuid primary key references public.organizations(id) on delete cascade,
    created_at timestamptz not null default now(), updated_at timestamptz not null default now());
  create function public.capability_organization_ids(target_capability text) returns uuid[] language sql stable as $f$ select '{}'::uuid[] $f$;
`;

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";

describe.skipIf(!PGLITE_DIR)("0011 — PGlite", () => {
  let db: Db;
  const insert = (org: string, team: string | null, status = "connected", method = "oauth") =>
    db.exec(`insert into public.organization_integrations (organization_id, provider, purpose, method, status, external_account_id)
      values ('${org}', 'slack', 'workspace', '${method}', '${status}', ${team === null ? "null" : `'${team}'`})`);
  const errorOf = async (p: Promise<unknown>) => {
    try {
      await p;
      return "";
    } catch (e) {
      return (e as Error).message;
    }
  };

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    await db.exec(`insert into public.organizations values ('${A}', 'A'), ('${B}', 'B')`);
    await db.exec(read("202612020009_organization_integrations.sql"));
    await db.exec(read(FILE));
    await db.exec(read(FILE)); // 두 번 올려도 같은 결과
  });

  beforeEach(async () => {
    await db.exec(`delete from public.organization_integrations`);
  });

  it("다른 회사가 같은 team 으로 살아 있는 연결을 만들면 23505", async () => {
    await insert(A, "T1");
    expect(await errorOf(insert(B, "T1"))).toMatch(/organization_integrations_slack_team_uidx|duplicate key/);
  });

  it("다른 team 은 괜찮다 · 끊긴 줄은 막지 않는다", async () => {
    await insert(A, "T1");
    await insert(B, "T2");
    await db.exec(`update public.organization_integrations set status = 'disconnected' where organization_id = '${A}'`);
    await db.exec(`delete from public.organization_integrations where organization_id = '${B}'`);
    await insert(B, "T1");
    const { rows } = await db.query(`select count(*)::int as n from public.organization_integrations where external_account_id = 'T1'`);
    expect(rows[0]).toEqual({ n: 2 });
  });

  it("웹훅 방식(team 없음)은 여러 회사가 있어도 된다", async () => {
    await insert(A, null, "connected", "webhook");
    await insert(B, null, "connected", "webhook");
  });

  it("끊긴 줄을 다시 살리면서 겹치면 막는다(update 도 검사)", async () => {
    await insert(A, "T1", "disconnected");
    await insert(B, "T1");
    expect(await errorOf(db.exec(`update public.organization_integrations set status = 'connected' where organization_id = '${A}'`))).toMatch(
      /duplicate key|slack_team_uidx/,
    );
  });
});
