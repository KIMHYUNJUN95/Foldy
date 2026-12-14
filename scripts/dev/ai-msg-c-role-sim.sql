-- 묶음 C 「넘긴 일」 시험 — **로컬 DB 전용**(쓰고 마지막에 rollback). 운영에서 돌리지 않는다.
-- 돌리기: docker exec -i supabase_db_local-sb psql -U postgres -At < scripts/dev/ai-msg-c-role-sim.sql
-- 줄마다 「이름 | PASS/FAIL | 본 값」. 마지막 줄 = 합계(FAIL 0 이어야 함).
begin;

create temp table sim (k text primary key, v uuid);
insert into sim values
  ('orgA', '11111111-1111-4111-8111-111111111111'),
  ('orgB', '22222222-2222-4222-8222-222222222222'),
  ('orgEmpty', '33333333-3333-4333-8333-333333333333'),
  ('adminA', 'ad7a7c13-3c6f-4e2c-833c-2e4e3af5b4c9'),
  ('managerA', (select user_id from public.memberships where organization_id = '11111111-1111-4111-8111-111111111111' and role = 'cs_staff' limit 1)),
  ('staffA', (select user_id from public.memberships where organization_id = '11111111-1111-4111-8111-111111111111' and role = 'staff' limit 1)),
  ('ptA', (select user_id from public.memberships where organization_id = '11111111-1111-4111-8111-111111111111' and role = 'part_time_staff' limit 1)),
  ('adminEmpty', (select user_id from public.memberships where organization_id = '33333333-3333-4333-8333-333333333333' and role = 'owner' limit 1)),
  ('srcA', gen_random_uuid()),
  ('srcB', gen_random_uuid()),
  ('srcC', gen_random_uuid()),
  ('operator', '99999999-0000-4000-8000-0000000000c1');
grant select on sim to authenticated, service_role;

-- 지원 접근 승인된 운영자(A 멤버 아님) — 51a §9 결정 1: 읽기만.
insert into auth.users (id, instance_id, aud, role, email)
values ((select v from sim where k = 'operator'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sim-operator-c@example.invalid');
insert into public.profiles (id, name, phone_number) values ((select v from sim where k = 'operator'), 'operator', '+0-000-op') on conflict (id) do nothing;
insert into public.platform_admins (user_id, role, is_active) values ((select v from sim where k = 'operator'), 'developer_super_admin', true);
insert into public.platform_access_grants (organization_id, operator_user_id, reason, status, decided_at, decided_by, expires_at)
values ((select v from sim where k = 'orgA'), (select v from sim where k = 'operator'), 'sim', 'approved', now(), (select v from sim where k = 'adminA'), now() + interval '1 hour');

create temp table results (n serial, name text, ok boolean, seen text);
grant select, insert on results to authenticated, service_role;
grant usage on sequence results_n_seq to authenticated, service_role;

create function pg_temp.v(p text) returns uuid language sql as $$ select v from sim where k = p $$;
create function public.sim_as(p_user uuid, p_org uuid default null) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_user::text, true),
         set_config('request.headers', case when p_org is null then '{}' else json_build_object('x-foldy-org', p_org)::text end, true);
$$;

-- ── service_role: 열기 · 묶기(사건 하나) ─────────────────────────────────────────
set local role service_role;
select * from public.ai_handoff_open_or_merge((select v from sim where k = 'orgA'), 'guest_message', 'guest_conversation', (select v from sim where k = 'srcA'), 'no_evidence', 'normal', null, null, now() + interval '2 hours');
select * from public.ai_handoff_open_or_merge((select v from sim where k = 'orgA'), 'guest_message', 'guest_conversation', (select v from sim where k = 'srcA'), 'no_evidence', 'normal', null, null, now() + interval '2 hours');
select * from public.ai_handoff_open_or_merge((select v from sim where k = 'orgA'), 'guest_message', 'guest_conversation', (select v from sim where k = 'srcA'), 'refund_request', 'urgent', null, null, now() + interval '15 minutes');
select * from public.ai_handoff_open_or_merge((select v from sim where k = 'orgB'), 'guest_message', 'guest_conversation', (select v from sim where k = 'srcA'), 'no_evidence', 'normal', null, null, now() + interval '2 hours');
reset role;

insert into results (name, ok, seen)
select 'merge: 같은 대상 세 번 = 줄 하나 · count 3 · 급함으로 올라감', count(*) = 1 and max(count) = 3 and max(severity) = 'urgent' and max(due_at) < now() + interval '20 minutes',
       count(*) || ' rows, count ' || max(count) || ', ' || max(severity)
from public.ai_handoffs where organization_id = pg_temp.v('orgA') and source_id = pg_temp.v('srcA');
insert into results (name, ok, seen)
select 'merge: 다른 회사 같은 대상은 따로', count(*) = 1, count(*)::text
from public.ai_handoffs where organization_id = pg_temp.v('orgB') and source_id = pg_temp.v('srcA');

-- 닫힌 뒤 다시 넘기면 새 줄.
update public.ai_handoffs set status = 'resolved', close_reason = 'already_replied', resolved_at = now()
 where organization_id = pg_temp.v('orgA') and source_id = pg_temp.v('srcA');
set local role service_role;
select * from public.ai_handoff_open_or_merge((select v from sim where k = 'orgA'), 'guest_message', 'guest_conversation', (select v from sim where k = 'srcA'), 'no_evidence', 'normal', null, null, now() + interval '2 hours');
reset role;
insert into results (name, ok, seen)
select 'merge: 닫힌 뒤 다시 넘김 = 새 줄(created)', count(*) = 2 and count(*) filter (where status = 'open') = 1, count(*)::text
from public.ai_handoffs where organization_id = pg_temp.v('orgA') and source_id = pg_temp.v('srcA');

-- ── 제약(닫기 이유) ────────────────────────────────────────────────────────────
do $$
declare
  hid uuid := (select id from public.ai_handoffs where organization_id = pg_temp.v('orgA') and source_id = pg_temp.v('srcA') and status = 'open');
  label text;
  stmt text;
begin
  foreach label in array array['open+reason', 'other no note', 'bad reason', 'note too long'] loop
    stmt := case label
      when 'open+reason' then format('update public.ai_handoffs set close_reason = %L where id = %L', 'spam', hid)
      when 'other no note' then format('update public.ai_handoffs set status = %L, close_reason = %L, note = %L where id = %L', 'resolved', 'other', '  ', hid)
      when 'bad reason' then format('update public.ai_handoffs set status = %L, close_reason = %L where id = %L', 'resolved', 'whatever', hid)
      else format('update public.ai_handoffs set note = repeat(%L, 1001) where id = %L', 'x', hid)
    end;
    begin
      execute stmt;
      insert into results (name, ok, seen) values ('constraint: ' || label || ' 거부', false, 'accepted');
    exception when check_violation then
      insert into results (name, ok, seen) values ('constraint: ' || label || ' 거부', true, 'check_violation');
    end;
  end loop;
  update public.ai_handoffs set status = 'resolved', close_reason = 'other', note = '전화로 처리' where id = hid;
  insert into results (name, ok, seen) values ('constraint: 기타 + 메모 = 됨', true, 'ok');
  update public.ai_handoffs set status = 'open', close_reason = null, note = null where id = hid;
end
$$;

-- ── 읽기(역할 × 회사) ──────────────────────────────────────────────────────────
create function pg_temp.read_as(p_label text, p_user uuid, p_org uuid, p_expect_a boolean) returns void language plpgsql as $$
declare
  a bigint;
  b bigint;
  can_reply boolean;
begin
  perform public.sim_as(p_user, p_org);
  can_reply := public.has_capability(p_org, p_user, 'guest_messages.reply');
  execute 'set local role authenticated';
  select count(*) filter (where organization_id = pg_temp.v('orgA')), count(*) filter (where organization_id = pg_temp.v('orgB'))
    into a, b from public.ai_handoffs;
  execute 'reset role';
  insert into results (name, ok, seen)
  values ('read: ' || p_label, (a > 0) = p_expect_a and b = 0, 'A ' || a || ' · B ' || b || ' · reply=' || coalesce(can_reply::text, 'null'));
end
$$;
select pg_temp.read_as('A 어드민 = A 만', pg_temp.v('adminA'), pg_temp.v('orgA'), true);
select pg_temp.read_as('A 매니저(cs) = A 만', pg_temp.v('managerA'), pg_temp.v('orgA'), true);
select pg_temp.read_as('A 스태프 = 0줄', pg_temp.v('staffA'), pg_temp.v('orgA'), false);
select pg_temp.read_as('A 알바 = 0줄', pg_temp.v('ptA'), pg_temp.v('orgA'), false);
select pg_temp.read_as('지원 접근 운영자 = A 만(읽기)', pg_temp.v('operator'), pg_temp.v('orgA'), true);
select pg_temp.read_as('빈 회사 어드민 = 0줄', pg_temp.v('adminEmpty'), pg_temp.v('orgEmpty'), false);

-- 서버 액션 가드(guest_messages.view + reply) 와 같은 판정: 스태프 · 알바는 reply 없음 → forbidden.
select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);
insert into results (name, ok, seen)
select 'gate: ' || k || ' reply 키 ' || case when k in ('adminA', 'managerA') then '있음' else '없음(forbidden)' end,
       public.has_capability(pg_temp.v('orgA'), v, 'guest_messages.reply') = (k in ('adminA', 'managerA')),
       public.has_capability(pg_temp.v('orgA'), v, 'guest_messages.reply')::text
from sim where k in ('adminA', 'managerA', 'staffA', 'ptA');

-- ── 쓰기: authenticated 직접 쓰기 · 함수 실행 없음 ─────────────────────────────
select public.sim_as(pg_temp.v('adminA'), pg_temp.v('orgA'));
set local role authenticated;
do $$
declare
  label text;
  n bigint;
begin
  foreach label in array array['insert', 'update', 'delete', 'open_or_merge'] loop
    begin
      if label = 'insert' then
        insert into public.ai_handoffs (organization_id, source_type, source_id, reason_code) values (pg_temp.v('orgA'), 'guest_conversation', gen_random_uuid(), 'no_evidence');
        n := 1;
      elsif label = 'update' then
        update public.ai_handoffs set status = 'claimed' where organization_id = pg_temp.v('orgA');
        get diagnostics n = row_count;
      elsif label = 'delete' then
        delete from public.ai_handoffs where organization_id = pg_temp.v('orgA');
        get diagnostics n = row_count;
      else
        perform public.ai_handoff_open_or_merge(pg_temp.v('orgA'), 'guest_message', 'guest_conversation', gen_random_uuid(), 'no_evidence', 'normal', null, null, now());
        n := 1;
      end if;
      insert into results (name, ok, seen) values ('write: 어드민 직접 ' || label || ' 막힘', n = 0, n || ' rows');
    exception when insufficient_privilege or check_violation then
      insert into results (name, ok, seen) values ('write: 어드민 직접 ' || label || ' 막힘', true, sqlstate);
    end;
  end loop;
end
$$;
reset role;

-- 지원 접근 운영자: 직접 쓰기 0줄(쓰기 정책 없음).
select public.sim_as(pg_temp.v('operator'), pg_temp.v('orgA'));
set local role authenticated;
do $$
declare n bigint;
begin
  update public.ai_handoffs set status = 'claimed' where organization_id = pg_temp.v('orgA');
  get diagnostics n = row_count;
  insert into results (name, ok, seen) values ('write: 지원 접근 운영자 update 막힘', n = 0, n || ' rows');
exception when insufficient_privilege then
  insert into results (name, ok, seen) values ('write: 지원 접근 운영자 update 막힘', true, sqlstate);
end
$$;
reset role;
select set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);

-- 결정 2 · 3: 서버(service_role)의 조건부 UPDATE 와 같은 조건(src/lib/ai-handoffs/server.ts closeHandoffRow · undoCloseHandoffRow).
set local role service_role;
select * from public.ai_handoff_open_or_merge((select v from sim where k = 'orgA'), 'guest_message', 'guest_conversation', (select v from sim where k = 'srcC'), 'no_evidence', 'normal', null, null, now() + interval '2 hours');
update public.ai_handoffs set status = 'claimed', assigned_to = pg_temp.v('adminA'), claimed_at = now()
 where organization_id = pg_temp.v('orgA') and source_id = pg_temp.v('srcC');
do $$
declare n bigint;
begin
  -- 매니저가 어드민이 맡은 일을 닫기 → 0줄
  update public.ai_handoffs set status = 'dismissed', close_reason = 'spam', resolved_by = pg_temp.v('managerA'), resolved_at = now()
   where organization_id = pg_temp.v('orgA') and source_product = 'guest_message' and source_id = pg_temp.v('srcC')
     and status in ('open', 'claimed') and (status = 'open' or assigned_to = pg_temp.v('managerA'));
  get diagnostics n = row_count;
  insert into results (name, ok, seen) values ('결정 2: 남이 맡은 일 닫기 막힘', n = 0, n || ' rows');
  -- 맡은 사람(어드민)은 닫힘
  update public.ai_handoffs set status = 'dismissed', close_reason = 'spam', resolved_by = pg_temp.v('adminA'), resolved_at = now()
   where organization_id = pg_temp.v('orgA') and source_product = 'guest_message' and source_id = pg_temp.v('srcC')
     and status in ('open', 'claimed') and (status = 'open' or assigned_to = pg_temp.v('adminA'));
  get diagnostics n = row_count;
  insert into results (name, ok, seen) values ('결정 2: 맡은 사람은 닫힘', n = 1, n || ' rows');
  -- 매니저가 어드민이 닫은 일 되돌리기 → 0줄
  update public.ai_handoffs set status = 'claimed', close_reason = null, note = null, resolved_by = null, resolved_at = null
   where organization_id = pg_temp.v('orgA') and source_id = pg_temp.v('srcC') and status = 'dismissed' and resolved_by = pg_temp.v('managerA');
  get diagnostics n = row_count;
  insert into results (name, ok, seen) values ('결정 3: 남이 닫은 일 되돌리기 막힘', n = 0, n || ' rows');
  update public.ai_handoffs set status = 'claimed', close_reason = null, note = null, resolved_by = null, resolved_at = null
   where organization_id = pg_temp.v('orgA') and source_id = pg_temp.v('srcC') and status = 'dismissed' and resolved_by = pg_temp.v('adminA');
  get diagnostics n = row_count;
  insert into results (name, ok, seen) values ('결정 3: 닫은 사람은 되돌림', n = 1, n || ' rows');
end
$$;
reset role;

select name, case when ok then 'PASS' else 'FAIL' end, seen from results order by n;
select 'TOTAL', count(*) filter (where ok) || ' pass', count(*) filter (where not ok) || ' fail' from results;

rollback;
