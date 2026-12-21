-- 알림 Slack 회사 단위 대기열 역할 시험 — **로컬 DB 전용**(쓰고 마지막에 rollback). 운영에서 돌리지 않는다.
-- 돌리기: docker exec -i supabase_db_local-sb psql -U postgres -At < scripts/dev/notif-slack-queue-role-sim.sql
-- 줄마다 「이름 | PASS/FAIL | 본 값」. 마지막 줄 = 합계(FAIL 0 이어야 함).
-- 대상: supabase/migrations/202612310101_notif_slack_org_queue.sql
--       + 202701220101~0102(알림 채널 — 대기열 키 = 회사 · 채널 · 사건 · 사건 키, 다시 채우기 = 구독 표 기준)
--       + 202701220104(채널 저장 함수 둘) · 0101 의 같은 바깥 채널 유니크
begin;

create temp table sim (k text primary key, v uuid);
insert into sim values
  ('orgA', '11111111-1111-4111-8111-111111111111'),
  ('orgB', '22222222-2222-4222-8222-222222222222'),
  ('adminA', (select user_id from public.memberships where organization_id = '11111111-1111-4111-8111-111111111111' and role = 'owner' limit 1)),
  ('src', gen_random_uuid()),
  ('chA', gen_random_uuid()),
  ('chB', gen_random_uuid());
-- 로컬에 이미 있는 구독(화면 시험용 데이터)이 판정에 섞이지 않게 두 시험 회사의 구독을 비우고 시작한다(rollback 으로 되돌아온다).
delete from public.notification_channel_subscriptions
 where organization_id in ('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222');
insert into public.notification_channels (id, organization_id, provider, provider_ref) values
  ((select v from sim where k = 'chA'), '11111111-1111-4111-8111-111111111111', 'slack', 'automation.sim_queue_a'),
  ((select v from sim where k = 'chB'), '22222222-2222-4222-8222-222222222222', 'slack', 'automation.sim_queue_b');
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
insert into public.notification_slack_queue (organization_id, channel_id, event_key, dedupe_key, source_type, source_id, payload, href)
values (pg_temp.v('orgA'), pg_temp.v('chA'), 'guest_message.ai_handoff', 'ai_handoff:' || pg_temp.v('src'), 'ai_handoff', pg_temp.v('src'), '{"handoffId":"x"}', '/mobile/handoffs/x'),
       (pg_temp.v('orgB'), pg_temp.v('chB'), 'guest_message.ai_handoff', 'ai_handoff:' || pg_temp.v('src'), 'ai_handoff', pg_temp.v('src'), '{}', null);
insert into public.notification_slack_queue (organization_id, channel_id, event_key, dedupe_key, source_type, source_id)
values (pg_temp.v('orgA'), pg_temp.v('chA'), 'guest_message.ai_handoff', 'ai_handoff:' || pg_temp.v('src'), 'ai_handoff', pg_temp.v('src'))
on conflict (organization_id, channel_id, event_key, dedupe_key) do nothing;
insert into results (name, ok, seen)
select 'service: 같은 회사 · 채널 · 사건 · 키 = 한 줄, 다른 회사는 따로', count(*) = 2 and count(distinct organization_id) = 2, count(*)::text
  from public.notification_slack_queue where source_id = pg_temp.v('src');
insert into results (name, ok, seen)
select 'fk: 다른 회사의 채널 id 거부', pg_temp.try(format(
  $q$insert into public.notification_slack_queue (organization_id, channel_id, event_key, dedupe_key, source_type) values (%L, %L, 'guest_message.ai_handoff', 'sim:cross', 'ai_handoff')$q$,
  pg_temp.v('orgA'), pg_temp.v('chB'))) = '23503', 'sqlstate';
insert into results (name, ok, seen)
select 'check: 빈 사건 키 거부', pg_temp.try(format(
  $q$insert into public.notification_slack_queue (organization_id, channel_id, event_key, dedupe_key, source_type) values (%L, %L, 'guest_message.ai_handoff', '', 'ai_handoff')$q$,
  pg_temp.v('orgA'), pg_temp.v('chA'))) = '23514', 'sqlstate';
insert into results (name, ok, seen)
select 'check: // 링크 거부', pg_temp.try(format(
  $q$insert into public.notification_slack_queue (organization_id, channel_id, event_key, dedupe_key, source_type, href) values (%L, %L, 'guest_message.ai_handoff', 'sim:href', 'ai_handoff', '//evil')$q$,
  pg_temp.v('orgA'), pg_temp.v('chA'))) = '23514', 'sqlstate';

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
insert into public.notification_slack_queue (organization_id, channel_id, event_key, dedupe_key, source_type, source_id)
values (pg_temp.v('orgA'), pg_temp.v('chA'), 'guest_message.ai_handoff', 'ai_handoff:' || pg_temp.v('srcRel'), 'ai_handoff', pg_temp.v('srcRel'));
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
  $q$insert into public.notification_slack_queue (organization_id, channel_id, event_key, dedupe_key, source_type) values (%L, %L, 'guest_message.ai_handoff', 'sim:denied', 'ai_handoff')$q$,
  pg_temp.v('orgA'), pg_temp.v('chA'))) = '42501', 'sqlstate';
insert into results (name, ok, seen) select 'authenticated: update 거부', pg_temp.try($q$update public.notification_slack_queue set status = 'queued'$q$) = '42501', 'sqlstate';
insert into results (name, ok, seen) select 'authenticated: delete 거부', pg_temp.try('delete from public.notification_slack_queue') = '42501', 'sqlstate';
insert into results (name, ok, seen) select 'authenticated: claim 거부', pg_temp.try('select * from public.notification_slack_claim(10)') = '42501', 'sqlstate';
insert into results (name, ok, seen) select 'authenticated: finish 거부', pg_temp.try(format('select public.notification_slack_finish(%L, %L)', gen_random_uuid(), 'sent')) = '42501', 'sqlstate';
insert into results (name, ok, seen) select 'authenticated: tick 거부', pg_temp.try('select public.notification_dispatch_tick()') = '42501', 'sqlstate';
reset role;

set local role anon;
insert into results (name, ok, seen) select 'anon: select 거부', pg_temp.try('select count(*) from public.notification_slack_queue') = '42501', 'sqlstate';
insert into results (name, ok, seen) select 'anon: insert 거부', pg_temp.try(format(
  $q$insert into public.notification_slack_queue (organization_id, channel_id, event_key, dedupe_key, source_type) values (%L, %L, 'guest_message.ai_handoff', 'sim:denied', 'ai_handoff')$q$,
  pg_temp.v('orgA'), pg_temp.v('chA'))) = '42501', 'sqlstate';
insert into results (name, ok, seen) select 'anon: claim 거부', pg_temp.try('select * from public.notification_slack_claim(10)') = '42501', 'sqlstate';
reset role;

-- ── 다시 채울 넘김 판정(notification_slack_handoff_refill) ─────────────────────
-- 받는 채널 = 구독 표. A 의 채널은 넘김 사건을 걸어 둠, B 의 채널은 아직 안 걸음.
insert into public.notification_channel_subscriptions (organization_id, channel_id, event_key)
values (pg_temp.v('orgA'), pg_temp.v('chA'), 'guest_message.ai_handoff');
insert into sim values ('hA', gen_random_uuid()), ('hOld', gen_random_uuid()), ('hNew', gen_random_uuid()), ('hClaimed', gen_random_uuid()), ('hB', gen_random_uuid());
insert into public.ai_handoffs (id, organization_id, source_type, source_id, reason_code, status, created_at) values
  (pg_temp.v('hA'), pg_temp.v('orgA'), 'guest_conversation', gen_random_uuid(), 'no_evidence', 'open', now() - interval '5 minutes'),
  (pg_temp.v('hOld'), pg_temp.v('orgA'), 'guest_conversation', gen_random_uuid(), 'no_evidence', 'open', now() - interval '16 minutes'),
  (pg_temp.v('hNew'), pg_temp.v('orgA'), 'guest_conversation', gen_random_uuid(), 'no_evidence', 'open', now() - interval '20 seconds'),
  (pg_temp.v('hClaimed'), pg_temp.v('orgA'), 'guest_conversation', gen_random_uuid(), 'no_evidence', 'claimed', now() - interval '5 minutes'),
  (pg_temp.v('hB'), pg_temp.v('orgB'), 'guest_conversation', gen_random_uuid(), 'no_evidence', 'open', now() - interval '5 minutes');
set local role service_role;
insert into results (name, ok, seen)
select 'refill: 창 안 · open · 사건을 건 채널이 있는 회사 넘김만(A 한 건)',
       count(*) filter (where id in (pg_temp.v('hA'), pg_temp.v('hOld'), pg_temp.v('hNew'), pg_temp.v('hClaimed'), pg_temp.v('hB'))) = 1
       and bool_or(id = pg_temp.v('hA') and organization_id = pg_temp.v('orgA') and channel_id = pg_temp.v('chA')),
       coalesce(string_agg(id::text, ',') filter (where id in (pg_temp.v('hA'), pg_temp.v('hOld'), pg_temp.v('hNew'), pg_temp.v('hClaimed'), pg_temp.v('hB'))), '-')
  from public.notification_slack_handoff_refill(500);
insert into results (name, ok, seen)
select 'tick: 다시 채울 넘김 → idle 아님', public.notification_dispatch_tick() <> 'idle', public.notification_dispatch_tick();
-- 다른 회사(B)에 같은 키 줄이 있어도 A 는 여전히 후보, A 줄이 생기면 빠짐.
insert into public.notification_slack_queue (organization_id, channel_id, event_key, dedupe_key, source_type, source_id)
values (pg_temp.v('orgB'), pg_temp.v('chB'), 'guest_message.ai_handoff', 'ai_handoff:' || pg_temp.v('hA'), 'ai_handoff', pg_temp.v('hA'));
insert into results (name, ok, seen)
select 'refill: 다른 회사 같은 키 줄은 A 를 가리지 않음', exists (select 1 from public.notification_slack_handoff_refill(500) where id = pg_temp.v('hA')), '-';
insert into public.notification_slack_queue (organization_id, channel_id, event_key, dedupe_key, source_type, source_id)
values (pg_temp.v('orgA'), pg_temp.v('chA'), 'guest_message.ai_handoff', 'ai_handoff:' || pg_temp.v('hA'), 'ai_handoff', pg_temp.v('hA'));
insert into results (name, ok, seen)
select 'refill: 자기 회사 줄이 생기면 빠짐', not exists (select 1 from public.notification_slack_handoff_refill(500) where id = pg_temp.v('hA')), '-';
-- 닫혀서 건너뛴 줄은 다시 후보(다시 열린 넘김), 보낸 줄 · 실패 줄은 아님.
update public.notification_slack_queue set status = 'skipped', last_error = 'slack_source_closed'
 where organization_id = pg_temp.v('orgA') and dedupe_key = 'ai_handoff:' || pg_temp.v('hA');
insert into results (name, ok, seen)
select 'refill: 닫혀서 건너뛴 줄 → 다시 후보', exists (select 1 from public.notification_slack_handoff_refill(500) where id = pg_temp.v('hA')), '-';
update public.notification_slack_queue set status = 'failed', last_error = 'slack:channel_not_found'
 where organization_id = pg_temp.v('orgA') and dedupe_key = 'ai_handoff:' || pg_temp.v('hA');
insert into results (name, ok, seen)
select 'refill: 실패로 끝난 줄 → 후보 아님', not exists (select 1 from public.notification_slack_handoff_refill(500) where id = pg_temp.v('hA')), '-';
update public.notification_slack_queue set status = 'sent', last_error = null, sent_at = now()
 where organization_id = pg_temp.v('orgA') and dedupe_key = 'ai_handoff:' || pg_temp.v('hA');
insert into results (name, ok, seen)
select 'refill: 보낸 줄 → 후보 아님', not exists (select 1 from public.notification_slack_handoff_refill(500) where id = pg_temp.v('hA')), '-';
reset role;
-- B: 구독이 없으면 후보 아님 → 조건이 걸린 구독도 아님(넘김에는 조건을 볼 예약이 없다) → 조건 없는 구독이면 후보.
set local role service_role;
insert into results (name, ok, seen)
select 'refill: 사건을 건 채널이 없는 회사 → 빠짐', not exists (select 1 from public.notification_slack_handoff_refill(500) where id = pg_temp.v('hB')), '-';
insert into public.notification_channel_subscriptions (organization_id, channel_id, event_key, conditions)
values (pg_temp.v('orgB'), pg_temp.v('chB'), 'guest_message.ai_handoff', '{"minNights": 2}');
insert into results (name, ok, seen)
select 'refill: 조건이 걸린 구독 → 빠짐', not exists (select 1 from public.notification_slack_handoff_refill(500) where id = pg_temp.v('hB')), '-';
update public.notification_channel_subscriptions set conditions = '{}'
 where organization_id = pg_temp.v('orgB') and channel_id = pg_temp.v('chB');
insert into results (name, ok, seen)
select 'refill: 조건 없는 구독이면 후보', exists (select 1 from public.notification_slack_handoff_refill(500) where id = pg_temp.v('hB')), '-';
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

-- ── 채널 저장 함수(0104) + 같은 바깥 채널 유니크(0101) ───────────────────────────
-- 두 함수는 security invoker · service_role 만 실행. 회사 id 를 인자로 받아 그 회사 안에서만 고친다.
insert into sim values ('bldA', (select id from public.buildings where organization_id = '11111111-1111-4111-8111-111111111111' order by id limit 1));
set local role service_role;
delete from public.notification_channel_subscriptions where channel_id in (pg_temp.v('chA'), pg_temp.v('chB'));
insert into public.notification_channel_subscriptions (organization_id, channel_id, event_key, conditions) values
  (pg_temp.v('orgA'), pg_temp.v('chA'), 'reservation.new', '{"minNights": 2}'),
  (pg_temp.v('orgA'), pg_temp.v('chA'), 'system.health_alert', '{}'),
  (pg_temp.v('orgB'), pg_temp.v('chB'), 'reservation.new', '{}');
insert into results (name, ok, seen)
select 'rpc save: 그 채널 구독 전부를 한 번에(바뀐 줄 2)',
       public.notification_channel_save_options(pg_temp.v('orgA'), pg_temp.v('chA'), array[pg_temp.v('bldA')], array['reservation.new'], 'en') = 2, 'rows';
insert into results (name, ok, seen)
select 'rpc save: 건물은 건물 사건에만 · 언어는 전부 · 조건 그대로',
       (select count(*) from public.notification_channel_subscriptions
         where channel_id = pg_temp.v('chA') and locale = 'en'
           and ((event_key = 'reservation.new' and building_ids = array[pg_temp.v('bldA')] and conditions = '{"minNights": 2}')
             or (event_key = 'system.health_alert' and building_ids = '{}'))) = 2, 'rows';
insert into results (name, ok, seen)
select 'rpc save: 다른 회사 줄은 그대로',
       (select count(*) from public.notification_channel_subscriptions where channel_id = pg_temp.v('chB') and locale is null and building_ids = '{}') = 1, 'rows';
insert into results (name, ok, seen)
select 'rpc save: 다른 회사의 채널 id 거부(P0002)', pg_temp.try(format(
  'select public.notification_channel_save_options(%L, %L, %L::uuid[], %L::text[], null)', pg_temp.v('orgA'), pg_temp.v('chB'), '{}', '{}')) = 'P0002', 'sqlstate';
insert into results (name, ok, seen)
select 'rpc save: 다른 회사의 건물 id 거부(22023)', pg_temp.try(format(
  'select public.notification_channel_save_options(%L, %L, array[%L]::uuid[], %L::text[], null)', pg_temp.v('orgB'), pg_temp.v('chB'), pg_temp.v('bldA'), '{reservation.new}')) = '22023', 'sqlstate';
insert into results (name, ok, seen)
select 'rpc enable: 새 구독은 true',
       public.notification_channel_enable_event(pg_temp.v('orgA'), pg_temp.v('chA'), 'reservation.cancelled', array[pg_temp.v('bldA')], 'ja'), 'bool';
insert into results (name, ok, seen)
select 'rpc enable: 건물 · 언어가 같은 줄에 같이 들어간다',
       exists (select 1 from public.notification_channel_subscriptions
                where channel_id = pg_temp.v('chA') and event_key = 'reservation.cancelled' and building_ids = array[pg_temp.v('bldA')] and locale = 'ja'), 'row';
insert into results (name, ok, seen)
select 'rpc enable: 이미 있으면 false(같은 줄을 고침)',
       not public.notification_channel_enable_event(pg_temp.v('orgA'), pg_temp.v('chA'), 'reservation.cancelled', '{}', null), 'bool';
insert into results (name, ok, seen)
select 'rpc enable: 다른 회사의 같은 사건 줄은 그대로',
       (select count(*) from public.notification_channel_subscriptions
         where organization_id = pg_temp.v('orgB') and channel_id = pg_temp.v('chB') and event_key = 'reservation.new' and locale is null and building_ids = '{}') = 1, 'rows';
insert into results (name, ok, seen)
select 'rpc enable: 다른 회사의 채널 id 거부(P0002)', pg_temp.try(format(
  'select public.notification_channel_enable_event(%L, %L, %L, %L::uuid[], null)', pg_temp.v('orgA'), pg_temp.v('chB'), 'reservation.new', '{}')) = 'P0002', 'sqlstate';
insert into results (name, ok, seen)
select 'rpc enable: 다른 회사의 건물 id 거부(22023)', pg_temp.try(format(
  'select public.notification_channel_enable_event(%L, %L, %L, array[%L]::uuid[], null)', pg_temp.v('orgB'), pg_temp.v('chB'), 'reservation.cancelled', pg_temp.v('bldA'))) = '22023', 'sqlstate';

-- 같은 Slack 채널을 자리 둘이 가리킬 때: 알림 채널은 하나만. 다른 회사는 같은 id 를 쓸 수 있다.
insert into public.organization_slack_targets (organization_id, target, channel_id, channel_name) values
  (pg_temp.v('orgA'), 'automation.ch_csimdup0001', 'CSIMDUP0001', 'sim-front'),
  (pg_temp.v('orgA'), 'automation.ch_csimdup0002', 'CSIMDUP0001', 'sim-front'),
  (pg_temp.v('orgB'), 'automation.ch_csimdup0001', 'CSIMDUP0001', 'sim-front');
insert into results (name, ok, seen)
select 'unique: 첫 채널 올리기 ok', pg_temp.try(format(
  'insert into public.notification_channels (organization_id, provider, provider_ref) values (%L, %L, %L)', pg_temp.v('orgA'), 'slack', 'automation.ch_csimdup0001')) = 'ok', 'sqlstate';
insert into results (name, ok, seen)
select 'unique: 바깥 채널 id · 이름이 자리에서 따라온다',
       exists (select 1 from public.notification_channels where organization_id = pg_temp.v('orgA') and provider_ref = 'automation.ch_csimdup0001'
                and external_id = 'CSIMDUP0001' and display_name = '#sim-front'), 'row';
insert into results (name, ok, seen)
select 'unique: 같은 Slack 채널을 다른 자리로 또 올리기 거부(23505)', pg_temp.try(format(
  'insert into public.notification_channels (organization_id, provider, provider_ref) values (%L, %L, %L)', pg_temp.v('orgA'), 'slack', 'automation.ch_csimdup0002')) = '23505', 'sqlstate';
insert into results (name, ok, seen)
select 'unique: 다른 회사는 같은 Slack 채널 id 가능', pg_temp.try(format(
  'insert into public.notification_channels (organization_id, provider, provider_ref) values (%L, %L, %L)', pg_temp.v('orgB'), 'slack', 'automation.ch_csimdup0001')) = 'ok', 'sqlstate';
update public.organization_slack_targets set channel_id = 'CSIMDUP0002' where organization_id = pg_temp.v('orgA') and target = 'automation.ch_csimdup0002';
insert into public.notification_channels (organization_id, provider, provider_ref) values (pg_temp.v('orgA'), 'slack', 'automation.ch_csimdup0002');
insert into results (name, ok, seen)
select 'unique: 채널 바꾸기로 이미 쓰는 Slack 채널을 고르면 거부(23505)', pg_temp.try(format(
  'update public.organization_slack_targets set channel_id = %L where organization_id = %L and target = %L', 'CSIMDUP0001', pg_temp.v('orgA'), 'automation.ch_csimdup0002')) = '23505', 'sqlstate';
insert into results (name, ok, seen)
select 'unique: 거부된 뒤 자리는 그대로',
       (select channel_id from public.organization_slack_targets where organization_id = pg_temp.v('orgA') and target = 'automation.ch_csimdup0002') = 'CSIMDUP0002', 'channel';
reset role;

set local role authenticated;
insert into results (name, ok, seen) select 'authenticated: rpc save 거부', pg_temp.try(format(
  'select public.notification_channel_save_options(%L, %L, %L::uuid[], %L::text[], null)', pg_temp.v('orgA'), pg_temp.v('chA'), '{}', '{}')) = '42501', 'sqlstate';
insert into results (name, ok, seen) select 'authenticated: rpc enable 거부', pg_temp.try(format(
  'select public.notification_channel_enable_event(%L, %L, %L, %L::uuid[], null)', pg_temp.v('orgA'), pg_temp.v('chA'), 'reservation.new', '{}')) = '42501', 'sqlstate';
insert into results (name, ok, seen) select 'authenticated: 자리 쓰기 거부', pg_temp.try(format(
  'update public.organization_slack_targets set channel_id = %L where organization_id = %L', 'CSIMDUP0009', pg_temp.v('orgA'))) = '42501', 'sqlstate';
reset role;

set local role anon;
insert into results (name, ok, seen) select 'anon: rpc save 거부', pg_temp.try(format(
  'select public.notification_channel_save_options(%L, %L, %L::uuid[], %L::text[], null)', pg_temp.v('orgA'), pg_temp.v('chA'), '{}', '{}')) = '42501', 'sqlstate';
insert into results (name, ok, seen) select 'anon: rpc enable 거부', pg_temp.try(format(
  'select public.notification_channel_enable_event(%L, %L, %L, %L::uuid[], null)', pg_temp.v('orgA'), pg_temp.v('chA'), 'reservation.new', '{}')) = '42501', 'sqlstate';
reset role;

select name, case when ok then 'PASS' else 'FAIL' end, seen from results order by n;
select 'summary', count(*) filter (where ok), count(*) filter (where not ok or ok is null) from results;
rollback;
