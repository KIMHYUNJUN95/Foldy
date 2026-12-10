-- 0-J J3c 어드민 혼자인 회사의 연차 본인 승인 시뮬레이션 — **로컬 전용 · 끝에 rollback**(아무것도 남기지 않는다). 운영 DB 에서 돌리지 않는다.
-- 202612150101 적용 뒤에 돌린다. 빈 새 회사 4곳(규칙 11)과 새 프로필을 이 거래 안에서 만들고, 사람 이름 · 메일은 읽지 않는다.
--
-- 회사(leave.approve = 어드민 단계, capability_tiers):
--   A  실제 어드민 1명(a_adm) + 스태프(a_st)
--   B  실제 어드민 2명(b_adm1 · b_adm2) + 스태프(b_st)
--   C  어드민은 활성 운영자(op)뿐 + 스태프(c_st)
--   D  실제 어드민 1명(d_adm) + 활성 운영자 어드민(op) — 운영자는 세지 않는다
-- 경우 × 「본인 신청(어드민이 낸 것)」 / 「남의 신청(스태프가 낸 것)」 — 혼자 함수 결과와, 남의 신청은 보통 승인 함수 결과를 같이 본다.
-- 기대: A 본인 ok · A 대신 낸 것(actor ≠ 신청자) not_self · 대기 · B 본인 not_sole · C 운영자 본인 not_approver · D 본인 ok / 남의 신청은 혼자 함수 not_approver(앱은 보통 승인으로 감) →
--       보통 승인 함수 ok (A · B · C · D 모두 — 바뀐 것 없음).
-- 로컬 결과(2026-12-10): 기대와 같다(아래 표).
-- 동시성(어드민이 추가되는 중에 신청)은 두 psql 세션이 필요해 이 파일 밖 — docs/engineering/07 「J3c 혼자 승인 동시성」 절차.
-- 실행: docker exec -i <supabase_db 컨테이너> psql -U postgres -X -v ON_ERROR_STOP=1 < scripts/dev/0j-j3c-sole-admin-sim.sql

begin;

create temp table sa_people (slot text primary key, user_id uuid);
create temp table sa_org (slot text primary key, org uuid);
create temp table sa_result (org_slot text, case_id text, fn text, result text, status_after text, kind_after text);

insert into sa_people (slot, user_id)
select s, gen_random_uuid() from unnest(array['a_adm', 'a_st', 'b_adm1', 'b_adm2', 'b_st', 'c_st', 'd_adm', 'd_st', 'op']) as s;

insert into public.profiles (id, name, phone_number)
select p.user_id, 'j3c sa sim ' || p.slot, '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0')
from sa_people p;

insert into public.platform_admins (user_id, is_active) select user_id, true from sa_people where slot = 'op';

with o as (
  insert into public.organizations (name, slug, timezone, currency_code, country_code, default_locale)
  select 'j3c sa org ' || s, 'j3c-sa-' || lower(s) || '-' || substr(md5(random()::text), 1, 8), 'Asia/Tokyo', 'JPY', 'JP', 'ja'
  from unnest(array['A', 'B', 'C', 'D']) as s
  returning id, name
)
insert into sa_org (slot, org) select right(name, 1), id from o;

create function pg_temp.sa_member(p_org text, p_slot text, p_role text, p_tier text) returns void
language sql as $f$
  insert into public.memberships (organization_id, user_id, role, status, tier)
  values ((select org from sa_org where slot = p_org), (select user_id from sa_people where slot = p_slot),
          p_role::public.organization_role, 'active', p_tier::public.org_tier);
$f$;

select pg_temp.sa_member('A', 'a_adm', 'owner', 'admin'), pg_temp.sa_member('A', 'a_st', 'staff', 'staff');
select pg_temp.sa_member('B', 'b_adm1', 'owner', 'admin'), pg_temp.sa_member('B', 'b_adm2', 'office_admin', 'admin'),
       pg_temp.sa_member('B', 'b_st', 'staff', 'staff');
select pg_temp.sa_member('C', 'op', 'owner', 'admin'), pg_temp.sa_member('C', 'c_st', 'staff', 'staff');
select pg_temp.sa_member('D', 'd_adm', 'owner', 'admin'), pg_temp.sa_member('D', 'op', 'owner', 'admin'),
       pg_temp.sa_member('D', 'd_st', 'staff', 'staff');

create function pg_temp.sa_request(p_org text, p_slot text) returns uuid
language sql as $f$
  insert into public.annual_leave_requests
    (organization_id, user_id, applicant_name, leave_type, start_date, end_date, days_count, reason, emergency_contact, status, submitted_at)
  values ((select org from sa_org where slot = p_org), (select user_id from sa_people where slot = p_slot),
          'sim', 'other', date '2027-01-11', date '2027-01-11', 1, 'sim', '+81-90-0000-0000', 'requested', now())
  returning id;
$f$;

create function pg_temp.sa_case(p_org text, p_case text, p_applicant text, p_other_approver text) returns void
language plpgsql as $f$
declare
  v_org uuid := (select org from sa_org where slot = p_org);
  v_req uuid;
  v_res text;
  v_row public.annual_leave_requests%rowtype;
begin
  v_req := pg_temp.sa_request(p_org, p_applicant);
  v_res := public.approve_annual_leave_request_sole_admin(v_org, v_req, (select user_id from sa_people where slot = p_applicant), null, null);
  select * into v_row from public.annual_leave_requests where id = v_req;
  insert into sa_result values (p_org, p_case, 'sole_admin', v_res, v_row.status, coalesce(v_row.approval_kind, '-'));
  if p_other_approver is not null and v_res <> 'ok' then
    v_res := public.approve_annual_leave_request_atomic(
      v_org, v_req, (select user_id from sa_people where slot = p_other_approver), null, null, null);
    select * into v_row from public.annual_leave_requests where id = v_req;
    insert into sa_result values (p_org, p_case, 'atomic(' || p_other_approver || ')', v_res, v_row.status, coalesce(v_row.approval_kind, '-'));
  end if;
end;
$f$;

select pg_temp.sa_case('A', 'self', 'a_adm', null);
select pg_temp.sa_case('A', 'other', 'a_st', 'a_adm');
select pg_temp.sa_case('B', 'self', 'b_adm1', 'b_adm2');
select pg_temp.sa_case('B', 'other', 'b_st', 'b_adm1');
select pg_temp.sa_case('C', 'self(op)', 'op', null);
select pg_temp.sa_case('C', 'other', 'c_st', 'op');
select pg_temp.sa_case('D', 'self', 'd_adm', null);
select pg_temp.sa_case('D', 'other', 'd_st', 'd_adm');

-- 대신 신청(수정 1차): A 의 어드민 신청을 남(a_st)이 낸 것으로 넘기면 not_self · 대기 그대로.
do $$
declare v_req uuid := pg_temp.sa_request('A', 'a_adm'); v_res text;
begin
  v_res := public.approve_annual_leave_request_sole_admin(
    (select org from sa_org where slot = 'A'), v_req, (select user_id from sa_people where slot = 'a_st'), null, null);
  insert into sa_result select 'A', 'self(proxy actor)', 'sole_admin', v_res, status, coalesce(approval_kind, '-')
  from public.annual_leave_requests where id = v_req;
end $$;

-- 운영자 꺼짐: 꺼진 운영자는 실제 어드민으로 센다 → D 의 본인 신청은 not_sole 로 바뀐다.
update public.platform_admins set is_active = false where user_id = (select user_id from sa_people where slot = 'op');
select pg_temp.sa_case('D', 'self(op off)', 'd_adm', null);

select org_slot, case_id, fn, result, status_after, kind_after from sa_result order by org_slot, case_id, fn desc;

rollback;
