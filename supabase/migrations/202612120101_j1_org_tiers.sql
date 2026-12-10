-- 0-J J1 — 단계(어드민 · 매니저 · 스태프) DB 확장 (2026-12-10). **덧붙이기만 — 지금 동작은 바뀌지 않는다.**
-- 근거: docs/engineering/17-appendix/17f-0J-roles.md §3-0(J-D10) · §3-1(단계 권한 표) · §3-2 · §5 J1 ·
--       docs/planning/01-decision-log.md 2026-12-10 「0-J J-D10」.
--
-- 만드는 것
--   1) enum org_tier(admin, manager, staff) — 제품 공통 고정 3단계. 묶음(role_templates) · 개인 부여는 만들지 않는다(J-D10).
--   2) memberships.tier — 비어 있어도 되는 칸, **채우지 않는다**(Haru 채우기는 J2, 사용자 확인 뒤).
--   3) capability_tiers(capability, tier) — 전역 표(회사 칸 없음 — 같은 단계면 어느 회사든 권한이 같다).
--      시드 = src/config/capabilities.ts 의 TIER_CAPABILITIES(어드민 = 모든 키 56 · 매니저 31 · 스태프 1).
--      매니저 31 = 17f §3-1 「매니저도」 칸 29 + bug.review(표로 옮기다 빠짐, pms-plan 2026-12-10) + work_conditions.manage(새 키).
--      suggestion.manage_any · permission.manage 는 어드민만(permission.manage 는 J6 에서 키째 삭제).
--   4) 새 키 work_conditions.manage 를 capability_policies · capability_roles 에 등록(옛 레지스트리와 같은 모양 —
--      역할 기본값은 §4 옮김 규칙의 어드민 · 매니저 역할. 아직 쓰는 곳이 없어 판정 결과가 바뀌는 기능은 없다).
--   5) has_tier_capability(p_org, p_user, p_key) — **단계만** 보는 판정(개인 부여 · 막기 무시). 운영자 규칙은 지금
--      has_capability 와 같다(G-D1: 활성 운영자 + 그 회사 활성 멤버 = 모든 키). 아무 정책도 아직 이 함수를 부르지 않는다(J3 · J4).
-- 건드리지 않는 것: has_capability · capability_roles 의 기존 줄 · 모든 RLS 정책 · membership_permission_overrides.
--
-- 되돌리기(새 마이그레이션 또는 SQL 편집기, 이 순서):
--   drop function if exists public.has_tier_capability(uuid, uuid, text);
--   drop table if exists public.capability_tiers;
--   alter table public.memberships drop column if exists tier;
--   drop type if exists public.org_tier;
--   delete from public.capability_roles where capability = 'work_conditions.manage';
--   delete from public.capability_policies where capability = 'work_conditions.manage';
--   delete from public.membership_permission_overrides where permission_key = 'work_conditions.manage';

begin;
set local lock_timeout = '5s';

-- 1) 단계 enum ---------------------------------------------------------------------------------------
do $do$
begin
  if not exists (
    select 1 from pg_type t
    where t.typname = 'org_tier' and t.typnamespace = 'public'::regnamespace
  ) then
    create type public.org_tier as enum ('admin', 'manager', 'staff');
  end if;
end;
$do$;

-- 0-J 제품 공통 3단계(J-D10): admin 어드민 · manager 매니저 · staff 스태프. 같은 단계면 어느 회사든 권한이 같다(capability_tiers).
comment on type public.org_tier is
  '0-J product-wide tiers (J-D10): admin, manager, staff. Same tier = same capabilities in every organization (capability_tiers).';

-- 2) memberships.tier — 비어 있음 허용 · 채우지 않음(J2) ------------------------------------------------
alter table public.memberships add column if not exists tier public.org_tier;

-- 0-J 단계. J1 은 칸만 — null 이면 has_tier_capability 는 모든 키 거짓(운영자 규칙 제외). 채우기는 J2, 판정 전환은 J3 · J4.
comment on column public.memberships.tier is
  '0-J tier. J1 adds the column only; null means has_tier_capability returns false for every key (operator rule aside). Filled in J2, enforced from J3/J4.';

-- 3) capability_tiers — 전역 단계 권한 표 ---------------------------------------------------------------
create table if not exists public.capability_tiers (
  capability text not null,
  tier public.org_tier not null,
  primary key (capability, tier)
);

-- 0-J 단계 → 권한 키(J-D10). 전역(회사 칸 없음). 원본 src/config/capabilities.ts TIER_CAPABILITIES — j1-capability-tiers.test.ts 가 이 파일 시드와 비교.
comment on table public.capability_tiers is
  '0-J tier to capability key map (J-D10). Global, no organization column. Source: src/config/capabilities.ts TIER_CAPABILITIES; j1-capability-tiers.test.ts compares it with this seed.';

alter table public.capability_tiers enable row level security;

-- 제품 공통 자료라 로그인한 사람은 누구나 읽는다(capability_roles 와 같은 성격). 쓰기는 마이그레이션(소유자)만.
revoke all on table public.capability_tiers from anon;
revoke insert, update, delete, truncate, references, trigger on table public.capability_tiers from authenticated;
grant select on table public.capability_tiers to authenticated;
grant all on table public.capability_tiers to service_role;

drop policy if exists "capability tiers: readable by signed-in users" on public.capability_tiers;
create policy "capability tiers: readable by signed-in users" on public.capability_tiers
  for select to authenticated
  using (true);

-- >>> j1 capability_tiers seed (원본 TIER_CAPABILITIES — 손으로 바꾸면 테스트가 잡는다)
delete from public.capability_tiers;
insert into public.capability_tiers (capability, tier) values
  ('permission.manage', 'admin'::public.org_tier),
  ('job_application.read', 'admin'::public.org_tier),
  ('job_application.triage', 'admin'::public.org_tier),
  ('job_application.delete', 'admin'::public.org_tier),
  ('user.manage', 'admin'::public.org_tier),
  ('order_processor', 'admin'::public.org_tier),
  ('maintenance_status_change', 'admin'::public.org_tier),
  ('property_room_manage', 'admin'::public.org_tier),
  ('can_generate_report', 'admin'::public.org_tier),
  ('ops_admin.access', 'admin'::public.org_tier),
  ('ops_calendar.write', 'admin'::public.org_tier),
  ('room_links.access', 'admin'::public.org_tier),
  ('automation.manage', 'admin'::public.org_tier),
  ('board.moderate', 'admin'::public.org_tier),
  ('announcement.create', 'admin'::public.org_tier),
  ('announcement.manage', 'admin'::public.org_tier),
  ('cleaning.work', 'admin'::public.org_tier),
  ('cleaning.read_all', 'admin'::public.org_tier),
  ('cleaning.assign', 'admin'::public.org_tier),
  ('cleaning.assign_swap', 'admin'::public.org_tier),
  ('cleaning.force_complete', 'admin'::public.org_tier),
  ('linen.manage', 'admin'::public.org_tier),
  ('property_info.edit', 'admin'::public.org_tier),
  ('complaint.write', 'admin'::public.org_tier),
  ('complaint.manage', 'admin'::public.org_tier),
  ('complaint.comment', 'admin'::public.org_tier),
  ('guest_messages.view', 'admin'::public.org_tier),
  ('guest_messages.reply', 'admin'::public.org_tier),
  ('guest_messages.manage', 'admin'::public.org_tier),
  ('request.delete_any', 'admin'::public.org_tier),
  ('bug.review', 'admin'::public.org_tier),
  ('board.manage', 'admin'::public.org_tier),
  ('admin_web.access', 'admin'::public.org_tier),
  ('attendance.manage', 'admin'::public.org_tier),
  ('payroll.view', 'admin'::public.org_tier),
  ('payroll.manage', 'admin'::public.org_tier),
  ('payroll.approve', 'admin'::public.org_tier),
  ('wages.manage', 'admin'::public.org_tier),
  ('transport.manage', 'admin'::public.org_tier),
  ('leave.approve', 'admin'::public.org_tier),
  ('attendance.settings', 'admin'::public.org_tier),
  ('lost_found.handle', 'admin'::public.org_tier),
  ('staff_documents.view', 'admin'::public.org_tier),
  ('checkin.view', 'admin'::public.org_tier),
  ('checkin.documents', 'admin'::public.org_tier),
  ('checkin.manage', 'admin'::public.org_tier),
  ('checkin.call', 'admin'::public.org_tier),
  ('integrations.read', 'admin'::public.org_tier),
  ('integrations.manage', 'admin'::public.org_tier),
  ('activity_log.view', 'admin'::public.org_tier),
  ('board.edit_any', 'admin'::public.org_tier),
  ('complaint.edit_any', 'admin'::public.org_tier),
  ('task.manage_any', 'admin'::public.org_tier),
  ('suggestion.manage_any', 'admin'::public.org_tier),
  ('attendance.correction_takeover', 'admin'::public.org_tier),
  ('work_conditions.manage', 'admin'::public.org_tier),
  ('admin_web.access', 'manager'::public.org_tier),
  ('can_generate_report', 'manager'::public.org_tier),
  ('bug.review', 'manager'::public.org_tier),
  ('cleaning.work', 'manager'::public.org_tier),
  ('cleaning.read_all', 'manager'::public.org_tier),
  ('cleaning.assign', 'manager'::public.org_tier),
  ('cleaning.assign_swap', 'manager'::public.org_tier),
  ('cleaning.force_complete', 'manager'::public.org_tier),
  ('linen.manage', 'manager'::public.org_tier),
  ('ops_calendar.write', 'manager'::public.org_tier),
  ('room_links.access', 'manager'::public.org_tier),
  ('property_info.edit', 'manager'::public.org_tier),
  ('maintenance_status_change', 'manager'::public.org_tier),
  ('lost_found.handle', 'manager'::public.org_tier),
  ('order_processor', 'manager'::public.org_tier),
  ('request.delete_any', 'manager'::public.org_tier),
  ('announcement.create', 'manager'::public.org_tier),
  ('announcement.manage', 'manager'::public.org_tier),
  ('board.manage', 'manager'::public.org_tier),
  ('board.moderate', 'manager'::public.org_tier),
  ('complaint.write', 'manager'::public.org_tier),
  ('complaint.comment', 'manager'::public.org_tier),
  ('complaint.manage', 'manager'::public.org_tier),
  ('guest_messages.view', 'manager'::public.org_tier),
  ('guest_messages.reply', 'manager'::public.org_tier),
  ('checkin.view', 'manager'::public.org_tier),
  ('checkin.call', 'manager'::public.org_tier),
  ('user.manage', 'manager'::public.org_tier),
  ('job_application.read', 'manager'::public.org_tier),
  ('job_application.triage', 'manager'::public.org_tier),
  ('work_conditions.manage', 'manager'::public.org_tier),
  ('cleaning.work', 'staff'::public.org_tier);
-- <<< j1 capability_tiers seed

-- 4) 새 키 work_conditions.manage — 옛 레지스트리 표에도 등록(capability-registry.test.ts 「뒤 마이그레이션 시드 키」) --------
-- >>> j1 capability registry rows
insert into public.capability_policies (capability, individual_grant, individual_deny, platform_bypass) values
  ('work_conditions.manage', false, false, true)
on conflict (capability) do update
  set individual_grant = excluded.individual_grant,
      individual_deny = excluded.individual_deny,
      platform_bypass = excluded.platform_bypass;

insert into public.capability_roles (capability, role) values
  ('work_conditions.manage', 'owner'::public.organization_role),
  ('work_conditions.manage', 'senior_managing_director'::public.organization_role),
  ('work_conditions.manage', 'office_admin'::public.organization_role),
  ('work_conditions.manage', 'cs_staff'::public.organization_role),
  ('work_conditions.manage', 'field_manager'::public.organization_role)
on conflict (capability, role) do nothing;
-- <<< j1 capability registry rows

-- 5) has_tier_capability — 단계만 보는 판정 -----------------------------------------------------------
create or replace function public.has_tier_capability(p_org uuid, p_user uuid, p_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  with me as (
    select
      exists (
        select 1 from public.platform_admins pa
        where pa.user_id = p_user and pa.is_active = true
      ) as is_platform,
      exists (
        select 1 from public.memberships m
        where m.organization_id = p_org
          and m.user_id = p_user
          and m.status = 'active'
      ) as is_member,
      (
        select m.tier from public.memberships m
        where m.organization_id = p_org
          and m.user_id = p_user
          and m.status = 'active'
        limit 1
      ) as tier
  )
  select
    -- 로그인 사용자는 자기 자신만 물을 수 있다(has_capability 와 같음 — 서비스 롤 · SQL 직접 실행은 auth.uid() 가 null).
    (auth.uid() is null or p_user = auth.uid())
    and (
      -- G-D1(has_capability 와 같음): 활성 운영자 + 이 회사 활성 멤버 = 모든 키(단계가 비어 있어도).
      ((select is_platform from me) and (select is_member from me))
      or exists (
        select 1 from public.capability_tiers ct
        where ct.capability = p_key
          and ct.tier = (select tier from me)
      )
    );
$function$;

-- 0-J J1: 활성 멤버십의 단계(memberships.tier) → capability_tiers 만 본다. 개인 부여 · 막기 무시(J-D10). 운영자 + 활성 멤버 = 모든 키(G-D1).
-- 단계 null · 비활성 · 다른 회사 = 거짓. 아직 아무 정책도 부르지 않는다(J3 · J4).
comment on function public.has_tier_capability(uuid, uuid, text) is
  '0-J J1: reads only the active membership tier (memberships.tier) and capability_tiers. Per-person grants and blocks are ignored (J-D10). Active operator + active member = every key (G-D1). Null tier, inactive membership or other organization = false. No policy calls it yet (J3/J4).';

revoke all on function public.has_tier_capability(uuid, uuid, text) from public, anon;
grant execute on function public.has_tier_capability(uuid, uuid, text) to authenticated, service_role;

commit;
