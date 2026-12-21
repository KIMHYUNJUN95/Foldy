-- 0-D ⑤ S3-3 — 버린 손님 링크 id 기록: 다시 만들어 버린 손님 체크인 주소(`/p/<guest_link_id>`)는 다시 쓰이지 않는다(2026-12-21).
-- 계획: docs/planning/22-pms-productization-workflow.md 「0-D ⑤」 묶음 S3 · 결정: docs/planning/01-decision-log.md
--       「버린 손님 링크 id 는 기록하고 다시 쓰지 않는다」.
--
-- 이 파일은 **스키마만** 바꾼다. 회사 이름 · 건물 이름 · 조직 id · slug 는 넣지 않는다(CLAUDE.md 규칙 11).
--
-- 왜: 손님 링크 id 는 모든 회사를 통틀어 하나이고(202701230101), 인쇄한 QR · 보낸 메시지에 남는다. 한 회사가 버린 id 를
--   다른 회사(또는 같은 회사의 다른 건물)가 받으면 옛 QR 을 찍은 손님이 엉뚱한 숙소의 체크인 화면에 들어간다.
--   → 버린 id 를 따로 적어 두고 DB 가 다시 쓰기를 막는다. 체크인 앱은 버린 id 에 「더 이상 쓸 수 없는 링크」 안내를 보여 준다.
--
-- public.buildings_retired_guest_links (새 표):
--   * guest_link_id text primary key        버린 id(주소에 있던 값 그대로).
--   * organization_id uuid null             버린 회사. 회사가 지워지면 null(기록은 남는다 — id 는 여전히 못 쓴다).
--   * building_id uuid null                 그 id 를 쓰던 건물. 건물이 지워지면 null.
--   * retired_at timestamptz not null       버린 때.
--   줄은 **트리거만** 넣는다. 고치기 · 지우기는 누구에게도 열려 있지 않다(service_role 은 SELECT 만).
--
-- public.buildings 트리거 3개(함수 하나 — public.buildings_guard_guest_link, security definer):
--   (a) guest_link_id 가 바뀌면 옛 값을 버린 목록에 넣는다(AFTER UPDATE).
--   (b) 새 줄 · 바뀐 값이 버린 목록에 있으면 거절한다 — unique_violation(23505). 쓰는 쪽은 유일 인덱스 충돌과 똑같이
--       「다른 id 를 고르세요」로 다룬다(AFTER INSERT · AFTER UPDATE).
--       BEFORE 가 아니라 AFTER 인 이유: 동시에 한쪽이 id 를 버리고 다른 쪽이 그 id 를 가져가려 하면, 가져가는 쪽은 유일 인덱스에서
--       버리는 쪽이 끝나기를 기다린다. AFTER 트리거는 그 뒤에 돌아(READ COMMITTED — 문장마다 새 스냅샷) 방금 커밋된 버린 줄을 본다.
--       **전제: READ COMMITTED**(Postgres · PostgREST 기본). REPEATABLE READ / SERIALIZABLE 트랜잭션에서 buildings 를 쓰면
--       트리거가 그사이 커밋된 버린 줄을 못 볼 수 있다 — 그 격리 수준으로 guest_link_id 를 쓰는 코드를 만들지 않는다.
--   (c) 건물이 지워지면 그 건물의 id 를 버린 목록에 넣는다(AFTER DELETE). 회사가 통째로 지워지는 중이면 organization_id 는 null.
--
-- 권한: RLS 켬 · 정책 없음. anon · authenticated 는 아무 권한도 없다(TRUNCATE 포함). service_role = SELECT 만
--   (체크인 앱 서버가 버린 id 인지 한 줄 읽는다). 넣기는 security definer 트리거가 표 주인 권한으로 한다.
--   함수 실행 권한은 public · anon · authenticated 에서 회수(트리거 함수라 직접 부를 일이 없다).
--
-- 잠금: buildings 에 트리거를 다는 동안 SHARE ROW EXCLUSIVE(순간). 새 표의 외래 키 때문에 public.organizations 와
--   public.buildings 에도 SHARE ROW EXCLUSIVE 가 잠깐 걸린다(읽기는 안 막고, 그 순간의 쓰기만 기다린다). lock_timeout 5초 — 넘으면 다시 실행.
--
-- 읽을 때 주의: 이 표는 회사에 걸쳐 있다(버린 id 는 모든 회사가 못 쓴다) + organization_id 가 null 일 수 있다.
--   「버린 id 인가」 판정에는 회사 조건(orgScoped 등)을 걸지 않는다 — guest_link_id 하나로만 읽는다.
--   회사 · 건물 칸은 운영 기록용이고 손님 화면에 내보내지 않는다.
--
-- 적용 순서(운영): 202701230101 → 체크인 칸 시드 → **이 마이그레이션** → S3-3 배포(체크인 앱 + 메인 앱).
--   이 표가 없는데 S3-3 체크인 앱이 먼저 나가면 없는 주소(오타)를 열 때 오류 화면이 난다(맞는 주소는 열린다).
--   메인 앱의 「다시 만들기」는 이 마이그레이션 없이도 id 를 바꾸지만 옛 id 가 기록되지 않는다 → 반드시 먼저 적용.
--
-- 되돌리기(rollback) — 「다시 만들기」가 있는 앱을 먼저 되돌린다. 버린 id 기록이 사라진다(그 id 를 다시 쓸 수 있게 된다):
--   drop trigger if exists buildings_guest_link_check on public.buildings;
--   drop trigger if exists buildings_guest_link_retire on public.buildings;
--   drop trigger if exists buildings_guest_link_retire_deleted on public.buildings;
--   drop function if exists public.buildings_guard_guest_link();
--   drop table if exists public.buildings_retired_guest_links;
--
-- 재실행 안전: create table if not exists · create or replace function · drop trigger if exists 뒤 다시 · revoke / grant 는 되풀이해도 같다.
--
-- 확인(읽기만):
--   select tgname, tgenabled from pg_trigger where tgrelid = 'public.buildings'::regclass and tgname like 'buildings_guest_link%';  -- 3줄
--   select relrowsecurity from pg_class where oid = 'public.buildings_retired_guest_links'::regclass;                              -- t
--   select grantee, privilege_type from information_schema.role_table_grants
--    where table_name = 'buildings_retired_guest_links' and grantee in ('anon','authenticated','service_role') order by 1, 2;
--   -- 기대: service_role SELECT 한 줄뿐.
--   select count(*) from pg_policies where tablename = 'buildings_retired_guest_links';                                            -- 0
--   select has_function_privilege('authenticated', 'public.buildings_guard_guest_link()', 'execute');                             -- f

begin;

set local lock_timeout = '5s';

create table if not exists public.buildings_retired_guest_links (
  guest_link_id text primary key,
  organization_id uuid references public.organizations(id) on delete set null,
  building_id uuid references public.buildings(id) on delete set null,
  retired_at timestamptz not null default now()
);

comment on table public.buildings_retired_guest_links is
  'Retired guest check-in link ids. Rows are written only by the buildings triggers; an id listed here can never be assigned to any building again.';

-- 회사 · 건물이 지워질 때 set null 이 표 전체를 훑지 않게.
create index if not exists buildings_retired_guest_links_org_idx
  on public.buildings_retired_guest_links (organization_id) where organization_id is not null;
create index if not exists buildings_retired_guest_links_building_idx
  on public.buildings_retired_guest_links (building_id) where building_id is not null;

alter table public.buildings_retired_guest_links enable row level security;

revoke all on table public.buildings_retired_guest_links from public, anon, authenticated, service_role;
grant select on table public.buildings_retired_guest_links to service_role;

create or replace function public.buildings_guard_guest_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    -- 회사가 통째로 지워지는 중이면 그 회사 줄은 이미 없다 → null(FK 위반을 피한다).
    insert into public.buildings_retired_guest_links (guest_link_id, organization_id, building_id)
    values (old.guest_link_id, (select o.id from public.organizations o where o.id = old.organization_id), null)
    on conflict (guest_link_id) do nothing;
    return old;
  end if;

  if exists (select 1 from public.buildings_retired_guest_links r where r.guest_link_id = new.guest_link_id) then
    raise exception 'guest_link_id is retired and cannot be reused'
      using errcode = 'unique_violation', constraint = 'buildings_guest_link_id_retired';
  end if;

  if tg_op = 'UPDATE' then
    insert into public.buildings_retired_guest_links (guest_link_id, organization_id, building_id)
    values (old.guest_link_id, new.organization_id, new.id)
    on conflict (guest_link_id) do nothing;
  end if;
  return new;
end;
$$;

revoke all on function public.buildings_guard_guest_link() from public, anon, authenticated;

drop trigger if exists buildings_guest_link_check on public.buildings;
create trigger buildings_guest_link_check
  after insert on public.buildings
  for each row execute function public.buildings_guard_guest_link();

drop trigger if exists buildings_guest_link_retire on public.buildings;
create trigger buildings_guest_link_retire
  after update on public.buildings
  for each row
  when (old.guest_link_id is distinct from new.guest_link_id)
  execute function public.buildings_guard_guest_link();

drop trigger if exists buildings_guest_link_retire_deleted on public.buildings;
create trigger buildings_guest_link_retire_deleted
  after delete on public.buildings
  for each row execute function public.buildings_guard_guest_link();

commit;
