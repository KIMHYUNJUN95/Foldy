-- 0-J J6c 1단계 역할 시뮬레이션 — **로컬 전용 · 끝에 rollback**(아무것도 남기지 않는다). 운영 DB 에서 돌리지 않는다.
-- 202701180101 · 202701180201 **적용 뒤** 돌린다. 새 회사를 만들어 회사 이름 · id 에 기대지 않는다(규칙 11).
-- 실행: docker exec -i supabase_db_local-sb psql -U postgres -X -v ON_ERROR_STOP=1 < scripts/dev/j6c-1-role-sim.sql
-- 마지막 줄: cases N | pass N | fail 0. 실패한 칸은 그 위 표에 got / want 로 나온다.
--
-- 회사 X: adm(어드민 · 옛 owner) · adm2(어드민 · 옛 office_admin) · mgr(매니저) · st · st2(스태프), 합류할 사람 j1~j4.
-- 「옛 모양」 = 지금 앱이 보내는 인자 · 칸 그대로, 「새 모양」 = 역할을 빼고 단계로.
--   i*  초대 코드 만들기(invite_codes_tier_guard) — 역할 없이 단계만 → 역할 채움 · 둘 다 없음 거절 · 옛 모양 그대로
--   j*  초대 수락(join_organization_with_invite_code(p_user_id, p_code)) — 역할 · 단계 · 기본 팀 · 고용 이력
--   c*  멤버십 직접 넣기(콘솔 회사 만들기 길 = 서비스 키 upsert) — 옛 모양(role owner) · 역할 생략 · 단계 생략 · 둘 다 생략
--   m*  apply_membership_change — 옛 모양(p_expected_role) · 새 모양(p_expected_tier · p_expected_status) · 낡음 · 권한 · 마지막 어드민
--   l*  approve_annual_leave_request_atomic — 옛 6인자 · p_approved_role 생략 · 값 넣기 · 로그인 사용자 실행 불가
--   e*  member_employment_type — 이력 없음 = salaried(역할로 짐작 안 함)
--   p*  적용 순서 · 아르바이트 이력 — 0101 없이 0201 머리 확인이 멈춤 · 0101 채우기가 초대됨 · 정지 아르바이트도 채움 · 그 뒤 통과
--       (아래 두 덩어리는 마이그레이션 글자 그대로 옮긴 것 — src/lib/__tests__/j6c-1-migration.test.ts 가 같은지 본다)
--   m12~ 단계만 바꾸기(호환 트리거 UPDATE) — 아르바이트 → 매니저 단계 = field_manager · 이미 맞는 owner 는 그대로
--   g*  권한(서비스 키만) · 같은 이름 판 하나 · BEFORE ROW 트리거 실제 순서

begin;

create temp table j6c_people (slot text primary key, user_id uuid);
create temp table j6c_ctx (k text primary key, v text);
create temp table j6c_result (case_id text primary key, got text);
create temp table j6c_want (case_id text primary key, want text, note text);
grant all on j6c_people, j6c_ctx, j6c_result, j6c_want to authenticated, anon, service_role;

insert into j6c_people (slot, user_id)
select s, gen_random_uuid()
from unnest(array['adm', 'adm2', 'mgr', 'st', 'st2', 'j1', 'j2', 'j3', 'j4', 'c1', 'c2', 'c4', 'c5', 'p1', 'p2', 'p3']) as s;

insert into auth.users (id, aud, role, email)
select user_id, 'authenticated', 'authenticated', 'j6c-sim-' || slot || '-' || substr(user_id::text, 1, 8) || '@example.invalid'
from j6c_people;

insert into public.profiles (id, name, phone_number)
select p.user_id, 'j6c sim ' || p.slot, '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0')
from j6c_people p;

with o as (
  insert into public.organizations (name, slug, timezone, currency_code, country_code, default_locale)
  values ('j6c sim X', 'j6c-sim-x-' || substr(md5(random()::text), 1, 8), 'Asia/Tokyo', 'JPY', 'JP', 'ja')
  returning id
)
insert into j6c_ctx (k, v) select 'org', id::text from o;

insert into public.memberships (organization_id, user_id, role, status, tier)
select (select v::uuid from j6c_ctx where k = 'org'), p.user_id, v.role::public.organization_role, 'active', v.tier::public.org_tier
from (values ('adm', 'owner', 'admin'),
             ('adm2', 'office_admin', 'admin'),
             ('mgr', 'field_manager', 'manager'),
             ('st', 'staff', 'staff'),
             ('st2', 'staff', 'staff')) as v(slot, role, tier)
join j6c_people p on p.slot = v.slot;

-- ── 도우미 ────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.uid(p_slot text) returns uuid language sql stable as
  $f$ select user_id from j6c_people where slot = p_slot $f$;
create function pg_temp.org() returns uuid language sql stable as
  $f$ select v::uuid from j6c_ctx where k = 'org' $f$;
create function pg_temp.mid(p_slot text) returns uuid language sql stable as
  $f$ select m.id from public.memberships m
       where m.organization_id = (select v::uuid from j6c_ctx where k = 'org')
         and m.user_id = (select user_id from j6c_people where slot = p_slot) $f$;
-- 한 사람 요약: 역할|단계|상태|팀 종류
create function pg_temp.member(p_slot text, p_org uuid default null) returns text language sql stable as
  $f$ select m.role || '|' || m.tier || '|' || m.status || '|' || coalesce(t.kind::text, '-')
        from public.memberships m left join public.teams t on t.id = m.team_id
       where m.organization_id = coalesce(p_org, (select v::uuid from j6c_ctx where k = 'org'))
         and m.user_id = (select user_id from j6c_people where slot = p_slot) $f$;

-- p_role: authenticated(사람 slot 의 JWT) · anon · service_role · postgres. 결과 = 첫 칸 글자, 실패면 sqlstate + 메시지.
create function pg_temp.val(p_case text, p_slot text, p_role text, p_sql text) returns void language plpgsql as $f$
declare
  v_uid uuid := case when p_role = 'authenticated' then (select user_id from j6c_people where slot = p_slot) end;
  v_out text;
begin
  begin
    perform set_config('request.jwt.claims',
      case when v_uid is null then json_build_object('role', p_role)::text
           else json_build_object('sub', v_uid, 'role', 'authenticated')::text end, true);
    perform set_config('request.jwt.claim.sub', coalesce(v_uid::text, ''), true);
    if p_role <> 'postgres' then
      execute format('set local role %I', p_role);
    end if;
    execute p_sql into v_out;
  exception when others then
    v_out := sqlstate || ' ' || sqlerrm;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  insert into j6c_result values (p_case, coalesce(v_out, '<null>'));
end;
$f$;

-- 서비스 키로 초대 코드 넣기(앱 createInviteCode 와 같음 — 하는 사람 = created_by). p_role null = 새 모양(역할 칸 생략)
create function pg_temp.invite_sql(p_code text, p_role text, p_tier text, p_emp text, p_by text default 'adm') returns text
language sql stable as $f$
  select case when p_role is null then format(
    'insert into public.invite_codes (organization_id, code, name, tier, employment_type, expires_at, max_uses, created_by_user_id)
     values (%L, %L, %L, %L::public.org_tier, %L, now() + interval ''7 days'', 5, %L) returning default_role::text || ''|'' || coalesce(tier::text, ''-'')',
    pg_temp.org(), p_code, p_code, p_tier, p_emp, pg_temp.uid(p_by))
  else format(
    'insert into public.invite_codes (organization_id, code, name, default_role, tier, employment_type, expires_at, max_uses, created_by_user_id)
     values (%L, %L, %L, %L::public.organization_role, %L::public.org_tier, %L, now() + interval ''7 days'', 5, %L) returning default_role::text || ''|'' || coalesce(tier::text, ''-'')',
    pg_temp.org(), p_code, p_code, p_role, p_tier, p_emp, pg_temp.uid(p_by)) end
$f$;

-- 초대 수락(앱 onboarding 과 같은 이름 인자) → 결과 role | 멤버 요약 | 그날 고용 형태
create function pg_temp.join_sql(p_slot text, p_code text) returns text language sql stable as $f$
  select format(
    'select (select r.role::text from public.join_organization_with_invite_code(p_user_id => %L::uuid, p_code => %L) r)',
    pg_temp.uid(p_slot), p_code)
$f$;

-- ── i: 초대 코드 만들기 ─────────────────────────────────────────────────────────────────────────
select pg_temp.val('i01_tier_only_hourly', null, 'service_role', pg_temp.invite_sql('J6CSIMH1', null, 'staff', 'hourly'));
insert into j6c_want values ('i01_tier_only_hourly', 'part_time_staff|staff', '역할 없이 스태프 + 시급 → 표시 역할 part_time_staff');
select pg_temp.val('i02_tier_only_staff', null, 'service_role', pg_temp.invite_sql('J6CSIMS1', null, 'staff', null));
insert into j6c_want values ('i02_tier_only_staff', 'staff|staff', '스태프 + 고용 형태 없음 → staff');
select pg_temp.val('i03_tier_only_manager', null, 'service_role', pg_temp.invite_sql('J6CSIMM1', null, 'manager', null));
insert into j6c_want values ('i03_tier_only_manager', 'field_manager|manager', '매니저 → field_manager');
select pg_temp.val('i04_tier_only_admin', null, 'service_role', pg_temp.invite_sql('J6CSIMA1', null, 'admin', 'salaried'));
insert into j6c_want values ('i04_tier_only_admin', 'office_admin|admin', '어드민 → office_admin');
select pg_temp.val('i05_neither', null, 'service_role', pg_temp.invite_sql('J6CSIMX1', null, null, null));
insert into j6c_want values ('i05_neither', '23502 invite_tier_required', '역할 · 단계 둘 다 없음 → 거절');
select pg_temp.val('i06_old_shape', null, 'service_role', pg_temp.invite_sql('J6CSIMO1', 'cs_staff', 'manager', null));
insert into j6c_want values ('i06_old_shape', 'cs_staff|manager', '옛 모양(역할 + 단계) 그대로 저장');
select pg_temp.val('i07_manager_admin_code', null, 'service_role', pg_temp.invite_sql('J6CSIMF1', null, 'admin', null, 'mgr'));
insert into j6c_want values ('i07_manager_admin_code', '42501 invite_tier_forbidden', '매니저는 어드민 코드 못 만듦(J5 규칙 그대로)');
select pg_temp.val('i08_manager_hourly_code', null, 'service_role', pg_temp.invite_sql('J6CSIMF2', null, 'staff', 'hourly', 'mgr'));
insert into j6c_want values ('i08_manager_hourly_code', '42501 invite_employment_admin_only', '고용 형태 코드는 어드민만(J5 규칙 그대로)');

-- ── j: 초대 수락 ───────────────────────────────────────────────────────────────────────────────
select pg_temp.val('j01_join_tier_hourly', null, 'service_role', pg_temp.join_sql('j1', 'j6csimh1'));
insert into j6c_want values ('j01_join_tier_hourly', 'part_time_staff', '역할 없이 만든 시급 코드로 합류 → 결과 role 그대로 나옴');
insert into j6c_result values ('j02_member_hourly',
  pg_temp.member('j1') || '|' || public.member_employment_type(pg_temp.org(), pg_temp.uid('j1'), (now() at time zone 'Asia/Tokyo')::date));
insert into j6c_want values ('j02_member_hourly', 'part_time_staff|staff|active|field|hourly', '단계 스태프 · 현장 팀 · 시급 이력');
select pg_temp.val('j03_join_manager', null, 'service_role', pg_temp.join_sql('j2', 'J6CSIMM1'));
insert into j6c_result values ('j03b_member_manager', pg_temp.member('j2'));
insert into j6c_want values ('j03_join_manager', 'field_manager', '매니저 코드 → field_manager');
insert into j6c_want values ('j03b_member_manager', 'field_manager|manager|active|field', '매니저 → 현장 팀');
select pg_temp.val('j04_join_admin', null, 'service_role', pg_temp.join_sql('j3', 'J6CSIMA1'));
insert into j6c_result values ('j04b_member_admin', pg_temp.member('j3'));
insert into j6c_want values ('j04_join_admin', 'office_admin', '어드민 코드 → office_admin');
insert into j6c_want values ('j04b_member_admin', 'office_admin|admin|active|office', '어드민 → 사무 팀');
select pg_temp.val('j05_join_old_cs', null, 'service_role', pg_temp.join_sql('j4', 'J6CSIMO1'));
insert into j6c_result values ('j05b_member_cs', pg_temp.member('j4'));
insert into j6c_want values ('j05_join_old_cs', 'cs_staff', '옛 모양 코드 → 코드 역할 그대로');
insert into j6c_want values ('j05b_member_cs', 'cs_staff|manager|active|field', '의도한 변화: 매니저 단계 cs_staff 새 멤버 = 현장 팀(예전 사무)');
select pg_temp.val('j06_join_authenticated', 'j1', 'authenticated', pg_temp.join_sql('j1', 'J6CSIMS1'));
insert into j6c_want values ('j06_join_authenticated', '42501 permission denied for function join_organization_with_invite_code', '로그인 사용자는 직접 못 부름(서비스 키만)');
select pg_temp.val('j07_join_again', null, 'service_role', pg_temp.join_sql('j1', 'J6CSIMH1'));
insert into j6c_result values ('j07b_used', (select used_count::text from public.invite_codes where code = 'J6CSIMH1'));
insert into j6c_want values ('j07_join_again', 'part_time_staff', '이미 합류 → 그대로 돌려줌');
insert into j6c_want values ('j07b_used', '1', '다시 수락해도 사용 횟수 안 늘어남');

-- ── c: 멤버십 직접 넣기(콘솔 회사 만들기 길) ────────────────────────────────────────────────────────
-- 빈 회사 두 곳(첫날 데이터 없음 — 팀 0개)
with o as (
  insert into public.organizations (name, slug, timezone, currency_code, country_code, default_locale)
  values ('j6c sim C1', 'j6c-sim-c1-' || substr(md5(random()::text), 1, 8), 'Asia/Tokyo', 'JPY', 'JP', 'ja'),
         ('j6c sim C2', 'j6c-sim-c2-' || substr(md5(random()::text), 1, 8), 'America/New_York', 'USD', 'US', 'en')
  returning id, name
)
insert into j6c_ctx (k, v) select case when name = 'j6c sim C1' then 'c1' else 'c2' end, id::text from o;

select pg_temp.val('c01_console_old_shape', null, 'service_role', format(
  'insert into public.memberships (organization_id, user_id, role, tier, status, joined_at)
   values (%L, %L, ''owner'', ''admin'', ''active'', now())
   on conflict (organization_id, user_id) do update set role = excluded.role, tier = excluded.tier, status = excluded.status
   returning role::text', (select v from j6c_ctx where k = 'c1'), pg_temp.uid('c1')));
insert into j6c_result values ('c01b_member', pg_temp.member('c1', (select v::uuid from j6c_ctx where k = 'c1')));
insert into j6c_want values ('c01_console_old_shape', 'owner', '지금 콘솔(role owner + tier admin) 그대로');
insert into j6c_want values ('c01b_member', 'owner|admin|active|office', '빈 회사 첫 어드민 → 사무 팀 새로 만듦');
select pg_temp.val('c02_console_no_role', null, 'service_role', format(
  'insert into public.memberships (organization_id, user_id, tier, status, joined_at)
   values (%L, %L, ''admin'', ''active'', now())
   on conflict (organization_id, user_id) do update set tier = excluded.tier, status = excluded.status
   returning role::text', (select v from j6c_ctx where k = 'c2'), pg_temp.uid('c2')));
insert into j6c_result values ('c02b_member', pg_temp.member('c2', (select v::uuid from j6c_ctx where k = 'c2')));
insert into j6c_want values ('c02_console_no_role', 'office_admin', '역할 생략 → 단계에서 office_admin(호환 트리거)');
insert into j6c_want values ('c02b_member', 'office_admin|admin|active|office', '빈 회사 · 역할 없이도 사무 팀');
select pg_temp.val('c03_neither', null, 'service_role', format(
  'insert into public.memberships (organization_id, user_id, status) values (%L, %L, ''active'') returning role::text',
  pg_temp.org(), pg_temp.uid('c4')));
insert into j6c_want values ('c03_neither', '23502 null value in column "role" of relation "memberships" violates not-null constraint', '역할 · 단계 둘 다 없음 → NOT NULL 거절');
select pg_temp.val('c04_role_only', null, 'service_role', format(
  'insert into public.memberships (organization_id, user_id, role, status) values (%L, %L, ''part_time_staff'', ''active'') returning tier::text',
  pg_temp.org(), pg_temp.uid('c4')));
insert into j6c_want values ('c04_role_only', 'staff', '단계 생략(옛 길) → 역할에서 단계');
-- c5: 시급 이력이 먼저 있는 사람을 역할 없이 넣기 → part_time_staff
insert into public.employment_type_history (organization_id, user_id, employment_type, effective_from, created_by_user_id)
values (pg_temp.org(), pg_temp.uid('c5'), 'hourly', '2026-01-01', pg_temp.uid('adm'));
select pg_temp.val('c05_tier_staff_hourly', null, 'service_role', format(
  'insert into public.memberships (organization_id, user_id, tier, status) values (%L, %L, ''staff'', ''active'') returning role::text',
  pg_temp.org(), pg_temp.uid('c5')));
insert into j6c_want values ('c05_tier_staff_hourly', 'part_time_staff', '역할 생략 + 시급 이력 → part_time_staff');
select pg_temp.val('c06_update_role_null', null, 'postgres', format(
  'update public.memberships set role = null where id = %L returning role::text', pg_temp.mid('st2')));
insert into j6c_want values ('c06_update_role_null', 'staff', '고치기에서 역할을 비워도 단계에서 다시 채움');

-- ── m: apply_membership_change ──────────────────────────────────────────────────────────────────
select pg_temp.val('m01_old_shape_suspend', null, 'service_role', format(
  'select public.apply_membership_change(p_membership_id => %L, p_actor_user_id => %L, p_expected_role => ''staff'', p_role => null, p_status => ''suspended'') ->> ''result''',
  pg_temp.mid('st'), pg_temp.uid('adm')));
insert into j6c_want values ('m01_old_shape_suspend', 'ok', '지금 앱 모양(p_expected_role) 정지 그대로');
select pg_temp.val('m02_old_shape_stale', null, 'service_role', format(
  'select public.apply_membership_change(p_membership_id => %L, p_actor_user_id => %L, p_expected_role => ''field_manager'', p_role => null, p_status => ''active'') ->> ''result''',
  pg_temp.mid('st'), pg_temp.uid('adm')));
insert into j6c_want values ('m02_old_shape_stale', 'stale', '옛 역할 확인은 보내면 그대로 동작');
select pg_temp.val('m03_new_shape_tier', null, 'service_role', format(
  'select public.apply_membership_change(p_membership_id => %L, p_actor_user_id => %L, p_tier => ''manager'', p_expected_tier => ''staff'', p_expected_status => ''active'')::text',
  pg_temp.mid('st2'), pg_temp.uid('adm')));
insert into j6c_want values ('m03_new_shape_tier', '{"tier": "manager", "result": "ok", "revoked": []}', '역할 없이 단계 · 상태 확인으로 단계 바꾸기');
select pg_temp.val('m04_new_shape_stale_tier', null, 'service_role', format(
  'select public.apply_membership_change(p_membership_id => %L, p_actor_user_id => %L, p_tier => ''admin'', p_expected_tier => ''staff'') ->> ''result''',
  pg_temp.mid('st2'), pg_temp.uid('adm')));
insert into j6c_want values ('m04_new_shape_stale_tier', 'stale', '읽은 단계가 낡음');
select pg_temp.val('m05_new_shape_stale_status', null, 'service_role', format(
  'select public.apply_membership_change(p_membership_id => %L, p_actor_user_id => %L, p_status => ''active'', p_expected_tier => ''staff'', p_expected_status => ''active'') ->> ''result''',
  pg_temp.mid('st'), pg_temp.uid('adm')));
insert into j6c_want values ('m05_new_shape_stale_status', 'stale', '읽은 상태가 낡음(st 는 m01 에서 정지됨)');
select pg_temp.val('m06_new_shape_resume', null, 'service_role', format(
  'select public.apply_membership_change(p_membership_id => %L, p_actor_user_id => %L, p_status => ''active'', p_expected_tier => ''staff'', p_expected_status => ''suspended'') ->> ''result''',
  pg_temp.mid('st'), pg_temp.uid('adm')));
insert into j6c_want values ('m06_new_shape_resume', 'ok', '상태 확인이 맞으면 되살리기');
select pg_temp.val('m07_manager_to_admin', null, 'service_role', format(
  'select public.apply_membership_change(p_membership_id => %L, p_actor_user_id => %L, p_tier => ''admin'', p_expected_tier => ''staff'') ->> ''result''',
  pg_temp.mid('st'), pg_temp.uid('mgr')));
insert into j6c_want values ('m07_manager_to_admin', 'forbidden', '매니저는 어드민으로 못 올림(J-D3)');
select pg_temp.val('m08_manager_suspend_admin', null, 'service_role', format(
  'select public.apply_membership_change(p_membership_id => %L, p_actor_user_id => %L, p_status => ''suspended'', p_expected_tier => ''admin'') ->> ''result''',
  pg_temp.mid('adm2'), pg_temp.uid('mgr')));
insert into j6c_want values ('m08_manager_suspend_admin', 'forbidden', '스태프 아닌 사람 상태 바꾸기는 어드민만');
-- 마지막 어드민: adm2 · j3 정지 → adm 혼자 → adm 스스로 스태프로 = last_owner
select pg_temp.val('m09_suspend_adm2', null, 'service_role', format(
  'select public.apply_membership_change(p_membership_id => %L, p_actor_user_id => %L, p_status => ''suspended'', p_expected_tier => ''admin'', p_expected_status => ''active'') ->> ''result''',
  pg_temp.mid('adm2'), pg_temp.uid('adm')));
select pg_temp.val('m09b_suspend_j3', null, 'service_role', format(
  'select public.apply_membership_change(p_membership_id => %L, p_actor_user_id => %L, p_status => ''suspended'', p_expected_tier => ''admin'') ->> ''result''',
  pg_temp.mid('j3'), pg_temp.uid('adm')));
select pg_temp.val('m10_last_admin', null, 'service_role', format(
  'select public.apply_membership_change(p_membership_id => %L, p_actor_user_id => %L, p_tier => ''staff'', p_expected_tier => ''admin'', p_expected_status => ''active'') ->> ''result''',
  pg_temp.mid('adm'), pg_temp.uid('adm')));
insert into j6c_result values ('m10b_adm_unchanged', pg_temp.member('adm'));
insert into j6c_want values ('m09_suspend_adm2', 'ok', '어드민이 다른 어드민 정지');
insert into j6c_want values ('m09b_suspend_j3', 'ok', '어드민이 다른 어드민 정지(p_expected_role 없이)');
insert into j6c_want values ('m10_last_admin', 'last_owner', '마지막 어드민은 못 내림');
insert into j6c_want values ('m10b_adm_unchanged', 'owner|admin|active|office', '아무것도 안 바뀜');
select pg_temp.val('m11_authenticated', 'adm', 'authenticated', format(
  'select public.apply_membership_change(p_membership_id => %L, p_actor_user_id => %L, p_status => ''active'') ->> ''result''',
  pg_temp.mid('adm2'), pg_temp.uid('adm')));
insert into j6c_want values ('m11_authenticated', '42501 permission denied for function apply_membership_change', '로그인 사용자는 직접 못 부름');

-- ── l: 연차 승인 ───────────────────────────────────────────────────────────────────────────────
with r as (
  insert into public.annual_leave_requests (organization_id, user_id, applicant_name, leave_type, start_date, end_date, days_count, status, reason, emergency_contact)
  select pg_temp.org(), pg_temp.uid('st'), 'j6c sim st', 'annual', date '2030-03-01' + n * 7, date '2030-03-01' + n * 7, 1, 'requested', 'j6c sim', '+81-90-0000-0000'
  from generate_series(1, 3) n
  returning id, start_date
)
insert into j6c_ctx (k, v)
select 'leave' || ((r.start_date - date '2030-03-01') / 7), r.id::text from r;
select pg_temp.val('l01_old_six_args', null, 'service_role', format(
  'select public.approve_annual_leave_request_atomic(p_organization_id => %L, p_request_id => %L, p_actor_user_id => %L, p_approved_role => null, p_override_reason => null, p_expected_used_days => null)',
  pg_temp.org(), (select v from j6c_ctx where k = 'leave1'), pg_temp.uid('adm')));
insert into j6c_want values ('l01_old_six_args', 'ok', '지금 앱 모양(6개 다 보냄) 그대로');
select pg_temp.val('l02_role_omitted', null, 'service_role', format(
  'select public.approve_annual_leave_request_atomic(p_organization_id => %L, p_request_id => %L, p_actor_user_id => %L)',
  pg_temp.org(), (select v from j6c_ctx where k = 'leave2'), pg_temp.uid('adm')));
insert into j6c_result values ('l02b_row', (select status || '|' || coalesce(approved_role, '-') || '|' || (document_number is not null)::text
  from public.annual_leave_requests where id = (select v::uuid from j6c_ctx where k = 'leave2')));
insert into j6c_want values ('l02_role_omitted', 'ok', 'p_approved_role 생략(2단계 앱 모양)');
insert into j6c_want values ('l02b_row', 'approved|-|true', '승인 · 역할 비움 · 문서 번호');
select pg_temp.val('l03_role_given', null, 'service_role', format(
  'select public.approve_annual_leave_request_atomic(p_organization_id => %L, p_request_id => %L, p_actor_user_id => %L, p_approved_role => ''senior_managing_director'')',
  pg_temp.org(), (select v from j6c_ctx where k = 'leave3'), pg_temp.uid('adm')));
insert into j6c_result values ('l03b_row', (select approved_role from public.annual_leave_requests where id = (select v::uuid from j6c_ctx where k = 'leave3')));
insert into j6c_want values ('l03_role_given', 'ok', '역할을 보내면 그대로 저장');
insert into j6c_want values ('l03b_row', 'senior_managing_director', '');
select pg_temp.val('l04_authenticated', 'adm', 'authenticated', format(
  'select public.approve_annual_leave_request_atomic(p_organization_id => %L, p_request_id => %L, p_actor_user_id => %L)',
  pg_temp.org(), (select v from j6c_ctx where k = 'leave3'), pg_temp.uid('adm')));
insert into j6c_want values ('l04_authenticated', '42501 permission denied for function approve_annual_leave_request_atomic', '로그인 사용자는 직접 못 부름');

-- ── e: member_employment_type ──────────────────────────────────────────────────────────────────
insert into j6c_result values ('e01_part_timer_no_history',
  public.member_employment_type(pg_temp.org(), pg_temp.uid('c4'), (now() at time zone 'Asia/Tokyo')::date));
insert into j6c_want values ('e01_part_timer_no_history', 'salaried', '의도한 변화: 이력 없으면 역할(part_time_staff)이어도 월급');
insert into j6c_result values ('e02_hourly_history',
  public.member_employment_type(pg_temp.org(), pg_temp.uid('c5'), (now() at time zone 'Asia/Tokyo')::date));
insert into j6c_want values ('e02_hourly_history', 'hourly', '이력이 있으면 이력대로');

-- ── p: 적용 순서 · 아르바이트 이력 ─────────────────────────────────────────────────────────────────
-- 이력 없는 아르바이트: c4(활성 — 위 c04) · p1(초대됨) · p2(정지). 0201 머리 확인을 그대로 돌리면 멈춰야 한다.
insert into public.memberships (organization_id, user_id, role, tier, status)
select pg_temp.org(), p.user_id, 'part_time_staff', 'staff', v.st::public.membership_status
from (values ('p1', 'invited'), ('p2', 'suspended')) as v(slot, st)
join j6c_people p on p.slot = v.slot;

create function pg_temp.run_precheck(p_case text) returns void language plpgsql as $sim$
begin
  begin
    -- ▼ 202701180201 「0) 먼저 확인」 do 블록 몸통 그대로
    execute $precheck_body$do $precheck$
declare
  v_pt_left integer;
begin
  select count(*) into v_pt_left
  from public.memberships m
  join public.organizations o on o.id = m.organization_id
  where m.status in ('active'::public.membership_status, 'invited'::public.membership_status, 'suspended'::public.membership_status)
    and m.role = 'part_time_staff'::public.organization_role
    and not exists (
      select 1 from public.employment_type_history h
      where h.organization_id = m.organization_id
        and h.user_id = m.user_id
        and h.effective_from <= (now() at time zone coalesce(o.timezone, 'UTC'))::date
        and (h.effective_to is null or h.effective_to >= (now() at time zone coalesce(o.timezone, 'UTC'))::date)
    );
  if v_pt_left > 0 then
    raise exception 'j6c-1 stopped: % part-time members have no employment history covering today - apply 202701180101_j6c_trainer_employment_data.sql first', v_pt_left;
  end if;
end
$precheck$$precheck_body$;
    insert into j6c_result values (p_case, 'ok');
  exception when others then
    insert into j6c_result values (p_case, sqlstate || ' ' || regexp_replace(sqlerrm, '^j6c-1 stopped: [0-9]+ ', 'j6c-1 stopped: N '));
  end;
end;
$sim$;

select pg_temp.run_precheck('p01_0201_before_0101');
insert into j6c_want values ('p01_0201_before_0101',
  'P0001 j6c-1 stopped: N part-time members have no employment history covering today - apply 202701180101_j6c_trainer_employment_data.sql first',
  '0101 없이 0201 → 처음 확인에서 멈춤(이력 없는 아르바이트 c4 · p1 · p2)');
insert into j6c_result values ('p01b_left_in_x', (
  select string_agg(p.slot, ',' order by p.slot) from public.memberships m join j6c_people p on p.user_id = m.user_id
  where m.organization_id = pg_temp.org() and m.role = 'part_time_staff'
    and not exists (select 1 from public.employment_type_history h where h.organization_id = m.organization_id and h.user_id = m.user_id)));
insert into j6c_want values ('p01b_left_in_x', 'c4,p1,p2', '회사 X 의 이력 없는 아르바이트');

-- ▼ 202701180101 「2) 이력 없는 아르바이트의 시급 줄」 그대로
insert into public.employment_type_history
  (organization_id, user_id, employment_type, effective_from, effective_to, created_by_user_id)
select m.organization_id,
       m.user_id,
       'hourly',
       (least(coalesce(m.joined_at, m.created_at), m.created_at) at time zone coalesce(o.timezone, 'UTC'))::date,
       null,
       w.user_id
from public.memberships m
join public.organizations o on o.id = m.organization_id
cross join lateral (
  select am.user_id
  from public.memberships am
  where am.organization_id = m.organization_id
    and am.status = 'active'::public.membership_status
    and public.can_change_employment_type(am.organization_id, am.user_id)
  order by exists (
             select 1 from public.platform_admins pa
             where pa.user_id = am.user_id and pa.is_active
           ),
           am.joined_at nulls last,
           am.created_at,
           am.user_id
  limit 1
) w
where m.status in ('active'::public.membership_status, 'invited'::public.membership_status, 'suspended'::public.membership_status)
  and m.role = 'part_time_staff'::public.organization_role
  and not exists (
    select 1 from public.employment_type_history h
    where h.organization_id = m.organization_id
      and h.user_id = m.user_id
  );

insert into j6c_result values ('p02_filled', (
  select string_agg(p.slot || '=' || public.member_employment_type(pg_temp.org(), p.user_id, (now() at time zone 'Asia/Tokyo')::date), ',' order by p.slot)
  from j6c_people p where p.slot in ('c4', 'p1', 'p2')));
insert into j6c_want values ('p02_filled', 'c4=hourly,p1=hourly,p2=hourly', '0101 이 활성 · 초대됨 · 정지 아르바이트 모두 시급 줄로 채움');
select pg_temp.run_precheck('p03_after_0101');
insert into j6c_want values ('p03_after_0101', 'ok', '0101 뒤 → 0201 처음 확인 통과');

-- ── m12~: 단계만 바꾸기 → 역할 맞추기(호환 트리거 UPDATE) ───────────────────────────────────────────
select pg_temp.val('m12_part_timer_to_manager', null, 'service_role', format(
  'select public.apply_membership_change(p_membership_id => %L, p_actor_user_id => %L, p_tier => ''manager'', p_expected_tier => ''staff'', p_expected_status => ''active'') ->> ''result''',
  pg_temp.mid('c4'), pg_temp.uid('adm')));
insert into j6c_result values ('m12b_member', pg_temp.member('c4'));
insert into j6c_want values ('m12_part_timer_to_manager', 'ok', '아르바이트를 매니저 단계로');
insert into j6c_want values ('m12b_member', 'field_manager|manager|active|field', '역할이 새 단계에 맞춰짐(part_time_staff → field_manager)');
insert into j6c_result values ('m12c_st2_after_m03', pg_temp.member('st2'));
insert into j6c_want values ('m12c_st2_after_m03', 'field_manager|manager|active|field', 'm03 단계만 바꾸기도 역할이 맞춰짐(staff → field_manager)');
-- p3: 옛 데이터처럼 owner 인데 매니저 단계 → 어드민 단계로 올리면 owner 그대로(이미 맞는 역할)
insert into public.memberships (organization_id, user_id, role, tier, status)
values (pg_temp.org(), pg_temp.uid('p3'), 'owner', 'manager', 'active');
select pg_temp.val('m13_owner_kept', null, 'service_role', format(
  'select public.apply_membership_change(p_membership_id => %L, p_actor_user_id => %L, p_tier => ''admin'', p_expected_tier => ''manager'') ->> ''result''',
  pg_temp.mid('p3'), pg_temp.uid('adm')));
insert into j6c_result values ('m13b_member', pg_temp.member('p3'));
insert into j6c_want values ('m13_owner_kept', 'ok', '매니저 단계 owner → 어드민 단계');
insert into j6c_want values ('m13b_member', 'owner|admin|active|field', 'owner 는 어드민 단계와 맞음 → 그대로');
select pg_temp.val('m14_role_and_tier_given', null, 'postgres', format(
  'update public.memberships set tier = ''staff'', role = ''part_time_staff'' where id = %L returning role::text || ''|'' || tier::text', pg_temp.mid('c4')));
insert into j6c_want values ('m14_role_and_tier_given', 'part_time_staff|staff', '역할도 같이 바꾸면 보낸 역할 그대로(트리거가 덮지 않음)');

-- ── g: 권한 · 같은 이름 판 · 트리거 순서 ───────────────────────────────────────────────────────────
insert into j6c_result values ('g01_helper_grants',
  has_function_privilege('anon', 'public.default_role_for_tier(public.org_tier, text)', 'execute')::text || '|' ||
  has_function_privilege('authenticated', 'public.default_role_for_tier(public.org_tier, text)', 'execute')::text || '|' ||
  has_function_privilege('service_role', 'public.default_role_for_tier(public.org_tier, text)', 'execute')::text || '|' ||
  has_function_privilege('authenticated', 'public.default_team_kind_for_tier(public.org_tier)', 'execute')::text || '|' ||
  has_function_privilege('service_role', 'public.default_team_kind_for_tier(public.org_tier)', 'execute')::text || '|' ||
  has_function_privilege('authenticated', 'public.memberships_fill_role_tier()', 'execute')::text);
insert into j6c_want values ('g01_helper_grants', 'false|false|true|false|true|false', '새 도우미는 서비스 키만');
insert into j6c_result values ('g02_overloads', (
  select string_agg(proname || '=' || n, ',' order by proname) from (
    select p.proname, count(*) n from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('apply_membership_change', 'approve_annual_leave_request_atomic', 'join_organization_with_invite_code', 'member_employment_type')
    group by p.proname) s));
insert into j6c_want values ('g02_overloads',
  'apply_membership_change=1,approve_annual_leave_request_atomic=1,join_organization_with_invite_code=1,member_employment_type=1', '같은 이름 판 하나씩');
insert into j6c_result values ('g03_trigger_order', (
  select string_agg(t.tgname::text, ',' order by t.tgname::text collate "C") from pg_trigger t
  where t.tgrelid = 'public.memberships'::regclass and not t.tgisinternal
    and t.tgenabled <> 'D' and (t.tgtype & 3) = 3));
insert into j6c_want values ('g03_trigger_order',
  'memberships_a_fill_role_tier,memberships_default_team,memberships_fill_tier,memberships_guard_home_site,memberships_set_updated_at,memberships_track_left_at',
  '켜진 BEFORE ROW 트리거가 불리는 순서 — 호환 트리거 → 기본 팀 → 단계 채우기');
insert into j6c_result values ('g04_search_path', (
  select string_agg(p.proname || '=' || coalesce(array_to_string(p.proconfig, ';'), '-'), ',' order by p.proname)
  from pg_proc p where p.pronamespace = 'public'::regnamespace
    and p.proname in ('apply_membership_change', 'approve_annual_leave_request_atomic', 'join_organization_with_invite_code', 'memberships_fill_role_tier')));
insert into j6c_want values ('g04_search_path',
  'apply_membership_change=search_path="",approve_annual_leave_request_atomic=search_path=public,join_organization_with_invite_code=search_path=public,memberships_fill_role_tier=search_path=""',
  'search_path 는 이전과 같음');

-- ── 결과 ─────────────────────────────────────────────────────────────────────────────────────
select w.case_id, r.got, w.want,
       case when r.got = w.want then 'pass' else 'FAIL' end as verdict, w.note
from j6c_want w left join j6c_result r using (case_id)
order by w.case_id;

select 'cases ' || count(*) || ' | pass ' || count(*) filter (where r.got = w.want)
       || ' | fail ' || count(*) filter (where r.got is distinct from w.want) as summary
from j6c_want w left join j6c_result r using (case_id);

rollback;
