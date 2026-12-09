-- 0-G G2 — 운영자(platform_admins) 통과 줄을 RLS 정책에서 뺀다 (g2_board_policies, 202612090101 뒤에 적용).
-- 근거: docs/engineering/17-appendix/17e-0G.md §4(REMOVE · BREAKGLASS) · §6 G2.
-- 각 정책은 적용 전 pg_policies 의 식을 그대로 다시 만들고, 운영자 갈래(is_platform_admin() · platform_admins 존재 확인)만 지운다.
-- 운영자 갈래만 있던 정책은 지우기만 한다. 비상 접근(has_platform_access)은 G3 에서 붙인다.
-- 되돌리기: 이 파일 이전의 정의는 20261208* 이전 마이그레이션에 있다 — 되돌릴 땐 새 마이그레이션으로 다시 만든다.

begin;
set local lock_timeout = '5s';
set local search_path = public, extensions;

drop policy if exists "members can read visible announcement comments" on public.announcement_comments;
create policy "members can read visible announcement comments" on public.announcement_comments
  as permissive for select to public
  using (((deleted_at IS NULL) AND (EXISTS ( SELECT 1
   FROM announcements a
  WHERE ((a.id = announcement_comments.announcement_id) AND (a.organization_id = announcement_comments.organization_id) AND (((a.organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND (((a.status = 'published'::announcement_status) AND ((a.target_scope = 'everyone'::announcement_target_scope) OR (EXISTS ( SELECT 1
           FROM memberships m
          WHERE ((m.organization_id = a.organization_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.status = 'active'::membership_status) AND (m.role = ANY (a.target_roles))))))) OR ((a.status <> 'published'::announcement_status) AND ((a.created_by_user_id = ( SELECT auth.uid() AS uid)) OR has_capability(a.organization_id, ( SELECT auth.uid() AS uid), 'announcement.manage'::text)))))))))));

drop policy if exists "targeted members can create announcement comments" on public.announcement_comments;
create policy "targeted members can create announcement comments" on public.announcement_comments
  as permissive for insert to public
  with check (((deleted_at IS NULL) AND (( SELECT auth.uid() AS uid) = user_id) AND (EXISTS ( SELECT 1
   FROM announcements a
  WHERE ((a.id = announcement_comments.announcement_id) AND (a.organization_id = announcement_comments.organization_id) AND (a.status = 'published'::announcement_status) AND (a.allow_comments = true) AND ((has_active_membership(a.organization_id) AND ((a.target_scope = 'everyone'::announcement_target_scope) OR (EXISTS ( SELECT 1
           FROM memberships m
          WHERE ((m.organization_id = a.organization_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.status = 'active'::membership_status) AND (m.role = ANY (a.target_roles)))))))))))));

drop policy if exists "users can insert their own popup dismissals" on public.announcement_popup_dismissals;
create policy "users can insert their own popup dismissals" on public.announcement_popup_dismissals
  as permissive for insert to public
  with check (((( SELECT auth.uid() AS uid) = user_id) AND (EXISTS ( SELECT 1
   FROM announcements a
  WHERE ((a.id = announcement_popup_dismissals.announcement_id) AND (a.organization_id = announcement_popup_dismissals.organization_id) AND (a.status = 'published'::announcement_status) AND (a.show_popup_on_app_open = true) AND ((has_active_membership(a.organization_id) AND ((a.target_scope = 'everyone'::announcement_target_scope) OR (EXISTS ( SELECT 1
           FROM memberships m
          WHERE ((m.organization_id = a.organization_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.status = 'active'::membership_status) AND (m.role = ANY (a.target_roles)))))))))))));

drop policy if exists "users can update their own popup dismissals" on public.announcement_popup_dismissals;
create policy "users can update their own popup dismissals" on public.announcement_popup_dismissals
  as permissive for update to public
  using ((( SELECT auth.uid() AS uid) = user_id))
  with check (((( SELECT auth.uid() AS uid) = user_id) AND (EXISTS ( SELECT 1
   FROM announcements a
  WHERE ((a.id = announcement_popup_dismissals.announcement_id) AND (a.organization_id = announcement_popup_dismissals.organization_id) AND (a.status = 'published'::announcement_status) AND (a.show_popup_on_app_open = true) AND ((has_active_membership(a.organization_id) AND ((a.target_scope = 'everyone'::announcement_target_scope) OR (EXISTS ( SELECT 1
           FROM memberships m
          WHERE ((m.organization_id = a.organization_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.status = 'active'::membership_status) AND (m.role = ANY (a.target_roles)))))))))))));

drop policy if exists "users can insert their own announcement reads" on public.announcement_reads;
create policy "users can insert their own announcement reads" on public.announcement_reads
  as permissive for insert to public
  with check (((( SELECT auth.uid() AS uid) = user_id) AND (EXISTS ( SELECT 1
   FROM announcements a
  WHERE ((a.id = announcement_reads.announcement_id) AND (a.organization_id = announcement_reads.organization_id) AND (a.status = 'published'::announcement_status) AND ((has_active_membership(a.organization_id) AND ((a.target_scope = 'everyone'::announcement_target_scope) OR (EXISTS ( SELECT 1
           FROM memberships m
          WHERE ((m.organization_id = a.organization_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.status = 'active'::membership_status) AND (m.role = ANY (a.target_roles)))))))))))));

drop policy if exists "users can read their own announcement reads" on public.announcement_reads;
create policy "users can read their own announcement reads" on public.announcement_reads
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) = user_id) OR has_capability(organization_id, ( SELECT auth.uid() AS uid), 'announcement.manage'::text)));

drop policy if exists "creators and admins can delete announcements" on public.announcements;
create policy "creators and admins can delete announcements" on public.announcements
  as permissive for delete to public
  using ((has_capability(organization_id, ( SELECT auth.uid() AS uid), 'announcement.manage'::text) OR ((created_by_user_id = ( SELECT auth.uid() AS uid)) AND has_capability(organization_id, ( SELECT auth.uid() AS uid), 'announcement.create'::text))));

drop policy if exists "creators and admins can update announcements" on public.announcements;
create policy "creators and admins can update announcements" on public.announcements
  as permissive for update to public
  using ((has_capability(organization_id, ( SELECT auth.uid() AS uid), 'announcement.manage'::text) OR ((created_by_user_id = ( SELECT auth.uid() AS uid)) AND has_capability(organization_id, ( SELECT auth.uid() AS uid), 'announcement.create'::text))))
  with check ((has_capability(organization_id, ( SELECT auth.uid() AS uid), 'announcement.manage'::text) OR ((created_by_user_id = ( SELECT auth.uid() AS uid)) AND has_capability(organization_id, ( SELECT auth.uid() AS uid), 'announcement.create'::text))));

drop policy if exists "members can read announcements" on public.announcements;
create policy "members can read announcements" on public.announcements
  as permissive for select to public
  using ((((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND (((status = 'published'::announcement_status) AND ((target_scope = 'everyone'::announcement_target_scope) OR (EXISTS ( SELECT 1
   FROM memberships m
  WHERE ((m.organization_id = announcements.organization_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.status = 'active'::membership_status) AND (m.role = ANY (announcements.target_roles))))))) OR ((status <> 'published'::announcement_status) AND ((created_by_user_id = ( SELECT auth.uid() AS uid)) OR has_capability(organization_id, ( SELECT auth.uid() AS uid), 'announcement.manage'::text)))))));

drop policy if exists "members except part time can create announcements" on public.announcements;
create policy "members except part time can create announcements" on public.announcements
  as permissive for insert to public
  with check ((has_capability(organization_id, ( SELECT auth.uid() AS uid), 'announcement.create'::text)));

drop policy if exists "participants can read project participant rows" on public.project_participants;
create policy "participants can read project participant rows" on public.project_participants
  as permissive for select to authenticated
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((is_project_participant(project_id) AND (EXISTS ( SELECT 1
   FROM projects p
  WHERE ((p.id = project_participants.project_id) AND (p.organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))))))));

drop policy if exists "participants can read project sections" on public.project_sections;
create policy "participants can read project sections" on public.project_sections
  as permissive for select to authenticated
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((is_project_participant(project_id) AND (EXISTS ( SELECT 1
   FROM projects p
  WHERE ((p.id = project_sections.project_id) AND (p.organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))))))));

drop policy if exists "participants can read projects" on public.projects;
create policy "participants can read projects" on public.projects
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND is_project_participant(id)))));

drop policy if exists "participants can read staff suggestion comments" on public.staff_suggestion_comments;
create policy "participants can read staff suggestion comments" on public.staff_suggestion_comments
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND can_view_staff_suggestion(suggestion_id)))));

drop policy if exists "participants can read staff suggestion events" on public.staff_suggestion_events;
create policy "participants can read staff suggestion events" on public.staff_suggestion_events
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND can_view_staff_suggestion(suggestion_id)))));

drop policy if exists "participants can read staff suggestion references" on public.staff_suggestion_references;
create policy "participants can read staff suggestion references" on public.staff_suggestion_references
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND can_view_staff_suggestion(suggestion_id)))));

drop policy if exists "participants can read staff suggestions" on public.staff_suggestions;
create policy "participants can read staff suggestions" on public.staff_suggestions
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND can_view_staff_suggestion(id)))));

drop policy if exists "participants can read occurrence order" on public.task_occurrence_order;
create policy "participants can read occurrence order" on public.task_occurrence_order
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND is_task_participant(task_id)))));

drop policy if exists "participants can read occurrence state" on public.task_occurrence_state;
create policy "participants can read occurrence state" on public.task_occurrence_state
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND is_task_participant(task_id)))));

drop policy if exists "participants can read participant rows" on public.task_participants;
create policy "participants can read participant rows" on public.task_participants
  as permissive for select to authenticated
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((is_task_participant(task_id) AND (EXISTS ( SELECT 1
   FROM tasks t
  WHERE ((t.id = task_participants.task_id) AND (t.organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))))))));

drop policy if exists "participants can read task updates" on public.task_updates;
create policy "participants can read task updates" on public.task_updates
  as permissive for select to authenticated
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND ((is_task_participant(task_id) AND (EXISTS ( SELECT 1
   FROM tasks t
  WHERE ((t.id = task_updates.task_id) AND (t.organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])))))))));

drop policy if exists "author can delete task" on public.tasks;
create policy "author can delete task" on public.tasks
  as permissive for delete to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (((created_by_user_id = ( SELECT auth.uid() AS uid)) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[]))))));

drop policy if exists "author can update task" on public.tasks;
create policy "author can update task" on public.tasks
  as permissive for update to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (((created_by_user_id = ( SELECT auth.uid() AS uid)) AND (organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[]))))));

drop policy if exists "participants can read tasks" on public.tasks;
create policy "participants can read tasks" on public.tasks
  as permissive for select to public
  using (((( SELECT auth.uid() AS uid) IS NOT NULL) AND (((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND (is_task_participant(id) OR ((project_id IS NOT NULL) AND is_project_participant(project_id)))))));

commit;
