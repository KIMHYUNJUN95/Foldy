-- 이른 출근 막기(2026-12-17). 근거: docs/product/24-attendance-workflow.md 「이른 출근 막기」.
--
-- 1) attendance_org_settings — 회사마다 한 줄(줄 없음 = 꺼짐 · 1분 전 · 봐주는 시간 0분). 이미 있는 회사에도 줄을 넣지 않으므로 적용만으로
--    출근 동작이 바뀌지 않는다.
--      읽기: 그 회사 활성 멤버 · 비상 접근 승인 중인 운영자(G3 갈래, 읽기만) + 고른 회사 제한(RESTRICTIVE).
--      쓰기: service_role 만(서버 액션이 `attendance.settings` 를 확인). anon · authenticated 쓰기 권한 · 정책 없음.
-- 2) attendance_sessions.first_start_minutes · first_start_source — 켜진 회사의 QR 출근 순간에 쓴 기준 시각(분)과 출처.
--    꺼진 회사 · 수동 입력 · 정정으로 만든 근무 · 기준을 못 읽은 출근은 둘 다 null. 급여 계산은 이 칸을 읽지 않는다.
--    월 마감 트리거(attendance_sessions_month_guard)는 급여 칸 10개만 비교하고, 근무 추가 · 수정 RPC 는 칸 이름을 적어 쓰므로 그대로다.
--    마감 지문(attendance_month_fingerprint)은 줄 전체(s.*)를 해시하지만 저장되지 않고 마감 한 번 안에서만 비교한다 — 이 파일을 적용하는
--    바로 그 순간에 진행 중인 마감만 「다시 시도」가 된다.
-- 3) attendance_attempt_logs.failure_reason 에 'too_early' 추가(기존 값 그대로).
--
-- 적용 순서: 이 파일 먼저 → 코드 배포. 코드가 먼저 나가도 설정 표가 없으면 「출근 허용 + 오류 기록」이고 새 칸을 쓰지 않는다.
-- 되돌리기(rollback) — 코드를 먼저 앞 버전으로:
--   update public.attendance_attempt_logs set failure_reason = null where failure_reason = 'too_early';
--   alter table public.attendance_attempt_logs drop constraint attendance_attempt_logs_failure_reason_check;  -- 20260811012820 정의로 다시 add
--   alter table public.attendance_sessions drop column first_start_source, drop column first_start_minutes;
--   drop table public.attendance_org_settings;

begin;

set local lock_timeout = '5s';

-- 1) 회사 설정 ----------------------------------------------------------------
create table if not exists public.attendance_org_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  early_clock_in_block_enabled boolean not null default false,
  early_clock_in_open_minutes smallint not null default 1
    constraint attendance_org_settings_open_minutes_check check (early_clock_in_open_minutes between 0 and 60),
  late_grace_minutes smallint not null default 0
    constraint attendance_org_settings_late_grace_check check (late_grace_minutes between 0 and 120),
  updated_by uuid null references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.attendance_org_settings is
  'Per-organization attendance settings: early clock-in block (enabled, minutes before start, late grace). No row = off. Writes: service_role only.';

drop trigger if exists attendance_org_settings_set_updated_at on public.attendance_org_settings;
create trigger attendance_org_settings_set_updated_at
before update on public.attendance_org_settings
for each row execute function public.set_updated_at();

alter table public.attendance_org_settings enable row level security;

revoke all on table public.attendance_org_settings from public, anon, authenticated, service_role;
grant select on table public.attendance_org_settings to authenticated;
grant select, insert, update, delete on table public.attendance_org_settings to service_role;

drop policy if exists "attendance_org_settings: members read" on public.attendance_org_settings;
create policy "attendance_org_settings: members read" on public.attendance_org_settings
  for select to authenticated
  using (
    ((select auth.uid()) is not null and public.has_active_membership(organization_id))
    or organization_id = any ((select public.platform_access_organization_ids())::uuid[])
  );

drop policy if exists "org selected: attendance_org_settings" on public.attendance_org_settings;
create policy "org selected: attendance_org_settings" on public.attendance_org_settings
  as restrictive for all to authenticated
  using (organization_id = any ((select public.selected_organization_ids())::uuid[]))
  with check (organization_id = any ((select public.selected_organization_ids())::uuid[]));

-- 2) 출근 때 쓴 기준 -----------------------------------------------------------
alter table public.attendance_sessions
  add column if not exists first_start_minutes smallint null,
  add column if not exists first_start_source text null;

alter table public.attendance_sessions
  drop constraint if exists attendance_sessions_first_start_check;
alter table public.attendance_sessions
  add constraint attendance_sessions_first_start_check check (
    (first_start_minutes is null and first_start_source is null)
    or (
      first_start_minutes is not null and first_start_minutes between 0 and 1439
      and first_start_source is not null
      and first_start_source in ('application', 'assignment', 'work_conditions', 'default')
    )
  );

comment on column public.attendance_sessions.first_start_minutes is
  'First start minutes (0-1439) used at QR clock-in when the early clock-in block is on. Display only; payroll never reads it.';
comment on column public.attendance_sessions.first_start_source is
  'Source of first_start_minutes: application, assignment, work_conditions or default (09:00).';

-- 3) 시도 기록 이유 -------------------------------------------------------------
alter table public.attendance_attempt_logs
  drop constraint if exists attendance_attempt_logs_failure_reason_check;
alter table public.attendance_attempt_logs
  add constraint attendance_attempt_logs_failure_reason_check check (
    failure_reason is null
    or failure_reason in (
      'gps_denied', 'gps_unavailable', 'gps_inaccurate', 'outside_radius',
      'qr_invalid', 'qr_scan_failed', 'wifi_not_supported', 'wifi_not_matched',
      'open_break_blocks_clock_out', 'midnight_crossing', 'open_session_exists', 'too_early'
    )
  );

commit;
