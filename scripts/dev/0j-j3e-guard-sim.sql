-- 0-J J3e 근무 조건 · 소속 지점 제약 · RLS · 지킴 트리거 시뮬레이션 — **로컬 전용 · 끝에 rollback**(아무것도 남기지 않는다). 운영 DB 에서 돌리지 않는다.
-- 202612160101_j3e_work_conditions.sql **적용 뒤** 돌린다. 빈 새 회사(규칙 11)를 만들어 회사 이름 · id 에 기대지 않는다. 사람 이름 · 메일은 읽지 않는다.
-- 미리 채우기(백필)는 없다 — 회사 기본 줄은 시뮬레이션이 어드민처럼 직접 넣는다.
--
-- 회사 X: 팀 field_t(현장) · office_t(사무), 지점 site x · site x2. 사람(역할 / 단계 / 팀):
--   boss owner/admin/office_t · lead field_manager/manager/field_t · pt_field part_time_staff/staff/field_t · pt_office · st_none · cs_office · lead2
-- 회사 Y: 멤버 없음(빈 회사). 회사 Z: 지점 site z(다른 회사 지점 막기 확인용) · 멤버 outsider.
--
-- 기대(로컬 2026-12-10):
--   c1 같은 회사 지점 줄 ok · c2 다른 회사 지점 → 23503 · c3 회사 기본 줄 중복 → 23505 · c4 지점 줄 중복 → 23505
--   h1 서비스 키로 소속 지점(같은 회사) ok · h2 다른 회사 지점을 소속 지점으로 → 23503
--   h3 로그인 사용자(스태프)가 자기 멤버십 소속 지점 고치기 → 42501(memberships UPDATE 권한 없음 — 앱 쓰기는 서버 액션 · 서비스 키뿐)
--   h4 로그인 매니저도 직접 고치기 → 42501(같은 이유 — 서버 액션으로만)
--   ↓ 트리거만 따로 보려고 이 거래 안에서 잠깐 UPDATE 권한 · 정책을 열어 둔다(rollback 으로 사라짐)
--   h5 스태프가 자기 소속 지점 → 42501 「home_site_id can only be changed with work_conditions.manage」 · h6 스태프가 남의 것 → 같은 42501
--   h7 어드민(work_conditions.manage) → rows 1 · h8 스태프가 소속 지점 말고 다른 칸(status 를 같은 값으로)만 쓰면 트리거가 막지 않음 → rows 1
--   c5 지점 site x 를 지우면: 그 지점 근무 조건 줄 0 · 소속 지점이던 사람은 빈 칸(멤버십은 남음) · c6 남은 사람 수 그대로
--   r1 X 스태프 읽기 2 · r2 X 스태프 넣기 → 42501 · r3 X 매니저 고치기 rows 1 · r4 Z 멤버가 X 읽기 rows 0 · r5 anon 읽기 → 42501 ·
--   r6 X 스태프 고치기 rows 0(정책이 줄을 숨김) · r7 X 어드민 지우기 ok
-- 실행: docker exec -i <supabase_db 컨테이너> psql -U postgres -X -v ON_ERROR_STOP=1 < scripts/dev/0j-j3e-guard-sim.sql

begin;

create temp table j3e_people (slot text primary key, user_id uuid);
create temp table j3e_org (slot text primary key, org uuid);
create temp table j3e_result (case_id text primary key, result text);
grant all on j3e_people, j3e_org, j3e_result to authenticated, anon, service_role;

insert into j3e_people (slot, user_id)
select s, gen_random_uuid()
from unnest(array['boss', 'lead', 'pt_field', 'pt_office', 'st_none', 'cs_office', 'lead2', 'outsider']) as s;

insert into auth.users (id, aud, role, email)
select user_id, 'authenticated', 'authenticated', 'j3e-sim-' || slot || '-' || substr(user_id::text, 1, 8) || '@example.invalid'
from j3e_people;

insert into public.profiles (id, name, phone_number)
select p.user_id, 'j3e sim ' || p.slot, '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0')
from j3e_people p;

with o as (
  insert into public.organizations (name, slug, timezone, currency_code, country_code, default_locale)
  values ('j3e sim X', 'j3e-sim-x-' || substr(md5(random()::text), 1, 8), 'Asia/Tokyo', 'JPY', 'JP', 'ja'),
         ('j3e sim Y', 'j3e-sim-y-' || substr(md5(random()::text), 1, 8), 'Asia/Tokyo', 'JPY', 'JP', 'ja'),
         ('j3e sim Z', 'j3e-sim-z-' || substr(md5(random()::text), 1, 8), 'Asia/Tokyo', 'JPY', 'JP', 'ja')
  returning id, name
)
insert into j3e_org (slot, org) select right(name, 1), id from o;

insert into public.teams (organization_id, name, kind)
values ((select org from j3e_org where slot = 'X'), 'field_t', 'field'),
       ((select org from j3e_org where slot = 'X'), 'office_t', 'office');

insert into public.memberships (organization_id, user_id, role, status, tier, team_id)
select (select org from j3e_org where slot = 'X'), p.user_id, v.role::public.organization_role, 'active', v.tier::public.org_tier,
       (select t.id from public.teams t where t.organization_id = (select org from j3e_org where slot = 'X') and t.name = v.team)
from (values ('boss', 'owner', 'admin', 'office_t'),
             ('lead', 'field_manager', 'manager', 'field_t'),
             ('pt_field', 'part_time_staff', 'staff', 'field_t'),
             ('pt_office', 'part_time_staff', 'staff', 'office_t'),
             ('st_none', 'staff', 'staff', null),
             ('cs_office', 'cs_staff', 'staff', 'office_t'),
             ('lead2', 'field_manager', 'staff', 'field_t')) as v(slot, role, tier, team)
join j3e_people p on p.slot = v.slot;

-- memberships_default_team 트리거가 넣을 때 팀을 채우므로, 「팀 없음」은 넣은 뒤 비운다.
update public.memberships set team_id = null where user_id = (select user_id from j3e_people where slot = 'st_none');

insert into public.memberships (organization_id, user_id, role, status, tier)
select (select org from j3e_org where slot = 'Z'), user_id, 'staff', 'active', 'staff' from j3e_people where slot = 'outsider';

insert into public.attendance_sites (organization_id, name, latitude, longitude)
values ((select org from j3e_org where slot = 'X'), 'site x', 35.6, 139.7),
       ((select org from j3e_org where slot = 'X'), 'site x2', 35.6, 139.7),
       ((select org from j3e_org where slot = 'Z'), 'site z', 35.6, 139.7);

-- 미리 채우기는 없다 — 시뮬레이션은 어드민이 넣은 것처럼 회사 기본 줄을 직접 넣는다(제약 · RLS 확인용).
insert into public.work_conditions (organization_id, site_id, team_kind, first_start_time)
values ((select org from j3e_org where slot = 'X'), null, 'field', '09:45'),
       ((select org from j3e_org where slot = 'X'), null, 'office', '09:00');


-- 제약
create function pg_temp.j3e_try(p_case text, p_sql text) returns void language plpgsql as $f$
begin
  begin
    execute p_sql;
    insert into j3e_result values (p_case, 'ok');
  exception when others then
    insert into j3e_result values (p_case, sqlstate || ' ' || sqlerrm);
  end;
end;
$f$;

select pg_temp.j3e_try('c1', format(
  'insert into public.work_conditions (organization_id, site_id, team_kind, first_start_time) values (%L, %L, ''field'', ''08:30'')',
  (select org from j3e_org where slot = 'X'), (select id from public.attendance_sites where name = 'site x' and organization_id = (select org from j3e_org where slot = 'X'))));
select pg_temp.j3e_try('c2', format(
  'insert into public.work_conditions (organization_id, site_id, team_kind, first_start_time) values (%L, %L, ''office'', ''08:30'')',
  (select org from j3e_org where slot = 'X'), (select id from public.attendance_sites where name = 'site z' and organization_id = (select org from j3e_org where slot = 'Z'))));
select pg_temp.j3e_try('c3', format(
  'insert into public.work_conditions (organization_id, site_id, team_kind, first_start_time) values (%L, null, ''field'', ''08:00'')',
  (select org from j3e_org where slot = 'X')));
select pg_temp.j3e_try('c4', format(
  'insert into public.work_conditions (organization_id, site_id, team_kind, first_start_time) values (%L, %L, ''field'', ''08:00'')',
  (select org from j3e_org where slot = 'X'), (select id from public.attendance_sites where name = 'site x' and organization_id = (select org from j3e_org where slot = 'X'))));

-- RLS — 실제 역할로
create function pg_temp.j3e_as(p_case text, p_slot text, p_role text, p_sql text) returns void language plpgsql as $f$
declare
  v_uid uuid := (select user_id from j3e_people where slot = p_slot);
  v_n bigint;
  v_out text;
begin
  begin
    perform set_config('request.jwt.claims', case when p_role = 'anon' then json_build_object('role', 'anon')::text
                                                  else json_build_object('sub', v_uid, 'role', 'authenticated')::text end, true);
    perform set_config('request.jwt.claim.sub', coalesce(v_uid::text, ''), true);
    execute format('set local role %I', p_role);
    execute p_sql;
    get diagnostics v_n = row_count;
    v_out := 'rows ' || v_n;
  exception when others then
    v_out := sqlstate || ' ' || sqlerrm;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  insert into j3e_result values (p_case, v_out);
end;
$f$;


-- 소속 지점(memberships.home_site_id)
select pg_temp.j3e_try('h1', format('set local role service_role; update public.memberships set home_site_id = %L where organization_id = %L and user_id = %L',
  (select id from public.attendance_sites where name = 'site x' and organization_id = (select org from j3e_org where slot = 'X')), (select org from j3e_org where slot = 'X'), (select user_id from j3e_people where slot = 'pt_field')));
reset role;
select pg_temp.j3e_try('h2', format('update public.memberships set home_site_id = %L where organization_id = %L and user_id = %L',
  (select id from public.attendance_sites where name = 'site z' and organization_id = (select org from j3e_org where slot = 'Z')), (select org from j3e_org where slot = 'X'), (select user_id from j3e_people where slot = 'pt_office')));
select pg_temp.j3e_as('h3', 'pt_field', 'authenticated', format(
  'update public.memberships set home_site_id = %L where organization_id = %L and user_id = %L', (select id from public.attendance_sites where name = 'site x2' and organization_id = (select org from j3e_org where slot = 'X')), (select org from j3e_org where slot = 'X'), (select user_id from j3e_people where slot = 'pt_field')));
select pg_temp.j3e_as('h4', 'lead', 'authenticated', format(
  'update public.memberships set home_site_id = %L where organization_id = %L and user_id = %L', (select id from public.attendance_sites where name = 'site x2' and organization_id = (select org from j3e_org where slot = 'X')), (select org from j3e_org where slot = 'X'), (select user_id from j3e_people where slot = 'pt_office')));

-- 트리거만 따로 — 이 거래 안에서만 UPDATE 권한 · 정책을 연다(rollback).
grant update (home_site_id, status) on public.memberships to authenticated;
create policy j3e_sim_open_update on public.memberships for update to authenticated using (true) with check (true);
select pg_temp.j3e_as('h5', 'pt_field', 'authenticated', format(
  'update public.memberships set home_site_id = %L where organization_id = %L and user_id = %L', (select id from public.attendance_sites where name = 'site x2' and organization_id = (select org from j3e_org where slot = 'X')), (select org from j3e_org where slot = 'X'), (select user_id from j3e_people where slot = 'pt_field')));
select pg_temp.j3e_as('h6', 'pt_field', 'authenticated', format(
  'update public.memberships set home_site_id = %L where organization_id = %L and user_id = %L', (select id from public.attendance_sites where name = 'site x2' and organization_id = (select org from j3e_org where slot = 'X')), (select org from j3e_org where slot = 'X'), (select user_id from j3e_people where slot = 'pt_office')));
select pg_temp.j3e_as('h7', 'boss', 'authenticated', format(
  'update public.memberships set home_site_id = %L where organization_id = %L and user_id = %L', (select id from public.attendance_sites where name = 'site x' and organization_id = (select org from j3e_org where slot = 'X')), (select org from j3e_org where slot = 'X'), (select user_id from j3e_people where slot = 'pt_office')));
select pg_temp.j3e_as('h8', 'pt_field', 'authenticated', format(
  'update public.memberships set status = status where organization_id = %L and user_id = %L', (select org from j3e_org where slot = 'X'), (select user_id from j3e_people where slot = 'pt_field')));
drop policy j3e_sim_open_update on public.memberships;
revoke update (home_site_id, status) on public.memberships from authenticated;

select pg_temp.j3e_as('r1', 'pt_field', 'authenticated', format(
  'select 1 from public.work_conditions where organization_id = %L and site_id is null', (select org from j3e_org where slot = 'X')));
select pg_temp.j3e_as('r2', 'pt_field', 'authenticated', format(
  'insert into public.work_conditions (organization_id, site_id, team_kind, first_start_time) values (%L, %L, ''office'', ''08:00'')',
  (select org from j3e_org where slot = 'X'), (select id from public.attendance_sites where name = 'site x')));
select pg_temp.j3e_as('r3', 'lead', 'authenticated', format(
  'update public.work_conditions set first_start_time = ''10:00'' where organization_id = %L and site_id is null and team_kind = ''field''',
  (select org from j3e_org where slot = 'X')));
select pg_temp.j3e_as('r4', 'outsider', 'authenticated', format(
  'select 1 from public.work_conditions where organization_id = %L', (select org from j3e_org where slot = 'X')));
select pg_temp.j3e_as('r5', null, 'anon', 'select 1 from public.work_conditions');
select pg_temp.j3e_as('r6', 'pt_field', 'authenticated', format(
  'update public.work_conditions set first_start_time = ''07:00'' where organization_id = %L', (select org from j3e_org where slot = 'X')));
select pg_temp.j3e_as('r7', 'boss', 'authenticated', format(
  'delete from public.work_conditions where organization_id = %L and site_id is not null', (select org from j3e_org where slot = 'X')));


-- c5 · c6: 지점을 지우면 그 지점 근무 조건 줄은 지워지고, 소속 지점은 빈 칸(멤버십은 남는다).
select pg_temp.j3e_try('c5_setup', format(
  'insert into public.work_conditions (organization_id, site_id, team_kind, first_start_time) values (%L, %L, ''field'', ''08:30'')',
  (select org from j3e_org where slot = 'X'), (select id from public.attendance_sites where name = 'site x' and organization_id = (select org from j3e_org where slot = 'X'))));
create temp table j3e_before_delete as select count(*) as n from public.memberships where organization_id = (select org from j3e_org where slot = 'X');
delete from public.attendance_sites where name = 'site x' and organization_id = (select org from j3e_org where slot = 'X');
insert into j3e_result values
  ('c5', (select count(*)::text from public.work_conditions where organization_id = (select org from j3e_org where slot = 'X') and site_id is not null) || ' site rows left · '
         || (select count(*)::text from public.memberships where organization_id = (select org from j3e_org where slot = 'X') and home_site_id is not null) || ' home sites left'),
  ('c6', (select count(*)::text from public.memberships where organization_id = (select org from j3e_org where slot = 'X')) || ' members (before ' || (select n::text from j3e_before_delete) || ')');

select case_id, result from j3e_result order by case_id;

rollback;
