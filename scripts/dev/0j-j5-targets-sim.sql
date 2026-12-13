-- 0-J J5 ⑤⑥ (공지 대상 화면) 시뮬레이션 — **로컬 전용 · 끝에 rollback**(아무것도 남기지 않는다). 운영 DB 에서 돌리지 않는다.
-- 202612220101_j5_tier_teams_targets.sql(+ 202612220102_teams_grants.sql) **적용 뒤** 돌린다. 새 회사를 만들어 회사 이름 · id 에 기대지 않는다(규칙 11).
-- 실행: docker exec -i supabase_db_local-sb psql -U postgres -X -v ON_ERROR_STOP=1 < scripts/dev/0j-j5-targets-sim.sql
-- 마지막 줄: cases N | pass N | fail 0.
--
-- 보는 것: 작성 창이 보내는 저장(다른 회사 팀 거부 · 스태프 저장 거부 · 팀 이름 스냅숏), 어드민 · 매니저 · 스태프 · 다른 회사가
--   공지 목록에서 무엇을 보는지(RLS 읽기 정책 그대로 — 화면 대상 글자는 이 행에서 만든다), 작성 창 숫자(RPC) = 실제로 보이는 사람 수.
-- 사람 · 회사 구성(준비 부분)은 0j-j5-role-sim.sql 과 같다(복사 — 그 파일은 건드리지 않는다).

begin;

create temp table j5_people (slot text primary key, user_id uuid);
create temp table j5_org (slot text primary key, org uuid);
create temp table j5_result (case_id text primary key, got text);
create temp table j5_want (case_id text primary key, want text, note text);
grant all on j5_people, j5_org, j5_result, j5_want to authenticated, anon, service_role;

insert into j5_people (slot, user_id)
select s, gen_random_uuid() from unnest(array['adm', 'adm2', 'mgr', 'st', 'st2', 'op', 'y_adm', 'outsider', 'e_adm', 'sus', 'op_out']) as s;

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

-- p_announcement: 공지 id 또는 null(새 공지 — 함수가 부른 사람을 뺀다). J5 ⑤ 고치기 2.
create function pg_temp.count_call(p_org text, p_scope text, p_tiers text, p_emp text, p_teams text, p_announcement uuid default null)
returns text language sql as $f$
  select format(
    'select public.count_announcement_recipients(%L::uuid, %L::public.announcement_target_scope, %L::public.org_tier[], %L::text[], %s, %s)::text',
    pg_temp.org(p_org), p_scope, p_tiers, p_emp, p_teams,
    case when p_announcement is null then 'null' else quote_literal(p_announcement) || '::uuid' end)
$f$;


-- ── 준비: mgr 를 사용자 팀 custom 으로(팀 대상 확인용) ─────────────────────────────────────────
update public.memberships set team_id = pg_temp.team('X', 'custom') where id = pg_temp.mid('mgr');

-- 작성 창이 저장하는 모양 그대로(target_roles 는 빈 배열 — J5 ⑤ 새 저장). 모두 adm2 가 씀.
create temp table j5t_ann (slot text primary key, tiers public.org_tier[], emp text[], teams uuid[], scope text, status text);
grant all on j5t_ann to authenticated, anon, service_role;
insert into j5t_ann values
  ('t1_all', '{}', '{}', '{}', 'everyone', 'published'),
  ('t2_mgr', '{manager}', '{}', '{}', 'roles', 'published'),
  ('t3_adm', '{admin}', '{}', '{}', 'roles', 'published'),
  ('t4_staff_hourly', '{staff}', '{hourly}', '{}', 'roles', 'published'),
  ('t5_salaried', '{}', '{salaried}', '{}', 'roles', 'published'),
  ('t6_custom', '{}', '{}', array[pg_temp.team('X', 'custom')], 'roles', 'published'),
  ('t7_draft_adm', '{admin}', '{}', '{}', 'roles', 'draft');

-- ── W. 저장(작성 창 → 서버 액션 → DB) ───────────────────────────────────────────────────────
-- 공지 쓰기는 서버가 서비스 키로만 한다(API 역할엔 announcements 쓰기 권한 없음 — 202611120003). 그래서 저장은 service_role 로.
select pg_temp.j5_val('w1_server_saves_all', null, 'service_role', format($q$
  with i as (
    insert into public.announcements (organization_id, title, content, created_by_user_id, target_scope, target_roles, target_tiers,
                                      target_employment_types, target_team_ids, status, published_at)
    select %L, 'j5t ' || a.slot, 'x', %L, a.scope::public.announcement_target_scope, '{}', a.tiers, a.emp, a.teams,
           a.status::public.announcement_status, case when a.status = 'published' then now() end
    from j5t_ann a
    returning 1)
  select count(*)::text from i$q$, pg_temp.org('X'), pg_temp.uid('adm2')));
insert into j5_want values ('w1_server_saves_all', '7', '서버가 세 칸 대상 공지 7개 저장(target_roles 빈 배열)');

-- 다른 회사(Z)의 팀을 X 공지에 넣으면 DB 트리거가 거부(서버 액션은 그 전에 invalid_target).
insert into public.teams (organization_id, name, kind) values (pg_temp.org('Z'), 'z team', 'field');
select pg_temp.j5_val('w2_other_org_team', null, 'service_role', format(
  'insert into public.announcements (organization_id, title, content, created_by_user_id, target_scope, target_team_ids, status) values (%L, ''j5t bad'', ''x'', %L, ''roles'', array[%L::uuid], ''draft'') returning id::text',
  pg_temp.org('X'), pg_temp.uid('adm2'), pg_temp.team('Z', 'z team')));
insert into j5_want values ('w2_other_org_team', '23514 announcement target team must belong to the same organization', '다른 회사 팀 → 서비스 키로도 DB 가 거부');

select pg_temp.j5_val('w3_other_org_team_update', null, 'service_role', format(
  'update public.announcements set target_team_ids = array[%L::uuid] where organization_id = %L and title = ''j5t t6_custom'' returning id::text',
  pg_temp.team('Z', 'z team'), pg_temp.org('X')));
insert into j5_want values ('w3_other_org_team_update', '23514 announcement target team must belong to the same organization', '수정으로 바꿔 넣어도 거부');

select pg_temp.j5_val('w4_direct_write_admin', 'adm2', 'authenticated', format(
  'insert into public.announcements (organization_id, title, content, created_by_user_id, target_scope, status) values (%L, ''j5t direct'', ''x'', %L, ''everyone'', ''draft'') returning id::text',
  pg_temp.org('X'), pg_temp.uid('adm2')));
insert into j5_want values ('w4_direct_write_admin', '42501 permission denied for table announcements', '앱 열쇠로 직접 쓰기는 어드민도 막힘 — 서버 액션(권한 확인)만');
select pg_temp.j5_val('w4b_direct_write_staff', 'st2', 'authenticated', format(
  'insert into public.announcements (organization_id, title, content, created_by_user_id, target_scope, status) values (%L, ''j5t st'', ''x'', %L, ''everyone'', ''draft'') returning id::text',
  pg_temp.org('X'), pg_temp.uid('st2')));
insert into j5_want values ('w4b_direct_write_staff', '42501 permission denied for table announcements', '스태프 직접 쓰기 막힘');

-- 스냅숏 — 저장 때 트리거가 팀 이름을 남긴다(지워진 팀 표시 「(삭제됨) 이름」의 재료).
insert into j5_result
select 'w5_snapshot_name', string_agg(e ->> 'name', ',')
from public.announcements a, jsonb_array_elements(a.target_team_snapshot) e
where a.organization_id = pg_temp.org('X') and a.title = 'j5t t6_custom';
insert into j5_want values ('w5_snapshot_name', 'custom', '팀 이름 스냅숏');

-- ── R. 읽기: 각 사람이 공지 목록에서 보는 것(RLS 그대로) ─────────────────────────────────────
create function pg_temp.sees(p_case text, p_slot text, p_want text, p_note text) returns void language plpgsql as $f$
begin
  perform pg_temp.j5_val(p_case, p_slot, 'authenticated',
    $q$ select coalesce(string_agg(substr(title, 5), ',' order by title), '-') from public.announcements where title like 'j5t t%' $q$);
  insert into j5_want values (p_case, p_want, p_note);
end;
$f$;

select pg_temp.sees('r1_admin_sees', 'adm', 't1_all,t3_adm,t5_salaried,t7_draft_adm', '어드민(정직원): 전체 · 어드민 대상 · 정직원 대상 + 관리 권한으로 초안');
select pg_temp.sees('r2_manager_sees', 'mgr', 't1_all,t2_mgr,t5_salaried,t6_custom,t7_draft_adm', '매니저(정직원 · custom 팀): 전체 · 매니저 · 정직원 · 팀 대상 + 관리 권한(announcement.manage)으로 초안 — 게시된 어드민 대상(t3)은 안 보임');
select pg_temp.sees('r3_staff_hourly_sees', 'st', 't1_all,t4_staff_hourly', '스태프(아르바이트): 전체 · 스태프이면서 아르바이트만 — 대상 밖 공지는 안 보임');
select pg_temp.sees('r4_staff_pt_sees', 'st2', 't1_all,t4_staff_hourly', '이력 없는 아르바이트(기본 hourly)도 같은 대상');
select pg_temp.sees('r5_outsider_sees', 'outsider', '-', '다른 회사 어드민: 0개');

-- 스태프가 대상 밖 공지를 id 로 직접 읽어도 0행(상세 화면 notFound 와 같은 판정).
select pg_temp.j5_val('r6_staff_direct_read', 'st', 'authenticated', format(
  'select count(*)::text from public.announcements where id = (select id from public.announcements where organization_id = %L and title = ''j5t t2_mgr'')',
  pg_temp.org('X')));
insert into j5_want values ('r6_staff_direct_read', '0', '대상 밖 공지는 id 로도 못 읽음');

-- ── N. 작성 창 숫자(RPC) ──────────────────────────────────────────────────────────────────
-- X 활성 멤버: adm · adm2 · op(어드민) · mgr(매니저 · custom) · st · st2(스태프 · 아르바이트).
-- 새 공지를 쓰는 adm2 가 세면 adm2 가 빠진다(공지 id 없음). 고치는 공지는 그 id — 함수가 작성자(adm2)를 뺀다.
select pg_temp.j5_val('n1_count_all', 'adm2', 'authenticated', pg_temp.count_call('X', 'everyone', '{}', '{}', 'null'));
insert into j5_want values ('n1_count_all', '5', '전체 6명 − 쓴 사람');
select pg_temp.j5_val('n2_count_staff_hourly', 'adm2', 'authenticated', pg_temp.count_call('X', 'roles', '{staff}', '{hourly}', 'null'));
insert into j5_want values ('n2_count_staff_hourly', '2', 'st · st2');
select pg_temp.j5_val('n4_count_custom', 'mgr', 'authenticated', pg_temp.count_call('X', 'roles', '{}', '{}',
  format('array[%L]::uuid[]', pg_temp.team('X', 'custom')),
  (select id from public.announcements where organization_id = pg_temp.org('X') and title = 'j5t t2_mgr')));
insert into j5_want values ('n4_count_custom', '1', '매니저도 셈(adm2 공지 id → 작성자 adm2 빠짐) — custom 팀 = mgr');
select pg_temp.j5_val('n5_count_mgr_and_hourly', 'adm2', 'authenticated', pg_temp.count_call('X', 'roles', '{manager}', '{hourly}', 'null'));
insert into j5_want values ('n5_count_mgr_and_hourly', '0', '칸끼리 이면서 — 0명(작성 창: 조건에 맞는 사람이 없어요 · 게시 막힘)');
select pg_temp.j5_val('n6_count_by_staff', 'st', 'authenticated', pg_temp.count_call('X', 'everyone', '{}', '{}', 'null'));
insert into j5_want values ('n6_count_by_staff', '42501 forbidden', '스태프는 숫자를 못 셈');
select pg_temp.j5_val('n7_count_other_org', 'outsider', 'authenticated', pg_temp.count_call('X', 'everyone', '{}', '{}', 'null'));
insert into j5_want values ('n7_count_other_org', '42501 forbidden', '다른 회사 어드민은 X 를 못 셈');

-- 숫자 = 실제로 보이는 사람 — 게시한 대상 공지마다 「RLS 로 그 공지를 읽는 X 멤버 수(쓴 사람 뺌)」 vs RPC.
create temp table j5t_vis (slot text, user_slot text, sees boolean);
grant all on j5t_vis to authenticated, anon, service_role;
create function pg_temp.vis_for(p_user text) returns void language plpgsql as $f$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.uid(p_user), 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into j5t_vis
  select a.slot, p_user, exists (select 1 from public.announcements x where x.title = 'j5t ' || a.slot)
  from j5t_ann a where a.status = 'published';
  reset role;
  perform set_config('request.jwt.claims', '', true);
end;
$f$;
select pg_temp.vis_for(s) from unnest(array['adm', 'op', 'mgr', 'st', 'st2']) as s;
insert into j5_result
select 'n8_count_equals_visibility',
  string_agg(case when v.n = public.count_announcement_recipients(pg_temp.org('X'), a.scope::public.announcement_target_scope, a.tiers, a.emp,
                                                                   a.teams,
                                                                   (select x.id from public.announcements x
                                                                    where x.organization_id = pg_temp.org('X') and x.title = 'j5t ' || a.slot))
                  then 'ok' else a.slot end, ',' order by a.slot)
from j5t_ann a
join (select slot, count(*) filter (where sees) as n from j5t_vis group by slot) v using (slot)
where a.status = 'published';
insert into j5_want values ('n8_count_equals_visibility', 'ok,ok,ok,ok,ok,ok', '공지 6개 모두 작성 창 숫자 = 실제로 보이는 사람 수');

-- ── 결과 ─────────────────────────────────────────────────────────────────────────────────────
select w.case_id, r.got, w.want,
       case when r.got = w.want then 'pass' else 'FAIL' end as verdict, w.note
from j5_want w left join j5_result r using (case_id)
order by w.case_id;

select 'cases ' || count(*) || ' | pass ' || count(*) filter (where r.got = w.want)
       || ' | fail ' || count(*) filter (where r.got is distinct from w.want) as summary
from j5_want w left join j5_result r using (case_id);

rollback;
