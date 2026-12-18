import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  AUTOMATION_CHANNEL_KEY_PATTERN,
  INTEGRATION_METHODS_BY_PROVIDER,
  INTEGRATION_PROVIDERS,
  INTEGRATION_PURPOSES_BY_PROVIDER,
  INTEGRATION_STATUSES,
  INTEGRATIONS_READ_CAPABILITY,
  ORG_SECRET_PURPOSE_PATTERN,
  SLACK_TARGET_PATTERN,
  SLACK_TARGET_STATUSES,
  isOrgSecretPurpose,
  automationSlackTarget,
  isSlackTarget,
} from "@/lib/org-integration-rules";

/**
 * 공용 연동 표 마이그레이션(202612020009, PMS (a) — 0-A-2 · 0-C-1 의 바탕).
 * 앞 절은 파일만 읽어 본다. 뒤 절은 **실제 Postgres(PGlite)** 에 올려 RLS · 권한 · Vault 왕복을 돌린다
 * (Vault · auth · 권한 함수는 이 검사에 필요한 모양만 흉내 낸다 — 진짜 has_capability 판정은 기존 시험 몫).
 *
 *   FOLDY_PGLITE_DIR=/path/to/pglite-install npx vitest run src/lib/__tests__/organization-integrations-sql.test.ts
 */

const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;
const FILE = "202612020009_organization_integrations.sql";
const read = (name: string) => readFileSync(join(process.cwd(), "supabase/migrations", name), "utf8");
const sql = read(FILE).replace(/--.*$/gm, "");

/** SQL 의 `check (… ~ '<정규식>')` 에서 정규식 글자를 꺼낸다. */
function sqlPattern(constraint: string): string {
  const m = sql.match(new RegExp(`constraint ${constraint}\\s+check \\([\\s\\S]*?~ '([^']+)'`));
  if (!m) throw new Error(`no pattern for ${constraint}`);
  return m[1];
}

const PURPOSE_OK = [
  "beds24.refresh_token",
  "beds24.webhook_secret",
  "slack.bot_token",
  "slack.webhook.daily_report",
  "slack.webhook.ops_alert",
  "slack.webhook.automation.cancel_alert",
  "pricelabs.api_key",
];
const PURPOSE_BAD = [
  "",
  "slack",
  "Slack.bot_token",
  "slack.Bot_token",
  "slack bot_token",
  "slack.bot token",
  "slack.",
  ".slack",
  "slack..bot_token",
  "slack.bot_token.",
  "slack.<job_key>",
  "slack.bot-token",
  "1slack.bot_token",
  " slack.bot_token",
  `slack.${"a".repeat(120)}`,
];
const TARGET_OK = ["daily_report", "ops_alert", "automation.cancel_alert", "automation.same_day_alert", "automation.failure_alert"];
const TARGET_BAD = ["", "automation", "automation.", "automation.Cancel", "automation.cancel alert", "ops", "daily_report.x", "slack.daily_report", `automation.${"a".repeat(41)}`];

describe("정규식 — TS 상수 = SQL check", () => {
  it("비밀 이름(purpose) 표본: 통과 · 거절", () => {
    for (const p of PURPOSE_OK) expect(isOrgSecretPurpose(p), p).toBe(true);
    for (const p of PURPOSE_BAD) expect(isOrgSecretPurpose(p), p).toBe(false);
  });

  it("Slack 알림 자리(target) 표본: 통과 · 거절", () => {
    for (const t of TARGET_OK) expect(isSlackTarget(t), t).toBe(true);
    for (const t of TARGET_BAD) expect(isSlackTarget(t), t).toBe(false);
  });

  it("자동화 채널 키 → 'automation.' || lower(channel_key), 결과는 target 정규식을 통과", () => {
    for (const key of ["CANCEL_ALERT", "SAME_DAY_ALERT", "A", "X1_2", "A".repeat(40)]) {
      const t = automationSlackTarget(key);
      expect(t).toBe(`automation.${key.toLowerCase()}`);
      expect(isSlackTarget(t), t).toBe(true);
    }
    for (const bad of ["", "cancel_alert", "CANCEL-ALERT", "CANCEL ALERT", "A".repeat(41), "Ä"]) {
      expect(() => automationSlackTarget(bad), bad).toThrow(/invalid_channel_key/);
    }
  });

  it("채널 키 정규식 = automation_destinations.channel_key check(202610060003)", () => {
    const m = read("202610060003_automation_control.sql").match(/channel_key text not null check \(channel_key ~ '([^']+)'\)/);
    expect(m?.[1]).toBe(AUTOMATION_CHANNEL_KEY_PATTERN.source);
  });

  it("SQL 의 정규식이 TS 상수와 글자까지 같다", () => {
    expect(sqlPattern("organization_secret_refs_purpose_check")).toBe(ORG_SECRET_PURPOSE_PATTERN.source);
    expect(sqlPattern("organization_slack_targets_target_check")).toBe(SLACK_TARGET_PATTERN.source);
  });
});

describe("마이그레이션 파일 — PGlite 없이", () => {
  it("비밀 참조 표: RLS 켬 · 정책 없음 · anon/authenticated/public 권한 회수 · service_role 만", () => {
    expect(sql).toMatch(/alter table public\.organization_secret_refs enable row level security;/);
    expect(sql).toMatch(/revoke all on table public\.organization_secret_refs from public, anon, authenticated;/);
    expect(sql).toMatch(/grant all on table public\.organization_secret_refs to service_role;/);
    expect(sql).not.toMatch(/create policy [^;]*on public\.organization_secret_refs/);
    expect(sql).not.toMatch(/grant [^;]*on table public\.organization_secret_refs to (anon|authenticated)/);
  });

  it("함수 3개: security definer · search_path='' · public/anon/authenticated 회수 · service_role 만", () => {
    const sigs = {
      write_org_secret: "uuid, text, text, text, uuid",
      read_org_secret: "uuid, text",
      delete_org_secret: "uuid, text",
    };
    for (const [fn, args] of Object.entries(sigs)) {
      const body = sql.slice(sql.indexOf(`create or replace function public.${fn}(`));
      const head = body.slice(0, body.indexOf("as $"));
      expect(head, fn).toMatch(/security definer\s+set search_path = ''/);
      expect(sql).toContain(`revoke all on function public.${fn}(${args}) from public, anon, authenticated;`);
      expect(sql).toContain(`grant execute on function public.${fn}(${args}) to service_role;`);
    }
    expect(sql).not.toMatch(/grant execute[^;]*to (anon|authenticated)/);
  });

  it("Vault 정리 트리거: 참조 줄 AFTER DELETE · security definer · search_path='' · 실행 회수 · grant 없음", () => {
    expect(sql).toMatch(/create trigger organization_secret_refs_delete_vault\s+after delete on public\.organization_secret_refs\s+for each row execute function public\.organization_secret_refs_delete_vault\(\);/);
    const body = sql.slice(sql.indexOf("create or replace function public.organization_secret_refs_delete_vault()"));
    expect(body.slice(0, body.indexOf("as $"))).toMatch(/returns trigger[\s\S]*security definer\s+set search_path = ''/);
    expect(body.slice(0, body.indexOf("$fn$;"))).toContain("delete from vault.secrets s where s.id = old.vault_secret_id;");
    expect(sql).toContain("revoke all on function public.organization_secret_refs_delete_vault() from public, anon, authenticated;");
    expect(sql).not.toMatch(/grant [^;]*organization_secret_refs_delete_vault/);
  });

  it("연결 표: 같은 회사 · 공급자 · 용도는 끊긴 것 빼고 하나(부분 유니크)", () => {
    expect(sql).toMatch(
      /create unique index if not exists organization_integrations_active_uidx\s+on public\.organization_integrations \(organization_id, provider, purpose\)\s+where status <> 'disconnected';/,
    );
  });

  it("연결 표 · Slack 자리: authenticated 는 select 만, 정책은 integrations.read 권한 키", () => {
    for (const t of ["organization_integrations", "organization_slack_targets"]) {
      expect(sql).toContain(`revoke all on table public.${t} from public, anon, authenticated;`);
      expect(sql).toContain(`grant select on table public.${t} to authenticated;`);
      expect(sql).toMatch(
        new RegExp(
          `create policy "[^"]+"\\s+on public\\.${t}\\s+for select to authenticated\\s+using \\(organization_id = any \\(\\(select public\\.capability_organization_ids\\('${INTEGRATIONS_READ_CAPABILITY.replace(".", "\\.")}'\\)\\)::uuid\\[\\]\\)\\);`,
        ),
      );
      expect(sql).not.toMatch(new RegExp(`create policy [^;]*on public\\.${t}\\s+for (insert|update|delete|all)`));
    }
  });

  it("공급자 · 용도 · 방식 · 상태 목록이 TS 상수와 같다", () => {
    expect(sql).toContain(`provider in (${INTEGRATION_PROVIDERS.map((p) => `'${p}'`).join(", ")})`);
    expect(sql).toContain(`status in (${INTEGRATION_STATUSES.map((s) => `'${s}'`).join(", ")})`);
    expect(sql).toContain(`status in (${SLACK_TARGET_STATUSES.map((s) => `'${s}'`).join(", ")})`);
    for (const p of INTEGRATION_PROVIDERS) {
      const purposes = INTEGRATION_PURPOSES_BY_PROVIDER[p].map((x) => `'${x}'`).join(", ");
      const methods = INTEGRATION_METHODS_BY_PROVIDER[p].map((x) => `'${x}'`).join(", ");
      expect(sql).toContain(`(provider = '${p}' and purpose in (${purposes}))`);
      expect(sql).toContain(`(provider = '${p}' and method in (${methods}))`);
    }
  });

  it("조직 설정에 손님 메시지 대표 계정 대체 칸(기본 false)", () => {
    expect(sql).toMatch(
      /alter table public\.organization_settings\s+add column if not exists guest_messages_fallback_to_primary boolean not null default false;/,
    );
  });

  it("지우는 문은 비밀 함수 안의 Vault 줄 · 참조 줄뿐(표 · 함수를 지우지 않음)", () => {
    expect(sql).not.toMatch(/drop (table|function)/i);
  });
});

type Db = {
  query: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec: (sql: string) => Promise<unknown>;
};

const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ADMIN_A = "11111111-0000-4000-8000-000000000001"; // A 의 권한 있는 사람
const STAFF_A = "22222222-0000-4000-8000-000000000002"; // A 의 권한 없는 사람
const ADMIN_B = "33333333-0000-4000-8000-000000000003"; // B 의 권한 있는 사람

// Supabase 에 원래 있는 것 + 이 파일이 기대는 기존 객체(organizations · organization_settings · set_updated_at ·
// capability_organization_ids)의 최소 모양. Vault 는 이름 유일 · create/update 서명 · decrypted 뷰만.
const SCHEMA_BASE = `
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
  create table public.organization_settings (organization_id uuid primary key references public.organizations(id) on delete cascade,
    created_at timestamptz not null default now(), updated_at timestamptz not null default now());
`;
const SCHEMA = `${SCHEMA_BASE}
  -- 권한 판정 흉내: (조직, 사람, 권한 키) 표에 있으면 그 조직 id.
  create table public.test_caps (organization_id uuid, user_id uuid, capability text);
  create function public.capability_organization_ids(target_capability text) returns uuid[] language sql stable security definer
    set search_path = public as
    $f$ select coalesce(array_agg(organization_id), '{}'::uuid[]) from public.test_caps
        where user_id = auth.uid() and capability = target_capability $f$;
  revoke all on function public.capability_organization_ids(text) from public;
  grant execute on function public.capability_organization_ids(text) to authenticated;
`;

describe.skipIf(!PGLITE_DIR)("공용 연동 표 — PGlite", () => {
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

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    await db.exec(`insert into public.organizations values ('${ORG_A}', 'A'), ('${ORG_B}', 'B');
      insert into public.organization_settings (organization_id) values ('${ORG_A}');
      insert into auth.users values ('${ADMIN_A}'), ('${STAFF_A}'), ('${ADMIN_B}');
      insert into public.test_caps values ('${ORG_A}', '${ADMIN_A}', '${INTEGRATIONS_READ_CAPABILITY}'),
        ('${ORG_B}', '${ADMIN_B}', '${INTEGRATIONS_READ_CAPABILITY}'),
        ('${ORG_A}', '${STAFF_A}', 'ops_admin.access');`);
    const migration = read(FILE);
    await db.exec(migration);
    await db.exec(migration); // 두 번 올려도 같은 결과
  });

  beforeEach(async () => {
    await db.exec(`delete from public.organization_secret_refs; delete from vault.secrets;
      delete from public.organization_integrations; delete from public.organization_slack_targets;`);
  });

  it("기존 설정 줄의 새 칸은 false", async () => {
    const { rows } = await db.query<{ v: boolean }>(
      `select guest_messages_fallback_to_primary as v from public.organization_settings where organization_id = $1`,
      [ORG_A],
    );
    expect(rows).toEqual([{ v: false }]);
  });

  it("check: 조합 · 정규식 · 오류 코드 길이", async () => {
    const ins = (provider: string, purpose: string, method: string, extra = "") =>
      db.exec(`insert into public.organization_integrations (organization_id, provider, purpose, method, status${extra ? ", last_error_code" : ""})
        values ('${ORG_A}', '${provider}', '${purpose}', '${method}', 'connected'${extra ? `, '${extra}'` : ""})`);
    expect(await errorOf(ins("slack", "workspace", "oauth"))).toBe("");
    expect(await errorOf(ins("beds24", "reservations", "invite_code"))).toBe("");
    expect(await errorOf(ins("beds24", "guest_messages", "partner"))).toBe("");
    expect(await errorOf(ins("pricelabs", "pricing", "api_key"))).toBe("");
    expect(await errorOf(ins("slack", "reservations", "oauth"))).toMatch(/check/);
    expect(await errorOf(ins("beds24", "workspace", "partner"))).toMatch(/check/);
    expect(await errorOf(ins("slack", "workspace", "invite_code"))).toMatch(/check|unique/);
    expect(await errorOf(ins("beds24", "pricing", "oauth"))).toMatch(/check/);
    expect(await errorOf(ins("airbnb", "reservations", "oauth"))).toMatch(/check/);
    await db.exec(`delete from public.organization_integrations`);
    expect(await errorOf(ins("slack", "workspace", "oauth", "x".repeat(65)))).toMatch(/check/);
    expect(await errorOf(ins("slack", "workspace", "oauth", "has space"))).toMatch(/check/);
    expect(await errorOf(ins("slack", "workspace", "oauth", "http_429"))).toBe("");

    for (const p of PURPOSE_BAD) {
      const err = await errorOf(
        db.query(`insert into public.organization_secret_refs (organization_id, purpose, vault_secret_id) values ($1, $2, gen_random_uuid())`, [ORG_A, p]),
      );
      expect(err, p).toMatch(/check/);
    }
    for (const t of TARGET_BAD) {
      const err = await errorOf(db.query(`insert into public.organization_slack_targets (organization_id, target) values ($1, $2)`, [ORG_A, t]));
      expect(err, t).toMatch(/check/);
    }
    for (const t of TARGET_OK) {
      expect(await errorOf(db.query(`insert into public.organization_slack_targets (organization_id, target) values ($1, $2)`, [ORG_A, t]))).toBe("");
    }
    expect(
      await errorOf(db.query(`insert into public.organization_secret_refs (organization_id, purpose, vault_secret_id, last4) values ($1, 'slack.bot_token', gen_random_uuid(), '12345')`, [ORG_A])),
    ).toMatch(/check/);
  });

  it("부분 유니크: 살아 있는 연결은 하나, 끊긴 것은 여러 개", async () => {
    const add = (status: string) =>
      db.exec(`insert into public.organization_integrations (organization_id, provider, purpose, method, status)
        values ('${ORG_A}', 'beds24', 'reservations', 'invite_code', '${status}')`);
    await add("disconnected");
    await add("disconnected");
    await add("connected");
    expect(await errorOf(add("needs_reconnect"))).toMatch(/unique|duplicate/);
  });

  it("RLS: 권한 있는 같은 회사만 보인다 · 다른 회사 · 권한 없는 사람 · anon 은 안 보인다 · 쓰기는 막힘", async () => {
    await db.exec(`insert into public.organization_integrations (organization_id, provider, purpose, method, status)
        values ('${ORG_A}', 'slack', 'workspace', 'oauth', 'connected'), ('${ORG_B}', 'slack', 'workspace', 'oauth', 'connected');
      insert into public.organization_slack_targets (organization_id, target) values ('${ORG_A}', 'daily_report'), ('${ORG_B}', 'daily_report');`);
    for (const t of ["organization_integrations", "organization_slack_targets"]) {
      const seen = (u: string) => asUser(u, async () => (await db.query<{ o: string }>(`select organization_id as o from public.${t}`)).rows.map((r) => r.o));
      expect(await seen(ADMIN_A), t).toEqual([ORG_A]);
      expect(await seen(ADMIN_B), t).toEqual([ORG_B]);
      expect(await seen(STAFF_A), t).toEqual([]);
      expect(await asRole("anon", () => errorOf(db.query(`select 1 from public.${t}`))), t).toMatch(/permission denied/);
      expect(await asUser(ADMIN_A, () => errorOf(db.query(`update public.${t} set updated_at = now()`))), t).toMatch(/permission denied/);
      expect(await asUser(ADMIN_A, () => errorOf(db.query(`delete from public.${t}`))), t).toMatch(/permission denied/);
    }
  });

  it("비밀 참조 표 · 비밀 함수: authenticated · anon 은 거절", async () => {
    await db.query(`select public.write_org_secret($1, 'slack.bot_token', 'xoxb-secret-1', '1234', $2)`, [ORG_A, ADMIN_A]);
    for (const role of ["authenticated", "anon"]) {
      expect(await asRole(role, () => errorOf(db.query(`select * from public.organization_secret_refs`))), role).toMatch(/permission denied/);
      expect(await asRole(role, () => errorOf(db.query(`select public.read_org_secret($1, 'slack.bot_token')`, [ORG_A])))).toMatch(/permission denied/);
      expect(await asRole(role, () => errorOf(db.query(`select public.write_org_secret($1, 'slack.bot_token', 'x', null, null)`, [ORG_A])))).toMatch(/permission denied/);
      expect(await asRole(role, () => errorOf(db.query(`select public.delete_org_secret($1, 'slack.bot_token')`, [ORG_A])))).toMatch(/permission denied/);
    }
    expect(await asUser(ADMIN_A, () => errorOf(db.query(`select public.read_org_secret($1, 'slack.bot_token')`, [ORG_A])))).toMatch(/permission denied/);
  });

  it("service_role 왕복: 쓰기 → 읽기 → 덮어쓰기(Vault 줄 하나) → 지우기(둘 다 사라짐)", async () => {
    await asRole("service_role", async () => {
      const first = await db.query<{ id: string }>(`select public.write_org_secret($1, 'beds24.refresh_token', 'tok-1', null, $2) as id`, [ORG_A, ADMIN_A]);
      const r1 = await db.query<{ v: string }>(`select public.read_org_secret($1, 'beds24.refresh_token') as v`, [ORG_A]);
      expect(r1.rows[0].v).toBe("tok-1");
      const second = await db.query<{ id: string }>(`select public.write_org_secret($1, 'beds24.refresh_token', 'tok-2', 'ok-2', null) as id`, [ORG_A]);
      expect(second.rows[0].id).toBe(first.rows[0].id);
      const r2 = await db.query<{ v: string }>(`select public.read_org_secret($1, 'beds24.refresh_token') as v`, [ORG_A]);
      expect(r2.rows[0].v).toBe("tok-2");
      // 다른 회사 · 없는 이름은 null
      const other = await db.query<{ v: string | null }>(`select public.read_org_secret($1, 'beds24.refresh_token') as v`, [ORG_B]);
      expect(other.rows[0].v).toBeNull();
    });
    const vault = await db.query<{ name: string; description: string }>(`select name, description from vault.secrets`);
    expect(vault.rows).toEqual([{ name: `org:${ORG_A}:beds24.refresh_token`, description: expect.not.stringMatching(/tok-[12]/) }]);
    const refs = await db.query<{ last4: string; updated_by: string | null }>(`select last4, updated_by from public.organization_secret_refs`);
    expect(refs.rows).toEqual([{ last4: "ok-2", updated_by: null }]);

    await asRole("service_role", async () => {
      const del = await db.query<{ d: boolean }>(`select public.delete_org_secret($1, 'beds24.refresh_token') as d`, [ORG_A]);
      expect(del.rows[0].d).toBe(true);
      const again = await db.query<{ d: boolean }>(`select public.delete_org_secret($1, 'beds24.refresh_token') as d`, [ORG_A]);
      expect(again.rows[0].d).toBe(false);
    });
    expect((await db.query(`select 1 from vault.secrets`)).rows).toHaveLength(0);
    expect((await db.query(`select 1 from public.organization_secret_refs`)).rows).toHaveLength(0);
  });

  it("입력 검증: 빈 비밀 · 잘못된 이름 · 긴 last4 · 없는 조직은 거절(Vault 줄도 안 생김)", async () => {
    await asRole("service_role", async () => {
      expect(await errorOf(db.query(`select public.write_org_secret($1, 'slack.bot_token', '', null, null)`, [ORG_A]))).toMatch(/empty_secret/);
      expect(await errorOf(db.query(`select public.write_org_secret($1, 'slack.bot_token', '   ', null, null)`, [ORG_A]))).toMatch(/empty_secret/);
      expect(await errorOf(db.query(`select public.write_org_secret($1, 'slack.bot_token', null, null, null)`, [ORG_A]))).toMatch(/empty_secret/);
      expect(await errorOf(db.query(`select public.write_org_secret($1, 'Slack Bot', 'x', null, null)`, [ORG_A]))).toMatch(/invalid_purpose/);
      expect(await errorOf(db.query(`select public.read_org_secret($1, 'Slack Bot')`, [ORG_A]))).toMatch(/invalid_purpose/);
      expect(await errorOf(db.query(`select public.delete_org_secret($1, 'Slack Bot')`, [ORG_A]))).toMatch(/invalid_purpose/);
      expect(await errorOf(db.query(`select public.write_org_secret($1, 'slack.bot_token', 'x', '12345', null)`, [ORG_A]))).toMatch(/invalid_last4/);
      expect(await errorOf(db.query(`select public.write_org_secret(null, 'slack.bot_token', 'x', null, null)`))).toMatch(/invalid_organization/);
      expect(
        await errorOf(db.query(`select public.write_org_secret('cccccccc-0000-4000-8000-000000000009', 'slack.bot_token', 'x', null, null)`)),
      ).toMatch(/invalid_organization/);
    });
    expect((await db.query(`select 1 from vault.secrets`)).rows).toHaveLength(0);
  });

  it("참조 없이 남은 같은 이름 Vault 줄이 있으면 새로 만들지 않고 그 줄을 이어 쓴다", async () => {
    await db.exec(`select vault.create_secret('old', 'org:${ORG_A}:slack.bot_token', 'stale')`);
    await asRole("service_role", () => db.query(`select public.write_org_secret($1, 'slack.bot_token', 'new', null, null)`, [ORG_A]));
    const v = await db.query<{ n: number }>(`select count(*)::int as n from vault.secrets`);
    expect(v.rows[0].n).toBe(1);
    const r = await asRole("service_role", () => db.query<{ v: string }>(`select public.read_org_secret($1, 'slack.bot_token') as v`, [ORG_A]));
    expect(r.rows[0].v).toBe("new");
  });

  it("트리거: 참조 줄을 지우면 그 Vault 줄도 지워진다 · 덮어쓰기(update)는 Vault 줄을 지우지 않는다", async () => {
    await asRole("service_role", async () => {
      await db.query(`select public.write_org_secret($1, 'slack.bot_token', 'v1', null, null)`, [ORG_A]);
      await db.query(`select public.write_org_secret($1, 'slack.bot_token', 'v2', null, null)`, [ORG_A]);
      await db.query(`select public.write_org_secret($1, 'beds24.refresh_token', 'b1', null, null)`, [ORG_B]);
    });
    expect((await db.query(`select 1 from vault.secrets`)).rows).toHaveLength(2);
    await db.exec(`update public.organization_secret_refs set last4 = 'zz' where organization_id = '${ORG_A}'`);
    expect((await db.query(`select 1 from vault.secrets`)).rows).toHaveLength(2);
    const v = await asRole("service_role", () => db.query<{ v: string }>(`select public.read_org_secret($1, 'slack.bot_token') as v`, [ORG_A]));
    expect(v.rows[0].v).toBe("v2");
    // 참조 줄을 함수 밖에서 직접 지워도 그 Vault 줄만 지워진다
    await db.exec(`delete from public.organization_secret_refs where organization_id = '${ORG_A}'`);
    const left = await db.query<{ name: string }>(`select name from vault.secrets`);
    expect(left.rows).toEqual([{ name: `org:${ORG_B}:beds24.refresh_token` }]);
  });

  it("delete_org_secret: 참조 · Vault 줄 0 · 참조 없는 같은 이름 고아 Vault 줄도 지운다", async () => {
    await asRole("service_role", async () => {
      await db.query(`select public.write_org_secret($1, 'slack.bot_token', 'v1', null, null)`, [ORG_A]);
      const d = await db.query<{ d: boolean }>(`select public.delete_org_secret($1, 'slack.bot_token') as d`, [ORG_A]);
      expect(d.rows[0].d).toBe(true);
    });
    expect((await db.query(`select 1 from vault.secrets`)).rows).toHaveLength(0);
    expect((await db.query(`select 1 from public.organization_secret_refs`)).rows).toHaveLength(0);
    await db.exec(`select vault.create_secret('stale', 'org:${ORG_A}:slack.bot_token', 'stale')`);
    const d2 = await asRole("service_role", () => db.query<{ d: boolean }>(`select public.delete_org_secret($1, 'slack.bot_token') as d`, [ORG_A]));
    expect(d2.rows[0].d).toBe(true);
    expect((await db.query(`select 1 from vault.secrets`)).rows).toHaveLength(0);
  });

  it("조직을 지우면 참조 · 연결 · Slack 자리 줄 · Vault 줄이 같이 지워진다(트리거)", async () => {
    await db.exec(`insert into public.organizations values ('cccccccc-0000-4000-8000-000000000003', 'C')`);
    const C = "cccccccc-0000-4000-8000-000000000003";
    await asRole("service_role", () => db.query(`select public.write_org_secret($1, 'slack.bot_token', 'x', null, null)`, [C]));
    await db.exec(`insert into public.organization_integrations (organization_id, provider, purpose, method, status) values ('${C}', 'slack', 'workspace', 'oauth', 'connected');
      insert into public.organization_slack_targets (organization_id, target) values ('${C}', 'ops_alert');
      delete from public.organizations where id = '${C}';`);
    for (const t of ["organization_secret_refs", "organization_integrations", "organization_slack_targets"]) {
      expect((await db.query(`select 1 from public.${t} where organization_id = $1`, [C])).rows, t).toHaveLength(0);
    }
    expect((await db.query(`select 1 from vault.secrets where name like $1`, [`org:${C}:%`])).rows).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// 0010 권한 키 — integrations.read · integrations.manage (2026-12-02 사용자 결정: 대표 · 전무 기본 + 개인 부여, 개발자 통과)
// ---------------------------------------------------------------------------
const CAP_FILE = "202612020010_integration_capabilities.sql";
const INTEGRATION_CAPS = ["integrations.read", "integrations.manage"] as const;

describe("0010 권한 키 — 파일 · 레지스트리", () => {
  it("레지스트리: 어드민 단계만(0-J J6c — 역할 줄 없음), 개인 부여 o · 차단 x · 기한 x · 개발자 통과", async () => {
    const { CAPABILITIES, tiersWithCapability } = await import("@/config/capabilities");
    for (const key of INTEGRATION_CAPS) {
      expect(tiersWithCapability(key), key).toEqual(["admin"]);
      const policy = (CAPABILITIES as Record<string, unknown>)[key];
      expect(policy, key).toEqual({
        individualGrant: true,
        individualDeny: false,
        asksExpiry: false,
        platformBypass: true,
        systemOnly: false,
        developerOnly: false,
      });
    }
  });

  it("마이그레이션 시드 = 레지스트리(정책 · 역할 줄)", () => {
    const cap = read(CAP_FILE).replace(/--.*$/gm, "");
    for (const key of INTEGRATION_CAPS) {
      expect(cap).toContain(`('${key}', true, false, true)`);
      expect(cap).toContain(`('${key}', 'owner'::public.organization_role)`);
      expect(cap).toContain(`('${key}', 'senior_managing_director'::public.organization_role)`);
    }
    expect(cap).toMatch(/on conflict \(capability\) do update set/);
    expect(cap).toMatch(/on conflict do nothing/);
    expect(cap).not.toMatch(/\bdelete\s+from\b|\bdrop\b|\btruncate\b/i);
  });

  it("사용자 관리 화면 묶음에 두 키가 들어 있다", async () => {
    const { CAPABILITY_GROUPS } = await import("@/config/capability-groups");
    const all = (CAPABILITY_GROUPS as ReadonlyArray<{ keys: readonly string[] }>).flatMap((g) => g.keys);
    for (const key of INTEGRATION_CAPS) expect(all, key).toContain(key);
  });
});

/** 기존 마이그레이션에서 진짜 판정 함수를 그대로 잘라 온다(흉내 아님). */
function realFunction(file: string, re: RegExp): string {
  const m = read(file).match(re);
  if (!m) throw new Error(`no function in ${file}`);
  return m[0];
}

describe.skipIf(!PGLITE_DIR)("0010 권한 키 — PGlite(진짜 has_capability · capability_organization_ids)", () => {
  let db: Db;
  const OWNER = "a0000000-0000-4000-8000-000000000001";
  const SMD = "a0000000-0000-4000-8000-000000000002";
  const OFFICE = "a0000000-0000-4000-8000-000000000003";
  const OFFICE_GRANTED = "a0000000-0000-4000-8000-000000000004";
  const SUSPENDED_GRANTED = "a0000000-0000-4000-8000-000000000005";
  const DEV = "a0000000-0000-4000-8000-000000000006"; // 플랫폼 개발자(멤버)

  async function asUser<T>(userId: string, fn: () => Promise<T>): Promise<T> {
    await db.exec(`set request.jwt.claim.sub = '${userId}'; set role authenticated;`);
    try {
      return await fn();
    } finally {
      await db.exec(`reset role; reset request.jwt.claim.sub;`);
    }
  }

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA_BASE);
    await db.exec(`
      create type public.organization_role as enum ('owner','office_admin','cs_staff','field_manager','staff','part_time_staff','senior_managing_director');
      create type public.membership_status as enum ('invited','active','suspended','removed');
      create table public.memberships (organization_id uuid, user_id uuid, role public.organization_role, status public.membership_status);
      create table public.platform_admins (user_id uuid, is_active boolean not null default true);
      create table public.membership_permission_overrides (organization_id uuid, user_id uuid, permission_key text, effect text,
        revoked_at timestamptz, expires_at timestamptz);
      create table public.capability_roles (capability text not null, role public.organization_role not null, primary key (capability, role));
      create table public.capability_policies (capability text primary key, individual_grant boolean not null,
        individual_deny boolean not null, platform_bypass boolean not null);
      grant select on public.memberships, public.platform_admins, public.membership_permission_overrides,
        public.capability_roles, public.capability_policies to authenticated;
    `);
    await db.exec(realFunction("202610280002_security_hardening.sql", /create or replace function public\.has_capability[\s\S]*?\$function\$;/));
    await db.exec(realFunction("202609300007_ops_logs_capability_read.sql", /create or replace function public\.capability_organization_ids[\s\S]*?\$\$;/));
    await db.exec(`revoke all on function public.capability_organization_ids(text) from public;
      grant execute on function public.capability_organization_ids(text) to authenticated;`);
    await db.exec(read(FILE));
    const cap = read(CAP_FILE);
    await db.exec(cap);
    await db.exec(cap); // 두 번 올려도 같은 결과
    await db.exec(`
      insert into public.organizations values ('${ORG_A}', 'A');
      insert into public.memberships values
        ('${ORG_A}', '${OWNER}', 'owner', 'active'),
        ('${ORG_A}', '${SMD}', 'senior_managing_director', 'active'),
        ('${ORG_A}', '${OFFICE}', 'office_admin', 'active'),
        ('${ORG_A}', '${OFFICE_GRANTED}', 'office_admin', 'active'),
        ('${ORG_A}', '${SUSPENDED_GRANTED}', 'office_admin', 'suspended'),
        ('${ORG_A}', '${DEV}', 'staff', 'active');
      insert into public.platform_admins (user_id) values ('${DEV}');
      insert into public.membership_permission_overrides values
        ('${ORG_A}', '${OFFICE_GRANTED}', 'integrations.read', 'grant', null, null),
        ('${ORG_A}', '${SUSPENDED_GRANTED}', 'integrations.read', 'grant', null, null);
      insert into public.organization_integrations (organization_id, provider, purpose, method, status)
        values ('${ORG_A}', 'slack', 'workspace', 'oauth', 'connected');
    `);
  });

  it("두 번 올려도 정책 2줄 · 역할 4줄", async () => {
    const p = await db.query(`select * from public.capability_policies where capability like 'integrations.%'`);
    const r = await db.query(`select * from public.capability_roles where capability like 'integrations.%'`);
    expect(p.rows).toHaveLength(2);
    expect(r.rows).toHaveLength(4);
  });

  const CASES: Array<[string, string, boolean]> = [
    ["대표", OWNER, true],
    ["전무", SMD, true],
    ["사무직", OFFICE, false],
    ["사무직 + 개인 부여", OFFICE_GRANTED, true],
    ["정지된 멤버 + 개인 부여", SUSPENDED_GRANTED, false],
    ["개발자(통과)", DEV, true],
  ];

  for (const [label, user, expected] of CASES) {
    it(`integrations.read — ${label} → ${expected}`, async () => {
      await asUser(user, async () => {
        const ids = await db.query<{ ids: string[] }>(`select public.capability_organization_ids('integrations.read') as ids`);
        expect(ids.rows[0].ids, "capability_organization_ids").toEqual(expected ? [ORG_A] : []);
        const has = await db.query<{ v: boolean }>(`select public.has_capability($1, $2, 'integrations.read') as v`, [ORG_A, user]);
        expect(has.rows[0].v, "has_capability").toBe(expected);
        const rows = await db.query(`select 1 from public.organization_integrations`);
        expect(rows.rows, "organization_integrations select").toHaveLength(expected ? 1 : 0);
      });
    });
  }

  it("integrations.manage — 개인 부여는 키마다 따로(read 부여가 manage 를 열지 않는다)", async () => {
    for (const [user, expected] of [[OWNER, true], [SMD, true], [OFFICE_GRANTED, false], [DEV, true]] as const) {
      await asUser(user, async () => {
        const has = await db.query<{ v: boolean }>(`select public.has_capability($1, $2, 'integrations.manage') as v`, [ORG_A, user]);
        expect(has.rows[0].v, user).toBe(expected);
      });
    }
  });
});
