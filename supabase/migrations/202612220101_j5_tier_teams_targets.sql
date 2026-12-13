-- 0-J J5 (DB): tier change RPC, default team identity, employment-type admin guard, last real admin on operator
-- activation, announcement recipient count and team snapshot (2026-12-11).
-- Reference: docs/engineering/17-appendix/17f-0J-roles.md section 5 "J5 DB result" (J-D3, J-D11, R-J9, R-J18, R-J21).
--
-- Every decision has its own boundary (function, trigger or column) so it can be reverted alone:
--   Decision 4 (default teams)      : teams.default_kind + teams.name_is_default (generated), team_default_name(),
--                                     memberships_default_team() stores default_kind. Section 1.
--   Decision 5 (employment type)    : can_change_employment_type() + trigger employment_type_history_admin_only. Section 2.
--   Decision 8 (R-J21 only)         : trigger platform_admins_keep_real_admin. No "top one" column. Section 3.
--   Tier change (J-D3, R-J18, J-D11): member_management_rank(), tier_change_allowed(), change_member_tier(). Section 4.
--   Decision 6 (recipient count)    : announcement_target_member_matches() is the one target rule;
--                                     is_announcement_target() and count_announcement_recipients() both call it. Section 5.
--   Decision 9 (team snapshot)      : announcements.target_team_snapshot + announcement_team_snapshot(),
--                                     filled by announcements_sync_target(). Section 6.
--
-- Rollback (accident only; run the app rollback first): scripts/dev/0j-j5-rollback.sql.
-- Local role simulation: scripts/dev/0j-j5-role-sim.sql (begin ... rollback).

begin;
set local lock_timeout = '5s';

-- 1. Default teams (decision 4) ---------------------------------------------------------------------
-- teams.kind already exists (not null, field | office) and means the work type of ANY team, including teams users
-- create (J3c cleaning "not applied", J3e work conditions read it). So the "default team" identity is a separate
-- nullable column: default_kind = field | office for the org's built-in team of that kind, null for user-made teams.
-- Display: when name_is_default is true the app shows the localized default name (ko / ja / en dictionary);
-- otherwise it shows teams.name as the user typed it. name_is_default is generated from (default_kind, name), so a
-- rename can never leave a stale flag behind and no write path has to remember to clear it.

-- Used inside the generated column teams.name_is_default. If an API-role write path to teams appears, re-grant
-- EXECUTE to that role (a generated-column expression runs with the writer's privileges).
create or replace function public.team_default_name(p_kind public.team_kind)
returns text
language sql
immutable
set search_path = ''
as $function$
  -- Canonical stored name of the built-in teams (the value existing rows already carry). It is a data key,
  -- never shown raw: the app localizes it while name_is_default is true.
  -- Written as Unicode escapes so no Hangul sits in SQL code (Q9 rule): U&'\D604\C7A5' = the stored field-team name,
  -- U&'\C0AC\BB34\C2E4' = the stored office-team name (the values rows created by 202607140001 already carry).
  select case p_kind when 'field'::public.team_kind then U&'\D604\C7A5' when 'office'::public.team_kind then U&'\C0AC\BB34\C2E4' end
$function$;

-- No API-role execute for authenticated: the app builds the visible name from the i18n dictionary (name_is_default),
-- never from this function. service_role keeps it for server-side checks.
revoke all on function public.team_default_name(public.team_kind) from public, anon, authenticated;
grant execute on function public.team_default_name(public.team_kind) to service_role;

comment on function public.team_default_name(public.team_kind) is
  '0-J J5: canonical stored name of an organization''s built-in team of this kind. Data key only; the app shows a localized label.';

alter table public.teams
  add column if not exists default_kind public.team_kind;

alter table public.teams
  drop constraint if exists teams_default_kind_matches_kind;
alter table public.teams
  add constraint teams_default_kind_matches_kind check (default_kind is null or default_kind = kind);

create unique index if not exists teams_org_default_kind_key
  on public.teams (organization_id, default_kind)
  where default_kind is not null;

-- Backfill: per organization and kind, the oldest team still named exactly the canonical default name becomes the
-- built-in team. Renamed teams are not touched (they keep default_kind null and keep showing their own name).
update public.teams t
set default_kind = t.kind
from (
  select distinct on (x.organization_id, x.kind) x.id
  from public.teams x
  where x.name = public.team_default_name(x.kind)
  order by x.organization_id, x.kind, x.created_at, x.id
) pick
where t.id = pick.id
  and t.default_kind is null
  and not exists (
    select 1 from public.teams d
    where d.organization_id = t.organization_id and d.default_kind = t.kind
  );

alter table public.teams
  add column if not exists name_is_default boolean
  generated always as (default_kind is not null and name = public.team_default_name(default_kind)) stored;

comment on column public.teams.default_kind is
  '0-J J5: field | office when this is the organization''s built-in team of that kind, null for teams users create. At most one per kind.';
comment on column public.teams.name_is_default is
  '0-J J5: generated. True when this built-in team still has its canonical name; the app then shows the localized default name instead of name.';

-- New organizations get their built-in teams lazily from the first membership insert (unchanged trigger timing).
-- The trigger now prefers the built-in team, falls back to any team of that kind (so renamed built-in teams keep
-- being used), and only then creates the built-in team with default_kind set. on conflict makes two concurrent
-- first inserts of the same org converge on one team.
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

-- 2. Employment type is changed by the admin tier only (decision 5) --------------------------------
-- Server: setEmploymentType requires wages.manage (admin tier; an active platform operator member has every key).
-- DB: API roles have no write grant on employment_type_history (service role only) and a trigger checks EVERY write
-- (insert, update, delete) against the acting person:
--   actor = transaction setting foldy.employment_actor (set only by apply_employment_type_change below), else auth.uid().
--   insert            : actor must equal created_by_user_id; with no actor, created_by_user_id is trusted (limit:
--                       a service-key caller can name any admin — documented in 05 / 17f).
--   update / delete   : an actor is required (no fallback; the row's creator is not who is changing it now).
--   the actor must be an active admin-tier member (or active operator member) of the row's org.
-- Why an RPC and not set_config from the app: each supabase-js call is its own HTTP request and transaction, so a
-- setting made by one call is gone before the next. The RPC sets the actor and does insert + delete + close in ONE
-- transaction (the old app did three requests with a best-effort manual undo).
-- Rows removed by an FK cascade (organization deleted) are not checked: pg_trigger_depth() > 1.

create or replace function public.can_change_employment_type(p_org uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.memberships m
    where m.organization_id = p_org
      and m.user_id = p_user
      and m.status = 'active'::public.membership_status
      and (
        m.tier = 'admin'::public.org_tier
        -- same as the app rank (actorRankInOrg): an active platform operator member counts as admin
        or exists (select 1 from public.platform_admins pa where pa.user_id = p_user and pa.is_active = true)
      )
  )
$function$;

revoke all on function public.can_change_employment_type(uuid, uuid) from public, anon, authenticated;
grant execute on function public.can_change_employment_type(uuid, uuid) to service_role;

comment on function public.can_change_employment_type(uuid, uuid) is
  '0-J J5 decision 5: true when p_user may change employment types in p_org (active admin tier member or active platform operator member).';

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

drop trigger if exists employment_type_history_admin_only on public.employment_type_history;
create trigger employment_type_history_admin_only
  before insert or update or delete
  on public.employment_type_history
  for each row execute function public.employment_type_history_admin_only();

-- One transaction for an employment type change, called by the server with the service key (setEmploymentType,
-- dev seed paths). Deletes p_delete_ids (pending future rows), closes p_close_ids at p_close_to, then inserts the new
-- row when p_employment_type is given. Only rows of p_organization_id (and p_user_id when given) are touched.
-- Result jsonb {result: ok | forbidden | invalid, id?, deleted?, closed?}.
create or replace function public.apply_employment_type_change(
  p_actor_user_id uuid,
  p_organization_id uuid,
  p_user_id uuid,
  p_employment_type text default null,
  p_effective_from date default null,
  p_effective_to date default null,
  p_delete_ids uuid[] default '{}',
  p_close_ids uuid[] default '{}',
  p_close_to date default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_id uuid;
  v_deleted integer := 0;
  v_closed integer := 0;
begin
  if p_actor_user_id is null or p_organization_id is null or p_user_id is null then
    return jsonb_build_object('result', 'invalid');
  end if;
  if p_employment_type is not null and p_effective_from is null then
    return jsonb_build_object('result', 'invalid');
  end if;
  if coalesce(cardinality(p_close_ids), 0) > 0 and p_close_to is null then
    return jsonb_build_object('result', 'invalid');
  end if;
  if not public.can_change_employment_type(p_organization_id, p_actor_user_id) then
    return jsonb_build_object('result', 'forbidden');
  end if;

  perform set_config('foldy.employment_actor', p_actor_user_id::text, true);

  if coalesce(cardinality(p_delete_ids), 0) > 0 then
    delete from public.employment_type_history h
     where h.id = any (p_delete_ids)
       and h.organization_id = p_organization_id
       and h.user_id = p_user_id;
    get diagnostics v_deleted = row_count;
  end if;

  if coalesce(cardinality(p_close_ids), 0) > 0 then
    update public.employment_type_history h
       set effective_to = p_close_to
     where h.id = any (p_close_ids)
       and h.organization_id = p_organization_id
       and h.user_id = p_user_id;
    get diagnostics v_closed = row_count;
  end if;

  if p_employment_type is not null then
    insert into public.employment_type_history
      (organization_id, user_id, employment_type, effective_from, effective_to, created_by_user_id)
    values
      (p_organization_id, p_user_id, p_employment_type, p_effective_from, p_effective_to, p_actor_user_id)
    returning id into v_id;
  end if;

  perform set_config('foldy.employment_actor', '', true);
  return jsonb_build_object('result', 'ok', 'id', v_id, 'deleted', v_deleted, 'closed', v_closed);
end;
$function$;

revoke all on function public.apply_employment_type_change(uuid, uuid, uuid, text, date, date, uuid[], uuid[], date)
  from public, anon, authenticated;
grant execute on function public.apply_employment_type_change(uuid, uuid, uuid, text, date, date, uuid[], uuid[], date)
  to service_role;

comment on function public.apply_employment_type_change(uuid, uuid, uuid, text, date, date, uuid[], uuid[], date) is
  '0-J J5 decision 5: one-transaction employment type change as p_actor_user_id (must be an admin of the org). Service role only.';

-- Defense in depth: API roles keep read only (already the case; repeated so a later grant cannot slip in unnoticed).
revoke insert, update, delete, truncate on public.employment_type_history from anon, authenticated;

-- 3. R-J21: turning an account into an active platform operator must not leave an org without a real admin -----
-- Membership changes are already covered by enforce_last_active_owner (J3c, tier-based, operators excluded). The
-- remaining hole was platform_admins: activating the only real admin of an org as an operator made the org's real
-- admin count 0. Same lock (org row, FOR NO KEY UPDATE) and same error name as J3c, so both paths serialize.

create or replace function public.platform_admins_keep_real_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_org uuid;
begin
  if not new.is_active then
    return null;
  end if;
  if tg_op = 'UPDATE' and old.is_active and old.user_id = new.user_id then
    return null;
  end if;
  -- already an active operator through another row: nothing changes for any org
  if exists (
    select 1 from public.platform_admins pa
    where pa.user_id = new.user_id and pa.is_active = true and pa.id <> new.id
  ) then
    return null;
  end if;

  for v_org in
    select m.organization_id
    from public.memberships m
    where m.user_id = new.user_id
      and m.status = 'active'::public.membership_status
      and m.tier = 'admin'::public.org_tier
    order by m.organization_id
  loop
    perform 1 from public.organizations o where o.id = v_org for no key update;
    if not exists (
      select 1
      from public.memberships m
      where m.organization_id = v_org
        and m.tier = 'admin'::public.org_tier
        and m.status = 'active'::public.membership_status
        and not exists (
          select 1 from public.platform_admins pa
          where pa.user_id = m.user_id and pa.is_active = true
        )
    ) then
      raise exception 'last_owner' using errcode = 'P0001';
    end if;
  end loop;
  return null;
end;
$function$;

revoke all on function public.platform_admins_keep_real_admin() from public, anon, authenticated;

drop trigger if exists platform_admins_keep_real_admin on public.platform_admins;
create trigger platform_admins_keep_real_admin
  after insert or update of is_active, user_id
  on public.platform_admins
  for each row execute function public.platform_admins_keep_real_admin();

-- 4. Tier change (J-D3, R-J18, J-D11) --------------------------------------------------------------

-- Management rank of a user in an org (same as src/lib/user-management-gate.ts actorRankInOrg):
-- active member -> its tier, but an active platform operator member is admin; not an active member -> null.
create or replace function public.member_management_rank(p_org uuid, p_user uuid)
returns public.org_tier
language sql
stable
security definer
set search_path = ''
as $function$
  select case
    when exists (select 1 from public.platform_admins pa where pa.user_id = p_user and pa.is_active = true)
      then 'admin'::public.org_tier
    else m.tier
  end
  from public.memberships m
  where m.organization_id = p_org
    and m.user_id = p_user
    and m.status = 'active'::public.membership_status
  limit 1
$function$;

revoke all on function public.member_management_rank(uuid, uuid) from public, anon, authenticated;
grant execute on function public.member_management_rank(uuid, uuid) to service_role;

comment on function public.member_management_rank(uuid, uuid) is
  '0-J J5: management rank (admin | manager | staff | null) of p_user in p_org; active platform operator members rank as admin. Same as actorRankInOrg.';

-- J-D3 ordering: admin changes anyone to anything; manager touches staff only and can only give staff
-- (so a manager can never promote); staff and non-members change nobody.
create or replace function public.tier_change_allowed(
  p_actor_rank public.org_tier,
  p_from public.org_tier,
  p_to public.org_tier
)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select case p_actor_rank
    when 'admin'::public.org_tier then true
    when 'manager'::public.org_tier then p_from = 'staff'::public.org_tier and p_to = 'staff'::public.org_tier
    else false
  end
$function$;

revoke all on function public.tier_change_allowed(public.org_tier, public.org_tier, public.org_tier) from public, anon, authenticated;
grant execute on function public.tier_change_allowed(public.org_tier, public.org_tier, public.org_tier) to service_role;

comment on function public.tier_change_allowed(public.org_tier, public.org_tier, public.org_tier) is
  '0-J J5 J-D3: may an actor of this rank change a member from p_from to p_to. Admin: always. Manager: staff to staff only.';

-- Called by the logged-in user (authenticated JWT); the actor is auth.uid(), never a parameter.
-- Result codes (jsonb {result, tier?, previous_tier?}):
--   ok | no_change | unauthenticated | invalid | forbidden | not_found | self | stale | last_owner
--   stale       = the member's tier is no longer p_expected_tier ("someone changed it first"); tier = current value
--   last_owner  = the change would leave the org with no active, non-operator admin (J3c trigger is the authority)
-- Locks: the target row FOR UPDATE and the actor's own membership row FOR SHARE, always in membership id order
-- (two people changing each other at once cannot deadlock), and the actor's rank is read only AFTER both locks —
-- so an actor demoted by someone else a moment earlier is judged by the new tier, and a demotion of the actor
-- waits until this change commits.
-- On ok an audit_logs row is written in the same transaction: action 'member.tier', feature users,
-- metadata {tier_from, tier_to} (same action family as the app's member.role / member.status).
-- Role is not touched. A later role change still resets the tier to the role default (apply_membership_change, R-J10).
create or replace function public.change_member_tier(
  p_organization_id uuid,
  p_membership_id uuid,
  p_new_tier public.org_tier,
  p_expected_tier public.org_tier
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_actor_mid uuid;
  v_rank public.org_tier;
  v_target public.memberships%rowtype;
begin
  if v_actor is null then
    return jsonb_build_object('result', 'unauthenticated');
  end if;
  if p_organization_id is null or p_membership_id is null or p_new_tier is null or p_expected_tier is null then
    return jsonb_build_object('result', 'invalid');
  end if;

  -- quick gate before taking any lock (re-checked after the locks)
  v_rank := public.member_management_rank(p_organization_id, v_actor);
  if v_rank is null or v_rank = 'staff'::public.org_tier then
    return jsonb_build_object('result', 'forbidden');
  end if;

  select m.id into v_actor_mid
  from public.memberships m
  where m.organization_id = p_organization_id and m.user_id = v_actor;

  if not exists (
    select 1 from public.memberships m where m.id = p_membership_id and m.organization_id = p_organization_id
  ) then
    return jsonb_build_object('result', 'not_found');
  end if;
  if p_membership_id = v_actor_mid then
    return jsonb_build_object('result', 'self');
  end if;

  -- id order: lower id first
  if v_actor_mid < p_membership_id then
    perform 1 from public.memberships m where m.id = v_actor_mid for share;
    select * into v_target from public.memberships m where m.id = p_membership_id for update;
  else
    select * into v_target from public.memberships m where m.id = p_membership_id for update;
    perform 1 from public.memberships m where m.id = v_actor_mid for share;
  end if;
  if v_target.id is null or v_target.organization_id is distinct from p_organization_id then
    return jsonb_build_object('result', 'not_found');
  end if;

  -- rank after the locks: a statement started now sees the actor row as committed
  v_rank := public.member_management_rank(p_organization_id, v_actor);
  if v_rank is null
     or v_rank = 'staff'::public.org_tier
     or not public.has_tier_capability(p_organization_id, v_actor, 'user.manage') then
    return jsonb_build_object('result', 'forbidden');
  end if;

  if v_target.tier is distinct from p_expected_tier then
    return jsonb_build_object('result', 'stale', 'tier', v_target.tier);
  end if;

  if not public.tier_change_allowed(v_rank, v_target.tier, p_new_tier) then
    return jsonb_build_object('result', 'forbidden');
  end if;

  if v_target.tier = p_new_tier then
    return jsonb_build_object('result', 'no_change', 'tier', v_target.tier);
  end if;

  begin
    update public.memberships m
       set tier = p_new_tier
     where m.id = p_membership_id;
  exception when raise_exception then
    if sqlerrm = 'last_owner' then
      return jsonb_build_object('result', 'last_owner', 'tier', v_target.tier);
    end if;
    raise;
  end;

  insert into public.audit_logs (organization_id, actor_user_id, action, feature, target_type, target_id, metadata)
  values (
    p_organization_id, v_actor, 'member.tier', 'users', 'membership', p_membership_id,
    jsonb_build_object('tier_from', v_target.tier, 'tier_to', p_new_tier, 'user_id', v_target.user_id)
  );

  return jsonb_build_object('result', 'ok', 'tier', p_new_tier, 'previous_tier', v_target.tier);
end;
$function$;

revoke all on function public.change_member_tier(uuid, uuid, public.org_tier, public.org_tier) from public, anon, service_role;
grant execute on function public.change_member_tier(uuid, uuid, public.org_tier, public.org_tier) to authenticated;

comment on function public.change_member_tier(uuid, uuid, public.org_tier, public.org_tier) is
  '0-J J5: change a member''s tier as auth.uid(). J-D3 order, R-J18 expected tier (stale), J-D11 last real admin (last_owner), id-ordered row locks, audit member.tier. Returns jsonb {result, tier, previous_tier}.';

-- apply_membership_change (J3, service role, used by setMemberRole / setMemberStatus) now follows the same J-D3
-- rule whenever the tier would change — by p_tier or by a role change that resets the tier to the role default.
-- Before J5 a service-key caller could set any tier. Same signature, grants and results plus 'forbidden'.
-- The actor's rank is member_management_rank(org, p_actor_user_id), read after the same id-ordered locks as
-- change_member_tier. A status-only change (tier kept) is not checked here (the app gate covers it).
-- Tier changes through this path are recorded by the app (member.role with metadata tier_from / tier_to).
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

-- 5. One announcement target rule and the recipient count (decision 6) ---------------------------
-- The predicate body is the J4 is_announcement_target body with auth.uid() replaced by p_user, unchanged otherwise.
-- TS twin: src/lib/announcement-target.ts isAnnouncementTarget (parity: j4-announcement-target-parity.test.ts).

create or replace function public.announcement_target_member_matches(
  p_org uuid,
  p_user uuid,
  p_scope public.announcement_target_scope,
  p_tiers public.org_tier[],
  p_employment_types text[],
  p_team_ids uuid[]
)
returns boolean
language sql
stable
set search_path = ''
as $function$
  select exists (
    select 1
    from public.memberships m
    join public.organizations o on o.id = m.organization_id
    where m.organization_id = p_org
      and m.user_id = p_user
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

revoke all on function public.announcement_target_member_matches(uuid, uuid, public.announcement_target_scope, public.org_tier[], text[], uuid[])
  from public, anon, authenticated;
grant execute on function public.announcement_target_member_matches(uuid, uuid, public.announcement_target_scope, public.org_tier[], text[], uuid[])
  to service_role;

comment on function public.announcement_target_member_matches(uuid, uuid, public.announcement_target_scope, public.org_tier[], text[], uuid[]) is
  '0-J J5: the single announcement target rule for one member (OR inside a dimension, AND across non-empty dimensions). Internal.';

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
  select public.announcement_target_member_matches(
    p_org, (select auth.uid()), p_scope, p_tiers, p_employment_types, p_team_ids
  )
$function$;

-- create or replace keeps the J4 ACL (authenticated, service_role; no anon). Repeated so the file states it.
revoke all on function public.is_announcement_target(uuid, public.announcement_target_scope, public.org_tier[], text[], uuid[])
  from public, anon;
grant execute on function public.is_announcement_target(uuid, public.announcement_target_scope, public.org_tier[], text[], uuid[])
  to authenticated, service_role;

-- Recipient count for the composer: active members matching the target, minus the writer.
-- Logged-in callers need announcement.create or announcement.manage in that org; service role (auth.uid() null) is
-- trusted like has_tier_capability. Other orgs: forbidden (no capability there).
-- Who is left out is decided here, never by a free user id (J5 ⑤ fix 2, 2026-12-13 — a free id could probe one
-- person's tier / employment / team):
--   p_announcement_id null  -> new announcement: leave out the caller (auth.uid(); service role leaves out nobody).
--   p_announcement_id given -> it must be an announcement of p_organization_id (missing / other org: 22023
--                              invalid_announcement); leave out its writer. Someone else's announcement also needs
--                              announcement.manage (or service role), same as who may edit it; else 22023.
create or replace function public.count_announcement_recipients(
  p_organization_id uuid,
  p_target_scope public.announcement_target_scope,
  p_target_tiers public.org_tier[],
  p_target_employment_types text[],
  p_target_team_ids uuid[],
  p_announcement_id uuid default null
)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_exclude uuid := v_actor;
  v_found boolean := false;
begin
  if v_actor is not null
     and not (
       public.has_tier_capability(p_organization_id, v_actor, 'announcement.create')
       or public.has_tier_capability(p_organization_id, v_actor, 'announcement.manage')
     ) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_announcement_id is not null then
    select true, a.created_by_user_id into v_found, v_exclude
    from public.announcements a
    where a.id = p_announcement_id and a.organization_id = p_organization_id;
    if not coalesce(v_found, false) then
      raise exception 'invalid_announcement' using errcode = '22023';
    end if;
    if v_actor is not null
       and v_exclude is distinct from v_actor
       and not public.has_tier_capability(p_organization_id, v_actor, 'announcement.manage') then
      raise exception 'invalid_announcement' using errcode = '22023';
    end if;
  end if;

  return (
    select count(*)::integer
    from public.memberships m
    where m.organization_id = p_organization_id
      and m.status = 'active'::public.membership_status
      and (v_exclude is null or m.user_id <> v_exclude)
      and public.announcement_target_member_matches(
        p_organization_id, m.user_id, p_target_scope,
        coalesce(p_target_tiers, '{}'), coalesce(p_target_employment_types, '{}'), coalesce(p_target_team_ids, '{}')
      )
  );
end;
$function$;

revoke all on function public.count_announcement_recipients(uuid, public.announcement_target_scope, public.org_tier[], text[], uuid[], uuid)
  from public, anon;
grant execute on function public.count_announcement_recipients(uuid, public.announcement_target_scope, public.org_tier[], text[], uuid[], uuid)
  to authenticated, service_role;

comment on function public.count_announcement_recipients(uuid, public.announcement_target_scope, public.org_tier[], text[], uuid[], uuid) is
  '0-J J5 decision 6: number of active members matching an announcement target (same rule as is_announcement_target), minus the caller (new) or the writer of p_announcement_id (same org only). Needs announcement.create or announcement.manage.';

-- 6. Team snapshot on announcements (decision 9, R-J9) ---------------------------------------------
-- target_team_ids keeps ids of deleted teams (no FK, R-J9). target_team_snapshot keeps, per id, the team as it was
-- when the announcement was last saved: [{id, name, kind, default_kind, name_is_default}] in target_team_ids order.
-- The app shows a live team by its live (localized) name and a missing team as "(deleted) <snapshot name>".
-- Written only by the announcements_sync_target trigger; a value sent by a client is replaced.

alter table public.announcements
  add column if not exists target_team_snapshot jsonb not null default '[]'::jsonb;

alter table public.announcements
  drop constraint if exists announcements_target_team_snapshot_array;
alter table public.announcements
  add constraint announcements_target_team_snapshot_array check (jsonb_typeof(target_team_snapshot) = 'array');

comment on column public.announcements.target_team_snapshot is
  '0-J J5: [{id, name, kind, default_kind, name_is_default}] of target_team_ids at the last save. Deleted teams keep their last known entry. Trigger-maintained.';

-- Live team of the same org -> fresh entry; otherwise the previous entry for that id (team deleted since);
-- otherwise nothing (no name was ever known).
create or replace function public.announcement_team_snapshot(p_org uuid, p_team_ids uuid[], p_previous jsonb)
returns jsonb
language sql
stable
set search_path = ''
as $function$
  select coalesce(jsonb_agg(s.item order by s.ord), '[]'::jsonb)
  from (
    select u.ord,
           coalesce(
             (
               select jsonb_build_object(
                 'id', t.id, 'name', t.name, 'kind', t.kind,
                 'default_kind', t.default_kind, 'name_is_default', t.name_is_default
               )
               from public.teams t
               where t.id = u.tid and t.organization_id = p_org
             ),
             (
               select e
               from jsonb_array_elements(
                 case when jsonb_typeof(p_previous) = 'array' then p_previous else '[]'::jsonb end
               ) as e
               where e ->> 'id' = u.tid::text
               limit 1
             )
           ) as item
    from unnest(coalesce(p_team_ids, '{}'::uuid[])) with ordinality as u(tid, ord)
  ) s
  where s.item is not null
$function$;

-- Internal: only announcements_sync_target (an invoker trigger) calls it, and announcements are written by the
-- server with the service key (API roles have no write grant on announcements). No authenticated execute.
revoke all on function public.announcement_team_snapshot(uuid, uuid[], jsonb) from public, anon, authenticated;
grant execute on function public.announcement_team_snapshot(uuid, uuid[], jsonb) to service_role;

comment on function public.announcement_team_snapshot(uuid, uuid[], jsonb) is
  '0-J J5: snapshot entries for target team ids (live team, else previous entry, else omitted). Used by announcements_sync_target.';

-- Same J4 trigger function plus: (c) the snapshot, (d) only ids that are NEW in this write must be live teams of
-- the org, so re-saving an announcement whose team was deleted keeps working (R-J9).
-- SECURITY INVOKER trigger: it calls announcement_team_snapshot, which only service_role may execute. Announcements are
-- written by the service key today; if an API-role write path appears, re-grant EXECUTE on announcement_team_snapshot.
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
    where (tg_op = 'INSERT' or not (tid = any (coalesce(old.target_team_ids, '{}'::uuid[]))))
      and not exists (
        select 1 from public.teams t where t.id = tid and t.organization_id = new.organization_id
      )
  ) then
    raise exception 'announcement target team must belong to the same organization'
      using errcode = '23514';
  end if;

  new.target_team_snapshot := public.announcement_team_snapshot(
    new.organization_id,
    new.target_team_ids,
    case when tg_op = 'UPDATE' then old.target_team_snapshot else '[]'::jsonb end
  );

  return new;
end
$function$;

revoke all on function public.announcements_sync_target() from public, anon, authenticated;

drop trigger if exists announcements_sync_target on public.announcements;
create trigger announcements_sync_target
  before insert or update of target_scope, target_roles, target_tiers, target_employment_types, target_team_ids,
    target_team_snapshot, organization_id
  on public.announcements
  for each row execute function public.announcements_sync_target();

-- Backfill: rows with team targets get a snapshot of their live teams (deleted ids are omitted: no name known).
-- updated_at is left untouched (same pause as J4).
do $pause$
begin
  if exists (
    select 1 from pg_trigger
    where tgrelid = 'public.announcements'::regclass and tgname = 'announcements_set_updated_at' and not tgisinternal
  ) then
    execute 'alter table public.announcements disable trigger announcements_set_updated_at';
  end if;
end
$pause$;

update public.announcements a
set target_team_snapshot = public.announcement_team_snapshot(a.organization_id, a.target_team_ids, '[]'::jsonb)
where cardinality(a.target_team_ids) > 0;

do $resume$
begin
  if exists (
    select 1 from pg_trigger
    where tgrelid = 'public.announcements'::regclass and tgname = 'announcements_set_updated_at' and not tgisinternal
  ) then
    execute 'alter table public.announcements enable trigger announcements_set_updated_at';
  end if;
end
$resume$;

-- 7. Final checks (stop the transaction instead of leaving a half state) ------------------------------
do $check$
declare
  v_bad integer;
begin
  -- at most one built-in team per org and kind (also enforced by the unique index)
  select count(*) into v_bad from (
    select organization_id, default_kind from public.teams where default_kind is not null
    group by 1, 2 having count(*) > 1
  ) d;
  if v_bad > 0 then
    raise exception 'J5 stopped: % duplicate built-in teams', v_bad;
  end if;

  -- every announcement with team targets has a snapshot array
  select count(*) into v_bad
  from public.announcements a
  where cardinality(a.target_team_ids) > 0 and jsonb_typeof(a.target_team_snapshot) <> 'array';
  if v_bad > 0 then
    raise exception 'J5 stopped: % announcements without a team snapshot', v_bad;
  end if;

  -- new functions: fixed empty search_path
  select count(*) into v_bad
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and p.proname in (
      'team_default_name', 'memberships_default_team', 'can_change_employment_type', 'employment_type_history_admin_only',
      'platform_admins_keep_real_admin', 'member_management_rank', 'tier_change_allowed', 'change_member_tier',
      'apply_membership_change', 'apply_employment_type_change',
      'announcement_target_member_matches', 'is_announcement_target', 'count_announcement_recipients',
      'announcement_team_snapshot', 'announcements_sync_target'
    )
    and not coalesce(p.proconfig @> array['search_path=""'], false);
  if v_bad > 0 then
    raise exception 'J5 stopped: % J5 functions without search_path = ''''', v_bad;
  end if;

  -- anon cannot run the tier change or the count; authenticated can
  if has_function_privilege('anon', 'public.change_member_tier(uuid, uuid, public.org_tier, public.org_tier)', 'execute')
     or has_function_privilege('anon', 'public.count_announcement_recipients(uuid, public.announcement_target_scope, public.org_tier[], text[], uuid[], uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.change_member_tier(uuid, uuid, public.org_tier, public.org_tier)', 'execute') then
    raise exception 'J5 stopped: unexpected EXECUTE grants on change_member_tier / count_announcement_recipients';
  end if;
end
$check$;

commit;
