import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 0-I ① 알림 채널 마이그레이션 4개(202701220101 · 0102 · 0103 · 0104).
 * 앞 절은 파일만, 뒤 절은 실제 Postgres(PGlite)에 올려 표 규칙 · RLS · 권한 · 대기열 키 옮기기 · 있던 설정 옮기기를 본다.
 *   FOLDY_PGLITE_DIR=/path/to/pglite-install npx vitest run src/lib/__tests__/notification-channels-sql.test.ts
 */

const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;
const read = (name: string) => readFileSync(join(process.cwd(), "supabase/migrations", name), "utf8");
const TABLES = "202701220101_notification_channel_subscriptions.sql";
const QUEUE = "202701220102_notification_queue_channel_key.sql";
const BACKFILL = "202701220103_notification_channel_subscriptions_backfill.sql";
const SAVE_RPC = "202701220104_notification_channel_save_rpc.sql";
const strip = (sql: string) => sql.replace(/--.*$/gm, "");

describe("마이그레이션 파일 — PGlite 없이", () => {
  it("새 표 · 제약 이름에 메신저 이름을 넣지 않고 provider 칸으로 늘린다", () => {
    const body = strip(read(TABLES));
    expect(body).toMatch(/create table if not exists public\.notification_channels/);
    expect(body).toMatch(/create table if not exists public\.notification_channel_subscriptions/);
    expect(body).not.toMatch(/create table if not exists public\.\w*slack/i);
    expect(body).toMatch(/provider text not null check \(provider in \('slack'\)\)/);
  });

  it("두 표 모두 RLS 켬 · authenticated 는 읽기만 · 쓰기는 service_role", () => {
    const body = strip(read(TABLES));
    for (const table of ["notification_channels", "notification_channel_subscriptions"]) {
      expect(body).toContain(`alter table public.${table} enable row level security`);
      expect(body).toContain(`revoke all on table public.${table} from public, anon, authenticated`);
      expect(body).toContain(`grant select on table public.${table} to authenticated`);
      expect(body).toContain(`grant select, insert, update, delete on table public.${table} to service_role`);
    }
    expect(body).not.toMatch(/for (insert|update|delete|all)\b/i);
    expect(body.match(/capability_organization_ids\('integrations\.read'\)/g)).toHaveLength(2);
  });

  it("회사 id · 회사 이름을 박지 않는다", () => {
    for (const file of [TABLES, QUEUE, BACKFILL, SAVE_RPC]) {
      const body = strip(read(file));
      expect(body).not.toMatch(/'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'/i);
      expect(body).not.toMatch(/stayops|haru|stay ari/i);
    }
  });

  it("옮기기는 모두 on conflict do nothing · 자동화 줄은 지우지 않는다", () => {
    const body = strip(read(BACKFILL));
    expect(body.match(/on conflict \([^)]*\) do nothing/g)?.length).toBeGreaterThanOrEqual(2);
    expect(body).not.toMatch(/delete from public\.automation_(jobs|destinations)/);
    expect(body).not.toMatch(/drop table/i);
  });

  it("자동화 틱은 정시 발송 두 가지만 깨운다", () => {
    const body = strip(read(BACKFILL));
    expect(body).toMatch(/j\.job_key in \('daily_report', 'cleaning_list'\)/);
  });

  it("다시 채우기 함수는 service_role 만 실행", () => {
    const body = strip(read(QUEUE));
    expect(body).toContain("revoke all on function public.notification_slack_handoff_refill(integer) from public, anon, authenticated");
    expect(body).toContain("grant execute on function public.notification_slack_handoff_refill(integer) to service_role");
  });
});

describe("저장 함수(0104) 파일 — PGlite 없이", () => {
  it("두 함수 모두 security invoker · search_path 비움 · service_role 만 실행", () => {
    const body = strip(read(SAVE_RPC));
    expect(body.match(/security invoker/g)).toHaveLength(2);
    expect(body.match(/set search_path = ''/g)).toHaveLength(2);
    expect(body).not.toMatch(/security definer/);
    for (const signature of [
      "notification_channel_save_options(uuid, uuid, uuid[], text[], text)",
      "notification_channel_enable_event(uuid, uuid, text, uuid[], text)",
    ]) {
      expect(body).toContain(`revoke all on function public.${signature} from public, anon, authenticated`);
      expect(body).toContain(`grant execute on function public.${signature} to service_role`);
    }
  });

  it("같은 바깥 채널 유니크는 알림 채널 표에 — 자리 표(이미 적용된 표)의 제약은 바꾸지 않는다", () => {
    const body = strip(read(TABLES));
    expect(body).toMatch(/create unique index if not exists notification_channels_external_key\s+on public\.notification_channels \(organization_id, provider, external_id\)\s+where external_id is not null/);
    expect(body).not.toMatch(/alter table public\.organization_slack_targets/);
  });
});

type Db = { query: <T = Record<string, unknown>>(sql: string) => Promise<{ rows: T[] }>; exec: (sql: string) => Promise<unknown> };

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const C = "cccccccc-0000-4000-8000-000000000003";
const D = "dddddddd-0000-4000-8000-000000000004";
const USER_A = "a1a1a1a1-0000-4000-8000-00000000000a";
const USER_B = "b1b1b1b1-0000-4000-8000-00000000000b";
const USER_NOCAP = "c1c1c1c1-0000-4000-8000-00000000000c";
const H1 = "11111111-0000-4000-8000-000000000001";
const H2 = "22222222-0000-4000-8000-000000000002";
const BUILDING = "99999999-0000-4000-8000-000000000009";
const E = "eeeeeeee-0000-4000-8000-000000000005";
const F = "ffffffff-0000-4000-8000-000000000006";
const BLD1 = "b0000001-0000-4000-8000-000000000001";
const BLD2 = "b0000002-0000-4000-8000-000000000002";
const BLD3 = "b0000003-0000-4000-8000-000000000003";
const BLD_F = "b000000f-0000-4000-8000-00000000000f";
const G = "abababab-0000-4000-8000-000000000007";
const H = "abababab-0000-4000-8000-000000000008";
const I = "abababab-0000-4000-8000-000000000009";
const J = "abababab-0000-4000-8000-00000000000a";

/** 마이그레이션이 기대는 것만 — 표 모양은 원래 마이그레이션(202612310101 · 202610060003 · 202612020009)과 같은 칸 · 제약. */
const SCHEMA = `
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role bypassrls; end if;
  end $$;
  grant usage on schema public to anon, authenticated, service_role;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $f$ select nullif(current_setting('test.uid', true), '')::uuid $f$;
  grant usage on schema auth to authenticated, anon;
  -- 운영과 같은 타입 — default_locale 은 enum 이다(text 로 두면 enum = text 비교 오류를 PGlite 가 못 잡는다).
  create type public.app_language as enum ('ko', 'ja', 'en');
  create table public.organizations (id uuid primary key, default_locale public.app_language not null default 'ko');
  create table public.test_caps (user_id uuid, organization_id uuid, capability text);
  create function public.capability_organization_ids(target_capability text) returns uuid[]
    language sql stable security definer set search_path = '' as
    $f$ select coalesce(array_agg(c.organization_id), '{}'::uuid[]) from public.test_caps c
         where c.user_id = auth.uid() and c.capability = target_capability $f$;
  create function public.notification_event_key_ok(value text) returns boolean language sql immutable as
    $f$ select value is not null and char_length(value) <= 80 and value ~ '^(\\*|[a-z][a-z_]*(\\.[a-z][a-z_]*)*)$' $f$;
  create function public.notification_touch_updated() returns trigger language plpgsql as
    $f$ begin new.updated_at := now(); if tg_op = 'UPDATE' then new.created_at := old.created_at; end if; return new; end $f$;
  create table public.notification_slack_queue (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations (id) on delete cascade,
    event_key text not null,
    source_type text not null,
    source_id uuid not null,
    target text not null,
    payload jsonb not null default '{}'::jsonb,
    href text,
    status text not null default 'queued',
    attempts integer not null default 0,
    next_attempt_at timestamptz not null default now(),
    locked_at timestamptz,
    last_error text,
    sent_at timestamptz,
    created_at timestamptz not null default now(),
    constraint notification_slack_queue_event_key unique (organization_id, event_key, source_id)
  );
  create function public.notification_slack_handoff_refill(p_limit integer default 200)
    returns table (id uuid, organization_id uuid, reason_code text, conversation_id uuid)
    language sql stable as $f$ select null::uuid, null::uuid, null::text, null::uuid where false $f$;
  create table public.ai_handoffs (
    id uuid primary key, organization_id uuid not null, status text not null default 'open', reason_code text not null default 'other',
    conversation_id uuid, building_id uuid, created_at timestamptz not null default now());
  create table public.automation_jobs (
    organization_id uuid not null, job_key text not null, enabled boolean not null default false, next_wake_at timestamptz,
    settings jsonb not null default '{}'::jsonb,
    primary key (organization_id, job_key));
  create table public.buildings (
    id uuid primary key, organization_id uuid not null, canonical_name text not null, building_key text not null, sort_order integer not null default 0);
  create table public.automation_destinations (
    id uuid primary key default gen_random_uuid(), organization_id uuid not null, job_key text not null,
    channel_key text not null, locales text[] not null, unique (organization_id, job_key, channel_key));
  create table public.organization_integrations (
    organization_id uuid not null, provider text not null, purpose text not null, method text not null, status text not null);
  create table public.organization_slack_targets (
    organization_id uuid not null, target text not null, channel_id text, channel_name text,
    enabled boolean not null default true, status text not null default 'ok', primary key (organization_id, target));
  grant all on table public.organization_slack_targets to service_role;
  grant select on table public.buildings to service_role;
  create table public.organization_secret_refs (organization_id uuid not null, purpose text not null);
  create table public.beds24_sync_locks (name text primary key, expires_at timestamptz not null);
  create function public.app_cron_base_url() returns text language sql stable as $f$ select null::text $f$;
  create schema vault;
  create table vault.secrets (name text primary key, secret text);
  create view vault.decrypted_secrets as select name, secret as decrypted_secret from vault.secrets;
`;

const SEED = `
  insert into public.organizations (id, default_locale) values ('${A}', 'ko'), ('${B}', 'ja'), ('${C}', 'en'), ('${D}', 'ko'), ('${E}', 'ko'), ('${F}', 'ko'), ('${G}', 'ko'), ('${H}', 'ko'), ('${I}', 'ko'), ('${J}', 'ko');

  -- H: (가) 이미 그 Slack 채널의 알림 채널이 된 자리(automation.aaa — 0101 뒤에 올려 둠)가 운영 알림 자리보다 먼저
  insert into public.organization_integrations values ('${H}', 'slack', 'workspace', 'oauth', 'connected');
  insert into public.organization_slack_targets (organization_id, target, channel_id, channel_name) values
    ('${H}', 'ops_alert', 'C0H', 'hall'), ('${H}', 'automation.aaa', 'C0H', 'hall');
  insert into public.organization_secret_refs values ('${H}', 'slack.bot_token');
  insert into public.automation_jobs (organization_id, job_key, enabled) values ('${H}', 'cancel_alert', true);
  insert into public.automation_destinations (organization_id, job_key, channel_key, locales) values ('${H}', 'cancel_alert', 'AAA', '{ko}');
  -- I: (나) 운영 알림 자리가 없으면 업무일지 자리(daily_report)가 남는다 — 옮길 줄에 없던 자리여도
  insert into public.organization_slack_targets (organization_id, target, channel_id, channel_name) values
    ('${I}', 'daily_report', 'C0I', 'inn'), ('${I}', 'automation.zeta', 'C0I', 'inn'), ('${I}', 'automation.alpha', 'C0I', 'inn');
  insert into public.automation_jobs (organization_id, job_key, enabled) values ('${I}', 'same_day_alert', true);
  insert into public.automation_destinations (organization_id, job_key, channel_key, locales) values
    ('${I}', 'same_day_alert', 'ZETA', '{ko}'), ('${I}', 'same_day_alert', 'ALPHA', '{ko}');
  -- J: (다) 제품 자리가 꺼져 있으면 후보가 아니다 → 자리 이름 순서
  insert into public.organization_slack_targets (organization_id, target, channel_id, channel_name, enabled) values
    ('${J}', 'daily_report', 'C0J', 'jay', false), ('${J}', 'automation.zeta', 'C0J', 'jay', true), ('${J}', 'automation.alpha', 'C0J', 'jay', true);
  insert into public.automation_jobs (organization_id, job_key, enabled) values ('${J}', 'same_day_alert', true);
  insert into public.automation_destinations (organization_id, job_key, channel_key, locales) values
    ('${J}', 'same_day_alert', 'ZETA', '{ko}'), ('${J}', 'same_day_alert', 'ALPHA', '{ko}');

  -- G: 운영 알림 자리와 실패 알림 받는 곳(automation.dev)이 같은 Slack 채널을 가리킨다 → 알림 채널 하나로 모인다
  insert into public.organization_integrations values ('${G}', 'slack', 'workspace', 'oauth', 'connected');
  insert into public.organization_slack_targets (organization_id, target, channel_id, channel_name) values
    ('${G}', 'ops_alert', 'C0G', 'ops'), ('${G}', 'automation.dev', 'C0G', 'ops');
  insert into public.organization_secret_refs values ('${G}', 'slack.bot_token');
  insert into public.automation_jobs (organization_id, job_key, enabled) values ('${G}', 'failure_alert', true), ('${G}', 'daily_report', true);
  insert into public.automation_destinations (organization_id, job_key, channel_key, locales) values
    ('${G}', 'failure_alert', 'DEV', '{ko}'), ('${G}', 'daily_report', 'DEV', '{ko}');
  insert into public.test_caps values ('${USER_A}', '${A}', 'integrations.read'), ('${USER_B}', '${B}', 'integrations.read');

  -- 옛 대기열 줄: A 회사의 넘김 한 줄(이미 보냄)
  insert into public.notification_slack_queue (organization_id, event_key, source_type, source_id, target, status)
    values ('${A}', 'guest_message.ai_handoff', 'ai_handoff', '${H1}', 'ops_alert', 'sent');

  -- A: 봇으로 운영 알림 자리 연결 + 취소 알림(ko · en) · 당일 예약(en 만) 켬 + 실패 알림 받는 곳(꺼진 작업) → ②가 적용
  insert into public.organization_integrations values ('${A}', 'slack', 'workspace', 'oauth', 'connected');
  insert into public.organization_slack_targets (organization_id, target, channel_id) values ('${A}', 'ops_alert', 'C0A');
  insert into public.organization_secret_refs values ('${A}', 'slack.bot_token');
  insert into public.automation_jobs (organization_id, job_key, enabled) values
    ('${A}', 'cancel_alert', true), ('${A}', 'same_day_alert', true), ('${A}', 'failure_alert', false), ('${A}', 'daily_report', true);
  insert into public.automation_destinations (organization_id, job_key, channel_key, locales) values
    ('${A}', 'cancel_alert', 'FRONT', '{ko,en}'), ('${A}', 'same_day_alert', 'FRONT', '{en}'), ('${A}', 'failure_alert', 'DEV', '{ko}'),
    ('${A}', 'daily_report', 'REPORT', '{ko}');
  -- A 의 건물 셋 — 취소 알림에서 「둘째」를 빼 두었다(이름으로 저장). 당일 예약은 뺀 건물 없음. 다른 회사의 같은 이름 건물은 상관없다.
  insert into public.buildings (id, organization_id, canonical_name, building_key, sort_order) values
    ('${BLD1}', '${A}', '첫째', 'first', 1), ('${BLD2}', '${A}', '둘째', 'second', 2), ('${BLD3}', '${A}', '셋째', 'third', 3),
    ('${BLD_F}', '${F}', '둘째', 'second', 1);
  update public.automation_jobs set settings = '{"excludedProperties": ["둘째", "없어진 건물"]}' where organization_id = '${A}' and job_key = 'cancel_alert';
  update public.automation_jobs set settings = '{"excludedProperties": []}' where organization_id = '${A}' and job_key = 'same_day_alert';

  -- E: 실패 알림 받는 곳만(다시 돌리기 시험용). F: 취소 알림에서 건물을 전부 뺐다 → 구독을 만들지 않는다.
  insert into public.automation_jobs (organization_id, job_key, enabled) values ('${E}', 'failure_alert', true);
  insert into public.automation_destinations (organization_id, job_key, channel_key, locales) values ('${E}', 'failure_alert', 'EONLY', '{ko}');
  insert into public.automation_jobs (organization_id, job_key, enabled, settings) values ('${F}', 'cancel_alert', true, '{"excludedProperties": ["둘째"]}');
  insert into public.automation_destinations (organization_id, job_key, channel_key, locales) values ('${F}', 'cancel_alert', 'FALL', '{ko}');

  -- B: 웹훅 비밀로 운영 알림 + 실패 알림 받는 곳 켬 → ②는 건너뜀(①이 이긴다)
  insert into public.organization_secret_refs values ('${B}', 'slack.webhook.ops_alert');
  insert into public.automation_jobs (organization_id, job_key, enabled) values ('${B}', 'failure_alert', true);
  insert into public.automation_destinations (organization_id, job_key, channel_key, locales) values ('${B}', 'failure_alert', 'OPS_TEAM', '{ja}');

  -- C: 자리는 있지만 죽은 상태(채널 없음) → 연결한 것으로 보지 않는다. D: 아무것도 없는 새 회사.
  insert into public.organization_integrations values ('${C}', 'slack', 'workspace', 'oauth', 'connected');
  insert into public.organization_slack_targets (organization_id, target, channel_id, status) values ('${C}', 'ops_alert', 'C0C', 'channel_not_found');
  insert into public.organization_secret_refs values ('${C}', 'slack.bot_token');
`;

describe.skipIf(!PGLITE_DIR)("알림 채널 — PGlite", () => {
  let db: Db;
  const errorOf = async (p: Promise<unknown>) => {
    try {
      await p;
      return "";
    } catch (e) {
      return (e as Error).message;
    }
  };
  /** 그 사용자의 authenticated 세션으로 한 번 읽기 · 쓰기. */
  const asUser = async <T>(userId: string, run: () => Promise<T>): Promise<T> => {
    await db.exec(`set test.uid = '${userId}'; set role authenticated;`);
    try {
      return await run();
    } finally {
      await db.exec(`reset role; set test.uid = '';`);
    }
  };
  const subs = (org: string) =>
    db.query<{ ref: string; event_key: string; locale: string | null }>(
      `select c.provider_ref as ref, s.event_key, s.locale
         from public.notification_channel_subscriptions s join public.notification_channels c on c.id = s.channel_id
        where s.organization_id = '${org}' order by 1, 2`,
    );

  /** 옮기기가 읽기만 해야 하는 설정 — 자리 · 자동화 작업 · 자동화 받는 곳. */
  const settingsSnapshot = async () =>
    JSON.stringify([
      (await db.query(`select organization_id, target, channel_id, channel_name, enabled, status from public.organization_slack_targets order by 1, 2`)).rows,
      (await db.query(`select organization_id, job_key, channel_key, locales from public.automation_destinations order by 1, 2, 3`)).rows,
      (await db.query(`select organization_id, job_key, enabled, settings from public.automation_jobs order by 1, 2`)).rows,
    ]);
  let settingsBefore = "";

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    await db.exec(SEED);
    settingsBefore = await settingsSnapshot();
    await db.exec(read(TABLES));
    await db.exec(`insert into public.notification_channels (organization_id, provider, provider_ref) values ('${H}', 'slack', 'automation.aaa')`);
    for (const file of [QUEUE, BACKFILL, SAVE_RPC]) await db.exec(read(file));
    for (const file of [TABLES, QUEUE, BACKFILL, SAVE_RPC]) await db.exec(read(file)); // 두 번 올려도 같은 결과
  }, 60_000);

  describe("대기열 키 옮기기(0102)", () => {
    it("옛 줄은 그 회사의 (slack, target) 채널로 옮기고 키는 ai_handoff:<id>", async () => {
      const { rows } = await db.query<{ ref: string; dedupe_key: string; status: string }>(
        `select c.provider_ref as ref, q.dedupe_key, q.status from public.notification_slack_queue q
           join public.notification_channels c on c.id = q.channel_id and c.organization_id = q.organization_id
          where q.organization_id = '${A}'`,
      );
      expect(rows).toEqual([{ ref: "ops_alert", dedupe_key: `ai_handoff:${H1}`, status: "sent" }]);
    });

    it("같은 사건 · 같은 키라도 채널이 다르면 한 줄씩, 같은 채널은 23505 · 원본 id 없이도 들어간다", async () => {
      const { rows } = await db.query<{ id: string; ref: string }>(
        `select id, provider_ref as ref from public.notification_channels where organization_id = '${A}' order by provider_ref`,
      );
      expect(rows.length).toBeGreaterThanOrEqual(2);
      const insert = (channelId: string) =>
        db.exec(`insert into public.notification_slack_queue (organization_id, channel_id, event_key, dedupe_key, source_type)
                 values ('${A}', '${channelId}', 'system.automation_failed', 'failure_alert:x:1', 'automation')`);
      await insert(rows[0].id);
      await insert(rows[1].id);
      expect(await errorOf(insert(rows[0].id))).toMatch(/notification_slack_queue_channel_event_key|duplicate key/);
      await db.exec(`delete from public.notification_slack_queue where event_key = 'system.automation_failed'`);
    });

    it("다른 회사의 채널 id 로는 줄을 넣지 못한다(회사까지 묶은 외래 키)", async () => {
      const { rows } = await db.query<{ id: string }>(`select id from public.notification_channels where organization_id = '${B}' limit 1`);
      const message = await errorOf(
        db.exec(`insert into public.notification_slack_queue (organization_id, channel_id, event_key, dedupe_key, source_type)
                 values ('${A}', '${rows[0].id}', 'reservation.cancelled', 'k', 'reservation')`),
      );
      expect(message).toMatch(/notification_slack_queue_channel_fkey|foreign key/);
    });
  });

  describe("있던 설정 옮기기(0103)", () => {
    it("A: 이벤트형 자동화 받는 곳 → 채널 + 구독(언어 규칙), 꺼진 실패 알림은 운영 알림 자리로, 넘김은 운영 알림 자리", async () => {
      expect((await subs(A)).rows).toEqual([
        { ref: "automation.front", event_key: "reservation.cancelled", locale: null },
        { ref: "automation.front", event_key: "reservation.same_day_cancel", locale: null },
        { ref: "automation.front", event_key: "reservation.same_day_new", locale: "en" },
        { ref: "ops_alert", event_key: "guest_message.ai_handoff", locale: null },
        { ref: "ops_alert", event_key: "system.automation_failed", locale: null },
        { ref: "ops_alert", event_key: "system.health_alert", locale: null },
      ]);
    });

    it("B: 실패 알림 받는 곳이 켜져 있으면 그쪽만(운영 알림 자리로는 넘김만)", async () => {
      expect((await subs(B)).rows).toEqual([
        { ref: "automation.ops_team", event_key: "system.automation_failed", locale: null },
        { ref: "automation.ops_team", event_key: "system.health_alert", locale: null },
        { ref: "ops_alert", event_key: "guest_message.ai_handoff", locale: null },
      ]);
    });

    it("C(죽은 자리) · D(새 회사)는 아무 줄도 생기지 않는다 · 정시 발송(일일 리포트)은 옮기지 않는다", async () => {
      expect((await subs(C)).rows).toEqual([]);
      expect((await subs(D)).rows).toEqual([]);
      const { rows } = await db.query(`select 1 from public.notification_channels where provider_ref = 'automation.report'`);
      expect(rows).toHaveLength(0);
    });

    it("자동화 줄은 그대로 남는다", async () => {
      const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from public.automation_destinations`);
      expect(rows[0].n).toBe(14);
    });

    it("빼 두었던 건물은 「그 건물을 뺀 지금 건물」 범위로 옮긴다 · 뺀 건물이 없으면 건물 전체 · 건물과 상관없는 사건은 전체", async () => {
      const { rows } = await db.query<{ event_key: string; building_ids: string[] }>(
        `select event_key, building_ids::text[] as building_ids from public.notification_channel_subscriptions
          where organization_id = '${A}' order by event_key`,
      );
      const scope = Object.fromEntries(rows.map((r) => [r.event_key, r.building_ids]));
      expect(scope["reservation.cancelled"]).toEqual([BLD1, BLD3]);
      expect(scope["reservation.same_day_cancel"]).toEqual([BLD1, BLD3]);
      expect(scope["reservation.same_day_new"]).toEqual([]);
      expect(scope["system.automation_failed"]).toEqual([]);
      expect(scope["guest_message.ai_handoff"]).toEqual([]);
    });

    it("건물을 전부 빼 두었던 회사는 그 알림의 구독 · 채널을 만들지 않는다", async () => {
      expect((await subs(F)).rows).toEqual([]);
      const { rows } = await db.query(`select 1 from public.notification_channels where organization_id = '${F}'`);
      expect(rows).toHaveLength(0);
    });

    it("다시 돌려도 회사가 지운 채널 · 구독이 되살아나지 않는다(구독 표가 비어 있을 때만 옮긴다)", async () => {
      expect((await subs(E)).rows.map((r) => r.ref)).toEqual(["automation.eonly", "automation.eonly"]);
      const count = async () =>
        (await db.query<{ c: number; s: number }>(
          `select (select count(*)::int from public.notification_channels) as c, (select count(*)::int from public.notification_channel_subscriptions) as s`,
        )).rows[0];
      await db.exec(`delete from public.notification_channels where organization_id = '${E}'`);
      await db.exec(`delete from public.notification_channel_subscriptions where organization_id = '${A}' and event_key = 'reservation.same_day_new'`);
      const before = await count();
      await db.exec(read(BACKFILL));
      expect(await count()).toEqual(before);
      expect((await subs(E)).rows).toEqual([]);
      expect((await subs(A)).rows.map((r) => r.event_key)).not.toContain("reservation.same_day_new");
    });
  });

  describe("표 규칙(0101)", () => {
    const channelOf = async (org: string) =>
      (await db.query<{ id: string }>(`select id from public.notification_channels where organization_id = '${org}' and provider_ref = 'ops_alert'`)).rows[0].id;
    const insertSub = async (org: string, channelId: string, eventKey: string, extra = "") =>
      db.exec(`insert into public.notification_channel_subscriptions (organization_id, channel_id, event_key${extra ? ", conditions" : ""})
               values ('${org}', '${channelId}', '${eventKey}'${extra ? `, '${extra}'::jsonb` : ""})`);

    it("모르는 제공자 · 이상한 주소 키는 막는다 · 같은 (회사, 제공자, 주소)는 하나", async () => {
      expect(await errorOf(db.exec(`insert into public.notification_channels (organization_id, provider, provider_ref) values ('${D}', 'fax', 'x')`))).toMatch(/check/);
      expect(await errorOf(db.exec(`insert into public.notification_channels (organization_id, provider, provider_ref) values ('${D}', 'slack', 'Bad Ref!')`))).toMatch(/check/);
      expect(await errorOf(db.exec(`insert into public.notification_channels (organization_id, provider, provider_ref) values ('${A}', 'slack', 'ops_alert')`))).toMatch(
        /notification_channels_ref_key|duplicate key/,
      );
    });

    it.each([
      ['{"channels":["airbnb","direct"],"minNights":2,"maxAmount":50000}', true],
      ["{}", true],
      ['{"unknown":1}', false],
      ['{"channels":["expedia"]}', false],
      ['{"channels":[]}', false],
      ['{"minNights":0}', false],
      ['{"minNights":1.5}', false],
      ['{"minNights":5,"maxNights":2}', false],
      ['{"minAmount":-1}', false],
      ['{"minAmount":"100"}', false],
      ["[]", false],
    ])("조건 %s → %s (앱 검사와 같은 규칙)", async (json, ok) => {
      const { rows } = await db.query<{ ok: boolean }>(`select public.notification_channel_conditions_ok('${json}'::jsonb) as ok`);
      expect(rows[0].ok).toBe(ok);
    });

    it("앱 검사(parseChannelConditions)와 DB 함수가 같은 판정을 낸다", async () => {
      const { parseChannelConditions } = await import("@/lib/notification-channels/model");
      const samples = [
        {},
        { channels: ["booking"] },
        { channels: ["airbnb", "airbnb"] },
        { minNights: 365 },
        { maxNights: 366 },
        { minAmount: 0, maxAmount: 0 },
        { minAmount: 10, maxAmount: 5 },
        { channels: "airbnb" },
        { nights: 2 },
      ];
      for (const sample of samples) {
        const { rows } = await db.query<{ ok: boolean }>(
          `select public.notification_channel_conditions_ok('${JSON.stringify(sample)}'::jsonb) as ok`,
        );
        expect({ sample, ok: rows[0].ok }).toEqual({ sample, ok: parseChannelConditions(sample) !== null });
      }
    });

    it("구독: 모르는 조건 키 · 이상한 사건 키 · 모르는 언어 · 다른 회사 채널 · 같은 사건 두 번은 막는다", async () => {
      const a = await channelOf(A);
      expect(await errorOf(insertSub(A, a, "reservation.new", '{"zzz":1}'))).toMatch(/conditions_check|check/);
      expect(await errorOf(insertSub(A, a, "Bad Key"))).toMatch(/event_check|check/);
      expect(
        await errorOf(db.exec(`insert into public.notification_channel_subscriptions (organization_id, channel_id, event_key, locale) values ('${A}', '${a}', 'reservation.new', 'fr')`)),
      ).toMatch(/check/);
      expect(await errorOf(insertSub(B, a, "reservation.new"))).toMatch(/channel_fkey|foreign key/);
      expect(await errorOf(insertSub(A, a, "guest_message.ai_handoff"))).toMatch(/notification_channel_subscriptions_key|duplicate key/);
    });

    it("채널을 지우면 구독 · 대기열 줄이 같이 사라진다", async () => {
      await db.exec(`insert into public.notification_channels (id, organization_id, provider, provider_ref) values ('${BUILDING}', '${D}', 'slack', 'automation.temp')`);
      await insertSub(D, BUILDING, "reservation.new");
      await db.exec(`insert into public.notification_slack_queue (organization_id, channel_id, event_key, dedupe_key, source_type) values ('${D}', '${BUILDING}', 'reservation.new', 'k1', 'reservation')`);
      await db.exec(`delete from public.notification_channels where id = '${BUILDING}'`);
      const left = await db.query(
        `select 1 from public.notification_channel_subscriptions where organization_id = '${D}' union all select 1 from public.notification_slack_queue where organization_id = '${D}'`,
      );
      expect(left.rows).toHaveLength(0);
    });
  });

  describe("RLS · 권한", () => {
    const count = (table: string) => async () => (await db.query<{ organization_id: string }>(`select distinct organization_id from public.${table}`)).rows.map((r) => r.organization_id);

    it("연결 읽기 권한이 있는 구성원은 자기 회사 줄만 읽는다", async () => {
      for (const table of ["notification_channels", "notification_channel_subscriptions"]) {
        expect(await asUser(USER_A, count(table))).toEqual([A]);
        expect(await asUser(USER_B, count(table))).toEqual([B]);
      }
    });

    it("권한이 없는 구성원은 0줄", async () => {
      for (const table of ["notification_channels", "notification_channel_subscriptions"]) {
        expect(await asUser(USER_NOCAP, count(table))).toEqual([]);
      }
    });

    it("authenticated 는 쓰지 못한다(insert · update · delete 권한 없음)", async () => {
      const denied = /permission denied/;
      expect(
        await asUser(USER_A, () => errorOf(db.exec(`insert into public.notification_channels (organization_id, provider, provider_ref) values ('${A}', 'slack', 'automation.mine')`))),
      ).toMatch(denied);
      expect(await asUser(USER_A, () => errorOf(db.exec(`update public.notification_channel_subscriptions set locale = 'en'`)))).toMatch(denied);
      expect(await asUser(USER_A, () => errorOf(db.exec(`delete from public.notification_channels`)))).toMatch(denied);
    });

    it("anon 은 읽지도 못한다 · 다시 채우기 함수는 authenticated 가 부를 수 없다", async () => {
      await db.exec(`set role anon;`);
      const anon = await errorOf(db.query(`select 1 from public.notification_channels`));
      await db.exec(`reset role;`);
      expect(anon).toMatch(/permission denied/);
      expect(await asUser(USER_A, () => errorOf(db.query(`select * from public.notification_slack_handoff_refill(10)`)))).toMatch(/permission denied/);
    });

    it("service_role 은 쓴다", async () => {
      await db.exec(`set role service_role;`);
      const message = await errorOf(
        db.exec(`insert into public.notification_channels (organization_id, provider, provider_ref) values ('${D}', 'slack', 'automation.svc');
                 delete from public.notification_channels where organization_id = '${D}' and provider_ref = 'automation.svc';`),
      );
      await db.exec(`reset role;`);
      expect(message).toBe("");
    });
  });

  describe("넘김 다시 채우기(0102)", () => {
    it("열린 넘김 × 그 사건을 건 채널 중 줄이 없는 짝만 · 건물 범위 · 회사 분리", async () => {
      await db.exec(`
        insert into public.ai_handoffs (id, organization_id, status, created_at) values
          ('${H1}', '${A}', 'open', now() - interval '5 minutes'),
          ('${H2}', '${A}', 'open', now() - interval '5 minutes'),
          ('33333333-0000-4000-8000-000000000003', '${A}', 'claimed', now() - interval '5 minutes'),
          ('44444444-0000-4000-8000-000000000004', '${A}', 'open', now() - interval '20 minutes'),
          ('55555555-0000-4000-8000-000000000005', '${A}', 'open', now()),
          ('66666666-0000-4000-8000-000000000006', '${D}', 'open', now() - interval '5 minutes');
      `);
      const refill = () => db.query<{ id: string; organization_id: string }>(`select id, organization_id from public.notification_slack_handoff_refill(200)`);
      // H1 은 옛 줄이 옮겨져 이미 있다 → H2 만.
      expect((await refill()).rows).toEqual([{ id: H2, organization_id: A }]);

      await db.exec(`update public.notification_channel_subscriptions set building_ids = '{${BUILDING}}'
                      where organization_id = '${A}' and event_key = 'guest_message.ai_handoff'`);
      expect((await refill()).rows).toEqual([]);
      await db.exec(`update public.ai_handoffs set building_id = '${BUILDING}' where id = '${H2}'`);
      expect((await refill()).rows).toEqual([{ id: H2, organization_id: A }]);
    });

    it("시험 DB 의 회사 기본 언어 칸은 운영과 같은 enum(app_language) — text 로 바꾸면 enum = text 비교 오류를 못 잡는다", async () => {
      const column = await db.query<{ udt_name: string }>(
        `select udt_name from information_schema.columns where table_schema = 'public' and table_name = 'organizations' and column_name = 'default_locale'`,
      );
      expect(column.rows).toEqual([{ udt_name: "app_language" }]);
    });

    it("조건이 걸린 구독은 다시 채우지 않는다(보내는 쪽과 같은 규칙)", async () => {
      const refill = () => db.query<{ id: string }>(`select id from public.notification_slack_handoff_refill(200)`);
      const setConditions = (value: string) =>
        db.exec(`update public.notification_channel_subscriptions set conditions = '${value}'
                  where organization_id = '${A}' and event_key = 'guest_message.ai_handoff'`);
      await setConditions('{"minNights": 2}');
      expect((await refill()).rows).toEqual([]);
      await setConditions("{}");
      expect((await refill()).rows).toEqual([{ id: H2 }]);
    });

    it("닫혀서 건너뛴 줄만 다시 후보 — 받는 곳 없음 · 구독 끔 · 보낸 줄 · 실패 줄 · 가는 중인 줄은 아니다", async () => {
      const refill = () => db.query<{ id: string }>(`select id from public.notification_slack_handoff_refill(200)`);
      await db.exec(`
        insert into public.notification_slack_queue (organization_id, channel_id, event_key, dedupe_key, source_type, source_id, status, last_error)
        select s.organization_id, s.channel_id, 'guest_message.ai_handoff', 'ai_handoff:${H2}', 'ai_handoff', '${H2}', 'skipped', 'slack_source_closed'
          from public.notification_channel_subscriptions s
         where s.organization_id = '${A}' and s.event_key = 'guest_message.ai_handoff'`);
      const set = (status: string, error: string | null) =>
        db.exec(`update public.notification_slack_queue set status = '${status}', last_error = ${error ? `'${error}'` : "null"}
                  where organization_id = '${A}' and dedupe_key = 'ai_handoff:${H2}'`);
      expect((await refill()).rows).toEqual([{ id: H2 }]);
      await set("skipped", "slack_not_configured");
      expect((await refill()).rows).toEqual([]);
      await set("skipped", "channel_unsubscribed");
      expect((await refill()).rows).toEqual([]);
      await set("failed", "slack:channel_not_found");
      expect((await refill()).rows).toEqual([]);
      await set("queued", null);
      expect((await refill()).rows).toEqual([]);
      await set("sent", null);
      expect((await refill()).rows).toEqual([]);
    });
  });
  describe("같은 바깥 채널은 회사 안에서 하나(0101)", () => {
    const SLOT = "automation.ch_c0d1";
    const channel = async (org: string, ref: string) =>
      (await db.query<{ external_id: string | null; display_name: string | null }>(
        `select external_id, display_name from public.notification_channels where organization_id = '${org}' and provider_ref = '${ref}'`,
      )).rows[0];
    const slotChannel = async (org: string, ref: string) =>
      (await db.query<{ channel_id: string | null }>(`select channel_id from public.organization_slack_targets where organization_id = '${org}' and target = '${ref}'`)).rows[0]?.channel_id;

    const refs = async (org: string) =>
      (await db.query<{ provider_ref: string }>(`select provider_ref from public.notification_channels where organization_id = '${org}' order by 1`)).rows.map((r) => r.provider_ref);

    it("옮기기 (나): 운영 알림 자리와 자동화 받는 곳이 같은 Slack 채널이면 운영 알림 자리가 남고 구독이 합쳐진다", async () => {
      expect((await subs(G)).rows).toEqual([
        { ref: "ops_alert", event_key: "guest_message.ai_handoff", locale: null },
        { ref: "ops_alert", event_key: "system.automation_failed", locale: null },
        { ref: "ops_alert", event_key: "system.health_alert", locale: null },
      ]);
      expect(await refs(G)).toEqual(["ops_alert"]);
      expect(await channel(G, "ops_alert")).toEqual({ external_id: "C0G", display_name: "#ops" });
    });

    it("옮기기 (가): 이미 그 Slack 채널의 알림 채널이 된 자리가 운영 알림 자리보다 먼저", async () => {
      expect(await refs(H)).toEqual(["automation.aaa"]);
      expect((await subs(H)).rows.map((r) => `${r.ref}|${r.event_key}`)).toEqual([
        "automation.aaa|guest_message.ai_handoff",
        "automation.aaa|reservation.cancelled",
        "automation.aaa|reservation.same_day_cancel",
        "automation.aaa|system.automation_failed",
        "automation.aaa|system.health_alert",
      ]);
    });

    it("옮기기 (나): 운영 알림 자리가 없으면 업무일지 자리가 남는다 · (다) 제품 자리가 꺼져 있으면 자리 이름 순서", async () => {
      expect(await refs(I)).toEqual(["daily_report"]);
      expect((await subs(I)).rows).toEqual([{ ref: "daily_report", event_key: "reservation.same_day_new", locale: null }]);
      expect(await refs(J)).toEqual(["automation.alpha"]);
      expect((await subs(J)).rows).toEqual([{ ref: "automation.alpha", event_key: "reservation.same_day_new", locale: null }]);
    });

    it("옮기기는 자리 · 자동화 작업 · 자동화 받는 곳을 한 줄도 바꾸지 않는다 — 모인 쪽 자리를 쓰던 정시 발송 · 업무일지가 끊기지 않는다", async () => {
      expect(await settingsSnapshot()).toBe(settingsBefore);
      // 모인 자리(automation.dev)를 쓰는 일일 리포트 받는 곳: 자리 줄이 그대로 있고 같은 Slack 채널을 가리킨다.
      const { rows } = await db.query<{ job_key: string; channel_id: string | null }>(
        `select d.job_key, t.channel_id from public.automation_destinations d
           left join public.organization_slack_targets t
             on t.organization_id = d.organization_id and t.target = 'automation.' || lower(d.channel_key)
          where d.organization_id = '${G}' order by 1`,
      );
      expect(rows).toEqual([{ job_key: "daily_report", channel_id: "C0G" }, { job_key: "failure_alert", channel_id: "C0G" }]);
    });

    it("옮긴 뒤: 알림 채널마다 자리가 있고(끊긴 채널 없음), 회사 안에서 같은 바깥 채널을 쓰는 알림 채널은 하나", async () => {
      const dangling = await db.query(
        `select c.organization_id, c.provider_ref from public.notification_channels c
          where c.organization_id in ('${G}', '${H}', '${I}', '${J}')
            and not exists (select 1 from public.organization_slack_targets t where t.organization_id = c.organization_id and t.target = c.provider_ref)`,
      );
      expect(dangling.rows).toEqual([]);
      const dup = await db.query(
        `select organization_id, external_id from public.notification_channels where external_id is not null group by 1, 2 having count(*) > 1`,
      );
      expect(dup.rows).toEqual([]);
    });

    it("올릴 때 자리의 바깥 채널 id 와 이름(#채널이름)이 따라온다 — 서버가 넣은 external_id 는 믿지 않는다", async () => {
      await db.exec(`insert into public.organization_slack_targets (organization_id, target, channel_id, channel_name) values ('${D}', '${SLOT}', 'C0D1', 'front');
                     insert into public.notification_channels (organization_id, provider, provider_ref, external_id) values ('${D}', 'slack', '${SLOT}', 'FAKE');`);
      expect(await channel(D, SLOT)).toEqual({ external_id: "C0D1", display_name: "#front" });
    });

    it("같은 Slack 채널을 다른 자리 이름으로 또 올리면 유니크 오류 · 다른 회사는 같은 id 를 쓸 수 있다", async () => {
      await db.exec(`insert into public.organization_slack_targets (organization_id, target, channel_id) values ('${D}', 'daily_report', 'C0D1'), ('${F}', '${SLOT}', 'C0D1');`);
      expect(
        await errorOf(db.exec(`insert into public.notification_channels (organization_id, provider, provider_ref) values ('${D}', 'slack', 'daily_report')`)),
      ).toMatch(/notification_channels_external_key/);
      expect(await errorOf(db.exec(`insert into public.notification_channels (organization_id, provider, provider_ref) values ('${F}', 'slack', '${SLOT}')`))).toBe("");
      // 알림 채널이 아닌 자리끼리는 같은 Slack 채널을 가리켜도 된다(업무일지 · 자동화 받는 곳은 지금처럼).
      expect(await errorOf(db.exec(`insert into public.organization_slack_targets (organization_id, target, channel_id) values ('${D}', 'automation.legacy', 'C0D1')`))).toBe("");
    });

    it("채널 바꾸기: 이미 다른 알림 채널이 쓰는 Slack 채널로 바꾸면 자리 쓰기까지 되돌아간다", async () => {
      await db.exec(`update public.organization_slack_targets set channel_id = 'C0D2' where organization_id = '${D}' and target = 'daily_report';
                     insert into public.notification_channels (organization_id, provider, provider_ref) values ('${D}', 'slack', 'daily_report');`);
      expect(await channel(D, "daily_report")).toEqual({ external_id: "C0D2", display_name: null });
      const upsert = `insert into public.organization_slack_targets (organization_id, target, channel_id, channel_name) values ('${D}', 'daily_report', 'C0D1', 'front')
                      on conflict (organization_id, target) do update set channel_id = excluded.channel_id, channel_name = excluded.channel_name`;
      expect(await errorOf(db.exec(upsert))).toMatch(/notification_channels_external_key/);
      expect(await slotChannel(D, "daily_report")).toBe("C0D2");
      expect(await channel(D, "daily_report")).toEqual({ external_id: "C0D2", display_name: null });
    });

    it("채널 바꾸기: 바깥 채널 id 가 따라오고, 자동으로 붙은 이름만 새 이름이 된다(사람이 적은 이름은 그대로)", async () => {
      await db.exec(`update public.organization_slack_targets set channel_id = 'C0D9', channel_name = 'lobby' where organization_id = '${D}' and target = '${SLOT}'`);
      expect(await channel(D, SLOT)).toEqual({ external_id: "C0D9", display_name: "#lobby" });
      await db.exec(`update public.notification_channels set display_name = '프런트' where organization_id = '${D}' and provider_ref = '${SLOT}';
                     update public.organization_slack_targets set channel_id = 'C0D8', channel_name = 'desk' where organization_id = '${D}' and target = '${SLOT}';`);
      expect(await channel(D, SLOT)).toEqual({ external_id: "C0D8", display_name: "프런트" });
      // 비운 자리(C0D9)는 다시 쓸 수 있다.
      expect(await errorOf(db.exec(`update public.organization_slack_targets set channel_id = 'C0D9' where organization_id = '${D}' and target = 'daily_report'`))).toBe("");
    });

    it("자리를 지우면 알림 채널은 남고 바깥 채널 id 만 비운다", async () => {
      await db.exec(`delete from public.organization_slack_targets where organization_id = '${D}' and target = '${SLOT}'`);
      expect(await channel(D, SLOT)).toEqual({ external_id: null, display_name: "프런트" });
      await db.exec(`delete from public.notification_channels where organization_id = '${D}'; delete from public.organization_slack_targets where organization_id in ('${D}', '${F}') and target <> 'ops_alert';
                     delete from public.notification_channels where organization_id = '${F}' and provider_ref = '${SLOT}';`);
    });
  });

  describe("저장 함수(0104) — 한 번에 · 회사 안에서만", () => {
    const asService = async <T>(run: () => Promise<T>): Promise<T> => {
      await db.exec(`set role service_role;`);
      try {
        return await run();
      } finally {
        await db.exec(`reset role;`);
      }
    };
    const rowsOf = async (org: string, ref: string) =>
      (await db.query<{ event_key: string; building_ids: string[]; locale: string | null; conditions: Record<string, unknown> }>(
        `select s.event_key, s.building_ids, s.locale, s.conditions from public.notification_channel_subscriptions s
           join public.notification_channels c on c.id = s.channel_id
          where s.organization_id = '${org}' and c.provider_ref = '${ref}' order by 1`,
      )).rows;
    const idOf = async (org: string, ref: string) =>
      (await db.query<{ id: string }>(`select id from public.notification_channels where organization_id = '${org}' and provider_ref = '${ref}'`)).rows[0].id;
    const save = (org: string, channelId: string, buildings: string[], locale: string | null) =>
      `select public.notification_channel_save_options('${org}', '${channelId}', '{${buildings.join(",")}}'::uuid[], '{reservation.new,reservation.cancelled}'::text[], ${locale ? `'${locale}'` : "null"}) as n`;
    const enable = (org: string, channelId: string, eventKey: string, buildings: string[], locale: string | null) =>
      `select public.notification_channel_enable_event('${org}', '${channelId}', '${eventKey}', '{${buildings.join(",")}}'::uuid[], ${locale ? `'${locale}'` : "null"}) as created`;
    let mine = "";
    let theirs = "";

    beforeAll(async () => {
      await db.exec(`insert into public.notification_channels (organization_id, provider, provider_ref) values ('${A}', 'slack', 'automation.rpc_a'), ('${B}', 'slack', 'automation.rpc_b');`);
      mine = await idOf(A, "automation.rpc_a");
      theirs = await idOf(B, "automation.rpc_b");
      await db.exec(`insert into public.notification_channel_subscriptions (organization_id, channel_id, event_key, conditions, locale) values
        ('${A}', '${mine}', 'reservation.new', '{"minNights": 2}', 'ja'), ('${A}', '${mine}', 'reservation.cancelled', '{}', null),
        ('${A}', '${mine}', 'system.health_alert', '{}', null), ('${B}', '${theirs}', 'reservation.new', '{}', null);`);
    });

    it("그 채널의 구독 전부를 한 문장으로 — 건물은 건물 사건에만 · 언어는 전부 · 조건은 그대로 · 다른 채널 · 다른 회사는 그대로", async () => {
      const front = JSON.stringify(await rowsOf(A, "automation.front"));
      const result = await asService(() => db.query<{ n: number }>(save(A, mine, [BLD1, BLD3], "en")));
      expect(result.rows[0].n).toBe(3);
      expect(await rowsOf(A, "automation.rpc_a")).toEqual([
        { event_key: "reservation.cancelled", building_ids: [BLD1, BLD3], locale: "en", conditions: {} },
        { event_key: "reservation.new", building_ids: [BLD1, BLD3], locale: "en", conditions: { minNights: 2 } },
        { event_key: "system.health_alert", building_ids: [], locale: "en", conditions: {} },
      ]);
      expect(JSON.stringify(await rowsOf(A, "automation.front"))).toBe(front);
      expect(await rowsOf(B, "automation.rpc_b")).toEqual([{ event_key: "reservation.new", building_ids: [], locale: null, conditions: {} }]);
    });

    it("다른 회사의 채널 id · 다른 회사의 건물 id 를 넣으면 오류 — 어느 회사 줄도 바뀌지 않는다", async () => {
      const before = JSON.stringify([await rowsOf(A, "automation.rpc_a"), await rowsOf(B, "automation.rpc_b")]);
      expect(await asService(() => errorOf(db.query(save(A, theirs, [], "ko"))))).toMatch(/channel_not_found/);
      expect(await asService(() => errorOf(db.query(save(B, mine, [], "ko"))))).toMatch(/channel_not_found/);
      expect(await asService(() => errorOf(db.query(save(A, mine, [BLD1, BLD_F], "ko"))))).toMatch(/invalid_buildings/);
      expect(await asService(() => errorOf(db.query(enable(A, theirs, "reservation.same_day_new", [], null))))).toMatch(/channel_not_found/);
      expect(await asService(() => errorOf(db.query(enable(A, mine, "reservation.same_day_new", [BLD_F], null))))).toMatch(/invalid_buildings/);
      expect(JSON.stringify([await rowsOf(A, "automation.rpc_a"), await rowsOf(B, "automation.rpc_b")])).toBe(before);
    });

    it("틀린 언어는 표 규칙이 막고, 그때 건물 범위도 바뀌지 않는다(전부 아니면 전무)", async () => {
      const before = JSON.stringify(await rowsOf(A, "automation.rpc_a"));
      expect(await asService(() => errorOf(db.query(save(A, mine, [BLD2], "fr"))))).toMatch(/locale/);
      expect(JSON.stringify(await rowsOf(A, "automation.rpc_a"))).toBe(before);
    });

    it("사건 켜기: 건물 범위 · 언어가 같이 들어간다 · 이미 켜져 있으면 false(조건은 그대로)", async () => {
      const made = await asService(() => db.query<{ created: boolean }>(enable(A, mine, "reservation.same_day_new", [BLD2], "ja")));
      expect(made.rows[0].created).toBe(true);
      const again = await asService(() => db.query<{ created: boolean }>(enable(A, mine, "reservation.new", [BLD2], null)));
      expect(again.rows[0].created).toBe(false);
      const rows = await rowsOf(A, "automation.rpc_a");
      expect(rows.find((row) => row.event_key === "reservation.same_day_new")).toEqual({ event_key: "reservation.same_day_new", building_ids: [BLD2], locale: "ja", conditions: {} });
      expect(rows.find((row) => row.event_key === "reservation.new")).toEqual({ event_key: "reservation.new", building_ids: [BLD2], locale: null, conditions: { minNights: 2 } });
    });

    it("authenticated · anon 은 두 함수를 부르지 못한다(자기 회사 채널이어도)", async () => {
      expect(await asUser(USER_A, () => errorOf(db.query(save(A, mine, [], "ko"))))).toMatch(/permission denied/);
      expect(await asUser(USER_A, () => errorOf(db.query(enable(A, mine, "reservation.new", [], "ko"))))).toMatch(/permission denied/);
      await db.exec(`set role anon;`);
      const anon = [await errorOf(db.query(save(A, mine, [], "ko"))), await errorOf(db.query(enable(A, mine, "reservation.new", [], "ko")))];
      await db.exec(`reset role;`);
      for (const message of anon) expect(message).toMatch(/permission denied/);
    });
  });
});
