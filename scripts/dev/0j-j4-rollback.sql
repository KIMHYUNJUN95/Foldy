-- 0-J J4 되돌리기 — 202612170101_j4_rls_capabilities.sql 이전 상태로. **사용자 확인 뒤에만** 운영에서 돌린다.
-- 순서: ① 앱을 J4 이전 커밋으로 되돌려 배포(새 칸 target_tiers 등을 읽는 코드가 먼저 빠져야 한다) → ② 이 파일 → ③ apply-check 가 state = before.
-- 정책 9개는 적용 전 pg_policies 를 그대로 옮겨 적었다(로컬 2026-12-11 — 되돌린 뒤 pg_policies 전체 md5 가 적용 전과 같음을 확인).
-- 공지 새 칸 · 함수 · 트리거는 지운다. 예전 대상 확인(announcements_check1)을 되살린다 — 대상 공지인데 target_roles 가 빈 줄
-- (팀만 고른 공지 등 J4 뒤에 생긴 것)이 있으면 그 단계에서 멈춘다(그 줄을 먼저 정리해야 한다).
-- organizations 「owners can update organization」 도 되살린다.

begin;
set local lock_timeout = '5s';
set local search_path = public, extensions;

-- 1. 정책 9개 — 적용 전 식 그대로
drop policy if exists "members can read visible announcement comments" on public.announcement_comments;
create policy "members can read visible announcement comments" on public.announcement_comments
  as permissive for select to public
  using ((((deleted_at IS NULL) AND (EXISTS ( SELECT 1
   FROM announcements a
  WHERE ((a.id = announcement_comments.announcement_id) AND (a.organization_id = announcement_comments.organization_id) AND ((a.organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND (((a.status = 'published'::announcement_status) AND ((a.target_scope = 'everyone'::announcement_target_scope) OR (EXISTS ( SELECT 1
           FROM memberships m
          WHERE ((m.organization_id = a.organization_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.status = 'active'::membership_status) AND (m.role = ANY (a.target_roles))))))) OR ((a.status <> 'published'::announcement_status) AND ((a.created_by_user_id = ( SELECT auth.uid() AS uid)) OR has_capability(a.organization_id, ( SELECT auth.uid() AS uid), 'announcement.manage'::text))))))))) OR (organization_id = ANY (( SELECT platform_access_organization_ids() AS platform_access_organization_ids)::uuid[]))));

drop policy if exists "targeted members can create announcement comments" on public.announcement_comments;
create policy "targeted members can create announcement comments" on public.announcement_comments
  as permissive for insert to public
  with check (((deleted_at IS NULL) AND (( SELECT auth.uid() AS uid) = user_id) AND (EXISTS ( SELECT 1
   FROM announcements a
  WHERE ((a.id = announcement_comments.announcement_id) AND (a.organization_id = announcement_comments.organization_id) AND (a.status = 'published'::announcement_status) AND (a.allow_comments = true) AND (has_active_membership(a.organization_id) AND ((a.target_scope = 'everyone'::announcement_target_scope) OR (EXISTS ( SELECT 1
           FROM memberships m
          WHERE ((m.organization_id = a.organization_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.status = 'active'::membership_status) AND (m.role = ANY (a.target_roles))))))))))));

drop policy if exists "users can insert their own popup dismissals" on public.announcement_popup_dismissals;
create policy "users can insert their own popup dismissals" on public.announcement_popup_dismissals
  as permissive for insert to public
  with check (((( SELECT auth.uid() AS uid) = user_id) AND (EXISTS ( SELECT 1
   FROM announcements a
  WHERE ((a.id = announcement_popup_dismissals.announcement_id) AND (a.organization_id = announcement_popup_dismissals.organization_id) AND (a.status = 'published'::announcement_status) AND (a.show_popup_on_app_open = true) AND (has_active_membership(a.organization_id) AND ((a.target_scope = 'everyone'::announcement_target_scope) OR (EXISTS ( SELECT 1
           FROM memberships m
          WHERE ((m.organization_id = a.organization_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.status = 'active'::membership_status) AND (m.role = ANY (a.target_roles))))))))))));

drop policy if exists "users can update their own popup dismissals" on public.announcement_popup_dismissals;
create policy "users can update their own popup dismissals" on public.announcement_popup_dismissals
  as permissive for update to public
  using ((( SELECT auth.uid() AS uid) = user_id))
  with check (((( SELECT auth.uid() AS uid) = user_id) AND (EXISTS ( SELECT 1
   FROM announcements a
  WHERE ((a.id = announcement_popup_dismissals.announcement_id) AND (a.organization_id = announcement_popup_dismissals.organization_id) AND (a.status = 'published'::announcement_status) AND (a.show_popup_on_app_open = true) AND (has_active_membership(a.organization_id) AND ((a.target_scope = 'everyone'::announcement_target_scope) OR (EXISTS ( SELECT 1
           FROM memberships m
          WHERE ((m.organization_id = a.organization_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.status = 'active'::membership_status) AND (m.role = ANY (a.target_roles))))))))))));

drop policy if exists "users can insert their own announcement reads" on public.announcement_reads;
create policy "users can insert their own announcement reads" on public.announcement_reads
  as permissive for insert to public
  with check (((( SELECT auth.uid() AS uid) = user_id) AND (EXISTS ( SELECT 1
   FROM announcements a
  WHERE ((a.id = announcement_reads.announcement_id) AND (a.organization_id = announcement_reads.organization_id) AND (a.status = 'published'::announcement_status) AND (has_active_membership(a.organization_id) AND ((a.target_scope = 'everyone'::announcement_target_scope) OR (EXISTS ( SELECT 1
           FROM memberships m
          WHERE ((m.organization_id = a.organization_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.status = 'active'::membership_status) AND (m.role = ANY (a.target_roles))))))))))));

drop policy if exists "members can read announcements" on public.announcements;
create policy "members can read announcements" on public.announcements
  as permissive for select to public
  using ((((organization_id = ANY (( SELECT current_user_active_organization_ids() AS current_user_active_organization_ids)::uuid[])) AND (((status = 'published'::announcement_status) AND ((target_scope = 'everyone'::announcement_target_scope) OR (EXISTS ( SELECT 1
   FROM memberships m
  WHERE ((m.organization_id = announcements.organization_id) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.status = 'active'::membership_status) AND (m.role = ANY (announcements.target_roles))))))) OR ((status <> 'published'::announcement_status) AND ((created_by_user_id = ( SELECT auth.uid() AS uid)) OR has_capability(organization_id, ( SELECT auth.uid() AS uid), 'announcement.manage'::text))))) OR (organization_id = ANY (( SELECT platform_access_organization_ids() AS platform_access_organization_ids)::uuid[]))));

drop policy if exists "owners can update organization" on public.organizations;
create policy "owners can update organization" on public.organizations
  as permissive for update to public
  using (has_org_role(id, ARRAY['owner'::organization_role]))
  with check (has_org_role(id, ARRAY['owner'::organization_role]));

drop policy if exists "org members can delete request images" on storage.objects;
create policy "org members can delete request images" on storage.objects
  as permissive for delete to authenticated
  using (((bucket_id = 'request-images'::text) AND (array_length(string_to_array(name, '/'::text), 1) = 4) AND (split_part(name, '/'::text, 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) AND (split_part(name, '/'::text, 3) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) AND ((EXISTS ( SELECT 1
   FROM memberships m
  WHERE (((m.organization_id)::text = split_part(objects.name, '/'::text, 1)) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.status = 'active'::membership_status) AND request_image_folder_allows(split_part(objects.name, '/'::text, 2), m.role)))) AND ((owner_id = (( SELECT auth.uid() AS uid))::text) OR has_capability(
CASE
    WHEN (split_part(name, '/'::text, 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) THEN (split_part(name, '/'::text, 1))::uuid
    ELSE NULL::uuid
END, ( SELECT auth.uid() AS uid),
CASE
    WHEN (split_part(name, '/'::text, 2) = 'linen-returns'::text) THEN 'linen.manage'::text
    ELSE 'request.delete_any'::text
END)))));

drop policy if exists "org members can upload request images" on storage.objects;
create policy "org members can upload request images" on storage.objects
  as permissive for insert to authenticated
  with check (((bucket_id = 'request-images'::text) AND (array_length(string_to_array(name, '/'::text), 1) = 4) AND (split_part(name, '/'::text, 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) AND (split_part(name, '/'::text, 3) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) AND ((char_length(split_part(name, '/'::text, 4)) >= 3) AND (char_length(split_part(name, '/'::text, 4)) <= 160)) AND (split_part(name, '/'::text, 4) ~ '^[A-Za-z0-9][A-Za-z0-9_.-]*[A-Za-z0-9]$'::text) AND (EXISTS ( SELECT 1
   FROM memberships m
  WHERE (((m.organization_id)::text = split_part(objects.name, '/'::text, 1)) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.status = 'active'::membership_status) AND request_image_folder_allows(split_part(objects.name, '/'::text, 2), m.role))))));


-- 2. 공지 대상 확인 · 트리거 · 함수 · 칸
drop trigger if exists announcements_sync_target on public.announcements;
drop function if exists public.announcements_sync_target();

alter table public.announcements drop constraint if exists announcements_target_check;
alter table public.announcements drop constraint if exists announcements_check1;
alter table public.announcements
  add constraint announcements_check1
  check ((target_scope = 'everyone'::announcement_target_scope) or ((target_scope = 'roles'::announcement_target_scope) and (cardinality(target_roles) > 0)));

drop function if exists public.is_announcement_target(uuid, public.announcement_target_scope, public.org_tier[], text[], uuid[]);
drop function if exists public.member_employment_type(uuid, uuid, date);
drop function if exists public.announcement_target_tiers_from_roles(public.organization_role[]);
drop function if exists public.announcement_target_employment_from_roles(public.organization_role[]);
drop function if exists public.request_image_folder_open(text);

alter table public.announcements drop constraint if exists announcements_target_employment_types_check;
alter table public.announcements
  drop column if exists target_tiers,
  drop column if exists target_employment_types,
  drop column if exists target_team_ids;

comment on column public.announcements.target_roles is null;

commit;
