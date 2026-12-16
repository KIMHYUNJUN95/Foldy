-- 묶음 E0f 「후보 승인 되돌리기」 DB 시험 — **로컬 DB 전용**(마이그레이션까지 한 트랜잭션 안, 마지막에 rollback). 운영에서 돌리지 않는다.
-- 돌리기(마이그레이션이 아직 로컬에 없어도 됨 — begin 뒤에 마이그레이션을 같이 흘려 넣는다):
--   (echo 'begin;'; cat supabase/migrations/202701080101_ai_msg_e0f_kb_undo.sql scripts/dev/ai-msg-e0f-role-sim.sql) \
--     | docker exec -i supabase_db_local-sb psql -U postgres -At
-- 줄마다 「이름 | PASS/FAIL | 본 값」. 마지막 줄 = 합계(FAIL 0 이어야 함). docs/product/51a §10-10a.

create temp table sim (k text primary key, v uuid);
insert into sim values
  ('orgA', '11111111-1111-4111-8111-111111111111'),
  ('orgB', '22222222-2222-4222-8222-222222222222'),
  ('adminA', 'ad7a7c13-3c6f-4e2c-833c-2e4e3af5b4c9'),
  ('managerA', (select user_id from public.memberships where organization_id = '11111111-1111-4111-8111-111111111111' and role = 'cs_staff' limit 1)),
  ('old', gen_random_uuid()), ('new', gen_random_uuid()), ('b_item', gen_random_uuid()), ('cand', gen_random_uuid());
grant select on sim to authenticated, service_role;
create function pg_temp.v(p text) returns uuid language sql as $$ select v from sim where k = p $$;
create function public.sim_as(p_user uuid, p_org uuid default null) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_user::text, true),
         set_config('request.headers', case when p_org is null then '{}' else json_build_object('x-foldy-org', p_org)::text end, true);
$$;
create temp table results (n serial, name text, ok boolean, seen text);
grant select, insert on results to authenticated, service_role;
grant usage on sequence results_n_seq to authenticated, service_role;

insert into results (name, ok, seen)
select 'setup: 새 칸 2개(replaced_item_id uuid · replaced_valid_until date)',
       count(*) = 2, string_agg(column_name || ':' || data_type, ',' order by column_name)
from information_schema.columns
where table_schema = 'public' and table_name = 'knowledge_items' and column_name in ('replaced_item_id', 'replaced_valid_until');

insert into public.knowledge_items (id, organization_id, scope, topic_key, status, audience, source, valid_until) values
  (pg_temp.v('old'), pg_temp.v('orgA'), 'org', 'sim_e0f', 'approved', 'booked', 'manual', '2026-12-31'),
  (pg_temp.v('b_item'), pg_temp.v('orgB'), 'org', 'sim_e0f', 'approved', 'booked', 'manual', null);
insert into public.knowledge_items (id, organization_id, scope, topic_key, status, audience, source, valid_from, replaced_item_id, replaced_valid_until)
values (pg_temp.v('new'), pg_temp.v('orgA'), 'org', 'sim_e0f', 'approved', 'booked', 'manual', '2027-01-10', pg_temp.v('old'), null);
insert into public.knowledge_candidates (id, organization_id, source, source_ref, draft_body, status, item_id)
values (pg_temp.v('cand'), pg_temp.v('orgA'), 'handoff', 'sim:e0f', '{"answer":"x"}', 'approved', pg_temp.v('new'));

do $$
declare ok boolean; seen text;
begin
  -- 남의 회사 항목을 가리킬 수 없다(조직 포함 외래 키).
  begin
    update public.knowledge_items set replaced_item_id = pg_temp.v('b_item') where id = pg_temp.v('new');
    ok := false; seen := 'accepted';
  exception when foreign_key_violation then ok := true; seen := 'fk violation';
  end;
  insert into results (name, ok, seen) values ('외래 키: 다른 회사 항목 가리키기 막힘', ok, seen);

  -- 지원 읽기 · 같은 회사 보기 권한: 새 칸도 읽힌다, 다른 회사 줄은 안 보인다.
  perform public.sim_as(pg_temp.v('adminA'), pg_temp.v('orgA'));
  set local role authenticated;
  select count(*) filter (where replaced_item_id = pg_temp.v('old')) = 1 and count(*) filter (where organization_id = pg_temp.v('orgB')) = 0,
         count(*)::text
    into ok, seen
    from public.knowledge_items where topic_key = 'sim_e0f';
  insert into results (name, ok, seen) values ('RLS: 어드민 A 는 A 줄의 replaced 칸을 읽고 B 줄은 못 봄', ok, seen);

  -- 쓰기는 service_role 만 — 로그인 사용자는 되돌리기를 직접 못 한다.
  begin
    update public.knowledge_items set replaced_item_id = null where id = pg_temp.v('new');
    get diagnostics seen = row_count;
    ok := seen = '0';
  exception when insufficient_privilege then ok := true; seen := 'permission denied';
  end;
  insert into results (name, ok, seen) values ('권한: authenticated 는 knowledge_items 수정 불가', ok, seen);
  begin
    delete from public.knowledge_items where id = pg_temp.v('new');
    get diagnostics seen = row_count;
    ok := seen = '0';
  exception when insufficient_privilege then ok := true; seen := 'permission denied';
  end;
  insert into results (name, ok, seen) values ('권한: authenticated 는 knowledge_items 지우기 불가', ok, seen);
  reset role;

  -- 되돌리기 흐름(service_role): 새 항목 하드 삭제 → 후보 item_id 는 외래 키가 null, 옛 항목 끝날 되살림.
  set local role service_role;
  delete from public.knowledge_items where organization_id = pg_temp.v('orgA') and id = pg_temp.v('new') and version = 1;
  select item_id is null, coalesce(item_id::text, 'null') into ok, seen from public.knowledge_candidates where id = pg_temp.v('cand');
  insert into results (name, ok, seen) values ('되돌리기: 새 항목 지우면 후보 item_id = null(on delete set null)', ok, seen);
  update public.knowledge_items set valid_until = null, version = version + 1 where organization_id = pg_temp.v('orgA') and id = pg_temp.v('old');
  select valid_until is null and version = 2, coalesce(valid_until::text, 'null') || ' v' || version into ok, seen
    from public.knowledge_items where id = pg_temp.v('old');
  insert into results (name, ok, seen) values ('되돌리기: service_role 이 옛 항목 끝날 되살림', ok, seen);
  reset role;

  -- 옛 항목이 지워지면 가리키던 칸만 null(새 항목은 남음).
  insert into public.knowledge_items (id, organization_id, scope, topic_key, status, audience, source, replaced_item_id, replaced_valid_until)
  values (pg_temp.v('new'), pg_temp.v('orgA'), 'org', 'sim_e0f2', 'approved', 'booked', 'manual', pg_temp.v('old'), '2026-12-31');
  delete from public.knowledge_items where id = pg_temp.v('old');
  select replaced_item_id is null and replaced_valid_until = '2026-12-31' and organization_id = pg_temp.v('orgA'),
         coalesce(replaced_item_id::text, 'null') || ' / ' || coalesce(replaced_valid_until::text, 'null')
    into ok, seen from public.knowledge_items where id = pg_temp.v('new');
  insert into results (name, ok, seen) values ('외래 키: 옛 항목 지우면 replaced_item_id 만 null(organization_id 그대로)', coalesce(ok, false), coalesce(seen, 'row gone'));
end
$$;


-- ── 승인 되돌리기 DB 함수 ai_kb_undo_approve(한 트랜잭션) ─────────────────────────────
-- 장면 하나 = 옛 항목(새 시작일 전날로 끝남) + 승인 직후 새 항목(옛 항목을 바꿈) + 묶인 후보 n개. 칸마다 주제 키가 달라 서로 안 겹친다.
create function pg_temp.scene(p_tag text, p_cands int default 1, p_with_old boolean default true)
returns table (old_id uuid, new_id uuid, cand_ids uuid[]) language plpgsql as $$
declare v_old uuid := null; v_new uuid := gen_random_uuid(); v_cands uuid[] := '{}'; v_c uuid;
begin
  if p_with_old then
    v_old := gen_random_uuid();
    insert into public.knowledge_items (id, organization_id, scope, topic_key, status, audience, source, valid_from, valid_until, version, approved_at)
    values (v_old, pg_temp.v('orgA'), 'org', 'sim_u_' || p_tag, 'approved', 'booked', 'manual', null, '2027-01-09', 2, now() - interval '30 days');
  end if;
  insert into public.knowledge_items (id, organization_id, scope, topic_key, status, audience, source, valid_from, version, approved_by, approved_at, replaced_item_id, replaced_valid_until)
  values (v_new, pg_temp.v('orgA'), 'org', 'sim_u_' || p_tag, 'approved', 'booked', 'manual', '2027-01-10', 1, pg_temp.v('adminA'), now(), v_old, null);
  for i in 1..p_cands loop
    v_c := gen_random_uuid();
    insert into public.knowledge_candidates (id, organization_id, source, source_ref, draft_body, status, item_id, decided_by, decided_at)
    values (v_c, pg_temp.v('orgA'), 'handoff', 'sim:e0f:' || p_tag || ':' || i, '{"answer":"x"}', 'approved', v_new, pg_temp.v('adminA'), now());
    v_cands := v_cands || v_c;
  end loop;
  return query select v_old, v_new, v_cands;
end $$;

create function pg_temp.undo(p_org uuid, p_actor uuid, p_new uuid, p_cands uuid[]) returns text language plpgsql as $$
declare r record;
begin
  execute 'set local role service_role';
  select * into r from public.ai_kb_undo_approve(p_org, p_actor, p_new, p_cands, 600);
  execute 'reset role';
  return r.status || coalesce(':' || r.restored_item_id::text, '');
end $$;

-- 「아무것도 안 바뀜」 = 새 항목 그대로 · 후보 승인 그대로 · 옛 항목 끝날 그대로.
create function pg_temp.untouched(p_old uuid, p_new uuid, p_cands uuid[]) returns boolean language sql as $$
  select exists (select 1 from public.knowledge_items where id = p_new and version = 1)
     and not exists (select 1 from public.knowledge_candidates where id = any(p_cands) and (status <> 'approved' or item_id is distinct from p_new))
     and (p_old is null or exists (select 1 from public.knowledge_items where id = p_old and valid_until = '2027-01-09' and version = 2))
$$;

do $$
declare s record; got text; ok boolean;
begin
  -- 로그인 사용자는 함수를 못 부른다(service_role 만).
  select * into s from pg_temp.scene('auth');
  perform public.sim_as(pg_temp.v('adminA'), pg_temp.v('orgA'));
  set local role authenticated;
  begin
    perform public.ai_kb_undo_approve(pg_temp.v('orgA'), pg_temp.v('adminA'), s.new_id, s.cand_ids, 600);
    ok := false; got := 'executed';
  exception when insufficient_privilege then ok := true; got := 'permission denied';
  end;
  reset role;
  insert into results (name, ok, seen) values ('undo 함수: authenticated 실행 불가', ok and pg_temp.untouched(s.old_id, s.new_id, s.cand_ids), got);

  -- 정상: 한 번에 지우기 · 후보 대기 · 옛 끝날 되살림.
  select * into s from pg_temp.scene('ok', 2);
  got := pg_temp.undo(pg_temp.v('orgA'), pg_temp.v('adminA'), s.new_id, s.cand_ids);
  ok := got = 'ok:' || s.old_id
    and not exists (select 1 from public.knowledge_items where id = s.new_id)
    and not exists (select 1 from public.knowledge_candidates where id = any(s.cand_ids) and (status <> 'pending' or item_id is not null or decided_by is not null or decided_at is not null))
    and exists (select 1 from public.knowledge_items where id = s.old_id and valid_until is null and version = 3);
  insert into results (name, ok, seen) values ('undo 함수: 정상 — 새 항목 삭제 · 후보 대기 · 옛 항목 끝날 되살림(버전 +1)', ok, got);
  got := pg_temp.undo(pg_temp.v('orgA'), pg_temp.v('adminA'), s.new_id, s.cand_ids);
  insert into results (name, ok, seen) values ('undo 함수: 두 번째 = already_decided', got = 'already_decided', got);

  -- 옛 항목이 없던 승인(바꾸기 아님) — restored 없음.
  select * into s from pg_temp.scene('plain', 1, false);
  got := pg_temp.undo(pg_temp.v('orgA'), pg_temp.v('adminA'), s.new_id, s.cand_ids);
  insert into results (name, ok, seen) values ('undo 함수: 바꾸기 아닌 승인 = ok(되살린 항목 없음)', got = 'ok', got);

  -- 「자료와 다름」: 새 항목을 가리키던 대기 후보는 옛 항목으로 다시 잇는다(결정된 후보 · 다른 회사는 그대로 = FK 가 비움).
  select * into s from pg_temp.scene('relink');
  insert into public.knowledge_candidates (id, organization_id, source, source_ref, draft_body, status, differs_from_item_id)
  values ('00000000-0000-4000-8000-0000000e0f01', pg_temp.v('orgA'), 'handoff', 'sim:e0f:relink:p', '{"answer":"y"}', 'pending', s.new_id),
         ('00000000-0000-4000-8000-0000000e0f02', pg_temp.v('orgA'), 'handoff', 'sim:e0f:relink:d', '{"answer":"z"}', 'dismissed', s.new_id);
  got := pg_temp.undo(pg_temp.v('orgA'), pg_temp.v('adminA'), s.new_id, s.cand_ids);
  ok := got = 'ok:' || s.old_id
    and exists (select 1 from public.knowledge_candidates where id = '00000000-0000-4000-8000-0000000e0f01' and differs_from_item_id = s.old_id)
    and exists (select 1 from public.knowledge_candidates where id = '00000000-0000-4000-8000-0000000e0f02' and differs_from_item_id is null);
  insert into results (name, ok, seen) values ('undo 함수: 대기 후보 「자료와 다름」 → 옛 항목으로 다시 이음(결정된 후보는 비움)', ok, got);

  select * into s from pg_temp.scene('relinkplain', 1, false);
  insert into public.knowledge_candidates (id, organization_id, source, source_ref, draft_body, status, differs_from_item_id)
  values ('00000000-0000-4000-8000-0000000e0f03', pg_temp.v('orgA'), 'handoff', 'sim:e0f:relinkplain:p', '{"answer":"y"}', 'pending', s.new_id);
  got := pg_temp.undo(pg_temp.v('orgA'), pg_temp.v('adminA'), s.new_id, s.cand_ids);
  ok := got = 'ok'
    and exists (select 1 from public.knowledge_candidates where id = '00000000-0000-4000-8000-0000000e0f03' and status = 'pending' and differs_from_item_id is null);
  insert into results (name, ok, seen) values ('undo 함수: 옛 항목 없으면 「자료와 다름」 비움(FK set null)', ok, got);

  -- 다른 사람 · 다른 회사 · 일부 후보 · 빈 후보.
  select * into s from pg_temp.scene('actor');
  got := pg_temp.undo(pg_temp.v('orgA'), pg_temp.v('managerA'), s.new_id, s.cand_ids);
  insert into results (name, ok, seen) values ('undo 함수: 승인한 사람 아님 = forbidden · 그대로', got = 'forbidden' and pg_temp.untouched(s.old_id, s.new_id, s.cand_ids), got);
  got := pg_temp.undo(pg_temp.v('orgB'), pg_temp.v('adminA'), s.new_id, s.cand_ids);
  insert into results (name, ok, seen) values ('undo 함수: 다른 회사 id 로 부르면 not_found · 그대로', got = 'not_found' and pg_temp.untouched(s.old_id, s.new_id, s.cand_ids), got);
  select * into s from pg_temp.scene('partial', 2);
  got := pg_temp.undo(pg_temp.v('orgA'), pg_temp.v('adminA'), s.new_id, s.cand_ids[1:1]);
  insert into results (name, ok, seen) values ('undo 함수: 후보 일부만 = invalid · 그대로', got = 'invalid' and pg_temp.untouched(s.old_id, s.new_id, s.cand_ids), got);
  got := pg_temp.undo(pg_temp.v('orgA'), pg_temp.v('adminA'), s.new_id, '{}');
  insert into results (name, ok, seen) values ('undo 함수: 빈 후보 = invalid', got = 'invalid', got);

  -- 10분 지남 · 고침 · AI 가 씀(시험 실행은 안 셈).
  select * into s from pg_temp.scene('expired');
  update public.knowledge_items set approved_at = now() - interval '11 minutes' where id = s.new_id;
  got := pg_temp.undo(pg_temp.v('orgA'), pg_temp.v('adminA'), s.new_id, s.cand_ids);
  insert into results (name, ok, seen) values ('undo 함수: 10분 지남 = expired · 그대로', got = 'expired' and pg_temp.untouched(s.old_id, s.new_id, s.cand_ids), got);
  select * into s from pg_temp.scene('edited');
  update public.knowledge_items set version = 2 where id = s.new_id;
  got := pg_temp.undo(pg_temp.v('orgA'), pg_temp.v('adminA'), s.new_id, s.cand_ids);
  insert into results (name, ok, seen) values ('undo 함수: 새 항목 고침(버전 2) = edited', got = 'edited', got);
  select * into s from pg_temp.scene('used');
  insert into public.ai_runs (organization_id, kind, kb_item_ids, eval_set_id, created_at)
  values (pg_temp.v('orgA'), 'draft', array[s.new_id], null, now());
  got := pg_temp.undo(pg_temp.v('orgA'), pg_temp.v('adminA'), s.new_id, s.cand_ids);
  insert into results (name, ok, seen) values ('undo 함수: AI 가 씀 = used · 그대로', got = 'used' and pg_temp.untouched(s.old_id, s.new_id, s.cand_ids), got);
  select * into s from pg_temp.scene('eval');
  insert into public.ai_eval_sets (id, organization_id, name) values (s.new_id, pg_temp.v('orgA'), 'sim-e0f');
  insert into public.ai_runs (organization_id, kind, kb_item_ids, eval_set_id, created_at)
  values (pg_temp.v('orgA'), 'draft', array[s.new_id], s.new_id, now()),
         (pg_temp.v('orgB'), 'draft', array[s.new_id], null, now());
  got := pg_temp.undo(pg_temp.v('orgA'), pg_temp.v('adminA'), s.new_id, s.cand_ids);
  insert into results (name, ok, seen) values ('undo 함수: 시험 실행 · 다른 회사 run 은 「씀」 아님 = ok', got like 'ok%', got);

  -- 옛 항목이 그 사이 바뀜 · 되살릴 기간에 같은 칸 다른 답 → 전체 실패(일부만 되돌리지 않음).
  select * into s from pg_temp.scene('oldchanged');
  update public.knowledge_items set valid_until = '2027-01-05' where id = s.old_id;
  got := pg_temp.undo(pg_temp.v('orgA'), pg_temp.v('adminA'), s.new_id, s.cand_ids);
  ok := got = 'edited' and exists (select 1 from public.knowledge_items where id = s.new_id)
    and not exists (select 1 from public.knowledge_candidates where id = any(s.cand_ids) and status <> 'approved');
  insert into results (name, ok, seen) values ('undo 함수: 옛 항목 바뀜 = edited · 새 항목 · 후보 그대로', ok, got);
  select * into s from pg_temp.scene('overlap');
  insert into public.knowledge_items (organization_id, scope, topic_key, status, audience, source, valid_from, valid_until)
  values (pg_temp.v('orgA'), 'org', 'sim_u_overlap', 'approved', 'booked', 'manual', '2027-06-01', '2027-06-30');
  got := pg_temp.undo(pg_temp.v('orgA'), pg_temp.v('adminA'), s.new_id, s.cand_ids);
  insert into results (name, ok, seen) values ('undo 함수: 되살릴 기간에 같은 칸 다른 승인 답 = overlap · 그대로', got = 'overlap' and pg_temp.untouched(s.old_id, s.new_id, s.cand_ids), got);
  select * into s from pg_temp.scene('oldgone');
  delete from public.knowledge_items where id = s.old_id;
  got := pg_temp.undo(pg_temp.v('orgA'), pg_temp.v('adminA'), s.new_id, s.cand_ids);
  insert into results (name, ok, seen) values ('undo 함수: 옛 항목이 지워졌으면(칸 null) 새 항목만 되돌림 = ok', got = 'ok', got);
end
$$;

select name, case when ok then 'PASS' else 'FAIL' end, seen from results order by n;
select 'TOTAL', count(*) filter (where ok) || ' pass', count(*) filter (where not ok) || ' fail' from results;

rollback;
