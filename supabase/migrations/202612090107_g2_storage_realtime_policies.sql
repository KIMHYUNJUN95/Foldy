-- 0-G G2 — 운영자(platform_admins) 통과 줄을 RLS 정책에서 뺀다 (g2_storage_realtime_policies, 202612090101 뒤에 적용).
-- 근거: docs/engineering/17-appendix/17e-0G.md §4(REMOVE · BREAKGLASS) · §6 G2.
-- 각 정책은 적용 전 pg_policies 의 식을 그대로 다시 만들고, 운영자 갈래(is_platform_admin() · platform_admins 존재 확인)만 지운다.
-- 운영자 갈래만 있던 정책은 지우기만 한다. 비상 접근(has_platform_access)은 G3 에서 붙인다.
-- 되돌리기: 이 파일 이전의 정의는 20261208* 이전 마이그레이션에 있다 — 되돌릴 땐 새 마이그레이션으로 다시 만든다.

begin;
set local lock_timeout = '5s';
set local search_path = public, extensions;

drop policy if exists "guest_messages_live_viewers_receive" on realtime.messages;
create policy "guest_messages_live_viewers_receive" on realtime.messages
  as permissive for select to authenticated
  using (((extension = 'broadcast'::text) AND (( SELECT realtime.topic() AS topic) ~~ 'guest-messages:%'::text) AND ((EXISTS ( SELECT 1
   FROM memberships m
  WHERE ((m.user_id = ( SELECT auth.uid() AS uid)) AND (m.status = 'active'::membership_status) AND (('guest-messages:'::text || (m.organization_id)::text) = ( SELECT realtime.topic() AS topic)) AND public.has_capability(m.organization_id, ( SELECT auth.uid() AS uid), 'guest_messages.view'::text)))))));

drop policy if exists "guest message media: viewers can read" on storage.objects;
create policy "guest message media: viewers can read" on storage.objects
  as permissive for select to authenticated
  using (((bucket_id = 'guest-message-media'::text) AND (public.has_capability(
CASE
    WHEN (split_part(name, '/'::text, 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) THEN (split_part(name, '/'::text, 1))::uuid
    ELSE NULL::uuid
END, ( SELECT auth.uid() AS uid), 'guest_messages.view'::text))));

drop policy if exists "org members can delete annual leave request images" on storage.objects;
create policy "org members can delete annual leave request images" on storage.objects
  as permissive for delete to authenticated
  using (((bucket_id = 'request-images'::text) AND (array_length(string_to_array(name, '/'::text), 1) = 4) AND (split_part(name, '/'::text, 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) AND (split_part(name, '/'::text, 2) = 'annual-leave-requests'::text) AND (split_part(name, '/'::text, 3) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) AND (((EXISTS ( SELECT 1
   FROM memberships m
  WHERE (((m.organization_id)::text = split_part(objects.name, '/'::text, 1)) AND (m.user_id = auth.uid()) AND (m.status = 'active'::membership_status)))) AND ((owner_id = (auth.uid())::text) OR public.has_capability(
CASE
    WHEN (split_part(name, '/'::text, 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) THEN (split_part(name, '/'::text, 1))::uuid
    ELSE NULL::uuid
END, auth.uid(), 'leave.approve'::text))))));

drop policy if exists "org members can delete request images" on storage.objects;
create policy "org members can delete request images" on storage.objects
  as permissive for delete to authenticated
  using (((bucket_id = 'request-images'::text) AND (array_length(string_to_array(name, '/'::text), 1) = 4) AND (split_part(name, '/'::text, 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) AND (split_part(name, '/'::text, 3) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) AND (((EXISTS ( SELECT 1
   FROM memberships m
  WHERE (((m.organization_id)::text = split_part(objects.name, '/'::text, 1)) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.status = 'active'::membership_status) AND public.request_image_folder_allows(split_part(objects.name, '/'::text, 2), m.role)))) AND ((owner_id = (( SELECT auth.uid() AS uid))::text) OR public.has_capability(
CASE
    WHEN (split_part(name, '/'::text, 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) THEN (split_part(name, '/'::text, 1))::uuid
    ELSE NULL::uuid
END, ( SELECT auth.uid() AS uid),
CASE
    WHEN (split_part(name, '/'::text, 2) = 'linen-returns'::text) THEN 'linen.manage'::text
    ELSE 'request.delete_any'::text
END))))));

drop policy if exists "org members can upload announcement images" on storage.objects;
create policy "org members can upload announcement images" on storage.objects
  as permissive for insert to authenticated
  with check (((bucket_id = 'announcement-images'::text) AND (array_length(string_to_array(name, '/'::text), 1) = 3) AND (split_part(name, '/'::text, 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) AND (split_part(name, '/'::text, 2) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) AND ((char_length(split_part(name, '/'::text, 3)) >= 3) AND (char_length(split_part(name, '/'::text, 3)) <= 160)) AND (split_part(name, '/'::text, 3) ~ '^[A-Za-z0-9][A-Za-z0-9_.-]*[A-Za-z0-9]$'::text) AND (public.has_capability(
CASE
    WHEN (split_part(name, '/'::text, 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) THEN (split_part(name, '/'::text, 1))::uuid
    ELSE NULL::uuid
END, auth.uid(), 'announcement.create'::text))));

drop policy if exists "org members can upload annual leave request images" on storage.objects;
create policy "org members can upload annual leave request images" on storage.objects
  as permissive for insert to authenticated
  with check (((bucket_id = 'request-images'::text) AND (array_length(string_to_array(name, '/'::text), 1) = 4) AND (split_part(name, '/'::text, 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) AND (split_part(name, '/'::text, 2) = 'annual-leave-requests'::text) AND (split_part(name, '/'::text, 3) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) AND ((char_length(split_part(name, '/'::text, 4)) >= 3) AND (char_length(split_part(name, '/'::text, 4)) <= 160)) AND (split_part(name, '/'::text, 4) ~ '^[A-Za-z0-9][A-Za-z0-9_.-]*[A-Za-z0-9]$'::text) AND ((EXISTS ( SELECT 1
   FROM memberships m
  WHERE (((m.organization_id)::text = split_part(objects.name, '/'::text, 1)) AND (m.user_id = auth.uid()) AND (m.status = 'active'::membership_status)))))));

drop policy if exists "org members can upload request images" on storage.objects;
create policy "org members can upload request images" on storage.objects
  as permissive for insert to authenticated
  with check (((bucket_id = 'request-images'::text) AND (array_length(string_to_array(name, '/'::text), 1) = 4) AND (split_part(name, '/'::text, 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) AND (split_part(name, '/'::text, 3) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) AND ((char_length(split_part(name, '/'::text, 4)) >= 3) AND (char_length(split_part(name, '/'::text, 4)) <= 160)) AND (split_part(name, '/'::text, 4) ~ '^[A-Za-z0-9][A-Za-z0-9_.-]*[A-Za-z0-9]$'::text) AND ((EXISTS ( SELECT 1
   FROM memberships m
  WHERE (((m.organization_id)::text = split_part(objects.name, '/'::text, 1)) AND (m.user_id = ( SELECT auth.uid() AS uid)) AND (m.status = 'active'::membership_status) AND public.request_image_folder_allows(split_part(objects.name, '/'::text, 2), m.role)))))));

commit;
