-- 묶음 F 「AI 세팅 · 시험 채팅」 시험 — **로컬 DB 전용**(쓰고 마지막에 rollback). 운영에서 돌리지 않는다.
-- 돌리기: docker exec -i supabase_db_local-sb psql -U postgres -At < scripts/dev/ai-msg-f-role-sim.sql
-- 줄마다 「이름 | PASS/FAIL | 본 값」. 마지막 줄 = 합계(FAIL 0 이어야 함). docs/product/51a §12-3.
-- 새 회사(orgC)와 그 회사 사람 4명을 rollback 안에서 만들어 빈 회사 첫날을 본다.
\set ON_ERROR_STOP on
begin;

create temp table sim (k text primary key, v uuid);
insert into sim values
  ('orgA', '11111111-1111-4111-8111-111111111111'), ('adminA', 'ad7a7c13-3c6f-4e2c-833c-2e4e3af5b4c9'),
  ('orgC', '99999999-0000-4000-8000-0000000000f0'),
  ('adminC', '99999999-0000-4000-8000-0000000000f1'), ('managerC', '99999999-0000-4000-8000-0000000000f2'),
  ('staffC', '99999999-0000-4000-8000-0000000000f3'), ('partC', '99999999-0000-4000-8000-0000000000f4'),
  ('convC', gen_random_uuid()), ('jobC', gen_random_uuid());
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
create function pg_temp.expect(p_name text, p_seen text, p_want text) returns void language sql as $$
  insert into results (name, ok, seen) values (p_name, p_seen is not distinct from p_want, p_seen);
$$;

insert into public.organizations (id, name, timezone, currency_code, country_code, default_locale)
values (pg_temp.v('orgC'), 'sim f C', 'Europe/Paris', 'EUR', 'FR', 'en');
insert into auth.users (id, instance_id, aud, role, email)
select v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sim-f-' || k || '@example.invalid' from sim where k like '%C' and k in ('adminC', 'managerC', 'staffC', 'partC');
insert into public.profiles (id, name, phone_number)
select v, k, '+0-000-f-' || k from sim where k in ('adminC', 'managerC', 'staffC', 'partC') on conflict (id) do nothing;
insert into public.memberships (organization_id, user_id, role, status, tier) values
  (pg_temp.v('orgC'), pg_temp.v('adminC'), 'owner', 'active', 'admin'),
  (pg_temp.v('orgC'), pg_temp.v('managerC'), 'cs_staff', 'active', 'manager'),
  (pg_temp.v('orgC'), pg_temp.v('staffC'), 'staff', 'active', 'staff'),
  (pg_temp.v('orgC'), pg_temp.v('partC'), 'part_time_staff', 'active', 'staff');

-- ── 스키마 · 백필 ────────────────────────────────────────────────────────────────
select pg_temp.expect('빈 회사: 설정 줄 없음(백필 대상 아님)', (select count(*)::text from public.ai_org_settings where organization_id = pg_temp.v('orgC')), '0');
-- 백필 문장(202701110101 2) 그대로)을 다시 돌려 본다 — 로컬 줄은 화면 시험으로 바뀌어 있을 수 있어서 rollback 안에서 처음 상태부터.
create function pg_temp.backfill() returns void language sql as $$
insert into public.ai_org_settings as s (organization_id, enabled, setup_step, setup_completed_at)
select o.id, true, 6, now()
  from public.organizations o
 where exists (select 1 from public.guest_reply_assist_events e
                where e.organization_id = o.id and e.model is distinct from 'fake'
                  and (e.cost_micro_usd > 0 or e.input_tokens > 0 or e.output_tokens > 0))
    or exists (select 1 from public.guest_reply_candidate_runs r
                where r.organization_id = o.id and r.model is distinct from 'fake'
                  and (r.cost_micro_usd > 0 or r.input_tokens > 0 or r.output_tokens > 0))
    or exists (select 1 from public.ai_runs a
                where a.organization_id = o.id and a.product = 'guest_message' and a.eval_set_id is null
                  and a.kind in ('draft', 'auto_send', 'classify', 'translate') and a.model is distinct from 'fake'
                  and (a.cost_micro_usd > 0 or a.input_tokens > 0 or a.output_tokens > 0))
on conflict (organization_id) do update
  set enabled = true, setup_step = 6, setup_completed_at = excluded.setup_completed_at, updated_at = now()
  where s.setup_step = 0 and s.setup_completed_at is null;
$$;
delete from public.ai_org_settings where organization_id = pg_temp.v('orgA');
-- 초안 기록 한 줄 만들기(대화째로) — 모델 · 토큰 · 비용만 바꿔 본다.
create function pg_temp.draft_event(p_org uuid, p_model text, p_tokens int, p_cost bigint, p_kind text default 'draft') returns void language sql as $$
  with c as (insert into public.guest_conversations (organization_id, provider, provider_booking_id) values (p_org, 'beds24', 'sim-f-ev-' || gen_random_uuid()) returning id)
  insert into public.guest_reply_assist_events (organization_id, conversation_id, kind, draft_id, model, input_tokens, cost_micro_usd)
  select p_org, c.id, p_kind, gen_random_uuid(), p_model, p_tokens, p_cost from c;
$$;
select pg_temp.draft_event(pg_temp.v('orgA'), 'some-model', 10, 100);
select pg_temp.backfill();
select pg_temp.expect('백필: AI 를 쓴 회사 = 켜짐 · 6단계 · 프로필은 안 정함', (select enabled || '/' || setup_step || '/' || (setup_completed_at is not null) || '/' || (profile_saved_at is null) from public.ai_org_settings where organization_id = pg_temp.v('orgA')), 'true/6/true/true');
update public.ai_org_settings set enabled = false, setup_step = 4, setup_completed_at = null where organization_id = pg_temp.v('orgA');
select pg_temp.backfill();
select pg_temp.expect('백필 다시: 세팅 중인 회사는 안 건드림', (select enabled || '/' || setup_step from public.ai_org_settings where organization_id = pg_temp.v('orgA')), 'false/4');
select pg_temp.expect('백필: 빈 회사는 여전히 줄 없음', (select count(*)::text from public.ai_org_settings where organization_id = pg_temp.v('orgC')), '0');
-- 실제로 모델을 쓴 기록마다 하나씩 — 이것만 있어도 켜진다. 시험 모델 · 평가 · 시험 채팅 · 지식 항목만 있으면 켜지 않는다.
create function pg_temp.backfilled(p_sql text) returns text language plpgsql as $$
declare v text;
begin
  begin
    execute replace(p_sql, ':org', quote_literal(pg_temp.v('orgC')));
    perform pg_temp.backfill();
    select coalesce((select enabled || '/' || setup_step from public.ai_org_settings where organization_id = pg_temp.v('orgC')), '-') into v;
    raise exception 'undo' using errcode = 'P0099';
  exception when sqlstate 'P0099' then return v;
  end;
end $$;
select pg_temp.expect('백필: 초안을 실제로 쓴 회사(비용)', pg_temp.backfilled($q$select pg_temp.draft_event(:org, 'some-model', 0, 100)$q$), 'true/6');
select pg_temp.expect('백필: 초안을 실제로 쓴 회사(토큰만)', pg_temp.backfilled($q$select pg_temp.draft_event(:org, 'some-model', 10, 0)$q$), 'true/6');
select pg_temp.expect('백필: 시험 모델 초안은 제외', pg_temp.backfilled($q$select pg_temp.draft_event(:org, 'fake', 10, 100)$q$), '-');
select pg_temp.expect('백필: 비용 · 토큰 0 인 기록(버림 · 잘못됨)은 제외', pg_temp.backfilled($q$select pg_temp.draft_event(:org, null, 0, 0, 'discarded'), pg_temp.draft_event(:org, 'some-model', 0, 0, 'wrong')$q$), '-');
select pg_temp.expect('백필: 후보 추출만 쓴 회사', pg_temp.backfilled($q$insert into public.guest_reply_candidate_runs (organization_id, status, finished_at, model, input_tokens) values (:org, 'done', now(), 'some-model', 10)$q$), 'true/6');
select pg_temp.expect('백필: 시험 모델 추출은 제외', pg_temp.backfilled($q$insert into public.guest_reply_candidate_runs (organization_id, status, finished_at, model, input_tokens) values (:org, 'done', now(), 'fake', 10)$q$), '-');
select pg_temp.expect('백필: 아무것도 안 쓴 추출은 제외', pg_temp.backfilled($q$insert into public.guest_reply_candidate_runs (organization_id, status, finished_at) values (:org, 'done', now())$q$), '-');
select pg_temp.expect('백필: ai_runs 초안만 쓴 회사', pg_temp.backfilled($q$insert into public.ai_runs (organization_id, kind, model, cost_micro_usd) values (:org, 'draft', 'some-model', 10)$q$), 'true/6');
select pg_temp.expect('백필: 시험 채팅 · 지식 읽기 · 평가 · 임베딩은 제외', pg_temp.backfilled($q$insert into public.ai_runs (organization_id, kind, model, cost_micro_usd) select :org, k, 'some-model', 10 from unnest(array['test_chat', 'kb_extract', 'eval', 'embed']) k$q$), '-');
select pg_temp.expect('백필: 지식 항목만 있는 회사는 제외', pg_temp.backfilled($q$insert into public.knowledge_items (organization_id, scope, topic_key, source) values (:org, 'org', 'wifi', 'manual')$q$), '-');
select pg_temp.expect('RLS 켜짐 4표', (select count(*)::text from pg_class where relnamespace = 'public'::regnamespace and relrowsecurity
  and relname in ('ai_org_settings', 'ai_consents', 'ai_import_jobs', 'ai_runs')), '4');
select pg_temp.expect('새 함수: anon · authenticated 실행 권한 없음', (
  select count(*)::text from pg_proc p, unnest(array['anon', 'authenticated']) r
   where p.pronamespace = 'public'::regnamespace and p.proname in ('ai_run_reserve', 'ai_past_conversation_counts', 'ai_kb_import_due_organizations', 'ai_reference_refresh_due_organizations', 'guest_reply_assist_cost_since', 'guest_reply_assist_cost_since_org')
     and has_function_privilege(r, p.oid, 'execute')), '0');
select pg_temp.expect('표: anon · authenticated 쓰기 · truncate 없음', (
  select coalesce(string_agg(r || '.' || t || '.' || p, ' '), '') from unnest(array['anon', 'authenticated']) r,
    unnest(array['ai_org_settings', 'ai_consents', 'ai_import_jobs', 'ai_runs']) t, unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p
   where has_table_privilege(r, 'public.' || t, p)), '');

select pg_temp.expect('지원 접근 화면 종류에 ai 있음', (pg_get_functiondef('public.log_platform_access_view(uuid, uuid, text, text, text)'::regprocedure) ~ '''ai'',')::text, 'true');
-- ── service_role: 빈 회사가 세팅을 끝내는 길 ───────────────────────────────────────────
set local role service_role;
select pg_temp.expect('동의 저장', pg_temp.try(format($q$insert into public.ai_consents (organization_id, kind, text_version, signed_by)
  select %L::uuid, k, 'v1', %L::uuid from unnest(array['overseas_processing', 'past_conversation_use']) k$q$, pg_temp.v('orgC'), pg_temp.v('adminC'))), 'ok');
select pg_temp.expect('같은 판 동의 두 번 = 23505', pg_temp.try(format($q$insert into public.ai_consents (organization_id, kind, text_version) values (%L, 'overseas_processing', 'v1')$q$, pg_temp.v('orgC'))), '23505');
select pg_temp.expect('프로필 저장', pg_temp.try(format($q$insert into public.ai_org_settings (organization_id, guest_display_name, tone, profile_saved_at, setup_step) values (%L, 'C Stay', 'friendly', now(), 2)$q$, pg_temp.v('orgC'))), 'ok');
select pg_temp.expect('단계 7 은 거절', pg_temp.try(format($q$update public.ai_org_settings set setup_step = 7 where organization_id = %L$q$, pg_temp.v('orgC'))), '23514');
select pg_temp.expect('끝내기', pg_temp.try(format($q$update public.ai_org_settings set setup_step = 6, enabled = true, setup_completed_at = now() where organization_id = %L$q$, pg_temp.v('orgC'))), 'ok');

-- 지난 대화 예상 · 작업
insert into public.guest_conversations (id, organization_id, provider, provider_booking_id) values (pg_temp.v('convC'), pg_temp.v('orgC'), 'beds24', 'sim-f-1');
insert into public.guest_messages (organization_id, conversation_id, provider, direction, origin, body, sent_at)
select pg_temp.v('orgC'), pg_temp.v('convC'), 'beds24', d, o, 'x', timestamptz '2026-06-01 00:00+00' + make_interval(hours => i)
  from (values (1, 'guest', null), (2, 'host', 'staff'), (3, 'host', null), (4, 'host', 'ai_auto'), (5, 'host', 'auto_rule')) m(i, d, o);
select pg_temp.expect('예상: 직원 답장만(AI · 손님 글 제외)', (select conversations || '/' || staff_replies from public.ai_past_conversation_counts(pg_temp.v('orgC'), '2026-06-01', '2026-06-02')), '1/2');
select pg_temp.expect('예상: 끝 시각은 빼고 셈', (select conversations || '/' || staff_replies from public.ai_past_conversation_counts(pg_temp.v('orgC'), '2026-06-01', '2026-06-01 02:00+00')), '0/0');
select pg_temp.expect('예상: 다른 회사 줄은 안 섞임', (select (staff_replies = (select count(*) from public.guest_messages where organization_id = pg_temp.v('orgA') and direction = 'host' and (origin = 'staff' or origin is null)))::text
  from public.ai_past_conversation_counts(pg_temp.v('orgA'), '2000-01-01', '2100-01-01')), 'true');
select pg_temp.expect('지난 대화 작업: 기간 없으면 거절', pg_temp.try(format($q$insert into public.ai_import_jobs (organization_id, kind) values (%L, 'past_conversations')$q$, pg_temp.v('orgC'))), '23514');
select pg_temp.expect('지난 대화 작업 만들기', pg_temp.try(format($q$insert into public.ai_import_jobs (id, organization_id, kind, range_from, range_to) values (%L, %L, 'past_conversations', '2026-05-01', '2026-06-30')$q$, pg_temp.v('jobC'), pg_temp.v('orgC'))), 'ok');
select pg_temp.expect('동시에 두 개는 23505', pg_temp.try(format($q$insert into public.ai_import_jobs (organization_id, kind, range_from, range_to) values (%L, 'past_conversations', '2026-05-01', '2026-06-30')$q$, pg_temp.v('orgC'))), '23505');

-- 한도 예약
select pg_temp.expect('예약: 한도 안이면 줄이 생김', (public.ai_run_reserve(pg_temp.v('orgC'), 'test_chat', now() - interval '1 day', 100000, 1000000000000, 80000) is not null)::text, 'true');
select pg_temp.expect('예약: 회사 한도를 넘으면 null', (public.ai_run_reserve(pg_temp.v('orgC'), 'test_chat', now() - interval '1 day', 100000, 1000000000000, 80000) is null)::text, 'true');
select pg_temp.expect('예약: 플랫폼 한도를 넘으면 null', (public.ai_run_reserve(pg_temp.v('orgC'), 'kb_extract', now() - interval '1 day', 1000000000, 0, 1) is null)::text, 'true');
select pg_temp.expect('예약: 시험 비용이 회사 합에 들어감', public.guest_reply_assist_cost_since_org(pg_temp.v('orgC'), now() - interval '1 day')::text, '80000');
select pg_temp.expect('예약: 모르는 종류 거절', pg_temp.try(format($q$select public.ai_run_reserve(%L, 'draft', now(), 1, 1, 1)$q$, pg_temp.v('orgC'))), '22023');
reset role;

-- ── 역할별 읽기 · 쓰기 ─────────────────────────────────────────────────────────────
do $$
declare
  who text;
  want text;
  seen text;
begin
  foreach who in array array['adminC', 'managerC', 'staffC', 'partC', 'adminA'] loop
    want := case when who in ('adminC', 'managerC') then '1/2/1' else '0/0/0' end;
    perform pg_temp.sim_as(pg_temp.v(who), pg_temp.v('orgC'));
    set local role authenticated;
    select (select count(*) from public.ai_org_settings where organization_id = pg_temp.v('orgC')) || '/' ||
           (select count(*) from public.ai_consents where organization_id = pg_temp.v('orgC')) || '/' ||
           (select count(*) from public.ai_import_jobs where organization_id = pg_temp.v('orgC')) into seen;
    perform pg_temp.expect(who || ' 읽기(설정/동의/작업)', seen, want);
    perform pg_temp.expect(who || ' 설정 직접 쓰기 = 42501', pg_temp.try(format('update public.ai_org_settings set enabled = false where organization_id = %L', pg_temp.v('orgC'))), '42501');
    perform pg_temp.expect(who || ' 동의 직접 쓰기 = 42501', pg_temp.try(format('insert into public.ai_consents (organization_id, kind, text_version) values (%L, ''auto_send_terms'', ''v1'')', pg_temp.v('orgC'))), '42501');
    perform pg_temp.expect(who || ' ai_runs 읽기 = 42501', pg_temp.try('select 1 from public.ai_runs limit 1'), '42501');
    perform pg_temp.expect(who || ' 예약 함수 = 42501', pg_temp.try(format('select public.ai_run_reserve(%L, ''test_chat'', now(), 1, 1, 1)', pg_temp.v('orgC'))), '42501');
    perform pg_temp.expect(who || ' 예상 함수 = 42501', pg_temp.try(format('select * from public.ai_past_conversation_counts(%L, now(), now())', pg_temp.v('orgC'))), '42501');
    perform pg_temp.expect(who || ' 멈추기', pg_temp.try(format('select public.ai_org_set_paused(%L, true)', pg_temp.v('orgC'))), case when who in ('adminC', 'managerC') then 'ok' else '42501' end);
    perform pg_temp.expect(who || ' 다시 켜기', pg_temp.try(format('select public.ai_org_set_paused(%L, false)', pg_temp.v('orgC'))), case when who = 'adminC' then 'ok' else '42501' end);
    reset role;
  end loop;
end
$$;

-- ── 매일 가져오기 · 이어 하기 고르기 ───────────────────────────────────────────────────
-- 지금이 06:00 을 지난 시간대로 회사 시간을 맞춘다(언제 돌려도 같은 결과).
update public.organizations set timezone = (select name from pg_timezone_names where name ~ '^Etc/GMT' and (now() at time zone name)::time between '10:00' and '14:00' limit 1) where id = pg_temp.v('orgC');
insert into public.properties (organization_id, name, external_provider, external_property_id) values (pg_temp.v('orgC'), 'sim f', 'beds24', 'sim-f');
update public.ai_org_settings set paused_at = null where organization_id = pg_temp.v('orgC');
create function pg_temp.due() returns text language sql as $$ select count(*)::text from public.ai_kb_import_due_organizations(50) where organization_id = pg_temp.v('orgC') $$;
create function pg_temp.due_date() returns text language sql as $$ select coalesce(run_date::text, 'null') from public.ai_kb_import_due_organizations(50) where organization_id = pg_temp.v('orgC') $$;
select pg_temp.expect('매일: 지난 대화 작업이 도는 중이면 안 고름', pg_temp.due(), '0');
alter table public.ai_import_jobs disable trigger user;
update public.ai_import_jobs set updated_at = now() - interval '3 minutes' where id = pg_temp.v('jobC');
select pg_temp.expect('이어 하기: 3분 소식 없으면 고름', pg_temp.due(), '1');
select pg_temp.expect('이어 하기: run_date 는 null(매일 가져오기가 아님)', pg_temp.due_date(), 'null');
update public.ai_import_jobs set created_at = now() - interval '3 days', updated_at = now() - interval '2 days' where id = pg_temp.v('jobC');
select pg_temp.expect('24시간 넘은 지난 대화 작업도 고름(앱이 닫는다)', pg_temp.due_date(), 'null');
select pg_temp.expect('지난 대화가 안 끝났으면 Beds24 가져오기를 못 잡음', pg_temp.try(format($q$insert into public.ai_import_jobs (organization_id, kind, trigger, run_date) values (%L, 'beds24_import', 'manual', current_date)$q$, pg_temp.v('orgC'))), '23505');
update public.ai_import_jobs set status = 'cancelled' where id = pg_temp.v('jobC');
alter table public.ai_import_jobs enable trigger user;
select pg_temp.expect('매일: 켜짐 · 동의 둘 다면 고름', pg_temp.due(), '1');
insert into public.ai_import_jobs (organization_id, kind, status, trigger, run_date, attempt, error_code, finished_at)
  select pg_temp.v('orgC'), k, 'cancelled', 'daily', (now() at time zone o.timezone)::date, 1, 'consent_required', now() - interval '31 minutes'
    from public.organizations o, unnest(array['beds24_import', 'reference_refresh']) k where o.id = pg_temp.v('orgC');
select pg_temp.expect('매일: 동의가 없어 건너뛴 날 — 30분 뒤 다시 고름', pg_temp.due(), '1');
update public.ai_import_jobs set error_code = 'ai_disabled' where organization_id = pg_temp.v('orgC') and kind = 'beds24_import' and trigger = 'daily';
select pg_temp.expect('매일: 도는 중 멈춤 · 끔으로 닫힌 날 — 되돌리면 30분 뒤 다시 고름', pg_temp.due(), '1');
update public.ai_import_jobs set finished_at = now() - interval '10 minutes' where organization_id = pg_temp.v('orgC') and kind = 'beds24_import' and trigger = 'daily';
select pg_temp.expect('매일: 30분 전에는 안 고름', pg_temp.due(), '0');
update public.ai_import_jobs set finished_at = now() - interval '31 minutes', attempt = 3 where organization_id = pg_temp.v('orgC') and kind = 'beds24_import' and trigger = 'daily';
select pg_temp.expect('매일: 세 번 썼으면 안 고름', pg_temp.due(), '0');
update public.ai_import_jobs set attempt = 1 where organization_id = pg_temp.v('orgC') and kind = 'beds24_import' and trigger = 'daily';
insert into public.knowledge_sources (organization_id, kind, title, url, refresh_mode) values (pg_temp.v('orgC'), 'link', 'sim', 'https://example.com/', 'daily');
create function pg_temp.ref_due() returns text language sql as $$ select count(*)::text from public.ai_reference_refresh_due_organizations(50) where organization_id = pg_temp.v('orgC') $$;
select pg_temp.expect('참고 자료: 켜짐 · 해외 처리 동의 · 30분 뒤면 고름', pg_temp.ref_due(), '1');
update public.ai_org_settings set paused_at = now() where organization_id = pg_temp.v('orgC');
select pg_temp.expect('참고 자료: 멈춘 회사는 안 고름', pg_temp.ref_due(), '0');
select pg_temp.expect('매일: 멈춘 회사는 안 고름', pg_temp.due(), '0');
update public.ai_org_settings set paused_at = null where organization_id = pg_temp.v('orgC');
update public.ai_consents set revoked_at = now() where organization_id = pg_temp.v('orgC') and kind = 'past_conversation_use';
select pg_temp.expect('매일: 지난 대화 동의는 필요 없음(Beds24 숙소 정보는 해외 처리 동의만 봄)', pg_temp.due(), '1');
select pg_temp.expect('참고 자료: 지난 대화 동의는 필요 없음', pg_temp.ref_due(), '1');
update public.ai_consents set revoked_at = now() where organization_id = pg_temp.v('orgC') and kind = 'overseas_processing';
select pg_temp.expect('참고 자료: 해외 처리 동의가 없으면 안 고름', pg_temp.ref_due(), '0');
select pg_temp.expect('매일: 해외 처리 동의가 없으면 안 고름', pg_temp.due(), '0');

select name, case when ok then 'PASS' else 'FAIL' end, seen from results order by n;
select 'TOTAL', count(*) filter (where ok) || ' pass', count(*) filter (where not ok) || ' fail' from results;
rollback;
