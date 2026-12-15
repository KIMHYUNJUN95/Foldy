-- 알림 Slack 회사 단위 대기열 역할 시험 — **로컬 DB 전용**(쓰고 마지막에 rollback). 운영에서 돌리지 않는다.
-- 돌리기: docker exec -i supabase_db_local-sb psql -U postgres -At < scripts/dev/notif-slack-queue-role-sim.sql
-- 줄마다 「이름 | PASS/FAIL | 본 값」. 마지막 줄 = 합계(FAIL 0 이어야 함).
-- 대상: supabase/migrations/202612310101_notif_slack_org_queue.sql
begin;

create temp table sim (k text primary key, v uuid);
insert into sim values
  ('orgA', '11111111-1111-4111-8111-111111111111'),
  ('orgB', '22222222-2222-4222-8222-222222222222'),
  ('adminA', (select user_id from public.memberships where organization_id = '11111111-1111-4111-8111-111111111111' and role = 'owner' limit 1)),
  ('src', gen_random_uuid());
grant select on sim to authenticated, anon, service_role;

create temp table results (n serial, name text, ok boolean, seen text);
grant select, insert on results to authenticated, anon, service_role;
grant usage on sequence results_n_seq to authenticated, anon, service_role;

create function pg_temp.v(p text) returns uuid language sql as $$ select v from sim where k = p $$;

-- 시험 몸통: 오류가 나면 false(권한 거부 = 기대).
create function pg_temp.try(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;
grant execute on function pg_temp.try(text) to authenticated, anon, service_role;

-- ── 표 · 함수 모양 ───────────────────────────────────────────────────────────
insert into results (name, ok, seen)
select 'shape: RLS 켜짐', relrowsecurity, relrowsecurity::text from pg_class where oid = 'public.notification_slack_queue'::regclass;
insert into results (name, ok, seen)
select 'shape: 정책 0개(service_role 만)', count(*) = 0, count(*)::text from pg_policies where schemaname = 'public' and tablename = 'notification_slack_queue';
insert into results (name, ok, seen)
select 'grant: anon · authenticated 표 권한 없음', count(*) = 0, coalesce(string_agg(grantee || ':' || privilege_type, ','), '-')
  from information_schema.role_table_grants
 where table_schema = 'public' and table_name = 'notification_slack_queue' and grantee in ('anon', 'authenticated', 'PUBLIC');
insert into results (name, ok, seen)
select 'grant: service_role 읽기 · 쓰기', count(*) = 4, string_agg(privilege_type, ',' order by privilege_type)
  from information_schema.role_table_grants
 where table_schema = 'public' and table_name = 'notification_slack_queue' and grantee = 'service_role'
   and privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE');
insert into results (name, ok, seen)
select 'fn: search_path 고정 · security definer', bool_and(p.prosecdef and p.proconfig @> array['search_path=""']), string_agg(p.proname, ',')
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('notification_slack_claim', 'notification_slack_finish', 'notification_slack_handoff_refill', 'notification_slack_release', 'notification_dispatch_tick');
insert into results (name, ok, seen)
select 'fn: anon · authenticated 실행 불가', not bool_or(has_function_privilege(r, f, 'execute')), string_agg(r || ':' || f, ',')
  from unnest(array['anon', 'authenticated']) r,
       unnest(array['public.notification_slack_claim(integer)', 'public.notification_slack_finish(uuid,text,text,boolean)', 'public.notification_slack_handoff_refill(integer)', 'public.notification_slack_release(uuid[])', 'public.notification_dispatch_tick()']) f;
insert into results (name, ok, seen)
select 'fn: service_role 실행 가능', bool_and(has_function_privilege('service_role', f, 'execute')), '-'
  from unnest(array['public.notification_slack_claim(integer)', 'public.notification_slack_finish(uuid,text,text,boolean)', 'public.notification_slack_handoff_refill(integer)', 'public.notification_slack_release(uuid[])', 'public.notification_dispatch_tick()']) f;

-- ── service_role: 넣기 · 고유 · 회사 분리 ─────────────────────────────────────
set local role service_role;
insert into public.notification_slack_queue (organization_id, event_key, source_type, source_id, target, payload, href)
values (pg_temp.v('orgA'), 'guest_message.ai_handoff', 'ai_handoff', pg_temp.v('src'), 'ops_alert', '{"handoffId":"x"}', '/mobile/handoffs/x'),
       (pg_temp.v('orgB'), 'guest_message.ai_handoff', 'ai_handoff', pg_temp.v('src'), 'ops_alert', '{}', null);
insert into public.notification_slack_queue (organization_id, event_key, source_type, source_id, target)
values (pg_temp.v('orgA'), 'guest_message.ai_handoff', 'ai_handoff', pg_temp.v('src'), 'ops_alert')
on conflict (organization_id, event_key, source_id) do nothing;
insert into results (name, ok, seen)
select 'service: 같은 회사 · 사건 · 출처 = 한 줄, 다른 회사는 따로', count(*) = 2 and count(distinct organization_id) = 2, count(*)::text
  from public.notification_slack_queue where source_id = pg_temp.v('src');
insert into results (name, ok, seen)
select 'check: 잘못된 자리 거부', pg_temp.try(format(
  $q$insert into public.notification_slack_queue (organization_id, event_key, source_type, source_id, target) values (%L, 'guest_message.ai_handoff', 'ai_handoff', gen_random_uuid(), 'random')$q$,
  pg_temp.v('orgA'))) = '23514', 'sqlstate';
insert into results (name, ok, seen)
select 'check: // 링크 거부', pg_temp.try(format(
  $q$insert into public.notification_slack_queue (organization_id, event_key, source_type, source_id, target, href) values (%L, 'guest_message.ai_handoff', 'ai_handoff', gen_random_uuid(), 'ops_alert', '//evil')$q$,
  pg_temp.v('orgA'))) = '23514', 'sqlstate';

-- 집기 · 끝내기: A 는 보냄, B 는 다시 시도 — 서로 안 섞임.
create temp table claimed as select * from public.notification_slack_claim(50) where source_id = pg_temp.v('src');
insert into results (name, ok, seen)
select 'claim: 두 줄 sending · attempts 1', count(*) = 2 and bool_and(status = 'sending' and attempts = 1), count(*)::text from claimed;
insert into results (name, ok, seen)
select 'claim: 다시 부르면 안 집힘(잠김 10분)', count(*) = 0, count(*)::text from public.notification_slack_claim(50) where source_id = pg_temp.v('src');
select public.notification_slack_finish((select id from claimed where organization_id = pg_temp.v('orgA')), 'sent');
select public.notification_slack_finish((select id from claimed where organization_id = pg_temp.v('orgB')), 'error', 'slack:timeout', false);
insert into results (name, ok, seen)
select 'finish: A sent · B queued(다시 시도)',
       bool_and(case when organization_id = pg_temp.v('orgA') then status = 'sent' and sent_at is not null else status = 'queued' and next_attempt_at > now() and last_error = 'slack:timeout' end),
       string_agg(status, ',' order by status)
  from public.notification_slack_queue where source_id = pg_temp.v('src');
insert into results (name, ok, seen)
select 'usage: 보낸 회사(A)에만 slack 1', bool_and(organization_id = pg_temp.v('orgA')) and sum(sent_count) >= 1, coalesce(string_agg(organization_id::text, ','), '-')
  from public.notification_usage_daily
 where channel = 'slack' and day = (now() at time zone 'utc')::date and organization_id in (pg_temp.v('orgA'), pg_temp.v('orgB'));
insert into results (name, ok, seen)
select 'finish: 끝난 줄은 다시 못 끝냄', public.notification_slack_finish((select id from claimed where organization_id = pg_temp.v('orgA')), 'sent') = 'missing', '-';
insert into results (name, ok, seen)
select 'finish: 모르는 결과 거부', pg_temp.try(format('select public.notification_slack_finish(%L, %L)', (select id from claimed limit 1), 'bogus')) = 'P0001', 'sqlstate';
-- 오래 걸린 sending 은 다시 집힌다.
update public.notification_slack_queue set status = 'sending', locked_at = now() - interval '11 minutes'
 where organization_id = pg_temp.v('orgB') and source_id = pg_temp.v('src');
insert into results (name, ok, seen)
select 'claim: 10분 넘은 sending 다시 집기', count(*) = 1, count(*)::text from public.notification_slack_claim(50) where source_id = pg_temp.v('src');
select public.notification_slack_finish((select id from public.notification_slack_queue where organization_id = pg_temp.v('orgB') and source_id = pg_temp.v('src')), 'skipped', 'slack_source_closed');
insert into results (name, ok, seen)
select 'finish: skipped', status = 'skipped', status from public.notification_slack_queue where organization_id = pg_temp.v('orgB') and source_id = pg_temp.v('src');
-- 되돌리기: 집기만 하고 못 보낸 줄 → queued · 시도 수 1 되돌림 · 잠금 해제. sending 아닌 줄은 안 건드림.
reset role;
insert into sim values ('srcRel', gen_random_uuid());
set local role service_role;
insert into public.notification_slack_queue (organization_id, event_key, source_type, source_id, target)
values (pg_temp.v('orgA'), 'guest_message.ai_handoff', 'ai_handoff', pg_temp.v('srcRel'), 'ops_alert');
create temp table rel_claimed on commit drop as
  select * from public.notification_slack_claim(50) where source_id = pg_temp.v('srcRel');
insert into results (name, ok, seen)
select 'release: 집힌 줄 1개 되돌림', public.notification_slack_release(array(select id from rel_claimed)) = 1, '-';
insert into results (name, ok, seen)
select 'release: queued · attempts 0 · locked_at 비움', status = 'queued' and attempts = 0 and locked_at is null, status || ':' || attempts
  from public.notification_slack_queue where source_id = pg_temp.v('srcRel');
insert into results (name, ok, seen)
select 'release: sending 아닌 줄은 0', public.notification_slack_release(array(select id from rel_claimed)) = 0, '-';
reset role;

-- ── authenticated(같은 회사 관리자) · anon: 읽기 · 쓰기 · 함수 모두 막힘 ────────────
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.v('adminA'), 'role', 'authenticated')::text, true);
set local role authenticated;
insert into results (name, ok, seen) select 'authenticated: select 거부', pg_temp.try('select count(*) from public.notification_slack_queue') = '42501', 'sqlstate';
insert into results (name, ok, seen) select 'authenticated: insert 거부', pg_temp.try(format(
  $q$insert into public.notification_slack_queue (organization_id, event_key, source_type, source_id, target) values (%L, 'guest_message.ai_handoff', 'ai_handoff', gen_random_uuid(), 'ops_alert')$q$,
  pg_temp.v('orgA'))) = '42501', 'sqlstate';
insert into results (name, ok, seen) select 'authenticated: update 거부', pg_temp.try($q$update public.notification_slack_queue set status = 'queued'$q$) = '42501', 'sqlstate';
insert into results (name, ok, seen) select 'authenticated: delete 거부', pg_temp.try('delete from public.notification_slack_queue') = '42501', 'sqlstate';
insert into results (name, ok, seen) select 'authenticated: claim 거부', pg_temp.try('select * from public.notification_slack_claim(10)') = '42501', 'sqlstate';
insert into results (name, ok, seen) select 'authenticated: finish 거부', pg_temp.try(format('select public.notification_slack_finish(%L, %L)', gen_random_uuid(), 'sent')) = '42501', 'sqlstate';
insert into results (name, ok, seen) select 'authenticated: tick 거부', pg_temp.try('select public.notification_dispatch_tick()') = '42501', 'sqlstate';
reset role;

set local role anon;
insert into results (name, ok, seen) select 'anon: select 거부', pg_temp.try('select count(*) from public.notification_slack_queue') = '42501', 'sqlstate';
insert into results (name, ok, seen) select 'anon: insert 거부', pg_temp.try(format(
  $q$insert into public.notification_slack_queue (organization_id, event_key, source_type, source_id, target) values (%L, 'guest_message.ai_handoff', 'ai_handoff', gen_random_uuid(), 'ops_alert')$q$,
  pg_temp.v('orgA'))) = '42501', 'sqlstate';
insert into results (name, ok, seen) select 'anon: claim 거부', pg_temp.try('select * from public.notification_slack_claim(10)') = '42501', 'sqlstate';
reset role;

-- ── 다시 채울 넘김 판정(notification_slack_handoff_refill) ─────────────────────
-- A = 회사 웹훅 비밀 있음, B = 받는 곳 없음(로컬 시드에 B 의 Slack 연결 · 비밀 없음 확인 후 시작).
insert into results (name, ok, seen)
select 'refill: 시작 전 B 에 받는 곳 없음',
       not exists (select 1 from public.organization_integrations where organization_id = pg_temp.v('orgB') and provider = 'slack' and status = 'connected')
       and not exists (select 1 from public.organization_secret_refs where organization_id = pg_temp.v('orgB') and purpose like 'slack.webhook.%'), '-';
insert into public.organization_secret_refs (organization_id, purpose, vault_secret_id, last4)
values (pg_temp.v('orgA'), 'slack.webhook.ops_alert', gen_random_uuid(), 'sim0')
on conflict (organization_id, purpose) do nothing;
insert into sim values ('hA', gen_random_uuid()), ('hOld', gen_random_uuid()), ('hNew', gen_random_uuid()), ('hClaimed', gen_random_uuid()), ('hB', gen_random_uuid());
insert into public.ai_handoffs (id, organization_id, source_type, source_id, reason_code, status, created_at) values
  (pg_temp.v('hA'), pg_temp.v('orgA'), 'guest_conversation', gen_random_uuid(), 'no_evidence', 'open', now() - interval '5 minutes'),
  (pg_temp.v('hOld'), pg_temp.v('orgA'), 'guest_conversation', gen_random_uuid(), 'no_evidence', 'open', now() - interval '16 minutes'),
  (pg_temp.v('hNew'), pg_temp.v('orgA'), 'guest_conversation', gen_random_uuid(), 'no_evidence', 'open', now() - interval '20 seconds'),
  (pg_temp.v('hClaimed'), pg_temp.v('orgA'), 'guest_conversation', gen_random_uuid(), 'no_evidence', 'claimed', now() - interval '5 minutes'),
  (pg_temp.v('hB'), pg_temp.v('orgB'), 'guest_conversation', gen_random_uuid(), 'no_evidence', 'open', now() - interval '5 minutes');
set local role service_role;
insert into results (name, ok, seen)
select 'refill: 창 안 · open · 받는 곳 있는 회사 넘김만(A 한 건)',
       count(*) filter (where id in (pg_temp.v('hA'), pg_temp.v('hOld'), pg_temp.v('hNew'), pg_temp.v('hClaimed'), pg_temp.v('hB'))) = 1
       and bool_or(id = pg_temp.v('hA') and organization_id = pg_temp.v('orgA')),
       coalesce(string_agg(id::text, ',') filter (where id in (pg_temp.v('hA'), pg_temp.v('hOld'), pg_temp.v('hNew'), pg_temp.v('hClaimed'), pg_temp.v('hB'))), '-')
  from public.notification_slack_handoff_refill(500);
insert into results (name, ok, seen)
select 'tick: 다시 채울 넘김 → idle 아님', public.notification_dispatch_tick() <> 'idle', public.notification_dispatch_tick();
-- 다른 회사(B)에 같은 id 줄이 있어도 A 는 여전히 후보, A 줄이 생기면 빠짐.
insert into public.notification_slack_queue (organization_id, event_key, source_type, source_id, target)
values (pg_temp.v('orgB'), 'guest_message.ai_handoff', 'ai_handoff', pg_temp.v('hA'), 'ops_alert');
insert into results (name, ok, seen)
select 'refill: 다른 회사 같은 id 줄은 A 를 가리지 않음', exists (select 1 from public.notification_slack_handoff_refill(500) where id = pg_temp.v('hA')), '-';
insert into public.notification_slack_queue (organization_id, event_key, source_type, source_id, target)
values (pg_temp.v('orgA'), 'guest_message.ai_handoff', 'ai_handoff', pg_temp.v('hA'), 'ops_alert');
insert into results (name, ok, seen)
select 'refill: 자기 회사 줄이 생기면 빠짐', not exists (select 1 from public.notification_slack_handoff_refill(500) where id = pg_temp.v('hA')), '-';
reset role;
-- 봇 경로는 봇 토큰 비밀까지 있어야 한다(src/lib/slack/destination.ts 와 같음): B 에 연결 · 자리만 → 후보 아님, 토큰 비밀 → 후보.
insert into public.organization_integrations (organization_id, provider, purpose, method, status)
values (pg_temp.v('orgB'), 'slack', 'workspace', 'oauth', 'connected');
insert into public.organization_slack_targets (organization_id, target, channel_id, enabled, status)
values (pg_temp.v('orgB'), 'ops_alert', 'C0SIMB', true, 'ok');
set local role service_role;
insert into results (name, ok, seen)
select 'refill: 봇 연결 · 자리만 있고 토큰 비밀 없음 → 빠짐', not exists (select 1 from public.notification_slack_handoff_refill(500) where id = pg_temp.v('hB')), '-';
reset role;
insert into public.organization_secret_refs (organization_id, purpose, vault_secret_id, last4)
values (pg_temp.v('orgB'), 'slack.bot_token', gen_random_uuid(), 'sim1');
set local role service_role;
insert into results (name, ok, seen)
select 'refill: 봇 토큰 비밀까지 있으면 후보', exists (select 1 from public.notification_slack_handoff_refill(500) where id = pg_temp.v('hB')), '-';
reset role;
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.v('adminA'), 'role', 'authenticated')::text, true);
set local role authenticated;
insert into results (name, ok, seen) select 'authenticated: refill 거부', pg_temp.try('select * from public.notification_slack_handoff_refill(10)') = '42501', 'sqlstate';
insert into results (name, ok, seen) select 'authenticated: release 거부', pg_temp.try('select public.notification_slack_release(array[]::uuid[])') = '42501', 'sqlstate';
reset role;

-- ── 틱: 기한 된 Slack 줄이 있으면 idle 이 아님 ─────────────────────────────────
set local role service_role;
update public.notification_slack_queue set status = 'queued', next_attempt_at = now() - interval '1 minute'
 where organization_id = pg_temp.v('orgA') and source_id = pg_temp.v('src');
insert into results (name, ok, seen)
select 'tick: Slack 할 일 → idle 아님', public.notification_dispatch_tick() <> 'idle', public.notification_dispatch_tick();
reset role;

select name, case when ok then 'PASS' else 'FAIL' end, seen from results order by n;
select 'summary', count(*) filter (where ok), count(*) filter (where not ok or ok is null) from results;
rollback;
