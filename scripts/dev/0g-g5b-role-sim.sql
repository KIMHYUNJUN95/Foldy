-- 0-G G5 후속 역할 시험 — 지원 접근 요청 자동 닫기(PA410 · 정리 작업 · 로그 한 번) · 삭제된 회사 기록 · 기록 표 권한을 실제 역할로.
-- **로컬 DB 전용 · 처음부터 끝까지 begin … rollback**(가짜 회사 · 가짜 사용자만, 크론 등록도 같이 되돌아간다). 운영 DB 에서 돌리지 않는다.
-- 마이그레이션 파일을 같은 거래 안 `--@@MIGRATION@@` 자리에 끼워 넣어 돌린다(적용 전 · 후 모두 된다 — 두 번 돌려도 같은 결과).
--
-- 사람: op1(요청한 운영자) · op2(다른 운영자) · admin(모든 시험 회사의 대표) · mgr(매니저). 회사: 시험마다 하나(A ~ N), E1 · E2 는 빈 회사.
-- 결과: 마지막 표의 ok 가 모두 true, summary 가 「fail 0」이면 통과.
-- 실행: sed '/^--@@MIGRATION@@/r supabase/migrations/202701150101_g5b_access_autoclose_delete_log.sql' scripts/dev/0g-g5b-role-sim.sql \
--         | docker exec -i supabase_db_local-sb psql -U postgres -X

\set ON_ERROR_STOP off
begin;

create temp table g5b_people (slot text primary key, user_id uuid);
create temp table g5b_org (slot text primary key, org uuid);
create temp table g5b_kv (k text primary key, v text);
create temp table r (n serial, step text, expect text, got text);
grant all on g5b_people, g5b_org, g5b_kv, r to authenticated, anon, service_role;
grant usage on sequence r_n_seq to authenticated, anon, service_role;

insert into g5b_people (slot, user_id) select s, gen_random_uuid() from unnest(array['op1', 'op2', 'admin', 'mgr']) as s;
insert into auth.users (id, aud, role, email)
select user_id, 'authenticated', 'authenticated', 'g5b-sim-' || slot || '-' || substr(user_id::text, 1, 8) || '@example.invalid' from g5b_people;
insert into public.profiles (id, name, phone_number)
select user_id, 'g5b sim ' || slot, '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0') from g5b_people;

insert into g5b_org (slot, org)
select s, gen_random_uuid() from unnest(array['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'E1', 'E2']) as s;
insert into public.organizations (id, name, slug, timezone, currency_code, country_code, default_locale)
select org, 'g5b sim ' || slot, 'g5b-sim-' || lower(slot) || '-' || substr(org::text, 1, 8), 'Australia/Sydney', 'AUD', 'AU', 'en' from g5b_org;
insert into public.memberships (organization_id, user_id, role, status, tier)
select o.org, p.user_id, v.role::public.organization_role, 'active', v.tier::public.org_tier
from g5b_org o, (values ('admin', 'owner', 'admin'), ('mgr', 'field_manager', 'manager')) as v(p, role, tier)
join g5b_people p on p.slot = v.p
where o.slot not in ('E1', 'E2');
insert into public.platform_admins (user_id, is_active) select user_id, true from g5b_people where slot in ('op1', 'op2');

create function pg_temp.uid(p text) returns uuid language sql stable as $$ select user_id from g5b_people where slot = p $$;
create function pg_temp.org(p text) returns uuid language sql stable as $$ select org from g5b_org where slot = p $$;
create function pg_temp.as_user(p text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', (select user_id from g5b_people where slot = p), 'role', 'authenticated')::text, true);
$$;
create function pg_temp.try(p_step text, p_expect text, p_sql text) returns void language plpgsql as $$
declare v text := 'ok';
begin
  begin
    execute p_sql;
  exception when others then v := sqlstate;
  end;
  insert into r(step, expect, got) values (p_step, p_expect, v);
end $$;
-- 값 하나를 읽어 기록(오류면 SQLSTATE).
create function pg_temp.val(p_step text, p_expect text, p_sql text) returns void language plpgsql as $$
declare v text;
begin
  begin
    execute p_sql into v;
  exception when others then v := 'ERR ' || sqlstate;
  end;
  insert into r(step, expect, got) values (p_step, p_expect, coalesce(v, '<null>'));
end $$;
grant execute on function pg_temp.uid(text), pg_temp.org(text), pg_temp.as_user(text),
  pg_temp.try(text, text, text), pg_temp.val(text, text, text) to authenticated, anon, service_role;

-- 요청 한 줄을 시각까지 정해 직접 넣는다(관리자 역할로만).
create function pg_temp.mk(p_k text, p_op text, p_org text, p_age interval) returns void language plpgsql as $$
declare v uuid;
begin
  insert into public.platform_access_grants (organization_id, operator_user_id, reason, duration_hours, requested_at)
  values (pg_temp.org(p_org), pg_temp.uid(p_op), 'g5b sim', 4, now() - p_age) returning id into v;
  insert into g5b_kv values (p_k, v::text);
end $$;
create function pg_temp.g(p_k text) returns uuid language sql stable as $$ select v::uuid from g5b_kv where k = p_k $$;
-- 「상태 · 만료 로그 수 · before」.
create function pg_temp.state(p_k text) returns text language sql volatile as $$
  select g.status || ' ' || (select count(*) from public.audit_logs a where a.target_id = g.id and a.action = 'platform_access.expired')
    || ' ' || coalesce((select string_agg(a.changes->0->>'before', ',') from public.audit_logs a where a.target_id = g.id and a.action = 'platform_access.expired'), '-')
  from public.platform_access_grants g where g.id = pg_temp.g(p_k) $$;
grant execute on function pg_temp.g(text) to authenticated, anon, service_role;

---------------------------------------------------------------- 0. 마이그레이션만으로 쌓인 요청이 닫힌다
select pg_temp.mk('a_old', 'op1', 'A', interval '30 hours');
select pg_temp.mk('b_fresh', 'op1', 'B', interval '23 hours 59 minutes');
--@@MIGRATION@@
select pg_temp.val('적용만으로 오래된 요청 닫힘 · 로그 1 · before requested', 'expired 1 requested', $q$ select pg_temp.state('a_old') $q$);
select pg_temp.val('적용해도 23시간 59분 요청은 그대로', 'requested 0 -', $q$ select pg_temp.state('b_fresh') $q$);
select pg_temp.val('만료 로그의 행위자 없음(시스템)', 'true',
  $q$ select (actor_user_id is null)::text from public.audit_logs where target_id = pg_temp.g('a_old') and action = 'platform_access.expired' $q$);
select pg_temp.val('크론 한 개 · 10분마다', '4-59/10 * * * * 1',
  $q$ select max(schedule) || ' ' || count(*) from cron.job where jobname = 'platform-access-close-lapsed' $q$);

---------------------------------------------------------------- 1. 시각 시험용 줄
select pg_temp.mk('c_exact', 'op1', 'C', interval '24 hours');
select pg_temp.mk('d_old', 'op1', 'D', interval '25 hours');
select pg_temp.mk('e_old', 'op1', 'E', interval '25 hours');
select pg_temp.mk('f_fresh', 'op1', 'F', interval '23 hours 59 minutes');
select pg_temp.mk('g_fresh', 'op1', 'G', interval '23 hours 59 minutes');
select pg_temp.mk('h_old', 'op1', 'H', interval '25 hours');
select pg_temp.mk('i_appr', 'op1', 'I', interval '23 hours 59 minutes');
select pg_temp.mk('j_appr', 'op1', 'J', interval '40 hours');
-- 승인된 지 오래된 줄(승인 만료 1시간 전 지남) — 요청 시각이 아니라 승인 시각 + 기간으로 본다.
update public.platform_access_grants set status = 'approved', decided_at = now() - interval '5 hours', decided_by = pg_temp.uid('admin'), expires_at = now() - interval '1 hour' where id = pg_temp.g('j_appr');
select pg_temp.mk('k_open', 'op1', 'K', interval '40 hours');
update public.platform_access_grants set status = 'approved', decided_at = now() - interval '1 hour', decided_by = pg_temp.uid('admin'), expires_at = now() + interval '3 hours' where id = pg_temp.g('k_open');

---------------------------------------------------------------- 2. 정리 작업 전 — 시각만으로 닫힌 것으로 본다
set local role authenticated;
select pg_temp.as_user('op1');
select pg_temp.val('내 목록: 딱 24시간 = expired', 'requested expired', $q$ select status || ' ' || display_status from public.ops_list_my_access_grants() where grant_id = pg_temp.g('c_exact') $q$);
select pg_temp.val('내 목록: 23시간 59분 = requested', 'requested', $q$ select display_status from public.ops_list_my_access_grants() where grant_id = pg_temp.g('f_fresh') $q$);
select pg_temp.val('내 목록: 끝난 승인 expired · 열린 승인 approved(요청은 40시간 전)', 'expired approved',
  $q$ select (select display_status from public.ops_list_my_access_grants() where grant_id = pg_temp.g('j_appr')) || ' ' || (select display_status from public.ops_list_my_access_grants() where grant_id = pg_temp.g('k_open')) $q$);
select pg_temp.try('요청한 운영자가 지난 요청 승인 → 42501', '42501', $q$ select public.decide_platform_access(pg_temp.g('d_old'), true) $q$);
select pg_temp.as_user('op2');
select pg_temp.val('다른 운영자 목록에는 없음', '0', $q$ select count(*) from public.ops_list_my_access_grants() $q$);
select pg_temp.try('다른 운영자가 지난 요청 닫기 → 42501', '42501', $q$ select public.revoke_platform_access(pg_temp.g('d_old')) $q$);
select pg_temp.as_user('mgr');
select pg_temp.try('매니저가 지난 요청 승인 → 42501(PA410 보다 먼저)', '42501', $q$ select public.decide_platform_access(pg_temp.g('d_old'), true) $q$);
select pg_temp.try('매니저가 지난 요청 닫기 → 42501', '42501', $q$ select public.revoke_platform_access(pg_temp.g('d_old')) $q$);
select pg_temp.try('매니저 회사 목록 → 42501', '42501', $q$ select * from public.org_support_access_grants(pg_temp.org('D')) $q$);
select pg_temp.as_user('admin');
select pg_temp.val('회사 목록: 지난 요청 expired', 'requested expired', $q$ select status || ' ' || display_status from public.org_support_access_grants(pg_temp.org('D')) $q$);
select pg_temp.val('회사 목록: 23시간 59분 requested', 'requested', $q$ select display_status from public.org_support_access_grants(pg_temp.org('F')) $q$);
select pg_temp.try('대표 딱 24시간 승인 → PA410', 'PA410', $q$ select public.decide_platform_access(pg_temp.g('c_exact'), true) $q$);
select pg_temp.try('대표 지난 요청 승인 → PA410', 'PA410', $q$ select public.decide_platform_access(pg_temp.g('d_old'), true) $q$);
select pg_temp.try('대표 지난 요청 거절 → PA410', 'PA410', $q$ select public.decide_platform_access(pg_temp.g('d_old'), false, 'late') $q$);
select pg_temp.try('대표 지난 요청 닫기 → PA410', 'PA410', $q$ select public.revoke_platform_access(pg_temp.g('d_old')) $q$);
select pg_temp.val('대표 23시간 59분 승인 → approved', 'approved', $q$ select public.decide_platform_access(pg_temp.g('f_fresh'), true) $q$);
select pg_temp.val('대표 23시간 59분 거절 → denied', 'denied', $q$ select public.decide_platform_access(pg_temp.g('g_fresh'), false, 'no') $q$);
select pg_temp.try('이미 거절한 요청 → 22023 그대로', '22023', $q$ select public.decide_platform_access(pg_temp.g('g_fresh'), true) $q$);
select pg_temp.try('이미 승인한 요청 → 22023 그대로', '22023', $q$ select public.decide_platform_access(pg_temp.g('f_fresh'), true) $q$);
select pg_temp.val('열린 승인 닫기는 그대로 → revoked', 'revoked', $q$ select public.revoke_platform_access(pg_temp.g('k_open')) $q$);
select pg_temp.try('닫힌 승인 다시 닫기 → 22023 그대로', '22023', $q$ select public.revoke_platform_access(pg_temp.g('k_open')) $q$);
select pg_temp.as_user('op1');
select pg_temp.val('요청한 운영자가 새 요청 거두기 → revoked', 'revoked', $q$ select public.revoke_platform_access(pg_temp.g('i_appr')) $q$);
select pg_temp.try('요청한 운영자가 지난 요청 거두기 → PA410', 'PA410', $q$ select public.revoke_platform_access(pg_temp.g('e_old')) $q$);
reset role;
select pg_temp.val('막힌 시도는 줄을 바꾸지 않는다', 'requested 0 -', $q$ select pg_temp.state('d_old') $q$);

---------------------------------------------------------------- 3. 새 요청이 지난 요청을 닫는다
set local role authenticated;
select pg_temp.as_user('op1');
select pg_temp.val('지난 요청이 있어도 다시 요청된다', 'ok', $q$ select case when public.request_platform_access(pg_temp.org('E'), 'again', 2) is not null then 'ok' end $q$);
select pg_temp.try('새 요청이 열려 있으면 23505 그대로', '23505', $q$ select public.request_platform_access(pg_temp.org('E'), 'again', 2) $q$);
select pg_temp.val('끝난 승인이 있어도 다시 요청된다', 'ok', $q$ select case when public.request_platform_access(pg_temp.org('J'), 'again', 2) is not null then 'ok' end $q$);
select pg_temp.try('23시간 59분 요청이 열려 있으면 23505', '23505', $q$ select public.request_platform_access(pg_temp.org('B'), 'again', 2) $q$);
reset role;
select pg_temp.val('지난 요청: 로그 1 · before requested', 'expired 1 requested', $q$ select pg_temp.state('e_old') $q$);
select pg_temp.val('끝난 승인: 로그 1 · before approved', 'expired 1 approved', $q$ select pg_temp.state('j_appr') $q$);
-- 하루 5번 한도는 그대로 — 한도에 걸리면 지난 줄도 건드리지 않는다.
select pg_temp.mk('l_old', 'op1', 'L', interval '25 hours');
insert into public.platform_access_grants (organization_id, operator_user_id, reason, duration_hours, requested_at, status, decided_at, decided_by)
select pg_temp.org('L'), pg_temp.uid('op1'), 'g5b sim', 4, now() - make_interval(hours => n), 'denied', now(), pg_temp.uid('admin') from generate_series(1, 5) as n;
set local role authenticated;
select pg_temp.try('하루 5번 → PA429 그대로', 'PA429', $q$ select public.request_platform_access(pg_temp.org('L'), 'x', 2) $q$);
reset role;

---------------------------------------------------------------- 4. 정리 작업
set local role authenticated;
select pg_temp.as_user('op1');
select pg_temp.try('운영자가 정리 작업 부르기 → 42501', '42501', $q$ select public.platform_access_close_lapsed_requests() $q$);
select pg_temp.try('운영자가 판정 도우미 부르기 → 42501', '42501', $q$ select public.platform_access_request_lapsed('requested', now()) $q$);
select pg_temp.try('운영자가 기준 시간 도우미 부르기 → 42501', '42501', $q$ select public.platform_access_request_ttl() $q$);
reset role;
set local role anon;
select pg_temp.try('anon 정리 작업 → 42501', '42501', $q$ select public.platform_access_close_lapsed_requests() $q$);
select pg_temp.try('anon 결정 → 42501', '42501', $q$ select public.decide_platform_access(gen_random_uuid(), true) $q$);
select pg_temp.try('anon 닫기 → 42501', '42501', $q$ select public.revoke_platform_access(gen_random_uuid()) $q$);
select pg_temp.try('anon 기록 목록 → 42501', '42501', $q$ select * from public.ops_list_operator_events(10) $q$);
reset role;
select public.platform_access_close_lapsed_requests();
select pg_temp.val('정리: 딱 24시간 닫힘', 'expired 1 requested', $q$ select pg_temp.state('c_exact') $q$);
select pg_temp.val('정리: 25시간 닫힘', 'expired 1 requested', $q$ select pg_temp.state('h_old') $q$);
select pg_temp.val('정리: 23시간 59분 그대로', 'requested 0 -', $q$ select pg_temp.state('b_fresh') $q$);
select pg_temp.val('정리: 승인은 건드리지 않음', 'approved 0 -', $q$ select pg_temp.state('f_fresh') $q$);
select pg_temp.val('두 번째 정리는 0줄', '0', $q$ select public.platform_access_close_lapsed_requests() $q$);
select pg_temp.val('두 번 돌려도 로그 하나', 'expired 1 requested', $q$ select pg_temp.state('d_old') $q$);
set local role authenticated;
select pg_temp.as_user('admin');
select pg_temp.try('정리가 닫은 요청 승인 → PA410', 'PA410', $q$ select public.decide_platform_access(pg_temp.g('d_old'), true) $q$);
select pg_temp.try('정리가 닫은 요청 닫기 → PA410', 'PA410', $q$ select public.revoke_platform_access(pg_temp.g('d_old')) $q$);
select pg_temp.try('끝난 승인(expired · 결정 있음) 닫기 → 22023 그대로', '22023', $q$ select public.revoke_platform_access(pg_temp.g('j_appr')) $q$);
reset role;

---------------------------------------------------------------- 5. 삭제된 회사 기록
set local role authenticated;
select pg_temp.as_user('admin');
select pg_temp.try('대표가 빈 회사 지우기 → 42501', '42501', $q$ select public.ops_delete_empty_organization(pg_temp.org('E1')) $q$);
select pg_temp.try('대표 기록 목록 → 42501', '42501', $q$ select * from public.ops_list_operator_events(10) $q$);
select pg_temp.as_user('op1');
select pg_temp.val('직원 있는 회사 → org_not_empty', 'org_not_empty', $q$ select public.ops_delete_empty_organization(pg_temp.org('A')) $q$);
select pg_temp.val('없는 회사 → not_found', 'not_found', $q$ select public.ops_delete_empty_organization(gen_random_uuid()) $q$);
reset role;
select pg_temp.val('위 세 번은 기록 없음', '0', $q$ select count(*) from public.platform_admin_events where action = 'organization_delete' and actor_id = pg_temp.uid('op1') $q$);
set local role authenticated;
select pg_temp.as_user('op1');
select pg_temp.val('빈 회사 → deleted', 'deleted', $q$ select public.ops_delete_empty_organization(pg_temp.org('E1')) $q$);
select pg_temp.as_user('op2');
select pg_temp.val('다른 운영자 목록에 사람 · 회사 이름', 'g5b sim op1|g5b sim E1|true|true',
  $q$ select actor_name || '|' || organization_name || '|' || (organization_id = pg_temp.org('E1')) || '|' || (organization_slug like 'g5b-sim-e1-%') from public.ops_list_operator_events(200) where action = 'organization_delete' and organization_id = pg_temp.org('E1') $q$);
select pg_temp.val('추가 기록도 그대로 보인다', 'true', $q$ select (count(*) >= 2)::text from public.ops_list_operator_events(200) where action = 'add' and target_name like 'g5b sim op%' $q$);
reset role;
-- 기록이 실패하면 삭제도 되돌아간다.
create function pg_temp.boom() returns trigger language plpgsql as $$ begin raise exception 'boom' using errcode = 'XX001'; end $$;
create trigger g5b_sim_boom before insert on public.platform_admin_events for each row execute function pg_temp.boom();
set local role authenticated;
select pg_temp.as_user('op1');
select pg_temp.try('기록 실패 → 삭제도 실패', 'XX001', $q$ select public.ops_delete_empty_organization(pg_temp.org('E2')) $q$);
reset role;
drop trigger g5b_sim_boom on public.platform_admin_events;
select pg_temp.val('회사 E1 없음 · E2 그대로', '0 1', $q$ select (select count(*) from public.organizations where id = pg_temp.org('E1')) || ' ' || (select count(*) from public.organizations where id = pg_temp.org('E2')) $q$);
select pg_temp.try('회사 삭제 줄은 이름 필수 → 23514', '23514', $q$ insert into public.platform_admin_events (action, organization_id) values ('organization_delete', gen_random_uuid()) $q$);
select pg_temp.try('모르는 종류 → 23514', '23514', $q$ insert into public.platform_admin_events (action) values ('other') $q$);

---------------------------------------------------------------- 6. 기록 표 직접 접근
set local role authenticated;
select pg_temp.as_user('op1');
select pg_temp.try('운영자 표 읽기 → 42501', '42501', $q$ select count(*) from public.platform_admin_events $q$);
select pg_temp.try('운영자 표 쓰기 → 42501', '42501', $q$ insert into public.platform_admin_events (action) values ('add') $q$);
select pg_temp.try('운영자 표 지우기 → 42501', '42501', $q$ delete from public.platform_admin_events $q$);
reset role;
set local role anon;
select pg_temp.try('anon 표 읽기 → 42501', '42501', $q$ select count(*) from public.platform_admin_events $q$);
reset role;
set local role service_role;
select pg_temp.try('service_role 쓰기 → 42501', '42501', $q$ insert into public.platform_admin_events (action) values ('add') $q$);
select pg_temp.try('service_role 고치기 → 42501', '42501', $q$ update public.platform_admin_events set actor_name = 'x' $q$);
select pg_temp.try('service_role 지우기 → 42501', '42501', $q$ delete from public.platform_admin_events $q$);
select pg_temp.try('service_role 비우기 → 42501', '42501', $q$ truncate public.platform_admin_events $q$);
-- 탈퇴가 쓰는 길(service_role 이 운영자 끄기) — 기록은 definer 트리거라 계속 남는다.
select pg_temp.try('service_role 운영자 끄기 ok', 'ok', $q$ update public.platform_admins set is_active = false where user_id = pg_temp.uid('op2') $q$);
reset role;
select pg_temp.val('그 해제가 기록됨', '1', $q$ select count(*) from public.platform_admin_events where action = 'remove' and target_user_id = pg_temp.uid('op2') $q$);

---------------------------------------------------------------- 7. 실행 권한 모양
select pg_temp.val('public · anon 실행 가능한 함수 0', '0', $q$
  select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace
   and p.proname in ('request_platform_access', 'decide_platform_access', 'revoke_platform_access', 'ops_list_my_access_grants', 'org_support_access_grants',
     'ops_delete_empty_organization', 'ops_list_operator_events', 'platform_access_request_ttl', 'platform_access_request_lapsed', 'platform_access_close_lapsed_requests')
   and has_function_privilege('anon', p.oid, 'execute') $q$);
select pg_temp.val('authenticated 는 7개만 · 모두 definer + search_path 비움', '7 10', $q$
  select count(*) filter (where has_function_privilege('authenticated', p.oid, 'execute')) || ' ' || count(*) filter (where p.prosecdef and 'search_path=""' = any(p.proconfig))
  from pg_proc p where p.pronamespace = 'public'::regnamespace
   and p.proname in ('request_platform_access', 'decide_platform_access', 'revoke_platform_access', 'ops_list_my_access_grants', 'org_support_access_grants',
     'ops_delete_empty_organization', 'ops_list_operator_events', 'platform_access_request_ttl', 'platform_access_request_lapsed', 'platform_access_close_lapsed_requests') $q$);

select n, step, expect, got, (expect = got) as ok from r order by n;
select 'summary' as info, count(*) filter (where expect = got) as pass, count(*) filter (where expect <> got) as fail from r;

rollback;
