import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * 0-C-2b-1 Beds24 연결별 동기화 마이그레이션(202612030301) — 0007 · 0009 · 0012 위에 올린다.
 * 앞 절은 파일만, 뒤 절은 **실제 Postgres(PGlite)** 에서 연결별 잠금 · 계정 크레딧 · env 상태 복사 · 조건부 백필을 돌린다.
 *
 *   FOLDY_PGLITE_DIR=/path/to/pglite-install npx vitest run src/lib/__tests__/beds24-per-connection-sync-sql.test.ts
 */

const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;
const read = (name: string) => readFileSync(join(process.cwd(), "supabase/migrations", name), "utf8");
const FILE = "202612030301_beds24_per_connection_sync.sql";
const raw = read(FILE);
const sql = raw.replace(/--.*$/gm, "");

describe("202612030301 파일 — PGlite 없이", () => {
  it("머리 주석: 적용 순서 · 되돌리기 · 앱 쪽 1회 단계 · 'main' 은퇴는 2b-2", () => {
    const head = raw.slice(0, raw.indexOf("\n\n-- ----"));
    expect(head).toMatch(/적용 순서/);
    expect(head).toMatch(/되돌리기/);
    expect(head).toContain("POST /api/beds24/adopt-env");
    expect(head).toMatch(/0-C-2b-2/);
  });

  it("회사 id 를 박지 않는다(uuid 글자 없음) · 표를 지우지 않는다", () => {
    expect(sql).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    expect(sql).not.toMatch(/drop (table|function)|delete from/i);
  });

  it("새 함수 셋: security invoker · search_path='' · 실행은 service_role 만", () => {
    for (const sig of [
      "beds24_try_integration_lock(uuid, text, text, integer, text)",
      "beds24_record_account_credit_for(text, uuid, timestamptz, text, jsonb)",
      "beds24_adopt_env_state(uuid, uuid)",
    ]) {
      expect(sql).toContain(`revoke all on function public.${sig} from public, anon, authenticated;`);
      expect(sql).toContain(`grant execute on function public.${sig} to service_role;`);
    }
    for (const name of ["beds24_try_integration_lock", "beds24_record_account_credit_for", "beds24_adopt_env_state"]) {
      const body = sql.slice(sql.indexOf(`create or replace function public.${name}(`));
      expect(body.slice(0, body.indexOf("as $$")), name).toMatch(/security invoker\s+set search_path = ''/);
    }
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
  create function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null)
  returns uuid language sql as $f$ insert into vault.secrets (name, description, secret) values (new_name, new_description, new_secret) returning id $f$;
  create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null, new_key_id uuid default null)
  returns void language sql as $f$ update vault.secrets set secret = coalesce(new_secret, secret) where id = secret_id $f$;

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
  create table public.beds24_sync_state (
    id boolean primary key default true,
    last_modified_cursor timestamptz,
    last_full_sweep_at timestamptz,
    updated_at timestamptz not null default now(),
    constraint beds24_sync_state_single_row check (id)
  );
  insert into public.beds24_sync_state (id, last_modified_cursor, last_full_sweep_at)
    values (true, '2026-12-01T00:00:00Z', '2026-11-30T00:00:00Z');
  insert into public.beds24_sync_locks (name, expires_at, reason, metadata) values
    ('account_credit', now() + interval '10 minutes', null, '{"remaining": 700}'::jsonb),
    ('api_cooldown', now() + interval '5 minutes', 'rate_limit', '{}'::jsonb),
    ('rates_sync', now() + interval '5 minutes', null, '{}'::jsonb);
`;

describe.skipIf(!PGLITE_DIR)("202612030301 Beds24 연결별 동기화 — PGlite", () => {
  let db: Db;

  async function asRole<T>(role: string, fn: () => Promise<T>): Promise<T> {
    await db.exec(`set role ${role};`);
    try {
      return await fn();
    } finally {
      await db.exec(`reset role;`);
    }
  }
  async function errorOf(p: Promise<unknown>): Promise<string> {
    try {
      await p;
      return "";
    } catch (e) {
      return (e as Error).message;
    }
  }
  async function addConnection(org: string, purpose: string, account: string, status = "connected", metadata = "{}"): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `insert into public.organization_integrations (organization_id, provider, purpose, method, status, external_account_id, metadata)
       values ($1, 'beds24', $2, 'invite_code', $3, $4, $5::jsonb) returning id`,
      [org, purpose, status, account, metadata],
    );
    return rows[0].id;
  }
  const lockRows = () =>
    db.query<{ name: string; integration_id: string | null }>(`select name, integration_id from public.beds24_sync_locks order by name`);

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    await db.exec(read("202612020007_organization_settings.sql"));
    await db.exec(`insert into public.organizations values ('${ORG_A}', 'A'), ('${ORG_B}', 'B');`);
    await db.exec(read("202612020009_organization_integrations.sql"));
    await db.exec(read("202612020012_beds24_integration.sql"));
    await db.exec(raw);
    await db.exec(raw); // 두 번 올려도 같다
    // Supabase 의 service_role 은 표 권한을 기본으로 가진다(흉내).
    await db.exec(`grant all on all tables in schema public to service_role;`);
  });

  beforeEach(async () => {
    await db.exec(`delete from public.beds24_integration_sync_state; delete from public.beds24_sync_locks where integration_id is not null;
      delete from public.organization_integrations; delete from public.organization_settings;`);
  });

  it("env 에서 넘어온 연결이 없으면 백필은 아무것도 안 한다 · 옛 줄 그대로", async () => {
    await db.exec(raw);
    expect((await db.query(`select * from public.beds24_integration_sync_state`)).rows).toEqual([]);
    expect((await lockRows()).rows).toEqual([
      { name: "account_credit", integration_id: null },
      { name: "api_cooldown", integration_id: null },
      { name: "rates_sync", integration_id: null },
    ]);
  });

  it("연결별 잠금: 이름 '<작업>:<id>' · 살아 있으면 못 가져감 · 만료면 가져감 · 연결 지우면 같이 지워짐", async () => {
    const id = await addConnection(ORG_B, "reservations", "5001");
    const take = () =>
      asRole("service_role", () =>
        db.query<{ ok: boolean }>(`select public.beds24_try_integration_lock($1, 'rates_sync', 'test', 60000, 'L1') as ok`, [id]),
      );
    expect((await take()).rows[0].ok).toBe(true);
    expect((await take()).rows[0].ok).toBe(false);
    expect((await lockRows()).rows).toContainEqual({ name: `rates_sync:${id}`, integration_id: id });
    // 옛 env 잠금 줄과 섞이지 않는다
    expect((await lockRows()).rows).toContainEqual({ name: "rates_sync", integration_id: null });
    await db.exec(`update public.beds24_sync_locks set expires_at = now() - interval '1 second' where name = 'rates_sync:${id}'`);
    expect((await take()).rows[0].ok).toBe(true);
    await db.exec(`delete from public.organization_integrations where id = '${id}'`);
    expect((await lockRows()).rows.some((r) => r.integration_id === id)).toBe(false);
  });

  it("연결판 계정 크레딧: 'account_credit:<id>' 줄 · 이름 짝이 틀리면 오류 · 없는 연결은 조용히 끝", async () => {
    const id = await addConnection(ORG_B, "reservations", "5002");
    const record = (name: string, integration: string | null, remaining: number) =>
      asRole("service_role", () =>
        db.query(`select public.beds24_record_account_credit_for($1, $2, now() + interval '5 minutes', 'test', $3::jsonb)`, [
          name,
          integration,
          JSON.stringify({ remaining }),
        ]),
      );
    await record(`account_credit:${id}`, id, 500);
    const row = await db.query<{ integration_id: string; remaining: number }>(
      `select integration_id, (metadata->>'remaining')::int as remaining from public.beds24_sync_locks where name = $1`,
      [`account_credit:${id}`],
    );
    expect(row.rows).toEqual([{ integration_id: id, remaining: 500 }]);
    await record(`account_credit:${id}`, id, 400); // 같은 창 · 더 작음 → 갱신
    expect(
      (await db.query<{ r: number }>(`select (metadata->>'remaining')::int as r from public.beds24_sync_locks where name = $1`, [`account_credit:${id}`]))
        .rows[0].r,
    ).toBe(400);
    expect(await errorOf(record("account_credit", id, 1))).toMatch(/account_credit:<integration id>/);
    expect(await errorOf(record(`account_credit:${id}`, null, 1))).toMatch(/without integration/);
    const gone = "dddddddd-0000-4000-8000-000000000009";
    expect(await errorOf(record(`account_credit:${gone}`, gone, 1))).toBe("");
    expect((await lockRows()).rows.some((r) => r.name.endsWith(gone))).toBe(false);
  });

  it("옛 3인자 함수는 'account_credit' 그대로(위임) — env 경로 무변화", async () => {
    await db.exec(`update public.beds24_sync_locks set expires_at = now() + interval '10 minutes', metadata = '{"remaining": 700}' where name = 'account_credit'`);
    await asRole("service_role", () =>
      db.query(`select public.beds24_record_account_credit(now() + interval '10 minutes', 'env', '{"remaining": 650}'::jsonb)`),
    );
    const env = await db.query<{ r: number; integration_id: string | null }>(
      `select (metadata->>'remaining')::int as r, integration_id from public.beds24_sync_locks where name = 'account_credit'`,
    );
    expect(env.rows).toEqual([{ r: 650, integration_id: null }]);
  });

  it("env 상태 복사: 커서 · 쿨다운 · 계정 크레딧 복사, 대체 스위치 켬, 다시 불러도 같다, 옛 줄은 그대로", async () => {
    const id = await addConnection(ORG_A, "reservations", "5003");
    const adopt = () =>
      asRole("service_role", () =>
        db.query<{ r: { cursorCopied: number; locksCopied: number } }>(`select public.beds24_adopt_env_state($1, $2) as r`, [ORG_A, id]),
      );
    expect((await adopt()).rows[0].r).toEqual({ cursorCopied: 1, locksCopied: 2 });
    expect((await adopt()).rows[0].r).toEqual({ cursorCopied: 0, locksCopied: 0 });
    const state = await db.query<{ organization_id: string; c: string; s: string }>(
      `select organization_id, bookings_modified_cursor::text as c, last_full_sweep_at::text as s from public.beds24_integration_sync_state where integration_id = $1`,
      [id],
    );
    expect(state.rows).toHaveLength(1);
    expect(state.rows[0].organization_id).toBe(ORG_A);
    expect(new Date(state.rows[0].c).toISOString()).toBe("2026-12-01T00:00:00.000Z");
    const locks = (await lockRows()).rows;
    expect(locks).toContainEqual({ name: `api_cooldown:${id}`, integration_id: id });
    expect(locks).toContainEqual({ name: `account_credit:${id}`, integration_id: id });
    expect(locks).not.toContainEqual({ name: `rates_sync:${id}`, integration_id: id });
    expect(locks).toContainEqual({ name: "api_cooldown", integration_id: null });
    const settings = await db.query<{ f: boolean }>(
      `select guest_messages_fallback_to_primary as f from public.organization_settings where organization_id = $1`,
      [ORG_A],
    );
    expect(settings.rows).toEqual([{ f: true }]);
    expect((await db.query(`select * from public.beds24_sync_state`)).rows).toHaveLength(1);
  });

  it("대체 스위치는 처음 옮길 때만 켠다 — 그 뒤 사람이 끈 값을 다시 부르기가 덮지 않는다", async () => {
    const id = await addConnection(ORG_A, "reservations", "5004");
    const adopt = () => asRole("service_role", () => db.query(`select public.beds24_adopt_env_state($1, $2)`, [ORG_A, id]));
    await adopt();
    await db.query(`update public.organization_settings set guest_messages_fallback_to_primary = false where organization_id = $1`, [ORG_A]);
    await adopt();
    const settings = await db.query<{ f: boolean }>(
      `select guest_messages_fallback_to_primary as f from public.organization_settings where organization_id = $1`,
      [ORG_A],
    );
    expect(settings.rows).toEqual([{ f: false }]);
  });

  it("env 상태 복사: 다른 회사 · 끊긴 줄 · 손님 메시지 연결이면 거절", async () => {
    const other = await addConnection(ORG_B, "reservations", "5004");
    const gm = await addConnection(ORG_A, "guest_messages", "5005");
    const off = await addConnection(ORG_A, "reservations", "5006", "disconnected");
    for (const [org, id] of [[ORG_A, other], [ORG_A, gm], [ORG_A, off]] as const) {
      expect(
        await errorOf(asRole("service_role", () => db.query(`select public.beds24_adopt_env_state($1, $2)`, [org, id]))),
      ).toMatch(/no live beds24 reservations connection/);
    }
    expect((await db.query(`select * from public.beds24_integration_sync_state`)).rows).toEqual([]);
  });

  it("조건부 백필: imported_from_env 줄이 정확히 하나면 다시 적용할 때 복사한다(두 줄이면 안 함)", async () => {
    const id = await addConnection(ORG_A, "reservations", "5007", "connected", '{"imported_from_env": true}');
    await db.exec(raw);
    const state = await db.query<{ integration_id: string }>(`select integration_id from public.beds24_integration_sync_state`);
    expect(state.rows).toEqual([{ integration_id: id }]);

    await db.exec(`delete from public.beds24_integration_sync_state;`);
    await addConnection(ORG_B, "reservations", "5008", "connected", '{"imported_from_env": true}');
    await db.exec(raw);
    expect((await db.query(`select * from public.beds24_integration_sync_state`)).rows).toEqual([]);
  });

  it("authenticated · anon 은 새 함수를 부를 수 없다", async () => {
    const id = await addConnection(ORG_A, "reservations", "5009");
    for (const role of ["authenticated", "anon"]) {
      expect(
        await errorOf(asRole(role, () => db.query(`select public.beds24_try_integration_lock($1, 'x', 'y', 1000, 'z')`, [id]))),
      ).toMatch(/permission denied/);
      expect(await errorOf(asRole(role, () => db.query(`select public.beds24_adopt_env_state($1, $2)`, [ORG_A, id])))).toMatch(
        /permission denied/,
      );
    }
  });
});
