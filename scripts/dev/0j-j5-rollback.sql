-- 0-J J5 (DB) 되돌리기 — **사고 때만**, 한 거래로 실행한 **뒤에** 앱을 이전 배포로 되돌린다(DB 먼저: 예전 앱 + J5 DB 는 고용 형태
-- 지우기 · 닫기가 실패해 기간이 겹치는 줄이 남는다. J5 앱 + 예전 DB 는 RPC 가 없어 오류만 난다).
-- 202612220103(⑦ 초대 단계)을 먼저 되돌리고, 202612220101_j5_tier_teams_targets.sql 이 더한 것을 지우고, 다시 쓴 함수 4개를 J5 전 정의로 돌린다:
--   is_announcement_target · announcements_sync_target(+ 트리거 열 목록) ← 202612170101(J4)
--   memberships_default_team ← 202610230007(search_path = public, kind 의 가장 오래된 팀)
--   apply_membership_change ← 202612140101(J3, 단계 규칙 검사 없음 · 'forbidden' 없음)
-- 앱은 J5 전 배포여야 한다: J5 앱의 setEmploymentType 은 apply_employment_type_change 를 부른다(여기서 지움).
-- 사라지는 데이터: teams.default_kind / name_is_default, announcements.target_team_snapshot(지운 팀 이름 기록).
-- 그대로 남는 데이터: memberships.tier 값(단계 바꾸기 결과), employment_type_history 줄, audit_logs 의 member.tier 줄.
-- J5 작성 창으로 저장한 공지는 target_roles = [](역할로 되돌릴 수 없는 대상이라) — 되돌린 동안 생기는 일 3가지(읽기 권한 · 알림은 그대로,
--   target_tiers · target_employment_types · target_team_ids 와 J4 판정 함수가 계속 본다):
--   ① 옛 칸만 읽는 J4 화면(PC 목록 · 패널)에서 그 공지의 대상 칸이 비어 보인다
--   ② 모바일 목록 · 상세는 대상 대신 일반 글자로 보인다
--   ③ J4 작성 창에서 그 공지를 열면 역할 칩이 비어 저장이 막히거나, 역할을 다시 고르면 팀 대상이 지워진다(덮어씀)
--   → **되돌린 동안 J4 작성 창에서 J5 공지를 고치지 말 것.** 다시 J5 로 올리면 세 칸이 그대로라 원래대로 보인다.

begin;
set local lock_timeout = '5s';

-- ⑦ 초대코드 단계(202612220103) — 이것부터 되돌린다(J5 앱 전으로). 합류 함수는 J2 정의(202612130101 4a) 그대로.
-- 사라지는 데이터: invite_codes.tier · employment_type · issued_by_user_id(⑦ 로 만든 코드는 역할(default_role)만 남아 그 역할의
--   기본 단계로 합류, 책임자 확인 없음 — J5 전과 같다).
-- 그대로 남는 데이터: ⑦ 코드로 합류한 사람의 단계 · 고용 형태 이력(쓴 사람 = 그때 책임자).
drop trigger if exists invite_codes_tier_guard on public.invite_codes;
drop function if exists public.invite_codes_tier_guard();
drop function if exists public.set_invite_code_active(uuid, uuid, uuid, boolean);
drop function if exists public.delete_invite_code(uuid, uuid, uuid);
-- 고용 이력 판정은 202612220101 정의로(⑦ 의 합류 길 foldy.employment_join 을 뺀다). 아래 J5 본 블록이 다시 지운다.
create or replace function public.employment_type_history_admin_only()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := coalesce(
    nullif(current_setting('foldy.employment_actor', true), '')::uuid,
    auth.uid()
  );
begin
  -- Skips rows touched by another trigger (FK cascade on organization delete). Caveat: if a trigger that writes to
  -- employment_type_history is ever added, its writes bypass this guard too.
  if pg_trigger_depth() > 1 then
    -- FK cascade (organization deleted) or a write made by another trigger
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'INSERT' then
    if v_actor is not null and new.created_by_user_id is distinct from v_actor then
      raise exception 'employment_type_admin_only' using errcode = '42501';
    end if;
    v_actor := coalesce(v_actor, new.created_by_user_id);
  elsif v_actor is null then
    raise exception 'employment_type_actor_required' using errcode = '42501';
  end if;

  if tg_op in ('UPDATE', 'DELETE')
     and not public.can_change_employment_type(old.organization_id, v_actor) then
    raise exception 'employment_type_admin_only' using errcode = '42501';
  end if;
  if tg_op in ('INSERT', 'UPDATE')
     and not public.can_change_employment_type(new.organization_id, v_actor) then
    raise exception 'employment_type_admin_only' using errcode = '42501';
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$function$;

revoke all on function public.employment_type_history_admin_only() from public, anon, authenticated;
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
alter table public.invite_codes drop constraint if exists invite_codes_employment_type_check;
drop index if exists public.invite_codes_issued_by_user_id_idx;
alter table public.invite_codes drop constraint if exists invite_codes_issued_by_user_id_fkey;
alter table public.invite_codes
  drop column if exists issued_by_user_id, drop column if exists employment_type, drop column if exists tier;

drop trigger if exists platform_admins_keep_real_admin on public.platform_admins;
drop function if exists public.platform_admins_keep_real_admin();

drop trigger if exists employment_type_history_admin_only on public.employment_type_history;
drop function if exists public.employment_type_history_admin_only();
drop function if exists public.apply_employment_type_change(uuid, uuid, uuid, text, date, date, uuid[], uuid[], date);
drop function if exists public.can_change_employment_type(uuid, uuid);

-- J3 정의 그대로(202612140101 5절) — 아래 두 함수를 지우기 전에 다시 쓴다(J5 본문이 그 둘을 부른다).
create or replace function public.apply_membership_change(
  p_membership_id uuid,
  p_actor_user_id uuid,
  p_expected_role public.organization_role,
  p_role public.organization_role default null,
  p_status public.membership_status default null,
  p_tier public.org_tier default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_m public.memberships%rowtype;
  v_role_changed boolean;
  v_tier public.org_tier;
begin
  select * into v_m from public.memberships m where m.id = p_membership_id for update;
  if not found then
    return jsonb_build_object('result', 'not_found');
  end if;
  if p_expected_role is not null and v_m.role <> p_expected_role then
    return jsonb_build_object('result', 'stale');
  end if;

  v_role_changed := p_role is not null and p_role <> v_m.role;
  -- explicit tier wins; a role change takes the new role default; otherwise (including reactivation) tier is kept
  v_tier := coalesce(
    p_tier,
    case when v_role_changed then public.default_tier_for_role(p_role) else v_m.tier end
  );

  begin
    update public.memberships m
       set role = coalesce(p_role, m.role),
           tier = v_tier,
           status = coalesce(p_status, m.status),
           attendance_payroll_admin = case when v_role_changed then false else m.attendance_payroll_admin end,
           leave_approver_role = case when v_role_changed then null else m.leave_approver_role end
     where m.id = p_membership_id
    returning m.tier into v_tier;
  exception when raise_exception then
    if sqlerrm = 'last_owner' then
      return jsonb_build_object('result', 'last_owner');
    end if;
    raise;
  end;

  return jsonb_build_object('result', 'ok', 'revoked', '[]'::jsonb, 'tier', v_tier);
end;
$function$;

-- 0-J J3: 역할 · 상태 · 단계 바꾸기 한 거래. 개인 부여 회수 없음(판정에 안 듦). 결과에 tier.
comment on function public.apply_membership_change(
  uuid, uuid, public.organization_role, public.organization_role, public.membership_status, public.org_tier
) is
  '0-J J3: changes role, status and tier in one transaction. tier = coalesce(p_tier, default for the new role when the role changes, current tier). Reactivation keeps the tier (R-J10). Per-person grants are no longer revoked (they no longer count). Returns result, revoked (always empty) and tier.';

revoke all on function public.apply_membership_change(
  uuid, uuid, public.organization_role, public.organization_role, public.membership_status, public.org_tier
) from public, anon, authenticated;
grant execute on function public.apply_membership_change(
  uuid, uuid, public.organization_role, public.organization_role, public.membership_status, public.org_tier
) to service_role;

drop function if exists public.change_member_tier(uuid, uuid, public.org_tier, public.org_tier);
drop function if exists public.tier_change_allowed(public.org_tier, public.org_tier, public.org_tier);
drop function if exists public.member_management_rank(uuid, uuid);

drop function if exists public.count_announcement_recipients(uuid, public.announcement_target_scope, public.org_tier[], text[], uuid[], uuid);

-- J4 정의 그대로(202612170101 4절)
create or replace function public.is_announcement_target(
  p_org uuid,
  p_scope public.announcement_target_scope,
  p_tiers public.org_tier[],
  p_employment_types text[],
  p_team_ids uuid[]
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.memberships m
    join public.organizations o on o.id = m.organization_id
    where m.organization_id = p_org
      and m.user_id = (select auth.uid())
      and m.status = 'active'::public.membership_status
      and (
        p_scope = 'everyone'::public.announcement_target_scope
        or (
          coalesce(cardinality(p_tiers), 0) + coalesce(cardinality(p_employment_types), 0)
            + coalesce(cardinality(p_team_ids), 0) > 0
          and (coalesce(cardinality(p_tiers), 0) = 0 or m.tier = any (p_tiers))
          and (
            coalesce(cardinality(p_employment_types), 0) = 0
            or public.member_employment_type(p_org, m.user_id, (now() at time zone o.timezone)::date)
              = any (p_employment_types)
          )
          and (coalesce(cardinality(p_team_ids), 0) = 0 or m.team_id = any (p_team_ids))
        )
      )
  )
$function$;

drop function if exists public.announcement_target_member_matches(uuid, uuid, public.announcement_target_scope, public.org_tier[], text[], uuid[]);

-- J4 정의 그대로(202612170101 5절)
create or replace function public.announcements_sync_target()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.target_scope = 'roles'::public.announcement_target_scope
    and coalesce(cardinality(new.target_roles), 0) > 0
    and (
      (
        tg_op = 'INSERT'
        and cardinality(new.target_tiers) = 0
        and cardinality(new.target_employment_types) = 0
        and cardinality(new.target_team_ids) = 0
      )
      or (
        tg_op = 'UPDATE'
        and new.target_roles is distinct from old.target_roles
        and new.target_tiers is not distinct from old.target_tiers
        and new.target_employment_types is not distinct from old.target_employment_types
        and new.target_team_ids is not distinct from old.target_team_ids
      )
    )
  then
    new.target_tiers := public.announcement_target_tiers_from_roles(new.target_roles);
    new.target_employment_types := public.announcement_target_employment_from_roles(new.target_roles);
    new.target_team_ids := '{}'::uuid[];
  end if;

  if cardinality(new.target_team_ids) > 0 and exists (
    select 1
    from unnest(new.target_team_ids) as tid
    where not exists (
      select 1 from public.teams t where t.id = tid and t.organization_id = new.organization_id
    )
  ) then
    raise exception 'announcement target team must belong to the same organization'
      using errcode = '23514';
  end if;

  return new;
end
$function$;

revoke all on function public.announcements_sync_target() from public, anon, authenticated;

drop trigger if exists announcements_sync_target on public.announcements;
create trigger announcements_sync_target
  before insert or update of target_scope, target_roles, target_tiers, target_employment_types, target_team_ids, organization_id
  on public.announcements
  for each row execute function public.announcements_sync_target();

drop function if exists public.announcement_team_snapshot(uuid, uuid[], jsonb);
alter table public.announcements drop constraint if exists announcements_target_team_snapshot_array;
alter table public.announcements drop column if exists target_team_snapshot;

-- 202610230007 정의 그대로
create or replace function public.memberships_default_team()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_kind public.team_kind;
  v_team uuid;
begin
  if new.team_id is not null then
    return new;
  end if;
  v_kind := public.default_team_kind_for_role(new.role::text);
  select t.id into v_team
  from public.teams t
  where t.organization_id = new.organization_id and t.kind = v_kind
  order by t.created_at, t.id
  limit 1;
  if v_team is null then
    insert into public.teams (organization_id, name, kind)
    values (new.organization_id, case when v_kind = 'field' then '현장' else '사무실' end, v_kind)
    returning id into v_team;
  end if;
  new.team_id := v_team;
  return new;
end;
$$;

revoke all on function public.memberships_default_team() from public, anon, authenticated;

alter table public.teams drop column if exists name_is_default;
drop index if exists public.teams_org_default_kind_key;
alter table public.teams drop constraint if exists teams_default_kind_matches_kind;
alter table public.teams drop column if exists default_kind;
drop function if exists public.team_default_name(public.team_kind);

commit;
