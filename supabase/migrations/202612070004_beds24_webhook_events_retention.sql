-- Beds24 수신 기록(beds24_webhook_events) 보관 기간 정리(2026-12-07, 2026-11-26 보안 점검 「낮음」).
--
-- 이 표는 2026-06(202606100001)부터 모든 웹훅 배달 · 보정 실행을 한 줄씩 쌓는데 지우는 곳이 없었다. 실패 · 거절 배달과
-- 손님 메시지 임시 기록(modes 에 messages_capture)은 raw_payload 에 원문(손님 이름 · 연락처 · 메시지)을 남긴다
-- (원문 크기 상한 20,000자는 앱이 이미 건다 — src/lib/beds24/webhook-handler.ts `capRejectedBody`).
--
-- 매일 한 번(도쿄 04:40) 두 가지를 한다. 회사와 상관없이 표 전체 — 모든 회사 기록에 같은 기간.
--   1) 원문 비우기: 30일 지난 줄의 raw_payload · content_type 을 null 로. 줄(처리 결과 · 예약 번호 요약)은 남긴다.
--   2) 줄 지우기: 180일 지난 줄.
--   · 한 번에 각 50,000줄까지만(거래를 짧게). 밀린 것은 다음 날 이어서 지운다.
--   · 읽는 쪽 영향 없음: 자동화 관제실 경보(src/lib/automation/health.ts)는 최근 며칠 · 맨 마지막 한 줄, 보정 크론 건너뛰기
--     (`beds24_reconcile_cron_fire`)는 5시간, 시간 몫 연속 수(`countReconcileTimeBudgetStreak`)는 최근 20줄만 본다.
--   · 30 · 180 일은 이 함수 기본값이다 — 바꾸려면 cron 줄의 인자를 바꾼다.
-- 폴링 · Beds24 호출은 없다(DB 안에서만).
--
-- 되돌리기:
--   select cron.unschedule('beds24-webhook-events-retention');
--   drop function if exists public.prune_beds24_webhook_events(integer, integer, integer);
--
-- 확인 SQL(읽기만):
--   select jobname, schedule, command from cron.job where jobname = 'beds24-webhook-events-retention';
--   select has_function_privilege('authenticated', 'public.prune_beds24_webhook_events(integer, integer, integer)', 'execute');
--   -- 기대: 한 줄 · '40 19 * * *' · false

create index if not exists beds24_webhook_events_raw_received_idx
  on public.beds24_webhook_events (received_at)
  where raw_payload is not null;

create or replace function public.prune_beds24_webhook_events(
  p_raw_days integer default 30,
  p_keep_days integer default 180,
  p_batch integer default 50000
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_cleared integer;
  v_deleted integer;
begin
  if p_raw_days is null or p_raw_days < 1 or p_keep_days is null or p_keep_days < p_raw_days then
    raise exception 'invalid retention days';
  end if;
  if p_batch is null or p_batch < 1 then
    raise exception 'invalid batch';
  end if;

  update public.beds24_webhook_events e
     set raw_payload = null,
         content_type = null
   where e.id in (
     select id from public.beds24_webhook_events
      where raw_payload is not null
        and received_at < now() - make_interval(days => p_raw_days)
      limit p_batch
   );
  get diagnostics v_cleared = row_count;

  delete from public.beds24_webhook_events e
   where e.id in (
     select id from public.beds24_webhook_events
      where received_at < now() - make_interval(days => p_keep_days)
      limit p_batch
   );
  get diagnostics v_deleted = row_count;

  return jsonb_build_object('raw_cleared', v_cleared, 'deleted', v_deleted);
end;
$$;

revoke all on function public.prune_beds24_webhook_events(integer, integer, integer) from public, anon, authenticated;
grant execute on function public.prune_beds24_webhook_events(integer, integer, integer) to service_role;

-- 매일 19:40 UTC = 도쿄 04:40. 돌려준 값은 cron.job_run_details.return_message 에 남는다.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'beds24-webhook-events-retention') then
    perform cron.unschedule('beds24-webhook-events-retention');
  end if;
  perform cron.schedule(
    'beds24-webhook-events-retention',
    '40 19 * * *',
    $cron$ select public.prune_beds24_webhook_events(30, 180, 50000) $cron$
  );
end;
$$;
