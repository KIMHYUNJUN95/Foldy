-- 0-J J2 — Haru(고객 1번) 단계 예외 3명 · **운영 전용 데이터 스크립트(마이그레이션 아님)**. 사용자 결정 2026-12-10:
--   「개인 부여로 어드민처럼 쓰던 스태프 · 아르바이트 계정은 어드민으로」 — 그 3명의 tier 를 admin 으로.
-- 순서: 마이그레이션 202612130101_j2_tier_backfill.sql 적용 → **이 스크립트** → 0j-j2-apply-check.sql(뒤). 문서 07 「0-J J2 — 단계 채우기 · 비지 않게」.
-- 다른 회사에서는 돌리지 않는다(회사 · 사람을 uuid 앞 8글자로 못 박았다). 회사는 이름이 아니라 id 로 찾는다.
--
-- 지키는 것(하나라도 어긋나면 예외 → 모두 되돌림):
--   회사 = id 가 'f393a735' 로 시작하는 것 정확히 1개
--   대상 = 그 회사의 멤버십 중 user_id 가 아래 세 앞자리로 시작하는 것 정확히 3줄 · 앞자리마다 1줄 · 모두 활성 · 역할은 staff / part_time_staff
--   바꾸는 칸 = tier 하나(역할 그대로라 트리거 memberships_fill_tier 는 이 값을 지킨다). 개인 부여 · 막기는 건드리지 않는다(J3 · J6).
-- 출력: 앞 8글자 · 역할 · 단계 전 → 뒤 만(NOTICE). 이름 · 메일은 읽지 않는다.
-- 다시 돌려도 같은 결과(이미 admin 이면 그대로 admin).
-- 되돌리기: 같은 대상에 update … set tier = public.default_tier_for_role(role).

begin;

do $do$
declare
  v_org_prefix constant text := 'f393a735';
  v_user_prefixes constant text[] := array['17fb2a39', 'b3a1134c', 'c1a7ba46'];
  v_org uuid;
  v_org_count int;
  v_rows int;
  v_prefixes int;
  v_inactive int;
  v_bad_role int;
  v_updated int;
  r record;
begin
  select count(*), min(o.id::text)::uuid into v_org_count, v_org
  from public.organizations o
  where o.id::text like v_org_prefix || '%';
  if v_org_count <> 1 then
    raise exception 'j2 haru: expected exactly 1 organization with prefix %, found %', v_org_prefix, v_org_count;
  end if;

  select count(*),
         count(distinct left(m.user_id::text, 8)),
         count(*) filter (where m.status <> 'active'),
         count(*) filter (where m.role not in ('staff', 'part_time_staff'))
    into v_rows, v_prefixes, v_inactive, v_bad_role
  from public.memberships m
  where m.organization_id = v_org
    and left(m.user_id::text, 8) = any (v_user_prefixes);

  if v_rows <> 3 or v_prefixes <> 3 then
    raise exception 'j2 haru: expected 3 memberships (one per prefix), found % rows / % prefixes', v_rows, v_prefixes;
  end if;
  if v_inactive <> 0 then
    raise exception 'j2 haru: % target memberships are not active', v_inactive;
  end if;
  if v_bad_role <> 0 then
    raise exception 'j2 haru: % target memberships are not staff / part_time_staff', v_bad_role;
  end if;

  for r in
    select left(m.user_id::text, 8) as who, m.role::text as role, coalesce(m.tier::text, 'null') as tier
    from public.memberships m
    where m.organization_id = v_org and left(m.user_id::text, 8) = any (v_user_prefixes)
    order by 1
  loop
    raise notice 'before % | % | %', r.who, r.role, r.tier;
  end loop;

  update public.memberships m
     set tier = 'admin'::public.org_tier
   where m.organization_id = v_org
     and left(m.user_id::text, 8) = any (v_user_prefixes)
     and m.status = 'active';
  get diagnostics v_updated = row_count;
  if v_updated <> 3 then
    raise exception 'j2 haru: expected to update 3 rows, updated %', v_updated;
  end if;

  for r in
    select left(m.user_id::text, 8) as who, m.role::text as role, coalesce(m.tier::text, 'null') as tier
    from public.memberships m
    where m.organization_id = v_org and left(m.user_id::text, 8) = any (v_user_prefixes)
    order by 1
  loop
    if r.tier <> 'admin' then
      raise exception 'j2 haru: % tier is % after update', r.who, r.tier;
    end if;
    raise notice 'after  % | % | %', r.who, r.role, r.tier;
  end loop;
end;
$do$;

commit;
