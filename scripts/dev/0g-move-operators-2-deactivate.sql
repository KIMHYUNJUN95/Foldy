-- 0-G G1 · 운영자 이전 ② — **남길 운영자(keep_user_id) 한 명을 뺀 모든 활성 플랫폼 운영자**를 끈다(platform_admins.is_active = false).
-- 설계: docs/engineering/17-appendix/17e-0G.md §9 G1 · §10. **① 과 G1 코드 배포가 끝난 뒤에** 돌린다.
--
-- 지우지 않고 끈다(되돌리기 = is_active 를 true 로). 끈 사람마다 활동 기록(audit_logs)을 남긴다 — audit_logs 는 회사 칸이
-- 필수라, 그 사람이 활성 멤버인 회사마다 한 줄(그 회사 관리자가 전체 로그에서 본다). 끌 대상은 모두 활성 멤버십이 있어야 한다
-- (아래 ⓒ) — 그래서 deactivated_without_log 는 늘 0 이다.
-- 실행: Supabase 대시보드 SQL 편집기(운영은 사용자가 직접). 파일 전체가 한 거래로 돈다. keep_user_id 한 곳만 바꾼다(① 과 같은 값).
-- 맨 앞 확인 두 가지 중 하나라도 어긋나면 오류로 멈추고 아무것도 끄지 않는다:
--   ⓐ keep_user_id 가 활성 운영자인가
--   ⓑ 끌 운영자의 활성 멤버십마다 **모든 권한 키**(capability_policies)에 활성 · 무기한 부여가 있는가(= ① 이 끝났는가)
--   ⓒ 끌 운영자 중 활성 멤버십이 하나도 없는 사람이 없는가(그런 사람을 끄면 모든 접근을 잃는다 — 먼저 사람이 정한다)
-- 대시보드는 마지막 결과만 보여 주므로 요약은 맨 끝 한 표다. 다시 돌려도 안전(이미 꺼진 줄은 안 건드림).

drop table if exists g1_params;
-- ▼ 남길 운영자(① 과 같은 값). 이 한 곳만 바꾼다.
create temp table g1_params as
  select '00000000-0000-0000-0000-000000000000'::uuid as keep_user_id;

do $$
declare
  missing int;
  orphan int;
begin
  if not exists (
    select 1 from g1_params p
    join public.platform_admins pa on pa.user_id = p.keep_user_id and pa.is_active
  ) then
    raise exception '0-G ②: keep_user_id 가 활성 플랫폼 운영자가 아닙니다 — 맨 위 값을 확인하세요. 아무것도 끄지 않았습니다.';
  end if;

  select count(*) into missing
  from public.platform_admins pa
  join public.memberships m on m.user_id = pa.user_id and m.status = 'active'
  cross join public.capability_policies cp
  where pa.is_active
    and pa.user_id <> (select keep_user_id from g1_params)
    and not exists (
      select 1 from public.membership_permission_overrides o
      where o.organization_id = m.organization_id
        and o.user_id = m.user_id
        and o.permission_key = cp.capability
        and o.effect = 'grant'
        and o.revoked_at is null
        and o.expires_at is null
    );
  select count(*) into orphan
  from public.platform_admins pa
  where pa.is_active
    and pa.user_id <> (select keep_user_id from g1_params)
    and not exists (select 1 from public.memberships m where m.user_id = pa.user_id and m.status = 'active');
  if orphan > 0 then
    raise exception '0-G ②: 끌 운영자 중 활성 멤버십이 없는 사람이 % 명 있습니다 — 끄면 모든 접근을 잃습니다. 남길지 · 회사에 넣을지 먼저 정하세요. 아무것도 끄지 않았습니다.', orphan;
  end if;

  if missing > 0 then
    raise exception '0-G ②: 끌 운영자의 멤버십에 무기한 부여가 빠진 키가 % 개 있습니다 — ① 을 먼저(다시) 돌리세요. 아무것도 끄지 않았습니다.', missing;
  end if;
end $$;

with keep as (
  select keep_user_id from g1_params
),
deactivated as (
  update public.platform_admins pa
     set is_active = false
    from keep k
   where pa.is_active
     and pa.user_id <> k.keep_user_id
  returning pa.user_id
),
logged as (
  insert into public.audit_logs
    (organization_id, actor_user_id, action, target_type, target_id, metadata, feature)
  select m.organization_id, k.keep_user_id, 'member.platform_operator_off', 'user', d.user_id,
         jsonb_build_object('source', '0-G G1 operator separation'), 'users'
  from deactivated d
  join public.memberships m on m.user_id = d.user_id and m.status = 'active'
  cross join keep k
  returning target_id
)
select
  (select count(*) from deactivated)              as operators_deactivated,
  (select count(*) from logged)                   as audit_rows,
  (select count(*) from deactivated d
    where not exists (select 1 from logged l where l.target_id = d.user_id)) as deactivated_without_log,
  (select count(*) from public.platform_admins where is_active)
    - (select count(*) from deactivated)          as active_operators_left; -- 1 이어야 한다
