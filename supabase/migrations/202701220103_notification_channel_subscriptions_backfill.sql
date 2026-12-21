-- 0-I ① 알림 채널 — 있던 설정을 새 표로 옮긴다(데이터만) + 자동화 틱에서 이벤트형 깨우기를 뺀다.
--
-- 한 번만 옮긴다: 구독 표(notification_channel_subscriptions)에 줄이 하나라도 있으면 데이터는 아무것도 옮기지 않는다.
--   (새 코드가 나간 뒤 다시 돌려도, 회사가 화면에서 지운 채널 · 구독이 되살아나지 않는다. 처음 적용할 때는 표가 비어 있다.)
-- 옮기는 것:
--   ① 켜져 있는 이벤트형 자동화의 받는 곳(automation_destinations) → 채널(slack, 'automation.<채널 키 소문자>') + 구독
--        cancel_alert   → reservation.cancelled · reservation.same_day_cancel
--        same_day_alert → reservation.same_day_new
--        failure_alert  → system.automation_failed · system.health_alert
--      건물: 취소 · 당일 예약 알림에서 빼 두었던 건물(automation_jobs.settings.excludedProperties — 건물의 canonical_name)은
--        「그 건물을 뺀 지금 건물 전부」로 옮긴다. 뺀 건물이 없으면 건물 전체(빈 배열), 전부 뺐으면 구독을 만들지 않는다.
--        건물 목록으로 옮긴 구독은 나중에 생긴 건물을 받지 않는다(화면에서 더한다). 건물이 200개를 넘으면 건물 전체로 둔다.
--      언어: 받는 곳 언어에 회사 기본 언어가 있으면 null(회사 기본), 없으면 첫 언어. 한 채널에 여러 언어로 보내던 것은 한 언어가 된다.
--   ② 실패 알림 받는 곳이 없던 회사의 운영 알림 자리(ops_alert, 회사가 연결한 것) → system.automation_failed · system.health_alert
--      (문서 56 §9-3: 실패 알림 받는 곳이 있으면 그쪽이 이긴다 — 그래서 ①이 없는 회사만)
--   ③ 운영 알림 자리(ops_alert, 회사가 연결한 것) → guest_message.ai_handoff (지금까지의 고정 경로)
--
-- 같은 Slack 채널을 가리키는 자리 둘(예: ops_alert 와 automation.<키>)은 알림 채널 하나로 모이고 구독이 합쳐진다
--   (같은 사건이 두 자리에 다 있었으면 회사 기본 언어 쪽 한 줄).
-- 「회사가 연결한 ops_alert」 = 봇(연결 connected · oauth + 자리 켜짐 · 채널 있음 · 죽은 상태 아님 + 봇 토큰 비밀) 또는 회사 웹훅 비밀.
-- 서버 환경변수로만 있는 받는 곳은 DB 에 흔적이 없어 옮기지 못한다(화면에서 한 번 고른다).
-- automation_jobs · automation_destinations 줄은 지우지 않는다(읽기 보존).
begin;
set local lock_timeout = '5s';

create temporary table tmp_channel_backfill (
  organization_id uuid not null,
  provider_ref text not null,
  event_key text not null,
  locale text,
  building_ids uuid[] not null default '{}'
) on commit drop;

-- ① 이벤트형 자동화 받는 곳
insert into tmp_channel_backfill (organization_id, provider_ref, event_key, locale, building_ids)
select d.organization_id,
       'automation.' || lower(d.channel_key),
       e.event_key,
       case when o.default_locale::text = any (d.locales) then null else d.locales[1] end,
       case when e.scoped and x.excluded > 0 and cardinality(x.kept) <= 200 then x.kept else '{}'::uuid[] end
  from public.automation_destinations d
  join public.automation_jobs j
    on j.organization_id = d.organization_id and j.job_key = d.job_key and j.enabled
  join public.organizations o on o.id = d.organization_id
  join (values
    ('cancel_alert', 'reservation.cancelled', true),
    ('cancel_alert', 'reservation.same_day_cancel', true),
    ('same_day_alert', 'reservation.same_day_new', true),
    ('failure_alert', 'system.automation_failed', false),
    ('failure_alert', 'system.health_alert', false)
  ) as e (job_key, event_key, scoped) on e.job_key = d.job_key
  cross join lateral (
    select coalesce(array_agg(b.id order by b.sort_order, b.id) filter (where not hit.excluded), '{}'::uuid[]) as kept,
           count(*) filter (where hit.excluded) as excluded
      from public.buildings b
      cross join lateral (
        select coalesce(
                 jsonb_typeof(j.settings -> 'excludedProperties') = 'array'
                 and (j.settings -> 'excludedProperties') ?| array[b.canonical_name, b.building_key, b.id::text],
                 false
               ) as excluded
      ) hit
     where b.organization_id = d.organization_id
  ) x
 where not (e.scoped and x.excluded > 0 and cardinality(x.kept) = 0);

-- 회사가 연결한 운영 알림 자리
create temporary table tmp_ops_alert_orgs on commit drop as
select o.id as organization_id
  from public.organizations o
 where exists (
         select 1
           from public.organization_integrations i
           join public.organization_slack_targets t
             on t.organization_id = i.organization_id and t.target = 'ops_alert'
          where i.organization_id = o.id
            and i.provider = 'slack' and i.purpose = 'workspace'
            and i.status = 'connected' and i.method = 'oauth'
            and t.enabled and t.channel_id is not null
            and t.status not in ('not_in_channel', 'channel_not_found', 'archived')
            and exists (
              select 1 from public.organization_secret_refs b
               where b.organization_id = o.id and b.purpose = 'slack.bot_token'
            )
       )
    or exists (
         select 1 from public.organization_secret_refs r
          where r.organization_id = o.id and r.purpose = 'slack.webhook.ops_alert'
       );

-- ② 실패 알림 받는 곳이 없던 회사(자동화를 하나라도 켠 회사)
insert into tmp_channel_backfill (organization_id, provider_ref, event_key, locale)
select p.organization_id, 'ops_alert', e.event_key, null
  from tmp_ops_alert_orgs p
  cross join (values ('system.automation_failed'), ('system.health_alert')) as e (event_key)
 where exists (
         select 1 from public.automation_jobs j
          where j.organization_id = p.organization_id and j.enabled
       )
   and not exists (
         select 1
           from public.automation_destinations d
           join public.automation_jobs j
             on j.organization_id = d.organization_id and j.job_key = d.job_key and j.enabled
          where d.organization_id = p.organization_id and d.job_key = 'failure_alert'
       );

-- ③ 넘김 → 운영 알림 자리
insert into tmp_channel_backfill (organization_id, provider_ref, event_key, locale)
select p.organization_id, 'ops_alert', 'guest_message.ai_handoff', null
  from tmp_ops_alert_orgs p;

-- 한 번만 — 구독이 이미 있으면(= 이미 옮겼거나 회사가 화면에서 고르기 시작했다) 옮길 줄을 비운다.
delete from tmp_channel_backfill
 where exists (select 1 from public.notification_channel_subscriptions);

-- 같은 Slack 채널을 가리키는 자리가 둘 이상이면 알림 채널 하나로 모은다(같은 바깥 채널은 회사 안에서 하나 — 0101 유니크).
-- 남길 자리 순서: (가) 이미 그 Slack 채널의 알림 채널이 된 자리 → (나) 제품이 정한 자리(ops_alert 먼저, 그다음 daily_report —
--   살아 있는 자리만: 켜짐 · 죽은 상태 아님) → (다) 자리 이름 순서.
-- 바꾸는 것은 옮길 구독이 어느 알림 채널에 달리느냐뿐이다. 자리 줄(organization_slack_targets) · 자동화 받는 곳 · 업무일지 설정은
--   읽기만 하고 건드리지 않는다 — 모인 쪽 자리도 그대로 남아 그 자리를 쓰던 정시 발송 · 업무일지는 지금처럼 간다.
update tmp_channel_backfill b
   set provider_ref = m.keep_ref
  from (
    select x.organization_id, x.provider_ref,
           coalesce(
             (select c.provider_ref from public.notification_channels c
               where c.organization_id = x.organization_id and c.provider = 'slack' and c.external_id = x.channel_id),
             first_value(x.provider_ref) over (
               partition by x.organization_id, x.channel_id
               order by case x.provider_ref when 'ops_alert' then 0 when 'daily_report' then 1 else 2 end, x.provider_ref
             )
           ) as keep_ref
      from (
        select r.organization_id, r.provider_ref, t.channel_id
          from tmp_channel_backfill r
          join public.organization_slack_targets t
            on t.organization_id = r.organization_id and t.target = r.provider_ref
         where t.channel_id is not null
        union
        select t.organization_id, t.target, t.channel_id
          from public.organization_slack_targets t
         where t.target in ('ops_alert', 'daily_report')
           and t.enabled and t.channel_id is not null
           and t.status not in ('not_in_channel', 'channel_not_found', 'archived')
           and exists (select 1 from tmp_channel_backfill r where r.organization_id = t.organization_id)
      ) x
  ) m
 where m.organization_id = b.organization_id and m.provider_ref = b.provider_ref and m.keep_ref <> b.provider_ref;

insert into public.notification_channels (organization_id, provider, provider_ref)
select distinct b.organization_id, 'slack', b.provider_ref
  from tmp_channel_backfill b
on conflict (organization_id, provider, provider_ref) do nothing;

insert into public.notification_channel_subscriptions (organization_id, channel_id, event_key, locale, building_ids)
select distinct on (b.organization_id, c.id, b.event_key)
       b.organization_id, c.id, b.event_key, b.locale, b.building_ids
  from tmp_channel_backfill b
  join public.notification_channels c
    on c.organization_id = b.organization_id and c.provider = 'slack' and c.provider_ref = b.provider_ref
 order by b.organization_id, c.id, b.event_key, b.locale nulls first
on conflict (organization_id, channel_id, event_key) do nothing;

-- 자동화 틱 — 202612020002 와 같고, 이벤트형(취소 · 당일예약) 때문에 깨우는 줄만 뺐다.
-- 그 알림은 이제 예약이 바뀌는 순간 알림 엔진이 채널 대기열에 넣는다(실행기는 정시 발송 두 가지만 돈다).
create or replace function public.automation_tick_if_needed()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base text;
  v_url text;
  v_token text;
begin
  if exists (
    select 1 from public.beds24_sync_locks
     where name = 'automation_tick' and expires_at > now()
  ) then
    return 'busy';
  end if;

  if not exists (
    select 1 from public.automation_jobs j
     where j.enabled
       and j.job_key in ('daily_report', 'cleaning_list')
       and j.next_wake_at is not null and j.next_wake_at <= now()
  ) and not (
    extract(minute from now())::int % 10 = 0
    and exists (select 1 from public.automation_jobs j where j.enabled)
  ) then
    return 'idle';
  end if;

  v_base := public.app_cron_base_url();
  if v_base is not null then
    v_url := v_base || '/api/automation/tick';
  else
    select decrypted_secret into v_url
      from vault.decrypted_secrets where name = 'automation_tick_url' limit 1;
  end if;
  select decrypted_secret into v_token
    from vault.decrypted_secrets where name = 'automation_tick_token' limit 1;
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

revoke all on function public.automation_tick_if_needed() from public, anon, authenticated;
grant execute on function public.automation_tick_if_needed() to service_role;

commit;
