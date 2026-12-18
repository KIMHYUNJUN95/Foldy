-- 0-J J6c 1단계 ① — 데이터 옮기기(아무것도 지우지 않는다). 기존 마이그레이션은 고치지 않는다.
-- 기준: docs/engineering/17-appendix/17g-J6c-role-removal.md §4 「1단계」 1번 · §7 결정 2 · 결정 3.
-- 적용 순서: 이 파일 → 202701180201_j6c_role_free_functions.sql. 앱 배포와 순서 상관없음(지금 앱은 이 값과 옛 역할을 함께 본다).
-- 같은 값을 두 번 넣어도 안전하다(on conflict … where · not exists). 회사 이름 · id 에 기대지 않고 조건으로만 고른다(규칙 11).
--
-- 1) 교육 담당 — 활성 현장 관리자(role = field_manager)의 cleaning_staff_profiles.trainer 를 켠다.
--    ★ 이 표의 열쇠는 (organization_id, owner_id, user_id) 다. 사람별 설정은 **배정 담당(owner)마다 따로**이고, 지금 앱은
--      「trainer 이거나 현장 관리자」라서 현장 관리자는 **어느 배정 담당이 보든** 교육 담당이다. 2단계에서 역할을 빼도 같게
--      보이려면 배정 담당마다 한 줄씩 켜야 한다. 배정 담당 = 그 회사 활성 멤버 중 cleaning.assign 권한이 있는 사람
--      + 이미 배정 설정 표 4개(사람별 · 배정 설정 · 고정 담당 · 방 설정)에 owner 로 남아 있는 사람(그만둔 사람이 넣은 배정도
--      알바 화면에서 그 사람 설정으로 읽힌다). 줄이 없으면 기본값으로 새로 넣고, 있으면 trainer 만 켠다.
--    새 줄의 다른 칸은 DB 기본값 = 앱의 빈 설정(EMPTY_PROFILE)과 같다 — 시작 시각 · 견습 · 큰 방 · 메모 표시는 바뀌지 않는다.
--    이 뒤로 새로 생기는 배정 담당에게는 켜지지 않는다(결정 2: 그 뒤로는 누구든 켜고 끈다).
-- 2) 고용 이력 — 아르바이트(role = part_time_staff, 상태 활성 · 초대됨 · 정지) 중 이 회사 고용 이력이 **한 줄도 없는** 사람에게
--    시급(hourly) 줄 하나. 초대됨 · 정지도 넣는 까닭: 1단계 ② 뒤 DB 는 이력이 없으면 월급으로 보므로, 나중에 활성이 되는
--    아르바이트가 월급으로 보이지 않게 한다(나간 사람 left 는 넣지 않는다).
--    시작일 = 멤버십이 생긴 날 · 합류한 날 중 이른 날(회사 시간대 날짜). 지금 앱 · DB 는 이력이 없으면 역할로 시급을 짐작해 모든
--    날짜가 시급이었다 — 그 전 날짜는 근무 기록이 있을 수 없어 결과가 같다. 끝일 없음(열린 줄 하나 규칙 지킴).
--    쓴 사람(created_by_user_id) = 그 회사에서 고용 형태를 바꿀 수 있는 활성 멤버 한 명(플랫폼 운영자가 아닌 사람 먼저 →
--    합류 · 생성 순 → user_id). 고용 이력 판정 트리거가 쓴 사람이 어드민인지 본다(employment_type_history_admin_only).
--    그런 사람이 없는 회사는 건너뛴다 — 그 대신 아래 확인이 **멈춘다**: 세 상태의 아르바이트 중 「회사 날짜 오늘을 덮는 이력 줄」이
--    없는 사람이 남으면 raise exception(손으로 이력을 넣은 뒤 다시 적용). 급여 단가는 넣지 않는다(결정 3).
--
-- ── 확인 SQL(읽기 전용 — 적용 전 · 뒤에 대시보드 SQL 에디터에서 그대로 돌린다) ─────────────────────────────────────────────
-- 운영 2026-12-17 조회 기준 기대값: 적용 전 fm 4(고객 1번 2 · 데모 2) · trainer 켜진 fm 0 · 사람별 줄 없는 fm 3 · 이력 없는 아르바이트 1(데모).
-- 적용 뒤: fm_pairs_off 0 · pt_without_history 0 · pt_without_cover_today 0(0 이 아니면 적용이 멈춘다 · 202701180201 도 멈춘다).
--
-- with fm as (
--   select m.organization_id, m.user_id from public.memberships m
--   where m.status = 'active' and m.role = 'field_manager'
-- ), owners as (
--   select m.organization_id, m.user_id as owner_id from public.memberships m
--   where m.status = 'active' and public.has_capability(m.organization_id, m.user_id, 'cleaning.assign')
--   union select organization_id, owner_id from public.cleaning_staff_profiles
--   union select organization_id, owner_id from public.cleaning_assign_settings
--   union select organization_id, owner_id from public.cleaning_fixed_staff
--   union select organization_id, owner_id from public.cleaning_room_settings
-- )
-- select
--   (select count(*) from fm) as fm,
--   (select count(*) from fm where exists (select 1 from public.cleaning_staff_profiles p
--      where p.organization_id = fm.organization_id and p.user_id = fm.user_id and p.trainer)) as fm_trainer_on_any_owner,
--   (select count(*) from fm where not exists (select 1 from public.cleaning_staff_profiles p
--      where p.organization_id = fm.organization_id and p.user_id = fm.user_id)) as fm_without_profile_row,
--   (select count(*) from fm join owners o on o.organization_id = fm.organization_id
--      where not exists (select 1 from public.cleaning_staff_profiles p where p.organization_id = fm.organization_id
--        and p.owner_id = o.owner_id and p.user_id = fm.user_id and p.trainer)) as fm_pairs_off,
--   (select count(*) from public.memberships m where m.status in ('active', 'invited', 'suspended') and m.role = 'part_time_staff'
--      and not exists (select 1 from public.employment_type_history h
--        where h.organization_id = m.organization_id and h.user_id = m.user_id)) as pt_without_history,
--   (select count(*) from public.memberships m join public.organizations o on o.id = m.organization_id
--      where m.status in ('active', 'invited', 'suspended') and m.role = 'part_time_staff'
--      and not exists (select 1 from public.employment_type_history h
--        where h.organization_id = m.organization_id and h.user_id = m.user_id
--          and h.effective_from <= (now() at time zone coalesce(o.timezone, 'UTC'))::date
--          and (h.effective_to is null or h.effective_to >= (now() at time zone coalesce(o.timezone, 'UTC'))::date))
--   ) as pt_without_cover_today;
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

begin;
set local lock_timeout = '5s';

-- 1) 교육 담당 -------------------------------------------------------------------------------------------------------
with fm as (
  select m.organization_id, m.user_id
  from public.memberships m
  where m.status = 'active'::public.membership_status
    and m.role = 'field_manager'::public.organization_role
),
owners as (
  select m.organization_id, m.user_id as owner_id
  from public.memberships m
  where m.status = 'active'::public.membership_status
    and m.organization_id in (select fm.organization_id from fm)
    and public.has_capability(m.organization_id, m.user_id, 'cleaning.assign')
  union
  select p.organization_id, p.owner_id from public.cleaning_staff_profiles p
  where p.organization_id in (select fm.organization_id from fm)
  union
  select s.organization_id, s.owner_id from public.cleaning_assign_settings s
  where s.organization_id in (select fm.organization_id from fm)
  union
  select f.organization_id, f.owner_id from public.cleaning_fixed_staff f
  where f.organization_id in (select fm.organization_id from fm)
  union
  select r.organization_id, r.owner_id from public.cleaning_room_settings r
  where r.organization_id in (select fm.organization_id from fm)
)
insert into public.cleaning_staff_profiles as p (organization_id, owner_id, user_id, trainer, updated_at)
select o.organization_id, o.owner_id, fm.user_id, true, now()
from fm
join owners o on o.organization_id = fm.organization_id
on conflict (organization_id, owner_id, user_id) do update
  set trainer = true,
      updated_at = now()
  where p.trainer is distinct from true;

-- 2) 이력 없는 아르바이트의 시급 줄 ---------------------------------------------------------------------------------------
insert into public.employment_type_history
  (organization_id, user_id, employment_type, effective_from, effective_to, created_by_user_id)
select m.organization_id,
       m.user_id,
       'hourly',
       (least(coalesce(m.joined_at, m.created_at), m.created_at) at time zone coalesce(o.timezone, 'UTC'))::date,
       null,
       w.user_id
from public.memberships m
join public.organizations o on o.id = m.organization_id
cross join lateral (
  select am.user_id
  from public.memberships am
  where am.organization_id = m.organization_id
    and am.status = 'active'::public.membership_status
    and public.can_change_employment_type(am.organization_id, am.user_id)
  order by exists (
             select 1 from public.platform_admins pa
             where pa.user_id = am.user_id and pa.is_active
           ),
           am.joined_at nulls last,
           am.created_at,
           am.user_id
  limit 1
) w
where m.status in ('active'::public.membership_status, 'invited'::public.membership_status, 'suspended'::public.membership_status)
  and m.role = 'part_time_staff'::public.organization_role
  and not exists (
    select 1 from public.employment_type_history h
    where h.organization_id = m.organization_id
      and h.user_id = m.user_id
  );

-- 3) 확인 — 어긋나면 멈춘다(데이터를 더 고치지 않는다) ------------------------------------------------------------------
do $check$
declare
  v_pt_left integer;
  v_fm_off integer;
begin
  -- 세 상태의 아르바이트는 모두 회사 날짜 오늘을 덮는 이력 줄이 있어야 한다(없으면 1단계 ② 뒤 월급으로 보인다).
  -- 남는 경우: 고용 형태를 바꿀 수 있는 활성 멤버가 없는 회사 · 이력이 있지만 오늘을 덮지 않는 사람(끝난 줄만 · 앞날 시작).
  select count(*) into v_pt_left
  from public.memberships m
  join public.organizations o on o.id = m.organization_id
  where m.status in ('active'::public.membership_status, 'invited'::public.membership_status, 'suspended'::public.membership_status)
    and m.role = 'part_time_staff'::public.organization_role
    and not exists (
      select 1 from public.employment_type_history h
      where h.organization_id = m.organization_id
        and h.user_id = m.user_id
        and h.effective_from <= (now() at time zone coalesce(o.timezone, 'UTC'))::date
        and (h.effective_to is null or h.effective_to >= (now() at time zone coalesce(o.timezone, 'UTC'))::date)
    );
  if v_pt_left > 0 then
    raise exception 'j6c-1 stopped: % part-time members (active/invited/suspended) have no employment history row covering today in the company date', v_pt_left;
  end if;

  select count(*) into v_fm_off
  from public.memberships m
  where m.status = 'active'::public.membership_status
    and m.role = 'field_manager'::public.organization_role
    and exists (
      select 1 from public.cleaning_staff_profiles p
      where p.organization_id = m.organization_id and p.user_id = m.user_id and not p.trainer
    );
  if v_fm_off > 0 then
    raise exception 'j6c-1 stopped: % active field managers still have trainer off', v_fm_off;
  end if;
end
$check$;

commit;
