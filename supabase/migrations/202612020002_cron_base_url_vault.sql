-- pg_cron 이 부르는 앱 주소를 Vault 값 하나로 (PMS 0-A ②, 2026-12-02)
--
-- 설계: docs/engineering/17-appendix/17a-0ABE.md → 「0-A ② 크론 주소를 설정으로」
--
-- 지금까지 1분 틱 4개는 작업마다 Vault 에 **전체 주소**를 따로 두었다(`beds24_tick_url` · `automation_tick_url` ·
-- `ops_stats_tick_url` · `task_report_tick_url`, 모두 `https://stay-ops-two.vercel.app/api/…`). 도메인을 옮기면 4개를
-- 따로 고쳐야 했다. 이제 Vault `app_cron_base_url`(origin) 하나를 넣으면 4개가 모두 그 값 + 각자 경로를 부른다.
--
-- 크론 작업(`cron.job`)은 다시 걸지 않는다. 4개 작업 본문에는 원래 주소가 없고 `select public.<x>_tick_if_needed()` 만
-- 있다 — 주소는 그 함수 안에서 Vault 로 읽었다. 그래서 **함수만 같은 이름 · 같은 인자로 바꾼다**. 작업 이름 · 일정 ·
-- 본문 · jobid(실행 기록)가 그대로 남는다.
--
-- 주소 고르는 순서(틱 함수마다):
--   ① Vault `app_cron_base_url` 이 있으면(앞뒤 공백 · 끝 / 뗀 뒤 비어 있지 않으면) → 그 값 + 그 작업의 경로
--   ② 없으면 그 작업의 옛 Vault 주소(`*_tick_url`)를 지금과 **똑같이** 쓴다
--   ③ 그것도 없으면 지금처럼 'not_configured' 를 돌려주고 부르지 않는다
-- 동작 변화 0: `app_cron_base_url` 비밀을 이 파일에서 만들지 않으므로 적용 직후에는 모두 ②로 지금과 같다.
-- 도메인을 옮길 때(대시보드 SQL):
--   select vault.create_secret('https://새-도메인', 'app_cron_base_url', 'App origin pg_cron ticks call (no trailing slash).');
--   -- 이미 있으면: select vault.update_secret((select id from vault.secrets where name = 'app_cron_base_url'), 'https://새-도메인');
-- 옛 작업별 주소 비밀 4개는 지우지 않는다 — ①이 없을 때의 옛 길이다. `app_cron_base_url` 을 넣고 4개 틱이 `fired` 뒤
-- HTTP 200 인 것을 본 다음에는 지워도 된다(되돌리기에 필요하면 다시 만들면 된다).
-- 손님 메시지 크론(`guest_messages_cron_base_url`, 202611130006)과 체크인 크론(`checkin_*_url`)은 이번 범위 밖.
--
-- 다시 적용해도 같은 결과(create or replace 만).

-- ── ① 앱 주소 — Vault 값, 없거나 비면 null(틱 함수가 옛 작업별 주소로 돌아간다) ─────────────
create or replace function public.app_cron_base_url()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select nullif(rtrim(btrim(s.decrypted_secret), '/'), '')
    from vault.decrypted_secrets s
   where s.name = 'app_cron_base_url'
   limit 1;
$$;

comment on function public.app_cron_base_url() is
  'App origin pg_cron ticks call: Vault app_cron_base_url, trimmed, no trailing slash. NULL when unset or empty — ticks then use their legacy *_tick_url secret.';

revoke all on function public.app_cron_base_url() from public, anon, authenticated;
grant execute on function public.app_cron_base_url() to service_role;

-- ── ② Beds24 틱 — 202609300004 와 같고 주소 줄만 다르다 ────────────────────────────
create or replace function public.beds24_tick_if_needed()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base text;
  v_url text;
  v_token text;
begin
  if exists (
    select 1 from public.beds24_sync_locks
     where name = 'api_cooldown' and expires_at > now()
  ) then
    return 'cooldown';
  end if;

  if exists (
    select 1 from public.beds24_sync_locks
     where name = 'beds24_tick' and expires_at > now()
  ) then
    return 'busy';
  end if;

  if not exists (
    select 1 from public.beds24_price_jobs
     where status = 'queued'
        or (status = 'processing' and started_at < now() - interval '15 minutes')
  ) and not exists (
    select 1 from public.beds24_deferred_refreshes where attempts < 5
  ) then
    return 'idle';
  end if;

  v_base := public.app_cron_base_url();
  if v_base is not null then
    v_url := v_base || '/api/beds24/tick';
  else
    select decrypted_secret into v_url
      from vault.decrypted_secrets where name = 'beds24_tick_url' limit 1;
  end if;
  select decrypted_secret into v_token
    from vault.decrypted_secrets where name = 'beds24_tick_token' limit 1;
  if v_url is null or v_token is null then
    return 'not_configured';
  end if;

  perform net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_token
    ),
    timeout_milliseconds := 60000
  );
  return 'fired';
end;
$$;

revoke all on function public.beds24_tick_if_needed() from public, anon, authenticated;
grant execute on function public.beds24_tick_if_needed() to service_role;

-- ── ③ 자동화 틱 — 202610080001 과 같고 주소 줄만 다르다 ───────────────────────────
create or replace function public.automation_tick_if_needed()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base text;
  v_url text;
  v_token text;
begin
  if exists (
    select 1 from public.beds24_sync_locks
     where name = 'automation_tick' and expires_at > now()
  ) then
    return 'busy';
  end if;

  if not exists (
    select 1 from public.automation_jobs j
     where j.enabled and j.next_wake_at is not null and j.next_wake_at <= now()
  ) and not exists (
    select 1 from public.automation_jobs j
     where j.enabled
       and j.job_key in ('cancel_alert', 'same_day_alert')
       and exists (
         select 1 from public.reservations r
          where r.organization_id = j.organization_id
            and r.updated_at > coalesce(j.event_cursor, now())
       )
  ) and not (
    extract(minute from now())::int % 10 = 0
    and exists (select 1 from public.automation_jobs j where j.enabled)
  ) then
    return 'idle';
  end if;

  v_base := public.app_cron_base_url();
  if v_base is not null then
    v_url := v_base || '/api/automation/tick';
  else
    select decrypted_secret into v_url
      from vault.decrypted_secrets where name = 'automation_tick_url' limit 1;
  end if;
  select decrypted_secret into v_token
    from vault.decrypted_secrets where name = 'automation_tick_token' limit 1;
  if v_url is null or v_token is null then
    return 'not_configured';
  end if;

  perform net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_token
    ),
    timeout_milliseconds := 60000
  );
  return 'fired';
end;
$$;

revoke all on function public.automation_tick_if_needed() from public, anon, authenticated;
grant execute on function public.automation_tick_if_needed() to service_role;

-- ── ④ 운영 통계 틱 — 202610080002 와 같고 주소 줄만 다르다 ─────────────────────────
create or replace function public.ops_stats_tick_if_needed()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base text;
  v_url text;
  v_token text;
begin
  if not exists (select 1 from public.ops_stats_months where dirty) then
    return 'idle';
  end if;
  v_base := public.app_cron_base_url();
  if v_base is not null then
    v_url := v_base || '/api/ops/stats-tick';
  else
    select decrypted_secret into v_url
      from vault.decrypted_secrets where name = 'ops_stats_tick_url' limit 1;
  end if;
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'beds24_tick_token' limit 1;
  if v_url is null or v_token is null then
    return 'not_configured';
  end if;
  perform net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_token),
    timeout_milliseconds := 60000
  );
  return 'fired';
end;
$$;

revoke all on function public.ops_stats_tick_if_needed() from public, anon, authenticated;
grant execute on function public.ops_stats_tick_if_needed() to service_role;

-- ── ⑤ 업무일지 예약 발송 틱 — 202610200005 와 같고 주소 줄만 다르다 ──────────────────
create or replace function public.task_report_tick_if_needed()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base text;
  v_url text;
  v_token text;
begin
  if not exists (
    select 1 from public.task_report_schedules
     where (status = 'scheduled' and send_at <= now())
        or (status = 'sending' and claimed_at < now() - interval '10 minutes')
  ) then
    return 'idle';
  end if;

  v_base := public.app_cron_base_url();
  if v_base is not null then
    v_url := v_base || '/api/tasks/report-tick';
  else
    select decrypted_secret into v_url
      from vault.decrypted_secrets where name = 'task_report_tick_url' limit 1;
  end if;
  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'task_report_tick_token' limit 1;
  if v_url is null or v_token is null then
    return 'not_configured';
  end if;

  perform net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_token),
    timeout_milliseconds := 60000
  );
  return 'fired';
end;
$$;

revoke all on function public.task_report_tick_if_needed() from public, anon, authenticated;
grant execute on function public.task_report_tick_if_needed() to service_role;

-- ── 되돌리기 ───────────────────────────────────────────────────────────────────
-- 크론 작업은 바뀌지 않았으니 다시 걸 필요가 없다. 아래 네 옛 본문(각 함수의 마지막 정의)을 주석을 풀어 실행한 뒤
-- `drop function public.app_cron_base_url();`. 작업별 Vault 주소 비밀은 지우지 않았으니 그대로 다시 읽힌다.
--
-- [옛 본문 · 202609300004_beds24_tick_cron.sql]
-- create or replace function public.beds24_tick_if_needed()
-- returns text
-- language plpgsql
-- security definer
-- set search_path = ''
-- as $$
-- declare
--   v_url text;
--   v_token text;
-- begin
--   if exists (
--     select 1 from public.beds24_sync_locks
--      where name = 'api_cooldown' and expires_at > now()
--   ) then
--     return 'cooldown';
--   end if;
--
--   if exists (
--     select 1 from public.beds24_sync_locks
--      where name = 'beds24_tick' and expires_at > now()
--   ) then
--     return 'busy';
--   end if;
--
--   if not exists (
--     select 1 from public.beds24_price_jobs
--      where status = 'queued'
--         or (status = 'processing' and started_at < now() - interval '15 minutes')
--   ) and not exists (
--     select 1 from public.beds24_deferred_refreshes where attempts < 5
--   ) then
--     return 'idle';
--   end if;
--
--   select decrypted_secret into v_url
--     from vault.decrypted_secrets where name = 'beds24_tick_url' limit 1;
--   select decrypted_secret into v_token
--     from vault.decrypted_secrets where name = 'beds24_tick_token' limit 1;
--   if v_url is null or v_token is null then
--     return 'not_configured';
--   end if;
--
--   -- 라우트가 최대 60초 돈다. 응답(JSON 요약)은 `net._http_response` 에 몇 시간 남는다.
--   perform net.http_post(
--     url := v_url,
--     body := '{}'::jsonb,
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'Authorization', 'Bearer ' || v_token
--     ),
--     timeout_milliseconds := 60000
--   );
--   return 'fired';
-- end;
-- $$;
--
-- [옛 본문 · 202610080001_automation_health_tick.sql]
-- create or replace function public.automation_tick_if_needed()
-- returns text
-- language plpgsql
-- security definer
-- set search_path = ''
-- as $$
-- declare
--   v_url text;
--   v_token text;
-- begin
--   if exists (
--     select 1 from public.beds24_sync_locks
--      where name = 'automation_tick' and expires_at > now()
--   ) then
--     return 'busy';
--   end if;
--
--   if not exists (
--     select 1 from public.automation_jobs j
--      where j.enabled and j.next_wake_at is not null and j.next_wake_at <= now()
--   ) and not exists (
--     select 1 from public.automation_jobs j
--      where j.enabled
--        and j.job_key in ('cancel_alert', 'same_day_alert')
--        and exists (
--          select 1 from public.reservations r
--           where r.organization_id = j.organization_id
--             and r.updated_at > coalesce(j.event_cursor, now())
--        )
--   ) and not (
--     extract(minute from now())::int % 10 = 0
--     and exists (select 1 from public.automation_jobs j where j.enabled)
--   ) then
--     return 'idle';
--   end if;
--
--   select decrypted_secret into v_url
--     from vault.decrypted_secrets where name = 'automation_tick_url' limit 1;
--   select decrypted_secret into v_token
--     from vault.decrypted_secrets where name = 'automation_tick_token' limit 1;
--   if v_url is null or v_token is null then
--     return 'not_configured';
--   end if;
--
--   perform net.http_post(
--     url := v_url,
--     body := '{}'::jsonb,
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'Authorization', 'Bearer ' || v_token
--     ),
--     timeout_milliseconds := 60000
--   );
--   return 'fired';
-- end;
-- $$;
--
-- [옛 본문 · 202610080002_ops_room_month_stats.sql]
-- create or replace function public.ops_stats_tick_if_needed()
-- returns text
-- language plpgsql
-- security definer
-- set search_path = ''
-- as $$
-- declare
--   v_url text;
--   v_token text;
-- begin
--   if not exists (select 1 from public.ops_stats_months where dirty) then
--     return 'idle';
--   end if;
--   select decrypted_secret into v_url from vault.decrypted_secrets where name = 'ops_stats_tick_url' limit 1;
--   select decrypted_secret into v_token from vault.decrypted_secrets where name = 'beds24_tick_token' limit 1;
--   if v_url is null or v_token is null then
--     return 'not_configured';
--   end if;
--   perform net.http_post(
--     url := v_url,
--     body := '{}'::jsonb,
--     headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_token),
--     timeout_milliseconds := 60000
--   );
--   return 'fired';
-- end;
-- $$;
--
-- [옛 본문 · 202610200005_task_report_schedules.sql]
-- create or replace function public.task_report_tick_if_needed()
-- returns text
-- language plpgsql
-- security definer
-- set search_path = ''
-- as $$
-- declare
--   v_url text;
--   v_token text;
-- begin
--   if not exists (
--     select 1 from public.task_report_schedules
--      where (status = 'scheduled' and send_at <= now())
--         or (status = 'sending' and claimed_at < now() - interval '10 minutes')
--   ) then
--     return 'idle';
--   end if;
--
--   select decrypted_secret into v_url from vault.decrypted_secrets where name = 'task_report_tick_url' limit 1;
--   select decrypted_secret into v_token from vault.decrypted_secrets where name = 'task_report_tick_token' limit 1;
--   if v_url is null or v_token is null then
--     return 'not_configured';
--   end if;
--
--   perform net.http_post(
--     url := v_url,
--     body := '{}'::jsonb,
--     headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_token),
--     timeout_milliseconds := 60000
--   );
--   return 'fired';
-- end;
-- $$;
--
-- drop function public.app_cron_base_url();
