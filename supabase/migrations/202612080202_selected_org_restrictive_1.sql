-- PMS 0-F 5단계 「안 C」 2/2 — 개인 정보 · 돈 표 1차에 「선택한 회사」 제한 정책 덧대기 (2026-12-08).
-- 설계: docs/engineering/17-multi-tenant-foundation.md §3-4 · docs/engineering/05-rls-permissions.md 「선택한 회사 덧대기」.
--
-- 표마다 RESTRICTIVE 정책 하나를 **더한다**(기존 PERMISSIVE 정책은 그대로 — 바꾸지 않음). RESTRICTIVE 는 기존 정책과 AND 로
-- 묶이므로 권한을 넓히지 못하고 좁히기만 한다:
--   organization_id = any (selected_organization_ids())  또는  (플랫폼 관리자 그리고 머리말 없음).
-- 플랫폼 관리자도 머리말이 있으면 그 회사 하나로 좁혀진다(2026-12-08 독립 검사 — 개발자 계정은 고객 회사 멤버이기도 해서
-- 「앱 버그 방어」가 가장 필요한 경우). 머리말 없는 플랫폼 세션(/platform)은 지금처럼 전부.
-- 머리말 `x-foldy-org` 가 없는 요청(브라우저 · 실시간 · 저장소 · 옛 코드)은 selected_organization_ids() 가 소속 전부를
-- 돌려주므로 지금과 같다. 회사 1곳 사용자는 머리말이 있든 없든 같다. 서비스 롤은 RLS 를 건너뛰어 영향 없음.
-- 대상은 `to authenticated` 만(anon 은 이 표들에 권한이 없다).
--
-- 표 고르기(로컬 DB 로 확인 — organization_id not null · RLS 켜짐 · authenticated 정책 있음):
--   표 권한(전체 또는 열 단위)이 있는 14개 + staff_id_documents(authenticated 정책은 있고 표 권한은 없다 — 지금은 효과 없음,
--   나중에 권한이 생겨도 같은 경계가 걸리게 미리 둔다).
-- 넣지 않은 것: 급여 표(payroll_* · org_payroll_settings · member_bank_accounts*) · checkin 스키마 — authenticated 권한이
--   아예 없다(서비스 롤만). 그 상태는 가드 테스트 src/lib/__tests__/selected-org-rls.test.ts 가 지킨다.
--
-- 되돌리기(rollback):
--   drop policy if exists "org selected: reservations" on public.reservations;
--   drop policy if exists "org selected: reservation_internal_notes" on public.reservation_internal_notes;
--   drop policy if exists "org selected: guest_conversations" on public.guest_conversations;
--   drop policy if exists "org selected: guest_messages" on public.guest_messages;
--   drop policy if exists "org selected: guest_message_outbox" on public.guest_message_outbox;
--   drop policy if exists "org selected: customer_complaints" on public.customer_complaints;
--   drop policy if exists "org selected: lost_items" on public.lost_items;
--   drop policy if exists "org selected: staff_id_documents" on public.staff_id_documents;
--   drop policy if exists "org selected: job_applications" on public.job_applications;
--   drop policy if exists "org selected: attendance_sessions" on public.attendance_sessions;
--   drop policy if exists "org selected: attendance_breaks" on public.attendance_breaks;
--   drop policy if exists "org selected: attendance_correction_requests" on public.attendance_correction_requests;
--   drop policy if exists "org selected: attendance_month_snapshots" on public.attendance_month_snapshots;
--   drop policy if exists "org selected: attendance_pay_allowances" on public.attendance_pay_allowances;
--   drop policy if exists "org selected: hourly_rate_history" on public.hourly_rate_history;

begin;

set local lock_timeout = '5s';

drop policy if exists "org selected: reservations" on public.reservations;
create policy "org selected: reservations" on public.reservations
  as restrictive
  for all
  to authenticated
  using ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())))
  with check ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())));

drop policy if exists "org selected: reservation_internal_notes" on public.reservation_internal_notes;
create policy "org selected: reservation_internal_notes" on public.reservation_internal_notes
  as restrictive
  for all
  to authenticated
  using ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())))
  with check ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())));

drop policy if exists "org selected: guest_conversations" on public.guest_conversations;
create policy "org selected: guest_conversations" on public.guest_conversations
  as restrictive
  for all
  to authenticated
  using ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())))
  with check ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())));

drop policy if exists "org selected: guest_messages" on public.guest_messages;
create policy "org selected: guest_messages" on public.guest_messages
  as restrictive
  for all
  to authenticated
  using ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())))
  with check ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())));

drop policy if exists "org selected: guest_message_outbox" on public.guest_message_outbox;
create policy "org selected: guest_message_outbox" on public.guest_message_outbox
  as restrictive
  for all
  to authenticated
  using ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())))
  with check ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())));

drop policy if exists "org selected: customer_complaints" on public.customer_complaints;
create policy "org selected: customer_complaints" on public.customer_complaints
  as restrictive
  for all
  to authenticated
  using ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())))
  with check ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())));

drop policy if exists "org selected: lost_items" on public.lost_items;
create policy "org selected: lost_items" on public.lost_items
  as restrictive
  for all
  to authenticated
  using ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())))
  with check ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())));

drop policy if exists "org selected: staff_id_documents" on public.staff_id_documents;
create policy "org selected: staff_id_documents" on public.staff_id_documents
  as restrictive
  for all
  to authenticated
  using ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())))
  with check ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())));

drop policy if exists "org selected: job_applications" on public.job_applications;
create policy "org selected: job_applications" on public.job_applications
  as restrictive
  for all
  to authenticated
  using ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())))
  with check ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())));

drop policy if exists "org selected: attendance_sessions" on public.attendance_sessions;
create policy "org selected: attendance_sessions" on public.attendance_sessions
  as restrictive
  for all
  to authenticated
  using ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())))
  with check ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())));

drop policy if exists "org selected: attendance_breaks" on public.attendance_breaks;
create policy "org selected: attendance_breaks" on public.attendance_breaks
  as restrictive
  for all
  to authenticated
  using ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())))
  with check ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())));

drop policy if exists "org selected: attendance_correction_requests" on public.attendance_correction_requests;
create policy "org selected: attendance_correction_requests" on public.attendance_correction_requests
  as restrictive
  for all
  to authenticated
  using ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())))
  with check ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())));

drop policy if exists "org selected: attendance_month_snapshots" on public.attendance_month_snapshots;
create policy "org selected: attendance_month_snapshots" on public.attendance_month_snapshots
  as restrictive
  for all
  to authenticated
  using ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())))
  with check ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())));

drop policy if exists "org selected: attendance_pay_allowances" on public.attendance_pay_allowances;
create policy "org selected: attendance_pay_allowances" on public.attendance_pay_allowances
  as restrictive
  for all
  to authenticated
  using ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())))
  with check ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())));

drop policy if exists "org selected: hourly_rate_history" on public.hourly_rate_history;
create policy "org selected: hourly_rate_history" on public.hourly_rate_history
  as restrictive
  for all
  to authenticated
  using ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())))
  with check ((organization_id = any ((select public.selected_organization_ids())::uuid[])) or ((select public.is_platform_admin()) and not (select public.selected_organization_header_present())));

commit;
