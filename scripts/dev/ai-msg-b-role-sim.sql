-- AI 손님 메시지 1단계 묶음 B · 0-F 시험 — **로컬 DB 전용**(쓰고 마지막에 rollback). 운영에서 돌리지 않는다.
-- 돌리기: docker exec -i supabase_db_local-sb psql -U postgres -At < scripts/dev/ai-msg-b-role-sim.sql
-- 기대(줄 끝 「기대」와 같으면 OK):
--   A 어드민 · 매니저 = 사람 표 A 1줄 · B 0줄, 기계 표 denied / A 스태프 · 집주인(비멤버) · 지원 접근 운영자 = 전부 0 또는 denied
--   B 어드민 = B 1줄 · A 0줄 / 끄기: 매니저 O · 다시 켜기 매니저 X · 어드민 O · 스태프 X · 다른 회사 X / 빈 회사 = 0줄 · 끄기 됨
--   0-F: B 조직 검색에 A 과거 답 0 · authenticated 는 과거 답 표 · 검색 함수 못 씀 · 조직 인자 없는 벡터 함수 0개
begin;

create temp table sim (k text primary key, v uuid);
insert into sim values
  ('orgA', (select id from public.organizations where id::text like '11111111%')),
  ('orgB', (select id from public.organizations where id::text like '22222222%')),
  ('orgEmpty', (select id from public.organizations where id::text like '33333333%')),
  ('adminA', (select user_id from public.memberships where organization_id::text like '11111111%' and role = 'owner' and user_id::text like '0bd2fb32%')),
  ('managerA', (select user_id from public.memberships where organization_id::text like '11111111%' and role = 'cs_staff' limit 1)),
  ('staffA', (select user_id from public.memberships where organization_id::text like '11111111%' and role = 'staff' limit 1)),
  ('adminB', (select user_id from public.memberships where organization_id::text like '22222222%' and role = 'owner' limit 1)),
  ('adminEmpty', (select user_id from public.memberships where organization_id::text like '33333333%' and role = 'owner' limit 1)),
  ('owner', '99999999-0000-4000-8000-000000000001'),
  ('operator', '99999999-0000-4000-8000-000000000002');
grant select on sim to authenticated;

-- 집주인 자리(아직 client_viewer 역할이 없어 「어느 회사 멤버도 아닌 로그인 사용자」로) · 지원 접근 승인된 운영자(A 멤버 아님).
insert into auth.users (id, instance_id, aud, role, email) values
  ((select v from sim where k = 'owner'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sim-owner@example.invalid'),
  ((select v from sim where k = 'operator'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sim-operator@example.invalid');
insert into public.profiles (id, name, phone_number)
select v, k, '+0-000-' || k from sim where k in ('owner', 'operator') on conflict (id) do nothing;
insert into public.platform_admins (user_id, role, is_active) values ((select v from sim where k = 'operator'), 'developer_super_admin', true);
insert into public.platform_access_grants (organization_id, operator_user_id, reason, status, decided_at, decided_by, expires_at)
values ((select v from sim where k = 'orgA'), (select v from sim where k = 'operator'), 'sim', 'approved', now(), (select v from sim where k = 'adminA'), now() + interval '1 hour');

-- 두 회사에 표마다 한 줄.
do $$
declare
  o uuid;
  item uuid;
  run uuid;
  eset uuid;
  consent uuid;
begin
  foreach o in array array[(select v from sim where k = 'orgA'), (select v from sim where k = 'orgB')] loop
    insert into public.ai_org_settings (organization_id, enabled) values (o, true);
    insert into public.knowledge_items (organization_id, scope, topic_key, source, status) values (o, 'org', 'checkin.time', 'manual', 'approved') returning id into item;
    insert into public.knowledge_item_texts (organization_id, item_id, lang, body, embedding)
      values (o, item, 'en', 'Check-in from 15:00', array_fill(0.01::real, array[1024])::extensions.vector);
    insert into public.knowledge_topics_custom (organization_id, key, name) values (o, 'sim.topic', '{"en":"Sim"}');
    insert into public.knowledge_candidates (organization_id, source, source_ref) values (o, 'gap', 'sim');
    insert into public.ai_auto_policies (organization_id, topic_key, mode) values (o, 'checkin.time', 'draft');
    insert into public.ai_handoffs (organization_id, source_type, source_id, reason_code) values (o, 'guest_conversation', gen_random_uuid(), 'no_evidence');
    insert into public.ai_consents (organization_id, kind, text_version) values (o, 'overseas_processing', 'v1') returning id into consent;
    insert into public.ai_import_jobs (organization_id, kind, consent_id) values (o, 'past_conversations', consent);
    insert into public.ai_eval_sets (organization_id, name) values (o, 'sim') returning id into eset;
    insert into public.ai_eval_results (eval_set_id, organization_id, prompt_version, model) values (eset, o, 'p1', 'm1');
    insert into public.ai_runs (organization_id, kind) values (o, 'draft') returning id into run;
    insert into public.ai_draft_outcomes (organization_id, run_id, outcome) values (o, run, 'as_is');
  end loop;
end
$$;

create function public.sim_ai_counts(p_label text)
returns table (who text, tbl text, org_a text, org_b text)
language plpgsql
as $$
declare
  t text;
  a bigint;
  b bigint;
begin
  foreach t in array array[
    'ai_org_settings', 'knowledge_items', 'knowledge_item_texts', 'knowledge_topics_custom', 'knowledge_candidates',
    'ai_auto_policies', 'ai_handoffs', 'ai_consents', 'ai_import_jobs',
    'ai_runs', 'ai_draft_outcomes', 'ai_eval_sets', 'ai_eval_results', 'guest_reply_pairs', 'guest_reply_candidates'
  ] loop
    begin
      if t = 'knowledge_item_texts' then
        execute 'select count(*) filter (where organization_id = $1), count(*) filter (where organization_id = $2) from public.knowledge_item_texts'
          into a, b using (select v from sim where k = 'orgA'), (select v from sim where k = 'orgB');
        -- 임베딩 칸은 못 읽어야 한다.
        begin
          execute 'select count(embedding) from public.knowledge_item_texts';
          t := t || '(embedding READABLE!)';
        exception when insufficient_privilege then
          t := t || '(embedding denied)';
        end;
      else
        execute format('select count(*) filter (where organization_id = $1), count(*) filter (where organization_id = $2) from public.%I', t)
          into a, b using (select v from sim where k = 'orgA'), (select v from sim where k = 'orgB');
      end if;
      who := p_label; tbl := t; org_a := a::text; org_b := b::text;
    exception when insufficient_privilege then
      who := p_label; tbl := t; org_a := 'denied'; org_b := 'denied';
    end;
    return next;
  end loop;
end
$$;
grant execute on function public.sim_ai_counts(text) to authenticated;

-- p_org = 화면에서 고른 회사(x-foldy-org 머리말). null = 머리말 없음(내 소속 전부).
create function public.sim_as(p_user uuid, p_org uuid default null) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_user::text, true),
         set_config('request.headers', case when p_org is null then '{}' else json_build_object('x-foldy-org', p_org)::text end, true);
$$;

-- ── 읽기 표(역할 × 표) ─────────────────────────────────────────────────────────
select public.sim_as((select v from sim where k = 'adminA'));
set local role authenticated;
select * from public.sim_ai_counts('A admin');
reset role;
select public.sim_as((select v from sim where k = 'managerA'));
set local role authenticated;
select * from public.sim_ai_counts('A manager');
reset role;
select public.sim_as((select v from sim where k = 'staffA'));
set local role authenticated;
select * from public.sim_ai_counts('A staff');
reset role;
-- 이 로컬 데이터의 B 어드민은 A 에도 소속(두 회사 멤버) — B 를 고른 상태로 본다.
select 'B admin is also A member', exists (select 1 from public.memberships where user_id = (select v from sim where k = 'adminB') and organization_id = (select v from sim where k = 'orgA'));
select public.sim_as((select v from sim where k = 'adminB'), (select v from sim where k = 'orgB'));
set local role authenticated;
select * from public.sim_ai_counts('B admin (B selected)');
reset role;
select public.sim_as((select v from sim where k = 'owner'));
set local role authenticated;
select * from public.sim_ai_counts('owner(non-member)');
reset role;
select public.sim_as((select v from sim where k = 'operator'));
set local role authenticated;
select 'operator selected orgs include A (support access on)', (select v from sim where k = 'orgA') = any (public.selected_organization_ids());
select * from public.sim_ai_counts('operator(support access)');
reset role;

-- ── 쓰기: authenticated 직접 쓰기 없음 ─────────────────────────────────────────
select public.sim_as((select v from sim where k = 'adminA'));
set local role authenticated;
do $$
begin
  begin
    insert into public.knowledge_items (organization_id, scope, topic_key, source) values ((select v from sim where k = 'orgA'), 'org', 'x.y', 'manual');
    raise notice 'WRITE A admin insert knowledge_items: ALLOWED (bad)';
  exception when insufficient_privilege then
    raise notice 'WRITE A admin insert knowledge_items: denied (기대 denied)';
  end;
  begin
    update public.ai_org_settings set enabled = false where organization_id = (select v from sim where k = 'orgA');
    raise notice 'WRITE A admin update ai_org_settings: ALLOWED (bad)';
  exception when insufficient_privilege then
    raise notice 'WRITE A admin update ai_org_settings: denied (기대 denied)';
  end;
end
$$;
reset role;

-- ── 시험 6: 끄기 매니저 O · 다시 켜기 매니저 X ────────────────────────────────────
create function public.sim_pause(p_label text, p_org uuid, p_paused boolean, p_expect text) returns text language plpgsql as $$
begin
  perform public.ai_org_set_paused(p_org, p_paused);
  return p_label || ': ok (기대 ' || p_expect || ')';
exception when insufficient_privilege then
  return p_label || ': forbidden (기대 ' || p_expect || ')';
end
$$;
grant execute on function public.sim_pause(text, uuid, boolean, text) to authenticated;

select public.sim_as((select v from sim where k = 'staffA'));
set local role authenticated;
select public.sim_pause('A staff pause', (select v from sim where k = 'orgA'), true, 'forbidden');
reset role;
select public.sim_as((select v from sim where k = 'managerA'));
set local role authenticated;
select public.sim_pause('A manager pause', (select v from sim where k = 'orgA'), true, 'ok');
select public.sim_pause('A manager resume', (select v from sim where k = 'orgA'), false, 'forbidden');
select public.sim_pause('A manager pause org B', (select v from sim where k = 'orgB'), true, 'forbidden');
reset role;
select 'A paused_by = manager', paused_by = (select v from sim where k = 'managerA') and paused_at is not null
from public.ai_org_settings where organization_id = (select v from sim where k = 'orgA');
select public.sim_as((select v from sim where k = 'adminA'));
set local role authenticated;
select public.sim_pause('A admin pause again (keeps first pauser)', (select v from sim where k = 'orgA'), true, 'ok');
reset role;
select 'A paused_by still manager', paused_by = (select v from sim where k = 'managerA')
from public.ai_org_settings where organization_id = (select v from sim where k = 'orgA');
select public.sim_as((select v from sim where k = 'adminA'));
set local role authenticated;
select public.sim_pause('A admin resume', (select v from sim where k = 'orgA'), false, 'ok');
reset role;
select 'A resumed', paused_at is null from public.ai_org_settings where organization_id = (select v from sim where k = 'orgA');
select public.sim_as((select v from sim where k = 'operator'));
set local role authenticated;
select public.sim_pause('operator(support access) pause A', (select v from sim where k = 'orgA'), true, 'forbidden');
reset role;
select public.sim_as((select v from sim where k = 'owner'));
set local role authenticated;
select public.sim_pause('owner(non-member) pause A', (select v from sim where k = 'orgA'), true, 'forbidden');
reset role;
set local role anon;
do $$ begin
  perform public.ai_org_set_paused((select v from sim where k = 'orgA'), true);
  raise notice 'anon pause: ALLOWED (bad)';
exception when insufficient_privilege then
  raise notice 'anon pause: denied (기대 denied)';
end $$;
reset role;

-- ── 시험 9: 빈 회사(설정 줄 · KB 없음) ──────────────────────────────────────────
select public.sim_as((select v from sim where k = 'adminEmpty'));
set local role authenticated;
select 'empty org rows (all tables)', sum(n) from (
  select count(*) n from public.ai_org_settings union all select count(*) from public.knowledge_items
  union all select count(*) from public.knowledge_candidates union all select count(*) from public.ai_handoffs
  union all select count(*) from public.ai_auto_policies union all select count(*) from public.ai_consents
) x;
select public.sim_pause('empty org admin pause (creates settings row)', (select v from sim where k = 'orgEmpty'), true, 'ok');
select 'empty org settings defaults', enabled, tone, languages, retention_days, disclosure_text is null from public.ai_org_settings;
select public.sim_pause('empty org admin resume', (select v from sim where k = 'orgEmpty'), false, 'ok');
reset role;

-- ── 출처(origin) 채우기 ───────────────────────────────────────────────────────
do $$
declare
  conv record;
  ob uuid;
  kind_ text;
  got text;
begin
  select id, organization_id into conv from public.guest_conversations where organization_id = (select v from sim where k = 'orgA') limit 1;
  foreach kind_ in array array['reply', 'auto', 'ai'] loop
    insert into public.guest_message_outbox (organization_id, conversation_id, kind, body, idempotency_key)
      values (conv.organization_id, conv.id, kind_, 'sim ' || kind_, 'sim-' || kind_) returning id into ob;
    insert into public.guest_messages (organization_id, conversation_id, provider, direction, body, sent_at, outbox_id)
      values (conv.organization_id, conv.id, 'beds24', 'host', 'sim ' || kind_, now(), ob) returning origin into got;
    raise notice 'origin outbox %: % (기대 %)', kind_, got, case kind_ when 'reply' then 'staff' when 'auto' then 'auto_rule' else 'ai_auto' end;
  end loop;
  insert into public.guest_messages (organization_id, conversation_id, provider, direction, body, sent_at)
    values (conv.organization_id, conv.id, 'beds24', 'internal', 'note', now()) returning origin into got;
  raise notice 'origin internal: % (기대 staff)', got;
  insert into public.guest_messages (organization_id, conversation_id, provider, direction, body, sent_at, external_id)
    values (conv.organization_id, conv.id, 'beds24', 'guest', 'hi', now(), 'sim-g') returning origin into got;
  raise notice 'origin guest: % (기대 guest)', got;
  insert into public.guest_messages (organization_id, conversation_id, provider, direction, body, sent_at, external_id)
    values (conv.organization_id, conv.id, 'beds24', 'host', 'direct', now(), 'sim-h') returning origin into got;
  raise notice 'origin host without outbox: % (기대 null)', coalesce(got, 'null');
  insert into public.guest_messages (organization_id, conversation_id, provider, direction, body, sent_at, external_id, origin)
    values (conv.organization_id, conv.id, 'beds24', 'host', 'drafted', now(), 'sim-d', 'ai_draft') returning origin into got;
  raise notice 'origin explicit ai_draft kept: % (기대 ai_draft)', got;
  begin
    insert into public.guest_messages (organization_id, conversation_id, provider, direction, body, sent_at, external_id, origin)
      values (conv.organization_id, conv.id, 'beds24', 'host', 'bad', now(), 'sim-x', 'robot');
    raise notice 'origin bad value: ALLOWED (bad)';
  exception when check_violation then
    raise notice 'origin bad value: rejected (기대 rejected)';
  end;
end
$$;

-- ── 출처 트리거를 실제 service_role 로(서버 쓰기 경로 — 트리거가 부르는 함수 EXECUTE 는 service_role 에만) ─────
select set_config('sim.org_a', (select v::text from sim where k = 'orgA'), true),
       set_config('sim.org_b', (select v::text from sim where k = 'orgB'), true),
       set_config('sim.user_b', (select v::text from sim where k = 'adminB'), true);
set local role service_role;
do $$
declare
  conv record;
  ob uuid;
  got text;
  set_b uuid;
  task_b uuid;
begin
  select id, organization_id into conv from public.guest_conversations
    where organization_id = current_setting('sim.org_a')::uuid limit 1;
  insert into public.guest_message_outbox (organization_id, conversation_id, kind, body, idempotency_key)
    values (conv.organization_id, conv.id, 'ai', 'svc ai', 'svc-ai') returning id into ob;
  insert into public.guest_messages (organization_id, conversation_id, provider, direction, body, sent_at, outbox_id)
    values (conv.organization_id, conv.id, 'beds24', 'host', 'svc ai', now(), ob) returning origin into got;
  raise notice 'service_role insert origin: % (기대 ai_auto)', got;
  update public.guest_messages set direction = 'host' where outbox_id = ob returning origin into got;
  raise notice 'service_role update direction origin: % (기대 ai_auto)', got;

  -- 시험 세트는 공용이거나 같은 회사 것만.
  insert into public.ai_eval_sets (organization_id, name) values (current_setting('sim.org_b')::uuid, 'B set') returning id into set_b;
  begin
    insert into public.ai_eval_results (eval_set_id, organization_id, prompt_version, model)
      values (set_b, conv.organization_id, 'v1', 'm');
    raise notice 'eval result A → B set: ALLOWED (bad)';
  exception when check_violation then
    raise notice 'eval result A → B set: rejected (기대 rejected)';
  end;
  begin
    insert into public.ai_runs (organization_id, kind, eval_set_id) values (conv.organization_id, 'eval', set_b);
    raise notice 'ai_run A → B set: ALLOWED (bad)';
  exception when check_violation then
    raise notice 'ai_run A → B set: rejected (기대 rejected)';
  end;
  insert into public.ai_eval_sets (organization_id, name) values (null, 'shared') returning id into set_b;
  insert into public.ai_eval_results (eval_set_id, organization_id, prompt_version, model) values (set_b, conv.organization_id, 'v1', 'm');
  raise notice 'eval result A → 공용 set: allowed (기대 allowed)';

  -- 넘긴 일의 연결 할 일은 같은 회사 것만.
  insert into public.tasks (organization_id, created_by_user_id, title)
    values (current_setting('sim.org_b')::uuid, current_setting('sim.user_b')::uuid, 'sim B task') returning id into task_b;
  begin
      insert into public.ai_handoffs (organization_id, source_type, source_id, reason_code, linked_task)
        values (conv.organization_id, 'sim', gen_random_uuid(), 'sim', task_b);
      raise notice 'handoff A → B task: ALLOWED (bad)';
    exception when foreign_key_violation then
      raise notice 'handoff A → B task: rejected (기대 rejected)';
  end;
end
$$;
reset role;
set local role authenticated;
do $$ begin
  perform public.guest_message_origin_for('host', 'reply');
  raise notice 'authenticated calls origin_for: ALLOWED (bad)';
exception when insufficient_privilege then
  raise notice 'authenticated calls origin_for: denied (기대 denied)';
end $$;
reset role;

-- ── 0-F: B 조직 검색에 A 과거 답이 안 나온다 ─────────────────────────────────────
do $$
declare
  conv record;
  q uuid;
  n_a int;
  n_b int;
begin
  select id, organization_id into conv from public.guest_conversations where organization_id = (select v from sim where k = 'orgA') limit 1;
  insert into public.guest_messages (organization_id, conversation_id, provider, direction, body, sent_at, external_id)
    values (conv.organization_id, conv.id, 'beds24', 'guest', 'door code?', now() - interval '2 days', 'sim-q') returning id into q;
  insert into public.guest_reply_pairs (organization_id, question_message_id, conversation_id, asked_at, question_text, reply_text, embedding, embed_model)
    values (conv.organization_id, q, conv.id, now() - interval '2 days', 'door code?', 'A-ONLY answer', array_fill(0.01::real, array[1024])::extensions.vector, 'voyage-4');
  select count(*) into n_a from public.guest_reply_similar((select v from sim where k = 'orgA'), array_fill(0.01::real, array[1024])::extensions.vector);
  select count(*) into n_b from public.guest_reply_similar((select v from sim where k = 'orgB'), array_fill(0.01::real, array[1024])::extensions.vector);
  raise notice '0-F similar: A sees % (기대 >=1) · B sees % (기대 0)', n_a, n_b;
end
$$;
select public.sim_as((select v from sim where k = 'adminB'), (select v from sim where k = 'orgB'));
set local role authenticated;
do $$ begin
  perform public.guest_reply_similar((select v from sim where k = 'orgA'), array_fill(0.01::real, array[1024])::extensions.vector);
  raise notice '0-F B admin calls similar(A): ALLOWED (bad)';
exception when insufficient_privilege then
  raise notice '0-F B admin calls similar(A): denied (기대 denied)';
end $$;
reset role;
select '0-F vector functions without p_organization_id first', count(*)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proargtypes::oid[] && array[(select oid from pg_type where typname = 'vector')]
  and coalesce(p.proargnames[1], '') <> 'p_organization_id';

rollback;
