-- 0-J J3c 적용 확인 — **읽기만 한다**(표 · 함수에 쓰지 않는다). 운영에서 그대로 돌려도 된다.
-- 사람 이름 · 메일은 결과에 내지 않는다(휴가계 도장 줄만 이름 첫 글자를 비교에 쓰고, 결과는 수만 낸다). 회사는 id 앞 8글자(org8)만.
-- 기준: docs/engineering/17-appendix/17f-0J-roles.md §5 「J3c 결과」 · docs/engineering/07-environment-setup.md 「0-J J3c」.
--
-- 쓰는 법: 적용 전 한 번(state = 'before') → 202612150101_j3c_last_owner_excludes_operators.sql → 다시 한 번(state = 'after').
--
-- 기대
--   before: state = 'before' · trigger_has_tier = 'false' · approver_is_tier = 'false' · redact_is_tier = 'false'
--   after : state = 'after'  · trigger_has_tier = 'true'  · approver_is_tier = 'true'  · redact_is_tier = 'true'
--           last_admin_excludes_operators · approver_excludes_operators · redact_excludes_operators = 'true'(셋 다 활성 플랫폼 운영자를
--           실제 어드민으로 세지 않는다 — before 는 'false') · sole_admin_checks_actor = 'true'(낸 사람 = 신청자 확인, before 'false')
--   둘 다 : security_definer = 'true' · search_path = 'search_path=""'(before 가 202611110003 그대로면 'search_path=public')
--           client_execute = 'false|false'(anon | authenticated) · trigger_calls_function = 'true'
--   ★ 적용 전 멈춤 조건: orgs_without_real_admin = '0' — 회사마다 플랫폼 운영자가 아닌 활성 어드민 단계 멤버가 1명 이상.
--     0 이 아니면 적용하지 않는다(그 회사는 적용 뒤 남은 어드민 줄을 바꿀 수 없다) — orgs_without_real_admin_list 를 사용자에게 보인다.
--   real_admins_per_org — 회사마다 org8:실제 어드민 수:운영자 어드민 수(참고).
--   R-J14(앱만 · DB 변경 없음) — 청소 「미신청」 대상이 역할(아르바이트 · 스태프 · 현장 관리자) → 소속 팀 종류(현장)로 바뀐다.
--     rj14_no_team_active — 회사마다 org8:팀 없는 활성 멤버 수(이 사람들은 「미신청」에서 빠진다).
--     rj14_not_applied_pool — 회사마다 org8:예전 대상 수:새 대상 수:예전에만:새로만(청소 일 권한 단계의 활성 멤버 중).
--       「미신청」 = 그 날 신청하지 않은 대상 — 날마다 바뀌어서 대상(pool) 차이를 낸다. 예전에만 > 0 이면 그 사람들이 목록에서 빠진다.
--   휴가계 도장(앱만 · DB 변경 없음) — 「承認」 칸이 approved_role(전무면 고정 글자) → 실제 승인자 이름 첫 글자(없으면 「印」).
--     leave_docs_per_org — 회사마다 org8:승인된 휴가계 수:승인자 없음(대체 글자) 수:도장 글자가 지금과 달라지는 수.
--   어드민 혼자 본인 승인(4) — 회사마다 「leave.approve 를 가진 활성 · 운영자 아닌 멤버」가 1명이면 그 사람의 본인 신청은 제출 때 바로
--     본인 승인으로 확정된다(2명 이상이면 지금과 같다 — 다른 결재자가 승인).
--     leave_approvers_per_org — 회사마다 org8:승인 권한 활성 멤버 수(운영자 뺌):운영자 수. 1 인 회사만 새 규칙이 돈다.
--     leave_sole_approver_orgs — 그 수가 정확히 1 인 회사 수(0 인 회사는 아무도 승인 못 함 — 지금과 같음).
--     sole_admin_fn — after 에서 'true'(함수 · 표시 칸 approval_kind 있음), before 에서 'false'.

with fn as (
  select
    pg_get_functiondef('public.enforce_last_active_owner()'::regprocedure) as last_admin,
    pg_get_functiondef('public.is_organization_owner(uuid)'::regprocedure) as approver,
    pg_get_functiondef('public.redact_activity_log_subject(uuid, text, uuid)'::regprocedure) as redact
),
real_admin as (
  select o.id as organization_id,
         count(m.user_id) filter (where pa.user_id is null) as real_n,
         count(m.user_id) filter (where pa.user_id is not null) as operator_n
  from public.organizations o
  left join public.memberships m
    on m.organization_id = o.id and m.tier = 'admin' and m.status = 'active'
  left join public.platform_admins pa on pa.user_id = m.user_id and pa.is_active = true
  group by o.id
),
pool as (
  select m.organization_id,
         (m.role::text in ('part_time_staff', 'staff', 'field_manager')) as old_in,
         (t.kind::text = 'field') is true as new_in
  from public.memberships m
  left join public.teams t on t.id = m.team_id
  where m.status = 'active'
    and exists (select 1 from public.capability_tiers ct where ct.tier = m.tier and ct.capability = 'cleaning.work')
),
approvers as (
  select o.id as organization_id,
         count(m.user_id) filter (where pa.user_id is null) as real_n,
         count(m.user_id) filter (where pa.user_id is not null) as operator_n
  from public.organizations o
  left join public.memberships m
    on m.organization_id = o.id and m.status = 'active'
   and exists (select 1 from public.capability_tiers ct where ct.tier = m.tier and ct.capability = 'leave.approve')
  left join public.platform_admins pa on pa.user_id = m.user_id and pa.is_active = true
  group by o.id
),
leave as (
  select r.organization_id,
         r.approved_by_user_id is null or p.id is null as no_approver,
         case when r.approved_role = 'senior_managing_director' then chr(37165) else '' end as old_char,
         coalesce(left(nullif(btrim(p.name), ''), 1), '印') as new_char
  from public.annual_leave_requests r
  left join public.profiles p on p.id = r.approved_by_user_id
  where r.status = 'approved' and r.document_number is not null
)
select 'state' as item, case when (select last_admin from fn) like '%tier = ''admin''%' then 'after' else 'before' end as value
union all
select 'trigger_has_tier',
       exists (select 1 from pg_trigger t where t.tgname = 'memberships_enforce_last_owner' and not t.tgisinternal
               and pg_get_triggerdef(t.oid) ~ 'UPDATE OF role, status, tier, organization_id')::text
union all
select 'approver_is_tier', ((select approver from fn) like '%tier = ''admin''%' and (select approver from fn) not like '%role = ''owner''%')::text
union all
select 'redact_is_tier', ((select redact from fn) like '%tier = ''admin''%' and (select redact from fn) not like '%role = ''owner''%')::text
union all
select 'last_admin_excludes_operators', ((select last_admin from fn) like '%platform_admins%is_active%')::text
union all
select 'approver_excludes_operators', ((select approver from fn) like '%platform_admins%is_active%')::text
union all
select 'redact_excludes_operators', ((select redact from fn) like '%platform_admins%is_active%')::text
union all
select 'sole_admin_checks_actor',
       coalesce((select p.prosrc like '%p_actor_user_id%not_self%' from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                 where n.nspname = 'public' and p.proname = 'approve_annual_leave_request_sole_admin' limit 1), false)::text
union all
select 'search_path',
       coalesce((select array_to_string(p.proconfig, ',') from pg_proc p where p.oid = 'public.enforce_last_active_owner()'::regprocedure), '')
union all
select 'security_definer',
       (select bool_and(p.prosecdef)::text from pg_proc p
        where p.oid in ('public.enforce_last_active_owner()'::regprocedure, 'public.is_organization_owner(uuid)'::regprocedure,
                        'public.redact_activity_log_subject(uuid, text, uuid)'::regprocedure))
union all
select 'trigger_calls_function',
       exists (select 1 from pg_trigger t
               where t.tgname = 'memberships_enforce_last_owner' and t.tgrelid = 'public.memberships'::regclass
                 and t.tgfoid = 'public.enforce_last_active_owner()'::regprocedure and not t.tgisinternal)::text
union all
select 'client_execute',
       (has_function_privilege('anon', 'public.enforce_last_active_owner()', 'execute')
        or has_function_privilege('anon', 'public.redact_activity_log_subject(uuid, text, uuid)', 'execute'))::text || '|' ||
       (has_function_privilege('authenticated', 'public.enforce_last_active_owner()', 'execute')
        or has_function_privilege('authenticated', 'public.redact_activity_log_subject(uuid, text, uuid)', 'execute'))::text
union all
select 'orgs_without_real_admin', (select count(*)::text from real_admin where real_n = 0)
union all
select 'orgs_without_real_admin_list',
       coalesce((select string_agg(left(organization_id::text, 8) || ':' || real_n || ':' || operator_n, ', ' order by organization_id)
                 from real_admin where real_n = 0), '')
union all
select 'real_admins_per_org',
       coalesce((select string_agg(left(organization_id::text, 8) || ':' || real_n || ':' || operator_n, ', ' order by organization_id)
                 from real_admin), '')
union all
select 'rj14_no_team_active',
       coalesce((select string_agg(left(x.organization_id::text, 8) || ':' || x.n, ', ' order by x.organization_id)
                 from (select m.organization_id, count(*) as n from public.memberships m
                       where m.status = 'active' and m.team_id is null group by m.organization_id) x), '')
union all
select 'rj14_not_applied_pool',
       coalesce((select string_agg(left(x.organization_id::text, 8) || ':' || x.old_n || ':' || x.new_n || ':' || x.only_old || ':' || x.only_new,
                                   ', ' order by x.organization_id)
                 from (select organization_id,
                              count(*) filter (where old_in) as old_n,
                              count(*) filter (where new_in) as new_n,
                              count(*) filter (where old_in and not new_in) as only_old,
                              count(*) filter (where new_in and not old_in) as only_new
                       from pool group by organization_id) x), '')
union all
select 'leave_docs_per_org',
       coalesce((select string_agg(left(x.organization_id::text, 8) || ':' || x.n || ':' || x.no_approver || ':' || x.changed,
                                   ', ' order by x.organization_id)
                 from (select organization_id, count(*) as n,
                              count(*) filter (where no_approver) as no_approver,
                              count(*) filter (where old_char <> new_char) as changed
                       from leave group by organization_id) x), '')
union all
select 'leave_approvers_per_org',
       coalesce((select string_agg(left(organization_id::text, 8) || ':' || real_n || ':' || operator_n, ', ' order by organization_id)
                 from approvers), '')
union all
select 'leave_sole_approver_orgs', (select count(*)::text from approvers where real_n = 1)
union all
select 'sole_admin_fn',
       (exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'approve_annual_leave_request_sole_admin')
        and exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'annual_leave_requests' and column_name = 'approval_kind'))::text;
