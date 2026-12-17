-- 0-G G5 후속(2027-01-15 번호) — ① 삭제된 회사 기록 ② 지원 접근 요청 자동 닫기. 설계: docs/engineering/17-appendix/17e-0G.md §6-1 · §8.
--
-- ① 회사를 지우면 audit_logs 도 같이(CASCADE) 사라져 누가 지웠는지 남지 않았다. 회사와 묶이지 않은 platform_admin_events 에 남긴다.
--    ops_delete_empty_organization 이 지우는 거래 안에서 바로 기록한다 — 기록이 실패하면 삭제도 되돌아간다. 회사 칸은 FK 없이 그때 값 그대로.
--    표는 API 역할 누구도(service_role 포함) 고치거나 지우지 못한다 — 쓰기는 definer 함수 · 트리거뿐, 읽기는 ops_list_operator_events().
-- ② 답 없는 요청은 platform_access_request_ttl() 이 지나면 「시간 끝남」. 판정은 platform_access_request_lapsed() 하나 —
--    요청 · 결정 · 닫기 · 두 목록 · 정리 작업이 모두 이것을 쓰므로 정리 작업이 늦거나 멈춰도 시각으로 이미 닫혀 있다.
--    늦은 승인 · 거절 · 닫기는 새 코드 PA410(이미 처리됨 22023 과 구별). 권한 없는 사람은 그보다 먼저 42501.
--    승인된 접근의 끝(승인 시각 + duration_hours)은 건드리지 않는다.
--
-- 적용: begin · commit 을 일부러 쓰지 않았다(시험이 바깥 begin … rollback 안에서 이 파일을 그대로 돌린다). 반드시 한 거래로 적용한다 —
--   대시보드 SQL 편집기에서는 맨 앞에 begin; 맨 뒤에 commit; 을 붙여 실행한다. 앱보다 먼저 적용해도 옛 앱은 깨지지 않는다
--   (옛 화면은 모르는 기록 종류를 거르고, PA410 은 일반 실패 문구로 보인다).
-- 잠금 순서: 회사 줄 → (요청만) 거래 잠금 → 요청 줄. 회사 지우기가 회사 줄(FOR UPDATE) → CASCADE 로 요청 줄 순서라, 반대로 잡으면
--   로그의 FK(회사 줄 KEY SHARE)와 서로 기다린다(40P01). 요청 · 결정 · 닫기는 회사 줄을 먼저 잡고, 정리 작업은 둘 다 skip locked.
--
-- 되돌리기(새 마이그레이션으로): cron.unschedule('platform-access-close-lapsed') · 바꿔 쓴 함수 6개 — request · decide · 두 목록 · 회사 지우기
--   5개는 202612270101, revoke 1개는 202612100101 정의로 · 반환 칸이 바뀐 ops_list_operator_events 는 drop 뒤 202612240201 정의로(권한도) ·
--   새 도우미 3개 drop.
--   기록 표의 칸 · 이미 남은 organization_delete 줄은 그대로 둔다(감사 기록).

set local lock_timeout = '5s';

-- 1) 삭제된 회사 기록 — 칸 · 종류 · 권한 ------------------------------------------------------------------
alter table public.platform_admin_events
  add column if not exists organization_id uuid,
  add column if not exists organization_name text,
  add column if not exists organization_slug text;

alter table public.platform_admin_events drop constraint if exists platform_admin_events_action_check;
alter table public.platform_admin_events
  add constraint platform_admin_events_action_check check (action in ('add', 'remove', 'organization_delete'));
alter table public.platform_admin_events drop constraint if exists platform_admin_events_organization_check;
alter table public.platform_admin_events
  add constraint platform_admin_events_organization_check
  check (action <> 'organization_delete' or (organization_id is not null and organization_name is not null));

comment on table public.platform_admin_events is
  'Platform audit trail (operator add/remove, organization delete). Written only by security definer code. No API writes; read via ops_list_operator_events().';
comment on column public.platform_admin_events.organization_id is
  'Deleted organization id. Intentionally no foreign key: the row must outlive the organization.';

revoke all on public.platform_admin_events from public, anon, authenticated;
revoke insert, update, delete, truncate on public.platform_admin_events from service_role;

-- 2) 빈 회사 지우기 — 잠금 순서 · 반환값은 그대로, 지운 뒤 같은 거래에서 기록 -----------------------------------------
create or replace function public.ops_delete_empty_organization(p_org uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := (select auth.uid());
  v_actor_id uuid;
  v_actor_name text;
  v_name text;
  v_slug text;
begin
  if not public.is_platform_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select o.name, o.slug into v_name, v_slug from public.organizations o where o.id = p_org for update;
  if not found then
    return 'not_found';
  end if;
  if exists (select 1 from public.memberships m where m.organization_id = p_org) then
    return 'org_not_empty';
  end if;
  select p.id, p.name into v_actor_id, v_actor_name from public.profiles p where p.id = v_actor;
  delete from public.organizations o where o.id = p_org;
  insert into public.platform_admin_events (action, actor_id, actor_name, organization_id, organization_name, organization_slug)
  values ('organization_delete', v_actor_id, v_actor_name, p_org, v_name, v_slug);
  return 'deleted';
end;
$function$;

revoke all on function public.ops_delete_empty_organization(uuid) from public, anon;
grant execute on function public.ops_delete_empty_organization(uuid) to authenticated;

-- 3) 기록 목록 — 새 칸은 끝에(반환 모양이 바뀌어 drop 뒤 다시 만든다 → 권한도 다시) ----------------------------------------
drop function if exists public.ops_list_operator_events(integer);

create function public.ops_list_operator_events(p_limit integer default 50)
returns table (
  id bigint,
  action text,
  target_name text,
  target_email text,
  actor_name text,
  created_at timestamptz,
  organization_id uuid,
  organization_name text,
  organization_slug text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not (select public.is_platform_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
  select e.id, e.action, e.target_name, e.target_email, e.actor_name, e.created_at,
         e.organization_id, e.organization_name, e.organization_slug
  from public.platform_admin_events e
  order by e.created_at desc, e.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
end;
$function$;

revoke all on function public.ops_list_operator_events(integer) from public, anon;
grant execute on function public.ops_list_operator_events(integer) to authenticated, service_role;

-- 4) 요청 자동 닫기 — 기준 시간 · 판정(한 곳씩) ----------------------------------------------------------------
create or replace function public.platform_access_request_ttl()
returns interval
language sql
immutable
security definer
set search_path = ''
as $function$
  select interval '24 hours';
$function$;

-- 딱 기준 시각이면 이미 지난 것.
create or replace function public.platform_access_request_lapsed(p_status text, p_requested_at timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select p_status = 'requested' and p_requested_at + public.platform_access_request_ttl() <= now();
$function$;

revoke all on function public.platform_access_request_ttl() from public, anon, authenticated;
revoke all on function public.platform_access_request_lapsed(text, timestamptz) from public, anon, authenticated;

-- 정리 작업 — 지난 요청을 닫고 줄마다 로그 한 번. 누가 결정 중인 줄(잠김)은 건너뛰고 다음 번에 본다.
-- 회사 줄도 같이 잡는다(로그의 FK): 회사를 지우는 중이면 건너뛰어 서로 기다리지 않는다.
create or replace function public.platform_access_close_lapsed_requests()
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_grant public.platform_access_grants;
  v_count integer := 0;
begin
  for v_grant in
    select g.*
      from public.platform_access_grants g
      join public.organizations o on o.id = g.organization_id
     where g.status = 'requested'
       and public.platform_access_request_lapsed(g.status, g.requested_at)
     order by g.requested_at
       for update of g skip locked
       for key share of o skip locked
  loop
    update public.platform_access_grants g set status = 'expired' where g.id = v_grant.id returning * into v_grant;
    perform public.platform_access_log(v_grant, 'platform_access.expired', null, false, 'requested', 'expired');
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$function$;

revoke all on function public.platform_access_close_lapsed_requests() from public, anon, authenticated;
grant execute on function public.platform_access_close_lapsed_requests() to service_role;

-- 5) 요청 · 결정 · 닫기 ------------------------------------------------------------------------------------
create or replace function public.request_platform_access(
  target_organization_id uuid,
  access_reason text,
  p_duration_hours integer default 4
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := (select auth.uid());
  v_reason text := btrim(coalesce(access_reason, ''));
  v_old public.platform_access_grants;
  v_new public.platform_access_grants;
begin
  if v_uid is null or not public.is_platform_admin() then
    raise exception 'platform_access: forbidden' using errcode = '42501';
  end if;
  if char_length(v_reason) < 1 or char_length(v_reason) > 500 then
    raise exception 'platform_access: reason must be 1-500 characters' using errcode = '22023';
  end if;
  if p_duration_hours is null or p_duration_hours < 1 or p_duration_hours > 24 then
    raise exception 'platform_access: duration must be 1-24 hours' using errcode = '22023';
  end if;
  -- 회사 줄을 먼저 잡는다(맨 위 「잠금 순서」). 지우는 중이면 기다렸다가 없음으로 끝난다.
  perform 1 from public.organizations o where o.id = target_organization_id for key share;
  if not found then
    raise exception 'platform_access: organization not found' using errcode = 'P0002';
  end if;
  -- Anti-spam: at most 5 requests per (operator, organization) in the last 24 hours.
  -- 같은 운영자 · 회사의 동시 요청이 세기를 함께 지나가지 않게 거래 잠금으로 줄 세운다.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_uid::text || ':' || target_organization_id::text, 0)
  );
  if (select count(*) from public.platform_access_grants g
      where g.operator_user_id = v_uid
        and g.organization_id = target_organization_id
        and g.requested_at > now() - interval '24 hours') >= 5 then
    raise exception 'platform_access: daily request limit reached' using errcode = 'PA429';
  end if;

  -- 시간이 지난 승인 줄은 표시용 'expired' 로 바꾸고 기록한다(판정은 이미 시각으로 닫혀 있었다).
  for v_old in
    update public.platform_access_grants g
       set status = 'expired'
     where g.operator_user_id = v_uid
       and g.organization_id = target_organization_id
       and g.status = 'approved'
       and g.expires_at <= now()
    returning g.*
  loop
    perform public.platform_access_log(v_old, 'platform_access.expired', null, false, 'approved', 'expired');
  end loop;

  -- 답 없이 시간이 지난 요청도 여기서 닫는다 — 정리 작업을 기다리지 않고 새로 요청할 수 있게. 정리가 먼저 닫았으면
  -- 잠금을 기다린 뒤 status 를 다시 보므로 이 줄은 빠진다(로그가 두 번 남지 않는다).
  for v_old in
    update public.platform_access_grants g
       set status = 'expired'
     where g.operator_user_id = v_uid
       and g.organization_id = target_organization_id
       and g.status = 'requested'
       and public.platform_access_request_lapsed(g.status, g.requested_at)
    returning g.*
  loop
    perform public.platform_access_log(v_old, 'platform_access.expired', null, false, 'requested', 'expired');
  end loop;

  if exists (
    select 1 from public.platform_access_grants g
    where g.operator_user_id = v_uid
      and g.organization_id = target_organization_id
      and g.status in ('requested', 'approved')
  ) then
    raise exception 'platform_access: an open request already exists' using errcode = '23505';
  end if;

  insert into public.platform_access_grants (organization_id, operator_user_id, reason, duration_hours)
  values (target_organization_id, v_uid, v_reason, p_duration_hours::smallint)
  returning * into v_new;

  perform public.platform_access_log(v_new, 'platform_access.requested', v_uid, true, null, 'requested');
  return v_new.id;
end;
$function$;

create or replace function public.decide_platform_access(grant_id uuid, approve boolean, p_note text default null)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := (select auth.uid());
  v_grant public.platform_access_grants;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_uid is null then
    raise exception 'platform_access: forbidden' using errcode = '42501';
  end if;
  if approve is null then
    raise exception 'platform_access: approve is required' using errcode = '22023';
  end if;

  -- 회사 줄을 먼저 잡는다(맨 위 「잠금 순서」). 없는 id 면 아무것도 잡지 않고 아래에서 42501, 그 사이 회사가 지워져도 같다.
  perform 1 from public.organizations o
   where o.id = (select g.organization_id from public.platform_access_grants g where g.id = grant_id)
     for key share;
  select * into v_grant from public.platform_access_grants g where g.id = grant_id for update;
  -- 없는 줄과 남의 회사 줄을 구분하지 않는다(존재 여부를 알려 주지 않음).
  -- 승인자 = 그 회사 활성 어드민 단계 · 활성 운영자 아님(is_organization_owner) · 요청한 운영자 본인 아님.
  if not found
     or v_grant.operator_user_id = v_uid
     or not public.is_organization_owner(v_grant.organization_id) then
    raise exception 'platform_access: forbidden' using errcode = '42501';
  end if;
  -- 답 없이 시간이 지난 요청 — 정리 작업이 아직이어도(시각), 이미 닫았어도(expired · 결정된 적 없음) 같은 코드.
  if public.platform_access_request_lapsed(v_grant.status, v_grant.requested_at)
     or (v_grant.status = 'expired' and v_grant.decided_at is null) then
    raise exception 'platform_access: request has lapsed' using errcode = 'PA410';
  end if;
  if v_grant.status <> 'requested' then
    raise exception 'platform_access: request is not pending' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'platform_access: note must be at most 500 characters' using errcode = '22023';
  end if;

  if approve then
    update public.platform_access_grants g
       set status = 'approved',
           decided_at = now(),
           decided_by = v_uid,
           expires_at = now() + make_interval(hours => g.duration_hours),
           decision_note = v_note
     where g.id = grant_id
    returning * into v_grant;
    perform public.platform_access_log(v_grant, 'platform_access.approved', v_uid, false, 'requested', 'approved');
  else
    update public.platform_access_grants g
       set status = 'denied', decided_at = now(), decided_by = v_uid, decision_note = v_note
     where g.id = grant_id
    returning * into v_grant;
    perform public.platform_access_log(v_grant, 'platform_access.rejected', v_uid, false, 'requested', 'denied');
  end if;
  return v_grant.status;
end;
$function$;

create or replace function public.revoke_platform_access(grant_id uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_grant public.platform_access_grants;
  v_before text;
  v_by_operator boolean;
begin
  if v_uid is null then
    raise exception 'platform_access: forbidden' using errcode = '42501';
  end if;

  -- 회사 줄을 먼저 잡는다(맨 위 「잠금 순서」). 없는 id 면 아무것도 잡지 않고 아래에서 42501, 그 사이 회사가 지워져도 같다.
  perform 1 from public.organizations o
   where o.id = (select g.organization_id from public.platform_access_grants g where g.id = grant_id)
     for key share;
  select * into v_grant from public.platform_access_grants g where g.id = grant_id for update;
  if not found then
    raise exception 'platform_access: forbidden' using errcode = '42501';
  end if;
  v_by_operator := v_grant.operator_user_id = v_uid;
  if not v_by_operator
     and not public.is_organization_owner(v_grant.organization_id) then
    raise exception 'platform_access: forbidden' using errcode = '42501';
  end if;
  -- 답 없이 시간이 지난 요청 — 정리 작업이 아직이어도(시각), 이미 닫았어도(expired · 결정된 적 없음) 같은 코드.
  if public.platform_access_request_lapsed(v_grant.status, v_grant.requested_at)
     or (v_grant.status = 'expired' and v_grant.decided_at is null) then
    raise exception 'platform_access: request has lapsed' using errcode = 'PA410';
  end if;
  if v_grant.status not in ('requested', 'approved') then
    raise exception 'platform_access: request is not open' using errcode = '22023';
  end if;

  v_before := v_grant.status;
  update public.platform_access_grants g
     set status = 'revoked', revoked_at = now(), revoked_by = v_uid
   where g.id = grant_id
  returning * into v_grant;
  perform public.platform_access_log(v_grant, 'platform_access.closed', v_uid, v_by_operator, v_before, 'revoked');
  return v_grant.status;
end;
$function$;

revoke all on function public.request_platform_access(uuid, text, integer) from public, anon;
grant execute on function public.request_platform_access(uuid, text, integer) to authenticated;
revoke all on function public.decide_platform_access(uuid, boolean, text) from public, anon;
grant execute on function public.decide_platform_access(uuid, boolean, text) to authenticated;
revoke all on function public.revoke_platform_access(uuid) from public, anon;
grant execute on function public.revoke_platform_access(uuid) to authenticated;

-- 6) 목록 두 개 — display_status 만 바뀐다 -------------------------------------------------------------------
create or replace function public.ops_list_my_access_grants()
returns table (
  grant_id uuid,
  organization_id uuid,
  organization_name text,
  status text,
  display_status text,
  reason text,
  duration_hours integer,
  requested_at timestamptz,
  decided_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  decision_note text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not (select public.is_platform_admin()) then
    raise exception 'ops: forbidden' using errcode = '42501';
  end if;
  return query
    select g.id, g.organization_id, o.name, g.status,
           case
             when (g.status = 'approved' and g.expires_at <= now())
               or public.platform_access_request_lapsed(g.status, g.requested_at) then 'expired'
             else g.status
           end,
           g.reason, g.duration_hours::integer, g.requested_at, g.decided_at, g.expires_at, g.revoked_at, g.decision_note
    from public.platform_access_grants g
    join public.organizations o on o.id = g.organization_id
    where g.operator_user_id = (select auth.uid())
    order by g.requested_at desc
    limit 200;
end;
$function$;

create or replace function public.org_support_access_grants(p_org uuid)
returns table (
  grant_id uuid,
  operator_name text,
  status text,
  display_status text,
  reason text,
  duration_hours integer,
  requested_at timestamptz,
  decided_at timestamptz,
  decided_by_name text,
  expires_at timestamptz,
  revoked_at timestamptz,
  decision_note text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if p_org is null or not public.is_organization_owner(p_org) then
    raise exception 'platform_access: forbidden' using errcode = '42501';
  end if;
  return query
    select g.id, op.name, g.status,
           case
             when (g.status = 'approved' and g.expires_at <= now())
               or public.platform_access_request_lapsed(g.status, g.requested_at) then 'expired'
             else g.status
           end,
           g.reason, g.duration_hours::integer, g.requested_at, g.decided_at, dp.name, g.expires_at, g.revoked_at, g.decision_note
    from public.platform_access_grants g
    left join public.profiles op on op.id = g.operator_user_id
    left join public.profiles dp on dp.id = g.decided_by
    where g.organization_id = p_org
    order by g.requested_at desc
    limit 200;
end;
$function$;

revoke all on function public.ops_list_my_access_grants() from public, anon;
grant execute on function public.ops_list_my_access_grants() to authenticated;
revoke all on function public.org_support_access_grants(uuid) from public, anon;
grant execute on function public.org_support_access_grants(uuid) to authenticated;

-- 7) 크론 — 10분마다(지운 뒤 다시 건다) · 이미 쌓인 오래된 요청은 지금 닫는다 -------------------------------------------------
do $$
begin
  if exists (select 1 from cron.job where jobname = 'platform-access-close-lapsed') then
    perform cron.unschedule('platform-access-close-lapsed');
  end if;
  perform cron.schedule('platform-access-close-lapsed', '4-59/10 * * * *', 'select public.platform_access_close_lapsed_requests()');
end;
$$;

select public.platform_access_close_lapsed_requests();
