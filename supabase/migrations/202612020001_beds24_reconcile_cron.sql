-- Beds24 예약 보정 — pg_cron 을 주 트리거로 (2026-12-02, **운영 미적용 — 적용은 사용자 허락 뒤**)
--
-- 설정 · 확인 · 토큰 교체: docs/engineering/07-environment-setup.md 「Beds24 예약 보정 정기 실행 (pg_cron + pg_net + Vault)」
-- 라우트: src/app/api/beds24/reconcile/route.ts · 인가: src/lib/cron-token-auth.ts
--
-- ## 왜
--
-- 보정(`/api/beds24/reconcile`)은 6시간마다 돌아야 하는데, 트리거는 GitHub Actions(`13 */6 * * *`)와
-- Vercel Cron(Hobby 라 하루 한 번, 19:00 UTC)뿐이었다. GitHub 스케줄은 믿을 수 없다 — 지난주 실측 하루 2번 ·
-- 몇 시간씩 늦었고, 2026-12-01 에는 세 번 연속 건너뛰어(01:51Z 성공 → 다음 성공은 Vercel 19:01Z)
-- 자동화 관제실의 16시간 경보(`HEALTH_RECONCILE_STALE_MS`)가 울렸다. 웹훅은 멀쩡해서 빠진 데이터는 없었다.
--
-- ## 어떻게
--
-- pg_cron 이 6시간마다(00:43 · 06:43 · 12:43 · 18:43 UTC — GitHub 의 :13 과 겹치지 않게) `beds24_reconcile_cron_fire()` 를
-- 부른다. 이 함수는 **최근 5시간 안에 성공한 전체 보정 기록이 있으면 부르지 않는다**('recent') — GitHub · Vercel 이 제때
-- 돌았으면 pg_cron 쪽이 한 번 더 부르지 않는다. 거꾸로 GitHub · Vercel 은 이 기준 없이 늘 돌므로 pg_cron 실행과
-- 하루 1~2번 겹칠 수 있다(보정은 멱등 — 크레딧만 조금 더 씀). GitHub · Vercel 트리거는 보조로 그대로 둔다.
-- 「전체」 = `organization_id` 가 비어 있는 기록. 한 조직만 수동 보정(`?organizationId=`)한 기록은 다른 조직을 맞추지 않았으므로
-- 세지 않는다(라우트가 그때만 organization_id 를 채운다). 207(일부 실패)도 「돌았다」로 센다 — 자동화 관제실 경보와 같은 기준.
-- 최악의 간격: 5시간 직전에 한 번 돌고 바로 다음 pg_cron 이 건너뛰면 그다음(6시간 뒤)에 부른다 → 약 11시간 < 16시간 경보.
--
-- ## 비밀값
--
-- 토큰은 **이 SQL 안에서 난수로 만든다** — 값이 저장소 · 채팅 · 로그 어디에도 나오지 않는다. 라우트는
-- `beds24_reconcile_cron_token_ok()` 로 대조만 한다(`CRON_SECRET` 도 그대로 받는다). 새 환경변수가 없다.
-- 주소는 손님 메시지와 같은 Vault `guest_messages_cron_base_url`(앱 주소 하나 — 도메인을 옮기면 vault.update_secret
-- 한 번으로 둘 다 바뀐다). 없으면 여기서 만든다.
--
-- 다시 적용해도 같은 결과(시크릿은 없을 때만 만들고, 잡은 지운 뒤 다시 건다).

create extension if not exists pg_net with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- ── ① Vault — 토큰(난수)과 앱 주소 ───────────────────────────────────────────
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'beds24_reconcile_cron_token') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'beds24_reconcile_cron_token',
      'Bearer token pg_cron sends to /api/beds24/reconcile. Rotate with vault.update_secret; never print.'
    );
  end if;
  -- 프로덕션 도메인: docs/engineering/07-environment-setup.md (손님 메시지 · Beds24 틱과 같은 주소)
  if not exists (select 1 from vault.secrets where name = 'guest_messages_cron_base_url') then
    perform vault.create_secret(
      'https://stay-ops-two.vercel.app',
      'guest_messages_cron_base_url',
      'App origin pg_cron calls for guest-message jobs and Beds24 reconcile (no trailing slash).'
    );
  end if;
end;
$$;

-- ── ② 토큰 대조 — 라우트가 서비스 롤로 부른다 ──────────────────────────────────
-- 값을 돌려주지 않고 맞는지만. 원문 대신 SHA-256 다이제스트끼리 비교한다(beds24_tick_token_ok 와 같음).
create or replace function public.beds24_reconcile_cron_token_ok(p_token text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      select length(p_token) >= 32
         and extensions.digest(p_token, 'sha256') = extensions.digest(s.decrypted_secret, 'sha256')
        from vault.decrypted_secrets s
       where s.name = 'beds24_reconcile_cron_token'
       limit 1
    ),
    false
  );
$$;

revoke all on function public.beds24_reconcile_cron_token_ok(text) from public, anon, authenticated;
grant execute on function public.beds24_reconcile_cron_token_ok(text) to service_role;

-- ── ③ 부를지 판단하고, 필요할 때만 부른다 ──────────────────────────────────────
-- 돌려주는 값은 `cron.job_run_details.return_message` 에 남는다.
--   'recent'          최근 5시간 안에 성공한 전체 보정이 있다(GitHub · Vercel · 수동 어느 쪽이든) — 건너뜀
--   'not_configured'  Vault 에 토큰 · 주소가 없다
--   'fired'           불렀다
-- 「성공」 기준은 자동화 관제실 경보와 같다: trigger_source = 'reconciliation' 이고 http_status < 400(207 일부 실패 포함)
-- (`src/lib/automation/health.ts`). 여기는 조직과 상관없는 전체 실행만 보므로 organization_id is null 도 건다.
-- 인덱스 `beds24_webhook_events_source_idx (trigger_source, received_at desc)` 를 탄다.
create or replace function public.beds24_reconcile_cron_fire()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base text;
  v_token text;
begin
  if exists (
    select 1 from public.beds24_webhook_events
     where trigger_source = 'reconciliation'
       and http_status < 400
       and organization_id is null
       and received_at > now() - interval '5 hours'
  ) then
    return 'recent';
  end if;

  select decrypted_secret into v_base
    from vault.decrypted_secrets where name = 'guest_messages_cron_base_url' limit 1;
  select decrypted_secret into v_token
    from vault.decrypted_secrets where name = 'beds24_reconcile_cron_token' limit 1;
  if v_base is null or v_token is null then
    return 'not_configured';
  end if;

  -- 라우트가 최대 60초 돈다. 응답(JSON 요약)은 `net._http_response` 에 몇 시간 남는다.
  perform net.http_post(
    url := rtrim(v_base, '/') || '/api/beds24/reconcile',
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

revoke all on function public.beds24_reconcile_cron_fire() from public, anon, authenticated;
grant execute on function public.beds24_reconcile_cron_fire() to service_role;

-- ── ④ 6시간마다 :43 — 지운 뒤 다시 건다 ──────────────────────────────────────
do $$
begin
  if exists (select 1 from cron.job where jobname = 'beds24-reconcile') then
    perform cron.unschedule('beds24-reconcile');
  end if;
  perform cron.schedule('beds24-reconcile', '43 */6 * * *', 'select public.beds24_reconcile_cron_fire()');
end;
$$;
