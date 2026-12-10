-- 0-J J3e — 근무 조건 표(work_conditions) + 소속 지점(memberships.home_site_id): 청소 「처음 출근 시각」 기본값을 역할에서 회사 설정으로 (2026-12-10).
-- 근거: docs/engineering/17-appendix/17f-0J-roles.md §3-5 · §5 「J3e 결과」 · docs/engineering/07-environment-setup.md 「0-J J3e」.
--
-- 하는 것
--   1) public.work_conditions — 회사 × 지점(site_id, null = 회사 기본) × 팀 종류(team_kind) 마다 처음 출근 시각 한 줄.
--      유일: (organization_id, team_kind) where site_id is null · (organization_id, site_id, team_kind) where site_id is not null.
--      지점은 같은 회사 것만: attendance_sites 에 unique (organization_id, id) 를 더하고 복합 외래 키(지점을 지우면 그 줄도 지움).
--   2) RLS — 읽기: 그 회사 활성 멤버 + 플랫폼 접근(G3). 쓰기: has_capability(..., 'work_conditions.manage').
--   3) memberships.home_site_id — 사람마다 소속 지점(같은 회사 지점만, 지점을 지우면 빈 칸). 바꾸기는 work_conditions.manage 만(트리거).
-- 채우기 없음(사용자 결정 2026-12-10): 회사 값 · 사람별 값을 넣지 않는다 — 설정 전까지 모두 09:00. 회사 어드민이 배포 뒤 직접 넣는다.
-- 읽는 순서(src/lib/work-conditions.ts): 사람별 값 → 소속 지점 × 팀 종류 → 회사 기본 × 팀 종류 → 09:00.
-- 하지 않는 것: 교육 담당 기본값(J6) · 현장 모드 · 현장 업무 역할 표 · 정한 시각 전 출근 막기(다음 기획).
--
-- 운영 적용 순서(07 「0-J J3e」): scripts/dev/0j-j3e-apply-check.sql(적용 전) → 이 파일 → 같은 확인(적용 후) → 배포.
-- 되돌리기: scripts/dev/0j-j3e-rollback.sql.

begin;
set local lock_timeout = '5s';

-- 1) 표 ------------------------------------------------------------------------------------------------
alter table public.attendance_sites
  add constraint attendance_sites_organization_id_id_key unique (organization_id, id);

create table public.work_conditions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  site_id uuid,
  team_kind public.team_kind not null,
  first_start_time time not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  constraint work_conditions_site_same_org_fkey
    foreign key (organization_id, site_id) references public.attendance_sites (organization_id, id) on delete cascade
);

comment on table public.work_conditions is
  '0-J J3e work conditions: company x site (null = company default) x team kind. Today only the cleaning first start time. Read order: per-person value, then home site row, then company default row, then 09:00 (src/lib/work-conditions.ts).';

create unique index work_conditions_company_default_key
  on public.work_conditions (organization_id, team_kind) where site_id is null;
create unique index work_conditions_site_key
  on public.work_conditions (organization_id, site_id, team_kind) where site_id is not null;

-- 2) RLS · 권한 ----------------------------------------------------------------------------------------
alter table public.work_conditions enable row level security;

create policy "members read work conditions" on public.work_conditions
  for select to authenticated
  using (
    (((select auth.uid()) is not null) and organization_id = any((select public.current_user_active_organization_ids())::uuid[]))
    or organization_id = any((select public.platform_access_organization_ids())::uuid[])
  );

create policy "work condition managers insert" on public.work_conditions
  for insert to authenticated
  with check (public.has_capability(organization_id, (select auth.uid()), 'work_conditions.manage'));

create policy "work condition managers update" on public.work_conditions
  for update to authenticated
  using (public.has_capability(organization_id, (select auth.uid()), 'work_conditions.manage'))
  with check (public.has_capability(organization_id, (select auth.uid()), 'work_conditions.manage'));

create policy "work condition managers delete" on public.work_conditions
  for delete to authenticated
  using (public.has_capability(organization_id, (select auth.uid()), 'work_conditions.manage'));

revoke all on table public.work_conditions from public, anon, authenticated;
grant select, insert, update, delete on table public.work_conditions to authenticated;
grant select, insert, update, delete on table public.work_conditions to service_role;

-- 3) 소속 지점(memberships.home_site_id) --------------------------------------------------------------
-- 사람마다 한 지점(배정 담당마다가 아니라 사람에게 — cleaning_staff_profiles 는 담당 × 사람이라 두지 않는다).
-- 같은 회사 지점만(복합 외래 키 · MATCH SIMPLE — 비어 있으면 검사 없음). 지점을 지우면 그 사람 칸만 비운다(열 목록 SET NULL, PG15+).
alter table public.memberships add column home_site_id uuid;
alter table public.memberships
  add constraint memberships_home_site_same_org_fkey
  foreign key (organization_id, home_site_id) references public.attendance_sites (organization_id, id)
  on delete set null (home_site_id);
create index memberships_home_site_idx on public.memberships (organization_id, home_site_id) where home_site_id is not null;

comment on column public.memberships.home_site_id is
  '0-J J3e home site (attendance_sites, same organization). Picks the site row of work_conditions. Only work_conditions.manage (server action, service role) may change it - guarded by memberships_guard_home_site.';

-- 바꾸기 막기 — 지금 authenticated 에는 memberships UPDATE · INSERT 권한도 정책도 없다(쓰기는 모두 서버 액션 · service_role RPC).
-- 그래도 앞으로 열린 길이 생겨도 이 칸은 work_conditions.manage(또는 서버 · 마이그레이션)만 바꾸게 트리거로 한 번 더 막는다.
create or replace function public.memberships_guard_home_site()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.home_site_id is not distinct from old.home_site_id then
    return new;
  end if;
  if tg_op = 'INSERT' and new.home_site_id is null then
    return new;
  end if;
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if public.has_capability(new.organization_id, (select auth.uid()), 'work_conditions.manage') then
    return new;
  end if;
  raise exception 'home_site_id can only be changed with work_conditions.manage' using errcode = '42501';
end;
$$;

revoke all on function public.memberships_guard_home_site() from public, anon, authenticated;

create trigger memberships_guard_home_site
  before insert or update of home_site_id on public.memberships
  for each row execute function public.memberships_guard_home_site();

commit;
