-- 알림 연결 묶음 2 — 현장 일(2026-12-15). 근거: docs/planning/24-notification-batch-plan.md §9 E7 · 24a §3-1.
--
-- 1) notification_type 새 종류 3개 — checkin_device_activity(기기 끊김) · reservation_activity(당일 예약 새 · 취소 · 체크인 날짜 바뀜) ·
--    cleaning_activity(청소 배정 바뀜 · 청소 넘김). 여러 사건이 한 종류를 나눠 쓰고, 화면은 payload.eventKey 로 가른다(묶음 1 과 같은 방식).
-- 2) E7 직원 호출 · 직원 확인 즉시 푸시 — public.notification_push_now(회사, 사건 키, 원본 id):
--      Vault 크론 토큰 + app_cron_base_url() 로 본 앱 /api/notifications/push-now 를 pg_net 으로 부른다(커밋 뒤 보냄 → 앱 안 줄이 먼저 있다).
--    checkin.notify_staff 를 같은 서명 · 같은 본문으로 다시 정의하고 끝에 한 단계만 더한다:
--      종류가 checkin_staff_call · checkin_staff_check 이고 받는 사람이 있으면 push_now. 실패해도 앱 안 알림은 그대로(경고만).
-- 3) checkin.staff_calls 상태가 ringing 에서 벗어나면(수락 · 끝 · 취소 · 시간 초과 · 실패) 그 호출 사건('checkin.staff_call:<호출>')을
--    시스템 닫기(notification_ack, 사람 없음) — 어떤 길로 바뀌어도 ② · ③ 넘기기가 멈춘다.
-- 4) checkin.devices.offline_notified_at — 끊김 알림을 보낸 때. 끊김 한 번에 한 번만(마지막 핑 뒤에 보냈으면 다시 안 보냄).
--    notification_device_offline_candidates(p_limit): 15분 넘게 핑이 없는(24시간 안) 등록 기기 중 아직 안 보낸 것.
--    notification_device_offline_mark(p_organization_id, p_device_id, p_last_seen_at): 보냈음 표시(그 끊김일 때만).
--    notification_device_offline_recover(p_limit): 다시 살아난 기기 — 그 기기 끊김 알림을 읽음으로 닫고 표시를 비운다.
-- 5) notification_dispatch_tick() — 묶음 1 판 그대로 + 기기 끊김 · 되살아남 후보가 있어도 보내기 라우트를 부른다.
--
-- 권한: 새 함수는 service_role 만(트리거 함수는 실행 권한 불필요). 새 칸은 기존 표 권한 그대로.
-- 7) notification_push_now_pending(p_limit) — 즉시 푸시가 실패해 입양 안 된 5분 안의 호출 · 확인 줄(사건 줄 없음 · 호출은 울리는 중).
--    틱이 이것도 보고 보내기 라우트를 부르고, 라우트 첫 단계가 다시 처리한다. 기기 되살아남 판정은 notification_device_offline_recover_targets 하나.
-- 6) notification_adopt_row(회사, 받는 사람, 키, 덧붙일 payload) — 즉시 푸시가 체크인 쪽이 넣은 앱 안 줄을 입양할 때 엔진 표시
--    (eventKey · 사건 키 · 단계)를 payload 에 한 번만 덧붙인다. 앱 코드는 notifications 를 read_at 말고는 직접 고치지 않는다(문서 46 §4).
--
-- 권한: 새 함수는 service_role 만(트리거 함수는 실행 권한 불필요). 새 칸은 기존 표 권한 그대로.
-- 적용 순서(권장): 이 마이그레이션 먼저 → 코드 푸시. 코드가 먼저 나가면 기기 점검 · 입양이 함수 없음으로 건너뛰고(로그만),
-- 직원 호출은 지금처럼 앱 안 알림만 간다(DB 가 즉시 푸시를 부르지 않음).

alter type public.notification_type add value if not exists 'checkin_device_activity';
alter type public.notification_type add value if not exists 'reservation_activity';
alter type public.notification_type add value if not exists 'cleaning_activity';

begin;

-- ── 2) 즉시 푸시 ────────────────────────────────────────────────────────────
create or replace function public.notification_push_now(p_organization_id uuid, p_event_key text, p_source_id uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_base text;
  v_token text;
begin
  if p_event_key not in ('checkin.staff_call', 'checkin.staff_check') then
    raise exception 'notification_push_now: event not allowed' using errcode = '22023';
  end if;
  v_base := public.app_cron_base_url();
  select decrypted_secret into v_token
    from vault.decrypted_secrets where name = 'notification_dispatch_cron_token' limit 1;
  if v_base is null or v_token is null then
    return 'not_configured';
  end if;
  perform net.http_post(
    url := v_base || '/api/notifications/push-now',
    body := jsonb_build_object('organizationId', p_organization_id, 'eventKey', p_event_key, 'sourceId', p_source_id),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_token
    ),
    timeout_milliseconds := 30000
  );
  return 'fired';
end;
$$;

revoke all on function public.notification_push_now(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.notification_push_now(uuid, text, uuid) to service_role;

-- ── 6) 앱 안 줄 입양 ────────────────────────────────────────────────────────
-- 그 회사 · 받는 사람 · 키의 줄을 찾아 id 를 돌려준다. payload 에 eventKey 가 아직 없으면(처음 입양) 엔진 표시를 덧붙인다 —
-- 원래 칸이 이긴다(체크인 쪽 값은 덮지 않음). 없으면 null.
create or replace function public.notification_adopt_row(
  p_organization_id uuid,
  p_recipient_user_id uuid,
  p_dedupe_key text,
  p_patch jsonb
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  update public.notifications n
     set payload = coalesce(p_patch, '{}'::jsonb) || coalesce(n.payload, '{}'::jsonb)
   where n.organization_id = p_organization_id
     and n.recipient_user_id = p_recipient_user_id
     and n.dedupe_key = p_dedupe_key
     and not (coalesce(n.payload, '{}'::jsonb) ? 'eventKey')
  returning n.id into v_id;
  if v_id is null then
    select n.id into v_id
      from public.notifications n
     where n.organization_id = p_organization_id
       and n.recipient_user_id = p_recipient_user_id
       and n.dedupe_key = p_dedupe_key;
  end if;
  return v_id;
end;
$$;

revoke all on function public.notification_adopt_row(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.notification_adopt_row(uuid, uuid, text, jsonb) to service_role;

-- 본문은 202611060001 판 그대로, 끝의 즉시 푸시 한 단계만 더했다.
create or replace function checkin.notify_staff(
  p_organization_id uuid,
  p_capability text,
  p_type text,
  p_dedupe_key text,
  p_href text,
  p_payload jsonb default '{}'::jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recipients uuid[];
  v_call_id uuid := (p_payload ->> 'callId')::uuid;
  v_source_id uuid := coalesce(v_call_id, (p_payload ->> 'stayId')::uuid);
  -- 즉시 푸시의 원본 id — 직원 확인은 늘 체류(앱이 넣는 키 checkin_staff_check:<stay>), 호출은 호출.
  v_push_source uuid := case
    when p_type = 'checkin_staff_check' then (p_payload ->> 'stayId')::uuid
    else v_call_id
  end;
begin
  if v_source_id is null then
    raise exception 'notify_staff: payload needs callId or stayId' using errcode = '22023';
  end if;

  select coalesce(array_agg(m.user_id), '{}')
  into v_recipients
  from public.memberships m
  where m.organization_id = p_organization_id
    and m.status = 'active'
    and checkin.member_can_receive(p_organization_id, m.user_id, p_capability);

  insert into public.notifications (organization_id, recipient_user_id, type, href, source_type, source_id, dedupe_key, payload)
  select
    p_organization_id,
    recipient,
    p_type::public.notification_type,
    p_href,
    case when v_call_id is null then 'checkin_stay' else 'checkin_staff_call' end,
    v_source_id,
    p_dedupe_key,
    p_payload
  from unnest(v_recipients) as recipient
  on conflict (recipient_user_id, dedupe_key) do nothing;

  -- E7: 앱 안 줄을 넣은 뒤 즉시 푸시를 부른다(pg_net 은 커밋 뒤 보냄). 실패해도 앱 안 알림 · 호출은 그대로.
  if p_type in ('checkin_staff_call', 'checkin_staff_check') and v_push_source is not null and cardinality(v_recipients) > 0 then
    begin
      perform public.notification_push_now(
        p_organization_id,
        case when p_type = 'checkin_staff_call' then 'checkin.staff_call' else 'checkin.staff_check' end,
        v_push_source
      );
    exception when others then
      raise warning 'notify_staff: push_now failed (%)', sqlstate;
    end;
  end if;

  return cardinality(v_recipients);
end;
$$;

revoke all on function checkin.notify_staff(uuid, text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function checkin.notify_staff(uuid, text, text, text, text, jsonb) to service_role;

-- ── 3) 호출 사건 닫기 ───────────────────────────────────────────────────────
create or replace function checkin.staff_call_close_incident()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- 호출 상태 바꾸기를 절대 막지 않는다 — 닫기가 실패하면 경고만(넘기기는 라우트 재확인 · 확인 버튼이 멈춘다).
  begin
    perform public.notification_ack(new.organization_id, 'checkin.staff_call:' || new.id::text, null);
  exception when others then
    raise warning 'staff_call_close_incident failed (%)', sqlstate;
  end;
  return new;
end;
$$;

revoke all on function checkin.staff_call_close_incident() from public, anon, authenticated;

drop trigger if exists staff_calls_close_notification_incident on checkin.staff_calls;
create trigger staff_calls_close_notification_incident
  after update of status on checkin.staff_calls
  for each row
  when (old.status = 'ringing' and new.status <> 'ringing')
  execute function checkin.staff_call_close_incident();

-- ── 4) 기기 끊김 ────────────────────────────────────────────────────────────
alter table checkin.devices
  add column if not exists offline_notified_at timestamptz;

comment on column checkin.devices.offline_notified_at is
  'When checkin.device_offline was sent. Later than last_seen_at = this outage already notified. Cleared on recovery.';

create index if not exists devices_offline_watch_idx on checkin.devices (last_seen_at)
  where revoked_at is null and last_seen_at is not null;

create or replace function public.notification_device_offline_candidates(p_limit integer default 100)
returns table (
  organization_id uuid,
  device_id uuid,
  property_key text,
  last_seen_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select d.organization_id, d.id, d.property_key, d.last_seen_at
    from checkin.devices d
    join public.organizations o on o.id = d.organization_id and o.status = 'active'
    left join public.notification_org_settings s
      on s.organization_id = d.organization_id and s.event_key = 'checkin.device_offline'
   where d.revoked_at is null
     and d.last_seen_at is not null
     -- 앱 판정(DEVICE_DISCONNECTED_AFTER_MS)과 같은 15분. 보는 기간 24시간 — 배포 첫 틱에 오래 꺼 둔 기기가 한꺼번에 울리지 않게.
     and d.last_seen_at < now() - interval '15 minutes'
     and d.last_seen_at > now() - interval '15 minutes' - interval '24 hours'
     and (d.offline_notified_at is null or d.offline_notified_at < d.last_seen_at)
     and not (coalesce(s.enabled, true) = false and coalesce(s.locked, false) = false)
   order by d.last_seen_at
   limit greatest(1, least(coalesce(p_limit, 100), 500));
$$;

revoke all on function public.notification_device_offline_candidates(integer) from public, anon, authenticated;
grant execute on function public.notification_device_offline_candidates(integer) to service_role;

-- 보낸 끊김(그 last_seen_at)일 때만 표시 — 사이에 핑이 왔으면(되살아남) 건드리지 않는다.
create or replace function public.notification_device_offline_mark(
  p_organization_id uuid,
  p_device_id uuid,
  p_last_seen_at timestamptz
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
  update checkin.devices
     set offline_notified_at = now()
   where organization_id = p_organization_id
     and id = p_device_id
     and last_seen_at = p_last_seen_at;
  get diagnostics v_count = row_count;
  return v_count = 1;
end;
$$;

revoke all on function public.notification_device_offline_mark(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.notification_device_offline_mark(uuid, uuid, timestamptz) to service_role;

-- 닫을 기기 — ① 끊김을 보낸 뒤 핑이 왔거나(되살아남 · 또 끊겼어도) 등록을 끊음, ② 안 읽은 끊김 알림이 그 뒤 핑보다 앞섬
-- (표시 찍기가 핑과 엇갈려 빠졌어도 · 또 끊겨 새 알림을 넣기 전에도 예전 알림을 닫는다). 틱 · recover 가 같이 쓴다.
create or replace function public.notification_device_offline_recover_targets(p_limit integer default 100)
returns table (organization_id uuid, device_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select d.organization_id, d.id
    from checkin.devices d
   where d.offline_notified_at is not null
     and (d.revoked_at is not null or d.last_seen_at > d.offline_notified_at)
  union
  select d.organization_id, d.id
    from public.notifications n
    join checkin.devices d on d.organization_id = n.organization_id and d.id = n.source_id
   where n.type = 'checkin_device_activity'
     and n.source_type = 'checkin_device'
     and n.read_at is null
     and n.created_at > now() - interval '7 days'
     and (d.revoked_at is not null or n.created_at < d.last_seen_at)
   limit greatest(1, least(coalesce(p_limit, 100), 500));
$$;

revoke all on function public.notification_device_offline_recover_targets(integer) from public, anon, authenticated;
grant execute on function public.notification_device_offline_recover_targets(integer) to service_role;

-- 그 기기의 안 읽은 끊김 알림(마지막 핑보다 앞선 것 · 등록 끊었으면 전부)을 읽음으로 닫고, 지난 끊김 표시를 비운다.
-- 기기 점검이 후보보다 먼저 부르므로 같은 틱에 또 끊긴 기기는 예전 알림을 닫은 뒤 새 알림이 들어간다. 돌려주는 값 = 기기 수.
create or replace function public.notification_device_offline_recover(p_limit integer default 100)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  with targets as (
    select t.organization_id, t.device_id from public.notification_device_offline_recover_targets(p_limit) t
  ),
  closed as (
    update public.notifications n
       set read_at = now()
      from targets t
      join checkin.devices d on d.organization_id = t.organization_id and d.id = t.device_id
     where n.organization_id = t.organization_id
       and n.source_type = 'checkin_device'
       and n.source_id = t.device_id
       and n.type = 'checkin_device_activity'
       and n.read_at is null
       and (d.revoked_at is not null or n.created_at < d.last_seen_at)
    returning n.id
  ),
  cleared as (
    update checkin.devices d
       set offline_notified_at = null
      from targets t
     where d.organization_id = t.organization_id
       and d.id = t.device_id
       and d.offline_notified_at is not null
       and (d.revoked_at is not null or d.last_seen_at > d.offline_notified_at)
    returning d.id
  )
  select count(*) into v_count from targets;
  return v_count;
end;
$$;

revoke all on function public.notification_device_offline_recover(integer) from public, anon, authenticated;
grant execute on function public.notification_device_offline_recover(integer) to service_role;

-- 매분 틱이 보는 두 판정용 부분 인덱스(대상 줄만 — 작다).
create index if not exists notifications_checkin_push_pending_idx
  on public.notifications (created_at)
  where type in ('checkin_staff_call', 'checkin_staff_check') and (payload ->> 'eventKey') is null;
create index if not exists notifications_device_offline_unread_idx
  on public.notifications (source_id)
  where type = 'checkin_device_activity' and read_at is null;

-- ── 7) 즉시 푸시 다시 집기 ─────────────────────────────────────────────────
-- pg_net 호출 · 라우트가 실패하면 앱 안 줄은 입양되지 않은 채 남는다(payload 에 eventKey 없음). 매분 보내기 라우트가 5분 안의
-- 그런 줄을 다시 집어 같은 처리(runCheckinPushNow)를 한다. 이미 사건 줄이 있거나(넣기는 됐음) 호출이 더 울리지 않거나
-- 넣을 게 없다고 표시된 줄(payload.pushNowSkipped)이면 뺀다. dedupe_key 는 엄격한 uuid 형식만 — 이상한 줄 하나로 형 변환이 깨지지 않게.
create or replace function public.notification_push_now_pending(p_limit integer default 20)
returns table (organization_id uuid, event_key text, source_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct p.organization_id, p.event_key, p.source_id
    from (
      select n.organization_id,
             case n.type when 'checkin_staff_call' then 'checkin.staff_call' else 'checkin.staff_check' end as event_key,
             -- 정규식이 맞는 줄만 바꾼다(바깥 조건이 안으로 밀려 들어와도 형 변환 오류가 나지 않게).
             case when n.dedupe_key ~* '^checkin_staff_(call|check):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  then substr(n.dedupe_key, strpos(n.dedupe_key, ':') + 1)::uuid end as source_id
        from public.notifications n
       where n.type in ('checkin_staff_call', 'checkin_staff_check')
         and n.created_at > now() - interval '5 minutes'
         and n.payload ->> 'eventKey' is null
         -- 회사가 끔 등으로 넣을 게 없다고 판정된 줄(runCheckinPushNow 가 표시) — 매분 다시 집지 않는다.
         and not (coalesce(n.payload, '{}'::jsonb) ? 'pushNowSkipped')
         and n.dedupe_key ~* '^checkin_staff_(call|check):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ) p
   where not exists (
           select 1 from public.notification_acks a
            where a.organization_id = p.organization_id
              and a.incident_key = p.event_key || ':' || p.source_id::text
         )
     and (
           p.event_key <> 'checkin.staff_call'
           or exists (
             select 1 from checkin.staff_calls c
              where c.organization_id = p.organization_id and c.id = p.source_id and c.status = 'ringing'
           )
         )
   limit greatest(1, least(coalesce(p_limit, 20), 100));
$$;

revoke all on function public.notification_push_now_pending(integer) from public, anon, authenticated;
grant execute on function public.notification_push_now_pending(integer) to service_role;

-- ── 5) 틱 ───────────────────────────────────────────────────────────────────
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
  ) and not exists (
    select 1 from public.notification_device_offline_candidates(1)
  ) and not exists (
    select 1 from public.notification_device_offline_recover_targets(1)
  ) and not exists (
    select 1 from public.notification_push_now_pending(1)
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
