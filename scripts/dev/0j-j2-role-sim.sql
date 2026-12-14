-- 0-J J2 단계 채우기 시뮬레이션 — **로컬 전용 · 끝에 rollback**(아무것도 남기지 않는다). 운영 DB 에서 돌리지 않는다.
-- 202612130101_j2_tier_backfill.sql 적용 뒤 실행. 빈 새 회사를 하나 만들어(앱과 같은 길) 멤버십을 쓰는 길마다 tier 가 어떻게 되는지 본다.
-- 사람 이름 · 메일은 읽지 않는다(출력은 경우 · 기대 · 실제뿐). 로컬 프로필 5개 이상 필요(멤버로 빌려 쓰고 되돌린다).
--
-- 확인하는 것
--   새 회사 + 대표: 앱(src/app/admin/settings/actions.ts createOrganization)처럼 tier='admin' 을 넣음 → admin · tier 없이 넣어도(트리거) admin
--   초대 수락(join_organization_with_invite_code): 새 가입 → 코드 역할 규칙 · 'invited' 줄 활성화 → 규칙
--   역할 바꾸기(apply_membership_change): tier 가 새 역할 규칙을 따라감 · 상태만 바꾸면 tier 그대로
--   역할 그대로 + tier 직접 지정 → 지킴 · 그 뒤 역할과 무관한 칸 수정 → 지킴 · 역할 바뀌어도 단계 그대로(J3 뒤 — J6b 에서 기대값 고침)
--   tier 를 직접 넣어 만들기 → 지킴 · tier 를 null 로 바꾸기 → 규칙으로 다시 채움
--   has_tier_capability 가 바뀐 tier 를 따라감(어드민 · 매니저 · 스태프 대표 키)
--   has_capability(지금 판정)는 J3 뒤 단계를 따른다(= has_tier_capability — J6b 에서 기대값 고침)
-- 실행: psql -X -v ON_ERROR_STOP=1 -f scripts/dev/0j-j2-role-sim.sql

begin;

create temp table j2_sim (case_name text, expected text, actual text) on commit drop;
create temp table j2_people (slot text primary key, user_id uuid) on commit drop;
create temp table j2_ctx (org uuid) on commit drop;

-- 빌려 쓸 프로필 5명(아무 회사 운영자도 아닌 사람 · user_id 순서).
insert into j2_people (slot, user_id)
select case n when 1 then 'owner' when 2 then 'owner_trigger' when 3 then 'invitee' when 4 then 'invited_row' when 5 then 'explicit' end, id
from (
  select p.id, row_number() over (order by p.id) as n
  from public.profiles p
  where not exists (select 1 from public.platform_admins pa where pa.user_id = p.id and pa.is_active)
) s
where n <= 5;

do $$
begin
  if (select count(*) from j2_people) < 5 then
    raise exception 'j2 role-sim: 로컬 프로필(운영자 아님) 5개 이상 필요';
  end if;
end;
$$;

-- 1) 새 회사 — 앱 createOrganization 과 같은 칸(나라 프리셋 값은 로컬 고정값). 빈 회사에서 시작.
with o as (
  insert into public.organizations (name, slug, timezone, currency_code, country_code, default_locale)
  values ('j2 sim org', 'j2-sim-' || substr(md5(random()::text), 1, 8), 'Asia/Tokyo', 'JPY', 'JP', 'ja')
  returning id
)
insert into j2_ctx select id from o;

-- 앱 길: 대표 멤버십에 tier='admin' 을 직접 넣는다(upsert).
insert into public.memberships (organization_id, user_id, role, tier, status, joined_at)
select c.org, p.user_id, 'owner', 'admin', 'active', now() from j2_ctx c, j2_people p where p.slot = 'owner'
on conflict (organization_id, user_id) do update set role = excluded.role, tier = excluded.tier, status = excluded.status;

-- 안전망 길: tier 없이(예전 앱 · 개발 시드 스크립트) — 트리거가 채운다.
insert into public.memberships (organization_id, user_id, role, status, joined_at)
select c.org, p.user_id, 'owner', 'active', now() from j2_ctx c, j2_people p where p.slot = 'owner_trigger';

insert into j2_sim
select 'new_org_owner_app', 'admin', m.tier::text
from public.memberships m join j2_ctx c on c.org = m.organization_id join j2_people p on p.user_id = m.user_id and p.slot = 'owner';
insert into j2_sim
select 'new_org_owner_trigger', 'admin', m.tier::text
from public.memberships m join j2_ctx c on c.org = m.organization_id join j2_people p on p.user_id = m.user_id and p.slot = 'owner_trigger';

-- 2) 초대 수락 — 새 가입(코드 역할 field_manager → manager)
-- J5 ⑦(202612220103) 뒤로는 만든 사람이 있어야 만든다(invite_codes_tier_guard) — 회사 owner 가 만든 코드로.
insert into public.invite_codes (organization_id, code, name, default_role, expires_at, max_uses, created_by_user_id)
select org, 'J2SIMFM' || upper(substr(md5(random()::text), 1, 6)), 'j2 sim', 'field_manager', now() + interval '1 day', 5,
       (select user_id from j2_people where slot = 'owner') from j2_ctx;

select public.join_organization_with_invite_code(p.user_id, ic.code)
from j2_people p, public.invite_codes ic join j2_ctx c on c.org = ic.organization_id
where p.slot = 'invitee' and ic.name = 'j2 sim';

insert into j2_sim
select 'invite_new_field_manager', 'field_manager:manager', m.role::text || ':' || m.tier::text
from public.memberships m join j2_ctx c on c.org = m.organization_id join j2_people p on p.user_id = m.user_id and p.slot = 'invitee';

-- 초대 수락 — 'invited' 줄(역할 part_time_staff 로 만들어 둠)을 코드(field_manager)로 활성화 → 역할 · 단계 모두 코드 규칙
insert into public.memberships (organization_id, user_id, role, status)
select c.org, p.user_id, 'part_time_staff', 'invited' from j2_ctx c, j2_people p where p.slot = 'invited_row';

insert into j2_sim
select 'invited_row_created', 'part_time_staff:staff', m.role::text || ':' || m.tier::text
from public.memberships m join j2_ctx c on c.org = m.organization_id join j2_people p on p.user_id = m.user_id and p.slot = 'invited_row';

select public.join_organization_with_invite_code(p.user_id, ic.code)
from j2_people p, public.invite_codes ic join j2_ctx c on c.org = ic.organization_id
where p.slot = 'invited_row' and ic.name = 'j2 sim';

insert into j2_sim
select 'invite_activates_invited_row', 'field_manager:manager:active', m.role::text || ':' || m.tier::text || ':' || m.status::text
from public.memberships m join j2_ctx c on c.org = m.organization_id join j2_people p on p.user_id = m.user_id and p.slot = 'invited_row';

-- 3) 역할 바꾸기(apply_membership_change) — 함수 결과는 따로 담고 다음 문장에서 읽는다(같은 문장 안 하위 조회는 바뀌기 전 값을 본다).
create temp table j2_rpc (step text, result text) on commit drop;

-- field_manager → staff: tier manager → staff
insert into j2_rpc
select 'role_down', public.apply_membership_change(m.id, o.user_id, 'field_manager', 'staff', null) ->> 'result'
from public.memberships m
join j2_ctx c on c.org = m.organization_id
join j2_people p on p.user_id = m.user_id and p.slot = 'invitee'
cross join (select user_id from j2_people where slot = 'owner') o;
insert into j2_sim
select 'apply_change_role', 'ok|staff:staff', r.result || '|' || m.role::text || ':' || m.tier::text
from j2_rpc r, public.memberships m join j2_ctx c on c.org = m.organization_id join j2_people p on p.user_id = m.user_id and p.slot = 'invitee'
where r.step = 'role_down';

-- staff → office_admin: tier staff → admin
insert into j2_rpc
select 'role_up', public.apply_membership_change(m.id, o.user_id, 'staff', 'office_admin', null) ->> 'result'
from public.memberships m
join j2_ctx c on c.org = m.organization_id
join j2_people p on p.user_id = m.user_id and p.slot = 'invitee'
cross join (select user_id from j2_people where slot = 'owner') o;
insert into j2_sim
select 'apply_change_role_up', 'ok|office_admin:admin', r.result || '|' || m.role::text || ':' || m.tier::text
from j2_rpc r, public.memberships m join j2_ctx c on c.org = m.organization_id join j2_people p on p.user_id = m.user_id and p.slot = 'invitee'
where r.step = 'role_up';

-- 상태만 바꾸기(정지 → 활성): tier 그대로
insert into j2_rpc
select 'suspend', public.apply_membership_change(m.id, o.user_id, 'office_admin', null, 'suspended') ->> 'result'
from public.memberships m
join j2_ctx c on c.org = m.organization_id
join j2_people p on p.user_id = m.user_id and p.slot = 'invitee'
cross join (select user_id from j2_people where slot = 'owner') o;
insert into j2_sim
select 'apply_change_suspend', 'ok|office_admin:admin:suspended', r.result || '|' || m.role::text || ':' || m.tier::text || ':' || m.status::text
from j2_rpc r, public.memberships m join j2_ctx c on c.org = m.organization_id join j2_people p on p.user_id = m.user_id and p.slot = 'invitee'
where r.step = 'suspend';

insert into j2_rpc
select 'reactivate', public.apply_membership_change(m.id, o.user_id, 'office_admin', null, 'active') ->> 'result'
from public.memberships m
join j2_ctx c on c.org = m.organization_id
join j2_people p on p.user_id = m.user_id and p.slot = 'invitee'
cross join (select user_id from j2_people where slot = 'owner') o;
insert into j2_sim
select 'apply_change_reactivate', 'ok|office_admin:admin:active', r.result || '|' || m.role::text || ':' || m.tier::text || ':' || m.status::text
from j2_rpc r, public.memberships m join j2_ctx c on c.org = m.organization_id join j2_people p on p.user_id = m.user_id and p.slot = 'invitee'
where r.step = 'reactivate';

-- 4) 역할 그대로 + tier 직접 지정 → 지킴(Haru 예외 같은 경우)
update public.memberships m set tier = 'admin'
from j2_ctx c, j2_people p
where m.organization_id = c.org and m.user_id = p.user_id and p.slot = 'invited_row';
update public.memberships m set role = 'cs_staff'
from j2_ctx c, j2_people p
where m.organization_id = c.org and m.user_id = p.user_id and p.slot = 'invited_row';
-- 위: field_manager → cs_staff(역할 바뀜) — 아래 비교를 위해 다시 직접 지정
update public.memberships m set tier = 'admin'
from j2_ctx c, j2_people p
where m.organization_id = c.org and m.user_id = p.user_id and p.slot = 'invited_row';

insert into j2_sim
select 'same_role_explicit_tier_kept', 'cs_staff:admin', m.role::text || ':' || m.tier::text
from public.memberships m join j2_ctx c on c.org = m.organization_id join j2_people p on p.user_id = m.user_id and p.slot = 'invited_row';

-- 역할과 무관한 칸만 수정 → 지킴
update public.memberships m set team_id = null, status = 'active'
from j2_ctx c, j2_people p
where m.organization_id = c.org and m.user_id = p.user_id and p.slot = 'invited_row';
insert into j2_sim
select 'other_column_update_kept', 'cs_staff:admin', m.role::text || ':' || m.tier::text
from public.memberships m join j2_ctx c on c.org = m.organization_id join j2_people p on p.user_id = m.user_id and p.slot = 'invited_row';

-- has_tier_capability 가 지킨 tier(admin)를 따름
insert into j2_sim
select 'tier_cap_override_admin', 'true|true',
       public.has_tier_capability(c.org, p.user_id, 'payroll.view')::text || '|' || public.has_tier_capability(c.org, p.user_id, 'permission.manage')::text
from j2_ctx c, j2_people p where p.slot = 'invited_row';

-- 역할이 바뀌어도(문장이 tier 를 안 건드림) 단계는 그대로 — J6b(2026-12-14) 기대값 고침: 예전 기대 part_time_staff:staff(J2 규칙 —
-- 역할 바뀌면 규칙으로 되돌아감)는 J3 에서 낡았다. 근거: 17f-0J-roles.md:213 「트리거 memberships_fill_tier 는 tier 가 null 일 때만 규칙
-- (R-J9 해소 — 역할 바꿔도 단계 안 바뀜)」 · :550 R-J9 「J3 에서 해소 — 트리거가 tier 가 null 일 때만 규칙을 넣는다」. 함수 동작은 바꾸지 않음.
update public.memberships m set role = 'part_time_staff'
from j2_ctx c, j2_people p
where m.organization_id = c.org and m.user_id = p.user_id and p.slot = 'invited_row';
insert into j2_sim
select 'role_change_keeps_tier', 'part_time_staff:admin' /* J3 뒤: 지정한 admin 단계 유지(17f:213 · :550) */, m.role::text || ':' || m.tier::text
from public.memberships m join j2_ctx c on c.org = m.organization_id join j2_people p on p.user_id = m.user_id and p.slot = 'invited_row';

-- 역할을 바꾸면서 같은 문장이 tier 도 정하면 → 그 값
update public.memberships m set role = 'staff', tier = 'manager'
from j2_ctx c, j2_people p
where m.organization_id = c.org and m.user_id = p.user_id and p.slot = 'invited_row';
insert into j2_sim
select 'role_and_tier_same_statement', 'staff:manager', m.role::text || ':' || m.tier::text
from public.memberships m join j2_ctx c on c.org = m.organization_id join j2_people p on p.user_id = m.user_id and p.slot = 'invited_row';

-- 5) tier 를 직접 넣어 만들기 → 지킴 · null 로 바꾸기 → 규칙으로 다시
insert into public.memberships (organization_id, user_id, role, tier, status, joined_at)
select c.org, p.user_id, 'staff', 'manager', 'active', now() from j2_ctx c, j2_people p where p.slot = 'explicit';
insert into j2_sim
select 'insert_explicit_tier_kept', 'staff:manager', m.role::text || ':' || m.tier::text
from public.memberships m join j2_ctx c on c.org = m.organization_id join j2_people p on p.user_id = m.user_id and p.slot = 'explicit';

update public.memberships m set tier = null
from j2_ctx c, j2_people p
where m.organization_id = c.org and m.user_id = p.user_id and p.slot = 'explicit';
insert into j2_sim
select 'update_to_null_refilled', 'staff:staff', m.role::text || ':' || m.tier::text
from public.memberships m join j2_ctx c on c.org = m.organization_id join j2_people p on p.user_id = m.user_id and p.slot = 'explicit';

-- 6) has_tier_capability — 단계 대표 키(순서: cleaning.assign | cleaning.work | payroll.view)
insert into j2_sim
select 'tier_cap_' || p.slot, e.expected, e.actual
from j2_ctx c
join j2_people p on true
cross join lateral (
  select string_agg(public.has_tier_capability(c.org, p.user_id, k)::text, '|' order by k) as actual,
         case p.slot
           when 'owner' then 'true|true|true'          -- admin
           when 'invitee' then 'true|true|true'        -- office_admin → admin
           when 'explicit' then 'false|true|false'     -- staff
           when 'invited_row' then 'true|true|false'   -- staff 역할 + manager 단계
         end as expected
  from unnest(array['cleaning.assign', 'cleaning.work', 'payroll.view']) as k
) e
where p.slot in ('owner', 'invitee', 'explicit', 'invited_row');

-- 7) 지금 판정(has_capability)은 단계를 따른다 — 역할 staff + 단계 manager 인 사람은 매니저 키(cleaning.assign)도 참.
-- J6b(2026-12-14) 기대값 고침: 예전 기대 true|false(J2 때 has_capability 는 역할 기본값 — 「J2 는 판정을 바꾸지 않는다」)는 J3 에서 낡았다.
-- 근거: 17f-0J-roles.md:214 「has_capability 본문 = has_tier_capability 하나(실행 권한 그대로)」 · :208 운영 확인 「has_capability 가
-- has_tier_capability 로 넘김 … 불일치 0」. 칸 이름은 그대로 둔다(예전 기록과 맞추려고). 함수 동작은 바꾸지 않음.
insert into j2_sim
select 'has_capability_follows_tier', 'true|true', -- J3 뒤: 단계(manager) 판정(17f:214 · :208)
       public.has_capability(c.org, p.user_id, 'cleaning.work')::text || '|' || public.has_capability(c.org, p.user_id, 'cleaning.assign')::text
from j2_ctx c, j2_people p where p.slot = 'invited_row';

-- 8) 이 회사 활성 멤버 중 tier null = 0
insert into j2_sim
select 'new_org_null_tier_active', '0', count(*)::text
from public.memberships m join j2_ctx c on c.org = m.organization_id
where m.status = 'active' and m.tier is null;

select case_name, expected, actual, case when expected is not distinct from actual then 'pass' else 'FAIL' end as result
from j2_sim
order by case_name;

select count(*) as cases,
       count(*) filter (where expected is not distinct from actual) as pass,
       count(*) filter (where expected is distinct from actual) as fail
from j2_sim;

rollback;
