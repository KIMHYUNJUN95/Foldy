-- 0-I ① 알림 채널 — 채널 한 곳의 설정을 「한 번에」 저장하는 함수 2개.
--
-- 화면은 건물 범위 · 언어를 채널마다 고르지만 값은 구독 줄마다 있다. 줄마다 따로 쓰면 중간에 실패했을 때 일부만 바뀐다.
--   notification_channel_save_options  그 채널의 구독 전부를 문장 하나로 고친다(건물 범위 · 언어. 조건은 그대로).
--   notification_channel_enable_event  사건 하나를 켜면서 건물 범위 · 언어를 같이 넣는다(켜기 → 고치기 두 번이 아니다).
--
-- 권한: service_role 만 실행(서버 액션이 `integrations.manage` 와 회사를 확인한 뒤 부른다). security invoker —
--   부르는 쪽 권한 그대로라 authenticated 는 실행 권한도, 표 쓰기 권한도 없다.
-- 회사 분리: 모든 문장이 p_organization_id 로 거른다. 다른 회사의 채널 id · 건물 id 를 넣으면 아무 줄도 쓰지 않고 오류.
-- 다시 돌려도 같은 결과(create or replace).
begin;
set local lock_timeout = '5s';

create or replace function public.notification_channel_save_options(
  p_organization_id uuid,
  p_channel_id uuid,
  p_building_ids uuid[],
  p_scoped_event_keys text[],
  p_locale text
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_buildings uuid[] := coalesce(p_building_ids, '{}'::uuid[]);
  v_count integer;
begin
  if p_organization_id is null or p_channel_id is null then
    raise exception 'invalid_arguments' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.notification_channels c
     where c.id = p_channel_id and c.organization_id = p_organization_id
  ) then
    raise exception 'channel_not_found' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from unnest(v_buildings) as b (id)
     where not exists (
       select 1 from public.buildings x where x.id = b.id and x.organization_id = p_organization_id
     )
  ) then
    raise exception 'invalid_buildings' using errcode = '22023';
  end if;

  update public.notification_channel_subscriptions s
     set building_ids = case when s.event_key = any (coalesce(p_scoped_event_keys, '{}'::text[])) then v_buildings else '{}'::uuid[] end,
         locale = p_locale
   where s.organization_id = p_organization_id and s.channel_id = p_channel_id;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.notification_channel_save_options(uuid, uuid, uuid[], text[], text) from public, anon, authenticated;
grant execute on function public.notification_channel_save_options(uuid, uuid, uuid[], text[], text) to service_role;

-- 돌려주는 값: true = 새로 켰다, false = 이미 켜져 있었다(그때도 건물 범위 · 언어는 넣은 값이 된다. 조건은 그대로).
create or replace function public.notification_channel_enable_event(
  p_organization_id uuid,
  p_channel_id uuid,
  p_event_key text,
  p_building_ids uuid[],
  p_locale text
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_buildings uuid[] := coalesce(p_building_ids, '{}'::uuid[]);
  v_created boolean;
begin
  if p_organization_id is null or p_channel_id is null or p_event_key is null then
    raise exception 'invalid_arguments' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.notification_channels c
     where c.id = p_channel_id and c.organization_id = p_organization_id
  ) then
    raise exception 'channel_not_found' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from unnest(v_buildings) as b (id)
     where not exists (
       select 1 from public.buildings x where x.id = b.id and x.organization_id = p_organization_id
     )
  ) then
    raise exception 'invalid_buildings' using errcode = '22023';
  end if;

  insert into public.notification_channel_subscriptions as s (organization_id, channel_id, event_key, building_ids, locale)
  values (p_organization_id, p_channel_id, p_event_key, v_buildings, p_locale)
  on conflict (organization_id, channel_id, event_key)
  do update set building_ids = excluded.building_ids, locale = excluded.locale
  returning (s.xmax = 0) into v_created;
  return v_created;
end;
$$;

revoke all on function public.notification_channel_enable_event(uuid, uuid, text, uuid[], text) from public, anon, authenticated;
grant execute on function public.notification_channel_enable_event(uuid, uuid, text, uuid[], text) to service_role;

commit;
