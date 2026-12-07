-- 활동 로그 3단계 — 기능 15개 더하기 · 예약 7년 · 모르는 기능은 막기 (docs/product/57-activity-log.md §4)
--
-- 1) 정책 표에 새 기능 15개 + 예약(reservations)을 돈 기록(7년)으로 — 수기 예약 · 예약 수정에 금액이 있어서.
--    목록은 src/config/activity-log-features.ts 와 같아야 한다(activity-log-model.test.ts 가 0101 + 이 파일을 합쳐 비교).
-- 2) action → 기능 이중 점검에 민감 접두사 3개(checkin. · recruit. · staff_document.) — 쓰는 쪽 feature 만 믿지 않게.
-- 3) 정책 표에 없는 기능은 'other'(권한 없음)로 바꾸지 않고 **넣기를 거절**한다 — 마이그레이션을 빠뜨린 기능의 민감 줄이
--    권한 없이 열린 채 영구히 남지 않게(모르면 막기). 쓰는 함수(src/lib/activity-log.ts)는 던지지 않고 경고만 남긴다.
--
-- 되돌리기: 0101 의 activity_log_feature_for_action · audit_logs_fill_defaults 본문으로 다시 create or replace,
--           delete from public.activity_log_feature_policies where feature in (아래 15개); reservations 는 'staff' 로.

insert into public.activity_log_feature_policies (feature, retention_class, required_capability) values
  ('reservations', 'money', null),
  ('tasks', 'staff', null),
  ('cleaning', 'staff', null),
  ('checkin', 'staff', 'checkin.view'),
  ('complaints', 'staff', null),
  ('lost_found', 'staff', null),
  ('maintenance', 'staff', null),
  ('orders', 'staff', null),
  ('announcements', 'staff', null),
  ('board', 'staff', null),
  ('suggestions', 'staff', null),
  ('bug_reports', 'staff', null),
  ('hiring', 'staff', 'job_application.read'),
  ('settings', 'staff', null),
  ('integrations', 'staff', null),
  ('account', 'staff', null)
on conflict (feature) do update set
  retention_class = excluded.retention_class,
  required_capability = excluded.required_capability;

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
    when p_action like 'staff\_document.%' then 'staff_documents'
    when p_action like 'checkin.%' then 'checkin'
    when p_action like 'recruit.%' then 'hiring'
    else 'other'
  end
$$;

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
    -- 모르면 막기 — 정책 없는 기능을 권한 없는 'other' 로 열어 두지 않는다.
    raise exception 'audit_logs.feature % has no policy', new.feature using errcode = '23503';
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
