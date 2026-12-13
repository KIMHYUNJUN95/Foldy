-- teams 표 권한을 저장소에 명시 — 2026-12-13.
--
-- 운영 DB 에서 public.teams 에 authenticated · service_role SELECT 권한이 빠져 있어
-- "permission denied for table teams" 가 났다(src/lib/cleaning-assign/data.ts:92 · src/lib/work-conditions-server.ts:34).
-- 2026-12-13 사용자가 대시보드 SQL 에디터로 같은 내용을 이미 운영에 적용했다(운영은 고쳐진 상태).
-- 저장소에는 teams 권한을 명시하는 마이그레이션이 없어 새 DB · 로컬 DB 가 운영과 달라질 수 있으므로 여기 남긴다.
-- grant / revoke 만 있어 멱등이다 — 운영에서 다시 돌려도 결과는 같다.
--
-- 읽기 범위는 기존 RLS 그대로다: RLS 켜짐 + teams_select_org_members(자기 회사 활성 멤버만, 202607140001).
-- 쓰기 정책은 원래 없다 — 팀 쓰기는 service_role 서버 액션과 SECURITY DEFINER 트리거(memberships_default_team)만 한다.
-- 그래서 API 역할(authenticated)에는 쓰기 표 권한도 주지 않는다(정책 없는 쓰기를 표 권한 단계에서 한 번 더 막음).

grant select on public.teams to authenticated;
grant select, insert, update, delete on public.teams to service_role;

revoke all on public.teams from anon;
revoke insert, update, delete, truncate, references, trigger on public.teams from authenticated;
