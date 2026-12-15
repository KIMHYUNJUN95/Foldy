-- 묶음 D 「초안 + 근거 · 출처」 시험 — **로컬 DB 전용**(쓰고 마지막에 rollback). 운영에서 돌리지 않는다.
-- 돌리기: docker exec -i supabase_db_local-sb psql -U postgres -At < scripts/dev/ai-msg-d-role-sim.sql
-- 줄마다 「이름 | PASS/FAIL | 본 값」. 마지막 줄 = 합계(FAIL 0 이어야 함). docs/product/51a §6 · §11.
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
  ('operator', '99999999-0000-4000-8000-0000000000d1'),
  ('owner', '99999999-0000-4000-8000-0000000000d2'),
  ('roomA', (select r.id from public.rooms r join public.properties p on p.id = r.property_id
             where r.organization_id = '11111111-1111-4111-8111-111111111111' and p.building_id is not null order by r.id limit 1)),
  ('convA', (select id from public.guest_conversations where organization_id = '11111111-1111-4111-8111-111111111111' order by id limit 1));
insert into sim values
  ('buildingA', (select p.building_id from public.rooms r join public.properties p on p.id = r.property_id where r.id = (select v from sim where k = 'roomA'))),
  ('otherBuildingA', (select id from public.buildings where organization_id = '11111111-1111-4111-8111-111111111111'
                      and id <> (select p.building_id from public.rooms r join public.properties p on p.id = r.property_id where r.id = (select v from sim where k = 'roomA'))
                      order by id limit 1));
grant select on sim to authenticated, service_role;

-- 지원 접근 승인된 운영자(A 멤버 아님) · 집주인(어느 회사 멤버도 아님).
insert into auth.users (id, instance_id, aud, role, email) values
  ((select v from sim where k = 'operator'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sim-operator-d@example.invalid'),
  ((select v from sim where k = 'owner'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sim-owner-d@example.invalid');
insert into public.profiles (id, name, phone_number) values
  ((select v from sim where k = 'operator'), 'operator', '+0-000-od'),
  ((select v from sim where k = 'owner'), 'owner', '+0-000-ow')
on conflict (id) do nothing;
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

insert into results (name, ok, seen)
select 'setup: 시험 재료(방 · 건물 · 대화 · 역할) 있음',
       pg_temp.v('roomA') is not null and pg_temp.v('buildingA') is not null and pg_temp.v('otherBuildingA') is not null
       and pg_temp.v('convA') is not null and pg_temp.v('managerA') is not null and pg_temp.v('staffA') is not null,
       coalesce(pg_temp.v('roomA')::text, 'no room');

-- ── KB 재료(service_role) ───────────────────────────────────────────────────────
create temp table kb (k text primary key, v uuid default gen_random_uuid());
insert into kb (k) values ('org_checkin'), ('bld_checkin'), ('room_checkin'), ('other_bld_checkin'), ('expired'), ('future'),
  ('draft'), ('archived'), ('staff_only'), ('inquiry'), ('b_secret'), ('tz_from'), ('tz_until');
grant select on kb to service_role;
create function pg_temp.kb(p text) returns uuid language sql as $$ select v from kb where k = p $$;

insert into public.knowledge_items (id, organization_id, scope, building_id, room_id, topic_key, status, audience, source, valid_from, valid_until) values
  (pg_temp.kb('org_checkin'), pg_temp.v('orgA'), 'org', null, null, 'sim_checkin', 'approved', 'booked', 'manual', null, null),
  (pg_temp.kb('bld_checkin'), pg_temp.v('orgA'), 'building', pg_temp.v('buildingA'), null, 'sim_checkin', 'approved', 'booked', 'manual', null, null),
  (pg_temp.kb('room_checkin'), pg_temp.v('orgA'), 'room', null, pg_temp.v('roomA'), 'sim_checkin', 'approved', 'booked', 'manual', null, null),
  (pg_temp.kb('other_bld_checkin'), pg_temp.v('orgA'), 'building', pg_temp.v('otherBuildingA'), null, 'sim_checkin', 'approved', 'booked', 'manual', null, null),
  (pg_temp.kb('expired'), pg_temp.v('orgA'), 'org', null, null, 'sim_expired', 'approved', 'booked', 'manual', '2026-01-01', '2026-12-14'),
  (pg_temp.kb('future'), pg_temp.v('orgA'), 'org', null, null, 'sim_future', 'approved', 'booked', 'manual', '2026-12-16', null),
  (pg_temp.kb('draft'), pg_temp.v('orgA'), 'org', null, null, 'sim_draft', 'draft', 'booked', 'manual', null, null),
  (pg_temp.kb('archived'), pg_temp.v('orgA'), 'org', null, null, 'sim_archived', 'archived', 'booked', 'manual', null, null),
  (pg_temp.kb('staff_only'), pg_temp.v('orgA'), 'org', null, null, 'sim_staff', 'approved', 'staff_only', 'manual', null, null),
  (pg_temp.kb('inquiry'), pg_temp.v('orgA'), 'org', null, null, 'sim_directions', 'approved', 'inquiry', 'manual', null, null),
  (pg_temp.kb('b_secret'), pg_temp.v('orgB'), 'org', null, null, 'sim_checkin', 'approved', 'booked', 'manual', null, null),
  (pg_temp.kb('tz_from'), pg_temp.v('orgA'), 'org', null, null, 'sim_tz_from', 'approved', 'booked', 'manual', '2026-12-15', null),
  (pg_temp.kb('tz_until'), pg_temp.v('orgA'), 'org', null, null, 'sim_tz_until', 'approved', 'booked', 'manual', null, '2026-12-14');
insert into public.knowledge_item_texts (organization_id, item_id, lang, body, machine_translated) values
  (pg_temp.v('orgA'), pg_temp.kb('room_checkin'), 'en', 'room en', false),
  (pg_temp.v('orgA'), pg_temp.kb('room_checkin'), 'ja', 'room ja', true),
  (pg_temp.v('orgA'), pg_temp.kb('org_checkin'), 'ko', 'org ko', false);

-- 기준 순간: 2026-12-15 00:30 도쿄 = 2026-12-14 15:30 UTC(UTC 날짜로 자르면 하루 틀린다).
create function pg_temp.now0() returns timestamptz language sql as $$ select '2026-12-15 00:30:00+09'::timestamptz $$;

set local role service_role;
create temp table hits as
select 'room' as q, s.* from public.ai_kb_search(pg_temp.v('orgA'), pg_temp.v('buildingA'), pg_temp.v('roomA'), 'booked', 'ja', null, pg_temp.now0(), 50) s
union all
select 'building', s.* from public.ai_kb_search(pg_temp.v('orgA'), pg_temp.v('buildingA'), null, 'booked', null, null, pg_temp.now0(), 50) s
union all
select 'org', s.* from public.ai_kb_search(pg_temp.v('orgA'), null, null, 'booked', null, null, pg_temp.now0(), 50) s
union all
select 'inquiry', s.* from public.ai_kb_search(pg_temp.v('orgA'), pg_temp.v('buildingA'), pg_temp.v('roomA'), 'inquiry', null, null, pg_temp.now0(), 50) s
union all
select 'orgB', s.* from public.ai_kb_search(pg_temp.v('orgB'), null, null, 'booked', null, null, pg_temp.now0(), 50) s
union all
select 'empty', s.* from public.ai_kb_search(pg_temp.v('orgEmpty'), null, null, 'booked', null, null, pg_temp.now0(), 50) s
union all
select 'topic', s.* from public.ai_kb_search(pg_temp.v('orgA'), null, null, 'booked', null, array['sim_directions'], pg_temp.now0(), 50) s;
reset role;
grant select on hits to postgres;

insert into results (name, ok, seen)
select '검색: 방 › 건물 › 회사 — 방이 있으면 같은 주제는 방 항목만', count(*) = 1 and bool_and(item_id = pg_temp.kb('room_checkin')),
       count(*) || ' rows'
from hits where q = 'room' and topic_key = 'sim_checkin';
insert into results (name, ok, seen)
select '검색: 고른 언어 글 · 기계 번역이어도 그 언어 먼저', max(lang) = 'ja' and max(body) = 'room ja', coalesce(max(lang), '-')
from hits where q = 'room' and topic_key = 'sim_checkin';
insert into results (name, ok, seen)
select '검색: 방 없음 → 그 건물 항목(다른 건물 항목 안 나옴)', count(*) = 1 and bool_and(item_id = pg_temp.kb('bld_checkin')), count(*) || ' rows'
from hits where q = 'building' and topic_key = 'sim_checkin';
insert into results (name, ok, seen)
select '검색: 건물 없음 → 회사 항목 · 언어 없으면 사람이 쓴 글', count(*) = 1 and bool_and(item_id = pg_temp.kb('org_checkin')) and max(body) = 'org ko',
       count(*) || ' rows'
from hits where q = 'org' and topic_key = 'sim_checkin';
insert into results (name, ok, seen)
select '검색: 기간 끝 · 시작 전 · 초안 · 보관 · 직원 전용은 안 나옴', count(*) = 0, string_agg(topic_key, ',')
from hits where q in ('room', 'building', 'org') and item_id in (pg_temp.kb('expired'), pg_temp.kb('future'), pg_temp.kb('draft'), pg_temp.kb('archived'), pg_temp.kb('staff_only'));
insert into results (name, ok, seen)
select '검색: 오늘 = 회사 시간대 날짜(도쿄 12-15 시작 항목 나옴 · 12-14 끝 항목 안 나옴)',
       count(*) filter (where item_id = pg_temp.kb('tz_from')) = 1 and count(*) filter (where item_id = pg_temp.kb('tz_until')) = 0,
       string_agg(topic_key, ',')
from hits where q = 'org' and topic_key like 'sim_tz%';
insert into results (name, ok, seen)
select '검색: 문의 손님은 inquiry 항목만', count(*) >= 1 and bool_and(audience = 'inquiry'), count(*) || ' rows'
from hits where q = 'inquiry' and topic_key like 'sim_%';
insert into results (name, ok, seen)
select '검색: 주제를 주면 그 주제만', count(*) = 1 and bool_and(topic_key = 'sim_directions'), count(*) || ' rows'
from hits where q = 'topic';
insert into results (name, ok, seen)
select '§6-1 두 조직: A 검색에 B 항목 없음', count(*) = 0, count(*)::text
from hits where q in ('room', 'building', 'org', 'inquiry', 'topic') and item_id = pg_temp.kb('b_secret');
insert into results (name, ok, seen)
select '§6-1 두 조직: B 검색엔 B 항목만', count(*) >= 1 and bool_and(item_id not in (select v from kb where k <> 'b_secret')),
       count(*) || ' rows'
from hits where q = 'orgB' and topic_key like 'sim_%';
insert into results (name, ok, seen)
select '§6-9 빈 회사: 검색 0줄 · 오류 없음', count(*) = 0, count(*)::text from hits where q = 'empty';

-- ── 검색 함수 권한: service_role 만 ─────────────────────────────────────────────
do $$
declare
  who text;
  uid uuid;
  allowed boolean;
begin
  foreach who in array array['adminA', 'managerA', 'staffA', 'operator', 'owner'] loop
    uid := pg_temp.v(who);
    perform public.sim_as(uid, pg_temp.v('orgA'));
    set local role authenticated;
    begin
      perform * from public.ai_kb_search(pg_temp.v('orgA'));
      allowed := true;
    exception when insufficient_privilege then
      allowed := false;
    end;
    reset role;
    insert into results (name, ok, seen) values ('권한: ' || who || ' 는 KB 검색 함수 못 부름', not allowed, case when allowed then 'allowed' else 'denied' end);
  end loop;
end
$$;
insert into results (name, ok, seen)
select '권한: anon 도 못 부름', not has_function_privilege('anon', 'public.ai_kb_search(uuid, uuid, uuid, text, text, text[], timestamptz, integer)', 'execute'), '';

insert into results (name, ok, seen)
select '조직 인자 없는 검색 함수 0개(ai_* · kb · knowledge 검색)', count(*) = 0, coalesce(string_agg(p.proname, ','), '')
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname ~ '(^ai_|knowledge|kb).*search|search.*(knowledge|kb)'
  and coalesce(p.proargnames[1], '') <> 'p_organization_id';

-- ── ai_runs 판정 칸 ──────────────────────────────────────────────────────────────
do $$
declare
  ok boolean;
begin
  begin
    insert into public.ai_runs (organization_id, kind, decision) values (pg_temp.v('orgA'), 'draft', 'bogus');
    ok := false;
  exception when check_violation then ok := true;
  end;
  insert into results (name, ok, seen) values ('ai_runs: 모르는 decision 거절', ok, '');
  begin
    insert into public.ai_runs (organization_id, kind, kb_evidence) values (pg_temp.v('orgA'), 'draft', '{"id":1}'::jsonb);
    ok := false;
  exception when check_violation then ok := true;
  end;
  insert into results (name, ok, seen) values ('ai_runs: 근거 스냅샷은 배열만', ok, '');
end
$$;
set local role service_role;
insert into public.ai_runs (organization_id, kind, conversation_id, kb_item_ids, kb_evidence, decision, decision_reasons, outcome)
values (pg_temp.v('orgA'), 'draft', pg_temp.v('convA'), array[pg_temp.kb('room_checkin')],
        jsonb_build_array(jsonb_build_object('id', pg_temp.kb('room_checkin'), 'topicKey', 'sim_checkin', 'scope', 'room')),
        'draft', array['policy_not_auto'], 'to_review');
reset role;
insert into results (name, ok, seen)
select 'ai_runs: service_role 이 근거 · 판정 기록', count(*) = 1, count(*)::text
from public.ai_runs where organization_id = pg_temp.v('orgA') and decision = 'draft' and decision_reasons = array['policy_not_auto'];

do $$
declare
  who text;
  n integer;
begin
  foreach who in array array['adminA', 'managerA', 'operator'] loop
    perform public.sim_as(pg_temp.v(who), pg_temp.v('orgA'));
    set local role authenticated;
    begin
      select count(*) into n from public.ai_runs;
    exception when insufficient_privilege then
      n := -1;
    end;
    reset role;
    insert into results (name, ok, seen) values ('ai_runs: ' || who || ' 는 실행 기록(근거) 직접 못 읽음', n = -1, n::text);
  end loop;
end
$$;

-- ── §6-6 대화 하나 AI 끄기 · 켜기: DB 는 사람 직접 쓰기 0 · 판정 키는 단계 표와 맞음 ──
do $$
declare
  who text;
  n integer;
begin
  foreach who in array array['adminA', 'managerA', 'staffA', 'ptA', 'operator', 'owner'] loop
    perform public.sim_as(pg_temp.v(who), pg_temp.v('orgA'));
    set local role authenticated;
    begin
      update public.guest_conversations set ai_paused_until = 'infinity' where id = pg_temp.v('convA');
      get diagnostics n = row_count;
    exception when insufficient_privilege then
      n := -1;
    end;
    reset role;
    insert into results (name, ok, seen) values ('§6-6 DB: ' || who || ' 는 대화 끄기 칸 직접 못 씀(서버 액션만)', n <= 0, n::text);
  end loop;
end
$$;

-- 판정 키 = CONVERSATION_AI_TOGGLE_CAPABILITY(끄기 · 켜기 모두 guest_messages.reply, 2026-12-15 판정). 각자 자기 자신으로 묻는다.
do $$
declare
  who text;
  want boolean;
  got boolean;
begin
  foreach who in array array['adminA', 'managerA', 'staffA', 'ptA', 'operator', 'owner'] loop
    want := who in ('adminA', 'managerA');
    perform public.sim_as(pg_temp.v(who), pg_temp.v('orgA'));
    got := coalesce(public.has_capability(pg_temp.v('orgA'), pg_temp.v(who), 'guest_messages.reply'), false);
    insert into results (name, ok, seen)
    values ('§6-6 판정 키: ' || who || case when want then ' 는 끄기 · 켜기 O' else ' 는 끄기 · 켜기 X' end, got = want, got::text);
  end loop;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
end
$$;

set local role service_role;
update public.guest_conversations set ai_paused_until = 'infinity', ai_paused_by = pg_temp.v('managerA') where id = pg_temp.v('convA') and organization_id = pg_temp.v('orgA');
reset role;
insert into results (name, ok, seen)
select '§6-6 서버 쓰기: 기한 없이 끔 = infinity 저장', ai_paused_until = 'infinity'::timestamptz and ai_paused_by = pg_temp.v('managerA'), ai_paused_until::text
from public.guest_conversations where id = pg_temp.v('convA');
set local role service_role;
update public.guest_conversations set ai_paused_until = null, ai_paused_by = null where id = pg_temp.v('convA') and organization_id = pg_temp.v('orgA');
reset role;
insert into results (name, ok, seen)
select '§6-6 서버 쓰기: 다시 켬 = null(회사 설정을 따름)', ai_paused_until is null and ai_paused_by is null, coalesce(ai_paused_until::text, 'null')
from public.guest_conversations where id = pg_temp.v('convA');

-- 남의 회사 run 을 메시지에 잇지 못함((ai_run_id, organization_id) 외래 키).
do $$
declare
  run_b uuid;
  msg_a uuid := (select id from public.guest_messages where organization_id = pg_temp.v('orgA') limit 1);
  ok boolean;
begin
  insert into public.ai_runs (organization_id, kind) values (pg_temp.v('orgB'), 'draft') returning id into run_b;
  if msg_a is null then
    insert into results (name, ok, seen) values ('출처: 남의 회사 run 잇기 막힘', true, 'no message (skip)');
    return;
  end if;
  begin
    update public.guest_messages set ai_run_id = run_b where id = msg_a;
    ok := false;
  exception when foreign_key_violation then ok := true;
  end;
  insert into results (name, ok, seen) values ('출처: 남의 회사 run 잇기 막힘', ok, '');
end
$$;

select name, case when ok then 'PASS' else 'FAIL' end, seen from results order by n;
select 'TOTAL', count(*) filter (where ok) || ' pass', count(*) filter (where not ok) || ' fail' from results;

rollback;
