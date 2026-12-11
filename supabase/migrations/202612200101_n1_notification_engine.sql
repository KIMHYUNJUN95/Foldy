-- 알림 일괄 단계 N1 — 엔진 · 기반 (2026-12-10). 근거: docs/planning/24-notification-batch-plan.md §4 · §8 · §9,
-- docs/planning/24a-notification-catalog.md §1 · §2 · §5.
--
-- 새 표 9개(모두 organization_id + RLS):
--   notification_org_settings   회사 설정(사건별 켬 · 잠금 · 채널 · 넘기는 분 · 기준 시각, '*' 줄 = 회사 전체: 근무 외 급한 알림 · 근무 시간 창)
--                               읽기 = 회사 멤버, 쓰기 = 서버 액션(automation.manage 확인) · 서비스 롤만
--   notification_preferences    개인 설정(사건별 켬/끔/요약 · 푸시, '*' 줄 = 조용한 시간 · 근무 밖 푸시) — 본인 줄 읽기만, 쓰기 = 서버 액션 · 서비스 롤
--   notification_follows        따라가기(사람 · 건물 · 예약 · 수리) — 본인 줄 읽기만, 쓰기 = 서버 액션(볼 권한 확인) · 서비스 롤
--   notification_scopes         건물별 줄이기(N6 · 24a §1) — 줄이기만, 권한을 넓히지 않는다. 읽기 = 본인 줄 · automation.manage,
--                               쓰기 = 서버 액션(automation.manage 확인) · 서비스 롤. 건물 · 사람이 같은 회사인지 트리거가 확인
--   notification_deliveries     보내기 대기열(푸시 · Expo · Slack) — 서비스 롤만. FOR UPDATE SKIP LOCKED 로 집어 간다
--   notification_acks           ★ 급한 알림 확인 → 다음 사람 — 열린 사건은 (회사, incident_key) 하나(확인 뒤 같은 키로 새 사건) +
--                               조건부 UPDATE 로 두 번 넘기기 막음. 서비스 롤만
--   push_subscriptions          웹 푸시 구독(N2 가 씀) — 본인 줄만, endpoint 고유
--   device_push_tokens          Expo 푸시 토큰(RN R3 가 씀, 표만) — 본인 줄만, token 고유
--   notification_usage_daily    회사별 보낸 수(N11 — 세기만) — 서비스 롤만
--
-- 함수 15개(모두 search_path ''):
--   notification_event_key_ok(value)          사건 키 모양 확인(immutable, 제약식용) — authenticated · service_role 실행(표 제약이 쓰므로)
--   notification_touch_updated()              updated_at 트리거 — 직접 실행 권한 없음
--   notification_scopes_same_org()            줄이기 줄의 건물 · 사람이 같은 회사인지(트리거, security definer) — 직접 실행 권한 없음
--   아래 12개는 security definer · service_role 만 실행:
--   notification_member_candidates(org)       받는 사람 후보 — 활성 멤버 · 정지 아님 · 활성 플랫폼 운영자 아님(checkin.member_can_receive 와 같은 규칙) + 단계
--   notification_claim_deliveries(limit)      대기열 집기(SKIP LOCKED, 10분 넘게 'sending' 인 줄 다시 집기)
--   notification_finish_delivery(...)         결과 기록(성공 → 사용량 +1, 실패 → 2^n 분 뒤 다시 · 5번 또는 영구 실패면 failed)
--   notification_record_usage(org, ch, n)     사용량 세기(앱 안 알림)
--   notification_advance_escalation(org, id, from, to, next, due_now)  넘기기 — 보낸 뒤, current_step 이 기대값이고 확인 전일 때만(한 번만)
--   notification_due_escalations(limit)       넘길 때가 된 사건을 집기(retry_at 지난 것만 · SKIP LOCKED · 2분 점유 — 동시 틱은 한쪽만)
--   notification_escalation_failed(org, id, from)  넘기기 보내기 실패 한 번 기록(횟수 +1 · 다음 시도 뒤로) — 5번이면 dispatch 가 건너뛰고 넘김
--   notification_ack(org, key, user)          확인(그 회사 열린 사건, 처음 한 명만 기록 · user null = 시스템 닫기)
--   notification_retention_cleanup()          N10 — 90일 지난 알림 · 확인 기록 지우기(대기열은 알림과 함께 지워짐)
--   notification_dispatch_cron_token_ok(t)    크론 토큰 대조(라우트가 부른다)
--   notification_dispatch_tick()              1분마다 — 할 일이 있을 때만 /api/notifications/dispatch
--   attendance_reminders_tick()               30분마다 — 열린 근무가 있을 때만 /api/attendance/reminders(문서 24a §5: 등록 안 되어 있던 크론)
--   (cron 등록 do 블록 · Vault 토큰 만들기 do 블록은 함수가 아님)
--
-- 크론: notification-dispatch(매분) · notification-retention(매일 18:40 UTC) · attendance-reminders(30분마다).
-- 앱 주소는 Vault `app_cron_base_url`(202612020002) — 없으면 틱이 'not_configured' 를 돌려주고 부르지 않는다.
-- 되돌리기(새 마이그레이션으로): docs/engineering/07-environment-setup.md 「N1 알림 엔진 운영 반영」 의 되돌리기 SQL.

begin;
set local lock_timeout = '5s';

create extension if not exists pg_net with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- ── 공통: 사건 키 모양(카탈로그 키 또는 '*') ────────────────────────────────────
create or replace function public.notification_event_key_ok(value text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select value is not null
    and char_length(value) <= 80
    and value ~ '^(\*|[a-z][a-z_]*(\.[a-z][a-z_]*)*)$'
$$;

revoke all on function public.notification_event_key_ok(text) from public, anon;
grant execute on function public.notification_event_key_ok(text) to authenticated, service_role;

create or replace function public.notification_touch_updated()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' then
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;

revoke all on function public.notification_touch_updated() from public, anon, authenticated;

-- ── 1) 회사 설정 ────────────────────────────────────────────────────────────────
create table if not exists public.notification_org_settings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  event_key text not null,
  enabled boolean,
  locked boolean,
  channels text[],
  escalation_minutes integer,
  reference_time time,
  off_hours_urgent text,
  work_day_start time,
  work_day_end time,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint notification_org_settings_key_check check (public.notification_event_key_ok(event_key)),
  constraint notification_org_settings_channels_check check (
    channels is null or channels <@ array['in_app', 'push', 'slack']::text[]
  ),
  constraint notification_org_settings_escalation_check check (
    escalation_minutes is null or escalation_minutes between 1 and 1440
  ),
  constraint notification_org_settings_off_hours_check check (
    off_hours_urgent is null or (event_key = '*' and off_hours_urgent in ('digest', 'push'))
  ),
  constraint notification_org_settings_work_window_check check (
    (work_day_start is null and work_day_end is null)
    or (event_key = '*' and work_day_start is not null and work_day_end is not null and work_day_start <> work_day_end)
  ),
  constraint notification_org_settings_unique unique (organization_id, event_key)
);

comment on table public.notification_org_settings is
  'N1: per-company notification settings. event_key = catalog key (src/lib/notifications/catalog.ts) or ''*'' (company-wide: off-hours urgent, work window). Null = catalog default. Read: members. Write: automation.manage.';

drop trigger if exists notification_org_settings_touch on public.notification_org_settings;
create trigger notification_org_settings_touch
  before insert or update on public.notification_org_settings
  for each row execute function public.notification_touch_updated();

-- ── 2) 개인 설정 ────────────────────────────────────────────────────────────────
create table if not exists public.notification_preferences (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  event_key text not null,
  mode text,
  push boolean,
  quiet_start time,
  quiet_end time,
  push_outside_duty boolean,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint notification_preferences_key_check check (public.notification_event_key_ok(event_key)),
  constraint notification_preferences_mode_check check (mode is null or mode in ('on', 'off', 'digest')),
  constraint notification_preferences_quiet_check check (
    (quiet_start is null and quiet_end is null)
    or (event_key = '*' and quiet_start is not null and quiet_end is not null and quiet_start <> quiet_end)
  ),
  constraint notification_preferences_outside_duty_check check (push_outside_duty is null or event_key = '*'),
  constraint notification_preferences_unique unique (organization_id, user_id, event_key)
);

comment on table public.notification_preferences is
  'N1: personal notification settings (own rows only). event_key ''*'' holds quiet hours (N4: personal only) and push_outside_duty (P2).';

create index if not exists notification_preferences_user_idx on public.notification_preferences (user_id);

drop trigger if exists notification_preferences_touch on public.notification_preferences;
create trigger notification_preferences_touch
  before insert or update on public.notification_preferences
  for each row execute function public.notification_touch_updated();

-- ── 3) 따라가기 ────────────────────────────────────────────────────────────────
create table if not exists public.notification_follows (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  target_type text not null,
  target_id text not null,
  event_key text,
  created_at timestamptz not null default now(),
  constraint notification_follows_target_type_check check (target_type in ('person', 'building', 'reservation', 'maintenance')),
  constraint notification_follows_target_id_check check (char_length(target_id) between 1 and 120),
  constraint notification_follows_key_check check (event_key is null or (event_key <> '*' and public.notification_event_key_ok(event_key)))
);

create unique index if not exists notification_follows_unique
  on public.notification_follows (organization_id, user_id, target_type, target_id, coalesce(event_key, ''));
-- 사건이 났을 때 「이 대상을 따라가는 사람」 찾기.
create index if not exists notification_follows_target_idx
  on public.notification_follows (organization_id, target_type, target_id);
create index if not exists notification_follows_user_idx on public.notification_follows (user_id);

comment on table public.notification_follows is
  'N1: follow a person / building / reservation / maintenance item for priority-3 events. Own rows only; the server action checks the follower may see the target.';

-- ── 4) 건물별 줄이기 ────────────────────────────────────────────────────────────
create table if not exists public.notification_scopes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  event_key text not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  building_id uuid not null references public.buildings(id) on delete cascade,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint notification_scopes_key_check check (public.notification_event_key_ok(event_key)),
  constraint notification_scopes_unique unique (organization_id, event_key, user_id, building_id)
);

create index if not exists notification_scopes_user_idx on public.notification_scopes (user_id);
create index if not exists notification_scopes_building_idx on public.notification_scopes (building_id);

comment on table public.notification_scopes is
  'N1 (24a §1, N6): narrow who receives a building-scoped event to chosen buildings. Narrowing only — always intersected with the capability rule. No rows = all buildings. Write: automation.manage.';

-- 건물 · 사람이 그 회사 것인지 — 서비스 롤 쓰기까지 포함해 모든 쓰기에서 막는다(L1). 다른 회사 건물로 줄이기 줄을 만들 수 없다.
create or replace function public.notification_scopes_same_org()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.buildings b where b.id = new.building_id and b.organization_id = new.organization_id) then
    raise exception 'notification_scopes: building not in organization' using errcode = '23514';
  end if;
  if not exists (select 1 from public.memberships m where m.user_id = new.user_id and m.organization_id = new.organization_id) then
    raise exception 'notification_scopes: user not in organization' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.notification_scopes_same_org() from public, anon, authenticated;

drop trigger if exists notification_scopes_same_org on public.notification_scopes;
create trigger notification_scopes_same_org
  before insert or update of organization_id, user_id, building_id on public.notification_scopes
  for each row execute function public.notification_scopes_same_org();

-- ── 5) 보내기 대기열 ────────────────────────────────────────────────────────────
create table if not exists public.notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  notification_id uuid not null references public.notifications(id) on delete cascade,
  recipient_user_id uuid not null references public.profiles(id) on delete cascade,
  channel text not null,
  status text not null default 'queued',
  attempts integer not null default 0,
  last_error text,
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  constraint notification_deliveries_channel_check check (channel in ('push', 'expo', 'slack')),
  constraint notification_deliveries_status_check check (status in ('queued', 'sending', 'sent', 'failed')),
  constraint notification_deliveries_error_check check (last_error is null or char_length(last_error) <= 500),
  constraint notification_deliveries_unique unique (notification_id, channel)
);

create index if not exists notification_deliveries_due_idx
  on public.notification_deliveries (next_attempt_at) where status = 'queued';
create index if not exists notification_deliveries_sending_idx
  on public.notification_deliveries (locked_at) where status = 'sending';
create index if not exists notification_deliveries_org_idx
  on public.notification_deliveries (organization_id, created_at desc);
create index if not exists notification_deliveries_recipient_idx
  on public.notification_deliveries (recipient_user_id);

comment on table public.notification_deliveries is
  'N1: outbound queue (web push / Expo / Slack). Service role only. Claimed with FOR UPDATE SKIP LOCKED by notification_claim_deliveries; deleted with its notification (N10).';

-- ── 6) 급한 알림 확인 · 넘기기 ──────────────────────────────────────────────────
create table if not exists public.notification_acks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  incident_key text not null,
  event_key text not null,
  current_step smallint not null default 1,
  next_step smallint,
  step_started_at timestamptz not null default now(),
  escalation_minutes integer,
  -- 넘기기 보내기가 같은 단계에서 실패한 횟수 · 다음 시도 시각(N1 3차) — 5번이면 실패한 사람은 건너뛰고 넘긴다(dispatch.ts).
  step_attempts smallint not null default 0,
  retry_at timestamptz,
  context jsonb not null default '{}'::jsonb,
  acked_by uuid references public.profiles(id) on delete set null,
  acked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint notification_acks_incident_check check (char_length(incident_key) between 1 and 200),
  constraint notification_acks_key_check check (event_key <> '*' and public.notification_event_key_ok(event_key)),
  constraint notification_acks_step_check check (current_step between 1 and 3 and (next_step is null or next_step between 2 and 3)),
  constraint notification_acks_escalation_check check (escalation_minutes is null or escalation_minutes between 1 and 1440),
  constraint notification_acks_attempts_check check (step_attempts between 0 and 100),
  constraint notification_acks_ack_check check ((acked_by is null) = (acked_at is null) or acked_by is null)
);

-- 열린 사건(확인 · 닫기 전)은 회사 안에서 키 하나에 한 줄 — 회사끼리 키가 겹쳐도 서로 막지 않는다(M5).
-- 확인(또는 시스템 닫기 = acked_at 채움) 뒤에는 같은 키로 새 사건이 열린다. 아직 넘기는 중(next_step 있음)인 사건에 같은 키가
-- 또 들어오면 중복으로 보고 다시 울리지 않는다. 넘기기가 끝난(next_step 없음 — ③ 까지 갔거나 ① 에서 끝난 근무 외 등) 미확인 사건에
-- 같은 키가 오면 앱(enqueue.ts)이 그 사건을 시스템 닫기 하고 새 사건으로 다시 울린다(단계와 상관없이, 2026-12-11).
create unique index if not exists notification_acks_open_incident_unique
  on public.notification_acks (organization_id, incident_key) where acked_at is null;

-- 넘길 때가 된 사건 찾기(확인 전 · 다음 단계 있음).
create index if not exists notification_acks_due_idx
  on public.notification_acks (step_started_at) where acked_at is null and next_step is not null;
create index if not exists notification_acks_org_idx on public.notification_acks (organization_id, created_at desc);

comment on table public.notification_acks is
  'N1 (24a §2): urgent incident state. One open (unacknowledged) row per (organization_id, incident_key); after ack/close the key can open a new incident. notification_advance_escalation moves current_step only from the expected step and only while unacknowledged, after the step has been sent. Service role only.';

-- ── 7) 웹 푸시 구독 · 8) Expo 토큰 ──────────────────────────────────────────────
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint push_subscriptions_endpoint_unique unique (endpoint),
  constraint push_subscriptions_endpoint_check check (endpoint ~ '^https://' and char_length(endpoint) <= 2000),
  constraint push_subscriptions_keys_check check (char_length(p256dh) between 1 and 200 and char_length(auth) between 1 and 100),
  constraint push_subscriptions_user_agent_check check (user_agent is null or char_length(user_agent) <= 400)
);

create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);
create index if not exists push_subscriptions_org_idx on public.push_subscriptions (organization_id);

drop trigger if exists push_subscriptions_touch on public.push_subscriptions;
create trigger push_subscriptions_touch
  before insert or update on public.push_subscriptions
  for each row execute function public.notification_touch_updated();

comment on table public.push_subscriptions is
  'N1 (used from N2): Web Push subscriptions. Own rows only. organization_id = company selected when the browser subscribed; delivery looks up by user_id.';

create table if not exists public.device_push_tokens (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  token text not null,
  platform text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint device_push_tokens_token_unique unique (token),
  constraint device_push_tokens_token_check check (char_length(token) between 1 and 300),
  constraint device_push_tokens_platform_check check (platform in ('ios', 'android'))
);

create index if not exists device_push_tokens_user_idx on public.device_push_tokens (user_id);
create index if not exists device_push_tokens_org_idx on public.device_push_tokens (organization_id);

drop trigger if exists device_push_tokens_touch on public.device_push_tokens;
create trigger device_push_tokens_touch
  before insert or update on public.device_push_tokens
  for each row execute function public.notification_touch_updated();

comment on table public.device_push_tokens is
  'N1 (table only; RN R3 uses it): Expo push tokens. Own rows only.';

-- ── 9) 회사별 보낸 수 ────────────────────────────────────────────────────────────
create table if not exists public.notification_usage_daily (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  day date not null,
  channel text not null,
  sent_count bigint not null default 0,
  primary key (organization_id, day, channel),
  constraint notification_usage_daily_channel_check check (channel in ('in_app', 'push', 'expo', 'slack')),
  constraint notification_usage_daily_count_check check (sent_count >= 0)
);

comment on table public.notification_usage_daily is
  'N1 (N11): per-company sent counts per UTC day and channel. Count only, no limit yet. Service role only.';

-- ── 권한 · RLS ────────────────────────────────────────────────────────────────
alter table public.notification_org_settings enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.notification_follows enable row level security;
alter table public.notification_scopes enable row level security;
alter table public.notification_deliveries enable row level security;
alter table public.notification_acks enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.device_push_tokens enable row level security;
alter table public.notification_usage_daily enable row level security;

revoke all on public.notification_org_settings, public.notification_preferences, public.notification_follows,
  public.notification_scopes, public.notification_deliveries, public.notification_acks, public.push_subscriptions,
  public.device_push_tokens, public.notification_usage_daily from anon;
revoke all on public.notification_org_settings, public.notification_preferences, public.notification_follows,
  public.notification_scopes, public.notification_deliveries, public.notification_acks, public.push_subscriptions,
  public.device_push_tokens, public.notification_usage_daily from authenticated;

-- 회사 설정 · 개인 설정 · 따라가기 · 건물별 줄이기: authenticated 는 읽기만. 쓰기는 서버 액션이 권한 · 볼 권한을 확인한 뒤
-- 서비스 롤로 한다(src/actions/notification-settings.ts) — 직접 쓰기로 그 확인을 건너뛰지 못하게(M4).
grant select on public.notification_org_settings to authenticated;
grant select on public.notification_preferences to authenticated;
grant select on public.notification_follows to authenticated;
grant select on public.notification_scopes to authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant select, insert, update, delete on public.device_push_tokens to authenticated;
-- notification_deliveries · notification_acks · notification_usage_daily: authenticated 권한 없음(서비스 롤만).

grant all on public.notification_org_settings, public.notification_preferences, public.notification_follows,
  public.notification_scopes, public.notification_deliveries, public.notification_acks, public.push_subscriptions,
  public.device_push_tokens, public.notification_usage_daily to service_role;

-- 회사 설정: 읽기 = 회사 멤버(쓰기는 서버 액션 · 서비스 롤 — automation.manage 확인).
drop policy if exists "notification_org_settings: members read" on public.notification_org_settings;
create policy "notification_org_settings: members read" on public.notification_org_settings
  for select to authenticated
  using ((select auth.uid()) is not null and public.has_active_membership(organization_id));

-- 개인 설정 · 따라가기: 본인 줄 읽기만(그 회사 활성 멤버일 때). 구독 · 토큰: 본인 줄 읽기 · 쓰기.
drop policy if exists "notification_preferences: own rows" on public.notification_preferences;
create policy "notification_preferences: own rows" on public.notification_preferences
  for select to authenticated
  using (user_id = (select auth.uid()) and public.has_active_membership(organization_id));

drop policy if exists "notification_follows: own rows" on public.notification_follows;
create policy "notification_follows: own rows" on public.notification_follows
  for select to authenticated
  using (user_id = (select auth.uid()) and public.has_active_membership(organization_id));

drop policy if exists "push_subscriptions: own rows" on public.push_subscriptions;
create policy "push_subscriptions: own rows" on public.push_subscriptions
  for all to authenticated
  using (user_id = (select auth.uid()) and public.has_active_membership(organization_id))
  with check (user_id = (select auth.uid()) and public.has_active_membership(organization_id));

drop policy if exists "device_push_tokens: own rows" on public.device_push_tokens;
create policy "device_push_tokens: own rows" on public.device_push_tokens
  for all to authenticated
  using (user_id = (select auth.uid()) and public.has_active_membership(organization_id))
  with check (user_id = (select auth.uid()) and public.has_active_membership(organization_id));

-- 건물별 줄이기: 본인 줄 읽기 + automation.manage 가 읽는다(쓰기는 서버 액션 · 서비스 롤).
drop policy if exists "notification_scopes: own rows read" on public.notification_scopes;
create policy "notification_scopes: own rows read" on public.notification_scopes
  for select to authenticated
  using (user_id = (select auth.uid()) and public.has_active_membership(organization_id));

drop policy if exists "notification_scopes: automation managers" on public.notification_scopes;
create policy "notification_scopes: automation managers" on public.notification_scopes
  for select to authenticated
  using ((select auth.uid()) is not null and public.has_capability(organization_id, (select auth.uid()), 'automation.manage'));

-- 선택 회사 한정(202612080202 와 같은 제한 정책) — 회사 사용자가 볼 수 있는 표 6개.
drop policy if exists "org selected: notification_org_settings" on public.notification_org_settings;
create policy "org selected: notification_org_settings" on public.notification_org_settings
  as restrictive
  for all
  to authenticated
  using (organization_id = any ((select public.selected_organization_ids())::uuid[]))
  with check (organization_id = any ((select public.selected_organization_ids())::uuid[]));

drop policy if exists "org selected: notification_preferences" on public.notification_preferences;
create policy "org selected: notification_preferences" on public.notification_preferences
  as restrictive
  for all
  to authenticated
  using (organization_id = any ((select public.selected_organization_ids())::uuid[]))
  with check (organization_id = any ((select public.selected_organization_ids())::uuid[]));

drop policy if exists "org selected: notification_follows" on public.notification_follows;
create policy "org selected: notification_follows" on public.notification_follows
  as restrictive
  for all
  to authenticated
  using (organization_id = any ((select public.selected_organization_ids())::uuid[]))
  with check (organization_id = any ((select public.selected_organization_ids())::uuid[]));

drop policy if exists "org selected: notification_scopes" on public.notification_scopes;
create policy "org selected: notification_scopes" on public.notification_scopes
  as restrictive
  for all
  to authenticated
  using (organization_id = any ((select public.selected_organization_ids())::uuid[]))
  with check (organization_id = any ((select public.selected_organization_ids())::uuid[]));

drop policy if exists "org selected: push_subscriptions" on public.push_subscriptions;
create policy "org selected: push_subscriptions" on public.push_subscriptions
  as restrictive
  for all
  to authenticated
  using (organization_id = any ((select public.selected_organization_ids())::uuid[]))
  with check (organization_id = any ((select public.selected_organization_ids())::uuid[]));

drop policy if exists "org selected: device_push_tokens" on public.device_push_tokens;
create policy "org selected: device_push_tokens" on public.device_push_tokens
  as restrictive
  for all
  to authenticated
  using (organization_id = any ((select public.selected_organization_ids())::uuid[]))
  with check (organization_id = any ((select public.selected_organization_ids())::uuid[]));

-- ── 함수: 받는 사람 후보(하나의 규칙, 24a §1 · §5) ───────────────────────────────
create or replace function public.notification_member_candidates(p_organization_id uuid)
returns table (user_id uuid, tier public.org_tier)
language sql
stable
security definer
set search_path = ''
as $$
  select m.user_id, m.tier
    from public.memberships m
   where m.organization_id = p_organization_id
     and m.status = 'active'
     and m.tier is not null
     and not exists (select 1 from auth.users u where u.id = m.user_id and u.banned_until > now())
     and not exists (select 1 from public.platform_admins pa where pa.user_id = m.user_id and pa.is_active = true);
$$;

comment on function public.notification_member_candidates(uuid) is
  'N1: the single notification recipient base — active member, not Auth-banned, not an active platform operator (same rule as checkin.member_can_receive) with tier. Capability is applied by the engine from the tier map. service_role only.';

revoke all on function public.notification_member_candidates(uuid) from public, anon, authenticated;
grant execute on function public.notification_member_candidates(uuid) to service_role;

-- ── 함수: 대기열 집기 · 결과 기록 · 사용량 ──────────────────────────────────────
create or replace function public.notification_claim_deliveries(p_limit integer default 100)
returns setof public.notification_deliveries
language sql
volatile
security definer
set search_path = ''
as $$
  with picked as (
    select d.id
      from public.notification_deliveries d
     where (d.status = 'queued' and d.next_attempt_at <= now())
        or (d.status = 'sending' and d.locked_at < now() - interval '10 minutes')
     order by d.next_attempt_at
     limit greatest(1, least(coalesce(p_limit, 100), 500))
     for update skip locked
  )
  update public.notification_deliveries d
     set status = 'sending',
         locked_at = now(),
         attempts = d.attempts + 1
    from picked
   where d.id = picked.id
  returning d.*;
$$;

revoke all on function public.notification_claim_deliveries(integer) from public, anon, authenticated;
grant execute on function public.notification_claim_deliveries(integer) to service_role;

create or replace function public.notification_record_usage(p_organization_id uuid, p_channel text, p_count integer default 1)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  insert into public.notification_usage_daily (organization_id, day, channel, sent_count)
  select p_organization_id, (now() at time zone 'utc')::date, p_channel, greatest(p_count, 0)
   where p_count > 0
  on conflict (organization_id, day, channel)
  do update set sent_count = public.notification_usage_daily.sent_count + excluded.sent_count;
$$;

revoke all on function public.notification_record_usage(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.notification_record_usage(uuid, text, integer) to service_role;

create or replace function public.notification_finish_delivery(
  p_id uuid,
  p_ok boolean,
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
  v_row public.notification_deliveries;
begin
  select * into v_row from public.notification_deliveries where id = p_id and status = 'sending' for update;
  if not found then
    return 'missing';
  end if;

  if p_ok then
    update public.notification_deliveries
       set status = 'sent', sent_at = now(), locked_at = null, last_error = null
     where id = p_id;
    perform public.notification_record_usage(v_row.organization_id, v_row.channel, 1);
    return 'sent';
  end if;

  if p_permanent or v_row.attempts >= 5 then
    update public.notification_deliveries
       set status = 'failed', locked_at = null, last_error = left(coalesce(p_error, 'failed'), 500)
     where id = p_id;
    return 'failed';
  end if;

  update public.notification_deliveries
     set status = 'queued',
         locked_at = null,
         last_error = left(coalesce(p_error, 'retry'), 500),
         next_attempt_at = now() + make_interval(mins => (2 ^ v_row.attempts)::integer)
   where id = p_id;
  return 'retry';
end;
$$;

revoke all on function public.notification_finish_delivery(uuid, boolean, text, boolean) from public, anon, authenticated;
grant execute on function public.notification_finish_delivery(uuid, boolean, text, boolean) to service_role;

-- ── 함수: 급한 알림 넘기기 · 확인 ──────────────────────────────────────────────
-- 조건부 UPDATE 하나 — 크론 두 개가 동시에 돌아도 한 번만 true.
-- 크론이 그 단계를 다 보낸 뒤에 부른다(보내기 실패면 부르지 않음 → 다음 틱이 다시, dispatch.ts H1).
create or replace function public.notification_advance_escalation(
  p_organization_id uuid,
  p_id uuid,
  p_from smallint,
  p_to smallint,
  p_next smallint default null,
  -- 이번 단계에서 실제로 받은 사람이 0명이면 true — 다음 단계를 기다리지 않고 다음 틱에 바로 집게(24 「닿을 사람 0명이면 바로 ③」)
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
         step_started_at = case when p_due_now then now() - make_interval(mins => coalesce(escalation_minutes, 0)) else now() end,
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

-- 넘길 때가 된 사건을 집는다. 집는 순간 잠그고(FOR UPDATE SKIP LOCKED) retry_at 을 2분 뒤로 짧게 점유한다 — 크론 두 개가 겹쳐도
-- 같은 사건은 한쪽만 받는다(실패 횟수 두 번 세기 · 두 번 보내기 방지). 이어서 앱이 성공이면 advance(점유 풀림 · 초기화),
-- 실패면 notification_escalation_failed(다음 시도 시각을 다시 정함)를 부른다. 앱이 도중에 죽으면 2분 뒤 다시 집힌다.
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
       and a.step_started_at + make_interval(mins => a.escalation_minutes) <= now()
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

-- 넘기기 보내기 실패 한 번 — 실패 횟수 +1, 다음 시도는 그 횟수(분)만큼 뒤로(1 · 2 · 3 · 4분, 최대 10분).
-- 그 단계 · 확인 전일 때만. 새 횟수를 돌려준다(못 찾으면 0). dispatch.ts 가 5 이상이면 실패한 사람을 건너뛰고 넘긴다.
create or replace function public.notification_escalation_failed(p_organization_id uuid, p_id uuid, p_from smallint)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_attempts integer;
begin
  update public.notification_acks a
     set step_attempts = a.step_attempts + 1,
         retry_at = now() + make_interval(mins => least(a.step_attempts + 1, 10))
   where a.organization_id = p_organization_id
     and a.id = p_id
     and a.current_step = p_from
     and a.acked_at is null
     and a.step_attempts < 100
  returning a.step_attempts into v_attempts;
  return coalesce(v_attempts, 0);
end;
$$;

revoke all on function public.notification_escalation_failed(uuid, uuid, smallint) from public, anon, authenticated;
grant execute on function public.notification_escalation_failed(uuid, uuid, smallint) to service_role;

-- 처음 확인한 사람만 남는다(두 번째부터는 false). 그 회사의 열린 사건만. p_user_id null = 시스템 닫기(원인이 해결됨).
create or replace function public.notification_ack(p_organization_id uuid, p_incident_key text, p_user_id uuid)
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
     set acked_by = p_user_id,
         acked_at = now(),
         next_step = null
   where organization_id = p_organization_id
     and incident_key = p_incident_key
     and acked_at is null;
  get diagnostics v_count = row_count;
  return v_count = 1;
end;
$$;

revoke all on function public.notification_ack(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.notification_ack(uuid, text, uuid) to service_role;

-- ── 함수: 90일 보관(N10) ────────────────────────────────────────────────────────
-- 알림 줄을 지우면 보내기 대기열 줄도 함께 지워진다(on delete cascade). 한 번에 최대 20만 줄씩 나눠 지운다.
create or replace function public.notification_retention_cleanup()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_cutoff timestamptz := now() - interval '90 days';
  v_notifications integer := 0;
  v_acks integer := 0;
  v_batch integer;
  v_round integer := 0;
begin
  loop
    delete from public.notifications n
     where n.id in (select id from public.notifications where created_at < v_cutoff limit 5000);
    get diagnostics v_batch = row_count;
    v_notifications := v_notifications + v_batch;
    v_round := v_round + 1;
    exit when v_batch < 5000 or v_round >= 40;
  end loop;

  delete from public.notification_acks where created_at < v_cutoff;
  get diagnostics v_acks = row_count;

  return jsonb_build_object('notifications', v_notifications, 'acks', v_acks);
end;
$$;

revoke all on function public.notification_retention_cleanup() from public, anon, authenticated;
grant execute on function public.notification_retention_cleanup() to service_role;

-- ── 크론 토큰 · 틱 ──────────────────────────────────────────────────────────────
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'notification_dispatch_cron_token') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'notification_dispatch_cron_token',
      'Bearer token pg_cron sends to /api/notifications/dispatch and /api/attendance/reminders. Rotate with vault.update_secret; never print.'
    );
  end if;
end;
$$;

create or replace function public.notification_dispatch_cron_token_ok(p_token text)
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
       where s.name = 'notification_dispatch_cron_token'
       limit 1
    ),
    false
  );
$$;

revoke all on function public.notification_dispatch_cron_token_ok(text) from public, anon, authenticated;
grant execute on function public.notification_dispatch_cron_token_ok(text) to service_role;

-- 'idle' 할 일 없음 · 'not_configured' 주소/토큰 없음 · 'fired' 불렀음.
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
       and step_started_at + make_interval(mins => escalation_minutes) <= now()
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

-- 열린 근무가 있을 때만 근태 리마인더 라우트를 부른다(회사별 기준 시각 · 시간대 판단은 라우트가 한다).
create or replace function public.attendance_reminders_tick()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base text;
  v_token text;
begin
  if not exists (select 1 from public.attendance_sessions where status = 'open') then
    return 'idle';
  end if;

  v_base := public.app_cron_base_url();
  select decrypted_secret into v_token
    from vault.decrypted_secrets where name = 'notification_dispatch_cron_token' limit 1;
  if v_base is null or v_token is null then
    return 'not_configured';
  end if;

  perform net.http_post(
    url := v_base || '/api/attendance/reminders',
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

revoke all on function public.attendance_reminders_tick() from public, anon, authenticated;
grant execute on function public.attendance_reminders_tick() to service_role;

-- ── 크론 작업 — 지운 뒤 다시 건다 ─────────────────────────────────────────────
do $$
begin
  if exists (select 1 from cron.job where jobname = 'notification-dispatch') then
    perform cron.unschedule('notification-dispatch');
  end if;
  perform cron.schedule('notification-dispatch', '* * * * *', 'select public.notification_dispatch_tick()');

  if exists (select 1 from cron.job where jobname = 'notification-retention') then
    perform cron.unschedule('notification-retention');
  end if;
  perform cron.schedule('notification-retention', '40 18 * * *', 'select public.notification_retention_cleanup()');

  if exists (select 1 from cron.job where jobname = 'attendance-reminders') then
    perform cron.unschedule('attendance-reminders');
  end if;
  perform cron.schedule('attendance-reminders', '*/30 * * * *', 'select public.attendance_reminders_tick()');
end;
$$;

commit;
