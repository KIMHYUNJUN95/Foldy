-- 0-J J3 권한 판정 전환 시뮬레이션 — **로컬 전용 · 끝에 rollback**(아무것도 남기지 않는다). 운영 DB 에서 돌리지 않는다.
-- 202612140101_j3_tier_capability_switch.sql **적용 전에 한 번 · 적용 뒤에 한 번** 같은 파일을 돌려 결과를 나란히 본다.
-- 빈 새 회사(규칙 11 — 첫날 데이터 없음)를 만들고, 실제 로그인 역할(authenticated + jwt sub)로 바꿔 RLS 아래에서 읽고 쓴다.
-- 사람 이름 · 메일은 읽지 않는다(출력은 사람 칸 이름 · 확인 항목 · 값뿐). 활성 운영자 1명 필요(나머지 5명은 이 거래 안에서 새로 만든다).
--
-- 사람 칸(모두 같은 새 회사 · 활성)
--   owner         대표(owner → admin)
--   office        사무 관리자(office_admin → admin)                       기대: 키 수가 역할 기본값 → 56(모든 키)
--   field_payroll 현장 관리자(field_manager → manager) + 개인 부여 payroll.view   기대: 전 payroll.view 참 → 뒤 거짓(예외 회사가 아니면 잃는다)
--   part_time     아르바이트(part_time_staff → staff)                     기대: 뒤 cleaning.work 하나
--   staff         직원(staff → staff)                                     기대: 뒤 cleaning.work 하나
--   operator      활성 운영자 + 이 회사 멤버(staff 단계)                     기대: 전 · 뒤 모두 56(G-D1)
-- 확인 항목(그 사람으로 로그인한 상태)
--   keys            capability_policies 키 중 has_capability(회사, 나, 키) 가 참인 수
--   payroll.view · cleaning.work · linen.manage · bug.review   한 키씩
--   rls_overrides_read   개인 부여 표에서 보이는 줄 수(정책 permission.manage) — 대표 줄 1개를 만들어 둔다
--   rls_bug_read         다른 사람이 낸 버그 보고에서 보이는 줄 수(정책 bug.review)
--   rls_linen_write      리넨 품목 넣기(정책 linen.manage) — ok / denied(넣은 줄은 바로 되돌린다)
-- 실행: psql -X -v ON_ERROR_STOP=1 -f scripts/dev/0j-j3-role-sim.sql

begin;

create temp table j3_sim (slot text, item text, value text);
create temp table j3_people (slot text primary key, user_id uuid, role public.organization_role);
create temp table j3_ctx (org uuid);
grant all on j3_sim, j3_people, j3_ctx to authenticated;

-- 새 프로필 5개(이 거래 안에서만 — 끝에 되돌린다). 전화번호는 겹치지 않게 임의 값.
insert into j3_people (slot, user_id, role)
select s.slot, gen_random_uuid(), s.role
from (values
  ('owner', 'owner'::public.organization_role),
  ('office', 'office_admin'),
  ('field_payroll', 'field_manager'),
  ('part_time', 'part_time_staff'),
  ('staff', 'staff')
) as s(slot, role);

insert into public.profiles (id, name, phone_number)
select p.user_id, 'j3 sim ' || p.slot, '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0')
from j3_people p;

insert into j3_people (slot, user_id, role)
select 'operator', pa.user_id, 'staff' from public.platform_admins pa where pa.is_active order by pa.user_id limit 1;

do $$
begin
  if (select count(*) from j3_people) < 6 then
    raise exception 'j3 role-sim: need 1 active operator in platform_admins';
  end if;
end;
$$;

with o as (
  insert into public.organizations (name, slug, timezone, currency_code, country_code, default_locale)
  values ('j3 sim org', 'j3-sim-' || substr(md5(random()::text), 1, 8), 'Asia/Tokyo', 'JPY', 'JP', 'ja')
  returning id
)
insert into j3_ctx select id from o;

-- tier 는 넣지 않는다 — 트리거가 역할 규칙으로 채운다(앱의 새 멤버 길과 같은 결과).
insert into public.memberships (organization_id, user_id, role, status, joined_at)
select c.org, p.user_id, p.role, 'active', now() from j3_ctx c cross join j3_people p;

-- 예외 회사가 아닌 곳의 현장 관리자: 개인 부여로 급여 보기를 받아 쓰던 사람.
insert into public.membership_permission_overrides (organization_id, user_id, permission_key, effect, reason, granted_by_user_id)
select c.org, p.user_id, 'payroll.view', 'grant', 'j3 sim', o.user_id
from j3_ctx c, j3_people p, j3_people o where p.slot = 'field_payroll' and o.slot = 'owner';

insert into public.bug_reports (organization_id, reported_by_user_id, title, description)
select c.org, p.user_id, 'j3 sim', 'j3 sim' from j3_ctx c, j3_people p where p.slot = 'part_time';

do $$
declare
  r record;
  v_org uuid := (select org from j3_ctx);
  v_linen text;
begin
  for r in select slot, user_id from j3_people order by slot loop
    perform set_config('request.jwt.claims', json_build_object('sub', r.user_id, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';

    insert into j3_sim
    select r.slot, 'keys', count(*)::text
    from public.capability_policies cp
    where public.has_capability(v_org, auth.uid(), cp.capability);

    insert into j3_sim
    select r.slot, k, public.has_capability(v_org, auth.uid(), k)::text
    from unnest(array['payroll.view', 'cleaning.work', 'linen.manage', 'bug.review']) as k;

    insert into j3_sim
    select r.slot, 'rls_overrides_read', count(*)::text
    from public.membership_permission_overrides o where o.organization_id = v_org;

    insert into j3_sim
    select r.slot, 'rls_bug_read', count(*)::text
    from public.bug_reports b where b.organization_id = v_org and b.title = 'j3 sim' and b.reported_by_user_id <> auth.uid();

    begin
      insert into public.linen_items (organization_id, name) values (v_org, 'j3 sim');
      raise exception 'j3_probe_ok';
    exception when others then
      v_linen := case when sqlerrm = 'j3_probe_ok' then 'ok' else 'denied' end;
    end;
    insert into j3_sim values (r.slot, 'rls_linen_write', v_linen);

    execute 'reset role';
  end loop;
end;
$$;

select slot, item, value,
       case when pg_get_functiondef('public.has_capability(uuid,uuid,text)'::regprocedure) like '%has_tier_capability%'
            then 'after' else 'before' end as state
from j3_sim
order by slot, item;

rollback;
