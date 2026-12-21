-- 0-D ⑤ S3-1 건물 체크인 칸 확인 — **로컬 전용 · 끝에 rollback**(아무것도 남기지 않는다). 운영 DB 에서 돌리지 않는다.
-- 202701230101_buildings_checkin_columns.sql **적용 뒤** 돌린다. 새 회사 둘을 만들어 회사 이름 · id 에 기대지 않는다(규칙 11).
-- 건물 이름은 가짜(어느 회사 것도 아님).
--
-- 회사 X: 건물 maple · birch, 구성원 mem(활성). 회사 Z: 건물 maple(같은 건물 키), 구성원 out.
--
-- 기대(로컬 2026-12-21):
--   d_default_format true(새 줄의 무작위 id 가 10자 16진수) · d_default_distinct 3(세 줄 모두 다름) · d_defaults false|{}|{}
--   u_same_key_two_orgs ok(같은 건물 키를 두 회사가 쓴다 — 링크 id 는 서로 다름)
--   u_link_taken_other_org 23505(다른 회사가 쓰는 링크 id) · u_link_taken_same_org 23505 · u_regenerate ok(다시 만들기 = UPDATE 하나)
--   f_upper 23514 · f_short 23514 · f_lead_dash 23514 · f_slash 23514 · f_long 23514 · f_null 23502 · f_ok_key ok(`maple_house-2`)
--   a_array 23514 · a_number_value 23514 · a_empty_value 23514 · a_long_value 23514 · a_empty_key 23514 · a_201_keys 23514
--   a_scalar_string 23514 · a_scalar_number 23514 · a_json_null 23514(객체가 아닌 값 — jsonpath 오류가 아니라 check 위반으로 떨어진다)
--   a_space_key_lead 23514 · a_space_key_trail 23514 · a_space_only_key 23514 · a_space_value 23514(앞뒤 공백)
--   a_inner_space_ok ok(가운데 공백은 된다) · a_one_char_ok ok · a_ok ok · a_200_keys ok
--   n_array 23514 · n_bad_key 23514 · n_ko_key 23514 · n_blank_value 23514 · n_number_value 23514 · n_long_value 23514 · n_21_keys 23514
--   n_en_us_key 23514 · n_ja_jp_key 23514 · n_ko_kr_key 23514(전용 칸이 있는 언어의 지역 갈래)
--   n_scalar_string 23514 · n_scalar_bool 23514 · n_json_null 23514 · n_space_key 23514 · n_space_value 23514
--   n_eo_kok_ok ok(앞 글자만 겹치는 다른 언어) · n_ok ok(`zh-Hans` · `fr` · `pt-BR`)
--   r_mem_rows 2(자기 회사 건물만) · r_mem_sees_other 0 · r_out_rows 1 · r_anon 42501
--   w_mem_update 42501(구성원은 못 고침 — 표 GRANT 가 SELECT 뿐) · w_anon_update 42501 · w_service_update ok
-- 실행: docker exec -i <supabase_db 컨테이너> psql -U postgres -X -v ON_ERROR_STOP=1 < scripts/dev/0d5-s3-apply-check.sql

begin;

create temp table s3_org (slot text primary key, org uuid);
create temp table s3_people (slot text primary key, user_id uuid);
create temp table s3_result (seq serial, case_id text primary key, result text);
grant all on s3_org, s3_people, s3_result to authenticated, anon, service_role;
grant usage on sequence s3_result_seq_seq to authenticated, anon, service_role;

-- 문장 하나를 돌려 보고 결과(ok · rows n · SQLSTATE)를 적는다.
create function pg_temp.s3_try(p_case text, p_sql text) returns void language plpgsql as $fn$
declare
  v_rows int;
begin
  begin
    execute p_sql;
    get diagnostics v_rows = row_count;
    insert into s3_result (case_id, result) values (p_case, 'ok');
  exception when others then
    insert into s3_result (case_id, result) values (p_case, sqlstate);
  end;
end;
$fn$;

insert into s3_org (slot, org) select s, gen_random_uuid() from unnest(array['x', 'z']) as s;
insert into public.organizations (id, name, timezone, currency_code, country_code, default_locale)
select org, 's3-sim-' || slot || '-' || substr(org::text, 1, 8), 'Europe/Paris', 'EUR', 'FR', 'en' from s3_org;

insert into public.buildings (organization_id, building_key, canonical_name)
select (select org from s3_org where slot = 'x'), 'maple', 'Maple House'
union all select (select org from s3_org where slot = 'x'), 'birch', 'Birch Lodge'
union all select (select org from s3_org where slot = 'z'), 'maple', 'Maple House';

insert into s3_result (case_id, result) values ('u_same_key_two_orgs', 'ok');

insert into s3_result (case_id, result)
select 'd_default_format', bool_and(b.guest_link_id ~ '^[0-9a-f]{10}$')::text
  from public.buildings b where b.organization_id in (select org from s3_org);
insert into s3_result (case_id, result)
select 'd_default_distinct', count(distinct b.guest_link_id)::text
  from public.buildings b where b.organization_id in (select org from s3_org);
insert into s3_result (case_id, result)
select 'd_defaults', string_agg(distinct b.whole_unit::text || '|' || b.room_label_aliases::text || '|' || b.extra_names::text, ' / ')
  from public.buildings b where b.organization_id in (select org from s3_org);

-- 유일: 모든 회사를 통틀어
update public.buildings set guest_link_id = 'sim-x-maple'
 where organization_id = (select org from s3_org where slot = 'x') and building_key = 'maple';
select pg_temp.s3_try('u_link_taken_other_org', format(
  $q$update public.buildings set guest_link_id = 'sim-x-maple' where organization_id = %L and building_key = 'maple'$q$,
  (select org from s3_org where slot = 'z')));
select pg_temp.s3_try('u_link_taken_same_org', format(
  $q$update public.buildings set guest_link_id = 'sim-x-maple' where organization_id = %L and building_key = 'birch'$q$,
  (select org from s3_org where slot = 'x')));
select pg_temp.s3_try('u_regenerate', format(
  $q$update public.buildings set guest_link_id = substr(replace(gen_random_uuid()::text, '-', ''), 1, 10) where organization_id = %L and building_key = 'maple'$q$,
  (select org from s3_org where slot = 'x')));

-- 형식
create temp table s3_target as
select id from public.buildings where organization_id = (select org from s3_org where slot = 'x') and building_key = 'birch';

select pg_temp.s3_try(c.case_id, format('update public.buildings set guest_link_id = %s where id = (select id from s3_target)', c.val))
from (values
  ('f_upper', $v$'Maple-1'$v$),
  ('f_short', $v$'ab'$v$),
  ('f_lead_dash', $v$'-maple'$v$),
  ('f_slash', $v$'maple/1'$v$),
  ('f_long', $v$repeat('a', 41)$v$),
  ('f_null', $v$null$v$),
  ('f_ok_key', $v$'maple_house-2'$v$)
) as c(case_id, val);

-- 방 이름 예외
select pg_temp.s3_try(c.case_id, format('update public.buildings set room_label_aliases = %s where id = (select id from s3_target)', c.val))
from (values
  ('a_array', $v$'["R2_B"]'::jsonb$v$),
  ('a_number_value', $v$'{"R2_B": 2}'::jsonb$v$),
  ('a_empty_value', $v$'{"R2_B": ""}'::jsonb$v$),
  ('a_long_value', $v$jsonb_build_object('R2_B', repeat('9', 41))$v$),
  ('a_empty_key', $v$'{"": "2"}'::jsonb$v$),
  ('a_scalar_string', $v$'"R2_B"'::jsonb$v$),
  ('a_scalar_number', $v$'7'::jsonb$v$),
  ('a_json_null', $v$'null'::jsonb$v$),
  ('a_space_key_lead', $v$'{" R2_B": "2"}'::jsonb$v$),
  ('a_space_key_trail', $v$'{"R2_B ": "2"}'::jsonb$v$),
  ('a_space_only_key', $v$'{" ": "2"}'::jsonb$v$),
  ('a_space_value', $v$'{"R2_B": " 2"}'::jsonb$v$),
  ('a_inner_space_ok', $v$'{"R 2": "2 B"}'::jsonb$v$),
  ('a_one_char_ok', $v$'{"4": "4"}'::jsonb$v$),
  ('a_201_keys', $v$(select jsonb_object_agg('R' || n, n::text) from generate_series(1, 201) as n)$v$),
  ('a_ok', $v$'{"R2_B": "2", "R2-B": "2"}'::jsonb$v$),
  ('a_200_keys', $v$(select jsonb_object_agg('R' || n, n::text) from generate_series(1, 200) as n)$v$)
) as c(case_id, val);

-- 추가 언어 이름
select pg_temp.s3_try(c.case_id, format('update public.buildings set extra_names = %s where id = (select id from s3_target)', c.val))
from (values
  ('n_array', $v$'["Maple"]'::jsonb$v$),
  ('n_bad_key', $v$'{"Chinese!": "Maple"}'::jsonb$v$),
  ('n_ko_key', $v$'{"ko": "Maple"}'::jsonb$v$),
  ('n_en_us_key', $v$'{"en-US": "Maple"}'::jsonb$v$),
  ('n_ja_jp_key', $v$'{"ja-JP": "Maple"}'::jsonb$v$),
  ('n_ko_kr_key', $v$'{"ko-KR": "Maple"}'::jsonb$v$),
  ('n_scalar_string', $v$'"Maple"'::jsonb$v$),
  ('n_scalar_bool', $v$'true'::jsonb$v$),
  ('n_json_null', $v$'null'::jsonb$v$),
  ('n_space_key', $v$'{" fr": "Maple"}'::jsonb$v$),
  ('n_space_value', $v$'{"fr": "Maple "}'::jsonb$v$),
  ('n_eo_kok_ok', $v$'{"eo": "Acero", "kok": "Maple"}'::jsonb$v$),
  ('n_blank_value', $v$'{"fr": "   "}'::jsonb$v$),
  ('n_number_value', $v$'{"fr": 1}'::jsonb$v$),
  ('n_long_value', $v$jsonb_build_object('fr', repeat('m', 121))$v$),
  ('n_21_keys', $v$(select jsonb_object_agg('l' || chr(96 + n), 'Maple') from generate_series(1, 21) as n)$v$),
  ('n_ok', $v$'{"zh-Hans": "Maple House zh", "fr": "Maison Maple", "pt-BR": "Casa Maple"}'::jsonb$v$)
) as c(case_id, val);

-- 실제 역할로 읽기 · 쓰기
insert into s3_people (slot, user_id) select s, gen_random_uuid() from unnest(array['mem', 'out']) as s;
insert into auth.users (id, aud, role, email)
select user_id, 'authenticated', 'authenticated', 's3-sim-' || slot || '-' || substr(user_id::text, 1, 8) || '@example.invalid'
  from s3_people;
insert into public.profiles (id, name, phone_number)
select user_id, 's3 sim ' || slot, '+33-1-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0') from s3_people
on conflict (id) do nothing;
insert into public.memberships (organization_id, user_id, role, tier, status)
select o.org, p.user_id, 'owner'::public.organization_role, 'admin'::public.org_tier, 'active'
  from (values ('x', 'mem'), ('z', 'out')) as v(org_slot, person_slot)
  join s3_org o on o.slot = v.org_slot
  join s3_people p on p.slot = v.person_slot;

select set_config('request.jwt.claims', json_build_object('sub', (select user_id from s3_people where slot = 'mem'), 'role', 'authenticated')::text, true);
set local role authenticated;
insert into s3_result (case_id, result)
select 'r_mem_rows', count(*)::text from public.buildings where organization_id in (select org from s3_org);
insert into s3_result (case_id, result)
select 'r_mem_sees_other', count(*)::text from public.buildings where organization_id = (select org from s3_org where slot = 'z');
select pg_temp.s3_try('w_mem_update', $q$update public.buildings set guest_link_id = 'sim-hijack', whole_unit = true where building_key = 'maple'$q$);
reset role;

select set_config('request.jwt.claims', json_build_object('sub', (select user_id from s3_people where slot = 'out'), 'role', 'authenticated')::text, true);
set local role authenticated;
insert into s3_result (case_id, result)
select 'r_out_rows', count(*)::text from public.buildings where organization_id in (select org from s3_org);
reset role;

select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select pg_temp.s3_try('r_anon', $q$select guest_link_id from public.buildings limit 1$q$);
select pg_temp.s3_try('w_anon_update', $q$update public.buildings set whole_unit = true$q$);
reset role;

set local role service_role;
select pg_temp.s3_try('w_service_update', $q$update public.buildings set whole_unit = true where guest_link_id = 'maple_house-2'$q$);
reset role;

select case_id, result from s3_result order by seq;

rollback;
