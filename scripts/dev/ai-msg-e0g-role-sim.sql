-- 묶음 E0g 「옛 room_access 칸 비우기」 시험 — **로컬 DB 전용**(마지막에 rollback). 운영에서 돌리지 않는다. docs/product/51a §10-9a.
-- 마이그레이션(202701090101)을 이 파일 가운데(「MIGRATION_TWICE」 표시 줄)에 **두 번** 끼워 돌린다:
--   M=supabase/migrations/202701090101_ai_msg_e0g_room_access_clear.sql; S=scripts/dev/ai-msg-e0g-role-sim.sql
--   { sed -n '1,/^-- @@MIGRATION_TWICE@@/p' $S; sed 's/^begin;$//;s/^commit;$//' $M; sed 's/^begin;$//;s/^commit;$//' $M; \
--     sed -n '/^-- @@MIGRATION_TWICE@@/,$p' $S; } | docker exec -i supabase_db_local-sb psql -U postgres -d postgres -X -q -At
-- 주의: 표시 줄을 못 찾으면 마이그레이션이 트랜잭션 밖에서 돈다 — 위 명령 그대로 쓴다.
-- 줄마다 「이름 | PASS/FAIL | 본 값」. 마지막 줄 = 합계(FAIL 0 이어야 함). 값은 모두 시험용 가짜.
begin;

create temp table sim (k text primary key, v uuid);
insert into sim values
  ('orgA', '11111111-1111-4111-8111-111111111111'),
  ('orgB', '22222222-2222-4222-8222-222222222222'),
  ('orgC', '33333333-3333-4333-8333-333333333333'),
  ('adminA', 'ad7a7c13-3c6f-4e2c-833c-2e4e3af5b4c9'),
  ('managerA', '6970c3ad-4d32-4de1-87b9-91a3b7748406'),
  ('staffA', '93f6a43c-1f9e-4a93-b9b3-d591ffbb8680'),
  ('ptA', 'b06f2f99-61b1-4ab4-9638-c88b41adfd36'),
  ('ownerC', (select user_id from public.memberships where organization_id = '33333333-3333-4333-8333-333333333333' and role = 'owner' limit 1)),
  ('operator', '99999999-0000-4000-8000-0000000000e1'),
  ('bArak', (select id from public.buildings where organization_id = '11111111-1111-4111-8111-111111111111' and canonical_name = '아라키초A')),
  ('bOkubo', (select id from public.buildings where organization_id = '11111111-1111-4111-8111-111111111111' and canonical_name = '오쿠보A')),
  ('conv101', 'a0000000-0000-4000-8000-000000000001'),
  ('conv102', 'a0000000-0000-4000-8000-000000000003'),
  ('convRev', 'a0000000-0000-4000-8000-000000000004');
create function pg_temp.v(p text) returns uuid language sql as $$ select v from sim where k = p $$;
-- 지식베이스에서 번호 줄을 지운 방(줄 없음)으로 쓸 시험 방 103.
insert into public.rooms (organization_id, property_id, name, room_label)
select r.organization_id, r.property_id, '103', '아라키초A 103' from public.rooms r join public.properties p on p.id = r.property_id
where r.organization_id = pg_temp.v('orgA') and p.building_id = pg_temp.v('bArak') and r.name = '101';
create function pg_temp.room(p_building text, p_name text) returns uuid language sql as $$
  select r.id from public.rooms r join public.properties p on p.id = r.property_id
  where r.organization_id = pg_temp.v('orgA') and p.building_id = pg_temp.v(p_building) and r.name = p_name $$;

create temp table results (n serial, name text, ok boolean, seen text);
create function pg_temp.check(p_name text, p_got text, p_want text) returns void language sql as $$
  insert into results (name, ok, seen) values (p_name, p_got is not distinct from p_want, coalesce(p_got, 'null')) $$;

-- 지원 접근 승인된 운영자(A 멤버 아님).
insert into auth.users (id, instance_id, aud, role, email) values
  (pg_temp.v('operator'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sim-operator-e0g@example.invalid');
insert into public.profiles (id, name, phone_number) values (pg_temp.v('operator'), 'operator', '+0-000-oe') on conflict (id) do nothing;
insert into public.platform_admins (user_id, role, is_active) values (pg_temp.v('operator'), 'developer_super_admin', true);
insert into public.platform_access_grants (organization_id, operator_user_id, reason, status, decided_at, decided_by, expires_at)
values (pg_temp.v('orgA'), pg_temp.v('operator'), 'sim', 'approved', now(), pg_temp.v('adminA'), now() + interval '1 hour');

select pg_temp.check('setup: 재료(건물 · 방 · 대화 · 역할) 있음',
  (pg_temp.v('bArak') is not null and pg_temp.v('bOkubo') is not null and pg_temp.room('bArak', '101') is not null
   and pg_temp.room('bArak', '102') is not null and pg_temp.room('bOkubo', '201') is not null and pg_temp.v('ownerC') is not null
   and exists (select 1 from public.guest_conversations where id = pg_temp.v('conv101') and organization_id = pg_temp.v('orgA')))::text, 'true');

-- ── 옮기기 전 상태: 옛 칸 값 · 이미 옮겨진 줄 둘 ───────────────────────────────────────
-- 101 = 지식베이스에서 사람이 고친 줄(updated_by 있음 → 옛 칸 값으로 덮지 않음), 102 = E0 가 옮긴 그대로(updated_by null → 캘린더 마지막 값으로).
insert into public.access_codes (id, organization_id, building_id, room_id, kind, audience, updated_by, vault_secret_id)
values
  ('e0e00000-0000-4000-8000-000000000101', pg_temp.v('orgA'), pg_temp.v('bArak'), pg_temp.room('bArak', '101'), 'entry', 'guest', pg_temp.v('adminA'),
   vault.create_secret('sim-kb-101', 'access_code:e0e00000-0000-4000-8000-000000000101', 'sim')),
  ('e0e00000-0000-4000-8000-000000000102', pg_temp.v('orgA'), pg_temp.v('bArak'), pg_temp.room('bArak', '102'), 'entry', 'guest', null,
   vault.create_secret('sim-old-102', 'access_code:e0e00000-0000-4000-8000-000000000102', 'sim')),
  -- 건물 공용 손님용 번호(방 번호 아님 — 직원 이유 셋은 거절해야 함)
  ('e0e00000-0000-4000-8000-0000000000aa', pg_temp.v('orgA'), pg_temp.v('bArak'), null, 'entry', 'guest', null,
   vault.create_secret('sim-shared', 'access_code:e0e00000-0000-4000-8000-0000000000aa', 'sim')),
  -- 오쿠보A 는 공용 줄만 있는 건물 — 「옮긴 건물」이 아니라 옛 칸 방 번호를 방 줄로 정상 옮겨야 함.
  ('e0e00000-0000-4000-8000-0000000000bb', pg_temp.v('orgA'), pg_temp.v('bOkubo'), null, 'entry', 'guest', null,
   vault.create_secret('sim-okubo-shared', 'access_code:e0e00000-0000-4000-8000-0000000000bb', 'sim'));
-- 트리거가 updated_by 를 덮었을 수 있어 다시 맞춘다.
update public.access_codes set updated_by = pg_temp.v('adminA') where id = 'e0e00000-0000-4000-8000-000000000101';
update public.access_codes set updated_by = null where id in ('e0e00000-0000-4000-8000-000000000102', 'e0e00000-0000-4000-8000-0000000000aa', 'e0e00000-0000-4000-8000-0000000000bb');

-- 로컬에 이미 이 마이그레이션이 들어가 있어도 「옮기기 전」을 흉내 내게 check 를 잠시 뗀다(rollback 으로 되돌아감).
alter table public.property_operation_infos drop constraint if exists property_operation_infos_room_access_empty;
insert into public.property_operation_infos (organization_id, canonical_name, room_access)
values
  -- 103 = 지식베이스에서 지운 방(방 줄로도 확인 필요 줄로도 되살리면 안 됨) · 888 = 101 방 줄과 같은 값(새 줄 안 만듦).
  (pg_temp.v('orgA'), '아라키초A', '[{"roomLabel":"101","code":"sim-cal-101"},{"roomLabel":"102","code":"sim-cal-102"},{"roomLabel":"999","code":"sim-rev-999"},{"roomLabel":"","code":"skip"},{"roomLabel":"103","code":"sim-cal-103"},{"roomLabel":"888","code":"sim-kb-101"}]'),
  -- 오쿠보A = 공용 줄만 있던 건물(옮긴 건물 아님 → 그대로 방 줄로). 방 이름은 전각 공백(U+3000)으로 — 방 이름 키가 공백류를 같게 다루는지.
  (pg_temp.v('orgA'), '오쿠보A', jsonb_build_array(jsonb_build_object('roomLabel', '오쿠보A' || chr(12288) || '201', 'code', 'sim-cal-201'))),
  (pg_temp.v('orgB'), '없는건물', '[{"roomLabel":"101","code":"sim-orgb"}]')
on conflict (organization_id, canonical_name) do update set room_access = excluded.room_access;

-- 비우기가 updated_at · staff_info_saved 를 바꾸지 않는지 보려고 알려진 값으로 맞춘다(touch 트리거는 잠시 끔).
alter table public.property_operation_infos disable trigger property_operation_infos_touch;
update public.property_operation_infos set updated_at = '2020-01-02 03:04:05+00', staff_info_saved = false
where organization_id = pg_temp.v('orgA') and canonical_name = '아라키초A';
alter table public.property_operation_infos enable trigger property_operation_infos_touch;

create temp table before_counts as
select (select count(*) from vault.secrets) as secrets, (select count(*) from public.access_codes) as codes;

-- @@MIGRATION_TWICE@@
-- ── 옮기기 · 비우기 결과 ─────────────────────────────────────────────────────────────
select pg_temp.check('비우기: 모든 회사 옛 칸이 []',
  (select count(*) from public.property_operation_infos where room_access <> '[]'::jsonb)::text, '0');
select pg_temp.check('두 번 돌려도 새 줄은 2개뿐(201 · 확인 필요 999)',
  ((select count(*) from public.access_codes) - (select codes from before_counts))::text, '2');
select pg_temp.check('두 번 돌려도 새 Vault 값은 2개뿐',
  ((select count(*) from vault.secrets) - (select secrets from before_counts))::text, '2');
select pg_temp.check('되살리지 않기: 지운 103 은 방 줄이 생기지 않는다',
  (select count(*) from public.access_codes where room_id = pg_temp.room('bArak', '103'))::text, '0');
select pg_temp.check('되살리지 않기: 지운 103 은 확인 필요 줄로도 안 생긴다',
  (select count(*) from public.access_codes c join vault.decrypted_secrets ds on ds.id = c.vault_secret_id
   where c.organization_id = pg_temp.v('orgA') and (c.source_label = '103' or ds.decrypted_secret = 'sim-cal-103'))::text, '0');
select pg_temp.check('공용 줄만 있던 오쿠보A: 201 은 방 줄로(확인 필요 아님)',
  (select (not needs_review)::text from public.access_codes where room_id = pg_temp.room('bOkubo', '201')), 'true');
select pg_temp.check('중복 막기: 101 방 줄과 같은 값(888)은 새 줄 없음',
  (select count(*) from public.access_codes where organization_id = pg_temp.v('orgA') and source_label = '888')::text, '0');
select pg_temp.check('비우기: updated_at · staff_info_saved 그대로',
  (select updated_at = '2020-01-02 03:04:05+00' and not staff_info_saved from public.property_operation_infos
   where organization_id = pg_temp.v('orgA') and canonical_name = '아라키초A')::text, 'true');
select pg_temp.check('비우기 뒤 touch 트리거는 다시 켜짐',
  (select tgenabled::text from pg_trigger where tgname = 'property_operation_infos_touch'), 'O');
select pg_temp.check('방 이름 키: NBSP · 전각 공백 · 대소문자',
  public.access_code_label_key(' 아라키초A' || chr(160) || chr(12288) || 'Room ') , '아라키초a room');
select pg_temp.check('다른 회사(건물 없음) 값은 저장소로 안 옮김',
  (select count(*) from public.access_codes where organization_id = pg_temp.v('orgB'))::text, '0');
do $$
begin
  update public.property_operation_infos set room_access = '[{"roomLabel":"101","code":"again"}]'::jsonb
  where organization_id = '11111111-1111-4111-8111-111111111111' and canonical_name = '아라키초A';
  insert into results (name, ok, seen) values ('check: room_access 에 값 쓰기 거절', false, 'allowed');
exception when check_violation then
  insert into results (name, ok, seen) values ('check: room_access 에 값 쓰기 거절', true, sqlstate);
end $$;

create function pg_temp.cid(p_label text) returns uuid language sql as $$
  select case p_label
    when 'shared' then 'e0e00000-0000-4000-8000-0000000000aa'::uuid
    when '999' then (select id from public.access_codes where organization_id = pg_temp.v('orgA') and needs_review and source_label = '999')
    when '201' then (select id from public.access_codes where room_id = pg_temp.room('bOkubo', '201'))
    else (select id from public.access_codes where room_id = pg_temp.room('bArak', p_label))
  end $$;
create function pg_temp.secret(p_label text) returns text language sql as $$
  select ds.decrypted_secret from public.access_codes c join vault.decrypted_secrets ds on ds.id = c.vault_secret_id where c.id = pg_temp.cid(p_label) $$;

select pg_temp.check('값 보존: 101 은 지식베이스 편집값 그대로', pg_temp.secret('101'), 'sim-kb-101');
select pg_temp.check('값 보존: 102 는 캘린더 마지막 값으로', pg_temp.secret('102'), 'sim-cal-102');
select pg_temp.check('값 보존: 오쿠보A 201 새로 옮김(전각 공백 이름도 방 하나에 맞음)', pg_temp.secret('201'), 'sim-cal-201');
select pg_temp.check('값 보존: 맞는 방 없는 999 는 확인 필요 줄', pg_temp.secret('999'), 'sim-rev-999');
select pg_temp.check('last2 다시 맞춤(102)', (select last2 from public.access_codes where id = pg_temp.cid('102')), '02');

-- ── 권한: 함수 GRANT ────────────────────────────────────────────────────────────────
do $$
begin
  set local role authenticated;
  perform public.reveal_access_codes('11111111-1111-4111-8111-111111111111', array['e0e00000-0000-4000-8000-000000000101'::uuid], 'staff_calendar', 'ad7a7c13-3c6f-4e2c-833c-2e4e3af5b4c9');
  reset role;
  insert into results (name, ok, seen) values ('GRANT: authenticated 는 부를 수 없다', false, 'allowed');
exception when insufficient_privilege then
  reset role;
  insert into results (name, ok, seen) values ('GRANT: authenticated 는 부를 수 없다', true, sqlstate);
end $$;
select pg_temp.check('GRANT: service_role 만 실행', (
  has_function_privilege('service_role', 'public.reveal_access_codes(uuid, uuid[], text, uuid, uuid, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.reveal_access_codes(uuid, uuid[], text, uuid, uuid, uuid)', 'execute'))::text, 'true');
select pg_temp.check('옛 5인자 함수는 없다',
  (select count(*) from pg_proc where proname = 'reveal_access_codes' and pronargs = 5)::text, '0');
select pg_temp.check('함수 security definer · search_path 빈 값', (
  select (prosecdef and proconfig @> array['search_path=""'])::text from pg_proc where oid = 'public.reveal_access_codes(uuid, uuid[], text, uuid, uuid, uuid)'::regprocedure), 'true');

-- ── 역할 × 이유 ─────────────────────────────────────────────────────────────────────
-- 성공이면 'ok:<꺼낸 수>:<새 기록 수>', 거절이면 'err:<SQLSTATE>'(예외로 기록 줄도 되돌림).
create function pg_temp.try(p_org uuid, p_labels text[], p_reason text, p_actor uuid, p_conv uuid default null, p_building uuid default null) returns text
language plpgsql as $$
declare
  n integer;
  logged_before integer;
  logged integer;
begin
  select count(*) into logged_before from public.access_code_reveals;
  select count(*) into n from public.reveal_access_codes(p_org, (select array_agg(pg_temp.cid(l)) from unnest(p_labels) l), p_reason, p_actor, p_conv, p_building);
  select count(*) - logged_before into logged from public.access_code_reveals;
  return 'ok:' || n || ':' || logged;
exception when others then
  return 'err:' || sqlstate;
end $$;

-- 오늘(도쿄) 배정: 직원 = 아라키초A 101 · 알바 = 아라키초A 999(맞는 방 없음 → 확인 필요 줄). 직원은 어제 102 도 배정(오늘 아님).
insert into public.cleaning_assignments (organization_id, work_date, room_key, property_name, room_label, user_id) values
  (pg_temp.v('orgA'), (now() at time zone 'Asia/Tokyo')::date, 'sim-101', '아라키초A', chr(12288) || '101' || chr(160), pg_temp.v('staffA')),
  (pg_temp.v('orgA'), (now() at time zone 'Asia/Tokyo')::date, 'sim-999', '아라키초A', '999', pg_temp.v('ptA')),
  (pg_temp.v('orgA'), (now() at time zone 'Asia/Tokyo')::date - 1, 'sim-102', '아라키초A', '102', pg_temp.v('staffA'));

-- staff_duty(오늘 청소)
select pg_temp.check('duty: 직원 · 오늘 배정된 101 O(배정 방 이름 앞뒤 전각 공백 · NBSP, 기록 1)', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_duty', pg_temp.v('staffA')), 'ok:1:1');
select pg_temp.check('duty: 직원 · 어제만 배정된 102 X', pg_temp.try(pg_temp.v('orgA'), array['102'], 'staff_duty', pg_temp.v('staffA')), 'err:42501');
select pg_temp.check('duty: 직원 · 101+102 섞으면 전부 X', pg_temp.try(pg_temp.v('orgA'), array['101', '102'], 'staff_duty', pg_temp.v('staffA')), 'err:42501');
select pg_temp.check('duty: 직원 · 건물 공용 줄 X', pg_temp.try(pg_temp.v('orgA'), array['shared'], 'staff_duty', pg_temp.v('staffA')), 'err:42501');
select pg_temp.check('duty: 알바 · 오늘 배정된 확인 필요 999 (cleaning.work 있으면 O)',
  pg_temp.try(pg_temp.v('orgA'), array['999'], 'staff_duty', pg_temp.v('ptA')),
  case when public.has_capability(pg_temp.v('orgA'), pg_temp.v('ptA'), 'cleaning.work') then 'ok:1:1' else 'err:42501' end);
select pg_temp.check('duty: 알바 · 배정 안 된 101 X', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_duty', pg_temp.v('ptA')), 'err:42501');
select pg_temp.check('duty: 어드민 · 배정 없으면 X', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_duty', pg_temp.v('adminA')), 'err:42501');
select pg_temp.check('duty: 매니저 · 배정 없으면 X', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_duty', pg_temp.v('managerA')), 'err:42501');
select pg_temp.check('duty: 다른 회사 사람 X', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_duty', pg_temp.v('ownerC')), 'err:42501');
select pg_temp.check('duty: 다른 회사 id 로 부르기 X', pg_temp.try(pg_temp.v('orgC'), array['101'], 'staff_duty', pg_temp.v('staffA')), 'err:42501');
select pg_temp.check('duty: 지원 보기 운영자 X', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_duty', pg_temp.v('operator')), 'err:42501');
select pg_temp.check('duty: actor 없음 X', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_duty', null), 'err:42501');

-- staff_calendar(모바일 캘린더 — 활성 멤버 전원)
select pg_temp.check('calendar: 어드민 · 방 번호 4개 O', pg_temp.try(pg_temp.v('orgA'), array['101', '102', '201', '999'], 'staff_calendar', pg_temp.v('adminA')), 'ok:4:4');
select pg_temp.check('calendar: 매니저 O', pg_temp.try(pg_temp.v('orgA'), array['101', '201'], 'staff_calendar', pg_temp.v('managerA')), 'ok:2:2');
select pg_temp.check('calendar: 직원 O', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_calendar', pg_temp.v('staffA')), 'ok:1:1');
select pg_temp.check('calendar: 알바 O', pg_temp.try(pg_temp.v('orgA'), array['999'], 'staff_calendar', pg_temp.v('ptA')), 'ok:1:1');
select pg_temp.check('calendar: 공용 줄 섞으면 X', pg_temp.try(pg_temp.v('orgA'), array['101', 'shared'], 'staff_calendar', pg_temp.v('adminA')), 'err:42501');
select pg_temp.check('calendar: 다른 회사 사람 X', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_calendar', pg_temp.v('ownerC')), 'err:42501');
select pg_temp.check('calendar: 다른 회사 id 로 부르기 X', pg_temp.try(pg_temp.v('orgC'), array['101'], 'staff_calendar', pg_temp.v('ownerC')), 'err:42501');
select pg_temp.check('calendar: 지원 보기 운영자 X', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_calendar', pg_temp.v('operator')), 'err:42501');

-- staff_conversation(예약 패널 · 답장 칸 — view + manage/property_info.edit, 그 대화 방)
select pg_temp.check('conv: 어드민 · 101 대화(방 이름 하나에 맞음) 101 O', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_conversation', pg_temp.v('adminA'), pg_temp.v('conv101'), pg_temp.v('bArak')), 'ok:1:1');
select pg_temp.check('conv: 매니저(property_info.edit) · 101 O', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_conversation', pg_temp.v('managerA'), pg_temp.v('conv101'), pg_temp.v('bArak')),
  case when public.has_capability(pg_temp.v('orgA'), pg_temp.v('managerA'), 'guest_messages.view')
        and (public.has_capability(pg_temp.v('orgA'), pg_temp.v('managerA'), 'guest_messages.manage')
             or public.has_capability(pg_temp.v('orgA'), pg_temp.v('managerA'), 'property_info.edit')) then 'ok:1:1' else 'err:42501' end);
select pg_temp.check('conv: 직원 X', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_conversation', pg_temp.v('staffA'), pg_temp.v('conv101'), pg_temp.v('bArak')), 'err:42501');
select pg_temp.check('conv: 알바 X', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_conversation', pg_temp.v('ptA'), pg_temp.v('conv101'), pg_temp.v('bArak')), 'err:42501');
select pg_temp.check('conv: 어드민 · 다른 방 102 X', pg_temp.try(pg_temp.v('orgA'), array['102'], 'staff_conversation', pg_temp.v('adminA'), pg_temp.v('conv101'), pg_temp.v('bArak')), 'err:42501');
select pg_temp.check('conv: 어드민 · 102 대화의 102 O', pg_temp.try(pg_temp.v('orgA'), array['102'], 'staff_conversation', pg_temp.v('adminA'), pg_temp.v('conv102'), pg_temp.v('bArak')), 'ok:1:1');
select pg_temp.check('conv: 공용 줄 X', pg_temp.try(pg_temp.v('orgA'), array['shared'], 'staff_conversation', pg_temp.v('adminA'), pg_temp.v('conv101'), pg_temp.v('bArak')), 'err:42501');
select pg_temp.check('conv: 대화 없음 X', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_conversation', pg_temp.v('adminA'), null, pg_temp.v('bArak')), 'err:42501');
select pg_temp.check('conv: 다른 회사 사람 X', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_conversation', pg_temp.v('ownerC'), pg_temp.v('conv101'), pg_temp.v('bArak')), 'err:42501');
select pg_temp.check('conv: 다른 회사 id 로 부르기 X', pg_temp.try(pg_temp.v('orgC'), array['101'], 'staff_conversation', pg_temp.v('ownerC'), pg_temp.v('conv101'), pg_temp.v('bArak')), 'err:42501');
select pg_temp.check('conv: 지원 보기 운영자 X', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_conversation', pg_temp.v('operator'), pg_temp.v('conv101'), pg_temp.v('bArak')), 'err:42501');
-- 대화 방 이름 = 확인 필요 줄 이름(마지막 토막)
-- 숙소 연결(property_id) 없는 대화 — 건물은 서버가 넘긴 것만 믿는다.
update public.guest_conversations set property_name = '아라키초A', room_label = '아라키초A 999', room_id = null, property_id = null where id = pg_temp.v('convRev');
select pg_temp.check('conv: 방 이름 「아라키초A 999」 대화 → 확인 필요 999 O', pg_temp.try(pg_temp.v('orgA'), array['999'], 'staff_conversation', pg_temp.v('adminA'), pg_temp.v('convRev'), pg_temp.v('bArak')), 'ok:1:1');
-- 방 연결(room_id)이 있으면 그 방만 — 이름보다 우선
update public.guest_conversations set room_id = pg_temp.room('bArak', '102') where id = pg_temp.v('conv101');
select pg_temp.check('conv: room_id=102 인 대화 → 102 O', pg_temp.try(pg_temp.v('orgA'), array['102'], 'staff_conversation', pg_temp.v('adminA'), pg_temp.v('conv101'), pg_temp.v('bArak')), 'ok:1:1');
select pg_temp.check('conv: room_id=102 인 대화 → 다른 건물(오쿠보A)로 넘기면 X',
  pg_temp.try(pg_temp.v('orgA'), array['102'], 'staff_conversation', pg_temp.v('adminA'), pg_temp.v('conv101'), pg_temp.v('bOkubo')), 'err:42501');
select pg_temp.check('conv: room_id=102 인 대화 → 이름만 맞는 101 X', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_conversation', pg_temp.v('adminA'), pg_temp.v('conv101'), pg_temp.v('bArak')), 'err:42501');

-- 서버가 찾은 건물(p_building_id) — 별칭 이름으로 들어온 대화도 건물 id 로 맞춘다. 위조 막기.
update public.guest_conversations set property_name = 'ARAKICHO-A (Beds24 별칭)' where id = pg_temp.v('conv102');
select pg_temp.check('conv: 별칭 건물 이름 대화 + 서버가 찾은 아라키초A → 102 O',
  pg_temp.try(pg_temp.v('orgA'), array['102'], 'staff_conversation', pg_temp.v('adminA'), pg_temp.v('conv102'), pg_temp.v('bArak')), 'ok:1:1');
select pg_temp.check('conv: 숙소 연결(아라키초A)과 다른 건물(오쿠보A)로 넘기면 X',
  pg_temp.try(pg_temp.v('orgA'), array['201'], 'staff_conversation', pg_temp.v('adminA'), pg_temp.v('conv102'), pg_temp.v('bOkubo')), 'err:42501');
select pg_temp.check('conv: 건물 id 없이 부르면 X',
  pg_temp.try(pg_temp.v('orgA'), array['102'], 'staff_conversation', pg_temp.v('adminA'), pg_temp.v('conv102'), null), 'err:42501');
select pg_temp.check('conv: 다른 회사 건물 id 로 부르면 X',
  pg_temp.try(pg_temp.v('orgA'), array['102'], 'staff_conversation', pg_temp.v('adminA'), pg_temp.v('conv102'),
    (select id from public.buildings where organization_id = pg_temp.v('orgC') limit 1)), 'err:42501');
select pg_temp.check('conv: 연결 없는 대화 + 넘긴 건물과 다른 건물 줄(오쿠보A 201) X',
  pg_temp.try(pg_temp.v('orgA'), array['201'], 'staff_conversation', pg_temp.v('adminA'), pg_temp.v('convRev'), pg_temp.v('bArak')), 'err:42501');

-- staff_view(지식베이스 「보기」) — 2026-12-16: view + (manage 또는 property_info.edit). 매니저도 O.
select pg_temp.check('staff_view: 어드민 O', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_view', pg_temp.v('adminA')), 'ok:1:1');
select pg_temp.check('staff_view: 매니저(view + property_info.edit) O', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_view', pg_temp.v('managerA')),
  case when public.has_capability(pg_temp.v('orgA'), pg_temp.v('managerA'), 'guest_messages.view')
        and public.has_capability(pg_temp.v('orgA'), pg_temp.v('managerA'), 'property_info.edit') then 'ok:1:1' else 'err:42501' end);
select pg_temp.check('staff_view: 매니저는 property_info.edit 를 가진 역할(시험 전제)',
  public.has_capability(pg_temp.v('orgA'), pg_temp.v('managerA'), 'property_info.edit')::text, 'true');
select pg_temp.check('staff_view: 공용 줄도 O(지식베이스는 전부)', pg_temp.try(pg_temp.v('orgA'), array['shared'], 'staff_view', pg_temp.v('managerA')), 'ok:1:1');
select pg_temp.check('staff_view: 지원 보기 운영자 X', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_view', pg_temp.v('operator')), 'err:42501');
select pg_temp.check('staff_view: 다른 회사 사람 X', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_view', pg_temp.v('ownerC')), 'err:42501');

-- write_access_code — 같은 권한.
create function pg_temp.write(p_actor uuid) returns text language plpgsql as $$
begin
  perform public.write_access_code(pg_temp.v('orgA'), pg_temp.v('bArak'), pg_temp.room('bArak', '102'), 'entry', 'sim-write', p_actor);
  return 'ok';
exception when others then
  return 'err:' || sqlstate;
end $$;
select pg_temp.check('write: 매니저 O', pg_temp.write(pg_temp.v('managerA')), 'ok');
select pg_temp.check('write: 어드민 O', pg_temp.write(pg_temp.v('adminA')), 'ok');
select pg_temp.check('write: 직원 X', pg_temp.write(pg_temp.v('staffA')), 'err:42501');
select pg_temp.check('write: 알바 X', pg_temp.write(pg_temp.v('ptA')), 'err:42501');
select pg_temp.check('write: 지원 보기 운영자 X', pg_temp.write(pg_temp.v('operator')), 'err:42501');
select pg_temp.check('write: 다른 회사 사람 X', pg_temp.write(pg_temp.v('ownerC')), 'err:42501');
select pg_temp.check('write: 고친 사람이 updated_by 에 남음', (select updated_by from public.access_codes where id = pg_temp.cid('102'))::text, pg_temp.v('adminA')::text);

-- 그대로인 이유
select pg_temp.check('ai_fill: 그대로(actor 없음 O)', pg_temp.try(pg_temp.v('orgA'), array['101'], 'ai_fill', null), 'ok:1:1');
select pg_temp.check('staff_view: 직원 X', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_view', pg_temp.v('staffA')), 'err:42501');
select pg_temp.check('staff_view: 알바 X', pg_temp.try(pg_temp.v('orgA'), array['101'], 'staff_view', pg_temp.v('ptA')), 'err:42501');
select pg_temp.check('모르는 이유 X', pg_temp.try(pg_temp.v('orgA'), array['101'], 'guest_web', pg_temp.v('adminA')), 'err:22023');
select pg_temp.check('기록 이유 칸에 새 이유 셋이 남았다',
  (select string_agg(distinct reason, ',' order by reason) from public.access_code_reveals where reason like 'staff\_%' and reason <> 'staff_view'),
  'staff_calendar,staff_conversation,staff_duty');

select name || ' | ' || case when ok then 'PASS' else 'FAIL' end || ' | ' || seen from results order by n;
select 'TOTAL | ' || count(*) filter (where ok) || ' PASS / ' || count(*) filter (where not ok) || ' FAIL' from results;

rollback;
