-- 0-G G2 — 운영자(platform_admins) 통과 줄을 RLS 정책에서 뺀다 (g2_people_attendance_policies, 202612090101 뒤에 적용).
-- 근거: docs/engineering/17-appendix/17e-0G.md §4(REMOVE · BREAKGLASS) · §6 G2.
-- 각 정책은 적용 전 pg_policies 의 식을 그대로 다시 만들고, 운영자 갈래(is_platform_admin() · platform_admins 존재 확인)만 지운다.
-- 운영자 갈래만 있던 정책은 지우기만 한다. 비상 접근(has_platform_access)은 G3 에서 붙인다.
-- 되돌리기: 이 파일 이전의 정의는 20261208* 이전 마이그레이션에 있다 — 되돌릴 땐 새 마이그레이션으로 다시 만든다.

begin;
set local lock_timeout = '5s';
set local search_path = public, extensions;

drop policy if exists "users read own open-session reminders" on public.attendance_open_session_reminders;
create policy "users read own open-session reminders" on public.attendance_open_session_reminders
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((user_id = ( SELECT auth.uid() AS uid)))));

drop policy if exists "attendance settings can read qr tokens" on public.attendance_qr_tokens;
create policy "attendance settings can read qr tokens" on public.attendance_qr_tokens
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (has_capability(organization_id, ( SELECT auth.uid() AS uid), 'attendance.settings'::text))));

drop policy if exists "members can read attendance sites" on public.attendance_sites;
create policy "members can read attendance sites" on public.attendance_sites
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))));

drop policy if exists "users can read own trusted devices" on public.attendance_trusted_devices;
create policy "users can read own trusted devices" on public.attendance_trusted_devices
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((user_id = ( SELECT auth.uid() AS uid)) OR has_capability(organization_id, ( SELECT auth.uid() AS uid), 'attendance.settings'::text))));

drop policy if exists "membership_permission_overrides_owner_admin_select" on public.membership_permission_overrides;
create policy "membership_permission_overrides_owner_admin_select" on public.membership_permission_overrides
  as permissive for select to authenticated
  using ((has_org_role(organization_id, ARRAY['owner'::organization_role])));

drop policy if exists "members can read memberships in own organizations" on public.memberships;
create policy "members can read memberships in own organizations" on public.memberships
  as permissive for select to public
  using (((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[]))));

drop policy if exists "recipients can read own notifications" on public.notifications;
create policy "recipients can read own notifications" on public.notifications
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((recipient_user_id = ( SELECT auth.uid() AS uid)))));

drop policy if exists "users can read own profile" on public.profiles;
create policy "users can read own profile" on public.profiles
  as permissive for select to public
  using (((id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
   FROM (memberships own_membership
     JOIN memberships other_membership ON ((own_membership.organization_id = other_membership.organization_id)))
  WHERE ((own_membership.user_id = ( SELECT auth.uid() AS uid)) AND (own_membership.status = 'active'::membership_status) AND (other_membership.user_id = profiles.id) AND (other_membership.status = 'active'::membership_status))))));

drop policy if exists "users can update own profile" on public.profiles;
create policy "users can update own profile" on public.profiles
  as permissive for update to public
  using (((id = ( SELECT auth.uid() AS uid))))
  with check (((id = ( SELECT auth.uid() AS uid))));

commit;
