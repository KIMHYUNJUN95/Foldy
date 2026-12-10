-- 0-J J2 적용 확인 — **쓰기 없음**(세션 임시 표만 쓴다 · 사람 이름 · 메일은 읽지 않는다. 출력은 개수 · 지문 · 역할별 분포뿐).
-- 임시 표를 쓰므로 `read only` 연결(default_transaction_read_only)에서는 돌릴 수 없다.
-- 202612130101_j2_tier_backfill.sql **적용 전에 한 번 · (운영은 Haru 스크립트 0j-j2-haru-overrides.sql 뒤에) 적용 뒤에 한 번** 같은 파일을 돌린다.
-- 운영은 숫자를 맞추지 않는다 — 적용 전 결과를 저장해 두고 적용 뒤 결과와 **같은지 비교**한다(아래 「전 = 뒤」 항목).
-- 기준: docs/engineering/17-appendix/17f-0J-roles.md §4 · §5 J2 · docs/engineering/05-rls-permissions.md 「0-J J2」.
--
-- 적용 뒤 기대(state = 'after'):
--   tier_null_active = '0' · tier_null_all = '0'              — 활성 · 전체 모두 비어 있는 tier 없음(J3 전환 조건)
--   tier_by_role                                            — 역할:단계=명수. Haru 스크립트 뒤엔 staff/part_time_staff 의 3명만 admin(사용자 2026-12-10)
--   tier_off_rule                                           — 역할 규칙과 다른 tier 인 멤버 수(로컬 0 · Haru 스크립트 뒤 운영 3)
--   fn_mapping = 'cs_staff:manager,field_manager:manager,office_admin:admin,owner:admin,part_time_staff:staff,senior_managing_director:admin,staff:staff'
--   fn_volatility = 'i' · fn_search_path = 'search_path=""' · fn_security_definer = 'false'
--   fn_anon_execute = 'false' · fn_public_execute = 'false' · fn_service_role_execute = 'true'
--   trg_exists = 'true' · trg_def = 'BEFORE INSERT OR UPDATE … FOR EACH ROW' · trg_enabled = 'O'
--   trg_fn_volatility = 'v' · trg_fn_security_definer = 'false' · trg_fn_search_path = 'search_path=""'
--   memberships_client_writes = ''                          — anon · authenticated 의 쓰기 권한(insert · update · delete · truncate …) 없음
--   memberships_client_tier_update = 'false|false'          — anon | authenticated 의 tier 칸 UPDATE
--   **전 = 뒤(J2 는 지금 권한을 하나도 바꾸지 않는다)**
--     has_capability_cells_md5   — 모든 멤버(활성 · 비활성) × 모든 키의 has_capability 결과 지문(한 번에 몇 칸인지는 has_capability_cells)
--     has_capability_true_cells  — 참인 칸 수
--     has_capability_md5 · has_capability_acl · capability_roles_md5 · policies_md5
--     overrides_md5              — membership_permission_overrides 전체 줄 지문(지우거나 회수하지 않음)
--     memberships_other_md5      — tier 를 뺀 memberships 모든 칸(updated_at · left_at 포함) 지문 — 채우기는 tier 만 바꾼다
--   주의: has_capability 는 개인 부여의 expires_at 를 now() 와 비교한다. 전 · 뒤 사이에 만료되는 부여가 있으면 셀 지문이 달라질 수 있다 —
--         그때는 overrides 의 expires_at 을 확인한다(J2 와 무관한 차이).
-- 실행: Supabase SQL 편집기 또는 psql. 결과는 마지막 select 하나(name | value | state).

create temp table if not exists j2_check (item text, value text) on commit preserve rows;
truncate j2_check;

-- tier 비어 있음
insert into j2_check select 'tier_null_active', count(*)::text from public.memberships where status = 'active' and tier is null;
insert into j2_check select 'tier_null_all', count(*)::text from public.memberships where tier is null;

-- 역할별 단계 분포
insert into j2_check
select 'tier_by_role', coalesce(string_agg(r || ':' || t || '=' || n, ',' order by r, t), '')
from (select role::text as r, coalesce(tier::text, 'null') as t, count(*) as n from public.memberships group by 1, 2) s;

-- 함수 · 트리거(적용 전에는 없음)
insert into j2_check
select 'fn_exists', (to_regprocedure('public.default_tier_for_role(public.organization_role)') is not null)::text;

do $$
begin
  if to_regprocedure('public.default_tier_for_role(public.organization_role)') is null then
    return;
  end if;
  execute $q$
    insert into j2_check
    select 'fn_mapping', string_agg(e.enumlabel || ':' || coalesce(public.default_tier_for_role(e.enumlabel::public.organization_role)::text, 'NULL'),
                                    ',' order by e.enumlabel)
    from pg_enum e where e.enumtypid = 'public.organization_role'::regtype
  $q$;
  execute $q$
    insert into j2_check
    select 'tier_off_rule', count(*)::text from public.memberships m
    where m.tier is distinct from public.default_tier_for_role(m.role)
  $q$;
end;
$$;

insert into j2_check
select v.item, v.value
from pg_proc p
cross join lateral (values
  ('fn_volatility', p.provolatile::text),
  ('fn_security_definer', p.prosecdef::text),
  ('fn_search_path', coalesce(array_to_string(p.proconfig, ','), '')),
  ('fn_anon_execute', has_function_privilege('anon', p.oid, 'execute')::text),
  ('fn_public_execute', coalesce((select bool_or(a.grantee = 0) from aclexplode(p.proacl) a where a.privilege_type = 'EXECUTE'), true)::text),
  ('fn_service_role_execute', has_function_privilege('service_role', p.oid, 'execute')::text)
) as v(item, value)
where p.oid = to_regprocedure('public.default_tier_for_role(public.organization_role)');

insert into j2_check
select 'trg_exists', exists (
  select 1 from pg_trigger where tgrelid = 'public.memberships'::regclass and tgname = 'memberships_fill_tier' and not tgisinternal
)::text;

insert into j2_check
select v.item, v.value
from pg_trigger t
cross join lateral (values
  ('trg_def', regexp_replace(pg_get_triggerdef(t.oid), '^CREATE TRIGGER memberships_fill_tier (.*) ON public\.memberships (.*) EXECUTE FUNCTION .*$', '\1 … \2')),
  ('trg_enabled', t.tgenabled::text)
) as v(item, value)
where t.tgrelid = 'public.memberships'::regclass and t.tgname = 'memberships_fill_tier';

insert into j2_check
select v.item, v.value
from pg_proc p
cross join lateral (values
  ('trg_fn_volatility', p.provolatile::text),
  ('trg_fn_security_definer', p.prosecdef::text),
  ('trg_fn_search_path', coalesce(array_to_string(p.proconfig, ','), ''))
) as v(item, value)
where p.oid = to_regprocedure('public.memberships_fill_tier()');

-- 클라이언트 쓰기 권한(J3 부터 tier = 권한 — 로그인 사용자가 쓰면 권한 올리기)
insert into j2_check
select 'memberships_client_writes', coalesce(string_agg(grantee || ':' || privilege_type, ',' order by grantee, privilege_type), '')
from information_schema.role_table_grants
where table_schema = 'public' and table_name = 'memberships' and grantee in ('anon', 'authenticated')
  and privilege_type <> 'SELECT';

insert into j2_check
select 'memberships_client_tier_update',
       has_column_privilege('anon', 'public.memberships', 'tier', 'update')::text || '|'
       || has_column_privilege('authenticated', 'public.memberships', 'tier', 'update')::text;

-- 전 = 뒤: 지금 권한 판정(has_capability — 역할 기본 ∪ 개인 부여 − 막기). SQL 직접 실행이라 auth.uid() 가 null → 「자기 자신만」 통과.
create temp table if not exists j2_cells (organization_id uuid, user_id uuid, capability text, allowed boolean) on commit preserve rows;
truncate j2_cells;
insert into j2_cells
select m.organization_id, m.user_id, cp.capability, public.has_capability(m.organization_id, m.user_id, cp.capability)
from public.memberships m
cross join public.capability_policies cp;

insert into j2_check select 'has_capability_cells', count(*)::text from j2_cells;
insert into j2_check select 'has_capability_true_cells', count(*) filter (where allowed)::text from j2_cells;
insert into j2_check
select 'has_capability_cells_md5',
       md5(coalesce(string_agg(organization_id::text || '|' || user_id::text || '|' || capability || '|' || allowed::text,
                               ',' order by organization_id, user_id, capability), ''))
from j2_cells;

insert into j2_check
select 'has_capability_md5', md5(pg_get_functiondef('public.has_capability(uuid,uuid,text)'::regprocedure));
insert into j2_check
select 'has_capability_acl', proacl::text from pg_proc where oid = 'public.has_capability(uuid,uuid,text)'::regprocedure;
insert into j2_check
select 'capability_roles_md5', md5(string_agg(capability || ':' || role, ',' order by capability, role)) from public.capability_roles;
insert into j2_check
select 'policies_md5', md5(string_agg(concat_ws('|', schemaname, tablename, policyname, cmd, permissive,
                                                array_to_string(roles, ','), coalesce(qual, ''), coalesce(with_check, '')),
                                      ',' order by schemaname, tablename, policyname))
from pg_policies;
insert into j2_check
select 'overrides_md5', md5(coalesce(string_agg(to_jsonb(o)::text, ',' order by o.id), '')) from public.membership_permission_overrides o;
insert into j2_check
select 'memberships_other_md5', md5(coalesce(string_agg((to_jsonb(m) - 'tier')::text, ',' order by m.id), '')) from public.memberships m;

select item as name,
       value,
       case when to_regprocedure('public.default_tier_for_role(public.organization_role)') is not null then 'after' else 'before' end as state
from j2_check
order by item;
