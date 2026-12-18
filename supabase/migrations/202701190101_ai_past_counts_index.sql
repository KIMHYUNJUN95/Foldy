-- 「지난 대화 가져오기 › 미리 계산」 시간 초과(57014) 고치기.
-- ai_past_conversation_counts 는 한 회사의 직원 답(host · staff/null)을 최대 1년치 센다.
-- 지금은 guest_messages_org_sent_idx 로 범위를 찾은 뒤 행마다 본문 테이블을 읽어 direction · origin ·
-- conversation_id 를 확인한다 — 메시지 13만 건 회사에서 13.8초(운영 EXPLAIN, 2026-12-18).
-- 같은 조건의 부분 색인에 conversation_id 를 함께 담아 색인만 읽고 끝나게 한다.
-- 표가 작아(수십만 줄) 마이그레이션 트랜잭션 안의 일반 CREATE INDEX 로 충분하다(잠깐의 쓰기 잠금).
-- 다른 긴 트랜잭션 뒤에서 웹훅 쓰기까지 줄 세우지 않게 잠금 대기는 5초로 끊는다(실패하면 다시 돌리면 된다).

set local lock_timeout = '5s';

create index if not exists guest_messages_org_staff_host_sent_idx
  on public.guest_messages (organization_id, sent_at)
  include (conversation_id)
  where direction = 'host' and (origin = 'staff' or origin is null);

comment on index public.guest_messages_org_staff_host_sent_idx is
  'ai_past_conversation_counts: staff host replies only, index-only scan for the past-conversation import estimate.';
