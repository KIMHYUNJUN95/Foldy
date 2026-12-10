-- 0-J J2 — 단계(tier) 채우기 + 비지 않게 (2026-12-10). **지금 권한 판정은 바뀌지 않는다.**
-- 근거: docs/engineering/17-appendix/17f-0J-roles.md §4(옮김 규칙) · §5 J2 · §7 · docs/planning/01-decision-log.md 2026-12-10 「0-J J2 순서」.
--
-- 하는 것
--   1) default_tier_for_role(role) — 17f §4 옮김 규칙(immutable · search_path 비움):
--        owner · senior_managing_director · office_admin → admin / cs_staff · field_manager → manager / staff · part_time_staff → staff.
--      organization_role 값이 하나라도 빠지면 마이그레이션이 멈춘다(아래 확인 블록).
--   2) 모든 멤버십(활성 · 비활성 모두)의 비어 있는 tier 를 역할 규칙으로 채운다. **이미 값이 있으면 덮지 않는다.**
--      채우는 동안 updated_at · left_at 트리거는 잠시 끈다(tier 만 바뀌고 다른 칸은 그대로 — 탈퇴한 줄의 left_at 이 새로 찍히지 않게).
--   3) 트리거 memberships_fill_tier(BEFORE INSERT OR UPDATE) — 앞으로도 tier 가 비지 않게:
--        INSERT: tier 가 비어 있으면 역할 규칙.
--        UPDATE: 역할이 바뀌었고 같은 문장이 tier 를 바꾸지 않았으면 → 새 역할 규칙(역할 바꾸면 단계도 따라감).
--                역할이 그대로면 tier 그대로(사용자가 정한 예외 — 예: Haru 「어드민처럼 쓰던 스태프」 — 를 지킨다).
--                tier 를 null 로 바꾸려 하면 역할 규칙으로 다시 채운다.
--   4) 실제로 멤버십을 쓰는 두 DB 함수가 tier 를 직접 쓴다(트리거는 안전망):
--        join_organization_with_invite_code(초대 수락) · apply_membership_change(역할 · 상태 바꾸기).
--      두 함수 본문은 202611110003 · 살아 있는 정의(\sf) 그대로 두고 tier 한 줄씩만 더했다(권한 · search_path · 반환 모양 그대로).
--   5) memberships 에 anon · authenticated 쓰기 권한이 없음을 다시 못 박는다(insert · update · delete · truncate · references · trigger 회수).
--      J3 부터 tier 가 권한이라, 로그인 사용자가 자기 tier 를 쓸 수 있으면 권한 올리기가 된다. 읽기(select)는 그대로.
-- 하지 않는 것(J3 · J6): tier not null · 개인 부여 · 막기(membership_permission_overrides) 지우기 · has_capability · 정책 · capability_roles.
--   개인 부여 · 막기를 지금 지우면 J3 전환 전까지 앱 · RLS(has_capability = 역할 기본 ∪ 부여 − 막기)가 사람들의 권한을 잃는다.
--
-- 다시 돌려도 같은 결과(함수 · 트리거 create or replace / drop if exists, 채우기는 null 만).
-- 되돌리기(새 마이그레이션 또는 SQL 편집기, 이 순서 — 채운 tier 값은 남겨도 지금 판정에 영향 없음):
--   drop trigger if exists memberships_fill_tier on public.memberships;
--   drop function if exists public.memberships_fill_tier();
--   두 함수는 202611110003 · 살아 있는 정의로 다시 만든다(tier 줄 빼기) — 그 뒤
--   drop function if exists public.default_tier_for_role(public.organization_role);

begin;
set local lock_timeout = '5s';

-- 1) 역할 → 단계 규칙 ------------------------------------------------------------------------------------
create or replace function public.default_tier_for_role(p_role public.organization_role)
returns public.org_tier
language sql
immutable
set search_path = ''
as $function$
  select case p_role
    when 'owner'::public.organization_role then 'admin'::public.org_tier
    when 'senior_managing_director'::public.organization_role then 'admin'::public.org_tier
    when 'office_admin'::public.organization_role then 'admin'::public.org_tier
    when 'cs_staff'::public.organization_role then 'manager'::public.org_tier
    when 'field_manager'::public.organization_role then 'manager'::public.org_tier
    when 'staff'::public.organization_role then 'staff'::public.org_tier
    when 'part_time_staff'::public.organization_role then 'staff'::public.org_tier
  end;
$function$;

-- 0-J J2: 17f §4 옮김 규칙. 새 회사 · 새 멤버의 기본 단계이자 트리거 안전망.
comment on function public.default_tier_for_role(public.organization_role) is
  '0-J J2: default tier for a role (17f section 4). owner, senior_managing_director, office_admin -> admin; cs_staff, field_manager -> manager; staff, part_time_staff -> staff. Used by memberships_fill_tier and membership writers.';

revoke all on function public.default_tier_for_role(public.organization_role) from public, anon;
grant execute on function public.default_tier_for_role(public.organization_role) to authenticated, service_role;

-- organization_role 값이 모두 규칙에 있는지 — 하나라도 빠지면 멈춘다(추측해서 채우지 않는다).
do $do$
declare
  v_missing text;
begin
  select string_agg(e.enumlabel, ',' order by e.enumsortorder) into v_missing
  from pg_enum e
  where e.enumtypid = 'public.organization_role'::regtype
    and public.default_tier_for_role(e.enumlabel::public.organization_role) is null;
  if v_missing is not null then
    raise exception 'j2: organization_role values without a tier mapping: %', v_missing;
  end if;
end;
$do$;

-- 2) 비어 있는 tier 채우기(활성 · 비활성 모두, 값 있으면 그대로) ---------------------------------------------
--    updated_at · left_at 트리거를 잠시 끈다 — tier 말고 아무 칸도 바뀌지 않게. 이름이 없으면 오류로 멈춘다.
alter table public.memberships disable trigger memberships_set_updated_at;
alter table public.memberships disable trigger memberships_track_left_at;

update public.memberships m
   set tier = public.default_tier_for_role(m.role)
 where m.tier is null;

alter table public.memberships enable trigger memberships_set_updated_at;
alter table public.memberships enable trigger memberships_track_left_at;

do $do$
begin
  if exists (select 1 from public.memberships m where m.tier is null) then
    raise exception 'j2: memberships with null tier remain after backfill';
  end if;
end;
$do$;

-- 3) 앞으로도 비지 않게 — 트리거 --------------------------------------------------------------------------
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

-- 0-J J2: tier 가 비지 않게 · 역할이 바뀌면 단계도 따라가게. 역할 그대로면 정해 둔 tier 를 지킨다.
comment on function public.memberships_fill_tier() is
  '0-J J2: keeps memberships.tier filled. INSERT: null tier -> default_tier_for_role(role). UPDATE: role changed and tier not set by the statement -> default for the new role; role unchanged -> tier kept (user-decided overrides survive); null tier -> default.';

revoke all on function public.memberships_fill_tier() from public, anon, authenticated;

drop trigger if exists memberships_fill_tier on public.memberships;
create trigger memberships_fill_tier
  before insert or update on public.memberships
  for each row execute function public.memberships_fill_tier();

-- 4a) 초대 수락 — tier 를 직접 쓴다(본문은 살아 있는 정의 그대로 + tier) ------------------------------------
create or replace function public.join_organization_with_invite_code(p_user_id uuid, p_code text)
returns table(organization_id uuid, role public.organization_role, status text)
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_invite     public.invite_codes%rowtype;
  v_membership public.memberships%rowtype;
  v_org_status public.organization_status;
  v_code       text := upper(trim(coalesce(p_code, '')));
begin
  if p_user_id is null then
    raise exception 'missing_user' using errcode = 'P0001';
  end if;

  if auth.uid() is not null and auth.uid() <> p_user_id then
    raise exception 'forbidden' using errcode = 'P0001';
  end if;

  if v_code = '' then
    raise exception 'missing_invite' using errcode = 'P0001';
  end if;

  select ic.*
    into v_invite
    from public.invite_codes ic
   where ic.code = v_code
   for update;

  if not found then
    raise exception 'invalid_invite' using errcode = 'P0001';
  end if;

  select o.status into v_org_status from public.organizations o where o.id = v_invite.organization_id;
  if v_org_status is distinct from 'active'::public.organization_status then
    raise exception 'invalid_invite' using errcode = 'P0001';
  end if;

  if not v_invite.is_active then
    raise exception 'invite_inactive' using errcode = 'P0001';
  end if;

  if v_invite.expires_at is not null and v_invite.expires_at < now() then
    raise exception 'invite_expired' using errcode = 'P0001';
  end if;

  select m.*
    into v_membership
    from public.memberships m
   where m.organization_id = v_invite.organization_id
     and m.user_id = p_user_id
   for update;

  if found then
    if v_membership.status = 'active' then
      return query
      select v_membership.organization_id, v_membership.role, v_membership.status::text;
      return;
    end if;

    if v_membership.status in ('suspended', 'removed') then
      raise exception 'membership_blocked' using errcode = 'P0001';
    end if;

    -- 'invited': same rules as a new join (the code's role and use count)
    if v_invite.used_count >= v_invite.max_uses then
      raise exception 'invite_maxed' using errcode = 'P0001';
    end if;

    update public.memberships m
       set status    = 'active',
           role      = v_invite.default_role,
           tier      = case
                         when m.role is distinct from v_invite.default_role or m.tier is null
                           then public.default_tier_for_role(v_invite.default_role)
                         else m.tier
                       end,
           joined_at = coalesce(m.joined_at, now())
     where m.id = v_membership.id
     returning m.* into v_membership;

    update public.invite_codes ic
       set used_count = ic.used_count + 1
     where ic.id = v_invite.id;

    return query
    select v_membership.organization_id, v_membership.role, v_membership.status::text;
    return;
  end if;

  if v_invite.used_count >= v_invite.max_uses then
    raise exception 'invite_maxed' using errcode = 'P0001';
  end if;

  insert into public.memberships (
    organization_id, user_id, role, tier, status, joined_at
  )
  values (
    v_invite.organization_id, p_user_id,
    v_invite.default_role, public.default_tier_for_role(v_invite.default_role), 'active', now()
  )
  returning * into v_membership;

  update public.invite_codes ic
     set used_count = ic.used_count + 1
   where ic.id = v_invite.id;

  return query
  select v_membership.organization_id, v_membership.role, v_membership.status::text;
end;
$function$;

-- 4b) 역할 · 상태 바꾸기 — 역할이 바뀌면 tier 도 새 역할 규칙(본문은 202611110003 그대로 + tier). 개인 부여 회수 규칙은 그대로.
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

-- 두 함수 실행 권한은 예전과 같게(service role 전용 — create or replace 는 권한을 바꾸지 않지만 다시 못 박는다).
revoke all on function public.join_organization_with_invite_code(uuid, text) from public, anon, authenticated;
grant execute on function public.join_organization_with_invite_code(uuid, text) to service_role;
revoke all on function public.apply_membership_change(uuid, uuid, public.organization_role, public.organization_role, public.membership_status)
  from public, anon, authenticated;
grant execute on function public.apply_membership_change(uuid, uuid, public.organization_role, public.organization_role, public.membership_status)
  to service_role;

-- 5) memberships 쓰기 권한 — anon · authenticated 는 읽기(select, RLS)만 -----------------------------------------
revoke insert, update, delete, truncate, references, trigger on table public.memberships from anon, authenticated;

commit;
