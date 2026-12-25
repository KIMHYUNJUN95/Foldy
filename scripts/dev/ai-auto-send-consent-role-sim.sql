-- 「자동 발송 동의 · 멈춘 이유」 시험 — **로컬 DB 전용**(쓰고 마지막에 rollback). 운영에서 돌리지 않는다. docs/product/51d §5-7.
-- 먼저: supabase/migrations/202702110101 까지 적용돼 있어야 한다.
-- 돌리기: docker exec -i supabase_db_local-sb psql -U postgres -At < scripts/dev/ai-auto-send-consent-role-sim.sql
-- 줄마다 「이름 | PASS/FAIL | 본 값」. 마지막 줄 = 합계(FAIL 0 이어야 함).
-- 새 회사 둘(orgC 뉴질랜드 · orgD 미국)과 사람들을 rollback 안에서 만든다. 있는 회사 자료는 건드리지 않는다.
\set ON_ERROR_STOP on
begin;

create temp table sim (k text primary key, v uuid);
insert into sim values
  ('orgC', '99999999-0000-4000-8000-0000000003a0'), ('orgD', '99999999-0000-4000-8000-0000000003b0'),
  ('adminC', '99999999-0000-4000-8000-0000000003a1'), ('managerC', '99999999-0000-4000-8000-0000000003a2'),
  ('staffC', '99999999-0000-4000-8000-0000000003a3'), ('adminD', '99999999-0000-4000-8000-0000000003b1'),
  ('conv1', '99999999-0000-4000-8000-0000000003e1'), ('conv2', '99999999-0000-4000-8000-0000000003e2'),
  ('conv3', '99999999-0000-4000-8000-0000000003e3'), ('convD', '99999999-0000-4000-8000-0000000003ee'),
  ('m1', '99999999-0000-4000-8000-0000000003f1'), ('m2', '99999999-0000-4000-8000-0000000003f2'),
  ('m3', '99999999-0000-4000-8000-0000000003f3'), ('mD', '99999999-0000-4000-8000-0000000003fe');
create temp table results (n serial, name text, ok boolean, seen text);
create function pg_temp.v(p text) returns uuid language sql as $$ select v from sim where k = p $$;
create function pg_temp.val(p_sql text) returns text language plpgsql as $$
declare v text;
begin
  execute p_sql into v;
  return v;
exception when others then
  return sqlstate;
end
$$;
create function pg_temp.as_role(p_user text, p_org text, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.v(p_user), 'role', 'authenticated')::text, true),
          set_config('request.jwt.claim.sub', pg_temp.v(p_user)::text, true),
          set_config('request.headers', json_build_object('x-foldy-org', pg_temp.v(p_org))::text, true);
  set local role authenticated;
  v := pg_temp.val(p_sql);
  reset role;
  return v;
end $$;
create function pg_temp.as_anon(p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true), set_config('request.jwt.claim.sub', '', true), set_config('request.headers', '{}', true);
  set local role anon;
  v := pg_temp.val(p_sql);
  reset role;
  return v;
end $$;
create function pg_temp.expect(p_name text, p_seen text, p_want text) returns void language sql as $$
  insert into results (name, ok, seen) values (p_name, p_seen is not distinct from p_want, p_seen);
$$;
create function pg_temp.mode(p_org text, p_topic text, p_mode text, p_at timestamptz default now()) returns text language sql as $$
  select public.ai_auto_set_topic_mode(pg_temp.v(p_org), p_topic, p_mode, pg_temp.v('adminC'), p_at, 90) $$;
create function pg_temp.pol(p_org text, p_topic text) returns text language sql as $$
  select mode || '/' || coalesce(auto_stopped_reason, '-') || '/' || (auto_stopped_at is not null) from public.ai_auto_policies
   where organization_id = pg_temp.v(p_org) and topic_key = p_topic and building_id is null and channel is null $$;
create function pg_temp.reply(p_message text) returns uuid language sql as $$ select id from public.ai_auto_replies where guest_message_id = pg_temp.v(p_message) $$;
create function pg_temp.st(p_message text) returns text language sql as $$
  select status || '/' || mode || '/' || (send_at is not null) || '/' || array_to_string(reason_codes, ',') from public.ai_auto_replies where guest_message_id = pg_temp.v(p_message) $$;
create function pg_temp.enq(p_org text, p_message text, p_path text, p_actor text) returns text language sql as $$
  select result from public.ai_auto_reply_enqueue(pg_temp.v(p_org), pg_temp.reply(p_message), 'answer body', 'AI notice', now(), p_path, pg_temp.v(p_actor), true) $$;
create function pg_temp.dropped(p_org text) returns text language sql as $$
  select count(*)::text from public.ai_auto_reply_drop_stale(pg_temp.v(p_org), (select array_agg(id) from public.guest_message_outbox where organization_id = pg_temp.v(p_org)), now(), true) $$;
create function pg_temp.agree(p_org text, p_version text default 'v1') returns void language sql as $$
  insert into public.ai_consents (organization_id, kind, text_version, signed_by) values (pg_temp.v(p_org), 'auto_send_terms', p_version, pg_temp.v('adminC')) $$;
create function pg_temp.revoke_sql(p_org text, p_kind text) returns text language sql as $$
  select format('select changed || %L || deleted_pairs || %L || deleted_candidates from public.ai_consent_revoke(%L, %L)', '/', '/', pg_temp.v(p_org), p_kind) $$;

insert into public.organizations (id, name, timezone, currency_code, country_code, default_locale) values
  (pg_temp.v('orgC'), 'sim consent C', 'Pacific/Auckland', 'NZD', 'NZ', 'en'),
  (pg_temp.v('orgD'), 'sim consent D', 'America/Los_Angeles', 'USD', 'US', 'en');
insert into auth.users (id, instance_id, aud, role, email)
select v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sim-consent-' || k || '@example.invalid'
  from sim where k in ('adminC', 'managerC', 'staffC', 'adminD');
insert into public.profiles (id, name, phone_number)
select v, k, '+0-000-consent-' || k from sim where k in ('adminC', 'managerC', 'staffC', 'adminD') on conflict (id) do nothing;
insert into public.memberships (organization_id, user_id, role, status, tier) values
  (pg_temp.v('orgC'), pg_temp.v('adminC'), 'owner', 'active', 'admin'),
  (pg_temp.v('orgC'), pg_temp.v('managerC'), 'cs_staff', 'active', 'manager'),
  (pg_temp.v('orgC'), pg_temp.v('staffC'), 'staff', 'active', 'staff'),
  (pg_temp.v('orgD'), pg_temp.v('adminD'), 'owner', 'active', 'admin');

-- ── 권한 · 스키마 ────────────────────────────────────────────────────────────────
select pg_temp.expect('자동 응답 함수 4개: 로그인 · 익명 실행 권한 없음, service_role 있음', (
  select count(*) || '/' || count(*) filter (where has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE')) || '/' || count(*) filter (where has_function_privilege('service_role', p.oid, 'EXECUTE'))
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('ai_auto_set_topic_mode', 'ai_auto_set_staff_only', 'ai_auto_reply_enqueue', 'ai_auto_reply_drop_stale')), '4/0/4');
select pg_temp.expect('거두기 함수: 익명 없음 · 로그인 있음', has_function_privilege('anon', 'public.ai_consent_revoke(uuid, text)', 'EXECUTE') || '/' || has_function_privilege('authenticated', 'public.ai_consent_revoke(uuid, text)', 'EXECUTE'), 'false/true');
select pg_temp.expect('다섯 함수: search_path 고정 · security definer', (
  select count(*)::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef and p.proconfig = array['search_path=""']
     and p.proname in ('ai_auto_set_topic_mode', 'ai_auto_set_staff_only', 'ai_auto_reply_enqueue', 'ai_auto_reply_drop_stale', 'ai_consent_revoke')), '5');

-- ── 자료 ───────────────────────────────────────────────────────────────────────
insert into public.ai_org_settings (organization_id, enabled, setup_completed_at, auto_started_at) values
  (pg_temp.v('orgC'), true, now(), now() - interval '1 hour'), (pg_temp.v('orgD'), true, now(), now() - interval '1 hour');
insert into public.knowledge_items (organization_id, topic_key, scope, status, audience, source)
select pg_temp.v(o), t, 'org', 'approved', 'booked', 'manual' from unnest(array['orgC', 'orgD']) o, unnest(array['parking', 'wifi']) t;
insert into public.guest_conversations (id, organization_id, provider, provider_booking_id)
select v, pg_temp.v(case when k = 'convD' then 'orgD' else 'orgC' end), 'beds24', 'sim-consent-' || k from sim where k like 'conv%';
insert into public.guest_messages (id, organization_id, conversation_id, provider, direction, body, sent_at) values
  (pg_temp.v('m1'), pg_temp.v('orgC'), pg_temp.v('conv1'), 'beds24', 'guest', 'q1', now() - interval '10 minutes'),
  (pg_temp.v('m2'), pg_temp.v('orgC'), pg_temp.v('conv2'), 'beds24', 'guest', 'q2', now() - interval '10 minutes'),
  (pg_temp.v('m3'), pg_temp.v('orgC'), pg_temp.v('conv3'), 'beds24', 'guest', 'q3', now() - interval '10 minutes'),
  (pg_temp.v('mD'), pg_temp.v('orgD'), pg_temp.v('convD'), 'beds24', 'guest', 'qD', now() - interval '10 minutes');
-- 켤 때 숫자 기준은 이 시험이 보는 것이 아니다 — 방금 끈 주제(실행 취소 길)로 두어 지나가게 한다.
insert into public.ai_auto_policies (organization_id, topic_key, mode, auto_off_at)
select pg_temp.v(o), t, 'draft', now() - interval '1 minute' from unnest(array['orgC', 'orgD']) o, unnest(array['parking', 'wifi']) t;

select pg_temp.expect('멈춘 때만 · 이유만 · 모르는 이유 = 23514', (
  select string_agg(pg_temp.val(format('update public.ai_auto_policies set %s where organization_id = %L returning 1', x, pg_temp.v('orgC'))), '/' order by n)
    from unnest(array['auto_stopped_at = now()', $q$auto_stopped_reason = 'low_match'$q$, $q$auto_stopped_at = now(), auto_stopped_reason = 'nope'$q$]) with ordinality t(x, n)), '23514/23514/23514');

-- ── 켜기 ───────────────────────────────────────────────────────────────────────
select pg_temp.expect('해외 처리 동의도 없으면 그 이유가 먼저 = ai_off', pg_temp.mode('orgC', 'parking', 'auto'), 'ai_off');
insert into public.ai_consents (organization_id, kind, text_version, signed_by) values
  (pg_temp.v('orgC'), 'overseas_processing', 'v1', pg_temp.v('adminC')), (pg_temp.v('orgC'), 'past_conversation_use', 'v1', pg_temp.v('adminC')),
  (pg_temp.v('orgD'), 'overseas_processing', 'v1', pg_temp.v('adminD')), (pg_temp.v('orgD'), 'past_conversation_use', 'v1', pg_temp.v('adminD'));
select pg_temp.expect('승인된 답이 없는 주제 = not_ready(동의보다 먼저)', pg_temp.mode('orgC', 'trash', 'auto'), 'not_ready');
select pg_temp.expect('자동 발송 동의 없음 = consent_required(되돌리기 길이어도)', pg_temp.mode('orgC', 'parking', 'auto'), 'consent_required');
select pg_temp.expect('→ 방식은 그대로', pg_temp.pol('orgC', 'parking'), 'draft/-/false');
select pg_temp.expect('직원 확인 · 초안 · 끄기는 동의 없이 된다', pg_temp.mode('orgC', 'wifi', 'confirm') || '/' || pg_temp.mode('orgC', 'wifi', 'off') || '/' || pg_temp.mode('orgC', 'wifi', 'draft'), 'ok/ok/ok');
select pg_temp.agree('orgD');
select pg_temp.expect('다른 회사의 동의로는 켤 수 없다', pg_temp.mode('orgC', 'parking', 'auto'), 'consent_required');
select pg_temp.agree('orgC', 'old-version');
select pg_temp.expect('옛 판 동의도 통과', pg_temp.mode('orgC', 'parking', 'auto'), 'ok');

-- ── 멈춘 이유 ────────────────────────────────────────────────────────────────────
create function pg_temp.stop(p_topic text) returns void language sql as $$
  update public.ai_auto_policies set mode = 'confirm', auto_stopped_at = now(), auto_stopped_reason = 'low_match' where organization_id = pg_temp.v('orgC') and topic_key = p_topic $$;
select pg_temp.stop('parking');
select pg_temp.expect('품질 확인이 내림', pg_temp.pol('orgC', 'parking'), 'confirm/low_match/true');
select pg_temp.expect('사람이 같은 방식(직원 확인)으로 다시 정해도 지워진다', pg_temp.mode('orgC', 'parking', 'confirm'), 'ok');
select pg_temp.expect('→', pg_temp.pol('orgC', 'parking'), 'confirm/-/false');
select pg_temp.stop('parking');
select pg_temp.expect('항상 직원으로 정함', public.ai_auto_set_staff_only(pg_temp.v('orgC'), 'parking', true, '{"en":"Parking"}', pg_temp.v('adminC')), 'ok');
select pg_temp.expect('→ 초안 · 이유 지움', pg_temp.pol('orgC', 'parking'), 'draft/-/false');
select pg_temp.expect('항상 직원 풀기', public.ai_auto_set_staff_only(pg_temp.v('orgC'), 'parking', false, null, pg_temp.v('adminC')), 'ok');

-- ── 큐에 넣기 · 보내기 직전 ─────────────────────────────────────────────────────────
update public.ai_auto_policies set mode = 'auto' where organization_id = pg_temp.v('orgC') and topic_key = 'parking';
update public.ai_auto_policies set mode = 'auto' where organization_id = pg_temp.v('orgD') and topic_key = 'parking';
insert into public.ai_auto_policies (organization_id, topic_key, channel, mode) values (pg_temp.v('orgC'), 'parking', 'airbnb', 'auto');
insert into public.ai_auto_replies (organization_id, conversation_id, guest_message_id, guest_sent_at, status, mode, body, body_lang, topic_key, send_at)
select pg_temp.v(o), pg_temp.v(c), pg_temp.v(m), now() - interval '10 minutes', 'waiting', 'auto', 'stored', 'en', 'parking', now() - interval '1 minute'
  from (values ('orgC', 'conv1', 'm1'), ('orgC', 'conv2', 'm2'), ('orgC', 'conv3', 'm3'), ('orgD', 'convD', 'mD')) t(o, c, m);
select pg_temp.expect('동의 있음 → 큐에 넣는다', pg_temp.enq('orgC', 'm1', 'auto', null), 'ok');
select pg_temp.expect('넣는 동안 동의 잠금(shared)을 쥔다 — 거두기는 기다린다', (
  select (count(*) > 0)::text from pg_locks where locktype = 'advisory' and pid = pg_backend_pid() and mode = 'ShareLock' and granted
     and ((classid::bigint << 32) | objid::bigint) = hashtextextended('ai_consent:' || pg_temp.v('orgC')::text, 0)), 'true');
update public.guest_message_outbox set status = 'sending' where organization_id = pg_temp.v('orgC');
select pg_temp.expect('재확인: 동의 있음 → 버리지 않는다', pg_temp.dropped('orgC'), '0');

-- ── 거두기: 권한 ───────────────────────────────────────────────────────────────────
insert into public.ai_import_jobs (organization_id, kind, status, range_from, range_to) values (pg_temp.v('orgC'), 'past_conversations', 'running', current_date - 30, current_date);
insert into public.knowledge_candidates (organization_id, source, status, topic_key, draft_body) values (pg_temp.v('orgC'), 'past_conversation', 'pending', 'wifi', '{"question":"q","count":2}');
select pg_temp.expect('거두기 — 매니저 · 스태프 · 다른 회사 어드민 · 익명 = 42501', pg_temp.as_role('managerC', 'orgC', pg_temp.revoke_sql('orgC', 'auto_send_terms'))
  || '/' || pg_temp.as_role('staffC', 'orgC', pg_temp.revoke_sql('orgC', 'auto_send_terms')) || '/' || pg_temp.as_role('adminD', 'orgD', pg_temp.revoke_sql('orgC', 'auto_send_terms'))
  || '/' || pg_temp.as_role('adminD', 'orgC', pg_temp.revoke_sql('orgC', 'auto_send_terms')) || '/' || pg_temp.as_anon(pg_temp.revoke_sql('orgC', 'auto_send_terms')), '42501/42501/42501/42501/42501');
select pg_temp.expect('모르는 종류 = 22023', pg_temp.as_role('adminC', 'orgC', pg_temp.revoke_sql('orgC', 'nope')), '22023');
select pg_temp.expect('거절된 뒤 그대로', pg_temp.pol('orgC', 'parking') || ' ' || pg_temp.st('m2'), 'auto/-/false waiting/auto/true/');

-- ── 거두기 ─────────────────────────────────────────────────────────────────────────
select pg_temp.expect('어드민이 거둔다 — 지운 자료 0', pg_temp.as_role('adminC', 'orgC', pg_temp.revoke_sql('orgC', 'auto_send_terms')), 'true/0/0');
select pg_temp.expect('→ 자동 발송 주제가 모두(채널 줄 포함) 직원 확인', (select string_agg(coalesce(channel, 'all') || ':' || mode, ',' order by channel nulls first) from public.ai_auto_policies where organization_id = pg_temp.v('orgC') and topic_key = 'parking'), 'all:confirm,airbnb:confirm');
select pg_temp.expect('→ 정한 사람 = 거둔 사람 · 멈춘 이유는 남기지 않는다', (select bool_and(enabled_by = pg_temp.v('adminC') and auto_stopped_at is null)::text from public.ai_auto_policies where organization_id = pg_temp.v('orgC') and topic_key = 'parking'), 'true');
select pg_temp.expect('→ 다른 방식의 주제는 그대로', pg_temp.pol('orgC', 'wifi'), 'draft/-/false');
select pg_temp.expect('→ 기다리던 답 = 직원 확인 · 보낼 시각 없음', pg_temp.st('m2') || ' ' || pg_temp.st('m3'), 'confirm/confirm/false/consent_required confirm/confirm/false/consent_required');
select pg_temp.expect('→ 회사 AI 는 멈추지 않는다 · 다른 두 동의도 그대로', (select (enabled and paused_at is null and auto_started_at is not null)::text from public.ai_org_settings where organization_id = pg_temp.v('orgC'))
  || '/' || (select count(*) from public.ai_consents where organization_id = pg_temp.v('orgC') and revoked_at is null), 'true/2');
select pg_temp.expect('→ 가져오기 · 지난 대화 후보는 그대로', (select string_agg(status, ',' order by status) from public.ai_import_jobs where organization_id = pg_temp.v('orgC'))
  || '/' || (select draft_body ->> 'count' from public.knowledge_candidates where organization_id = pg_temp.v('orgC')), 'running/2');
select pg_temp.expect('→ 다른 회사는 그대로', pg_temp.pol('orgD', 'parking') || ' ' || pg_temp.st('mD') || ' ' || (select count(*) from public.ai_consents where organization_id = pg_temp.v('orgD') and revoked_at is null), 'auto/-/false waiting/auto/true/ 3');
select pg_temp.expect('두 번째 거두기 = 바뀐 것 없음', pg_temp.as_role('adminC', 'orgC', pg_temp.revoke_sql('orgC', 'auto_send_terms')), 'false/0/0');

-- ── 거둔 뒤 ────────────────────────────────────────────────────────────────────────
select pg_temp.expect('이미 큐에서 잡힌 답도 보내기 직전에 버린다', pg_temp.dropped('orgC'), '1');
select pg_temp.expect('→ ai_consent_required · 대기 메시지 삭제', (select status || '/' || error_code from public.guest_message_outbox where organization_id = pg_temp.v('orgC'))
  || '/' || (select count(*) from public.guest_messages where organization_id = pg_temp.v('orgC') and direction = 'host') || '/' || split_part(pg_temp.st('m1'), '/', 1), 'cancelled/ai_consent_required/0/skipped');
update public.ai_auto_replies set status = 'waiting', mode = 'auto', send_at = now() - interval '1 minute', reason_codes = '{}' where guest_message_id = pg_temp.v('m3');
select pg_temp.expect('거둔 뒤 늦게 만들어진 대기 답: AI 길 · 직원의 「지금 보내기」 모두 막힘', pg_temp.enq('orgC', 'm3', 'auto', null) || '/' || pg_temp.enq('orgC', 'm3', 'auto', 'managerC'), 'consent_required/consent_required');
select pg_temp.expect('→ 줄은 그대로 · 새 큐 줄 없음', pg_temp.st('m3') || ' ' || (select count(*) from public.guest_message_outbox where organization_id = pg_temp.v('orgC')), 'waiting/auto/true/ 1');
select pg_temp.expect('직원 확인 후 발송은 동의와 상관없다', pg_temp.enq('orgC', 'm2', 'staff', 'managerC'), 'ok');
select pg_temp.expect('다시 켜기 = consent_required', pg_temp.mode('orgC', 'parking', 'auto'), 'consent_required');
select pg_temp.agree('orgC');
select pg_temp.expect('다시 동의해도 저절로 켜지지 않는다', pg_temp.pol('orgC', 'parking'), 'confirm/-/false');
select pg_temp.expect('다시 동의한 뒤 10분 안에는 바로 켤 수 있다', pg_temp.mode('orgC', 'parking', 'auto'), 'ok');

-- ── 다른 두 동의 거두기는 예전 그대로 ────────────────────────────────────────────────
select pg_temp.expect('지난 대화 동의: 후보 1개 지움 · 그 가져오기만 취소 · 자동 발송 주제는 그대로', pg_temp.as_role('adminC', 'orgC', pg_temp.revoke_sql('orgC', 'past_conversation_use')), 'true/0/1');
select pg_temp.expect('→', (select string_agg(kind || ':' || status, ',' order by kind) from public.ai_import_jobs where organization_id = pg_temp.v('orgC')) || '/' || pg_temp.pol('orgC', 'parking'), 'past_conversations:cancelled/auto/-/false');
insert into public.ai_import_jobs (organization_id, kind, status, trigger, run_date) values (pg_temp.v('orgC'), 'beds24_import', 'queued', 'daily', current_date);
select pg_temp.expect('해외 처리 동의: 회사 AI 멈춤 · 가져오기 취소', pg_temp.as_role('adminC', 'orgC', pg_temp.revoke_sql('orgC', 'overseas_processing')), 'true/0/0');
select pg_temp.expect('→', (select (paused_at is not null)::text from public.ai_org_settings where organization_id = pg_temp.v('orgC')) || '/' || (select string_agg(distinct status, ',') from public.ai_import_jobs where organization_id = pg_temp.v('orgC')), 'true/cancelled');

select name, case when ok then 'PASS' else 'FAIL' end, seen from results order by n;
select 'TOTAL', count(*) filter (where ok) || ' pass', count(*) filter (where not ok) || ' fail' from results;
rollback;
