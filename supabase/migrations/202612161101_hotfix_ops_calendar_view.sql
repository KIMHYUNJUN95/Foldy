-- Hotfix 2026-12-11: sales calendar view key (ops_calendar.view).
--
-- Why: after J3 (tier-based capabilities) the manager tier kept ops_calendar.write but lost the
-- sales calendar, because viewing it required ops_admin.access (admin tier only). The calendar is
-- now opened by a separate key given to the admin and manager tiers. Revenue, occupancy, ledger,
-- automation and the Beds24 credit gauge stay on ops_admin.access (admin tier only).
--
-- What (additive only, safe to run twice):
--   1) capability_tiers: ops_calendar.view for admin and manager.
--   2) legacy registry (capability_policies / capability_roles): same shape as the other
--      later-seeded keys (no individual grant / deny, platform bypass on).
--   3) three tables read by the sales calendar through the user session (change history and
--      send log) get one more PERMISSIVE SELECT policy for ops_calendar.view. The existing
--      ops_admin.access policies are not touched (permissive policies are OR-ed).
-- Not touched: has_capability / has_tier_capability, grants, any other table or policy.
--
-- Production order (docs/engineering/07-environment-setup.md, "hotfix sales calendar view"):
--   scripts/dev/hotfix-calview-apply-check.sql (before) -> this file -> same check (after) -> deploy.
--   Apply BEFORE J4 (202612170101).
-- Rollback: scripts/dev/hotfix-calview-rollback.sql.

begin;
set local lock_timeout = '5s';

-- 1) tier rows ---------------------------------------------------------------------------------------
-- >>> capability_tiers additions
insert into public.capability_tiers (capability, tier) values
  ('ops_calendar.view', 'admin'::public.org_tier),
  ('ops_calendar.view', 'manager'::public.org_tier)
on conflict (capability, tier) do nothing;
-- <<< capability_tiers additions

-- 2) legacy registry rows ----------------------------------------------------------------------------
-- >>> j1 capability registry rows
insert into public.capability_policies (capability, individual_grant, individual_deny, platform_bypass) values
  ('ops_calendar.view', false, false, true)
on conflict (capability) do nothing;

insert into public.capability_roles (capability, role) values
  ('ops_calendar.view', 'owner'::public.organization_role),
  ('ops_calendar.view', 'senior_managing_director'::public.organization_role),
  ('ops_calendar.view', 'office_admin'::public.organization_role),
  ('ops_calendar.view', 'cs_staff'::public.organization_role),
  ('ops_calendar.view', 'field_manager'::public.organization_role)
on conflict (capability, role) do nothing;
-- <<< j1 capability registry rows

-- 3) read policies for the sales calendar history tables ------------------------------------------
-- capability_organization_ids() is the existing security definer helper (execute granted to
-- authenticated only), wrapped in (select ...) so it runs once per query.

drop policy if exists "sales calendar viewers can read organization price jobs" on public.beds24_price_jobs;
create policy "sales calendar viewers can read organization price jobs"
on public.beds24_price_jobs
for select
to authenticated
using (
  organization_id = any ((select public.capability_organization_ids('ops_calendar.view'))::uuid[])
);

drop policy if exists "sales calendar viewers can read organization price logs" on public.price_change_logs;
create policy "sales calendar viewers can read organization price logs"
on public.price_change_logs
for select
to authenticated
using (
  organization_id = any ((select public.capability_organization_ids('ops_calendar.view'))::uuid[])
);

drop policy if exists "sales calendar viewers can read organization block logs" on public.beds24_block_logs;
create policy "sales calendar viewers can read organization block logs"
on public.beds24_block_logs
for select
to authenticated
using (
  organization_id = any ((select public.capability_organization_ids('ops_calendar.view'))::uuid[])
);

commit;
