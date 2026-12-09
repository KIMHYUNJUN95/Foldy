-- 0-G G1 · 운영자 이전 ① — **남길 운영자(keep_user_id) 한 명을 뺀 모든 활성 플랫폼 운영자**에게, 그들이 활성 멤버인
-- **모든 회사**에서 모든 권한 키를 무기한 개인 부여로 준다. 설계: docs/engineering/17-appendix/17e-0G.md §9 G1 · §10.
-- 대상은 이름 목록이 아니라 「keep 제외 모든 활성 운영자」다 — 돌리기 전에 platform_admins 의 활성 줄을 한 번 보고 시작한다.
--
-- 왜: G1 코드가 들어가면 운영자의 회사 안 힘은 「멤버십 역할 + 개인 부여」로만 정해진다. 지금은 운영자 갈래(platform_bypass)로
-- 모든 키를 통과하므로, 그 힘을 그대로 이어 받게 개인 부여를 먼저 깐다(바뀐 뒤 차이 0). 그 뒤 ② 로 운영자 자리를 끈다.
--
-- 순서: 마이그레이션 202612080401 적용(새 키 5개가 capability_policies 에 있어야 같이 부여된다) → ① 이 파일(G1 배포 전)
--       → G1 코드 배포 → ② 0g-move-operators-2-deactivate.sql.
-- 실행: Supabase 대시보드 SQL 편집기(운영은 사용자가 직접). 파일 전체가 한 번에 한 거래로 돈다 — 중간에 멈추면 아무것도 안 바뀐다.
--       바꿀 곳은 맨 위 g1_params 의 keep_user_id 한 곳뿐(아래 문장들이 모두 이 값을 읽는다). 이름 · id 를 이 파일에 적어 두지 않는다.
--       keep_user_id 가 활성 운영자가 아니면 맨 앞에서 오류로 멈춘다. 대시보드는 마지막 결과만 보여 주므로 요약은 맨 끝에 한 표로 나온다.
-- 다시 돌려도 안전: 이미 있는 활성 부여는 새로 넣지 않고(새로 넣은 줄만 센다), 이미 거둔 차단은 다시 거두지 않는다.
-- 멤버십 없는 운영자: 회사가 없어 부여할 곳이 없다. 결과의 operators_without_membership 로 세고(0 이어야 한다), ② 는 그런 사람이
--   남아 있으면 멈춘다(끄면 접근을 모두 잃는다). 운영 G0 기준 0 명.
--
-- 기한 있는 부여: 활성 부여 줄(revoked_at null)에 기한이 있으면 — 지났든 남았든 — 기한을 지워 무기한으로 만든다. 운영자 갈래로
--   늘 통과하던 것과 같게(차이 0). 지난 줄은 고유 색인(…_active_uniq, revoked_at is null) 때문에 새 줄도 못 넣으므로 꼭 필요하다.
-- 차단(deny) 줄: 지금은 운영자 갈래가 차단보다 앞서 차단이 효과가 없었다. 그대로 두면 이전 뒤 그 키만 막혀 차이가 생기므로
--   같은 대상의 활성 차단 줄을 거둔다(revoked_at). 거둔 줄 수도 결과에 나온다 — 0 이 아니면 보고에 적는다.

drop table if exists g1_params;
-- ▼ 남길 운영자(platform_admins.user_id). 이 사람은 부여 · 해제 대상이 아니다. 이 한 곳만 바꾼다.
create temp table g1_params as
  select '00000000-0000-0000-0000-000000000000'::uuid as keep_user_id;

do $$
begin
  if not exists (
    select 1 from g1_params p
    join public.platform_admins pa on pa.user_id = p.keep_user_id and pa.is_active
  ) then
    raise exception '0-G ①: keep_user_id 가 활성 플랫폼 운영자가 아닙니다 — 맨 위 값을 확인하세요. 아무것도 바꾸지 않았습니다.';
  end if;
end $$;

with keep as (
  select keep_user_id from g1_params
),
targets as (
  -- 옮길 운영자(keep 제외 모든 활성 운영자) × 그가 활성 멤버인 회사.
  select distinct m.organization_id, m.user_id
  from public.platform_admins pa
  join public.memberships m on m.user_id = pa.user_id and m.status = 'active'
  cross join keep k
  where pa.is_active
    and pa.user_id <> k.keep_user_id
),
revoked_denies as (
  update public.membership_permission_overrides o
     set revoked_at = now(),
         revoked_by_user_id = (select keep_user_id from keep)
    from targets t
   where o.organization_id = t.organization_id
     and o.user_id = t.user_id
     and o.effect = 'deny'
     and o.revoked_at is null
  returning o.id
),
extended as (
  -- 활성 부여 줄의 기한을 지운다(지난 것 · 남은 것 모두) — 위 「기한 있는 부여」.
  update public.membership_permission_overrides o
     set expires_at = null
    from targets t
   where o.organization_id = t.organization_id
     and o.user_id = t.user_id
     and o.effect = 'grant'
     and o.revoked_at is null
     and o.expires_at is not null
  returning o.id
),
inserted as (
  insert into public.membership_permission_overrides
    (organization_id, user_id, permission_key, effect, granted_by_user_id, reason, expires_at)
  select t.organization_id, t.user_id, cp.capability, 'grant', k.keep_user_id,
         '0-G 운영자 분리 — 운영자 갈래로 갖던 권한을 개인 부여로 이전', null
  from targets t
  cross join public.capability_policies cp
  cross join keep k
  where not exists (
    select 1 from public.membership_permission_overrides o
    where o.organization_id = t.organization_id
      and o.user_id = t.user_id
      and o.permission_key = cp.capability
      and o.effect = 'grant'
      and o.revoked_at is null
  )
  on conflict do nothing
  returning id
)
select
  (select count(distinct user_id) from targets) as operators_moved,
  (select count(*) from targets)          as memberships_covered,
  (select count(*) from inserted)         as grants_inserted,         -- 다시 돌리면 0
  (select count(*) from extended)         as grants_made_permanent,   -- 기한을 지운 부여 줄
  (select count(*) from revoked_denies)   as denies_revoked,          -- 0 이 아니면 보고
  (select count(*) from public.platform_admins pa
     where pa.is_active
       and pa.user_id <> (select keep_user_id from keep)
       and not exists (select 1 from public.memberships m where m.user_id = pa.user_id and m.status = 'active'))
                                          as operators_without_membership; -- 0 이어야 한다. 멤버십 없는 운영자는 ① 로 옮길 힘이 없고,
                                                                           -- ② 로 끄면 모든 접근을 잃으므로 ② 가 멈춘다 — 먼저 사람이 정한다(남길지 · 회사에 넣을지).
