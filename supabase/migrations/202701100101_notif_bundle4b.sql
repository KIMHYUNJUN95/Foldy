-- 알림 연결 묶음 4-b(2026-12-16). 근거: docs/planning/24-notification-batch-plan.md 「기록」 묶음 4-b · 24a §3-3.
--
-- 1) checkin.stays.checked_out_at · checked_out_by — 직원 「체크아웃 확인함」(체크인 「확인함」 verified_at · verified_by 와 같은 모양).
--    checkin 스키마는 RLS 켜짐 · 정책 없음 · service_role 만(202611020001) — 새 칸도 그대로, 쓰기는 서버 액션(회사 id 로 거름)만.
-- 2) notification_org_settings.trigger_minutes 체크 넓히기 — 'attendance.late'(출근 늦음: 근무 시작 뒤 N분, 1~1440) 추가.
-- 3) notification_org_settings.retention_days — 회사별 알림 보관 기간(30 · 90 · 180 · 365일, 회사 전체 줄 '*' 에만). null = 90일.
-- 4) notification_preferences.filters — 사람별 「새 예약」 조건(채널 · 최소 숙박 수). reservation.new 줄에만, 모양은 앱이 검사.
--    표 정책(본인 줄 읽기 · 회사 선택)은 그대로, 쓰기는 서비스 롤 액션만.
-- 5) notification_retention_cleanup() — 회사마다 retention_days(없으면 90일)로 지운다. 이름 · 권한 · 크론(notification-retention) 그대로.
-- 6) notification_sent_marks — 「단계마다 한 번」 알림의 이미 보냄 표시(알림 줄과 따로). 보관 기간이 알림 줄을 지워도
--    재류카드 만료 단계 · 번역 한도가 다시 가지 않게(기기 끊김의 offline_notified_at 와 같은 생각). 서비스 롤만, 회사 지우면 같이 지움.

begin;

-- 1) 체크아웃 확인 ------------------------------------------------------------
alter table checkin.stays
  add column if not exists checked_out_at timestamptz,
  add column if not exists checked_out_by uuid;

comment on column checkin.stays.checked_out_at is
  'When staff first marked the stay as checked out (checkout.completed notification). Null = not marked.';

-- 2) 출근 늦음 기준 분 --------------------------------------------------------
alter table public.notification_org_settings
  drop constraint if exists notification_org_settings_trigger_minutes_check;
alter table public.notification_org_settings
  add constraint notification_org_settings_trigger_minutes_check
  check (
    trigger_minutes is null
    or (event_key in ('guest_message.stalled', 'integration.inventory_webhook_missing') and trigger_minutes between 1 and 10080)
    or (event_key = 'attendance.late' and trigger_minutes between 1 and 1440)
  );

comment on column public.notification_org_settings.trigger_minutes is
  'Per-company start threshold in minutes (guest_message.stalled default 10, integration.inventory_webhook_missing default 720, attendance.late default 10). Null = product default.';

-- 3) 회사별 보관 기간 ----------------------------------------------------------
alter table public.notification_org_settings
  add column if not exists retention_days integer;

alter table public.notification_org_settings
  drop constraint if exists notification_org_settings_retention_days_check;
alter table public.notification_org_settings
  add constraint notification_org_settings_retention_days_check
  check (retention_days is null or (event_key = '*' and retention_days in (30, 90, 180, 365)));

comment on column public.notification_org_settings.retention_days is
  'Per-company notification retention in days (30/90/180/365) on the company-wide row only. Null = 90.';

-- 4) 새 예약 개인 조건 ---------------------------------------------------------
alter table public.notification_preferences
  add column if not exists filters jsonb;

alter table public.notification_preferences
  drop constraint if exists notification_preferences_filters_check;
alter table public.notification_preferences
  add constraint notification_preferences_filters_check
  check (filters is null or (event_key = 'reservation.new' and jsonb_typeof(filters) = 'object'));

comment on column public.notification_preferences.filters is
  'Personal reservation.new filter: {"channels": ["airbnb"|"booking"|"direct"|"other"], "minNights": 1..30}. Null = all bookings.';

-- 5) 보관 정리 — 회사별 기간 --------------------------------------------------
create or replace function public.notification_retention_cleanup()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  -- 가장 짧은 보관(30일)보다 새 줄은 어느 회사도 지우지 않는다 — 인덱스 범위를 먼저 좁힌다.
  v_floor timestamptz := now() - interval '30 days';
  v_notifications integer := 0;
  v_acks integer := 0;
  v_batch integer;
  v_round integer := 0;
begin
  loop
    delete from public.notifications n
     where n.id in (
       select x.id
         from public.notifications x
         left join public.notification_org_settings s
           on s.organization_id = x.organization_id and s.event_key = '*'
        where x.created_at < v_floor
          and x.created_at < now() - make_interval(days => coalesce(s.retention_days, 90))
        limit 5000
     );
    get diagnostics v_batch = row_count;
    v_notifications := v_notifications + v_batch;
    v_round := v_round + 1;
    exit when v_batch < 5000 or v_round >= 40;
  end loop;

  delete from public.notification_acks a
   where a.created_at < v_floor
     and a.created_at < now() - make_interval(days => coalesce(
       (select s.retention_days from public.notification_org_settings s
         where s.organization_id = a.organization_id and s.event_key = '*'), 90));
  get diagnostics v_acks = row_count;

  return jsonb_build_object('notifications', v_notifications, 'acks', v_acks);
end;
$$;

revoke all on function public.notification_retention_cleanup() from public, anon, authenticated;
grant execute on function public.notification_retention_cleanup() to service_role;

-- 6) 단계마다 한 번 — 이미 보냄 표시 ------------------------------------------
create table if not exists public.notification_sent_marks (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  mark_key text not null check (char_length(mark_key) between 1 and 200),
  created_at timestamptz not null default now(),
  primary key (organization_id, mark_key)
);
alter table public.notification_sent_marks enable row level security;
revoke all on table public.notification_sent_marks from public, anon, authenticated;
grant select, insert, delete on table public.notification_sent_marks to service_role;
comment on table public.notification_sent_marks is
  'Bundle 4-b: "send once per stage" markers kept apart from notifications, so retention cleanup cannot make a stage notification fire again. Keys: id_doc_expiring:<document>:<expires_on>:<stage> · translation_quota:<org>:<month>:<limit>. Service role only; no RLS policies.';

commit;
