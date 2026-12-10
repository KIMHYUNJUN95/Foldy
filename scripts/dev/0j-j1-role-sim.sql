-- 0-J J1 단계 판정 시뮬레이션 — **로컬 전용 · 끝에 rollback**(아무것도 남기지 않는다). 운영 DB 에서 돌리지 않는다.
-- 202612120101_j1_org_tiers.sql 적용 뒤 실행. 로컬 시드 회사(활성 멤버 5명 이상인 첫 회사)의 멤버 몇 명에게 잠시 단계를 넣고
-- has_tier_capability 결과를 기대값과 비교한다. 사람 이름 · 메일은 읽지 않는다(출력은 단계 · 키 · 기대 · 실제뿐).
--
-- 확인하는 것
--   어드민 · 매니저 · 스태프 단계별 대표 키 6~7개(참 · 거짓)
--   비활성(suspended) 멤버십 = 거짓 · 다른 회사 = 거짓 · 단계 null = 거짓
--   운영자 규칙: 활성 운영자 + 활성 멤버 = 모든 키 참이고 has_capability 와 키마다 같은 답 · 멤버 아닌 회사는 둘 다 거짓 ·
--     운영자 + 비활성(suspended) 멤버십 = 두 함수 모두 모든 키 거짓
-- 실행: psql -X -v ON_ERROR_STOP=1 -f scripts/dev/0j-j1-role-sim.sql

begin;

create temp table j1_sim (case_name text, tier text, capability text, expected boolean, actual boolean) on commit drop;
create temp table j1_people (slot text primary key, org uuid, user_id uuid) on commit drop;

-- 대상 회사 · 사람 고르기(활성 운영자가 아닌 활성 멤버, user_id 순서로 고정).
with org as (
  select m.organization_id as id
  from public.memberships m
  where m.status = 'active'
  group by m.organization_id
  having count(*) >= 5
  order by m.organization_id
  limit 1
),
people as (
  select m.user_id, row_number() over (order by m.user_id) as n
  from public.memberships m
  join org on org.id = m.organization_id
  where m.status = 'active'
    and not exists (select 1 from public.platform_admins pa where pa.user_id = m.user_id and pa.is_active)
)
insert into j1_people (slot, org, user_id)
select case n when 1 then 'admin' when 2 then 'manager' when 3 then 'staff' when 4 then 'null_tier' when 5 then 'inactive' end,
       (select id from org), user_id
from people where n <= 5;

do $$
begin
  if (select count(*) from j1_people) < 5 then
    raise exception 'j1 role-sim: 로컬 시드에 활성 멤버 5명 이상인 회사가 필요하다';
  end if;
end;
$$;

update public.memberships m set tier = 'admin'   from j1_people p where p.slot = 'admin'    and m.organization_id = p.org and m.user_id = p.user_id;
update public.memberships m set tier = 'manager' from j1_people p where p.slot = 'manager'  and m.organization_id = p.org and m.user_id = p.user_id;
update public.memberships m set tier = 'staff'   from j1_people p where p.slot = 'staff'    and m.organization_id = p.org and m.user_id = p.user_id;
update public.memberships m set tier = null      from j1_people p where p.slot = 'null_tier' and m.organization_id = p.org and m.user_id = p.user_id;
update public.memberships m set tier = 'admin', status = 'suspended'
  from j1_people p where p.slot = 'inactive' and m.organization_id = p.org and m.user_id = p.user_id;

-- 단계별 대표 키
insert into j1_sim (case_name, tier, capability, expected, actual)
select 'tier', e.slot, e.capability, e.expected, public.has_tier_capability(p.org, p.user_id, e.capability)
from (values
  ('admin', 'permission.manage', true),
  ('admin', 'payroll.manage', true),
  ('admin', 'suggestion.manage_any', true),
  ('admin', 'staff_documents.view', true),
  ('admin', 'bug.review', true),
  ('admin', 'work_conditions.manage', true),
  ('manager', 'admin_web.access', true),
  ('manager', 'cleaning.assign', true),
  ('manager', 'bug.review', true),
  ('manager', 'work_conditions.manage', true),
  ('manager', 'payroll.view', false),
  ('manager', 'suggestion.manage_any', false),
  ('manager', 'permission.manage', false),
  ('staff', 'cleaning.work', true),
  ('staff', 'cleaning.read_all', false),
  ('staff', 'admin_web.access', false),
  ('staff', 'bug.review', false),
  ('staff', 'work_conditions.manage', false),
  ('staff', 'payroll.view', false)
) as e(slot, capability, expected)
join j1_people p on p.slot = e.slot;

-- 비활성 · 단계 null · 다른 회사 · 없는 키
insert into j1_sim (case_name, tier, capability, expected, actual)
select 'inactive_membership', 'admin', 'cleaning.work', false, public.has_tier_capability(p.org, p.user_id, 'cleaning.work')
from j1_people p where p.slot = 'inactive';

insert into j1_sim (case_name, tier, capability, expected, actual)
select 'null_tier', '(null)', 'cleaning.work', false, public.has_tier_capability(p.org, p.user_id, 'cleaning.work')
from j1_people p where p.slot = 'null_tier';

insert into j1_sim (case_name, tier, capability, expected, actual)
select 'other_company', 'admin', 'cleaning.work', false,
       public.has_tier_capability(gen_random_uuid(), p.user_id, 'cleaning.work')
from j1_people p where p.slot = 'admin';

insert into j1_sim (case_name, tier, capability, expected, actual)
select 'other_company_real', 'admin', 'cleaning.work', false,
       public.has_tier_capability(o.id, p.user_id, 'cleaning.work')
from j1_people p
cross join lateral (
  select org.id from public.organizations org
  where org.id <> p.org
    and not exists (select 1 from public.memberships m where m.organization_id = org.id and m.user_id = p.user_id)
  order by org.id limit 1
) o
where p.slot = 'admin';

insert into j1_sim (case_name, tier, capability, expected, actual)
select 'unknown_key', 'admin', 'no_such.key', false, public.has_tier_capability(p.org, p.user_id, 'no_such.key')
from j1_people p where p.slot = 'admin';

-- 로그인 사용자로 부르기: 자기 자신만 물을 수 있다(has_capability 와 같음) · 단계 표는 읽힘 · anon 은 함수 실행 불가.
do $$
declare
  v_admin uuid := (select user_id from j1_people where slot = 'admin');
  v_mgr uuid := (select user_id from j1_people where slot = 'manager');
  v_org uuid := (select org from j1_people where slot = 'admin');
  v_self boolean;
  v_other boolean;
  v_rows bigint;
  v_anon text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  execute 'set local role authenticated';
  v_self := public.has_tier_capability(v_org, v_admin, 'cleaning.work');
  v_other := public.has_tier_capability(v_org, v_mgr, 'cleaning.work');
  select count(*) into v_rows from public.capability_tiers;
  execute 'reset role';
  begin
    execute 'set local role anon';
    perform public.has_tier_capability(v_org, v_admin, 'cleaning.work');
    v_anon := 'executed';
  exception when insufficient_privilege then
    v_anon := 'denied';
  end;
  execute 'reset role';
  -- 아래 운영자 칸은 SQL 직접 실행(auth.uid() null)으로 본다 — 로그인 흉내를 거둔다.
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  insert into j1_sim values
    ('as_authenticated_self', 'admin', 'cleaning.work', true, v_self),
    ('as_authenticated_other_user', 'manager', 'cleaning.work', false, v_other),
    ('as_authenticated_reads_tiers', '-', '88 rows', true, v_rows = 88),
    ('as_anon_execute_denied', '-', 'has_tier_capability', true, v_anon = 'denied');
end;
$$;

-- 운영자 규칙: 단계 null 인 사람을 잠시 활성 운영자로.
insert into public.platform_admins (user_id)
select user_id from j1_people where slot = 'null_tier'
on conflict (user_id, role) do update set is_active = true;

insert into j1_sim (case_name, tier, capability, expected, actual)
select 'operator_member_all_keys', '(null)+operator', '56 keys',
       true,
       bool_and(public.has_tier_capability(p.org, p.user_id, cp.capability)
                and public.has_tier_capability(p.org, p.user_id, cp.capability) = public.has_capability(p.org, p.user_id, cp.capability))
from j1_people p cross join public.capability_policies cp
where p.slot = 'null_tier'
group by p.org, p.user_id;

insert into j1_sim (case_name, tier, capability, expected, actual)
select 'operator_non_member', '(none)+operator', 'cleaning.work', false,
       public.has_tier_capability(gen_random_uuid(), p.user_id, 'cleaning.work')
         or public.has_capability(gen_random_uuid(), p.user_id, 'cleaning.work')
from j1_people p where p.slot = 'null_tier';

-- 운영자 + 비활성(suspended) 멤버십: 운영자여도 그 회사 활성 멤버가 아니면 두 함수 모두 모든 키 거짓(G-D1).
insert into public.platform_admins (user_id)
select user_id from j1_people where slot = 'inactive'
on conflict (user_id, role) do update set is_active = true;

insert into j1_sim (case_name, tier, capability, expected, actual)
select 'operator_suspended_member', 'admin(suspended)+operator', '56 keys (both fns)', false,
       bool_or(public.has_tier_capability(p.org, p.user_id, cp.capability)
               or public.has_capability(p.org, p.user_id, cp.capability))
from j1_people p cross join public.capability_policies cp
where p.slot = 'inactive'
group by p.org, p.user_id;

select case_name, tier, capability, expected, actual,
       case when expected is not distinct from actual then 'pass' else 'FAIL' end as result
from j1_sim
order by case case_name when 'tier' then 0 else 1 end, tier, capability;

select count(*) as cases,
       count(*) filter (where expected is not distinct from actual) as pass,
       count(*) filter (where expected is distinct from actual) as fail
from j1_sim;

rollback;
