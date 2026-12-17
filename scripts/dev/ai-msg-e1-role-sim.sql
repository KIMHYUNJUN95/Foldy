-- 묶음 E1 「Beds24 가져오기」 시험 — **로컬 DB 전용**(쓰고 마지막에 rollback). 운영에서 돌리지 않는다.
-- 돌리기: docker exec -i supabase_db_local-sb psql -U postgres -At < scripts/dev/ai-msg-e1-role-sim.sql
-- 줄마다 「이름 | PASS/FAIL | 본 값」. 마지막 줄 = 합계(FAIL 0 이어야 함). docs/product/51a §10-11.
begin;

create temp table sim (k text primary key, v uuid);
insert into sim values
  ('orgA', '11111111-1111-4111-8111-111111111111'),
  ('orgB', '22222222-2222-4222-8222-222222222222'),
  ('adminA', 'ad7a7c13-3c6f-4e2c-833c-2e4e3af5b4c9'),
  ('managerA', (select user_id from public.memberships where organization_id = '11111111-1111-4111-8111-111111111111' and role = 'cs_staff' limit 1)),
  ('staffA', (select user_id from public.memberships where organization_id = '11111111-1111-4111-8111-111111111111' and role = 'staff' limit 1)),
  ('ptA', (select user_id from public.memberships where organization_id = '11111111-1111-4111-8111-111111111111' and role = 'part_time_staff' limit 1)),
  ('operator', '99999999-0000-4000-8000-0000000000e1'),
  ('jobA', gen_random_uuid()),
  ('jobB', gen_random_uuid()),
  ('itemA', gen_random_uuid());
grant select on sim to authenticated, service_role;

insert into auth.users (id, instance_id, aud, role, email) values
  ((select v from sim where k = 'operator'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sim-operator-e1@example.invalid');
insert into public.profiles (id, name, phone_number) values ((select v from sim where k = 'operator'), 'operator', '+0-000-oe')
on conflict (id) do nothing;
insert into public.platform_admins (user_id, role, is_active) values ((select v from sim where k = 'operator'), 'developer_super_admin', true);
insert into public.platform_access_grants (organization_id, operator_user_id, reason, status, decided_at, decided_by, expires_at)
values ((select v from sim where k = 'orgA'), (select v from sim where k = 'operator'), 'sim', 'approved', now(), (select v from sim where k = 'adminA'), now() + interval '1 hour');

create temp table results (n serial, name text, ok boolean, seen text);
grant select, insert on results to authenticated, service_role;
grant usage on sequence results_n_seq to authenticated, service_role;

create function pg_temp.v(p text) returns uuid language sql as $$ select v from sim where k = p $$;
create function public.sim_as(p_user uuid, p_org uuid default null) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_user::text, true),
         set_config('request.headers', case when p_org is null then '{}' else json_build_object('x-foldy-org', p_org)::text end, true);
$$;

insert into results (name, ok, seen)
select 'setup: 역할 재료 있음', pg_temp.v('managerA') is not null and pg_temp.v('staffA') is not null, coalesce(pg_temp.v('managerA')::text, 'no manager');

-- ── 재료(postgres 로 넣음) ────────────────────────────────────────────────────────
-- 시험 중 실제 매일 실행 줄과 겹치지 않게 A · B 의 기존 beds24_import 줄은 rollback 안에서만 지운다.
delete from public.ai_import_jobs where kind = 'beds24_import' and organization_id in (pg_temp.v('orgA'), pg_temp.v('orgB'));
-- A 는 AI 손님 메시지 켜짐(매일 판정의 전제). 꺼짐 판정은 아래에서 따로 본다.
insert into public.ai_org_settings (organization_id, enabled) values (pg_temp.v('orgA'), true)
on conflict (organization_id) do update set enabled = true;
-- 202701110101 부터 매일 실행은 멈추지 않음 · 유효한 동의가 있어야 한다.
update public.ai_org_settings set paused_at = null where organization_id = pg_temp.v('orgA');
insert into public.ai_consents (organization_id, kind, text_version)
  select pg_temp.v('orgA'), k, 'sim' from unnest(array['overseas_processing', 'past_conversation_use']) k;
insert into public.ai_import_jobs (id, organization_id, kind, status, trigger, run_date, started_at) values
  (pg_temp.v('jobA'), pg_temp.v('orgA'), 'beds24_import', 'done', 'manual', current_date, now()),
  (pg_temp.v('jobB'), pg_temp.v('orgB'), 'beds24_import', 'done', 'manual', current_date, now());
insert into public.ai_import_job_items (organization_id, job_id, source_kind, item_key, outcome, reason_key, alt_key) values
  (pg_temp.v('orgA'), pg_temp.v('jobA'), 'beds24_property_texts', 'beds24:1:house_rules:en', 'failed', 'property_not_mapped', 'map_property'),
  (pg_temp.v('orgB'), pg_temp.v('jobB'), 'beds24_property_texts', 'beds24:9:house_rules:en', 'imported', null, null);
insert into public.ai_import_text_hashes (organization_id, item_key, content_hash) values
  (pg_temp.v('orgA'), 'beds24:1:house_rules:en', repeat('a', 64));
insert into public.knowledge_items (id, organization_id, scope, topic_key, status, audience, source) values
  (pg_temp.v('itemA'), pg_temp.v('orgA'), 'org', 'sim_e1', 'approved', 'booked', 'manual');
insert into public.knowledge_source_dismissals (organization_id, item_id, content_hash) values
  (pg_temp.v('orgA'), pg_temp.v('itemA'), repeat('b', 64));

-- ── 읽기: 역할별 ─────────────────────────────────────────────────────────────────
do $$
declare
  who text;
  expect_rows boolean;
  n_jobs int; n_items int; n_dis int; n_b int; n_hash int; hash_denied boolean;
begin
  foreach who in array array['adminA', 'managerA', 'staffA', 'ptA', 'operator'] loop
    expect_rows := who in ('adminA', 'managerA', 'operator');
    perform public.sim_as(pg_temp.v(who), pg_temp.v('orgA'));
    set local role authenticated;
    select count(*) into n_jobs from public.ai_import_jobs where id = pg_temp.v('jobA');
    select count(*) into n_items from public.ai_import_job_items where job_id = pg_temp.v('jobA');
    select count(*) into n_dis from public.knowledge_source_dismissals where item_id = pg_temp.v('itemA');
    select (select count(*) from public.ai_import_jobs where organization_id = pg_temp.v('orgB'))
         + (select count(*) from public.ai_import_job_items where organization_id = pg_temp.v('orgB')) into n_b;
    begin
      select count(*) into n_hash from public.ai_import_text_hashes;
      hash_denied := false;
    exception when insufficient_privilege then hash_denied := true;
    end;
    reset role;
    insert into results (name, ok, seen) values (
      '읽기: ' || who || case when expect_rows then ' 는 A 실행 · 항목 · 틀림 기록 읽음' else ' 는 0줄' end,
      case when expect_rows then n_jobs = 1 and n_items = 1 and n_dis = 1 else n_jobs = 0 and n_items = 0 and n_dis = 0 end,
      n_jobs || '/' || n_items || '/' || n_dis);
    insert into results (name, ok, seen) values ('격리: ' || who || ' 는 B 실행 · 항목 0줄', n_b = 0, n_b::text);
    insert into results (name, ok, seen) values ('권한: ' || who || ' 는 해시 표 못 읽음', hash_denied, hash_denied::text);
  end loop;
end
$$;

-- 지원 보기: 승인 없는 B 는 0줄 · A 도 쓰기는 못 함.
do $$
declare
  n int;
  blocked boolean := true;
begin
  perform public.sim_as(pg_temp.v('operator'), pg_temp.v('orgB'));
  set local role authenticated;
  select count(*) into n from public.ai_import_jobs where organization_id = pg_temp.v('orgB');
  reset role;
  insert into results (name, ok, seen) values ('지원: 승인 없는 B 를 골라도 0줄', n = 0, n::text);

  perform public.sim_as(pg_temp.v('operator'), pg_temp.v('orgA'));
  set local role authenticated;
  begin
    insert into public.ai_import_job_items (organization_id, job_id, source_kind, item_key, outcome)
    values (pg_temp.v('orgA'), pg_temp.v('jobA'), 'past_conversations', 'sim', 'imported');
    blocked := false;
  exception when insufficient_privilege then null;
  end;
  begin
    update public.ai_import_jobs set status = 'failed' where id = pg_temp.v('jobA');
    get diagnostics n = row_count;
    if n > 0 then blocked := false; end if;
  exception when insufficient_privilege then null;
  end;
  reset role;
  insert into results (name, ok, seen) values ('지원: 운영자는 가져오기 표 쓰기 못 함', blocked, case when blocked then 'blocked' else 'written' end);
end
$$;

-- 어드민도 직접 쓰기 없음(쓰기는 서버 액션 · 틱의 service_role).
do $$
declare
  t text;
  blocked boolean;
begin
  perform public.sim_as(pg_temp.v('adminA'), pg_temp.v('orgA'));
  foreach t in array array['ai_import_job_items', 'knowledge_source_dismissals', 'ai_import_text_hashes'] loop
    blocked := false;
    set local role authenticated;
    begin
      execute format('delete from public.%I where organization_id = %L', t, pg_temp.v('orgA'));
      blocked := not found;
    exception when insufficient_privilege then blocked := true;
    end;
    reset role;
    insert into results (name, ok, seen) values ('쓰기: 어드민도 ' || t || ' 직접 못 지움', blocked, '');
  end loop;
  set local role authenticated;
  begin
    insert into public.knowledge_source_dismissals (organization_id, item_id, content_hash) values (pg_temp.v('orgA'), pg_temp.v('itemA'), repeat('c', 64));
    blocked := false;
  exception when insufficient_privilege then blocked := true;
  end;
  reset role;
  insert into results (name, ok, seen) values ('쓰기: 어드민도 틀림 기록 직접 못 넣음', blocked, '');
end
$$;

-- ── 고유 인덱스 · 제약 ───────────────────────────────────────────────────────────
do $$
declare
  ok1 boolean := false; ok2 boolean := false; ok3 boolean := false; ok4 boolean := false; ok5 boolean := false; ok6 boolean := false;
begin
  insert into public.ai_import_jobs (organization_id, kind, status, trigger, run_date) values (pg_temp.v('orgB'), 'beds24_import', 'running', 'manual', current_date);
  begin
    insert into public.ai_import_jobs (organization_id, kind, status, trigger, run_date) values (pg_temp.v('orgB'), 'beds24_import', 'queued', 'manual', current_date);
  exception when unique_violation then ok1 := true;
  end;
  insert into public.ai_import_jobs (organization_id, kind, status, trigger, run_date) values (pg_temp.v('orgB'), 'beds24_import', 'cancelled', 'daily', date '2026-01-01');
  begin
    insert into public.ai_import_jobs (organization_id, kind, status, trigger, run_date) values (pg_temp.v('orgB'), 'beds24_import', 'done', 'daily', date '2026-01-01');
  exception when unique_violation then ok2 := true;
  end;
  -- 같은 날 다시 하기는 시도 번호 2 · 3 까지만(하루 Beds24 읽기 최대 3번 — DB 가 보장).
  insert into public.ai_import_jobs (organization_id, kind, status, trigger, run_date, attempt) values
    (pg_temp.v('orgB'), 'beds24_import', 'failed', 'daily', date '2026-01-01', 2),
    (pg_temp.v('orgB'), 'beds24_import', 'failed', 'daily', date '2026-01-01', 3);
  begin
    insert into public.ai_import_jobs (organization_id, kind, status, trigger, run_date, attempt) values (pg_temp.v('orgB'), 'beds24_import', 'done', 'daily', date '2026-01-01', 4);
  exception when check_violation then ok5 := true;
  end;
  begin
    insert into public.ai_import_job_items (organization_id, job_id, source_kind, item_key, outcome, reason_key) values (pg_temp.v('orgA'), pg_temp.v('jobA'), 'beds24_property_texts', 'beds24:unmapped', 'skipped', 'property_not_mapped');
    ok6 := true;
  exception when others then ok6 := false;
  end;
  begin
    insert into public.ai_import_jobs (organization_id, kind, status) values (pg_temp.v('orgB'), 'beds24_import', 'done');
  exception when check_violation then ok3 := true;
  end;
  begin
    insert into public.ai_import_job_items (organization_id, job_id, source_kind, item_key, outcome) values (pg_temp.v('orgA'), pg_temp.v('jobB'), 'past_conversations', 'x', 'imported');
  exception when foreign_key_violation then ok4 := true;
  end;
  insert into results (name, ok, seen) values
    ('제약: 회사마다 도는 실행 하나', ok1, ok1::text),
    ('제약: 회사 · 날짜 · 시도 번호마다 매일 실행 하나', ok2, ok2::text),
    ('제약: 매일 실행 시도는 하루 3번까지(attempt 4 거부)', ok5, ok5::text),
    ('제약: 항목 결과 skipped(건물에 안 이어진 숙소 요약) 허용', ok6, ok6::text),
    ('제약: beds24_import 는 trigger · run_date 필수', ok3, ok3::text),
    ('제약: 다른 회사 실행에 항목 못 붙임(조직 포함 외래 키)', ok4, ok4::text);
end
$$;

-- ── 매일 06:00 판정 함수 ─────────────────────────────────────────────────────────
do $$
declare
  allowed boolean;
begin
  perform public.sim_as(pg_temp.v('adminA'), pg_temp.v('orgA'));
  set local role authenticated;
  begin
    perform * from public.ai_kb_import_due_organizations(5);
    allowed := true;
  exception when insufficient_privilege then allowed := false;
  end;
  reset role;
  insert into results (name, ok, seen) values ('권한: 사람은 매일 판정 함수 못 부름', not allowed, case when allowed then 'allowed' else 'denied' end);
end
$$;

-- A 회사 시간대를 바꿔 06:00 전 · 후를 만든다(rollback 됨). 지금 UTC 기준으로 회사 시간이 06:00 이 되는 시간대를 고른다.
create temp table tz_pick as
select name,
       (now() at time zone name)::time as local_time
  from pg_timezone_names
 where name in ('Asia/Tokyo', 'America/New_York', 'Europe/London', 'Pacific/Auckland', 'America/Los_Angeles', 'Asia/Kolkata', 'Pacific/Honolulu', 'Asia/Dubai');
grant select on tz_pick to service_role;

do $$
declare
  after_tz text;
  before_tz text;
  n_after int;
  n_before int;
  n_ran int;
  has_beds24 boolean;
begin
  select name into after_tz from tz_pick where local_time >= time '06:00' order by local_time limit 1;
  select name into before_tz from tz_pick where local_time < time '06:00' order by local_time desc limit 1;
  select exists (select 1 from public.properties where organization_id = pg_temp.v('orgA') and external_provider = 'beds24' and external_property_id is not null) into has_beds24;
  insert into results (name, ok, seen) values ('setup: A 에 Beds24 숙소 있음', has_beds24, has_beds24::text);

  delete from public.ai_import_jobs where kind = 'beds24_import' and organization_id = pg_temp.v('orgA');

  if after_tz is not null then
    update public.organizations set timezone = after_tz where id = pg_temp.v('orgA');
    set local role service_role;
    select count(*) into n_after from public.ai_kb_import_due_organizations(50) where organization_id = pg_temp.v('orgA');
    reset role;
    insert into results (name, ok, seen) values ('판정: 회사 시간 06:00 지남 · 오늘 실행 없음 → 대상', n_after = 1, after_tz || ' ' || n_after);

    insert into public.ai_import_jobs (organization_id, kind, status, trigger, run_date)
    values (pg_temp.v('orgA'), 'beds24_import', 'cancelled', 'daily', (now() at time zone after_tz)::date);
    set local role service_role;
    select count(*) into n_ran from public.ai_kb_import_due_organizations(50) where organization_id = pg_temp.v('orgA');
    reset role;
    insert into results (name, ok, seen) values ('판정: 오늘 매일 실행 줄(취소 포함)이 있으면 대상 아님', n_ran = 0, n_ran::text);
    delete from public.ai_import_jobs where kind = 'beds24_import' and organization_id = pg_temp.v('orgA');

    insert into public.ai_import_jobs (organization_id, kind, status, trigger, run_date)
    values (pg_temp.v('orgA'), 'beds24_import', 'running', 'manual', (now() at time zone after_tz)::date);
    set local role service_role;
    select count(*) into n_ran from public.ai_kb_import_due_organizations(50) where organization_id = pg_temp.v('orgA');
    reset role;
    insert into results (name, ok, seen) values ('판정: 도는 실행이 있으면 대상 아님', n_ran = 0, n_ran::text);
    delete from public.ai_import_jobs where kind = 'beds24_import' and organization_id = pg_temp.v('orgA');

    -- AI 손님 메시지 꺼진 회사는 대상 아님.
    update public.ai_org_settings set enabled = false where organization_id = pg_temp.v('orgA');
    set local role service_role;
    select count(*) into n_ran from public.ai_kb_import_due_organizations(50) where organization_id = pg_temp.v('orgA');
    reset role;
    insert into results (name, ok, seen) values ('판정: AI 손님 메시지 꺼진 회사는 대상 아님', n_ran = 0, n_ran::text);
    update public.ai_org_settings set enabled = true where organization_id = pg_temp.v('orgA');

    -- 일시 실패 뒤 30분 전 → 아님 · 30분 지남 → 다시 대상 · 시도 3번이면 아님.
    insert into public.ai_import_jobs (organization_id, kind, status, trigger, run_date, attempt, error_code, finished_at)
    values (pg_temp.v('orgA'), 'beds24_import', 'done', 'daily', (now() at time zone after_tz)::date, 1, 'beds24_unavailable', now() - interval '10 minutes');
    set local role service_role;
    select count(*) into n_ran from public.ai_kb_import_due_organizations(50) where organization_id = pg_temp.v('orgA');
    reset role;
    insert into results (name, ok, seen) values ('판정: 일시 실패 뒤 30분 전 → 대상 아님', n_ran = 0, n_ran::text);
    update public.ai_import_jobs set finished_at = now() - interval '40 minutes' where organization_id = pg_temp.v('orgA') and kind = 'beds24_import';
    set local role service_role;
    select count(*) into n_ran from public.ai_kb_import_due_organizations(50) where organization_id = pg_temp.v('orgA');
    reset role;
    insert into results (name, ok, seen) values ('판정: 일시 실패 뒤 30분 지남 → 다시 대상', n_ran = 1, n_ran::text);
    insert into public.ai_import_jobs (organization_id, kind, status, trigger, run_date, attempt, error_code, finished_at) values
      (pg_temp.v('orgA'), 'beds24_import', 'failed', 'daily', (now() at time zone after_tz)::date, 2, 'stale', now() - interval '40 minutes'),
      (pg_temp.v('orgA'), 'beds24_import', 'done', 'daily', (now() at time zone after_tz)::date, 3, 'mask_unavailable', now() - interval '40 minutes');
    set local role service_role;
    select count(*) into n_ran from public.ai_kb_import_due_organizations(50) where organization_id = pg_temp.v('orgA');
    reset role;
    insert into results (name, ok, seen) values ('판정: 오늘 시도 3번 → 대상 아님', n_ran = 0, n_ran::text);
    delete from public.ai_import_jobs where kind = 'beds24_import' and organization_id = pg_temp.v('orgA');

    -- 그 밖 실패(failed)는 같은 날 다시 하지 않음.
    insert into public.ai_import_jobs (organization_id, kind, status, trigger, run_date, attempt, error_code, finished_at)
    values (pg_temp.v('orgA'), 'beds24_import', 'failed', 'daily', (now() at time zone after_tz)::date, 1, 'failed', now() - interval '2 hours');
    set local role service_role;
    select count(*) into n_ran from public.ai_kb_import_due_organizations(50) where organization_id = pg_temp.v('orgA');
    reset role;
    insert into results (name, ok, seen) values ('판정: 다시 할 수 없는 실패는 그날 끝', n_ran = 0, n_ran::text);
    delete from public.ai_import_jobs where kind = 'beds24_import' and organization_id = pg_temp.v('orgA');

    -- 시작 전 DB 순간 오류(start_failed, cancelled) → 30분 뒤 다시 대상.
    insert into public.ai_import_jobs (organization_id, kind, status, trigger, run_date, attempt, error_code, finished_at)
    values (pg_temp.v('orgA'), 'beds24_import', 'cancelled', 'daily', (now() at time zone after_tz)::date, 1, 'start_failed', now() - interval '40 minutes');
    set local role service_role;
    select count(*) into n_ran from public.ai_kb_import_due_organizations(50) where organization_id = pg_temp.v('orgA');
    reset role;
    insert into results (name, ok, seen) values ('판정: start_failed 뒤 30분 지남 → 다시 대상', n_ran = 1, n_ran::text);
    delete from public.ai_import_jobs where kind = 'beds24_import' and organization_id = pg_temp.v('orgA');

    -- 하트비트가 멈춘 매일 실행(running, 40분 전) → stale 로 보고 다시 대상.
    insert into public.ai_import_jobs (organization_id, kind, status, trigger, run_date, attempt, updated_at)
    values (pg_temp.v('orgA'), 'beds24_import', 'running', 'daily', (now() at time zone after_tz)::date, 1, now() - interval '40 minutes');
    set local role service_role;
    select count(*) into n_ran from public.ai_kb_import_due_organizations(50) where organization_id = pg_temp.v('orgA');
    reset role;
    insert into results (name, ok, seen) values ('판정: 하트비트 멈춘 매일 실행 → 다시 대상', n_ran = 1, n_ran::text);
    delete from public.ai_import_jobs where kind = 'beds24_import' and organization_id = pg_temp.v('orgA');

    -- 오늘 「지금 가져오기」 끝까지 성공 → 매일 실행 건너뜀. 성공 못 한 수동 실행은 건너뛰지 않음.
    insert into public.ai_import_jobs (organization_id, kind, status, trigger, run_date, error_code, finished_at)
    values (pg_temp.v('orgA'), 'beds24_import', 'done', 'manual', (now() at time zone after_tz)::date, null, now());
    set local role service_role;
    select count(*) into n_ran from public.ai_kb_import_due_organizations(50) where organization_id = pg_temp.v('orgA');
    reset role;
    insert into results (name, ok, seen) values ('판정: 오늘 수동 가져오기 성공 → 매일 실행 건너뜀', n_ran = 0, n_ran::text);
    update public.ai_import_jobs set error_code = 'beds24_unavailable' where organization_id = pg_temp.v('orgA') and kind = 'beds24_import';
    set local role service_role;
    select count(*) into n_ran from public.ai_kb_import_due_organizations(50) where organization_id = pg_temp.v('orgA');
    reset role;
    insert into results (name, ok, seen) values ('판정: 수동 가져오기가 일시 실패면 매일 실행은 그대로', n_ran = 1, n_ran::text);
    delete from public.ai_import_jobs where kind = 'beds24_import' and organization_id = pg_temp.v('orgA');
  end if;

  if before_tz is not null then
    update public.organizations set timezone = before_tz where id = pg_temp.v('orgA');
    set local role service_role;
    select count(*) into n_before from public.ai_kb_import_due_organizations(50) where organization_id = pg_temp.v('orgA');
    reset role;
    insert into results (name, ok, seen) values ('판정: 회사 시간 06:00 전 → 대상 아님', n_before = 0, before_tz || ' ' || n_before);
  end if;
end
$$;

-- Beds24 숙소가 없는 회사는 대상이 아니다.
do $$
declare
  n int;
begin
  update public.organizations set timezone = 'Asia/Tokyo' where id = pg_temp.v('orgA');
  set local role service_role;
  select count(*) into n from public.ai_kb_import_due_organizations(50) d
   where not exists (select 1 from public.properties p where p.organization_id = d.organization_id and p.external_provider = 'beds24' and p.external_property_id is not null);
  reset role;
  insert into results (name, ok, seen) values ('판정: Beds24 숙소 없는 회사는 대상 아님', n = 0, n::text);
end
$$;

-- 상한 기본값 · 범위.
insert into results (name, ok, seen)
select '상한: 기본값 30 · 100', column_default_ok, defaults
from (
  select bool_and(case column_name when 'import_max_candidates_per_run' then column_default = '30' else column_default = '100' end) as column_default_ok,
         string_agg(column_name || '=' || column_default, ' ') as defaults
    from information_schema.columns
   where table_schema = 'public' and table_name = 'ai_org_settings' and column_name in ('import_max_candidates_per_run', 'import_max_pending')
) s;

select name, case when ok then 'PASS' else 'FAIL' end, seen from results order by n;
select 'TOTAL', count(*) filter (where ok) || ' pass', count(*) filter (where not ok) || ' fail' from results;

rollback;
