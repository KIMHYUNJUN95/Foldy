-- 묶음 G-2 「AI 자동 응답 — 비교와 발송」 시험 — **로컬 DB 전용**(쓰고 마지막에 rollback). 운영에서 돌리지 않는다.
-- 먼저: supabase/migrations/202702080101 · 202702080102 가 적용돼 있어야 한다.
-- 돌리기: docker exec -i supabase_db_local-sb psql -U postgres -At < scripts/dev/ai-auto-reply-run-role-sim.sql
-- 줄마다 「이름 | PASS/FAIL | 본 값」. 마지막 줄 = 합계(FAIL 0 이어야 함). docs/product/51d §5.
-- 한 문장 안의 하위 질의는 그 문장이 시작할 때의 자료를 본다 — 함수가 쓴 결과는 **다음 문장**에서 확인한다.
-- 새 회사 둘(orgC · orgD)과 사람들을 rollback 안에서 만든다. 있는 회사 자료는 건드리지 않는다. cron 함수는 부르지 않는다(외부 호출 없음).
\set ON_ERROR_STOP on
begin;

create temp table sim (k text primary key, v uuid);
insert into sim values
  ('orgC', '99999999-0000-4000-8000-0000000001a0'), ('orgD', '99999999-0000-4000-8000-0000000001b0'),
  ('adminC', '99999999-0000-4000-8000-0000000001a1'), ('managerC', '99999999-0000-4000-8000-0000000001a2'),
  ('staffC', '99999999-0000-4000-8000-0000000001a3'), ('adminD', '99999999-0000-4000-8000-0000000001b1'),
  ('conv1', '99999999-0000-4000-8000-0000000001e1'), ('conv2', '99999999-0000-4000-8000-0000000001e2'),
  ('conv3', '99999999-0000-4000-8000-0000000001e3'), ('conv4', '99999999-0000-4000-8000-0000000001e4'),
  ('conv5', '99999999-0000-4000-8000-0000000001e5'), ('convD', '99999999-0000-4000-8000-0000000001ee'),
  ('m1', '99999999-0000-4000-8000-0000000001f1'), ('m2', '99999999-0000-4000-8000-0000000001f2'),
  ('m3', '99999999-0000-4000-8000-0000000001f3'), ('m4', '99999999-0000-4000-8000-0000000001f4'),
  ('m5', '99999999-0000-4000-8000-0000000001f5'), ('mOld', '99999999-0000-4000-8000-0000000001f6'),
  ('mD', '99999999-0000-4000-8000-0000000001fe');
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
create function pg_temp.val(p_sql text) returns text language plpgsql as $$
declare v text;
begin
  execute p_sql into v;
  return v;
exception when others then
  return sqlstate;
end
$$;
create function pg_temp.expect(p_name text, p_seen text, p_want text) returns void language sql as $$
  insert into results (name, ok, seen) values (p_name, p_seen is not distinct from p_want, p_seen);
$$;
-- 답 줄 = 그 고객 글의 줄.
create function pg_temp.reply(p_message text) returns uuid language sql as $$ select id from public.ai_auto_replies where guest_message_id = pg_temp.v(p_message) $$;
create function pg_temp.st(p_message text) returns text language sql as $$
  select status || coalesce('/' || nullif(array_to_string(reason_codes, ','), ''), '') from public.ai_auto_replies where guest_message_id = pg_temp.v(p_message) $$;
-- 큐 넣기 결과 한 글자.
create function pg_temp.enq(p_org text, p_message text, p_path text, p_actor text, p_enabled boolean, p_now timestamptz default now(), p_disclosure text default 'AI notice') returns text language sql as $$
  select result from public.ai_auto_reply_enqueue(pg_temp.v(p_org), pg_temp.reply(p_message), 'answer body', p_disclosure, p_now, p_path, pg_temp.v(p_actor), p_enabled) $$;

insert into public.organizations (id, name, timezone, currency_code, country_code, default_locale) values
  (pg_temp.v('orgC'), 'sim run C', 'Pacific/Auckland', 'NZD', 'NZ', 'en'),
  (pg_temp.v('orgD'), 'sim run D', 'America/Los_Angeles', 'USD', 'US', 'en');
insert into auth.users (id, instance_id, aud, role, email)
select v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sim-run-' || k || '@example.invalid'
  from sim where k in ('adminC', 'managerC', 'staffC', 'adminD');
insert into public.profiles (id, name, phone_number)
select v, k, '+0-000-run-' || k from sim where k in ('adminC', 'managerC', 'staffC', 'adminD') on conflict (id) do nothing;
insert into public.memberships (organization_id, user_id, role, status, tier) values
  (pg_temp.v('orgC'), pg_temp.v('adminC'), 'owner', 'active', 'admin'),
  (pg_temp.v('orgC'), pg_temp.v('managerC'), 'cs_staff', 'active', 'manager'),
  (pg_temp.v('orgC'), pg_temp.v('staffC'), 'staff', 'active', 'staff'),
  (pg_temp.v('orgD'), pg_temp.v('adminD'), 'owner', 'active', 'admin');

-- ── 스키마 · 권한 ────────────────────────────────────────────────────────────────
select pg_temp.expect('RLS 켜짐', (select relrowsecurity::text from pg_class where oid = 'public.ai_auto_replies'::regclass), 'true');
select pg_temp.expect('표: anon 권한 없음 · authenticated 는 읽기만', (
  select coalesce(string_agg(r || '.' || p, ' ' order by r, p), '') from unnest(array['anon', 'authenticated']) r,
    unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
   where has_table_privilege(r, 'public.ai_auto_replies', p)), 'authenticated.SELECT');
select pg_temp.expect('함수 10개 + cron: anon · authenticated · public 실행 권한 없음', (
  select count(*) || '/' || count(*) filter (where has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))
    from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'ai\_auto\_reply\_%' or p.proname = 'guest_messages_cron_fire')), '11/0');
select pg_temp.expect('함수: search_path 고정', (
  select count(*)::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'ai\_auto\_reply\_%'
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')), '0');
select pg_temp.expect('비교 결과 판정 칸 = null 허용', (select is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'ai_auto_samples' and column_name = 'verdict'), 'YES');
select pg_temp.expect('cron: 모르는 종류 = invalid_kind', public.guest_messages_cron_fire('nope'), 'invalid_kind');

-- ── 자료 ───────────────────────────────────────────────────────────────────────
set local role service_role;
insert into public.ai_org_settings (organization_id, enabled) values (pg_temp.v('orgC'), true), (pg_temp.v('orgD'), true);
insert into public.guest_conversations (id, organization_id, provider, provider_booking_id)
select v, pg_temp.v(case when k = 'convD' then 'orgD' else 'orgC' end), 'beds24', 'sim-run-' || k from sim where k like 'conv%';
insert into public.guest_messages (id, organization_id, conversation_id, provider, direction, body, sent_at) values
  (pg_temp.v('mOld'), pg_temp.v('orgC'), pg_temp.v('conv5'), 'beds24', 'guest', 'old', now() - interval '3 hours'),
  (pg_temp.v('m1'), pg_temp.v('orgC'), pg_temp.v('conv1'), 'beds24', 'guest', 'q1', now() - interval '10 minutes'),
  (pg_temp.v('m2'), pg_temp.v('orgC'), pg_temp.v('conv2'), 'beds24', 'guest', 'q2', now() - interval '10 minutes'),
  (pg_temp.v('m3'), pg_temp.v('orgC'), pg_temp.v('conv3'), 'beds24', 'guest', 'q3', now() - interval '10 minutes'),
  (pg_temp.v('m4'), pg_temp.v('orgC'), pg_temp.v('conv4'), 'beds24', 'guest', 'q4', now() - interval '10 seconds'),
  (pg_temp.v('mD'), pg_temp.v('orgD'), pg_temp.v('convD'), 'beds24', 'guest', 'qD', now() - interval '10 minutes');

-- ── 찾기 ───────────────────────────────────────────────────────────────────────
select pg_temp.expect('시작 전: 찾기 = 0(줄을 만들지 않는다)', public.ai_auto_reply_find_new(pg_temp.v('orgC'), now())::text, '0');
update public.ai_org_settings set auto_started_at = now() - interval '1 hour' where organization_id in (pg_temp.v('orgC'), pg_temp.v('orgD'));
select pg_temp.expect('시작 뒤: 시작 뒤에 온 조용한 글 3개만(시작 전 글 · 방금 온 글 제외)', public.ai_auto_reply_find_new(pg_temp.v('orgC'), now())::text, '3');
select pg_temp.expect('찾은 줄: 우리 회사 3줄 new, 다른 회사 0줄', (select count(*) filter (where organization_id = pg_temp.v('orgC') and status = 'new') || '/' || count(*) filter (where organization_id = pg_temp.v('orgD'))
  from public.ai_auto_replies where organization_id in (pg_temp.v('orgC'), pg_temp.v('orgD'))), '3/0');
select pg_temp.expect('찾기 다시 = 0(고객 글당 한 줄)', public.ai_auto_reply_find_new(pg_temp.v('orgC'), now())::text, '0');
select pg_temp.expect('같은 고객 글 두 줄 = 23505', pg_temp.val(format($q$insert into public.ai_auto_replies (organization_id, conversation_id, guest_message_id, guest_sent_at) values (%L, %L, %L, now()) returning 1$q$, pg_temp.v('orgC'), pg_temp.v('conv1'), pg_temp.v('m1'))), '23505');
select pg_temp.expect('다른 회사의 대화 · 고객 글로 줄 만들기 = 23503', pg_temp.val(format($q$insert into public.ai_auto_replies (organization_id, conversation_id, guest_message_id, guest_sent_at) values (%L, %L, %L, now()) returning 1$q$, pg_temp.v('orgD'), pg_temp.v('conv5'), pg_temp.v('mOld'))), '23503');
select pg_temp.expect('모르는 상태 = 23514', pg_temp.val(format($q$update public.ai_auto_replies set status = 'nope' where organization_id = %L returning 1$q$, pg_temp.v('orgC'))), '23514');

select pg_temp.expect('돌 회사 목록: 시작한 두 회사가 들어 있다', (select (pg_temp.v('orgC') = any (x) and pg_temp.v('orgD') = any (x))::text from public.ai_auto_reply_started_orgs() x), 'true');
update public.organizations set status = 'suspended' where id = pg_temp.v('orgD');
update public.ai_org_settings set auto_started_at = null where organization_id = pg_temp.v('orgC');
select pg_temp.expect('돌 회사 목록: 시작 전 회사 · 멈춘 회사는 빠진다', (select (pg_temp.v('orgC') = any (x) or pg_temp.v('orgD') = any (x))::text from public.ai_auto_reply_started_orgs() x), 'false');
update public.organizations set status = 'active' where id = pg_temp.v('orgD');
update public.ai_org_settings set auto_started_at = now() - interval '1 hour' where organization_id = pg_temp.v('orgC');

-- ── 잡기 ───────────────────────────────────────────────────────────────────────
select pg_temp.expect('잡기: 한도 2 → 2줄', (select count(*)::text from public.ai_auto_reply_claim(pg_temp.v('orgC'), now(), 2)), '2');
select pg_temp.expect('잡기 다시: 남은 1줄만(잡힌 줄은 다시 안 준다)', (select count(*)::text from public.ai_auto_reply_claim(pg_temp.v('orgC'), now(), 5)), '1');
select pg_temp.expect('잡기 또: 0줄', (select count(*)::text from public.ai_auto_reply_claim(pg_temp.v('orgC'), now(), 5)), '0');
select pg_temp.expect('다른 회사가 잡기: 0줄', (select count(*)::text from public.ai_auto_reply_claim(pg_temp.v('orgD'), now(), 5)), '0');
select pg_temp.expect('잡힌 줄: picked · 1번', (select string_agg(distinct status || '/' || attempts, ' ') from public.ai_auto_replies where organization_id = pg_temp.v('orgC')), 'picked/1');
select pg_temp.expect('멈춘 줄: 10분 뒤 다시 잡는다(2번째)', (select count(*) || '/' || max(attempts) from public.ai_auto_reply_claim(pg_temp.v('orgC'), now() + interval '11 minutes', 5)), '3/2');
select pg_temp.expect('3번째', (select count(*) || '/' || max(attempts) from public.ai_auto_reply_claim(pg_temp.v('orgC'), now() + interval '22 minutes', 5)), '3/3');
select pg_temp.expect('4번째는 주지 않는다', (select count(*)::text from public.ai_auto_reply_claim(pg_temp.v('orgC'), now() + interval '33 minutes', 5)), '0');
select pg_temp.expect('세 번 뒤 = gave_up(이유 failed)', (select string_agg(distinct status || '/' || array_to_string(reason_codes, ','), ' ') from public.ai_auto_replies where organization_id = pg_temp.v('orgC')), 'gave_up/failed');

-- ── 큐 넣기(자동 길) ────────────────────────────────────────────────────────────
-- 자동 발송 동의(202702110101) — 동의 자체의 시험은 ai-auto-send-consent-role-sim.sql.
insert into public.ai_consents (organization_id, kind, text_version, signed_by) values (pg_temp.v('orgC'), 'auto_send_terms', 'sim', pg_temp.v('adminC'));
update public.ai_auto_replies set status = 'waiting', mode = 'auto', body = 'stored {wifi}', body_lang = 'en', topic_key = 'wifi', send_at = now() - interval '1 minute', attempts = 1, reason_codes = '{}'
 where organization_id = pg_temp.v('orgC');
select pg_temp.expect('스위치 꺼짐 = switch_off', pg_temp.enq('orgC', 'm1', 'auto', null, false), 'switch_off');
select pg_temp.expect('다른 회사 id 로 = not_found', pg_temp.enq('orgD', 'm1', 'auto', null, true), 'not_found');
update public.ai_org_settings set enabled = false where organization_id = pg_temp.v('orgC');
select pg_temp.expect('회사 AI 꺼짐 = ai_off', pg_temp.enq('orgC', 'm1', 'auto', null, true), 'ai_off');
update public.ai_org_settings set enabled = true, auto_paused_at = now() where organization_id = pg_temp.v('orgC');
select pg_temp.expect('모두 멈춤 = auto_paused', pg_temp.enq('orgC', 'm1', 'auto', null, true), 'auto_paused');
update public.ai_org_settings set auto_paused_at = null where organization_id = pg_temp.v('orgC');
update public.guest_conversations set ai_paused_until = now() + interval '1 hour' where id = pg_temp.v('conv1');
select pg_temp.expect('대화 멈춤 = conversation_paused', pg_temp.enq('orgC', 'm1', 'auto', null, true), 'conversation_paused');
update public.guest_conversations set ai_paused_until = null where id = pg_temp.v('conv1');
select pg_temp.expect('보낼 시각 전 = not_due', pg_temp.enq('orgC', 'm1', 'auto', null, true, now() - interval '5 minutes'), 'not_due');
select pg_temp.expect('거절된 뒤에도 줄은 그대로 · 큐 0줄', pg_temp.st('m1') || '/' || (select count(*) from public.guest_message_outbox where organization_id = pg_temp.v('orgC')), 'waiting/0');
select pg_temp.expect('보낼 때 = ok', pg_temp.enq('orgC', 'm1', 'auto', null, true), 'ok');
select pg_temp.expect('넣은 뒤: 줄 queued · 큐 kind ai 1줄 · 메시지 ai_auto · 안내 문구 붙음 · 대화에 안내 시각', pg_temp.st('m1')
  || '/' || (select string_agg(kind || ':' || status, ',') from public.guest_message_outbox where conversation_id = pg_temp.v('conv1'))
  || '/' || (select string_agg(origin || ':' || (body = E'AI notice\n\nanswer body') || ':' || (outbox_id is not null), ',') from public.guest_messages where conversation_id = pg_temp.v('conv1') and direction = 'host')
  || '/' || (select (ai_disclosed_at is not null)::text from public.guest_conversations where id = pg_temp.v('conv1')), 'queued/ai:queued/ai_auto:true:true/true');
select pg_temp.expect('두 번째 = already_done(큐 1줄 그대로)', pg_temp.enq('orgC', 'm1', 'auto', null, true) || '/' || (select count(*) from public.guest_message_outbox where conversation_id = pg_temp.v('conv1')), 'already_done/1');

-- 직원이 먼저 답함 · 새 고객 글
insert into public.guest_messages (organization_id, conversation_id, provider, direction, body, sent_at, origin) values (pg_temp.v('orgC'), pg_temp.v('conv2'), 'beds24', 'host', 'staff', now() - interval '2 minutes', 'staff');
select pg_temp.expect('그 글 뒤 직원 답 = staff_replied', pg_temp.enq('orgC', 'm2', 'auto', null, true), 'staff_replied');
select pg_temp.expect('→ 줄 skipped · 큐 0줄', pg_temp.st('m2') || '/' || (select count(*) from public.guest_message_outbox where conversation_id = pg_temp.v('conv2')), 'skipped/staff_replied/0');
insert into public.guest_messages (organization_id, conversation_id, provider, direction, body, sent_at) values (pg_temp.v('orgC'), pg_temp.v('conv3'), 'beds24', 'guest', 'more', now() - interval '2 minutes');
select pg_temp.expect('그 글 뒤 새 고객 글 = new_guest_message(직원이 지금 보내기를 눌러도)', pg_temp.enq('orgC', 'm3', 'auto', 'managerC', true), 'new_guest_message');
select pg_temp.expect('→ 줄 skipped', pg_temp.st('m3'), 'skipped/new_guest_message');
select pg_temp.expect('찾기: 새 글의 줄이 생긴다', public.ai_auto_reply_find_new(pg_temp.v('orgC'), now())::text, '1');

-- ── 큐 넣기(직원 길) · 표본 ───────────────────────────────────────────────────────
select pg_temp.expect('방금 온 글(m4)도 1분 뒤에는 찾는다', public.ai_auto_reply_find_new(pg_temp.v('orgC'), now() + interval '2 minutes')::text, '1');
update public.ai_auto_replies set status = 'confirm', mode = 'confirm', body = 'draft', body_lang = 'en', topic_key = 'wifi' where guest_message_id = pg_temp.v('m4');
select pg_temp.expect('직원 길: 누른 사람 없음 = 22023', pg_temp.val(format($q$select result from public.ai_auto_reply_enqueue(%L, %L, 'x', null, now(), 'staff', null, false)$q$, pg_temp.v('orgC'), pg_temp.reply('m4'))), '22023');
select pg_temp.expect('자동 길로 확인 대기 줄 = already_done', pg_temp.enq('orgC', 'm4', 'auto', null, true), 'already_done');
select pg_temp.expect('직원 길: 스위치와 무관하게 ok', pg_temp.enq('orgC', 'm4', 'staff', 'managerC', false), 'ok');
select pg_temp.expect('→ 줄 confirmed · 큐 kind reply · 메시지 ai_draft(안내 문구 없음) · 누른 사람', pg_temp.st('m4')
  || '/' || (select string_agg(kind, ',') from public.guest_message_outbox where conversation_id = pg_temp.v('conv4'))
  || '/' || (select string_agg(origin || ':' || body, ',') from public.guest_messages where conversation_id = pg_temp.v('conv4') and direction = 'host')
  || '/' || (select (acted_by = pg_temp.v('managerC'))::text from public.ai_auto_replies where guest_message_id = pg_temp.v('m4')), 'confirmed/reply/ai_draft:answer body/true');
select pg_temp.expect('표본: 같음 기록 = true, 다시 = false', public.ai_auto_reply_record_sample(pg_temp.v('orgC'), pg_temp.reply('m4'), 'same', now())::text
  || '/' || public.ai_auto_reply_record_sample(pg_temp.v('orgC'), pg_temp.reply('m4'), 'different', now())::text, 'true/false');
select pg_temp.expect('표본: 판정 없이(AI 가 보낸 답) 기록 · 다른 회사 id 로는 false', public.ai_auto_reply_record_sample(pg_temp.v('orgD'), pg_temp.reply('m1'), null, now())::text
  || '/' || public.ai_auto_reply_record_sample(pg_temp.v('orgC'), pg_temp.reply('m1'), null, now())::text, 'false/true');
select pg_temp.expect('표본 2줄(same · null), 우리 회사만', (select string_agg(coalesce(verdict, 'null'), ',' order by verdict nulls last) from public.ai_auto_samples where organization_id = pg_temp.v('orgC'))
  || '/' || (select count(*) from public.ai_auto_samples where organization_id = pg_temp.v('orgD')), 'same,null/0');
select pg_temp.expect('품질 숫자: 비교 1 · 같음 1 · 보낸 답 포함 2', (select samples || '/' || same_count || '/' || answered from public.ai_auto_quality(pg_temp.v('orgC'), now() - interval '1 day') where topic_key = 'wifi'), '1/1/2');
-- 다시 물음: conv3 에서 같은 주제를 24시간 안에 또 물었다.
update public.ai_auto_replies set topic_key = 'wifi' where conversation_id = pg_temp.v('conv3') and guest_message_id <> pg_temp.v('m3');
select pg_temp.expect('답을 받기 전에 이어 쓴 글은 다시 물음이 아니다', (select sum(public.ai_auto_reply_mark_reask(pg_temp.v('orgC'), r.id))::text from public.ai_auto_replies r where r.conversation_id = pg_temp.v('conv3'))
  || '/' || public.ai_auto_reply_record_sample(pg_temp.v('orgC'), pg_temp.reply('m3'), 'same', now())::text, '0/true');
select pg_temp.expect('→ reasked 아님', (select reasked::text from public.ai_auto_samples where guest_message_id = pg_temp.v('m3')), 'false');
delete from public.ai_auto_samples where guest_message_id = pg_temp.v('m3');
update public.ai_auto_replies set compared_at = null where guest_message_id = pg_temp.v('m3');
insert into public.guest_messages (id, organization_id, conversation_id, provider, direction, body, sent_at)
  select '99999999-0000-4000-8000-0000000001d1', organization_id, conversation_id, 'beds24', 'host', 'answer', guest_sent_at + interval '1 second' from public.ai_auto_replies where guest_message_id = pg_temp.v('m3');
select pg_temp.expect('앞 답의 표본 기록(뒤에 같은 주제 줄이 이미 있음)', public.ai_auto_reply_record_sample(pg_temp.v('orgC'), pg_temp.reply('m3'), 'same', now())::text, 'true');
select pg_temp.expect('→ 처음부터 reasked', (select reasked::text from public.ai_auto_samples where guest_message_id = pg_temp.v('m3')), 'true');
update public.ai_auto_samples set reasked = false where guest_message_id = pg_temp.v('m3');
select pg_temp.expect('다시 물음 표시: 다른 회사 id = 0, 우리 회사 = 1, 또 부르면 0', (select string_agg(public.ai_auto_reply_mark_reask(pg_temp.v(o), r.id)::text, '/' order by n)
  from unnest(array['orgD', 'orgC', 'orgC']) with ordinality as t(o, n), (select id from public.ai_auto_replies where conversation_id = pg_temp.v('conv3') and guest_message_id <> pg_temp.v('m3')) r), '0/1/0');
delete from public.guest_messages where id = '99999999-0000-4000-8000-0000000001d1';

-- ── 글 뒤에 사진만 온 대화 · 끈 주제 되돌리기 (rollback 안에서 새 대화) ─────────────────────
insert into public.guest_conversations (id, organization_id, provider, provider_booking_id) values
  ('99999999-0000-4000-8000-0000000001c1', pg_temp.v('orgC'), 'beds24', 'sim-run-photo'), ('99999999-0000-4000-8000-0000000001c2', pg_temp.v('orgC'), 'beds24', 'sim-run-photo2');
insert into public.guest_messages (id, organization_id, conversation_id, provider, direction, body, sent_at) values
  ('99999999-0000-4000-8000-0000000001b8', pg_temp.v('orgC'), '99999999-0000-4000-8000-0000000001c1', 'beds24', 'guest', 'gas smell', now() - interval '5 minutes'),
  ('99999999-0000-4000-8000-0000000001b9', pg_temp.v('orgC'), '99999999-0000-4000-8000-0000000001c1', 'beds24', 'guest', '', now() - interval '4 minutes'),
  ('99999999-0000-4000-8000-0000000001be', pg_temp.v('orgC'), '99999999-0000-4000-8000-0000000001c1', 'beds24', 'host', 'auto guide', now() - interval '270 seconds'),
  ('99999999-0000-4000-8000-0000000001ba', pg_temp.v('orgC'), '99999999-0000-4000-8000-0000000001c2', 'beds24', 'guest', 'q', now() - interval '5 minutes'),
  ('99999999-0000-4000-8000-0000000001bb', pg_temp.v('orgC'), '99999999-0000-4000-8000-0000000001c2', 'beds24', 'host', 'a', now() - interval '4 minutes'),
  ('99999999-0000-4000-8000-0000000001bc', pg_temp.v('orgC'), '99999999-0000-4000-8000-0000000001c2', 'beds24', 'guest', '', now() - interval '3 minutes');
update public.guest_messages set origin = 'auto_rule' where id = '99999999-0000-4000-8000-0000000001be';
do $$ begin perform public.ai_auto_reply_find_new(pg_temp.v('orgC'), now()); end $$;
select pg_temp.expect('글 + 자동 안내 + 사진만: 찾는다 · 답한 뒤 사진만: 찾지 않는다', (select count(*) filter (where conversation_id = '99999999-0000-4000-8000-0000000001c1') || '/' || count(*) filter (where conversation_id = '99999999-0000-4000-8000-0000000001c2')
  from public.ai_auto_replies where organization_id = pg_temp.v('orgC')), '1/0');
delete from public.guest_conversations where id in ('99999999-0000-4000-8000-0000000001c1', '99999999-0000-4000-8000-0000000001c2');

reset role;
insert into public.ai_consents (organization_id, kind, text_version, signed_by) values (pg_temp.v('orgC'), 'overseas_processing', 'sim', pg_temp.v('adminC'));
insert into public.knowledge_items (organization_id, topic_key, scope, status, audience, source) values (pg_temp.v('orgC'), 'parking', 'org', 'approved', 'booked', 'manual');
insert into public.ai_auto_policies (organization_id, topic_key, mode) values (pg_temp.v('orgC'), 'parking', 'auto');
create function pg_temp.mode(p_mode text, p_at timestamptz) returns text language sql as $$
  select public.ai_auto_set_topic_mode(pg_temp.v('orgC'), 'parking', p_mode, pg_temp.v('adminC'), p_at, 90) $$;
select pg_temp.expect('자동 발송 끄기', pg_temp.mode('draft', now()), 'ok');
select pg_temp.expect('10분 안 되돌리기: 비교가 적어도 다시 켜진다', pg_temp.mode('auto', now() + interval '5 minutes'), 'ok');
select pg_temp.expect('다시 끄기', pg_temp.mode('draft', now()), 'ok');
select pg_temp.expect('10분이 지나면 켤 때 기준', pg_temp.mode('auto', now() + interval '11 minutes'), 'not_ready');
set local role service_role;

-- ── 보내기 직전 재확인 ───────────────────────────────────────────────────────────
update public.guest_message_outbox set status = 'sending' where conversation_id in (pg_temp.v('conv1'), pg_temp.v('conv4'));
create function pg_temp.dropped(p_org text, p_now timestamptz, p_enabled boolean) returns text language sql as $$
  select count(*)::text from public.ai_auto_reply_drop_stale(pg_temp.v(p_org), (select array_agg(id) from public.guest_message_outbox where organization_id = pg_temp.v('orgC')), p_now, p_enabled) $$;
select pg_temp.expect('재확인: 문제 없으면 0줄 · 다른 회사 id 로도 0줄', pg_temp.dropped('orgC', now(), true) || '/' || pg_temp.dropped('orgD', now() + interval '2 hours', false), '0/0');
select pg_temp.expect('재확인: 1시간 넘게 밀림 → AI 줄 1개만 버린다(직원 답 줄은 그대로)', pg_temp.dropped('orgC', now() + interval '61 minutes', true), '1');
select pg_temp.expect('→ 큐 cancelled/ai_stale · 대기 메시지 삭제 · 답 줄 skipped · 안내 시각 되돌림 · 직원 답 줄 sending', (select status || '/' || error_code from public.guest_message_outbox where conversation_id = pg_temp.v('conv1'))
  || '/' || (select count(*) from public.guest_messages where conversation_id = pg_temp.v('conv1') and direction = 'host')
  || '/' || pg_temp.st('m1') || '/' || (select (ai_disclosed_at is null)::text from public.guest_conversations where id = pg_temp.v('conv1'))
  || '/' || (select status from public.guest_message_outbox where conversation_id = pg_temp.v('conv4')), 'cancelled/ai_stale/0/skipped/stale/true/sending');
-- 스위치가 꺼지면 잡힌 AI 줄을 버린다(새 줄로).
update public.ai_auto_replies set status = 'waiting', outbox_id = null, reason_codes = '{}' where guest_message_id = pg_temp.v('m1');
delete from public.guest_message_outbox where conversation_id = pg_temp.v('conv1');
select pg_temp.expect('직원이 지금 보내기로 다시 넣기 = ok', pg_temp.enq('orgC', 'm1', 'auto', 'managerC', true), 'ok');
select pg_temp.expect('→ 안내 문구가 다시 붙는다', (select (ai_disclosed_at is not null)::text from public.guest_conversations where id = pg_temp.v('conv1')), 'true');
update public.guest_message_outbox set status = 'sending' where conversation_id = pg_temp.v('conv1');
select pg_temp.expect('재확인: 스위치 꺼짐 → 버린다', pg_temp.dropped('orgC', now(), false), '1');
select pg_temp.expect('→ ai_switch_off · skipped', (select error_code from public.guest_message_outbox where conversation_id = pg_temp.v('conv1')) || '/' || pg_temp.st('m1'), 'ai_switch_off/skipped/switch_off');
select pg_temp.expect('service_role: truncate 는 못 한다', pg_temp.val('truncate public.ai_auto_replies'), '42501');
reset role;

-- ── 실제 역할로 읽기 · 쓰기 ─────────────────────────────────────────────────────────
update public.ai_auto_replies set status = 'shadow', mode = 'shadow' where guest_message_id = pg_temp.v('m2');
insert into public.ai_auto_replies (organization_id, conversation_id, guest_message_id, guest_sent_at, mode, status, body)
values (pg_temp.v('orgD'), pg_temp.v('convD'), pg_temp.v('mD'), now(), 'auto', 'waiting', 'other company');
create function pg_temp.as_role(p_user text, p_org text, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform pg_temp.sim_as(pg_temp.v(p_user), pg_temp.v(p_org));
  set local role authenticated;
  v := pg_temp.val(p_sql);
  reset role;
  return v;
end $$;
select pg_temp.expect('읽기 — 어드민 · 매니저: 우리 회사의 자동 · 확인 줄만(비교만 · 방식 없는 줄 제외)', pg_temp.as_role('adminC', 'orgC', $q$select count(*) || ':' || string_agg(distinct mode, ',' order by mode) from public.ai_auto_replies$q$)
  || '/' || pg_temp.as_role('managerC', 'orgC', 'select count(*) from public.ai_auto_replies'), '3:auto,confirm/3');
select pg_temp.expect('읽기 — 스태프(보기 권한 없음): 0줄', pg_temp.as_role('staffC', 'orgC', 'select count(*) from public.ai_auto_replies'), '0');
select pg_temp.expect('읽기 — 다른 회사 어드민: 자기 회사 1줄, 회사 헤더를 바꿔도 우리 줄 0', pg_temp.as_role('adminD', 'orgD', 'select count(*) from public.ai_auto_replies') || '/' || pg_temp.as_role('adminD', 'orgC', 'select count(*) from public.ai_auto_replies'), '1/0');
select pg_temp.expect('읽기 — 우리 어드민이 다른 회사를 고르면 0줄', pg_temp.as_role('adminC', 'orgD', 'select count(*) from public.ai_auto_replies'), '0');
select pg_temp.expect('쓰기 — 어드민: 넣기 · 고치기 · 지우기 모두 42501', (
  select string_agg(pg_temp.as_role('adminC', 'orgC', x), '/' order by n) from unnest(array[
    format($q$insert into public.ai_auto_replies (organization_id, conversation_id, guest_message_id, guest_sent_at) values (%L, %L, %L, now()) returning 1$q$, pg_temp.v('orgC'), pg_temp.v('conv5'), pg_temp.v('mOld')),
    $q$update public.ai_auto_replies set status = 'cancelled' returning 1$q$, 'delete from public.ai_auto_replies returning 1'
  ]) with ordinality as t(x, n)), '42501/42501/42501');
select pg_temp.expect('함수 — 어드민이 직접 부르면 모두 42501', (
  select string_agg(pg_temp.as_role('adminC', 'orgC', x), '/' order by n) from unnest(array[
    format('select public.ai_auto_reply_find_new(%L, now())', pg_temp.v('orgD')),
    format('select count(*) from public.ai_auto_reply_claim(%L, now())', pg_temp.v('orgC')),
    format($q$select result from public.ai_auto_reply_enqueue(%L, gen_random_uuid(), 'x', null, now(), 'staff', %L, true)$q$, pg_temp.v('orgC'), pg_temp.v('adminC')),
    format('select count(*) from public.ai_auto_reply_drop_stale(%L, array[]::uuid[], now(), true)', pg_temp.v('orgC')),
    format($q$select public.ai_auto_reply_record_sample(%L, gen_random_uuid(), 'same', now())$q$, pg_temp.v('orgC')),
    format('select public.ai_auto_reply_mark_reask(%L, gen_random_uuid())', pg_temp.v('orgC')),
    $q$select public.guest_messages_cron_fire('ai')$q$, 'select public.ai_auto_reply_started_orgs()'
  ]) with ordinality as t(x, n)), '42501/42501/42501/42501/42501/42501/42501/42501');
create function pg_temp.as_anon(p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true), set_config('request.jwt.claim.sub', '', true), set_config('request.headers', '{}', true);
  set local role anon;
  v := pg_temp.val(p_sql);
  reset role;
  return v;
end $$;
select pg_temp.expect('익명 — 표 읽기 · 쓰기 · 함수 모두 42501', (
  select string_agg(pg_temp.as_anon(x), '/' order by n) from unnest(array[
    'select count(*) from public.ai_auto_replies', $q$update public.ai_auto_replies set status = 'sent' returning 1$q$,
    format('select public.ai_auto_reply_find_new(%L, now())', pg_temp.v('orgC')), format('select count(*) from public.ai_auto_reply_claim(%L, now())', pg_temp.v('orgC'))
  ]) with ordinality as t(x, n)), '42501/42501/42501/42501');

-- ── 비교 잡기 · cron 할 일(같은 기준) ────────────────────────────────────────────
reset role;
insert into sim values ('convX', '99999999-0000-4000-8000-0000000001ea'), ('mX', '99999999-0000-4000-8000-0000000001fa');
insert into public.guest_conversations (id, organization_id, provider, provider_booking_id) values (pg_temp.v('convX'), pg_temp.v('orgD'), 'beds24', 'sim-run-convX');
insert into public.guest_messages (id, organization_id, conversation_id, provider, direction, body, sent_at) values (pg_temp.v('mX'), pg_temp.v('orgD'), pg_temp.v('convX'), 'beds24', 'guest', 'qX', now() - interval '2 hours');
insert into public.ai_auto_replies (organization_id, conversation_id, guest_message_id, guest_sent_at, status, mode, body, topic_key) values (pg_temp.v('orgD'), pg_temp.v('convX'), pg_temp.v('mX'), now() - interval '2 hours', 'shadow', 'shadow', 'x', 'wifi');
create function pg_temp.cmp(p_org text, p_now timestamptz) returns text language sql as $$
  select count(*)::text from public.ai_auto_reply_compare_claim(pg_temp.v(p_org), p_now) c where c.guest_message_id = pg_temp.v('mX') $$;
select pg_temp.expect('비교: 직원 답이 없으면 0줄', pg_temp.cmp('orgD', now()), '0');
select pg_temp.expect('비교: 24시간이 지나면 1줄(표본 없이 닫으려고)', (select public.ai_auto_reply_compare_due(r, now() + interval '23 hours')::text from public.ai_auto_replies r where r.guest_message_id = pg_temp.v('mX')), 'true');
insert into public.guest_messages (organization_id, conversation_id, provider, direction, body, sent_at, origin) values (pg_temp.v('orgD'), pg_temp.v('convX'), 'beds24', 'host', 'auto info', now() - interval '90 minutes', 'auto_rule');
select pg_temp.expect('비교: 자동 안내는 직원 답이 아니다 = 0줄', pg_temp.cmp('orgD', now()), '0');
insert into public.guest_messages (organization_id, conversation_id, provider, direction, body, sent_at, origin) values (pg_temp.v('orgD'), pg_temp.v('convX'), 'beds24', 'host', 'staff', now() - interval '1 hour', 'staff');
select pg_temp.expect('비교: 다른 회사로 잡으면 0줄', pg_temp.cmp('orgC', now()), '0');
select pg_temp.expect('비교: 직원이 답했으면 1줄', pg_temp.cmp('orgD', now()), '1');
select pg_temp.expect('비교: 바로 다시 = 0줄', pg_temp.cmp('orgD', now()), '0');
select pg_temp.expect('비교: 10분 뒤 1줄', pg_temp.cmp('orgD', now() + interval '10 minutes'), '1');
select pg_temp.expect('비교: 그 뒤 10분은 0줄, 20분이면 1줄(점점 길게)', pg_temp.cmp('orgD', now() + interval '20 minutes') || '/' || pg_temp.cmp('orgD', now() + interval '30 minutes'), '0/1');
update public.ai_auto_replies set compared_at = now() where guest_message_id = pg_temp.v('mX');
select pg_temp.expect('비교: 끝난 줄은 0줄', pg_temp.cmp('orgD', now() + interval '10 hours'), '0');

-- ── 지우기 ─────────────────────────────────────────────────────────────────────
select pg_temp.expect('회사 지우기 = ok', pg_temp.val(format('with d as (delete from public.organizations where id = %L returning 1) select count(*) from d', pg_temp.v('orgC'))), '1');
select pg_temp.expect('회사를 지우면 답 줄도 같이, 다른 회사 줄은 그대로', (select count(*) filter (where organization_id = pg_temp.v('orgC')) || '/' || count(*) filter (where organization_id = pg_temp.v('orgD')) from public.ai_auto_replies
  where organization_id in (pg_temp.v('orgC'), pg_temp.v('orgD'))), '0/2');

select name, case when ok then 'PASS' else 'FAIL' end, seen from results order by n;
select 'TOTAL', count(*) filter (where ok) || ' pass', count(*) filter (where not ok) || ' fail' from results;
rollback;
