import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * 0-I ①-b 「예약 정보 포함」 마이그레이션 2개(202701260101 칸 · 202701260102 예전 카드 채널 켜기).
 * 앞 절은 파일만, 뒤 절은 실제 Postgres(PGlite)에 올려 기본값 · 권한 · 켜지는 채널 규칙 · 다시 돌리기를 본다.
 *   FOLDY_PGLITE_DIR=/path/to/pglite-install npx vitest run src/lib/__tests__/notification-channel-include-booking-sql.test.ts
 */

const PGLITE_DIR = process.env.FOLDY_PGLITE_DIR;
const read = (name: string) => readFileSync(join(process.cwd(), "supabase/migrations", name), "utf8");
const TABLES = "202701220101_notification_channel_subscriptions.sql";
const COLUMN = "202701260101_notification_channel_include_booking.sql";
const BACKFILL = "202701260102_notification_channel_include_booking_backfill.sql";
const strip = (sql: string) => sql.replace(/--.*$/gm, "");

describe("마이그레이션 파일 — PGlite 없이", () => {
  it("칸은 기본 꺼짐 · not null — 권한(GRANT · 정책)은 건드리지 않는다", () => {
    const body = strip(read(COLUMN));
    expect(body).toMatch(/add column if not exists include_booking_details boolean not null default false/);
    expect(body).not.toMatch(/\b(grant|revoke|create policy|alter policy|disable row level security)\b/i);
  });

  it("켜기는 데이터만 · 규칙으로만 고른다 — 회사 id · 이름 없음, 표 모양 · 다른 표는 건드리지 않는다", () => {
    const body = strip(read(BACKFILL));
    expect(body).not.toMatch(/'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'/i);
    expect(body).not.toMatch(/stayops|haru|stay ari/i);
    expect(body).not.toMatch(/\b(alter table|drop|delete from|insert into|grant|revoke)\b/i);
    expect(body.match(/\bupdate\b/gi)).toHaveLength(1);
    expect(body).toContain("update public.notification_channels");
  });
});

type Db = { query: <T = Record<string, unknown>>(sql: string) => Promise<{ rows: T[] }>; exec: (sql: string) => Promise<unknown> };

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const USER_A = "a1a1a1a1-0000-4000-8000-00000000000a";

/** 0101 이 기대는 것만 — notification-channels-sql.test.ts 와 같은 모양. */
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
  create table public.buildings (
    id uuid primary key, organization_id uuid not null, canonical_name text not null, building_key text not null, sort_order integer not null default 0);
  create table public.organization_slack_targets (
    organization_id uuid not null, target text not null, channel_id text, channel_name text,
    enabled boolean not null default true, status text not null default 'ok', primary key (organization_id, target));
  grant all on table public.organization_slack_targets to service_role;
  create table public.automation_destinations (
    organization_id uuid not null, job_key text not null, channel_key text not null, locales text[] not null default '{ko}');
  grant select on table public.buildings to service_role;
  insert into public.organizations (id) values ('${A}'), ('${B}');
  insert into public.test_caps values ('${USER_A}', '${A}', 'integrations.read'), ('${USER_A}', '${A}', 'integrations.manage');
`;

/** 채널 하나 + 그 채널이 받는 사건들. */
const channel = (org: string, ref: string, events: string[]) =>
  `insert into public.notification_channels (organization_id, provider, provider_ref) values ('${org}', 'slack', '${ref}');` +
  events
    .map(
      (event) =>
        `insert into public.notification_channel_subscriptions (organization_id, channel_id, event_key)
           select '${org}', id, '${event}' from public.notification_channels where organization_id = '${org}' and provider_ref = '${ref}';`,
    )
    .join("");

describe.skipIf(!PGLITE_DIR)("「예약 정보 포함」 — PGlite", () => {
  let db: Db;
  const flags = async () =>
    Object.fromEntries(
      (
        await db.query<{ k: string; v: boolean }>(
          `select (case organization_id when '${A}' then 'A:' else 'B:' end) || provider_ref as k, include_booking_details as v from public.notification_channels`,
        )
      ).rows.map((r) => [r.k, r.v]),
    );
  const errorOf = async (p: Promise<unknown>) => {
    try {
      await p;
      return "";
    } catch (e) {
      return (e as Error).message;
    }
  };
  const asUser = async <T>(userId: string, run: () => Promise<T>): Promise<T> => {
    await db.exec(`set test.uid = '${userId}'; set role authenticated;`);
    try {
      return await run();
    } finally {
      await db.exec(`reset role; set test.uid = '';`);
    }
  };

  beforeAll(async () => {
    const base = join(PGLITE_DIR!, "node_modules/@electric-sql/pglite/dist");
    const { PGlite } = await import(pathToFileURL(join(base, "index.js")).href);
    db = new PGlite() as Db;
    await db.exec(SCHEMA);
    await db.exec(read(TABLES));
    // 자리(바깥 채널 id 가 채널의 external_id 로 따라온다) — 「모은 채널」 판정용
    await db.exec(`insert into public.organization_slack_targets (organization_id, target, channel_id) values
      ('${A}', 'ops_alert', 'C0MERGED01'), ('${A}', 'automation.merged', 'C0MERGED01'), ('${B}', 'daily_report', 'C0MERGED01')`);
    // 예전 자동화의 받는 곳 — 출처
    await db.exec(`insert into public.automation_destinations (organization_id, job_key, channel_key) values
      ('${A}', 'cancel_alert', 'CANCEL_ALERT'), ('${A}', 'same_day_alert', 'SAME_DAY'), ('${A}', 'cancel_alert', 'NEW_ONLY'),
      ('${A}', 'cancel_alert', 'MERGED'), ('${A}', 'daily_report', 'REPORT'), ('${A}', 'cancel_alert', 'EMPTY'),
      ('${B}', 'same_day_alert', 'FRONT')`);
    // 칸이 생기기 전에 있던 채널들
    await db.exec(channel(A, "automation.cancel_alert", ["reservation.cancelled", "reservation.same_day_cancel"]));
    await db.exec(channel(A, "automation.same_day", ["reservation.same_day_new", "cleaning.completed"]));
    await db.exec(channel(A, "automation.new_only", ["reservation.new"])); // 받는 곳은 있지만 카드 사건이 아님
    await db.exec(channel(A, "ops_alert", ["reservation.cancelled"])); // 0103 이 같은 Slack 채널의 자리(automation.merged)를 여기로 모음
    await db.exec(channel(A, "automation.ch_c0123abcd", ["reservation.cancelled"])); // 「채널 추가」 — 받는 곳 줄 없음
    await db.exec(channel(A, "automation.uploaded", ["reservation.cancelled"])); // 올린 자리 — 받는 곳 줄 없음
    await db.exec(channel(A, "automation.report", ["reservation.cancelled"])); // 받는 곳이 리포트 것(카드 자동화 아님)
    await db.exec(channel(A, "automation.empty", [])); // 받는 곳은 있지만 구독 없음
    await db.exec(channel(B, "automation.cancel_alert", ["reservation.cancelled"])); // 다른 회사 — 같은 자리 이름, 자기 회사 받는 곳 없음
    await db.exec(channel(B, "automation.front", ["reservation.same_day_cancel"]));
    await db.exec(channel(B, "daily_report", ["reservation.same_day_new"])); // 다른 회사의 받는 곳과 Slack 채널 id 만 같음
    await db.exec(read(COLUMN));
  }, 60_000);

  it("칸을 더한 직후 — 있던 채널은 모두 꺼짐", async () => {
    const all = await flags();
    expect(Object.keys(all)).toHaveLength(11);
    expect(Object.values(all).every((v) => v === false)).toBe(true);
  });

  it("켜기 — 예약 알림 세 사건 구독 + 같은 회사의 예전 카드 자동화 받는 곳(자리 그대로 · 같은 Slack 채널)이 있는 채널만", async () => {
    await db.exec(read(BACKFILL));
    expect(await flags()).toEqual({
      "A:automation.cancel_alert": true,
      "A:automation.same_day": true,
      "A:automation.new_only": false,
      "A:ops_alert": true,
      "A:automation.ch_c0123abcd": false,
      "A:automation.uploaded": false,
      "A:automation.report": false,
      "A:automation.empty": false,
      "B:automation.cancel_alert": false,
      "B:automation.front": true,
      "B:daily_report": false,
    });
  });

  it("모은 채널은 바깥 채널 id 로 이어진다(판정 전제 확인)", async () => {
    const rows = await db.query<{ external_id: string | null }>(
      `select external_id from public.notification_channels where organization_id = '${A}' and provider_ref = 'ops_alert'`,
    );
    expect(rows.rows[0]?.external_id).toBe("C0MERGED01");
  });

  it("다시 돌려도 같은 결과 · 칸 마이그레이션도 다시 돌릴 수 있다", async () => {
    const before = await flags();
    await db.exec(read(COLUMN));
    await db.exec(read(BACKFILL));
    expect(await flags()).toEqual(before);
  });

  it("새 채널은 꺼짐", async () => {
    await db.exec(`insert into public.notification_channels (organization_id, provider, provider_ref) values ('${B}', 'slack', 'automation.new_one')`);
    expect((await flags())["B:automation.new_one"]).toBe(false);
  });

  it("로그인한 사용자(integrations.manage 가 있어도)는 이 칸을 직접 못 바꾼다 — 읽기는 자기 회사만", async () => {
    const message = await asUser(USER_A, () =>
      errorOf(db.exec(`update public.notification_channels set include_booking_details = false where organization_id = '${A}'`)),
    );
    expect(message).toMatch(/permission denied/);
    const seen = await asUser(USER_A, () =>
      db.query<{ organization_id: string }>(`select organization_id, include_booking_details from public.notification_channels`),
    );
    expect(seen.rows.length).toBeGreaterThan(0);
    expect(seen.rows.every((r) => r.organization_id === A)).toBe(true);
    expect((await flags())["A:automation.cancel_alert"]).toBe(true);
  });

  it("service_role 은 바꿀 수 있다", async () => {
    await db.exec(`set role service_role`);
    try {
      await db.exec(`update public.notification_channels set include_booking_details = false where organization_id = '${A}' and provider_ref = 'automation.same_day'`);
    } finally {
      await db.exec(`reset role`);
    }
    expect((await flags())["A:automation.same_day"]).toBe(false);
  });
});
