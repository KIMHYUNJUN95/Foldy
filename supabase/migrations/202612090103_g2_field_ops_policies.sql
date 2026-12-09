-- 0-G G2 — 운영자(platform_admins) 통과 줄을 RLS 정책에서 뺀다 (g2_field_ops_policies, 202612090101 뒤에 적용).
-- 근거: docs/engineering/17-appendix/17e-0G.md §4(REMOVE · BREAKGLASS) · §6 G2.
-- 각 정책은 적용 전 pg_policies 의 식을 그대로 다시 만들고, 운영자 갈래(is_platform_admin() · platform_admins 존재 확인)만 지운다.
-- 운영자 갈래만 있던 정책은 지우기만 한다. 비상 접근(has_platform_access)은 G3 에서 붙인다.
-- 되돌리기: 이 파일 이전의 정의는 20261208* 이전 마이그레이션에 있다 — 되돌릴 땐 새 마이그레이션으로 다시 만든다.

begin;
set local lock_timeout = '5s';
set local search_path = public, extensions;

drop policy if exists "field members can start own cleaning sessions" on public.cleaning_sessions;
create policy "field members can start own cleaning sessions" on public.cleaning_sessions
  as permissive for insert to public
  with check (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (staff_user_id = ( SELECT auth.uid() AS uid)) AND (status = 'in_progress'::cleaning_status) AND (completed_at IS NULL) AND (duration_seconds IS NULL) AND (has_capability(organization_id, ( SELECT auth.uid() AS uid), 'cleaning.work'::text))));

drop policy if exists "members can read relevant cleaning sessions" on public.cleaning_sessions;
create policy "members can read relevant cleaning sessions" on public.cleaning_sessions
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((staff_user_id = ( SELECT auth.uid() AS uid)) OR has_capability(organization_id, ( SELECT auth.uid() AS uid), 'cleaning.read_all'::text))));

drop policy if exists "staff can complete own active cleaning sessions" on public.cleaning_sessions;
create policy "staff can complete own active cleaning sessions" on public.cleaning_sessions
  as permissive for update to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (staff_user_id = ( SELECT auth.uid() AS uid)) AND (status = 'in_progress'::cleaning_status)))
  with check (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (staff_user_id = ( SELECT auth.uid() AS uid)) AND (status = ANY (ARRAY['completed'::cleaning_status, 'cancelled'::cleaning_status])) AND (completed_at IS NOT NULL) AND (duration_seconds IS NOT NULL) AND (has_capability(organization_id, ( SELECT auth.uid() AS uid), 'cleaning.work'::text))));

drop policy if exists "complaint comments: active members or platform admins can read" on public.complaint_comments;
create policy "complaint comments: active members or platform admins can read" on public.complaint_comments
  as permissive for select to public
  using (((deleted_at IS NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))));

drop policy if exists "customer complaints: active members or platform admins can read" on public.customer_complaints;
create policy "customer complaints: active members or platform admins can read" on public.customer_complaints
  as permissive for select to public
  using (((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[]))));

drop policy if exists "external reviews: active members or platform admins can read" on public.external_reviews;
create policy "external reviews: active members or platform admins can read" on public.external_reviews
  as permissive for select to public
  using (((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[]))));

drop policy if exists "admins can manage linen items" on public.linen_items;
create policy "admins can manage linen items" on public.linen_items
  as permissive for all to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (has_capability(organization_id, ( SELECT auth.uid() AS uid), 'linen.manage'::text))))
  with check (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (has_capability(organization_id, ( SELECT auth.uid() AS uid), 'linen.manage'::text))));

drop policy if exists "members can read organization linen items" on public.linen_items;
create policy "members can read organization linen items" on public.linen_items
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))));

drop policy if exists "delete line items of editable linen return records" on public.linen_return_record_items;
create policy "delete line items of editable linen return records" on public.linen_return_record_items
  as permissive for delete to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM linen_return_records r
  WHERE ((r.id = linen_return_record_items.return_record_id) AND (((r.registered_by_user_id = ( SELECT auth.uid() AS uid)) AND has_active_membership(r.organization_id)) OR has_capability(r.organization_id, ( SELECT auth.uid() AS uid), 'linen.manage'::text)))))));

drop policy if exists "insert line items of editable linen return records" on public.linen_return_record_items;
create policy "insert line items of editable linen return records" on public.linen_return_record_items
  as permissive for insert to public
  with check (((auth.uid() IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM linen_return_records r
  WHERE ((r.id = linen_return_record_items.return_record_id) AND (((r.registered_by_user_id = auth.uid()) AND has_active_membership(r.organization_id)) OR has_capability(r.organization_id, auth.uid(), 'linen.manage'::text)))))));

drop policy if exists "mutate line items of editable linen return records" on public.linen_return_record_items;
create policy "mutate line items of editable linen return records" on public.linen_return_record_items
  as permissive for update to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM linen_return_records r
  WHERE ((r.id = linen_return_record_items.return_record_id) AND (((r.registered_by_user_id = ( SELECT auth.uid() AS uid)) AND has_active_membership(r.organization_id)) OR has_capability(r.organization_id, ( SELECT auth.uid() AS uid), 'linen.manage'::text)))))))
  with check (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM linen_return_records r
  WHERE ((r.id = linen_return_record_items.return_record_id) AND (((r.registered_by_user_id = ( SELECT auth.uid() AS uid)) AND has_active_membership(r.organization_id)) OR has_capability(r.organization_id, ( SELECT auth.uid() AS uid), 'linen.manage'::text)))))));

drop policy if exists "read line items of visible linen return records" on public.linen_return_record_items;
create policy "read line items of visible linen return records" on public.linen_return_record_items
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM linen_return_records r
  WHERE ((r.id = linen_return_record_items.return_record_id) AND (has_active_membership(r.organization_id)))))));

drop policy if exists "author or admin can delete linen return records" on public.linen_return_records;
create policy "author or admin can delete linen return records" on public.linen_return_records
  as permissive for delete to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (((registered_by_user_id = ( SELECT auth.uid() AS uid)) AND has_active_membership(organization_id)) OR has_capability(organization_id, ( SELECT auth.uid() AS uid), 'linen.manage'::text))));

drop policy if exists "author or admin can update linen return records" on public.linen_return_records;
create policy "author or admin can update linen return records" on public.linen_return_records
  as permissive for update to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (((registered_by_user_id = ( SELECT auth.uid() AS uid)) AND has_active_membership(organization_id)) OR has_capability(organization_id, ( SELECT auth.uid() AS uid), 'linen.manage'::text))));

drop policy if exists "members can read organization linen return records" on public.linen_return_records;
create policy "members can read organization linen return records" on public.linen_return_records
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))));

drop policy if exists "members can read organization lost items" on public.lost_items;
create policy "members can read organization lost items" on public.lost_items
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))));

drop policy if exists "reporter or manager can delete lost items" on public.lost_items;
create policy "reporter or manager can delete lost items" on public.lost_items
  as permissive for delete to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((reported_by_user_id = ( SELECT auth.uid() AS uid)) OR has_capability(organization_id, ( SELECT auth.uid() AS uid), 'request.delete_any'::text))));

drop policy if exists "reporter or manager can update lost items" on public.lost_items;
create policy "reporter or manager can update lost items" on public.lost_items
  as permissive for update to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((reported_by_user_id = ( SELECT auth.uid() AS uid)) OR has_capability(organization_id, ( SELECT auth.uid() AS uid), 'lost_found.handle'::text))))
  with check (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[]))));

drop policy if exists "members can read organization maintenance reports" on public.maintenance_reports;
create policy "members can read organization maintenance reports" on public.maintenance_reports
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))));

drop policy if exists "reporter or manager can delete maintenance reports" on public.maintenance_reports;
create policy "reporter or manager can delete maintenance reports" on public.maintenance_reports
  as permissive for delete to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((reported_by_user_id = ( SELECT auth.uid() AS uid)) OR has_capability(organization_id, ( SELECT auth.uid() AS uid), 'request.delete_any'::text))));

drop policy if exists "reporter or manager can update maintenance reports" on public.maintenance_reports;
create policy "reporter or manager can update maintenance reports" on public.maintenance_reports
  as permissive for update to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((reported_by_user_id = ( SELECT auth.uid() AS uid)) OR has_capability(organization_id, ( SELECT auth.uid() AS uid), 'maintenance_status_change'::text))))
  with check (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[]))));

drop policy if exists "members can read organization order requests" on public.order_requests;
create policy "members can read organization order requests" on public.order_requests
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))));

drop policy if exists "reporter or manager can delete order requests" on public.order_requests;
create policy "reporter or manager can delete order requests" on public.order_requests
  as permissive for delete to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((reported_by_user_id = ( SELECT auth.uid() AS uid)) OR has_capability(organization_id, ( SELECT auth.uid() AS uid), 'request.delete_any'::text))));

drop policy if exists "reporter or manager can update order requests" on public.order_requests;
create policy "reporter or manager can update order requests" on public.order_requests
  as permissive for update to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((reported_by_user_id = ( SELECT auth.uid() AS uid)) OR has_capability(organization_id, ( SELECT auth.uid() AS uid), 'order_processor'::text) OR has_capability(organization_id, ( SELECT auth.uid() AS uid), 'request.delete_any'::text))));

drop policy if exists "review translations: members read non-private" on public.review_translations;
create policy "review translations: members read non-private" on public.review_translations
  as permissive for select to public
  using (((source_part <> 'private'::text) AND (has_active_membership(organization_id))));

commit;
