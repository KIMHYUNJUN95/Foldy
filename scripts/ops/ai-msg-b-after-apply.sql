-- AI 손님 메시지 묶음 B — 마이그레이션 202612260101 · 0102 적용 뒤 따로 돌리는 것(운영 절차, docs/engineering/07 「AI 손님 메시지 묶음 B」).
--
-- **한 줄씩 따로 실행**한다(SQL 편집기에서 문장 하나만 골라 실행). concurrently 는 거래 안에서 못 돌고, validate 는 거래를 따로 해야
-- ACCESS EXCLUSIVE 없이(SHARE UPDATE EXCLUSIVE — 읽기 · 쓰기 막지 않음) 옛 줄을 훑는다. 몇 번 다시 돌려도 같다.
-- 순서는 상관없고, origin 채우기(ai-msg-b-origin-backfill.sql) 앞뒤 어느 쪽도 된다.

-- ① ai_run_id 색인(ai_runs 를 지울 때 set null 이 표를 훑지 않게). 실패해 INVALID 로 남으면 drop index concurrently 뒤 다시.
create index concurrently if not exists guest_messages_ai_run_idx on public.guest_messages (ai_run_id) where ai_run_id is not null;

-- ② 옛 줄 확인 — 새 칸은 모두 null 이라 실패하지 않는다(훑는 시간만).
alter table public.guest_messages validate constraint guest_messages_origin_check;

-- ③
alter table public.guest_messages validate constraint guest_messages_ai_run_fkey;

-- ④ 작은 표
alter table public.guest_message_outbox validate constraint guest_message_outbox_kind_check;

-- 확인: 네 줄 모두 t · 색인 valid
-- select conname, convalidated from pg_constraint
--  where conname in ('guest_messages_origin_check','guest_message_outbox_kind_check','guest_messages_ai_run_fkey','ai_handoffs_linked_task_fkey');
-- select indisvalid from pg_index where indexrelid = 'public.guest_messages_ai_run_idx'::regclass;
