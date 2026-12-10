-- 0-J J3a — 권한 판정을 역할에서 단계(tier)로 바꾼다 (2026-12-10).
-- 근거: docs/engineering/17-appendix/17f-0J-roles.md §5 J3 · §7 R-J9 · R-J10, docs/planning/01-decision-log.md 2026-12-10 「0-J J3」.
--
-- 하는 것
--   0) 확인: 비어 있는 tier 가 하나라도 있으면 멈춘다(J2 가 모두 채웠어야 한다).
--   1) 개인 부여 · 막기 백업 — 지금 살아 있는 줄(회수 안 됨 · 기한 안 지남)을 membership_permission_overrides_j3_archive 로 복사만 한다.
--      **이 마이그레이션은 원래 표를 건드리지 않는다**(지우기는 J6). 다만 J3 뒤에도 delete_membership_atomic 이 멤버를 지울 때 원래 표의 줄을
--      회수하므로, 원래 표와 보관 표는 시간이 지나며 달라질 수 있다 — J6 은 보관 표를 기준으로 삼고 이 차이를 감안해야 한다.
--   2) memberships.tier set not null — 표가 작아 잠금은 잠깐. 0) 확인 뒤에만 건다.
--   3) R-J9: memberships_fill_tier 를 「tier 가 비었을 때만 역할 규칙으로 채움」으로 다시 정의한다(INSERT · UPDATE 같음).
--      UPDATE 에서 역할이 바뀌어도 tier 를 다시 계산하지 않는다 — 역할 · 단계를 함께 저장할 때 규칙이 이기던 문제(J2 의 알려진 한계).
--      역할을 바꿀 때 단계 계산은 apply_membership_change 가 직접 한다(아래 5).
--   4) has_capability(org, user, key) 본문을 has_tier_capability 로 넘긴다 — 이름 · 인자 · 반환 · security definer · 실행 권한은 그대로(운영은 anon 이 이미 없음)
--      그대로라 정책 91개 · 함수 9개가 손대지 않고 따라온다. 운영자 규칙(G-D1: 활성 운영자 + 활성 멤버 = 모든 키)은 has_tier_capability 에 있다.
--      역할 기본값(capability_roles) · 개인 부여 · 막기는 더 이상 판정에 들지 않는다(J-D10).
--   5) apply_membership_change 에 p_tier(기본 null) 를 더한다. tier = coalesce(p_tier, 역할이 바뀌면 새 역할 규칙, 아니면 그대로).
--      다시 활성으로 바꿀 때 tier 는 그대로(R-J10, 2026-12-10 결정) — 결과 jsonb 에 tier 를 돌려줘 앱이 기록에 남긴다.
--      개인 부여 · 막기 회수는 뺐다(이제 판정에 안 든다 — 원래 표와 보관 표의 차이를 줄인다. 단 delete_membership_atomic 은 여전히 회수해 차이가 생길 수 있음, 위 1). 결과의 revoked 는 늘 빈 목록(모양 유지).
--   4b) properties · rooms 의 「override can manage …」 정책 2개를 지운다 — has_permission_override 로 개인 부여 줄을 직접 봐서, 판정에서
--      빠지고 회수도 닫힌 개인 부여가 끊을 수 없는 쓰기 길로 남는다. 앱의 숙소 · 방 쓰기는 서버 액션(권한 키 확인) + 서비스 키라
--      권한 키 정책으로 바꾸지 않는다(브라우저 직접 쓰기 길을 새로 열지 않음).
--   4c) checkin.member_can_receive(셀프 체크인 직원 호출 · 알림 받는 사람)도 단계로 — 활성 멤버 · 정지 아님 · 활성 플랫폼 운영자 아님 · 단계 키.
--      예전 본문은 개인 부여 · 막기 표와 역할 기본값을 직접 읽었다. 운영자 빼기는 예전과 같다(문서 46 · 05).
--   6) 확인: 모든 활성 멤버 × 모든 키에서 has_capability = has_tier_capability, has_capability 의 실행 권한은 그대로(운영은 anon 이 이미 없음 — authenticated 만 확인),
--      개인 부여를 보는 정책이 0 인지, 개인 부여를 보는 함수가 public 의 has_permission_override · delete_membership_atomic 둘뿐인지(모든 스키마).
-- 하지 않는 것: 공지 대상 · 나머지 정책 정리(J4) · capability_roles · 개인 부여 표 지우기 · anon 회수(J6) · 초대가 단계 고르기(J5).
--
-- 운영 적용 순서(07 §0-J J3): (Haru 만) scripts/dev/0j-j3-haru-field-managers.sql → 앱 배포 → scripts/dev/0j-j3-apply-check.sql 로
-- dry-run(차이 목록 + md5) → 사용자 확인 → 같은 스크립트를 md5 를 넣어 실제 실행(이 파일 본문을 그 안에서 돌린다).
--
-- 되돌리기: scripts/dev/0j-j3-rollback.sql(앱을 먼저 이전 배포로) — has_capability ← 202612090101 · tier drop not null ·
--   memberships_fill_tier ← 202612130101 · 6인자 apply_membership_change **drop 뒤** 5인자 ← 202612130101(남겨 두면 앱의 이름 호출이
--   「is not unique」 로 깨진다) · 숙소 · 방 정책 2개 되살림. 백업 표는 남겨 둬도 판정에 영향 없다.

begin;
set local lock_timeout = '5s';

-- 0) 비어 있는 tier 가 없어야 한다 --------------------------------------------------------------------------
do $do$
begin
  if exists (select 1 from public.memberships m where m.tier is null) then
    raise exception 'j3: memberships with null tier exist; run the J2 backfill first';
  end if;
end;
$do$;

-- 1) 개인 부여 · 막기 백업(복사만) ------------------------------------------------------------------------
create table if not exists public.membership_permission_overrides_j3_archive (
  id uuid primary key,
  organization_id uuid not null,
  user_id uuid not null,
  permission_key text not null,
  effect text not null,
  granted_by_user_id uuid,
  reason text not null,
  expires_at timestamptz,
  revoked_at timestamptz,
  revoked_by_user_id uuid,
  created_at timestamptz not null,
  archived_at timestamptz not null default now()
);

comment on table public.membership_permission_overrides_j3_archive is
  '0-J J3: copy of per-person grants and blocks that were active when has_capability switched to tiers. Read-only backup; the source table is left untouched until J6.';

insert into public.membership_permission_overrides_j3_archive (
  id, organization_id, user_id, permission_key, effect, granted_by_user_id, reason,
  expires_at, revoked_at, revoked_by_user_id, created_at
)
select
  o.id, o.organization_id, o.user_id, o.permission_key, o.effect, o.granted_by_user_id, o.reason,
  o.expires_at, o.revoked_at, o.revoked_by_user_id, o.created_at
from public.membership_permission_overrides o
where o.revoked_at is null
  and (o.expires_at is null or o.expires_at > now())
on conflict (id) do nothing;

alter table public.membership_permission_overrides_j3_archive enable row level security;
revoke all on table public.membership_permission_overrides_j3_archive from public, anon, authenticated;
grant select on table public.membership_permission_overrides_j3_archive to service_role;

-- 2) tier 는 이제 비지 않는다 ---------------------------------------------------------------------------
alter table public.memberships alter column tier set not null;

-- 3) R-J9: 트리거는 비었을 때만 채운다 -------------------------------------------------------------------
create or replace function public.memberships_fill_tier()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  -- fill only when empty; a role change never re-derives tier here (apply_membership_change decides tier)
  if new.tier is null then
    new.tier := public.default_tier_for_role(new.role);
  end if;
  return new;
end;
$function$;

-- 0-J J3: 비었을 때만 역할 규칙. 역할을 바꿀 때 단계는 apply_membership_change 가 정한다(R-J9).
comment on function public.memberships_fill_tier() is
  '0-J J3: safety net only. A null tier (INSERT or UPDATE) is filled with default_tier_for_role(role). A role change does not re-derive tier here; apply_membership_change sets it (R-J9).';

revoke all on function public.memberships_fill_tier() from public, anon, authenticated;

-- 4) has_capability = 단계 판정 ----------------------------------------------------------------------------
create or replace function public.has_capability(
  target_organization_id uuid,
  target_user_id uuid,
  target_capability text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select public.has_tier_capability(target_organization_id, target_user_id, target_capability);
$function$;

-- 0-J J3: 단계만 본다. 개인 부여 · 막기 · 역할 기본값은 판정에 들지 않는다.
comment on function public.has_capability(uuid, uuid, text) is
  '0-J J3: delegates to has_tier_capability. Active membership tier -> capability_tiers; active operator + active member = every key (G-D1). Role defaults (capability_roles) and per-person grants or blocks no longer count (J-D10). Signature and grants unchanged so every policy follows.';

-- 4b) 개인 부여로 숙소 · 방을 직접 쓰던 정책 삭제 --------------------------------------------------------------
-- 0-J J3: 개인 부여는 판정에서 빠졌고 회수 문도 닫혔다 — 이 두 정책이 남으면 끊을 수 없는 쓰기 길이 된다.
-- 앱의 숙소 · 방 쓰기는 서버 액션이 권한 키를 확인한 뒤 서비스 키로 한다(브라우저 직접 쓰기 길 없음) — 권한 키 정책으로 바꾸지 않고 지운다(새 직접 쓰기 길을 만들지 않음).
drop policy if exists "override can manage properties" on public.properties;
drop policy if exists "override can manage rooms" on public.rooms;

-- 4c) 셀프 체크인 받는 사람 규칙도 단계로 -------------------------------------------------------------------
-- 0-J J3: checkin.member_can_receive 는 앱의 memberIdsWithCapability 와 같은 규칙을 따로 들고 있었다(역할 기본값 + 개인 부여 · 막기).
-- 앱이 단계로 바뀌었으니 같이 바꾼다 — has_tier_capability(단계) + Auth 정지 계정 빼기 + 활성 플랫폼 운영자 빼기(예전처럼 운영자 통과는 받는 사람이 아님).
-- 이름 · 인자 · 실행 권한(service_role 만) 그대로. has_tier_capability 의 「자기 자신만」 검사(auth.uid() 가 null 이거나 본인) 를 물려받으므로
-- 반드시 서비스 키로만 부른다(로그인 사용자로 부르면 받는 사람이 부른 사람 하나로 줄어든다 — 17f R-J19).
create or replace function checkin.member_can_receive(p_organization_id uuid, p_user_id uuid, p_capability text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.memberships m
    where m.organization_id = p_organization_id
      and m.user_id = p_user_id
      and m.status = 'active'
      and not exists (
        select 1 from auth.users u
        where u.id = m.user_id and u.banned_until > now()
      )
      -- 플랫폼 운영자 통과(G-D1)는 받는 사람에 넣지 않는다(문서 46 · 05 — 예전 본문과 같음). 받은 뒤 이어 가기는 can_take_call 이 따로 허락한다.
      and not exists (
        select 1 from public.platform_admins pa
        where pa.user_id = m.user_id and pa.is_active = true
      )
      and public.has_tier_capability(p_organization_id, p_user_id, p_capability)
  );
$function$;

comment on function checkin.member_can_receive(uuid, uuid, text) is
  '0-J J3: active member, not Auth-banned, not an active platform operator, has_tier_capability (tier map). Operators are not recipients (can_take_call lets them continue a call). Role defaults and per-person grants or blocks no longer count. service_role only.';

-- 5) apply_membership_change(+ p_tier) ---------------------------------------------------------------------
drop function if exists public.apply_membership_change(
  uuid, uuid, public.organization_role, public.organization_role, public.membership_status
);

create or replace function public.apply_membership_change(
  p_membership_id uuid,
  p_actor_user_id uuid,
  p_expected_role public.organization_role,
  p_role public.organization_role default null,
  p_status public.membership_status default null,
  p_tier public.org_tier default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_m public.memberships%rowtype;
  v_role_changed boolean;
  v_tier public.org_tier;
begin
  select * into v_m from public.memberships m where m.id = p_membership_id for update;
  if not found then
    return jsonb_build_object('result', 'not_found');
  end if;
  if p_expected_role is not null and v_m.role <> p_expected_role then
    return jsonb_build_object('result', 'stale');
  end if;

  v_role_changed := p_role is not null and p_role <> v_m.role;
  -- explicit tier wins; a role change takes the new role default; otherwise (including reactivation) tier is kept
  v_tier := coalesce(
    p_tier,
    case when v_role_changed then public.default_tier_for_role(p_role) else v_m.tier end
  );

  begin
    update public.memberships m
       set role = coalesce(p_role, m.role),
           tier = v_tier,
           status = coalesce(p_status, m.status),
           attendance_payroll_admin = case when v_role_changed then false else m.attendance_payroll_admin end,
           leave_approver_role = case when v_role_changed then null else m.leave_approver_role end
     where m.id = p_membership_id
    returning m.tier into v_tier;
  exception when raise_exception then
    if sqlerrm = 'last_owner' then
      return jsonb_build_object('result', 'last_owner');
    end if;
    raise;
  end;

  return jsonb_build_object('result', 'ok', 'revoked', '[]'::jsonb, 'tier', v_tier);
end;
$function$;

-- 0-J J3: 역할 · 상태 · 단계 바꾸기 한 거래. 개인 부여 회수 없음(판정에 안 듦). 결과에 tier.
comment on function public.apply_membership_change(
  uuid, uuid, public.organization_role, public.organization_role, public.membership_status, public.org_tier
) is
  '0-J J3: changes role, status and tier in one transaction. tier = coalesce(p_tier, default for the new role when the role changes, current tier). Reactivation keeps the tier (R-J10). Per-person grants are no longer revoked (they no longer count). Returns result, revoked (always empty) and tier.';

revoke all on function public.apply_membership_change(
  uuid, uuid, public.organization_role, public.organization_role, public.membership_status, public.org_tier
) from public, anon, authenticated;
grant execute on function public.apply_membership_change(
  uuid, uuid, public.organization_role, public.organization_role, public.membership_status, public.org_tier
) to service_role;

-- 6) 확인 ------------------------------------------------------------------------------------------------
do $do$
declare
  v_mismatch int;
begin
  select count(*) into v_mismatch
  from public.memberships m
  cross join public.capability_policies cp
  where m.status = 'active'
    and public.has_capability(m.organization_id, m.user_id, cp.capability)
        is distinct from public.has_tier_capability(m.organization_id, m.user_id, cp.capability);
  if v_mismatch > 0 then
    raise exception 'j3: has_capability differs from has_tier_capability for % member-key pairs', v_mismatch;
  end if;

  -- 로그인 사용자 실행 권한만 확인(운영은 anon 실행을 보안 점검에서 이미 회수함 — 그대로 둔다)
  if not has_function_privilege('authenticated', 'public.has_capability(uuid, uuid, text)', 'execute') then
    raise exception 'j3: has_capability lost authenticated execute';
  end if;

  -- 개인 부여를 보는 정책 0 — 함수 호출(has_permission_override)과 표 직접 읽기(보관 표 이름은 빼고) 둘 다 본다.
  if exists (
    select 1 from pg_policies p
    where coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '') ilike '%has_permission_override%'
       or regexp_replace(coalesce(p.qual, '') || ' ' || coalesce(p.with_check, ''),
                         'membership_permission_overrides_j3_archive', '', 'g') ilike '%membership_permission_overrides%'
  ) then
    raise exception 'j3: a policy still reads per-person overrides';
  end if;

  -- 개인 부여를 보는 함수는 public 의 두 개뿐 — 모든 스키마(시스템 · 확장 함수 빼고), 표 읽기와 has_permission_override 호출 둘 다.
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname not in ('pg_catalog', 'information_schema')
      and n.nspname not like 'pg\_%'
      and not exists (
        select 1 from pg_depend d
        where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e'
      )
      and p.prokind in ('f', 'p')
      and not (n.nspname = 'public' and p.proname in ('has_permission_override', 'delete_membership_atomic'))
      and (
        p.prosrc ilike '%has_permission_override(%'
        or regexp_replace(p.prosrc, 'membership_permission_overrides_j3_archive', '', 'g') ilike '%membership_permission_overrides%'
      )
  ) then
    raise exception 'j3: a function still reads per-person overrides';
  end if;

  if exists (
    select 1 from information_schema.columns c
    where c.table_schema = 'public' and c.table_name = 'memberships' and c.column_name = 'tier' and c.is_nullable = 'YES'
  ) then
    raise exception 'j3: memberships.tier is still nullable';
  end if;
end;
$do$;

commit;
