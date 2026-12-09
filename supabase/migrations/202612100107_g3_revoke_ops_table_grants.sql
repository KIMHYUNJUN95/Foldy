-- 0-G G3 (Q7) — beds24 · 가격 표 4개의 남은 표 권한을 줄인다.
--
-- 왜: RLS 는 TRUNCATE 를 거르지 않는다. 지금 anon · authenticated 에 DML + TRUNCATE + REFERENCES + TRIGGER 가 다 있어서
--     로그인만 한 사람(또는 anon 키)이 표를 통째로 비울 수 있었다(로컬에서 확인 — authenticated · anon 모두 truncate 성공).
-- 쓰는 길 조사(2026-12-09): 네 표 모두 쓰기는 service role 만 —
--   beds24_webhook_events: src/lib/beds24/webhook-events.ts(웹훅 · /api/beds24/reconcile, service client)
--   beds24_price_jobs: src/lib/beds24/price-job-*.ts(워커 · 큐, service client)
--   beds24_block_logs: src/lib/beds24/block-log.ts ← src/actions/ops-calendar.ts(getSupabaseServiceClient)
--   price_change_logs: src/actions/ops-calendar.ts(service) · price-job-worker.ts · room-rates-sync.ts(service)
-- 세션 읽기: src/lib/ops-calendar.ts:749(block logs) · :837 · :1582(price logs), api/ops/calendar/reads.ts(price jobs · block logs)
--   → 세 표는 「ops admins can read organization …」 SELECT 정책이 있어 SELECT 는 남긴다.
--   beds24_webhook_events 는 정책 0(G3 0104 에서 운영자 정책 삭제) → 세션 SELECT 도 회수(service role 만, 운영자는 ops_* 로).
--
-- 되돌리기(새 마이그레이션으로): 아래 revoke 를 같은 대상에 grant 로.

begin;

revoke all on public.beds24_webhook_events from anon;
revoke all on public.beds24_price_jobs from anon;
revoke all on public.beds24_block_logs from anon;
revoke all on public.price_change_logs from anon;

revoke insert, update, delete, truncate, references, trigger on public.beds24_webhook_events from authenticated;
revoke insert, update, delete, truncate, references, trigger on public.beds24_price_jobs from authenticated;
revoke insert, update, delete, truncate, references, trigger on public.beds24_block_logs from authenticated;
revoke insert, update, delete, truncate, references, trigger on public.price_change_logs from authenticated;

revoke select on public.beds24_webhook_events from authenticated;

-- SELECT 는 정책이 있는 세 표만 남는다(이미 있는 권한 — 명시).
grant select on public.beds24_price_jobs to authenticated;
grant select on public.beds24_block_logs to authenticated;
grant select on public.price_change_logs to authenticated;

commit;
