-- 0-G G3 4/5 — REPLACE 8: 운영자 갈래를 정책에서 빼고 운영용 함수(ops_*)로 바꾼다 (2026-12-10).
-- 근거: docs/engineering/17-appendix/17e-0G.md §4-2.
--
-- 정책
--   지움(운영자 전용이던 것): beds24_block_logs "platform admins can manage block logs" · beds24_price_jobs
--     "platform admins can manage price jobs" · price_change_logs "platform admins can manage price logs" ·
--     beds24_webhook_events "platform admins can manage webhook events" · "platform admins can read webhook events".
--     → beds24_webhook_events 는 정책 0개(RLS 켜짐 그대로 — service role 만 읽고 씀).
--     → 앞의 셋은 「ops admins can read organization …」(ops_admin.access) SELECT 만 남는다(앱 세션 읽기는 이것으로 충분).
--   갈래만 뺌: auto_message_runs "auto message runs: viewers can read" · guest_message_backfill_state
--     "guest message backfill: managers can read" · guest_message_channel_state "guest message channel state: managers can read".
--
-- 운영용 함수 4개 — 모두 SECURITY DEFINER · search_path '' · 활성 운영자(is_platform_admin)만 · authenticated 만 실행.
--   반환은 개수 · 시각 · 상태 칸만. 사람 이름 · 연락처 · 본문 · 손님 정보 · 원문 · 연결 비밀값은 없다.
--   반환 칸은 고정(가드 테스트 src/lib/__tests__/g3-platform-access-migrations.test.ts) — 바꾸면 17e §4-2 · 05 도 같이.
--   ops_organizations_overview()        organization_id · name(회사 이름) · status · created_at · timezone · currency_code ·
--                                       country_code · active_member_count
--   ops_integration_health(org)         integration_id · provider · purpose · method · status · last_success_at · last_error_at ·
--                                       last_error_code · last_webhook_at  (organization_integrations + Slack 보낼 곳 줄)
--   ops_job_health(org)                 job_kind · total_24h · failed_24h · pending · last_at  (job_kind 7줄 고정)
--   ops_usage_counts(org)               metric · value  (metric 5줄 고정)
--
-- 되돌리기(새 마이그레이션으로): ops_* 4개를 지우고, 위 8개 정책을 202612090101 이전 정의(운영자 갈래 포함)로 다시 만든다.

begin;
set local lock_timeout = '5s';
set local search_path = public, extensions;

-- 1) 정책 -------------------------------------------------------------------------------------------
drop policy if exists "platform admins can manage block logs" on public.beds24_block_logs;
drop policy if exists "platform admins can manage price jobs" on public.beds24_price_jobs;
drop policy if exists "platform admins can manage price logs" on public.price_change_logs;
drop policy if exists "platform admins can manage webhook events" on public.beds24_webhook_events;
drop policy if exists "platform admins can read webhook events" on public.beds24_webhook_events;

drop policy if exists "auto message runs: viewers can read" on public.auto_message_runs;
create policy "auto message runs: viewers can read" on public.auto_message_runs
  as permissive for select to authenticated
  using (has_capability(organization_id, ( SELECT auth.uid() AS uid), 'guest_messages.view'::text));

drop policy if exists "guest message backfill: managers can read" on public.guest_message_backfill_state;
create policy "guest message backfill: managers can read" on public.guest_message_backfill_state
  as permissive for select to authenticated
  using (has_capability(organization_id, ( SELECT auth.uid() AS uid), 'guest_messages.manage'::text));

drop policy if exists "guest message channel state: managers can read" on public.guest_message_channel_state;
create policy "guest message channel state: managers can read" on public.guest_message_channel_state
  as permissive for select to authenticated
  using (has_capability(organization_id, ( SELECT auth.uid() AS uid), 'guest_messages.manage'::text));

-- 2) 운영용 함수 ------------------------------------------------------------------------------------
create or replace function public.ops_organizations_overview()
returns table (
  organization_id uuid,
  name text,
  status text,
  created_at timestamptz,
  timezone text,
  currency_code text,
  country_code text,
  active_member_count integer
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not public.is_platform_admin() then
    raise exception 'ops: forbidden' using errcode = '42501';
  end if;
  return query
    select o.id, o.name, o.status::text, o.created_at, o.timezone, o.currency_code, o.country_code,
           (select count(*)::integer from public.memberships m
             where m.organization_id = o.id and m.status = 'active')
    from public.organizations o
    order by o.created_at;
end;
$function$;

create or replace function public.ops_integration_health(target_organization_id uuid)
returns table (
  integration_id uuid,
  provider text,
  purpose text,
  method text,
  status text,
  last_success_at timestamptz,
  last_error_at timestamptz,
  last_error_code text,
  last_webhook_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not public.is_platform_admin() then
    raise exception 'ops: forbidden' using errcode = '42501';
  end if;
  return query
    select i.id, i.provider, i.purpose, i.method, i.status,
           i.last_success_at, i.last_error_at, i.last_error_code, i.last_webhook_at
    from public.organization_integrations i
    where i.organization_id = target_organization_id
    union all
    select null::uuid, 'slack'::text, s.target, null::text, s.status,
           s.last_success_at, s.last_error_at, s.last_error_code, null::timestamptz
    from public.organization_slack_targets s
    where s.organization_id = target_organization_id;
end;
$function$;

create or replace function public.ops_job_health(target_organization_id uuid)
returns table (
  job_kind text,
  total_24h integer,
  failed_24h integer,
  pending integer,
  last_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_since timestamptz := now() - interval '24 hours';
begin
  if not public.is_platform_admin() then
    raise exception 'ops: forbidden' using errcode = '42501';
  end if;
  return query
    select 'beds24_webhook'::text,
           (count(*) filter (where e.received_at > v_since))::integer,
           (count(*) filter (where e.received_at > v_since and (e.failed_count > 0 or e.http_status >= 400)))::integer,
           0,
           max(e.received_at)
    from public.beds24_webhook_events e where e.organization_id = target_organization_id
    union all
    select 'beds24_price_job'::text,
           (count(*) filter (where j.created_at > v_since))::integer,
           (count(*) filter (where j.created_at > v_since and j.status in ('failed', 'partial_failed')))::integer,
           (count(*) filter (where j.status in ('queued', 'processing')))::integer,
           max(j.created_at)
    from public.beds24_price_jobs j where j.organization_id = target_organization_id
    union all
    select 'beds24_block'::text,
           (count(*) filter (where b.created_at > v_since))::integer,
           (count(*) filter (where b.created_at > v_since and b.status = 'failed'))::integer,
           0,
           max(b.created_at)
    from public.beds24_block_logs b where b.organization_id = target_organization_id
    union all
    select 'price_change'::text,
           (count(*) filter (where c.created_at > v_since))::integer,
           0,
           0,
           max(c.created_at)
    from public.price_change_logs c where c.organization_id = target_organization_id
    union all
    select 'auto_message'::text,
           (count(*) filter (where r.created_at > v_since))::integer,
           (count(*) filter (where r.created_at > v_since and r.status = 'failed'))::integer,
           (count(*) filter (where r.status in ('scheduled', 'queued')))::integer,
           max(r.created_at)
    from public.auto_message_runs r where r.organization_id = target_organization_id
    union all
    select 'guest_message_backfill'::text,
           (count(*) filter (where s.last_run_at > v_since))::integer,
           (count(*) filter (where s.status = 'failed'))::integer,
           (count(*) filter (where s.status in ('running', 'paused')))::integer,
           max(s.last_run_at)
    from public.guest_message_backfill_state s where s.organization_id = target_organization_id
    union all
    select 'guest_message_channel'::text,
           (count(*) filter (where c.last_webhook_at > v_since))::integer,
           (count(*) filter (where c.last_reconcile_error is not null))::integer,
           0,
           max(c.last_webhook_at)
    from public.guest_message_channel_state c where c.organization_id = target_organization_id;
end;
$function$;

create or replace function public.ops_usage_counts(target_organization_id uuid)
returns table (
  metric text,
  value bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_since timestamptz := now() - interval '30 days';
begin
  if not public.is_platform_admin() then
    raise exception 'ops: forbidden' using errcode = '42501';
  end if;
  return query
    select 'active_members'::text, count(*) from public.memberships m
     where m.organization_id = target_organization_id and m.status = 'active'
    union all
    select 'properties'::text, count(*) from public.properties p where p.organization_id = target_organization_id
    union all
    select 'rooms'::text, count(*) from public.rooms r where r.organization_id = target_organization_id
    union all
    select 'reservations_30d'::text, count(*) from public.reservations v
     where v.organization_id = target_organization_id and v.created_at > v_since
    union all
    select 'guest_messages_30d'::text, count(*) from public.guest_messages g
     where g.organization_id = target_organization_id and g.created_at > v_since;
end;
$function$;

revoke all on function public.ops_organizations_overview() from public, anon;
grant execute on function public.ops_organizations_overview() to authenticated;
revoke all on function public.ops_integration_health(uuid) from public, anon;
grant execute on function public.ops_integration_health(uuid) to authenticated;
revoke all on function public.ops_job_health(uuid) from public, anon;
grant execute on function public.ops_job_health(uuid) to authenticated;
revoke all on function public.ops_usage_counts(uuid) from public, anon;
grant execute on function public.ops_usage_counts(uuid) to authenticated;

commit;
