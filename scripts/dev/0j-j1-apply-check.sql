-- 0-J J1 적용 확인 — **쓰기 없음**(세션 임시 표만 쓴다 · 업무 표는 개수 · 지문만 읽고 사람 데이터는 안 읽는다).
-- 임시 표를 쓰므로 `read only` 연결(default_transaction_read_only)에서는 돌릴 수 없다.
-- 마이그레이션 202612120101_j1_org_tiers.sql **적용 전에 한 번 · 적용 뒤에 한 번** 같은 파일을 돌린다.
-- 지문(md5) 기준값: 아래 숫자는 **로컬 DB 값**이다. 운영은 숫자를 맞추지 않는다 — 적용 전 실행 결과를 저장해 두고,
-- 적용 뒤 실행 결과와 **같은지 비교**한다(has_capability_md5 · has_capability_acl · capability_roles_old_md5 · policies_other_md5).
-- 기준: docs/engineering/17-appendix/17f-0J-roles.md §3-1 · §5 J1 · docs/engineering/05-rls-permissions.md 「0-J J1」.
--
-- 적용 뒤 기대(state = 'after'):
--   org_tier_values = 'admin,manager,staff'                 — enum 순서 그대로
--   memberships_tier_column = 'org_tier|YES'                — 비어 있어도 되는 칸
--   memberships_tier_filled = '0'                           — J1 은 채우지 않는다(J2)
--   table_exists = 'true' · has_org_column = 'false'        — 전역 표(회사 칸 없음)
--   rls_enabled = 'true' · policies = 'select:1'
--   policy_select_exact = 'true'                            — 대상 {authenticated} · 조건 true · with_check 없음, 정확히
--   anon_privileges = '0' · authenticated_privileges = 'SELECT'
--   seed_admin = '56' · seed_manager = '31' · seed_staff = '1' · seed_total = '88'
--   seed_admin_equals_registry = 'true'                     — 어드민 = capability_policies 의 모든 키(빠짐 · 남는 키 없음)
--   seed_manager_exact = 'true' · seed_staff_exact = 'true' — 키 목록 글자 그대로 비교
--   seed_unknown_keys = '0'                                 — 레지스트리에 없는 키 없음
--   fn_exists = 'true' · fn_security_definer = 'true' · fn_volatility = 's' · fn_search_path = 'search_path=""'
--   fn_anon_execute = 'false' · fn_public_execute = 'false' · fn_authenticated_execute = 'true' · fn_service_role_execute = 'true'
--   has_capability_md5 = 'ef81591c41b8e50071ec07c36ed0239a' — 적용 전과 같음(J1 은 손대지 않는다. 로컬 PG 17 기준 지문 —
--                                                            운영은 적용 전 실행 값과 뒤 값이 같은지만 본다)
--   has_capability_acl                                      — 전 · 뒤 같음
--   capability_roles_old_md5 = '075d498fb3b02281962cca6e02756a2a' — work_conditions.manage 를 뺀 기존 줄 그대로(로컬 기준 · 운영은 전 = 뒤)
--   policies_other_md5                                      — capability_tiers 를 뺀 모든 정책 지문(이름 · 명령 · 대상 역할 ·
--                                                            permissive · using · with check), 전 = 뒤
--   new_key_policy = 'false|false|true' · new_key_roles = 'cs_staff,field_manager,office_admin,owner,senior_managing_director'
-- 실행: Supabase SQL 편집기 또는 psql. 결과는 마지막 select 하나(name | value | before/after).

create temp table if not exists j1_check (item text, value text) on commit preserve rows;
truncate j1_check;

insert into j1_check
select 'org_tier_values', coalesce((
  select string_agg(e.enumlabel, ',' order by e.enumsortorder)
  from pg_enum e join pg_type t on t.oid = e.enumtypid
  where t.typname = 'org_tier' and t.typnamespace = 'public'::regnamespace
), '');

insert into j1_check
select 'memberships_tier_column', coalesce((
  select udt_name || '|' || is_nullable from information_schema.columns
  where table_schema = 'public' and table_name = 'memberships' and column_name = 'tier'
), '');

do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'memberships' and column_name = 'tier') then
    execute 'insert into j1_check select ''memberships_tier_filled'', count(*)::text from public.memberships where tier is not null';
  end if;
end;
$$;

insert into j1_check
select 'table_exists', (to_regclass('public.capability_tiers') is not null)::text;

insert into j1_check
select 'has_org_column', exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'capability_tiers' and column_name = 'organization_id'
)::text
where to_regclass('public.capability_tiers') is not null;

insert into j1_check
select 'rls_enabled', c.relrowsecurity::text
from pg_class c where c.oid = to_regclass('public.capability_tiers');

insert into j1_check
select 'policies', coalesce((
  select string_agg(cmd || ':' || n, ',' order by cmd)
  from (select lower(cmd) as cmd, count(*) as n from pg_policies
        where schemaname = 'public' and tablename = 'capability_tiers' group by lower(cmd)) t
), '')
where to_regclass('public.capability_tiers') is not null;

insert into j1_check
select 'policy_select_exact',
       (p.roles::text || '|' || coalesce(p.qual, '') || '|' || coalesce(p.with_check, '') = '{authenticated}|true|')::text
from pg_policies p
where p.schemaname = 'public' and p.tablename = 'capability_tiers' and p.cmd = 'SELECT';

insert into j1_check
select 'anon_privileges', count(*)::text
from information_schema.role_table_grants
where table_schema = 'public' and table_name = 'capability_tiers' and grantee = 'anon'
having to_regclass('public.capability_tiers') is not null;

insert into j1_check
select 'authenticated_privileges', coalesce(string_agg(privilege_type, ',' order by privilege_type), '')
from information_schema.role_table_grants
where table_schema = 'public' and table_name = 'capability_tiers' and grantee = 'authenticated'
having to_regclass('public.capability_tiers') is not null;

do $$
begin
  if to_regclass('public.capability_tiers') is null then
    return;
  end if;
  execute $q$
    insert into j1_check
    select 'seed_' || t.tier, count(ct.capability)::text
    from (values ('admin'), ('manager'), ('staff')) as t(tier)
    left join public.capability_tiers ct on ct.tier::text = t.tier
    group by t.tier
  $q$;
  execute $q$ insert into j1_check select 'seed_total', count(*)::text from public.capability_tiers $q$;
  execute $q$
    insert into j1_check
    select 'seed_admin_equals_registry', (
      coalesce((select string_agg(capability, ',' order by capability) from public.capability_tiers where tier = 'admin'), '')
      = coalesce((select string_agg(capability, ',' order by capability) from public.capability_policies), '')
    )::text
  $q$;
  execute $q$
    insert into j1_check
    select 'seed_manager_exact', (
      coalesce((select string_agg(capability, ',' order by capability) from public.capability_tiers where tier = 'manager'), '')
      = 'admin_web.access,announcement.create,announcement.manage,board.manage,board.moderate,bug.review,can_generate_report,'
        || 'checkin.call,checkin.view,cleaning.assign,cleaning.assign_swap,cleaning.force_complete,cleaning.read_all,cleaning.work,'
        || 'complaint.comment,complaint.manage,complaint.write,guest_messages.reply,guest_messages.view,job_application.read,'
        || 'job_application.triage,linen.manage,lost_found.handle,maintenance_status_change,ops_calendar.write,order_processor,'
        || 'property_info.edit,request.delete_any,room_links.access,user.manage,work_conditions.manage'
    )::text
  $q$;
  execute $q$
    insert into j1_check
    select 'seed_staff_exact', (
      coalesce((select string_agg(capability, ',' order by capability) from public.capability_tiers where tier = 'staff'), '')
      = 'cleaning.work'
    )::text
  $q$;
  execute $q$
    insert into j1_check
    select 'seed_unknown_keys', count(*)::text
    from public.capability_tiers ct
    where not exists (select 1 from public.capability_policies cp where cp.capability = ct.capability)
  $q$;
end;
$$;

insert into j1_check
select 'fn_exists', (to_regprocedure('public.has_tier_capability(uuid,uuid,text)') is not null)::text;

insert into j1_check
select v.item, v.value
from pg_proc p
cross join lateral (values
  ('fn_security_definer', p.prosecdef::text),
  ('fn_volatility', p.provolatile::text),
  ('fn_search_path', coalesce(array_to_string(p.proconfig, ','), '')),
  ('fn_anon_execute', has_function_privilege('anon', p.oid, 'execute')::text),
  ('fn_public_execute', coalesce((select bool_or(a.grantee = 0) from aclexplode(p.proacl) a where a.privilege_type = 'EXECUTE'), true)::text),
  ('fn_authenticated_execute', has_function_privilege('authenticated', p.oid, 'execute')::text),
  ('fn_service_role_execute', has_function_privilege('service_role', p.oid, 'execute')::text)
) as v(item, value)
where p.oid = to_regprocedure('public.has_tier_capability(uuid,uuid,text)');

insert into j1_check
select 'has_capability_md5', md5(pg_get_functiondef('public.has_capability(uuid,uuid,text)'::regprocedure));

insert into j1_check
select 'has_capability_acl', proacl::text from pg_proc where oid = 'public.has_capability(uuid,uuid,text)'::regprocedure;

insert into j1_check
select 'capability_roles_old_md5', md5(string_agg(capability || ':' || role, ',' order by capability, role))
from public.capability_roles where capability <> 'work_conditions.manage';

insert into j1_check
select 'policies_other_md5', md5(string_agg(concat_ws('|', schemaname, tablename, policyname, cmd, permissive,
                                                      array_to_string(roles, ',' ), coalesce(qual, ''), coalesce(with_check, '')),
                                            ',' order by schemaname, tablename, policyname))
from pg_policies where not (schemaname = 'public' and tablename = 'capability_tiers');

insert into j1_check
select 'new_key_policy', coalesce((
  select individual_grant::text || '|' || individual_deny::text || '|' || platform_bypass::text
  from public.capability_policies where capability = 'work_conditions.manage'
), '');

insert into j1_check
select 'new_key_roles', coalesce((
  select string_agg(role::text, ',' order by role::text) from public.capability_roles where capability = 'work_conditions.manage'
), '');

select item as name,
       value,
       case when to_regclass('public.capability_tiers') is not null then 'after' else 'before' end as state
from j1_check
order by item;
