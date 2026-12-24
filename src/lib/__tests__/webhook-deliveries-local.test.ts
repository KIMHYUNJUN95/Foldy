import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * 0-I D 웹훅 1단계(DB) — **로컬 Supabase 전용**. 여러 연결을 동시에 열어 진짜 경쟁을 보고, 실제 권한 함수 · 실제 역할로 읽기/쓰기를 본다.
 * 운영에서 돌리지 않는다(컨테이너 이름을 줄 때만 돈다). 가짜 회사만 만들어 쓰고 끝나면 지운다 — 로컬에 이미 있는 회사 · 사람 · 전체 건수에 기대지 않는다.
 *   FOLDY_LOCAL_DB_CONTAINER=supabase_db_local-sb npx vitest run src/lib/__tests__/webhook-deliveries-local.test.ts
 * 먼저: docker exec -i supabase_db_local-sb psql -U postgres -X -v ON_ERROR_STOP=1 < supabase/migrations/202702060101_notification_webhooks.sql
 */

const CONTAINER = process.env.FOLDY_LOCAL_DB_CONTAINER;
const run = promisify(execFile);

/** 연결 하나를 새로 열어 SQL 을 돌린다 — 줄마다 `|` 로 나뉜 값. 실패하면 { error }. */
async function psql(sql: string): Promise<{ lines: string[]; error: string | null }> {
  try {
    const { stdout } = await run("docker", ["exec", "-i", CONTAINER!, "psql", "-U", "postgres", "-X", "-At", "-q", "-v", "ON_ERROR_STOP=1", "-c", sql]);
    return { lines: stdout.split("\n").filter(Boolean), error: null };
  } catch (error) {
    return { lines: [], error: (error as { stderr?: string }).stderr ?? String(error) };
  }
}
const asService = (sql: string) => psql(`set role service_role; ${sql}`);

describe.skipIf(!CONTAINER)("웹훅 — 로컬 Supabase(여러 연결 · 실제 역할)", () => {
  const ORG_X = randomUUID();
  const ORG_Y = randomUUID();
  const ORG_Z = randomUUID();
  const hooks: Record<string, string[]> = { [ORG_X]: [], [ORG_Y]: [] };

  beforeAll(async () => {
    const made = await psql(`
      insert into public.organizations (id, name, timezone, currency_code, country_code, default_locale) values
        ('${ORG_X}', 'Webhook Race Inn', 'Pacific/Auckland', 'NZD', 'NZ', 'en'),
        ('${ORG_Y}', 'Webhook Lease Lodge', 'America/Los_Angeles', 'USD', 'US', 'en'),
        ('${ORG_Z}', 'Webhook Limit Villas', 'Europe/Lisbon', 'EUR', 'PT', 'en');`);
    expect(made.error).toBeNull();
  }, 30_000);

  afterAll(async () => {
    await psql(`delete from public.organizations where id in ('${ORG_X}', '${ORG_Y}', '${ORG_Z}');`);
  }, 30_000);

  it("회사당 5개 한도 — 12곳이 동시에 만들고 켜도 켜지는 것은 정확히 5개(초안은 자리를 쓰지 않는다)", async () => {
    // 초안 12개 — 동시에 만들어도 모두 만들어진다(자리를 쓰지 않는다)
    const made = await Promise.all(
      Array.from({ length: 12 }, () =>
        asService(`select channel_id from public.notification_webhook_create('${ORG_X}', 'Race', 'hooks.example.test', 'ab12');`),
      ),
    );
    expect(made.map((r) => r.error).filter(Boolean)).toEqual([]);
    const results = await Promise.all(made.map((r) => asService(`select public.notification_webhook_set_status('${ORG_X}', '${r.lines[0]}', 'active');`)));
    expect(results.map((r) => r.error).filter(Boolean)).toEqual([]);
    expect(results.filter((r) => r.lines[0] === "active")).toHaveLength(5);
    expect(results.filter((r) => r.lines[0] === "limit")).toHaveLength(7);
    const count = await psql(`select count(*) filter (where status = 'active' and activated_at is not null), count(*) filter (where status = 'draft' and activated_at is null)
                                from public.notification_webhooks where organization_id = '${ORG_X}';`);
    expect(count.lines).toEqual(["5|7"]);
    // 켠 것이 5개면 새로 만들기도 막힌다
    const full = await asService(`select channel_id from public.notification_webhook_create('${ORG_X}', 'Full', 'hooks.example.test', 'ab12');`);
    expect(full.error).toMatch(/webhook_limit_reached/);
    await psql(`delete from public.notification_channels c using public.notification_webhooks w where w.channel_id = c.id and w.organization_id = '${ORG_X}' and w.status = 'draft';`);
    hooks[ORG_X] = (await psql(`select channel_id from public.notification_webhooks where organization_id = '${ORG_X}' order by channel_id;`)).lines;
    expect(hooks[ORG_X]).toHaveLength(5);
    // 다른 회사는 따로 센다
    const other = await Promise.all(
      Array.from({ length: 3 }, () =>
        asService(`select channel_id from public.notification_webhook_create('${ORG_Y}', 'Lease', 'hooks.example.test', 'cd34');`),
      ),
    );
    expect(other.every((r) => !r.error)).toBe(true);
    hooks[ORG_Y] = other.map((r) => r.lines[0]);
    for (const id of hooks[ORG_Y]) expect((await asService(`select public.notification_webhook_set_status('${ORG_Y}', '${id}', 'active');`)).lines).toEqual(["active"]);
  }, 60_000);

  it("켠 것 4 + 초안 2 — 두 초안을 동시에 켜도 하나만 켜진다. 자동 중지 재개는 한도에 막히지 않는다", async () => {
    const make = async (activate: boolean) => {
      const made = await asService(`select channel_id from public.notification_webhook_create('${ORG_Z}', 'Limit', 'hooks.example.test', 'ab12');`);
      expect(made.error).toBeNull();
      if (activate) expect((await asService(`select public.notification_webhook_set_status('${ORG_Z}', '${made.lines[0]}', 'active');`)).lines).toEqual(["active"]);
      return made.lines[0];
    };
    const live: string[] = [];
    for (let i = 0; i < 4; i += 1) live.push(await make(true));
    const drafts = [await make(false), await make(false)];
    const raced = await Promise.all(drafts.map((id) => asService(`select public.notification_webhook_set_status('${ORG_Z}', '${id}', 'active');`)));
    expect(raced.map((r) => r.lines[0]).sort()).toEqual(["active", "limit"]);
    expect((await psql(`select count(*) filter (where activated_at is not null), count(*) filter (where status = 'draft' and activated_at is null) from public.notification_webhooks where organization_id = '${ORG_Z}';`)).lines).toEqual(["5|1"]);
    // 자동 중지된 웹훅 다시 켜기 — 켠 것이 5개여도 막히지 않는다
    expect((await asService(`select public.notification_webhook_set_status('${ORG_Z}', '${live[0]}', 'paused_auto', 'failing_3d');`)).lines).toEqual(["paused_auto"]);
    expect((await asService(`select public.notification_webhook_set_status('${ORG_Z}', '${live[0]}', 'active');`)).lines).toEqual(["active"]);
  }, 60_000);

  it("하루 한도 — 10건 남았을 때 30곳이 동시에 넣어도 10건만 · 하루는 회사 시간대", async () => {
    const day = await psql(`
      insert into public.notification_webhook_daily_counts (organization_id, local_day, delivery_count)
      values ('${ORG_X}', (now() at time zone 'Pacific/Auckland')::date, 9990) returning local_day;`);
    expect(day.error).toBeNull();
    const results = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        asService(`select result from public.notification_webhook_enqueue('${ORG_X}', '${hooks[ORG_X][i % 5]}', 'reservation.created', 'race:${i}', '{"type":"reservation.created"}'::jsonb, false);`),
      ),
    );
    expect(results.every((r) => !r.error)).toBe(true);
    const tally = results.map((r) => r.lines[0]);
    expect(tally.filter((r) => r === "queued")).toHaveLength(10);
    expect(tally.filter((r) => r === "daily_limit")).toHaveLength(20);
    const state = await psql(`
      select c.delivery_count, c.rejected_count, c.local_day = (now() at time zone o.timezone)::date,
             (select count(*) from public.notification_webhook_deliveries d where d.organization_id = c.organization_id)
        from public.notification_webhook_daily_counts c join public.organizations o on o.id = c.organization_id
       where c.organization_id = '${ORG_X}';`);
    expect(state.lines).toEqual(["10000|20|t|10"]); // 거절 20건은 줄 없이 건수로만
    // 한도에 닿은 뒤 — 이미 들어간 사건이 동시에 또 와도 duplicate, 거절로 세지 않는다
    const queuedIndex = tally.findIndex((r) => r === "queued");
    const again = await Promise.all(
      Array.from({ length: 6 }, () =>
        asService(`select result from public.notification_webhook_enqueue('${ORG_X}', '${hooks[ORG_X][queuedIndex % 5]}', 'reservation.created', 'race:${queuedIndex}', '{"type":"reservation.created"}'::jsonb, false);`),
      ),
    );
    expect(again.map((r) => r.lines[0])).toEqual(Array(6).fill("duplicate"));
    const after = await psql(`select delivery_count, rejected_count from public.notification_webhook_daily_counts where organization_id = '${ORG_X}';`);
    expect(after.lines).toEqual(["10000|20"]);
    // 같은 사건을 동시에 두 번 넣어도 한 줄
    const twice = await Promise.all(
      Array.from({ length: 6 }, () =>
        asService(`select result from public.notification_webhook_enqueue('${ORG_Y}', '${hooks[ORG_Y][0]}', 'reservation.created', 'same', '{"type":"reservation.created"}'::jsonb, false);`),
      ),
    );
    expect(twice.map((r) => r.lines[0]).sort()).toEqual(["duplicate", "duplicate", "duplicate", "duplicate", "duplicate", "queued"]);
    const counted = await psql(`select delivery_count from public.notification_webhook_daily_counts where organization_id = '${ORG_Y}';`);
    expect(counted.lines).toEqual(["1"]);
  }, 60_000);

  it("가져가기 — 8곳이 동시에 가져가도 같은 줄은 한 곳만(시도 1)", async () => {
    const values = Array.from({ length: 60 }, (_, i) => `('${ORG_Y}', '${hooks[ORG_Y][i % 3]}', 'reservation.created', 'lease:${i}', 'msg_' || replace(gen_random_uuid()::text, '-', ''), '{}'::jsonb)`);
    const seeded = await asService(
      `insert into public.notification_webhook_deliveries (organization_id, channel_id, event_key, dedupe_key, webhook_id, payload) values ${values.join(",")};`,
    );
    expect(seeded.error).toBeNull();
    // 이 시험의 두 회사 줄만 본다(로컬에 다른 줄이 있어도 섞이지 않게 회사로 거른다)
    const mine = (lines: string[]) => lines.map((l) => l.split("|")).filter(([, org]) => org === ORG_X || org === ORG_Y).map(([id]) => id);
    // 가져가기는 회사를 가리지 않는다 — 로컬에 다른 회사 줄이 섞여 있거나 다른 연결이 같이 가져가도 흔들리지 않게,
    // 「우리 줄이 다 나갈 때까지」 돌고(횟수 상한) 우리 줄의 끝 상태로 판정한다.
    const waiting = async () =>
      Number((await psql(`select count(*) from public.notification_webhook_deliveries where organization_id in ('${ORG_X}', '${ORG_Y}') and status = 'pending' and lease_token is null;`)).lines[0]);
    const seen: string[] = [];
    for (let round = 0; round < 25 && (await waiting()) > 0; round += 1) {
      const batch = await Promise.all(Array.from({ length: 8 }, () => asService("select id, organization_id from public.notification_webhook_claim(20, 50, 300);")));
      expect(batch.map((r) => r.error).filter(Boolean)).toEqual([]);
      seen.push(...batch.flatMap((r) => mine(r.lines)));
    }
    expect(new Set(seen).size).toBe(seen.length); // 한 줄도 두 번 나가지 않았다
    expect(seen.length).toBeLessThanOrEqual(71); // 60 + 앞 시험의 10 + 1 (다른 연결이 먼저 가져간 줄은 여기 안 잡힌다)
    expect(await waiting()).toBe(0);
    const attempts = await psql(`
      select attempts, count(*), bool_and(lease_token is not null) from public.notification_webhook_deliveries
       where organization_id in ('${ORG_X}', '${ORG_Y}') and status = 'pending' group by 1;`);
    expect(attempts.lines).toEqual(["1|71|t"]);
  }, 120_000);

  it("다시 보내기 — 8곳이 동시에 눌러도 새 줄은 하나", async () => {
    const done = await asService(`
      with one as (select id, lease_token, webhook_id from public.notification_webhook_deliveries
                    where organization_id = '${ORG_Y}' and status = 'pending' and lease_token is not null order by id limit 1)
      select one.id, one.webhook_id, public.notification_webhook_finish(one.id, one.lease_token, 200) from one;`);
    expect(done.error).toBeNull();
    const [id, webhookId, result] = done.lines[0].split("|");
    expect(result).toBe("sent");
    const pressed = await Promise.all(Array.from({ length: 8 }, () => asService(`select result from public.notification_webhook_resend('${ORG_Y}', '${id}');`)));
    expect(pressed.every((r) => !r.error)).toBe(true);
    expect(pressed.map((r) => r.lines[0]).sort()).toEqual(["queued", ...Array(7).fill("still_open")]);
    const made = await psql(`
      select count(*), count(*) filter (where is_resend and resend_of = '${id}' and status = 'pending')
        from public.notification_webhook_deliveries where organization_id = '${ORG_Y}' and webhook_id = '${webhookId}';`);
    expect(made.lines).toEqual(["2|1"]);
    // 건수도 한 번만 늘었다(60 + 1 + 다시 보내기 1)
    const counted = await psql(`select delivery_count from public.notification_webhook_daily_counts where organization_id = '${ORG_Y}';`);
    expect(counted.lines).toEqual(["2"]);
  }, 60_000);

  it("버려진 초안 — 6곳이 동시에 만들어도 오래된 초안은 한 번만 지워지고, 실제 Vault 값까지 지워진다", async () => {
    // 지금 3개(켜짐) + 초안 2개
    const drafts = await Promise.all(Array.from({ length: 2 }, () => asService(`select channel_id, provider_ref from public.notification_webhook_create('${ORG_Y}', 'Draft', 'hooks.example.test', 'ef56');`)));
    expect(drafts.every((r) => !r.error)).toBe(true);
    const [draftId, draftRef] = drafts[0].lines[0].split("|");
    const secret = await psql(`
      select public.write_org_secret('${ORG_Y}', 'webhook.url.${draftRef}', 'https://hooks.example.test/not-a-real-secret', 'cret', null);
      select vault_secret_id from public.organization_secret_refs where organization_id = '${ORG_Y}' and purpose = 'webhook.url.${draftRef}';`);
    expect(secret.error).toBeNull();
    const vaultId = secret.lines[secret.lines.length - 1];
    expect((await psql(`select count(*) from vault.secrets where id = '${vaultId}';`)).lines).toEqual(["1"]);
    // 31분 전에 만든 것으로(created_at 은 트리거가 지키므로 시험에서만 끈다)
    const aged = await psql(`
      set session_replication_role = replica;
      update public.notification_webhooks set created_at = now() - interval '31 minutes'
       where organization_id = '${ORG_Y}' and status = 'draft';`);
    expect(aged.error).toBeNull();

    const results = await Promise.all(Array.from({ length: 6 }, () => asService(`select channel_id from public.notification_webhook_create('${ORG_Y}', 'After', 'hooks.example.test', 'ab34');`)));
    // 초안은 자리를 쓰지 않는다 — 여섯 모두 만들어지고 오래된 초안 둘만 사라진다
    expect(results.filter((r) => !r.error)).toHaveLength(6);
    const left = await psql(`
      select (select count(*) from public.notification_channels where organization_id = '${ORG_Y}' and provider = 'webhook'),
             (select count(*) from public.notification_webhooks where channel_id = '${draftId}'),
             (select count(*) from public.organization_secret_refs where organization_id = '${ORG_Y}' and purpose like 'webhook.%'),
             (select count(*) from vault.secrets where id = '${vaultId}');`);
    expect(left.lines).toEqual(["9|0|0|0"]);
    // 뒤 시험을 위해 초안 둘만 남긴다(켜짐 3 + 초안 2)
    await psql(`delete from public.notification_channels where id in (
      select channel_id from public.notification_webhooks where organization_id = '${ORG_Y}' and status = 'draft' order by channel_id offset 2);`);
  }, 60_000);

  it("실제 역할 — 권한 함수 · RLS · GRANT (rollback 으로 되돌린다)", async () => {
    // 이 거래 안에서만 사는 가짜 회사 둘과 A 회사 관리자 하나를 만든다 — 로컬에 이미 있는 회사 · 사람은 쓰지 않는다
    // (다른 연결이 같은 회사에 웹훅을 만들어도 흔들리지 않게). rollback 으로 모두 사라진다.
    const [simA, simB, simUser] = [randomUUID(), randomUUID(), randomUUID()];
    const out = await psql(`
      begin;
      create temp table r (name text, ok boolean);
      grant select, insert on r to authenticated, anon, service_role;
      insert into public.organizations (id, name, timezone, currency_code, country_code, default_locale) values
        ('${simA}', 'Zz Webhook Sim A', 'Pacific/Auckland', 'NZD', 'NZ', 'en'),
        ('${simB}', 'Zz Webhook Sim B', 'America/Los_Angeles', 'USD', 'US', 'en');
      insert into auth.users (id, instance_id, aud, role, email)
        values ('${simUser}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'zz-webhook-sim-${simUser}@example.invalid');
      insert into public.profiles (id, name, phone_number, preferred_language)
        values ('${simUser}', 'Zz Sim Admin', '+1-555-${simUser.replace(/\D/g, "").padEnd(7, "0").slice(0, 7)}', 'en') on conflict (id) do nothing;
      insert into public.memberships (organization_id, user_id, role, tier, status) values ('${simA}', '${simUser}', 'office_admin', 'admin', 'active');
      create temp table s as
        select '${simA}'::uuid as org_a, '${simB}'::uuid as org_b, '${simUser}'::uuid as user_a, null::uuid as ch_a, null::uuid as ch_b;
      grant select on s to authenticated, anon, service_role;
      grant update on s to service_role;
      create function pg_temp.try(p_sql text) returns text language plpgsql as $f$
        begin execute p_sql; return 'ok'; exception when others then return sqlstate; end $f$;
      grant execute on function pg_temp.try(text) to authenticated, anon, service_role;

      set local role service_role;
      update s set ch_a = (select channel_id from public.notification_webhook_create(s.org_a, 'Sim A', 'a.example.test', 'aaaa')),
                   ch_b = (select channel_id from public.notification_webhook_create(s.org_b, 'Sim B', 'b.example.test', 'bbbb'));
      select public.notification_webhook_set_status(org_a, ch_a, 'active'), public.notification_webhook_set_status(org_b, ch_b, 'active') from s;
      insert into r select 'service: 넣기 A', (select result from public.notification_webhook_enqueue(s.org_a, s.ch_a, 'reservation.created', 'sim', '{}'::jsonb, false)) = 'queued' from s;
      insert into r select 'service: 넣기 B', (select result from public.notification_webhook_enqueue(s.org_b, s.ch_b, 'reservation.created', 'sim', '{}'::jsonb, false)) = 'queued' from s;
      insert into r select 'service: A 회사 id 로 B 채널에는 못 넣는다',
        (select result from public.notification_webhook_enqueue(s.org_a, s.ch_b, 'reservation.created', 'x', '{}'::jsonb, false)) = 'unknown_channel' from s;
      -- 가져갈 때 「지금」의 예약 정보 포함 값과 자리 이름이 같이 온다 · 자동 중지는 알림 목록에 뜬다
      insert into r select 'service: claim 이 provider_ref · include_booking_details 를 준다',
        (select c.provider_ref ~ '^wh_' and c.include_booking_details = false from public.notification_webhook_claim(1, 1, 60,
           (select d.id from public.notification_webhook_deliveries d where d.channel_id = s.ch_b)) c) from s;
      select public.notification_webhook_set_status(org_b, ch_b, 'paused_auto', 'gone_410') from s;
      insert into r select 'service: 자동 중지가 알림 목록에 뜬다',
        exists (select 1 from public.notification_webhook_pending_pause_notices(500) n where n.channel_id = s.ch_b and n.paused_reason = 'gone_410') from s;
      insert into r select 'service: 알렸다고 표시한다(멈춘 때가 같을 때)',
        public.notification_webhook_mark_pause_notified(s.org_b, s.ch_b, (select w.paused_at from public.notification_webhooks w where w.channel_id = s.ch_b)) from s;
      insert into r select 'service: 표시하면 알림 목록에서 빠진다',
        not exists (select 1 from public.notification_webhook_pending_pause_notices(500) n where n.channel_id = s.ch_b) from s;
      reset role;

      select set_config('request.jwt.claims', json_build_object('sub', (select user_a from s), 'role', 'authenticated')::text, true);
      set local role authenticated;
      insert into r select 'user A: integrations.read 가 있다', (select org_a from s) = any (public.capability_organization_ids('integrations.read'));
      insert into r select 'user A: 자기 회사 웹훅만 보인다', (select array_agg(w.channel_id) from public.notification_webhooks w) = array[(select ch_a from s)];
      insert into r select 'user A: B 회사 웹훅은 안 보인다', not exists (select 1 from public.notification_webhooks w where w.organization_id = (select org_b from s));
      insert into r select 'user A: 기록 표 읽기 거부', pg_temp.try('select 1 from public.notification_webhook_deliveries') = '42501';
      insert into r select 'user A: 건수 표 읽기 거부', pg_temp.try('select 1 from public.notification_webhook_daily_counts') = '42501';
      insert into r select 'user A: 웹훅 고치기 거부', pg_temp.try('update public.notification_webhooks set status = ''draft''') = '42501';
      insert into r select 'user A: 웹훅 지우기 거부', pg_temp.try('delete from public.notification_webhooks') = '42501';
      insert into r select 'user A: 웹훅 넣기 거부', pg_temp.try(format('insert into public.notification_webhooks (channel_id, organization_id, url_host, url_last4) values (%L, %L, ''a.test'', ''abcd'')', (select ch_a from s), (select org_a from s))) = '42501';
      insert into r select 'user A: 채널 표에 웹훅 넣기 거부', pg_temp.try(format('insert into public.notification_channels (organization_id, provider, provider_ref) values (%L, ''webhook'', ''wh_abcdefgh1234'')', (select org_a from s))) = '42501';
      insert into r select 'user A: 기록 넣기 거부', pg_temp.try(format('insert into public.notification_webhook_deliveries (organization_id, channel_id, event_key, dedupe_key, webhook_id, payload) values (%L, %L, ''a.b'', ''k'', ''msg_0123456789abcdef'', ''{}'')', (select org_a from s), (select ch_a from s))) = '42501';
      insert into r select 'user A: 함수 ' || f || ' 거부', pg_temp.try(q) = '42501' from (values
        ('create', format('select * from public.notification_webhook_create(%L, ''x'', ''a.test'', ''abcd'')', (select org_a from s))),
        ('enqueue', format('select * from public.notification_webhook_enqueue(%L, %L, ''a.b'', ''k'', ''{}''::jsonb, false)', (select org_a from s), (select ch_a from s))),
        ('claim', 'select * from public.notification_webhook_claim()'),
        ('finish', format('select public.notification_webhook_finish(%L, %L, 200)', (select ch_a from s), (select ch_a from s))),
        ('resend', format('select * from public.notification_webhook_resend(%L, %L)', (select org_a from s), (select ch_a from s))),
        ('set_status', format('select public.notification_webhook_set_status(%L, %L, ''paused'')', (select org_a from s), (select ch_a from s))),
        ('close_open', format('select public.notification_webhook_close_open(%L, ''x'')', (select ch_a from s))),
        ('take_daily_slot', format('select public.notification_webhook_take_daily_slot(%L)', (select org_a from s))),
        ('cleanup', 'select public.notification_webhook_cleanup()'),
        ('pending_pause_notices', 'select * from public.notification_webhook_pending_pause_notices(10)'),
        ('mark_pause_notified', format('select public.notification_webhook_mark_pause_notified(%L, %L, now())', (select org_a from s), (select ch_a from s))),
        ('drop_stale_drafts', 'select public.notification_webhook_drop_stale_drafts(null)'),
        ('release_daily_slot', format('select public.notification_webhook_release_daily_slot(%L)', (select org_a from s))),
        ('handoff_refill', 'select * from public.notification_slack_handoff_refill(10)'),
        ('tick', 'select public.notification_webhook_tick()')) t (f, q);
      reset role;

      set local role anon;
      insert into r select 'anon: 웹훅 표 읽기 거부', pg_temp.try('select 1 from public.notification_webhooks') = '42501';
      insert into r select 'anon: 기록 표 읽기 거부', pg_temp.try('select 1 from public.notification_webhook_deliveries') = '42501';
      insert into r select 'anon: claim 거부', pg_temp.try('select * from public.notification_webhook_claim()') = '42501';
      reset role;

      -- 지우면 Vault 까지: 실제 write_org_secret → 채널 삭제 → 참조 · Vault 줄이 없어진다
      select public.write_org_secret(s.org_a, 'webhook.url.' || c.provider_ref, 'https://a.example.test/hook/not-a-real-secret', 'cret', null),
             public.write_org_secret(s.org_a, 'webhook.secret.' || c.provider_ref, 'whsec_not_a_real_secret', 'cret', null)
        from s join public.notification_channels c on c.id = s.ch_a;
      create temp table v as select r2.vault_secret_id from public.organization_secret_refs r2, s where r2.organization_id = s.org_a and r2.purpose like 'webhook.%';
      insert into r select 'vault: 비밀값 둘이 들어갔다', (select count(*) from vault.secrets x where x.id in (select vault_secret_id from v)) = 2;
      set local role service_role;
      delete from public.notification_channels where id = (select ch_a from s);
      reset role;
      insert into r select 'delete: 웹훅 · 기록이 같이 지워졌다',
        not exists (select 1 from public.notification_webhooks w, s where w.channel_id = s.ch_a)
        and not exists (select 1 from public.notification_webhook_deliveries d, s where d.channel_id = s.ch_a);
      insert into r select 'delete: 비밀값 참조가 지워졌다', not exists (select 1 from public.organization_secret_refs r2, s where r2.organization_id = s.org_a and r2.purpose like 'webhook.%');
      insert into r select 'delete: Vault 줄이 지워졌다', not exists (select 1 from vault.secrets x where x.id in (select vault_secret_id from v));
      insert into r select 'delete: B 회사 것은 그대로', exists (select 1 from public.notification_webhook_deliveries d, s where d.channel_id = s.ch_b);

      select name || '|' || coalesce(ok, false) from r order by ctid;
      rollback;`);
    expect(out.error).toBeNull();
    const checks = out.lines.filter((l) => /\|(true|false|t|f)$/.test(l));
    expect(checks.length).toBeGreaterThanOrEqual(30);
    // 어긋난 조건의 이름이 그대로 실패 글에 나온다
    const mismatched = checks.filter((l) => !/\|(true|t)$/.test(l)).map((l) => l.replace(/\|[a-z]+$/, ""));
    expect(mismatched, `어긋난 조건: ${mismatched.join(" / ")}`).toEqual([]);
    // 거래 밖에는 아무것도 남지 않았다
    expect((await psql(`select count(*) from public.organizations where id in ('${simA}', '${simB}');`)).lines).toEqual(["0"]);
  }, 60_000);

  it("회사를 지우면 채널 · 웹훅 · 기록 · 건수가 남지 않는다", async () => {
    await psql(`delete from public.organizations where id in ('${ORG_X}', '${ORG_Y}');`);
    const left = await psql(`
      select (select count(*) from public.notification_channels where organization_id in ('${ORG_X}', '${ORG_Y}'))
           + (select count(*) from public.notification_webhooks where organization_id in ('${ORG_X}', '${ORG_Y}'))
           + (select count(*) from public.notification_webhook_deliveries where organization_id in ('${ORG_X}', '${ORG_Y}'))
           + (select count(*) from public.notification_webhook_daily_counts where organization_id in ('${ORG_X}', '${ORG_Y}'));`);
    expect(left.lines).toEqual(["0"]);
  }, 30_000);
});
