-- 「동의 거두기 · 회사 AI 멈추기와 다시 켜기」 시험 — **로컬 DB 전용**(쓰고 마지막에 rollback). 운영에서 돌리지 않는다.
-- 돌리기: docker exec -i supabase_db_local-sb psql -U postgres -At < scripts/dev/ai-consent-revoke-role-sim.sql
-- 줄마다 「이름 | PASS/FAIL | 본 값」. 마지막 줄 = 합계(FAIL 0 이어야 함). docs/product/51a §12-4.
-- 동의 글이 아니라 DB 함수 · 트리거 · RLS 를 실제 역할(authenticated · service_role)로 본다. 두 접속이 겹치는 경우는 문서의 손 시험 참고.
\set ON_ERROR_STOP on
begin;

create temp table sim (k text primary key, v uuid);
insert into sim values
  ('orgC', '99999999-0000-4000-8000-0000000000c0'), ('orgD', '99999999-0000-4000-8000-0000000000d0'), ('orgE', '99999999-0000-4000-8000-0000000000e0'),
  ('adminC', '99999999-0000-4000-8000-0000000000c1'), ('managerC', '99999999-0000-4000-8000-0000000000c2'), ('staffC', '99999999-0000-4000-8000-0000000000c3'),
  ('adminD', '99999999-0000-4000-8000-0000000000d1'), ('adminE', '99999999-0000-4000-8000-0000000000e1'), ('managerE', '99999999-0000-4000-8000-0000000000e2'),
  ('convC', gen_random_uuid()), ('convD', gen_random_uuid()), ('msgC1', gen_random_uuid()), ('msgC2', gen_random_uuid()), ('msgD', gen_random_uuid()),
  ('runC', gen_random_uuid()), ('jobPast', gen_random_uuid()), ('jobBeds', gen_random_uuid()), ('itemC', gen_random_uuid()), ('savedC', gen_random_uuid()),
  ('candApproved', gen_random_uuid());
create temp table results (n serial, name text, ok boolean, seen text);
grant select on sim to authenticated, service_role, anon;
grant select, insert on results to authenticated, service_role, anon;
grant usage on sequence results_n_seq to authenticated, service_role, anon;

create function pg_temp.v(p text) returns uuid language sql as $$ select v from sim where k = p $$;
create function pg_temp.sim_as(p_user uuid, p_org uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_user::text, true),
         set_config('request.headers', json_build_object('x-foldy-org', p_org)::text, true);
$$;
create function pg_temp.try(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate;
end
$$;
create function pg_temp.expect(p_name text, p_seen text, p_want text) returns void language sql as $$
  insert into results (name, ok, seen) values (p_name, p_seen is not distinct from p_want, p_seen);
$$;
-- 함수가 돌려준 값(한 줄)을 글로. 거절이면 코드.
create function pg_temp.revoke(p_org uuid, p_kind text) returns text language plpgsql as $$
declare r record;
begin
  select * into r from public.ai_consent_revoke(p_org, p_kind);
  return r.changed || '/' || r.deleted_pairs || '/' || r.deleted_candidates;
exception when others then
  return sqlstate;
end
$$;

-- 시간대가 06:00 을 넘긴 회사라야 매일 가져오기 대상이 된다.
create function pg_temp.late_zone() returns text language sql as $$
  select z from unnest(array['UTC', 'Asia/Tokyo', 'America/New_York', 'Pacific/Honolulu']) z
   where (now() at time zone z)::time >= time '06:30' limit 1;
$$;
insert into public.organizations (id, name, timezone, currency_code, country_code, default_locale)
select v, 'sim revoke ' || k, pg_temp.late_zone(), 'EUR', 'FR', 'en' from sim where k in ('orgC', 'orgD', 'orgE');
insert into auth.users (id, instance_id, aud, role, email)
select v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sim-cr-' || lower(k) || '@example.invalid' from sim where k ~ '^(admin|manager|staff)[CDE]$';
insert into public.profiles (id, name, phone_number)
select v, k, '+0-000-cr-' || k from sim where k ~ '^(admin|manager|staff)[CDE]$' on conflict (id) do nothing;
insert into public.memberships (organization_id, user_id, role, status, tier) values
  (pg_temp.v('orgC'), pg_temp.v('adminC'), 'owner', 'active', 'admin'),
  (pg_temp.v('orgC'), pg_temp.v('managerC'), 'cs_staff', 'active', 'manager'),
  (pg_temp.v('orgC'), pg_temp.v('staffC'), 'staff', 'active', 'staff'),
  (pg_temp.v('orgD'), pg_temp.v('adminD'), 'owner', 'active', 'admin'),
  (pg_temp.v('orgE'), pg_temp.v('adminE'), 'owner', 'active', 'admin'),
  (pg_temp.v('orgE'), pg_temp.v('managerE'), 'cs_staff', 'active', 'manager');

-- orgC · orgD = 동의 둘 다 하고 켠 회사. orgE = 동의 기록 없이 이미 쓰던 회사.
insert into public.ai_consents (organization_id, kind, text_version, signed_by)
select pg_temp.v('org' || o), k, 'v1', pg_temp.v('admin' || o) from unnest(array['C', 'D']) o, unnest(array['overseas_processing', 'past_conversation_use']) k;
insert into public.ai_org_settings (organization_id, enabled, setup_step, setup_completed_at)
select pg_temp.v(k), true, 6, now() from unnest(array['orgC', 'orgD', 'orgE']) k;
insert into public.properties (organization_id, name, external_provider, external_property_id) values (pg_temp.v('orgC'), 'sim', 'beds24', 'sim-cr-1');
create function pg_temp.due(p text) returns text language sql as $$
  select count(*)::text from public.ai_kb_import_due_organizations(50) d where d.organization_id = pg_temp.v(p) and d.run_date is not null;
$$;
insert into public.knowledge_sources (organization_id, kind, title, url, remask_requested_at) values (pg_temp.v('orgC'), 'link', 'sim', 'https://example.invalid/sim-cr', now());
create function pg_temp.remask_due(p text) returns text language sql as $$
  select count(*)::text from public.ai_reference_remask_due_organizations(1000) d where d.organization_id = pg_temp.v(p);
$$;

-- 지난 대화에서 만든 자료
insert into public.guest_conversations (id, organization_id, provider, provider_booking_id) values
  (pg_temp.v('convC'), pg_temp.v('orgC'), 'beds24', 'sim-cr-c'), (pg_temp.v('convD'), pg_temp.v('orgD'), 'beds24', 'sim-cr-d');
insert into public.guest_messages (id, organization_id, conversation_id, provider, direction, body, sent_at) values
  (pg_temp.v('msgC1'), pg_temp.v('orgC'), pg_temp.v('convC'), 'beds24', 'guest', 'q1', now()),
  (pg_temp.v('msgC2'), pg_temp.v('orgC'), pg_temp.v('convC'), 'beds24', 'guest', 'q2', now()),
  (pg_temp.v('msgD'), pg_temp.v('orgD'), pg_temp.v('convD'), 'beds24', 'guest', 'q3', now());
create function pg_temp.pair_sql(p_org text, p_conv text, p_msg text) returns text language sql as $$
  select format($q$insert into public.guest_reply_pairs (organization_id, question_message_id, conversation_id, asked_at, question_text) values (%L, %L, %L, now(), 'q')
    on conflict (question_message_id) do update set question_text = excluded.question_text$q$, pg_temp.v(p_org), pg_temp.v(p_msg), pg_temp.v(p_conv));
$$;
create function pg_temp.cand_sql(p_org text, p_source text, p_ref text) returns text language sql as $$
  select format($q$insert into public.knowledge_candidates (organization_id, source, source_ref, status) values (%L, %L, %L, 'pending') on conflict (organization_id, source, source_ref) do nothing$q$, pg_temp.v(p_org), p_source, p_ref);
$$;
create function pg_temp.old_cand_sql(p_org text) returns text language sql as $$
  select format($q$insert into public.guest_reply_candidates (organization_id, kind, status) values (%L, 'saved_reply', 'pending')$q$, pg_temp.v(p_org));
$$;
create function pg_temp.kb(p_org text) returns text language sql as $$
  select coalesce(string_agg(source || ':' || status || ':' || n, ' ' order by source, status), '-')
    from (select source, status, count(*) n from public.knowledge_candidates where organization_id = pg_temp.v(p_org) group by 1, 2) x;
$$;
do $$ begin
  execute pg_temp.pair_sql('orgC', 'convC', 'msgC1');
  execute pg_temp.pair_sql('orgD', 'convD', 'msgD');
  execute pg_temp.cand_sql('orgC', 'past_conversation', 'past:1');
  execute pg_temp.cand_sql('orgD', 'past_conversation', 'past:1');
  execute pg_temp.cand_sql('orgC', 'beds24_import', 'beds24:1');
  execute pg_temp.cand_sql('orgC', 'manual_import', 'm:1');
  execute pg_temp.cand_sql('orgC', 'edited_reply', 'e:1');
  execute pg_temp.cand_sql('orgC', 'handoff', 'h:1');
  execute pg_temp.cand_sql('orgC', 'gap', 'g:1');
  execute pg_temp.old_cand_sql('orgC');
  execute pg_temp.old_cand_sql('orgD');
end $$;
insert into public.knowledge_candidates (organization_id, source, source_ref, status, content_hash)
values (pg_temp.v('orgC'), 'reference_frequent', 'ref:' || repeat('a', 64), 'pending', repeat('a', 64));
insert into public.knowledge_candidates (organization_id, source, source_ref, status, decided_at) values (pg_temp.v('orgC'), 'past_conversation', 'past:no', 'dismissed', now());
insert into public.guest_reply_candidates (organization_id, kind, status, decided_at) values (pg_temp.v('orgC'), 'saved_reply', 'added', now()), (pg_temp.v('orgC'), 'saved_reply', 'dismissed', now());
insert into public.knowledge_items (id, organization_id, scope, topic_key, source, status, approved_by, approved_at)
values (pg_temp.v('itemC'), pg_temp.v('orgC'), 'org', 'wifi', 'past_conversation', 'approved', pg_temp.v('managerC'), now());
insert into public.knowledge_candidates (id, organization_id, source, source_ref, status, decided_at, decided_by, item_id, draft_body)
values (pg_temp.v('candApproved'), pg_temp.v('orgC'), 'past_conversation', 'past:ok', 'approved', now(), pg_temp.v('managerC'), pg_temp.v('itemC'),
  '{"kind":"past_reply","question":"손님 원문","answer":"승인한 답","count":7,"lang":"ko","latest_at":"2026-01-01"}');
-- 추가한 옛 표 후보: 답 본문(bodies) · 넣은 값은 남고, 손님 질문 · 근거 · 중심 벡터 · 안 고른 값은 비워져야 한다.
update public.guest_reply_candidates set question = '{"ko":"손님 원문"}', note = '{"ko":"메모"}', evidence = '[{"text":"손님 원문"}]', ask_count = 4,
       first_asked_at = now(), last_asked_at = now(), bodies = '{"ko":"승인한 답"}', options = '[{"value":"넣은 값"},{"value":"안 고른 값"}]',
       applied_previous = '{"value":"이전 값","applied":"넣은 값"}', value_hashes = array['h1'],
       centroid = ('[' || array_to_string(array_fill(0.1::real, array[(select atttypmod from pg_attribute where attrelid = 'public.guest_reply_candidates'::regclass and attname = 'centroid')]), ',') || ']')::extensions.vector
 where organization_id = pg_temp.v('orgC') and status = 'added';
insert into public.guest_message_saved_replies (id, organization_id, title, body_en) values (pg_temp.v('savedC'), pg_temp.v('orgC'), 't', 'b');
insert into public.ai_import_jobs (id, organization_id, kind, status, range_from, range_to) values (pg_temp.v('jobPast'), pg_temp.v('orgC'), 'past_conversations', 'running', current_date - 30, current_date);

-- ── 권한 ─────────────────────────────────────────────────────────────────────────
select pg_temp.expect('함수 실행 권한: 거두기는 authenticated 만, 속 함수는 service_role 만', (
  select string_agg(p.proname || ':' || r, ' ' order by p.proname, r) from pg_proc p, unnest(array['anon', 'authenticated']) r
   where p.pronamespace = 'public'::regnamespace and p.proname in ('ai_setup_finish', 'ai_consent_revoke', 'ai_consent_withdrawn', 'ai_past_material_guard_insert', 'ai_past_material_guard_reopen', 'ai_kb_import_due_organizations', 'ai_reference_remask_due_organizations')
     and has_function_privilege(r, p.oid, 'execute')), 'ai_consent_revoke:authenticated ai_setup_finish:authenticated');
set local role authenticated;
select pg_temp.sim_as(pg_temp.v('managerC'), pg_temp.v('orgC'));
select pg_temp.expect('매니저: 동의 거두기 거절', pg_temp.revoke(pg_temp.v('orgC'), 'past_conversation_use'), '42501');
select pg_temp.sim_as(pg_temp.v('staffC'), pg_temp.v('orgC'));
select pg_temp.expect('스태프: 동의 거두기 거절', pg_temp.revoke(pg_temp.v('orgC'), 'past_conversation_use'), '42501');
select pg_temp.expect('스태프: 멈추기 거절', pg_temp.try(format('select public.ai_org_set_paused(%L, true)', pg_temp.v('orgC'))), '42501');
select pg_temp.sim_as(pg_temp.v('adminD'), pg_temp.v('orgD'));
select pg_temp.expect('다른 회사 어드민: 거절', pg_temp.revoke(pg_temp.v('orgC'), 'past_conversation_use'), '42501');
select pg_temp.sim_as(pg_temp.v('adminC'), pg_temp.v('orgC'));
select pg_temp.expect('모르는 동의 종류: 거절', pg_temp.revoke(pg_temp.v('orgC'), 'x'), '22023');
select pg_temp.expect('동의 표 직접 고치기 거절', pg_temp.try(format('update public.ai_consents set revoked_at = now() where organization_id = %L', pg_temp.v('orgC'))), '42501');

-- ── 매니저는 멈추고 어드민만 켠다 ──────────────────────────────────────────────────
select pg_temp.sim_as(pg_temp.v('managerC'), pg_temp.v('orgC'));
select pg_temp.expect('매니저: 멈추기', pg_temp.try(format('select public.ai_org_set_paused(%L, true)', pg_temp.v('orgC'))), 'ok');
select pg_temp.expect('매니저: 다시 켜기 거절', pg_temp.try(format('select public.ai_org_set_paused(%L, false)', pg_temp.v('orgC'))), '42501');
select pg_temp.sim_as(pg_temp.v('adminC'), pg_temp.v('orgC'));
select pg_temp.expect('어드민: 다시 켜기', pg_temp.try(format('select public.ai_org_set_paused(%L, false)', pg_temp.v('orgC'))), 'ok');

-- ── 지난 대화 동의 거두기 ────────────────────────────────────────────────────────────
select pg_temp.expect('거두기: 짝 1 · 승인 안 된 후보 4(새 표 2 · 옛 표 2)', pg_temp.revoke(pg_temp.v('orgC'), 'past_conversation_use'), 'true/1/4');
select pg_temp.expect('두 번째: 바뀐 것 없음', pg_temp.revoke(pg_temp.v('orgC'), 'past_conversation_use'), 'false/0/0');
reset role;
select pg_temp.expect('동의 줄은 남고 거둔 사람이 적힘', (select count(*) || '/' || bool_and(revoked_at is not null) || '/' || bool_and(revoked_by = pg_temp.v('adminC')) || '/' || bool_and(signed_by is not null) from public.ai_consents where organization_id = pg_temp.v('orgC') and kind = 'past_conversation_use'), '1/true/true/true');
select pg_temp.expect('회사 AI 는 계속 켜짐', (select (paused_at is null)::text from public.ai_org_settings where organization_id = pg_temp.v('orgC')), 'true');
select pg_temp.expect('새 표: 승인된 것 · Beds24 · 파일 · 고친 답 · 넘김은 남음', pg_temp.kb('orgC'), 'beds24_import:pending:1 edited_reply:pending:1 gap:pending:1 handoff:pending:1 manual_import:pending:1 past_conversation:approved:1 reference_frequent:pending:1');
select pg_temp.expect('옛 표: 추가한 것만 남음', (select string_agg(status, ' ') from public.guest_reply_candidates where organization_id = pg_temp.v('orgC')), 'added');
select pg_temp.expect('승인된 답 · 직원이 만든 문구는 남음', (select count(*) from public.knowledge_items where organization_id = pg_temp.v('orgC')) || '/' || (select count(*) from public.guest_message_saved_replies where organization_id = pg_temp.v('orgC')), '1/1');
select pg_temp.expect('승인한 지식 후보: 손님 질문 · 횟수 · 날짜는 비고 답은 남음', (select draft_body::text from public.knowledge_candidates where id = pg_temp.v('candApproved')), '{"kind": "past_reply", "lang": "ko", "answer": "승인한 답", "question": null}');
select pg_temp.expect('추가한 옛 후보: 지난 대화 흔적만 비워짐', (select concat_ws('|', question, note, evidence, centroid is null, ask_count, first_asked_at is null and last_asked_at is null, options, bodies, applied_previous ->> 'value', value_hashes) from public.guest_reply_candidates where organization_id = pg_temp.v('orgC') and status = 'added'),
  '{}|{}|[]|t|0|t|[{"value": "넣은 값"}]|{"ko": "승인한 답"}|이전 값|{h1}');
select pg_temp.expect('대화 원본은 남음', (select count(*)::text from public.guest_messages where organization_id = pg_temp.v('orgC')), '2');
select pg_temp.expect('돌던 지난 대화 가져오기는 멈춤', (select status || '/' || error_code || '/' || (finished_at is not null) from public.ai_import_jobs where id = pg_temp.v('jobPast')), 'cancelled/consent_required/true');
select pg_temp.expect('다른 회사 자료는 그대로', (select count(*) from public.guest_reply_pairs where organization_id = pg_temp.v('orgD')) || '/' || pg_temp.kb('orgD') || '/' || (select count(*) from public.guest_reply_candidates where organization_id = pg_temp.v('orgD')), '1/past_conversation:pending:1/1');

-- ── 거둔 뒤에는 어떤 길로도 다시 생기지 않는다 ─────────────────────────────────────────
set local role service_role;
select pg_temp.expect('짝 저장: 오류 없이 버려짐', pg_temp.try(pg_temp.pair_sql('orgC', 'convC', 'msgC2')), 'ok');
select pg_temp.expect('지난 대화 후보 저장: 오류 없이 버려짐', pg_temp.try(pg_temp.cand_sql('orgC', 'past_conversation', 'past:late')), 'ok');
select pg_temp.expect('옛 표 후보 저장: 오류 없이 버려짐', pg_temp.try(pg_temp.old_cand_sql('orgC')), 'ok');
select pg_temp.expect('Beds24 후보 저장은 됨', pg_temp.try(pg_temp.cand_sql('orgC', 'beds24_import', 'beds24:2')), 'ok');
select pg_temp.expect('다른 회사 짝 저장은 됨', pg_temp.try(pg_temp.pair_sql('orgD', 'convD', 'msgD')), 'ok');
select pg_temp.expect('승인 되돌리기: 거절', pg_temp.try(format('select * from public.ai_kb_undo_approve(%L, %L, %L, array[%L]::uuid[], 600)', pg_temp.v('orgC'), pg_temp.v('managerC'), pg_temp.v('itemC'), pg_temp.v('candApproved'))), '55000');
select pg_temp.expect('옛 표 되돌리기: 거절', pg_temp.try(format($q$update public.guest_reply_candidates set status = 'pending', decided_at = null where organization_id = %L and status = 'added'$q$, pg_temp.v('orgC'))), '55000');
reset role;
select pg_temp.expect('되돌리기가 거절되면 승인한 답은 그대로', (select count(*)::text from public.knowledge_items where id = pg_temp.v('itemC') and status = 'approved'), '1');
select pg_temp.expect('결과: 짝 0 · 옛 표는 추가한 것 1 · 나머지 그대로', (select count(*) from public.guest_reply_pairs where organization_id = pg_temp.v('orgC')) || '/' || (select string_agg(status, ' ') from public.guest_reply_candidates where organization_id = pg_temp.v('orgC')) || ' ' || pg_temp.kb('orgC'), '0/added beds24_import:pending:2 edited_reply:pending:1 gap:pending:1 handoff:pending:1 manual_import:pending:1 past_conversation:approved:1 reference_frequent:pending:1');
select pg_temp.expect('매일 Beds24 가져오기는 계속 고름(해외 처리 동의만 봄)', pg_temp.due('orgC'), '1');
select pg_temp.expect('참고 자료 다시 가리기도 계속 고름', pg_temp.remask_due('orgC'), '1');

-- 다시 동의하면 다시 만들 수 있다(지운 것은 돌아오지 않는다).
set local role service_role;
select pg_temp.expect('같은 판 다시 동의', pg_temp.try(format($q$insert into public.ai_consents (organization_id, kind, text_version, signed_by) values (%L, 'past_conversation_use', 'v1', %L)$q$, pg_temp.v('orgC'), pg_temp.v('adminC'))), 'ok');
select pg_temp.try(pg_temp.pair_sql('orgC', 'convC', 'msgC2'));
reset role;
select pg_temp.expect('다시 동의한 뒤 짝 저장됨', (select count(*)::text from public.guest_reply_pairs where organization_id = pg_temp.v('orgC')), '1');

set local role service_role;
select pg_temp.expect('다시 동의한 뒤에는 되돌리기 됨', (select status from public.ai_kb_undo_approve(pg_temp.v('orgC'), pg_temp.v('managerC'), pg_temp.v('itemC'), array[pg_temp.v('candApproved')], 600)), 'ok');
reset role;

-- ── 해외 처리 동의 거두기 ────────────────────────────────────────────────────────────
insert into public.ai_import_jobs (id, organization_id, kind, status, trigger, run_date) values (pg_temp.v('jobBeds'), pg_temp.v('orgC'), 'beds24_import', 'running', 'daily', current_date);
set local role authenticated;
select pg_temp.expect('거두기', pg_temp.revoke(pg_temp.v('orgC'), 'overseas_processing'), 'true/0/0');
reset role;
select pg_temp.expect('같은 트랜잭션에서 멈춤 · 멈춘 사람', (select (paused_at is not null) || '/' || (paused_by = pg_temp.v('adminC')) || '/' || enabled from public.ai_org_settings where organization_id = pg_temp.v('orgC')), 'true/true/true');
select pg_temp.expect('지난 대화 자료는 그대로', (select count(*)::text from public.guest_reply_pairs where organization_id = pg_temp.v('orgC')), '1');
select pg_temp.expect('돌던 Beds24 가져오기 멈춤', (select status || '/' || error_code from public.ai_import_jobs where id = pg_temp.v('jobBeds')), 'cancelled/consent_required');
select pg_temp.expect('매일 가져오기: 안 고름', pg_temp.due('orgC'), '0');
select pg_temp.expect('참고 자료 다시 가리기: 안 고름(요청은 남는다)', pg_temp.remask_due('orgC') || '/' || (select count(*) from public.knowledge_sources where organization_id = pg_temp.v('orgC') and remask_requested_at is not null), '0/1');
set local role authenticated;
select pg_temp.expect('동의 없이 다시 켜기: 거절(권한 거절과 다른 코드)', pg_temp.try(format('select public.ai_org_set_paused(%L, false)', pg_temp.v('orgC'))), '55000');
select pg_temp.expect('두 번째: 바뀐 것 없음', pg_temp.revoke(pg_temp.v('orgC'), 'overseas_processing'), 'false/0/0');
reset role;
insert into public.ai_consents (organization_id, kind, text_version, signed_by) values (pg_temp.v('orgC'), 'overseas_processing', 'v1', pg_temp.v('adminC'));
select pg_temp.expect('다시 동의해도 저절로 켜지지 않음', (select (paused_at is not null)::text from public.ai_org_settings where organization_id = pg_temp.v('orgC')), 'true');
set local role authenticated;
select pg_temp.expect('다시 동의한 뒤 어드민이 켬', pg_temp.try(format('select public.ai_org_set_paused(%L, false)', pg_temp.v('orgC'))), 'ok');

-- ── 동의 기록이 없는 이미 쓰던 회사 ─────────────────────────────────────────────────
-- 202702050102 부터: 다시 켜기는 살아 있는 해외 처리 동의가 있어야 한다 — 기록이 없는 회사는 멈출 수는 있어도 다시 켜지 못한다.
select pg_temp.sim_as(pg_temp.v('managerE'), pg_temp.v('orgE'));
select pg_temp.expect('기록 없음: 매니저 멈추기', pg_temp.try(format('select public.ai_org_set_paused(%L, true)', pg_temp.v('orgE'))), 'ok');
select pg_temp.sim_as(pg_temp.v('adminE'), pg_temp.v('orgE'));
select pg_temp.expect('기록 없음: 어드민 다시 켜기 거절(동의가 먼저)', pg_temp.try(format('select public.ai_org_set_paused(%L, false)', pg_temp.v('orgE'))), '55000');
select pg_temp.expect('기록 없음: 거둘 것이 없음', pg_temp.revoke(pg_temp.v('orgE'), 'overseas_processing'), 'false/0/0');
reset role;
select pg_temp.expect('기록 없음: 멈춘 채 그대로 · 동의 줄도 안 생김', (select (paused_at is null)::text from public.ai_org_settings where organization_id = pg_temp.v('orgE')) || '/' || (select count(*) from public.ai_consents where organization_id = pg_temp.v('orgE')), 'false/0');
set local role service_role;
select pg_temp.expect('기록 없음: 후보 저장', pg_temp.try(pg_temp.cand_sql('orgE', 'past_conversation', 'past:1')), 'ok');
reset role;
select pg_temp.expect('기록 없음: 지난 대화 후보가 실제로 생김', pg_temp.kb('orgE'), 'past_conversation:pending:1');

-- ── 세팅을 끝내지 않은 회사 ────────────────────────────────────────────────────────
update public.ai_org_settings set enabled = false, setup_completed_at = null, setup_step = 2 where organization_id = pg_temp.v('orgD');
set local role authenticated;
select pg_temp.sim_as(pg_temp.v('adminD'), pg_temp.v('orgD'));
select pg_temp.expect('세팅 중: 해외 동의 거두기', pg_temp.revoke(pg_temp.v('orgD'), 'overseas_processing'), 'true/0/0');
reset role;
select pg_temp.expect('세팅 중: 켜진 적이 없어 「멈춤」을 남기지 않음(다시 동의하면 세팅이 이어짐)', (select (paused_at is null)::text from public.ai_org_settings where organization_id = pg_temp.v('orgD')), 'true');


-- ── 세팅 끝내기(켜기) ─────────────────────────────────────────────────────────────
create function pg_temp.finish(p_org text) returns text language plpgsql as $$
begin
  return public.ai_setup_finish(pg_temp.v(p_org))::text;
exception when others then
  return sqlstate;
end
$$;
create function pg_temp.on_state(p_org text) returns text language sql as $$
  select enabled || '/' || setup_step || '/' || (setup_completed_at is not null) from public.ai_org_settings where organization_id = pg_temp.v(p_org);
$$;
update public.ai_org_settings set setup_step = 5, profile_saved_at = now() where organization_id = pg_temp.v('orgD');
set local role authenticated;
select pg_temp.expect('끝내기: 해외 동의 거둔 회사는 거절', pg_temp.finish('orgD'), '55000');
reset role;
select pg_temp.expect('끝내기 거절: 켜지지 않음', pg_temp.on_state('orgD'), 'false/5/false');
insert into public.ai_consents (organization_id, kind, text_version, signed_by) values (pg_temp.v('orgD'), 'overseas_processing', 'v1', pg_temp.v('adminD'));
update public.ai_consents set revoked_at = now() where organization_id = pg_temp.v('orgD') and kind = 'past_conversation_use';
set local role authenticated;
select pg_temp.expect('처음 끝내기: 지난 대화 동의가 없으면 거절', pg_temp.finish('orgD'), '55000');
reset role;
insert into public.ai_consents (organization_id, kind, text_version, signed_by) values (pg_temp.v('orgD'), 'past_conversation_use', 'v1', pg_temp.v('adminD'));
update public.ai_org_settings set setup_step = 4 where organization_id = pg_temp.v('orgD');
set local role authenticated;
select pg_temp.expect('끝내기: 앞 단계가 남으면 거절', pg_temp.finish('orgD'), '22023');
reset role;
update public.ai_org_settings set setup_step = 5 where organization_id = pg_temp.v('orgD');
set local role authenticated;
select pg_temp.sim_as(pg_temp.v('adminC'), pg_temp.v('orgC'));
select pg_temp.expect('끝내기: 다른 회사 어드민 거절', pg_temp.finish('orgD'), '42501');
select pg_temp.sim_as(pg_temp.v('managerE'), pg_temp.v('orgE'));
select pg_temp.expect('끝내기: 매니저 거절', pg_temp.finish('orgE'), '42501');
select pg_temp.sim_as(pg_temp.v('adminD'), pg_temp.v('orgD'));
select pg_temp.expect('끝내기: 둘 다 동의하면 켜짐', pg_temp.finish('orgD'), 'true');
select pg_temp.expect('끝내기 두 번째: 바뀐 것 없음', pg_temp.finish('orgD'), 'false');
reset role;
select pg_temp.expect('끝내기: 저장된 값', pg_temp.on_state('orgD'), 'true/6/true');

select name, case when ok then 'PASS' else 'FAIL' end, seen from results order by n;
select 'TOTAL', count(*) filter (where ok) || ' pass', count(*) filter (where not ok) || ' fail' from results;
rollback;
