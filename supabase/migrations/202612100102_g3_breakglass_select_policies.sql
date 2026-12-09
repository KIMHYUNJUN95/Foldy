-- 0-G G3 2/5 — BREAKGLASS(★ 민감) 표의 SELECT 정책에 비상 접근 갈래를 더한다 (2026-12-10).
-- 근거: docs/engineering/17-appendix/17e-0G.md §4-3 · §6-2.
-- public 26표의 PERMISSIVE SELECT 정책 26개 + storage guest-message-media 읽기 1 + realtime 손님 메시지 라이브 1.
-- 각 정책은 적용 전 pg_policies 의 식을 그대로 두고 `OR <비상 접근 갈래>` 만 붙인다(이름 · 역할 그대로, drop → create 라 다시 돌려도 같음).
--   organization_id 가 있는 표: organization_id = any ((select public.platform_access_organization_ids())::uuid[])
--   profiles: 그 사람이 비상 접근 회사의 활성 멤버일 때(memberships EXISTS). read_profile 함수는 본인만 그대로.
-- INSERT · UPDATE · DELETE · ALL 정책은 건드리지 않는다 → 비상 접근 중에도 쓰기는 RLS 가 막는다.
-- 0-F RESTRICTIVE 「org selected: *」(ALL)는 0101 의 selected_organization_ids 가 비상 접근 회사를 넣어 통과.
-- 되돌리기: 새 마이그레이션으로 각 정책을 갈래 없이 다시 만든다(이 파일의 `using ((…) OR …)` 에서 바깥 OR 갈래만 뺀 식).

begin;
set local lock_timeout = '5s';
set local search_path = public, extensions;

drop policy if exists annual_leave_baselines_self_or_admin_select on public.annual_leave_baselines;
create policy annual_leave_baselines_self_or_admin_select on public.annual_leave_baselines
  as permissive for select to authenticated
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND ((user_id = ( SELECT auth.uid() AS uid)) OR is_leave_approver(organization_id) OR can_manage_attendance_payroll(organization_id)))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists annual_leave_requests_self_or_approver_select on public.annual_leave_requests;
create policy annual_leave_requests_self_or_approver_select on public.annual_leave_requests
  as permissive for select to authenticated
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND ((user_id = ( SELECT auth.uid() AS uid)) OR is_leave_approver(organization_id)))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "attendance admins read attempt logs" on public.attendance_attempt_logs;
create policy "attendance admins read attempt logs" on public.attendance_attempt_logs
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND can_manage_attendance_payroll(organization_id))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "users read own attendance breaks" on public.attendance_breaks;
create policy "users read own attendance breaks" on public.attendance_breaks
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (can_manage_attendance_payroll(organization_id) OR (EXISTS ( SELECT 1
   FROM attendance_sessions s
  WHERE ((s.id = attendance_breaks.session_id) AND (s.user_id = ( SELECT auth.uid() AS uid)))))))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "users read own correction requests" on public.attendance_correction_requests;
create policy "users read own correction requests" on public.attendance_correction_requests
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((requested_by_user_id = ( SELECT auth.uid() AS uid)) OR can_manage_attendance_payroll(organization_id)))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "attendance admins read export logs" on public.attendance_export_logs;
create policy "attendance admins read export logs" on public.attendance_export_logs
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND can_manage_attendance_payroll(organization_id))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "users read own month snapshots" on public.attendance_month_snapshots;
create policy "users read own month snapshots" on public.attendance_month_snapshots
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((user_id = ( SELECT auth.uid() AS uid)) OR can_view_payroll(organization_id)))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists attendance_pay_allowances_self_or_admin_select on public.attendance_pay_allowances;
create policy attendance_pay_allowances_self_or_admin_select on public.attendance_pay_allowances
  as permissive for select to authenticated
  using ((((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND ((target_user_id = ( SELECT auth.uid() AS uid)) OR can_view_payroll(organization_id)))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "attendance admins read session audits" on public.attendance_session_audits;
create policy "attendance admins read session audits" on public.attendance_session_audits
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND can_manage_attendance_payroll(organization_id))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "users read own attendance sessions" on public.attendance_sessions;
create policy "users read own attendance sessions" on public.attendance_sessions
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((user_id = ( SELECT auth.uid() AS uid)) OR can_manage_attendance_payroll(organization_id)))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "complaint comments: active members or platform admins can read" on public.complaint_comments;
create policy "complaint comments: active members or platform admins can read" on public.complaint_comments
  as permissive for select to public
  using ((((deleted_at IS NULL) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "customer complaints: active members or platform admins can read" on public.customer_complaints;
create policy "customer complaints: active members or platform admins can read" on public.customer_complaints
  as permissive for select to public
  using (((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[]))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "users read own employment type history" on public.employment_type_history;
create policy "users read own employment type history" on public.employment_type_history
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((user_id = ( SELECT auth.uid() AS uid)) OR can_view_payroll(organization_id)))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "guest conversations: viewers can read" on public.guest_conversations;
create policy "guest conversations: viewers can read" on public.guest_conversations
  as permissive for select to authenticated
  using ((has_capability(organization_id, ( SELECT auth.uid() AS uid), 'guest_messages.view'::text)) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "guest message links: viewers can read" on public.guest_message_links;
create policy "guest message links: viewers can read" on public.guest_message_links
  as permissive for select to authenticated
  using ((has_capability(organization_id, ( SELECT auth.uid() AS uid), 'guest_messages.view'::text)) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "guest message outbox: viewers can read" on public.guest_message_outbox;
create policy "guest message outbox: viewers can read" on public.guest_message_outbox
  as permissive for select to authenticated
  using ((has_capability(organization_id, ( SELECT auth.uid() AS uid), 'guest_messages.view'::text)) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "guest messages: viewers can read" on public.guest_messages;
create policy "guest messages: viewers can read" on public.guest_messages
  as permissive for select to authenticated
  using ((has_capability(organization_id, ( SELECT auth.uid() AS uid), 'guest_messages.view'::text)) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "users read own hourly rate history" on public.hourly_rate_history;
create policy "users read own hourly rate history" on public.hourly_rate_history
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((user_id = ( SELECT auth.uid() AS uid)) OR can_view_payroll(organization_id)))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "members can read memberships in own organizations" on public.memberships;
create policy "members can read memberships in own organizations" on public.memberships
  as permissive for select to public
  using (((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[]))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "users can read own profile" on public.profiles;
create policy "users can read own profile" on public.profiles
  as permissive for select to public
  using ((((id = ( SELECT auth.uid() AS uid)) OR (EXISTS ( SELECT 1
   FROM (memberships own_membership
     JOIN memberships other_membership ON ((own_membership.organization_id = other_membership.organization_id)))
  WHERE ((own_membership.user_id = ( SELECT auth.uid() AS uid)) AND (own_membership.status = 'active'::membership_status) AND (other_membership.user_id = profiles.id) AND (other_membership.status = 'active'::membership_status)))))) OR exists (select 1 from public.memberships m where m.user_id = profiles.id and m.status = 'active'::public.membership_status and m.organization_id = any ((select public.platform_access_organization_ids())::uuid[])));

drop policy if exists "active members can read reservation internal notes" on public.reservation_internal_notes;
create policy "active members can read reservation internal notes" on public.reservation_internal_notes
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "members can read organization reservations" on public.reservations;
create policy "members can read organization reservations" on public.reservations
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "own or staff_documents.view can read id documents" on public.staff_id_documents;
create policy "own or staff_documents.view can read id documents" on public.staff_id_documents
  as permissive for select to authenticated
  using ((((user_id = ( SELECT auth.uid() AS uid)) OR has_capability(organization_id, ( SELECT auth.uid() AS uid), 'staff_documents.view'::text))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists transport_images_self_or_admin_select on public.transport_reimbursement_item_images;
create policy transport_images_self_or_admin_select on public.transport_reimbursement_item_images
  as permissive for select to authenticated
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND ((user_id = ( SELECT auth.uid() AS uid)) OR can_manage_transport(organization_id)))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists transport_items_self_or_admin_select on public.transport_reimbursement_items;
create policy transport_items_self_or_admin_select on public.transport_reimbursement_items
  as permissive for select to authenticated
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND ((user_id = ( SELECT auth.uid() AS uid)) OR can_manage_transport(organization_id)))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists transport_reports_self_or_admin_select on public.transport_reimbursement_reports;
create policy transport_reports_self_or_admin_select on public.transport_reimbursement_reports
  as permissive for select to authenticated
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND ((user_id = ( SELECT auth.uid() AS uid)) OR can_manage_transport(organization_id)))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));


-- storage — 손님 메시지 사진(경로 첫 칸 = 회사 id).
drop policy if exists "guest message media: viewers can read" on storage.objects;
create policy "guest message media: viewers can read" on storage.objects
  as permissive for select to authenticated
  using (((bucket_id = 'guest-message-media'::text) AND has_capability(
CASE
    WHEN (split_part(name, '/'::text, 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) THEN (split_part(name, '/'::text, 1))::uuid
    ELSE NULL::uuid
END, ( SELECT auth.uid() AS uid), 'guest_messages.view'::text)) OR ((bucket_id = 'guest-message-media'::text) AND (CASE
    WHEN (split_part(name, '/'::text, 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) THEN (split_part(name, '/'::text, 1))::uuid
    ELSE NULL::uuid
END) = any ((select public.platform_access_organization_ids())::uuid[])));

-- realtime — 손님 메시지 라이브(topic 'guest-messages:<회사 id>').
drop policy if exists "guest_messages_live_viewers_receive" on realtime.messages;
create policy "guest_messages_live_viewers_receive" on realtime.messages
  as permissive for select to authenticated
  using ((((extension = 'broadcast'::text) AND (( SELECT realtime.topic() AS topic) ~~ 'guest-messages:%'::text) AND (EXISTS ( SELECT 1
   FROM memberships m
  WHERE ((m.user_id = ( SELECT auth.uid() AS uid)) AND (m.status = 'active'::membership_status) AND (('guest-messages:'::text || (m.organization_id)::text) = ( SELECT realtime.topic() AS topic)) AND has_capability(m.organization_id, ( SELECT auth.uid() AS uid), 'guest_messages.view'::text)))))) OR ((extension = 'broadcast'::text) AND (( SELECT realtime.topic() AS topic) ~~ 'guest-messages:%'::text) AND (CASE
    WHEN (substr(( SELECT realtime.topic() AS topic), 16) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) THEN (substr(( SELECT realtime.topic() AS topic), 16))::uuid
    ELSE NULL::uuid
END) = any ((select public.platform_access_organization_ids())::uuid[])));

commit;
