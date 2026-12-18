-- 0-J J6c 1단계 되돌리기 — 202701180201_j6c_role_free_functions.sql 이 바꾼 것을 **바로 앞 정의**로 돌린다. 마이그레이션이 아니다.
-- 언제: 1단계 뒤 가입 · 멤버 바꾸기 · 연차 승인 · 기본 팀에 문제가 생겼고, 앱이 아직 1단계 이전 모양(지금 main)일 때.
-- 2단계 앱(역할 없이 부르는 앱)이 이미 배포됐다면 먼저 앱을 되돌린 뒤 돌린다 — 이 파일 뒤에는 역할 없는 가입 · 멤버 넣기가 다시 거절된다.
-- 실행(로컬 확인): docker exec -i supabase_db_local-sb psql -U postgres -X -v ON_ERROR_STOP=1 -d <db> < scripts/dev/j6c-1-rollback.sql
-- 운영에서는 사용자 허락 뒤 대시보드 SQL 편집기로만(CLAUDE.md 규칙 10).
--
-- 정의 출처(그대로 복사 — 손으로 고치지 않음):
--   member_employment_type          202612170101_j4_rls_capabilities.sql (역할 짐작 포함)
--   invite_codes_tier_guard         202612220103_j5_invite_tier.sql
--   join_organization_with_invite_code 202612220103_j5_invite_tier.sql
--   memberships_default_team        202612220101_j5_tier_teams_targets.sql (역할로 기본 팀)
--   apply_membership_change (6인자) 202612220101_j5_tier_teams_targets.sql
--   approve_annual_leave_request_atomic 202611110002_leave_transport_hardening.sql (기본값 없음 — create or replace 로는 기본값을
--     못 지워서 drop 뒤 다시 만든다)
-- 그리고 새로 만든 것 지우기: 트리거 memberships_a_fill_role_tier · 함수 memberships_fill_role_tier · default_role_for_tier ·
--   default_team_kind_for_tier.
-- 데이터(202701180101)는 되돌리지 않는다: 켠 교육 담당(trainer) · 넣은 시급 이력 줄은 그대로 둔다 — 화면에서 다시 끌 수 있고,
--   시급 이력은 그 사람이 원래 받던 시급 판정과 같다(옛 역할 짐작 = hourly). 꼭 지워야 하면 created_at 으로 그 줄만 골라 따로.

begin;
set local lock_timeout = '5s';

-- 1) 호환 트리거 · 새 도우미 지우기(기본 팀 함수가 도우미를 부르므로 기본 팀을 먼저 되돌린다)
drop trigger if exists memberships_a_fill_role_tier on public.memberships;
drop function if exists public.memberships_fill_role_tier();

-- 2) memberships_default_team (j5 0101)
create or replace function public.memberships_default_team()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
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
  where t.organization_id = new.organization_id and t.default_kind = v_kind
  limit 1;

  if v_team is null then
    select t.id into v_team
    from public.teams t
    where t.organization_id = new.organization_id and t.kind = v_kind
    order by t.created_at, t.id
    limit 1;
  end if;

  if v_team is null then
    insert into public.teams (organization_id, name, kind, default_kind)
    values (new.organization_id, public.team_default_name(v_kind), v_kind, v_kind)
    on conflict (organization_id, default_kind) where default_kind is not null do nothing
    returning id into v_team;
    if v_team is null then
      select t.id into v_team
      from public.teams t
      where t.organization_id = new.organization_id and t.default_kind = v_kind
      limit 1;
    end if;
  end if;

  new.team_id := v_team;
  return new;
end;
$function$;

revoke all on function public.memberships_default_team() from public, anon, authenticated;
comment on function public.memberships_default_team() is null;

drop function if exists public.default_team_kind_for_tier(public.org_tier);

-- 3) member_employment_type (j4)
create or replace function public.member_employment_type(p_org uuid, p_user uuid, p_on date)
returns text
language sql
stable
set search_path = ''
as $function$
  select coalesce(
    (
      select h.employment_type
      from public.employment_type_history h
      where h.organization_id = p_org
        and h.user_id = p_user
        and h.effective_from <= p_on
        and (h.effective_to is null or h.effective_to >= p_on)
      order by h.effective_from desc, h.id asc
      limit 1
    ),
    -- Decision 6 fallback when no history row covers the date (J6 exception): part-time role = hourly.
    (
      select case when m.role = 'part_time_staff'::public.organization_role then 'hourly' else 'salaried' end
      from public.memberships m
      where m.organization_id = p_org and m.user_id = p_user
      limit 1
    ),
    'salaried'
  )
$function$;

revoke all on function public.member_employment_type(uuid, uuid, date) from public, anon, authenticated;
grant execute on function public.member_employment_type(uuid, uuid, date) to service_role;

comment on function public.member_employment_type(uuid, uuid, date) is
  '0-J J4: employment type on a date from employment_type_history (latest effective_from wins), role fallback when no row. Internal.';

-- 4) invite_codes_tier_guard (j5 0103)
create or replace function public.invite_codes_tier_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor    uuid := coalesce(
    nullif(current_setting('foldy.invite_actor', true), '')::uuid,
    auth.uid()
  );
  v_old_tier public.org_tier;
  v_new_tier public.org_tier;
  v_vouch    boolean := false;
begin
  -- 회사 삭제(CASCADE) · 프로필 삭제(SET NULL) — FK 동작은 다른 트리거 안이라 깊이가 2 이상이다
  if pg_trigger_depth() > 1 then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'INSERT' then
    if v_actor is not null and new.created_by_user_id is not null and new.created_by_user_id <> v_actor then
      raise exception 'invite_tier_forbidden' using errcode = '42501';
    end if;
    v_actor := coalesce(v_actor, new.created_by_user_id);
    if v_actor is null then
      raise exception 'invite_actor_required' using errcode = '42501';
    end if;
    new.issued_by_user_id := v_actor;
    v_new_tier := coalesce(new.tier, public.default_tier_for_role(new.default_role));
    if not coalesce(
      public.tier_change_allowed(public.member_management_rank(new.organization_id, v_actor), 'staff'::public.org_tier, v_new_tier),
      false
    ) then
      raise exception 'invite_tier_forbidden' using errcode = '42501';
    end if;
    if new.is_active and new.employment_type is not null
       and not public.can_change_employment_type(new.organization_id, v_actor) then
      raise exception 'invite_employment_admin_only' using errcode = '42501';
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if v_actor is null then
      raise exception 'invite_actor_required' using errcode = '42501';
    end if;
    v_old_tier := coalesce(old.tier, public.default_tier_for_role(old.default_role));
    if not coalesce(
      public.tier_change_allowed(public.member_management_rank(old.organization_id, v_actor), 'staff'::public.org_tier, v_old_tier),
      false
    ) then
      raise exception 'invite_tier_forbidden' using errcode = '42501';
    end if;
    return old;
  end if;

  -- UPDATE --------------------------------------------------------------------------------------------------------
  -- 처음 만든 사람 기록은 바꾸지 않는다(무시)
  new.created_by_user_id := old.created_by_user_id;
  -- 책임자는 하는 사람 자신으로만 바뀔 수 있다(보증). 다른 값은 무시.
  if new.issued_by_user_id is distinct from old.issued_by_user_id then
    if v_actor is not null and new.issued_by_user_id = v_actor then
      v_vouch := true;
    else
      new.issued_by_user_id := old.issued_by_user_id;
    end if;
  end if;
  -- 다시 켜기 = 하는 사람이 책임자가 된다
  if new.is_active and not old.is_active and v_actor is not null then
    new.issued_by_user_id := v_actor;
    v_vouch := true;
  end if;

  if not v_vouch
     and (new.organization_id, new.code, new.name, new.default_role, new.tier, new.employment_type,
          new.expires_at, new.max_uses, new.is_active)
         is not distinct from
         (old.organization_id, old.code, old.name, old.default_role, old.tier, old.employment_type,
          old.expires_at, old.max_uses, old.is_active) then
    -- 합류의 used_count 만 바뀜(또는 무시된 칸만) — 판정하지 않는다
    return new;
  end if;

  if v_actor is null then
    raise exception 'invite_actor_required' using errcode = '42501';
  end if;

  v_old_tier := coalesce(old.tier, public.default_tier_for_role(old.default_role));
  v_new_tier := coalesce(new.tier, public.default_tier_for_role(new.default_role));
  if not coalesce(
       public.tier_change_allowed(public.member_management_rank(old.organization_id, v_actor), 'staff'::public.org_tier, v_old_tier),
       false)
     or not coalesce(
       public.tier_change_allowed(public.member_management_rank(new.organization_id, v_actor), 'staff'::public.org_tier, v_new_tier),
       false) then
    raise exception 'invite_tier_forbidden' using errcode = '42501';
  end if;

  -- 고용 형태 넣기 · 바꾸기 · 비우기, 고용 형태 코드의 회사 옮기기는 코드가 켜져 있든 꺼져 있든 어드민만(고치기 4 — 결정 2 · 보충).
  -- 꺼진 코드에 매니저가 넣어 두거나 다른 회사로 옮겨 두고 어드민이 켜게 만드는 길을 막는다.
  if (new.employment_type is distinct from old.employment_type
      or (new.employment_type is not null and new.organization_id is distinct from old.organization_id))
     and not public.can_change_employment_type(new.organization_id, v_actor) then
    raise exception 'invite_employment_admin_only' using errcode = '42501';
  end if;

  -- 회사를 옮긴 코드는 옮긴 사람이 책임자가 된다(고치기 4 — RLS 재감사 LOW). 예전 회사 사람이 책임자로 남지 않게.
  if new.organization_id is distinct from old.organization_id then
    new.issued_by_user_id := v_actor;
  end if;

  -- 켜진 채로 남는 코드(다시 켜기 · 기한 · 횟수 · 칸 바꾸기)는 하는 사람이 코드의 전부를 줄 수 있어야 한다 — 고용 형태는 어드민만
  if new.is_active and new.employment_type is not null
     and not public.can_change_employment_type(new.organization_id, v_actor) then
    raise exception 'invite_employment_admin_only' using errcode = '42501';
  end if;

  return new;
end;
$function$;

revoke all on function public.invite_codes_tier_guard() from public, anon, authenticated;

comment on function public.invite_codes_tier_guard() is
  '0-J J5 ⑦: every invite_codes insert / update / delete is judged by the acting person (foldy.invite_actor, else auth.uid(), else created_by_user_id on insert). Actor must give the old and new effective tier (tier_change_allowed(rank, staff, tier)); an active code with an employment type, and any change to employment_type (on or off), needs an admin; moving a code to another organization makes the mover its issuer. Fills issued_by_user_id on insert / re-enable; other writes to issued_by / created_by are ignored. used_count-only updates and FK actions pass.';

-- 5) join_organization_with_invite_code (j5 0103)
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
  v_org_tz     text;
  v_code       text := upper(trim(coalesce(p_code, '')));
  v_join_tier  public.org_tier;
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

  select o.status, o.timezone into v_org_status, v_org_tz from public.organizations o where o.id = v_invite.organization_id;
  if v_org_status is distinct from 'active'::public.organization_status then
    raise exception 'invalid_invite' using errcode = 'P0001';
  end if;

  if not v_invite.is_active then
    raise exception 'invite_inactive' using errcode = 'P0001';
  end if;

  -- J5 ⑦: 코드에 단계가 있으면 그 단계, 없으면(예전 코드) 역할의 기본 단계 — 결정 B
  v_join_tier := coalesce(v_invite.tier, public.default_tier_for_role(v_invite.default_role));

  -- J5 ⑦ ②: 책임자가 지금도 이 코드를 내줄 수 있어야 한다(예전 역할 코드도 같다). 책임자 멤버십 줄을 잡아 그 사이 바뀌지 않게.
  if v_invite.issued_by_user_id is null then
    raise exception 'invite_inactive' using errcode = 'P0001';
  end if;
  perform 1
     from public.memberships im
    where im.organization_id = v_invite.organization_id
      and im.user_id = v_invite.issued_by_user_id
      and im.status = 'active'::public.membership_status
    for share;
  if not coalesce(
       public.tier_change_allowed(
         public.member_management_rank(v_invite.organization_id, v_invite.issued_by_user_id),
         'staff'::public.org_tier,
         v_join_tier),
       false)
     or (v_invite.employment_type is not null
         and not public.can_change_employment_type(v_invite.organization_id, v_invite.issued_by_user_id)) then
    raise exception 'invite_inactive' using errcode = 'P0001';
  end if;

  if v_invite.expires_at is not null and v_invite.expires_at < now() then
    raise exception 'invite_expired' using errcode = 'P0001';
  end if;

  -- 같은 사람 · 같은 회사 합류를 한 줄로(다른 코드로 동시에 들어와도) — 멤버십 · 고용 이력 확인과 넣기 사이 경합을 없앤다
  perform pg_advisory_xact_lock(
    hashtextextended('foldy.invite_join:' || v_invite.organization_id::text || ':' || p_user_id::text, 0)
  );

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

    -- 'invited': same rules as a new join (the code's role, tier and use count)
    if v_invite.used_count >= v_invite.max_uses then
      raise exception 'invite_maxed' using errcode = 'P0001';
    end if;

    update public.memberships m
       set status    = 'active',
           role      = v_invite.default_role,
           tier      = case
                         when v_invite.tier is not null then v_invite.tier
                         when m.role is distinct from v_invite.default_role or m.tier is null
                           then public.default_tier_for_role(v_invite.default_role)
                         else m.tier
                       end,
           joined_at = coalesce(m.joined_at, now())
     where m.id = v_membership.id
     returning m.* into v_membership;
  else
    if v_invite.used_count >= v_invite.max_uses then
      raise exception 'invite_maxed' using errcode = 'P0001';
    end if;

    insert into public.memberships (
      organization_id, user_id, role, tier, status, joined_at
    )
    values (
      v_invite.organization_id, p_user_id,
      v_invite.default_role, v_join_tier, 'active', now()
    )
    returning * into v_membership;
  end if;

  update public.invite_codes ic
     set used_count = ic.used_count + 1
   where ic.id = v_invite.id;

  -- J5 ⑦: 고용 형태 — 이 회사 고용 이력이 아직 없을 때만, 책임자 이름으로(좁은 길 foldy.employment_join). 이미 있으면 건너뛴다.
  if v_invite.employment_type is not null
     and not exists (
       select 1 from public.employment_type_history h
        where h.organization_id = v_invite.organization_id
          and h.user_id = p_user_id
     ) then
    perform set_config('foldy.employment_join', v_invite.id::text, true);
    begin
      insert into public.employment_type_history
        (organization_id, user_id, employment_type, effective_from, effective_to, created_by_user_id)
      values
        (v_invite.organization_id, p_user_id, v_invite.employment_type,
         (now() at time zone coalesce(v_org_tz, 'UTC'))::date, null, v_invite.issued_by_user_id);
    exception when insufficient_privilege then
      perform set_config('foldy.employment_join', '', true);
      -- 드문 경합(책임자 권한이 방금 사라짐) — 합류 전체를 되돌리고 코드가 멈춘 것으로 알린다
      raise exception 'invite_inactive' using errcode = 'P0001';
    end;
    perform set_config('foldy.employment_join', '', true);
  end if;

  return query
  select v_membership.organization_id, v_membership.role, v_membership.status::text;
end;
$function$;
revoke all on function public.join_organization_with_invite_code(uuid, text) from public, anon, authenticated;
grant execute on function public.join_organization_with_invite_code(uuid, text) to service_role;

drop function if exists public.default_role_for_tier(public.org_tier, text);

-- 6) apply_membership_change — 8인자 판 지우고 6인자 판 (j5 0101)
drop function if exists public.apply_membership_change(
  uuid, uuid, public.organization_role, public.organization_role, public.membership_status, public.org_tier,
  public.org_tier, public.membership_status
);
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
set search_path = ''
as $function$
declare
  v_m public.memberships%rowtype;
  v_org uuid;
  v_actor_mid uuid;
  v_role_changed boolean;
  v_tier public.org_tier;
begin
  select m.organization_id into v_org from public.memberships m where m.id = p_membership_id;
  if not found then
    return jsonb_build_object('result', 'not_found');
  end if;
  select m.id into v_actor_mid
  from public.memberships m
  where m.organization_id = v_org and m.user_id = p_actor_user_id;

  if v_actor_mid is not null and v_actor_mid <> p_membership_id and v_actor_mid < p_membership_id then
    perform 1 from public.memberships m where m.id = v_actor_mid for share;
    select * into v_m from public.memberships m where m.id = p_membership_id for update;
  else
    select * into v_m from public.memberships m where m.id = p_membership_id for update;
    if v_actor_mid is not null and v_actor_mid <> p_membership_id then
      perform 1 from public.memberships m where m.id = v_actor_mid for share;
    end if;
  end if;
  if v_m.id is null then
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

  if v_tier is distinct from v_m.tier
     and not public.tier_change_allowed(
       public.member_management_rank(v_m.organization_id, p_actor_user_id), v_m.tier, v_tier
     ) then
    return jsonb_build_object('result', 'forbidden');
  end if;

  -- Status change (suspend / remove / reactivate) of a non-staff member is admin-only: a manager must not suspend or
  -- remove an admin or another manager, nor reactivate a suspended one (reactivation keeps the tier, R-J10, so it
  -- would bring an admin tier back). Staff targets keep the app gate (actorCanManageUsersInOrg).
  if p_status is not null and p_status is distinct from v_m.status and v_m.tier <> 'staff'::public.org_tier
     and public.member_management_rank(v_m.organization_id, p_actor_user_id) is distinct from 'admin' then
    return jsonb_build_object('result', 'forbidden');
  end if;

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

revoke all on function public.apply_membership_change(
  uuid, uuid, public.organization_role, public.organization_role, public.membership_status, public.org_tier
) from public, anon, authenticated;
grant execute on function public.apply_membership_change(
  uuid, uuid, public.organization_role, public.organization_role, public.membership_status, public.org_tier
) to service_role;

comment on function public.apply_membership_change(
  uuid, uuid, public.organization_role, public.organization_role, public.membership_status, public.org_tier
) is
  '0-J J5: role / status / tier change in one transaction (J3) plus the J-D3 tier rule for p_actor_user_id and admin-only status changes of non-staff members (forbidden). Service role only.';

-- 7) approve_annual_leave_request_atomic — 기본값 없는 판 (202611110002)
drop function if exists public.approve_annual_leave_request_atomic(uuid, uuid, uuid, text, text, numeric);
create or replace function public.approve_annual_leave_request_atomic(
  p_organization_id uuid,
  p_request_id uuid,
  p_actor_user_id uuid,
  p_approved_role text,
  p_override_reason text,
  p_expected_used_days numeric
)
returns text
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_row public.annual_leave_requests%rowtype;
  v_used numeric;
  v_ym text;
  v_prefix text;
  v_next integer;
begin
  select * into v_row
  from public.annual_leave_requests
  where id = p_request_id and organization_id = p_organization_id
  for update;
  if not found then return 'not_found'; end if;
  if v_row.status <> 'requested' then return 'not_requested'; end if;
  if v_row.user_id = p_actor_user_id then return 'self_approval'; end if;

  -- 같은 사람의 승인을 한 줄로 세운다 — 겹치는 두 신청 · 합치면 잔여를 넘는 두 신청이 동시에 통과하지 못한다.
  perform pg_advisory_xact_lock(
    hashtextextended(p_organization_id::text || ':' || v_row.user_id::text || ':annual_leave', 0)
  );

  if exists (
    select 1 from public.annual_leave_requests o
    where o.organization_id = p_organization_id
      and o.user_id = v_row.user_id
      and o.status = 'approved'
      and o.id <> p_request_id
      and public.annual_leave_half_day_span(o.start_date, o.end_date, o.duration_unit)
        && public.annual_leave_half_day_span(v_row.start_date, v_row.end_date, v_row.duration_unit)
  ) then
    return 'overlap';
  end if;

  if p_expected_used_days is not null then
    select coalesce(sum(days_count), 0) into v_used
    from public.annual_leave_requests
    where organization_id = p_organization_id
      and user_id = v_row.user_id
      and status = 'approved'
      and leave_type in ('paid', 'special');
    if v_used <> p_expected_used_days then return 'stale'; end if;
  end if;

  update public.annual_leave_requests
  set status = 'approved',
      approved_by_user_id = p_actor_user_id,
      approved_role = p_approved_role,
      approved_at = now(),
      balance_override_reason = nullif(btrim(coalesce(p_override_reason, '')), '')
  where id = p_request_id;

  -- 休暇届 문서 번호 AL-YYYY-MM-NNN. 숫자로 최대값을 찾는다 — 예전 글자 정렬은 999 다음 1000 을 못 찾았다.
  -- 1000 이상은 자릿수를 자르지 않는다(lpad 는 길면 잘라 버린다).
  if v_row.document_number is null then
    v_ym := to_char(timezone('Asia/Tokyo', now()), 'YYYY-MM');
    v_prefix := 'AL-' || v_ym || '-';
    perform pg_advisory_xact_lock(
      hashtextextended(p_organization_id::text || ':annual_leave_docnum:' || v_ym, 0)
    );
    select coalesce(max(substring(document_number from char_length(v_prefix) + 1)::integer), 0) + 1
      into v_next
    from public.annual_leave_requests
    where organization_id = p_organization_id
      and document_number ~ ('^AL-' || v_ym || '-[0-9]+$');
    update public.annual_leave_requests
    set document_number = v_prefix || case when v_next < 1000 then lpad(v_next::text, 3, '0') else v_next::text end
    where id = p_request_id;
  end if;

  return 'ok';
end;
$$;

revoke all on function public.approve_annual_leave_request_atomic(uuid, uuid, uuid, text, text, numeric)
  from public, anon, authenticated;
grant execute on function public.approve_annual_leave_request_atomic(uuid, uuid, uuid, text, text, numeric)
  to service_role;

-- 8) 확인
do $check$
begin
  if exists (select 1 from pg_trigger where tgrelid = 'public.memberships'::regclass and tgname = 'memberships_a_fill_role_tier')
     or to_regprocedure('public.default_role_for_tier(public.org_tier, text)') is not null
     or to_regprocedure('public.default_team_kind_for_tier(public.org_tier)') is not null
     or to_regprocedure('public.apply_membership_change(uuid, uuid, public.organization_role, public.organization_role, public.membership_status, public.org_tier)') is null
     or (select count(*) from pg_proc where proname = 'apply_membership_change' and pronamespace = 'public'::regnamespace) <> 1
     or (select count(*) from pg_proc where proname = 'approve_annual_leave_request_atomic' and pronamespace = 'public'::regnamespace) <> 1
     or has_function_privilege('authenticated', 'public.approve_annual_leave_request_atomic(uuid, uuid, uuid, text, text, numeric)', 'execute')
     or not has_function_privilege('service_role', 'public.approve_annual_leave_request_atomic(uuid, uuid, uuid, text, text, numeric)', 'execute')
     or has_function_privilege('authenticated', 'public.apply_membership_change(uuid, uuid, public.organization_role, public.organization_role, public.membership_status, public.org_tier)', 'execute')
     or not has_function_privilege('service_role', 'public.apply_membership_change(uuid, uuid, public.organization_role, public.organization_role, public.membership_status, public.org_tier)', 'execute') then
    raise exception 'j6c-1 rollback incomplete';
  end if;
end
$check$;

commit;
