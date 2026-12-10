-- 0-J J3 — Haru(고객 1번) 현장 관리자 → 어드민 단계 · **운영 전용 데이터 스크립트(마이그레이션 아님)**. 사용자 결정 2026-12-10:
--   「Haru 의 현장 관리자 2명은 어드민으로」 — 단계(manager) 로 옮기면 급여 · 근무 조건 등 지금 쓰는 키를 잃는다. 그 2명의 tier 를 admin 으로.
-- 순서: **이 스크립트(앱 배포 전 — 옛 앱 · 옛 DB 는 tier 를 판정에 안 쓴다)** → 앱 배포 → 0j-j3-apply-check.sql dry-run →
--   202612140101_j3_tier_capability_switch.sql(실제 실행). 문서 07 「0-J J3」.
-- 다른 회사에서는 돌리지 않는다(회사를 uuid 앞 8글자로 못 박았다). 회사는 이름이 아니라 id 로 찾는다.
--
-- 지키는 것(하나라도 어긋나면 예외 → 모두 되돌림):
--   회사 = id 가 'f393a735' 로 시작하는 것 정확히 1개
--   대상 = 그 회사의 **활성 field_manager 멤버십**(역할로 고른다 — 사람 id 를 박지 않는다) — 바꾸기 전 정확히 2개 · 바뀐 줄 정확히 2개 ·
--   바꾼 뒤 그 회사 활성 field_manager 가 전부 admin(아닌 줄 0개)
--   바꾸는 칸 = tier 하나(역할 그대로 — J2 트리거는 역할이 안 바뀌면 tier 를 건드리지 않는다). 개인 부여 · 막기는 건드리지 않는다(J6).
-- 출력: 앞 8글자 · 역할 · 단계 전 → 뒤 만(NOTICE). 이름 · 메일은 읽지 않는다.
-- 다시 돌리면: 이미 admin 인 줄은 바뀌지 않아 「바뀐 줄 2개」 가 안 맞아 멈춘다(두 번 적용 방지). 이미 끝났으면 다시 돌리지 않는다.
-- 되돌리기: 같은 대상에 update … set tier = 'manager'(J2 규칙 값).

begin;

do $do$
declare
  v_org_prefix constant text := 'f393a735';
  v_expected constant int := 2;
  v_org uuid;
  v_org_count int;
  v_updated int;
  v_targets int;
  v_not_admin int;
  r record;
begin
  select count(*), min(o.id::text)::uuid into v_org_count, v_org
  from public.organizations o
  where o.id::text like v_org_prefix || '%';
  if v_org_count <> 1 then
    raise exception 'j3 haru: expected exactly 1 organization with prefix %, found %', v_org_prefix, v_org_count;
  end if;

  select count(*) into v_targets
  from public.memberships m
  where m.organization_id = v_org and m.role = 'field_manager' and m.status = 'active';
  if v_targets <> v_expected then
    raise exception 'j3 haru: expected exactly % active field_manager memberships, found %', v_expected, v_targets;
  end if;

  for r in
    select left(m.user_id::text, 8) as who, m.role::text as role, m.tier::text as tier
    from public.memberships m
    where m.organization_id = v_org and m.role = 'field_manager' and m.status = 'active'
    order by 1
  loop
    raise notice 'before % | % | %', r.who, r.role, r.tier;
  end loop;

  update public.memberships m
     set tier = 'admin'::public.org_tier
   where m.organization_id = v_org
     and m.role = 'field_manager'
     and m.status = 'active'
     and m.tier is distinct from 'admin'::public.org_tier;
  get diagnostics v_updated = row_count;
  if v_updated <> v_expected then
    raise exception 'j3 haru: expected to change % rows, changed %', v_expected, v_updated;
  end if;

  for r in
    select left(m.user_id::text, 8) as who, m.role::text as role, m.tier::text as tier
    from public.memberships m
    where m.organization_id = v_org and m.role = 'field_manager' and m.status = 'active'
    order by 1
  loop
    if r.tier <> 'admin' then
      raise exception 'j3 haru: % tier is % after update', r.who, r.tier;
    end if;
    raise notice 'after  % | % | %', r.who, r.role, r.tier;
  end loop;

  select count(*) into v_not_admin
  from public.memberships m
  where m.organization_id = v_org and m.role = 'field_manager' and m.status = 'active'
    and m.tier is distinct from 'admin'::public.org_tier;
  if v_not_admin <> 0 then
    raise exception 'j3 haru: % active field_manager memberships are not admin after update', v_not_admin;
  end if;
end;
$do$;

commit;
