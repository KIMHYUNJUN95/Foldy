-- 알림 연결 묶음 1 — 손님 메시지 · 연동(2026-12-15). 근거: docs/planning/24-notification-batch-plan.md §9 E1 · E4 · E5 · E6 · P3.
--
-- 1) notification_org_settings.trigger_minutes — 「시작 기준(분)」. 회사마다 바꿀 수 있는 값, null = 제품 기본(코드):
--      guest_message.stalled                  손님 마지막 메시지 뒤 답장 없이 지난 분(기본 10)
--      integration.inventory_webhook_missing  재고(가격 · 빈방) 웹훅이 끊긴 분(기본 720 = 12시간)
--    다른 사건 줄에는 넣지 못한다(체크).
-- 2) notification_guest_stalled_candidates(p_limit) — 「답장 대기」가 기준을 넘긴 대화 중 아직 울리지 않은 것.
--      사건 키 = 'guest_message.stalled:<대화>:<마지막 직원 답장 epoch ms | initial>[:s<미룸 끝 ms>]' — 답장 창 하나에 한 사건.
--      같은 키의 열린 사건이 있거나, 이번 대기 시작 뒤에 만든 사건 줄(확인 · 닫힘 포함)이 있으면 빼서 대기 한 번에 한 번만 울린다(P3).
--      「이번 대기 시작」 = guest_conversations.waiting_since(아래 트리거) — 손님 메시지가 더 와도 · 확인만 누르고 답하지 않아도 그대로라
--      다시 울리지 않는다. 처리 끝 뒤 손님이 다시 쓰면 새 대기(지금 시각), 미룸이 끝나면 그 미룸 끝 시각부터 새 대기.
--      끝난 미룸(snoozed · snooze_until <= now 또는 null)도 받은편지함처럼 대기로 보고, 미룸이 끝난 때부터 잰다.
--      보는 기간 = 기준 + 24시간(배포 첫 틱에 옛 대화가 한꺼번에 울리지 않게 · 기준이 하루를 넘어도 울리게).
--      회사가 끈 사건(잠금 아님)은 빼서, 엔진이 막을 줄을 매분 다시 부르지 않는다.
-- 3) guest_conversations.waiting_since — 이번 「답장 대기」가 시작된 때. 상태가 바뀔 때만 트리거가 정한다:
--      → done: null · done → 대기: 지금 · 끝난 미룸 → awaiting(손님이 또 씀 등): 그 미룸 끝 시각 · 안 끝난 미룸 → awaiting: 지금 ·
--      awaiting → snoozed: 그대로(미룸이 끝나면 후보 함수가 snooze_until 부터 잰다). 지금 기다리는 줄은 last_guest_at 으로 채운다.
-- 4) notification_dispatch_tick() — 위 후보가 있으면 보내기 라우트를 부른다(매분 pg_cron, 할 일 없으면 'idle' 그대로).
--
-- 권한: 새 함수는 service_role 만(트리거 함수는 실행 권한 불필요). 새 칸은 기존 표 권한 그대로(쓰기는 서비스 롤 액션만).
-- 적용 순서(권장): 이 마이그레이션 먼저 → 코드 푸시. 코드가 먼저 나가면 대기 점검이 함수 없음으로 건너뛰고(로그만),
-- 재고 웹훅 점검은 trigger_minutes 없음이면 기본 12시간으로 돈다.

begin;

alter table public.notification_org_settings
  add column if not exists trigger_minutes integer;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'notification_org_settings_trigger_minutes_check') then
    alter table public.notification_org_settings
      add constraint notification_org_settings_trigger_minutes_check
      check (
        trigger_minutes is null
        or (event_key in ('guest_message.stalled', 'integration.inventory_webhook_missing') and trigger_minutes between 1 and 10080)
      );
  end if;
end;
$$;

comment on column public.notification_org_settings.trigger_minutes is
  'Per-company start threshold in minutes (guest_message.stalled default 10, integration.inventory_webhook_missing default 720). Null = product default.';

alter table public.guest_conversations
  add column if not exists waiting_since timestamptz;

comment on column public.guest_conversations.waiting_since is
  'Start of the current reply-waiting episode (null when done). Set by guest_conversations_track_waiting on status changes; the stalled alert fires at most once per episode.';

create or replace function public.guest_conversations_track_waiting()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'done' and new.waiting_since is null then
      new.waiting_since := now();
    end if;
    return new;
  end if;
  if new.status is not distinct from old.status then
    return new;
  end if;
  if new.status = 'done' then
    new.waiting_since := null;
  elsif old.status = 'done' then
    new.waiting_since := now();
  elsif old.status = 'snoozed' and new.status = 'awaiting' then
    -- An ended snooze was already a waiting episode starting at its end; the guest writing again keeps that episode.
    new.waiting_since := case
      when old.snooze_until is null then coalesce(old.waiting_since, now())
      when old.snooze_until <= now() then old.snooze_until
      else now()
    end;
  end if;
  return new;
end;
$$;

drop trigger if exists guest_conversations_track_waiting on public.guest_conversations;
create trigger guest_conversations_track_waiting
  before insert or update of status on public.guest_conversations
  for each row execute function public.guest_conversations_track_waiting();

-- Backfill without bumping updated_at (inbox ordering must not change).
alter table public.guest_conversations disable trigger guest_conversations_set_updated_at;
update public.guest_conversations
   set waiting_since = coalesce(last_guest_at, created_at)
 where status <> 'done' and waiting_since is null;
alter table public.guest_conversations enable trigger guest_conversations_set_updated_at;

-- Every-minute scan across companies only touches waiting conversations (awaiting + snoozed rows whose snooze may have ended).
create index if not exists guest_conversations_awaiting_guest_idx
  on public.guest_conversations (last_guest_at)
  where status = 'awaiting';

create index if not exists guest_conversations_snoozed_until_idx
  on public.guest_conversations (snooze_until)
  where status = 'snoozed';

-- Per-conversation stalled incidents: range scan on the "C"-collated key prefix (a LIKE with a per-row pattern cannot use an index).
create index if not exists notification_acks_guest_stalled_key_idx
  on public.notification_acks (organization_id, (incident_key collate "C"), created_at)
  where event_key = 'guest_message.stalled';

create or replace function public.notification_guest_stalled_candidates(p_limit integer default 100)
returns table (
  organization_id uuid,
  conversation_id uuid,
  incident_key text,
  last_guest_at timestamptz,
  trigger_minutes integer
)
language sql
stable
security definer
set search_path = ''
as $$
  with waiting as (
    select
      c.organization_id,
      c.id,
      c.last_guest_at,
      -- 「나중에」가 끝난 대화는 받은편지함이 「답장 기다림」으로 보여 준다(inbox-model effectiveRowState) → 끝난 때부터 잰다.
      case when c.status = 'snoozed' then greatest(c.last_guest_at, coalesce(c.snooze_until, c.last_guest_at)) else c.last_guest_at end
        as window_start,
      'guest_message.stalled:' || c.id::text || ':'
        || coalesce(floor(extract(epoch from c.last_reply_at) * 1000)::bigint::text, 'initial')
        || case when c.status = 'snoozed' and c.snooze_until is not null
             then ':s' || floor(extract(epoch from c.snooze_until) * 1000)::bigint::text else '' end
        as incident_key,
      -- 이번 대기의 시작 — 이 뒤에 만든 사건 줄이 있으면 이미 울렸다. 미룸이 끝난 줄은 그 끝 시각부터 새 대기.
      greatest(
        case when c.status = 'snoozed' then coalesce(c.snooze_until, c.waiting_since, c.last_guest_at)
             else coalesce(c.waiting_since, c.last_guest_at) end,
        coalesce(c.last_reply_at, '-infinity'::timestamptz)
      ) as episode_start,
      coalesce(s.trigger_minutes, 10) as trigger_minutes
    from public.guest_conversations c
    join public.organizations o on o.id = c.organization_id and o.status = 'active'
    left join public.notification_org_settings s
      on s.organization_id = c.organization_id and s.event_key = 'guest_message.stalled'
    where (c.status = 'awaiting' or (c.status = 'snoozed' and (c.snooze_until is null or c.snooze_until <= now())))
      and c.last_guest_at is not null
      and (c.last_reply_at is null or c.last_reply_at < c.last_guest_at)
      and not (coalesce(s.enabled, true) = false and coalesce(s.locked, false) = false)
  )
  select w.organization_id, w.id, w.incident_key, w.last_guest_at, w.trigger_minutes
    from waiting w
   where w.window_start <= now() - make_interval(mins => w.trigger_minutes)
     -- 보는 기간 = 기준 + 24시간(기준이 하루 넘어도 울린다 · 배포 첫 틱에 옛 대화가 한꺼번에 울리지 않게).
     and w.window_start > now() - make_interval(mins => w.trigger_minutes) - interval '24 hours'
     -- 같은 키의 열린 사건이 있으면 이미 울리는 중. 다른 창 키로 남은 열린 사건은 막지 않는다(앱이 닫는다).
     and not exists (
       select 1 from public.notification_acks a
        where a.organization_id = w.organization_id
          and a.incident_key = w.incident_key
          and a.acked_at is null
     )
     -- 이번 대기 시작 뒤에 만든 사건 줄(확인 · 닫힘 · 받는 사람 없음 표시)이 있으면 이 대기는 이미 한 번 울렸다
     -- (손님이 또 써도 · 확인만 누르고 답하지 않아도 · 끝난 미룸 뒤 손님이 써서 :s 가 빠져도).
     and not exists (
       select 1 from public.notification_acks a
        where a.organization_id = w.organization_id
          and a.event_key = 'guest_message.stalled'
          and (a.incident_key collate "C") >= ('guest_message.stalled:' || w.id::text || ':') collate "C"
          and (a.incident_key collate "C") < ('guest_message.stalled:' || w.id::text || ';') collate "C"
          and a.created_at >= w.episode_start
     )
   order by w.window_start
   limit greatest(1, least(coalesce(p_limit, 100), 500));
$$;

revoke all on function public.notification_guest_stalled_candidates(integer) from public, anon, authenticated;
grant execute on function public.notification_guest_stalled_candidates(integer) to service_role;

-- 알림 보내기 틱(Slack 판과 같음) + 답장 대기 후보.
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
  ) and not exists (
    select 1 from public.notification_guest_stalled_candidates(1)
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
