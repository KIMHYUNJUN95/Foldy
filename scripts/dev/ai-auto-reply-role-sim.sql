-- 묶음 G-1 「AI 자동 응답」 시험 — **로컬 DB 전용**(쓰고 마지막에 rollback). 운영에서 돌리지 않는다.
-- 먼저: supabase/migrations/202702080101_ai_auto_reply.sql 이 적용돼 있어야 한다.
-- 돌리기: docker exec -i supabase_db_local-sb psql -U postgres -At < scripts/dev/ai-auto-reply-role-sim.sql
-- 줄마다 「이름 | PASS/FAIL | 본 값」. 마지막 줄 = 합계(FAIL 0 이어야 함). docs/product/51d.
-- 한 문장 안의 하위 질의는 그 문장이 시작할 때의 자료를 본다 — 함수가 쓴 결과는 **다음 문장**에서 확인한다.
-- 새 회사 둘(orgC = 빈 회사에서 시작, orgD = 다른 회사)과 사람들을 rollback 안에서 만든다. 있는 회사 자료는 건드리지 않는다.
\set ON_ERROR_STOP on
begin;

create temp table sim (k text primary key, v uuid);
insert into sim values
  ('orgC', '99999999-0000-4000-8000-0000000000a0'), ('orgD', '99999999-0000-4000-8000-0000000000b0'),
  ('adminC', '99999999-0000-4000-8000-0000000000a1'), ('managerC', '99999999-0000-4000-8000-0000000000a2'),
  ('staffC', '99999999-0000-4000-8000-0000000000a3'), ('adminD', '99999999-0000-4000-8000-0000000000b1'),
  ('b1', '99999999-0000-4000-8000-0000000000c1'), ('b2', '99999999-0000-4000-8000-0000000000c2'),
  ('bOld', '99999999-0000-4000-8000-0000000000c3'), ('bD', '99999999-0000-4000-8000-0000000000d1'),
  ('convC', '99999999-0000-4000-8000-0000000000e1'), ('convD', '99999999-0000-4000-8000-0000000000e2');
create temp table results (n serial, name text, ok boolean, seen text);
grant select on sim to authenticated, service_role, anon;
grant select, insert on results to authenticated, service_role, anon;
grant usage on sequence results_n_seq to authenticated, service_role, anon;

create function pg_temp.v(p text) returns uuid language sql as $$ select v from sim where k = p $$;
create function pg_temp.sim_as(p_user uuid, p_org uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_user::text, true),
         set_config('request.headers', json_build_object('x-foldy-org', p_org)::text, true);
$$;
-- 실행해 본 결과 코드. 'ok' = 됨.
create function pg_temp.try(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate;
end
$$;
-- 값을 하나 돌려주는 문장 — 실패하면 오류 코드.
create function pg_temp.val(p_sql text) returns text language plpgsql as $$
declare v text;
begin
  execute p_sql into v;
  return v;
exception when others then
  return sqlstate;
end
$$;
create function pg_temp.expect(p_name text, p_seen text, p_want text) returns void language sql as $$
  insert into results (name, ok, seen) values (p_name, p_seen is not distinct from p_want, p_seen);
$$;

insert into public.organizations (id, name, timezone, currency_code, country_code, default_locale) values
  (pg_temp.v('orgC'), 'sim auto C', 'Pacific/Auckland', 'NZD', 'NZ', 'en'),
  (pg_temp.v('orgD'), 'sim auto D', 'America/Los_Angeles', 'USD', 'US', 'en');
insert into auth.users (id, instance_id, aud, role, email)
select v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sim-auto-' || k || '@example.invalid'
  from sim where k in ('adminC', 'managerC', 'staffC', 'adminD');
insert into public.profiles (id, name, phone_number)
select v, k, '+0-000-auto-' || k from sim where k in ('adminC', 'managerC', 'staffC', 'adminD') on conflict (id) do nothing;
insert into public.memberships (organization_id, user_id, role, status, tier) values
  (pg_temp.v('orgC'), pg_temp.v('adminC'), 'owner', 'active', 'admin'),
  (pg_temp.v('orgC'), pg_temp.v('managerC'), 'cs_staff', 'active', 'manager'),
  (pg_temp.v('orgC'), pg_temp.v('staffC'), 'staff', 'active', 'staff'),
  (pg_temp.v('orgD'), pg_temp.v('adminD'), 'owner', 'active', 'admin');

-- ── 스키마 · 권한 ────────────────────────────────────────────────────────────────
select pg_temp.expect('RLS 켜짐 2표', (select count(*)::text from pg_class where relnamespace = 'public'::regnamespace and relrowsecurity
  and relname in ('ai_auto_building_settings', 'ai_auto_samples')), '2');
select pg_temp.expect('표: anon · authenticated 쓰기 · truncate 없음', (
  select coalesce(string_agg(r || '.' || t || '.' || p, ' '), '') from unnest(array['anon', 'authenticated']) r,
    unnest(array['ai_auto_building_settings', 'ai_auto_samples']) t, unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
   where has_table_privilege(r, 'public.' || t, p)), '');
select pg_temp.expect('표: 읽기 권한 = 건물 설정만 authenticated', (
  select string_agg(r || '.' || t, ' ' order by r, t) from unnest(array['anon', 'authenticated']) r, unnest(array['ai_auto_building_settings', 'ai_auto_samples']) t
   where has_table_privilege(r, 'public.' || t, 'SELECT')), 'authenticated.ai_auto_building_settings');
select pg_temp.expect('표: service_role 은 truncate 없음', (
  select count(*)::text from unnest(array['ai_auto_building_settings', 'ai_auto_samples']) t where has_table_privilege('service_role', 'public.' || t, 'TRUNCATE')), '0');
select pg_temp.expect('정책: 비교 결과 표는 정책 없음(서비스만)', (select count(*)::text from pg_policies where schemaname = 'public' and tablename = 'ai_auto_samples'), '0');
select pg_temp.expect('정책: 건물 설정 = 읽기 1 + 회사 고르기 제한 1', (
  select string_agg(cmd || '/' || permissive, ' ' order by permissive) from pg_policies where schemaname = 'public' and tablename = 'ai_auto_building_settings'), 'SELECT/PERMISSIVE ALL/RESTRICTIVE');
select pg_temp.expect('함수 5개: anon · authenticated · public 실행 권한 없음', (
  select count(*)::text from pg_proc p, unnest(array['anon', 'authenticated', 'public']) r
   where p.pronamespace = 'public'::regnamespace and p.proname in ('ai_auto_quality', 'ai_auto_topic_answers', 'ai_auto_start', 'ai_auto_set_topic_mode', 'ai_auto_set_staff_only')
     and (case when r = 'public' then exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE')
               else has_function_privilege(r, p.oid, 'execute') end)), '0');
select pg_temp.expect('함수 5개: service_role 은 실행', (
  select count(*)::text from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('ai_auto_quality', 'ai_auto_topic_answers', 'ai_auto_start', 'ai_auto_set_topic_mode', 'ai_auto_set_staff_only') and has_function_privilege('service_role', p.oid, 'execute')), '5');
select pg_temp.expect('함수 7개: search_path 고정', (
  select count(*)::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'ai\_auto\_%' and p.proname not like 'ai\_auto\_reply\_%' and p.proconfig @> array['search_path=""']), '7');
select pg_temp.expect('쓰기 함수 3개: 두 사람이 동시에 눌러도 차례로(회사 잠금)', (
  select count(*)::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('ai_auto_start', 'ai_auto_set_topic_mode', 'ai_auto_set_staff_only')
     and p.prosrc ~ 'pg_advisory_xact_lock\(' and p.prosecdef), '3');
select pg_temp.expect('정책 방식에 confirm 있음', (select (pg_get_constraintdef(oid) ~ '''confirm''')::text from pg_constraint where conname = 'ai_auto_policies_mode_check'), 'true');
select pg_temp.expect('연속 자동 발송 기본 2 · 3인 줄 없음', (
  select (select column_default from information_schema.columns where table_schema = 'public' and table_name = 'ai_org_settings' and column_name = 'max_consecutive_auto')
      || '/' || (select count(*) from public.ai_org_settings where max_consecutive_auto = 3)), '2/0');

-- ── service_role: 빈 회사 첫날 ─────────────────────────────────────────────────────
set local role service_role;
select pg_temp.expect('빈 회사: 품질 0줄 · 답변 0줄', (
  select (select count(*) from public.ai_auto_quality(pg_temp.v('orgC'), now() - interval '90 days')) || '/' || (select count(*) from public.ai_auto_topic_answers(pg_temp.v('orgC'), now()))), '0/0');
select pg_temp.expect('빈 회사(설정 줄 없음): 시작 = ai_off', public.ai_auto_start(pg_temp.v('orgC'), pg_temp.v('adminC'), '{}'::jsonb, 15, now()), 'ai_off');
select pg_temp.expect('빈 회사: 올리기 = ai_off', public.ai_auto_set_topic_mode(pg_temp.v('orgC'), 'wifi', 'confirm', pg_temp.v('adminC'), now(), 90), 'ai_off');
select pg_temp.expect('빈 회사: 초안만 · 끄기는 된다', public.ai_auto_set_topic_mode(pg_temp.v('orgC'), 'wifi', 'draft', pg_temp.v('adminC'), now(), 90)
  || '/' || public.ai_auto_set_topic_mode(pg_temp.v('orgC'), 'wifi', 'off', pg_temp.v('adminC'), now(), 90), 'ok/ok');
select pg_temp.expect('빈 회사: 정책 줄은 주제마다 하나(다시 눌러도)', (select count(*) || '/' || max(mode) from public.ai_auto_policies where organization_id = pg_temp.v('orgC')), '1/off');

-- 건물 · 설정 · 동의
insert into public.buildings (id, organization_id, building_key, canonical_name, status) values
  (pg_temp.v('b1'), pg_temp.v('orgC'), 'sim_auto_1', 'sim one', 'active'), (pg_temp.v('b2'), pg_temp.v('orgC'), 'sim_auto_2', 'sim two', 'active'),
  (pg_temp.v('bOld'), pg_temp.v('orgC'), 'sim_auto_3', 'sim old', 'archived'), (pg_temp.v('bD'), pg_temp.v('orgD'), 'sim_auto_d', 'sim other', 'active');
insert into public.ai_org_settings (organization_id, enabled) values (pg_temp.v('orgC'), true), (pg_temp.v('orgD'), true);
select pg_temp.expect('새 설정 줄 기본값', (
  select auto_wait_minutes || '/' || array_to_string(auto_channels, ',') || '/' || array_to_string(auto_stages, ',') || '/' || cardinality(auto_handoff_words) || '/' || auto_min_samples || '/' || auto_min_match_pct || '/' || auto_max_reask_pct
      || '/' || max_consecutive_auto || '/' || (auto_started_at is null) || '/' || (auto_paused_at is null)
    from public.ai_org_settings where organization_id = pg_temp.v('orgC')), '15/airbnb,booking/before_checkin,staying/0/30/85/10/2/true/true');
select pg_temp.expect('켜짐 + 동의 없음: 시작 = ai_off', public.ai_auto_start(pg_temp.v('orgC'), pg_temp.v('adminC'), '{}'::jsonb, 15, now()), 'ai_off');
insert into public.ai_consents (organization_id, kind, text_version, signed_by) values
  (pg_temp.v('orgC'), 'overseas_processing', 'sim', pg_temp.v('adminC')), (pg_temp.v('orgD'), 'overseas_processing', 'sim', pg_temp.v('adminD')),
  -- 자동 발송 동의(202702110101) — 동의 자체의 시험은 ai-auto-send-consent-role-sim.sql.
  (pg_temp.v('orgC'), 'auto_send_terms', 'sim', pg_temp.v('adminC'));

-- ── 시작 전 ───────────────────────────────────────────────────────────────────
select pg_temp.expect('시작 전: 직원 확인 후 발송 · 자동 발송 = not_started', public.ai_auto_set_topic_mode(pg_temp.v('orgC'), 'wifi', 'confirm', pg_temp.v('adminC'), now(), 90)
  || '/' || public.ai_auto_set_topic_mode(pg_temp.v('orgC'), 'wifi', 'auto', pg_temp.v('adminC'), now(), 90), 'not_started/not_started');
select pg_temp.expect('시작: 잘못된 시간표 · 기다림 = 22023', pg_temp.try(format($q$select public.ai_auto_start(%L, %L, '{"mode":"weekly"}'::jsonb, 15, now())$q$, pg_temp.v('orgC'), pg_temp.v('adminC')))
  || '/' || pg_temp.try(format($q$select public.ai_auto_start(%L, %L, '{}'::jsonb, 241, now())$q$, pg_temp.v('orgC'), pg_temp.v('adminC'))), '22023/22023');
update public.ai_org_settings set paused_at = now() where organization_id = pg_temp.v('orgC');
select pg_temp.expect('회사 AI 전체 멈춤: 시작 = ai_off', public.ai_auto_start(pg_temp.v('orgC'), pg_temp.v('adminC'), '{}'::jsonb, 15, now()), 'ai_off');
update public.ai_org_settings set paused_at = null where organization_id = pg_temp.v('orgC');

-- ── 시작하기 ──────────────────────────────────────────────────────────────────
select pg_temp.expect('시작 = ok', public.ai_auto_start(pg_temp.v('orgC'), pg_temp.v('adminC'),
  '{"mode":"weekly","days":{"mon":{"kind":"range","from":"20:00","to":"08:00"},"tue":{"kind":"all"},"wed":{"kind":"off"},"thu":{"kind":"off"},"fri":{"kind":"off"},"sat":{"kind":"off"},"sun":{"kind":"off"}}}'::jsonb, 0, now()), 'ok');
select pg_temp.expect('시작: 고른 값 · 누가 기록', (
  select (auto_started_at is not null) || '/' || (auto_started_by = pg_temp.v('adminC')) || '/' || auto_wait_minutes || '/' || (schedule ->> 'mode')
    from public.ai_org_settings where organization_id = pg_temp.v('orgC')), 'true/true/0/weekly');
select pg_temp.expect('시작: 활성 건물만 켜짐(보관 · 다른 회사 건물 제외)', (
  select string_agg(b.canonical_name || '=' || s.enabled, ' ' order by b.canonical_name) from public.ai_auto_building_settings s join public.buildings b on b.id = s.building_id
   where s.organization_id in (pg_temp.v('orgC'), pg_temp.v('orgD'))), 'sim one=true sim two=true');
update public.ai_auto_building_settings set enabled = false, excluded_topics = '{wifi}' where organization_id = pg_temp.v('orgC') and building_id = pg_temp.v('b1');
select pg_temp.expect('다시 시작 = already', public.ai_auto_start(pg_temp.v('orgC'), pg_temp.v('managerC'), '{}'::jsonb, 15, now()), 'already');
select pg_temp.expect('다시 시작: 조건 · 건물 설정을 덮지 않는다', (select auto_wait_minutes || '/' || (schedule ->> 'mode') || '/' || (auto_started_by = pg_temp.v('adminC')) from public.ai_org_settings where organization_id = pg_temp.v('orgC'))
  || '/' || (select enabled || '/' || array_to_string(excluded_topics, ',') from public.ai_auto_building_settings where building_id = pg_temp.v('b1')), '0/weekly/true/false/wifi');
select pg_temp.expect('다른 회사는 여전히 시작 전', (select (auto_started_at is null)::text from public.ai_org_settings where organization_id = pg_temp.v('orgD')), 'true');

-- ── 주제 방식: 서버가 기준을 다시 본다 ───────────────────────────────────────────────
insert into public.guest_conversations (id, organization_id, provider, provider_booking_id) values
  (pg_temp.v('convC'), pg_temp.v('orgC'), 'beds24', 'sim-auto-c'), (pg_temp.v('convD'), pg_temp.v('orgD'), 'beds24', 'sim-auto-d');
-- 비교 결과 n 줄(같음 p_same 줄 · 다시 물음 p_reask 줄)을 고객 글과 함께 만든다.
create function pg_temp.samples(p_org uuid, p_conv uuid, p_topic text, p_n int, p_same int, p_reask int, p_at timestamptz default now() - interval '1 day') returns void language sql as $$
  with m as (
    insert into public.guest_messages (organization_id, conversation_id, provider, direction, sent_at)
    select p_org, p_conv, 'beds24', 'guest', p_at from generate_series(1, p_n) returning id
  ), numbered as (select id, row_number() over () as i from m)
  insert into public.ai_auto_samples (organization_id, conversation_id, guest_message_id, topic_key, verdict, reasked, compared_at)
  select p_org, p_conv, id, p_topic, case when i <= p_same then 'same' else 'different' end, i <= p_reask, p_at from numbered;
$$;
create function pg_temp.auto(p_topic text) returns text language sql as $$
  select public.ai_auto_set_topic_mode(pg_temp.v('orgC'), p_topic, 'auto', pg_temp.v('adminC'), now(), 90);
$$;
create function pg_temp.reset_samples() returns void language sql as $$
  -- 「끈 지 10분 안 되돌리기」 길로 켜지지 않게 방금 켠 기록도 지운다(그 길은 run 시험이 본다).
  update public.ai_auto_policies set mode = 'draft', auto_off_at = null where organization_id = pg_temp.v('orgC') and mode = 'auto';
  delete from public.ai_auto_samples where organization_id = pg_temp.v('orgC');
$$;

select pg_temp.expect('직원 확인 후 발송: 품질 기준 없이 켜짐', public.ai_auto_set_topic_mode(pg_temp.v('orgC'), 'wifi', 'confirm', pg_temp.v('adminC'), now(), 90), 'ok');
select pg_temp.expect('직원 확인 후 발송: 회사 줄에 방식 · 누가 기록', (select mode || '/' || (enabled_by = pg_temp.v('adminC')) from public.ai_auto_policies where organization_id = pg_temp.v('orgC') and topic_key = 'wifi' and building_id is null and channel is null), 'confirm/true');
select pg_temp.samples(pg_temp.v('orgC'), pg_temp.v('convC'), 'wifi', 100, 100, 0);
select pg_temp.expect('자동 발송: 승인된 답변 없음 = not_ready', pg_temp.auto('wifi'), 'not_ready');
insert into public.knowledge_items (organization_id, scope, topic_key, source, status, audience) values (pg_temp.v('orgC'), 'org', 'wifi', 'manual', 'draft', 'booked'), (pg_temp.v('orgC'), 'org', 'wifi', 'manual', 'approved', 'staff_only');
select pg_temp.expect('자동 발송: 초안 · 직원용 답변만 = not_ready', pg_temp.auto('wifi'), 'not_ready');
insert into public.knowledge_items (organization_id, scope, topic_key, source, status, audience, valid_until)
values (pg_temp.v('orgC'), 'org', 'wifi', 'manual', 'approved', 'booked', (now() at time zone 'Pacific/Auckland')::date - 1);
select pg_temp.expect('자동 발송: 기간이 끝난 답변만 = not_ready(회사 시간대 오늘 기준)', pg_temp.auto('wifi'), 'not_ready');
insert into public.knowledge_items (organization_id, scope, topic_key, source, status, audience, valid_until, building_id)
values (pg_temp.v('orgC'), 'building', 'wifi', 'manual', 'approved', 'booked', (now() at time zone 'Pacific/Auckland')::date, pg_temp.v('b1'));
select pg_temp.expect('자동 발송: 오늘까지인 답변 + 100번 모두 같음 = ok', pg_temp.auto('wifi'), 'ok');
select pg_temp.expect('답변 있는 곳: 건물 범위만이면 건물 목록', (
  select org_wide || '/' || (building_ids = array[pg_temp.v('b1')]) from public.ai_auto_topic_answers(pg_temp.v('orgC'), now()) where topic_key = 'wifi'), 'false/true');
select pg_temp.expect('품질 숫자', (select samples || '/' || same_count || '/' || reask_count from public.ai_auto_quality(pg_temp.v('orgC'), now() - interval '90 days') where topic_key = 'wifi'), '100/100/0');

select pg_temp.reset_samples();
select pg_temp.samples(pg_temp.v('orgC'), pg_temp.v('convC'), 'wifi', 29, 29, 0);
select pg_temp.expect('자동 발송: 비교 29번 = not_ready', pg_temp.auto('wifi'), 'not_ready');
select pg_temp.samples(pg_temp.v('orgC'), pg_temp.v('convC'), 'wifi', 1, 0, 0);
select pg_temp.expect('자동 발송: 30번 · 같음 96% = ok', pg_temp.auto('wifi'), 'ok');
select pg_temp.reset_samples();
select pg_temp.samples(pg_temp.v('orgC'), pg_temp.v('convC'), 'wifi', 200, 169, 0);
select pg_temp.expect('자동 발송: 같음 84.5% = not_ready(반올림하지 않는다)', pg_temp.auto('wifi'), 'not_ready');
select pg_temp.reset_samples();
select pg_temp.samples(pg_temp.v('orgC'), pg_temp.v('convC'), 'wifi', 200, 170, 20);
select pg_temp.expect('자동 발송: 같음 85% · 다시 물음 10% = ok(경계 포함)', pg_temp.auto('wifi'), 'ok');
select pg_temp.reset_samples();
select pg_temp.samples(pg_temp.v('orgC'), pg_temp.v('convC'), 'wifi', 200, 200, 21);
select pg_temp.expect('자동 발송: 다시 물음 10.5% = not_ready', pg_temp.auto('wifi'), 'not_ready');
select pg_temp.reset_samples();
select pg_temp.samples(pg_temp.v('orgC'), pg_temp.v('convC'), 'wifi', 100, 100, 0, now() - interval '91 days');
select pg_temp.samples(pg_temp.v('orgD'), pg_temp.v('convD'), 'wifi', 100, 100, 0);
select pg_temp.expect('자동 발송: 91일 전 비교 · 다른 회사 비교는 세지 않는다', pg_temp.auto('wifi'), 'not_ready');
select pg_temp.expect('품질 숫자: 91일 전 · 다른 회사 것은 0줄', (select count(*)::text from public.ai_auto_quality(pg_temp.v('orgC'), now() - interval '90 days')), '0');
select pg_temp.reset_samples();
select pg_temp.samples(pg_temp.v('orgC'), pg_temp.v('convC'), 'wifi', 40, 40, 0);
update public.ai_org_settings set auto_min_samples = 50 where organization_id = pg_temp.v('orgC');
select pg_temp.expect('자동 발송: 회사가 올린 기준(50번)을 쓴다', pg_temp.auto('wifi'), 'not_ready');
update public.ai_org_settings set auto_min_samples = 30 where organization_id = pg_temp.v('orgC');
select pg_temp.expect('자동 발송: 기준을 되돌리면 ok', pg_temp.auto('wifi'), 'ok');
select pg_temp.expect('방식 저장: 잘못된 방식 · 주제 꼴 · 기간 = 22023', pg_temp.try(format($q$select public.ai_auto_set_topic_mode(%L, 'wifi', 'always', %L, now(), 90)$q$, pg_temp.v('orgC'), pg_temp.v('adminC')))
  || '/' || pg_temp.try(format($q$select public.ai_auto_set_topic_mode(%L, 'WIFI!', 'off', %L, now(), 90)$q$, pg_temp.v('orgC'), pg_temp.v('adminC')))
  || '/' || pg_temp.try(format($q$select public.ai_auto_set_topic_mode(%L, 'wifi', 'auto', %L, now(), 0)$q$, pg_temp.v('orgC'), pg_temp.v('adminC'))), '22023/22023/22023');

-- ── 항상 직원 ─────────────────────────────────────────────────────────────────
insert into public.ai_auto_policies (organization_id, topic_key, building_id, channel, mode) values (pg_temp.v('orgC'), 'wifi', pg_temp.v('b2'), null, 'auto'), (pg_temp.v('orgC'), 'wifi', null, 'airbnb', 'confirm'), (pg_temp.v('orgC'), 'parking', null, null, 'confirm');
select pg_temp.expect('항상 직원으로 = ok', public.ai_auto_set_staff_only(pg_temp.v('orgC'), 'wifi', true, '{"ko":"와이파이","ja":"Wi-Fi","en":"Wi-Fi"}'::jsonb, pg_temp.v('adminC')), 'ok');
select pg_temp.expect('항상 직원으로: 그 주제의 켜 둔 방식이 모두(건물 · 채널 줄도) 초안만으로, 다른 주제는 그대로', (
  select string_agg(topic_key || '=' || mode, ' ' order by topic_key, mode) from (select distinct topic_key, mode from public.ai_auto_policies where organization_id = pg_temp.v('orgC')) x), 'parking=confirm wifi=draft');
select pg_temp.expect('항상 직원: 기본 주제는 그 키의 줄로 표시', (select never_auto || '/' || (name ->> 'en') || '/' || (created_by = pg_temp.v('adminC')) from public.knowledge_topics_custom where organization_id = pg_temp.v('orgC') and key = 'wifi'), 'true/Wi-Fi/true');
select pg_temp.expect('항상 직원 주제: 직원 확인 후 발송 · 자동 발송 = not_ready, 끄기는 ok', public.ai_auto_set_topic_mode(pg_temp.v('orgC'), 'wifi', 'confirm', pg_temp.v('adminC'), now(), 90) || '/' || pg_temp.auto('wifi')
  || '/' || public.ai_auto_set_topic_mode(pg_temp.v('orgC'), 'wifi', 'off', pg_temp.v('adminC'), now(), 90), 'not_ready/not_ready/ok');
update public.knowledge_topics_custom set name = '{"en":"Internet"}'::jsonb where organization_id = pg_temp.v('orgC') and key = 'wifi';
select pg_temp.expect('풀기 = ok', public.ai_auto_set_staff_only(pg_temp.v('orgC'), 'wifi', false, '{"en":"x"}'::jsonb, pg_temp.v('adminC')), 'ok');
select pg_temp.expect('풀기: 표시만 내려간다', (select never_auto::text from public.knowledge_topics_custom where organization_id = pg_temp.v('orgC') and key = 'wifi'), 'false');
select pg_temp.expect('다시 항상 직원으로 = ok', public.ai_auto_set_staff_only(pg_temp.v('orgC'), 'wifi', true, '{"en":"x"}'::jsonb, pg_temp.v('adminC')), 'ok');
select pg_temp.expect('다시 켜기: 이름은 건드리지 않고 줄은 하나', (select count(*) || '/' || max(name ->> 'en') || '/' || bool_and(never_auto) from public.knowledge_topics_custom where organization_id = pg_temp.v('orgC') and key = 'wifi'), '1/Internet/true');
select public.ai_auto_set_staff_only(pg_temp.v('orgC'), 'wifi', false, '{"en":"x"}'::jsonb, pg_temp.v('adminC'));
select pg_temp.expect('풀어도 방식은 저절로 올라가지 않는다', (select mode from public.ai_auto_policies where organization_id = pg_temp.v('orgC') and topic_key = 'wifi' and building_id is null and channel is null), 'off');
select pg_temp.expect('다른 회사의 같은 주제는 그대로', (select count(*)::text from public.knowledge_topics_custom where organization_id = pg_temp.v('orgD')), '0');
select pg_temp.expect('항상 직원: 이름 없이 새 줄 = 22023', pg_temp.try(format($q$select public.ai_auto_set_staff_only(%L, 'trash', true, null, %L)$q$, pg_temp.v('orgC'), pg_temp.v('adminC'))), '22023');

-- ── 꺼진 회사: 안전한 쪽만 ─────────────────────────────────────────────────────────
update public.ai_consents set revoked_at = now(), revoked_by = pg_temp.v('adminC') where organization_id = pg_temp.v('orgC');
select pg_temp.expect('동의를 거둔 회사: 자동 발송 = ai_off, 초안만 = ok', pg_temp.auto('wifi') || '/' || public.ai_auto_set_topic_mode(pg_temp.v('orgC'), 'wifi', 'draft', pg_temp.v('adminC'), now(), 90), 'ai_off/ok');
update public.ai_consents set revoked_at = null, revoked_by = null where organization_id = pg_temp.v('orgC');
update public.ai_org_settings set enabled = false where organization_id = pg_temp.v('orgC');
select pg_temp.expect('AI 를 끈 회사: 자동 발송 = ai_off', pg_temp.auto('wifi'), 'ai_off');
update public.ai_org_settings set enabled = true where organization_id = pg_temp.v('orgC');

-- ── 제약 ──────────────────────────────────────────────────────────────────────
select pg_temp.expect('건물 설정: 다른 회사 건물 = 23503', pg_temp.try(format('insert into public.ai_auto_building_settings (organization_id, building_id) values (%L, %L)', pg_temp.v('orgC'), pg_temp.v('bD'))), '23503');
select pg_temp.expect('건물 설정: 새 줄 기본은 꺼짐', pg_temp.val(format('insert into public.ai_auto_building_settings (organization_id, building_id) values (%L, %L) returning enabled::text', pg_temp.v('orgC'), pg_temp.v('bOld'))), 'false');
select pg_temp.expect('건물 설정: 잘못된 시간표 · 기다림 · 채널 · 단계 = 23514', (
  select string_agg(pg_temp.try(format('update public.ai_auto_building_settings set %s where building_id = %L', x, pg_temp.v('b1'))), '/' order by n)
    from unnest(array[$q$schedule = '{"mode":"weekly"}'$q$, 'wait_minutes = 241', $q$channels = '{line}'$q$, $q$stages = '{checkout}'$q$]) with ordinality as t(x, n)), '23514/23514/23514/23514');
select pg_temp.expect('건물 설정: 빈 목록 · 0분 · 항상은 된다', pg_temp.try(format($q$update public.ai_auto_building_settings set schedule = '{"mode":"always"}', wait_minutes = 0, channels = '{}', stages = '{}' where building_id = %L$q$, pg_temp.v('b1'))), 'ok');
select pg_temp.expect('회사 설정: 잘못된 시간표 · 단어 · 기준(제품보다 느슨) = 23514', (
  select string_agg(pg_temp.try(format('update public.ai_org_settings set %s where organization_id = %L', x, pg_temp.v('orgC'))), '/' order by n)
    from unnest(array[$q$schedule = '[]'$q$, $q$auto_handoff_words = '{" refund"}'$q$, 'auto_handoff_words = array[repeat(''a'', 41)]', 'auto_min_samples = 29', 'auto_min_match_pct = 84', 'auto_max_reask_pct = 11', 'auto_wait_minutes = -1', $q$auto_channels = '{line}'$q$]) with ordinality as t(x, n)),
  '23514/23514/23514/23514/23514/23514/23514/23514');
select pg_temp.expect('비교 결과: 고객 글 하나에 한 줄 = 23505', pg_temp.try(format('insert into public.ai_auto_samples (organization_id, conversation_id, guest_message_id, topic_key, verdict) select organization_id, conversation_id, guest_message_id, topic_key, verdict from public.ai_auto_samples where organization_id = %L limit 1', pg_temp.v('orgC'))), '23505');
insert into public.guest_messages (id, organization_id, conversation_id, provider, direction, sent_at) values ('99999999-0000-4000-8000-0000000000e9', pg_temp.v('orgC'), pg_temp.v('convC'), 'beds24', 'guest', now());
select pg_temp.expect('비교 결과: 다른 회사의 대화 · 고객 글 = 23503', pg_temp.try(format($q$insert into public.ai_auto_samples (organization_id, conversation_id, guest_message_id, topic_key, verdict) values (%L, %L, '99999999-0000-4000-8000-0000000000e9', 'wifi', 'same')$q$, pg_temp.v('orgD'), pg_temp.v('convD')))
  || '/' || pg_temp.try(format($q$insert into public.ai_auto_samples (organization_id, conversation_id, guest_message_id, topic_key, verdict) values (%L, %L, '99999999-0000-4000-8000-0000000000e9', 'wifi', 'same')$q$, pg_temp.v('orgC'), pg_temp.v('convD'))), '23503/23503');
select pg_temp.expect('비교 결과: 모르는 판정 = 23514', pg_temp.try(format($q$update public.ai_auto_samples set verdict = 'maybe' where organization_id = %L$q$, pg_temp.v('orgC'))), '23514');
select pg_temp.expect('service_role: truncate 는 못 한다', pg_temp.try('truncate public.ai_auto_samples'), '42501');
reset role;

-- ── 실제 역할로 읽기 · 쓰기 ─────────────────────────────────────────────────────────
create function pg_temp.as_role(p_user text, p_org text, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.sim_as(pg_temp.v(p_user), pg_temp.v(p_org));
  set local role authenticated;
  v := pg_temp.val(p_sql);
  reset role;
  return v;
end $$;
select pg_temp.expect('읽기 — 어드민 · 매니저: 우리 회사 건물 설정 3줄', pg_temp.as_role('adminC', 'orgC', 'select count(*) from public.ai_auto_building_settings') || '/' || pg_temp.as_role('managerC', 'orgC', 'select count(*) from public.ai_auto_building_settings'), '3/3');
select pg_temp.expect('읽기 — 스태프(보기 권한 없음): 0줄', pg_temp.as_role('staffC', 'orgC', 'select count(*) from public.ai_auto_building_settings'), '0');
select pg_temp.expect('읽기 — 다른 회사 어드민: 0줄(회사 헤더를 바꿔도)', pg_temp.as_role('adminD', 'orgD', 'select count(*) from public.ai_auto_building_settings') || '/' || pg_temp.as_role('adminD', 'orgC', 'select count(*) from public.ai_auto_building_settings'), '0/0');
select pg_temp.expect('읽기 — 우리 어드민이 다른 회사를 고르면 0줄', pg_temp.as_role('adminC', 'orgD', 'select count(*) from public.ai_auto_building_settings'), '0');
select pg_temp.expect('비교 결과 — 어드민도 읽지 못한다 = 42501', pg_temp.as_role('adminC', 'orgC', 'select count(*) from public.ai_auto_samples'), '42501');
select pg_temp.expect('쓰기 — 어드민: 넣기 · 고치기 · 지우기 모두 42501', (
  select string_agg(pg_temp.as_role('adminC', 'orgC', x), '/' order by n) from unnest(array[
    format('insert into public.ai_auto_building_settings (organization_id, building_id, enabled) values (%L, %L, true) returning 1', pg_temp.v('orgC'), pg_temp.v('b2')),
    'update public.ai_auto_building_settings set enabled = true returning 1', 'delete from public.ai_auto_building_settings returning 1',
    format($q$insert into public.ai_auto_samples (organization_id, conversation_id, guest_message_id, topic_key, verdict) values (%L, %L, gen_random_uuid(), 'wifi', 'same') returning 1$q$, pg_temp.v('orgC'), pg_temp.v('convC')),
    'update public.ai_org_settings set auto_paused_at = null returning 1', $q$update public.ai_auto_policies set mode = 'auto' returning 1$q$
  ]) with ordinality as t(x, n)), '42501/42501/42501/42501/42501/42501');
select pg_temp.expect('함수 — 어드민이 직접 부르면 모두 42501', (
  select string_agg(pg_temp.as_role('adminC', 'orgC', x), '/' order by n) from unnest(array[
    format($q$select public.ai_auto_start(%L, %L, '{}'::jsonb, 0, now())$q$, pg_temp.v('orgD'), pg_temp.v('adminC')),
    format($q$select public.ai_auto_set_topic_mode(%L, 'wifi', 'auto', %L, now(), 90)$q$, pg_temp.v('orgC'), pg_temp.v('adminC')),
    format($q$select public.ai_auto_set_staff_only(%L, 'wifi', false, null, %L)$q$, pg_temp.v('orgC'), pg_temp.v('adminC')),
    format('select count(*) from public.ai_auto_quality(%L, now() - interval ''90 days'')', pg_temp.v('orgD')),
    format('select count(*) from public.ai_auto_topic_answers(%L, now())', pg_temp.v('orgD'))
  ]) with ordinality as t(x, n)), '42501/42501/42501/42501/42501');
create function pg_temp.as_anon(p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true), set_config('request.jwt.claim.sub', '', true), set_config('request.headers', '{}', true);
  set local role anon;
  v := pg_temp.val(p_sql);
  reset role;
  return v;
end $$;
select pg_temp.expect('익명 — 표 읽기 · 쓰기 · 함수 모두 42501', (
  select string_agg(pg_temp.as_anon(x), '/' order by n) from unnest(array[
    'select count(*) from public.ai_auto_building_settings', 'select count(*) from public.ai_auto_samples', 'update public.ai_auto_building_settings set enabled = true returning 1',
    format($q$select public.ai_auto_start(%L, null, '{}'::jsonb, 0, now())$q$, pg_temp.v('orgC')), format('select count(*) from public.ai_auto_quality(%L, now())', pg_temp.v('orgC'))
  ]) with ordinality as t(x, n)), '42501/42501/42501/42501/42501');
select pg_temp.expect('역할 시험 뒤에도 자료는 그대로(건물 설정 3줄 · b1 꺼짐)', (select count(*) || '/' || bool_or(enabled and building_id = pg_temp.v('b1')) from public.ai_auto_building_settings where organization_id = pg_temp.v('orgC')), '3/false');

-- ── 지워질 때 ─────────────────────────────────────────────────────────────────
update public.ai_auto_samples set building_id = pg_temp.v('b2') where organization_id = pg_temp.v('orgC');
delete from public.knowledge_items where organization_id = pg_temp.v('orgC');
delete from public.ai_auto_policies where organization_id = pg_temp.v('orgC') and building_id = pg_temp.v('b2');
select pg_temp.expect('건물 지우기 = ok', pg_temp.try(format('delete from public.buildings where id = %L', pg_temp.v('b2'))), 'ok');
select pg_temp.expect('건물을 지우면: 설정 줄은 같이, 비교 결과는 남고 건물만 비움(회사 id 는 그대로)', (select count(*)::text from public.ai_auto_building_settings where building_id = pg_temp.v('b2'))
  || '/' || (select count(*) || '/' || count(building_id) || '/' || count(organization_id) from public.ai_auto_samples where organization_id = pg_temp.v('orgC')), '0/40/0/40');
select pg_temp.expect('시작한 사람 지우기 = ok', pg_temp.try(format('delete from auth.users where id = %L', pg_temp.v('adminC'))), 'ok');
select pg_temp.expect('시작한 사람이 지워져도 설정은 남는다', (select (auto_started_at is not null) || '/' || (auto_started_by is null) from public.ai_org_settings where organization_id = pg_temp.v('orgC')), 'true/true');
select pg_temp.expect('회사 지우기 = ok', pg_temp.try(format('delete from public.organizations where id = %L', pg_temp.v('orgC'))), 'ok');
select pg_temp.expect('회사를 지우면 모두 같이', (select count(*)::text from public.ai_auto_building_settings where organization_id = pg_temp.v('orgC')) || '/' || (select count(*) from public.ai_auto_samples where organization_id = pg_temp.v('orgC')), '0/0');

select name, case when ok then 'PASS' else 'FAIL' end, seen from results order by n;
select 'TOTAL', count(*) filter (where ok) || ' pass', count(*) filter (where not ok) || ' fail' from results;
rollback;
