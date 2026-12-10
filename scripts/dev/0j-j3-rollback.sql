-- 0-J J3 되돌리기 — **사고 때만**, 사용자 확인 뒤 SQL 편집기에서 한 번에(한 거래). 문서 07 「0-J J3」 · 17f §5 J3.
-- 202612140101_j3_tier_capability_switch.sql 을 J2 상태로 되돌린다. 아래 함수 본문은 옛 마이그레이션에서 그대로 옮겼다
-- (has_capability = 202612090101_g2_capability_helpers.sql · memberships_fill_tier · apply_membership_change = 202612130101_j2_tier_backfill.sql ·
--  checkin.member_can_receive = 202611060001_checkin_staff_calls.sql).
-- 순서: 앱을 먼저 Vercel 이전 배포로 되돌린다(새 앱은 단계로, 옛 DB 는 역할로 판정) → 이 스크립트.
-- 되돌리지 않는 것: 백업 표 membership_permission_overrides_j3_archive(판정에 안 듦 · 지우지 않는다) · Haru 현장 관리자 tier=admin
--   (J2 판정은 tier 를 안 쓴다 — 그대로 둬도 된다).
-- 로컬 시험: 끝의 commit 을 rollback 으로 바꿔 돌린다(2026-12-10 로컬에서 begin … rollback 으로 확인).

begin;
set local lock_timeout = '5s';

-- 1) has_capability ← 202612090101 (역할 기본값 + 개인 부여 · 막기). create or replace 라 실행 권한 그대로.
create or replace function public.has_capability(
  target_organization_id uuid,
  target_user_id uuid,
  target_capability text
)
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
        where pa.user_id = target_user_id and pa.is_active = true
      ) as is_platform,
      (
        select m.role from public.memberships m
        where m.organization_id = target_organization_id
          and m.user_id = target_user_id
          and m.status = 'active'
        limit 1
      ) as role
  ),
  effects as (
    select
      bool_or(o.effect = 'grant') as granted,
      bool_or(o.effect = 'deny') as denied
    from public.membership_permission_overrides o
    where o.organization_id = target_organization_id
      and o.user_id = target_user_id
      and o.permission_key = target_capability
      and o.revoked_at is null
      and (o.expires_at is null or o.expires_at > now())
  )
  select
    -- 로그인 사용자는 자기 자신만 물을 수 있다(서비스 롤 · SQL 직접 실행은 auth.uid() 가 null).
    (auth.uid() is null or target_user_id = auth.uid())
    and (
      -- G-D1: 활성 운영자 + 이 회사 활성 멤버 = 모든 키.
      (coalesce((select is_platform from me), false) and (select role from me) is not null)
      or (
        not (
          coalesce((select denied from effects), false)
          and coalesce((select role from me), 'staff'::public.organization_role)
              not in ('owner', 'senior_managing_director')
        )
        and (
          -- 개인 부여는 이 회사 활성 멤버일 때만.
          (coalesce((select granted from effects), false) and (select role from me) is not null)
          or exists (
            select 1 from public.capability_roles cr
            where cr.capability = target_capability
              and (
                cr.role = (select role from me)
                or ((select role from me) = 'senior_managing_director' and cr.role = 'owner')
              )
          )
        )
      )
    );
$function$;

-- 2) tier 비어도 됨(J2 상태)
alter table public.memberships alter column tier drop not null;

-- 3) memberships_fill_tier ← 202612130101 (역할이 바뀌면 tier 도 따라감). 트리거는 같은 함수 이름이라 그대로.
create or replace function public.memberships_fill_tier()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  if tg_op = 'INSERT' then
    if new.tier is null then
      new.tier := public.default_tier_for_role(new.role);
    end if;
  elsif new.role is distinct from old.role and new.tier is not distinct from old.tier then
    -- role changed and the statement did not set tier itself: tier follows the new role
    -- known limit: a statement that sets role and tier together, with tier equal to the old value, looks like
    -- "tier unchanged" here, so the mapping wins (J3 must handle this if it saves role + tier together)
    new.tier := public.default_tier_for_role(new.role);
  elsif new.tier is null then
    new.tier := public.default_tier_for_role(new.role);
  end if;
  return new;
end;
$function$;

-- 4) apply_membership_change: 6인자(J3) 를 **먼저 지운다** — 남아 있으면 5인자 판을 만들 때 이름 호출이 「is not unique」 로 깨진다.
drop function if exists public.apply_membership_change(
  uuid, uuid, public.organization_role, public.organization_role, public.membership_status, public.org_tier
);
create or replace function public.apply_membership_change(
  p_membership_id uuid,
  p_actor_user_id uuid,
  p_expected_role public.organization_role,
  p_role public.organization_role default null,
  p_status public.membership_status default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_m public.memberships%rowtype;
  v_role_changed boolean;
  v_revoke boolean;
  v_keys jsonb := '[]'::jsonb;
begin
  select * into v_m from public.memberships m where m.id = p_membership_id for update;
  if not found then
    return jsonb_build_object('result', 'not_found');
  end if;
  if p_expected_role is not null and v_m.role <> p_expected_role then
    return jsonb_build_object('result', 'stale');
  end if;

  v_role_changed := p_role is not null and p_role <> v_m.role;
  -- role change or a non-active status revokes this organization's per-person grants and blocks
  v_revoke := v_role_changed or (p_status is not null and p_status <> 'active');

  begin
    update public.memberships m
       set role = coalesce(p_role, m.role),
           tier = case when v_role_changed then public.default_tier_for_role(p_role) else m.tier end,
           status = coalesce(p_status, m.status),
           attendance_payroll_admin = case when v_role_changed then false else m.attendance_payroll_admin end,
           leave_approver_role = case when v_role_changed then null else m.leave_approver_role end
     where m.id = p_membership_id;

    if v_revoke then
      with r as (
        update public.membership_permission_overrides o
           set revoked_at = now(), revoked_by_user_id = p_actor_user_id
         where o.organization_id = v_m.organization_id
           and o.user_id = v_m.user_id
           and o.revoked_at is null
        returning o.permission_key
      )
      select coalesce(jsonb_agg(r.permission_key), '[]'::jsonb) into v_keys from r;
    end if;
  exception when raise_exception then
    if sqlerrm = 'last_owner' then
      return jsonb_build_object('result', 'last_owner');
    end if;
    raise;
  end;

  return jsonb_build_object('result', 'ok', 'revoked', v_keys);
end;
$function$;

revoke all on function public.apply_membership_change(uuid, uuid, public.organization_role, public.organization_role, public.membership_status)
  from public, anon, authenticated;
grant execute on function public.apply_membership_change(uuid, uuid, public.organization_role, public.organization_role, public.membership_status)
  to service_role;

-- 5) J3 가 지운 숙소 · 방 개인 부여 정책을 되살린다(J2 판정 = 개인 부여가 살아 있음).
drop policy if exists "override can manage properties" on public.properties;
create policy "override can manage properties" on public.properties
  for all to authenticated
  using (public.has_permission_override(organization_id, (select auth.uid()), 'property_room_manage'))
  with check (public.has_permission_override(organization_id, (select auth.uid()), 'property_room_manage'));
drop policy if exists "override can manage rooms" on public.rooms;
create policy "override can manage rooms" on public.rooms
  for all to authenticated
  using (public.has_permission_override(organization_id, (select auth.uid()), 'property_room_manage'))
  with check (public.has_permission_override(organization_id, (select auth.uid()), 'property_room_manage'));

-- 5b) 셀프 체크인 받는 사람 규칙 ← 202611060001_checkin_staff_calls.sql (역할 기본값 + 개인 부여 · 막기). 권한 그대로.
create or replace function checkin.member_can_receive(p_organization_id uuid, p_user_id uuid, p_capability text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships m
    where m.organization_id = p_organization_id
      and m.user_id = p_user_id
      and m.status = 'active'
      and not exists (
        select 1 from auth.users u
        where u.id = m.user_id and u.banned_until > now()
      )
      and not (
        m.role not in ('owner', 'senior_managing_director')
        and exists (
          select 1 from public.membership_permission_overrides o
          where o.organization_id = p_organization_id
            and o.user_id = m.user_id
            and o.permission_key = p_capability
            and o.effect = 'deny'
            and o.revoked_at is null
            and (o.expires_at is null or o.expires_at > now())
        )
      )
      and (
        exists (
          select 1 from public.membership_permission_overrides o
          where o.organization_id = p_organization_id
            and o.user_id = m.user_id
            and o.permission_key = p_capability
            and o.effect = 'grant'
            and o.revoked_at is null
            and (o.expires_at is null or o.expires_at > now())
        )
        or exists (
          select 1 from public.capability_roles cr
          where cr.capability = p_capability
            and (cr.role = m.role or (m.role = 'senior_managing_director' and cr.role = 'owner'))
        )
      )
  );
$$;

-- 6) 확인
do $do$
begin
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'apply_membership_change' and p.pronargs <> 5
  ) then
    raise exception 'j3 rollback: apply_membership_change still has a non-5-arg version';
  end if;
  if not has_function_privilege('service_role', 'public.apply_membership_change(uuid, uuid, public.organization_role, public.organization_role, public.membership_status)', 'execute')
     or has_function_privilege('authenticated', 'public.apply_membership_change(uuid, uuid, public.organization_role, public.organization_role, public.membership_status)', 'execute') then
    raise exception 'j3 rollback: apply_membership_change grants wrong';
  end if;
end;
$do$;

commit;
