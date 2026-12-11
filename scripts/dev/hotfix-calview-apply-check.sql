-- 핫픽스 「판매 캘린더 보기」(ops_calendar.view) 적용 확인 — **읽기만 한다**(표 · 함수에 쓰지 않는다). 운영에서 그대로 돌려도 된다.
-- 사람 이름 · 메일은 내지 않는다. 회사는 id 앞 8글자(org8)와 수만.
-- 기준: docs/product/32-ops-admin-area.md 「판매 캘린더 보기」 · docs/engineering/07-environment-setup.md 「핫픽스 판매 캘린더 보기」.
--
-- 쓰는 법: 적용 전 한 번(state = 'before') → supabase/migrations/202612161101_hotfix_ops_calendar_view.sql → 다시 한 번(state = 'after').
-- **J4(202612170101) 보다 먼저** 적용한다.
--
-- 기대
--   before: state = 'before' · tier_rows = '' · policy_row = '0' · role_rows = '0' · calendar_policies = '0'
--   after : state = 'after'  · tier_rows = 'admin,manager' · policy_row = '1' · role_rows = '5' · calendar_policies = '3'
--   둘 다 : old_ops_admin_policies = '3'(예전 ops_admin.access 읽기 정책은 그대로) · ops_admin_tiers = 'admin'(매출 · 가동률은 어드민만)
--   per_org — 회사마다 org8:활성 매니저 단계 수:새로 판매 캘린더를 보게 되는 수(활성 매니저 단계 = ops_admin.access 없는 사람).
--     어드민 단계는 이미 ops_admin.access 로 보고 있어서 바뀌지 않는다. 스태프 단계는 받지 않는다.
--   gain_total — 전체 새로 보게 되는 사람 수(after 에서도 같은 수 — 「받을 사람」 수라서).

with keyrows as (
  select string_agg(ct.tier::text, ',' order by ct.tier::text) as tiers
  from public.capability_tiers ct
  where ct.capability = 'ops_calendar.view'
),
pol as (
  select
    count(*) filter (where policyname like 'sales calendar viewers can read organization %') as calendar_n,
    count(*) filter (where policyname in (
      'ops admins can read organization price jobs',
      'ops admins can read organization price logs',
      'ops admins can read organization block logs')) as old_n
  from pg_policies
  where schemaname = 'public'
    and tablename in ('beds24_price_jobs', 'price_change_logs', 'beds24_block_logs')
),
per_org as (
  select o.id as organization_id,
         count(m.user_id) filter (where m.tier = 'manager') as manager_n,
         count(m.user_id) filter (
           where m.tier = 'manager'
             and not exists (select 1 from public.capability_tiers ct where ct.tier = m.tier and ct.capability = 'ops_admin.access')
         ) as gain_n
  from public.organizations o
  left join public.memberships m on m.organization_id = o.id and m.status = 'active'
  group by o.id
)
select 'state' as item,
       case when (select tiers from keyrows) is null then 'before' else 'after' end as value
union all select 'tier_rows', coalesce((select tiers from keyrows), '')
union all select 'policy_row', (select count(*)::text from public.capability_policies where capability = 'ops_calendar.view')
union all select 'role_rows', (select count(*)::text from public.capability_roles where capability = 'ops_calendar.view')
union all select 'calendar_policies', (select calendar_n::text from pol)
union all select 'old_ops_admin_policies', (select old_n::text from pol)
union all select 'ops_admin_tiers',
       coalesce((select string_agg(tier::text, ',' order by tier::text) from public.capability_tiers where capability = 'ops_admin.access'), '')
union all select 'per_org',
       coalesce((select string_agg(left(organization_id::text, 8) || ':' || manager_n || ':' || gain_n, ' ' order by organization_id) from per_org), '')
union all select 'gain_total', (select coalesce(sum(gain_n), 0)::text from per_org);
