-- 0-G G3 3/5 — REMOVE(회사 업무 데이터) 표의 SELECT 정책에 비상 접근 갈래를 더한다 (2026-12-10).
-- 근거: docs/engineering/17-appendix/17e-0G.md §4-4 · §6-2. G2 에서 운영자 갈래를 뺀 표들 — 비상 접근 중엔 회사 읽기 범위에 들어간다.
-- public 41표의 PERMISSIVE SELECT 정책 53개. 식은 적용 전 pg_policies 그대로 + `OR <비상 접근 갈래>`.
-- 빼는 표 3개(비밀 칸 — 17e §4-5): attendance_qr_tokens(token 원문) · attendance_trusted_devices(token_hash) ·
--   property_operation_infos(shared_access · room_access · guest_info = 건물 · 방 출입 번호 · 와이파이). 원래 정책 그대로 — 운영자는 0줄.
--   organization_id 가 없는 표는 부모 표 EXISTS: linen_return_record_items(→ linen_return_records) ·
--   project_participants · project_sections(→ projects) · task_participants · task_updates(→ tasks).
-- INSERT · UPDATE · DELETE · ALL 정책은 건드리지 않는다.
-- 되돌리기: 새 마이그레이션으로 각 정책을 바깥 OR 갈래 없이 다시 만든다.

begin;
set local lock_timeout = '5s';
set local search_path = public, extensions;

drop policy if exists "members can read visible announcement comments" on public.announcement_comments;
create policy "members can read visible announcement comments" on public.announcement_comments
  as permissive for select to public
  using ((((deleted_at IS NULL) AND (EXISTS ( SELECT 1
   FROM announcements a
  WHERE ((a.id = announcement_comments.announcement_id) AND (a.organization_id = announcement_comments.organization_id) AND ((a.organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND (((a.status = 'published'::announcement_status) AND ((a.target_scope = 'everyone'::announcement_target_scope) OR (EXISTS ( SELECT 1
           FROM memberships m
          WHERE ((m.organization_id = a.organization_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.status = 'active'::membership_status) AND (m.role = ANY (a.target_roles))))))) OR ((a.status <> 'published'::announcement_status) AND ((a.created_by_user_id = ( SELECT auth.uid() AS uid)) OR has_capability(a.organization_id, ( SELECT auth.uid() AS uid), 'announcement.manage'::text)))))))))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "users can read their own popup dismissals" on public.announcement_popup_dismissals;
create policy "users can read their own popup dismissals" on public.announcement_popup_dismissals
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) = user_id)) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "users can read their own announcement reads" on public.announcement_reads;
create policy "users can read their own announcement reads" on public.announcement_reads
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) = user_id) OR has_capability(organization_id, ( SELECT auth.uid() AS uid), 'announcement.manage'::text))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "members can read announcements" on public.announcements;
create policy "members can read announcements" on public.announcements
  as permissive for select to public
  using ((((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND (((status = 'published'::announcement_status) AND ((target_scope = 'everyone'::announcement_target_scope) OR (EXISTS ( SELECT 1
   FROM memberships m
  WHERE ((m.organization_id = announcements.organization_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.status = 'active'::membership_status) AND (m.role = ANY (announcements.target_roles))))))) OR ((status <> 'published'::announcement_status) AND ((created_by_user_id = ( SELECT auth.uid() AS uid)) OR has_capability(organization_id, ( SELECT auth.uid() AS uid), 'announcement.manage'::text)))))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "users read own open-session reminders" on public.attendance_open_session_reminders;
create policy "users read own open-session reminders" on public.attendance_open_session_reminders
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (user_id = ( SELECT auth.uid() AS uid)))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "members can read attendance sites" on public.attendance_sites;
create policy "members can read attendance sites" on public.attendance_sites
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "auto message rules: managers can read" on public.auto_message_rules;
create policy "auto message rules: managers can read" on public.auto_message_rules
  as permissive for select to authenticated
  using ((has_capability(organization_id, ( SELECT auth.uid() AS uid), 'guest_messages.manage'::text)) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "room links readers can read building links" on public.building_listing_links;
create policy "room links readers can read building links" on public.building_listing_links
  as permissive for select to authenticated
  using (((organization_id = ANY (( SELECT capability_organization_ids('room_links.access'::text) AS capability_organization_ids)::uuid[]))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "members can read relevant cleaning sessions" on public.cleaning_sessions;
create policy "members can read relevant cleaning sessions" on public.cleaning_sessions
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((staff_user_id = ( SELECT auth.uid() AS uid)) OR has_capability(organization_id, ( SELECT auth.uid() AS uid), 'cleaning.read_all'::text)))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "external reviews: active members or platform admins can read" on public.external_reviews;
create policy "external reviews: active members or platform admins can read" on public.external_reviews
  as permissive for select to public
  using (((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[]))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "guest saved replies: viewers can read" on public.guest_message_saved_replies;
create policy "guest saved replies: viewers can read" on public.guest_message_saved_replies
  as permissive for select to authenticated
  using ((has_capability(organization_id, ( SELECT auth.uid() AS uid), 'guest_messages.view'::text)) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "job applications: capability can read" on public.job_applications;
create policy "job applications: capability can read" on public.job_applications
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND has_capability(organization_id, ( SELECT auth.uid() AS uid), 'job_application.read'::text))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "members can read organization linen items" on public.linen_items;
create policy "members can read organization linen items" on public.linen_items
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "read line items of visible linen return records" on public.linen_return_record_items;
create policy "read line items of visible linen return records" on public.linen_return_record_items
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (EXISTS ( SELECT 1
   FROM linen_return_records r
  WHERE ((r.id = linen_return_record_items.return_record_id) AND has_active_membership(r.organization_id)))))) OR exists (select 1 from public.linen_return_records r where r.id = linen_return_record_items.return_record_id and r.organization_id = any ((select public.platform_access_organization_ids())::uuid[])));

drop policy if exists "members can read organization linen return records" on public.linen_return_records;
create policy "members can read organization linen return records" on public.linen_return_records
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "members can read organization lost items" on public.lost_items;
create policy "members can read organization lost items" on public.lost_items
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "members can read organization maintenance reports" on public.maintenance_reports;
create policy "members can read organization maintenance reports" on public.maintenance_reports
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists membership_permission_overrides_owner_admin_select on public.membership_permission_overrides;
create policy membership_permission_overrides_owner_admin_select on public.membership_permission_overrides
  as permissive for select to authenticated
  using ((has_capability(organization_id, ( SELECT auth.uid() AS uid), 'permission.manage'::text)) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "recipients can read own notifications" on public.notifications;
create policy "recipients can read own notifications" on public.notifications
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (recipient_user_id = ( SELECT auth.uid() AS uid)))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "members can read organization order requests" on public.order_requests;
create policy "members can read organization order requests" on public.order_requests
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "participants can read project participant rows" on public.project_participants;
create policy "participants can read project participant rows" on public.project_participants
  as permissive for select to authenticated
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (is_project_participant(project_id) AND (EXISTS ( SELECT 1
   FROM projects p
  WHERE ((p.id = project_participants.project_id) AND (p.organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))))))) OR exists (select 1 from public.projects p where p.id = project_participants.project_id and p.organization_id = any ((select public.platform_access_organization_ids())::uuid[])));

drop policy if exists "task managers can read project participants" on public.project_participants;
create policy "task managers can read project participants" on public.project_participants
  as permissive for select to authenticated
  using (((EXISTS ( SELECT 1
   FROM projects p
  WHERE ((p.id = project_participants.project_id) AND (p.organization_id = ANY (( SELECT capability_organization_ids('task.manage_any'::text) AS capability_organization_ids)::uuid[])))))) OR exists (select 1 from public.projects p where p.id = project_participants.project_id and p.organization_id = any ((select public.platform_access_organization_ids())::uuid[])));

drop policy if exists "participants can read project sections" on public.project_sections;
create policy "participants can read project sections" on public.project_sections
  as permissive for select to authenticated
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (is_project_participant(project_id) AND (EXISTS ( SELECT 1
   FROM projects p
  WHERE ((p.id = project_sections.project_id) AND (p.organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))))))) OR exists (select 1 from public.projects p where p.id = project_sections.project_id and p.organization_id = any ((select public.platform_access_organization_ids())::uuid[])));

drop policy if exists "task managers can read project sections" on public.project_sections;
create policy "task managers can read project sections" on public.project_sections
  as permissive for select to authenticated
  using (((EXISTS ( SELECT 1
   FROM projects p
  WHERE ((p.id = project_sections.project_id) AND (p.organization_id = ANY (( SELECT capability_organization_ids('task.manage_any'::text) AS capability_organization_ids)::uuid[])))))) OR exists (select 1 from public.projects p where p.id = project_sections.project_id and p.organization_id = any ((select public.platform_access_organization_ids())::uuid[])));

drop policy if exists "participants can read projects" on public.projects;
create policy "participants can read projects" on public.projects
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND is_project_participant(id)))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "task managers can read projects" on public.projects;
create policy "task managers can read projects" on public.projects
  as permissive for select to authenticated
  using (((organization_id = ANY (( SELECT capability_organization_ids('task.manage_any'::text) AS capability_organization_ids)::uuid[]))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "members can read organization properties" on public.properties;
create policy "members can read organization properties" on public.properties
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "review translations: members read non-private" on public.review_translations;
create policy "review translations: members read non-private" on public.review_translations
  as permissive for select to public
  using ((((source_part <> 'private'::text) AND has_active_membership(organization_id))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "members can read organization room block snapshots" on public.room_block_snapshots;
create policy "members can read organization room block snapshots" on public.room_block_snapshots
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "members can read organization room blocks" on public.room_blocks;
create policy "members can read organization room blocks" on public.room_blocks
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "members can read organization room rates" on public.room_daily_rates;
create policy "members can read organization room rates" on public.room_daily_rates
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "room links readers can read manual buildings" on public.room_link_buildings;
create policy "room links readers can read manual buildings" on public.room_link_buildings
  as permissive for select to authenticated
  using (((organization_id = ANY (( SELECT capability_organization_ids('room_links.access'::text) AS capability_organization_ids)::uuid[]))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "room links readers can read manual rooms" on public.room_link_rooms;
create policy "room links readers can read manual rooms" on public.room_link_rooms
  as permissive for select to authenticated
  using (((organization_id = ANY (( SELECT capability_organization_ids('room_links.access'::text) AS capability_organization_ids)::uuid[]))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "room links readers can read" on public.room_listing_links;
create policy "room links readers can read" on public.room_listing_links
  as permissive for select to authenticated
  using (((organization_id = ANY (( SELECT capability_organization_ids('room_links.access'::text) AS capability_organization_ids)::uuid[]))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "members can read organization rooms" on public.rooms;
create policy "members can read organization rooms" on public.rooms
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "participants can read staff suggestion comments" on public.staff_suggestion_comments;
create policy "participants can read staff suggestion comments" on public.staff_suggestion_comments
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND can_view_staff_suggestion(suggestion_id)))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "suggestion managers can read staff suggestion comments" on public.staff_suggestion_comments;
create policy "suggestion managers can read staff suggestion comments" on public.staff_suggestion_comments
  as permissive for select to authenticated
  using (((organization_id = ANY (( SELECT capability_organization_ids('suggestion.manage_any'::text) AS capability_organization_ids)::uuid[]))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "participants can read staff suggestion events" on public.staff_suggestion_events;
create policy "participants can read staff suggestion events" on public.staff_suggestion_events
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND can_view_staff_suggestion(suggestion_id)))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "suggestion managers can read staff suggestion events" on public.staff_suggestion_events;
create policy "suggestion managers can read staff suggestion events" on public.staff_suggestion_events
  as permissive for select to authenticated
  using (((organization_id = ANY (( SELECT capability_organization_ids('suggestion.manage_any'::text) AS capability_organization_ids)::uuid[]))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "participants can read staff suggestion references" on public.staff_suggestion_references;
create policy "participants can read staff suggestion references" on public.staff_suggestion_references
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND can_view_staff_suggestion(suggestion_id)))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "suggestion managers can read staff suggestion references" on public.staff_suggestion_references;
create policy "suggestion managers can read staff suggestion references" on public.staff_suggestion_references
  as permissive for select to authenticated
  using (((organization_id = ANY (( SELECT capability_organization_ids('suggestion.manage_any'::text) AS capability_organization_ids)::uuid[]))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "participants can read staff suggestions" on public.staff_suggestions;
create policy "participants can read staff suggestions" on public.staff_suggestions
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND can_view_staff_suggestion(id)))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "suggestion managers can read staff suggestions" on public.staff_suggestions;
create policy "suggestion managers can read staff suggestions" on public.staff_suggestions
  as permissive for select to authenticated
  using (((organization_id = ANY (( SELECT capability_organization_ids('suggestion.manage_any'::text) AS capability_organization_ids)::uuid[]))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "participants can read occurrence order" on public.task_occurrence_order;
create policy "participants can read occurrence order" on public.task_occurrence_order
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND is_task_participant(task_id)))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "task managers can read occurrence order" on public.task_occurrence_order;
create policy "task managers can read occurrence order" on public.task_occurrence_order
  as permissive for select to authenticated
  using (((organization_id = ANY (( SELECT capability_organization_ids('task.manage_any'::text) AS capability_organization_ids)::uuid[]))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "participants can read occurrence state" on public.task_occurrence_state;
create policy "participants can read occurrence state" on public.task_occurrence_state
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND is_task_participant(task_id)))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "task managers can read occurrence state" on public.task_occurrence_state;
create policy "task managers can read occurrence state" on public.task_occurrence_state
  as permissive for select to authenticated
  using (((organization_id = ANY (( SELECT capability_organization_ids('task.manage_any'::text) AS capability_organization_ids)::uuid[]))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "participants can read participant rows" on public.task_participants;
create policy "participants can read participant rows" on public.task_participants
  as permissive for select to authenticated
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (is_task_participant(task_id) AND (EXISTS ( SELECT 1
   FROM tasks t
  WHERE ((t.id = task_participants.task_id) AND (t.organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))))))) OR exists (select 1 from public.tasks t where t.id = task_participants.task_id and t.organization_id = any ((select public.platform_access_organization_ids())::uuid[])));

drop policy if exists "task managers can read task participants" on public.task_participants;
create policy "task managers can read task participants" on public.task_participants
  as permissive for select to authenticated
  using (((EXISTS ( SELECT 1
   FROM tasks t
  WHERE ((t.id = task_participants.task_id) AND (t.organization_id = ANY (( SELECT capability_organization_ids('task.manage_any'::text) AS capability_organization_ids)::uuid[])))))) OR exists (select 1 from public.tasks t where t.id = task_participants.task_id and t.organization_id = any ((select public.platform_access_organization_ids())::uuid[])));

drop policy if exists "participants can read task updates" on public.task_updates;
create policy "participants can read task updates" on public.task_updates
  as permissive for select to authenticated
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND (is_task_participant(task_id) AND (EXISTS ( SELECT 1
   FROM tasks t
  WHERE ((t.id = task_updates.task_id) AND (t.organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))))))) OR exists (select 1 from public.tasks t where t.id = task_updates.task_id and t.organization_id = any ((select public.platform_access_organization_ids())::uuid[])));

drop policy if exists "task managers can read task updates" on public.task_updates;
create policy "task managers can read task updates" on public.task_updates
  as permissive for select to authenticated
  using (((EXISTS ( SELECT 1
   FROM tasks t
  WHERE ((t.id = task_updates.task_id) AND (t.organization_id = ANY (( SELECT capability_organization_ids('task.manage_any'::text) AS capability_organization_ids)::uuid[])))))) OR exists (select 1 from public.tasks t where t.id = task_updates.task_id and t.organization_id = any ((select public.platform_access_organization_ids())::uuid[])));

drop policy if exists "participants can read tasks" on public.tasks;
create policy "participants can read tasks" on public.tasks
  as permissive for select to public
  using ((((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND (is_task_participant(id) OR ((project_id IS NOT NULL) AND is_project_participant(project_id)))))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));

drop policy if exists "task managers can read tasks" on public.tasks;
create policy "task managers can read tasks" on public.tasks
  as permissive for select to authenticated
  using (((organization_id = ANY (( SELECT capability_organization_ids('task.manage_any'::text) AS capability_organization_ids)::uuid[]))) OR organization_id = any ((select public.platform_access_organization_ids())::uuid[]));


commit;
