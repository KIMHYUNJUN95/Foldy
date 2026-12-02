import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { BEDS24_CREDENTIAL_KEY_PATTERN, BEDS24_SECRET_PURPOSES } from "@/lib/beds24/integration-rules";
import { isOrgSecretPurpose } from "@/lib/org-integration-rules";
import { NEW_ORG_SETTINGS, orgSettingsFromRow, type OrgSettingsRow } from "@/lib/org-settings-model";

/**
 * 0-C-1 Beds24 회사별 연결 마이그레이션(202612020012) — 0009 공용 연동 표 위에 올린다.
 * 앞 절은 파일만, 뒤 절은 **실제 Postgres(PGlite)** 에서 유니크 · 다른 회사 가드 · 권한 · 격리를 돌린다.
 *
 *   FOLDY_PGLITE_DIR=/path/to/pglite-install npx vitest run src/lib/__tests__/beds24-integration-sql.test.ts
 */

const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;
const SETTINGS_FILE = "202612020007_organization_settings.sql";
const BASE_FILE = "202612020009_organization_integrations.sql";
const FILE = "202612020012_beds24_integration.sql";
const read = (name: string) => readFileSync(join(process.cwd(), "supabase/migrations", name), "utf8");
const raw = read(FILE);
const sql = raw.replace(/--.*$/gm, "");

describe("0012 마이그레이션 파일 — PGlite 없이", () => {
  it("머리 주석: 목적 · 되돌리기 · 0-C-2 경계 · 운영 적용 전", () => {
    const head = raw.slice(0, raw.indexOf("\n\n-- ----"));
    expect(head).toMatch(/되돌리기/);
    expect(head).toMatch(/0-C-2/);
    expect(head).toMatch(/운영 적용 전/);
    expect(head).toMatch(/env/);
    expect(head).toContain("select distinct credential_key from public.beds24_credit_usage;");
  });

  it("크레딧 열쇠 check 는 한 번에 거는 add constraint(not valid + validate 아님)", () => {
    expect(sql).not.toMatch(/not valid|validate constraint/i);
  });

  it("표 · 함수를 지우지 않는다(되돌리기 SQL 은 주석 안에만)", () => {
    expect(sql).not.toMatch(/drop (table|function)/i);
  });

  it("크레딧 기록 열쇠 정규식 = TS 상수", () => {
    const m = sql.match(/constraint beds24_credit_usage_credential_key_check\s+check \(credential_key = 'main' or credential_key ~ '([^']+)'\)/);
    expect(m?.[1]).toBe(BEDS24_CREDENTIAL_KEY_PATTERN.source);
  });

  it("다른 회사 가드 함수: security definer · search_path='' · 실행 회수 · grant 없음", () => {
    const body = sql.slice(sql.indexOf("create or replace function public.organization_integrations_beds24_account_guard()"));
    expect(body.slice(0, body.indexOf("as $"))).toMatch(/returns trigger[\s\S]*security definer\s+set search_path = ''/);
    expect(sql).toContain("revoke all on function public.organization_integrations_beds24_account_guard() from public, anon, authenticated;");
    expect(sql).not.toMatch(/grant [^;]*organization_integrations_beds24_account_guard/);
  });

  it("연결별 동기화 상태 표: RLS 켬 · 정책 없음 · service_role 만", () => {
    expect(sql).toMatch(/alter table public\.beds24_integration_sync_state enable row level security;/);
    expect(sql).toContain("revoke all on table public.beds24_integration_sync_state from public, anon, authenticated;");
    expect(sql).toContain("grant all on table public.beds24_integration_sync_state to service_role;");
    expect(sql).not.toMatch(/create policy [^;]*on public\.beds24_integration_sync_state/);
  });

  it("비밀 이름 3개는 0009 purpose 규칙을 통과", () => {
    for (const p of Object.values(BEDS24_SECRET_PURPOSES)) expect(isOrgSecretPurpose(p), p).toBe(true);
  });
});

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ADMIN_A = "11111111-0000-4000-8000-000000000001";
const STAFF_A = "22222222-0000-4000-8000-000000000002";
const ADMIN_B = "33333333-0000-4000-8000-000000000003";

// Supabase 에 원래 있는 것 + 0009 · 0012 가 기대는 기존 객체의 최소 모양(organization-integrations-sql.test.ts 와 같은 흉내).
// beds24_credit_usage · beds24_sync_locks 는 0012 가 건드리는 칸만.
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
  returns void language sql as $f$ update vault.secrets set secret = coalesce(new_secret, secret), name = coalesce(new_name, name),
    description = coalesce(new_description, description) where id = secret_id $f$;

  create table public.organizations (id uuid primary key, name text);
  create function public.set_updated_at() returns trigger language plpgsql as $f$ begin new.updated_at = now(); return new; end $f$;
  -- organization_settings 는 진짜 0007 파일로 만든다(칸 기본값 = 앱의 「줄 없음」 기본값 비교용). 0007 정책이 부르는 함수만 흉내.
  create function public.current_user_active_organization_ids() returns uuid[] language sql stable as $f$ select '{}'::uuid[] $f$;

  create table public.test_caps (organization_id uuid, user_id uuid, capability text);
  create function public.capability_organization_ids(target_capability text) returns uuid[] language sql stable security definer
    set search_path = public as
    $f$ select coalesce(array_agg(organization_id), '{}'::uuid[]) from public.test_caps
        where user_id = auth.uid() and capability = target_capability $f$;
  revoke all on function public.capability_organization_ids(text) from public;
  grant execute on function public.capability_organization_ids(text) to authenticated;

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
  insert into public.beds24_credit_usage (credential_key, feature, action) values ('main', 'bookings_sync', 'GET /bookings');
  insert into public.beds24_sync_locks (name, expires_at) values ('account_credit', now()), ('rates_sync', now());
`;

describe.skipIf(!PGLITE_DIR)("0012 Beds24 회사별 연결 — PGlite", () => {
  let db: Db;

  async function asUser<T>(userId: string, fn: () => Promise<T>): Promise<T> {
    await db.exec(`set request.jwt.claim.sub = '${userId}'; set role authenticated;`);
    try {
      return await fn();
    } finally {
      await db.exec(`reset role; reset request.jwt.claim.sub;`);
    }
  }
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
  async function addConnection(org: string, purpose: string, account: string | null, status = "connected"): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `insert into public.organization_integrations (organization_id, provider, purpose, method, status, external_account_id)
       values ($1, 'beds24', $2, 'invite_code', $3, $4) returning id`,
      [org, purpose, status, account],
    );
    return rows[0].id;
  }

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    await db.exec(read(SETTINGS_FILE)); // 회사 줄이 아직 없을 때 — 0007 의 기존 회사 씨앗 줄은 생기지 않는다
    await db.exec(`insert into public.organizations values ('${ORG_A}', 'A'), ('${ORG_B}', 'B');
      insert into auth.users values ('${ADMIN_A}'), ('${STAFF_A}'), ('${ADMIN_B}');
      insert into public.test_caps values ('${ORG_A}', '${ADMIN_A}', 'integrations.read'),
        ('${ORG_B}', '${ADMIN_B}', 'integrations.read'),
        ('${ORG_A}', '${STAFF_A}', 'ops_admin.access');`);
    await db.exec(read(BASE_FILE));
    const migration = read(FILE);
    await db.exec(migration);
    await db.exec(migration); // 두 번 올려도 같은 결과
  });

  beforeEach(async () => {
    await db.exec(`delete from public.beds24_integration_sync_state; delete from public.beds24_sync_locks where integration_id is not null;
      delete from public.organization_secret_refs; delete from vault.secrets; delete from public.organization_integrations;
      delete from public.beds24_credit_usage where credential_key <> 'main';`);
  });

  it("기존 'main' 기록 · 잠금 줄은 그대로 남는다(env 동작 무변화)", async () => {
    const usage = await db.query<{ n: number }>(`select count(*)::int as n from public.beds24_credit_usage where credential_key = 'main'`);
    expect(usage.rows[0].n).toBe(1);
    const locks = await db.query<{ name: string; integration_id: string | null }>(
      `select name, integration_id from public.beds24_sync_locks order by name`,
    );
    expect(locks.rows).toEqual([
      { name: "account_credit", integration_id: null },
      { name: "rates_sync", integration_id: null },
    ]);
  });

  it("용도마다 살아 있는 연결 하나(유니크) — 끊긴 줄은 여럿 가능", async () => {
    await addConnection(ORG_A, "reservations", "4242", "disconnected");
    await addConnection(ORG_A, "reservations", "4242");
    expect(await errorOf(addConnection(ORG_A, "reservations", "4242", "needs_reconnect"))).toMatch(/unique|duplicate/);
    // 같은 회사의 다른 용도는 같은 계정이어도 된다
    expect(await errorOf(addConnection(ORG_A, "guest_messages", "4242"))).toBe("");
  });

  it("다른 회사가 쓰는 Beds24 계정은 막는다(insert · 되살리는 update 모두), 끊긴 뒤엔 가능", async () => {
    const a = await addConnection(ORG_A, "reservations", "4242");
    expect(await errorOf(addConnection(ORG_B, "reservations", "4242"))).toMatch(/external_account_in_other_org/);
    expect(await errorOf(addConnection(ORG_B, "guest_messages", "4242"))).toMatch(/external_account_in_other_org/);
    // 끊긴 줄로 넣고 되살리기도 막힘
    const b = await addConnection(ORG_B, "reservations", "4242", "disconnected");
    expect(await errorOf(db.query(`update public.organization_integrations set status = 'connected' where id = $1`, [b]))).toMatch(
      /external_account_in_other_org/,
    );
    // A 가 끊으면 B 가 쓸 수 있다
    await db.query(`update public.organization_integrations set status = 'disconnected' where id = $1`, [a]);
    expect(await errorOf(db.query(`update public.organization_integrations set status = 'connected' where id = $1`, [b]))).toBe("");
    // Beds24 가 아닌 공급자 · 계정 없는 줄은 가드 밖
    expect(
      await errorOf(
        db.query(`insert into public.organization_integrations (organization_id, provider, purpose, method, external_account_id)
          values ($1, 'slack', 'workspace', 'oauth', '4242')`, [ORG_A]),
      ),
    ).toBe("");
  });

  it("크레딧 기록 열쇠: 'main' · integration:<uuid> 만", async () => {
    const ins = (key: string) =>
      db.query(`insert into public.beds24_credit_usage (credential_key, feature, action) values ($1, 'auth', 'x')`, [key]);
    expect(await errorOf(ins("main"))).toBe("");
    expect(await errorOf(ins("integration:c0ffee00-0000-4000-8000-000000000001"))).toBe("");
    for (const bad of ["integration:", "integration:abc", "Integration:c0ffee00-0000-4000-8000-000000000001", "other", "main ", ""]) {
      expect(await errorOf(ins(bad)), bad).toMatch(/check/);
    }
  });

  it("잠금 줄: integration_id 를 달면 이름이 ':<id>' 로 끝나야 · 연결을 지우면 같이 지워짐", async () => {
    const id = await addConnection(ORG_A, "reservations", "4242");
    expect(
      await errorOf(db.query(`insert into public.beds24_sync_locks (name, expires_at, integration_id) values ('rates_sync', now(), $1)`, [id])),
    ).toMatch(/check|duplicate/);
    expect(
      await errorOf(db.query(`insert into public.beds24_sync_locks (name, expires_at, integration_id) values ('rates_sync:other', now(), $1)`, [id])),
    ).toMatch(/check/);
    expect(
      await errorOf(db.query(`insert into public.beds24_sync_locks (name, expires_at, integration_id) values ($1, now(), $2)`, [`rates_sync:${id}`, id])),
    ).toBe("");
    await db.query(`delete from public.organization_integrations where id = $1`, [id]);
    const { rows } = await db.query(`select 1 from public.beds24_sync_locks where integration_id is not null`);
    expect(rows).toHaveLength(0);
  });

  it("연결별 동기화 상태: 회사가 연결과 같아야 · 연결을 지우면 같이 지워짐 · 로그인 사용자는 못 읽음", async () => {
    const id = await addConnection(ORG_A, "reservations", "4242");
    expect(
      await errorOf(db.query(`insert into public.beds24_integration_sync_state (integration_id, organization_id) values ($1, $2)`, [id, ORG_B])),
    ).toMatch(/foreign key|violates/);
    expect(
      await errorOf(db.query(`insert into public.beds24_integration_sync_state (integration_id, organization_id) values ($1, $2)`, [id, ORG_A])),
    ).toBe("");
    for (const user of [ADMIN_A, STAFF_A]) {
      expect(await asUser(user, () => errorOf(db.query(`select * from public.beds24_integration_sync_state`)))).toMatch(/permission denied/);
    }
    expect(await asRole("anon", () => errorOf(db.query(`select * from public.beds24_integration_sync_state`)))).toMatch(/permission denied/);
    const svc = await asRole("service_role", () => db.query(`select integration_id from public.beds24_integration_sync_state`));
    expect(svc.rows).toHaveLength(1);
    await db.query(`delete from public.organization_integrations where id = $1`, [id]);
    expect((await db.query(`select 1 from public.beds24_integration_sync_state`)).rows).toHaveLength(0);
  });

  it("비밀 참조 표는 어떤 로그인 역할도 못 읽음(권한 있는 관리자 포함) · service_role 은 함수로만 씀", async () => {
    await asRole("service_role", () =>
      db.query(`select public.write_org_secret($1, $2, 'RT-SECRET-123abc', null, null)`, [ORG_A, BEDS24_SECRET_PURPOSES.reservations]),
    );
    for (const user of [ADMIN_A, STAFF_A, ADMIN_B]) {
      expect(await asUser(user, () => errorOf(db.query(`select * from public.organization_secret_refs`))), user).toMatch(/permission denied/);
      expect(
        await asUser(user, () => errorOf(db.query(`select public.read_org_secret($1, $2)`, [ORG_A, BEDS24_SECRET_PURPOSES.reservations]))),
        user,
      ).toMatch(/permission denied/);
    }
    expect(await asRole("anon", () => errorOf(db.query(`select * from public.organization_secret_refs`)))).toMatch(/permission denied/);
    const back = await asRole("service_role", () =>
      db.query<{ v: string }>(`select public.read_org_secret($1, $2) as v`, [ORG_A, BEDS24_SECRET_PURPOSES.reservations]),
    );
    expect(back.rows[0].v).toBe("RT-SECRET-123abc");
  });

  it("다른 회사 연결 줄은 안 보인다 · 권한 없는 직원은 자기 회사 것도 안 보인다 · 쓰기는 아무도 못 함", async () => {
    await addConnection(ORG_A, "reservations", "4242");
    await addConnection(ORG_B, "reservations", "7777");
    const seen = async (user: string) =>
      (await asUser(user, () => db.query<{ organization_id: string }>(`select organization_id from public.organization_integrations`))).rows.map(
        (r) => r.organization_id,
      );
    expect(await seen(ADMIN_A)).toEqual([ORG_A]);
    expect(await seen(ADMIN_B)).toEqual([ORG_B]);
    expect(await seen(STAFF_A)).toEqual([]);
    expect(
      await asUser(ADMIN_A, () =>
        errorOf(db.query(`update public.organization_integrations set status = 'disconnected' where organization_id = $1`, [ORG_A])),
      ),
    ).toMatch(/permission denied/);
  });

  it("대체 스위치 upsert(A5): 줄 없는 회사 → 새 줄 기본값 = 앱의 「줄 없음」 기본값 · 있는 줄은 그 칸만 바뀜", async () => {
    // writeGuestMessagesFallbackSetting 의 PostgREST upsert(on_conflict=organization_id, 보낸 칸만 merge)와 같은 SQL.
    const upsert = (org: string, enabled: boolean) =>
      asRole("service_role", () =>
        db.query(
          `insert into public.organization_settings (organization_id, guest_messages_fallback_to_primary) values ($1, $2)
           on conflict (organization_id) do update set guest_messages_fallback_to_primary = excluded.guest_messages_fallback_to_primary`,
          [org, enabled],
        ),
      );
    const rowOf = async (org: string) =>
      (await db.query<OrgSettingsRow & { guest_messages_fallback_to_primary: boolean }>(
        `select * from public.organization_settings where organization_id = $1`,
        [org],
      )).rows[0];
    await db.exec(`delete from public.organization_settings;`);

    await upsert(ORG_A, true);
    const fresh = await rowOf(ORG_A);
    expect(orgSettingsFromRow(fresh)).toEqual(NEW_ORG_SETTINGS);
    expect(fresh.guest_messages_fallback_to_primary).toBe(true);

    await db.query(
      `insert into public.organization_settings (organization_id, guest_ai_monthly_cap_micro_usd, translation_monthly_char_cap,
         recruit_ingest_enabled, guest_messages_send_enabled, beds24_webhook_capture_messages, checkin_kiosk_require_mrz, ai_business_description)
       values ($1, 5000000, 1000, true, true, true, false, 'desc')`,
      [ORG_B],
    );
    const before = await rowOf(ORG_B);
    await upsert(ORG_B, true);
    const after = await rowOf(ORG_B);
    const strip = (r: Record<string, unknown>) => {
      const rest = { ...r };
      delete rest.guest_messages_fallback_to_primary;
      delete rest.updated_at;
      return rest;
    };
    expect(strip(after)).toEqual(strip(before));
    expect(before.guest_messages_fallback_to_primary).toBe(false);
    expect(after.guest_messages_fallback_to_primary).toBe(true);
    await db.exec(`delete from public.organization_settings;`);
  });
});
