-- 0-J J6b (DB) 역할 시뮬레이션 — **로컬 전용 · 끝에 rollback**(아무것도 남기지 않는다). 운영 DB 에서 돌리지 않는다.
-- 202612220104_j6b_cleanup.sql **적용 뒤** 돌린다(0101 · 0103 위). 새 회사를 만들어 회사 이름 · id 에 기대지 않는다(규칙 11).
-- 실행: docker exec -i supabase_db_local-sb psql -U postgres -X -v ON_ERROR_STOP=1 < scripts/dev/0j-j6b-role-sim.sql
-- 마지막 줄: cases N | pass N | fail 0. 실패한 칸은 그 위 표에 got / want 로 나온다.
--
-- 회사 X: adm(어드민) · mgr(매니저) · st(스태프 — 고용 형태를 바꿀 대상) · st2(스태프 — 인덱스 확인용).
-- 보는 것
--   e*  apply_employment_type_change — 합류(0103)와 같은 열쇠의 advisory lock · 잠금 아래에서 열린 줄을 다시 봄(낡은 미리 읽기 = stale,
--       아무것도 안 씀) · 정상 바꾸기 · 미래 줄 지우기 · 빈 날 채우기(닫힌 줄) · 지우기만(개발 시드 길) · 매니저 forbidden
--       · 멤버십 줄 없는 대상 = invalid(아무것도 안 씀) · 정지 멤버는 ok(상태 무관) · 매니저 × 회사 밖 사람 = forbidden(권한 먼저)
--   u*  「한 사람 열린 줄 하나」 부분 unique 인덱스(직접 넣기 23505)
--   a*  has_capability 실행: anon 없음 · authenticated · service_role 있음 / anon 이 부르면 42501
--   o*  organizations UPDATE: authenticated 권한 없음(42501) · SELECT 는 그대로 · service_role 은 고칠 수 있음
-- 동시 실행(두 세션)은 scripts/dev/0j-j6b-race-check.sh.

begin;

create temp table j6_people (slot text primary key, user_id uuid);
create temp table j6_ctx (k text primary key, v text);
create temp table j6_result (case_id text primary key, got text);
create temp table j6_want (case_id text primary key, want text, note text);
grant all on j6_people, j6_ctx, j6_result, j6_want to authenticated, anon, service_role;

insert into j6_people (slot, user_id)
select s, gen_random_uuid() from unnest(array['adm', 'mgr', 'st', 'st2', 'nomem', 'sus']) as s;

insert into auth.users (id, aud, role, email)
select user_id, 'authenticated', 'authenticated', 'j6b-sim-' || slot || '-' || substr(user_id::text, 1, 8) || '@example.invalid'
from j6_people;

insert into public.profiles (id, name, phone_number)
select p.user_id, 'j6b sim ' || p.slot, '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0')
from j6_people p;

with o as (
  insert into public.organizations (name, slug, timezone, currency_code, country_code, default_locale)
  values ('j6b sim X', 'j6b-sim-x-' || substr(md5(random()::text), 1, 8), 'Asia/Tokyo', 'JPY', 'JP', 'ja')
  returning id
)
insert into j6_ctx (k, v) select 'org', id::text from o;

insert into public.memberships (organization_id, user_id, role, status, tier)
select (select v::uuid from j6_ctx where k = 'org'), p.user_id, v.role::public.organization_role, 'active', v.tier::public.org_tier
from (values ('adm', 'owner', 'admin'),
             ('mgr', 'field_manager', 'manager'),
             ('st', 'staff', 'staff'),
             ('st2', 'part_time_staff', 'staff')) as v(slot, role, tier)
join j6_people p on p.slot = v.slot;
-- sus = 정지된 직원(그만둔 사람 이력 채우기 확인용) · nomem = 프로필만 있고 이 회사 멤버십 줄 없음
insert into public.memberships (organization_id, user_id, role, status, tier)
values ((select v::uuid from j6_ctx where k = 'org'), (select user_id from j6_people where slot = 'sus'), 'staff', 'suspended', 'staff');

-- ── 도우미 ────────────────────────────────────────────────────────────────────────────────────────
create function pg_temp.uid(p_slot text) returns uuid language sql stable as
  $f$ select user_id from j6_people where slot = p_slot $f$;
create function pg_temp.org() returns uuid language sql stable as
  $f$ select v::uuid from j6_ctx where k = 'org' $f$;
-- st 의 고용 이력 줄 id(시작일로 찾음)
create function pg_temp.row_from(p_from date) returns uuid language sql stable as
  $f$ select h.id from public.employment_type_history h
       where h.organization_id = (select v::uuid from j6_ctx where k = 'org')
         and h.user_id = (select user_id from j6_people where slot = 'st') and h.effective_from = p_from $f$;
-- st 의 이력 한 줄 요약: 형태@시작~끝(열림 = open), 시작일 순
create function pg_temp.history(p_slot text default 'st') returns text language sql stable as
  $f$ select coalesce(string_agg(h.employment_type || '@' || h.effective_from || '~' || coalesce(h.effective_to::text, 'open'), ' ' order by h.effective_from), '-')
        from public.employment_type_history h
       where h.organization_id = (select v::uuid from j6_ctx where k = 'org')
         and h.user_id = (select user_id from j6_people where slot = p_slot) $f$;

-- p_role: authenticated(사람 slot 의 JWT) · anon · service_role · postgres. 결과 = 첫 칸 글자, 실패면 sqlstate + 메시지.
create function pg_temp.j6_val(p_case text, p_slot text, p_role text, p_sql text) returns void language plpgsql as $f$
declare
  v_uid uuid := case when p_role = 'authenticated' then (select user_id from j6_people where slot = p_slot) end;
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
  insert into j6_result values (p_case, coalesce(v_out, '<null>'));
end;
$f$;

-- apply_employment_type_change 부르기(서비스 키 = service_role). 결과 = result 글자.
create function pg_temp.apply_call(p_actor text, p_type text, p_from date, p_to date, p_delete uuid[], p_close uuid[], p_close_to date)
returns text language sql as $f$
  select format(
    'select public.apply_employment_type_change(%L::uuid, %L::uuid, %L::uuid, %L::text, %L::date, %L::date, %L::uuid[], %L::uuid[], %L::date) ->> ''result''',
    pg_temp.uid(p_actor), pg_temp.org(), pg_temp.uid('st'), p_type, p_from, p_to,
    coalesce(p_delete, '{}'::uuid[]), coalesce(p_close, '{}'::uuid[]), p_close_to)
$f$;

-- ── e: apply_employment_type_change ────────────────────────────────────────────────────────────────
-- e01 이력 없음 → hourly 열린 줄 하나
select pg_temp.j6_val('e01_first_change', null, 'service_role', pg_temp.apply_call('adm', 'hourly', '2030-01-01', null, null, null, null));
insert into j6_want values ('e01_first_change', 'ok', '이력 없음 → 열린 줄 하나');

-- e02 잠금 열쇠 = 합류(0103)와 같은 hashtextextended('foldy.invite_join:' || 회사 || ':' || 사람, 0) — 거래 끝까지 이 세션이 잡고 있다
insert into j6_result
select 'e02_lock_same_key_as_join',
       count(*)::text
  from pg_locks l,
       lateral (select hashtextextended('foldy.invite_join:' || pg_temp.org()::text || ':' || pg_temp.uid('st')::text, 0) as k) key
 where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.granted and l.objsubid = 1
   and l.classid::bigint = ((key.k >> 32) & 4294967295)
   and l.objid::bigint = (key.k & 4294967295);
insert into j6_want values ('e02_lock_same_key_as_join', '1', 'RPC 가 합류와 같은 (회사, 사람) advisory lock 을 잡음');

-- e03 낡은 미리 읽기(열린 줄을 못 봄 — 빈 id 로 열린 줄 넣기) → stale, 아무것도 안 씀
select pg_temp.j6_val('e03_stale_missing_open_row', null, 'service_role', pg_temp.apply_call('adm', 'salaried', '2030-02-01', null, null, null, null));
insert into j6_want values ('e03_stale_missing_open_row', 'stale', '열린 줄을 닫지도 지우지도 않고 새 열린 줄 → stale');
insert into j6_result values ('e03b_history_unchanged', pg_temp.history());
insert into j6_want values ('e03b_history_unchanged', 'hourly@2030-01-01~open', 'stale 이면 이력 그대로');

-- e04 정상 바꾸기 — 지금 줄 닫고 새 줄
select pg_temp.j6_val('e04_change_closes_open', null, 'service_role',
  pg_temp.apply_call('adm', 'salaried', '2030-02-01', null, null, array[pg_temp.row_from('2030-01-01')], '2030-01-31'));
insert into j6_want values ('e04_change_closes_open', 'ok', '열린 줄을 닫고 새 줄');
insert into j6_result values ('e04b_history', pg_temp.history());
insert into j6_want values ('e04b_history', 'hourly@2030-01-01~2030-01-31 salaried@2030-02-01~open', '닫힌 줄 + 열린 줄 하나');

-- e05 낡은 닫기 id(이미 닫힌 줄) → stale. 고치기 전에는 닫힌 끝을 덮어쓰고 열린 줄이 둘이 됐다.
select pg_temp.j6_val('e05_stale_close_id', null, 'service_role',
  pg_temp.apply_call('adm', 'hourly', '2030-03-01', null, null, array[pg_temp.row_from('2030-01-01')], '2030-02-28'));
insert into j6_want values ('e05_stale_close_id', 'stale', '닫을 줄이 이미 닫혀 있음(동시에 다른 바꾸기가 먼저) → stale');
insert into j6_result values ('e05b_history_unchanged', pg_temp.history());
insert into j6_want values ('e05b_history_unchanged', 'hourly@2030-01-01~2030-01-31 salaried@2030-02-01~open', 'stale 이면 이력 그대로');

-- e06 미래 줄 지우기 — 열린 줄(2030-02-01)과 같은 날 이후로 바꾸면 그 줄은 지우고 새 줄(앱 pendingIds 길)
select pg_temp.j6_val('e06_pending_row_deleted', null, 'service_role',
  pg_temp.apply_call('adm', 'hourly', '2030-02-01', null, array[pg_temp.row_from('2030-02-01')], null, null));
insert into j6_want values ('e06_pending_row_deleted', 'ok', '같은 날 이후 열린 줄은 지우고 새 줄');
insert into j6_result values ('e06b_history', pg_temp.history());
insert into j6_want values ('e06b_history', 'hourly@2030-01-01~2030-01-31 hourly@2030-02-01~open', '지운 뒤 열린 줄 하나');

-- e07 빈 날 채우기(닫힌 줄) — 열린 줄이 있어도 통과(열린 줄을 만들지 않음)
select pg_temp.j6_val('e07_gap_fill_closed_row', null, 'service_role',
  pg_temp.apply_call('adm', 'salaried', '2029-12-01', '2029-12-31', null, null, null));
insert into j6_want values ('e07_gap_fill_closed_row', 'ok', '닫힌 줄 넣기는 열린 줄과 무관');

-- e08 매니저는 forbidden(그대로)
select pg_temp.j6_val('e08_manager_forbidden', null, 'service_role',
  pg_temp.apply_call('mgr', 'salaried', '2030-04-01', null, null, array[pg_temp.row_from('2030-02-01')], '2030-03-31'));
insert into j6_want values ('e08_manager_forbidden', 'forbidden', '어드민만(결정 5) — 그대로');

-- e09 지우기만(개발 시드 길 — 모든 줄 id) → ok, 이력 비움
select pg_temp.j6_val('e09_delete_only', null, 'service_role', format(
  'select public.apply_employment_type_change(%L::uuid, %L::uuid, %L::uuid, p_delete_ids => %L::uuid[]) ->> ''result''',
  pg_temp.uid('adm'), pg_temp.org(), pg_temp.uid('st'),
  (select array_agg(h.id) from public.employment_type_history h where h.organization_id = pg_temp.org() and h.user_id = pg_temp.uid('st'))));
insert into j6_want values ('e09_delete_only', 'ok', '지우기만 — 열린 줄을 만들지 않으니 stale 판정 없음');
insert into j6_result values ('e09b_history_empty', pg_temp.history());
insert into j6_want values ('e09b_history_empty', '-', '모두 지워짐');

-- e10 anon · authenticated 는 실행 못 함(그대로)
select pg_temp.j6_val('e10_authenticated_cannot_call', 'adm', 'authenticated', pg_temp.apply_call('adm', 'hourly', '2030-05-01', null, null, null, null));
insert into j6_want values ('e10_authenticated_cannot_call', '42501 permission denied for function apply_employment_type_change', '서비스 키 전용 그대로');

-- e11 대상이 이 회사 멤버십 줄이 아예 없음 → invalid, 아무것도 안 씀(권한 확인 뒤 · 낡음 판정 앞)
select pg_temp.j6_val('e11_non_member_invalid', null, 'service_role', format(
  'select public.apply_employment_type_change(%L::uuid, %L::uuid, %L::uuid, ''hourly'', ''2030-05-01''::date) ->> ''result''',
  pg_temp.uid('adm'), pg_temp.org(), pg_temp.uid('nomem')));
insert into j6_want values ('e11_non_member_invalid', 'invalid', '회사 밖 사람에게 이력을 쓰지 않음');
insert into j6_result values ('e11b_no_history_written', pg_temp.history('nomem'));
insert into j6_want values ('e11b_no_history_written', '-', 'invalid 이면 아무것도 안 씀');
-- e12 정지된 멤버(줄은 있음) → ok — 상태는 보지 않는다(그만둔 사람 이력 채우기는 정상)
select pg_temp.j6_val('e12_suspended_member_ok', null, 'service_role', format(
  'select public.apply_employment_type_change(%L::uuid, %L::uuid, %L::uuid, ''hourly'', ''2029-04-01''::date, ''2029-09-30''::date) ->> ''result''',
  pg_temp.uid('adm'), pg_temp.org(), pg_temp.uid('sus')));
insert into j6_want values ('e12_suspended_member_ok', 'ok', '멤버십 줄이 있으면 상태 무관');
-- e13 매니저가 회사 밖 사람에게 → forbidden(권한 확인이 먼저 — 멤버 여부를 알려 주지 않음)
select pg_temp.j6_val('e13_manager_non_member_forbidden', null, 'service_role', format(
  'select public.apply_employment_type_change(%L::uuid, %L::uuid, %L::uuid, ''hourly'', ''2030-05-01''::date) ->> ''result''',
  pg_temp.uid('mgr'), pg_temp.org(), pg_temp.uid('nomem')));
insert into j6_want values ('e13_manager_non_member_forbidden', 'forbidden', '권한 없는 사람은 멤버 여부와 무관하게 forbidden');

-- ── u: 한 사람 열린 줄 하나 ─────────────────────────────────────────────────────────────────────
insert into public.employment_type_history (organization_id, user_id, employment_type, effective_from, created_by_user_id)
values (pg_temp.org(), pg_temp.uid('st2'), 'hourly', '2030-01-01', pg_temp.uid('adm'));
select pg_temp.j6_val('u01_second_open_row_rejected', null, 'postgres', format(
  $q$insert into public.employment_type_history (organization_id, user_id, employment_type, effective_from, created_by_user_id) values (%L, %L, 'salaried', '2030-06-01', %L) returning 'inserted'$q$,
  pg_temp.org(), pg_temp.uid('st2'), pg_temp.uid('adm')));
insert into j6_want values ('u01_second_open_row_rejected', '23505 duplicate key value violates unique constraint "employment_type_history_one_open_idx"', '같은 사람 두 번째 열린 줄 → 인덱스가 막음');
select pg_temp.j6_val('u02_closed_row_ok', null, 'postgres', format(
  $q$insert into public.employment_type_history (organization_id, user_id, employment_type, effective_from, effective_to, created_by_user_id) values (%L, %L, 'salaried', '2029-06-01', '2029-12-31', %L) returning 'inserted'$q$,
  pg_temp.org(), pg_temp.uid('st2'), pg_temp.uid('adm')));
insert into j6_want values ('u02_closed_row_ok', 'inserted', '닫힌 줄은 몇 개든 됨');

-- ── a: has_capability 실행 권한 ──────────────────────────────────────────────────────────────────
insert into j6_result values ('a01_acl',
  has_function_privilege('anon', 'public.has_capability(uuid, uuid, text)', 'execute')::text || '|' ||
  has_function_privilege('authenticated', 'public.has_capability(uuid, uuid, text)', 'execute')::text || '|' ||
  has_function_privilege('service_role', 'public.has_capability(uuid, uuid, text)', 'execute')::text);
insert into j6_want values ('a01_acl', 'false|true|true', 'anon 실행 없음 · authenticated · service_role 그대로');
select pg_temp.j6_val('a02_anon_call', null, 'anon', format(
  'select public.has_capability(%L::uuid, %L::uuid, ''cleaning.work'')::text', pg_temp.org(), pg_temp.uid('adm')));
insert into j6_want values ('a02_anon_call', '42501 permission denied for function has_capability', 'anon 은 로그인 없이 남의 권한을 물을 수 없다(R-J5)');
select pg_temp.j6_val('a03_authenticated_self', 'adm', 'authenticated', format(
  'select public.has_capability(%L::uuid, %L::uuid, ''payroll.view'')::text', pg_temp.org(), pg_temp.uid('adm')));
insert into j6_want values ('a03_authenticated_self', 'true', '로그인한 어드민 자기 판정 그대로');
select pg_temp.j6_val('a04_authenticated_policy', 'st', 'authenticated', format(
  'select count(*)::text from public.announcements where organization_id = %L', pg_temp.org()));
insert into j6_want values ('a04_authenticated_policy', '0', 'has_capability 를 부르는 정책 — 로그인 사용자 읽기는 그대로 동작');

-- ── o: organizations UPDATE ─────────────────────────────────────────────────────────────────────
insert into j6_result values ('o01_acl',
  has_table_privilege('authenticated', 'public.organizations', 'update')::text || '|' ||
  has_table_privilege('authenticated', 'public.organizations', 'select')::text || '|' ||
  has_table_privilege('service_role', 'public.organizations', 'update')::text);
insert into j6_want values ('o01_acl', 'false|true|true', 'authenticated UPDATE 없음 · SELECT 그대로 · 서비스 키 그대로');
select pg_temp.j6_val('o02_admin_update', 'adm', 'authenticated', format(
  'update public.organizations set name = ''hacked'' where id = %L returning name', pg_temp.org()));
insert into j6_want values ('o02_admin_update', '42501 permission denied for table organizations', '어드민이라도 로그인 클라이언트로는 못 고침(정책 0 + 권한 회수)');
select pg_temp.j6_val('o03_admin_read', 'adm', 'authenticated', format(
  'select name from public.organizations where id = %L', pg_temp.org()));
insert into j6_want values ('o03_admin_read', 'j6b sim X', '자기 회사 읽기는 그대로');
select pg_temp.j6_val('o04_service_update', null, 'service_role', format(
  'update public.organizations set name = ''j6b sim X2'' where id = %L returning name', pg_temp.org()));
insert into j6_want values ('o04_service_update', 'j6b sim X2', '앱(서비스 키 — updateOrganization) 길은 그대로');

-- ── 결과 ─────────────────────────────────────────────────────────────────────────────────────
select w.case_id, r.got, w.want,
       case when r.got = w.want then 'pass' else 'FAIL' end as verdict, w.note
from j6_want w left join j6_result r using (case_id)
order by w.case_id;

select 'cases ' || count(*) || ' | pass ' || count(*) filter (where r.got = w.want)
       || ' | fail ' || count(*) filter (where r.got is distinct from w.want) as summary
from j6_want w left join j6_result r using (case_id);

rollback;
