import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 0-I D 웹훅 1단계(DB) — 202702060101_notification_webhooks.sql.
 * 앞 절은 파일만, 뒤 절은 실제 Postgres(PGlite)에 올려 제약 · 한도 · 가져가기 · 다시 시도 · 자동 중지 · 역할별 권한을 본다.
 *   FOLDY_PGLITE_DIR=/path/to/pglite-install npx vitest run src/lib/__tests__/webhook-deliveries-sql.test.ts
 * 진짜 동시 실행(5개 한도 경쟁 · 같은 줄을 두 곳이 가져가기)은 PGlite(연결 하나)로 못 본다 —
 * 로컬 Supabase 에 여러 연결로 돌리는 webhook-deliveries-local.test.ts 가 본다.
 */

const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;
const FILE = "202702060101_notification_webhooks.sql";
const sql = readFileSync(join(process.cwd(), "supabase/migrations", FILE), "utf8");
const body = sql.replace(/--.*$/gm, "");

const FUNCTIONS = [
  "notification_webhook_max_per_org()",
  "notification_webhook_daily_limit()",
  "notification_webhook_retry_delay(integer)",
  "notification_channels_webhook_limit()",
  "notification_channels_webhook_cleanup()",
  "notification_webhooks_guard()",
  "notification_webhook_take_daily_slot(uuid)",
  "notification_webhook_create(uuid, text, text, text, text, text, boolean)",
  "notification_webhook_close_open(uuid, text)",
  "notification_webhook_set_status(uuid, uuid, text, text)",
  "notification_webhook_enqueue(uuid, uuid, text, text, jsonb, boolean)",
  "notification_webhook_claim(integer, integer, integer, uuid)",
  "notification_webhook_finish(uuid, uuid, integer, text, integer)",
  "notification_webhook_resend(uuid, uuid)",
  "notification_webhook_cleanup()",
  "notification_webhook_tick()",
  "notification_webhook_release_daily_slot(uuid)",
  "notification_webhook_drop_stale_drafts(uuid)",
  "notification_webhook_pending_pause_notices(integer)",
  "notification_webhook_mark_pause_notified(uuid, uuid, timestamp with time zone)",
  "notification_webhook_recheck(uuid, uuid)",
  "notification_webhook_defer(uuid, uuid, integer)",
  "notification_webhook_recent_stats(uuid)",
  "notification_slack_handoff_refill(integer)",
];

describe("웹훅 마이그레이션 파일 — PGlite 없이", () => {
  it("provider 제약을 바꿔 달고 웹훅 줄은 바깥 id 를 비운다", () => {
    expect(body).toContain("drop constraint if exists notification_channels_provider_check");
    expect(body).toMatch(/check \(provider in \('slack', 'webhook'\)\)/);
    expect(body).toMatch(/provider <> 'webhook' or \(external_id is null and provider_ref ~ '\^wh_\[a-z0-9\]\{8,32\}\$'\)/);
  });

  it("URL · 비밀값을 담는 칸이 없다 — 표시용 값만", () => {
    const table = body.slice(body.indexOf("create table if not exists public.notification_webhooks"), body.indexOf("create index if not exists notification_webhooks_org_idx"));
    expect(table).toMatch(/url_host text not null/);
    expect(table).toMatch(/url_last4 text not null/);
    expect(table).not.toMatch(/\b(url|secret|signing_secret|token)\s+text/);
  });

  it("보낸 기록 표에 응답 본문 칸이 없고 내용은 20KB 까지", () => {
    const table = body.slice(body.indexOf("create table if not exists public.notification_webhook_deliveries"), body.indexOf("create unique index if not exists notification_webhook_deliveries_dedupe_key"));
    expect(table).not.toMatch(/response_body|last_response_body|response_text/);
    expect(table).toContain("octet_length(payload::text) <= 20480");
    expect(table).toMatch(/status in \('pending', 'retry_wait', 'sent', 'failed', 'not_sent'\)/);
  });

  it("세 표 모두 RLS 켬 · anon/authenticated 쓰기 없음 · 기록과 건수 표는 서버만", () => {
    for (const table of ["notification_webhooks", "notification_webhook_deliveries", "notification_webhook_daily_counts"]) {
      expect(body).toContain(`alter table public.${table} enable row level security`);
      expect(body).toContain(`revoke all on table public.${table} from public, anon, authenticated`);
      expect(body).toContain(`grant select, insert, update, delete on table public.${table} to service_role`);
    }
    expect(body).toContain("grant select on table public.notification_webhooks to authenticated");
    expect(body.match(/grant [a-z, ]+ on table [a-z_.]+ to authenticated/g)).toHaveLength(1);
    expect(body).not.toMatch(/to anon\b/);
    expect(body).not.toMatch(/for (insert|update|delete|all)\s+to/i);
    expect(body.match(/capability_organization_ids\('integrations\.read'\)/g)).toHaveLength(1);
  });

  it("함수는 모두 search_path 를 비우고 service_role 만 실행한다", () => {
    const created = body.match(/create or replace function public\.\w+/g) ?? [];
    expect(created).toHaveLength(FUNCTIONS.length);
    expect(body.match(/set search_path = ''/g)).toHaveLength(FUNCTIONS.length);
    for (const signature of FUNCTIONS) expect(body).toContain(`'public.${signature}'`);
    expect(body).toContain("revoke all on function %s from public, anon, authenticated");
    expect(body).toContain("grant execute on function %s to service_role");
    // security definer 는 Vault 를 읽는 틱 · 비밀값 참조를 지우는 트리거 · (원래부터 그랬던) 넘김 다시 채우기 셋뿐
    expect(body.match(/security definer/g)).toHaveLength(3);
  });

  it("가져가기 — 임대 중인 줄 수는 한 번만 센다(줄마다 세면 밀린 줄 수의 제곱으로 느려진다)", () => {
    const claim = body.slice(body.indexOf("function public.notification_webhook_claim("), body.indexOf("function public.notification_webhook_finish("));
    expect(claim).toMatch(/busy as materialized \(\s*select \w+\.channel_id, count\(\*\)/);
    const ranked = claim.slice(claim.indexOf("ranked as ("), claim.indexOf("picked as ("));
    expect(ranked).not.toMatch(/select count\(/);
    expect(ranked).toContain("coalesce(busy.n, 0)");
  });

  it("알림 발송 틱(60초)은 건드리지 않고 따로 틱 · 따로 경로를 쓴다", () => {
    expect(body).not.toMatch(/function public\.notification_dispatch_tick/);
    expect(body).not.toContain("/api/notifications/dispatch");
    expect(body).toContain("'/api/cron/webhooks'");
    expect(body).toContain("cron.schedule('notification-webhook-dispatch', '* * * * *'");
  });

  it("회사 id · 회사 이름 · 시간대 · 서비스 주소를 박지 않는다", () => {
    expect(body).not.toMatch(/'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'/i);
    expect(body).not.toMatch(/stayops|haru|stay ari/i);
    expect(body).not.toMatch(/Asia\/Tokyo|'JPY'/);
    expect(body).not.toMatch(/hooks\.zapier\.com|make\.com/);
    expect(body).toMatch(/now\(\) at time zone o\.timezone/);
  });

  it("적용된 표를 지우거나 다시 만들지 않는다", () => {
    expect(body).not.toMatch(/drop table|truncate/i);
    expect(body).not.toMatch(/create table (?!if not exists)/);
  });
});

type Db = { query: <T = Record<string, unknown>>(sql: string) => Promise<{ rows: T[] }>; exec: (sql: string) => Promise<unknown> };

// 가짜 회사 넷 — A(+14시간) · B(−12시간) · C · D
const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const C = "cccccccc-0000-4000-8000-000000000003";
const D = "dddddddd-0000-4000-8000-000000000004";
const USER_A = "a1a1a1a1-0000-4000-8000-00000000000a";
const USER_B = "b1b1b1b1-0000-4000-8000-00000000000b";
const USER_NOCAP = "c1c1c1c1-0000-4000-8000-00000000000c";

/** 마이그레이션이 기대는 것만 — 칸 · 제약은 원래 마이그레이션(202701220101 · 202612200101 · 202612020009)과 같게. */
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
  create table public.organizations (id uuid primary key, timezone text not null);
  grant select on table public.organizations to service_role;
  create table public.test_caps (user_id uuid, organization_id uuid, capability text);
  create function public.capability_organization_ids(target_capability text) returns uuid[]
    language sql stable security definer set search_path = '' as
    $f$ select coalesce(array_agg(c.organization_id), '{}'::uuid[]) from public.test_caps c
         where c.user_id = auth.uid() and c.capability = target_capability $f$;
  create function public.notification_event_key_ok(value text) returns boolean language sql immutable as
    $f$ select value is not null and char_length(value) <= 80 and value ~ '^(\\*|[a-z][a-z_]*(\\.[a-z][a-z_]*)*)$' $f$;
  create function public.notification_touch_updated() returns trigger language plpgsql as
    $f$ begin new.updated_at := now(); if tg_op = 'UPDATE' then new.created_at := old.created_at; end if; return new; end $f$;
  create table public.notification_channels (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations (id) on delete cascade,
    provider text not null check (provider in ('slack')),
    provider_ref text not null check (provider_ref ~ '^[a-z0-9_.]{1,80}$'),
    display_name text check (display_name is null or length(display_name) between 1 and 80),
    external_id text check (external_id is null or external_id ~ '^[A-Za-z0-9_.:-]{1,64}$'),
    include_booking_details boolean not null default false,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint notification_channels_ref_key unique (organization_id, provider, provider_ref),
    constraint notification_channels_id_org_key unique (id, organization_id)
  );
  alter table public.notification_channels enable row level security;
  grant select, insert, update, delete on table public.notification_channels to service_role;
  create table public.notification_usage_daily (
    organization_id uuid not null references public.organizations (id) on delete cascade,
    day date not null, channel text not null, sent_count integer not null default 0,
    constraint notification_usage_daily_channel_check check (channel in ('in_app', 'push', 'expo', 'slack')),
    primary key (organization_id, day, channel));
  create function public.notification_record_usage(p_organization_id uuid, p_channel text, p_count integer default 1)
    returns void language sql security definer set search_path = '' as
    $f$ insert into public.notification_usage_daily (organization_id, day, channel, sent_count)
        values (p_organization_id, (now() at time zone 'utc')::date, p_channel, p_count)
        on conflict (organization_id, day, channel) do update set sent_count = public.notification_usage_daily.sent_count + excluded.sent_count $f$;
  create table public.organization_secret_refs (
    organization_id uuid not null references public.organizations (id) on delete cascade,
    purpose text not null, primary key (organization_id, purpose));
  grant select, insert, update, delete on table public.organization_secret_refs to service_role;
  create table public.ai_handoffs (id uuid primary key default gen_random_uuid(), organization_id uuid not null, status text not null default 'open',
    reason_code text, conversation_id uuid, building_id uuid, created_at timestamptz not null default now());
  create table public.notification_channel_subscriptions (organization_id uuid not null, channel_id uuid not null references public.notification_channels (id) on delete cascade,
    event_key text not null, building_ids uuid[] not null default '{}', conditions jsonb not null default '{}'::jsonb);
  create table public.notification_slack_queue (organization_id uuid, channel_id uuid, event_key text, dedupe_key text, status text, last_error text);
  create table public.auth_attempts (
    id bigint generated always as identity primary key,
    action text not null, key_kind text not null, key_hash text not null, attempted_at timestamptz not null default now(),
    constraint auth_attempts_action_check check (action in ('sign_in', 'sign_up', 'resend_signup', 'password_reset', 'invite', 'recruit', 'client_error', 'lock_notice')));
  create table public.test_settings (k text primary key, v text);
  create function public.app_cron_base_url() returns text language sql stable as $f$ select v from public.test_settings where k = 'base' $f$;
  create schema vault;
  create table vault.secrets (name text primary key, secret text);
  create view vault.decrypted_secrets as select name, secret as decrypted_secret from vault.secrets;
  create schema net;
  create table net.calls (url text, headers jsonb);
  create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds integer) returns bigint
    language sql as $f$ insert into net.calls values (url, headers) returning 1::bigint $f$;
  create schema cron;
  create table cron.job (jobname text primary key, schedule text, command text);
  create function cron.schedule(p_name text, p_schedule text, p_command text) returns bigint
    language sql as $f$ insert into cron.job values (p_name, p_schedule, p_command) returning 1::bigint $f$;
  create function cron.unschedule(p_name text) returns boolean
    language sql as $f$ delete from cron.job where jobname = p_name returning true $f$;
`;

const SEED = `
  insert into public.organizations (id, timezone) values
    ('${A}', 'Pacific/Kiritimati'), ('${B}', 'Etc/GMT+12'), ('${C}', 'UTC'), ('${D}', 'UTC');
  insert into public.test_caps values ('${USER_A}', '${A}', 'integrations.read'), ('${USER_B}', '${B}', 'integrations.read');
`;

const DELAYS_MIN = [1, 5, 30, 120, 300, 600, 840, 1200, 1440];

describe.skipIf(!PGLITE_DIR)("웹훅 마이그레이션 — 실제 Postgres(PGlite)", () => {
  let db: Db;
  const rows = async <T = Record<string, unknown>>(text: string) => (await db.query<T>(text)).rows;
  const one = async <T = Record<string, unknown>>(text: string) => (await rows<T>(text))[0];
  const fails = async (text: string) => {
    try {
      await db.exec(text);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  };
  /** 역할을 바꿔 한 문장 — 끝나면 원래대로. */
  const as = async <T>(role: "authenticated" | "anon" | "service_role", uid: string | null, run: () => Promise<T>) => {
    await db.exec(`set test.uid = '${uid ?? ""}'; set role ${role};`);
    try {
      return await run();
    } finally {
      await db.exec("reset role; set test.uid = '';");
    }
  };
  const createWebhook = async (org: string, status: "draft" | "active" = "active") => {
    const row = await one<{ channel_id: string; provider_ref: string }>(
      `select * from public.notification_webhook_create('${org}', 'Hook', 'hooks.example.test', 'ab12', 'cd34', null, false)`,
    );
    if (status === "active") await db.exec(`select public.notification_webhook_set_status('${org}', '${row.channel_id}', 'active')`);
    return row;
  };
  const enqueue = (org: string, channel: string, key: string, event = "reservation.created") =>
    one<{ result: string; delivery_id: string | null; webhook_id: string | null }>(
      `select * from public.notification_webhook_enqueue('${org}', '${channel}', '${event}', '${key}', '{"type":"${event}","data":{}}'::jsonb, ${event === "webhook.test"})`,
    );
  const claim = (limit = 20, per = 5, only: string | null = null) =>
    rows<{ id: string; organization_id: string; channel_id: string; lease_token: string; attempts: number; webhook_id: string; provider_ref: string; include_booking_details: boolean }>(
      `select * from public.notification_webhook_claim(${limit}, ${per}, 120, ${only ? `'${only}'` : "null"})`,
    );
  const finish = async (id: string, lease: string, code: number | null, retryAfter: number | null = null) =>
    (await one<{ r: string }>(`select public.notification_webhook_finish('${id}', '${lease}', ${code ?? "null"}, null, ${retryAfter ?? "null"}) as r`)).r;
  const reset = () =>
    db.exec(`
      delete from public.notification_channels;
      delete from public.ai_handoffs;
      delete from public.notification_webhook_daily_counts;
      delete from public.notification_usage_daily;
      delete from public.organization_secret_refs;
    `);

  beforeAll(async () => {
    const { PGlite } = (await import(pathToFileURL(join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist/index.js")).href)) as {
      PGlite: new () => Db;
    };
    db = new PGlite();
    await db.exec(SCHEMA);
    await db.exec(SEED);
    await db.exec(sql);
    await db.exec(sql); // 다시 돌려도 같다
  }, 120_000);

  it("두 번 돌려도 크론 작업은 하나씩", async () => {
    const jobs = await rows<{ jobname: string }>("select jobname from cron.job order by 1");
    expect(jobs.map((j) => j.jobname)).toEqual(["notification-webhook-cleanup", "notification-webhook-dispatch"]);
  });

  it("provider 는 slack · webhook 만 — 웹훅 줄은 바깥 id 없음 · 자리 이름 wh_…", async () => {
    await reset();
    expect(await fails(`insert into public.notification_channels (organization_id, provider, provider_ref) values ('${C}', 'teams', 'x')`)).toMatch(/provider_check/);
    expect(await fails(`insert into public.notification_channels (organization_id, provider, provider_ref) values ('${C}', 'webhook', 'https_example')`)).toMatch(/webhook_shape_check/);
    expect(
      await fails(`insert into public.notification_channels (organization_id, provider, provider_ref, external_id) values ('${C}', 'webhook', 'wh_abcdefgh12', 'C0X')`),
    ).toMatch(/webhook_shape_check/);
    expect(await fails(`insert into public.notification_channels (organization_id, provider, provider_ref) values ('${C}', 'slack', 'ops_alert')`)).toBeNull();
    const hook = await createWebhook(C, "draft");
    expect(hook.provider_ref).toMatch(/^wh_[a-z0-9]{20}$/);
    // 웹훅 줄은 웹훅 채널에만 · 채널의 제공자는 못 바꾼다
    const slack = await one<{ id: string }>(`select id from public.notification_channels where provider = 'slack'`);
    expect(await fails(`insert into public.notification_webhooks (channel_id, organization_id, url_host, url_last4) values ('${slack.id}', '${C}', 'a.test', 'abcd')`)).toMatch(
      /webhook_channel_required/,
    );
    expect(await fails(`update public.notification_channels set provider = 'slack', provider_ref = 'x' where id = '${hook.channel_id}'`)).toMatch(/webhook_channel_immutable/);
    // 도메인 칸에 URL 을 통째로 넣지 못한다
    expect(await fails(`update public.notification_webhooks set url_host = 'hooks.example.test/secret/path' where channel_id = '${hook.channel_id}'`)).toMatch(/url_host/);
    // 멈춤 상태는 이유 · 때와 같이
    expect(await fails(`update public.notification_webhooks set status = 'paused' where channel_id = '${hook.channel_id}'`)).toMatch(/pause_check/);
  });

  it("회사당 웹훅 5개 — 6번째는 막히고 다른 회사 · Slack 채널은 상관없다", async () => {
    await reset();
    await db.exec(`insert into public.notification_channels (organization_id, provider, provider_ref) values ('${C}', 'slack', 'ops_alert')`);
    for (let i = 0; i < 5; i += 1) await createWebhook(C);
    expect(await fails(`select * from public.notification_webhook_create('${C}', 'Six', 'a.test', 'abcd')`)).toMatch(/webhook_limit_reached/);
    expect((await one<{ n: number }>(`select count(*)::int as n from public.notification_channels where organization_id = '${C}' and provider = 'webhook'`)).n).toBe(5);
    expect((await one<{ n: number }>(`select count(*)::int as n from public.notification_webhooks where organization_id = '${C}'`)).n).toBe(5);
    await createWebhook(D);
    // 하나 지우면 다시 하나 만들 수 있다
    await db.exec(`delete from public.notification_channels where id = (select id from public.notification_channels where organization_id = '${C}' and provider = 'webhook' limit 1)`);
    await createWebhook(C);
  });

  it("한도는 켠 적 있는 웹훅만 센다 — 켠 것 4 + 초안 2 면 초안 하나만 켜지고, 자동 중지 재개는 한도에 막히지 않는다", async () => {
    await reset();
    const live: { channel_id: string }[] = [];
    for (let i = 0; i < 4; i += 1) live.push(await createWebhook(C));
    const d1 = await createWebhook(C, "draft");
    const d2 = await createWebhook(C, "draft"); // 초안은 자리를 쓰지 않는다 — 6번째 줄도 만들어진다
    const setStatus = async (id: string, status: string, reason: string | null = null) =>
      (await one<{ r: string }>(`select public.notification_webhook_set_status('${C}', '${id}', '${status}', ${reason ? `'${reason}'` : "null"}) as r`)).r;
    const row = (id: string) => one<{ status: string; activated: boolean }>(`select status, activated_at is not null as activated from public.notification_webhooks where channel_id = '${id}'`);
    expect(await setStatus(d1.channel_id, "active")).toBe("active");
    expect(await setStatus(d2.channel_id, "active")).toBe("limit");
    expect(await row(d2.channel_id)).toEqual({ status: "draft", activated: false });
    // 켠 것이 5개면 새로 만들기도 막힌다(만들기 · 켜기가 같은 셈)
    expect(await fails(`select * from public.notification_webhook_create('${C}', 'Six', 'a.test', 'abcd')`)).toMatch(/webhook_limit_reached/);
    // 자동 중지 · 사람이 멈춘 웹훅은 이미 자리를 가진 것 — 다시 켜기는 막히지 않는다
    expect(await setStatus(live[0].channel_id, "paused_auto", "failing_3d")).toBe("paused_auto");
    expect(await setStatus(live[0].channel_id, "active")).toBe("active");
    expect(await setStatus(live[1].channel_id, "paused")).toBe("paused");
    expect(await setStatus(d2.channel_id, "active")).toBe("limit"); // 멈춘 웹훅도 자리를 쓴다
    expect(await setStatus(live[1].channel_id, "active")).toBe("active");
    // 켠 것을 하나 지우면 남은 초안을 켤 수 있다
    await db.exec(`delete from public.notification_channels where id = '${live[2].channel_id}'`);
    expect(await setStatus(d2.channel_id, "active")).toBe("active");
    expect(await row(d2.channel_id)).toEqual({ status: "active", activated: true });
    // 다른 회사는 따로 센다
    await createWebhook(D);
  });

  it("넣기 — 켜진 웹훅은 queued · 초안/멈춤은 not_sent · 같은 사건은 한 번 · 남의 채널은 모름", async () => {
    await reset();
    const active = await createWebhook(C);
    const draft = await createWebhook(C, "draft");
    const first = await enqueue(C, active.channel_id, "res:1");
    expect(first.result).toBe("queued");
    expect(first.webhook_id).toMatch(/^msg_[a-z0-9]{32}$/);
    expect((await enqueue(C, active.channel_id, "res:1")).result).toBe("duplicate");
    expect((await enqueue(C, draft.channel_id, "res:1")).result).toBe("not_sent");
    expect((await enqueue(D, active.channel_id, "res:1")).result).toBe("unknown_channel");
    // 테스트 이벤트는 초안에도 보낸다
    expect((await enqueue(C, draft.channel_id, "test:1", "webhook.test")).result).toBe("queued");
    expect(await fails(`select * from public.notification_webhook_enqueue('${C}', '${active.channel_id}', 'webhook.test', 't', '{}'::jsonb, false)`)).toMatch(/invalid_test_event/);
    const statuses = await rows<{ status: string; last_error: string | null }>(
      `select status, last_error from public.notification_webhook_deliveries where channel_id = '${draft.channel_id}' order by created_at, status`,
    );
    expect(statuses).toContainEqual({ status: "not_sent", last_error: "webhook_draft" });
    // 중복 · 보내지 않는 줄(not_sent)은 하루 건수를 쓰지 않는다: queued 1 + test 1
    expect((await one<{ n: number }>(`select delivery_count as n from public.notification_webhook_daily_counts where organization_id = '${C}'`)).n).toBe(2);
    // 20KB 넘는 내용 · 객체가 아닌 내용은 못 넣는다
    expect(
      await fails(`select * from public.notification_webhook_enqueue('${C}', '${active.channel_id}', 'reservation.created', 'big', jsonb_build_object('data', repeat('x', 21000)), false)`),
    ).toMatch(/payload|check/);
    expect(await fails(`select * from public.notification_webhook_enqueue('${C}', '${active.channel_id}', 'reservation.created', 'arr', '[]'::jsonb, false)`)).toMatch(/check/);
  });

  it("하루 10,000건 — 하루는 회사 시간대 기준", async () => {
    await reset();
    const a = await createWebhook(A); // +14시간
    const b = await createWebhook(B); // −12시간
    await enqueue(A, a.channel_id, "k:1");
    await enqueue(B, b.channel_id, "k:1");
    const days = await rows<{ organization_id: string; local_day: string; expected: string }>(`
      select c.organization_id, c.local_day::text, (now() at time zone o.timezone)::date::text as expected
        from public.notification_webhook_daily_counts c join public.organizations o on o.id = c.organization_id order by 1`);
    expect(days).toHaveLength(2);
    for (const day of days) expect(day.local_day).toBe(day.expected);
    expect(days[0].local_day).not.toBe(days[1].local_day); // 같은 순간인데 두 회사의 「오늘」이 다르다

    // A: 어제 다 찼어도 오늘은 새로 센다 · 오늘 9,999 → 한 건 더 되고 그 다음은 막힌다
    await db.exec(`
      insert into public.notification_webhook_daily_counts (organization_id, local_day, delivery_count)
      select '${A}', (now() at time zone 'Pacific/Kiritimati')::date - 1, 10000;
      update public.notification_webhook_daily_counts set delivery_count = 9999
       where organization_id = '${A}' and local_day = (now() at time zone 'Pacific/Kiritimati')::date;`);
    expect((await enqueue(A, a.channel_id, "k:2")).result).toBe("queued");
    const blocked = await enqueue(A, a.channel_id, "k:3");
    expect(blocked.result).toBe("daily_limit");
    expect(blocked.delivery_id).toBeNull();
    expect((await one<{ n: number }>(`select count(*)::int as n from public.notification_webhook_deliveries where organization_id = '${A}'`)).n).toBe(2);
    // 다른 회사는 상관없다 · 다시 보내기도 한도에 걸린다
    expect((await enqueue(B, b.channel_id, "k:2")).result).toBe("queued");
    const [job] = await claim(1, 1);
    await finish(job.id, job.lease_token, 200);
    const sentA = await one<{ id: string }>(`select id from public.notification_webhook_deliveries where organization_id = '${A}' and status = 'sent'`);
    if (sentA) expect((await one<{ result: string }>(`select result from public.notification_webhook_resend('${A}', '${sentA.id}')`)).result).toBe("daily_limit");
  });

  it("가져가기 — 임대 중인 줄은 다시 못 가져가고, 회사 · 웹훅을 돌아가며, 웹훅당 한도를 지킨다", async () => {
    await reset();
    const c1 = await createWebhook(C);
    const c2 = await createWebhook(C);
    const d1 = await createWebhook(D);
    for (let i = 0; i < 8; i += 1) await enqueue(C, c1.channel_id, `k:${i}`); // 한 웹훅이 잔뜩
    for (let i = 0; i < 2; i += 1) await enqueue(C, c2.channel_id, `k:${i}`);
    for (let i = 0; i < 2; i += 1) await enqueue(D, d1.channel_id, `k:${i}`);

    const first = await claim(4, 3);
    expect(first).toHaveLength(4);
    // 4개만 가져가도 두 회사 모두 · C 의 두 웹훅 모두 들어 있다
    expect(new Set(first.map((r) => r.organization_id)).size).toBe(2);
    expect(new Set(first.map((r) => r.channel_id)).size).toBe(3);
    expect(first.every((r) => r.attempts === 1 && r.lease_token && r.provider_ref.startsWith("wh_"))).toBe(true);

    const second = await claim(100, 3);
    const seen = new Set(first.map((r) => r.id));
    expect(second.some((r) => seen.has(r.id))).toBe(false); // 같은 줄을 두 번 주지 않는다
    // 웹훅당 한 번에 3줄: c1 은 8줄 중 (첫 번째에서 가져간 것 포함이 아니라) 이번 호출에서 3줄까지
    expect(second.filter((r) => r.channel_id === c1.channel_id).length).toBeLessThanOrEqual(3);
    const third = await claim(100, 50);
    const all = [...first, ...second, ...third];
    expect(new Set(all.map((r) => r.id)).size).toBe(12);
    expect(await claim(100, 50)).toHaveLength(0);

    // 임대가 끝났는데 끝내기가 없던 줄은 다시 가져간다(시도 2) · 예전 임대 값의 끝내기는 무시
    const lost = first[0];
    await db.exec(`update public.notification_webhook_deliveries set lease_expires_at = now() - interval '1 second' where id = '${lost.id}'`);
    const again = await claim(100, 50);
    expect(again.map((r) => r.id)).toEqual([lost.id]);
    expect(again[0].attempts).toBe(2);
    expect(again[0].lease_token).not.toBe(lost.lease_token);
    expect(await finish(lost.id, lost.lease_token, 200)).toBe("stale");
    expect(await finish(lost.id, again[0].lease_token, 200)).toBe("sent");
    expect(await finish(lost.id, again[0].lease_token, 200)).toBe("stale");

    // p_only: 그 한 줄만
    const only = first[1];
    await db.exec(`update public.notification_webhook_deliveries set lease_token = null, lease_expires_at = null`);
    expect((await claim(100, 50, only.id)).map((r) => r.id)).toEqual([only.id]);
  });

  it("다시 시도 일정 W3 — 1분 · 5분 · 30분 · 2 · 5 · 10 · 14 · 20 · 24시간 뒤, 10번째 실패면 failed · webhook-id 는 그대로", async () => {
    await reset();
    const hook = await createWebhook(C);
    const queued = await enqueue(C, hook.channel_id, "k:1");
    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const [job] = await claim();
      expect(job.attempts).toBe(attempt);
      expect(job.webhook_id).toBe(queued.webhook_id);
      const result = await finish(job.id, job.lease_token, attempt % 2 ? 500 : 302); // 3xx 도 실패
      const row = await one<{ status: string; wait_min: number; code: number; err: string; leased: boolean }>(`
        select status, round(extract(epoch from (next_attempt_at - now())) / 60)::int as wait_min, last_response_code as code,
               last_error as err, lease_token is not null as leased
          from public.notification_webhook_deliveries where id = '${job.id}'`);
      expect(row.leased).toBe(false);
      if (attempt <= 9) {
        expect(result).toBe("retry_wait");
        expect(row.status).toBe("retry_wait");
        expect(row.wait_min).toBe(DELAYS_MIN[attempt - 1]);
        expect(await claim()).toHaveLength(0); // 때가 되기 전에는 안 나온다
        // 자동 중지가 끼어들지 않게 「실패 시작」을 지금으로 되돌려 둔다(3일 규칙은 따로 본다)
        await db.exec(`update public.notification_webhook_deliveries set next_attempt_at = now() where id = '${job.id}'`);
      } else {
        expect(result).toBe("failed");
        expect(row.status).toBe("failed");
        expect(row.err).toBe("http_302");
      }
    }
    expect(await claim()).toHaveLength(0);
    expect(DELAYS_MIN.reduce((sum, n) => sum + n, 0) / 60 / 24).toBeCloseTo(3.15, 2); // 합 약 3일
  });

  it("Retry-After 가 일정보다 길면 그만큼 · 짧으면 일정대로 · 최대 24시간", async () => {
    await reset();
    const hook = await createWebhook(C);
    await enqueue(C, hook.channel_id, "k:1");
    await enqueue(C, hook.channel_id, "k:2");
    await enqueue(C, hook.channel_id, "k:3");
    const jobs = await claim();
    await finish(jobs[0].id, jobs[0].lease_token, 429, 600);
    await finish(jobs[1].id, jobs[1].lease_token, 429, 5);
    await finish(jobs[2].id, jobs[2].lease_token, 503, 999999);
    const waits = await rows<{ id: string; wait_min: number }>(
      `select id, round(extract(epoch from (next_attempt_at - now())) / 60)::int as wait_min from public.notification_webhook_deliveries`,
    );
    const wait = (id: string) => waits.find((w) => w.id === id)?.wait_min;
    expect(wait(jobs[0].id)).toBe(10);
    expect(wait(jobs[1].id)).toBe(1);
    expect(wait(jobs[2].id)).toBe(1440);
  });

  it("410 이면 바로 자동 중지 — 그 줄은 failed, 남은 줄은 닫히고, 그 뒤 사건은 not_sent", async () => {
    await reset();
    const hook = await createWebhook(C);
    const other = await createWebhook(C);
    await enqueue(C, hook.channel_id, "k:1");
    await enqueue(C, other.channel_id, "k:1");
    const jobs = await claim();
    const mine = jobs.find((j) => j.channel_id === hook.channel_id)!;
    await enqueue(C, hook.channel_id, "k:2"); // 아직 안 보낸 줄
    await db.exec(`update public.notification_webhook_deliveries set status = 'retry_wait', attempts = 2, next_attempt_at = now() + interval '1 hour'
                    where id = (select id from public.notification_webhook_deliveries where channel_id = '${hook.channel_id}' and dedupe_key = 'k:2')`);
    await enqueue(C, hook.channel_id, "k:3");
    expect(await finish(mine.id, mine.lease_token, 410)).toBe("failed");
    const webhook = await one<{ status: string; paused_reason: string; paused: boolean }>(
      `select status, paused_reason, paused_at is not null as paused from public.notification_webhooks where channel_id = '${hook.channel_id}'`,
    );
    expect(webhook).toEqual({ status: "paused_auto", paused_reason: "gone_410", paused: true });
    const left = await rows<{ dedupe_key: string; status: string; last_error: string }>(
      `select dedupe_key, status, last_error from public.notification_webhook_deliveries where channel_id = '${hook.channel_id}' order by dedupe_key`,
    );
    expect(left).toEqual([
      { dedupe_key: "k:1", status: "failed", last_error: "http_410" },
      { dedupe_key: "k:2", status: "failed", last_error: "webhook_paused" }, // 시도한 적 있는 줄
      { dedupe_key: "k:3", status: "not_sent", last_error: "webhook_paused" }, // 한 번도 안 보낸 줄
    ]);
    expect((await enqueue(C, hook.channel_id, "k:4")).result).toBe("not_sent");
    // 같은 회사의 다른 웹훅은 그대로
    expect((await one<{ status: string }>(`select status from public.notification_webhooks where channel_id = '${other.channel_id}'`)).status).toBe("active");
    // 다시 켜도 못 보낸 사건은 자동으로 나가지 않는다
    await db.exec(`select public.notification_webhook_set_status('${C}', '${hook.channel_id}', 'active')`);
    expect((await claim()).filter((j) => j.channel_id === hook.channel_id)).toHaveLength(0);
    // 초안 웹훅의 테스트가 410 이어도 멈춤으로 가지 않는다(초안 그대로) · 테스트는 다시 시도하지 않는다
    const draft = await createWebhook(D, "draft");
    const test = await enqueue(D, draft.channel_id, "t:1", "webhook.test");
    const [testJob] = await claim(1, 1, test.delivery_id);
    expect(await finish(testJob.id, testJob.lease_token, 500)).toBe("failed");
    expect((await one<{ status: string }>(`select status from public.notification_webhooks where channel_id = '${draft.channel_id}'`)).status).toBe("draft");
  });

  it("3일 동안 한 번도 성공이 없으면 자동 중지 — 성공하면 다시 0부터", async () => {
    await reset();
    const hook = await createWebhook(C);
    await enqueue(C, hook.channel_id, "k:1");
    await enqueue(C, hook.channel_id, "k:2");
    await enqueue(C, hook.channel_id, "k:3");
    const [j1, j2, j3] = await claim();
    expect(await finish(j1.id, j1.lease_token, 500)).toBe("retry_wait");
    const failing = () => one<{ status: string; failing: boolean; reason: string | null }>(
      `select status, failing_since is not null as failing, paused_reason as reason from public.notification_webhooks where channel_id = '${hook.channel_id}'`,
    );
    expect(await failing()).toEqual({ status: "active", failing: true, reason: null });
    // 2일 23시간째 실패 — 아직
    await db.exec(`update public.notification_webhooks set failing_since = now() - interval '2 days 23 hours' where channel_id = '${hook.channel_id}'`);
    expect(await finish(j2.id, j2.lease_token, null)).toBe("retry_wait");
    expect((await failing()).status).toBe("active");
    // 성공 한 번 → 처음부터 다시 센다
    expect(await finish(j3.id, j3.lease_token, 204)).toBe("sent");
    expect(await failing()).toEqual({ status: "active", failing: false, reason: null });
    expect((await one<{ n: number }>(`select sent_count as n from public.notification_usage_daily where organization_id = '${C}' and channel = 'webhook'`)).n).toBe(1);
    // 3일 넘게 실패만 → 중지
    await db.exec(`update public.notification_webhook_deliveries set next_attempt_at = now() where status = 'retry_wait'`);
    const [r1, r2] = await claim();
    await finish(r1.id, r1.lease_token, 500);
    await db.exec(`update public.notification_webhooks set failing_since = now() - interval '3 days 1 minute' where channel_id = '${hook.channel_id}'`);
    await finish(r2.id, r2.lease_token, 500);
    expect(await failing()).toEqual({ status: "paused_auto", failing: true, reason: "failing_3d" });
    expect((await one<{ n: number }>(`select count(*)::int as n from public.notification_webhook_deliveries where status in ('pending', 'retry_wait')`)).n).toBe(0);
  });

  it("다시 보내기 — 새 줄 · 같은 webhook-id · 시도 0 · 열린 줄과 멈춘 웹훅은 안 된다", async () => {
    await reset();
    const hook = await createWebhook(C);
    const queued = await enqueue(C, hook.channel_id, "k:1");
    const resend = (org: string, id: string) => one<{ result: string; delivery_id: string | null }>(`select * from public.notification_webhook_resend('${org}', '${id}')`);
    expect((await resend(C, queued.delivery_id!)).result).toBe("still_open");
    const [job] = await claim();
    await finish(job.id, job.lease_token, 200);
    expect((await resend(D, job.id)).result).toBe("not_found"); // 다른 회사의 줄
    const again = await resend(C, job.id);
    expect(again.result).toBe("queued");
    expect(again.delivery_id).not.toBe(job.id);
    const copy = await one<{ webhook_id: string; attempts: number; status: string; resend_of: string; is_resend: boolean }>(
      `select webhook_id, attempts, status, resend_of, is_resend from public.notification_webhook_deliveries where id = '${again.delivery_id}'`,
    );
    expect(copy).toEqual({ webhook_id: queued.webhook_id, attempts: 0, status: "pending", resend_of: job.id, is_resend: true });
    const [second] = await claim();
    expect(second.webhook_id).toBe(queued.webhook_id);
    await finish(second.id, second.lease_token, 200);
    // 끝난 뒤에는 또 다시 보낼 수 있다 · 원래 줄이 청소돼도 남는다
    const third = await resend(C, job.id);
    expect(third.result).toBe("queued");
    // 열린 재발송이 있으면 원본에서도 · 다른 재발송에서도 또 만들지 않는다(두 번 누르기)
    expect((await resend(C, job.id)).result).toBe("still_open");
    expect((await resend(C, second.id)).result).toBe("still_open");
    expect((await one<{ n: number }>(`select count(*)::int as n from public.notification_webhook_deliveries where webhook_id = '${queued.webhook_id}' and status in ('pending', 'retry_wait')`)).n).toBe(1);
    // 재발송을 다시 보내도 resend_of 는 뿌리(원본)를 가리킨다
    const [thirdJob] = await claim();
    await finish(thirdJob.id, thirdJob.lease_token, 200);
    const fourth = await resend(C, second.id);
    expect(fourth.result).toBe("queued");
    expect((await one<{ resend_of: string }>(`select resend_of from public.notification_webhook_deliveries where id = '${fourth.delivery_id}'`)).resend_of).toBe(job.id);
    const [fourthJob] = await claim();
    await finish(fourthJob.id, fourthJob.lease_token, 200);
    expect((await one<{ n: number }>(`select delivery_count as n from public.notification_webhook_daily_counts where organization_id = '${C}'`)).n).toBe(4); // 거절된 누르기는 세지 않는다
    expect(third.delivery_id).toBe(thirdJob.id);
    await db.exec(`delete from public.notification_webhook_deliveries where id = '${job.id}'`);
    expect((await one<{ n: number }>(`select count(*)::int as n from public.notification_webhook_deliveries where is_resend and resend_of is null`)).n).toBe(3);
    await db.exec(`select public.notification_webhook_set_status('${C}', '${hook.channel_id}', 'paused')`);
    expect((await resend(C, second.id)).result).toBe("webhook_not_active");
  });

  it("역할 — 다른 회사는 못 읽고, authenticated · anon 은 아무것도 못 쓰고, 함수도 못 부른다", async () => {
    await reset();
    const a = await createWebhook(A);
    const b = await createWebhook(B);
    await enqueue(A, a.channel_id, "k:1");
    await enqueue(B, b.channel_id, "k:1");

    await as("authenticated", USER_A, async () => {
      const visible = await rows<{ organization_id: string }>("select organization_id from public.notification_webhooks");
      expect(visible.map((r) => r.organization_id)).toEqual([A]);
      expect(await fails("select * from public.notification_webhook_deliveries")).toMatch(/permission denied/);
      expect(await fails("select * from public.notification_webhook_daily_counts")).toMatch(/permission denied/);
      expect(await fails(`update public.notification_webhooks set status = 'paused' where channel_id = '${a.channel_id}'`)).toMatch(/permission denied/);
      expect(await fails(`delete from public.notification_webhooks where channel_id = '${a.channel_id}'`)).toMatch(/permission denied/);
      expect(await fails(`insert into public.notification_webhooks (channel_id, organization_id, url_host, url_last4) values ('${a.channel_id}', '${A}', 'a.test', 'abcd')`)).toMatch(
        /permission denied/,
      );
      expect(await fails(`insert into public.notification_webhook_deliveries (organization_id, channel_id, event_key, dedupe_key, webhook_id, payload) values ('${A}', '${a.channel_id}', 'a.b', 'k', 'msg_0123456789abcdef', '{}')`)).toMatch(
        /permission denied/,
      );
      for (const call of [
        `select * from public.notification_webhook_create('${A}', 'x', 'a.test', 'abcd')`,
        `select * from public.notification_webhook_enqueue('${B}', '${b.channel_id}', 'a.b', 'k', '{}'::jsonb, false)`,
        "select * from public.notification_webhook_claim()",
        `select public.notification_webhook_finish('${A}', '${A}', 200)`,
        `select * from public.notification_webhook_resend('${B}', '${B}')`,
        `select public.notification_webhook_set_status('${B}', '${b.channel_id}', 'paused')`,
        `select public.notification_webhook_close_open('${b.channel_id}', 'x')`,
        `select public.notification_webhook_take_daily_slot('${B}')`,
        "select public.notification_webhook_cleanup()",
        "select public.notification_webhook_tick()",
        "select * from public.notification_webhook_pending_pause_notices(10)",
        `select public.notification_webhook_mark_pause_notified('${B}', '${b.channel_id}', now())`,
        `select public.notification_webhook_drop_stale_drafts('${B}')`,
        `select public.notification_webhook_release_daily_slot('${B}')`,
      ]) {
        expect(await fails(call), call).toMatch(/permission denied/);
      }
    });
    await as("authenticated", USER_B, async () => {
      expect((await rows<{ organization_id: string }>("select organization_id from public.notification_webhooks")).map((r) => r.organization_id)).toEqual([B]);
    });
    await as("authenticated", USER_NOCAP, async () => {
      expect(await rows("select 1 from public.notification_webhooks")).toHaveLength(0);
    });
    await as("anon", null, async () => {
      expect(await fails("select * from public.notification_webhooks")).toMatch(/permission denied/);
      expect(await fails("select * from public.notification_webhook_deliveries")).toMatch(/permission denied/);
      expect(await fails("select * from public.notification_webhook_claim()")).toMatch(/permission denied/);
    });
    // 서버(service_role)는 다 된다
    await as("service_role", null, async () => {
      const made = await one<{ channel_id: string }>(`select * from public.notification_webhook_create('${C}', 'srv', 'a.test', 'abcd')`);
      await db.exec(`select public.notification_webhook_set_status('${C}', '${made.channel_id}', 'active')`);
      expect((await enqueue(C, made.channel_id, "k:1")).result).toBe("queued");
      const jobs = await claim(100, 50);
      expect(jobs).toHaveLength(3);
      expect(await finish(jobs[0].id, jobs[0].lease_token, 200)).toBe("sent");
      expect((await one<{ r: Record<string, number> }>("select public.notification_webhook_cleanup() as r")).r.deliveries).toBe(0);
      await db.exec(`delete from public.notification_channels where id = '${made.channel_id}'`);
    });
  });

  it("청소 — 30일 지난 기록 · 오래된 하루 건수 · 24시간 지난 예전 비밀값", async () => {
    await reset();
    const hook = await createWebhook(C);
    const fresh = await createWebhook(C);
    await enqueue(C, hook.channel_id, "old");
    await enqueue(C, hook.channel_id, "new");
    await db.exec(`
      update public.notification_webhook_deliveries set created_at = now() - interval '30 days 1 hour' where dedupe_key = 'old';
      update public.notification_webhook_deliveries set created_at = now() - interval '29 days 23 hours' where dedupe_key = 'new';
      insert into public.notification_webhook_daily_counts values ('${C}', (now() - interval '41 days')::date, 7);
      insert into public.organization_secret_refs values
        ('${C}', 'webhook.secret_prev.${hook.provider_ref}'), ('${C}', 'webhook.secret.${hook.provider_ref}'),
        ('${C}', 'webhook.secret_prev.${fresh.provider_ref}');
      update public.notification_webhooks set secret_rotated_at = now() - interval '25 hours' where channel_id = '${hook.channel_id}';
      update public.notification_webhooks set secret_rotated_at = now() - interval '23 hours' where channel_id = '${fresh.channel_id}';`);
    const result = (await one<{ r: Record<string, number> }>("select public.notification_webhook_cleanup() as r")).r;
    expect(result).toEqual({ deliveries: 1, daily_counts: 1, previous_secrets: 1, stale_drafts: 0 });
    expect((await rows<{ dedupe_key: string }>("select dedupe_key from public.notification_webhook_deliveries")).map((r) => r.dedupe_key)).toEqual(["new"]);
    expect((await rows<{ purpose: string }>("select purpose from public.organization_secret_refs order by 1")).map((r) => r.purpose)).toEqual([
      `webhook.secret.${hook.provider_ref}`,
      `webhook.secret_prev.${fresh.provider_ref}`,
    ]);
  });

  it("웹훅을 지우면 기록 · 비밀값 참조가 같이 지워지고, 회사를 지워도 남지 않는다", async () => {
    await reset();
    const hook = await createWebhook(C);
    const keep = await createWebhook(C);
    await enqueue(C, hook.channel_id, "k:1");
    await enqueue(C, keep.channel_id, "k:1");
    await db.exec(`insert into public.organization_secret_refs values
      ('${C}', 'webhook.url.${hook.provider_ref}'), ('${C}', 'webhook.secret.${hook.provider_ref}'), ('${C}', 'webhook.secret_prev.${hook.provider_ref}'),
      ('${C}', 'webhook.url.${keep.provider_ref}'), ('${C}', 'slack.bot_token')`);
    await as("service_role", null, () => db.exec(`delete from public.notification_channels where id = '${hook.channel_id}'`));
    expect((await one<{ n: number }>(`select count(*)::int as n from public.notification_webhook_deliveries where channel_id = '${hook.channel_id}'`)).n).toBe(0);
    expect((await one<{ n: number }>(`select count(*)::int as n from public.notification_webhooks where channel_id = '${hook.channel_id}'`)).n).toBe(0);
    expect((await rows<{ purpose: string }>("select purpose from public.organization_secret_refs order by 1")).map((r) => r.purpose)).toEqual([
      "slack.bot_token",
      `webhook.url.${keep.provider_ref}`,
    ]);
    // 회사 삭제
    const gone = "eeeeeeee-0000-4000-8000-000000000005";
    await db.exec(`insert into public.organizations (id, timezone) values ('${gone}', 'UTC')`);
    const g = await createWebhook(gone);
    await enqueue(gone, g.channel_id, "k:1");
    await db.exec(`insert into public.organization_secret_refs values ('${gone}', 'webhook.url.${g.provider_ref}')`);
    await db.exec(`delete from public.organizations where id = '${gone}'`);
    for (const table of ["notification_channels", "notification_webhooks", "notification_webhook_deliveries", "notification_webhook_daily_counts", "organization_secret_refs"]) {
      expect((await one<{ n: number }>(`select count(*)::int as n from public.${table} where organization_id = '${gone}'`)).n, table).toBe(0);
    }
  });

  it("①테스트 실패는 자동 중지에 세지 않는다 — failing_since · 410 모두", async () => {
    await reset();
    const hook = await createWebhook(C);
    const state = () => one<{ status: string; failing: boolean }>(`select status, failing_since is not null as failing from public.notification_webhooks where channel_id = '${hook.channel_id}'`);
    const test1 = await enqueue(C, hook.channel_id, "t:1", "webhook.test");
    const [t1] = await claim(1, 1, test1.delivery_id);
    expect(await finish(t1.id, t1.lease_token, 500)).toBe("failed");
    expect(await state()).toEqual({ status: "active", failing: false });
    // 4일 뒤 실제 사건이 한 번 실패 — 테스트 실패에서부터 세었다면 여기서 바로 멈춘다
    await db.exec(`update public.notification_webhooks set failing_since = failing_since - interval '4 days' where failing_since is not null`);
    await enqueue(C, hook.channel_id, "k:1");
    const [real] = await claim();
    expect(await finish(real.id, real.lease_token, 500)).toBe("retry_wait");
    expect(await state()).toEqual({ status: "active", failing: true });
    // 테스트가 410 이어도 켜진 웹훅을 멈추지 않는다
    const test2 = await enqueue(C, hook.channel_id, "t:2", "webhook.test");
    const [t2] = await claim(1, 1, test2.delivery_id);
    expect(await finish(t2.id, t2.lease_token, 410)).toBe("failed");
    expect((await state()).status).toBe("active");
    // 테스트 성공은 실패 시작을 비운다(그대로)
    const test3 = await enqueue(C, hook.channel_id, "t:3", "webhook.test");
    const [t3] = await claim(1, 1, test3.delivery_id);
    expect(await finish(t3.id, t3.lease_token, 200)).toBe("sent");
    expect(await state()).toEqual({ status: "active", failing: false });
  });

  it("②가져가기는 웹훅 상태를 본다 — 멈춘 웹훅의 줄은 보내지 않고 닫는다(테스트만 예외)", async () => {
    await reset();
    const hook = await createWebhook(C);
    await enqueue(C, hook.channel_id, "k:1");
    const [inFlight] = await claim(); // 보내는 중에
    await db.exec(`select public.notification_webhook_set_status('${C}', '${hook.channel_id}', 'paused')`); // 멈춤 — 임대 중인 줄은 남는다
    expect((await one<{ status: string }>(`select status from public.notification_webhook_deliveries where id = '${inFlight.id}'`)).status).toBe("pending");
    // 넣기가 active 를 읽은 바로 뒤에 멈춘 경우 — pending 줄이 멈춘 웹훅에 남는다
    await db.exec(`insert into public.notification_webhook_deliveries (organization_id, channel_id, event_key, dedupe_key, webhook_id, payload)
                   values ('${C}', '${hook.channel_id}', 'reservation.created', 'race', 'msg_0123456789abcdef', '{}'::jsonb)`);
    const test = await enqueue(C, hook.channel_id, "t:1", "webhook.test");
    // 보내던 곳이 죽어 임대가 끝남
    await db.exec(`update public.notification_webhook_deliveries set lease_expires_at = now() - interval '1 second' where id = '${inFlight.id}'`);
    const got = await claim(100, 50);
    expect(got.map((r) => r.id)).toEqual([test.delivery_id]); // 테스트 줄만 나간다
    const closed = await rows<{ dedupe_key: string; status: string; last_error: string; leased: boolean }>(
      `select dedupe_key, status, last_error, lease_token is not null as leased from public.notification_webhook_deliveries where event_key <> 'webhook.test' order by dedupe_key`,
    );
    expect(closed).toEqual([
      { dedupe_key: "k:1", status: "failed", last_error: "webhook_paused", leased: false }, // 시도한 적 있음
      { dedupe_key: "race", status: "not_sent", last_error: "webhook_paused", leased: false }, // 한 번도 안 보냄
    ]);
    // 한 줄만 집어도(p_only) 멈춘 웹훅의 줄은 안 나간다
    await db.exec(`update public.notification_webhook_deliveries set status = 'pending', last_error = null where dedupe_key = 'race'`);
    const race = await one<{ id: string }>(`select id from public.notification_webhook_deliveries where dedupe_key = 'race'`);
    expect(await claim(1, 1, race.id)).toHaveLength(0);
    // 다른 웹훅의 줄은 그대로 나간다
    const other = await createWebhook(C);
    await enqueue(C, other.channel_id, "k:1");
    expect((await claim()).map((r) => r.channel_id)).toEqual([other.channel_id]);
  });

  it("④자동 중지 알림 — 서버가 집어 가고, 알린 뒤 표시하고, 다시 켜면 비운다", async () => {
    await reset();
    const hook = await createWebhook(C);
    const manual = await createWebhook(C);
    await db.exec(`select public.notification_webhook_set_status('${C}', '${manual.channel_id}', 'paused')`);
    const notices = () => rows<{ organization_id: string; channel_id: string; paused_reason: string; paused_at: string }>(
      `select organization_id, channel_id, paused_reason, paused_at::text from public.notification_webhook_pending_pause_notices(50)`,
    );
    const mark = async (at: string) => (await one<{ r: boolean }>(`select public.notification_webhook_mark_pause_notified('${C}', '${hook.channel_id}', '${at}') as r`)).r;
    expect(await notices()).toHaveLength(0); // 사람이 멈춘 것은 알리지 않는다
    await enqueue(C, hook.channel_id, "k:1");
    const [job] = await claim();
    await finish(job.id, job.lease_token, 410);
    const first = await notices();
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ organization_id: C, channel_id: hook.channel_id, paused_reason: "gone_410" });
    // 그사이 다시 켰다가 또 멈췄으면(멈춘 때가 다름) 예전 알림으로는 표시되지 않는다
    expect(await mark("2000-01-01T00:00:00Z")).toBe(false);
    expect(await mark(first[0].paused_at)).toBe(true);
    expect(await mark(first[0].paused_at)).toBe(false); // 한 번만
    expect(await notices()).toHaveLength(0);
    expect((await one<{ r: boolean }>(`select public.notification_webhook_mark_pause_notified('${D}', '${hook.channel_id}', '${first[0].paused_at}') as r`)).r).toBe(false);
    // 다시 켜면 비우고, 다시 멈추면 또 알린다
    await db.exec(`select public.notification_webhook_set_status('${C}', '${hook.channel_id}', 'active')`);
    expect((await one<{ n: boolean }>(`select pause_notified_at is null as n from public.notification_webhooks where channel_id = '${hook.channel_id}'`)).n).toBe(true);
    await db.exec(`select public.notification_webhook_set_status('${C}', '${hook.channel_id}', 'paused_auto', 'failing_3d')`);
    expect((await notices()).map((n) => n.paused_reason)).toEqual(["failing_3d"]);
  });

  it("⑤넘김 다시 채우기는 Slack 채널만 — 웹훅 채널은 Slack 대기열로 가지 않는다", async () => {
    await reset();
    const hook = await createWebhook(C);
    await db.exec(`
      insert into public.notification_channels (id, organization_id, provider, provider_ref) values ('5a5a5a5a-0000-4000-8000-000000000001', '${C}', 'slack', 'ops_alert');
      insert into public.notification_channel_subscriptions (organization_id, channel_id, event_key) values
        ('${C}', '5a5a5a5a-0000-4000-8000-000000000001', 'guest_message.ai_handoff'), ('${C}', '${hook.channel_id}', 'guest_message.ai_handoff');
      insert into public.ai_handoffs (organization_id, created_at) values ('${C}', now() - interval '5 minutes');`);
    const refill = await rows<{ channel_id: string }>("select channel_id from public.notification_slack_handoff_refill(200)");
    expect(refill.map((r) => r.channel_id)).toEqual(["5a5a5a5a-0000-4000-8000-000000000001"]);
    await as("authenticated", USER_A, async () => {
      expect(await fails("select * from public.notification_slack_handoff_refill(10)")).toMatch(/permission denied/);
    });
  });

  it("⑥하루 한도를 넘은 사건은 줄 없이 rejected_count 로 센다 — 이미 있는 사건은 그 뒤에도 duplicate", async () => {
    await reset();
    const hook = await createWebhook(C);
    expect((await enqueue(C, hook.channel_id, "k:1")).result).toBe("queued");
    await db.exec(`update public.notification_webhook_daily_counts set delivery_count = 10000 where organization_id = '${C}'`);
    const counts = () => one<{ d: number; r: number }>(`select delivery_count as d, rejected_count as r from public.notification_webhook_daily_counts where organization_id = '${C}'`);
    expect(await counts()).toEqual({ d: 10000, r: 0 });
    expect((await enqueue(C, hook.channel_id, "k:2")).result).toBe("daily_limit");
    expect((await enqueue(C, hook.channel_id, "k:3")).result).toBe("daily_limit");
    expect(await counts()).toEqual({ d: 10000, r: 2 });
    // 이미 있는 사건 — 한도에 닿은 뒤에도 duplicate, 거절로 세지 않는다
    expect((await enqueue(C, hook.channel_id, "k:1")).result).toBe("duplicate");
    expect(await counts()).toEqual({ d: 10000, r: 2 });
    expect((await one<{ n: number }>(`select count(*)::int as n from public.notification_webhook_deliveries where organization_id = '${C}'`)).n).toBe(1);
    // 한도 전의 중복도 건수를 쓰지 않는다
    await db.exec(`update public.notification_webhook_daily_counts set delivery_count = 5 where organization_id = '${C}'`);
    expect((await enqueue(C, hook.channel_id, "k:1")).result).toBe("duplicate");
    expect(await counts()).toEqual({ d: 5, r: 2 });
    // 그날 줄이 아직 없는 회사가 거절부터 당해도 센다(한도 0 은 없으니 건수 줄을 미리 채워 본다)
    await createWebhook(D).then(async (d) => {
      await db.exec(`insert into public.notification_webhook_daily_counts (organization_id, local_day, delivery_count) values ('${D}', (now() at time zone 'UTC')::date, 10000)`);
      expect((await enqueue(D, d.channel_id, "k:1")).result).toBe("daily_limit");
    });
    expect((await one<{ r: number }>(`select rejected_count as r from public.notification_webhook_daily_counts where organization_id = '${D}'`)).r).toBe(1);
  });

  it("⑦가져갈 때 지금의 「예약 정보 포함」을 같이 준다 — 끈 뒤의 다시 시도 · 다시 보내기에 옛 값이 남지 않게", async () => {
    await reset();
    const made = await one<{ channel_id: string }>(`select * from public.notification_webhook_create('${C}', 'Hook', 'hooks.example.test', 'ab12', 'cd34', null, true)`);
    await db.exec(`select public.notification_webhook_set_status('${C}', '${made.channel_id}', 'active')`);
    await enqueue(C, made.channel_id, "k:1");
    const [first] = await claim();
    expect(first.include_booking_details).toBe(true);
    expect(first.provider_ref).toMatch(/^wh_/);
    await finish(first.id, first.lease_token, 500);
    await db.exec(`update public.notification_channels set include_booking_details = false where id = '${made.channel_id}';
                   update public.notification_webhook_deliveries set next_attempt_at = now();`);
    const [retry] = await claim();
    expect(retry.id).toBe(first.id);
    expect(retry.include_booking_details).toBe(false);
  });

  it("⑧한 번도 켠 적 없는 오래된 초안 — 5개 한도를 먹지 않고, 만들 때 · 청소 때 지운다(비밀값 참조까지)", async () => {
    await reset();
    const stale: { channel_id: string; provider_ref: string }[] = [];
    for (let i = 0; i < 5; i += 1) stale.push(await createWebhook(C, "draft"));
    const fresh = stale.pop()!; // 하나는 방금 만든 초안으로 둔다
    // created_at 은 트리거가 못 바꾸게 지킨다 — 시험에서만 잠깐 끈다
    const age = (ids: string[], interval: string) =>
      db.exec(`set session_replication_role = replica;
               update public.notification_webhooks set created_at = now() - interval '${interval}' where channel_id in (${ids.map((id) => `'${id}'`).join(",")});
               set session_replication_role = origin;`);
    await age(stale.map((s) => s.channel_id), "31 minutes");
    await db.exec(`insert into public.organization_secret_refs values
      ('${C}', 'webhook.url.${stale[0].provider_ref}'), ('${C}', 'webhook.secret.${stale[0].provider_ref}'), ('${C}', 'webhook.url.${fresh.provider_ref}')`);
    // 다른 회사의 오래된 초안은 이 회사가 만들 때 건드리지 않는다
    const otherOrg = await createWebhook(D, "draft");
    await db.exec(`set session_replication_role = replica; update public.notification_webhooks set created_at = now() - interval '2 hours' where channel_id = '${otherOrg.channel_id}'; set session_replication_role = origin;`); // created_at 은 트리거가 못 바꾸게 지킨다 — 시험에서만 끈다

    const sixth = await createWebhook(C); // 예전에는 여기서 webhook_limit_reached
    const left = await rows<{ channel_id: string }>(`select channel_id from public.notification_webhooks where organization_id = '${C}' order by created_at, channel_id`);
    expect(left.map((r) => r.channel_id).sort()).toEqual([fresh.channel_id, sixth.channel_id].sort());
    expect((await one<{ n: number }>(`select count(*)::int as n from public.notification_channels where organization_id = '${C}'`)).n).toBe(2);
    expect((await rows<{ purpose: string }>("select purpose from public.organization_secret_refs")).map((r) => r.purpose)).toEqual([`webhook.url.${fresh.provider_ref}`]);
    expect((await one<{ n: number }>(`select count(*)::int as n from public.notification_webhooks where channel_id = '${otherOrg.channel_id}'`)).n).toBe(1);

    // 켠 적 있는 웹훅은 초안으로 돌아가 오래돼도(URL 을 바꾸는 중) 지우지 않는다 · activated_at 은 처음 켠 때 그대로
    const at = () => one<{ a: string | null }>(`select activated_at::text as a from public.notification_webhooks where channel_id = '${sixth.channel_id}'`);
    const activated = (await at()).a;
    expect(activated).not.toBeNull();
    await db.exec(`select public.notification_webhook_set_status('${C}', '${sixth.channel_id}', 'paused');
                   select public.notification_webhook_set_status('${C}', '${sixth.channel_id}', 'active');
                   select public.notification_webhook_set_status('${C}', '${sixth.channel_id}', 'draft');
                   set session_replication_role = replica;
                   update public.notification_webhooks set created_at = now() - interval '3 hours' where channel_id = '${sixth.channel_id}';
                   set session_replication_role = origin;`);
    expect((await at()).a).toBe(activated);
    expect((await one<{ a: string | null }>(`select activated_at::text as a from public.notification_webhooks where channel_id = '${fresh.channel_id}'`)).a).toBeNull();

    // 청소: 다른 회사의 오래된 초안이 지워진다. 30분 안 된 초안 · 켠 적 있는 초안은 남는다
    const result = (await one<{ r: Record<string, number> }>("select public.notification_webhook_cleanup() as r")).r;
    expect(result.stale_drafts).toBe(1);
    expect((await rows<{ channel_id: string }>("select channel_id from public.notification_webhooks")).map((r) => r.channel_id).sort()).toEqual([fresh.channel_id, sixth.channel_id].sort());
  });

  it("테스트 보내기 제한 — 제한기 표가 webhook_test 종류를 받고, 모르는 종류는 여전히 막는다", async () => {
    // app_google_login(202702090201)이 먼저 적용된 DB 에 이 파일을 돌려도 Google 로그인 제한 종류가 남는다
    await db.exec(`insert into public.auth_attempts (action, key_kind, key_hash) values ('webhook_test', 'user', 'x'), ('sign_in', 'email', 'y'), ('app_google_login', 'ip', 'z')`);
    await expect(db.exec(`insert into public.auth_attempts (action, key_kind, key_hash) values ('webhook_other', 'user', 'x')`)).rejects.toThrow(/auth_attempts_action_check/);
    await db.exec(`delete from public.auth_attempts`);
  });

  it("가져가기 — 한 웹훅에 5,000줄이 밀려 있어도 한 번 집기가 느려지지 않는다 · 임대 중인 줄 수만큼 몫이 준다", async () => {
    await reset();
    const big = await createWebhook(C);
    const small = await createWebhook(D);
    await db.exec(`
      insert into public.notification_webhook_deliveries (organization_id, channel_id, event_key, dedupe_key, webhook_id, payload)
      select '${C}', '${big.channel_id}', 'reservation.created', 'bulk:' || g, 'msg_' || lpad(to_hex(g), 16, '0'), '{}'::jsonb from generate_series(1, 5000) g;
      analyze public.notification_webhook_deliveries;`);
    for (let i = 0; i < 3; i += 1) await enqueue(D, small.channel_id, `k:${i}`);
    const first = await claim(20, 5);
    expect(first.filter((r) => r.channel_id === big.channel_id)).toHaveLength(5);
    expect(first.filter((r) => r.channel_id === small.channel_id)).toHaveLength(3);
    const timings: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      const started = performance.now();
      expect(await claim(20, 5)).toHaveLength(0); // 큰 웹훅의 몫 5줄이 모두 임대 중
      timings.push(performance.now() - started);
    }
    console.info(`[report] claim with 5000 backlog: ${timings.map((t) => `${Math.round(t)}ms`).join(" · ")}`);
    expect(Math.min(...timings)).toBeLessThan(400);
    // 두 줄이 끝나면 딱 두 줄만 더 준다
    await finish(first[0].id, first[0].lease_token, 200);
    const bigRows = first.filter((r) => r.channel_id === big.channel_id);
    for (const row of bigRows.slice(0, 2)) if (row.id !== first[0].id) await finish(row.id, row.lease_token, 200);
    const leasedNow = (await one<{ n: number }>(`select count(*)::int as n from public.notification_webhook_deliveries where channel_id = '${big.channel_id}' and lease_expires_at > now() and status in ('pending', 'retry_wait')`)).n;
    const next = await claim(20, 5);
    expect(next.filter((r) => r.channel_id === big.channel_id)).toHaveLength(5 - leasedNow);
    expect(5 - leasedNow).toBeGreaterThan(0);
  }, 60_000);

  it("화면용 요약 — 회사 시간대의 7일(오늘 포함) · 테스트/보내지 않음 제외 · 마지막 실패는 실제 사건의 실패 시도 · 그 회사 웹훅만", async () => {
    await reset();
    const a = await createWebhook(A); // +14시간
    const b = await createWebhook(B);
    const quiet = await createWebhook(A);
    const edge = `((now() at time zone 'Pacific/Kiritimati')::date - 6)::timestamp at time zone 'Pacific/Kiritimati'`;
    const add = (org: string, channel: string, key: string, event: string, status: string, code: string, error: string, attempted: string, created: string, resend = false) =>
      db.exec(`insert into public.notification_webhook_deliveries (organization_id, channel_id, event_key, dedupe_key, webhook_id, payload, status, attempts, last_response_code, last_error, last_attempt_at, created_at, is_resend)
               values ('${org}', '${channel}', '${event}', '${key}', 'msg_' || replace(gen_random_uuid()::text, '-', ''), '{}'::jsonb, '${status}', 1, ${code}, ${error}, ${attempted}, ${created}, ${resend})`);
    await add(A, a.channel_id, "sent", "reservation.created", "sent", "200", "null", "now()", "now()");
    await add(A, a.channel_id, "sent", "reservation.created", "sent", "200", "null", "now()", "now()", true);
    await add(A, a.channel_id, "f404", "reservation.created", "failed", "404", "'http_404'", "now() - interval '5 minutes'", "now()");
    await add(A, a.channel_id, "retry", "reservation.created", "retry_wait", "null", "'timeout'", "now() - interval '1 minute'", "now()");
    await add(A, a.channel_id, "test", "webhook.test", "failed", "500", "'http_500'", "now()", "now()");
    await add(A, a.channel_id, "closed", "reservation.created", "failed", "null", "'webhook_paused'", "now()", "now()");
    await add(A, a.channel_id, "closed-draft", "reservation.created", "failed", "null", "'webhook_draft'", "now()", "now()");
    await db.exec(`insert into public.notification_webhook_deliveries (organization_id, channel_id, event_key, dedupe_key, webhook_id, payload, status, last_error)
                   values ('${A}', '${a.channel_id}', 'reservation.created', 'ns', 'msg_0123456789abcdef', '{}'::jsonb, 'not_sent', 'webhook_paused')`);
    await add(A, a.channel_id, "in", "reservation.created", "failed", "500", "'http_500'", edge, `${edge} + interval '1 minute'`);
    await add(A, a.channel_id, "out", "reservation.created", "failed", "500", "'http_500'", edge, `${edge} - interval '1 minute'`);
    await add(B, b.channel_id, "b", "reservation.created", "failed", "503", "'http_503'", "now()", "now()");

    const stats = await as("service_role", null, () =>
      rows<{ channel_id: string; total_7d: number; failed_7d: number; last_failure_code: number | null; last_failure_error: string | null; has_at: boolean }>(
        `select channel_id, total_7d::int, failed_7d::int, last_failure_code, last_failure_error, last_failure_at is not null as has_at from public.notification_webhook_recent_stats('${A}') order by total_7d desc`,
      ),
    );
    expect(stats).toEqual([
      // sent · 다시 보내기 · f404 · retry · in = 5, failed = f404 · in. 멈춤 · 초안으로 닫힌 줄은 결과를 몰라 어디에도 세지 않는다.
      // 마지막 실패 = 다시 시도 대기 줄(응답 없음)
      { channel_id: a.channel_id, total_7d: 5, failed_7d: 2, last_failure_code: null, last_failure_error: "timeout", has_at: true },
      { channel_id: quiet.channel_id, total_7d: 0, failed_7d: 0, last_failure_code: null, last_failure_error: null, has_at: false },
    ]);
    expect(await fails(`set role authenticated; select * from public.notification_webhook_recent_stats('${A}')`)).toMatch(/permission denied/);
    await db.exec("reset role");
  });

  it("화면용 요약 — 실제로 실패(http_500)한 뒤 멈춤으로 닫힌 줄은 원래 오류를 지켜 실패로 센다. 응답 없이 닫힌 줄은 세지 않는다", async () => {
    await reset();
    const hook = await createWebhook(C);
    await enqueue(C, hook.channel_id, "real");
    const [real] = await claim();
    await finish(real.id, real.lease_token, 500); // 다시 시도 대기 · http_500
    await enqueue(C, hook.channel_id, "cut");
    const [cut] = await claim();
    await db.exec(`update public.notification_webhook_deliveries set lease_expires_at = now() - interval '1 minute' where id = '${cut.id}'`); // 보내다 끊긴 줄
    await enqueue(C, hook.channel_id, "waiting"); // 한 번도 안 보낸 줄
    await db.exec(`select public.notification_webhook_set_status('${C}', '${hook.channel_id}', 'paused')`);
    expect(await rows(`select dedupe_key, status, last_error from public.notification_webhook_deliveries where channel_id = '${hook.channel_id}' order by dedupe_key`)).toEqual([
      { dedupe_key: "cut", status: "failed", last_error: "webhook_paused" },
      { dedupe_key: "real", status: "failed", last_error: "http_500" },
      { dedupe_key: "waiting", status: "not_sent", last_error: "webhook_paused" },
    ]);
    expect(
      await rows(`select total_7d::int, failed_7d::int, last_failure_code, last_failure_error from public.notification_webhook_recent_stats('${C}') where channel_id = '${hook.channel_id}'`),
    ).toEqual([{ total_7d: 1, failed_7d: 1, last_failure_code: 500, last_failure_error: "http_500" }]);
  });

  it("틱 — 할 일이 없으면 idle, 있으면 따로 경로를 한 번 부른다", async () => {
    await reset();
    const tick = async () => (await one<{ r: string }>("select public.notification_webhook_tick() as r")).r;
    expect(await tick()).toBe("idle");
    const hook = await createWebhook(C);
    await enqueue(C, hook.channel_id, "k:1");
    expect(await tick()).toBe("not_configured");
    await db.exec(`insert into public.test_settings values ('base', 'https://app.example.test');
                   insert into vault.secrets values ('notification_dispatch_cron_token', 'test-token');`);
    expect(await tick()).toBe("fired");
    expect(await rows<{ url: string }>("select url from net.calls")).toEqual([{ url: "https://app.example.test/api/cron/webhooks" }]);
    // 임대 중이면 다시 깨우지 않는다 · 다시 시도 때가 안 됐으면 깨우지 않는다
    const [job] = await claim();
    expect(await tick()).toBe("idle");
    await finish(job.id, job.lease_token, 500);
    expect(await tick()).toBe("idle");
    // 멈춘 웹훅의 not_sent 줄은 깨우지 않는다
    await db.exec(`select public.notification_webhook_set_status('${C}', '${hook.channel_id}', 'paused')`);
    await enqueue(C, hook.channel_id, "k:2");
    expect(await tick()).toBe("idle");
    // 보낼 줄이 없어도 알릴 자동 중지가 있으면 깨운다 — 알렸다고 표시하면 다시 조용해진다
    await db.exec(`select public.notification_webhook_set_status('${C}', '${hook.channel_id}', 'paused_auto', 'gone_410')`);
    expect(await tick()).toBe("fired");
    const notice = await one<{ paused_at: string }>("select paused_at::text from public.notification_webhook_pending_pause_notices(10)");
    await db.exec(`select public.notification_webhook_mark_pause_notified('${C}', '${hook.channel_id}', '${notice.paused_at}')`);
    expect(await tick()).toBe("idle");
  });
});
