-- 지식베이스 「답변 필요」(51 F2 · F29, 51a §10-19) — 고객이 물었는데 승인된 답을 찾지 못한 질문 모아 보기 · 알림.
--
-- 무엇 (모두 추가 — 기존 줄 · 함수를 바꾸지 않는다)
--   1. ai_auto_replies.gap_dismissed_at · gap_dismissed_by — 직원이 「질문 제외」한 때 · 사람. 되돌리면 다시 null.
--      ai_auto_replies.gap_notified_at — 이 질문까지 알림을 보냈다(같은 주제는 처리할 때까지 한 번만).
--   2. ai_org_settings.kb_gap_alert · kb_gap_alert_days · kb_gap_alert_count — 회사 알림 설정(기본 켜짐 · 7일 안 3건).
--   3. 부분 색인 — 답을 못 찾은 질문만(회사 · 최근 순).
--   「답이 생겼나」는 저장하지 않는다: 승인된 답의 승인 때와 질문 때를 앱이 비교한다(답을 지우면 질문이 다시 보인다).
--
-- 권한: 두 표의 권한 · RLS 는 그대로. 답을 못 찾은 줄은 mode 가 shadow · handoff 라 로그인 사용자 정책에 걸려 보이지 않고,
--   서버 액션이 권한을 확인한 뒤 service_role 로 읽는다.
--
-- 적용 뒤 확인
--   select count(*) from information_schema.columns where table_schema = 'public'
--     and ((table_name = 'ai_auto_replies' and column_name like 'gap\_%') or (table_name = 'ai_org_settings' and column_name like 'kb\_gap\_%'));  → 6
--   select indexname from pg_indexes where indexname = 'ai_auto_replies_gap_idx';                                                              → 한 줄
--
-- 적용 순서: 이 파일 → 앱 배포(앱이 먼저면 「답변 필요」 보기만 불러오지 못한다. 자동 응답은 그대로 돈다).
--
-- 되돌리기 (앱을 먼저 되돌린 뒤)
--   begin;
--   drop index if exists public.ai_auto_replies_gap_idx;
--   alter table public.ai_auto_replies drop column if exists gap_dismissed_at, drop column if exists gap_dismissed_by, drop column if exists gap_notified_at;
--   alter table public.ai_org_settings drop column if exists kb_gap_alert, drop column if exists kb_gap_alert_days, drop column if exists kb_gap_alert_count;
--   commit;

begin;
set local lock_timeout = '5s';

alter table public.ai_auto_replies
  add column if not exists gap_dismissed_at timestamptz,
  add column if not exists gap_dismissed_by uuid references public.profiles(id) on delete set null,
  add column if not exists gap_notified_at timestamptz;

comment on column public.ai_auto_replies.gap_dismissed_at is 'Staff excluded this unanswered question from the "needs answer" list. Null = still listed until an answer is approved.';
comment on column public.ai_auto_replies.gap_notified_at is 'The "needs answer" alert covered this question. One alert per topic until it is answered or excluded.';

create index if not exists ai_auto_replies_gap_idx on public.ai_auto_replies (organization_id, guest_sent_at desc)
  where topic_key is not null and body is null;
create index if not exists ai_auto_replies_gap_dismissed_by_idx on public.ai_auto_replies (gap_dismissed_by) where gap_dismissed_by is not null;

alter table public.ai_org_settings
  add column if not exists kb_gap_alert boolean not null default true,
  add column if not exists kb_gap_alert_days integer not null default 7,
  add column if not exists kb_gap_alert_count integer not null default 3;

alter table public.ai_org_settings drop constraint if exists ai_org_settings_kb_gap_alert_check;
alter table public.ai_org_settings add constraint ai_org_settings_kb_gap_alert_check
  check (kb_gap_alert_days between 1 and 30 and kb_gap_alert_count between 1 and 50);

comment on column public.ai_org_settings.kb_gap_alert is 'Alert people who can approve answers when unanswered questions on one topic and building pile up (F29).';

commit;
