-- 핫픽스 「판매 캘린더 보기」 역할 시험 — **로컬 DB 전용**(쓰고 마지막에 rollback). 운영에서 돌리지 않는다.
-- 기대: 매니저 = view t · ops_admin f, 자기 회사(11111111) 기록 1줄만(다른 회사 0) · 스태프 = 0줄.
begin;
-- two price log rows, one per org
insert into public.price_change_logs (organization_id, external_room_id, stay_date, field)
select id, 'sim-room', date '2030-01-01', 'price1' from public.organizations where id::text like '11111111%' or id::text like '22222222%';
-- make one org-1 office_admin a manager, keep a part-timer as staff
create temp table sim_users as
select (select user_id from public.memberships where organization_id::text like '11111111%' and role = 'office_admin' limit 1) as manager_id,
       (select user_id from public.memberships where organization_id::text like '11111111%' and tier = 'staff' limit 1) as staff_id;
grant select on sim_users to authenticated;
update public.memberships set tier = 'manager' where user_id = (select manager_id from sim_users) and organization_id::text like '11111111%';

select 'manager has view / admin key in org1', public.has_capability(m.organization_id, m.user_id, 'ops_calendar.view'), public.has_capability(m.organization_id, m.user_id, 'ops_admin.access')
from public.memberships m where m.user_id = (select manager_id from sim_users) and m.organization_id::text like '11111111%';

-- as manager
select set_config('request.jwt.claims', json_build_object('sub', (select manager_id from sim_users), 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', (select manager_id::text from sim_users), true);
set local role authenticated;
select 'manager sees logs (org8:count)', string_agg(left(organization_id::text,8) || ':' || n, ' ') from (select organization_id, count(*) n from public.price_change_logs where external_room_id = 'sim-room' group by 1) x;
select 'manager automation_* rows', count(*) from public.beds24_credit_usage;
reset role;

-- as staff
select set_config('request.jwt.claims', json_build_object('sub', (select staff_id from sim_users), 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', (select staff_id::text from sim_users), true);
set local role authenticated;
select 'staff sees logs', count(*) from public.price_change_logs where external_room_id = 'sim-room';
reset role;
rollback;
