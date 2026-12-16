-- 묶음 E0 「지식베이스 화면 서버」 시험 — **로컬 DB 전용**(쓰고 마지막에 rollback). 운영에서 돌리지 않는다.
-- 돌리기: docker exec -i supabase_db_local-sb psql -U postgres -At < scripts/dev/ai-msg-e0-role-sim.sql
-- 줄마다 「이름 | PASS/FAIL | 본 값」. 마지막 줄 = 합계(FAIL 0 이어야 함). docs/product/51a §10-8.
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
  ((select v from sim where k = 'operator'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sim-operator-e0@example.invalid'),
  ((select v from sim where k = 'owner'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sim-owner-e0@example.invalid');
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

-- ── 재료(service_role 권한 없이 postgres 로 넣음) ───────────────────────────────
create temp table kb (k text primary key, v uuid default gen_random_uuid());
insert into kb (k) values ('a_item'), ('a_lang'), ('b_item'), ('a_cand'), ('b_cand'), ('eval');
grant select on kb to authenticated, service_role;
create function pg_temp.kb(p text) returns uuid language sql as $$ select v from kb where k = p $$;

insert into public.knowledge_items (id, organization_id, scope, topic_key, status, audience, source) values
  (pg_temp.kb('a_item'), pg_temp.v('orgA'), 'org', 'sim_e0', 'approved', 'booked', 'manual'),
  (pg_temp.kb('a_lang'), pg_temp.v('orgA'), 'org', 'sim_e0_lang', 'approved', 'booked', 'manual'),
  (pg_temp.kb('b_item'), pg_temp.v('orgB'), 'org', 'sim_e0', 'approved', 'booked', 'manual');
insert into public.knowledge_item_texts (organization_id, item_id, lang, body, machine_translated) values
  (pg_temp.v('orgA'), pg_temp.kb('a_item'), 'ko', 'a ko', false),
  (pg_temp.v('orgA'), pg_temp.kb('a_lang'), 'en', 'lang en', false),
  (pg_temp.v('orgA'), pg_temp.kb('a_lang'), (select default_locale::text from public.organizations where id = pg_temp.v('orgA')), 'lang base', false),
  (pg_temp.v('orgB'), pg_temp.kb('b_item'), 'en', 'b en', false);
insert into public.knowledge_candidates (id, organization_id, source, source_ref, room_id, draft_body) values
  (pg_temp.kb('a_cand'), pg_temp.v('orgA'), 'handoff', 'sim:e0:a', pg_temp.v('roomA'), '{"answer":"x"}'),
  (pg_temp.kb('b_cand'), pg_temp.v('orgB'), 'handoff', 'sim:e0:b', null, '{"answer":"y"}');
insert into public.ai_eval_sets (id, organization_id, name) values (pg_temp.kb('eval'), pg_temp.v('orgA'), 'sim');
insert into public.ai_runs (organization_id, kind, kb_item_ids, eval_set_id, created_at) values
  (pg_temp.v('orgA'), 'draft', array[pg_temp.kb('a_item')], null, now()),
  (pg_temp.v('orgA'), 'draft', array[pg_temp.kb('a_item'), pg_temp.kb('a_lang')], null, now() - interval '3 days'),
  (pg_temp.v('orgA'), 'draft', array[pg_temp.kb('a_item')], pg_temp.kb('eval'), now()),
  (pg_temp.v('orgA'), 'draft', array[pg_temp.kb('a_item')], null, now() - interval '40 days'),
  (pg_temp.v('orgB'), 'draft', array[pg_temp.kb('a_item')], null, now());

insert into results (name, ok, seen)
select 'setup: 회사 기본 언어가 en 이 아님(번역 갈래 시험 조건)', default_locale::text <> 'en', default_locale::text
from public.organizations where id = pg_temp.v('orgA');

-- ── 읽기: 역할별 KB 표 4개 ───────────────────────────────────────────────────────
do $$
declare
  who text;
  expect_rows boolean;
  n_items int; n_texts int; n_cands int; n_topics_ok boolean; n_b int;
begin
  foreach who in array array['adminA', 'managerA', 'staffA', 'ptA', 'owner', 'operator'] loop
    expect_rows := who in ('adminA', 'managerA', 'operator');
    perform public.sim_as(pg_temp.v(who), pg_temp.v('orgA'));
    set local role authenticated;
    select count(*) into n_items from public.knowledge_items where id = pg_temp.kb('a_item');
    select count(*) into n_texts from public.knowledge_item_texts where item_id = pg_temp.kb('a_item');
    select count(*) into n_cands from public.knowledge_candidates where id = pg_temp.kb('a_cand');
    select count(*) into n_b from public.knowledge_items where organization_id = pg_temp.v('orgB');
    perform count(*) from public.knowledge_topics_custom;
    reset role;
    insert into results (name, ok, seen) values (
      '읽기: ' || who || case when expect_rows then ' 는 A 항목 · 글 · 후보 읽음' else ' 는 0줄' end,
      case when expect_rows then n_items = 1 and n_texts = 1 and n_cands = 1 else n_items = 0 and n_texts = 0 and n_cands = 0 end,
      n_items || '/' || n_texts || '/' || n_cands);
    insert into results (name, ok, seen) values ('격리: ' || who || ' 는 B 항목 0줄', n_b = 0, n_b::text);
  end loop;
end
$$;

-- 지원 접근 운영자: 승인 없는 회사(B)를 골라도 0줄 · 쓰기는 정책이 없어 막힘.
do $$
declare
  n int;
  blocked boolean;
begin
  perform public.sim_as(pg_temp.v('operator'), pg_temp.v('orgB'));
  set local role authenticated;
  select count(*) into n from public.knowledge_items where organization_id = pg_temp.v('orgB');
  reset role;
  insert into results (name, ok, seen) values ('지원: 승인 없는 B 를 골라도 0줄', n = 0, n::text);

  perform public.sim_as(pg_temp.v('operator'), pg_temp.v('orgA'));
  set local role authenticated;
  begin
    update public.knowledge_items set version = version + 1 where id = pg_temp.kb('a_item');
    get diagnostics n = row_count;
    blocked := n = 0;
  exception when insufficient_privilege then blocked := true;
  end;
  begin
    insert into public.knowledge_candidates (organization_id, source, source_ref, draft_body)
    values (pg_temp.v('orgA'), 'manual_import', 'sim:e0:op', '{}');
    blocked := false;
  exception when insufficient_privilege or check_violation then null;
    when others then if sqlstate = '42501' then null; else raise; end if;
  end;
  reset role;
  insert into results (name, ok, seen) values ('지원: 운영자는 KB 쓰기 못 함(읽기만)', blocked, case when blocked then 'blocked' else 'written' end);
end
$$;

-- 매니저도 직접 쓰기 정책은 없음(쓰기는 서버 액션 · service_role).
do $$
declare
  blocked boolean := false;
begin
  perform public.sim_as(pg_temp.v('managerA'), pg_temp.v('orgA'));
  set local role authenticated;
  begin
    delete from public.knowledge_items where id = pg_temp.kb('a_item');
    blocked := not found;
  exception when insufficient_privilege then blocked := true;
  end;
  reset role;
  insert into results (name, ok, seen) values ('쓰기: 매니저도 표를 직접 못 지움(서버 액션만)', blocked, '');
end
$$;

-- ── 쓰인 횟수 함수 ───────────────────────────────────────────────────────────────
set local role service_role;
create temp table uses as
select 'all' as q, u.* from public.ai_kb_usage_counts(pg_temp.v('orgA'), now() - interval '30 days') u
union all
select 'one', u.* from public.ai_kb_usage_counts(pg_temp.v('orgA'), now() - interval '30 days', array[pg_temp.kb('a_lang')]) u
union all
select 'empty', u.* from public.ai_kb_usage_counts(pg_temp.v('orgEmpty'), now() - interval '30 days') u;
reset role;
grant select on uses to postgres;

insert into results (name, ok, seen)
select '쓰인 횟수: 30일 안 · 시험 실행 제외 · 남의 회사 run 제외 → a_item 2번', coalesce(max(uses) filter (where item_id = pg_temp.kb('a_item')), 0) = 2,
       coalesce(max(uses) filter (where item_id = pg_temp.kb('a_item')), 0)::text
from uses where q = 'all';
insert into results (name, ok, seen)
select '쓰인 횟수: 항목을 주면 그 항목만', count(*) = 1 and bool_and(item_id = pg_temp.kb('a_lang') and uses = 1), count(*) || ' rows'
from uses where q = 'one';
insert into results (name, ok, seen)
select '쓰인 횟수: 빈 회사 0줄 · 오류 없음', count(*) = 0, count(*)::text from uses where q = 'empty';

do $$
declare
  who text;
  allowed boolean;
begin
  foreach who in array array['adminA', 'managerA', 'operator'] loop
    perform public.sim_as(pg_temp.v(who), pg_temp.v('orgA'));
    set local role authenticated;
    begin
      perform * from public.ai_kb_usage_counts(pg_temp.v('orgA'), now() - interval '30 days');
      allowed := true;
    exception when insufficient_privilege then allowed := false;
    end;
    reset role;
    insert into results (name, ok, seen) values ('권한: ' || who || ' 는 쓰인 횟수 함수 못 부름', not allowed, case when allowed then 'allowed' else 'denied' end);
  end loop;
end
$$;
insert into results (name, ok, seen)
select '권한: anon 도 못 부름(쓰인 횟수)', not has_function_privilege('anon', 'public.ai_kb_usage_counts(uuid, timestamptz, uuid[])', 'execute'), '';

-- ── 검색: 빠진 언어는 회사 기본 언어 글 ─────────────────────────────────────────
set local role service_role;
create temp table hits as
select 'ja' as q, s.* from public.ai_kb_search(pg_temp.v('orgA'), null, null, 'booked', 'ja', array['sim_e0_lang'], now(), 5) s
union all
select 'en', s.* from public.ai_kb_search(pg_temp.v('orgA'), null, null, 'booked', 'en', array['sim_e0_lang'], now(), 5) s;
reset role;
grant select on hits to postgres;
insert into results (name, ok, seen)
select '검색: 고른 언어(ja) 글이 없으면 기본 언어 글(en 아님)', max(body) = 'lang base', coalesce(max(lang), '-') from hits where q = 'ja';
insert into results (name, ok, seen)
select '검색: 고른 언어 글이 있으면 그 글', max(body) = 'lang en', coalesce(max(lang), '-') from hits where q = 'en';

-- ── 후보 방 칸 ───────────────────────────────────────────────────────────────────
do $$
declare
  ok boolean;
begin
  begin
    update public.knowledge_candidates set room_id = pg_temp.v('roomA') where id = pg_temp.kb('b_cand');
    ok := false;
  exception when foreign_key_violation then ok := true;
  end;
  insert into results (name, ok, seen) values ('후보 방: B 후보에 A 방을 못 넣음((room_id, organization_id) 외래 키)', ok, '');
end
$$;
insert into results (name, ok, seen)
select '정책: KB 표 4개 읽기 정책 모두 지원 갈래(platform_access_organization_ids) 포함', count(*) = 4 and bool_and(qual like '%platform_access_organization_ids%'),
       count(*)::text
from pg_policies where schemaname = 'public'
  and tablename in ('knowledge_items', 'knowledge_item_texts', 'knowledge_topics_custom', 'knowledge_candidates')
  and policyname like '%: viewers can read' and permissive = 'PERMISSIVE';

-- ── 방별 손님용 비밀번호(access_codes · Vault · 보기 기록) — 202701010102 ───────────
-- 값은 시험용 가짜 값(SIMVAL-…)만 쓴다.
create temp table ac (k text primary key, v uuid);
grant select, insert, update on ac to authenticated, service_role;
create function pg_temp.ac(p text) returns uuid language sql as $$ select v from ac where k = p $$;
-- 서버(service_role) 호출은 JWT 가 없다(auth.uid() null) — 앞 시험이 남긴 JWT 를 지운다.
create function pg_temp.as_server() returns void language sql as $$ select public.sim_as(null::uuid) $$;
select pg_temp.as_server();

set local role service_role;
insert into ac values ('room_entry', public.write_access_code(pg_temp.v('orgA'), pg_temp.v('buildingA'), pg_temp.v('roomA'), 'entry', 'SIMVAL-7731', pg_temp.v('adminA')));
insert into ac values ('bld_wifi', public.write_access_code(pg_temp.v('orgA'), pg_temp.v('buildingA'), null, 'wifi_password', 'SIMWIFI-0042', pg_temp.v('adminA')));
reset role;

insert into results (name, ok, seen)
select '번호: 어드민이 방 번호 저장 → 끝 2자리만 표에, 값은 Vault', c.last2 = '31' and c.vault_secret_id is not null
       and exists (select 1 from vault.secrets s where s.id = c.vault_secret_id and s.name = 'access_code:' || c.id::text),
       coalesce(c.last2, '-')
from public.access_codes c where c.id = pg_temp.ac('room_entry');
insert into results (name, ok, seen)
select '번호: 표 어느 칸에도 값이 없음', not exists (
  select 1 from public.access_codes c where c.organization_id = pg_temp.v('orgA') and row_to_json(c)::text like '%SIMVAL-7731%'), '';

set local role service_role;
insert into ac values ('room_entry_again', public.write_access_code(pg_temp.v('orgA'), pg_temp.v('buildingA'), pg_temp.v('roomA'), 'entry', 'SIMVAL-8842', pg_temp.v('adminA')));
reset role;
insert into results (name, ok, seen)
select '번호: 같은 방 · 종류 다시 저장 = 같은 줄 바꾸기(새 줄 아님)', pg_temp.ac('room_entry_again') = pg_temp.ac('room_entry')
       and (select count(*) from public.access_codes where room_id = pg_temp.v('roomA') and kind = 'entry') = 1, '';

do $$
declare
  outcome text;
begin
  set local role service_role;
  begin
    perform public.write_access_code(pg_temp.v('orgA'), pg_temp.v('buildingA'), pg_temp.v('roomA'), 'entry', 'SIMVAL-0000', pg_temp.v('staffA'));
    outcome := 'allowed';
  exception when insufficient_privilege then outcome := 'forbidden';
  end;
  begin
    perform public.write_access_code(pg_temp.v('orgA'), pg_temp.v('otherBuildingA'), pg_temp.v('roomA'), 'entry', 'SIMVAL-0000', pg_temp.v('adminA'));
    outcome := outcome || '/allowed';
  exception when invalid_parameter_value then outcome := outcome || '/invalid';
  end;
  begin
    perform public.write_access_code(pg_temp.v('orgB'), pg_temp.v('buildingA'), null, 'entry', 'SIMVAL-0000', pg_temp.v('adminA'));
    outcome := outcome || '/allowed';
  exception when insufficient_privilege or invalid_parameter_value then outcome := outcome || '/denied';
  end;
  reset role;
  insert into results (name, ok, seen) values
    ('번호 쓰기: 직원(edit 없음) 거절 · 다른 건물 방 거절 · B 회사로 A 건물 거절(2026-12-16 E0g 부터 매니저는 edit 로 허용 — e0g sim)', outcome = 'forbidden/invalid/denied', outcome);
end
$$;

do $$
declare
  who text;
  seen text;
  t text;
begin
  foreach who in array array['adminA', 'managerA', 'staffA', 'operator'] loop
    perform public.sim_as(pg_temp.v(who), pg_temp.v('orgA'));
    set local role authenticated;
    seen := '';
    foreach t in array array['access_codes', 'access_code_reveals'] loop
      begin
        execute format('select count(*) from public.%I', t);
        seen := seen || t || ':read ';
      exception when insufficient_privilege then null;
      end;
    end loop;
    begin
      perform * from public.reveal_access_codes(pg_temp.v('orgA'), array[pg_temp.ac('room_entry')], 'staff_view', pg_temp.v(who));
      seen := seen || 'reveal ';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.mask_access_codes(pg_temp.v('orgA'), array['x']);
      seen := seen || 'mask ';
    exception when insufficient_privilege then null;
    end;
    reset role;
    insert into results (name, ok, seen) values ('번호 권한: ' || who || ' JWT 로 표 · 함수 직접 못 씀', seen = '', coalesce(nullif(seen, ''), 'denied'));
  end loop;
end
$$;
insert into results (name, ok, seen)
select '번호 권한: anon · authenticated 실행 권한 없음(쓰기 · 보기 · 가리기)',
  not has_function_privilege('anon', 'public.reveal_access_codes(uuid, uuid[], text, uuid, uuid, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.reveal_access_codes(uuid, uuid[], text, uuid, uuid, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.write_access_code(uuid, uuid, uuid, text, text, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.mask_access_codes(uuid, text[])', 'execute'), '';

select pg_temp.as_server();
-- 보기: 어드민 「보기」 = 값 + 기록 한 줄 / 매니저(edit) = 허용 · 직원 = 거절 · 기록 없음 / 다른 회사 id = 0줄 · 기록 없음 / 서버 채우기 = 기록(ai_fill).
set local role service_role;
create temp table rv as
select 'admin' as q, r.* from public.reveal_access_codes(pg_temp.v('orgA'), array[pg_temp.ac('room_entry')], 'staff_view', pg_temp.v('adminA')) r
union all
select 'fill', r.* from public.reveal_access_codes(pg_temp.v('orgA'), array[pg_temp.ac('room_entry'), pg_temp.ac('bld_wifi')], 'ai_fill', null, pg_temp.v('convA')) r
union all
select 'cross', r.* from public.reveal_access_codes(pg_temp.v('orgB'), array[pg_temp.ac('room_entry')], 'ai_fill', null) r;
reset role;
grant select on rv to postgres;
insert into results (name, ok, seen)
select '보기: 어드민은 바뀐 값을 받음', max(secret) = 'SIMVAL-8842', count(*)::text from rv where q = 'admin';
insert into results (name, ok, seen)
select '보기: 서버 채우기(ai_fill)는 방 번호 + 건물 와이파이', count(*) = 2, count(*)::text from rv where q = 'fill';
insert into results (name, ok, seen)
select '보기: B 회사 이름으로 A 번호 id → 0줄', count(*) = 0, count(*)::text from rv where q = 'cross';
insert into results (name, ok, seen)
select '기록: 어드민 보기 1줄(사람 · 방 · 종류 · 이유)', count(*) = 1, count(*)::text
from public.access_code_reveals
where code_id = pg_temp.ac('room_entry') and reason = 'staff_view' and viewer_user_id = pg_temp.v('adminA')
  and room_id = pg_temp.v('roomA') and kind = 'entry';
insert into results (name, ok, seen)
select '기록: 서버 채우기 2줄(대화 id 포함) · B 회사 0줄', 
  (select count(*) from public.access_code_reveals where reason = 'ai_fill' and conversation_id = pg_temp.v('convA')) = 2
  and (select count(*) from public.access_code_reveals where organization_id = pg_temp.v('orgB')) = 0, '';
do $$
declare
  outcome text;
  before integer := (select count(*) from public.access_code_reveals);
begin
  set local role service_role;
  begin
    perform * from public.reveal_access_codes(pg_temp.v('orgA'), array[pg_temp.ac('room_entry')], 'staff_view', pg_temp.v('managerA'));
    outcome := 'allowed';
  exception when insufficient_privilege then outcome := 'forbidden';
  end;
  begin
    perform * from public.reveal_access_codes(pg_temp.v('orgA'), array[pg_temp.ac('room_entry')], 'staff_view', pg_temp.v('staffA'));
    outcome := outcome || '/allowed';
  exception when insufficient_privilege then outcome := outcome || '/forbidden';
  end;
  reset role;
  -- 2026-12-16 E0g: 매니저(property_info.edit)는 「보기」 허용(기록 한 줄), edit 없는 직원은 거절 · 기록 없음.
  insert into results (name, ok, seen) values
    ('보기: 매니저(edit) 허용 · 직원(edit 없음) 거절 · 기록은 매니저 한 줄만', outcome = 'allowed/forbidden' and (select count(*) from public.access_code_reveals) = before + 1, outcome);
end
$$;

-- 가리기: 저장된 값 → 자리 표시, 다른 낱말에 붙은 값은 그대로, 값은 돌려주지 않음.
set local role service_role;
create temp table mk as select public.mask_access_codes(pg_temp.v('orgA'), array['문 번호 simval-8842 입니다', 'xSIMVAL-8842', '와이파이 SIMWIFI-0042']) as m,
                                 public.mask_access_codes(pg_temp.v('orgB'), array['문 번호 SIMVAL-8842']) as mb;
reset role;
grant select on mk to postgres;
insert into results (name, ok, seen)
select '가리기: 방 번호 → {entry_code_room} · 와이파이 → {wifi} · 붙은 낱말은 그대로', m[1] = '문 번호 {entry_code_room} 입니다'
       and m[2] = 'xSIMVAL-8842' and m[3] = '와이파이 {wifi}', m[1] from mk;
insert into results (name, ok, seen)
select '가리기: B 회사는 A 값을 모름(그대로)', mb[1] = '문 번호 SIMVAL-8842', '' from mk;

-- 지우기: Vault 줄도 지워지고 보기 기록은 남음(code_id 만 비움).
create temp table vault_ref as select vault_secret_id as id from public.access_codes where id = pg_temp.ac('room_entry');
select pg_temp.as_server();
set role service_role;
delete from public.access_codes where id = pg_temp.ac('room_entry');
reset role;
insert into results (name, ok, seen)
select '지우기: Vault 값도 사라짐 · 보기 기록은 남음',
  not exists (select 1 from vault.secrets s where s.id = (select id from vault_ref))
  and (select count(*) from public.access_code_reveals where room_id = pg_temp.v('roomA') and code_id is null) >= 2, '';

-- 지원 접근 화면 기록: /admin/ai-replies(지식베이스)가 기록된다.
do $$
declare
  logged boolean;
begin
  perform public.sim_as(pg_temp.v('operator'), pg_temp.v('orgA'));
  set local role authenticated;
  logged := public.log_platform_access_view(
    pg_temp.v('orgA'),
    (select id from public.platform_access_grants where operator_user_id = pg_temp.v('operator') limit 1),
    '/admin/ai-replies', 'ai-replies', 'admin');
  reset role;
  insert into results (name, ok, seen) values ('지원 기록: /admin/ai-replies 화면 종류 ai-replies 기록됨', logged, logged::text);
end
$$;

-- 감사 기록은 service_role 도 고치기 · 지우기 못 함(넣기 · 읽기만). 코드 표는 읽기 · 넣기 · 고치기 · 지우기만(truncate 없음).
do $$
declare
  upd_blocked boolean := false;
  del_blocked boolean := false;
  trunc_blocked boolean := false;
begin
  perform pg_temp.as_server();
  set local role service_role;
  begin update public.access_code_reveals set reason = 'staff_view' where false; exception when insufficient_privilege then upd_blocked := true; end;
  begin delete from public.access_code_reveals where false; exception when insufficient_privilege then del_blocked := true; end;
  begin truncate public.access_codes; exception when insufficient_privilege then trunc_blocked := true; end;
  reset role;
  insert into results (name, ok, seen) values
    ('권한: service_role 보기 기록 고치기 막힘', upd_blocked, upd_blocked::text),
    ('권한: service_role 보기 기록 지우기 막힘', del_blocked, del_blocked::text),
    ('권한: service_role 코드 표 truncate 막힘', trunc_blocked, trunc_blocked::text);
end
$$;

select name, case when ok then 'PASS' else 'FAIL' end, seen from results order by n;
select 'TOTAL', count(*) filter (where ok) || ' pass', count(*) filter (where not ok) || ' fail' from results;

rollback;
