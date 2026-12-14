-- 0-J J5 (DB) 역할 시뮬레이션 — **로컬 전용 · 끝에 rollback**(아무것도 남기지 않는다). 운영 DB 에서 돌리지 않는다.
-- 202612220101_j5_tier_teams_targets.sql **적용 뒤** 돌린다. 새 회사를 만들어 회사 이름 · id 에 기대지 않는다(규칙 11).
-- 실행: docker exec -i supabase_db_local-sb psql -U postgres -X -v ON_ERROR_STOP=1 < scripts/dev/0j-j5-role-sim.sql
-- 마지막 줄: cases N | pass N | fail 0. 실패한 칸은 그 위 표에 got / want 로 나온다.
--
-- 회사 X(팀은 첫 멤버가 들어올 때 트리거가 만든다 = 새 회사 길): adm · adm2(어드민) · mgr(매니저) · st · st2(스태프) · op(어드민 단계 + 활성 운영자)
--   + 사용자 팀 custom(현장 종류). 회사 Y: y_adm(실제 어드민 혼자). 회사 Z: outsider(다른 회사 어드민). 회사 E: 빈 회사(팀 · 멤버 없음).
--   E 절 앞에서 더함: sus(X 의 정지된 어드민 단계) · op_out(어느 회사 멤버도 아닌 활성 운영자).
--   I 절(J5 ⑦ 초대 단계, 202612220103 적용 뒤): j1~j9 = 아직 어느 회사에도 없는 사람(초대로 합류). iss · del = I 절에서 X 어드민으로
--   넣는 책임자(멈춤 · 삭제 확인용 — 앞 절 수에 안 들어가게 I 절에서 넣는다).
-- 동시에 단계를 바꿀 때의 잠금 순서는 이 파일(한 세션 · 끝에 rollback)로는 못 본다 → scripts/dev/0j-j5-race-check.sh.
-- 사람마다 request.jwt.claims(sub, role authenticated) + set local role authenticated 로 부른다(anon · service_role 칸은 그 역할로).

begin;

create temp table j5_people (slot text primary key, user_id uuid);
create temp table j5_org (slot text primary key, org uuid);
create temp table j5_result (case_id text primary key, got text);
create temp table j5_want (case_id text primary key, want text, note text);
grant all on j5_people, j5_org, j5_result, j5_want to authenticated, anon, service_role;

insert into j5_people (slot, user_id)
select s, gen_random_uuid() from unnest(array['adm', 'adm2', 'mgr', 'st', 'st2', 'op', 'y_adm', 'outsider', 'e_adm', 'sus', 'op_out', 'j1', 'j2', 'j3', 'j4', 'j5', 'j6', 'j7', 'j8', 'j9', 'iss', 'del']) as s;

insert into auth.users (id, aud, role, email)
select user_id, 'authenticated', 'authenticated', 'j5-sim-' || slot || '-' || substr(user_id::text, 1, 8) || '@example.invalid'
from j5_people;

insert into public.profiles (id, name, phone_number)
select p.user_id, 'j5 sim ' || p.slot, '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0')
from j5_people p;

with o as (
  insert into public.organizations (name, slug, timezone, currency_code, country_code, default_locale)
  values ('j5 sim X', 'j5-sim-x-' || substr(md5(random()::text), 1, 8), 'Asia/Tokyo', 'JPY', 'JP', 'ja'),
         ('j5 sim Y', 'j5-sim-y-' || substr(md5(random()::text), 1, 8), 'Asia/Tokyo', 'JPY', 'JP', 'ko'),
         ('j5 sim Z', 'j5-sim-z-' || substr(md5(random()::text), 1, 8), 'America/Los_Angeles', 'USD', 'US', 'en'),
         ('j5 sim E', 'j5-sim-e-' || substr(md5(random()::text), 1, 8), 'Europe/Paris', 'EUR', 'FR', 'en')
  returning id, name
)
insert into j5_org (slot, org) select right(name, 1), id from o;

-- 팀을 주지 않고 넣는다 → memberships_default_team 이 기본 팀(default_kind 저장)을 만든다.
insert into public.memberships (organization_id, user_id, role, status, tier)
select (select org from j5_org where slot = v.org), p.user_id, v.role::public.organization_role, 'active', v.tier::public.org_tier
from (values ('X', 'adm', 'owner', 'admin'),
             ('X', 'adm2', 'office_admin', 'admin'),
             ('X', 'mgr', 'field_manager', 'manager'),
             ('X', 'st', 'staff', 'staff'),
             ('X', 'st2', 'part_time_staff', 'staff'),
             ('X', 'op', 'owner', 'admin'),
             ('Y', 'y_adm', 'owner', 'admin'),
             ('Z', 'outsider', 'owner', 'admin')) as v(org, slot, role, tier)
join j5_people p on p.slot = v.slot;

insert into public.platform_admins (user_id, is_active) select user_id, true from j5_people where slot = 'op';

insert into public.teams (organization_id, name, kind)
values ((select org from j5_org where slot = 'X'), 'custom', 'field');

-- st2 는 이력 없이 아르바이트 → hourly(결정 6 기본값). st 는 이력 hourly.
insert into public.employment_type_history (organization_id, user_id, employment_type, effective_from, created_by_user_id)
select (select org from j5_org where slot = 'X'), (select user_id from j5_people where slot = 'st'), 'hourly', current_date - 30,
       (select user_id from j5_people where slot = 'adm');

-- ── 도우미 ────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.uid(p_slot text) returns uuid language sql stable as
  $f$ select user_id from j5_people where slot = p_slot $f$;
create function pg_temp.org(p_slot text) returns uuid language sql stable as
  $f$ select org from j5_org where slot = p_slot $f$;
create function pg_temp.mid(p_slot text) returns uuid language sql stable as
  $f$ select m.id from public.memberships m join j5_people p on p.user_id = m.user_id where p.slot = p_slot $f$;
create function pg_temp.team(p_org text, p_name text) returns uuid language sql stable as
  $f$ select t.id from public.teams t where t.organization_id = (select org from j5_org where slot = p_org) and t.name = p_name $f$;

-- p_role: authenticated(사람 slot 의 JWT) · anon · service_role · postgres · postgres_as(역할은 postgres 그대로 + 사람 slot 의 JWT —
--   표 권한을 건너뛰고 트리거까지 가는지 볼 때). 결과 = 첫 칸 글자, 실패면 sqlstate + 메시지.
create function pg_temp.j5_val(p_case text, p_slot text, p_role text, p_sql text) returns void language plpgsql as $f$
declare
  v_uid uuid := case when p_role in ('authenticated', 'postgres_as') then (select user_id from j5_people where slot = p_slot) end;
  v_out text;
begin
  begin
    perform set_config('request.jwt.claims',
      case when v_uid is null then json_build_object('role', p_role)::text
           else json_build_object('sub', v_uid, 'role', 'authenticated')::text end, true);
    perform set_config('request.jwt.claim.sub', coalesce(v_uid::text, ''), true);
    if p_role not in ('postgres', 'postgres_as') then
      execute format('set local role %I', p_role);
    end if;
    execute p_sql into v_out;
  exception when others then
    v_out := sqlstate || ' ' || sqlerrm;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  insert into j5_result values (p_case, coalesce(v_out, '<null>'));
end;
$f$;

create function pg_temp.tier_call(p_new text, p_expected text, p_target text, p_org text default 'X') returns text language sql as $f$
  select format(
    'select public.change_member_tier(%L::uuid, %L::uuid, %L::public.org_tier, %L::public.org_tier) ->> ''result''',
    pg_temp.org(p_org), pg_temp.mid(p_target), p_new, p_expected)
$f$;

-- p_announcement: 공지 id(uuid 글자) 또는 null(새 공지 — 함수가 부른 사람을 뺀다).
create function pg_temp.count_call(p_org text, p_scope text, p_tiers text, p_emp text, p_teams text, p_announcement uuid default null)
returns text language sql as $f$
  select format(
    'select public.count_announcement_recipients(%L::uuid, %L::public.announcement_target_scope, %L::public.org_tier[], %L::text[], %s, %s)::text',
    pg_temp.org(p_org), p_scope, p_tiers, p_emp, p_teams,
    case when p_announcement is null then 'null' else quote_literal(p_announcement) || '::uuid' end)
$f$;

-- ── A. 기본 팀(결정 4) — 새 회사 길 · 이름 표시 · 빈 회사 ───────────────────────────────────────
insert into j5_result
select 'a1_x_default_teams', string_agg(t.kind || ':' || coalesce(t.default_kind::text, '-') || ':' || t.name_is_default, ',' order by t.kind, t.name)
from public.teams t where t.organization_id = pg_temp.org('X');
insert into j5_want values ('a1_x_default_teams', 'field:-:false,field:field:true,office:office:true', '첫 멤버가 기본 팀 2개 + 사용자 팀 custom(default 아님)');

insert into j5_result
select 'a2_x_members_on_default', count(*)::text
from public.memberships m join public.teams t on t.id = m.team_id
where m.organization_id = pg_temp.org('X') and t.default_kind is not null;
insert into j5_want values ('a2_x_members_on_default', '6', '팀 없이 넣은 6명 모두 기본 팀으로');

update public.teams set name = 'Front desk' where organization_id = pg_temp.org('X') and default_kind = 'office';
insert into j5_result
select 'a3_renamed_default', t.default_kind || ':' || t.name_is_default from public.teams t
where t.organization_id = pg_temp.org('X') and t.default_kind = 'office';
insert into j5_want values ('a3_renamed_default', 'office:false', '이름을 바꾸면 그 이름을 보여 줌(생성 칸이 자동으로 false)');
update public.teams set name = public.team_default_name('office') where organization_id = pg_temp.org('X') and default_kind = 'office';

select pg_temp.j5_val('a4_dup_default', null, 'postgres', format(
  'insert into public.teams (organization_id, name, kind, default_kind) values (%L, ''x'', ''field'', ''field'') returning id::text', pg_temp.org('X')));
insert into j5_want values ('a4_dup_default', '23505 duplicate key value violates unique constraint "teams_org_default_kind_key"', '기본 팀은 회사 × 종류마다 하나');

select pg_temp.j5_val('a5_kind_mismatch', null, 'postgres', format(
  'insert into public.teams (organization_id, name, kind, default_kind) values (%L, ''x'', ''office'', ''field'') returning id::text', pg_temp.org('E')));
insert into j5_want values ('a5_kind_mismatch', '23514 new row for relation "teams" violates check constraint "teams_default_kind_matches_kind"', 'default_kind 는 kind 와 같아야');

insert into j5_result select 'a6_empty_org_teams', count(*)::text from public.teams where organization_id = pg_temp.org('E');
insert into j5_want values ('a6_empty_org_teams', '0', '빈 회사: 팀 없음');

select pg_temp.j5_val('a7_teams_other_org', 'outsider', 'authenticated', format(
  'select count(*)::text from public.teams where organization_id = %L', pg_temp.org('X')));
insert into j5_want values ('a7_teams_other_org', '0', '다른 회사 팀 읽기 0행');
-- teams 표 권한(202612220102): 로그인 사용자는 SELECT 만(+ RLS 로 자기 회사만) · anon 은 권한 없음 · 직접 쓰기 없음
select pg_temp.j5_val('a7b_teams_own_org_only', 'adm', 'authenticated', format(
  'select count(*) filter (where organization_id <> %L)::text || '':'' || count(*) filter (where organization_id = %L)::text from public.teams',
  pg_temp.org('X'), pg_temp.org('X')));
insert into j5_want values ('a7b_teams_own_org_only', '0:3', '로그인 사용자는 자기 회사 팀만(다른 회사 0 · X 팀 3)');
select pg_temp.j5_val('a7c_teams_anon_read', null, 'anon', 'select count(*)::text from public.teams');
insert into j5_want values ('a7c_teams_anon_read', '42501 permission denied for table teams', 'anon 읽기 권한 없음');
select pg_temp.j5_val('a7d_teams_auth_insert', 'adm', 'authenticated', format(
  'insert into public.teams (organization_id, name, kind) values (%L, ''x'', ''field'') returning id::text', pg_temp.org('X')));
insert into j5_want values ('a7d_teams_auth_insert', '42501 permission denied for table teams', '로그인 사용자 직접 쓰기 권한 없음(어드민도) — 서버만');
select pg_temp.j5_val('a7e_teams_service_read', null, 'service_role', format(
  'select count(*)::text from public.teams where organization_id = %L', pg_temp.org('X')));
insert into j5_want values ('a7e_teams_service_read', '3', '서버(service_role) 읽기');

-- ── C. 받는 사람 수(결정 6) — 단계 · 고용 형태 · 팀, 칸 안 OR · 칸끼리 AND ─────────────────────
select pg_temp.j5_val('c1_service_everyone', null, 'service_role', pg_temp.count_call('X', 'everyone', '{}', '{}', 'null'));
insert into j5_want values ('c1_service_everyone', '6', '활성 6명(서버는 빼는 사람 없음)');
select pg_temp.j5_val('c2_adm_everyone_excl_me', 'adm', 'authenticated', pg_temp.count_call('X', 'everyone', '{}', '{}', 'null'));
insert into j5_want values ('c2_adm_everyone_excl_me', '5', '새 공지(공지 id 없음) = 부른 사람(쓴 사람) 빼기');
select pg_temp.j5_val('c3_mgr_staff', 'mgr', 'authenticated', pg_temp.count_call('X', 'roles', '{staff}', '{}', 'null'));
insert into j5_want values ('c3_mgr_staff', '2', '매니저도 셈(announcement.create) — 스태프 2');
select pg_temp.j5_val('c4_mgr_staff_hourly', 'mgr', 'authenticated', pg_temp.count_call('X', 'roles', '{staff,manager}', '{hourly}', 'null'));
insert into j5_want values ('c4_mgr_staff_hourly', '2', 'st(이력 hourly) · st2(이력 없음 아르바이트 → hourly)');
select pg_temp.j5_val('c5_adm_team_field', 'adm', 'authenticated', pg_temp.count_call('X', 'roles', '{}', '{}',
  format('array[%L]::uuid[]', (select id from public.teams where organization_id = pg_temp.org('X') and default_kind = 'field'))));
insert into j5_want values ('c5_adm_team_field', '3', '현장 기본 팀 = mgr · st · st2');
select pg_temp.j5_val('c6_adm_team_and_tier', 'adm', 'authenticated', pg_temp.count_call('X', 'roles', '{admin}', '{}',
  format('array[%L]::uuid[]', (select id from public.teams where organization_id = pg_temp.org('X') and default_kind = 'field'))));
insert into j5_want values ('c6_adm_team_and_tier', '0', '어드민 AND 현장 팀 = 아무도 없음');
select pg_temp.j5_val('c7_roles_all_empty', 'adm', 'authenticated', pg_temp.count_call('X', 'roles', '{}', '{}', 'null'));
insert into j5_want values ('c7_roles_all_empty', '0', '대상 지정인데 세 칸 모두 빔 = 0');
select pg_temp.j5_val('c8_staff_forbidden', 'st', 'authenticated', pg_temp.count_call('X', 'everyone', '{}', '{}', 'null'));
insert into j5_want values ('c8_staff_forbidden', '42501 forbidden', '스태프는 공지 작성 권한 없음');
select pg_temp.j5_val('c9_other_org', 'outsider', 'authenticated', pg_temp.count_call('X', 'everyone', '{}', '{}', 'null'));
insert into j5_want values ('c9_other_org', '42501 forbidden', '다른 회사 수 세기 거부');
select pg_temp.j5_val('c10_anon', null, 'anon', pg_temp.count_call('X', 'everyone', '{}', '{}', 'null'));
insert into j5_want values ('c10_anon', '42501 permission denied for function count_announcement_recipients', 'anon 실행 권한 없음');
select pg_temp.j5_val('c11_service', null, 'service_role', pg_temp.count_call('X', 'roles', '{manager}', '{}', 'null'));
insert into j5_want values ('c11_service', '1', '서버(service_role)도 같은 수');
select pg_temp.j5_val('c12_empty_org_service', null, 'service_role', pg_temp.count_call('E', 'everyone', '{}', '{}', 'null'));
insert into j5_want values ('c12_empty_org_service', '0', '빈 회사 = 0');
select pg_temp.j5_val('c13_empty_org_by_adm', 'adm', 'authenticated', pg_temp.count_call('E', 'everyone', '{}', '{}', 'null'));
insert into j5_want values ('c13_empty_org_by_adm', '42501 forbidden', '남의(빈) 회사 거부');
-- 빼는 사람은 사람 id 가 아니라 공지 id 로 정한다(J5 ⑤ 고치기 2, 2026-12-13) — 없는 id 는 거부.
select pg_temp.j5_val('c17_ann_missing', 'adm', 'authenticated', pg_temp.count_call('X', 'everyone', '{}', '{}', 'null', '00000000-0000-4000-8000-00000000dead'));
insert into j5_want values ('c17_ann_missing', '22023 invalid_announcement', '없는 공지 id 거부');
select pg_temp.j5_val('c18_ann_missing_service', null, 'service_role', pg_temp.count_call('X', 'everyone', '{}', '{}', 'null', '00000000-0000-4000-8000-00000000dead'));
insert into j5_want values ('c18_ann_missing_service', '22023 invalid_announcement', '서버(service_role)도 없는 공지 id 거부');
select pg_temp.j5_val('c14_member_matches_direct', 'adm', 'authenticated', format(
  'select public.announcement_target_member_matches(%L, %L, ''everyone'', ''{}'', ''{}'', ''{}'')::text', pg_temp.org('X'), pg_temp.uid('st')));
insert into j5_want values ('c14_member_matches_direct', '42501 permission denied for function announcement_target_member_matches', '내부 판정 함수는 API 역할이 못 부름');

-- 판정 한 곳: J4 정의 그대로의 식(옛 is_announcement_target 본문) vs 새 공용 판정 — X 의 모든 멤버 × 대상 조합.
create function pg_temp.j4_old_match(p_org uuid, p_user uuid, p_scope public.announcement_target_scope, p_tiers public.org_tier[],
                                     p_employment_types text[], p_team_ids uuid[]) returns boolean language sql stable as $f$
  select exists (
    select 1 from public.memberships m join public.organizations o on o.id = m.organization_id
    where m.organization_id = p_org and m.user_id = p_user and m.status = 'active'::public.membership_status
      and (p_scope = 'everyone'::public.announcement_target_scope
        or (coalesce(cardinality(p_tiers), 0) + coalesce(cardinality(p_employment_types), 0) + coalesce(cardinality(p_team_ids), 0) > 0
            and (coalesce(cardinality(p_tiers), 0) = 0 or m.tier = any (p_tiers))
            and (coalesce(cardinality(p_employment_types), 0) = 0
                 or public.member_employment_type(p_org, m.user_id, (now() at time zone o.timezone)::date) = any (p_employment_types))
            and (coalesce(cardinality(p_team_ids), 0) = 0 or m.team_id = any (p_team_ids)))))
$f$;
insert into j5_result
select 'c15_rule_parity_mismatch', count(*)::text
from (
  select sc::public.announcement_target_scope as sc, ti::public.org_tier[] as ti, em::text[] as em, tm
  from unnest(array['everyone', 'roles']) sc,
       unnest(array['{}', '{admin}', '{staff}', '{manager,staff}']) ti,
       unnest(array['{}', '{hourly}', '{salaried}', '{hourly,salaried}']) em,
       (select array[]::uuid[] as tm
        union all select array[(select id from public.teams where organization_id = pg_temp.org('X') and default_kind = 'field')]
        union all select array(select id from public.teams where organization_id = pg_temp.org('X'))) tms
) g
cross join public.memberships m
where m.organization_id = pg_temp.org('X')
  and public.announcement_target_member_matches(pg_temp.org('X'), m.user_id, g.sc, g.ti, g.em, g.tm)
      is distinct from pg_temp.j4_old_match(pg_temp.org('X'), m.user_id, g.sc, g.ti, g.em, g.tm);
insert into j5_want values ('c15_rule_parity_mismatch', '0', 'J4 식과 새 공용 판정이 모든 조합에서 같음');

-- 수 = 사람마다의 판정 합(같은 함수 두 벌 아님 확인)
insert into j5_result
select 'c16_count_equals_sum', (
  (select public.count_announcement_recipients(pg_temp.org('X'), 'roles', '{staff,manager}', '{hourly}', '{}'))
  = (select count(*) from public.memberships m where m.organization_id = pg_temp.org('X')
       and pg_temp.j4_old_match(pg_temp.org('X'), m.user_id, 'roles', '{staff,manager}', '{hourly}', '{}')))::text;
insert into j5_want values ('c16_count_equals_sum', 'true', '수 = J4 식 사람 수');

-- 정지된 어드민(sus) · 회사 밖 운영자(op_out) — 수 세기(C) 뒤에 넣어 위 수에 안 들어간다.
insert into public.memberships (organization_id, user_id, role, status, tier)
values (pg_temp.org('X'), pg_temp.uid('sus'), 'office_admin', 'suspended', 'admin');
insert into public.platform_admins (user_id, is_active) select user_id, true from j5_people where slot = 'op_out';

-- ── E. 고용 형태는 어드민 단계만(결정 5) ──────────────────────────────────────────────────────
create function pg_temp.emp_ins(p_user text, p_by text, p_type text, p_days int) returns text language sql as $f$
  select format(
    'insert into public.employment_type_history (organization_id, user_id, employment_type, effective_from, created_by_user_id) values (%L, %L, %L, current_date + %s, %L) returning ''ok''',
    pg_temp.org('X'), pg_temp.uid(p_user), p_type, p_days, pg_temp.uid(p_by))
$f$;
create function pg_temp.emp_rpc(p_actor text, p_user text, p_type text, p_days int, p_delete text default 'null', p_close text default 'null',
  p_org text default 'X') returns text language sql as $f$
  select format(
    'select (r ->> ''result'') || coalesce('':'' || (r ->> ''deleted'') || '':'' || (r ->> ''closed''), '''') from public.apply_employment_type_change(%L, %L, %L, %L, %s, null, coalesce(%s, ''{}''::uuid[]), coalesce(%s, ''{}''::uuid[]), current_date + 9) r',
    pg_temp.uid(p_actor), pg_temp.org(p_org), pg_temp.uid(p_user), p_type,
    case when p_days is null then 'null' else format('current_date + %s', p_days) end, p_delete, p_close)
$f$;

-- E1: 표 권한(로그인 사용자) → 그다음 트리거(권한을 건너뛴 postgres + JWT)
select pg_temp.j5_val('e1a_adm_direct_insert', 'adm', 'authenticated', pg_temp.emp_ins('st2', 'adm', 'salaried', 0));
insert into j5_want values ('e1a_adm_direct_insert', '42501 permission denied for table employment_type_history', '클라이언트 직접 쓰기 권한 없음(어드민도) — 서버만');
select pg_temp.j5_val('e1b_jwt_mgr_as_adm', 'mgr', 'postgres_as', pg_temp.emp_ins('st2', 'adm', 'salaried', 0));
insert into j5_want values ('e1b_jwt_mgr_as_adm', '42501 employment_type_admin_only', '트리거까지 감: 로그인한 매니저가 어드민 이름을 씀 → 거부');
select pg_temp.j5_val('e1c_jwt_mgr_own', 'mgr', 'postgres_as', pg_temp.emp_ins('st2', 'mgr', 'salaried', 0));
insert into j5_want values ('e1c_jwt_mgr_own', '42501 employment_type_admin_only', '트리거까지 감: 매니저 본인 이름 → 거부');
select pg_temp.j5_val('e1d_jwt_adm_own', 'adm', 'postgres_as', pg_temp.emp_ins('st2', 'adm', 'salaried', 3));
insert into j5_want values ('e1d_jwt_adm_own', 'ok', '트리거까지 감: 어드민 본인 이름 → 허용');
-- E2: 서버 키 직접 넣기(행위자 없음 = created_by 를 믿음 — 문서화한 한계)
select pg_temp.j5_val('e2_service_by_mgr', null, 'service_role', pg_temp.emp_ins('st2', 'mgr', 'salaried', 0));
insert into j5_want values ('e2_service_by_mgr', '42501 employment_type_admin_only', '매니저 이름으로 기록 → 거부');
select pg_temp.j5_val('e3_service_by_st', null, 'service_role', pg_temp.emp_ins('st', 'st', 'hourly', 0));
insert into j5_want values ('e3_service_by_st', '42501 employment_type_admin_only', '본인 스스로 → 거부');
select pg_temp.j5_val('e4_service_by_outsider', null, 'service_role', pg_temp.emp_ins('st', 'outsider', 'hourly', 0));
insert into j5_want values ('e4_service_by_outsider', '42501 employment_type_admin_only', '다른 회사 어드민 → 거부');
select pg_temp.j5_val('e4b_service_by_suspended_adm', null, 'service_role', pg_temp.emp_ins('st', 'sus', 'hourly', 0));
insert into j5_want values ('e4b_service_by_suspended_adm', '42501 employment_type_admin_only', '정지된 어드민 → 거부');
-- J6b(0104): 대상 st2 → adm2. st2 는 e1d 로 이미 열린 줄이 있어 한 사람 열린 줄 하나 인덱스(23505)에 걸린다 — 이 경우는 트리거 권한(어드민 → 허용)만 본다.
select pg_temp.j5_val('e5_service_by_adm', null, 'service_role', pg_temp.emp_ins('adm2', 'adm', 'salaried', 1));
insert into j5_want values ('e5_service_by_adm', 'ok', '어드민 → 허용');
select pg_temp.j5_val('e6_service_by_op', null, 'service_role', pg_temp.emp_ins('mgr', 'op', 'salaried', 2));
insert into j5_want values ('e6_service_by_op', 'ok', '운영자 멤버(앱 wages.manage 와 같음) → 허용');
-- E3: 고치기 · 지우기는 행위자가 꼭 있어야 한다(기간만 바꾸기도)
select pg_temp.j5_val('e7_service_close_no_actor', null, 'service_role', format(
  'with u as (update public.employment_type_history set effective_to = current_date + 5 where organization_id = %L and user_id = %L and effective_to is null returning 1) select count(*)::text from u',
  pg_temp.org('X'), pg_temp.uid('st')));
insert into j5_want values ('e7_service_close_no_actor', '42501 employment_type_actor_required', '기간만 닫기(update)도 행위자 없으면 거부');
select pg_temp.j5_val('e8_service_retype_no_actor', null, 'service_role', format(
  'with u as (update public.employment_type_history set employment_type = ''salaried'', created_by_user_id = %L where organization_id = %L and user_id = %L returning 1) select count(*)::text from u',
  pg_temp.uid('adm'), pg_temp.org('X'), pg_temp.uid('st')));
insert into j5_want values ('e8_service_retype_no_actor', '42501 employment_type_actor_required', '형태 바꾸기 update — created_by 를 어드민으로 바꿔도 거부');
select pg_temp.j5_val('e9_service_delete_no_actor', null, 'service_role', format(
  'with d as (delete from public.employment_type_history where organization_id = %L and user_id = %L returning 1) select count(*)::text from d',
  pg_temp.org('X'), pg_temp.uid('st')));
insert into j5_want values ('e9_service_delete_no_actor', '42501 employment_type_actor_required', '지우기도 행위자 없으면 거부');
select pg_temp.j5_val('e9b_jwt_mgr_delete', 'mgr', 'postgres_as', format(
  'with d as (delete from public.employment_type_history where organization_id = %L and user_id = %L returning 1) select count(*)::text from d',
  pg_temp.org('X'), pg_temp.uid('st')));
insert into j5_want values ('e9b_jwt_mgr_delete', '42501 employment_type_admin_only', '트리거까지 감: 매니저가 지우기 → 거부');
-- E4: 한 거래 RPC(apply_employment_type_change) — 앱 · 시드가 쓰는 길
select pg_temp.j5_val('e10_rpc_by_mgr', null, 'service_role', pg_temp.emp_rpc('mgr', 'st', 'salaried', 4));
insert into j5_want values ('e10_rpc_by_mgr', 'forbidden', 'RPC: 매니저 행위자 → forbidden(아무것도 안 바뀜)');
select pg_temp.j5_val('e11_rpc_by_suspended', null, 'service_role', pg_temp.emp_rpc('sus', 'st', 'salaried', 4));
insert into j5_want values ('e11_rpc_by_suspended', 'forbidden', 'RPC: 정지된 어드민 → forbidden');
select pg_temp.j5_val('e12_rpc_by_outsider', null, 'service_role', pg_temp.emp_rpc('outsider', 'st', 'salaried', 4));
insert into j5_want values ('e12_rpc_by_outsider', 'forbidden', 'RPC: 다른 회사 어드민 → forbidden');
select pg_temp.j5_val('e13_rpc_authenticated', 'adm', 'authenticated', pg_temp.emp_rpc('adm', 'st', 'salaried', 4));
insert into j5_want values ('e13_rpc_authenticated', '42501 permission denied for function apply_employment_type_change', 'RPC 는 서버 키 전용');
select pg_temp.j5_val('e14_rpc_close_and_insert', null, 'service_role', pg_temp.emp_rpc('adm', 'st', 'salaried', 10, 'null',
  quote_literal((select array_agg(id) from public.employment_type_history where organization_id = pg_temp.org('X') and user_id = pg_temp.uid('st') and effective_to is null)::text) || '::uuid[]'));
insert into j5_want values ('e14_rpc_close_and_insert', 'ok:0:1', 'RPC 어드민: 열린 행 닫기(기간만 update) + 새 행 = 한 거래');
insert into j5_result
select 'e14b_rows_after', string_agg(employment_type || ':' || (effective_to is null)::text, ',' order by effective_from)
from public.employment_type_history where organization_id = pg_temp.org('X') and user_id = pg_temp.uid('st');
insert into j5_want values ('e14b_rows_after', 'hourly:false,salaried:true', '닫힌 시급 + 열린 월급');
select pg_temp.j5_val('e15_rpc_other_user_ids', null, 'service_role', pg_temp.emp_rpc('adm', 'st2', null, null,
  quote_literal((select array_agg(id) from public.employment_type_history where organization_id = pg_temp.org('X') and user_id = pg_temp.uid('st'))::text) || '::uuid[]'));
insert into j5_want values ('e15_rpc_other_user_ids', 'ok:0:0', 'RPC: 다른 사람 행 id 를 넘겨도 p_user_id 밖은 안 지움');
select pg_temp.j5_val('e16_rpc_delete', null, 'service_role', pg_temp.emp_rpc('adm', 'st', null, null,
  quote_literal((select array_agg(id) from public.employment_type_history where organization_id = pg_temp.org('X') and user_id = pg_temp.uid('st') and effective_to is null)::text) || '::uuid[]'));
insert into j5_want values ('e16_rpc_delete', 'ok:1:0', 'RPC 어드민: 미래 행 지우기');
insert into j5_result select 'e16b_actor_cleared', coalesce(nullif(current_setting('foldy.employment_actor', true), ''), '<empty>');
insert into j5_want values ('e16b_actor_cleared', '<empty>', 'RPC 가 끝나면 거래 설정(행위자)을 비움');

-- ── T. 단계 바꾸기(J-D3 · R-J18 · J-D11) ──────────────────────────────────────────────────────
select pg_temp.j5_val('t1_mgr_promote_staff', 'mgr', 'authenticated', pg_temp.tier_call('manager', 'staff', 'st2'));
insert into j5_want values ('t1_mgr_promote_staff', 'forbidden', '매니저는 스태프를 올리지 못함');
select pg_temp.j5_val('t2_mgr_staff_same', 'mgr', 'authenticated', pg_temp.tier_call('staff', 'staff', 'st2'));
insert into j5_want values ('t2_mgr_staff_same', 'no_change', '매니저: 스태프 → 스태프만(바뀔 것 없음)');
select pg_temp.j5_val('t3_mgr_touch_admin', 'mgr', 'authenticated', pg_temp.tier_call('staff', 'admin', 'adm2'));
insert into j5_want values ('t3_mgr_touch_admin', 'forbidden', '매니저는 어드민을 못 바꿈');
select pg_temp.j5_val('t4_staff_actor', 'st', 'authenticated', pg_temp.tier_call('manager', 'staff', 'st2'));
insert into j5_want values ('t4_staff_actor', 'forbidden', '스태프는 아무도 못 바꿈');
select pg_temp.j5_val('t5_adm_promote', 'adm', 'authenticated', pg_temp.tier_call('manager', 'staff', 'st'));
insert into j5_want values ('t5_adm_promote', 'ok', '어드민: 스태프 → 매니저');
insert into j5_result select 't5b_tier_after', tier::text from public.memberships where id = pg_temp.mid('st');
insert into j5_want values ('t5b_tier_after', 'manager', '실제로 바뀜 · 역할은 그대로');
insert into j5_result select 't5c_role_kept', role::text from public.memberships where id = pg_temp.mid('st');
insert into j5_want values ('t5c_role_kept', 'staff', '역할 안 건드림');
select pg_temp.j5_val('t6_stale', 'adm2', 'authenticated', pg_temp.tier_call('admin', 'staff', 'st'));
insert into j5_want values ('t6_stale', 'stale', '읽은 값(staff)과 지금 값(manager)이 다름');
select pg_temp.j5_val('t6b_stale_tier', 'adm2', 'authenticated', replace(pg_temp.tier_call('admin', 'staff', 'st'), '->> ''result''', '->> ''tier'''));
insert into j5_want values ('t6b_stale_tier', 'manager', 'stale 이면 지금 단계를 같이 돌려줌');
select pg_temp.j5_val('t7_self', 'adm', 'authenticated', pg_temp.tier_call('manager', 'admin', 'adm'));
insert into j5_want values ('t7_self', 'self', '자기 자신 거부');
select pg_temp.j5_val('t8_outsider', 'outsider', 'authenticated', pg_temp.tier_call('admin', 'staff', 'st2'));
insert into j5_want values ('t8_outsider', 'forbidden', '다른 회사 사람 거부');
select pg_temp.j5_val('t9_cross_org_member', 'adm', 'authenticated', pg_temp.tier_call('staff', 'admin', 'outsider', 'X'));
insert into j5_want values ('t9_cross_org_member', 'not_found', '내 회사 id + 남의 회사 멤버십 = 없음');
select pg_temp.j5_val('t10_other_org_param', 'adm', 'authenticated', pg_temp.tier_call('staff', 'admin', 'outsider', 'Z'));
insert into j5_want values ('t10_other_org_param', 'forbidden', '남의 회사 id 로 부르기 거부');
select pg_temp.j5_val('t11_anon', null, 'anon', pg_temp.tier_call('staff', 'staff', 'st2'));
insert into j5_want values ('t11_anon', '42501 permission denied for function change_member_tier', 'anon 실행 권한 없음');
select pg_temp.j5_val('t12_service', null, 'service_role', pg_temp.tier_call('staff', 'staff', 'st2'));
insert into j5_want values ('t12_service', '42501 permission denied for function change_member_tier', 'service_role 실행 권한 없음(로그인 사용자만)');
select pg_temp.j5_val('t13_adm_demote_adm2', 'adm', 'authenticated', pg_temp.tier_call('manager', 'admin', 'adm2'));
insert into j5_want values ('t13_adm_demote_adm2', 'ok', '어드민이 다른 어드민 내림(실제 어드민 1명 남음)');
select pg_temp.j5_val('t14_last_admin', 'op', 'authenticated', pg_temp.tier_call('manager', 'admin', 'adm'));
insert into j5_want values ('t14_last_admin', 'last_owner', '운영자(순서 = 어드민)가 마지막 실제 어드민을 내림 → 거부');
insert into j5_result select 't14b_tier_kept', tier::text from public.memberships where id = pg_temp.mid('adm');
insert into j5_want values ('t14b_tier_kept', 'admin', '거부 뒤 그대로');
select pg_temp.j5_val('t15_demote_operator_admin', 'adm', 'authenticated', pg_temp.tier_call('staff', 'admin', 'op'));
insert into j5_want values ('t15_demote_operator_admin', 'ok', '운영자 어드민 내리기는 실제 어드민 수와 무관');
select pg_temp.j5_val('t16_invalid', 'adm', 'authenticated', format(
  'select public.change_member_tier(%L, %L, null, ''staff'') ->> ''result''', pg_temp.org('X'), pg_temp.mid('st2')));
insert into j5_want values ('t16_invalid', 'invalid', '빈 값');
select pg_temp.j5_val('t17_empty_org', 'e_adm', 'authenticated', format(
  'select public.change_member_tier(%L, gen_random_uuid(), ''staff'', ''staff'') ->> ''result''', pg_temp.org('E')));
insert into j5_want values ('t17_empty_org', 'forbidden', '빈 회사(멤버 아님) 거부');

select pg_temp.j5_val('t18_mgr_demote_mgr', 'mgr', 'authenticated', pg_temp.tier_call('staff', 'manager', 'st'));
insert into j5_want values ('t18_mgr_demote_mgr', 'forbidden', '매니저가 다른 매니저(t5 로 올라간 st)를 내림 → 거부');
select pg_temp.j5_val('t19_suspended_actor', 'sus', 'authenticated', pg_temp.tier_call('manager', 'staff', 'st2'));
insert into j5_want values ('t19_suspended_actor', 'forbidden', '정지된 어드민 → 거부');
select pg_temp.j5_val('t20_operator_not_member', 'op_out', 'authenticated', pg_temp.tier_call('manager', 'staff', 'st2'));
insert into j5_want values ('t20_operator_not_member', 'forbidden', '활성 운영자라도 그 회사 멤버가 아니면 거부(actorRankInOrg 와 같음)');
insert into j5_result
select 't21_audit_member_tier', string_agg(a.feature || ':' || (a.metadata ->> 'tier_from') || ':' || (a.metadata ->> 'tier_to') || ':'
         || (a.actor_user_id = pg_temp.uid('adm'))::text, ',' order by a.created_at)
from public.audit_logs a
where a.organization_id = pg_temp.org('X') and a.action = 'member.tier' and a.target_id = pg_temp.mid('st');
insert into j5_want values ('t21_audit_member_tier', 'users:staff:manager:true', 'ok 한 번 = 기록 한 줄(같은 거래) · 거부 · stale 은 기록 없음');

-- ── M. apply_membership_change(서버 키) 도 J-D3(항목 1) ────────────────────────────────────────
create function pg_temp.amc(p_target text, p_actor text, p_expected text, p_role text, p_status text, p_tier text) returns text language sql as $f$
  select format(
    'select public.apply_membership_change(%L, %L, %L::public.organization_role, %s, %s, %s) ->> ''result''',
    pg_temp.mid(p_target), pg_temp.uid(p_actor), p_expected,
    case when p_role is null then 'null' else quote_literal(p_role) || '::public.organization_role' end,
    case when p_status is null then 'null' else quote_literal(p_status) || '::public.membership_status' end,
    case when p_tier is null then 'null' else quote_literal(p_tier) || '::public.org_tier' end)
$f$;
select pg_temp.j5_val('m1_mgr_role_promotes', null, 'service_role', pg_temp.amc('st2', 'mgr', 'part_time_staff', 'office_admin', null, null));
insert into j5_want values ('m1_mgr_role_promotes', 'forbidden', '매니저가 역할을 바꿔 단계가 어드민으로 오르는 길 → 거부');
select pg_temp.j5_val('m2_mgr_explicit_tier', null, 'service_role', pg_temp.amc('st2', 'mgr', 'part_time_staff', null, null, 'manager'));
insert into j5_want values ('m2_mgr_explicit_tier', 'forbidden', '서버 키 + p_tier 로 매니저가 올리기 → 거부(J5 전엔 통과)');
select pg_temp.j5_val('m3_mgr_same_tier_role', null, 'service_role', pg_temp.amc('st2', 'mgr', 'part_time_staff', 'staff', null, null));
insert into j5_want values ('m3_mgr_same_tier_role', 'ok', '역할만 바뀌고 단계가 그대로(스태프 → 스태프) → 허용');
select pg_temp.j5_val('m4_suspended_actor', null, 'service_role', pg_temp.amc('st2', 'sus', 'staff', null, null, 'manager'));
insert into j5_want values ('m4_suspended_actor', 'forbidden', '정지된 어드민 행위자 → 거부');
select pg_temp.j5_val('m5_outsider_actor', null, 'service_role', pg_temp.amc('st2', 'outsider', 'staff', null, null, 'manager'));
insert into j5_want values ('m5_outsider_actor', 'forbidden', '다른 회사 어드민 행위자 → 거부');
select pg_temp.j5_val('m6_status_only', null, 'service_role', pg_temp.amc('st2', 'mgr', 'staff', null, 'active', null));
insert into j5_want values ('m6_status_only', 'ok', '단계가 안 바뀌는 상태 변경은 이 검사 밖(앱 문이 봄)');
select pg_temp.j5_val('m7_adm_explicit_tier', null, 'service_role', pg_temp.amc('adm2', 'adm', 'office_admin', null, null, 'staff'));
insert into j5_want values ('m7_adm_explicit_tier', 'ok', '어드민은 누구든 어떤 단계로든');
insert into j5_result select 'm7b_tier_after', tier::text from public.memberships where id = pg_temp.mid('adm2');
insert into j5_want values ('m7b_tier_after', 'staff', '실제로 바뀜');
select pg_temp.j5_val('m8_authenticated', 'adm', 'authenticated', pg_temp.amc('st2', 'adm', 'staff', null, null, 'manager'));
insert into j5_want values ('m8_authenticated', '42501 permission denied for function apply_membership_change', '서버 키 전용 그대로');
-- 상태 바꾸기(정지 · 내보내기 · 다시 켜기): 스태프가 아닌 사람은 어드민만(재검사 중간 2)
select pg_temp.j5_val('m9_mgr_suspends_admin', null, 'service_role', pg_temp.amc('adm', 'mgr', null, null, 'suspended', null));
insert into j5_want values ('m9_mgr_suspends_admin', 'forbidden', '매니저가 어드민을 정지 → 거부');
select pg_temp.j5_val('m10_mgr_reactivates_admin', null, 'service_role', pg_temp.amc('sus', 'mgr', null, null, 'active', null));
insert into j5_want values ('m10_mgr_reactivates_admin', 'forbidden', '매니저가 정지된 어드민을 다시 켬(어드민 단계가 되살아남) → 거부');
insert into j5_result select 'm10b_sus_still_suspended', status::text from public.memberships where id = pg_temp.mid('sus');
insert into j5_want values ('m10b_sus_still_suspended', 'suspended', '거부면 그대로');
select pg_temp.j5_val('m11_adm_suspends_mgr', null, 'service_role', pg_temp.amc('st', 'adm', null, null, 'suspended', null));
insert into j5_want values ('m11_adm_suspends_mgr', 'ok', '어드민이 매니저(t5 로 올라간 st)를 정지 → 허용');
select pg_temp.j5_val('m11b_adm_reactivates_mgr', null, 'service_role', pg_temp.amc('st', 'adm', null, null, 'active', null));
insert into j5_want values ('m11b_adm_reactivates_mgr', 'ok', '어드민이 다시 켬 → 허용(뒤 케이스를 위해 되돌림)');
select pg_temp.j5_val('m12_mgr_suspends_staff', null, 'service_role', pg_temp.amc('st2', 'mgr', null, null, 'suspended', null));
insert into j5_want values ('m12_mgr_suspends_staff', 'ok', '매니저가 스태프를 정지 → 허용(지금과 같음)');
select pg_temp.j5_val('m12b_mgr_reactivates_staff', null, 'service_role', pg_temp.amc('st2', 'mgr', null, null, 'active', null));
insert into j5_want values ('m12b_mgr_reactivates_staff', 'ok', '매니저가 스태프를 다시 켬 → 허용(되돌림)');
select pg_temp.j5_val('m9_stale', null, 'service_role', pg_temp.amc('st2', 'adm', 'owner', null, null, 'manager'));
insert into j5_want values ('m9_stale', 'stale', '읽은 역할이 다르면 stale(J3 그대로)');

-- ── R. R-J21 운영자 켜기 ──────────────────────────────────────────────────────────────────────
select pg_temp.j5_val('r1_activate_sole_admin', null, 'postgres', format(
  'insert into public.platform_admins (user_id, is_active) values (%L, true) returning ''ok''', pg_temp.uid('y_adm')));
insert into j5_want values ('r1_activate_sole_admin', 'P0001 last_owner', '회사 Y 의 유일한 실제 어드민을 운영자로 → 거부');
select pg_temp.j5_val('r2_inactive_row_ok', null, 'postgres', format(
  'insert into public.platform_admins (user_id, is_active) values (%L, false) returning ''ok''', pg_temp.uid('y_adm')));
insert into j5_want values ('r2_inactive_row_ok', 'ok', '비활성 줄은 허용');
select pg_temp.j5_val('r3_flip_active', null, 'postgres', format(
  'with u as (update public.platform_admins set is_active = true where user_id = %L returning 1) select count(*)::text from u', pg_temp.uid('y_adm')));
insert into j5_want values ('r3_flip_active', 'P0001 last_owner', '비활성 → 활성 도 같은 검사');
select pg_temp.j5_val('r4_deactivate_op', null, 'postgres', format(
  'with u as (update public.platform_admins set is_active = false where user_id = %L returning 1) select count(*)::text from u', pg_temp.uid('op')));
insert into j5_want values ('r4_deactivate_op', '1', '운영자 끄기는 허용');

-- ── S. 공지 팀 스냅샷(결정 9 · R-J9) ─────────────────────────────────────────────────────────
insert into public.announcements (organization_id, title, content, created_by_user_id, target_scope, target_tiers, target_team_ids, status, published_at)
values (pg_temp.org('X'), 'j5 snap', 'x', pg_temp.uid('adm'), 'roles', '{staff}',
        array[pg_temp.team('X', 'custom'), (select id from public.teams where organization_id = pg_temp.org('X') and default_kind = 'field')],
        'published', now());
-- 'j5 snap' 은 adm 이 쓴 X 공지. Y 에도 공지 하나(y_adm) — 다른 회사 공지 id 거부를 보려고.
insert into public.announcements (organization_id, title, content, created_by_user_id, target_scope, status, published_at)
values (pg_temp.org('Y'), 'j5 y ann', 'x', pg_temp.uid('y_adm'), 'everyone', 'published', now());
-- 관리 권한(announcement.manage)이 있는 mgr 이 adm 의 공지 id 로 세면 adm 이 빠진다(수정 화면) — 공지 id 없으면 mgr 자신이 빠짐.
select pg_temp.j5_val('c19_ann_author_by_manager', 'mgr', 'authenticated', pg_temp.count_call('X', 'roles', '{admin}', '{}', 'null',
  (select id from public.announcements where title = 'j5 snap' and organization_id = pg_temp.org('X'))));
insert into j5_want values ('c19_ann_author_by_manager', '0', '어드민 단계 1명(adm) = 작성자라 빠짐');
select pg_temp.j5_val('c20_no_ann_by_manager', 'mgr', 'authenticated', pg_temp.count_call('X', 'roles', '{admin}', '{}', 'null'));
insert into j5_want values ('c20_no_ann_by_manager', '1', '공지 id 없으면 부른 mgr 만 빠짐 — adm 은 셈');
select pg_temp.j5_val('c21_ann_other_org', 'y_adm', 'authenticated', pg_temp.count_call('Y', 'everyone', '{}', '{}', 'null',
  (select id from public.announcements where title = 'j5 snap' and organization_id = pg_temp.org('X'))));
insert into j5_want values ('c21_ann_other_org', '22023 invalid_announcement', 'X 공지 id 로 Y 회사 수 세기 거부');
select pg_temp.j5_val('c22_ann_other_org_x', 'adm', 'authenticated', pg_temp.count_call('X', 'everyone', '{}', '{}', 'null',
  (select id from public.announcements where title = 'j5 y ann' and organization_id = pg_temp.org('Y'))));
insert into j5_want values ('c22_ann_other_org_x', '22023 invalid_announcement', 'Y 공지 id 로 X 회사 수 세기 거부');
select pg_temp.j5_val('c23_ann_service', null, 'service_role', pg_temp.count_call('X', 'everyone', '{}', '{}', 'null',
  (select id from public.announcements where title = 'j5 snap' and organization_id = pg_temp.org('X'))));
insert into j5_want values ('c23_ann_service', '5', '서버(service_role)도 공지 id 면 작성자 빼기');
insert into j5_result
select 's1_snapshot', string_agg((e ->> 'name') || ':' || (e ->> 'name_is_default'), ',' order by ord)
from public.announcements a, jsonb_array_elements(a.target_team_snapshot) with ordinality as x(e, ord)
where a.title = 'j5 snap' and a.organization_id = pg_temp.org('X');
insert into j5_want values ('s1_snapshot', 'custom:false,현장:true', '저장 때 이름 · 기본 여부 · 순서');

delete from public.teams where id = pg_temp.team('X', 'custom');
insert into j5_result
select 's2_ids_kept', cardinality(target_team_ids)::text from public.announcements where title = 'j5 snap' and organization_id = pg_temp.org('X');
insert into j5_want values ('s2_ids_kept', '2', '팀을 지워도 id 는 남음(R-J9)');

select pg_temp.j5_val('s3_resave', null, 'service_role', format(
  'with u as (update public.announcements set title = ''j5 snap'', target_team_ids = target_team_ids where title = ''j5 snap'' and organization_id = %L returning target_team_snapshot) select string_agg(e ->> ''name'', '','') from u, jsonb_array_elements(u.target_team_snapshot) e',
  pg_temp.org('X')));
insert into j5_want values ('s3_resave', 'custom,현장', '지운 팀이 든 공지 다시 저장 OK · 스냅샷 이름 유지');

select pg_temp.j5_val('s4_forge_snapshot', null, 'service_role', format(
  'with u as (update public.announcements set target_team_snapshot = ''[{"id":"x","name":"forged"}]'' where title = ''j5 snap'' and organization_id = %L returning target_team_snapshot) select jsonb_array_length(target_team_snapshot)::text || '':'' || (target_team_snapshot::text like ''%%forged%%'')::text from u',
  pg_temp.org('X')));
insert into j5_want values ('s4_forge_snapshot', '2:false', '보낸 스냅샷은 트리거가 덮어씀');

select pg_temp.j5_val('s5_new_with_deleted_team', null, 'service_role', format(
  'insert into public.announcements (organization_id, title, content, created_by_user_id, target_scope, target_team_ids, status) values (%L, ''j5 s5'', ''x'', %L, ''roles'', (select target_team_ids from public.announcements where title = ''j5 snap'' and organization_id = %L), ''draft'') returning id::text',
  pg_temp.org('X'), pg_temp.uid('adm'), pg_temp.org('X')));
insert into j5_want values ('s5_new_with_deleted_team', '23514 announcement target team must belong to the same organization', '새 공지에 지운 팀 id → 거부');

select pg_temp.j5_val('s6_other_org_team', null, 'service_role', format(
  'insert into public.announcements (organization_id, title, content, created_by_user_id, target_scope, target_team_ids, status) values (%L, ''j5 s6'', ''x'', %L, ''roles'', array[%L::uuid], ''draft'') returning id::text',
  pg_temp.org('X'), pg_temp.uid('adm'), (select id from public.teams where organization_id = pg_temp.org('Z') limit 1)));
insert into j5_want values ('s6_other_org_team', '23514 announcement target team must belong to the same organization', '다른 회사 팀 → 거부');

select pg_temp.j5_val('s7_reader_sees_snapshot', 'st2', 'authenticated', format(
  'select jsonb_array_length(target_team_snapshot)::text from public.announcements where title = ''j5 snap'' and organization_id = %L', pg_temp.org('X')));
insert into j5_want values ('s7_reader_sees_snapshot', '2', '대상 스태프는 공지 · 스냅샷을 읽음');
select pg_temp.j5_val('s8_outsider_reads', 'outsider', 'authenticated', format(
  'select count(*)::text from public.announcements where organization_id = %L', pg_temp.org('X')));
insert into j5_want values ('s8_outsider_reads', '0', '다른 회사 공지 0행');

-- 빈 회사 E 첫 멤버 → 기본 팀이 그때 생김(default_kind 저장)
insert into public.memberships (organization_id, user_id, role, status, tier)
values (pg_temp.org('E'), pg_temp.uid('e_adm'), 'owner', 'active', 'admin');
insert into j5_result
select 'a8_empty_org_first_member', string_agg(t.default_kind || ':' || t.name_is_default, ',')
from public.teams t where t.organization_id = pg_temp.org('E');
insert into j5_want values ('a8_empty_org_first_member', 'office:true', '빈 회사 첫 멤버(owner → 사무) → 기본 팀 1개');

-- 회사를 지우면 고용 형태 이력은 FK cascade 로 함께 지워진다(트리거가 막지 않음, pg_trigger_depth() > 1).
insert into public.employment_type_history (organization_id, user_id, employment_type, effective_from, created_by_user_id)
values (pg_temp.org('Y'), pg_temp.uid('y_adm'), 'salaried', current_date, pg_temp.uid('y_adm'));
select pg_temp.j5_val('e17_org_delete_cascade', null, 'postgres', format(
  'with d as (delete from public.organizations where id = %L returning 1) select count(*)::text from d', pg_temp.org('Y')));
insert into j5_want values ('e17_org_delete_cascade', '1', '회사 지우기 cascade 는 트리거에 안 막힘');
insert into j5_result select 'e17b_rows_left', count(*)::text from public.employment_type_history where organization_id = pg_temp.org('Y');
insert into j5_want values ('e17b_rows_left', '0', '이력도 함께 지워짐');

-- ── I. 초대코드 단계(J5 ⑦ · 202612220103) — 만들기 · 다시 켜기 · 합류 ─────────────────────────────
-- 앞 절(T · M · R)이 바꾼 단계를 처음대로 되돌린다: adm2 어드민 · st 스태프 · op 어드민 + 활성 운영자.
update public.memberships set tier = 'admin' where id in (pg_temp.mid('adm2'), pg_temp.mid('op'));
update public.memberships set tier = 'staff', role = 'staff' where id = pg_temp.mid('st');
update public.platform_admins set is_active = true where user_id = pg_temp.uid('op');
-- 만들기 = 서버(service_role)가 created_by_user_id 를 세션 사람으로 넣는 길. 결과 = tier:employment_type.
create function pg_temp.inv_ins(p_actor text, p_org text, p_code text, p_tier text, p_role text, p_emp text, p_active boolean default true)
returns text language sql as $f$
  select format(
    'insert into public.invite_codes (organization_id, code, name, default_role, tier, employment_type, expires_at, max_uses, is_active, created_by_user_id) values (%L, %L, ''j5 inv'', %L::public.organization_role, %s, %s, now() + interval ''1 day'', 5, %L, %s) returning coalesce(tier::text, ''-'') || '':'' || coalesce(employment_type, ''-'')',
    pg_temp.org(p_org), p_code, p_role,
    case when p_tier is null then 'null' else quote_literal(p_tier) || '::public.org_tier' end,
    case when p_emp is null then 'null' else quote_literal(p_emp) end,
    p_active,
    case when p_actor is null then 'null' else quote_literal(pg_temp.uid(p_actor)) || '::uuid' end)
$f$;
create function pg_temp.inv_id(p_code text) returns uuid language sql stable as
  $f$ select id from public.invite_codes where code = p_code $f$;
create function pg_temp.inv_act(p_actor text, p_code text, p_org text, p_active boolean) returns text language sql as $f$
  select format('select public.set_invite_code_active(%L::uuid, %L::uuid, %L::uuid, %L) ->> ''result''',
    pg_temp.uid(p_actor), pg_temp.inv_id(p_code), pg_temp.org(p_org), p_active)
$f$;
create function pg_temp.inv_join(p_slot text, p_code text) returns text language sql as $f$
  select format('select j.role::text || '':'' || j.status from public.join_organization_with_invite_code(%L::uuid, %L) j',
    pg_temp.uid(p_slot), p_code)
$f$;

select pg_temp.j5_val('i01_adm_admin_salaried', null, 'service_role', pg_temp.inv_ins('adm', 'X', 'J5I-ADM-1', 'admin', 'office_admin', 'salaried'));
insert into j5_want values ('i01_adm_admin_salaried', 'admin:salaried', '어드민: 어드민 단계 + 고용 형태');
select pg_temp.j5_val('i02_mgr_staff', null, 'service_role', pg_temp.inv_ins('mgr', 'X', 'J5I-MGR-1', 'staff', 'staff', null));
insert into j5_want values ('i02_mgr_staff', 'staff:-', '매니저: 스태프만(E3)');
select pg_temp.j5_val('i03_mgr_manager', null, 'service_role', pg_temp.inv_ins('mgr', 'X', 'J5I-MGR-2', 'manager', 'field_manager', null));
insert into j5_want values ('i03_mgr_manager', '42501 invite_tier_forbidden', '매니저가 매니저 단계 → 거부');
select pg_temp.j5_val('i04_mgr_admin', null, 'service_role', pg_temp.inv_ins('mgr', 'X', 'J5I-MGR-3', 'admin', 'office_admin', null));
insert into j5_want values ('i04_mgr_admin', '42501 invite_tier_forbidden', '매니저가 어드민 단계 → 거부');
select pg_temp.j5_val('i05_mgr_staff_emp', null, 'service_role', pg_temp.inv_ins('mgr', 'X', 'J5I-MGR-4', 'staff', 'part_time_staff', 'hourly'));
insert into j5_want values ('i05_mgr_staff_emp', '42501 invite_employment_admin_only', '고용 형태는 어드민만(결정 5)');
select pg_temp.j5_val('i06_mgr_old_role_admin', null, 'service_role', pg_temp.inv_ins('mgr', 'X', 'J5I-MGR-5', null, 'office_admin', null));
insert into j5_want values ('i06_mgr_old_role_admin', '42501 invite_tier_forbidden', 'tier 없이 어드민 역할 → 역할 기본 단계로 판정');
select pg_temp.j5_val('i07_st_staff', null, 'service_role', pg_temp.inv_ins('st', 'X', 'J5I-ST-1', 'staff', 'staff', null));
insert into j5_want values ('i07_st_staff', '42501 invite_tier_forbidden', '스태프는 못 만듦');
select pg_temp.j5_val('i08_outsider', null, 'service_role', pg_temp.inv_ins('outsider', 'X', 'J5I-OUT-1', 'staff', 'staff', null));
insert into j5_want values ('i08_outsider', '42501 invite_tier_forbidden', '다른 회사 어드민 → 거부');
select pg_temp.j5_val('i09_suspended', null, 'service_role', pg_temp.inv_ins('sus', 'X', 'J5I-SUS-1', 'staff', 'staff', null));
insert into j5_want values ('i09_suspended', '42501 invite_tier_forbidden', '정지된 어드민 → 거부');
select pg_temp.j5_val('i10_op_member', null, 'service_role', pg_temp.inv_ins('op', 'X', 'J5I-OP-1', 'admin', 'office_admin', 'hourly'));
insert into j5_want values ('i10_op_member', 'admin:hourly', '그 회사 멤버인 운영자 = 어드민');
select pg_temp.j5_val('i11_op_not_member', null, 'service_role', pg_temp.inv_ins('op_out', 'X', 'J5I-OP-2', 'staff', 'staff', null));
insert into j5_want values ('i11_op_not_member', '42501 invite_tier_forbidden', '회사 밖 운영자 → 거부');
select pg_temp.j5_val('i12_no_actor', null, 'service_role', pg_temp.inv_ins(null, 'X', 'J5I-NA-1', 'staff', 'staff', null));
insert into j5_want values ('i12_no_actor', '42501 invite_actor_required', '만든 사람 없이 → 거부');
select pg_temp.j5_val('i13_jwt_insert', 'adm', 'authenticated', pg_temp.inv_ins('adm', 'X', 'J5I-JWT-1', 'staff', 'staff', null));
insert into j5_want values ('i13_jwt_insert', '42501 permission denied for table invite_codes', '로그인 사용자 직접 쓰기 없음');
select pg_temp.j5_val('i14_anon_insert', null, 'anon', pg_temp.inv_ins('adm', 'X', 'J5I-ANON-1', 'staff', 'staff', null));
insert into j5_want values ('i14_anon_insert', '42501 permission denied for table invite_codes', 'anon 쓰기 없음');
select pg_temp.j5_val('i15_forged_actor', 'mgr', 'postgres_as', pg_temp.inv_ins('adm', 'X', 'J5I-FORGE-1', 'admin', 'office_admin', null));
insert into j5_want values ('i15_forged_actor', '42501 invite_tier_forbidden', 'JWT(mgr) 와 다른 created_by(adm) → 거부');

-- 예전 코드(J5 ⑦ 전 — tier · 고용 형태 없음): adm 이 만든 꺼진 「오피스 관리자」 · 꺼진 「아르바이트」 코드.
insert into public.invite_codes (organization_id, code, name, default_role, expires_at, max_uses, is_active, created_by_user_id)
values (pg_temp.org('X'), 'J5I-OLD-ADM', 'old', 'office_admin', now() + interval '1 day', 5, false, pg_temp.uid('adm')),
       (pg_temp.org('X'), 'J5I-OLD-PT', 'old', 'part_time_staff', now() + interval '1 day', 5, true, pg_temp.uid('adm')),
       (pg_temp.org('X'), 'J5I-EMP-OFF', 'emp', 'part_time_staff', now() + interval '1 day', 5, false, pg_temp.uid('adm'));
select set_config('foldy.invite_actor', pg_temp.uid('adm')::text, true);
update public.invite_codes set tier = 'staff', employment_type = 'hourly' where code = 'J5I-EMP-OFF';
select set_config('foldy.invite_actor', '', true);

select pg_temp.j5_val('i16_mgr_reenable_old_admin', null, 'service_role', pg_temp.inv_act('mgr', 'J5I-OLD-ADM', 'X', true));
insert into j5_want values ('i16_mgr_reenable_old_admin', 'forbidden', '예전 코드도 지금 규칙(역할 기본 단계 = 어드민)');
select pg_temp.j5_val('i17_adm_reenable_old_admin', null, 'service_role', pg_temp.inv_act('adm', 'J5I-OLD-ADM', 'X', true));
insert into j5_want values ('i17_adm_reenable_old_admin', 'ok', '어드민은 다시 켬');
select pg_temp.j5_val('i18_mgr_disable_admin', null, 'service_role', pg_temp.inv_act('mgr', 'J5I-OLD-ADM', 'X', false));
insert into j5_want values ('i18_mgr_disable_admin', 'forbidden', '끄기도 줄 수 있는 단계만(고치기 1 A)');
select pg_temp.j5_val('i19_mgr_reenable_emp', null, 'service_role', pg_temp.inv_act('mgr', 'J5I-EMP-OFF', 'X', true));
insert into j5_want values ('i19_mgr_reenable_emp', 'employment_admin_only', '고용 형태 든 스태프 코드는 매니저가 못 켬 — 따로 오류');
select pg_temp.j5_val('i20a_mgr_disable_own_staff', null, 'service_role', pg_temp.inv_act('mgr', 'J5I-MGR-1', 'X', false));
insert into j5_want values ('i20a_mgr_disable_own_staff', 'ok', '매니저: 스태프 코드 끄기');
select pg_temp.j5_val('i20b_mgr_reenable_own_staff', null, 'service_role', pg_temp.inv_act('mgr', 'J5I-MGR-1', 'X', true));
insert into j5_want values ('i20b_mgr_reenable_own_staff', 'ok', '매니저: 스태프 코드 다시 켜기');
select pg_temp.j5_val('i21_st_reenable', null, 'service_role', pg_temp.inv_act('st', 'J5I-EMP-OFF', 'X', true));
insert into j5_want values ('i21_st_reenable', 'forbidden', '스태프는 못 켬');
select pg_temp.j5_val('i22_other_org_scope', null, 'service_role', pg_temp.inv_act('outsider', 'J5I-OLD-ADM', 'Z', true));
insert into j5_want values ('i22_other_org_scope', 'not_found', '다른 회사 범위로는 그 코드가 안 잡힘');
select pg_temp.j5_val('i23_outsider_x', null, 'service_role', pg_temp.inv_act('outsider', 'J5I-OLD-ADM', 'X', true));
insert into j5_want values ('i23_outsider_x', 'forbidden', '다른 회사 어드민이 X 코드 켜기 → 거부');
select pg_temp.j5_val('i24_jwt_rpc', 'adm', 'authenticated', pg_temp.inv_act('adm', 'J5I-OLD-ADM', 'X', true));
insert into j5_want values ('i24_jwt_rpc', '42501 permission denied for function set_invite_code_active', 'RPC 는 서버 키만');
select pg_temp.j5_val('i25_anon_rpc', null, 'anon', pg_temp.inv_act('adm', 'J5I-OLD-ADM', 'X', true));
insert into j5_want values ('i25_anon_rpc', '42501 permission denied for function set_invite_code_active', 'anon RPC 없음');
select pg_temp.j5_val('i26_service_update_no_actor', null, 'service_role', format(
  'update public.invite_codes set is_active = true where id = %L returning code', pg_temp.inv_id('J5I-EMP-OFF')));
insert into j5_want values ('i26_service_update_no_actor', '42501 invite_actor_required', '서버 키 직접 켜기도 하는 사람 필요');
select pg_temp.j5_val('i27_service_disable_no_actor', null, 'service_role', format(
  'update public.invite_codes set is_active = false where id = %L returning code', pg_temp.inv_id('J5I-MGR-1')));
insert into j5_want values ('i27_service_disable_no_actor', '42501 invite_actor_required', '끄기도 하는 사람 필요');
select pg_temp.j5_val('i27b_mgr_disable_staff', null, 'service_role', pg_temp.inv_act('mgr', 'J5I-MGR-1', 'X', false));
insert into j5_want values ('i27b_mgr_disable_staff', 'ok', '매니저가 스태프 코드 끄기');
select pg_temp.j5_val('i28_mgr_change_tier', 'mgr', 'postgres_as', format(
  'update public.invite_codes set tier = ''admin'' where id = %L returning code', pg_temp.inv_id('J5I-OLD-PT')));
insert into j5_want values ('i28_mgr_change_tier', '42501 invite_tier_forbidden', '표 권한을 건너뛰어도 매니저가 켜진 코드를 어드민 단계로 못 바꿈');

-- 합류(서버 키 · onboarding 길)
select pg_temp.j5_val('i30_join_admin_salaried', null, 'service_role', pg_temp.inv_join('j1', 'J5I-ADM-1'));
insert into j5_want values ('i30_join_admin_salaried', 'office_admin:active', '어드민 코드로 합류');
insert into j5_result
select 'i31_join_tier_emp', m.tier::text || ':' || coalesce(h.employment_type, '-') || ':' || coalesce((h.created_by_user_id = pg_temp.uid('adm'))::text, '-')
       || ':' || coalesce((h.effective_from = (now() at time zone 'Asia/Tokyo')::date)::text, '-')
from public.memberships m
left join public.employment_type_history h on h.organization_id = m.organization_id and h.user_id = m.user_id
where m.organization_id = pg_temp.org('X') and m.user_id = pg_temp.uid('j1');
insert into j5_want values ('i31_join_tier_emp', 'admin:salaried:true:true', '단계 · 고용 형태(만든 사람 이름 · 회사 시간대 오늘)');
select pg_temp.j5_val('i32_join_old_code', null, 'service_role', pg_temp.inv_join('j2', 'J5I-OLD-PT'));
insert into j5_want values ('i32_join_old_code', 'part_time_staff:active', '예전 코드는 그대로 쓰임(결정 B)');
insert into j5_result
select 'i33_old_code_tier', m.tier::text || ':' || (select count(*) from public.employment_type_history h where h.organization_id = m.organization_id and h.user_id = m.user_id)
from public.memberships m where m.organization_id = pg_temp.org('X') and m.user_id = pg_temp.uid('j2');
insert into j5_want values ('i33_old_code_tier', 'staff:0', '역할 기본 단계 · 이력 없음');
-- adm2 가 고용 형태 든 코드를 만든 뒤 매니저로 내려가면 → 책임자가 더는 줄 수 없어 멈춤(i35 = ②)
select pg_temp.j5_val('i34_adm2_code', null, 'service_role', pg_temp.inv_ins('adm2', 'X', 'J5I-ADM2-1', 'staff', 'part_time_staff', 'hourly'));
insert into j5_want values ('i34_adm2_code', 'staff:hourly', 'adm2(어드민) 코드');
select pg_temp.j5_val('i34b_adm2_admin_code', null, 'service_role', pg_temp.inv_ins('adm2', 'X', 'J5I-ADM2-A', 'admin', 'office_admin', null));
insert into j5_want values ('i34b_adm2_admin_code', 'admin:-', 'adm2(어드민) 어드민 코드');
select pg_temp.j5_val('i34c_adm2_staff_code', null, 'service_role', pg_temp.inv_ins('adm2', 'X', 'J5I-ADM2-S', 'staff', 'staff', null));
insert into j5_want values ('i34c_adm2_staff_code', 'staff:-', 'adm2(어드민) 스태프 코드(고용 형태 없음)');
insert into public.invite_codes (organization_id, code, name, default_role, expires_at, max_uses, is_active, created_by_user_id)
values (pg_temp.org('X'), 'J5I-ADM2-OLD', 'old', 'office_admin', now() + interval '1 day', 5, true, pg_temp.uid('adm2'));
update public.memberships set tier = 'manager' where id = pg_temp.mid('adm2');
select pg_temp.j5_val('i35_join_issuer_demoted_emp', null, 'service_role', pg_temp.inv_join('j3', 'J5I-ADM2-1'));
insert into j5_want values ('i35_join_issuer_demoted_emp', 'P0001 invite_inactive', '② 책임자(매니저)가 고용 형태를 줄 수 없음 → 멈춤');
insert into j5_result
select 'i36_no_member_no_hist', (select count(*) from public.memberships where organization_id = pg_temp.org('X') and user_id = pg_temp.uid('j3'))
       || ':' || (select count(*) from public.employment_type_history where organization_id = pg_temp.org('X') and user_id = pg_temp.uid('j3'));
insert into j5_want values ('i36_no_member_no_hist', '0:0', '거절이면 멤버십 · 이력 모두 없음');
select pg_temp.j5_val('i35b_join_issuer_demoted_admin', null, 'service_role', pg_temp.inv_join('j3', 'J5I-ADM2-A'));
insert into j5_want values ('i35b_join_issuer_demoted_admin', 'P0001 invite_inactive', '② 어드민 코드 — 책임자가 매니저로 내려감');
select pg_temp.j5_val('i35c_join_issuer_demoted_old_role', null, 'service_role', pg_temp.inv_join('j3', 'J5I-ADM2-OLD'));
insert into j5_want values ('i35c_join_issuer_demoted_old_role', 'P0001 invite_inactive', '② 예전 역할 코드(office_admin → 어드민 단계)도 같은 규칙');
select pg_temp.j5_val('i35d_join_demoted_mgr_staff_code', null, 'service_role', pg_temp.inv_join('j3', 'J5I-ADM2-S'));
insert into j5_want values ('i35d_join_demoted_mgr_staff_code', 'staff:active', '매니저도 스태프는 줄 수 있음 → 합류');
-- 매니저가 책임자 멈춘 고용 형태 코드를 다시 켜기 → 따로 오류. 다른 어드민(adm)이 다시 켜면 책임자 = adm, 만든 사람은 그대로.
select pg_temp.j5_val('i35e_mgr_revouch_emp', null, 'service_role', pg_temp.inv_act('mgr', 'J5I-ADM2-1', 'X', true));
insert into j5_want values ('i35e_mgr_revouch_emp', 'employment_admin_only', '매니저는 고용 형태 코드를 다시 켤 수 없음');
select pg_temp.j5_val('i35f_adm_revouch', null, 'service_role', pg_temp.inv_act('adm', 'J5I-ADM2-1', 'X', true));
insert into j5_want values ('i35f_adm_revouch', 'ok', '켜진 채 멈춘 코드도 어드민이 다시 켬(보증)');
insert into j5_result
select 'i35g_issuer_after_revouch', (issued_by_user_id = pg_temp.uid('adm'))::text || ':' || (created_by_user_id = pg_temp.uid('adm2'))::text
from public.invite_codes where code = 'J5I-ADM2-1';
insert into j5_want values ('i35g_issuer_after_revouch', 'true:true', '책임자 = 다시 켠 사람, created_by 는 처음 만든 사람');
select pg_temp.j5_val('i35h_join_after_revouch', null, 'service_role', pg_temp.inv_join('j5', 'J5I-ADM2-1'));
insert into j5_want values ('i35h_join_after_revouch', 'part_time_staff:active', '다시 켠 뒤 합류');
insert into j5_result
select 'i35i_hist_actor_revoucher', h.employment_type || ':' || (h.created_by_user_id = pg_temp.uid('adm'))::text
from public.employment_type_history h where h.organization_id = pg_temp.org('X') and h.user_id = pg_temp.uid('j5');
insert into j5_want values ('i35i_hist_actor_revoucher', 'hourly:true', '이력 쓴 사람 = 다시 켠 사람(책임자)');
-- 책임자가 스태프로 내려가면 스태프 코드도 멈춤
update public.memberships set tier = 'staff' where id = pg_temp.mid('adm2');
select pg_temp.j5_val('i35j_join_issuer_staff', null, 'service_role', pg_temp.inv_join('j6', 'J5I-ADM2-S'));
insert into j5_want values ('i35j_join_issuer_staff', 'P0001 invite_inactive', '② 스태프 코드 — 책임자가 스태프로 내려감');
update public.memberships set tier = 'admin' where id = pg_temp.mid('adm2');
-- 책임자 정지 · 삭제
insert into public.memberships (organization_id, user_id, role, status, tier)
select pg_temp.org('X'), pg_temp.uid(s), 'office_admin', 'active', 'admin' from unnest(array['iss', 'del']) s;
select pg_temp.j5_val('i35k_iss_code', null, 'service_role', pg_temp.inv_ins('iss', 'X', 'J5I-ISS-1', 'staff', 'staff', null));
insert into j5_want values ('i35k_iss_code', 'staff:-', 'iss 코드');
select pg_temp.j5_val('i35l_del_code', null, 'service_role', pg_temp.inv_ins('del', 'X', 'J5I-DEL-1', 'staff', 'staff', null));
insert into j5_want values ('i35l_del_code', 'staff:-', 'del 코드');
update public.memberships set status = 'suspended' where id = pg_temp.mid('iss');
select pg_temp.j5_val('i35m_join_issuer_suspended', null, 'service_role', pg_temp.inv_join('j6', 'J5I-ISS-1'));
insert into j5_want values ('i35m_join_issuer_suspended', 'P0001 invite_inactive', '② 책임자가 활성 멤버가 아님');
delete from public.profiles where id = pg_temp.uid('del');
insert into j5_result
select 'i35n_issuer_deleted_null', (issued_by_user_id is null)::text || ':' || (created_by_user_id is null)::text
from public.invite_codes where code = 'J5I-DEL-1';
insert into j5_want values ('i35n_issuer_deleted_null', 'true:true', '프로필 삭제 → 책임자 · 만든 사람 null(FK SET NULL 이 트리거에 안 막힘)');
select pg_temp.j5_val('i35o_join_issuer_deleted', null, 'service_role', pg_temp.inv_join('j6', 'J5I-DEL-1'));
insert into j5_want values ('i35o_join_issuer_deleted', 'P0001 invite_inactive', '② 책임자 없음 = 멈춤');
select pg_temp.j5_val('i35p_mgr_revouch_deleted', null, 'service_role', pg_temp.inv_act('mgr', 'J5I-DEL-1', 'X', true));
insert into j5_want values ('i35p_mgr_revouch_deleted', 'ok', '스태프 코드는 매니저도 다시 켬(책임자 = 매니저)');
select pg_temp.j5_val('i35q_join_after_mgr_revouch', null, 'service_role', pg_temp.inv_join('j6', 'J5I-DEL-1'));
insert into j5_want values ('i35q_join_after_mgr_revouch', 'staff:active', '다시 켠 뒤 합류');
-- 'invited' 줄(staff) → 매니저 코드(adm 이 만듦)로 켜짐
select pg_temp.j5_val('i37_adm_manager_code', null, 'service_role', pg_temp.inv_ins('adm', 'X', 'J5I-ADM-2', 'manager', 'field_manager', null));
insert into j5_want values ('i37_adm_manager_code', 'manager:-', '어드민: 매니저 단계');
insert into public.memberships (organization_id, user_id, role, status) values (pg_temp.org('X'), pg_temp.uid('j4'), 'staff', 'invited');
select pg_temp.j5_val('i38_join_invited_row', null, 'service_role', pg_temp.inv_join('j4', 'J5I-ADM-2'));
insert into j5_want values ('i38_join_invited_row', 'field_manager:active', 'invited 줄 → 코드 역할');
insert into j5_result select 'i39_invited_tier', tier::text from public.memberships where organization_id = pg_temp.org('X') and user_id = pg_temp.uid('j4');
insert into j5_want values ('i39_invited_tier', 'manager', 'invited 줄 → 코드 단계');
insert into j5_result select 'i40_used_count', used_count::text from public.invite_codes where code = 'J5I-ADM-1';
insert into j5_want values ('i40_used_count', '1', '합류가 올리는 used_count 는 트리거에 안 막힘');
select pg_temp.j5_val('i41_jwt_join', 'j1', 'authenticated', pg_temp.inv_join('j1', 'J5I-MGR-1'));
insert into j5_want values ('i41_jwt_join', '42501 permission denied for function join_organization_with_invite_code', '합류 RPC 는 서버 키만');
select pg_temp.j5_val('i42_anon_join', null, 'anon', pg_temp.inv_join('j1', 'J5I-MGR-1'));
insert into j5_want values ('i42_anon_join', '42501 permission denied for function join_organization_with_invite_code', 'anon 합류 없음');
select pg_temp.j5_val('i43_join_disabled', null, 'service_role', pg_temp.inv_join('j2', 'J5I-MGR-1'));
insert into j5_want values ('i43_join_disabled', 'P0001 invite_inactive', '끈 코드(i27)로는 합류 못 함');

-- ── I2. 매니저가 어드민 코드(J5I-ADM-1, 켜짐)에 — 읽기 · 켜기 · 끄기 · 횟수 · 기한 · 지우기 모두 거부(고치기 1 A) ─────────
select pg_temp.j5_val('i50_mgr_read_jwt', 'mgr', 'authenticated', 'select count(*)::text from public.invite_codes');
insert into j5_want values ('i50_mgr_read_jwt', '42501 permission denied for table invite_codes', '로그인 사용자는 표를 못 읽음 — 목록은 서버가 단계로 거른다(앱 테스트)');
select pg_temp.j5_val('i51_mgr_on_admin', null, 'service_role', pg_temp.inv_act('mgr', 'J5I-ADM-1', 'X', true));
insert into j5_want values ('i51_mgr_on_admin', 'forbidden', '켜기(이미 켜짐 = 보증) 거부');
select pg_temp.j5_val('i52_mgr_off_admin', null, 'service_role', pg_temp.inv_act('mgr', 'J5I-ADM-1', 'X', false));
insert into j5_want values ('i52_mgr_off_admin', 'forbidden', '끄기 거부');
select pg_temp.j5_val('i53_mgr_max_admin', 'mgr', 'postgres_as', format(
  'update public.invite_codes set max_uses = 9 where id = %L returning code', pg_temp.inv_id('J5I-ADM-1')));
insert into j5_want values ('i53_mgr_max_admin', '42501 invite_tier_forbidden', '횟수 바꾸기 거부');
select pg_temp.j5_val('i54_mgr_expiry_admin', 'mgr', 'postgres_as', format(
  'update public.invite_codes set expires_at = now() + interval ''30 days'' where id = %L returning code', pg_temp.inv_id('J5I-ADM-1')));
insert into j5_want values ('i54_mgr_expiry_admin', '42501 invite_tier_forbidden', '기한 바꾸기 거부');
select pg_temp.j5_val('i55_mgr_delete_admin_rpc', null, 'service_role', format(
  'select public.delete_invite_code(%L::uuid, %L::uuid, %L::uuid) ->> ''result''', pg_temp.uid('mgr'), pg_temp.inv_id('J5I-ADM-1'), pg_temp.org('X')));
insert into j5_want values ('i55_mgr_delete_admin_rpc', 'forbidden', '지우기(RPC) 거부');
select pg_temp.j5_val('i56_mgr_delete_admin_direct', 'mgr', 'postgres_as', format(
  'delete from public.invite_codes where id = %L returning code', pg_temp.inv_id('J5I-ADM-1')));
insert into j5_want values ('i56_mgr_delete_admin_direct', '42501 invite_tier_forbidden', '지우기(표 권한 건너뜀) 거부');
select pg_temp.j5_val('i57_service_delete_no_actor', null, 'service_role', format(
  'delete from public.invite_codes where id = %L returning code', pg_temp.inv_id('J5I-ADM-1')));
insert into j5_want values ('i57_service_delete_no_actor', '42501 invite_actor_required', '서버 키 직접 지우기도 하는 사람 필요');
select pg_temp.j5_val('i58_delete_rpc_jwt', 'adm', 'authenticated', format(
  'select public.delete_invite_code(%L::uuid, %L::uuid, %L::uuid) ->> ''result''', pg_temp.uid('adm'), pg_temp.inv_id('J5I-ADM-1'), pg_temp.org('X')));
insert into j5_want values ('i58_delete_rpc_jwt', '42501 permission denied for function delete_invite_code', '지우기 RPC 는 서버 키만');
insert into j5_result select 'i59_admin_code_untouched', max_uses::text || ':' || is_active::text from public.invite_codes where code = 'J5I-ADM-1';
insert into j5_want values ('i59_admin_code_untouched', '5:true', '어드민 코드는 그대로');

-- ── I3. 트리거가 보는 칸 — 회사 옮기기 · 켜진 코드의 횟수 · 기한(고치기 1 B) · 책임자 칸 바깥 쓰기 ─────────────────
select pg_temp.j5_val('i60_adm_move_org', 'adm', 'postgres_as', format(
  'update public.invite_codes set organization_id = %L where id = %L returning code', pg_temp.org('Y'), pg_temp.inv_id('J5I-OLD-PT')));
insert into j5_want values ('i60_adm_move_org', '42501 invite_tier_forbidden', 'X 어드민이 코드를 Y 로 옮김 → Y 에선 순위 없음');
select pg_temp.j5_val('i61_yadm_move_org', 'y_adm', 'postgres_as', format(
  'update public.invite_codes set organization_id = %L where id = %L returning code', pg_temp.org('Y'), pg_temp.inv_id('J5I-OLD-PT')));
insert into j5_want values ('i61_yadm_move_org', '42501 invite_tier_forbidden', 'Y 어드민이 X 코드를 가져감 → X 에선 순위 없음');
select pg_temp.j5_val('i62_mgr_max_staff', 'mgr', 'postgres_as', format(
  'update public.invite_codes set max_uses = 9 where id = %L returning max_uses::text', pg_temp.inv_id('J5I-OLD-PT')));
insert into j5_want values ('i62_mgr_max_staff', '9', '매니저: 켜진 스태프 코드 횟수 바꾸기');
select pg_temp.j5_val('i63_st_max_staff', 'st', 'postgres_as', format(
  'update public.invite_codes set max_uses = 7 where id = %L returning code', pg_temp.inv_id('J5I-OLD-PT')));
insert into j5_want values ('i63_st_max_staff', '42501 invite_tier_forbidden', '스태프: 켜진 코드 횟수 바꾸기 거부');
select pg_temp.j5_val('i64_service_expiry_no_actor', null, 'service_role', format(
  'update public.invite_codes set expires_at = now() + interval ''90 days'' where id = %L returning code', pg_temp.inv_id('J5I-OLD-PT')));
insert into j5_want values ('i64_service_expiry_no_actor', '42501 invite_actor_required', '켜진 코드 기한 늘리기 — 하는 사람 필요');
select pg_temp.j5_val('i65_mgr_expiry_emp', 'mgr', 'postgres_as', format(
  'update public.invite_codes set expires_at = now() + interval ''90 days'' where id = %L returning code', pg_temp.inv_id('J5I-ADM2-1')));
insert into j5_want values ('i65_mgr_expiry_emp', '42501 invite_employment_admin_only', '켜진 고용 형태 코드 기한 → 어드민만');
select pg_temp.j5_val('i66_adm_max_admin', 'adm', 'postgres_as', format(
  'update public.invite_codes set max_uses = 6 where id = %L returning max_uses::text', pg_temp.inv_id('J5I-ADM-1')));
insert into j5_want values ('i66_adm_max_admin', '6', '어드민: 어드민 코드 횟수');
select pg_temp.j5_val('i67_forge_issuer', 'adm', 'postgres_as', format(
  'update public.invite_codes set issued_by_user_id = %L where id = %L returning (issued_by_user_id = %L)::text',
  pg_temp.uid('mgr'), pg_temp.inv_id('J5I-ADM-1'), pg_temp.uid('adm')));
insert into j5_want values ('i67_forge_issuer', 'true', '책임자를 다른 사람으로 → 무시(그대로 adm)');
select pg_temp.j5_val('i68_forge_issuer_service', null, 'service_role', format(
  'update public.invite_codes set issued_by_user_id = %L, created_by_user_id = %L where id = %L returning (issued_by_user_id = %L and created_by_user_id = %L)::text',
  pg_temp.uid('mgr'), pg_temp.uid('mgr'), pg_temp.inv_id('J5I-ADM-1'), pg_temp.uid('adm'), pg_temp.uid('adm')));
insert into j5_want values ('i68_forge_issuer_service', 'true', '서버 키로 책임자 · 만든 사람 바꾸기 → 무시');
select pg_temp.j5_val('i69_insert_issuer_forged', null, 'service_role', format(
  'insert into public.invite_codes (organization_id, code, name, default_role, tier, max_uses, expires_at, created_by_user_id, issued_by_user_id) values (%L, ''J5I-FI-1'', ''fi'', ''staff'', ''staff'', 3, now() + interval ''1 day'', %L, %L) returning (issued_by_user_id = %L)::text',
  pg_temp.org('X'), pg_temp.uid('mgr'), pg_temp.uid('adm'), pg_temp.uid('mgr')));
insert into j5_want values ('i69_insert_issuer_forged', 'true', '만들 때 책임자 값은 무시 → 하는 사람(mgr)');
insert into j5_result select 'i70_backfill_issuer', (issued_by_user_id = created_by_user_id)::text from public.invite_codes where code = 'J5I-OLD-ADM';
insert into j5_want values ('i70_backfill_issuer', 'true', '만들 때 책임자 = 만든 사람');
-- 꺼진 코드의 고용 형태 넣기 · 바꾸기 · 비우기도 어드민만(고치기 4 — 결정 2). J5I-MGR-1 = 꺼진 스태프 코드(i27b), J5I-EMP-OFF = 꺼진 hourly 코드.
select pg_temp.j5_val('i72_mgr_set_emp_off', 'mgr', 'postgres_as', format(
  'update public.invite_codes set employment_type = ''hourly'' where id = %L returning code', pg_temp.inv_id('J5I-MGR-1')));
insert into j5_want values ('i72_mgr_set_emp_off', '42501 invite_employment_admin_only', '매니저가 꺼진 코드에 고용 형태 넣기 → 거부');
select pg_temp.j5_val('i73_mgr_change_emp_off', 'mgr', 'postgres_as', format(
  'update public.invite_codes set employment_type = ''salaried'' where id = %L returning code', pg_temp.inv_id('J5I-EMP-OFF')));
insert into j5_want values ('i73_mgr_change_emp_off', '42501 invite_employment_admin_only', '매니저가 꺼진 코드 고용 형태 바꾸기 → 거부');
select pg_temp.j5_val('i74_mgr_clear_emp_off', 'mgr', 'postgres_as', format(
  'update public.invite_codes set employment_type = null where id = %L returning code', pg_temp.inv_id('J5I-EMP-OFF')));
insert into j5_want values ('i74_mgr_clear_emp_off', '42501 invite_employment_admin_only', '매니저가 꺼진 코드 고용 형태 비우기 → 거부');
select pg_temp.j5_val('i75_mgr_max_off_ok', 'mgr', 'postgres_as', format(
  'update public.invite_codes set max_uses = 8 where id = %L returning max_uses::text || '':'' || coalesce(employment_type, ''-'')', pg_temp.inv_id('J5I-EMP-OFF')));
insert into j5_want values ('i75_mgr_max_off_ok', '8:hourly', '꺼진 고용 형태 코드의 다른 칸(횟수)은 매니저도 고침 — 고용 형태는 그대로');
select pg_temp.j5_val('i76_adm_set_emp_off', 'adm', 'postgres_as', format(
  'update public.invite_codes set employment_type = ''hourly'' where id = %L returning coalesce(employment_type, ''-'') || '':'' || is_active::text', pg_temp.inv_id('J5I-MGR-1')));
insert into j5_want values ('i76_adm_set_emp_off', 'hourly:false', '어드민은 꺼진 코드에 고용 형태 넣기 됨');
-- 회사 옮기기: 두 회사 모두 어드민인 사람이 옮기면 책임자 = 옮긴 사람(고치기 4 — RLS 재감사 LOW)
-- (Y 는 e17 에서 지워졌다 — Z 를 쓴다)
insert into public.memberships (organization_id, user_id, role, status, tier) values (pg_temp.org('Z'), pg_temp.uid('adm2'), 'office_admin', 'active', 'admin');
select pg_temp.j5_val('i77_move_org_issuer', 'adm2', 'postgres_as', format(
  'update public.invite_codes set organization_id = %L where id = %L returning (organization_id = %L)::text || '':'' || (issued_by_user_id = %L)::text || '':'' || (created_by_user_id = %L)::text',
  pg_temp.org('Z'), pg_temp.inv_id('J5I-ADM-1'), pg_temp.org('Z'), pg_temp.uid('adm2'), pg_temp.uid('adm')));
insert into j5_want values ('i77_move_org_issuer', 'true:true:true', '두 회사 어드민이 옮김 → 책임자 = 옮긴 사람, 만든 사람은 그대로');
-- 고용 형태 코드의 회사 옮기기도 어드민만(고치기 4 보충). mgr 은 X · Z 둘 다 매니저 — 스태프 코드 단계는 두 회사에서 줄 수 있다.
insert into public.memberships (organization_id, user_id, role, status, tier) values (pg_temp.org('Z'), pg_temp.uid('mgr'), 'field_manager', 'active', 'manager');
select pg_temp.j5_val('i78_mgr_move_emp_org', 'mgr', 'postgres_as', format(
  'update public.invite_codes set organization_id = %L where id = %L returning code', pg_temp.org('Z'), pg_temp.inv_id('J5I-EMP-OFF')));
insert into j5_want values ('i78_mgr_move_emp_org', '42501 invite_employment_admin_only', '매니저가 꺼진 고용 형태 코드를 다른 회사로 옮기기 → 거부');
select pg_temp.j5_val('i78b_adm_move_emp_org', 'adm2', 'postgres_as', format(
  'update public.invite_codes set organization_id = %L where id = %L returning (organization_id = %L)::text || '':'' || coalesce(employment_type, ''-'') || '':'' || (issued_by_user_id = %L)::text',
  pg_temp.org('Z'), pg_temp.inv_id('J5I-EMP-OFF'), pg_temp.org('Z'), pg_temp.uid('adm2')));
insert into j5_want values ('i78b_adm_move_emp_org', 'true:hourly:true', '두 회사 어드민은 고용 형태 코드도 옮김 → 책임자 = 옮긴 사람');

-- 고용 이력 합류 길: 거래 설정만으로는 맞지 않는 줄을 못 넣는다
select pg_temp.j5_val('i71_join_guc_forged', null, 'postgres', format(
  $q$select set_config('foldy.employment_join', %L, true); insert into public.employment_type_history (organization_id, user_id, employment_type, effective_from, created_by_user_id) values (%L, %L, 'salaried', current_date, %L) returning 'inserted'$q$,
  pg_temp.inv_id('J5I-ADM2-1'), pg_temp.org('X'), pg_temp.uid('st2'), pg_temp.uid('mgr')));
insert into j5_want values ('i71_join_guc_forged', '42501 employment_type_admin_only', '합류 길 설정 + 맞지 않는 줄(형태 · 쓴 사람) → 거부');
select set_config('foldy.employment_join', '', true);

-- ── 결과 ─────────────────────────────────────────────────────────────────────────────────────
select w.case_id, r.got, w.want,
       case when r.got = w.want then 'pass' else 'FAIL' end as verdict, w.note
from j5_want w left join j5_result r using (case_id)
order by w.case_id;

select 'cases ' || count(*) || ' | pass ' || count(*) filter (where r.got = w.want)
       || ' | fail ' || count(*) filter (where r.got is distinct from w.want) as summary
from j5_want w left join j5_result r using (case_id);

rollback;
