-- PMS 0-A-2 Slack 연동 — 같은 Slack 워크스페이스(team)는 살아 있는 연결이 한 회사만.
-- 설계: docs/engineering/17-appendix/17a-0ABE.md 「(나)」 · docs/engineering/04-data-model.md 「organization_integrations」.
--
-- 왜: Slack 봇 토큰은 (앱, 워크스페이스) 설치 하나에 묶인다. 두 회사가 같은 워크스페이스에 설치하면 같은 설치를
--   나눠 쓰게 되고, 한 회사가 「끊기」(auth.revoke)하면 다른 회사 알림까지 끊긴다. 그래서 DB 가 막는다 —
--   OAuth 콜백(src/lib/slack/integration.ts completeSlackInstall)은 먼저 확인하고, 동시에 들어온 경우는 이 색인의
--   23505 를 받아 'workspace_in_use' 로 돌려준다.
--
-- 만드는 것: 부분 유니크 색인 하나(provider='slack' · purpose='workspace' · 끊기지 않은 줄 · team id 있는 줄).
--   웹훅 방식(method='webhook')은 external_account_id 가 null 이라 걸리지 않는다. 끊긴 줄은 기록으로 여러 개 남아도 된다.
-- 표 · 함수 · 권한 · RLS 변화 없음. 앱 타입(src/types/database.ts) 변화 없음.
-- 적용 전 확인: 같은 team id 로 살아 있는 slack/workspace 줄이 두 개 이상이면 색인 만들기가 실패한다 —
--   select external_account_id, count(*) from public.organization_integrations
--    where provider = 'slack' and purpose = 'workspace' and status <> 'disconnected' and external_account_id is not null
--    group by 1 having count(*) > 1;   -- 0줄이어야 한다(0009 직후라 줄 자체가 없다).
--
-- 되돌리기(rollback): 코드는 그대로 둬도 된다(콜백의 사전 확인이 남는다 — 동시 설치만 다시 열린다).
--   drop index if exists public.organization_integrations_slack_team_uidx;

create unique index if not exists organization_integrations_slack_team_uidx
  on public.organization_integrations (external_account_id)
  where provider = 'slack' and purpose = 'workspace' and status <> 'disconnected' and external_account_id is not null;

comment on index public.organization_integrations_slack_team_uidx is
  '같은 Slack 워크스페이스(team id)는 살아 있는 연결이 한 회사만 — 봇 토큰을 나눠 쓰면 한쪽의 끊기가 다른 회사를 끊는다.';
