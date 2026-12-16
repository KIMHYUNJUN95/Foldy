-- 근무 외 직원 호출 받는 사람(24 · 24a §3-1 checkin.staff_call, 2026-12-16 사용자 승인)
--
-- 근무 외(출근자 0명 AND 회사 근무 시간 창 밖)에는 회사 「급한 알림 근무 외」 기본(digest)이 1순위 · 잠금 알림의 푸시를 막는다.
-- 손님이 문 앞에서 부르는 직원 호출(checkin.staff_call)만은 회사가 고른 사람(0~N명)에게 푸시가 간다 — 비우면 어드민 단계 전원.
-- 판정은 엔진(src/lib/notifications/recipients.ts `planRecipients`)이 하고, 이 표는 고른 사람 목록만 담는다.
--
--   notification_off_hours_recipients            회사 × 사건 × 사람. 지금 사건은 checkin.staff_call 하나(체크).
--     - (organization_id, user_id) → memberships 복합 외래키: 다른 회사 사람은 넣을 수 없고, 멤버 줄이 지워지면 같이 지워진다.
--     - 비활성 · 정지 · 권한(checkin.call) 잃음은 보낼 때 엔진이 거른다(줄은 남아도 받지 않음 · 저장할 때 화면이 정리).
--     - RLS 켬 · 정책 없음 · anon / authenticated 권한 없음 — 서버(서비스 롤)만 읽고 쓴다(설정 화면 · 엔진 모두 서버).
--   notification_set_off_hours_recipients(org, event_key, user_ids, actor)   목록 바꾸기(지우고 넣기)를 한 트랜잭션으로. service_role 만.
--
-- 이미 적용된 마이그레이션은 고치지 않는다. 엔진은 이 표가 없는 DB(배포 순서가 바뀐 경우)에서도 읽기 오류를 「목록 없음 = 어드민 단계 전원」으로 다뤄 돈다.

create table if not exists public.notification_off_hours_recipients (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  event_key text not null,
  user_id uuid not null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint notification_off_hours_recipients_event_check check (event_key in ('checkin.staff_call')),
  constraint notification_off_hours_recipients_unique unique (organization_id, event_key, user_id),
  constraint notification_off_hours_recipients_member_fkey
    foreign key (organization_id, user_id) references public.memberships(organization_id, user_id) on delete cascade
);

-- 회사 지우기 · 멤버 지우기 cascade 와 사람별 정리용(외래키 쪽 인덱스).
create index if not exists notification_off_hours_recipients_user_idx
  on public.notification_off_hours_recipients (user_id, organization_id);
create index if not exists notification_off_hours_recipients_created_by_idx
  on public.notification_off_hours_recipients (created_by) where created_by is not null;

comment on table public.notification_off_hours_recipients is
  'Off-hours on-call recipients per company and event (now only checkin.staff_call). Off hours (no one clocked in AND outside the work-day window) the staff-call push goes only to these people, regardless of off_hours_urgent; empty list = every admin-tier member who can receive checkin.call. Inactive / banned / capability-lost people are filtered at send time. Server (service_role) only.';

alter table public.notification_off_hours_recipients enable row level security;
revoke all on public.notification_off_hours_recipients from public, anon, authenticated;
-- 기본 권한이 service_role 에 주는 TRUNCATE · REFERENCES · TRIGGER 는 쓰지 않는다(보안 점검 2026-12-10 후보와 같은 방향).
revoke truncate, references, trigger on public.notification_off_hours_recipients from service_role;
grant select, insert, update, delete on public.notification_off_hours_recipients to service_role;

-- 목록 바꾸기 — 지우고 넣기를 한 번에(중간 상태 「빈 목록 = 어드민 전원」이 보이지 않게). 사람이 그 회사 멤버인지는 외래키가 막는다.
-- 권한(checkin.call 단계) 검사는 단계 표가 있는 서버(settings-core)가 먼저 한다 — 이 함수는 저장만.
create or replace function public.notification_set_off_hours_recipients(
  p_organization_id uuid,
  p_event_key text,
  p_user_ids uuid[],
  p_actor uuid
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_event_key is distinct from 'checkin.staff_call' then
    raise exception 'notification_set_off_hours_recipients: unsupported event' using errcode = '22023';
  end if;
  if coalesce(cardinality(p_user_ids), 0) > 50 then
    raise exception 'notification_set_off_hours_recipients: too many recipients' using errcode = '22023';
  end if;

  -- 두 사람이 동시에 저장하면(READ COMMITTED 지우고 넣기) 목록이 합쳐지거나 23505 — 회사 × 사건 단위로 줄 세운다(트랜잭션 끝에 풀림).
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text || ':' || p_event_key, 0));

  delete from public.notification_off_hours_recipients
   where organization_id = p_organization_id
     and event_key = p_event_key;

  insert into public.notification_off_hours_recipients (organization_id, event_key, user_id, created_by)
  select p_organization_id, p_event_key, u.user_id, p_actor
    from (select distinct unnest(coalesce(p_user_ids, '{}'::uuid[])) as user_id) u
   where u.user_id is not null;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

comment on function public.notification_set_off_hours_recipients(uuid, text, uuid[], uuid) is
  'Replace the off-hours on-call list of one company event in one transaction. Membership is enforced by the composite FK; capability is checked by the server first. service_role only.';

revoke all on function public.notification_set_off_hours_recipients(uuid, text, uuid[], uuid) from public, anon, authenticated;
grant execute on function public.notification_set_off_hours_recipients(uuid, text, uuid[], uuid) to service_role;
