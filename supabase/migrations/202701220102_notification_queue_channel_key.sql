-- 0-I ① 알림 채널 — 회사 대기열(notification_slack_queue)의 키에 채널을 넣는다.
--
-- 예전 키: (organization_id, event_key, source_id) = 회사에 한 번.
-- 새 키:   (organization_id, channel_id, event_key, dedupe_key) = 채널마다 한 번. 한 사건이 여러 채널로 갈 수 있다.
--
-- - channel_id: notification_channels 줄. 있던 줄은 그 회사의 (slack, target) 채널 줄을 만들어 옮긴다.
-- - dedupe_key: 사건 한 번의 키(보내는 쪽이 정한다). 있던 줄은 넘김 = 'ai_handoff:<id>', 그 밖 = source_id.
-- - target: 더는 쓰지 않는다(받는 곳은 채널 줄이 정한다) — 옛 줄 보존용으로 칸만 남기고 null 허용.
-- - source_id: 원본 id 가 없는 회사 단위 사건(자동화 실패 등)도 싣도록 null 허용.
-- - 표 · RPC 이름은 그대로 둔다(이미 적용된 이름 — 새로 만드는 이름에만 메신저 이름을 넣지 않는다).
-- - 넘김 다시 채우기: 「운영 알림 자리가 있나」 대신 「이 사건을 받는 채널이 있나」(구독 표)로 판정한다.
-- 다시 돌려도 같은 결과.
begin;
set local lock_timeout = '5s';

alter table public.notification_slack_queue
  add column if not exists channel_id uuid,
  add column if not exists dedupe_key text;

insert into public.notification_channels (organization_id, provider, provider_ref)
select distinct q.organization_id, 'slack', q.target
  from public.notification_slack_queue q
 where q.channel_id is null and q.target is not null
on conflict (organization_id, provider, provider_ref) do nothing;

update public.notification_slack_queue q
   set channel_id = c.id
  from public.notification_channels c
 where q.channel_id is null
   and c.organization_id = q.organization_id
   and c.provider = 'slack'
   and c.provider_ref = q.target;

update public.notification_slack_queue q
   set dedupe_key = case
         when q.event_key = 'guest_message.ai_handoff' then 'ai_handoff:' || q.source_id::text
         else q.source_id::text
       end
 where q.dedupe_key is null;

alter table public.notification_slack_queue
  alter column channel_id set not null,
  alter column dedupe_key set not null,
  alter column target drop not null,
  alter column source_id drop not null;

alter table public.notification_slack_queue
  drop constraint if exists notification_slack_queue_event_key,
  drop constraint if exists notification_slack_queue_channel_event_key,
  drop constraint if exists notification_slack_queue_channel_fkey,
  drop constraint if exists notification_slack_queue_dedupe_key_check;

alter table public.notification_slack_queue
  add constraint notification_slack_queue_channel_event_key
    unique (organization_id, channel_id, event_key, dedupe_key),
  add constraint notification_slack_queue_channel_fkey
    foreign key (channel_id, organization_id)
    references public.notification_channels (id, organization_id) on delete cascade,
  add constraint notification_slack_queue_dedupe_key_check
    check (length(dedupe_key) between 1 and 200);

comment on table public.notification_slack_queue is
  'Org-level channel notification queue: one row per (organization, channel, event, dedupe_key). service_role only.';

-- 다시 채울 넘김 — 1~15분 전에 열린 아직 open 인 넘김 × 그 사건을 받는 채널(건물 범위가 맞는 것) 중
--   · 대기열 줄이 없는 짝, 또는
--   · 줄이 「닫혀서 건너뜀 / 받는 곳 없어 건너뜀」으로 끝난 짝(닫았다 다시 연 넘김 · 다시 연결한 회사 — 서버가 줄을 다시 살린다).
-- 보낸 줄(sent) · 가는 중인 줄 · 실패로 끝난 줄은 다시 채우지 않는다(실패 줄을 매분 되살리면 안 되는 받는 곳을 15분 동안 두드린다).
-- 조건이 걸린 구독은 뺀다 — 넘김에는 조건을 볼 예약 사실이 없어 보내는 쪽(fan-out)도 보내지 않는다. 두 쪽이 같아야 한다.
drop function if exists public.notification_slack_handoff_refill(integer);
create function public.notification_slack_handoff_refill(p_limit integer default 200)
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

revoke all on function public.notification_slack_handoff_refill(integer) from public, anon, authenticated;
grant execute on function public.notification_slack_handoff_refill(integer) to service_role;

commit;
