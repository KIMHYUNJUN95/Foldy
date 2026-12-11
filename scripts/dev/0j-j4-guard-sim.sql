-- 0-J J4 공지 대상 · 요청 사진 · 회사 정보 정책 시뮬레이션 — **로컬 전용 · 끝에 rollback**(아무것도 남기지 않는다). 운영 DB 에서 돌리지 않는다.
-- 202612170101_j4_rls_capabilities.sql **적용 뒤** 돌린다. 새 회사를 만들어 회사 이름 · id 에 기대지 않는다(규칙 11). 사람 이름 · 메일은 읽지 않는다.
--
-- 회사 X: 팀 field_t(현장) · office_t(사무). 사람(역할 / 단계 / 팀 / 고용 형태 이력):
--   adm owner/admin/office_t · mgr field_manager/manager/field_t · st staff/staff/field_t(이력 없음 → salaried)
--   pt part_time_staff/staff/field_t(이력 없음 → hourly) · st_h staff/staff/field_t(이력 hourly) · pt_s part_time_staff/staff/field_t(이력 salaried)
-- 회사 Z: outsider owner/admin(다른 회사).
-- 공지(회사 X, 모두 발행 — draft 만 빼고):
--   a_all 모두(target_roles 빈 목록 — 운영 Demo 공지 7개와 같은 모양) · a_all_draft 모두 · 빈 목록 · 초안 · a_admin 단계 admin · a_hourly 단계 staff + hourly(팝업 켬) · a_field 팀 field_t · a_and 단계 staff + 팀 office_t(아무도 아님)
--   a_old target_roles {part_time_staff} 만 넣음(예전 앱 — 호환 트리거가 staff + hourly 로 채움) · a_draft 단계 staff · 초안
--
-- 기대(로컬 2026-12-11):
--   m0 md5(SQL 옮김 규칙) = 748a75387b063122968cbccf9a02af1a (= src/lib/announcement-target.ts announcementTargetCanonical)
--   v_adm 4(a_all · a_all_draft · a_admin · a_draft — 초안은 announcement.manage) · v_mgr 4(a_all · a_all_draft · a_field · a_draft)
--   v_st 2(a_all · a_field)
--   v_pt 4(a_all · a_hourly · a_field · a_old) · v_st_h 4(이력 hourly — 역할과 상관없이) · v_pt_s 2(이력 salaried)
--   v_out 0(다른 회사) · v_anon 42501(anon 은 platform_access_organization_ids 실행 권한 없음 — J4 전과 같음)
--   e_all_adm · e_all_mgr · e_all_st · e_all_pt · e_all_st_h · e_all_pt_s 모두 1 · e_all_out 0
--     (「전체」 + 빈 target_roles = 예전에도 모든 활성 멤버 — J4 뒤에도 같은 사람)
--   e_draft_st 0 · e_draft_mgr 1(빈 목록 초안 — 쓴 사람 · 공지 관리 권한만, J4 전과 같은 식)
--   c_vis_pt 0 · c_vis_st 0(댓글 없음 — 읽기 정책 식만 돈다)
--   w_read_pt rows 1 · w_read_st 42501 · w_cmt_pt rows 1 · w_cmt_st 42501 · w_pop_pt rows 1 · w_pop_st 42501 · w_read_out 42501
--   w_ann_st 42501(스태프는 공지 쓰기 권한 없음)
--   k_team_other 23514(다른 회사 팀) · k_empty 23514(대상 지정인데 셋 다 빔) · k_emp_bad 23514(고용 형태 값) · k_compat_staff staff|salaried → k_compat staff|hourly(target_roles 만 고치면 다시 채움)
--   f_emp_direct 42501(member_employment_type 은 API 역할이 못 부름) · f_target_anon 42501(anon 은 is_announcement_target 실행 권한 없음)
--   f_map_anon 42501(옮김 함수도 anon 실행 권한 없음) · f_map_auth rows 1 · f_map_auth_value staff(authenticated 는 실행 — 호환 트리거가 쓴다)
--   o_upd_adm rows 0(회사 정보 직접 고치기 — 정책이 없어 0행) · o_upd_out rows 0
--   s_up_pt rows 1(board-posts) · s_up_bug 42501(목록 밖 폴더) · s_up_out 42501(다른 회사 경로) · s_up_anon 42501
-- 실행: docker exec -i <supabase_db 컨테이너> psql -U postgres -X -v ON_ERROR_STOP=1 < scripts/dev/0j-j4-guard-sim.sql

begin;

create temp table j4_people (slot text primary key, user_id uuid);
create temp table j4_org (slot text primary key, org uuid);
create temp table j4_ann (slot text primary key, id uuid);
create temp table j4_result (case_id text primary key, result text);
grant all on j4_people, j4_org, j4_ann, j4_result to authenticated, anon, service_role;

-- m0: SQL 옮김 규칙 = TS (역할 순서는 src/config/roles.ts organizationRoles)
insert into j4_result
select 'm0', md5(string_agg(line, E'\n' order by mask))
from (
  select mask,
         array_to_string(roles, ',') || '>'
           || array_to_string(public.announcement_target_tiers_from_roles(roles::public.organization_role[])::text[], ',') || '|'
           || array_to_string(public.announcement_target_employment_from_roles(roles::public.organization_role[]), ',') as line
  from (
    select mask, array(select r from unnest(array['owner', 'senior_managing_director', 'office_admin', 'cs_staff', 'field_manager',
                                                  'staff', 'part_time_staff']) with ordinality as t(r, i)
                       where (mask & (1 << (i::int - 1))) <> 0 order by i) as roles
    from generate_series(1, 127) as mask
  ) s
) l;

insert into j4_people (slot, user_id)
select s, gen_random_uuid() from unnest(array['adm', 'mgr', 'st', 'pt', 'st_h', 'pt_s', 'outsider']) as s;

insert into auth.users (id, aud, role, email)
select user_id, 'authenticated', 'authenticated', 'j4-sim-' || slot || '-' || substr(user_id::text, 1, 8) || '@example.invalid'
from j4_people;

insert into public.profiles (id, name, phone_number)
select p.user_id, 'j4 sim ' || p.slot, '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0')
from j4_people p;

with o as (
  insert into public.organizations (name, slug, timezone, currency_code, country_code, default_locale)
  values ('j4 sim X', 'j4-sim-x-' || substr(md5(random()::text), 1, 8), 'Asia/Tokyo', 'JPY', 'JP', 'ja'),
         ('j4 sim Z', 'j4-sim-z-' || substr(md5(random()::text), 1, 8), 'America/Los_Angeles', 'USD', 'US', 'en')
  returning id, name
)
insert into j4_org (slot, org) select right(name, 1), id from o;

insert into public.teams (organization_id, name, kind)
values ((select org from j4_org where slot = 'X'), 'field_t', 'field'),
       ((select org from j4_org where slot = 'X'), 'office_t', 'office'),
       ((select org from j4_org where slot = 'Z'), 'z_t', 'field');

insert into public.memberships (organization_id, user_id, role, status, tier, team_id)
select (select org from j4_org where slot = v.org), p.user_id, v.role::public.organization_role, 'active', v.tier::public.org_tier,
       (select t.id from public.teams t where t.organization_id = (select org from j4_org where slot = v.org) and t.name = v.team)
from (values ('X', 'adm', 'owner', 'admin', 'office_t'),
             ('X', 'mgr', 'field_manager', 'manager', 'field_t'),
             ('X', 'st', 'staff', 'staff', 'field_t'),
             ('X', 'pt', 'part_time_staff', 'staff', 'field_t'),
             ('X', 'st_h', 'staff', 'staff', 'field_t'),
             ('X', 'pt_s', 'part_time_staff', 'staff', 'field_t'),
             ('Z', 'outsider', 'owner', 'admin', 'z_t')) as v(org, slot, role, tier, team)
join j4_people p on p.slot = v.slot;

-- 고용 형태 이력: st_h 는 역할이 staff 지만 시급, pt_s 는 역할이 아르바이트지만 월급(이력이 이긴다)
insert into public.employment_type_history (organization_id, user_id, employment_type, effective_from, created_by_user_id)
select (select org from j4_org where slot = 'X'), p.user_id, v.t, current_date - 30, (select user_id from j4_people where slot = 'adm')
from (values ('st_h', 'hourly'), ('pt_s', 'salaried')) as v(slot, t)
join j4_people p on p.slot = v.slot;

-- 공지(서비스 쪽으로 넣는다 — 대상 칸 직접)
create function pg_temp.j4_ann_new(p_slot text, p_status text, p_tiers text[], p_emp text[], p_teams text[], p_roles text[], p_popup boolean)
returns void language plpgsql as $f$
declare
  v_org uuid := (select org from j4_org where slot = 'X');
  v_id uuid;
begin
  insert into public.announcements (organization_id, title, content, created_by_user_id, target_scope, target_roles,
                                    target_tiers, target_employment_types, target_team_ids, status, published_at, show_popup_on_app_open)
  values (v_org, 'j4 ' || p_slot, 'x', (select user_id from j4_people where slot = 'adm'),
          case when p_tiers is null then 'everyone' else 'roles' end::public.announcement_target_scope,
          coalesce(p_roles, '{}')::public.organization_role[],
          coalesce(p_tiers, '{}')::public.org_tier[], coalesce(p_emp, '{}'),
          coalesce((select array_agg(t.id) from public.teams t where t.organization_id = v_org and t.name = any (p_teams)), '{}'),
          p_status::public.announcement_status, case when p_status = 'published' then now() end, p_popup)
  returning id into v_id;
  insert into j4_ann values (p_slot, v_id);
end;
$f$;

select pg_temp.j4_ann_new('a_all', 'published', null, null, null, null, false);
select pg_temp.j4_ann_new('a_all_draft', 'draft', null, null, null, null, false);
select pg_temp.j4_ann_new('a_admin', 'published', array['admin'], null, null, array['owner'], false);
select pg_temp.j4_ann_new('a_hourly', 'published', array['staff'], array['hourly'], null, array['part_time_staff'], true);
select pg_temp.j4_ann_new('a_field', 'published', '{}', null, array['field_t'], array['staff'], false);
select pg_temp.j4_ann_new('a_and', 'published', array['staff'], null, array['office_t'], array['staff'], false);
select pg_temp.j4_ann_new('a_old', 'published', '{}', null, null, array['part_time_staff'], false);
select pg_temp.j4_ann_new('a_draft', 'draft', array['staff'], null, null, array['staff'], false);

create function pg_temp.j4_try(p_case text, p_sql text) returns void language plpgsql as $f$
declare v_out text;
begin
  begin
    execute p_sql;
    v_out := 'ok';
  exception when others then
    v_out := sqlstate || ' ' || sqlerrm;
  end;
  insert into j4_result values (p_case, v_out);
end;
$f$;

create function pg_temp.j4_as(p_case text, p_slot text, p_role text, p_sql text) returns void language plpgsql as $f$
declare
  v_uid uuid := case when p_role = 'anon' then null else (select user_id from j4_people where slot = p_slot) end;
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
  insert into j4_result values (p_case, v_out);
end;
$f$;

-- 같은 식으로 「보이는 공지 수」를 값으로 남긴다(행 수가 아니라 count)
create function pg_temp.j4_count(p_case text, p_slot text, p_role text, p_sql text) returns void language plpgsql as $f$
declare
  v_uid uuid := case when p_role = 'anon' then null else (select user_id from j4_people where slot = p_slot) end;
  v_n bigint;
  v_out text;
begin
  begin
    perform set_config('request.jwt.claims', case when p_role = 'anon' then json_build_object('role', 'anon')::text
                                                  else json_build_object('sub', v_uid, 'role', 'authenticated')::text end, true);
    perform set_config('request.jwt.claim.sub', coalesce(v_uid::text, ''), true);
    execute format('set local role %I', p_role);
    execute p_sql into v_n;
    v_out := v_n::text;
  exception when others then
    v_out := sqlstate || ' ' || sqlerrm;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  insert into j4_result values (p_case, v_out);
end;
$f$;

-- 읽기 — 회사 X 공지 수
select pg_temp.j4_count('v_' || s, s, 'authenticated',
  format('select count(*) from public.announcements where organization_id = %L', (select org from j4_org where slot = 'X')))
from unnest(array['adm', 'mgr', 'st', 'pt', 'st_h', 'pt_s']) as s;
select pg_temp.j4_count('v_out', 'outsider', 'authenticated',
  format('select count(*) from public.announcements where organization_id = %L', (select org from j4_org where slot = 'X')));
select pg_temp.j4_count('v_anon', 'adm', 'anon',
  format('select count(*) from public.announcements where organization_id = %L', (select org from j4_org where slot = 'X')));
-- 「전체」 + 빈 target_roles — 사람마다 a_all 이 보이는가(발행) · a_all_draft(초안)
select pg_temp.j4_count('e_all_' || s, s, 'authenticated',
  format('select count(*) from public.announcements where id = %L', (select id from j4_ann where slot = 'a_all')))
from unnest(array['adm', 'mgr', 'st', 'pt', 'st_h', 'pt_s']) as s;
select pg_temp.j4_count('e_all_out', 'outsider', 'authenticated',
  format('select count(*) from public.announcements where id = %L', (select id from j4_ann where slot = 'a_all')));
select pg_temp.j4_count('e_draft_' || s, s, 'authenticated',
  format('select count(*) from public.announcements where id = %L', (select id from j4_ann where slot = 'a_all_draft')))
from unnest(array['st', 'mgr']) as s;
select pg_temp.j4_count('c_vis_pt', 'pt', 'authenticated', 'select count(*) from public.announcement_comments');
select pg_temp.j4_count('c_vis_st', 'st', 'authenticated', 'select count(*) from public.announcement_comments');

-- 쓰기 — 읽음 · 댓글 · 팝업 닫기
select pg_temp.j4_as('w_read_' || s, s, 'authenticated', format(
  'insert into public.announcement_reads (announcement_id, organization_id, user_id) values (%L, %L, %L)',
  (select id from j4_ann where slot = 'a_hourly'), (select org from j4_org where slot = 'X'), (select user_id from j4_people where slot = s)))
from unnest(array['pt', 'st']) as s;
select pg_temp.j4_as('w_read_out', 'outsider', 'authenticated', format(
  'insert into public.announcement_reads (announcement_id, organization_id, user_id) values (%L, %L, %L)',
  (select id from j4_ann where slot = 'a_all'), (select org from j4_org where slot = 'X'), (select user_id from j4_people where slot = 'outsider')));
select pg_temp.j4_as('w_cmt_' || s, s, 'authenticated', format(
  'insert into public.announcement_comments (announcement_id, organization_id, user_id, content) values (%L, %L, %L, ''hi'')',
  (select id from j4_ann where slot = 'a_old'), (select org from j4_org where slot = 'X'), (select user_id from j4_people where slot = s)))
from unnest(array['pt', 'st']) as s;
select pg_temp.j4_as('w_pop_' || s, s, 'authenticated', format(
  'insert into public.announcement_popup_dismissals (announcement_id, organization_id, user_id, hide_until) values (%L, %L, %L, now() + interval ''1 day'')',
  (select id from j4_ann where slot = 'a_hourly'), (select org from j4_org where slot = 'X'), (select user_id from j4_people where slot = s)))
from unnest(array['pt', 'st']) as s;
select pg_temp.j4_as('w_ann_st', 'st', 'authenticated', format(
  'insert into public.announcements (organization_id, title, content, created_by_user_id) values (%L, ''x'', ''x'', %L)',
  (select org from j4_org where slot = 'X'), (select user_id from j4_people where slot = 'st')));

-- 확인 · 트리거(서비스 쪽)
select pg_temp.j4_try('k_team_other', format(
  'update public.announcements set target_team_ids = array[%L]::uuid[] where id = %L',
  (select id from public.teams where name = 'z_t' and organization_id = (select org from j4_org where slot = 'Z')), (select id from j4_ann where slot = 'a_field')));
select pg_temp.j4_try('k_empty', format(
  'update public.announcements set target_tiers = ''{}'', target_employment_types = ''{}'', target_team_ids = ''{}'' where id = %L',
  (select id from j4_ann where slot = 'a_admin')));
select pg_temp.j4_try('k_emp_bad', format(
  'update public.announcements set target_employment_types = array[''contract''] where id = %L', (select id from j4_ann where slot = 'a_hourly')));
update public.announcements set target_roles = array['staff']::public.organization_role[] where id = (select id from j4_ann where slot = 'a_old');
insert into j4_result
select 'k_compat_staff', array_to_string(target_tiers::text[], ',') || '|' || array_to_string(target_employment_types, ',')
from public.announcements where id = (select id from j4_ann where slot = 'a_old');
update public.announcements set target_roles = array['part_time_staff']::public.organization_role[] where id = (select id from j4_ann where slot = 'a_old');
insert into j4_result
select 'k_compat', array_to_string(target_tiers::text[], ',') || '|' || array_to_string(target_employment_types, ',')
from public.announcements where id = (select id from j4_ann where slot = 'a_old');

-- 함수 권한
select pg_temp.j4_as('f_emp_direct', 'st', 'authenticated', format('select public.member_employment_type(%L, %L, current_date)',
  (select org from j4_org where slot = 'X'), (select user_id from j4_people where slot = 'st')));
select pg_temp.j4_count('f_target_anon', 'adm', 'anon', format(
  'select count(*) filter (where public.is_announcement_target(%L, ''roles'', array[''admin'']::public.org_tier[], ''{}'', ''{}''))',
  (select org from j4_org where slot = 'X')));

select pg_temp.j4_count('f_map_anon', 'adm', 'anon',
  'select cardinality(public.announcement_target_tiers_from_roles(array[''staff'']::public.organization_role[]))');
select pg_temp.j4_as('f_map_auth', 'st', 'authenticated',
  'create temp table if not exists j4_map_out as select array_to_string(public.announcement_target_tiers_from_roles(array[''staff'']::public.organization_role[])::text[], '','') as v');
insert into j4_result select 'f_map_auth_value', v from j4_map_out;

-- 회사 정보 직접 고치기(정책을 지웠다 — 0행)
select pg_temp.j4_as('o_upd_adm', 'adm', 'authenticated', format('update public.organizations set name = name where id = %L', (select org from j4_org where slot = 'X')));
select pg_temp.j4_as('o_upd_out', 'outsider', 'authenticated', format('update public.organizations set name = name where id = %L', (select org from j4_org where slot = 'Z')));

-- 요청 사진 올리기
select pg_temp.j4_as('s_up_pt', 'pt', 'authenticated', format(
  'insert into storage.objects (bucket_id, name, owner_id) values (''request-images'', %L, %L)',
  (select org from j4_org where slot = 'X') || '/board-posts/' || gen_random_uuid() || '/photo.jpg', (select user_id from j4_people where slot = 'pt')));
select pg_temp.j4_as('s_up_bug', 'pt', 'authenticated', format(
  'insert into storage.objects (bucket_id, name, owner_id) values (''request-images'', %L, %L)',
  (select org from j4_org where slot = 'X') || '/bug-reports/' || gen_random_uuid() || '/photo.jpg', (select user_id from j4_people where slot = 'pt')));
select pg_temp.j4_as('s_up_out', 'outsider', 'authenticated', format(
  'insert into storage.objects (bucket_id, name, owner_id) values (''request-images'', %L, %L)',
  (select org from j4_org where slot = 'X') || '/board-posts/' || gen_random_uuid() || '/photo.jpg', (select user_id from j4_people where slot = 'outsider')));
select pg_temp.j4_as('s_up_anon', 'adm', 'anon', format(
  'insert into storage.objects (bucket_id, name) values (''request-images'', %L)',
  (select org from j4_org where slot = 'X') || '/board-posts/' || gen_random_uuid() || '/photo.jpg'));

select case_id, left(result, 90) as result from j4_result order by case_id;

rollback;
