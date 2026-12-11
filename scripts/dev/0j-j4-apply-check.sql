-- 0-J J4 적용 확인 — **읽기만 한다**(표에 쓰지 않는다). 운영 대시보드 SQL 편집기에서 그대로 돌려도 된다(psql 명령 없음).
-- 사람 이름 · 메일은 내지 않는다 — 수와 id 앞 8글자만(회사 org8 · 멤버 m8 · 공지 a8).
-- 기준: docs/engineering/17-appendix/17f-0J-roles.md §5 「J4 결과」 · docs/engineering/07-environment-setup.md 「0-J J4」.
--
-- 쓰는 법: 적용 전 한 번(state = before) → 사용자가 diff_rows 를 본다 → 202612170101_j4_rls_capabilities.sql →
--          다시 한 번(state = after) → 배포.
--
-- 바뀌는 것(정책 9개 — 역할을 직접 읽던 것):
--   공지 6개 — 멤버 역할 ∈ target_roles → 단계 · 고용 형태 · 팀(target_tiers · target_employment_types · target_team_ids).
--     지난 공지는 target_roles 에서 옮긴다: 단계 = 고른 역할의 기본 단계, 고용 형태 = 고른 역할이 모두 스태프 단계이고
--     아르바이트만(→ hourly) 또는 아르바이트 없이(→ salaried) 골랐을 때만, 팀은 비움.
--   request-images 올리기 · 지우기 — request_image_folder_allows(폴더, 역할) → request_image_folder_open(폴더). 역할 인자는
--     원래 쓰이지 않았다 → 차이 0.
--   organizations 「owners can update organization」 — 지운다. 앱은 회사 정보를 서비스 키(플랫폼 운영자 서버 액션)로만 고친다.
--     → 그 회사 owner · 전무 역할 활성 멤버가 REST 로 직접 UPDATE 하던 길이 닫힌다(의도).
--
-- diff_rows(사람마다 · 표마다 · 동작마다): org8:m8:표:동작:intended|NOT-intended[:a8]
--   공지 줄은 공지 하나가 읽기 · 댓글 · 팝업 · 읽음 6개 정책을 함께 바꾸므로 announcements:select 한 줄로 대표하고 공지 a8 을 붙인다.
--   ★ NOT-intended 가 있으면 적용하지 않는다 — 마이그레이션도 그 경우 멈춘다(사용자가 보고 받아들이면
--     `set foldy.j4_accept_announcement_diffs = 'on';` 을 같은 실행 맨 앞에 넣는다).
--
-- 비교 범위: 발행 · 초안(보관 공지는 빼고). 예전 대상 = 「전체」이거나 멤버 역할 ∈ target_roles, 새 대상 = 「전체」이거나
--   세 칸 중 하나 이상 + 칸마다 맞음. target_roles 가 빈 공지는 예전 확인 때문에 「전체」에만 있었다(= 모든 활성 멤버) —
--   J4 뒤에도 「전체」 그대로라 받는 사람이 같다(empty_roles_announcements 로 본다). 「대상 지정 + 빈 목록」(= 아무도 아님)은
--   예전 확인이 막았다 — empty_roles_targeted 가 0 이 아니면 마이그레이션이 멈춘다.
--
-- 기대
--   before: state = before · role_ref_policies = 9 · org_update_policy = true · storage_role_diffs = 0
--           target_roles_checks = announcements_check1(이름은 회사 DB 마다 다를 수 있다 — 마이그레이션은 이름이 아니라 식으로 찾는다)
--           updated_at_trigger = enabled(없으면 '-' — 마이그레이션은 있을 때만 잠시 끈다)
--           diff_rows = 회사 owner · 전무 멤버마다 organizations:update:intended (공지 대상 공지가 있으면 그 차이도)
--   after : state = after · role_ref_policies = 0 · role_ref_policy_list = 빈 값 · org_update_policy = false
--           announcement_policies_new = 6 · storage_policies_new = 2
--           is_target_fn = definer|search_path=""|authenticated,service_role
--           map_fn_exec = authenticated,service_role|authenticated,service_role(옮김 함수 2개 — anon 없음)
--           employment_fn_client_exec = 빈 값 · folder_open_fn = search_path=""|authenticated,service_role
--           target_roles_checks = 빈 값 · updated_at_trigger = enabled
--           sync_trigger = enabled · backfill_mismatch = 0 · target_check = 새 식
--           announcement_diff_rows = 0 · draft_diff_rows = 0 · after_announcement_diff_rows = 0 · after_draft_diff_rows = 0
--   둘 다 : empty_roles_announcements(target_roles 가 빈 공지 — 범위:상태=수) · empty_roles_targeted = 0
--           targeted_announcements(대상 지정 공지 수 · 발행/전체) · unmappable_announcements(역할 묶음이 단계 · 고용 형태로
--           정확히 표현되지 않는 공지 수 — 지금 멤버로는 차이가 없어도 나중 사람에게 달라질 수 있다) · unmappable_list(a8:roles)

with applied as (
  select exists (
           select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'announcements' and column_name = 'target_tiers'
         ) as col,
         to_regprocedure('public.is_announcement_target(uuid, public.announcement_target_scope, public.org_tier[], text[], uuid[])') is not null as fn
),
role_ref as (
  select p.schemaname, p.tablename, p.policyname
  from pg_policies p
  where coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '')
        ~* '(\.role\M|\mrole\s*(=|in\M|<>)|target_roles|has_org_role|organization_role|request_image_folder_allows)'
),
all_roles as (
  select r from unnest(enum_range(null::public.organization_role)) as r
),
-- 공지 하나의 새 대상(마이그레이션 백필과 같은 규칙 — 함수가 없을 때도 돌도록 식으로 적는다)
ann as (
  select a.id, a.organization_id, a.status, a.target_roles,
         coalesce((select array_agg(distinct public.default_tier_for_role(r)) from unnest(a.target_roles) r), '{}') as tiers,
         case
           when coalesce(cardinality(a.target_roles), 0) = 0 then '{}'::text[]
           when exists (select 1 from unnest(a.target_roles) r where public.default_tier_for_role(r) <> 'staff') then '{}'::text[]
           when 'part_time_staff' = any (a.target_roles)
             and exists (select 1 from unnest(a.target_roles) r where r <> 'part_time_staff') then '{}'::text[]
           when 'part_time_staff' = any (a.target_roles) then array['hourly']
           else array['salaried']
         end as emp
  from public.announcements a
  where a.target_scope = 'roles'
),
-- 역할 묶음이 새 대상으로 정확히 옮겨지는가: 새 대상이 고르는 역할 집합(기본 단계 · 역할 기본 고용 형태 기준) = 고른 역할 집합
ann_struct as (
  select x.id, x.target_roles,
         array(select r::text from all_roles where public.default_tier_for_role(r) = any (x.tiers)
                 and (cardinality(x.emp) = 0 or (case when r = 'part_time_staff' then 'hourly' else 'salaried' end) = any (x.emp))
               order by 1) as implied,
         array(select r::text from unnest(x.target_roles) r order by 1) as picked
  from ann x
),
member_emp as (
  select m.organization_id, m.user_id, m.role, m.tier, m.team_id,
         coalesce(
           (select h.employment_type from public.employment_type_history h
            where h.organization_id = m.organization_id and h.user_id = m.user_id
              and h.effective_from <= (now() at time zone o.timezone)::date
              and (h.effective_to is null or h.effective_to >= (now() at time zone o.timezone)::date)
            order by h.effective_from desc, h.id asc limit 1),
           case when m.role = 'part_time_staff' then 'hourly' else 'salaried' end
         ) as emp
  from public.memberships m
  join public.organizations o on o.id = m.organization_id
  where m.status = 'active'
),
-- 예전 정책 식 그대로(「전체」 또는 역할 ∈ target_roles) vs 새 규칙(「전체」 또는 칸 하나 이상 + 칸마다 맞음). 발행 · 초안.
ann_diff as (
  select a.organization_id, me.user_id, a.id as announcement_id, a.status,
         (a.target_scope = 'everyone' or me.role = any (a.target_roles)) as old_match,
         (a.target_scope = 'everyone'
           or (cardinality(x.tiers) + cardinality(x.emp) > 0
               and (cardinality(x.tiers) = 0 or me.tier = any (x.tiers))
               and (cardinality(x.emp) = 0 or me.emp = any (x.emp)))) as new_match
  from public.announcements a
  left join ann x on x.id = a.id
  join member_emp me on me.organization_id = a.organization_id
  where a.status in ('published', 'draft')
),
org_diff as (
  -- 예전 정책 has_org_role(id, ['owner']) = owner 역할 또는 전무 역할(owner 와 같게 본다)
  select me.organization_id, me.user_id
  from member_emp me
  where me.role in ('owner', 'senior_managing_director')
    and (select count(*) from role_ref where tablename = 'organizations') > 0
),
diff_rows as (
  select left(d.organization_id::text, 8) || ':' || left(d.user_id::text, 8) || ':announcements:select:NOT-intended:'
         || left(d.announcement_id::text, 8) || case when d.status = 'draft' then ':draft' else '' end as line
  from ann_diff d
  where d.old_match is distinct from d.new_match
  union all
  select left(o.organization_id::text, 8) || ':' || left(o.user_id::text, 8) || ':organizations:update:intended'
  from org_diff o
),
-- 백필 뒤(after) 저장된 칸 = 규칙으로 옮긴 값인가 — 칸이 있을 때만 문자열 쿼리를 돌린다
backfill_raw as (
  select case when (select col from applied) then query_to_xml($q$
    select count(*) as c
    from public.announcements a
    where a.target_scope = 'roles'
      and (
        array(select t::text from unnest(a.target_tiers) t order by 1)
          is distinct from array(select distinct public.default_tier_for_role(r)::text from unnest(a.target_roles) r order by 1)
        or cardinality(a.target_team_ids) > 0
      )
  $q$, false, true, '') end as x
),
-- after: 저장된 칸으로 본 지금 대상 vs 예전 역할 대상
after_diff_raw as (
  select case when (select col from applied) then query_to_xml($q$
    select count(*) filter (where a.status = 'published') as c, count(*) filter (where a.status = 'draft') as d
    from public.announcements a
    join public.organizations o on o.id = a.organization_id
    join public.memberships m on m.organization_id = a.organization_id and m.status = 'active'
    where a.status in ('published', 'draft')
      and (a.target_scope = 'everyone' or m.role = any (a.target_roles)) is distinct from (
        a.target_scope = 'everyone'
        or cardinality(a.target_tiers) + cardinality(a.target_employment_types) + cardinality(a.target_team_ids) > 0
        and (cardinality(a.target_tiers) = 0 or m.tier = any (a.target_tiers))
        and (cardinality(a.target_employment_types) = 0 or coalesce(
              (select h.employment_type from public.employment_type_history h
               where h.organization_id = m.organization_id and h.user_id = m.user_id
                 and h.effective_from <= (now() at time zone o.timezone)::date
                 and (h.effective_to is null or h.effective_to >= (now() at time zone o.timezone)::date)
               order by h.effective_from desc, h.id asc limit 1),
              case when m.role = 'part_time_staff' then 'hourly' else 'salaried' end) = any (a.target_employment_types))
        and (cardinality(a.target_team_ids) = 0 or m.team_id = any (a.target_team_ids))
      )
  $q$, false, true, '') end as x
),
folders as (
  select f from unnest(array[
    'lost-items', 'lost-found-handling', 'maintenance-reports', 'maintenance-resolutions', 'order-images', 'linen-returns',
    'suggestion-images', 'attendance-corrections', 'board-posts', 'board-comments', 'task-images', 'task-update-images',
    'bug-reports', 'complaint-images', 'unknown-folder'
  ]) as f
),
fn_info as (
  select p.proname, p.prosecdef,
         coalesce(array_to_string(p.proconfig, ','), '') as config,
         coalesce((select string_agg(r, ',' order by r) from unnest(array['anon', 'authenticated', 'service_role']) r
                   where has_function_privilege(r, p.oid, 'execute')), '') as exec_roles,
         coalesce((select string_agg(r, ',' order by r) from unnest(array['anon', 'authenticated']) r
                   where has_function_privilege(r, p.oid, 'execute')), '') as client_exec
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and p.proname in ('is_announcement_target', 'member_employment_type', 'request_image_folder_open', 'announcements_sync_target',
                      'announcement_target_tiers_from_roles', 'announcement_target_employment_from_roles')
)
select 'state' as item,
       case when (select col and fn from applied) and not exists (select 1 from role_ref) then 'after'
            when (select col or fn from applied) then 'partial'
            else 'before' end as value
union all
select 'role_ref_policies', (select count(*) from role_ref)::text
union all
select 'role_ref_policy_list', coalesce((select string_agg(schemaname || '.' || tablename || ':' || policyname, ' | ' order by 1) from role_ref), '')
union all
select 'org_update_policy', exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'organizations'
                                    and policyname = 'owners can update organization')::text
union all
select 'announcement_policies_new',
       (select count(*) from pg_policies where schemaname = 'public'
          and tablename in ('announcements', 'announcement_comments', 'announcement_popup_dismissals', 'announcement_reads')
          and coalesce(qual, '') || coalesce(with_check, '') like '%is_announcement_target%')::text
union all
select 'storage_policies_new',
       (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
          and coalesce(qual, '') || coalesce(with_check, '') like '%request_image_folder_open%')::text
union all
select 'storage_role_diffs',
       -- 예전 함수가 역할마다 다른 답을 내는 폴더 수(역할 인자가 안 쓰였으면 0) — 그래서 새 함수로 바꿔도 차이 0
       (select count(*) from folders, all_roles
        where public.request_image_folder_allows(f, r) is distinct from public.request_image_folder_allows(f, null))::text
union all
select 'is_target_fn', coalesce((select case when prosecdef then 'definer' else 'invoker' end || '|' || config || '|' || exec_roles
                                 from fn_info where proname = 'is_announcement_target'), '-')
union all
select 'map_fn_exec', coalesce((select string_agg(exec_roles, '|' order by proname desc) from fn_info
                                where proname in ('announcement_target_tiers_from_roles', 'announcement_target_employment_from_roles')), '-')
union all
select 'employment_fn_client_exec', coalesce((select client_exec from fn_info where proname = 'member_employment_type'), '-')
union all
select 'folder_open_fn', coalesce((select config || '|' || exec_roles from fn_info where proname = 'request_image_folder_open'), '-')
union all
select 'sync_fn_client_exec', coalesce((select client_exec from fn_info where proname = 'announcements_sync_target'), '-')
union all
select 'sync_trigger', coalesce((select case t.tgenabled when 'O' then 'enabled' else 'state ' || t.tgenabled::text end
                                 from pg_trigger t where t.tgname = 'announcements_sync_target' and not t.tgisinternal), '-')
union all
select 'target_check', coalesce((select string_agg(conname || '=' || pg_get_constraintdef(c.oid), ' | ' order by conname)
                                 from pg_constraint c where c.conrelid = 'public.announcements'::regclass and c.contype = 'c'
                                   and pg_get_constraintdef(c.oid) like '%target_scope%'), '')
union all
select 'target_roles_checks', coalesce((select string_agg(conname, ',' order by conname)
                                        from pg_constraint c where c.conrelid = 'public.announcements'::regclass and c.contype = 'c'
                                          and pg_get_constraintdef(c.oid) ~ 'target_roles'), '')
union all
select 'updated_at_trigger', coalesce((select case t.tgenabled when 'O' then 'enabled' else 'state ' || t.tgenabled::text end
                                       from pg_trigger t where t.tgrelid = 'public.announcements'::regclass
                                         and t.tgname = 'announcements_set_updated_at' and not t.tgisinternal), '-')
union all
select 'empty_roles_announcements', coalesce((select string_agg(k || '=' || n, ',' order by k) from (
         select target_scope::text || ':' || status::text as k, count(*)::text as n from public.announcements
         where coalesce(cardinality(target_roles), 0) = 0 group by 1) e), '')
union all
select 'empty_roles_targeted', (select count(*) from public.announcements a
                                where a.target_scope = 'roles' and coalesce(cardinality(a.target_roles), 0) = 0
                                  and not coalesce((to_jsonb(a) -> 'target_tiers') <> '[]'::jsonb
                                                   or (to_jsonb(a) -> 'target_employment_types') <> '[]'::jsonb
                                                   or (to_jsonb(a) -> 'target_team_ids') <> '[]'::jsonb, false))::text
union all
select 'targeted_announcements',
       (select count(*) filter (where status = 'published') || '/' || count(*) from ann)
union all
select 'unmappable_announcements', (select count(*) from ann_struct where implied is distinct from picked)::text
union all
select 'unmappable_list', coalesce((select string_agg(left(id::text, 8) || ':' || array_to_string(picked, ','), ' | ' order by 1)
                                    from ann_struct where implied is distinct from picked), '')
union all
select 'announcement_diff_rows', (select count(*) from ann_diff where status = 'published' and old_match is distinct from new_match)::text
union all
select 'draft_diff_rows', (select count(*) from ann_diff where status = 'draft' and old_match is distinct from new_match)::text
union all
select 'diff_rows_count', (select count(*) from diff_rows)::text
union all
select 'diff_rows', coalesce((select string_agg(line, ' | ' order by line) from diff_rows), '')
union all
select 'backfill_mismatch', coalesce((select (xpath('/row/c/text()', x))[1]::text from backfill_raw), '-')
union all
select 'after_announcement_diff_rows', coalesce((select (xpath('/row/c/text()', x))[1]::text from after_diff_raw), '-')
union all
select 'after_draft_diff_rows', coalesce((select (xpath('/row/d/text()', x))[1]::text from after_diff_raw), '-');
