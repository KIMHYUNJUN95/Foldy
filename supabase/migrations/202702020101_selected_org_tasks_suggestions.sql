-- PMS 0-F 「안 C」 2차 — 할 일 · 제안함 표에 「선택한 회사」 제한 정책 덧대기 (2026-12-24).
-- 설계: docs/engineering/17-multi-tenant-foundation.md §3-4 「안 C」. 1차: 202612080201(도우미) · 202612080202(표 15개).
--
-- 왜: 이 표들의 읽기 정책은 「내가 속한 회사 전부」를 연다. 두 회사에 속한 사람이 회사 A 를 고른 요청에서도 회사 B 의
--     할 일 · 제안이 DB 에서는 읽힌다(앱이 organization_id 조건으로 거른다). 1차 표와 같이 DB 에서 한 겹 더 좁힌다.
--
-- 무엇을: 표마다 RESTRICTIVE 정책 "org selected: <표>" 하나를 **더한다**. 기존 PERMISSIVE 정책 · 권한 · 함수는 건드리지 않는다.
--     RESTRICTIVE 는 기존 정책과 AND 로 묶이므로 넓히지 못하고 좁히기만 한다.
--   · 회사 칸이 있는 표 8개(tasks · task_occurrence_order · task_occurrence_state · task_report_schedules · staff_suggestions ·
--     staff_suggestion_comments · staff_suggestion_events · staff_suggestion_references):
--       organization_id = any ((select public.selected_organization_ids()))
--   · 회사 칸이 없는 자식 표 2개(task_participants · task_updates) — 부모 tasks 의 회사로:
--       exists (select 1 from public.tasks t where t.id = <표>.task_id and t.organization_id = any ((select public.selected_organization_ids())))
--
-- 머리말 `x-foldy-org` 가 없는 요청(브라우저 · 실시간 구독 · 저장소 · 머리말을 싣지 않는 코드)은 selected_organization_ids() 가
-- 「소속 전부(+ 승인된 비상 접근 회사)」를 돌려주므로 **지금과 한 줄도 다르지 않다.** 회사 1곳 사용자도 같다. 서비스 롤은 RLS 를
-- 건너뛰어 무관하다. 플랫폼 운영자 예외 갈래는 두지 않는다(202612090101 에서 1차 표도 없앴다 — 비상 접근은 도우미가 처리).
--
-- 확인한 것(로컬 DB, 2026-12-24):
--   · 되풀이(recursion) 없음 — tasks 의 정책은 자기 칸과 SECURITY DEFINER 도우미(is_task_participant · is_project_participant)만 본다.
--     도우미는 표 주인 권한으로 돌아 자식 표의 RLS 를 다시 타지 않는다. 자식 표 정책 → tasks 정책 → 도우미에서 끝난다.
--   · 자식 표의 exists 는 사용자 권한으로 tasks 를 읽는다(tasks 의 RLS · 이 정책 포함). 기존 자식 표 읽기 정책도 같은 꼴이라
--     「자식은 보이는데 부모가 안 보이는」 줄은 원래 없다 — 새로 가려지는 것은 고르지 않은 회사 줄뿐.
--   · 지운 할 일(tasks.deleted_at)은 RLS 가 가리지 않는다(앱이 거른다). 이 정책도 deleted_at 을 보지 않는다 — 그대로.
--   · 계산 비용 — selected_organization_ids() 는 `( select … )` 로 감싸 쿼리당 한 번(InitPlan). 자식 표의 exists 는 기존
--     정책의 exists 와 같은 꼴이라 계획기가 같은 방식(해시 한 번 또는 tasks 기본 키 조회)으로 푼다 — EXPLAIN ANALYZE 로 확인.
--   · 쓰기 — authenticated 는 이 10개 표에 SELECT 권한만 있다(쓰기는 서버 키). with check 는 지금 닿지 않으며, 나중에 쓰기 권한이
--     생겨도 같은 경계가 걸리게 미리 둔다. 이 표를 돌려주는 authenticated 실행 가능 SECURITY DEFINER 함수는 없다
--     (is_task_participant · can_view_staff_suggestion 은 본인 참여 여부 참/거짓만).
--   · 실시간(supabase_realtime: tasks · task_participants · task_updates · task_occurrence_state) — 구독 판정에는 머리말이 없어
--     지금처럼 소속 전부. 판정마다 도우미 호출이 한 번 늘 뿐이다(1차 표 reservations · guest_messages 와 같음).
--
-- 넣지 않은 것: projects · project_participants · project_sections — 이번 범위 밖(다음 차례 후보, 문서 17 §3-4).
--
-- 적용 순서: 앱 배포와 순서 무관. 마이그레이션이 먼저면 머리말을 싣지 않는 옛 코드는 지금과 같고, 앱이 먼저면 머리말을
-- 읽는 정책이 없어 지금과 같다. 둘 다 있어야 좁혀진다. 선행: 202612080201 · 202612100101(selected_organization_ids).
--
-- 확인(읽기만) — 10줄, 모두 RESTRICTIVE · ALL · {authenticated}:
--   select tablename, policyname, permissive, cmd, roles
--     from pg_policies
--    where schemaname = 'public' and policyname like 'org selected: %'
--      and tablename in ('tasks','task_participants','task_updates','task_occurrence_order','task_occurrence_state',
--                        'task_report_schedules','staff_suggestions','staff_suggestion_comments',
--                        'staff_suggestion_events','staff_suggestion_references')
--    order by tablename;
--   -- 기존 정책 수가 그대로인지(적용 전후 같은 값이어야 한다):
--   select tablename, count(*) filter (where permissive = 'PERMISSIVE') as permissive_policies
--     from pg_policies
--    where schemaname = 'public'
--      and tablename in ('tasks','task_participants','task_updates','task_occurrence_order','task_occurrence_state',
--                        'task_report_schedules','staff_suggestions','staff_suggestion_comments',
--                        'staff_suggestion_events','staff_suggestion_references')
--    group by tablename order by tablename;
--
-- 되돌리기(rollback) — 코드와 순서 무관(정책이 없으면 머리말은 그냥 무시된다):
--   drop policy if exists "org selected: tasks" on public.tasks;
--   drop policy if exists "org selected: task_participants" on public.task_participants;
--   drop policy if exists "org selected: task_updates" on public.task_updates;
--   drop policy if exists "org selected: task_occurrence_order" on public.task_occurrence_order;
--   drop policy if exists "org selected: task_occurrence_state" on public.task_occurrence_state;
--   drop policy if exists "org selected: task_report_schedules" on public.task_report_schedules;
--   drop policy if exists "org selected: staff_suggestions" on public.staff_suggestions;
--   drop policy if exists "org selected: staff_suggestion_comments" on public.staff_suggestion_comments;
--   drop policy if exists "org selected: staff_suggestion_events" on public.staff_suggestion_events;
--   drop policy if exists "org selected: staff_suggestion_references" on public.staff_suggestion_references;

begin;

set local lock_timeout = '5s';

-- ── 회사 칸이 있는 표 ────────────────────────────────────────────────────────

drop policy if exists "org selected: tasks" on public.tasks;
create policy "org selected: tasks" on public.tasks
  as restrictive
  for all
  to authenticated
  using (organization_id = any ((select public.selected_organization_ids())::uuid[]))
  with check (organization_id = any ((select public.selected_organization_ids())::uuid[]));

drop policy if exists "org selected: task_occurrence_order" on public.task_occurrence_order;
create policy "org selected: task_occurrence_order" on public.task_occurrence_order
  as restrictive
  for all
  to authenticated
  using (organization_id = any ((select public.selected_organization_ids())::uuid[]))
  with check (organization_id = any ((select public.selected_organization_ids())::uuid[]));

drop policy if exists "org selected: task_occurrence_state" on public.task_occurrence_state;
create policy "org selected: task_occurrence_state" on public.task_occurrence_state
  as restrictive
  for all
  to authenticated
  using (organization_id = any ((select public.selected_organization_ids())::uuid[]))
  with check (organization_id = any ((select public.selected_organization_ids())::uuid[]));

drop policy if exists "org selected: task_report_schedules" on public.task_report_schedules;
create policy "org selected: task_report_schedules" on public.task_report_schedules
  as restrictive
  for all
  to authenticated
  using (organization_id = any ((select public.selected_organization_ids())::uuid[]))
  with check (organization_id = any ((select public.selected_organization_ids())::uuid[]));

drop policy if exists "org selected: staff_suggestions" on public.staff_suggestions;
create policy "org selected: staff_suggestions" on public.staff_suggestions
  as restrictive
  for all
  to authenticated
  using (organization_id = any ((select public.selected_organization_ids())::uuid[]))
  with check (organization_id = any ((select public.selected_organization_ids())::uuid[]));

drop policy if exists "org selected: staff_suggestion_comments" on public.staff_suggestion_comments;
create policy "org selected: staff_suggestion_comments" on public.staff_suggestion_comments
  as restrictive
  for all
  to authenticated
  using (organization_id = any ((select public.selected_organization_ids())::uuid[]))
  with check (organization_id = any ((select public.selected_organization_ids())::uuid[]));

drop policy if exists "org selected: staff_suggestion_events" on public.staff_suggestion_events;
create policy "org selected: staff_suggestion_events" on public.staff_suggestion_events
  as restrictive
  for all
  to authenticated
  using (organization_id = any ((select public.selected_organization_ids())::uuid[]))
  with check (organization_id = any ((select public.selected_organization_ids())::uuid[]));

drop policy if exists "org selected: staff_suggestion_references" on public.staff_suggestion_references;
create policy "org selected: staff_suggestion_references" on public.staff_suggestion_references
  as restrictive
  for all
  to authenticated
  using (organization_id = any ((select public.selected_organization_ids())::uuid[]))
  with check (organization_id = any ((select public.selected_organization_ids())::uuid[]));

-- ── 회사 칸이 없는 자식 표 — 부모 tasks 의 회사로 ────────────────────────────

drop policy if exists "org selected: task_participants" on public.task_participants;
create policy "org selected: task_participants" on public.task_participants
  as restrictive
  for all
  to authenticated
  using (exists (select 1 from public.tasks t where t.id = task_participants.task_id and t.organization_id = any ((select public.selected_organization_ids())::uuid[])))
  with check (exists (select 1 from public.tasks t where t.id = task_participants.task_id and t.organization_id = any ((select public.selected_organization_ids())::uuid[])));

drop policy if exists "org selected: task_updates" on public.task_updates;
create policy "org selected: task_updates" on public.task_updates
  as restrictive
  for all
  to authenticated
  using (exists (select 1 from public.tasks t where t.id = task_updates.task_id and t.organization_id = any ((select public.selected_organization_ids())::uuid[])))
  with check (exists (select 1 from public.tasks t where t.id = task_updates.task_id and t.organization_id = any ((select public.selected_organization_ids())::uuid[])));

commit;
