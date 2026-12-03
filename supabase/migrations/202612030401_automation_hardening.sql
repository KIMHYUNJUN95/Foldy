-- 자동화 관제실 점검 수정(2026-12-03) — 표 권한 회수.
-- 문서: docs/product/36-automation-control.md 「점검 수정(2026-12-03)」 · docs/engineering/05-rls-permissions.md 「자동화 관제실 점검 수정(2026-12-03)」
--
-- 대상 표 6개: automation_jobs · automation_destinations · automation_runs · automation_setting_logs ·
--   cleaning_list_assignees · cleaning_list_extra_rooms.
--
-- ① 쓰기 권한 회수 — anon · authenticated 의 insert · update · delete · truncate · references · trigger.
--    Supabase 기본 grant 로 남아 있던 TRUNCATE 는 RLS 를 거치지 않는다 — 로그인만 한 사람이 발송 기록 · 설정을
--    통째로 비울 수 있었다. 앱의 쓰기는 모두 서버(service_role + 회사 범위 · capability 검사)다.
-- ② 읽기(select)도 회수한다(결정). 이 표들을 읽는 곳은 전부 서버의 service_role 클라이언트다
--    (src/actions/ops-automation.ts · src/lib/automation/* · src/lib/cleaning-assign/* · src/app/admin/cleaning-assign/actions.ts).
--    브라우저 클라이언트 · realtime 구독은 없다. 읽기 경로를 하나(서버)로 묶어, 정책이 넓어져도 새는 길이 없게 한다.
-- ③ RLS 와 「ops admins can read」 정책은 그대로 둔다(겹 방어 — 나중에 select 를 다시 열어도 회사 범위가 지켜진다).
--
-- 여러 번 적용해도 같다(revoke 는 이미 없는 권한이면 아무 일도 하지 않는다).
--
-- 되돌리기(rollback) — 읽기만 다시 열 때:
--   grant select on public.automation_jobs, public.automation_destinations, public.automation_runs,
--     public.automation_setting_logs, public.cleaning_list_assignees, public.cleaning_list_extra_rooms to authenticated;
--   (쓰기 · truncate 권한은 되돌리지 않는다 — 예전 상태가 TRUNCATE 구멍이었다.)

revoke insert, update, delete, truncate, references, trigger on
  public.automation_jobs,
  public.automation_destinations,
  public.automation_runs,
  public.automation_setting_logs,
  public.cleaning_list_assignees,
  public.cleaning_list_extra_rooms
from anon, authenticated;

revoke select on
  public.automation_jobs,
  public.automation_destinations,
  public.automation_runs,
  public.automation_setting_logs,
  public.cleaning_list_assignees,
  public.cleaning_list_extra_rooms
from anon, authenticated;
