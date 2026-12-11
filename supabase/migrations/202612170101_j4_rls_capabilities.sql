-- 0-J J4: live RLS policies stop reading organization roles (2026-12-11).
-- Reference: docs/engineering/17-appendix/17f-0J-roles.md section 3-4 and section 5 "J4 result".
--
-- Before this migration, 9 live policies read memberships.role, announcements.target_roles or has_org_role:
--   * 6 announcement policies (read, comment read, comment insert, popup insert, popup update, read-receipt insert)
--     matched the reader's role against announcements.target_roles.
--   * 2 request-images storage policies passed m.role to request_image_folder_allows (the role argument was ignored).
--   * organizations "owners can update organization" allowed UPDATE through the REST API for the owner role.
--
-- After:
--   * Announcements are targeted by tier, employment type and team (new columns target_tiers,
--     target_employment_types, target_team_ids). One rule, OR inside a dimension and AND across non-empty
--     dimensions, lives in public.is_announcement_target and in src/lib/announcement-target.ts.
--     target_roles stays for now (expand step; it is dropped in J6) and past rows are backfilled from it.
--   * Storage policies call request_image_folder_open(folder) which takes no role.
--   * The organizations UPDATE policy is dropped. The app only changes organizations with the service role
--     (src/app/admin/settings/actions.ts, platform operators only), so no client path is lost.
--
-- Backfill safety: for every published or draft announcement the old recipient set
-- (target_scope = everyone, or the member's role in target_roles) is compared with the new one. If any active member
-- would gain or lose an announcement the migration stops, unless the operator ran
-- `set foldy.j4_accept_announcement_diffs = 'on'` after reviewing scripts/dev/0j-j4-apply-check.sql.
-- Archived announcements are not compared (nobody reads them through the targeting policies).
--
-- Empty target_roles: the old check (target_scope = everyone, or target_scope = roles with at least one role)
-- made an empty list possible only together with target_scope = everyone, which meant every active member.
-- Those rows keep target_scope = everyone and empty new columns, so they still reach every active member.
-- A targeted row with an empty list (old meaning: nobody) can only exist if the old check was missing; the
-- migration stops on such a row instead of guessing.
--
-- Role references that remain (listed in the J4 guard, removed in J6): the mapping functions
-- announcement_target_*_from_roles, the employment-type fallback in member_employment_type, and the
-- compatibility trigger that fills the new columns while older app builds still write only target_roles.
--
-- Rollback: scripts/dev/0j-j4-rollback.sql.

begin;
set local lock_timeout = '5s';

-- 1. New target columns -----------------------------------------------------------------------------

alter table public.announcements
  add column if not exists target_tiers public.org_tier[] not null default '{}',
  add column if not exists target_employment_types text[] not null default '{}',
  add column if not exists target_team_ids uuid[] not null default '{}';

alter table public.announcements
  drop constraint if exists announcements_target_employment_types_check;
alter table public.announcements
  add constraint announcements_target_employment_types_check
  check (target_employment_types <@ array['hourly', 'salaried']::text[]);

comment on column public.announcements.target_tiers is
  '0-J J4: target tiers (OR inside). Empty = no tier restriction. Used when target_scope = roles.';
comment on column public.announcements.target_employment_types is
  '0-J J4: target employment types hourly/salaried on the reader''s org-local today (OR inside). Empty = no restriction.';
comment on column public.announcements.target_team_ids is
  '0-J J4: target team ids of the same organization (OR inside). Empty = no restriction.';
comment on column public.announcements.target_roles is
  'Deprecated by 0-J J4 (kept for rollback and older app builds). Dropped in J6.';

-- 2. Mapping from the old role list (same rule as announcementTargetFromRoles in TS) ---------------

create or replace function public.announcement_target_tiers_from_roles(p_roles public.organization_role[])
returns public.org_tier[]
language sql
immutable
set search_path = ''
as $function$
  select coalesce(array_agg(t.tier order by t.tier), '{}'::public.org_tier[])
  from (
    select distinct public.default_tier_for_role(r) as tier
    from unnest(coalesce(p_roles, '{}'::public.organization_role[])) as r
  ) t
$function$;

create or replace function public.announcement_target_employment_from_roles(p_roles public.organization_role[])
returns text[]
language sql
immutable
set search_path = ''
as $function$
  select case
    when coalesce(cardinality(p_roles), 0) = 0 then '{}'::text[]
    when exists (
      select 1 from unnest(p_roles) as r where public.default_tier_for_role(r) <> 'staff'::public.org_tier
    ) then '{}'::text[]
    when 'part_time_staff'::public.organization_role = any (p_roles)
      and exists (select 1 from unnest(p_roles) as r where r <> 'part_time_staff'::public.organization_role)
      then '{}'::text[]
    when 'part_time_staff'::public.organization_role = any (p_roles) then array['hourly']::text[]
    else array['salaried']::text[]
  end
$function$;

-- authenticated keeps execute: the invoker-rights compatibility trigger calls them when a member's insert or update
-- writes only target_roles (older app builds).
revoke all on function public.announcement_target_tiers_from_roles(public.organization_role[]) from public, anon;
revoke all on function public.announcement_target_employment_from_roles(public.organization_role[]) from public, anon;
grant execute on function public.announcement_target_tiers_from_roles(public.organization_role[]) to authenticated, service_role;
grant execute on function public.announcement_target_employment_from_roles(public.organization_role[]) to authenticated, service_role;

comment on function public.announcement_target_tiers_from_roles(public.organization_role[]) is
  '0-J J4: old target_roles -> target_tiers (default tier of each role). Parity with TS via md5 in scripts/dev/0j-j4-guard-sim.sql. Dropped in J6.';
comment on function public.announcement_target_employment_from_roles(public.organization_role[]) is
  '0-J J4: old target_roles -> target_employment_types (only when every role is staff tier and only one side is picked). Dropped in J6.';

-- 3. Employment type of a member on a date (same rule as resolveEmploymentType in TS) -------------
-- Invoker rights and no execute grant for API roles: only called from is_announcement_target.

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

-- 4. Is the current user a target of an announcement? --------------------------------------------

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

-- No execute for anon. The announcement policies are granted to public, so an anon query on these tables fails
-- with 42501 (insufficient privilege). That is unchanged from before J4: the same policies already call
-- platform_access_organization_ids / has_active_membership, which anon cannot execute.
revoke all on function public.is_announcement_target(uuid, public.announcement_target_scope, public.org_tier[], text[], uuid[])
  from public, anon;
grant execute on function public.is_announcement_target(uuid, public.announcement_target_scope, public.org_tier[], text[], uuid[])
  to authenticated, service_role;

comment on function public.is_announcement_target(uuid, public.announcement_target_scope, public.org_tier[], text[], uuid[]) is
  '0-J J4: true when auth.uid() is an active member of p_org matching the target (OR inside a dimension, AND across non-empty dimensions). Same rule as src/lib/announcement-target.ts.';

-- 5. Compatibility and validation trigger ---------------------------------------------------------
-- (a) Older app builds write only target_roles: fill the new columns from it (removed in J6).
-- (b) target_team_ids must belong to the same organization.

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

-- 6. Backfill past targeted announcements (updated_at is left untouched) ---------------------------

-- A targeted row with an empty role list would mean "nobody" under the old policies and cannot be expressed in
-- the new columns (all empty = rejected by the new check). The old check made it impossible; stop if one exists.
do $empty$
declare
  v_rows integer;
begin
  select count(*) into v_rows
  from public.announcements a
  where a.target_scope = 'roles'::public.announcement_target_scope
    and coalesce(cardinality(a.target_roles), 0) = 0
    and cardinality(a.target_tiers) = 0
    and cardinality(a.target_employment_types) = 0
    and cardinality(a.target_team_ids) = 0;
  if v_rows > 0 then
    raise exception 'J4 stopped: % targeted announcements have an empty target_roles list (old meaning: nobody). Fix them first.', v_rows;
  end if;
end
$empty$;

-- The updated_at trigger is paused only when it exists (it is created by an earlier migration).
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
set target_tiers = public.announcement_target_tiers_from_roles(a.target_roles),
    target_employment_types = public.announcement_target_employment_from_roles(a.target_roles),
    target_team_ids = '{}'::uuid[]
where a.target_scope = 'roles'::public.announcement_target_scope
  and cardinality(a.target_tiers) = 0
  and cardinality(a.target_employment_types) = 0
  and cardinality(a.target_team_ids) = 0;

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

-- 7. Recipient diff check: old match vs new target for published and draft announcements ----------
-- Old match = target_scope everyone, or the member's role in target_roles (the pre-J4 policy predicate).
-- New match = the is_announcement_target rule on the stored columns. Drafts are compared too: they are read
-- through the same targeting rule once published.

do $check$
declare
  v_diffs integer;
  v_announcements integer;
  v_draft_diffs integer;
begin
  select count(*), count(distinct x.announcement_id), count(*) filter (where x.status = 'draft'::public.announcement_status)
    into v_diffs, v_announcements, v_draft_diffs
  from (
    select a.id as announcement_id, a.status, m.user_id,
      (
        a.target_scope = 'everyone'::public.announcement_target_scope
        or m.role = any (a.target_roles)
      ) as old_match,
      (
        a.target_scope = 'everyone'::public.announcement_target_scope
        or (
          cardinality(a.target_tiers) + cardinality(a.target_employment_types) + cardinality(a.target_team_ids) > 0
          and (cardinality(a.target_tiers) = 0 or m.tier = any (a.target_tiers))
          and (
            cardinality(a.target_employment_types) = 0
            or public.member_employment_type(a.organization_id, m.user_id, (now() at time zone o.timezone)::date)
              = any (a.target_employment_types)
          )
          and (cardinality(a.target_team_ids) = 0 or m.team_id = any (a.target_team_ids))
        )
      ) as new_match
    from public.announcements a
    join public.organizations o on o.id = a.organization_id
    join public.memberships m on m.organization_id = a.organization_id and m.status = 'active'::public.membership_status
    where a.status in ('published'::public.announcement_status, 'draft'::public.announcement_status)
  ) x
  where x.old_match is distinct from x.new_match;

  raise notice 'J4 announcement recipient diffs: % member rows across % announcements (% on drafts)',
    v_diffs, v_announcements, v_draft_diffs;

  if v_diffs > 0 and coalesce(current_setting('foldy.j4_accept_announcement_diffs', true), '') <> 'on' then
    raise exception 'J4 stopped: % announcement recipient rows would change (% announcements, % rows on drafts). Review scripts/dev/0j-j4-apply-check.sql, then set foldy.j4_accept_announcement_diffs = on to accept.', v_diffs, v_announcements, v_draft_diffs;
  end if;
end
$check$;

-- 8. Replace the old target check -----------------------------------------------------------------

-- The old check is found by its definition (it reads target_roles), not by its generated name.
do $drop_old$
declare
  v_name text;
begin
  for v_name in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.announcements'::regclass
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ~ 'target_roles'
  loop
    execute format('alter table public.announcements drop constraint %I', v_name);
  end loop;
end
$drop_old$;
alter table public.announcements drop constraint if exists announcements_target_check;
alter table public.announcements
  add constraint announcements_target_check
  check (
    target_scope = 'everyone'::public.announcement_target_scope
    or (
      target_scope = 'roles'::public.announcement_target_scope
      and cardinality(target_tiers) + cardinality(target_employment_types) + cardinality(target_team_ids) > 0
    )
  );

-- 9. Announcement policies: role match -> is_announcement_target (other conditions unchanged) --------

drop policy if exists "members can read announcements" on public.announcements;
create policy "members can read announcements" on public.announcements
  as permissive for select to public
  using (
    (
      organization_id = any ((select public.current_user_active_organization_ids())::uuid[])
      and (
        (
          status = 'published'::public.announcement_status
          and (
            target_scope = 'everyone'::public.announcement_target_scope
            or public.is_announcement_target(organization_id, target_scope, target_tiers, target_employment_types, target_team_ids)
          )
        )
        or (
          status <> 'published'::public.announcement_status
          and (
            created_by_user_id = (select auth.uid())
            or public.has_capability(organization_id, (select auth.uid()), 'announcement.manage')
          )
        )
      )
    )
    or organization_id = any ((select public.platform_access_organization_ids())::uuid[])
  );

drop policy if exists "members can read visible announcement comments" on public.announcement_comments;
create policy "members can read visible announcement comments" on public.announcement_comments
  as permissive for select to public
  using (
    (
      deleted_at is null
      and exists (
        select 1
        from public.announcements a
        where a.id = announcement_comments.announcement_id
          and a.organization_id = announcement_comments.organization_id
          and a.organization_id = any ((select public.current_user_active_organization_ids())::uuid[])
          and (
            (
              a.status = 'published'::public.announcement_status
              and (
                a.target_scope = 'everyone'::public.announcement_target_scope
                or public.is_announcement_target(a.organization_id, a.target_scope, a.target_tiers, a.target_employment_types, a.target_team_ids)
              )
            )
            or (
              a.status <> 'published'::public.announcement_status
              and (
                a.created_by_user_id = (select auth.uid())
                or public.has_capability(a.organization_id, (select auth.uid()), 'announcement.manage')
              )
            )
          )
      )
    )
    or organization_id = any ((select public.platform_access_organization_ids())::uuid[])
  );

drop policy if exists "targeted members can create announcement comments" on public.announcement_comments;
create policy "targeted members can create announcement comments" on public.announcement_comments
  as permissive for insert to public
  with check (
    deleted_at is null
    and (select auth.uid()) = user_id
    and exists (
      select 1
      from public.announcements a
      where a.id = announcement_comments.announcement_id
        and a.organization_id = announcement_comments.organization_id
        and a.status = 'published'::public.announcement_status
        and a.allow_comments = true
        and public.has_active_membership(a.organization_id)
        and (
          a.target_scope = 'everyone'::public.announcement_target_scope
          or public.is_announcement_target(a.organization_id, a.target_scope, a.target_tiers, a.target_employment_types, a.target_team_ids)
        )
    )
  );

drop policy if exists "users can insert their own popup dismissals" on public.announcement_popup_dismissals;
create policy "users can insert their own popup dismissals" on public.announcement_popup_dismissals
  as permissive for insert to public
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.announcements a
      where a.id = announcement_popup_dismissals.announcement_id
        and a.organization_id = announcement_popup_dismissals.organization_id
        and a.status = 'published'::public.announcement_status
        and a.show_popup_on_app_open = true
        and public.has_active_membership(a.organization_id)
        and (
          a.target_scope = 'everyone'::public.announcement_target_scope
          or public.is_announcement_target(a.organization_id, a.target_scope, a.target_tiers, a.target_employment_types, a.target_team_ids)
        )
    )
  );

drop policy if exists "users can update their own popup dismissals" on public.announcement_popup_dismissals;
create policy "users can update their own popup dismissals" on public.announcement_popup_dismissals
  as permissive for update to public
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.announcements a
      where a.id = announcement_popup_dismissals.announcement_id
        and a.organization_id = announcement_popup_dismissals.organization_id
        and a.status = 'published'::public.announcement_status
        and a.show_popup_on_app_open = true
        and public.has_active_membership(a.organization_id)
        and (
          a.target_scope = 'everyone'::public.announcement_target_scope
          or public.is_announcement_target(a.organization_id, a.target_scope, a.target_tiers, a.target_employment_types, a.target_team_ids)
        )
    )
  );

drop policy if exists "users can insert their own announcement reads" on public.announcement_reads;
create policy "users can insert their own announcement reads" on public.announcement_reads
  as permissive for insert to public
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.announcements a
      where a.id = announcement_reads.announcement_id
        and a.organization_id = announcement_reads.organization_id
        and a.status = 'published'::public.announcement_status
        and public.has_active_membership(a.organization_id)
        and (
          a.target_scope = 'everyone'::public.announcement_target_scope
          or public.is_announcement_target(a.organization_id, a.target_scope, a.target_tiers, a.target_employment_types, a.target_team_ids)
        )
    )
  );

-- 10. Storage request-images: folder check without a role argument ---------------------------------
-- Same folder list as request_image_folder_allows and src/lib/request-image-folders.ts.

create or replace function public.request_image_folder_open(p_folder text)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when p_folder = any (array[
      'lost-items', 'lost-found-handling', 'maintenance-reports', 'maintenance-resolutions', 'order-images', 'linen-returns',
      'suggestion-images', 'attendance-corrections', 'board-posts', 'board-comments',
      'task-images', 'task-update-images'
    ]) then true
    else false
  end
$$;

revoke all on function public.request_image_folder_open(text) from public, anon;
grant execute on function public.request_image_folder_open(text) to authenticated, service_role;

comment on function public.request_image_folder_open(text) is
  '0-J J4: request-images folders any active member may write. Replaces request_image_folder_allows(folder, role); the old function stays until J6.';

drop policy if exists "org members can upload request images" on storage.objects;
create policy "org members can upload request images" on storage.objects
  as permissive for insert to authenticated
  with check (
    bucket_id = 'request-images'
    and array_length(string_to_array(name, '/'), 1) = 4
    and split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and split_part(name, '/', 3) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and char_length(split_part(name, '/', 4)) between 3 and 160
    and split_part(name, '/', 4) ~ '^[A-Za-z0-9][A-Za-z0-9_.-]*[A-Za-z0-9]$'
    and exists (
      select 1
      from public.memberships m
      where m.organization_id::text = split_part(objects.name, '/', 1)
        and m.user_id = (select auth.uid())
        and m.status = 'active'::public.membership_status
        and public.request_image_folder_open(split_part(objects.name, '/', 2))
    )
  );

drop policy if exists "org members can delete request images" on storage.objects;
create policy "org members can delete request images" on storage.objects
  as permissive for delete to authenticated
  using (
    bucket_id = 'request-images'
    and array_length(string_to_array(name, '/'), 1) = 4
    and split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and split_part(name, '/', 3) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (
      select 1
      from public.memberships m
      where m.organization_id::text = split_part(objects.name, '/', 1)
        and m.user_id = (select auth.uid())
        and m.status = 'active'::public.membership_status
        and public.request_image_folder_open(split_part(objects.name, '/', 2))
    )
    and (
      owner_id = ((select auth.uid()))::text
      or public.has_capability(
        case
          when split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            then split_part(name, '/', 1)::uuid
          else null::uuid
        end,
        (select auth.uid()),
        case when split_part(name, '/', 2) = 'linen-returns' then 'linen.manage' else 'request.delete_any' end
      )
    )
  );

-- 11. organizations: no direct UPDATE through the API ---------------------------------------------
-- Company settings are changed by server actions with the service role (platform operators only).

drop policy if exists "owners can update organization" on public.organizations;

commit;
