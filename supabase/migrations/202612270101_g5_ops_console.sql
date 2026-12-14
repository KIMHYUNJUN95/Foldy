-- 0-G G5 DB — 운영자 콘솔(/ops) · 회사 쪽 「Foldy 지원 접근」 승인 (2026-12-14).
-- 근거: docs/engineering/17-appendix/17e-0G.md §6-1 ~ §6-4 · §8(② · ④ · ⑤) · §9 「G5 DB」 · R6.
--
-- 하는 것
--   1) platform_access_grants 에 두 칸
--      duration_hours smallint not null default 4 (1~24) — 요청할 때 운영자가 고르는 기간. 승인 시각부터 센다.
--      decision_note text (500자 이하) — 회사 어드민이 승인 · 거절할 때 남기는 한 줄(거절 이유).
--      기존 줄은 4 로 채워진다(기존 24시간 승인 줄의 expires_at 은 그대로 — 표시만 4 로 보임, 판정은 expires_at 으로).
--   2) request_platform_access(target_organization_id, access_reason, p_duration_hours default 4)
--      예전 (uuid, text) 를 지우고 다시 만든다(같은 이름 두 개면 PostgREST 가 고르지 못함). 예전 호출(인자 둘)은 기본 4 로 그대로 동작.
--      기간이 null · 1~24 밖이면 22023. 나머지(42501 · 이유 1~500 · P0002 · PA429 · 열린 줄 하나 23505 · 기록)는 그대로.
--   3) decide_platform_access(grant_id, approve, p_note default null)
--      승인 → expires_at = now() + duration_hours 시간(승인 시각부터). 거절 · 승인 모두 note 를 decision_note 에(앞뒤 공백 지움 · 빈 글은 null · 500자 넘으면 22023).
--      승인자 판정은 그대로 — is_organization_owner(그 회사 활성 어드민 단계 · 활성 운영자 아님) AND 요청한 운영자 본인 아님.
--   4) platform_access_log — audit_logs 한 줄은 그대로, metadata 에 duration_hours · has_note(유무만 — 글은 넣지 않는다) 추가. DB 에 한국어 없음.
--   5) 운영자 · 회사 쪽 읽기 함수 2개 + 운영자 쓰기 함수 2개(모두 security definer · search_path '' · anon 실행 없음 · authenticated 만, 안에서 판정)
--      ops_list_my_access_grants()                       — 부른 운영자 본인 요청만(회사 이름 · 상태 · 표시 상태 · 시각 · 기간 · 거절 이유).
--                                                          표시 상태 display_status: approved 인데 expires_at ≤ now() 면 'expired'.
--      org_support_access_grants(p_org)                   — 그 회사 어드민(is_organization_owner)만. 운영자 이름만(이메일 없음) · 결정한 사람 이름.
--      ops_set_organization_feature(p_org, p_feature, p_enabled) — 활성 운영자만(42501). organization_features upsert + audit_logs 한 줄
--                                                          (그 회사 · feature 'settings' · action 'organization_feature.update' · metadata.actor_kind 'foldy_support' · 이전값/새값).
--                                                          반환 'updated' | 'unchanged'.
--      ops_set_organization_locale(p_org, p_timezone, p_currency) — 활성 운영자만(42501). guard_org_locale_change 트리거는 definer 안에서
--                                                          current_user = 함수 주인이라 통과하므로(그 트리거 주석) 이 함수가 is_platform_admin() 을 직접 본다.
--                                                          시간대는 pg_timezone_names(트리거 assert_valid_timezone 도 다시 봄) · 통화 ^[A-Z]{3}$ 아니면 22023.
--                                                          audit_logs 한 줄(action 'organization_locale.update'). 반환 'updated' | 'unchanged'.
--      회사 이름 바꾸기는 서버 액션(service role). 지우기는 ops_delete_empty_organization(p_org) — 활성 운영자만(42501), 회사 줄을 잠그고
--                                                          멤버십 0 일 때만 지운다(세기 → 지우기 틈 없음). 반환 'deleted' | 'org_not_empty' | 'not_found'.
--   6) R6 — beds24_sync_locks 정책 둘 다 삭제(「platform admins can manage sync locks」 ALL · 「platform admins can read sync locks」 SELECT)
--      + anon · authenticated 표 권한 회수. 운영자가 grant 없이 모든 회사의 동기화 잠금 · 쿨다운 · 크레딧 줄(연결 id · metadata)을 읽고
--      바꾸던 회사 간 통과였다. 앱은 모두 service role 로 읽고 쓴다(src/lib/beds24/sync-locks.ts · account-credit.ts · reviews-sync-manual.ts ·
--      price-job-worker.ts · credit-usage-read.ts — 부르는 곳 모두 getSupabaseServiceClient). → 정책 0 · RLS 켜짐 = service role 만(beds24_webhook_events 와 같음).
--
-- 되돌리기(새 마이그레이션으로 — 앱을 먼저 되돌린다):
--   drop function public.ops_list_my_access_grants(); drop function public.org_support_access_grants(uuid);
--   drop function public.ops_set_organization_feature(uuid, text, boolean); drop function public.ops_set_organization_locale(uuid, text, text);
--   drop function public.ops_delete_empty_organization(uuid);
--   request_platform_access(uuid, text, integer) · decide_platform_access(uuid, boolean, text) 를 지우고 202612100101 의 (uuid, text) · (uuid, boolean)
--   본문 · 권한으로 다시 만든다. platform_access_log 본문도 202612100101 로. 칸 두 개는 마지막에 drop column(값은 사라진다).
--   beds24_sync_locks 정책은 되살리지 않는다(회사 간 통과가 다시 열린다).

begin;
set local lock_timeout = '5s';

-- 1) 칸 ---------------------------------------------------------------------------------------------
alter table public.platform_access_grants
  add column if not exists duration_hours smallint not null default 4,
  add column if not exists decision_note text;

alter table public.platform_access_grants
  drop constraint if exists platform_access_grants_duration_range;
alter table public.platform_access_grants
  add constraint platform_access_grants_duration_range check (duration_hours between 1 and 24);
alter table public.platform_access_grants
  drop constraint if exists platform_access_grants_decision_note_len;
alter table public.platform_access_grants
  add constraint platform_access_grants_decision_note_len check (decision_note is null or char_length(decision_note) <= 500);

comment on column public.platform_access_grants.duration_hours is
  'G5: access length chosen at request time (1-24 hours). Counted from approval: expires_at = decided_at + duration_hours.';
comment on column public.platform_access_grants.decision_note is
  'G5: optional note from the approving organization admin (e.g. rejection reason). Max 500 chars.';

-- 2) 기록 도우미 — metadata 에 duration_hours · has_note ----------------------------------------------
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
    v_actor_name, -- null 이면 트리거가 프로필 이름으로 채운다(어드민의 승인 · 거절 · 닫기).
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
      'duration_hours', p_grant.duration_hours,
      'has_note', p_grant.decision_note is not null,
      'target_kind', 'foldy_support'
    ) || case when p_by_operator then jsonb_build_object('actor_kind', 'foldy_support') else '{}'::jsonb end
  );
end;
$function$;

revoke all on function public.platform_access_log(public.platform_access_grants, text, uuid, boolean, text, text)
  from public, anon, authenticated;

-- 3) 요청 — 기간 인자 ---------------------------------------------------------------------------------
drop function if exists public.request_platform_access(uuid, text);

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
  if not exists (select 1 from public.organizations o where o.id = target_organization_id) then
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

-- 4) 결정 — 승인 = 승인 시각 + duration_hours · 메모 -------------------------------------------------
drop function if exists public.decide_platform_access(uuid, boolean);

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

  select * into v_grant from public.platform_access_grants g where g.id = grant_id for update;
  -- 없는 줄과 남의 회사 줄을 구분하지 않는다(존재 여부를 알려 주지 않음).
  -- 승인자 = 그 회사 활성 어드민 단계 · 활성 운영자 아님(is_organization_owner) · 요청한 운영자 본인 아님.
  if not found
     or v_grant.operator_user_id = v_uid
     or not public.is_organization_owner(v_grant.organization_id) then
    raise exception 'platform_access: forbidden' using errcode = '42501';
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

revoke all on function public.request_platform_access(uuid, text, integer) from public, anon;
grant execute on function public.request_platform_access(uuid, text, integer) to authenticated;
revoke all on function public.decide_platform_access(uuid, boolean, text) from public, anon;
grant execute on function public.decide_platform_access(uuid, boolean, text) to authenticated;

-- 5) 읽기 함수 ------------------------------------------------------------------------------------------
-- 운영자 본인 요청 목록(⑤ 「내 요청 상태」).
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
           case when g.status = 'approved' and g.expires_at <= now() then 'expired' else g.status end,
           g.reason, g.duration_hours::integer, g.requested_at, g.decided_at, g.expires_at, g.revoked_at, g.decision_note
    from public.platform_access_grants g
    join public.organizations o on o.id = g.organization_id
    where g.operator_user_id = (select auth.uid())
    order by g.requested_at desc
    limit 200;
end;
$function$;

-- 회사 쪽 「Foldy 지원 접근」 목록 — 그 회사 어드민만. 운영자는 이름만(이메일 · 연락처 없음).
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
           case when g.status = 'approved' and g.expires_at <= now() then 'expired' else g.status end,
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

-- 6) 운영자 쓰기 함수 -------------------------------------------------------------------------------------
-- ② 회사별 기능 켜기/끄기.
create or replace function public.ops_set_organization_feature(p_org uuid, p_feature text, p_enabled boolean)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := (select auth.uid());
  v_before boolean;
  v_name text;
begin
  if v_uid is null or not public.is_platform_admin() then
    raise exception 'ops: forbidden' using errcode = '42501';
  end if;
  if p_enabled is null or p_feature is null then
    raise exception 'ops: feature and enabled are required' using errcode = '22023';
  end if;
  -- 조직 행을 잠가 같은 회사 · 같은 기능을 동시에 바꿀 때 기록 순서가 섞이지 않게 한다.
  perform 1 from public.organizations o where o.id = p_org for no key update;
  if not found then
    raise exception 'ops: organization not found' using errcode = 'P0002';
  end if;

  select f.enabled into v_before
  from public.organization_features f
  where f.organization_id = p_org and f.feature_key = p_feature;

  -- 행이 없으면 등록부 기본값 = 꺼짐. 같은 값이면 쓰지 않고 기록도 남기지 않는다.
  if v_before is not null and v_before = p_enabled then
    return 'unchanged';
  end if;

  -- 모르는 키는 표의 check 제약(organization_features_key_known)이 23514 로 막는다.
  insert into public.organization_features (organization_id, feature_key, enabled, updated_by)
  values (p_org, p_feature, p_enabled, v_uid)
  on conflict (organization_id, feature_key) do update
    set enabled = excluded.enabled, updated_by = excluded.updated_by;

  select p.name into v_name from public.profiles p where p.id = v_uid;
  insert into public.audit_logs (
    organization_id, actor_user_id, actor_name, action, feature, target_type, target_id, target_label, changes, metadata
  ) values (
    p_org,
    v_uid,
    coalesce(v_name, ''),
    'organization_feature.update',
    'settings',
    'organization_feature',
    p_org,
    p_feature,
    jsonb_build_array(jsonb_build_object('field', 'enabled', 'before', v_before, 'after', p_enabled)),
    jsonb_build_object('feature_key', p_feature, 'before', v_before, 'after', p_enabled, 'actor_kind', 'foldy_support')
  );
  return 'updated';
end;
$function$;

-- ④ 시간대 · 통화. guard_org_locale_change 는 definer 안에서 current_user 로 통과하므로 위에서 운영자 확인을 직접 한다.
create or replace function public.ops_set_organization_locale(p_org uuid, p_timezone text, p_currency text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := (select auth.uid());
  v_tz text := btrim(coalesce(p_timezone, ''));
  v_cur text := upper(btrim(coalesce(p_currency, '')));
  v_old_tz text;
  v_old_cur text;
  v_name text;
  v_changes jsonb := '[]'::jsonb;
begin
  if v_uid is null or not public.is_platform_admin() then
    raise exception 'ops: forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names t where t.name = v_tz) then
    raise exception 'ops: invalid timezone' using errcode = '22023';
  end if;
  if v_cur !~ '^[A-Z]{3}$' then
    raise exception 'ops: invalid currency code' using errcode = '22023';
  end if;

  select o.timezone, o.currency_code into v_old_tz, v_old_cur
  from public.organizations o where o.id = p_org for no key update;
  if not found then
    raise exception 'ops: organization not found' using errcode = 'P0002';
  end if;

  if v_old_tz = v_tz and v_old_cur = v_cur then
    return 'unchanged';
  end if;

  -- 트리거 organizations_guard_locale_change · organizations_assert_valid_timezone 를 그대로 지난다.
  update public.organizations o set timezone = v_tz, currency_code = v_cur where o.id = p_org;

  if v_old_tz is distinct from v_tz then
    v_changes := v_changes || jsonb_build_array(jsonb_build_object('field', 'timezone', 'before', v_old_tz, 'after', v_tz));
  end if;
  if v_old_cur is distinct from v_cur then
    v_changes := v_changes || jsonb_build_array(jsonb_build_object('field', 'currency_code', 'before', v_old_cur, 'after', v_cur));
  end if;

  select p.name into v_name from public.profiles p where p.id = v_uid;
  insert into public.audit_logs (
    organization_id, actor_user_id, actor_name, action, feature, target_type, target_id, target_label, changes, metadata
  ) values (
    p_org,
    v_uid,
    coalesce(v_name, ''),
    'organization_locale.update',
    'settings',
    'organization',
    p_org,
    null,
    v_changes,
    jsonb_build_object(
      'timezone_before', v_old_tz, 'timezone_after', v_tz,
      'currency_before', v_old_cur, 'currency_after', v_cur,
      'actor_kind', 'foldy_support'
    )
  );
  return 'updated';
end;
$function$;

revoke all on function public.ops_set_organization_feature(uuid, text, boolean) from public, anon;
grant execute on function public.ops_set_organization_feature(uuid, text, boolean) to authenticated;
revoke all on function public.ops_set_organization_locale(uuid, text, text) from public, anon;
grant execute on function public.ops_set_organization_locale(uuid, text, text) to authenticated;

-- 7) 빈 회사 지우기 — 세기와 지우기를 한 거래로(사이에 멤버십이 들어오면 CASCADE 로 조용히 사라지던 틈을 닫는다) -----------------
-- 회사 줄을 먼저 FOR UPDATE 로 잠근다: 진행 중인 멤버십 추가(FK 의 KEY SHARE)는 끝날 때까지 기다리고, 그 뒤 추가는 이 거래가 끝난 뒤
-- FK 검사에서 실패한다. 그 다음 문장(새 스냅샷)에서 멤버십 수를 본다. 반환 'deleted' | 'org_not_empty' | 'not_found'.
create or replace function public.ops_delete_empty_organization(p_org uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not public.is_platform_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform 1 from public.organizations o where o.id = p_org for update;
  if not found then
    return 'not_found';
  end if;
  if exists (select 1 from public.memberships m where m.organization_id = p_org) then
    return 'org_not_empty';
  end if;
  delete from public.organizations o where o.id = p_org;
  return 'deleted';
end;
$function$;

revoke all on function public.ops_delete_empty_organization(uuid) from public, anon;
grant execute on function public.ops_delete_empty_organization(uuid) to authenticated;

-- 8) R6 — beds24_sync_locks 운영자 회사 간 통과 삭제 ------------------------------------------------------
drop policy if exists "platform admins can manage sync locks" on public.beds24_sync_locks;
drop policy if exists "platform admins can read sync locks" on public.beds24_sync_locks;
revoke all on public.beds24_sync_locks from anon, authenticated;
grant all on public.beds24_sync_locks to service_role;

commit;
