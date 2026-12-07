-- 활동 로그 — 예전 기록 불러오기(한 번, 2026-12-07 사용자 결정, docs/product/57-activity-log.md §10).
--
-- 로그(audit_logs)는 2026-12-07 에 생겼다. 그 전에 직원이 한 일은 기능 표마다 「누가 · 언제」가 이미 남아 있으므로
-- 그것을 로그 줄로 옮겨 넣는다. 옮긴 줄은 모두 metadata.backfilled = true · metadata.backfill_ref(다시 돌려도 같은 키).
--
-- 1) audit_logs_fill_defaults — 시각 예외 하나만 더한다.
--    보통은 created_at 을 now() 로 덮는다. 단 **트랜잭션 한정 설정 foldy.activity_log_backfill = 'on'**(이 파일의 함수만 켠다)
--    이고 metadata.backfilled = true 이고 시각이 과거일 때만 넣은 시각(= 원래 일이 일어난 시각)을 쓴다. 만료(expires_at)도
--    그 시각부터 센다. 설정은 이 함수 안에서만 켜고 끝에 다시 끈다(앱 코드는 쓰지 않는다). authenticated · anon 은 audit_logs 에
--    넣기 권한이 아예 없다. 고칠 수 없음 트리거(audit_logs_guard_immutable)는 건드리지 않는다 — 넣기 시각만의 예외다.
--    설정이 꺼져 있으면(= 앱 · 일반 넣기) metadata 의 backfilled · backfill_ref 를 지운다 — 불러온 줄 흉내 · 색인 선점 막기.
--
-- 2) 유일 색인 audit_logs_backfill_ref_uidx (organization_id, metadata->>'backfill_ref') where metadata ? 'backfill_ref'.
--
-- 3) public.backfill_activity_log(회사) — service_role 만 실행. 넣은 줄 수를 돌려준다. 같은 회사 안에서만 읽는다.
--    - 다시 돌려도 0줄(위 색인 + insert … on conflict do nothing) · 회사마다 잠금(pg_advisory_xact_lock).
--      이름 가리기(0601)는 backfill_ref 를 바꾸지 않으므로 가린 뒤 다시 돌려도 0줄(가린 이름이 되살아나지 않음).
--    - 사람(profiles 에 있는 사람)만 — 누가 했는지 모르는 일은 넣지 않는다. IP · 기기는 없다.
--    - 바뀐 값(changes)은 원래 표에 전 · 후가 남아 있는 것(근태 수정 기록 · 가격 기록 · 자동 보내기 설정 기록 · 제안 상태 기록)만.
--    - 이미 지금 로그가 같은 일을 남겼으면(같은 사람 · 같은 행동 · 같은 대상 · ±5분) 건너뛴다 — 3단계 배포 뒤 겹침 방지.
--      대상 id 가 없는 일(청소 배정 · 급여 회차 · 자동 보내기)은 식별 칸(방 · 날짜 · 월 · 회차 · 작업 · 사람)까지, 작업 키뿐이면 바뀐 값까지 같아야 한다.
--    - 보관 기간이 이미 지난 일은 넣지 않는다(넣자마자 정리 대상).
--    - 건물 이름은 원래(정규) 이름 그대로 — 화면이 번역한다.
--
-- 옮기는 것(원본 표 → 행동 키, 모두 지금 쓰는 키):
--   근태: attendance_sessions(출퇴근 gps) → attendance_clock_in/out · attendance_session_audits → attendance_session_create/update/
--         invalidate/restore · attendance_correction_requests → attendance_correction_request/approve/reject/cancel ·
--         annual_leave_requests → attendance_leave_request/approve/reject/cancel/approved_cancel ·
--         transport_reimbursement_reports → attendance_transport_submit/review
--   급여: payroll_month_approval_events → payroll_round_*
--   청소: cleaning_assignments → cleaning_assign.assign · automation_setting_logs → cleaning_list.* / automation.save/toggle
--   요청: maintenance_reports → maintenance.create/handle · order_requests → order.create · lost_items → lost_item.create/handle ·
--         customer_complaints → complaint.create/resolve
--   소통: announcements → announcement.create · board_posts → board.post_create · staff_suggestions(+events) → suggestion.create/status
--   판매: price_change_logs(직원이 한 가격 · 최소 숙박 작업) → price.change / min_stay.change
-- 옮기지 않는 것: 시각이 없는 변경(발주 상태 등) · 마지막 상태만 남은 중간 단계 · 지운 기록 · 시스템(Beds24) 변경 ·
--   청소 배정 설정 기록(지금 로그도 남기지 않는 일) · 할 일(지운 표시 · 묶음 규칙이 따로라 다음에) · 손님 메시지(원본 없음).
--
-- 되돌리기(사람이 직접):
--   drop function public.backfill_activity_log(uuid);
--   0501 의 audit_logs_fill_defaults 본문으로 create or replace.
--   drop index public.audit_logs_backfill_ref_uidx;
--   불러온 줄은 고칠 수 없음 트리거 때문에 지울 수 없다 — 지워야 하면 트리거를 잠깐 끄고(표 잠금 — 한가한 시간에만)
--   delete from public.audit_logs where metadata->>'backfilled' = 'true';
--
-- 적용 순서 · 잠금(운영):
--   - 0601 을 먼저 **따로 적용 · 커밋**한 뒤 0701. 0601 은 표 잠금을 쓰지 않지만(좁은 설정 예외), 한 트랜잭션으로 묶을 까닭이 없다.
--   - 2) 의 색인 만들기(동시 아님)는 SHARE 잠금을 **커밋까지** 잡는다 → 이 파일 전체가 끝날 때까지 audit_logs 넣기(= 앱 기록)가
--     기다린다. 운영 audit_logs · 원본 표가 작아(2026-12-07 기준 수백 줄) 몇 초 안이지만, 한가한 시간(도쿄 새벽)에 적용한다.
--     더 줄이려면 1) ~ 3) 을 먼저 적용 · 커밋하고, 4) 의 마지막 select 한 줄을 따로 돌린다(그때는 줄 잠금만).
--
-- 확인 SQL(읽기만):
--   select feature, action, count(*) from public.audit_logs where metadata->>'backfilled' = 'true' group by 1, 2 order by 1, 2;
--   select proname, proacl from pg_proc where proname = 'backfill_activity_log';

-- ── 1) 시각 예외 ────────────────────────────────────────────────────────────────────────────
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
  -- 시각은 DB 가 정한다. 예외: 예전 기록 불러오기(backfill_activity_log 만 설정을 켠다)가 넣는 과거 시각.
  if current_setting('foldy.activity_log_backfill', true) = 'on'
     and coalesce(new.metadata ->> 'backfilled', '') = 'true'
     and new.created_at is not null
     and new.created_at <= now() then
    null;
  else
    new.created_at := now();
    -- 불러오기 밖에서는 불러오기 표시 · 키를 쓸 수 없다(화면 표시 위조 · 중복 막기 색인 선점 방지).
    if jsonb_typeof(new.metadata) = 'object' then
      new.metadata := new.metadata - 'backfilled' - 'backfill_ref';
    end if;
  end if;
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

-- ── 2) 다시 돌려도 한 번만 — 불러온 줄의 참조 키 유일 색인 ────────────────────────────────────
-- 불러온 줄에만 있는 키(불러오기 밖에서 넣는 줄은 넣기 트리거가 이 키를 지운다). 이름 가리기(0601)는 이 키를 바꾸지 않는다.
create unique index if not exists audit_logs_backfill_ref_uidx
  on public.audit_logs (organization_id, (metadata ->> 'backfill_ref'))
  where metadata ? 'backfill_ref';

-- ── 3) 불러오기 ─────────────────────────────────────────────────────────────────────────────
create or replace function public.backfill_activity_log(p_organization_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tz text;
  v_count integer := 0;
begin
  select o.timezone into v_tz from public.organizations o where o.id = p_organization_id;
  if not found then
    return 0;
  end if;
  v_tz := coalesce(nullif(v_tz, ''), 'UTC');

  perform pg_advisory_xact_lock(hashtext('activity_log_backfill:' || p_organization_id::text));
  perform set_config('foldy.activity_log_backfill', 'on', true);

  with src (ref, feature, action, actor, at, target_type, target_id, target_label, changes, metadata, group_key) as (
    -- ── 근태: 打刻(위치 확인으로 찍은 것만 · 나중에 고친 세션은 시각이 바뀌어 빼고 수정 기록으로) ──
    select 'backfill:attendance_sessions:clock_in:' || s.id, 'attendance', 'attendance_clock_in', s.user_id, s.clock_in_at,
           'attendance_session', s.id, null::text, '[]'::jsonb,
           jsonb_build_object('site_id', s.clock_in_site_id), null::text
      from public.attendance_sessions s
     where s.organization_id = p_organization_id
       and s.clock_in_at is not null
       and s.clock_in_method in ('gps_qr', 'gps_wifi')
       and not s.manual_created
       and not exists (
         select 1 from public.attendance_session_audits x
          where x.organization_id = p_organization_id and x.session_id = s.id
            and x.action_type in ('manual_update', 'correction_apply'))
    union all
    select 'backfill:attendance_sessions:clock_out:' || s.id, 'attendance', 'attendance_clock_out', s.user_id, s.clock_out_at,
           'attendance_session', s.id, null, '[]'::jsonb,
           jsonb_build_object('site_id', s.clock_out_site_id), null
      from public.attendance_sessions s
     where s.organization_id = p_organization_id
       and s.clock_out_at is not null
       and s.clock_out_method in ('gps_qr', 'gps_wifi')
       and not s.manual_created
       and not exists (
         select 1 from public.attendance_session_audits x
          where x.organization_id = p_organization_id and x.session_id = s.id
            and x.action_type in ('manual_update', 'correction_apply'))
    union all
    -- ── 근태: 관리자 세션 수정 기록(전 · 후 있음) ──
    select 'backfill:attendance_session_audits:' || a.action_type || ':' || a.id, 'attendance',
           case a.action_type when 'manual_create' then 'attendance_session_create'
                              when 'manual_update' then 'attendance_session_update'
                              when 'invalidate' then 'attendance_session_invalidate'
                              else 'attendance_session_restore' end,
           a.actor_user_id, a.created_at, 'attendance_session', a.session_id, null,
           case when a.action_type in ('manual_create', 'manual_update') then (
             -- 지금 로그와 같은 모양: 회사 시간대 벽시계 「YYYY-MM-DD HH:mm」, 다른 칸만. 수정 기록의 after 에 없는 칸은 그대로였던 칸.
             select coalesce(jsonb_agg(jsonb_build_object('field', t.f, 'before', t.b, 'after', t.af) order by t.ord), '[]'::jsonb)
               from (values
                 (1, 'clock_in',
                  to_char(nullif(a.before_json ->> 'clock_in_at', '')::timestamptz at time zone v_tz, 'YYYY-MM-DD HH24:MI'),
                  to_char(nullif(case when a.after_json ? 'clock_in_at' then a.after_json ->> 'clock_in_at'
                                      else a.before_json ->> 'clock_in_at' end, '')::timestamptz at time zone v_tz, 'YYYY-MM-DD HH24:MI')),
                 (2, 'clock_out',
                  to_char(nullif(a.before_json ->> 'clock_out_at', '')::timestamptz at time zone v_tz, 'YYYY-MM-DD HH24:MI'),
                  to_char(nullif(case when a.after_json ? 'clock_out_at' then a.after_json ->> 'clock_out_at'
                                      else a.before_json ->> 'clock_out_at' end, '')::timestamptz at time zone v_tz, 'YYYY-MM-DD HH24:MI'))
               ) as t(ord, f, b, af)
              where t.b is distinct from t.af)
           else '[]'::jsonb end,
           jsonb_build_object('subject_user_id', s.user_id, 'operating_date', s.operating_date), null
      from public.attendance_session_audits a
      join public.attendance_sessions s on s.id = a.session_id and s.organization_id = p_organization_id
     where a.organization_id = p_organization_id
       and a.action_type in ('manual_create', 'manual_update', 'invalidate', 'restore')
       -- 승인된 정정이 만든 세션(같은 사람이 1분 안에 승인)은 정정 승인 줄이 이미 말해 준다.
       and not (a.action_type = 'manual_create' and exists (
         select 1 from public.attendance_correction_requests r
          where r.organization_id = p_organization_id
            and r.status = 'approved'
            and r.reviewed_by_user_id = a.actor_user_id
            and r.reviewed_at between a.created_at - interval '1 minute' and a.created_at + interval '1 minute'))
    union all
    -- ── 근태: 정정 요청 ──
    select 'backfill:attendance_correction_requests:request:' || r.id, 'attendance', 'attendance_correction_request',
           r.requested_by_user_id, r.created_at, 'attendance_correction_request', r.id, null, '[]'::jsonb,
           jsonb_build_object('session_id', r.session_id, 'operating_date', r.target_date, 'reason_type', r.reason_type), null
      from public.attendance_correction_requests r
     where r.organization_id = p_organization_id
    union all
    select 'backfill:attendance_correction_requests:' || r.status || ':' || r.id, 'attendance',
           case r.status when 'approved' then 'attendance_correction_approve' else 'attendance_correction_reject' end,
           r.reviewed_by_user_id, r.reviewed_at, 'attendance_correction_request', r.id, null, '[]'::jsonb,
           jsonb_build_object('subject_user_id', r.requested_by_user_id, 'session_id', r.session_id), null
      from public.attendance_correction_requests r
     where r.organization_id = p_organization_id
       and r.status in ('approved', 'rejected')
    union all
    select 'backfill:attendance_correction_requests:cancel:' || r.id, 'attendance', 'attendance_correction_cancel',
           r.requested_by_user_id, r.cancelled_at, 'attendance_correction_request', r.id, null, '[]'::jsonb, '{}'::jsonb, null
      from public.attendance_correction_requests r
     where r.organization_id = p_organization_id
       and r.status = 'cancelled'
    union all
    -- ── 근태: 연차(본인이 낸 신청만 — 관리자가 대신 낸 신청은 낸 사람이 남아 있지 않다) ──
    select 'backfill:annual_leave_requests:request:' || l.id, 'attendance', 'attendance_leave_request',
           l.user_id, l.submitted_at, 'annual_leave_request', l.id, null, '[]'::jsonb,
           jsonb_build_object('leave_type', l.leave_type, 'start_date', l.start_date, 'end_date', l.end_date, 'days', l.days_count), null
      from public.annual_leave_requests l
     where l.organization_id = p_organization_id
       and coalesce(l.submitted_via, 'mobile') = 'mobile'
       and l.status <> 'draft'
    union all
    select 'backfill:annual_leave_requests:approve:' || l.id, 'attendance', 'attendance_leave_approve',
           l.approved_by_user_id, l.approved_at, 'annual_leave_request', l.id, null, '[]'::jsonb,
           jsonb_build_object('subject_user_id', l.user_id, 'start_date', l.start_date, 'end_date', l.end_date, 'days', l.days_count), null
      from public.annual_leave_requests l
     where l.organization_id = p_organization_id
    union all
    select 'backfill:annual_leave_requests:reject:' || l.id, 'attendance', 'attendance_leave_reject',
           l.rejected_by_user_id, l.rejected_at, 'annual_leave_request', l.id, null, '[]'::jsonb,
           jsonb_build_object('subject_user_id', l.user_id, 'start_date', l.start_date, 'end_date', l.end_date, 'days', l.days_count), null
      from public.annual_leave_requests l
     where l.organization_id = p_organization_id
    union all
    select 'backfill:annual_leave_requests:cancel:' || l.id, 'attendance',
           case when l.approved_at is not null and l.cancelled_by_user_id is distinct from l.user_id
                then 'attendance_leave_approved_cancel' else 'attendance_leave_cancel' end,
           l.cancelled_by_user_id, l.cancelled_at, 'annual_leave_request', l.id, null, '[]'::jsonb,
           jsonb_build_object('start_date', l.start_date, 'end_date', l.end_date, 'days', l.days_count), null
      from public.annual_leave_requests l
     where l.organization_id = p_organization_id
       and l.status = 'cancelled'
       and l.cancelled_by_user_id is not null  -- 누가 취소했는지 모르면 넣지 않는다
    union all
    -- ── 근태: 교통비(마지막 제출 · 마지막 처리만 남아 있다) ──
    select 'backfill:transport_reimbursement_reports:submit:' || t.id, 'attendance', 'attendance_transport_submit',
           t.user_id, t.submitted_at, 'transport_report', t.id, null, '[]'::jsonb,
           jsonb_build_object('ym', to_char(t.target_month, 'YYYY-MM')), null
      from public.transport_reimbursement_reports t
     where t.organization_id = p_organization_id
    union all
    select 'backfill:transport_reimbursement_reports:review:' || t.id, 'attendance', 'attendance_transport_review',
           t.reviewed_by_user_id, t.reviewed_at, 'transport_report', t.id, null, '[]'::jsonb,
           jsonb_build_object('decision', t.status, 'subject_user_id', t.user_id, 'ym', to_char(t.target_month, 'YYYY-MM')), null
      from public.transport_reimbursement_reports t
     where t.organization_id = p_organization_id
       and t.status in ('approved', 'rejected', 'changes_requested')
    union all
    -- ── 급여: 확정 단계 기록(일마다 남아 있다) ──
    select 'backfill:payroll_month_approval_events:' || e.id, 'payroll', 'payroll_round_' || e.action,
           e.actor_user_id, e.created_at, 'payroll_round', null::uuid, null, '[]'::jsonb,
           jsonb_build_object('ym', to_char(e.target_month, 'YYYY-MM'), 'slot', e.slot, 'target_ref', to_char(e.target_month, 'YYYY-MM')), null
      from public.payroll_month_approval_events e
     where e.organization_id = p_organization_id
       and e.action in ('request', 'cancel_request', 'approve', 'undo_approve', 'return', 'revert', 'paid', 'unpaid', 'sent', 'unsent')
    union all
    -- ── 청소: 배정(지금 남아 있는 배정만) ──
    select 'backfill:cleaning_assignments:assign:' || c.id, 'cleaning', 'cleaning_assign.assign',
           c.created_by, c.created_at, 'cleaning_room', null::uuid,
           nullif(btrim(coalesce(c.property_name, '') || ' ' || coalesce(c.room_label, '')), ''), '[]'::jsonb,
           jsonb_build_object('room', nullif(btrim(coalesce(c.property_name, '') || ' ' || coalesce(c.room_label, '')), ''),
                              'date', c.work_date, 'user_id', c.user_id), null
      from public.cleaning_assignments c
     where c.organization_id = p_organization_id
    union all
    -- ── 설정: 자동 보내기 설정 저장(한 번 저장 = 한 줄, 지금 로그와 같은 칸 순서 · 받는 곳 · 세부 설정은 값 없이) ──
    select 'backfill:automation_setting_logs:save:' || l.id, 'settings', 'automation.save',
           l.actor_id, l.created_at, 'automation_' || l.job_key, null::uuid, null::text,
           (select coalesce(jsonb_agg(f.c order by f.ord), '[]'::jsonb)
              from (values
                (1, case when l.changes ? 'sendTime' then jsonb_build_object('field', 'send_time',
                      'before', l.changes -> 'sendTime' -> 'before', 'after', l.changes -> 'sendTime' -> 'after') end),
                (2, case when l.changes ? 'retryUntil' then jsonb_build_object('field', 'retry_until',
                      'before', l.changes -> 'retryUntil' -> 'before', 'after', l.changes -> 'retryUntil' -> 'after') end),
                (3, case when l.changes ? 'weekdays' then jsonb_build_object('field', 'weekdays',
                      'before', case when jsonb_typeof(l.changes -> 'weekdays' -> 'before') = 'array'
                                     then to_jsonb((select string_agg(x, ',') from jsonb_array_elements_text(l.changes -> 'weekdays' -> 'before') x))
                                     else l.changes -> 'weekdays' -> 'before' end,
                      'after', case when jsonb_typeof(l.changes -> 'weekdays' -> 'after') = 'array'
                                    then to_jsonb((select string_agg(x, ',') from jsonb_array_elements_text(l.changes -> 'weekdays' -> 'after') x))
                                    else l.changes -> 'weekdays' -> 'after' end) end),
                (4, case when l.changes ? 'destinations' then jsonb_build_object('field', 'destinations', 'before', null, 'after', null) end),
                (5, case when l.changes ? 'settings' then jsonb_build_object('field', 'automation_settings', 'before', null, 'after', null) end)
              ) as f(ord, c)
             where f.c is not null),
           jsonb_build_object('job_key', l.job_key), null::text
      from public.automation_setting_logs l
     where l.organization_id = p_organization_id
       and jsonb_typeof(l.changes) = 'object'
       and (l.changes ?| array['sendTime', 'retryUntil', 'weekdays', 'destinations', 'settings'])
    union all
    -- ── 설정 · 청소: 켜고 끄기 · 청소 명단 추가 방 · 담당 이름(칸 하나 = 한 줄) ──
    select 'backfill:automation_setting_logs:' || l.id || ':' || k.key,
           case when k.key = 'enabled' then 'settings' else 'cleaning' end,
           case when k.key = 'enabled' then 'automation.toggle'
                when k.key like 'extra:%' then
                  case when k.value ->> 'after' is not null then 'cleaning_list.extra_room_add' else 'cleaning_list.extra_room_remove' end
                else 'cleaning_list.assignee' end,
           l.actor_id, l.created_at, 'automation_' || l.job_key, null::uuid, null::text,
           case
             when k.key = 'enabled' then jsonb_build_array(jsonb_build_object(
               'field', 'enabled', 'before', k.value -> 'before', 'after', k.value -> 'after'))
             when k.key like 'extra:%' then jsonb_build_array(jsonb_build_object(
               'field', 'extra_room',
               'subject', jsonb_build_object('room', regexp_replace(regexp_replace(k.key, '^[^:]*:[^:]*:', ''), '_', ' '), 'date', split_part(k.key, ':', 2)),
               'before', (k.value ->> 'after') is null, 'after', (k.value ->> 'after') is not null))
             else jsonb_build_array(jsonb_build_object(
               'field', 'assignee',
               'subject', jsonb_build_object('room', regexp_replace(regexp_replace(k.key, '^[^:]*:[^:]*:', ''), '_', ' '), 'date', split_part(k.key, ':', 2)),
               'before', coalesce(nullif(k.value -> 'before', '""'::jsonb), 'null'::jsonb),
               'after', coalesce(nullif(k.value -> 'after', '""'::jsonb), 'null'::jsonb)))
           end,
           case when k.key = 'enabled' then jsonb_build_object('job_key', l.job_key)
                else jsonb_build_object('job_key', l.job_key, 'room', regexp_replace(regexp_replace(k.key, '^[^:]*:[^:]*:', ''), '_', ' '), 'date', split_part(k.key, ':', 2)) end,
           null::text
      from public.automation_setting_logs l
      cross join lateral jsonb_each(case when jsonb_typeof(l.changes) = 'object' then l.changes else '{}'::jsonb end) k
     where l.organization_id = p_organization_id
       and jsonb_typeof(k.value) = 'object'
       and (k.key = 'enabled' or k.key like 'extra:%' or k.key like 'assignee:%')
    union all
    -- ── 요청: 고장 · 발주 · 분실물 · 불만 ──
    select 'backfill:maintenance_reports:create:' || m.id, 'maintenance', 'maintenance.create',
           m.reported_by_user_id, m.created_at, 'maintenance_reports', m.id, m.issue_title, '[]'::jsonb, '{}'::jsonb, null
      from public.maintenance_reports m
     where m.organization_id = p_organization_id
    union all
    select 'backfill:maintenance_reports:handle:' || m.id, 'maintenance', 'maintenance.handle',
           m.completed_by, m.completed_at, 'maintenance_reports', m.id, m.issue_title, '[]'::jsonb, '{}'::jsonb, null
      from public.maintenance_reports m
     where m.organization_id = p_organization_id
    union all
    select 'backfill:order_requests:create:' || o.id, 'orders', 'order.create',
           o.reported_by_user_id, o.created_at, 'order_requests', o.id, o.title, '[]'::jsonb,
           jsonb_strip_nulls(jsonb_build_object(
             'items', case when jsonb_typeof(o.items) = 'array' then jsonb_array_length(o.items) end,
             'urgency', o.urgency::text, 'building', o.building_name)), null
      from public.order_requests o
     where o.organization_id = p_organization_id
    union all
    select 'backfill:lost_items:create:' || i.id, 'lost_found', 'lost_item.create',
           i.reported_by_user_id, i.created_at, 'lost_items', i.id, i.item_name, '[]'::jsonb, '{}'::jsonb, null
      from public.lost_items i
     where i.organization_id = p_organization_id
    union all
    select 'backfill:lost_items:handle:' || i.id, 'lost_found', 'lost_item.handle',
           i.handled_by, i.handled_at, 'lost_items', i.id, i.item_name, '[]'::jsonb, '{}'::jsonb, null
      from public.lost_items i
     where i.organization_id = p_organization_id
    union all
    select 'backfill:customer_complaints:create:' || c.id, 'complaints', 'complaint.create',
           c.created_by_user_id, c.created_at, 'customer_complaint', c.id, null, '[]'::jsonb,
           jsonb_strip_nulls(jsonb_build_object(
             'room', nullif(btrim(coalesce(c.property_name, '') || ' ' || coalesce(c.room_label, '')), ''),
             'platform', c.platform)), null
      from public.customer_complaints c
     where c.organization_id = p_organization_id
    union all
    select 'backfill:customer_complaints:resolve:' || c.id, 'complaints', 'complaint.resolve',
           c.resolved_by_user_id, c.resolved_at, 'customer_complaint', c.id, null, '[]'::jsonb, '{}'::jsonb, null
      from public.customer_complaints c
     where c.organization_id = p_organization_id
       and c.status = 'resolved'
    union all
    -- ── 소통: 공지 · 게시판 · 제안함 ──
    select 'backfill:announcements:create:' || n.id, 'announcements', 'announcement.create',
           n.created_by_user_id, n.created_at, 'announcement', n.id, n.title, '[]'::jsonb, '{}'::jsonb, null
      from public.announcements n
     where n.organization_id = p_organization_id
    union all
    select 'backfill:board_posts:create:' || b.id, 'board', 'board.post_create',
           b.created_by_user_id, b.created_at, 'board_post', b.id, null, '[]'::jsonb, '{}'::jsonb, null
      from public.board_posts b
     where b.organization_id = p_organization_id
       and b.deleted_at is null
    union all
    select 'backfill:staff_suggestions:create:' || g.id, 'suggestions', 'suggestion.create',
           g.created_by_user_id, g.created_at, 'staff_suggestion', g.id, null,
           jsonb_build_array(jsonb_build_object('field', 'status', 'before', null, 'after', 'submitted')), '{}'::jsonb, null
      from public.staff_suggestions g
     where g.organization_id = p_organization_id
    union all
    select 'backfill:staff_suggestion_events:' || ev.id, 'suggestions', 'suggestion.status',
           ev.actor_user_id, ev.created_at, 'staff_suggestion', ev.suggestion_id, null,
           jsonb_build_array(jsonb_build_object('field', 'status', 'before', ev.prev_status, 'after', ev.status)), '{}'::jsonb, null
      from (
        select e.*, coalesce(lag(e.status) over (partition by e.suggestion_id order by e.created_at, e.id), 'submitted') as prev_status
          from public.staff_suggestion_events e
         where e.organization_id = p_organization_id
      ) ev
      join public.staff_suggestions g on g.id = ev.suggestion_id and g.organization_id = p_organization_id
    union all
    -- ── 판매: 직원이 한 가격 · 최소 숙박 작업(작업 하나 = 줄 하나, 칸마다 전 · 후) ──
    select 'backfill:price_change_logs:' || p.field || ':' || p.job_id || ':' || p.changed_by,
           'sales_calendar',
           case p.field when 'price1' then 'price.change' else 'min_stay.change' end,
           p.changed_by, p.at, 'price_job', p.job_id,
           left(p.rooms_label, 300), p.changes,
           jsonb_strip_nulls(jsonb_build_object('adjust_mode', p.adjust_mode, 'percent', p.percent_value,
                                                'cells', p.cells, 'rooms', p.rooms)),
           p.job_id::text || ':' || p.changed_by::text
      from (
        select l.job_id, l.field, l.changed_by,
               min(l.created_at) as at,
               min(l.adjust_mode) as adjust_mode,
               min(l.percent_value) as percent_value,
               count(*) as cells,
               count(distinct coalesce(l.room_id::text, l.room_label)) as rooms,
               string_agg(distinct coalesce(nullif(btrim(coalesce(pr.name, '') || ' ' || coalesce(rm.room_label, l.room_label, '')), ''), l.room_label), ', ') as rooms_label,
               jsonb_agg(jsonb_build_object(
                 'field', case l.field when 'price1' then 'price' else 'min_stay' end,
                 'subject', jsonb_build_object(
                   'room', coalesce(nullif(btrim(coalesce(pr.name, '') || ' ' || coalesce(rm.room_label, l.room_label, '')), ''), l.room_label),
                   'date', l.stay_date),
                 'before', l.old_value, 'after', l.new_value)
                 order by l.stay_date, l.room_label) as changes
          from public.price_change_logs l
          left join public.rooms rm on rm.id = l.room_id and rm.organization_id = p_organization_id
          left join public.properties pr on pr.id = rm.property_id and pr.organization_id = p_organization_id
         where l.organization_id = p_organization_id
           and l.changed_by is not null
           and l.job_id is not null
           and l.field in ('price1', 'min_stay')
         group by l.job_id, l.field, l.changed_by
      ) p
  ),
  cand as (
    select src.*,
           coalesce(fp.retention_class, 'staff') as retention,
           -- 대상 id 가 없는 줄의 식별 칸(겹침 확인용).
           jsonb_strip_nulls(jsonb_build_object(
             'room', src.metadata -> 'room', 'date', src.metadata -> 'date', 'ym', src.metadata -> 'ym',
             'slot', src.metadata -> 'slot', 'job_key', src.metadata -> 'job_key', 'user_id', src.metadata -> 'user_id')) as match_keys
      from src
      join public.profiles pf on pf.id = src.actor
      left join public.activity_log_feature_policies fp on fp.feature = src.feature
     where src.at is not null
       and src.at <= now()
       and src.actor is not null
  )
  insert into public.audit_logs (
    organization_id, actor_user_id, feature, action, target_type, target_id, target_label,
    changes, metadata, group_key, created_at
  )
  select p_organization_id, c.actor, c.feature, c.action, c.target_type, c.target_id, c.target_label,
         c.changes,
         c.metadata || jsonb_build_object('backfilled', true, 'backfill_ref', c.ref),
         c.group_key, c.at
    from cand c
   -- 보관 기간이 이미 지난 일은 넣지 않는다.
   where c.at + case c.retention when 'money' then interval '7 years' else interval '2 years' end > now()
     -- 지금 로그가 이미 남긴 같은 일(3단계 배포 뒤)은 건너뛴다 — 같은 사람 · 행동 · ±5분에 더해 대상이 같아야 한다.
     -- 대상 id 가 있으면 id 로. 없으면(청소 배정 · 급여 회차 · 자동 보내기) 대상 종류 + 식별 칸(방 · 날짜 · 월 · 회차 · 작업 ·
     -- 사람)이 모두 같아야 하고, 식별 칸이 작업 키뿐이면(자동 보내기 저장 · 켜고 끄기) 바뀐 값까지 같아야 한다.
     and not exists (
       select 1 from public.audit_logs a
        where a.organization_id = p_organization_id
          and a.action = c.action
          and a.actor_user_id = c.actor
          and a.created_at between c.at - interval '5 minutes' and c.at + interval '5 minutes'
          and coalesce(a.metadata ->> 'backfilled', '') <> 'true'
          and (
            (c.target_id is not null and a.target_id = c.target_id)
            or (c.target_id is null
                and a.target_type is not distinct from c.target_type
                and a.metadata @> c.match_keys
                and (c.match_keys ?| array['room', 'date', 'ym', 'user_id'] or a.changes = c.changes))
          ))
   order by c.at
  -- 다시 돌려도 같은 줄은 한 번만 — backfill_ref 유일 색인(audit_logs_backfill_ref_uidx). 가리기는 이 키를 바꾸지 않는다(0601).
  on conflict (organization_id, (metadata ->> 'backfill_ref')) where metadata ? 'backfill_ref' do nothing;
  get diagnostics v_count = row_count;

  perform set_config('foldy.activity_log_backfill', 'off', true);
  return v_count;
end;
$$;

revoke all on function public.backfill_activity_log(uuid) from public, anon, authenticated;
grant execute on function public.backfill_activity_log(uuid) to service_role;

-- ── 4) 지금 있는 회사마다 한 번 ─────────────────────────────────────────────────────────────
select public.backfill_activity_log(o.id) from public.organizations o order by o.created_at;
