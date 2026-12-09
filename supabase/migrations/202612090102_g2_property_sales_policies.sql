-- 0-G G2 — 운영자(platform_admins) 통과 줄을 RLS 정책에서 뺀다 (g2_property_sales_policies, 202612090101 뒤에 적용).
-- 근거: docs/engineering/17-appendix/17e-0G.md §4(REMOVE · BREAKGLASS) · §6 G2.
-- 각 정책은 적용 전 pg_policies 의 식을 그대로 다시 만들고, 운영자 갈래(is_platform_admin() · platform_admins 존재 확인)만 지운다.
-- 운영자 갈래만 있던 정책은 지우기만 한다. 비상 접근(has_platform_access)은 G3 에서 붙인다.
-- 되돌리기: 이 파일 이전의 정의는 20261208* 이전 마이그레이션에 있다 — 되돌릴 땐 새 마이그레이션으로 다시 만든다.

begin;
set local lock_timeout = '5s';
set local search_path = public, extensions;

drop policy if exists "platform admins can manage building links" on public.building_listing_links;
-- (운영자 전용 정책 — 다시 만들지 않는다)

drop policy if exists "members can read organization properties" on public.properties;
create policy "members can read organization properties" on public.properties
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))));

drop policy if exists "platform admins can manage properties" on public.properties;
-- (운영자 전용 정책 — 다시 만들지 않는다)

drop policy if exists "admin members can delete property operation infos" on public.property_operation_infos;
create policy "admin members can delete property operation infos" on public.property_operation_infos
  as permissive for delete to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (has_capability(organization_id, ( SELECT auth.uid() AS uid), 'property_info.edit'::text))));

drop policy if exists "admin members can insert property operation infos" on public.property_operation_infos;
create policy "admin members can insert property operation infos" on public.property_operation_infos
  as permissive for insert to public
  with check (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (has_capability(organization_id, ( SELECT auth.uid() AS uid), 'property_info.edit'::text))));

drop policy if exists "admin members can update property operation infos" on public.property_operation_infos;
create policy "admin members can update property operation infos" on public.property_operation_infos
  as permissive for update to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (has_capability(organization_id, ( SELECT auth.uid() AS uid), 'property_info.edit'::text))))
  with check (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (has_capability(organization_id, ( SELECT auth.uid() AS uid), 'property_info.edit'::text))));

drop policy if exists "members can read property operation infos" on public.property_operation_infos;
create policy "members can read property operation infos" on public.property_operation_infos
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))));

drop policy if exists "active members can read reservation internal notes" on public.reservation_internal_notes;
create policy "active members can read reservation internal notes" on public.reservation_internal_notes
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))));

drop policy if exists "admin members can delete reservation internal notes" on public.reservation_internal_notes;
create policy "admin members can delete reservation internal notes" on public.reservation_internal_notes
  as permissive for delete to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (has_capability(organization_id, ( SELECT auth.uid() AS uid), 'admin_web.access'::text))));

drop policy if exists "admin members can insert reservation internal notes" on public.reservation_internal_notes;
create policy "admin members can insert reservation internal notes" on public.reservation_internal_notes
  as permissive for insert to public
  with check (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (updated_by_user_id = ( SELECT auth.uid() AS uid)) AND (has_capability(organization_id, ( SELECT auth.uid() AS uid), 'admin_web.access'::text))));

drop policy if exists "admin members can update reservation internal notes" on public.reservation_internal_notes;
create policy "admin members can update reservation internal notes" on public.reservation_internal_notes
  as permissive for update to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (has_capability(organization_id, ( SELECT auth.uid() AS uid), 'admin_web.access'::text))))
  with check (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (updated_by_user_id = ( SELECT auth.uid() AS uid)) AND (has_capability(organization_id, ( SELECT auth.uid() AS uid), 'admin_web.access'::text))));

drop policy if exists "members can read organization reservations" on public.reservations;
create policy "members can read organization reservations" on public.reservations
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))));

drop policy if exists "platform admins can manage reservations" on public.reservations;
-- (운영자 전용 정책 — 다시 만들지 않는다)

drop policy if exists "members can read organization room block snapshots" on public.room_block_snapshots;
create policy "members can read organization room block snapshots" on public.room_block_snapshots
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))));

drop policy if exists "platform admins can manage room block snapshots" on public.room_block_snapshots;
-- (운영자 전용 정책 — 다시 만들지 않는다)

drop policy if exists "members can read organization room blocks" on public.room_blocks;
create policy "members can read organization room blocks" on public.room_blocks
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))));

drop policy if exists "platform admins can manage room blocks" on public.room_blocks;
-- (운영자 전용 정책 — 다시 만들지 않는다)

drop policy if exists "members can read organization room rates" on public.room_daily_rates;
create policy "members can read organization room rates" on public.room_daily_rates
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))));

drop policy if exists "platform admins can manage room rates" on public.room_daily_rates;
-- (운영자 전용 정책 — 다시 만들지 않는다)

drop policy if exists "platform admins can manage manual buildings" on public.room_link_buildings;
-- (운영자 전용 정책 — 다시 만들지 않는다)

drop policy if exists "platform admins can manage manual rooms" on public.room_link_rooms;
-- (운영자 전용 정책 — 다시 만들지 않는다)

drop policy if exists "platform admins can manage room links" on public.room_listing_links;
-- (운영자 전용 정책 — 다시 만들지 않는다)

drop policy if exists "members can read organization rooms" on public.rooms;
create policy "members can read organization rooms" on public.rooms
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))));

drop policy if exists "platform admins can manage rooms" on public.rooms;
-- (운영자 전용 정책 — 다시 만들지 않는다)

commit;
