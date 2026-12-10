-- 0-J J2 미리 보기 — 사람마다 권한 키 「전 → 후」 차이(**읽기 전용** — select 만, 임시 표도 없음. 로컬에서 먼저 돌린다.
-- 운영에서 돌리는 것은 J2 단계에서 사용자 확인 뒤).
-- 202612120101_j1_org_tiers.sql(capability_tiers) 적용 뒤에 돌린다. 기준: docs/engineering/17-appendix/17f-0J-roles.md §4 · §5 J2.
--
-- 전(now)  = 지금 살아 있는 public.has_capability 를 그대로 부른 값(역할 기본 ∪ 개인 부여 − 막기, 대표 · 전무 막기 면역,
--            활성 운영자 + 활성 멤버 = 모든 키). auth.uid() 가 null 인 SQL 직접 실행이라 「자기 자신만」 조건은 통과한다.
-- 후(after) = §4 옮김 규칙의 단계 → capability_tiers. 개인 부여 · 막기는 J2 에서 모두 지우므로 보지 않는다.
--            owner · senior_managing_director · office_admin → admin / cs_staff · field_manager → manager /
--            staff · part_time_staff → staff. 활성 운영자 + 활성 멤버는 모든 키(has_tier_capability 와 같은 G-D1).
-- 대상: 활성 멤버십만(비활성은 전 · 후 모두 거짓).
-- 출력: 사람 이름 · 메일은 읽지 않는다. 회사 · 사람은 uuid 앞 8글자만. 결과 두 개 —
--   ① 사람마다: org | user | role | tier | operator | now_n | after_n | lost(잃는 키) | gained(얻는 키)
--   ② 키마다 묶음: role | change | capability | members (몇 명이 잃고 얻나)

with active_members as (
  select m.organization_id, m.user_id, m.role,
         case
           when m.role in ('owner', 'senior_managing_director', 'office_admin') then 'admin'
           when m.role in ('cs_staff', 'field_manager') then 'manager'
           else 'staff'
         end::public.org_tier as mapped_tier,
         exists (select 1 from public.platform_admins pa where pa.user_id = m.user_id and pa.is_active) as is_operator
  from public.memberships m
  where m.status = 'active'
),
cells as (
  select am.organization_id, am.user_id, am.role, am.mapped_tier, am.is_operator, cp.capability,
         public.has_capability(am.organization_id, am.user_id, cp.capability) as now_on,
         (am.is_operator
          or exists (select 1 from public.capability_tiers ct
                     where ct.capability = cp.capability and ct.tier = am.mapped_tier)) as after_on
  from active_members am
  cross join public.capability_policies cp
)
select left(organization_id::text, 8) as org,
       left(user_id::text, 8) as "user",
       role::text as role,
       mapped_tier::text as tier,
       is_operator as operator,
       count(*) filter (where now_on) as now_n,
       count(*) filter (where after_on) as after_n,
       coalesce(string_agg(capability, ', ' order by capability) filter (where now_on and not after_on), '') as lost,
       coalesce(string_agg(capability, ', ' order by capability) filter (where after_on and not now_on), '') as gained
from cells
group by organization_id, user_id, role, mapped_tier, is_operator
order by org, role::text, "user";

with active_members as (
  select m.organization_id, m.user_id, m.role,
         case
           when m.role in ('owner', 'senior_managing_director', 'office_admin') then 'admin'
           when m.role in ('cs_staff', 'field_manager') then 'manager'
           else 'staff'
         end::public.org_tier as mapped_tier,
         exists (select 1 from public.platform_admins pa where pa.user_id = m.user_id and pa.is_active) as is_operator
  from public.memberships m
  where m.status = 'active'
),
cells as (
  select am.role, cp.capability,
         public.has_capability(am.organization_id, am.user_id, cp.capability) as now_on,
         (am.is_operator
          or exists (select 1 from public.capability_tiers ct
                     where ct.capability = cp.capability and ct.tier = am.mapped_tier)) as after_on
  from active_members am
  cross join public.capability_policies cp
)
select role::text as role,
       case when now_on then 'lose' else 'gain' end as change,
       capability,
       count(*) as members
from cells
where now_on is distinct from after_on
group by role, now_on, capability
order by role::text, change, capability;
