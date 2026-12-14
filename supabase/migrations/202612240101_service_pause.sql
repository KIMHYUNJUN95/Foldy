-- 서비스 점검(service-pause) — Foldy 전체를 잠시 막는 단일 스위치 (2026-12-14).
-- 근거: docs/engineering/17-appendix/17e-0G.md §7-1. 회사 데이터 없음 — organization 칸을 두지 않는다(회사별 점검 없음).
-- 이름: `maintenance` 는 수리 요청 기능이라 쓰지 않는다 — 표는 platform_service_pause, 코드는 service-pause.
--
-- 표 두 개:
--   ① platform_service_pause — 공개 단일 행(id = 1). 켜짐 · 문구 ko/ja/en · 예상 끝 · 시작 · 바뀐 시각만. anon · authenticated 모두 읽는다
--      (로그인 전 화면 · 상태 API · Capacitor 앱 · 실시간 구독). 누가 켰는지(user uuid)는 여기 두지 않는다.
--   ② platform_service_pause_events — 운영자만 읽는 감사 기록(켬 · 고침 · 끔, 누가 · 이름 · 그때 값). 트리거가 채운다 — 아무도 직접 못 쓴다.
--
-- 시작 시각(started_at)은 트리거가 정한다(꺼짐 → 켜짐일 때 now(), 켜진 채 고치면 그대로, 끄면 비움). 받은 값은 무시한다.
-- 쓰기: 플랫폼 운영자만(is_platform_admin()) · UPDATE 만, 칸 단위(active · message_ko/ja/en · ends_at). INSERT · DELETE 권한 없음.
-- 비상시 끄기(SQL 편집기 · postgres): update public.platform_service_pause set active = false where id = 1;
--
-- 되돌리기(새 마이그레이션으로): drop table public.platform_service_pause_events; drop table public.platform_service_pause;
--   drop function public.platform_service_pause_before_update(); drop function public.platform_service_pause_after_update();

begin;
set local lock_timeout = '5s';

create table if not exists public.platform_service_pause (
  id smallint primary key default 1,
  active boolean not null default false,
  message_ko text,
  message_ja text,
  message_en text,
  ends_at timestamptz,
  started_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint platform_service_pause_single_row check (id = 1),
  constraint platform_service_pause_message_check check (
    (message_ko is null or char_length(message_ko) between 1 and 500)
    and (message_ja is null or char_length(message_ja) between 1 and 500)
    and (message_en is null or char_length(message_en) between 1 and 500)
  )
);

comment on table public.platform_service_pause is
  'Service pause (whole Foldy): single public row. Readable by anon/authenticated. Writes: platform operators only (UPDATE). Who started it lives in platform_service_pause_events.';

insert into public.platform_service_pause (id, active) values (1, false) on conflict (id) do nothing;

create table if not exists public.platform_service_pause_events (
  id bigint generated always as identity primary key,
  action text not null,
  actor_id uuid references public.profiles(id) on delete set null,
  actor_name text,
  active boolean not null,
  message_ko text,
  message_ja text,
  message_en text,
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  constraint platform_service_pause_events_action_check check (action in ('start', 'update', 'end'))
);

comment on table public.platform_service_pause_events is
  'Service pause audit trail (start/update/end, actor). Platform operators read only; written by trigger.';

create index if not exists platform_service_pause_events_created_idx
  on public.platform_service_pause_events (created_at desc);

-- 서버가 정하는 칸: started_at · updated_at · id. 과거 끝 시각은 막는다(바뀔 때만 — 그대로 둔 값은 지나도 끄기를 막지 않는다).
create or replace function public.platform_service_pause_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.id := old.id;
  if new.active then
    if not old.active then
      new.started_at := now();
    else
      new.started_at := old.started_at;
    end if;
    if new.ends_at is not null and new.ends_at is distinct from old.ends_at and new.ends_at <= now() then
      raise exception 'service pause ends_at must be in the future' using errcode = '22023';
    end if;
  else
    new.started_at := null;
    new.ends_at := null;
    new.message_ko := null;
    new.message_ja := null;
    new.message_en := null;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.platform_service_pause_before_update() from public, anon, authenticated;

drop trigger if exists platform_service_pause_before_update on public.platform_service_pause;
create trigger platform_service_pause_before_update
  before update on public.platform_service_pause
  for each row execute function public.platform_service_pause_before_update();

-- 감사 기록 — definer(기록 표에는 아무 쓰기 권한도 없다). 이름은 그때 값으로 남긴다(운영자가 다른 운영자 profiles 를 못 읽어도 보이게).
create or replace function public.platform_service_pause_after_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
begin
  if new.active = old.active
    and new.message_ko is not distinct from old.message_ko
    and new.message_ja is not distinct from old.message_ja
    and new.message_en is not distinct from old.message_en
    and new.ends_at is not distinct from old.ends_at then
    return null;
  end if;
  insert into public.platform_service_pause_events (action, actor_id, actor_name, active, message_ko, message_ja, message_en, ends_at)
  values (
    case when new.active and not old.active then 'start' when not new.active then 'end' else 'update' end,
    v_actor,
    (select p.name from public.profiles p where p.id = v_actor),
    new.active, new.message_ko, new.message_ja, new.message_en, new.ends_at
  );
  return null;
end;
$$;

revoke all on function public.platform_service_pause_after_update() from public, anon, authenticated;

drop trigger if exists platform_service_pause_after_update on public.platform_service_pause;
create trigger platform_service_pause_after_update
  after update on public.platform_service_pause
  for each row execute function public.platform_service_pause_after_update();

alter table public.platform_service_pause enable row level security;
alter table public.platform_service_pause_events enable row level security;

revoke all on public.platform_service_pause from anon, authenticated;
grant select on public.platform_service_pause to anon, authenticated;
grant update (active, message_ko, message_ja, message_en, ends_at) on public.platform_service_pause to authenticated;

revoke all on public.platform_service_pause_events from anon, authenticated;
grant select on public.platform_service_pause_events to authenticated;

drop policy if exists "anyone can read service pause" on public.platform_service_pause;
create policy "anyone can read service pause"
  on public.platform_service_pause for select to anon, authenticated
  using (true);

drop policy if exists "platform admins can update service pause" on public.platform_service_pause;
create policy "platform admins can update service pause"
  on public.platform_service_pause for update to authenticated
  using ((select public.is_platform_admin()))
  with check ((select public.is_platform_admin()));

drop policy if exists "platform admins can read service pause events" on public.platform_service_pause_events;
create policy "platform admins can read service pause events"
  on public.platform_service_pause_events for select to authenticated
  using ((select public.is_platform_admin()));

-- 실시간: 점검 화면 · 앱이 새로고침 없이 켜짐 · 꺼짐을 받는다. 공개 표만 넣는다(기록 표는 넣지 않음). 발행이 없는 환경은 건너뛴다.
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    return;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'platform_service_pause'
  ) then
    alter publication supabase_realtime add table public.platform_service_pause;
  end if;
end
$$;

commit;
