-- 알림 Slack 대기열 — 회사 단위(문서 14 「Slack 보내기」). 사건 하나 = 회사 채널 한 곳에 한 번.
-- 사람 알림 줄(notifications)에 붙이지 않는다 — 알림 지움 · 계정 지움 · 보관 정리 · 받을 사람 0명에도 Slack 은 남는다.
-- 쓰기 · 읽기는 service_role(dispatch 크론 · 서버 코드)만. 화면 · 사용자 세션은 이 표를 보지 않는다.
-- 다시 돌려도 같은 결과(if not exists · create or replace).
begin;
set local lock_timeout = '5s';

create table if not exists public.notification_slack_queue (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  event_key text not null check (event_key ~ '^[a-z0-9_]{2,40}\.[a-z0-9_]{2,60}$'),
  source_type text not null check (source_type ~ '^[a-z0-9_]{2,48}$'),
  source_id uuid not null,
  target text not null check (target ~ '^(daily_report|ops_alert|automation\.[a-z0-9_]{1,40})$'),
  -- 글을 그릴 재료(id · 코드만 — 손님 글 · 이름 금지). href 는 앱 주소, 보낼 때 대시보드 주소로 바꾼다.
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  href text check (href is null or (href like '/%' and href not like '//%' and length(href) <= 300)),
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'skipped')),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  last_error text check (last_error is null or length(last_error) <= 500),
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  constraint notification_slack_queue_event_key unique (organization_id, event_key, source_id)
);

create index if not exists notification_slack_queue_due_idx
  on public.notification_slack_queue (next_attempt_at) where status in ('queued', 'sending');

alter table public.notification_slack_queue enable row level security;
-- 정책 없음 = authenticated · anon 은 RLS 로도 0줄. 권한도 service_role 만.
revoke all on table public.notification_slack_queue from public, anon, authenticated;
grant select, insert, update, delete on table public.notification_slack_queue to service_role;

comment on table public.notification_slack_queue is
  'Org-level Slack notification queue: one row per (organization, event, source). service_role only.';

-- 집기 — 기한이 된 queued + 10분 넘게 걸린 sending(보내던 크론이 죽음). 크론 두 개가 겹쳐도 같은 줄을 안 집는다.
create or replace function public.notification_slack_claim(p_limit integer default 50)
returns setof public.notification_slack_queue
language sql
volatile
security definer
set search_path = ''
as $$
  with picked as (
    select q.id
      from public.notification_slack_queue q
     where (q.status = 'queued' and q.next_attempt_at <= now())
        or (q.status = 'sending' and q.locked_at < now() - interval '10 minutes')
     order by q.next_attempt_at
     limit greatest(1, least(coalesce(p_limit, 50), 200))
     for update skip locked
  )
  update public.notification_slack_queue q
     set status = 'sending',
         locked_at = now(),
         attempts = q.attempts + 1
    from picked
   where q.id = picked.id
  returning q.*;
$$;

revoke all on function public.notification_slack_claim(integer) from public, anon, authenticated;
grant execute on function public.notification_slack_claim(integer) to service_role;

-- 끝내기 — p_result: 'sent' | 'skipped'(보낼 이유가 없어짐: 맡김 · 닫힘 · 받는 곳 없음) | 'error'.
-- error 는 p_permanent 이거나 5번째면 failed, 아니면 2^attempts 분 뒤 다시. 보낸 것만 사용량 'slack' 1.
create or replace function public.notification_slack_finish(
  p_id uuid,
  p_result text,
  p_error text default null,
  p_permanent boolean default false
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.notification_slack_queue;
begin
  if p_result not in ('sent', 'skipped', 'error') then
    raise exception 'invalid_slack_result';
  end if;
  select * into v_row from public.notification_slack_queue where id = p_id and status = 'sending' for update;
  if not found then
    return 'missing';
  end if;

  if p_result = 'sent' then
    update public.notification_slack_queue
       set status = 'sent', sent_at = now(), locked_at = null, last_error = null
     where id = p_id;
    perform public.notification_record_usage(v_row.organization_id, 'slack', 1);
    return 'sent';
  end if;

  if p_result = 'skipped' then
    update public.notification_slack_queue
       set status = 'skipped', locked_at = null, last_error = left(p_error, 500)
     where id = p_id;
    return 'skipped';
  end if;

  if p_permanent or v_row.attempts >= 5 then
    update public.notification_slack_queue
       set status = 'failed', locked_at = null, last_error = left(coalesce(p_error, 'failed'), 500)
     where id = p_id;
    return 'failed';
  end if;

  update public.notification_slack_queue
     set status = 'queued',
         locked_at = null,
         last_error = left(coalesce(p_error, 'retry'), 500),
         next_attempt_at = now() + make_interval(mins => (2 ^ v_row.attempts)::integer)
   where id = p_id;
  return 'retry';
end;
$$;

revoke all on function public.notification_slack_finish(uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.notification_slack_finish(uuid, text, text, boolean) to service_role;

-- 되돌리기 — 크론 마감 때문에 집기만 하고 보내지 못한 줄을 queued 로 돌린다(시도 수 1 되돌림 · 잠금 해제).
-- 보낸 적이 없으니 다시 시도 간격도 두지 않는다. sending 인 줄만.
create or replace function public.notification_slack_release(p_ids uuid[])
returns integer
language sql
volatile
security definer
set search_path = ''
as $$
  with released as (
    update public.notification_slack_queue
       set status = 'queued', locked_at = null, attempts = greatest(attempts - 1, 0)
     where id = any(coalesce(p_ids, '{}'::uuid[])) and status = 'sending'
    returning 1
  )
  select count(*)::integer from released;
$$;

revoke all on function public.notification_slack_release(uuid[]) from public, anon, authenticated;
grant execute on function public.notification_slack_release(uuid[]) to service_role;

-- 다시 채우기 · 틱이 매분 보는 범위(열린 넘김의 최근 15분)
create index if not exists ai_handoffs_open_created_idx on public.ai_handoffs (created_at) where status = 'open';

-- 다시 채울 넘김 — 1~15분 전에 열린 아직 open 인 넘김 중 Slack 줄이 없고, 그 회사에 운영 알림 받는 곳
-- (봇: 연결 connected · oauth + ops_alert 자리 켜짐 · 채널 있음 · 죽은 상태 아님 + 봇 토큰 비밀 / 또는 회사 웹훅 비밀)이 있는 것.
-- src/lib/slack/destination.ts 의 고르는 순서와 같다(env 는 알림에서 쓰지 않음).
-- 틱(할 일 판단)과 크론 라우트(실제 넣기)가 같은 판정을 쓴다. 넣기 직전 서버가 받는 곳을 한 번 더 확인한다.
create or replace function public.notification_slack_handoff_refill(p_limit integer default 200)
returns table (id uuid, organization_id uuid, reason_code text, conversation_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select h.id, h.organization_id, h.reason_code, h.conversation_id
    from public.ai_handoffs h
   where h.status = 'open'
     and h.created_at > now() - interval '15 minutes'
     and h.created_at <= now() - interval '1 minute'
     and not exists (
       select 1 from public.notification_slack_queue q
        where q.organization_id = h.organization_id
          and q.event_key = 'guest_message.ai_handoff'
          and q.source_id = h.id
     )
     and (
       exists (
         select 1
           from public.organization_integrations i
           join public.organization_slack_targets t
             on t.organization_id = i.organization_id and t.target = 'ops_alert'
          where i.organization_id = h.organization_id
            and i.provider = 'slack' and i.purpose = 'workspace'
            and i.status = 'connected' and i.method = 'oauth'
            and t.enabled and t.channel_id is not null
            and t.status not in ('not_in_channel', 'channel_not_found', 'archived')
            and exists (
              select 1 from public.organization_secret_refs b
               where b.organization_id = h.organization_id and b.purpose = 'slack.bot_token'
            )
       )
       or exists (
         select 1 from public.organization_secret_refs r
          where r.organization_id = h.organization_id and r.purpose = 'slack.webhook.ops_alert'
       )
     )
   order by h.created_at
   limit greatest(1, least(coalesce(p_limit, 200), 500));
$$;

revoke all on function public.notification_slack_handoff_refill(integer) from public, anon, authenticated;
grant execute on function public.notification_slack_handoff_refill(integer) to service_role;

-- 알림 보내기 틱(N3 판과 같음) + Slack 할 일 두 가지:
--  ① 기한이 된 Slack 대기열 줄
--  ② 다시 채울 넘김(`notification_slack_handoff_refill` — 대기열 쓰기가 실패한 경우. 넣기는 라우트가 하고 unique 라 여러 번 불러도 한 줄)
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
  ) and not exists (
    select 1 from public.notification_slack_queue
     where (status = 'queued' and next_attempt_at <= now())
        or (status = 'sending' and locked_at < now() - interval '10 minutes')
  ) and not exists (
    select 1 from public.notification_slack_handoff_refill(1)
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

commit;
