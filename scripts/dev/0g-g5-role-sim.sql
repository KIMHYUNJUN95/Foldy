-- 0-G G5 역할 시험 — 비상 접근 기간 · 승인 · 거절 메모 · 운영자 쓰기 함수 · beds24_sync_locks(R6)를 실제 역할(authenticated · anon)로.
-- **로컬 DB 전용 · 처음부터 끝까지 begin … rollback**(가짜 회사 · 가짜 사용자만 만들고 모두 사라진다). 운영 DB 에서 돌리지 않는다.
-- 202612270101_g5_ops_console.sql 적용 뒤 돌린다. 회사 이름 · id · 사람 이름에 기대지 않는다(빈 새 회사 X · Y).
--
-- 사람: op(운영자 · 멤버십 없음) · op_admin(운영자 + X 어드민 멤버) · admin_x · mgr_x · stf_x · admin_y
-- 결과: 마지막 표의 ok 가 모두 true, summary 가 「fail 0」이면 통과.
-- 실행: docker exec -i supabase_db_local-sb psql -U postgres -X < scripts/dev/0g-g5-role-sim.sql

\set ON_ERROR_STOP off
begin;

create temp table g5_people (slot text primary key, user_id uuid);
create temp table g5_org (slot text primary key, org uuid);
create temp table g5_kv (k text primary key, v text);
create temp table r (n serial, step text, expect text, got text);
grant all on g5_people, g5_org, g5_kv, r to authenticated, anon, service_role;
grant usage on sequence r_n_seq to authenticated, anon, service_role;

insert into g5_people (slot, user_id)
select s, gen_random_uuid()
from unnest(array['op', 'op_admin', 'admin_x', 'mgr_x', 'stf_x', 'admin_y']) as s;

insert into auth.users (id, aud, role, email)
select user_id, 'authenticated', 'authenticated', 'g5-sim-' || slot || '-' || substr(user_id::text, 1, 8) || '@example.invalid'
from g5_people;
insert into public.profiles (id, name, phone_number)
select user_id, 'g5 sim ' || slot, '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0') from g5_people;

with o as (
  insert into public.organizations (name, slug, timezone, currency_code, country_code, default_locale)
  values ('g5 sim X', 'g5-sim-x-' || substr(md5(random()::text), 1, 8), 'Asia/Tokyo', 'JPY', 'JP', 'ja'),
         ('g5 sim Y', 'g5-sim-y-' || substr(md5(random()::text), 1, 8), 'Asia/Tokyo', 'JPY', 'JP', 'ja')
  returning id, name
)
insert into g5_org (slot, org) select right(name, 1), id from o;

insert into public.memberships (organization_id, user_id, role, status, tier)
select (select org from g5_org where slot = v.o), (select user_id from g5_people where slot = v.p),
       v.role::public.organization_role, 'active', v.tier::public.org_tier
from (values ('X', 'admin_x', 'owner', 'admin'),
             ('X', 'op_admin', 'owner', 'admin'),
             ('X', 'mgr_x', 'field_manager', 'manager'),
             ('X', 'stf_x', 'part_time_staff', 'staff'),
             ('Y', 'admin_y', 'owner', 'admin')) as v(o, p, role, tier);

-- 운영자 켜기(멤버십을 먼저 넣어야 op_admin 이 「하나뿐인 실제 어드민」 트리거에 걸리지 않는다 — X 에 admin_x 가 있음).
insert into public.platform_admins (user_id, is_active)
select user_id, true from g5_people where slot in ('op', 'op_admin');

create function pg_temp.uid(p text) returns uuid language sql stable as $$ select user_id from g5_people where slot = p $$;
create function pg_temp.org(p text) returns uuid language sql stable as $$ select org from g5_org where slot = p $$;
create function pg_temp.as_user(p text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', (select user_id from g5_people where slot = p), 'role', 'authenticated')::text, true);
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

---------------------------------------------------------------- 1. 요청(운영자)
set local role authenticated;
select pg_temp.as_user('op');
select pg_temp.val('op 요청 X 기간 4', 'ok',
  $q$ select case when public.request_platform_access(pg_temp.org('X'), 'sim reason', 4) is not null then 'ok' end $q$);
select pg_temp.try('op 요청 기간 0 → 22023', '22023', $q$ select public.request_platform_access(pg_temp.org('Y'), 'sim', 0) $q$);
select pg_temp.try('op 요청 기간 25 → 22023', '22023', $q$ select public.request_platform_access(pg_temp.org('Y'), 'sim', 25) $q$);
select pg_temp.try('op 요청 기간 null → 22023', '22023', $q$ select public.request_platform_access(pg_temp.org('Y'), 'sim', null) $q$);
select pg_temp.as_user('stf_x');
select pg_temp.try('스태프 요청 → 42501', '42501', $q$ select public.request_platform_access(pg_temp.org('X'), 'x', 4) $q$);
reset role;
insert into g5_kv select 'g1', id::text from public.platform_access_grants where organization_id = (select org from g5_org where slot = 'X') and operator_user_id = (select user_id from g5_people where slot = 'op');
grant select on g5_kv to authenticated;
insert into r(step, expect, got)
select 'g1 duration_hours = 4 · requested', '4 requested', duration_hours || ' ' || status
from public.platform_access_grants where id = (select v::uuid from g5_kv where k = 'g1');

---------------------------------------------------------------- 2. 승인 시도(안 되는 사람들)
set local role authenticated;
select pg_temp.as_user('mgr_x');
select pg_temp.try('매니저 승인 → 42501', '42501', $q$ select public.decide_platform_access((select v::uuid from g5_kv where k='g1'), true) $q$);
select pg_temp.as_user('stf_x');
select pg_temp.try('스태프 승인 → 42501', '42501', $q$ select public.decide_platform_access((select v::uuid from g5_kv where k='g1'), true) $q$);
select pg_temp.as_user('admin_y');
select pg_temp.try('다른 회사 어드민 승인 → 42501', '42501', $q$ select public.decide_platform_access((select v::uuid from g5_kv where k='g1'), true) $q$);
select pg_temp.as_user('op');
select pg_temp.try('운영자 본인 승인 → 42501', '42501', $q$ select public.decide_platform_access((select v::uuid from g5_kv where k='g1'), true) $q$);
select pg_temp.as_user('op_admin');
select pg_temp.try('운영자인 X 어드민 승인 → 42501', '42501', $q$ select public.decide_platform_access((select v::uuid from g5_kv where k='g1'), true) $q$);
select pg_temp.as_user('admin_x');
select pg_temp.try('어드민 메모 501자 → 22023', '22023', $q$ select public.decide_platform_access((select v::uuid from g5_kv where k='g1'), true, repeat('a', 501)) $q$);

---------------------------------------------------------------- 3. 승인(X 어드민)
select pg_temp.val('X 어드민 승인 + 메모', 'approved', $q$ select public.decide_platform_access((select v::uuid from g5_kv where k='g1'), true, ' ok note ') $q$);
select pg_temp.val('expires_at = decided_at + 4h', 'true',
  $q$ select (expires_at = decided_at + interval '4 hours')::text from public.platform_access_grants where id = (select v::uuid from g5_kv where k='g1') $q$);
select pg_temp.val('decision_note 저장(앞뒤 공백 지움)', 'ok note',
  $q$ select decision_note from public.platform_access_grants where id = (select v::uuid from g5_kv where k='g1') $q$);
select pg_temp.try('다시 결정 → 22023', '22023', $q$ select public.decide_platform_access((select v::uuid from g5_kv where k='g1'), false) $q$);
reset role;
insert into r(step, expect, got)
select 'audit 승인 한 줄 · duration 4 · has_note true', '1 4 true',
       count(*) || ' ' || max(metadata->>'duration_hours') || ' ' || max(metadata->>'has_note')
from public.audit_logs
where target_id = (select v::uuid from g5_kv where k = 'g1') and action = 'platform_access.approved';
insert into r(step, expect, got)
select 'audit 메모 글은 기록에 없음', 'false', (bool_or(metadata::text like '%ok note%'))::text
from public.audit_logs where target_id = (select v::uuid from g5_kv where k = 'g1');

---------------------------------------------------------------- 4. 읽기 함수
set local role authenticated;
select pg_temp.as_user('op');
select pg_temp.val('op 내 요청 목록 X 1줄 approved', '1 approved',
  $q$ select count(*) || ' ' || max(display_status) from public.ops_list_my_access_grants() where organization_id = pg_temp.org('X') $q$);
select pg_temp.val('op 목록에 회사 이름', 'g5 sim X',
  $q$ select max(organization_name) from public.ops_list_my_access_grants() where organization_id = pg_temp.org('X') $q$);
select pg_temp.as_user('admin_x');
select pg_temp.try('어드민이 ops 목록 → 42501', '42501', $q$ select * from public.ops_list_my_access_grants() $q$);
select pg_temp.val('X 어드민 회사 목록 1줄 · 운영자 이름', '1 g5 sim op',
  $q$ select count(*) || ' ' || max(operator_name) from public.org_support_access_grants(pg_temp.org('X')) $q$);
select pg_temp.as_user('mgr_x');
select pg_temp.try('매니저 회사 목록 → 42501', '42501', $q$ select * from public.org_support_access_grants(pg_temp.org('X')) $q$);
select pg_temp.as_user('admin_y');
select pg_temp.try('Y 어드민이 X 목록 → 42501', '42501', $q$ select * from public.org_support_access_grants(pg_temp.org('X')) $q$);
select pg_temp.as_user('op_admin');
select pg_temp.try('운영자인 X 어드민 회사 목록 → 42501', '42501', $q$ select * from public.org_support_access_grants(pg_temp.org('X')) $q$);

---------------------------------------------------------------- 5. 닫기(운영자 본인)
select pg_temp.as_user('op');
select pg_temp.val('op 닫기', 'revoked', $q$ select public.revoke_platform_access((select v::uuid from g5_kv where k='g1')) $q$);
select pg_temp.val('닫은 뒤 has_platform_access false', 'false', $q$ select public.has_platform_access(pg_temp.org('X'))::text $q$);

---------------------------------------------------------------- 6. 거절 + 이유(Y) · 인자 둘(기본 4)
select pg_temp.val('op 요청 Y(인자 둘 — 기본 4)', 'ok',
  $q$ select case when public.request_platform_access(pg_temp.org('Y'), 'sim y') is not null then 'ok' end $q$);
reset role;
insert into g5_kv select 'g2', id::text from public.platform_access_grants where organization_id = (select org from g5_org where slot = 'Y') and status = 'requested';
insert into r(step, expect, got) select 'g2 기본 기간 4', '4', duration_hours::text from public.platform_access_grants where id = (select v::uuid from g5_kv where k = 'g2');
set local role authenticated;
select pg_temp.as_user('admin_y');
select pg_temp.val('Y 어드민 거절 + 이유', 'denied', $q$ select public.decide_platform_access((select v::uuid from g5_kv where k='g2'), false, 'not now') $q$);
select pg_temp.val('거절 이유 저장 · expires_at 없음', 'not now true',
  $q$ select decision_note || ' ' || (expires_at is null)::text from public.platform_access_grants where id = (select v::uuid from g5_kv where k='g2') $q$);
select pg_temp.as_user('op');
select pg_temp.val('op 목록에서 거절 이유 보임', 'not now',
  $q$ select max(decision_note) from public.ops_list_my_access_grants() where organization_id = pg_temp.org('Y') $q$);

---------------------------------------------------------------- 7. 표시 상태 expired
select pg_temp.val('op 요청 X 기간 1', 'ok',
  $q$ select case when public.request_platform_access(pg_temp.org('X'), 'sim 2', 1) is not null then 'ok' end $q$);
select pg_temp.as_user('admin_x');
select pg_temp.val('X 어드민 승인(기간 1)', 'approved',
  $q$ select public.decide_platform_access((select g.grant_id from public.org_support_access_grants(pg_temp.org('X')) g where g.status = 'requested'), true) $q$);
reset role;
update public.platform_access_grants
   set decided_at = now() - interval '2 hours', expires_at = now() - interval '1 hour'
 where organization_id = (select org from g5_org where slot = 'X') and status = 'approved';
set local role authenticated;
select pg_temp.as_user('op');
select pg_temp.val('지난 승인 → display expired · status approved', 'expired approved',
  $q$ select max(display_status) || ' ' || max(status) from public.ops_list_my_access_grants() where organization_id = pg_temp.org('X') and status = 'approved' $q$);
select pg_temp.val('지난 승인 → has_platform_access false', 'false', $q$ select public.has_platform_access(pg_temp.org('X'))::text $q$);

---------------------------------------------------------------- 8. 기능 켜기/끄기
select pg_temp.as_user('admin_x');
select pg_temp.try('어드민 ops_set_organization_feature → 42501', '42501', $q$ select public.ops_set_organization_feature(pg_temp.org('X'), 'tasks', true) $q$);
select pg_temp.as_user('stf_x');
select pg_temp.try('스태프 ops_set_organization_feature → 42501', '42501', $q$ select public.ops_set_organization_feature(pg_temp.org('X'), 'tasks', true) $q$);
select pg_temp.as_user('op');
select pg_temp.val('op 기능 켬', 'updated', $q$ select public.ops_set_organization_feature(pg_temp.org('X'), 'tasks', true) $q$);
select pg_temp.val('op 같은 값 다시', 'unchanged', $q$ select public.ops_set_organization_feature(pg_temp.org('X'), 'tasks', true) $q$);
select pg_temp.try('op 모르는 키 → 23514', '23514', $q$ select public.ops_set_organization_feature(pg_temp.org('X'), 'nope', true) $q$);
select pg_temp.try('op 없는 회사 → P0002', 'P0002', $q$ select public.ops_set_organization_feature(gen_random_uuid(), 'tasks', true) $q$);
select pg_temp.try('op 표 직접 쓰기 → 42501', '42501',
  $q$ insert into public.organization_features (organization_id, feature_key, enabled) values (pg_temp.org('Y'), 'tasks', true) $q$);
reset role;
insert into r(step, expect, got)
select 'audit 기능 한 줄 · settings · foldy_support · null→true', '1 settings foldy_support null true',
       count(*) || ' ' || max(feature) || ' ' || max(metadata->>'actor_kind') || ' ' || coalesce(max(metadata->>'before'), 'null') || ' ' || max(metadata->>'after')
from public.audit_logs
where organization_id = (select org from g5_org where slot = 'X') and action = 'organization_feature.update';
insert into r(step, expect, got)
select '기능 줄 enabled · updated_by = op', 'true true', f.enabled || ' ' || (f.updated_by = (select user_id from g5_people where slot = 'op'))
from public.organization_features f where f.organization_id = (select org from g5_org where slot = 'X') and f.feature_key = 'tasks';

---------------------------------------------------------------- 9. 시간대 · 통화
set local role authenticated;
select pg_temp.as_user('admin_x');
select pg_temp.try('어드민 ops_set_organization_locale → 42501', '42501', $q$ select public.ops_set_organization_locale(pg_temp.org('X'), 'Asia/Seoul', 'KRW') $q$);
select pg_temp.try('어드민 organizations 직접 시간대 → 42501(트리거)', '42501',
  $q$ update public.organizations set timezone = 'Asia/Seoul' where id = pg_temp.org('X') $q$);
select pg_temp.as_user('op');
select pg_temp.try('op 틀린 시간대 → 22023', '22023', $q$ select public.ops_set_organization_locale(pg_temp.org('X'), 'Mars/Base', 'KRW') $q$);
select pg_temp.try('op 틀린 통화 → 22023', '22023', $q$ select public.ops_set_organization_locale(pg_temp.org('X'), 'Asia/Seoul', 'WON1') $q$);
select pg_temp.val('op 시간대 · 통화 바꿈', 'updated', $q$ select public.ops_set_organization_locale(pg_temp.org('X'), 'Asia/Seoul', 'krw') $q$);
select pg_temp.val('op 같은 값 다시', 'unchanged', $q$ select public.ops_set_organization_locale(pg_temp.org('X'), 'Asia/Seoul', 'KRW') $q$);
reset role;
insert into r(step, expect, got)
select '회사 X 값', 'Asia/Seoul KRW', timezone || ' ' || currency_code from public.organizations where id = (select org from g5_org where slot = 'X');
insert into r(step, expect, got)
select 'audit 시간대 한 줄 · 바뀐 칸 2', '1 2 foldy_support', count(*) || ' ' || max(jsonb_array_length(changes)) || ' ' || max(metadata->>'actor_kind')
from public.audit_logs where organization_id = (select org from g5_org where slot = 'X') and action = 'organization_locale.update';

---------------------------------------------------------------- 10. beds24_sync_locks(R6)
set local role authenticated;
select pg_temp.as_user('op');
select pg_temp.try('운영자 JWT sync_locks 쓰기 → 42501', '42501',
  $q$ insert into public.beds24_sync_locks (name, expires_at) values ('g5-sim-lock', now() + interval '1 minute') $q$);
select pg_temp.try('운영자 JWT sync_locks 읽기 → 42501', '42501', $q$ select count(*) from public.beds24_sync_locks $q$);
select pg_temp.try('운영자 JWT sync_locks 지우기 → 42501', '42501', $q$ delete from public.beds24_sync_locks $q$);
reset role;
set local role service_role;
select pg_temp.try('service role sync_locks 쓰기 ok', 'ok',
  $q$ insert into public.beds24_sync_locks (name, expires_at) values ('g5-sim-lock', now() + interval '1 minute') $q$);
reset role;
insert into r(step, expect, got)
select 'sync_locks 정책 0개', '0', count(*)::text from pg_policies where schemaname = 'public' and tablename = 'beds24_sync_locks';

---------------------------------------------------------------- 10b. 빈 회사 지우기
insert into public.organizations (name, slug, timezone, currency_code, country_code, default_locale)
values ('g5 sim Z', 'g5-sim-z-' || substr(md5(random()::text), 1, 8), 'Asia/Tokyo', 'JPY', 'JP', 'ja');
insert into g5_org (slot, org) select 'Z', id from public.organizations where name = 'g5 sim Z' order by created_at desc limit 1;
set local role authenticated;
select pg_temp.as_user('admin_x');
select pg_temp.try('어드민 ops_delete_empty_organization → 42501', '42501', $q$ select public.ops_delete_empty_organization(pg_temp.org('Z')) $q$);
select pg_temp.as_user('op');
select pg_temp.val('op 직원 있는 회사 지우기 → org_not_empty', 'org_not_empty', $q$ select public.ops_delete_empty_organization(pg_temp.org('X')) $q$);
select pg_temp.val('op 없는 회사 → not_found', 'not_found', $q$ select public.ops_delete_empty_organization(gen_random_uuid()) $q$);
select pg_temp.val('op 빈 회사 지우기 → deleted', 'deleted', $q$ select public.ops_delete_empty_organization(pg_temp.org('Z')) $q$);
reset role;
insert into r(step, expect, got)
select '회사 Z 없어짐 · X 그대로', '0 1', (select count(*) from public.organizations where id = (select org from g5_org where slot = 'Z'))::text
  || ' ' || (select count(*) from public.organizations where id = (select org from g5_org where slot = 'X'))::text;

---------------------------------------------------------------- 11. anon
set local role anon;
select pg_temp.try('anon request → 42501', '42501', $q$ select public.request_platform_access(gen_random_uuid(), 'x', 4) $q$);
select pg_temp.try('anon ops_set_organization_feature → 42501', '42501', $q$ select public.ops_set_organization_feature(gen_random_uuid(), 'tasks', true) $q$);
select pg_temp.try('anon org_support_access_grants → 42501', '42501', $q$ select * from public.org_support_access_grants(gen_random_uuid()) $q$);
select pg_temp.try('anon ops_delete_empty_organization → 42501', '42501', $q$ select public.ops_delete_empty_organization(gen_random_uuid()) $q$);
reset role;

select n, step, expect, got, (expect = got) as ok from r order by n;
select 'summary' as info, count(*) filter (where expect = got) as pass, count(*) filter (where expect <> got) as fail from r;

rollback;
