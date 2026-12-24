-- 0-I D 웹훅 1단계(DB) — 계획: docs/product/56b-webhooks.md (W1~W6)
--
-- 무엇을 만드나
--   1) 알림 채널(notification_channels)의 provider 에 'webhook' 을 더한다. 웹훅 줄은 external_id 가 비고,
--      provider_ref 는 비밀이 아닌 자리 이름(wh_…)뿐이다. **URL · 서명 비밀값은 Vault 에만** 둔다
--      (organization_secret_refs 의 purpose = webhook.url.<자리> · webhook.secret.<자리> · webhook.secret_prev.<자리>).
--   2) notification_webhooks — 웹훅 채널 한 줄에 딸린 표시용 값(도메인 · 끝 4자리 · 감지한 서비스)과 상태.
--   3) notification_webhook_deliveries — 보낼 줄 · 보낸 기록(30일). Slack 대기열과 따로다. 응답 본문은 저장하지 않는다.
--   4) 가져가기(임대) · 끝내기(다시 시도 일정 W3 · 자동 중지 W4) · 다시 보내기 · 넣기(하루 한도 W6) · 청소 함수.
--   5) 한도 W6 — 회사당 웹훅 5개(트리거 + 회사 단위 잠금), 회사당 하루 10,000건(회사 시간대의 하루 · 카운터 표).
--   6) 깨우기 — 할 일이 있을 때만 /api/cron/webhooks 를 부르는 따로 틱(notification_webhook_tick). 60초 알림 발송 틱은 건드리지 않는다.
--
-- 제품 기준: 회사 id · 회사 이름 · 시간대 · 통화를 박지 않는다. 하루의 경계는 organizations.timezone 이다.
-- 다시 돌려도 같은 결과가 되게 쓴다(if not exists · create or replace · drop … if exists).

begin;
set local lock_timeout = '5s';

-- ── 1) provider 'webhook' ────────────────────────────────────────────────────
-- 적용된 마이그레이션은 고치지 않는다 — 제약을 바꿔 단다.
alter table public.notification_channels drop constraint if exists notification_channels_provider_check;
alter table public.notification_channels
  add constraint notification_channels_provider_check check (provider in ('slack', 'webhook'));

-- 테스트 보내기의 분당 제한(회사 단위 1분 5번)은 기존 제한기(auth_attempts · take_rate_limit)에 종류 하나를 더해 쓴다 —
-- 서버 인스턴스가 여러 개여도 한 곳에서 센다.
-- app_google_login(202702090201, 직원 앱 Google 로그인)은 운영에 이 파일보다 먼저 적용됐다 — 목록에서 빼면 적용이 실패하거나
-- (그 종류의 줄이 있을 때) Google 로그인 횟수 제한이 조용히 꺼진다. 이 제약을 다시 쓸 때는 지금 있는 종류를 모두 남긴다.
alter table public.auth_attempts drop constraint if exists auth_attempts_action_check;
alter table public.auth_attempts add constraint auth_attempts_action_check
  check (action in ('sign_in', 'sign_up', 'resend_signup', 'password_reset', 'invite', 'recruit', 'client_error', 'lock_notice', 'app_google_login', 'webhook_test'));

-- 웹훅 줄: 바깥 id 칸은 비운다(URL 을 넣는 자리가 아니다) · 자리 이름은 wh_ + 소문자/숫자.
alter table public.notification_channels drop constraint if exists notification_channels_webhook_shape_check;
alter table public.notification_channels
  add constraint notification_channels_webhook_shape_check
  check (provider <> 'webhook' or (external_id is null and provider_ref ~ '^wh_[a-z0-9]{8,32}$'));

-- 한도 값은 한 곳에(요금제별로 바꿀 때 이 함수들만 바꾼다).
create or replace function public.notification_webhook_max_per_org()
returns integer language sql immutable set search_path = '' as $$ select 5 $$;

create or replace function public.notification_webhook_daily_limit()
returns integer language sql immutable set search_path = '' as $$ select 10000 $$;

-- 다시 시도 간격(W3): 첫 시도 뒤 9번 — 1분 · 5분 · 30분 · 2시간 · 5시간 · 10시간 · 14시간 · 20시간 · 24시간(합 약 3일).
-- p_failed_attempts = 지금까지 실패한 시도 수. 10번째가 실패하면 null(더 안 한다).
create or replace function public.notification_webhook_retry_delay(p_failed_attempts integer)
returns interval language sql immutable set search_path = '' as $$
  select (array[
    interval '1 minute', interval '5 minutes', interval '30 minutes', interval '2 hours', interval '5 hours',
    interval '10 hours', interval '14 hours', interval '20 hours', interval '24 hours'
  ])[p_failed_attempts]
$$;

-- 회사당 웹훅 수 한도 — **한 번이라도 켠 웹훅**(activated_at 있음)만 센다. 아직 켜지 않은 초안은 자리를 쓰지 않는다(56b §5).
-- 만들기(아래 트리거) · 처음 켜기(notification_webhook_set_status)가 같은 회사 단위 잠금으로 줄을 서서 같은 수를 센다.
create or replace function public.notification_channels_webhook_limit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (new.provider is distinct from old.provider or new.organization_id is distinct from old.organization_id)
     and (new.provider = 'webhook' or old.provider = 'webhook') then
    raise exception 'webhook_channel_immutable' using errcode = '22023';
  end if;
  if tg_op = 'INSERT' and new.provider = 'webhook' then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('notification_webhooks:' || new.organization_id::text, 0)
    );
    if (select count(*) from public.notification_webhooks w
         where w.organization_id = new.organization_id and w.activated_at is not null)
       >= public.notification_webhook_max_per_org() then
      raise exception 'webhook_limit_reached' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists notification_channels_webhook_limit on public.notification_channels;
create trigger notification_channels_webhook_limit
  before insert or update of provider, organization_id on public.notification_channels
  for each row execute function public.notification_channels_webhook_limit();

-- 웹훅 채널을 지우면 그 자리의 비밀값 참조를 지운다 → 참조 표의 AFTER DELETE 트리거가 Vault 줄을 지운다.
-- (회사를 지울 때는 참조가 먼저 같이 지워져도 결과가 같다.)
create or replace function public.notification_channels_webhook_cleanup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.provider = 'webhook' then
    delete from public.organization_secret_refs r
     where r.organization_id = old.organization_id
       and r.purpose in (
         'webhook.url.' || old.provider_ref,
         'webhook.secret.' || old.provider_ref,
         'webhook.secret_prev.' || old.provider_ref
       );
  end if;
  return old;
end;
$$;

drop trigger if exists notification_channels_webhook_cleanup on public.notification_channels;
create trigger notification_channels_webhook_cleanup
  after delete on public.notification_channels
  for each row execute function public.notification_channels_webhook_cleanup();

-- ── 2) notification_webhooks — 웹훅 채널의 표시용 값 · 상태 ───────────────────
create table if not exists public.notification_webhooks (
  channel_id uuid primary key,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- draft = 테스트 전 · active = 보내는 중 · paused = 사람이 멈춤 · paused_auto = 자동 중지(W4)
  status text not null default 'draft' check (status in ('draft', 'active', 'paused', 'paused_auto')),
  -- 화면에 보여 줄 것만: 도메인과 URL 끝 4자리. URL 전체는 Vault.
  url_host text not null check (char_length(url_host) between 1 and 253 and url_host = lower(url_host) and url_host !~ '[/\s:@?#]'),
  url_last4 text not null check (char_length(url_last4) between 1 and 4),
  secret_last4 text check (secret_last4 is null or char_length(secret_last4) between 1 and 4),
  -- 서버가 감지한 서비스(로고용). 모르면 null.
  service text check (service is null or service in ('zapier', 'make')),
  paused_reason text check (paused_reason is null or paused_reason in ('manual', 'gone_410', 'failing_3d')),
  paused_at timestamptz,
  -- 마지막 성공 뒤 처음 실패한 때. 성공하면 비운다. 이때부터 3일이면 자동 중지.
  failing_since timestamptz,
  last_success_at timestamptz,
  -- 비밀값을 바꾼 때 — 이때부터 24시간은 예전 값(webhook.secret_prev.<자리>)으로도 같이 서명한다.
  secret_rotated_at timestamptz,
  -- 처음 켜진 때(이후 그대로). 비어 있으면 「한 번도 켠 적 없는 초안」 — 30분 지나면 지운다(5개 한도를 먹지 않게).
  activated_at timestamptz,
  -- 자동 중지를 앱 알림으로 알린 때. 서버가 알림 저장에 성공한 뒤에만 채운다. 다시 켜거나 다시 멈추면 비운다.
  pause_notified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint notification_webhooks_channel_fkey
    foreign key (channel_id, organization_id) references public.notification_channels (id, organization_id) on delete cascade,
  constraint notification_webhooks_pause_check
    check ((status in ('paused', 'paused_auto')) = (paused_at is not null and paused_reason is not null))
);

-- 표가 이미 있는 곳(이 파일을 먼저 돌려 본 로컬)에도 새 칸이 생기게.
alter table public.notification_webhooks add column if not exists activated_at timestamptz;
alter table public.notification_webhooks add column if not exists pause_notified_at timestamptz;
update public.notification_webhooks
   set activated_at = coalesce(last_success_at, created_at)
 where activated_at is null and status <> 'draft';

create index if not exists notification_webhooks_org_idx on public.notification_webhooks (organization_id);
-- 아직 알리지 않은 자동 중지(틱 · 서버가 매번 본다).
create index if not exists notification_webhooks_pause_notice_idx
  on public.notification_webhooks (paused_at) where status = 'paused_auto' and pause_notified_at is null;

-- 웹훅 채널에만 붙는다.
create or replace function public.notification_webhooks_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.notification_channels c
     where c.id = new.channel_id and c.organization_id = new.organization_id and c.provider = 'webhook'
  ) then
    raise exception 'webhook_channel_required' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists notification_webhooks_guard on public.notification_webhooks;
create trigger notification_webhooks_guard
  before insert or update of channel_id, organization_id on public.notification_webhooks
  for each row execute function public.notification_webhooks_guard();

drop trigger if exists notification_webhooks_touch on public.notification_webhooks;
create trigger notification_webhooks_touch
  before insert or update on public.notification_webhooks
  for each row execute function public.notification_touch_updated();

alter table public.notification_webhooks enable row level security;

-- 읽기 = integrations.read(알림 채널 표와 같은 규칙). 쓰기 정책은 없다 — 서버(service_role)만.
-- service_role 도 기본 권한(TRUNCATE · REFERENCES · TRIGGER)을 거두고 읽기 · 쓰기 네 가지만 다시 준다(아래 두 표도 같다).
drop policy if exists notification_webhooks_select on public.notification_webhooks;
create policy notification_webhooks_select on public.notification_webhooks
  for select to authenticated
  using (organization_id = any ((select public.capability_organization_ids('integrations.read'))::uuid[]));

revoke all on table public.notification_webhooks from public, anon, authenticated, service_role;
grant select on table public.notification_webhooks to authenticated;
grant select, insert, update, delete on table public.notification_webhooks to service_role;

-- ── 3) notification_webhook_deliveries — 보낼 줄 · 보낸 기록 ─────────────────
create table if not exists public.notification_webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  channel_id uuid not null,
  event_key text not null check (event_key <> '*' and public.notification_event_key_ok(event_key)),
  -- 같은 사건이 두 번 들어오지 않게 하는 키(다시 보내기 줄은 원래 줄의 값을 그대로 갖는다).
  dedupe_key text not null check (char_length(dedupe_key) between 1 and 200),
  -- 받는 쪽이 중복을 거르는 값(Standard Webhooks 의 webhook-id). 다시 시도 · 다시 보내기에도 같다.
  webhook_id text not null check (webhook_id ~ '^msg_[A-Za-z0-9]{16,48}$'),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 20480),
  -- pending = 첫 시도 대기 · retry_wait = 다시 시도 대기 · sent = 2xx · failed = 다 해도 실패(또는 410)
  -- not_sent = 사건이 났을 때 웹훅이 멈춤/초안이라 보내지 않음
  status text not null default 'pending' check (status in ('pending', 'retry_wait', 'sent', 'failed', 'not_sent')),
  attempts integer not null default 0 check (attempts between 0 and 10),
  next_attempt_at timestamptz not null default now(),
  last_attempt_at timestamptz,
  last_response_code integer check (last_response_code is null or last_response_code between 100 and 599),
  -- 짧은 사유 코드만(timeout · dns · webhook_paused …). 받은 응답 본문은 저장하지 않는다.
  last_error text check (last_error is null or last_error ~ '^[a-z0-9_.:-]{1,80}$'),
  sent_at timestamptz,
  -- 임대: 한 줄을 동시에 두 곳에서 보내지 않게. 끝내기는 이 값이 맞을 때만 받는다.
  lease_token uuid,
  lease_expires_at timestamptz,
  is_resend boolean not null default false,
  resend_of uuid references public.notification_webhook_deliveries (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint notification_webhook_deliveries_channel_fkey
    foreign key (channel_id, organization_id) references public.notification_channels (id, organization_id) on delete cascade,
  constraint notification_webhook_deliveries_lease_check
    check ((lease_token is null) = (lease_expires_at is null))
);

-- 같은 사건은 한 번만(다시 보내기 줄은 빼고).
create unique index if not exists notification_webhook_deliveries_dedupe_key
  on public.notification_webhook_deliveries (channel_id, event_key, dedupe_key) where not is_resend;
-- 가져가기: 때가 된 열린 줄만.
create index if not exists notification_webhook_deliveries_due_idx
  on public.notification_webhook_deliveries (next_attempt_at) where status in ('pending', 'retry_wait');
-- 기록 보기(웹훅별 최근 30일) · FK 지우기.
create index if not exists notification_webhook_deliveries_history_idx
  on public.notification_webhook_deliveries (organization_id, channel_id, created_at desc);
-- 30일 청소.
create index if not exists notification_webhook_deliveries_created_idx
  on public.notification_webhook_deliveries (created_at);
create index if not exists notification_webhook_deliveries_resend_of_idx
  on public.notification_webhook_deliveries (resend_of) where resend_of is not null;
-- 같은 원본(webhook_id 가 같다)의 열린 다시 보내기는 하나만 — 두 번 누르기 · 동시 호출의 마지막 방어선.
-- 화면의 「마지막 실패」 한 줄 — 웹훅마다 가장 늦게 시도한 실패 줄을 바로 집는다(실패가 수만 줄 쌓여도).
create index if not exists notification_webhook_deliveries_last_failure_idx
  on public.notification_webhook_deliveries (channel_id, last_attempt_at desc)
  where status in ('failed', 'retry_wait') and event_key <> 'webhook.test' and last_attempt_at is not null;
create unique index if not exists notification_webhook_deliveries_open_resend_key
  on public.notification_webhook_deliveries (channel_id, webhook_id)
  where is_resend and status in ('pending', 'retry_wait');

-- 서버만 읽고 쓴다(내용에 예약 정보가 들어갈 수 있다) — RLS 켜고 정책 없음. 화면은 서버 액션(integrations.read 확인)으로 읽는다.
alter table public.notification_webhook_deliveries enable row level security;
revoke all on table public.notification_webhook_deliveries from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.notification_webhook_deliveries to service_role;

-- 회사 · 회사 시간대의 하루별 건수(W6). 넣을 때마다 10,000줄을 세지 않으려고 따로 센다.
create table if not exists public.notification_webhook_daily_counts (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  local_day date not null,
  delivery_count integer not null default 0 check (delivery_count >= 0),
  -- 한도를 넘어 줄을 만들지 못한 사건 수(테스트 · 다시 보내기는 세지 않는다).
  rejected_count integer not null default 0 check (rejected_count >= 0),
  primary key (organization_id, local_day)
);
alter table public.notification_webhook_daily_counts
  add column if not exists rejected_count integer not null default 0 check (rejected_count >= 0);

alter table public.notification_webhook_daily_counts enable row level security;
revoke all on table public.notification_webhook_daily_counts from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.notification_webhook_daily_counts to service_role;

-- 사용량 표에 'webhook' 을 더한다(56b §7 — slack 과 따로 센다).
alter table public.notification_usage_daily drop constraint if exists notification_usage_daily_channel_check;
alter table public.notification_usage_daily
  add constraint notification_usage_daily_channel_check
  check (channel in ('in_app', 'push', 'expo', 'slack', 'webhook'));

-- ── 4) 함수 ─────────────────────────────────────────────────────────────────
-- 아래 함수는 모두 service_role 만 부른다. 표 권한이 service_role 에 있으므로 security invoker 로 둔다
-- (Vault 를 읽는 틱 · 비밀값 참조를 지우는 트리거 · 원래부터 그랬던 넘김 다시 채우기만 security definer).

-- 하루 한도에서 한 자리 잡기 — 회사 시간대의 오늘. 못 잡으면 false.
create or replace function public.notification_webhook_take_daily_slot(p_organization_id uuid)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_day date;
  v_taken integer;
begin
  select (now() at time zone o.timezone)::date into v_day
    from public.organizations o where o.id = p_organization_id;
  if v_day is null then
    return false;
  end if;
  insert into public.notification_webhook_daily_counts as c (organization_id, local_day, delivery_count)
  values (p_organization_id, v_day, 1)
  on conflict (organization_id, local_day) do update
    set delivery_count = c.delivery_count + 1
    where c.delivery_count < public.notification_webhook_daily_limit()
  returning 1 into v_taken;
  return v_taken is not null;
end;
$$;

-- 잡은 자리 돌려주기(같은 사건이 동시에 들어와 줄을 못 만들었을 때).
create or replace function public.notification_webhook_release_daily_slot(p_organization_id uuid)
returns void
language sql
set search_path = ''
as $$
  update public.notification_webhook_daily_counts c
     set delivery_count = greatest(c.delivery_count - 1, 0)
   where c.organization_id = p_organization_id
     and c.local_day = (select (now() at time zone o.timezone)::date from public.organizations o where o.id = p_organization_id);
$$;

-- 한 번도 켠 적 없고(activated_at 없음) 만든 지 30분 넘은 초안 지우기 — 테스트 중 탭을 닫아 남은 것.
-- 채널 줄을 지운다 → 웹훅 줄 · 기록은 FK 로, 비밀값 참조와 Vault 는 삭제 트리거로 같이 지워진다.
-- p_organization_id 가 null 이면 모든 회사(청소). 켠 적 있는 웹훅(activated_at 있음)은 초안 상태여도 건드리지 않는다.
create or replace function public.notification_webhook_drop_stale_drafts(p_organization_id uuid default null)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from public.notification_channels c
   using public.notification_webhooks w
   where w.channel_id = c.id
     and c.provider = 'webhook'
     and w.status = 'draft'
     and w.activated_at is null
     and w.created_at < now() - interval '30 minutes'
     and (p_organization_id is null or w.organization_id = p_organization_id);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- 웹훅 채널 만들기 — 채널 줄과 웹훅 줄을 한 번에. 자리 이름은 여기서 만든다(비밀 아님).
-- 서버 순서: 이 함수 → write_org_secret(webhook.url.<자리> · webhook.secret.<자리>) → 실패하면 채널 삭제.
create or replace function public.notification_webhook_create(
  p_organization_id uuid,
  p_display_name text,
  p_url_host text,
  p_url_last4 text,
  p_secret_last4 text default null,
  p_service text default null,
  p_include_booking_details boolean default false
)
returns table (channel_id uuid, provider_ref text)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ref text := 'wh_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 20);
  v_id uuid;
begin
  -- 개수를 세기 전에 이 회사의 버려진 초안부터 지운다(5개 한도를 먹지 않게).
  perform public.notification_webhook_drop_stale_drafts(p_organization_id);
  insert into public.notification_channels (organization_id, provider, provider_ref, display_name, include_booking_details)
  values (p_organization_id, 'webhook', v_ref, p_display_name, coalesce(p_include_booking_details, false))
  returning id into v_id;
  insert into public.notification_webhooks (channel_id, organization_id, url_host, url_last4, secret_last4, service)
  values (v_id, p_organization_id, p_url_host, p_url_last4, p_secret_last4, p_service);
  return query select v_id, v_ref;
end;
$$;

-- 열린 줄 닫기(웹훅이 멈추거나 초안으로 돌아갈 때). 테스트 줄(webhook.test)과 지금 보내는 중인 줄은 둔다.
create or replace function public.notification_webhook_close_open(p_channel_id uuid, p_error text)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.notification_webhook_deliveries d
     set status = case when d.attempts > 0 then 'failed' else 'not_sent' end,
         last_error = case when d.attempts > 0 then coalesce(d.last_error, p_error) else p_error end,
         lease_token = null,
         lease_expires_at = null
   where d.channel_id = p_channel_id
     and d.status in ('pending', 'retry_wait')
     and d.event_key <> 'webhook.test'
     and (d.lease_expires_at is null or d.lease_expires_at <= now());
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- 상태 바꾸기 — 켜기(active) · 멈추기(paused) · 자동 중지(paused_auto) · 초안으로(draft).
-- 주소(URL)를 바꿔도 상태는 그대로다 — 서버가 새 주소로 테스트가 성공한 뒤에만 Vault 값을 바꾸고, 실패하면 아무것도 바꾸지 않는다.
-- (draft 로 되돌리는 갈래는 서버가 쓰지 않는다 — 함수에만 남아 있다.)
-- 다시 켜도 그동안 못 보낸 사건은 자동으로 보내지 않는다(기록에서 다시 보내기).
create or replace function public.notification_webhook_set_status(
  p_organization_id uuid,
  p_channel_id uuid,
  p_status text,
  p_reason text default null
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_old text;
  v_activated timestamptz;
begin
  select w.status, w.activated_at into v_old, v_activated from public.notification_webhooks w
   where w.channel_id = p_channel_id and w.organization_id = p_organization_id
     for update;
  if v_old is null then
    return 'not_found';
  end if;
  if p_status = 'active' then
    -- 처음 켜기만 자리를 새로 쓴다 — 만들기와 같은 잠금 안에서 다시 센다. 켠 적 있는 웹훅(멈춤 · 자동 중지)의 재개는 세지 않는다.
    if v_activated is null then
      perform pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('notification_webhooks:' || p_organization_id::text, 0)
      );
      if (select count(*) from public.notification_webhooks w
           where w.organization_id = p_organization_id and w.activated_at is not null)
         >= public.notification_webhook_max_per_org() then
        return 'limit';
      end if;
    end if;
    update public.notification_webhooks
       set status = 'active', paused_at = null, paused_reason = null, failing_since = null,
           pause_notified_at = null, activated_at = coalesce(activated_at, now())
     where channel_id = p_channel_id and organization_id = p_organization_id;
  elsif p_status = 'draft' then
    update public.notification_webhooks
       set status = 'draft', paused_at = null, paused_reason = null, failing_since = null, pause_notified_at = null
     where channel_id = p_channel_id and organization_id = p_organization_id;
    perform public.notification_webhook_close_open(p_channel_id, 'webhook_draft');
  elsif p_status in ('paused', 'paused_auto') then
    update public.notification_webhooks
       set status = p_status, paused_at = now(), pause_notified_at = null,
           paused_reason = coalesce(p_reason, case when p_status = 'paused' then 'manual' else 'failing_3d' end)
     where channel_id = p_channel_id and organization_id = p_organization_id;
    perform public.notification_webhook_close_open(p_channel_id, 'webhook_paused');
  else
    raise exception 'invalid_status' using errcode = '22023';
  end if;
  return p_status;
end;
$$;

-- 넣기 — 사건 하나를 웹훅 하나에.
--   queued     = 보낼 줄을 넣었다
--   not_sent   = 웹훅이 멈춤/초안이라 기록만 남겼다(보내지 않는다 — 하루 한도도 쓰지 않는다)
--   duplicate  = 같은 사건이 이미 있다(한도보다 먼저 본다 — 한도에 닿은 뒤에도 duplicate, 건수를 쓰지 않는다)
--   daily_limit = 회사의 오늘 한도를 넘었다(줄을 만들지 않고 rejected_count 만 +1 — 테스트 이벤트는 세지 않는다)
--   unknown_channel = 그 회사의 웹훅 채널이 아니다
-- p_test = 테스트 이벤트(webhook.test): 초안 · 멈춘 웹훅에도 보낸다.
create or replace function public.notification_webhook_enqueue(
  p_organization_id uuid,
  p_channel_id uuid,
  p_event_key text,
  p_dedupe_key text,
  p_payload jsonb,
  p_test boolean default false
)
returns table (result text, delivery_id uuid, webhook_id text)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_status text;
  v_send boolean;
  v_id uuid;
  v_webhook_id text := 'msg_' || replace(gen_random_uuid()::text, '-', '');
begin
  select w.status into v_status from public.notification_webhooks w
   where w.channel_id = p_channel_id and w.organization_id = p_organization_id;
  if v_status is null then
    return query select 'unknown_channel'::text, null::uuid, null::text;
    return;
  end if;
  if coalesce(p_test, false) <> (p_event_key = 'webhook.test') then
    raise exception 'invalid_test_event' using errcode = '22023';
  end if;
  v_send := coalesce(p_test, false) or v_status = 'active';

  if exists (
    select 1 from public.notification_webhook_deliveries d
     where d.channel_id = p_channel_id and d.event_key = p_event_key and d.dedupe_key = p_dedupe_key and not d.is_resend
  ) then
    return query select 'duplicate'::text, null::uuid, null::text;
    return;
  end if;

  if v_send and not public.notification_webhook_take_daily_slot(p_organization_id) then
    if not coalesce(p_test, false) then
      insert into public.notification_webhook_daily_counts as c (organization_id, local_day, delivery_count, rejected_count)
      select p_organization_id, (now() at time zone o.timezone)::date, 0, 1
        from public.organizations o where o.id = p_organization_id
      on conflict (organization_id, local_day) do update set rejected_count = c.rejected_count + 1;
    end if;
    return query select 'daily_limit'::text, null::uuid, null::text;
    return;
  end if;

  insert into public.notification_webhook_deliveries
    (organization_id, channel_id, event_key, dedupe_key, webhook_id, payload, status, last_error)
  values
    (p_organization_id, p_channel_id, p_event_key, p_dedupe_key, v_webhook_id, p_payload,
     case when v_send then 'pending' else 'not_sent' end,
     case when v_send then null when v_status = 'draft' then 'webhook_draft' else 'webhook_paused' end)
  on conflict (channel_id, event_key, dedupe_key) where not is_resend do nothing
  returning id into v_id;

  if v_id is null then
    -- 같은 사건이 동시에 들어와 먼저 들어간 쪽이 있다 — 잡은 자리를 돌려준다.
    if v_send then
      perform public.notification_webhook_release_daily_slot(p_organization_id);
    end if;
    return query select 'duplicate'::text, null::uuid, null::text;
    return;
  end if;
  return query select (case when v_send then 'queued' else 'not_sent' end)::text, v_id, v_webhook_id;
end;
$$;

-- 가져가기 — 때가 된 줄을 임대한다.
--   · 회사 → 웹훅 순서로 돌아가며 고른다(한 회사 · 한 웹훅이 한 번을 다 차지하지 않게).
--   · 웹훅 하나에서 **동시에** p_per_webhook 줄까지 — 지금 임대 중이고 아직 끝나지 않은 그 웹훅의 줄 수를 몫에서 뺀다.
--     느린 주소가 자리 두 개를 붙잡고 있으면 그 웹훅에서는 더 집지 않는다(겹쳐 도는 크론 사이에서도 웹훅당 그 수를 넘지 않는다).
--     임대가 끝난 줄은 세지 않는다. 몫 계산이 서로 어긋나지 않게 집기는 한 번에 하나씩 한다(짧은 잠금).
--     p_only(테스트 · 지금 다시 보내기)는 몫과 상관없이 집는다.
--   · 임대 중(lease_expires_at 이 아직 안 지남)인 줄은 누구도 다시 못 가져간다 → 동시에 두 번 보내지 않는다.
--   · 임대가 끝났는데 끝내기가 없던 줄(보내다 죽음)은 다시 가져간다. 시도는 가져갈 때 센다 — 10번을 다 쓴 줄은 실패로 닫는다.
--   · 웹훅이 켜져 있지 않으면(멈춤 · 자동 중지 · 초안) 보내지 않고 닫는다 — 시도한 적 있으면 failed, 없으면 not_sent.
--     멈출 때 보내는 중이라 남은 줄, 넣기가 active 를 읽은 바로 뒤에 멈춘 줄이 여기서 걸린다. 테스트 줄(webhook.test)만 예외.
--   · 돌려주는 include_booking_details 는 「지금」의 채널 설정이다 — 서버는 보내기 직전에 이 값이 false 면
--     내용에서 예약 정보 칸을 뺀다(끈 뒤의 다시 시도 · 다시 보내기에 옛 값이 남지 않게).
-- p_only = 그 한 줄만(테스트 · 「지금 다시 보내기」를 바로 보낼 때).
-- 돌려주는 칸이 바뀌어(include_booking_details) 먼저 지운다 — 이 파일을 먼저 돌려 본 로컬에만 예전 꼴이 있다.
drop function if exists public.notification_webhook_claim(integer, integer, integer, uuid);
create or replace function public.notification_webhook_claim(
  p_limit integer default 20,
  p_per_webhook integer default 5,
  p_lease_seconds integer default 120,
  p_only uuid default null
)
returns table (
  id uuid,
  organization_id uuid,
  channel_id uuid,
  provider_ref text,
  secret_rotated_at timestamptz,
  event_key text,
  webhook_id text,
  payload jsonb,
  attempts integer,
  lease_token uuid,
  created_at timestamptz,
  include_booking_details boolean
)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 20), 200));
  v_per integer := greatest(1, least(coalesce(p_per_webhook, 5), 50));
  v_lease interval := make_interval(secs => greatest(30, least(coalesce(p_lease_seconds, 120), 900)));
begin
  if p_only is null then
    perform pg_advisory_xact_lock(hashtextextended('notification_webhook_claim', 0));
  end if;

  -- 보내다 죽은 줄 가운데 시도를 다 쓴 것은 닫는다.
  update public.notification_webhook_deliveries d
     set status = 'failed', last_error = coalesce(d.last_error, 'lease_expired'), lease_token = null, lease_expires_at = null
   where d.id in (
     select x.id from public.notification_webhook_deliveries x
      where x.status in ('pending', 'retry_wait')
        and x.attempts >= 10
        and x.lease_expires_at is not null and x.lease_expires_at <= now()
        for update of x skip locked
   );

  -- 켜져 있지 않은 웹훅의 열린 줄은 보내지 않고 닫는다(테스트 줄 · 지금 임대 중인 줄은 둔다).
  update public.notification_webhook_deliveries d
     set status = case when d.attempts > 0 then 'failed' else 'not_sent' end,
         last_error = case when d.attempts > 0 then coalesce(d.last_error, x.reason) else x.reason end,
         lease_token = null, lease_expires_at = null
    from (
      select o.id, case when w.status = 'draft' then 'webhook_draft' else 'webhook_paused' end as reason
        from public.notification_webhook_deliveries o
        join public.notification_webhooks w on w.channel_id = o.channel_id
       where o.status in ('pending', 'retry_wait')
         and o.event_key <> 'webhook.test'
         and w.status <> 'active'
         and (o.lease_expires_at is null or o.lease_expires_at <= now())
         for update of o skip locked
    ) x
   where d.id = x.id;

  return query
  with due as (
    select d.id, d.organization_id, d.channel_id,
           row_number() over (partition by d.channel_id order by d.next_attempt_at, d.created_at, d.id) as rn_channel
      from public.notification_webhook_deliveries d
     where d.status in ('pending', 'retry_wait')
       and d.next_attempt_at <= now()
       and (d.lease_expires_at is null or d.lease_expires_at <= now())
       and (p_only is null or d.id = p_only)
       and (d.event_key = 'webhook.test' or exists (
             select 1 from public.notification_webhooks w where w.channel_id = d.channel_id and w.status = 'active'))
  ), busy as materialized (
    -- 지금 보내는 중인 줄 수 — 웹훅마다 한 번만 센다(줄마다 세면 밀린 줄 수의 제곱으로 느려진다).
    select x.channel_id, count(*) as n
      from public.notification_webhook_deliveries x
     where x.status in ('pending', 'retry_wait')
       and x.lease_expires_at > now()
     group by x.channel_id
  ), ranked as (
    select due.id, due.organization_id,
           row_number() over (partition by due.organization_id order by due.rn_channel, due.channel_id) as rn_org
      from due
      left join busy on busy.channel_id = due.channel_id
     where p_only is not null
        or due.rn_channel <= v_per - coalesce(busy.n, 0)
  ), picked as (
    select ranked.id from ranked order by ranked.rn_org, ranked.organization_id limit v_limit
  ), locked as (
    select d.id
      from public.notification_webhook_deliveries d
     where d.id in (select picked.id from picked)
       and d.status in ('pending', 'retry_wait')
       and d.next_attempt_at <= now()
       and (d.lease_expires_at is null or d.lease_expires_at <= now())
       for update of d skip locked
  ), leased as (
    update public.notification_webhook_deliveries d
       set lease_token = gen_random_uuid(),
           lease_expires_at = now() + v_lease,
           attempts = d.attempts + 1,
           last_attempt_at = now()
      from locked
     where d.id = locked.id
    returning d.*
  )
  select l.id, l.organization_id, l.channel_id, c.provider_ref, w.secret_rotated_at,
         l.event_key, l.webhook_id, l.payload, l.attempts, l.lease_token, l.created_at, c.include_booking_details
    from leased l
    join public.notification_channels c on c.id = l.channel_id
    join public.notification_webhooks w on w.channel_id = l.channel_id;
end;
$$;

-- 끝내기 — 보낸 결과를 적는다. 판정은 여기 한 곳:
--   2xx = sent · 410 = 바로 실패 + 웹훅 자동 중지 · 그 밖(3xx · 4xx · 5xx · 응답 없음) = 다시 시도(W3), 10번째면 failed.
--   p_retry_after_seconds(429 · 503 의 Retry-After)가 일정보다 길면 그만큼 기다린다(최대 24시간).
--   마지막 성공 뒤 3일 동안 한 번도 성공이 없으면 웹훅을 자동 중지한다(W4).
--   테스트 이벤트(webhook.test)의 실패는 자동 중지에 세지 않는다 — failing_since 도, 410 중지도 건드리지 않는다.
--   (테스트 성공이 failing_since 를 비우는 것은 그대로다.)
-- 임대 값이 다르면(임대가 끝나 다른 곳이 가져감) 아무것도 바꾸지 않고 'stale'.
create or replace function public.notification_webhook_finish(
  p_id uuid,
  p_lease_token uuid,
  p_response_code integer default null,
  p_error text default null,
  p_retry_after_seconds integer default null
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_row public.notification_webhook_deliveries%rowtype;
  v_webhook public.notification_webhooks%rowtype;
  v_ok boolean := p_response_code between 200 and 299;
  v_test boolean;
  v_delay interval;
  v_hint interval;
  v_result text;
  v_failing_since timestamptz;
begin
  select * into v_row from public.notification_webhook_deliveries d
   where d.id = p_id and d.lease_token = p_lease_token and d.status in ('pending', 'retry_wait')
     for update;
  if not found then
    return 'stale';
  end if;
  v_test := v_row.event_key = 'webhook.test';

  select * into v_webhook from public.notification_webhooks w where w.channel_id = v_row.channel_id for update;

  if v_ok then
    update public.notification_webhook_deliveries
       set status = 'sent', sent_at = now(), last_response_code = p_response_code, last_error = null,
           lease_token = null, lease_expires_at = null
     where id = p_id;
    update public.notification_webhooks
       set failing_since = null, last_success_at = now()
     where channel_id = v_row.channel_id;
    perform public.notification_record_usage(v_row.organization_id, 'webhook', 1);
    return 'sent';
  end if;

  if not v_test then
    v_failing_since := coalesce(v_webhook.failing_since, now());
    update public.notification_webhooks set failing_since = v_failing_since
     where channel_id = v_row.channel_id and failing_since is null;
  end if;

  v_delay := public.notification_webhook_retry_delay(v_row.attempts);
  -- 테스트 이벤트는 다시 시도하지 않는다(그 자리에서 결과를 본다). 멈춘 웹훅의 남은 줄도 여기서 닫는다.
  if p_response_code = 410 or v_delay is null or v_test or v_webhook.status is distinct from 'active' then
    v_result := 'failed';
  else
    v_result := 'retry_wait';
    if p_retry_after_seconds is not null and p_retry_after_seconds > 0 then
      v_hint := make_interval(secs => least(p_retry_after_seconds, 86400));
      v_delay := greatest(v_delay, v_hint);
    end if;
  end if;

  update public.notification_webhook_deliveries
     set status = v_result,
         next_attempt_at = case when v_result = 'retry_wait' then now() + v_delay else next_attempt_at end,
         last_response_code = p_response_code,
         last_error = coalesce(p_error, case when p_response_code is null then 'no_response' else 'http_' || p_response_code::text end),
         lease_token = null, lease_expires_at = null
   where id = p_id;

  -- 자동 중지(W4) — 켜져 있는 웹훅의 실제 사건만(테스트 실패는 세지 않는다).
  if v_webhook.status = 'active' and not v_test then
    if p_response_code = 410 then
      perform public.notification_webhook_set_status(v_row.organization_id, v_row.channel_id, 'paused_auto', 'gone_410');
    elsif v_failing_since <= now() - interval '3 days' then
      perform public.notification_webhook_set_status(v_row.organization_id, v_row.channel_id, 'paused_auto', 'failing_3d');
    end if;
  end if;
  return v_result;
end;
$$;

-- 보내기 직전 다시 확인 — 집은 뒤 서버 메모리에서 기다린 줄이 그사이 바뀐 설정으로 나가지 않게.
--   ok     = 보내도 된다. include_booking_details 는 지금 값(false 면 서버가 예약 칸을 뺀다).
--   closed = 웹훅이 켜져 있지 않다 → 보내지 않고 닫았다(시도한 적 없으면 not_sent, 있으면 failed — 가져가기의 닫기와 같은 규칙).
--            이번에 집으며 올린 시도 수는 되돌린다(보내지 않았다).
--   stale  = 임대 값이 다르다(다른 곳이 가져감) → 보내지 않는다.
-- 테스트 줄(webhook.test)은 멈춘 · 초안 웹훅에도 간다.
create or replace function public.notification_webhook_recheck(p_id uuid, p_lease_token uuid)
returns table (state text, include_booking_details boolean)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_row public.notification_webhook_deliveries%rowtype;
  v_status text;
  v_include boolean;
begin
  select * into v_row from public.notification_webhook_deliveries d
   where d.id = p_id and d.lease_token = p_lease_token and d.status in ('pending', 'retry_wait')
     for update;
  if not found then
    return query select 'stale'::text, false; return;
  end if;
  select w.status, c.include_booking_details into v_status, v_include
    from public.notification_webhooks w
    join public.notification_channels c on c.id = w.channel_id and c.organization_id = w.organization_id
   where w.channel_id = v_row.channel_id and w.organization_id = v_row.organization_id;
  if v_row.event_key <> 'webhook.test' and v_status is distinct from 'active' then
    update public.notification_webhook_deliveries d
       set status = case when d.attempts > 1 then 'failed' else 'not_sent' end,
           last_error = case when d.attempts > 1 then coalesce(d.last_error, 'webhook_paused')
                             when v_status = 'draft' then 'webhook_draft' else 'webhook_paused' end,
           attempts = greatest(d.attempts - 1, 0),
           lease_token = null, lease_expires_at = null
     where d.id = p_id;
    return query select 'closed'::text, false; return;
  end if;
  return query select 'ok'::text, coalesce(v_include, false);
end;
$$;

-- 미루기 — 보내 보지도 못한 줄(주소 · 서명 키를 읽다 오류)을 시도 수를 쓰지 않고 잠시 뒤로 돌린다.
--   deferred · stale(임대 값이 다르다)
create or replace function public.notification_webhook_defer(p_id uuid, p_lease_token uuid, p_delay_seconds integer default 60)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.notification_webhook_deliveries d
     set attempts = greatest(d.attempts - 1, 0),
         next_attempt_at = now() + make_interval(secs => greatest(5, least(coalesce(p_delay_seconds, 60), 3600))),
         lease_token = null, lease_expires_at = null
   where d.id = p_id and d.lease_token = p_lease_token and d.status in ('pending', 'retry_wait');
  get diagnostics v_count = row_count;
  return case when v_count = 1 then 'deferred' else 'stale' end;
end;
$$;

-- 다시 보내기 — 끝난 줄(sent · failed · not_sent)에서 새 줄을 만든다. webhook-id 는 그대로라 받는 쪽이 중복을 거를 수 있다.
--   queued · not_found · still_open(그 줄 또는 같은 원본의 다른 다시 보내기가 아직 열려 있다) · webhook_not_active · daily_limit
-- 같은 원본 = webhook_id 가 같은 줄(원본과 그 다시 보내기 모두). 원본마다 잠그고 보므로 두 번 누르기 · 동시 호출에도 한 줄만 생긴다.
-- resend_of 는 뿌리(원본)를 가리킨다 — 다시 보내기를 다시 보내도 원본 id. 한도를 넘어 줄이 없는 사건은 대상이 아니다(not_found).
create or replace function public.notification_webhook_resend(p_organization_id uuid, p_delivery_id uuid)
returns table (result text, delivery_id uuid)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_row public.notification_webhook_deliveries%rowtype;
  v_status text;
  v_id uuid;
begin
  select * into v_row from public.notification_webhook_deliveries d
   where d.id = p_delivery_id and d.organization_id = p_organization_id;
  if not found then
    return query select 'not_found'::text, null::uuid; return;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('notification_webhook_resend:' || v_row.channel_id::text || ':' || v_row.webhook_id, 0));
  if exists (
    select 1 from public.notification_webhook_deliveries d
     where d.channel_id = v_row.channel_id and d.webhook_id = v_row.webhook_id and d.status in ('pending', 'retry_wait')
  ) then
    return query select 'still_open'::text, null::uuid; return;
  end if;
  select w.status into v_status from public.notification_webhooks w
   where w.channel_id = v_row.channel_id and w.organization_id = p_organization_id;
  if v_status is distinct from 'active' then
    return query select 'webhook_not_active'::text, null::uuid; return;
  end if;
  if not public.notification_webhook_take_daily_slot(p_organization_id) then
    return query select 'daily_limit'::text, null::uuid; return;
  end if;
  insert into public.notification_webhook_deliveries
    (organization_id, channel_id, event_key, dedupe_key, webhook_id, payload, is_resend, resend_of)
  values
    (v_row.organization_id, v_row.channel_id, v_row.event_key, v_row.dedupe_key, v_row.webhook_id, v_row.payload, true, coalesce(v_row.resend_of, v_row.id))
  returning id into v_id;
  return query select 'queued'::text, v_id;
end;
$$;

-- 청소 — 기록 30일(W5) · 하루 건수 40일 · 24시간 지난 예전 비밀값 · 한 번도 켠 적 없는 오래된 초안.
create or replace function public.notification_webhook_cleanup()
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_deleted integer := 0;
  v_batch integer;
  v_counts integer;
  v_secrets integer;
  v_drafts integer;
begin
  v_drafts := public.notification_webhook_drop_stale_drafts(null);

  for i in 1..40 loop
    delete from public.notification_webhook_deliveries d
     where d.id in (
       select x.id from public.notification_webhook_deliveries x
        where x.created_at < now() - interval '30 days'
        limit 5000
     );
    get diagnostics v_batch = row_count;
    v_deleted := v_deleted + v_batch;
    exit when v_batch < 5000;
  end loop;

  delete from public.notification_webhook_daily_counts c where c.local_day < (now() - interval '40 days')::date;
  get diagnostics v_counts = row_count;

  delete from public.organization_secret_refs r
   using public.notification_webhooks w
   join public.notification_channels c on c.id = w.channel_id
   where r.organization_id = w.organization_id
     and r.purpose = 'webhook.secret_prev.' || c.provider_ref
     and (w.secret_rotated_at is null or w.secret_rotated_at < now() - interval '24 hours');
  get diagnostics v_secrets = row_count;

  return jsonb_build_object('deliveries', v_deleted, 'daily_counts', v_counts, 'previous_secrets', v_secrets, 'stale_drafts', v_drafts);
end;
$$;

-- 아직 알리지 않은 자동 중지 — 서버(/api/cron/webhooks)가 집어 앱 알림을 만든다. 사람이 멈춘 것(paused)은 알리지 않는다.
create or replace function public.notification_webhook_pending_pause_notices(p_limit integer default 50)
returns table (organization_id uuid, channel_id uuid, paused_reason text, paused_at timestamptz)
language sql
stable
set search_path = ''
as $$
  select w.organization_id, w.channel_id, w.paused_reason, w.paused_at
    from public.notification_webhooks w
   where w.status = 'paused_auto' and w.pause_notified_at is null
   order by w.paused_at
   limit greatest(1, least(coalesce(p_limit, 50), 500));
$$;

-- 알렸다고 표시 — 서버가 앱 알림 저장에 성공한 뒤에만 부른다. 집어 간 paused_at 과 같을 때만 표시한다
-- (그사이 다시 켰다가 또 멈췄으면 새 중지라 false — 다음 틱에 새로 알린다). paused_at 은 받은 글자 그대로 넘긴다(마이크로초).
create or replace function public.notification_webhook_mark_pause_notified(
  p_organization_id uuid,
  p_channel_id uuid,
  p_paused_at timestamptz
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.notification_webhooks w
     set pause_notified_at = now()
   where w.channel_id = p_channel_id
     and w.organization_id = p_organization_id
     and w.status = 'paused_auto'
     and w.paused_at = p_paused_at
     and w.pause_notified_at is null;
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

-- 넘김 다시 채우기(202701220102 의 정의 그대로) + 받는 곳이 Slack 채널일 때만.
-- 바꾼 까닭: 이 함수가 돌려주는 짝은 서버가 Slack 대기열(notification_slack_queue)에 넣는다. 웹훅 채널도 같은 구독 표를 쓰므로
-- 조건이 없으면 「AI 응대 이관」을 구독한 웹훅 채널이 Slack 대기열로 들어간다. 웹훅은 자기 대기열(notification_webhook_deliveries)로만 간다.
create or replace function public.notification_slack_handoff_refill(p_limit integer default 200)
returns table (
  id uuid,
  organization_id uuid,
  reason_code text,
  conversation_id uuid,
  channel_id uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  select h.id, h.organization_id, h.reason_code, h.conversation_id, s.channel_id
    from public.ai_handoffs h
    join public.notification_channel_subscriptions s
      on s.organization_id = h.organization_id
     and s.event_key = 'guest_message.ai_handoff'
    join public.notification_channels c
      on c.id = s.channel_id
     and c.provider = 'slack'
   where h.status = 'open'
     and h.created_at > now() - interval '15 minutes'
     and h.created_at <= now() - interval '1 minute'
     and (cardinality(s.building_ids) = 0 or h.building_id = any (s.building_ids))
     and s.conditions = '{}'::jsonb
     and not exists (
       select 1 from public.notification_slack_queue q
        where q.organization_id = h.organization_id
          and q.channel_id = s.channel_id
          and q.event_key = 'guest_message.ai_handoff'
          and q.dedupe_key = 'ai_handoff:' || h.id::text
          and not (q.status = 'skipped' and q.last_error = 'slack_source_closed')
     )
   order by h.created_at
   limit greatest(1, least(coalesce(p_limit, 200), 500));
$$;

-- 틱 — 할 일(보낼 줄 · 아직 알리지 않은 자동 중지)이 있을 때만 /api/cron/webhooks 를 깨운다. 알림 발송 틱(notification_dispatch_tick)과 따로다.
-- 부르는 토큰은 알림 발송과 같은 Vault 값(notification_dispatch_cron_token)을 쓴다 — 라우트는 notification_dispatch_cron_token_ok 로 확인.
create or replace function public.notification_webhook_tick()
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
    select 1 from public.notification_webhook_deliveries d
     where d.status in ('pending', 'retry_wait')
       and d.next_attempt_at <= now()
       and (d.lease_expires_at is null or d.lease_expires_at <= now())
  ) and not exists (
    select 1 from public.notification_webhooks w
     where w.status = 'paused_auto' and w.pause_notified_at is null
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
    url := v_base || '/api/cron/webhooks',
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

-- 화면용 요약 — 그 회사 웹훅마다 「최근 7일 건수 · 실패 건수」와 「마지막 실패」 한 줄. 회사에 한 번만 부른다.
--   · 7일 = 그 회사 시간대의 오늘을 넣은 7일(6일 전 0시부터).
--   · 테스트(webhook.test) · 보내지 않음(not_sent)은 세지 않는다. 다시 보내기 줄은 센다.
--   · 실패 = status 'failed' 만(다시 시도 대기는 아직 실패가 아니다).
--   · 멈춤 · 초안으로 닫힌 줄(실패인데 last_error 가 webhook_paused · webhook_draft)은 보내다 끊겨 결과를 모른다 —
--     「보내지 않음」처럼 전체에도 실패에도 세지 않는다. 실제로 실패한 뒤 닫힌 줄은 원래 오류(http_500 …)가 남아 실패로 센다.
--   · 마지막 실패 = 실제 사건 가운데 마지막 시도가 실패로 끝난 줄(다시 시도 대기 포함) 중 가장 늦게 시도한 것.
--     멈춰서 닫힌 줄(webhook_paused · webhook_draft)은 응답이 아니라서 뺀다. 응답 본문은 어디에도 없다.
create or replace function public.notification_webhook_recent_stats(p_organization_id uuid)
returns table (
  channel_id uuid,
  total_7d bigint,
  failed_7d bigint,
  last_failure_code integer,
  last_failure_error text,
  last_failure_at timestamptz
)
language sql
stable
set search_path = ''
as $$
  select w.channel_id, s.total_7d, s.failed_7d, f.last_response_code, f.last_error, f.last_attempt_at
    from public.notification_webhooks w
    join public.organizations o on o.id = w.organization_id
    cross join lateral (
      select count(*) as total_7d, count(*) filter (where d.status = 'failed') as failed_7d
        from public.notification_webhook_deliveries d
       where d.organization_id = w.organization_id
         and d.channel_id = w.channel_id
         and d.created_at >= ((now() at time zone o.timezone)::date - 6)::timestamp at time zone o.timezone
         and d.event_key <> 'webhook.test'
         and d.status <> 'not_sent'
         and not (d.status = 'failed' and coalesce(d.last_error, '') in ('webhook_paused', 'webhook_draft'))
    ) s
    left join lateral (
      select d.last_response_code, d.last_error, d.last_attempt_at
        from public.notification_webhook_deliveries d
       where d.channel_id = w.channel_id
         and d.organization_id = w.organization_id
         and d.status in ('failed', 'retry_wait')
         and d.event_key <> 'webhook.test'
         and d.last_attempt_at is not null
         and coalesce(d.last_error, '') not in ('webhook_paused', 'webhook_draft')
       order by d.last_attempt_at desc
       limit 1
    ) f on true
   where w.organization_id = p_organization_id;
$$;

-- 실행 권한 — service_role 만.
do $$
declare
  v_signature text;
begin
  foreach v_signature in array array[
    'public.notification_webhook_max_per_org()',
    'public.notification_webhook_daily_limit()',
    'public.notification_webhook_retry_delay(integer)',
    'public.notification_channels_webhook_limit()',
    'public.notification_channels_webhook_cleanup()',
    'public.notification_webhooks_guard()',
    'public.notification_webhook_take_daily_slot(uuid)',
    'public.notification_webhook_create(uuid, text, text, text, text, text, boolean)',
    'public.notification_webhook_close_open(uuid, text)',
    'public.notification_webhook_set_status(uuid, uuid, text, text)',
    'public.notification_webhook_enqueue(uuid, uuid, text, text, jsonb, boolean)',
    'public.notification_webhook_claim(integer, integer, integer, uuid)',
    'public.notification_webhook_finish(uuid, uuid, integer, text, integer)',
    'public.notification_webhook_recheck(uuid, uuid)',
    'public.notification_webhook_defer(uuid, uuid, integer)',
    'public.notification_webhook_recent_stats(uuid)',
    'public.notification_webhook_resend(uuid, uuid)',
    'public.notification_webhook_cleanup()',
    'public.notification_webhook_tick()',
    'public.notification_webhook_release_daily_slot(uuid)',
    'public.notification_webhook_drop_stale_drafts(uuid)',
    'public.notification_webhook_pending_pause_notices(integer)',
    'public.notification_webhook_mark_pause_notified(uuid, uuid, timestamp with time zone)',
    'public.notification_slack_handoff_refill(integer)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', v_signature);
    execute format('grant execute on function %s to service_role', v_signature);
  end loop;
end;
$$;

-- ── 크론 — 지운 뒤 다시 건다 ─────────────────────────────────────────────────
do $$
begin
  if exists (select 1 from cron.job where jobname = 'notification-webhook-dispatch') then
    perform cron.unschedule('notification-webhook-dispatch');
  end if;
  perform cron.schedule('notification-webhook-dispatch', '* * * * *', 'select public.notification_webhook_tick()');

  if exists (select 1 from cron.job where jobname = 'notification-webhook-cleanup') then
    perform cron.unschedule('notification-webhook-cleanup');
  end if;
  perform cron.schedule('notification-webhook-cleanup', '50 18 * * *', 'select public.notification_webhook_cleanup()');
end;
$$;

commit;
