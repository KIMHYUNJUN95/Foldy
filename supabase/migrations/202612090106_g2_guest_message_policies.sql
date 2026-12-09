-- 0-G G2 — 운영자(platform_admins) 통과 줄을 RLS 정책에서 뺀다 (g2_guest_message_policies, 202612090101 뒤에 적용).
-- 근거: docs/engineering/17-appendix/17e-0G.md §4(REMOVE · BREAKGLASS) · §6 G2.
-- 각 정책은 적용 전 pg_policies 의 식을 그대로 다시 만들고, 운영자 갈래(is_platform_admin() · platform_admins 존재 확인)만 지운다.
-- 운영자 갈래만 있던 정책은 지우기만 한다. 비상 접근(has_platform_access)은 G3 에서 붙인다.
-- 되돌리기: 이 파일 이전의 정의는 20261208* 이전 마이그레이션에 있다 — 되돌릴 땐 새 마이그레이션으로 다시 만든다.

begin;
set local lock_timeout = '5s';
set local search_path = public, extensions;

drop policy if exists "auto message rules: managers can read" on public.auto_message_rules;
create policy "auto message rules: managers can read" on public.auto_message_rules
  as permissive for select to authenticated
  using ((has_capability(organization_id, ( SELECT auth.uid() AS uid), 'guest_messages.manage'::text)));

drop policy if exists "guest conversations: viewers can read" on public.guest_conversations;
create policy "guest conversations: viewers can read" on public.guest_conversations
  as permissive for select to authenticated
  using ((has_capability(organization_id, ( SELECT auth.uid() AS uid), 'guest_messages.view'::text)));

drop policy if exists "guest message links: viewers can read" on public.guest_message_links;
create policy "guest message links: viewers can read" on public.guest_message_links
  as permissive for select to authenticated
  using ((has_capability(organization_id, ( SELECT auth.uid() AS uid), 'guest_messages.view'::text)));

drop policy if exists "guest message outbox: viewers can read" on public.guest_message_outbox;
create policy "guest message outbox: viewers can read" on public.guest_message_outbox
  as permissive for select to authenticated
  using ((has_capability(organization_id, ( SELECT auth.uid() AS uid), 'guest_messages.view'::text)));

drop policy if exists "guest saved replies: viewers can read" on public.guest_message_saved_replies;
create policy "guest saved replies: viewers can read" on public.guest_message_saved_replies
  as permissive for select to authenticated
  using ((has_capability(organization_id, ( SELECT auth.uid() AS uid), 'guest_messages.view'::text)));

drop policy if exists "guest messages: viewers can read" on public.guest_messages;
create policy "guest messages: viewers can read" on public.guest_messages
  as permissive for select to authenticated
  using ((has_capability(organization_id, ( SELECT auth.uid() AS uid), 'guest_messages.view'::text)));

commit;
