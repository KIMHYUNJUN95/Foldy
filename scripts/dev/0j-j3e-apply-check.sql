-- 0-J J3e 적용 확인 — **읽기만 한다**(표에 쓰지 않는다). 운영 대시보드 SQL 편집기에서 그대로 돌려도 된다(psql 명령 없음).
-- 사람 이름 · 메일은 내지 않는다 — 수와 멤버 id 만. 회사는 id 앞 8글자(org8)만.
-- 기준: docs/engineering/17-appendix/17f-0J-roles.md §3-5 · §5 「J3e 결과」 · docs/engineering/07-environment-setup.md 「0-J J3e」.
--
-- 쓰는 법: 적용 전 한 번(state = before) → 202612160101_j3e_work_conditions.sql → 다시 한 번(state = after) → 배포.
-- 미리 채우기(백필)는 없다 — 배포 직후 어드민이 근무 조건 · 소속 지점 · 사람별 시각을 넣기 전까지는 모두 9:00.
--
-- 비교(사람마다): 예전 기본값(배포 전 코드) vs 새 기본값(근무 조건 순서). 사람별 값(cleaning_staff_profiles.default_start_time)이 있으면
-- 둘 다 그 값이라 그 배정 담당 화면에선 안 바뀐다 — 여기선 「사람별 값이 없을 때의 기본값」만 본다.
--   예전: 현장 목록 안(활성 · cleaning.work 단계) → 역할 part_time_staff · staff 면 09:45, 그 밖 09:00
--         목록 밖(신청 · 배정에만 남은 사람 — 나간 사람 · 단계가 바뀐 사람 등) → 09:45(예전 코드가 역할을 part_time_staff 로 가정)
--         내 시프트 · 오늘 화면(배정 담당 없음) → 내 멤버십 역할 기준(상태와 상관없이) 09:45 / 09:00
--   새  : 소속 지점 × 팀 종류 → 회사 기본 × 팀 종류 → 09:00. 표가 없을 때(before)는 빈 표와 같다 = 모두 09:00.
--
-- 기대
--   before: state = before · to_nine_* = 배포 직후 09:45 → 09:00 으로 바뀌는 사람(★ 어드민이 값을 넣어 되돌린다). 표 관련 칸은 '-'.
--   after : state = after · table_exists / home_site_column = true · rls_enabled = true · policies = 4
--           anon_privileges = 빈 값 · authenticated_privileges = DELETE,INSERT,SELECT,UPDATE(TRUNCATE 없음)
--           home_site_fk = (organization_id, home_site_id) → attendance_sites, on delete set null (home_site_id)
--           guard_trigger = enabled · guard_function_exec = 빈 값(anon · authenticated 실행 권한 없음)
--           site_rows_other_org = 0 · home_site_other_org = 0
--           work_condition_rows · home_sites_set = 0(배포 직후, 어드민이 넣기 전) — 넣은 뒤엔 그 수, to_nine_* 도 그만큼 줄어든다.

with applied as (
  select to_regclass('public.work_conditions') is not null as yes,
         exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'memberships' and column_name = 'home_site_id') as col
),
-- 새 기본값(표가 있을 때만 — 문자열 안 쿼리는 그 가지에서만 돈다). 상태와 상관없이 모든 멤버.
new_raw as (
  select case when (select yes and col from applied) then query_to_xml($q$
    select m.organization_id, m.user_id,
           coalesce(ws.first_start_time, wc.first_start_time, time '09:00')::text as t
    from public.memberships m
    left join public.teams tm on tm.id = m.team_id and tm.organization_id = m.organization_id
    left join public.work_conditions ws on ws.organization_id = m.organization_id and ws.site_id = m.home_site_id and ws.team_kind::text = tm.kind::text
    left join public.work_conditions wc on wc.organization_id = m.organization_id and wc.site_id is null and wc.team_kind::text = tm.kind::text
  $q$, true, false, '') end as x
),
new_default as (
  select (xpath('/row/organization_id/text()', r))[1]::text::uuid as organization_id,
         (xpath('/row/user_id/text()', r))[1]::text::uuid as user_id,
         (xpath('/row/t/text()', r))[1]::text::time as t
  from new_raw, unnest(xpath('/table/row', x)) as r
  where x is not null
),
members as (
  select m.organization_id, m.user_id, m.status::text as status,
         (m.status = 'active' and public.has_capability(m.organization_id, m.user_id, 'cleaning.work')) as in_list,
         case when m.role::text in ('part_time_staff', 'staff') then time '09:45' else time '09:00' end as old_by_role,
         coalesce(n.t, time '09:00') as new_t
  from public.memberships m
  left join new_default n on n.organization_id = m.organization_id and n.user_id = m.user_id
),
-- 청소 현황판에 나오는 사람(신청 · 배정) — 목록 밖이면 예전엔 09:45.
board_people as (
  select organization_id, user_id from public.cleaning_shift_applications
  union
  select organization_id, user_id from public.cleaning_assignments
),
off_list as (
  select b.organization_id, b.user_id, coalesce(m.status, 'none') as status, coalesce(m.new_t, time '09:00') as new_t
  from board_people b
  left join members m on m.organization_id = b.organization_id and m.user_id = b.user_id
  where coalesce(m.in_list, false) = false
),
-- 배정 화면(현장 목록 안): 역할 기준 → 새 순서
to_nine_list as (
  select * from members where in_list and old_by_role = time '09:45' and new_t <> time '09:45'
),
-- 배정 화면(목록 밖): 예전 09:45 → 새 순서
to_nine_off as (
  select * from off_list where new_t <> time '09:45'
),
-- 내 시프트 · 오늘 화면(배정 담당 없음): 내 역할(상태 무관) → 새 순서
to_nine_self as (
  select * from members where old_by_role = time '09:45' and new_t <> time '09:45'
),
wc_raw as (
  select case when (select yes from applied) then query_to_xml($q$
    select (select count(*) from public.work_conditions) as rows_total,
           (select count(*) from public.work_conditions w where w.site_id is not null
              and not exists (select 1 from public.attendance_sites s where s.id = w.site_id and s.organization_id = w.organization_id)) as other_org
  $q$, true, false, '') end as x
),
hs_raw as (
  select case when (select col from applied) then query_to_xml($q$
    select (select count(*) from public.memberships where home_site_id is not null) as set_total,
           (select count(*) from public.memberships m where m.home_site_id is not null
              and not exists (select 1 from public.attendance_sites s where s.id = m.home_site_id and s.organization_id = m.organization_id)) as other_org
  $q$, true, false, '') end as x
),
fk as (
  select c.conname, pg_get_constraintdef(c.oid) as def
  from pg_constraint c
  where c.conrelid = 'public.memberships'::regclass and c.conname = 'memberships_home_site_same_org_fkey'
),
trg as (
  select t.tgenabled from pg_trigger t
  where t.tgrelid = 'public.memberships'::regclass and t.tgname = 'memberships_guard_home_site' and not t.tgisinternal
),
fn as (
  select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'memberships_guard_home_site'
)
select 'state' as check_name, case when (select yes and col from applied) then 'after' else 'before' end as value
union all select 'members_total', (select count(*) from members)::text
union all select 'members_inactive', (select count(*) from members where status <> 'active')::text
union all select 'profiles_with_start_time', (select count(*) from public.cleaning_staff_profiles where default_start_time is not null)::text
union all select 'to_nine_list', (select count(*) from to_nine_list)::text
union all select 'to_nine_list_members', coalesce((select string_agg(left(organization_id::text, 8) || ':' || user_id::text || '→' || to_char(new_t, 'HH24:MI'), ', ' order by organization_id, user_id) from to_nine_list), '')
union all select 'to_nine_off_list', (select count(*) from to_nine_off)::text
union all select 'to_nine_off_list_members', coalesce((select string_agg(left(organization_id::text, 8) || ':' || user_id::text || ':' || status || '→' || to_char(new_t, 'HH24:MI'), ', ' order by organization_id, user_id) from to_nine_off), '')
union all select 'to_nine_self', (select count(*) from to_nine_self)::text
union all select 'to_nine_self_members', coalesce((select string_agg(left(organization_id::text, 8) || ':' || user_id::text || ':' || status || '→' || to_char(new_t, 'HH24:MI'), ', ' order by organization_id, user_id) from to_nine_self), '')
union all select 'table_exists', (select yes from applied)::text
union all select 'home_site_column', (select col from applied)::text
union all select 'work_condition_rows', coalesce((select (xpath('/table/row/rows_total/text()', x))[1]::text from wc_raw where x is not null), '-')
union all select 'site_rows_other_org', coalesce((select (xpath('/table/row/other_org/text()', x))[1]::text from wc_raw where x is not null), '-')
union all select 'home_sites_set', coalesce((select (xpath('/table/row/set_total/text()', x))[1]::text from hs_raw where x is not null), '-')
union all select 'home_site_other_org', coalesce((select (xpath('/table/row/other_org/text()', x))[1]::text from hs_raw where x is not null), '-')
union all select 'rls_enabled', case when (select yes from applied) then (select relrowsecurity::text from pg_class where oid = to_regclass('public.work_conditions')) else '-' end
union all select 'policies', case when (select yes from applied) then (select count(*)::text from pg_policy where polrelid = to_regclass('public.work_conditions')) else '-' end
union all select 'anon_privileges', case when (select yes from applied) then coalesce((select string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants where table_schema = 'public' and table_name = 'work_conditions' and grantee in ('anon', 'PUBLIC')), '') else '-' end
union all select 'authenticated_privileges', case when (select yes from applied) then coalesce((select string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants where table_schema = 'public' and table_name = 'work_conditions' and grantee = 'authenticated'), '') else '-' end
union all select 'home_site_fk', coalesce((select def from fk), '-')
union all select 'guard_trigger', coalesce((select case tgenabled when 'O' then 'enabled' when 'D' then 'disabled' else tgenabled::text end from trg), '-')
union all select 'guard_function_exec', case when exists (select 1 from fn) then coalesce((
    select string_agg(r.rolname, ',' order by r.rolname) from fn, pg_roles r
    where r.rolname in ('anon', 'authenticated', 'public') and has_function_privilege(r.oid, fn.oid, 'execute')
  ), '') else '-' end;
