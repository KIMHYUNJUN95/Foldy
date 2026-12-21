-- 0-I ① 알림 채널 = 받는 사람 — 채널(회사가 연결한 받는 곳)마다 받을 사건을 고른다.
--
-- 문서: docs/product/56-integrations-settings.md §9 · §10, docs/engineering/04-data-model.md 「알림 채널」
--
-- 표 2개(이름에 특정 메신저를 넣지 않는다 — provider 칸으로 늘린다):
--   notification_channels               회사의 받는 곳 한 줄. provider('slack' 부터) + provider_ref(그 연결 안의 자리 이름)
--                                       + external_id(그 자리가 가리키는 바깥 채널 id — 트리거가 따라오게 하고, 회사 안에서 하나뿐).
--   notification_channel_subscriptions  채널 × 사건 한 줄. 건물 범위 · 언어 · 조건.
--
-- 읽기: 연결을 볼 수 있는 구성원(`integrations.read`) — RLS. 쓰기: service_role 만(서버 액션이 `integrations.manage` 를 확인).
-- 조건 JSON 은 아는 키만(`notification_channel_conditions_ok`) — 서버 검사(src/lib/notification-channels/model.ts)와 같은 규칙.
-- 다시 돌려도 같은 결과(if not exists · create or replace · drop policy if exists).
begin;
set local lock_timeout = '5s';

-- 조건 모양 — AND 만. 키: channels(예약 경로 묶음) · minNights/maxNights · minAmount/maxAmount(회사 통화). 빈 객체 = 항상.
create or replace function public.notification_channel_conditions_ok(value jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_key text;
  v_item jsonb;
  v_num numeric;
begin
  if value is null or jsonb_typeof(value) <> 'object' then
    return false;
  end if;
  for v_key in select jsonb_object_keys(value) loop
    v_item := value -> v_key;
    if v_key = 'channels' then
      if jsonb_typeof(v_item) <> 'array' or jsonb_array_length(v_item) not between 1 and 4 then
        return false;
      end if;
      if exists (
        select 1 from jsonb_array_elements(v_item) e
         where jsonb_typeof(e) <> 'string' or (e #>> '{}') not in ('airbnb', 'booking', 'direct', 'other')
      ) then
        return false;
      end if;
    elsif v_key in ('minNights', 'maxNights') then
      if jsonb_typeof(v_item) <> 'number' then
        return false;
      end if;
      v_num := (v_item #>> '{}')::numeric;
      if v_num <> trunc(v_num) or v_num < 1 or v_num > 365 then
        return false;
      end if;
    elsif v_key in ('minAmount', 'maxAmount') then
      if jsonb_typeof(v_item) <> 'number' then
        return false;
      end if;
      v_num := (v_item #>> '{}')::numeric;
      if v_num < 0 or v_num > 1000000000000 then
        return false;
      end if;
    else
      return false;
    end if;
  end loop;
  if value ? 'minNights' and value ? 'maxNights'
     and (value ->> 'minNights')::numeric > (value ->> 'maxNights')::numeric then
    return false;
  end if;
  if value ? 'minAmount' and value ? 'maxAmount'
     and (value ->> 'minAmount')::numeric > (value ->> 'maxAmount')::numeric then
    return false;
  end if;
  return true;
end;
$$;

revoke all on function public.notification_channel_conditions_ok(jsonb) from public, anon;
grant execute on function public.notification_channel_conditions_ok(jsonb) to authenticated, service_role;

create table if not exists public.notification_channels (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  provider text not null check (provider in ('slack')),
  -- 그 연결 안의 자리 이름(비밀 아님). slack = organization_slack_targets.target 과 같은 값.
  provider_ref text not null check (provider_ref ~ '^[a-z0-9_.]{1,80}$'),
  display_name text check (display_name is null or length(display_name) between 1 and 80),
  -- 제공자 쪽 채널 id(slack = 그 자리가 가리키는 Slack 채널 id). 서버가 채우지 않는다 — 아래 트리거가 자리 표에서 따라온다.
  external_id text check (external_id is null or external_id ~ '^[A-Za-z0-9_.:-]{1,64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint notification_channels_ref_key unique (organization_id, provider, provider_ref),
  constraint notification_channels_id_org_key unique (id, organization_id)
);

-- 먼저 만든 로컬 DB 에도 같은 칸이 생기게(다시 돌려도 같은 결과).
alter table public.notification_channels
  add column if not exists external_id text check (external_id is null or external_id ~ '^[A-Za-z0-9_.:-]{1,64}$');

-- 같은 회사 · 같은 제공자 · 같은 바깥 채널은 알림 채널 하나만(같은 Slack 채널을 두 번 올리면 같은 글이 두 번 간다).
-- 회사마다 제공자 연결은 하나(organization_integrations 의 provider · purpose 유니크)라 「연결」 = provider 다.
-- 자리 표(organization_slack_targets)에 걸지 않는 까닭: 자리는 알림 채널이 아니어도 쓰고(업무일지 · 자동화 받는 곳),
-- 같은 Slack 채널을 여러 자리가 가리키는 지금 설정은 그대로 두어야 한다.
create unique index if not exists notification_channels_external_key
  on public.notification_channels (organization_id, provider, external_id)
  where external_id is not null;

-- 자동으로 붙이는 이름 — 자리의 채널 이름 앞에 # (이름 칸 80자).
create or replace function public.notification_channel_auto_name(p_channel_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_channel_name is null or btrim(p_channel_name) = '' then null else left('#' || btrim(p_channel_name), 80) end;
$$;

revoke all on function public.notification_channel_auto_name(text) from public, anon, authenticated;
grant execute on function public.notification_channel_auto_name(text) to service_role;

-- 채널을 올릴 때: 그 자리가 가리키는 바깥 채널 id 를 따라오고, 이름이 비었으면 채널 이름으로 채운다.
-- 자리 줄을 잠가(for share) 같은 순간의 「채널 바꾸기」와 어긋나지 않게 한다.
create or replace function public.notification_channels_bind_slot()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_external text;
  v_name text;
begin
  if new.provider = 'slack' then
    select t.channel_id, t.channel_name into v_external, v_name
      from public.organization_slack_targets t
     where t.organization_id = new.organization_id and t.target = new.provider_ref
       for share;
    new.external_id := v_external;
    if new.display_name is null then
      new.display_name := public.notification_channel_auto_name(v_name);
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.notification_channels_bind_slot() from public, anon, authenticated;

drop trigger if exists notification_channels_bind_slot on public.notification_channels;
create trigger notification_channels_bind_slot
  before insert on public.notification_channels
  for each row execute function public.notification_channels_bind_slot();

-- 자리의 채널이 바뀌면(「채널 바꾸기」 · 비우기 · 자리 지움) 그 자리를 쓰는 알림 채널이 같은 문장 안에서 따라온다.
-- 이미 다른 알림 채널이 쓰는 Slack 채널이면 여기서 유니크 오류(23505)가 나 자리 쓰기 전체가 되돌아간다.
-- 이름은 자동으로 붙였던 것(예전 채널 이름)일 때만 새 이름으로 바꾼다 — 사람이 적은 이름은 건드리지 않는다.
create or replace function public.organization_slack_targets_sync_channel()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    update public.notification_channels c
       set external_id = null
     where c.organization_id = old.organization_id and c.provider = 'slack' and c.provider_ref = old.target
       and c.external_id is not null;
    return old;
  end if;
  update public.notification_channels c
     set external_id = new.channel_id,
         display_name = case
           when public.notification_channel_auto_name(new.channel_name) is null then c.display_name
           when c.display_name is null then public.notification_channel_auto_name(new.channel_name)
           when tg_op = 'UPDATE' and c.display_name = public.notification_channel_auto_name(old.channel_name)
             then public.notification_channel_auto_name(new.channel_name)
           else c.display_name
         end
   where c.organization_id = new.organization_id and c.provider = 'slack' and c.provider_ref = new.target;
  return new;
end;
$$;

revoke all on function public.organization_slack_targets_sync_channel() from public, anon, authenticated;

drop trigger if exists organization_slack_targets_sync_channel on public.organization_slack_targets;
create trigger organization_slack_targets_sync_channel
  after insert or delete or update of channel_id, channel_name on public.organization_slack_targets
  for each row execute function public.organization_slack_targets_sync_channel();

drop trigger if exists notification_channels_touch on public.notification_channels;
create trigger notification_channels_touch
  before update on public.notification_channels
  for each row execute function public.notification_touch_updated();

create table if not exists public.notification_channel_subscriptions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  channel_id uuid not null,
  event_key text not null,
  -- 빈 배열 = 모든 건물. 값이 있으면 그 건물 사건만(건물을 모르는 사건은 보내지 않는다).
  building_ids uuid[] not null default '{}'::uuid[],
  -- null = 회사 기본 언어(organizations.default_locale).
  locale text check (locale is null or locale in ('ko', 'ja', 'en')),
  conditions jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint notification_channel_subscriptions_key unique (organization_id, channel_id, event_key),
  constraint notification_channel_subscriptions_channel_fkey
    foreign key (channel_id, organization_id)
    references public.notification_channels (id, organization_id) on delete cascade,
  constraint notification_channel_subscriptions_event_check check (public.notification_event_key_ok(event_key)),
  constraint notification_channel_subscriptions_buildings_check check (cardinality(building_ids) <= 200),
  constraint notification_channel_subscriptions_conditions_check
    check (public.notification_channel_conditions_ok(conditions))
);

create index if not exists notification_channel_subscriptions_event_idx
  on public.notification_channel_subscriptions (organization_id, event_key);

drop trigger if exists notification_channel_subscriptions_touch on public.notification_channel_subscriptions;
create trigger notification_channel_subscriptions_touch
  before update on public.notification_channel_subscriptions
  for each row execute function public.notification_touch_updated();

alter table public.notification_channels enable row level security;
alter table public.notification_channel_subscriptions enable row level security;

drop policy if exists notification_channels_select on public.notification_channels;
create policy notification_channels_select on public.notification_channels
  for select to authenticated
  using (organization_id = any ((select public.capability_organization_ids('integrations.read'))::uuid[]));

drop policy if exists notification_channel_subscriptions_select on public.notification_channel_subscriptions;
create policy notification_channel_subscriptions_select on public.notification_channel_subscriptions
  for select to authenticated
  using (organization_id = any ((select public.capability_organization_ids('integrations.read'))::uuid[]));

-- 쓰기 정책 없음 — authenticated 는 읽기만, 쓰기는 service_role(서버 액션이 integrations.manage 확인).
revoke all on table public.notification_channels from public, anon, authenticated;
revoke all on table public.notification_channel_subscriptions from public, anon, authenticated;
grant select on table public.notification_channels to authenticated;
grant select on table public.notification_channel_subscriptions to authenticated;
grant select, insert, update, delete on table public.notification_channels to service_role;
grant select, insert, update, delete on table public.notification_channel_subscriptions to service_role;

comment on table public.notification_channels is
  'Organization notification destinations (provider-neutral). provider_ref names the slot inside that connection; no secrets.';
comment on table public.notification_channel_subscriptions is
  'Which events a notification channel receives: one row per (organization, channel, event) with building scope, locale and conditions.';

commit;
