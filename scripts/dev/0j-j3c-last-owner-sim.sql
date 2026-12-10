-- 0-J J3c 마지막 어드민 막기 시뮬레이션 — **로컬 전용 · 끝에 rollback**(아무것도 남기지 않는다). 운영 DB 에서 돌리지 않는다.
-- 202612150101_j3c_last_owner_excludes_operators.sql **적용 전 · 적용 뒤** 같은 파일을 돌려 결과를 나란히 본다.
-- 「맨 위」 = 어드민 단계(tier = 'admin', 2026-12-10 — 대표 역할 없음). 마지막 어드민 막기는 단계로 세고, 활성 플랫폼 운영자는 세지 않는다.
-- 빈 새 회사 3곳(규칙 11)과 새 프로필 4개(실제 어드민 real_a · real_b, 운영자 op_1 · op_2 — 이 거래 안에서 platform_admins 활성)를 만든다.
-- 사람 이름 · 메일은 읽지 않는다. 각 경우는 savepoint 안에서 바꾸고 결과(ok / last_owner)만 남긴 뒤 되돌린다.
--
-- 시작: 회사1 = real_a(어드민) · op_1(어드민) · real_b(스태프 단계, 역할 staff). 회사2 = op_1 · op_2(어드민, 운영자뿐). 회사3 = op_1(어드민) 하나.
-- 경우(기대: 적용 전 → 적용 뒤). 적용 전 트리거는 owner 역할을 센다 — 시작 역할은 어드민 = owner 라 둘이 같다.
--   d1~d4 마지막 실제 어드민(real_a) 단계 내림(→ manager) · 정지(suspended) · 내보내기(removed) · 멤버십 삭제
--                                                                ok → last_owner   (운영자 어드민 op_1 만 남는다 — 새로 막힘)
--   e1~e4 다른 실제 어드민(real_b 를 어드민으로 올림)이 있을 때 같은 네 가지   ok → ok
--   f1 운영자 어드민(op_1) 내림 — 실제 어드민 real_a 가 남는다      ok → ok
--   f2 op_1 운영자 꺼짐 — real_a 내림                              ok → ok   (꺼진 운영자는 실제 어드민으로 센다)
--   f3 회사2(운영자 어드민뿐) — op_1 내림                          ok → last_owner (예전보다 엄격 — 적용 전 확인에서 이런 회사는 0 이어야 한다)
--   f4 회사3 op_1 하나 — op_1 내림                                 last_owner → last_owner
--   g1 역할만 바꿈(real_a owner → staff, 단계는 어드민 그대로)       ok → ok   (역할은 더 세지 않는다)
--   g2 real_b 를 역할 owner · 단계 manager 로 두고 real_a 내림        ok → last_owner (owner 역할이어도 어드민 단계가 아니면 세지 않는다)
-- 로컬 결과(2026-12-10): 적용 전 d1~d4 ok · e ok · f1~f3 ok · f4 last_owner · g ok / 적용 뒤 d1~d4 last_owner · e ok · f1 f2 ok · f3 f4 last_owner · g1 ok · g2 last_owner.
-- 실행: docker exec -i <supabase_db 컨테이너> psql -U postgres -X -v ON_ERROR_STOP=1 < scripts/dev/0j-j3c-last-owner-sim.sql

begin;

create temp table j3c_people (slot text primary key, user_id uuid);
create temp table j3c_org (slot text primary key, org uuid);
create temp table j3c_result (case_id text primary key, result text);

insert into j3c_people (slot, user_id)
select s, gen_random_uuid() from unnest(array['real_a', 'real_b', 'op_1', 'op_2']) as s;

insert into public.profiles (id, name, phone_number)
select p.user_id, 'j3c sim ' || p.slot, '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0')
from j3c_people p;

insert into public.platform_admins (user_id, is_active)
select user_id, true from j3c_people where slot in ('op_1', 'op_2');

with o as (
  insert into public.organizations (name, slug, timezone, currency_code, country_code, default_locale)
  values ('j3c sim org 1', 'j3c-sim-1-' || substr(md5(random()::text), 1, 8), 'Asia/Tokyo', 'JPY', 'JP', 'ja'),
         ('j3c sim org 2', 'j3c-sim-2-' || substr(md5(random()::text), 1, 8), 'Asia/Tokyo', 'JPY', 'JP', 'ja'),
         ('j3c sim org 3', 'j3c-sim-3-' || substr(md5(random()::text), 1, 8), 'Asia/Tokyo', 'JPY', 'JP', 'ja')
  returning id, name
)
insert into j3c_org (slot, org) select 'org' || right(name, 1), id from o;

insert into public.memberships (organization_id, user_id, role, status, tier)
select (select org from j3c_org where slot = 'org1'), user_id,
       case when slot = 'real_b' then 'staff'::public.organization_role else 'owner'::public.organization_role end, 'active',
       case when slot = 'real_b' then 'staff'::public.org_tier else 'admin'::public.org_tier end
from j3c_people where slot in ('real_a', 'real_b', 'op_1');
insert into public.memberships (organization_id, user_id, role, status, tier)
select (select org from j3c_org where slot = 'org2'), user_id, 'owner', 'active', 'admin'
from j3c_people where slot in ('op_1', 'op_2');
insert into public.memberships (organization_id, user_id, role, status, tier)
select (select org from j3c_org where slot = 'org3'), user_id, 'owner', 'active', 'admin'
from j3c_people where slot = 'op_1';

create function pg_temp.j3c_try(p_case text, p_setup text, p_change text) returns void
language plpgsql as $f$
begin
  begin
    if p_setup is not null then execute p_setup; end if;
    execute p_change;
    raise exception 'j3c_undo';
  exception
    when others then
      insert into j3c_result values (p_case, case when sqlerrm = 'j3c_undo' then 'ok' when sqlerrm = 'last_owner' then 'last_owner' else 'error: ' || sqlerrm end);
  end;
end;
$f$;

do $do$
declare
  o1 uuid := (select org from j3c_org where slot = 'org1');
  o2 uuid := (select org from j3c_org where slot = 'org2');
  o3 uuid := (select org from j3c_org where slot = 'org3');
  ra uuid := (select user_id from j3c_people where slot = 'real_a');
  rb uuid := (select user_id from j3c_people where slot = 'real_b');
  p1 uuid := (select user_id from j3c_people where slot = 'op_1');
  -- 단계 내림은 역할도 같이 바꾼다(앱의 역할 바꾸기와 같게) — 적용 전 트리거(owner 역할)도 같은 변경을 본다.
  demote text := 'update public.memberships set role = %L, tier = %L where organization_id = %L and user_id = %L';
  suspend text := 'update public.memberships set status = %L where organization_id = %L and user_id = %L';
  del text := 'delete from public.memberships where organization_id = %L and user_id = %L';
  raise_b text;
begin
  raise_b := format('update public.memberships set role = %L, tier = %L where organization_id = %L and user_id = %L', 'owner', 'admin', o1, rb);

  perform pg_temp.j3c_try('d1', null, format(demote, 'cs_staff', 'manager', o1, ra));
  perform pg_temp.j3c_try('d2', null, format(suspend, 'suspended', o1, ra));
  perform pg_temp.j3c_try('d3', null, format(suspend, 'removed', o1, ra));
  perform pg_temp.j3c_try('d4', null, format(del, o1, ra));

  perform pg_temp.j3c_try('e1', raise_b, format(demote, 'cs_staff', 'manager', o1, ra));
  perform pg_temp.j3c_try('e2', raise_b, format(suspend, 'suspended', o1, ra));
  perform pg_temp.j3c_try('e3', raise_b, format(suspend, 'removed', o1, ra));
  perform pg_temp.j3c_try('e4', raise_b, format(del, o1, ra));

  perform pg_temp.j3c_try('f1', null, format(demote, 'cs_staff', 'manager', o1, p1));
  perform pg_temp.j3c_try('f2', format('update public.platform_admins set is_active = false where user_id = %L', p1),
                          format(demote, 'cs_staff', 'manager', o1, ra));
  perform pg_temp.j3c_try('f3', null, format(demote, 'cs_staff', 'manager', o2, p1));
  perform pg_temp.j3c_try('f4', null, format(demote, 'cs_staff', 'manager', o3, p1));

  perform pg_temp.j3c_try('g1', null,
    format('update public.memberships set role = %L where organization_id = %L and user_id = %L', 'staff', o1, ra));
  perform pg_temp.j3c_try('g2',
    format('update public.memberships set role = %L, tier = %L where organization_id = %L and user_id = %L', 'owner', 'manager', o1, rb),
    format(demote, 'cs_staff', 'manager', o1, ra));
end;
$do$;

select case when pg_get_functiondef('public.enforce_last_active_owner()'::regprocedure) like '%tier = ''admin''%'
            then 'after' else 'before' end as state;
select case_id, result from j3c_result order by case_id;

rollback;
