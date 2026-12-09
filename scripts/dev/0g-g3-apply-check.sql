-- 0-G G3 적용 확인 — **읽기 전용.** 마이그레이션 202612100101~0107 적용 전 · 뒤에 같은 파일을 돌린다.
-- 기준: docs/engineering/17-appendix/17e-0G.md §4 · §6 · docs/engineering/05-rls-permissions.md 「0-G G3」.
--
-- 적용 뒤 기대(state = 'after'):
--   operator_branch_policies = 6, outside_keep = 0     — is_platform_admin/platform_admins 를 부르는 정책은 KEEP 6개뿐
--   breakglass_non_select = 0                          — has_platform_access/platform_access_organization_ids 는 SELECT 정책에만
--   breakglass_select_policies = 81                    — public 79(0102 26 + 0103 53) + storage 1 + realtime 1
--   tables_missing_branch = ''                         — BREAKGLASS 26 · REMOVE 41 표(67) 모두 SELECT 갈래 있음
--   secret_tables_with_branch = ''                     — 비밀 칸 표 3개(qr 토큰 · 신뢰 기기 · 건물 출입 정보)엔 갈래 없음(17e §4-5)
--   ops_functions_ok = 'true'                          — 반환 칸 고정 · SECURITY DEFINER · search_path '' · anon/public 실행 없음
--   grants_table_ok = 'true'                           — RLS 켜짐 · authenticated/anon 쓰기 · TRUNCATE · TRIGGER · REFERENCES 권한 없음
--   request_rate_limited = 'true'                      — request_platform_access 에 24시간 5번 한도(errcode PA429)
--   view_log_guarded = 'true'                          — log_platform_access_view: 경로 · 종류 확인 + advisory lock + 10분 중복 막기 · 부분 색인 있음
--   beds24_webhook_events_policies = 0 · rls = true    — service role 만
--   selected_ids_includes_access = 'true'
--   breakglass_per_row_calls = 0                       — 정책 식에 has_platform_access( 없음(initplan `= any ((select platform_access_organization_ids())::uuid[])` 만)
--   approver_owner_only = 'true'                       — is_organization_owner 있음 · decide/revoke 가 has_org_role 를 안 부름(전무 안 됨)
--   ops_tables_grants_bad = ''                         — beds24 · 가격 표 4개: anon 권한 0 · authenticated 쓰기/TRUNCATE/REFERENCES/TRIGGER 0,
--                                                        SELECT 는 price_jobs · block_logs · price_change_logs 만(웹훅 표는 없음)
--   db_korean_in_g3_functions = 0                      — platform_access_log · log_platform_access_view 본문에 한글 없음
-- 적용 전에는 첫 확인(G2 적용 여부)만 통과하고 state = 'before'.
-- 참고: G3 뒤에는 scripts/dev/0g-g2-apply-check.sql 이 'before' 로 나온다(비상 접근 갈래 · 새 함수가 'platform' 글자를 가져서) — G3 뒤 기준은 이 파일.
-- 실행: Supabase SQL 편집기 또는 psql. 결과는 마지막 select 하나.

do $$
begin
  -- G2(202612090101~0108)가 먼저 — 운영자 갈래 정책이 14개 이하여야 한다.
  if (select count(*) from pg_policies
      where coalesce(qual, '') || coalesce(with_check, '') ~* '(is_platform_admin|platform_admins)') > 14 then
    raise exception 'G3 확인: G2 가 아직 적용되지 않았다 — 202612090101~0108 부터';
  end if;
end;
$$;

create temp table if not exists g3_check (item text, value text) on commit preserve rows;
truncate g3_check;

with keep(tbl, pol) as (
  values
    ('organizations', 'members can read own organization'),
    ('organizations', 'platform admins can create organizations'),
    ('platform_admins', 'platform admins can manage platform admins'),
    ('platform_admins', 'platform admins can read platform admins'),
    ('beds24_sync_locks', 'platform admins can manage sync locks'),
    ('beds24_sync_locks', 'platform admins can read sync locks')
),
op as (
  select schemaname, tablename, policyname from pg_policies
  where coalesce(qual, '') || coalesce(with_check, '') ~* '(is_platform_admin|platform_admins)'
),
bg as (
  select schemaname, tablename, policyname, cmd from pg_policies
  where coalesce(qual, '') || coalesce(with_check, '') ~* '(has_platform_access|platform_access_organization_ids)'
),
want(t) as (
  values ('reservations'),('reservation_internal_notes'),('guest_conversations'),('guest_messages'),('guest_message_outbox'),('guest_message_links'),('staff_id_documents'),('attendance_sessions'),('attendance_breaks'),('attendance_correction_requests'),('attendance_month_snapshots'),('attendance_pay_allowances'),('attendance_session_audits'),('attendance_attempt_logs'),('attendance_export_logs'),('hourly_rate_history'),('employment_type_history'),('annual_leave_baselines'),('annual_leave_requests'),('transport_reimbursement_reports'),('transport_reimbursement_items'),('transport_reimbursement_item_images'),('profiles'),('memberships'),('customer_complaints'),('complaint_comments'),
  ('announcements'),('announcement_comments'),('announcement_reads'),('announcement_popup_dismissals'),('tasks'),('task_updates'),('task_participants'),('task_occurrence_state'),('task_occurrence_order'),('projects'),('project_sections'),('project_participants'),('staff_suggestions'),('staff_suggestion_comments'),('staff_suggestion_events'),('staff_suggestion_references'),('cleaning_sessions'),('linen_items'),('linen_return_records'),('linen_return_record_items'),('lost_items'),('maintenance_reports'),('order_requests'),('properties'),('rooms'),('room_blocks'),('room_block_snapshots'),('room_daily_rates'),('room_listing_links'),('building_listing_links'),('room_link_buildings'),('room_link_rooms'),('auto_message_rules'),('guest_message_saved_replies'),('attendance_sites'),('attendance_open_session_reminders'),('notifications'),('membership_permission_overrides'),('external_reviews'),('review_translations'),('job_applications')
)
insert into g3_check
select 'operator_branch_policies', count(*)::text from op
union all
select 'outside_keep', coalesce(string_agg(op.tablename || ' :: ' || op.policyname, ' | '), '')
from op where not (op.schemaname = 'public' and exists (select 1 from keep k where k.tbl = op.tablename and k.pol = op.policyname))
union all
select 'breakglass_non_select', count(*)::text from bg where cmd <> 'SELECT'
union all
select 'breakglass_select_policies', count(*)::text from bg where cmd = 'SELECT'
union all
select 'tables_missing_branch', coalesce(string_agg(w.t, ', ' order by w.t), '')
from want w where not exists (select 1 from bg where bg.schemaname = 'public' and bg.tablename = w.t and bg.cmd = 'SELECT')
union all
select 'secret_tables_with_branch', coalesce(string_agg(distinct bg.tablename, ', '), '')
from bg where bg.schemaname = 'public' and bg.tablename in ('attendance_qr_tokens', 'attendance_trusted_devices', 'property_operation_infos')
union all
select 'storage_realtime_branch', (select count(*) from bg where (schemaname, tablename) in (('storage', 'objects'), ('realtime', 'messages')))::text;

with expected(fn, result) as (
  values
    ('ops_organizations_overview', 'TABLE(organization_id uuid, name text, status text, created_at timestamp with time zone, timezone text, currency_code text, country_code text, active_member_count integer)'),
    ('ops_integration_health', 'TABLE(integration_id uuid, provider text, purpose text, method text, status text, last_success_at timestamp with time zone, last_error_at timestamp with time zone, last_error_code text, last_webhook_at timestamp with time zone)'),
    ('ops_job_health', 'TABLE(job_kind text, total_24h integer, failed_24h integer, pending integer, last_at timestamp with time zone)'),
    ('ops_usage_counts', 'TABLE(metric text, value bigint)'),
    ('current_platform_access', 'TABLE(grant_id uuid, expires_at timestamp with time zone)')
),
fns as (
  select p.oid, p.proname, pg_get_function_result(p.oid) as result, p.prosecdef, p.proconfig
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname in ('ops_organizations_overview', 'ops_integration_health', 'ops_job_health', 'ops_usage_counts',
                      'current_platform_access', 'request_platform_access', 'decide_platform_access',
                      'revoke_platform_access', 'has_platform_access', 'log_platform_access_view')
)
insert into g3_check
select 'functions_present', count(*)::text from fns
union all
select 'ops_functions_bad', coalesce(string_agg(e.fn, ', '), '')
from expected e left join fns f on f.proname = e.fn
where f.oid is null or f.result <> e.result
union all
select 'functions_not_hardened', coalesce(string_agg(f.proname, ', ' order by f.proname), '')
from fns f
where not f.prosecdef
   or not ('search_path=""' = any(coalesce(f.proconfig, '{}')))
   or has_function_privilege('anon', f.oid, 'execute')
   or not has_function_privilege('authenticated', f.oid, 'execute');

insert into g3_check
select 'grants_table_ok',
  (coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.platform_access_grants')), false)
   and not has_table_privilege('authenticated', 'public.platform_access_grants', 'insert')
   and not has_table_privilege('authenticated', 'public.platform_access_grants', 'update')
   and not has_table_privilege('authenticated', 'public.platform_access_grants', 'delete')
   and not has_table_privilege('authenticated', 'public.platform_access_grants', 'truncate')
   and not has_table_privilege('authenticated', 'public.platform_access_grants', 'trigger')
   and not has_table_privilege('authenticated', 'public.platform_access_grants', 'references')
   and not has_table_privilege('anon', 'public.platform_access_grants', 'trigger')
   and not has_table_privilege('anon', 'public.platform_access_grants', 'references')
   and not has_table_privilege('anon', 'public.platform_access_grants', 'select'))::text
union all
select 'beds24_webhook_events_policies', (select count(*) from pg_policies where schemaname = 'public' and tablename = 'beds24_webhook_events')::text
union all
select 'beds24_webhook_events_rls', (select relrowsecurity from pg_class where oid = 'public.beds24_webhook_events'::regclass)::text
union all
select 'selected_ids_includes_access',
  coalesce((select (p.prosrc ~ 'platform_access_organization_ids')::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = 'selected_organization_ids'), 'false')
union all
select 'breakglass_per_row_calls',
  (select count(*) from pg_policies
   where coalesce(qual, '') ~ 'has_platform_access\(' or coalesce(with_check, '') ~ 'has_platform_access\(')::text
union all
select 'approver_owner_only',
  (to_regprocedure('public.is_organization_owner(uuid)') is not null
   and not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                   where n.nspname = 'public' and p.proname in ('decide_platform_access', 'revoke_platform_access')
                     and p.prosrc ~ 'has_org_role')
   and (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname in ('decide_platform_access', 'revoke_platform_access')
          and p.prosrc ~ 'is_organization_owner') = 2)::text
union all
select 'ops_tables_grants_bad', coalesce((
  select string_agg(t.tbl || ':' || t.who || ':' || t.priv, ', ' order by t.tbl, t.who, t.priv)
  from (
    select tbl, who, priv
    from unnest(array['beds24_webhook_events', 'beds24_price_jobs', 'beds24_block_logs', 'price_change_logs']) tbl
    cross join unnest(array['anon', 'authenticated']) who
    cross join unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) priv
    where has_table_privilege(who, 'public.' || tbl, priv)
      and not (who = 'authenticated' and priv = 'select' and tbl <> 'beds24_webhook_events')
    union all
    select tbl, 'authenticated', 'select(missing)'
    from unnest(array['beds24_price_jobs', 'beds24_block_logs', 'price_change_logs']) tbl
    where not has_table_privilege('authenticated', 'public.' || tbl, 'select')
  ) t), '')
union all
select 'db_korean_in_g3_functions',
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('platform_access_log', 'log_platform_access_view')
     and regexp_replace(p.prosrc, '--[^\n]*', '', 'g') ~ '[가-힣]')::text
union all
select 'request_rate_limited',
  coalesce((select (p.prosrc ~ 'PA429' and p.prosrc ~ 'interval ''24 hours''')::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = 'request_platform_access'), 'false')
union all
select 'view_log_guarded',
  (coalesce((select p.prosrc ~ 'pg_advisory_xact_lock' and p.prosrc ~ 'interval ''10 minutes''' and p.prosrc ~ 'v_kinds'
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname = 'log_platform_access_view'), false)
   and to_regclass('public.audit_logs_platform_access_view_dedupe_idx') is not null)::text
union all
select 'activity_policy_platform_access',
  coalesce((select retention_class from public.activity_log_feature_policies where feature = 'platform_access'), '(none)');

select item, value,
  case
    when (select value from g3_check where item = 'operator_branch_policies') = '6'
     and (select value from g3_check where item = 'outside_keep') = ''
     and (select value from g3_check where item = 'breakglass_non_select') = '0'
     and (select value from g3_check where item = 'breakglass_select_policies') = '81'
     and (select value from g3_check where item = 'tables_missing_branch') = ''
     and (select value from g3_check where item = 'secret_tables_with_branch') = ''
     and (select value from g3_check where item = 'request_rate_limited') = 'true'
     and (select value from g3_check where item = 'view_log_guarded') = 'true'
     and (select value from g3_check where item = 'storage_realtime_branch') = '2'
     and (select value from g3_check where item = 'functions_present') = '10'
     and (select value from g3_check where item = 'ops_functions_bad') = ''
     and (select value from g3_check where item = 'functions_not_hardened') = ''
     and (select value from g3_check where item = 'grants_table_ok') = 'true'
     and (select value from g3_check where item = 'beds24_webhook_events_policies') = '0'
     and (select value from g3_check where item = 'beds24_webhook_events_rls') = 'true'
     and (select value from g3_check where item = 'selected_ids_includes_access') = 'true'
     and (select value from g3_check where item = 'activity_policy_platform_access') = 'staff'
     and (select value from g3_check where item = 'breakglass_per_row_calls') = '0'
     and (select value from g3_check where item = 'approver_owner_only') = 'true'
     and (select value from g3_check where item = 'ops_tables_grants_bad') = ''
     and (select value from g3_check where item = 'db_korean_in_g3_functions') = '0'
    then 'after'
    else 'before'
  end as state
from g3_check
order by item;
