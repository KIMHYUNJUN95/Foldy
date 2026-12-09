-- 0-G G3 1/5 — 비상 접근(break-glass) 표 · 함수 · 활동 로그 기능 (2026-12-10).
-- 근거: docs/engineering/17-appendix/17e-0G.md §6-1 ~ §6-3 · §12.
--
-- 만드는 것
--   1) 표 platform_access_grants — 운영자가 회사 데이터를 「읽기만」 보려면 그 회사 owner 의 승인을 받는다(최대 24시간).
--      직접 INSERT/UPDATE/DELETE 권한 없음 — 아래 SECURITY DEFINER 함수로만 바뀐다.
--      RLS SELECT: 요청한 운영자 본인 + 그 회사 owner(is_organization_owner — owner 역할만, 전무 아님. 17e G-D2 · §6-1).
--      owner 는 자기가 owner 인 회사의 줄만 본다(여러 회사 owner 면 그 회사들 줄만).
--   2) 함수
--      request_platform_access(org, reason)  — 활성 운영자만. 이유 1~500자. 열린 줄(요청 · 승인)은 운영자 · 회사마다 하나.
--                                             운영자 × 회사 24시간 안 5번까지 — 넘으면 errcode 'PA429'.
--      is_organization_owner(org)            — 로그인한 사람이 그 회사의 활성 owner 인지(전무 · 다른 역할 아님). 승인자 판정.
--      decide_platform_access(id, approve)   — 그 회사 owner 만(전무 아님 · 요청한 운영자 본인은 안 됨). 승인 = 지금부터 24시간.
--      revoke_platform_access(id)            — 그 회사 owner(전무 아님) 또는 요청한 운영자 본인. 요청 중 · 승인 줄을 닫는다.
--      has_platform_access(org)              — 활성 운영자 AND 승인 AND now() < expires_at AND 닫히지 않음(시각 비교 — 크론 없음).
--      platform_access_organization_ids()    — 위 조건을 만족하는 회사 목록(selected_organization_ids · 확인 스크립트가 씀).
--      만료는 시각 비교로 바로 닫힌다. status 'expired' 는 표시용 — 그 운영자가 같은 회사에 새로 요청할 때 바꾸고 기록한다.
--   3) 활동 로그 기능 'platform_access'(보관 staff 2년 · 민감 아님 — 그 회사 활동 로그 권한자가 봄). 바뀔 때마다 한 줄:
--      platform_access.requested · approved · rejected · closed · expired. DB 에는 한국어를 넣지 않는다 —
--      actor_name · target_label = 운영자 이름만, metadata.target_kind = 'foldy_support'(대상은 늘 운영자),
--      운영자가 한 일(요청 · 운영자 닫기)은 metadata.actor_kind = 'foldy_support'. 「Foldy 운영팀 · 이름」은 화면 i18n 이 붙인다.
--   4) audit_logs 읽기 정책 하나 더 — 운영자는 「자기 요청(grant) 의 platform_access 줄」만(17e §6-3, 회사 활동 로그 전체는 못 봄).
--   5) selected_organization_ids: 비상 접근 중인 회사를 더한다 — 0-F RESTRICTIVE 15개가 그 회사 SELECT 를 막지 않게.
--      쓰기는 PERMISSIVE 쓰기 정책에 갈래가 없어서 그대로 막힌다.
--
-- 되돌리기(새 마이그레이션으로): 0102~0105 를 먼저 되돌린 뒤 audit_logs 정책
--   "platform access requesters read own grant logs" · 함수 6개 · 표를 지우고, selected_organization_ids 를
--   202612090101 의 정의로 다시 만든다. activity_log_feature_policies 의 'platform_access' 줄은 audit_logs 줄이 남아 있으면 지우지 않는다.

begin;
set local lock_timeout = '5s';

-- 1) 표 ----------------------------------------------------------------------------------------------
create table if not exists public.platform_access_grants (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  operator_user_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null,
  status text not null default 'requested',
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references public.profiles(id) on delete set null,
  expires_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid references public.profiles(id) on delete set null,
  constraint platform_access_grants_reason_len check (char_length(btrim(reason)) between 1 and 500),
  constraint platform_access_grants_status_check
    check (status in ('requested', 'approved', 'denied', 'revoked', 'expired')),
  -- 기본 · 최대 24시간(승인 시각부터).
  constraint platform_access_grants_expiry_max
    check (expires_at is null or (decided_at is not null and expires_at <= decided_at + interval '24 hours')),
  constraint platform_access_grants_approved_shape
    check (status <> 'approved' or (decided_at is not null and decided_by is not null and expires_at is not null))
);

comment on table public.platform_access_grants is
  '0-G G3 break-glass: a platform operator may read one organization for up to 24 hours after its owner approves. Changes only through the *_platform_access functions.';

-- 한 운영자 · 한 회사에 열린(요청 · 승인) 줄은 하나.
create unique index if not exists platform_access_grants_one_open_idx
  on public.platform_access_grants (operator_user_id, organization_id)
  where status in ('requested', 'approved');
-- owner 의 「우리 회사 요청 목록」.
create index if not exists platform_access_grants_org_requested_idx
  on public.platform_access_grants (organization_id, requested_at desc);

alter table public.platform_access_grants enable row level security;

revoke all on public.platform_access_grants from anon;
revoke insert, update, delete, truncate on public.platform_access_grants from anon, authenticated;
revoke trigger, references on public.platform_access_grants from authenticated, anon;
grant select on public.platform_access_grants to authenticated;

-- 승인자 판정 — 그 회사의 활성 owner 만(has_org_role 의 owner 는 전무도 통과시켜서 따로 둔다).
create or replace function public.is_organization_owner(target_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.memberships m
    where m.organization_id = target_organization_id
      and m.user_id = (select auth.uid())
      and m.status = 'active'
      and m.role = 'owner'
  );
$function$;

drop policy if exists "platform access grants: operator or owner can read" on public.platform_access_grants;
create policy "platform access grants: operator or owner can read" on public.platform_access_grants
  as permissive for select to authenticated
  using (
    operator_user_id = (select auth.uid())
    or public.is_organization_owner(organization_id)
  );

-- 2) 판정 함수 ---------------------------------------------------------------------------------------
create or replace function public.has_platform_access(target_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select target_organization_id is not null
    and public.is_platform_admin()
    and exists (
      select 1
      from public.platform_access_grants g
      where g.organization_id = target_organization_id
        and g.operator_user_id = auth.uid()
        and g.status = 'approved'
        and g.revoked_at is null
        and now() < g.expires_at
    );
$function$;

create or replace function public.platform_access_organization_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(array_agg(distinct g.organization_id), '{}'::uuid[])
  from public.platform_access_grants g
  where public.is_platform_admin()
    and g.operator_user_id = auth.uid()
    and g.status = 'approved'
    and g.revoked_at is null
    and now() < g.expires_at;
$function$;

-- 3) 활동 로그 ----------------------------------------------------------------------------------------
insert into public.activity_log_feature_policies (feature, retention_class, required_capability) values
  ('platform_access', 'staff', null)
on conflict (feature) do update set
  retention_class = excluded.retention_class,
  required_capability = excluded.required_capability;

-- 한 줄 쓰기(함수 안에서만 — 아무 역할도 직접 부르지 못함).
create or replace function public.platform_access_log(
  p_grant public.platform_access_grants,
  p_action text,
  p_actor uuid,
  p_by_operator boolean,
  p_before text,
  p_after text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_actor_name text;
  v_operator_name text;
begin
  select p.name into v_operator_name from public.profiles p where p.id = p_grant.operator_user_id;
  if p_by_operator then
    v_actor_name := coalesce(v_operator_name, '');
  end if;

  insert into public.audit_logs (
    organization_id, actor_user_id, actor_name, action, feature, target_type, target_id, target_label, changes, metadata
  ) values (
    p_grant.organization_id,
    p_actor,
    v_actor_name, -- null 이면 트리거가 프로필 이름으로 채운다(owner 의 승인 · 거절 · 닫기).
    p_action,
    'platform_access',
    'platform_access_grant',
    p_grant.id,
    coalesce(v_operator_name, ''),
    case when p_before is distinct from p_after
      then jsonb_build_array(jsonb_build_object('field', 'status', 'before', p_before, 'after', p_after))
      else '[]'::jsonb end,
    jsonb_build_object(
      'reason', p_grant.reason,
      'operator_user_id', p_grant.operator_user_id,
      'expires_at', p_grant.expires_at,
      'target_kind', 'foldy_support'
    ) || case when p_by_operator then jsonb_build_object('actor_kind', 'foldy_support') else '{}'::jsonb end
  );
end;
$function$;

-- 4) 바꾸는 함수 3개 ---------------------------------------------------------------------------------
create or replace function public.request_platform_access(target_organization_id uuid, access_reason text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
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
  if not exists (select 1 from public.organizations o where o.id = target_organization_id) then
    raise exception 'platform_access: organization not found' using errcode = 'P0002';
  end if;
  -- Anti-spam: at most 5 requests per (operator, organization) in the last 24 hours.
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

  if exists (
    select 1 from public.platform_access_grants g
    where g.operator_user_id = v_uid
      and g.organization_id = target_organization_id
      and g.status in ('requested', 'approved')
  ) then
    raise exception 'platform_access: an open request already exists' using errcode = '23505';
  end if;

  insert into public.platform_access_grants (organization_id, operator_user_id, reason)
  values (target_organization_id, v_uid, v_reason)
  returning * into v_new;

  perform public.platform_access_log(v_new, 'platform_access.requested', v_uid, true, null, 'requested');
  return v_new.id;
end;
$function$;

create or replace function public.decide_platform_access(grant_id uuid, approve boolean)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_grant public.platform_access_grants;
begin
  if v_uid is null then
    raise exception 'platform_access: forbidden' using errcode = '42501';
  end if;

  select * into v_grant from public.platform_access_grants g where g.id = grant_id for update;
  -- 없는 줄과 남의 회사 줄을 구분하지 않는다(존재 여부를 알려 주지 않음).
  if not found
     or v_grant.operator_user_id = v_uid
     or not public.is_organization_owner(v_grant.organization_id) then
    raise exception 'platform_access: forbidden' using errcode = '42501';
  end if;
  if v_grant.status <> 'requested' then
    raise exception 'platform_access: request is not pending' using errcode = '22023';
  end if;

  if approve then
    update public.platform_access_grants g
       set status = 'approved', decided_at = now(), decided_by = v_uid, expires_at = now() + interval '24 hours'
     where g.id = grant_id
    returning * into v_grant;
    perform public.platform_access_log(v_grant, 'platform_access.approved', v_uid, false, 'requested', 'approved');
  else
    update public.platform_access_grants g
       set status = 'denied', decided_at = now(), decided_by = v_uid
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

  select * into v_grant from public.platform_access_grants g where g.id = grant_id for update;
  if not found then
    raise exception 'platform_access: forbidden' using errcode = '42501';
  end if;
  v_by_operator := v_grant.operator_user_id = v_uid;
  if not v_by_operator
     and not public.is_organization_owner(v_grant.organization_id) then
    raise exception 'platform_access: forbidden' using errcode = '42501';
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

-- 실행 권한: public · anon 회수, authenticated 만(쓰기 도우미는 아무도).
revoke all on function public.request_platform_access(uuid, text) from public, anon;
grant execute on function public.request_platform_access(uuid, text) to authenticated;
revoke all on function public.decide_platform_access(uuid, boolean) from public, anon;
grant execute on function public.decide_platform_access(uuid, boolean) to authenticated;
revoke all on function public.revoke_platform_access(uuid) from public, anon;
grant execute on function public.revoke_platform_access(uuid) to authenticated;
revoke all on function public.is_organization_owner(uuid) from public, anon;
grant execute on function public.is_organization_owner(uuid) to authenticated;
revoke all on function public.has_platform_access(uuid) from public, anon;
grant execute on function public.has_platform_access(uuid) to authenticated;
revoke all on function public.platform_access_organization_ids() from public, anon;
grant execute on function public.platform_access_organization_ids() to authenticated;
revoke all on function public.platform_access_log(public.platform_access_grants, text, uuid, boolean, text, text)
  from public, anon, authenticated;

-- 5) audit_logs — 운영자는 자기 요청 줄만 ------------------------------------------------------------
drop policy if exists "platform access requesters read own grant logs" on public.audit_logs;
create policy "platform access requesters read own grant logs" on public.audit_logs
  as permissive for select to authenticated
  using (
    feature = 'platform_access'
    and target_type = 'platform_access_grant'
    and exists (
      select 1 from public.platform_access_grants g
      where g.id = audit_logs.target_id
        and g.operator_user_id = (select auth.uid())
    )
  );

-- 6) selected_organization_ids — 비상 접근 회사를 더한다 ---------------------------------------------
create or replace function public.selected_organization_ids()
returns uuid[]
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_member uuid[] := public.current_user_active_organization_ids();
  v_access uuid[] := public.platform_access_organization_ids();
  v_raw text := public.selected_organization_header_raw();
  v_org uuid;
begin
  if v_raw is null then
    -- 머리말 없음 = 내 소속 + 비상 접근 중인 회사(읽기만 — 쓰기 정책엔 갈래가 없다).
    return array(select distinct x from unnest(v_member || v_access) as x);
  end if;

  -- uuid 변환 실패로 예외가 나지 않게 형식부터 본다('{invalid}' 도 여기서 닫힘).
  if v_raw !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return '{}'::uuid[];
  end if;
  v_org := v_raw::uuid;

  -- 0-G G3: 내 소속이거나 비상 접근 승인 중인 회사만(운영자라는 것만으로는 열리지 않음).
  if v_org = any (v_member) or v_org = any (v_access) then
    return array[v_org];
  end if;

  return '{}'::uuid[];
end;
$function$;

commit;
