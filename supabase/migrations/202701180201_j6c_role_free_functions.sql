-- 0-J J6c 1단계 ② — DB 함수가 옛 역할(memberships.role · invite_codes.default_role) 없이 동작하게 다시 정의한다.
-- 아무것도 지우지 않는다(칸 · enum · 옛 함수 그대로 — 지우기는 3단계, 따로 허락). 기존 마이그레이션은 고치지 않는다.
-- 기준: docs/engineering/17-appendix/17g-J6c-role-removal.md §2 · §4 「1단계」 2 · 3번. 적용 순서: 202701180101 다음.
-- 앱 배포와 순서 상관없음 — 지금 앱이 보내는 인자 · 결과 모양은 그대로 받는다(아래 각 줄).
--
-- 1) 새 도우미 두 개(서비스 키 · 함수 안에서만)
--    default_role_for_tier(단계, 고용 형태) — 단계 → 표시 역할. 어드민 → office_admin · 매니저 → field_manager · 스태프 → 시급이면
--      part_time_staff, 아니면 staff. 앱 inviteRoleForTier(src/lib/invite-codes-server.ts)와 같은 표.
--    default_team_kind_for_tier(단계) — 어드민 → 사무(office), 나머지 → 현장(field).
-- 2) member_employment_type — 그날 유효한 이력 줄이 없으면 **월급(salaried)**. 역할로 짐작하지 않는다(17g §2 #2).
--    급여 계산 함수는 건드리지 않는다(결정 3 — 이력이 없으면 지금처럼 단가 없음).
-- 0) 먼저 확인 — 202701180101 이 안 됐으면(아르바이트 중 회사 날짜 오늘을 덮는 이력 줄이 없는 사람이 있으면) 멈춘다.
-- 3) 호환 트리거 memberships_a_fill_role_tier(BEFORE INSERT OR UPDATE) — 멤버십에 역할이 비어 오면 단계(+ 고용 이력)에서,
--    단계가 비어 오면 역할에서 채운다. 고치기(UPDATE)에서 단계만 바뀌고 역할은 그대로인데 그 역할의 기본 단계가 새 단계와
--    다르면 역할을 새 단계(+ 고용 이력)에 맞춘다(예: 아르바이트 → 매니저 단계 = field_manager). 새 단계와 이미 맞는 역할
--    (예: 어드민 단계의 owner)은 그대로 둔다. role · tier 는 NOT NULL 그대로 — BEFORE 트리거가 NOT NULL 확인보다 먼저 돈다.
--    ★ 이름 순서: Postgres 는 같은 시점의 BEFORE 트리거를 **이름 순**으로 부른다. 이 이름은 「memberships_a…」라
--      memberships_default_team(기본 팀 — 이제 단계를 읽는다) · memberships_fill_tier(J2/J3 안전망) 보다 **먼저** 돈다.
--      그래서 기본 팀 트리거는 늘 채워진 단계를 보고, memberships_fill_tier 는 할 일이 없다(남겨 둠 — 3단계에서 지운다).
--      두 방향을 이 한 함수가 하므로 서로 되부르거나 덮어쓰지 않는다(트리거는 NEW 만 고치고 다른 줄을 쓰지 않음).
--    시급 짐작: 역할이 비어 오면 그 사람의 이 회사 고용 이력 중 가장 최근 줄이 시급일 때만 part_time_staff. 가입 RPC 는 역할을
--      직접 넣으므로(아래 5) 이 짐작에 기대지 않는다. 2단계 앱을 이전 버전으로 되돌려도 새 멤버가 깨지지 않는다.
-- 4) memberships_default_team — 기본 팀 종류를 역할이 아니라 **단계**로(default_team_kind_for_tier). 나머지(기본 팀 먼저 →
--    같은 종류 아무 팀 → 없으면 만들기, on conflict 로 동시 첫 멤버 수렴)는 J5 정의 그대로. 옛 default_team_kind_for_role 은
--    남겨 둔다(부르는 곳 없음 — 3단계에서 지운다). 바뀌는 사람: 매니저 단계의 옛 CS 담당(cs_staff) 새 멤버 = 사무 → 현장.
-- 5) invite_codes_tier_guard — 만들기 · 고치기에서 default_role 이 비어 오면 단계 + 고용 형태로 채운다(단계도 비면
--    invite_tier_required 로 거절). 판정 규칙(하는 사람 · 단계 순서 · 고용 형태는 어드민만 · 책임자)은 J5 ⑦ 그대로.
--    join_organization_with_invite_code — 합류 단계 = 코드 단계(없으면 옛 역할의 기본 단계 — 만료된 옛 코드). 멤버십 역할 =
--    코드 역할, 비어 있으면 단계 + 고용 형태에서. 단계를 정할 수 없으면 invalid_invite. 서명 (uuid, text) · 결과 그대로.
-- 6) apply_membership_change — 동시 수정 확인을 **단계 · 상태**로: p_expected_tier · p_expected_status 를 더했다(둘 다 생략 가능).
--    p_expected_role 은 생략 가능해졌고, 보내면 지금처럼 확인한다(지금 앱이 그대로 동작 — 2단계 앱은 보내지 않는다).
--    인자가 늘어 옛 6인자 판은 지우고(drop) 같은 권한(서비스 키만)으로 다시 만든다 — 같은 이름 판이 둘 남지 않는다.
-- 7) approve_annual_leave_request_atomic — p_approved_role 을 생략할 수 있게(기본 null). 뒤 두 인자도 기본 null 이어야 해서
--    p_override_reason · p_expected_used_days 도 기본 null(지금 앱은 셋 다 보낸다 — 값 그대로 쓴다). 인자 목록이 같아
--    create or replace 로 기본값만 더한다(권한 그대로, 아래에 같은 줄을 다시 적어 둔다).
-- 모든 SECURITY DEFINER 함수의 search_path · 권한은 이전 정의와 같다. 마지막 확인 블록이 어긋나면 멈춘다.
-- 되돌리기: scripts/dev/j6c-1-rollback.sql(이전 정의로). 확인: scripts/dev/j6c-1-role-sim.sql(로컬 전용).

begin;
set local lock_timeout = '5s';

-- 0) 먼저 확인 — 202701180101 이 먼저 적용돼야 한다(멈춤 문구 = 「0101 을 먼저 적용하세요」, DB 글은 영어 — Q9) ------------------------------------------------------------------------
do $precheck$
declare
  v_pt_left integer;
begin
  select count(*) into v_pt_left
  from public.memberships m
  join public.organizations o on o.id = m.organization_id
  where m.status in ('active'::public.membership_status, 'invited'::public.membership_status, 'suspended'::public.membership_status)
    and m.role = 'part_time_staff'::public.organization_role
    and not exists (
      select 1 from public.employment_type_history h
      where h.organization_id = m.organization_id
        and h.user_id = m.user_id
        and h.effective_from <= (now() at time zone coalesce(o.timezone, 'UTC'))::date
        and (h.effective_to is null or h.effective_to >= (now() at time zone coalesce(o.timezone, 'UTC'))::date)
    );
  if v_pt_left > 0 then
    raise exception 'j6c-1 stopped: % part-time members have no employment history covering today - apply 202701180101_j6c_trainer_employment_data.sql first', v_pt_left;
  end if;
end
$precheck$;

-- 1) 도우미 -------------------------------------------------------------------------------------------------------------
create or replace function public.default_role_for_tier(p_tier public.org_tier, p_employment_type text)
returns public.organization_role
language sql
immutable
set search_path = ''
as $function$
  select case p_tier
    when 'admin'::public.org_tier then 'office_admin'::public.organization_role
    when 'manager'::public.org_tier then 'field_manager'::public.organization_role
    when 'staff'::public.org_tier then
      case when p_employment_type = 'hourly' then 'part_time_staff'::public.organization_role
           else 'staff'::public.organization_role end
  end;
$function$;

revoke all on function public.default_role_for_tier(public.org_tier, text) from public, anon, authenticated;
grant execute on function public.default_role_for_tier(public.org_tier, text) to service_role;

comment on function public.default_role_for_tier(public.org_tier, text) is
  '0-J J6c stage 1: display role for a tier (admin -> office_admin, manager -> field_manager, staff -> part_time_staff when hourly else staff). Same table as inviteRoleForTier in the app. Only fills the legacy role column; dropped with it in stage 3.';

create or replace function public.default_team_kind_for_tier(p_tier public.org_tier)
returns public.team_kind
language sql
immutable
set search_path = ''
as $function$
  select (case when p_tier = 'admin'::public.org_tier then 'office' else 'field' end)::public.team_kind;
$function$;

revoke all on function public.default_team_kind_for_tier(public.org_tier) from public, anon, authenticated;
grant execute on function public.default_team_kind_for_tier(public.org_tier) to service_role;

comment on function public.default_team_kind_for_tier(public.org_tier) is
  '0-J J6c stage 1: default team kind for a new member by tier (admin -> office, everything else -> field). Used by memberships_default_team.';

-- 2) member_employment_type -----------------------------------------------------------------------------------------------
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
    'salaried'
  )
$function$;

revoke all on function public.member_employment_type(uuid, uuid, date) from public, anon, authenticated;
grant execute on function public.member_employment_type(uuid, uuid, date) to service_role;

comment on function public.member_employment_type(uuid, uuid, date) is
  '0-J J6c stage 1: employment type on a date from employment_type_history (latest effective_from wins); salaried when no row covers the date (never guessed from the role). Internal.';

-- 3) 호환 트리거 ---------------------------------------------------------------------------------------------------------
create or replace function public.memberships_fill_role_tier()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_emp text;
begin
  if new.role is null and new.tier is not null then
    select h.employment_type into v_emp
    from public.employment_type_history h
    where h.organization_id = new.organization_id
      and h.user_id = new.user_id
    order by h.effective_from desc, h.id asc
    limit 1;
    new.role := public.default_role_for_tier(new.tier, v_emp);
  elsif new.tier is null and new.role is not null then
    new.tier := public.default_tier_for_role(new.role);
  elsif tg_op = 'UPDATE'
        and new.tier is distinct from old.tier
        and new.role is not distinct from old.role
        and public.default_tier_for_role(new.role) is distinct from new.tier then
    -- 단계만 바뀌었고 남은 역할이 새 단계와 안 맞음 → 역할을 새 단계에 맞춘다(맞는 역할은 그대로 — owner 등)
    select h.employment_type into v_emp
    from public.employment_type_history h
    where h.organization_id = new.organization_id
      and h.user_id = new.user_id
    order by h.effective_from desc, h.id asc
    limit 1;
    new.role := public.default_role_for_tier(new.tier, v_emp);
  end if;
  return new;
end;
$function$;

revoke all on function public.memberships_fill_role_tier() from public, anon, authenticated;

comment on function public.memberships_fill_role_tier() is
  '0-J J6c stage 1 compat: a null role is filled from tier (default_role_for_tier, hourly from the latest employment_type_history row), a null tier from role (default_tier_for_role); on UPDATE a tier-only change re-derives a role whose default tier no longer matches (a matching role such as owner stays). Trigger memberships_a_fill_role_tier sorts before memberships_default_team and memberships_fill_tier so both see filled values. Dropped in stage 3.';

drop trigger if exists memberships_a_fill_role_tier on public.memberships;
create trigger memberships_a_fill_role_tier
  before insert or update on public.memberships
  for each row execute function public.memberships_fill_role_tier();

-- 4) 기본 팀 = 단계 ------------------------------------------------------------------------------------------------------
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
  -- tier is filled by memberships_a_fill_role_tier (runs first); a row with neither role nor tier fails NOT NULL anyway
  v_kind := public.default_team_kind_for_tier(new.tier);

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

comment on function public.memberships_default_team() is
  '0-J J6c stage 1: a new membership without team_id gets the built-in team of default_team_kind_for_tier(tier) (admin -> office, else field), else any team of that kind, else the built-in team is created.';

-- 5a) 초대 코드 쓰기 판정 — J5 ⑦ 정의 + 비어 있는 default_role 채우기 -----------------------------------------------------------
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
  -- J6c 1단계: 역할 없이 단계로 만든 코드 — 표시 역할을 단계 + 고용 형태에서 채운다(칸은 NOT NULL 그대로, 3단계에서 지운다)
  if tg_op in ('INSERT', 'UPDATE') and new.default_role is null then
    if new.tier is null then
      raise exception 'invite_tier_required' using errcode = '23502';
    end if;
    new.default_role := public.default_role_for_tier(new.tier, new.employment_type);
  end if;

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
  new.created_by_user_id := old.created_by_user_id;
  if new.issued_by_user_id is distinct from old.issued_by_user_id then
    if v_actor is not null and new.issued_by_user_id = v_actor then
      v_vouch := true;
    else
      new.issued_by_user_id := old.issued_by_user_id;
    end if;
  end if;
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

  if (new.employment_type is distinct from old.employment_type
      or (new.employment_type is not null and new.organization_id is distinct from old.organization_id))
     and not public.can_change_employment_type(new.organization_id, v_actor) then
    raise exception 'invite_employment_admin_only' using errcode = '42501';
  end if;

  if new.organization_id is distinct from old.organization_id then
    new.issued_by_user_id := v_actor;
  end if;

  if new.is_active and new.employment_type is not null
     and not public.can_change_employment_type(new.organization_id, v_actor) then
    raise exception 'invite_employment_admin_only' using errcode = '42501';
  end if;

  return new;
end;
$function$;

revoke all on function public.invite_codes_tier_guard() from public, anon, authenticated;

comment on function public.invite_codes_tier_guard() is
  '0-J J5 ⑦ + J6c stage 1: a null default_role on insert / update is filled from tier + employment_type (default_role_for_tier; both null -> invite_tier_required). Every invite_codes insert / update / delete is judged by the acting person (foldy.invite_actor, else auth.uid(), else created_by_user_id on insert). Actor must give the old and new effective tier (tier_change_allowed(rank, staff, tier)); an active code with an employment type, and any change to employment_type (on or off), needs an admin; moving a code to another organization makes the mover its issuer. Fills issued_by_user_id on insert / re-enable; other writes to issued_by / created_by are ignored. used_count-only updates and FK actions pass.';

-- 5b) 초대 수락 — J5 ⑦ 정의 + 역할 없이 단계로 ----------------------------------------------------------------------------------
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
  v_join_role  public.organization_role;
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

  -- 합류 단계 = 코드 단계. 단계가 없는 옛 코드만 옛 역할의 기본 단계(결정 B). J6c: 역할은 단계 + 고용 형태에서(비어 있을 때)
  v_join_tier := coalesce(v_invite.tier, public.default_tier_for_role(v_invite.default_role));
  if v_join_tier is null then
    raise exception 'invalid_invite' using errcode = 'P0001';
  end if;
  v_join_role := coalesce(v_invite.default_role, public.default_role_for_tier(v_join_tier, v_invite.employment_type));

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

    -- 'invited': same rules as a new join (the code's tier, role and use count)
    if v_invite.used_count >= v_invite.max_uses then
      raise exception 'invite_maxed' using errcode = 'P0001';
    end if;

    update public.memberships m
       set status    = 'active',
           role      = v_join_role,
           tier      = case
                         when v_invite.tier is not null then v_invite.tier
                         when m.role is distinct from v_join_role or m.tier is null then v_join_tier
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
      v_join_role, v_join_tier, 'active', now()
    )
    returning * into v_membership;
  end if;

  update public.invite_codes ic
     set used_count = ic.used_count + 1
   where ic.id = v_invite.id;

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

-- 6) apply_membership_change — 단계 · 상태로 동시 수정 확인 ----------------------------------------------------------------------
drop function if exists public.apply_membership_change(
  uuid, uuid, public.organization_role, public.organization_role, public.membership_status, public.org_tier
);

create or replace function public.apply_membership_change(
  p_membership_id uuid,
  p_actor_user_id uuid,
  p_expected_role public.organization_role default null,
  p_role public.organization_role default null,
  p_status public.membership_status default null,
  p_tier public.org_tier default null,
  p_expected_tier public.org_tier default null,
  p_expected_status public.membership_status default null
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
  -- concurrency: the tier and status the caller read (J6c). The legacy role expectation is still honoured when sent.
  if p_expected_tier is not null and v_m.tier is distinct from p_expected_tier then
    return jsonb_build_object('result', 'stale');
  end if;
  if p_expected_status is not null and v_m.status is distinct from p_expected_status then
    return jsonb_build_object('result', 'stale');
  end if;
  if p_expected_role is not null and v_m.role <> p_expected_role then
    return jsonb_build_object('result', 'stale');
  end if;

  v_role_changed := p_role is not null and p_role <> v_m.role;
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
  uuid, uuid, public.organization_role, public.organization_role, public.membership_status, public.org_tier,
  public.org_tier, public.membership_status
) from public, anon, authenticated;
grant execute on function public.apply_membership_change(
  uuid, uuid, public.organization_role, public.organization_role, public.membership_status, public.org_tier,
  public.org_tier, public.membership_status
) to service_role;

comment on function public.apply_membership_change(
  uuid, uuid, public.organization_role, public.organization_role, public.membership_status, public.org_tier,
  public.org_tier, public.membership_status
) is
  '0-J J5 + J6c stage 1: role / status / tier change in one transaction, J-D3 tier rule for p_actor_user_id and admin-only status changes of non-staff members (forbidden). Concurrency: p_expected_tier / p_expected_status (stale when the row moved); p_expected_role is optional and still checked when sent. Service role only.';

-- 7) 연차 승인 — p_approved_role 생략 가능 --------------------------------------------------------------------------------
create or replace function public.approve_annual_leave_request_atomic(
  p_organization_id uuid,
  p_request_id uuid,
  p_actor_user_id uuid,
  p_approved_role text default null,
  p_override_reason text default null,
  p_expected_used_days numeric default null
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

-- 8) 확인 — 어긋나면 멈춘다 ----------------------------------------------------------------------------------------------
do $check$
declare
  v_bad integer;
  v_names text[];
begin
  -- 같은 이름 판이 하나씩만
  select count(*) into v_bad
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and p.proname in ('apply_membership_change', 'approve_annual_leave_request_atomic', 'join_organization_with_invite_code',
                      'member_employment_type', 'default_role_for_tier', 'default_team_kind_for_tier')
  group by p.proname
  having count(*) > 1
  limit 1;
  if coalesce(v_bad, 0) > 1 then
    raise exception 'j6c-1 stopped: duplicate overloads left';
  end if;

  -- 서비스 키만 — API 역할(anon · authenticated)은 실행 못 함
  if has_function_privilege('anon', 'public.apply_membership_change(uuid, uuid, public.organization_role, public.organization_role, public.membership_status, public.org_tier, public.org_tier, public.membership_status)', 'execute')
     or has_function_privilege('authenticated', 'public.apply_membership_change(uuid, uuid, public.organization_role, public.organization_role, public.membership_status, public.org_tier, public.org_tier, public.membership_status)', 'execute')
     or not has_function_privilege('service_role', 'public.apply_membership_change(uuid, uuid, public.organization_role, public.organization_role, public.membership_status, public.org_tier, public.org_tier, public.membership_status)', 'execute')
     or has_function_privilege('authenticated', 'public.approve_annual_leave_request_atomic(uuid, uuid, uuid, text, text, numeric)', 'execute')
     or not has_function_privilege('service_role', 'public.approve_annual_leave_request_atomic(uuid, uuid, uuid, text, text, numeric)', 'execute')
     or has_function_privilege('authenticated', 'public.join_organization_with_invite_code(uuid, text)', 'execute')
     or has_function_privilege('authenticated', 'public.default_role_for_tier(public.org_tier, text)', 'execute')
     or has_function_privilege('authenticated', 'public.default_team_kind_for_tier(public.org_tier)', 'execute')
     or has_function_privilege('authenticated', 'public.member_employment_type(uuid, uuid, date)', 'execute') then
    raise exception 'j6c-1 stopped: unexpected EXECUTE grants';
  end if;

  -- 비어 있는 search_path(가입 · 연차 승인은 이전처럼 public)
  select count(*) into v_bad
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and p.proname in ('default_role_for_tier', 'default_team_kind_for_tier', 'member_employment_type', 'memberships_fill_role_tier',
                      'memberships_default_team', 'invite_codes_tier_guard', 'apply_membership_change')
    and not coalesce(p.proconfig @> array['search_path=""'], false);
  if v_bad > 0 then
    raise exception 'j6c-1 stopped: % functions without search_path = ''''', v_bad;
  end if;

  -- 트리거 순서: memberships 의 켜진 BEFORE ROW 트리거를 실제로 불리는 순서(이름 바이트 순)로 늘어놓고,
  -- 호환 트리거 → 기본 팀 → 단계 채우기 순으로 서 있는지 본다. 호환 트리거는 INSERT · UPDATE 둘 다에 걸려 있어야 한다.
  -- tgtype 비트: 1 = ROW · 2 = BEFORE · 4 = INSERT · 16 = UPDATE.
  select array_agg(t.tgname::text order by t.tgname::text collate "C") into v_names
  from pg_trigger t
  where t.tgrelid = 'public.memberships'::regclass
    and not t.tgisinternal
    and t.tgenabled <> 'D'
    and (t.tgtype & 3) = 3;
  if coalesce(array_position(v_names, 'memberships_a_fill_role_tier'), 0) = 0
     or coalesce(array_position(v_names, 'memberships_default_team'), 0) = 0
     or coalesce(array_position(v_names, 'memberships_fill_tier'), 0) = 0
     or array_position(v_names, 'memberships_a_fill_role_tier') > array_position(v_names, 'memberships_default_team')
     or array_position(v_names, 'memberships_default_team') > array_position(v_names, 'memberships_fill_tier') then
    raise exception 'j6c-1 stopped: unexpected memberships BEFORE ROW trigger order %', v_names;
  end if;
  if not exists (
    select 1 from pg_trigger t
    where t.tgrelid = 'public.memberships'::regclass
      and t.tgname = 'memberships_a_fill_role_tier'
      and (t.tgtype & 4) = 4 and (t.tgtype & 16) = 16
  ) then
    raise exception 'j6c-1 stopped: memberships_a_fill_role_tier must fire on insert and update';
  end if;
end
$check$;

commit;
