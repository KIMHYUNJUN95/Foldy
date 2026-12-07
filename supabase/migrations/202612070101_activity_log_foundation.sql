-- 활동 로그(「로그」) 바닥 — audit_logs 를 넓혀 회사 안 모든 기록(직원 · 시스템)을 한 표에 (2026-12-07, 1단계).
--
-- 설계 · 결정: docs/product/57-activity-log.md · docs/planning/01-decision-log.md 2026-12-07 「활동 로그」.
--
-- 무엇을 하나
--   1) audit_logs 에 칸을 더한다: 누가(actor_kind · system_source · actor_name) · 기능(feature) · 대상 이름(target_label) ·
--      바뀐 값(changes) · 요약(summary) · 결과(result · error_code) · 민감 키(required_capability) · 보관(retention_class ·
--      expires_at) · IP · 기기(ip · user_agent) · 묶음 키(group_key).
--   2) 기능별 정책 표 activity_log_feature_policies — 앱 레지스트리 `src/config/activity-log-features.ts` 의 DB 사본.
--      (activity-log-model.test.ts 가 아래 시드와 레지스트리를 비교한다.)
--   3) 넣기 전 트리거 audit_logs_fill_defaults — SQL 함수가 쓰는 옛 방식 기록(근태 마감 RPC 등)도 기능 · 민감 키 · 보관 기간이
--      채워진다. 민감 키 · 보관 등급 · 만료 시각 · 시각은 **항상 DB 가 정한다**(쓰는 쪽이 보관을 늘리거나 민감 표시를 빼지 못한다).
--   4) 고칠 수 없음: 고치기 · 지우기 · 비우기를 트리거로 막고, anon · authenticated · service_role 의 쓰기 권한을 거둔다.
--      예외 셋 — ① 매일 정리 함수(purge_expired_activity_logs, 만료 줄만) ② 회사를 지울 때 그 회사 기록(cascade)
--      ③ 사람(profiles)을 지울 때 actor_user_id 만 null 로(이름은 actor_name 에 남는다).
--   5) 읽기 RLS: activity_log.view + (민감 줄이면) 그 기능 권한. ip · user_agent 는 authenticated 에 열 권한을 주지 않는다
--      (대표 · 개발자만 — 앱 서버가 service_role 로 읽고 역할을 보고 지운다).
--   6) 권한 키 activity_log.view 를 DB 사본에 넣는다(대표 · 전무 기본, 개인 부여 가능, 개발자 통과).
--   7) 매일 도쿄 04:50 만료 줄 정리(pg_cron).
--
-- 보관: money 7년 · staff 2년 · system 1년. 돈 기능(판매 캘린더 · 근태 · 시급 · 급여)은 사람 · 시스템 모두 money.
--
-- 되돌리기(사람이 직접 — 기록이 쌓인 뒤에는 칸을 지우면 기록 내용이 사라진다):
--   select cron.unschedule('activity-log-retention');
--   drop trigger audit_logs_immutable on public.audit_logs; drop trigger audit_logs_no_truncate on public.audit_logs;
--   drop trigger audit_logs_fill_defaults on public.audit_logs;
--   drop function public.purge_expired_activity_logs(integer); drop function public.audit_logs_guard_immutable();
--   drop function public.audit_logs_block_truncate(); drop function public.audit_logs_fill_defaults();
--   drop function public.activity_log_feature_for_action(text); drop table public.activity_log_feature_policies;
--   drop policy "activity log readers" on public.audit_logs;
--   create policy "platform admins can read audit logs" on public.audit_logs for select using (public.is_platform_admin());
--   alter table public.audit_logs drop constraint audit_logs_organization_id_fkey, add constraint audit_logs_organization_id_fkey
--     foreign key (organization_id) references public.organizations(id) on delete set null;
--   (새 칸은 남겨 둬도 옛 코드가 읽고 쓰는 데 문제없다.)
--   권한 키 줄: membership_permission_overrides · capability_roles · capability_policies 의 'activity_log.view'.
--
-- 적용 전(운영): 줄 수 확인 — 칸 채우기 UPDATE 여러 번 · 새 인덱스(concurrently 아님)가 한 트랜잭션에서 표를 잠근다.
--   select count(*) from public.audit_logs;  select count(*) from public.audit_logs where organization_id is null;
--
-- 확인 SQL(읽기만):
--   select feature, retention_class, count(*) from public.audit_logs group by 1, 2 order by 1;
--   select jobname, schedule from cron.job where jobname = 'activity-log-retention';  -- '50 19 * * *'

-- ── 1) 기능별 정책 표 ─────────────────────────────────────────────────────────────────────────
create table if not exists public.activity_log_feature_policies (
  feature text primary key,
  retention_class text not null check (retention_class in ('money', 'staff')),
  required_capability text
);

alter table public.activity_log_feature_policies enable row level security;
revoke all on public.activity_log_feature_policies from anon, authenticated;
grant select on public.activity_log_feature_policies to service_role;

insert into public.activity_log_feature_policies (feature, retention_class, required_capability) values
  ('users', 'staff', null),
  ('staff_documents', 'staff', 'staff_documents.view'),
  ('attendance', 'money', 'attendance.manage'),
  ('wages', 'money', 'wages.manage'),
  ('payroll', 'money', 'payroll.view'),
  ('linen', 'staff', null),
  ('daily_report', 'staff', null),
  ('sales_calendar', 'money', null),
  ('reservations', 'staff', null),
  ('guest_messages', 'staff', null),
  ('other', 'staff', null)
on conflict (feature) do update set
  retention_class = excluded.retention_class,
  required_capability = excluded.required_capability;

-- ── 2) 칸 넓히기 ──────────────────────────────────────────────────────────────────────────────
alter table public.audit_logs
  add column if not exists actor_kind text,
  add column if not exists actor_name text,
  add column if not exists system_source text,
  add column if not exists feature text,
  add column if not exists target_label text,
  add column if not exists changes jsonb not null default '[]'::jsonb,
  add column if not exists summary jsonb,
  add column if not exists result text,
  add column if not exists error_code text,
  add column if not exists required_capability text,
  add column if not exists retention_class text,
  add column if not exists expires_at timestamptz,
  add column if not exists ip inet,
  add column if not exists user_agent text,
  add column if not exists group_key text;

-- action → 기능. src/lib/activity-log-model.ts `legacyFeatureForAction` 과 같은 규칙.
create or replace function public.activity_log_feature_for_action(p_action text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_action like 'member.%' or p_action like 'invite.%' or p_action like 'organization.%' then 'users'
    when p_action like 'hourly\_rate\_%' or p_action like 'employment\_type\_%' then 'wages'
    when p_action like 'attendance\_%' then 'attendance'
    when p_action like 'payroll\_%' or p_action like 'org\_payroll\_%' then 'payroll'
    when p_action like 'linen\_%' then 'linen'
    when p_action like 'task\_daily\_report\_%' then 'daily_report'
    else 'other'
  end
$$;

-- 옛 줄 채우기(고칠 수 없음 트리거보다 먼저).
update public.audit_logs a
   set actor_kind = case when a.actor_user_id is null then 'system' else 'user' end,
       feature = public.activity_log_feature_for_action(a.action),
       result = 'succeeded'
 where a.feature is null;

update public.audit_logs a
   set actor_name = p.name
  from public.profiles p
 where p.id = a.actor_user_id
   and a.actor_name is null;

update public.audit_logs a
   set required_capability = pol.required_capability,
       retention_class = case when pol.retention_class = 'money' then 'money'
                              when a.actor_kind = 'system' then 'system' else 'staff' end
  from public.activity_log_feature_policies pol
 where pol.feature = a.feature
   and a.retention_class is null;

update public.audit_logs a
   set expires_at = a.created_at + case a.retention_class
                                     when 'money' then interval '7 years'
                                     when 'staff' then interval '2 years'
                                     else interval '1 year' end
 where a.expires_at is null;

alter table public.audit_logs
  alter column actor_kind set not null,
  alter column feature set not null,
  alter column result set not null,
  alter column result set default 'succeeded',
  alter column retention_class set not null,
  alter column expires_at set not null,
  add constraint audit_logs_actor_kind_check check (actor_kind in ('user', 'system')),
  add constraint audit_logs_result_check check (result in ('succeeded', 'failed')),
  add constraint audit_logs_retention_class_check check (retention_class in ('money', 'staff', 'system')),
  add constraint audit_logs_changes_is_array check (jsonb_typeof(changes) = 'array'),
  add constraint audit_logs_user_agent_len check (user_agent is null or char_length(user_agent) <= 512);
-- 새 줄은 회사가 꼭 있다 — CHECK 가 아니라 넣기 전 트리거가 막는다. CHECK(not valid 라도)는 옛 회사 없는 줄이 사람 삭제
-- (actor_user_id set null)로 고쳐질 때 다시 검사돼 사람 · 로그인 계정 삭제 전체를 되돌린다.

-- 회사를 지우면 그 회사 기록도 같이 지운다(고칠 수 없는 기록에 null 을 쓰지 않으려고).
alter table public.audit_logs
  drop constraint if exists audit_logs_organization_id_fkey,
  add constraint audit_logs_organization_id_fkey
    foreign key (organization_id) references public.organizations(id) on delete cascade;

-- ── 3) 넣기 전 기본값 ─────────────────────────────────────────────────────────────────────────
create or replace function public.audit_logs_fill_defaults()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_policy public.activity_log_feature_policies%rowtype;
  v_action_policy public.activity_log_feature_policies%rowtype;
begin
  if new.organization_id is null then
    raise exception 'audit_logs.organization_id is required' using errcode = '23502';
  end if;
  new.created_at := now();
  -- 누가는 actor_user_id 로만 정한다(쓰는 쪽 값을 믿지 않음).
  new.actor_kind := case when new.actor_user_id is null then 'system' else 'user' end;
  if new.actor_kind = 'user' then
    new.system_source := null;
  end if;
  new.feature := coalesce(new.feature, public.activity_log_feature_for_action(new.action));

  select * into v_policy from public.activity_log_feature_policies where feature = new.feature;
  if not found then
    new.feature := 'other';
    select * into v_policy from public.activity_log_feature_policies where feature = 'other';
  end if;
  -- 민감 · 보관은 쓰는 쪽의 feature 만 믿지 않는다 — action 으로 찾은 기능 정책과 더 엄한 쪽.
  select * into v_action_policy from public.activity_log_feature_policies
   where feature = public.activity_log_feature_for_action(new.action);

  new.required_capability := coalesce(v_action_policy.required_capability, v_policy.required_capability);
  new.retention_class := case when v_policy.retention_class = 'money' or v_action_policy.retention_class = 'money' then 'money'
                              when new.actor_kind = 'system' then 'system' else 'staff' end;
  new.expires_at := new.created_at + case new.retention_class
                                       when 'money' then interval '7 years'
                                       when 'staff' then interval '2 years'
                                       else interval '1 year' end;
  new.result := coalesce(new.result, 'succeeded');
  new.changes := coalesce(new.changes, '[]'::jsonb);

  if new.actor_name is null and new.actor_user_id is not null then
    select p.name into new.actor_name from public.profiles p where p.id = new.actor_user_id;
  end if;
  return new;
end;
$$;

revoke all on function public.audit_logs_fill_defaults() from public, anon, authenticated;

drop trigger if exists audit_logs_fill_defaults on public.audit_logs;
create trigger audit_logs_fill_defaults
  before insert on public.audit_logs
  for each row execute function public.audit_logs_fill_defaults();

-- ── 4) 고칠 수 없음 ──────────────────────────────────────────────────────────────────────────
create or replace function public.audit_logs_guard_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    -- 매일 정리 함수(만료 줄만 지운다).
    if current_setting('foldy.activity_log_purge', true) = 'on' and old.expires_at < now() then
      return old;
    end if;
    -- 회사를 지울 때(cascade — 부모 줄은 이미 없다).
    if old.organization_id is not null
       and not exists (select 1 from public.organizations o where o.id = old.organization_id) then
      return old;
    end if;
    raise exception 'audit_logs rows are immutable' using errcode = '42501';
  end if;

  -- UPDATE: 사람을 지울 때(on delete set null) actor_user_id 만 null 이 되는 경우.
  if new.actor_user_id is null and old.actor_user_id is not null
     and (to_jsonb(new) - 'actor_user_id') = (to_jsonb(old) - 'actor_user_id') then
    return new;
  end if;
  raise exception 'audit_logs rows are immutable' using errcode = '42501';
end;
$$;

revoke all on function public.audit_logs_guard_immutable() from public, anon, authenticated;

drop trigger if exists audit_logs_immutable on public.audit_logs;
create trigger audit_logs_immutable
  before update or delete on public.audit_logs
  for each row execute function public.audit_logs_guard_immutable();

create or replace function public.audit_logs_block_truncate()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit_logs cannot be truncated' using errcode = '42501';
end;
$$;

revoke all on function public.audit_logs_block_truncate() from public, anon, authenticated;

drop trigger if exists audit_logs_no_truncate on public.audit_logs;
create trigger audit_logs_no_truncate
  before truncate on public.audit_logs
  for each statement execute function public.audit_logs_block_truncate();

-- 쓰기는 service_role 의 넣기만. 읽기: service_role 전체 · authenticated 는 ip · user_agent 를 뺀 칸만(RLS 가 줄을 거른다).
revoke all on public.audit_logs from anon, authenticated;
revoke update, delete, truncate, references, trigger on public.audit_logs from service_role;
grant select, insert on public.audit_logs to service_role;
grant select (
  id, organization_id, actor_user_id, action, target_type, target_id, metadata, created_at,
  actor_kind, actor_name, system_source, feature, target_label, changes, summary, result, error_code,
  required_capability, retention_class, expires_at, group_key
) on public.audit_logs to authenticated;

-- ── 5) 읽기 RLS ──────────────────────────────────────────────────────────────────────────────
-- 옛 정책 둘을 지운다: 플랫폼 관리자 읽기(정책은 OR 로 합쳐져 소속 없는 플랫폼 관리자가 모든 회사의 급여 줄까지 읽음 —
-- 개발자는 소속 + platform_bypass 로만 통과) · 의미 없는 넣기 정책(with check false — 쓰기는 service_role 만, RLS 우회).
drop policy if exists "platform admins can read audit logs" on public.audit_logs;
drop policy if exists "service role writes audit logs" on public.audit_logs;
drop policy if exists "activity log readers" on public.audit_logs;
create policy "activity log readers"
  on public.audit_logs
  for select
  to authenticated
  using (
    organization_id = any ((select public.capability_organization_ids('activity_log.view'))::uuid[])
    and (
      required_capability is null
      or public.has_capability(organization_id, (select auth.uid()), required_capability)
    )
  );

-- ── 6) 찾기 칸 ───────────────────────────────────────────────────────────────────────────────
create index if not exists audit_logs_org_created_id_idx
  on public.audit_logs (organization_id, created_at desc, id desc);
create index if not exists audit_logs_org_feature_created_idx
  on public.audit_logs (organization_id, feature, created_at desc);
create index if not exists audit_logs_org_actor_created_idx
  on public.audit_logs (organization_id, actor_user_id, created_at desc);
create index if not exists audit_logs_expires_at_idx
  on public.audit_logs (expires_at);
drop index if exists public.audit_logs_organization_id_created_at_idx;

-- ── 7) 매일 정리 ─────────────────────────────────────────────────────────────────────────────
create or replace function public.purge_expired_activity_logs(p_batch integer default 50000)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  if p_batch is null or p_batch < 1 then
    raise exception 'invalid batch';
  end if;
  perform set_config('foldy.activity_log_purge', 'on', true);
  delete from public.audit_logs a
   where a.id in (
     select id from public.audit_logs
      where expires_at < now()
      order by expires_at
      limit p_batch
   );
  get diagnostics v_deleted = row_count;
  perform set_config('foldy.activity_log_purge', 'off', true);
  return jsonb_build_object('deleted', v_deleted);
end;
$$;

revoke all on function public.purge_expired_activity_logs(integer) from public, anon, authenticated;
grant execute on function public.purge_expired_activity_logs(integer) to service_role;

-- 매일 19:50 UTC = 도쿄 04:50(beds24-webhook-events-retention 04:40 다음).
do $$
begin
  if exists (select 1 from cron.job where jobname = 'activity-log-retention') then
    perform cron.unschedule('activity-log-retention');
  end if;
  perform cron.schedule(
    'activity-log-retention',
    '50 19 * * *',
    $cron$ select public.purge_expired_activity_logs() $cron$
  );
end;
$$;

-- ── 8) 권한 키 activity_log.view (레지스트리 생성 구간 202609100001 도 같이 고쳤다 — 이미 적용된 DB 는 이 줄이 넣는다) ──
insert into public.capability_policies (capability, individual_grant, individual_deny, platform_bypass) values
  ('activity_log.view', true, false, true)
on conflict (capability) do update set
  individual_grant = excluded.individual_grant,
  individual_deny = excluded.individual_deny,
  platform_bypass = excluded.platform_bypass;

insert into public.capability_roles (capability, role) values
  ('activity_log.view', 'owner'::public.organization_role),
  ('activity_log.view', 'senior_managing_director'::public.organization_role)
on conflict do nothing;
