-- PMS 0-C-2b-2 마지막 수정 2 — pg_cron Beds24 틱 판단을 앱(`planPriceJobOrganizations`)과 같은 기준으로.
-- 설계 · 이유: docs/engineering/17-appendix/17b-0C.md 「0-C-2b-2 마지막 수정」.
--
-- 바뀌는 것(`beds24_tick_if_needed()` 하나만 create or replace — 이름 · 인자 · 크론 작업 · 주소 고르기는 202612020002 그대로):
--   ① 가격 작업은 「돌 수 있는 회사」의 것만 센다 — 그 회사의 살아 있는(끊기지 않은) Beds24 예약 연결이
--      connected · error 이거나, 살아 있는 예약 연결이 아예 없을 때.
--      · 「다시 연결 필요」(needs_reconnect) 회사의 대기 작업은 세지 않는다 — 앱도 그 회사를 건너뛰므로(waiting) 틱을 매분 부를 이유가 없다.
--      · 연결이 아예 없는 회사는 센다 — 기본 회사면 env 로 돌고, 다른 회사면 앱이 첫 틱에 작업을 끝낸다(no_connection → failed).
--        기본 회사 id 는 SQL 이 모른다(앱 환경값) — 그래서 「없음」은 둘 다 세고 앱이 가른다.
--      · 일부러 남긴 차이(세 번째 수정 · 작은 3): 연결 없는 회사인데 앱이 `missing_env`(기본 회사 env 토큰 없음) ·
--        `home_not_configured`(기본 회사 환경값 없음)로 보는 경우 — SQL 은 세고 앱은 작업을 끝내지 않고 기다린다(waiting).
--        둘 다 배포 설정 실수라 고치면 바로 돌 수 있고, 끝내 버리면 기본 회사의 요금 변경이 사라진다. 그동안 틱은 매분 불리지만
--        Beds24 는 부르지 않고(자격 없음) 다른 틱 일로 넘어간다. 7일 넘은 작업은 보내는 순간 · 계획 때 `stale:` 로 끝난다.
--   ② 쿨다운은 회사 연결별로 본다 — 센 작업의 회사 중 **하나라도** 그 연결 쿨다운(`api_cooldown:<연결 id>`, 연결이 없으면
--      env 의 `api_cooldown`)이 아니면 통과. 옛 판단(전역 `api_cooldown` 한 줄)은 한 회사의 429 가 모든 회사 작업을 막았다.
--   ③ 미뤄 둔 재조회(attempts < 5)가 있으면 쿨다운이어도 부른다 — 앱 틱(`decideBeds24Tick`)과 같다(재조회는 회사마다 스스로 물러난다).
--
-- 바뀌지 않는 것: 'busy'(beds24_tick 잠금) · 주소(app_cron_base_url → 옛 beds24_tick_url) · 토큰 · http 호출 모양 · 반환값 이름.
-- 회사 id 를 박지 않는다. 표를 바꾸지 않는다. 다시 적용해도 같은 결과(create or replace 만).
--
-- 적용 순서(운영): 이 브랜치 코드 배포 뒤 아무 때나(앱은 옛 · 새 판단 모두에서 같은 일을 한다 — 이 파일은 틱을 덜 부르게 할 뿐).
-- 확인(읽기만): 함수를 직접 부르면 실제로 틱을 쏠 수 있으니, cron.job_run_details 의 Beds24 틱 결과가
--   'idle' · 'cooldown' · 'fired' 로 이어지는지 본다.
--
-- 되돌리기(rollback): 202612020002_cron_base_url_vault.sql 의 「② Beds24 틱」 블록(create or replace function
-- public.beds24_tick_if_needed ~ grant)을 다시 실행한다.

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
  v_has_jobs boolean;
  v_has_deferred boolean;
  v_can_run boolean;
begin
  if exists (
    select 1 from public.beds24_sync_locks
     where name = 'beds24_tick' and expires_at > now()
  ) then
    return 'busy';
  end if;

  with pending as (
    select distinct j.organization_id
      from public.beds24_price_jobs j
     where j.status = 'queued'
        or (j.status = 'processing' and j.started_at < now() - interval '15 minutes')
  ),
  countable as (
    select p.organization_id,
           case when i.id is null then 'api_cooldown' else 'api_cooldown:' || i.id::text end as cooldown_name
      from pending p
      left join public.organization_integrations i
        on i.organization_id = p.organization_id
       and i.provider = 'beds24'
       and i.purpose = 'reservations'
       and i.status <> 'disconnected'
     where i.id is null or i.status in ('connected', 'error')
  )
  select exists (select 1 from countable),
         exists (
           select 1 from countable c
            where not exists (
              select 1 from public.beds24_sync_locks l
               where l.name = c.cooldown_name and l.expires_at > now()
            )
         )
    into v_has_jobs, v_can_run;

  v_has_deferred := exists (select 1 from public.beds24_deferred_refreshes where attempts < 5);

  if not v_has_jobs and not v_has_deferred then
    return 'idle';
  end if;

  if not v_has_deferred and not v_can_run then
    return 'cooldown';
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
