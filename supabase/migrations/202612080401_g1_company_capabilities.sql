-- 0-G G1 — 「개발자만」 회사 일을 회사 권한 키로 (2026-12-08, 설계 docs/engineering/17-appendix/17e-0G.md §5-1 · G-D4).
--
-- ① 새 키 5개 등록 — 개인 부여 가능 · 기한 안 물음 · 차단 없음, platform_bypass 는 G2 까지 true(기존 키와 같음).
--    대표 · 전무 기본: board.edit_any(남의 게시글 고치기) · complaint.edit_any(접수 지난 불만 · 남의 댓글 고치기)
--                    task.manage_any(남의 할 일 · 프로젝트 관리) · attendance.correction_takeover(남이 잡은 근태 정정 넘겨받기, D2 2026-12-09)
--    **기본 역할 없음**(개인 부여로만, D1 2026-12-09): suggestion.manage_any(제안함 모두 보기 · 상태 · 댓글)
-- ② 대표 · 전무 기본값 더하기 — automation.manage · cleaning.assign_swap · property_room_manage (예전엔 역할 기본 없이 개발자만 통과).
--    + board.moderate 에 전무 줄 명시(G-D8: 어드민은 모든 키 기본, 예외 suggestion.manage_any 하나).
-- ③ 제안함 · 할 일 · 프로젝트 읽기 정책에 회사 키 갈래를 **새 정책으로** 더한다. 예전엔 `is_platform_admin()` 갈래로만 회사 전체가
--    보였다. 플랫폼 갈래는 지우지 않는다(G2 범위). permissive 정책끼리는 OR 이라 기존 사람의 보기는 줄지 않는다.
--    쓰기는 모두 서버 액션(service role)이 앱 게이트 뒤에서 하므로 **읽기(SELECT)만** 연다 — tasks 도 SELECT 만(검사 지적 2026-12-09).
--    예전 판이 로컬에 만든 tasks UPDATE · DELETE 정책과 suggestion.manage_any 역할 기본값은 아래에서 지운다(다시 돌려도 같은 결과).
--    `capability_organization_ids()` 는 security definer · stable 이라 `(select ...)` 로 감싸 질의당 한 번만 돈다.
--
-- 레지스트리 원본: src/config/capabilities.ts (foundation 202609100001 생성 구간도 같이 고침 — 이미 적용된 DB 는 이 파일이 행을 넣는다).
-- 두 번 돌려도 같은 결과: 정책 행은 on conflict do update, 역할 행은 do nothing, RLS 정책은 drop if exists 뒤 create.

begin;
--
-- 되돌리기(필요할 때 사람이 직접): 아래 create policy 이름들을 drop · capability_roles 에서 ②의 owner/전무 줄과 ①의 키 줄 ·
--   capability_policies 에서 ①의 키 줄 · membership_permission_overrides 의 ①의 키 줄을 지운다.

insert into public.capability_policies (capability, individual_grant, individual_deny, platform_bypass) values
  ('board.edit_any', true, false, true),
  ('complaint.edit_any', true, false, true),
  ('task.manage_any', true, false, true),
  ('suggestion.manage_any', true, false, true),
  ('attendance.correction_takeover', true, false, true)
on conflict (capability) do update set
  individual_grant = excluded.individual_grant,
  individual_deny = excluded.individual_deny,
  platform_bypass = excluded.platform_bypass;

insert into public.capability_roles (capability, role) values
  ('board.edit_any', 'owner'::public.organization_role),
  ('board.edit_any', 'senior_managing_director'::public.organization_role),
  ('complaint.edit_any', 'owner'::public.organization_role),
  ('complaint.edit_any', 'senior_managing_director'::public.organization_role),
  ('task.manage_any', 'owner'::public.organization_role),
  ('task.manage_any', 'senior_managing_director'::public.organization_role),
  ('attendance.correction_takeover', 'owner'::public.organization_role),
  ('attendance.correction_takeover', 'senior_managing_director'::public.organization_role),
  ('automation.manage', 'owner'::public.organization_role),
  ('automation.manage', 'senior_managing_director'::public.organization_role),
  ('cleaning.assign_swap', 'owner'::public.organization_role),
  ('cleaning.assign_swap', 'senior_managing_director'::public.organization_role),
  ('property_room_manage', 'owner'::public.organization_role),
  ('property_room_manage', 'senior_managing_director'::public.organization_role),
  -- G-D8(2026-12-09): 어드민(대표 · 전무)은 모든 키 기본 — 예전에 대표 줄만 있던 키에 전무를 명시한다(판정 결과는 같음, 규칙을 행으로).
  ('board.moderate', 'senior_managing_director'::public.organization_role)
on conflict do nothing;

-- D1(2026-12-09): 제안함 전체 관리는 역할 기본 없이 개인 부여로만.
delete from public.capability_roles where capability = 'suggestion.manage_any';

-- ③ 제안함 — suggestion.manage_any 를 가진 회사의 제안 · 댓글 · 기록 · 참조를 읽는다.
drop policy if exists "suggestion managers can read staff suggestions" on public.staff_suggestions;
create policy "suggestion managers can read staff suggestions" on public.staff_suggestions
  for select to authenticated
  using (organization_id = any ((select public.capability_organization_ids('suggestion.manage_any'))::uuid[]));

drop policy if exists "suggestion managers can read staff suggestion comments" on public.staff_suggestion_comments;
create policy "suggestion managers can read staff suggestion comments" on public.staff_suggestion_comments
  for select to authenticated
  using (organization_id = any ((select public.capability_organization_ids('suggestion.manage_any'))::uuid[]));

drop policy if exists "suggestion managers can read staff suggestion events" on public.staff_suggestion_events;
create policy "suggestion managers can read staff suggestion events" on public.staff_suggestion_events
  for select to authenticated
  using (organization_id = any ((select public.capability_organization_ids('suggestion.manage_any'))::uuid[]));

drop policy if exists "suggestion managers can read staff suggestion references" on public.staff_suggestion_references;
create policy "suggestion managers can read staff suggestion references" on public.staff_suggestion_references
  for select to authenticated
  using (organization_id = any ((select public.capability_organization_ids('suggestion.manage_any'))::uuid[]));

-- ③ 할 일 · 프로젝트 — task.manage_any 를 가진 회사의 할 일 · 프로젝트 전체.
drop policy if exists "task managers can read tasks" on public.tasks;
create policy "task managers can read tasks" on public.tasks
  for select to authenticated
  using (organization_id = any ((select public.capability_organization_ids('task.manage_any'))::uuid[]));

-- 쓰기 정책은 두지 않는다(쓰기는 service role + 앱 게이트). 예전 판이 만든 것만 지운다.
drop policy if exists "task managers can update tasks" on public.tasks;
drop policy if exists "task managers can delete tasks" on public.tasks;

drop policy if exists "task managers can read task participants" on public.task_participants;
create policy "task managers can read task participants" on public.task_participants
  for select to authenticated
  using (exists (
    select 1 from public.tasks t
    where t.id = task_participants.task_id
      and t.organization_id = any ((select public.capability_organization_ids('task.manage_any'))::uuid[])
  ));

drop policy if exists "task managers can read task updates" on public.task_updates;
create policy "task managers can read task updates" on public.task_updates
  for select to authenticated
  using (exists (
    select 1 from public.tasks t
    where t.id = task_updates.task_id
      and t.organization_id = any ((select public.capability_organization_ids('task.manage_any'))::uuid[])
  ));

drop policy if exists "task managers can read occurrence state" on public.task_occurrence_state;
create policy "task managers can read occurrence state" on public.task_occurrence_state
  for select to authenticated
  using (organization_id = any ((select public.capability_organization_ids('task.manage_any'))::uuid[]));

drop policy if exists "task managers can read occurrence order" on public.task_occurrence_order;
create policy "task managers can read occurrence order" on public.task_occurrence_order
  for select to authenticated
  using (organization_id = any ((select public.capability_organization_ids('task.manage_any'))::uuid[]));

drop policy if exists "task managers can read projects" on public.projects;
create policy "task managers can read projects" on public.projects
  for select to authenticated
  using (organization_id = any ((select public.capability_organization_ids('task.manage_any'))::uuid[]));

drop policy if exists "task managers can read project participants" on public.project_participants;
create policy "task managers can read project participants" on public.project_participants
  for select to authenticated
  using (exists (
    select 1 from public.projects p
    where p.id = project_participants.project_id
      and p.organization_id = any ((select public.capability_organization_ids('task.manage_any'))::uuid[])
  ));

drop policy if exists "task managers can read project sections" on public.project_sections;
create policy "task managers can read project sections" on public.project_sections
  for select to authenticated
  using (exists (
    select 1 from public.projects p
    where p.id = project_sections.project_id
      and p.organization_id = any ((select public.capability_organization_ids('task.manage_any'))::uuid[])
  ));

commit;
