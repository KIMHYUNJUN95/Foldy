-- 알림 일괄 단계 N3 — 엔진 (2026-12-13). 근거: docs/planning/24-notification-batch-plan.md §8 N3, 24a §2 · §3-4.
--
-- 1) 단계별 넘기는 분 — ★ 급한 사건의 ①→② 와 ②→③ 을 따로 정한다(손님 메시지 stalled · ai_handoff = 5분 · 10분, 처음부터 15분).
--    notification_org_settings · notification_acks 에 escalation_minutes_final 을 더한다.
--    ②→③ 분은 엔진(enqueue)이 사건을 만들 때 정해 사건 줄에 적는다: 회사 final ?? 카탈로그 final ?? 실제 ①→② 분
--    (실제 ①→② 분 = 회사 escalation_minutes ?? 카탈로그). 회사 설정 칸의 null 은 「카탈로그 기본값, 없으면 실제 ①→② 분」.
--    「지금 단계에서 기다릴 분」= current_step >= 2 이면 coalesce(사건 final, 사건 escalation_minutes), 아니면 escalation_minutes —
--    사건 줄의 final 이 null 인 것은 N3 전에 만든 사건뿐(= 예전처럼 같은 분).
--    이 계산을 notification_step_wait_minutes() 하나로 모아 due · advance · dispatch_tick 이 같이 쓴다(함수 이름 · 인자는 그대로).
-- 2) 아침 요약을 담을 알림 종류 'notification_summary'(카탈로그 summary.morning) + N3 2순위 사건을 담을 종류 8개
--    (leave · order · staff_document · board_report · lost_item · payroll · integration · platform_access). 화면 글은 payload.eventKey 로 고른다.
-- 3) pg_cron + Vault 토큰(notification_dispatch_cron_token — N1 과 같은 값)으로 부르는 작업 4개:
--    task-reminders(매시 정각, /api/tasks/reminders — 할 일 · 재류카드 만료 알림, 회사 시간대 기준 시각에 그 회사만)
--    daily-maintenance(하루 한 번 23:00 UTC, 같은 라우트 + {"cleanup":true} — 정리만: 오래된 가입 · 서류 보관 · 주인 없는 업로드.
--      알림은 다시 계산하지 않는다(같은 시각 매시 task-reminders 가 맡음). 예전 Vercel 크론과 같은 시각)
--    morning-summary(15분마다, /api/notifications/morning-summary)
--    notification-daily-checks(매시 5분, /api/notifications/daily-checks)
--    → vercel.json 의 /api/tasks/reminders 크론은 뺀다(이 마이그레이션 적용 뒤 배포).
-- 4) notification_scheduled_runs — 시간 정해 도는 알림(할 일 · 재류카드 만료)의 「이 회사 · 이 날짜는 끝남」 표시.
--    창(기준 시각부터 6시간)을 넓혀 시간이 모자라 밀린 회사를 다음 틱이 다시 집게 하고, 이미 끝난 회사는 이 표시로 건너뛴다.
--    두 번 보내기는 여전히 알림 dedupe 키가 막는다. RLS 켬 · 정책 없음 · service_role 만.
--
-- 적용 순서: 이 마이그레이션 → 코드 배포. 코드가 먼저 나가면 enqueue 가 escalation_minutes_final 칸을 못 써서 급한 알림 사건 줄 쓰기가
-- 실패한다(알림 원본은 그대로 저장). 이 마이그레이션이 먼저면 지금 코드는 새 칸을 모른 채 그대로 돈다(final = null = 예전과 같음).
-- enum 값 추가는 되돌릴 수 없다(쓰는 줄이 없으면 그대로 두어도 무해).

alter type public.notification_type add value if not exists 'notification_summary';
alter type public.notification_type add value if not exists 'leave_activity';
alter type public.notification_type add value if not exists 'order_activity';
alter type public.notification_type add value if not exists 'staff_document_activity';
alter type public.notification_type add value if not exists 'board_report';
alter type public.notification_type add value if not exists 'lost_item_activity';
alter type public.notification_type add value if not exists 'payroll_activity';
alter type public.notification_type add value if not exists 'integration_activity';
alter type public.notification_type add value if not exists 'platform_access_activity';

begin;

-- ── 4) 시간 정해 도는 알림의 「끝남」 표시 ─────────────────────────────────────
create table if not exists public.notification_scheduled_runs (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  job text not null check (job in ('task_reminders', 'id_document_expiry')),
  run_day date not null,
  completed_at timestamptz not null default now(),
  primary key (organization_id, job, run_day)
);
alter table public.notification_scheduled_runs enable row level security;
revoke all on table public.notification_scheduled_runs from public, anon, authenticated;
grant select, insert, update, delete on table public.notification_scheduled_runs to service_role;
comment on table public.notification_scheduled_runs is
  'N3: per org, job and org-local day — the scheduled reminder run finished (later ticks inside the window skip it). Service role only; notification dedupe keys still guard double sends.';

-- ── 1) 단계별 넘기는 분 ──────────────────────────────────────────────────────
alter table public.notification_org_settings
  add column if not exists escalation_minutes_final integer;
alter table public.notification_acks
  add column if not exists escalation_minutes_final integer;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'notification_org_settings_escalation_final_check') then
    alter table public.notification_org_settings
      add constraint notification_org_settings_escalation_final_check
      check (escalation_minutes_final is null or escalation_minutes_final between 1 and 1440);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'notification_acks_escalation_final_check') then
    alter table public.notification_acks
      add constraint notification_acks_escalation_final_check
      check (escalation_minutes_final is null or escalation_minutes_final between 1 and 1440);
  end if;
end;
$$;

comment on column public.notification_org_settings.escalation_minutes_final is
  'N3: urgent incident wait in minutes from step 2 to step 3 (company setting). null = catalog final default, else the effective step-1 wait (company escalation_minutes ?? catalog). Resolved by the app when the incident is created.';
comment on column public.notification_acks.escalation_minutes_final is
  'N3: this incident wait in minutes from step 2 onward, resolved at creation (company final ?? catalog final ?? effective step-1 wait). null only on pre-N3 rows = same as escalation_minutes. Used when current_step >= 2.';

-- 지금 단계에서 다음 단계까지 기다릴 분 — null 이면 넘기지 않는다. 표 칸만 읽는 순수 계산.
create or replace function public.notification_step_wait_minutes(
  p_current_step smallint,
  p_escalation_minutes integer,
  p_escalation_minutes_final integer
)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case
    when p_escalation_minutes is null then null
    when p_current_step >= 2 then coalesce(p_escalation_minutes_final, p_escalation_minutes)
    else p_escalation_minutes
  end;
$$;

revoke all on function public.notification_step_wait_minutes(smallint, integer, integer) from public, anon, authenticated;
grant execute on function public.notification_step_wait_minutes(smallint, integer, integer) to service_role;

-- 넘기기(N1 과 같은 이름 · 인자). 바뀐 점: p_due_now 일 때 「새 단계에서 기다릴 분」만큼 앞당겨 다음 틱에 바로 집히게.
create or replace function public.notification_advance_escalation(
  p_organization_id uuid,
  p_id uuid,
  p_from smallint,
  p_to smallint,
  p_next smallint default null,
  p_due_now boolean default false
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.notification_acks
     set current_step = p_to,
         next_step = p_next,
         step_started_at = case
           when p_due_now then now() - make_interval(
             mins => coalesce(public.notification_step_wait_minutes(p_to, escalation_minutes, escalation_minutes_final), 0)
           )
           else now()
         end,
         step_attempts = 0,
         retry_at = null
   where organization_id = p_organization_id
     and id = p_id
     and current_step = p_from
     and next_step is not null
     and acked_at is null;
  get diagnostics v_count = row_count;
  return v_count = 1;
end;
$$;

revoke all on function public.notification_advance_escalation(uuid, uuid, smallint, smallint, smallint, boolean) from public, anon, authenticated;
grant execute on function public.notification_advance_escalation(uuid, uuid, smallint, smallint, smallint, boolean) to service_role;

-- 넘길 때가 된 사건 집기(N1 과 같은 이름 · 잠금 · 점유). 바뀐 점: 기다릴 분 = 단계별.
create or replace function public.notification_due_escalations(p_limit integer default 50)
returns setof public.notification_acks
language sql
volatile
security definer
set search_path = ''
as $$
  with picked as (
    select a.id
      from public.notification_acks a
     where a.acked_at is null
       and a.next_step is not null
       and a.escalation_minutes is not null
       and a.step_started_at + make_interval(
             mins => public.notification_step_wait_minutes(a.current_step, a.escalation_minutes, a.escalation_minutes_final)
           ) <= now()
       and (a.retry_at is null or a.retry_at <= now())
     order by a.step_started_at
     limit greatest(1, least(coalesce(p_limit, 50), 500))
       for update skip locked
  )
  update public.notification_acks a
     set retry_at = now() + interval '2 minutes'
    from picked
   where a.id = picked.id
  returning a.*;
$$;

revoke all on function public.notification_due_escalations(integer) from public, anon, authenticated;
grant execute on function public.notification_due_escalations(integer) to service_role;

-- 알림 보내기 틱(N1 과 같음). 바뀐 점: 넘길 사건 판정이 단계별 분.
create or replace function public.notification_dispatch_tick()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base text;
  v_token text;
begin
  if not exists (
    select 1 from public.notification_deliveries
     where (status = 'queued' and next_attempt_at <= now())
        or (status = 'sending' and locked_at < now() - interval '10 minutes')
  ) and not exists (
    select 1 from public.notification_acks
     where acked_at is null and next_step is not null and escalation_minutes is not null
       and step_started_at + make_interval(
             mins => public.notification_step_wait_minutes(current_step, escalation_minutes, escalation_minutes_final)
           ) <= now()
  ) then
    return 'idle';
  end if;

  v_base := public.app_cron_base_url();
  select decrypted_secret into v_token
    from vault.decrypted_secrets where name = 'notification_dispatch_cron_token' limit 1;
  if v_base is null or v_token is null then
    return 'not_configured';
  end if;

  perform net.http_post(
    url := v_base || '/api/notifications/dispatch',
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

revoke all on function public.notification_dispatch_tick() from public, anon, authenticated;
grant execute on function public.notification_dispatch_tick() to service_role;

-- ── 3) 크론 라우트 부르기 — 경로는 고정 목록에서만 고른다(임의 주소 호출 금지) ──────────────────────
-- 'not_configured' 주소/토큰 없음 · 'fired' 불렀음. 회사별 시간대 · 기준 시각 판단은 라우트가 한다.
create or replace function public.notification_cron_call(p_job text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base text;
  v_token text;
  v_path text;
  v_body jsonb := '{}'::jsonb;
begin
  v_path := case p_job
    when 'task-reminders' then '/api/tasks/reminders'
    when 'daily-maintenance' then '/api/tasks/reminders'
    when 'morning-summary' then '/api/notifications/morning-summary'
    when 'daily-checks' then '/api/notifications/daily-checks'
    else null
  end;
  if v_path is null then
    raise exception 'unknown_cron_job';
  end if;
  if p_job = 'daily-maintenance' then
    v_body := '{"cleanup":true}'::jsonb;
  end if;

  v_base := public.app_cron_base_url();
  select decrypted_secret into v_token
    from vault.decrypted_secrets where name = 'notification_dispatch_cron_token' limit 1;
  if v_base is null or v_token is null then
    return 'not_configured';
  end if;

  perform net.http_post(
    url := v_base || v_path,
    body := v_body,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_token
    ),
    timeout_milliseconds := 60000
  );
  return 'fired';
end;
$$;

revoke all on function public.notification_cron_call(text) from public, anon, authenticated;
grant execute on function public.notification_cron_call(text) to service_role;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'task-reminders') then
    perform cron.unschedule('task-reminders');
  end if;
  perform cron.schedule('task-reminders', '0 * * * *', $cmd$select public.notification_cron_call('task-reminders')$cmd$);

  if exists (select 1 from cron.job where jobname = 'daily-maintenance') then
    perform cron.unschedule('daily-maintenance');
  end if;
  perform cron.schedule('daily-maintenance', '0 23 * * *', $cmd$select public.notification_cron_call('daily-maintenance')$cmd$);

  if exists (select 1 from cron.job where jobname = 'morning-summary') then
    perform cron.unschedule('morning-summary');
  end if;
  perform cron.schedule('morning-summary', '*/15 * * * *', $cmd$select public.notification_cron_call('morning-summary')$cmd$);

  if exists (select 1 from cron.job where jobname = 'notification-daily-checks') then
    perform cron.unschedule('notification-daily-checks');
  end if;
  perform cron.schedule('notification-daily-checks', '5 * * * *', $cmd$select public.notification_cron_call('daily-checks')$cmd$);
end;
$$;

commit;
