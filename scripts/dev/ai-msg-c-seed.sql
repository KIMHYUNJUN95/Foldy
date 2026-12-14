-- 묶음 C 「넘긴 일」 대기함 — 로컬 시험 데이터(로컬 Supabase 전용, 운영 DB 에 돌리지 않는다).
-- 회사: Demo Stay(11111111-1111-4111-8111-111111111111)
-- 「나」 = psql 변수 me_email(기본 hana@demo-stay.test — 매니저 단계 · guest_messages.reply 있음).
--   owner@demo-stay.test 는 다른 세션이 쓰므로 기본으로 쓰지 않는다.
-- 「다른 사람」 = other_email(기본 jiwoo@demo-stay.test — cs_staff · 매니저 단계).
-- 둘 다 Demo Stay 의 활성 멤버 + reply 키가 있어야 한다(아니면 멈춤).
-- 다시 돌려도 된다(같은 id 를 먼저 지우고 넣는다). 시각은 모두 now() 기준이라 돌린 직후에 보면 된다.
--
--   docker exec -i supabase_db_local-sb psql -U postgres -v ON_ERROR_STOP=1 < scripts/dev/ai-msg-c-seed.sql
--   docker exec -i supabase_db_local-sb psql -U postgres -v ON_ERROR_STOP=1 -v me_email=g1op-keep@demo-stay.test < scripts/dev/ai-msg-c-seed.sql
--
-- 안 맡음 4 : ① 급함 · 넘김 타이머(①→② 5분) ② 기한 지남 + 새 메시지 ③ 보내기 실패(대화에 실패한 보낼 글) ④ 세 번 넘김(count 3)
-- 내가 1 · 다른 사람 1(기한 지남 — 빨강 · 맨 위) · 끝난 일 5(되돌리기 되는 것 1 포함)

\if :{?me_email}
\else
  \set me_email 'hana@demo-stay.test'
\endif
\if :{?other_email}
\else
  \set other_email 'jiwoo@demo-stay.test'
\endif

begin;

create temp table seed_ctx on commit drop as
select '11111111-1111-4111-8111-111111111111'::uuid as org,
       (select id from auth.users where lower(email) = lower(:'me_email')) as me,
       (select id from auth.users where lower(email) = lower(:'other_email')) as other,
       '47b72923-ab91-4005-b8a2-41755b54e1cf'::uuid as building_a,
       '61cbb840-3c94-4e76-a6d9-1d2ee8944e58'::uuid as building_b;

do $$
declare
  c record;
begin
  select * into c from seed_ctx;
  if c.me is null or c.other is null or c.me = c.other then
    raise exception 'me_email / other_email 계정을 찾을 수 없거나 같은 계정';
  end if;
  if not (public.has_capability(c.org, c.me, 'guest_messages.reply') and public.has_capability(c.org, c.other, 'guest_messages.reply')) then
    raise exception 'me / other 는 Demo Stay 활성 멤버 + guest_messages.reply 가 있어야 한다';
  end if;
end
$$;

delete from public.notification_acks
 where organization_id = (select org from seed_ctx) and incident_key like 'guest_message.ai_handoff:ad0c0000-%';
delete from public.knowledge_candidates
 where organization_id = (select org from seed_ctx) and source = 'handoff' and source_ref like 'handoff:ad0c0000-%';
delete from public.ai_handoffs where id::text like 'ad0c0000-%';
delete from public.guest_message_outbox where conversation_id::text like 'ac0c0000-%';
delete from public.guest_messages where conversation_id::text like 'ac0c0000-%';
delete from public.guest_conversations where id::text like 'ac0c0000-%';

insert into public.guest_conversations
  (id, organization_id, provider, provider_booking_id, guest_name, guest_language, channel, room_label,
   check_in_date, check_out_date, status, last_guest_at, last_message_at)
select v.id::uuid, c.org, 'beds24', v.booking, v.guest, v.lang, v.channel, v.room,
       (now() at time zone 'Asia/Tokyo')::date + v.d_in, (now() at time zone 'Asia/Tokyo')::date + v.d_in + 2,
       'awaiting', now() - v.ago, now() - v.ago
from seed_ctx c,
(values
  ('ac0c0000-0000-4000-8000-000000000001', 'QAC1', 'Sophie Martin',  'en', 'airbnb',  '301', 0, interval '3 minutes'),
  ('ac0c0000-0000-4000-8000-000000000002', 'QAC2', '佐藤 花子',        'ja', 'booking', '302', 1, interval '25 minutes'),
  ('ac0c0000-0000-4000-8000-000000000003', 'QAC3', 'Lee Jiho',       'ko', 'airbnb',  '303', 0, interval '40 minutes'),
  ('ac0c0000-0000-4000-8000-000000000004', 'QAC4', 'Carlos Ruiz',    'en', 'booking', '304', 2, interval '50 minutes'),
  ('ac0c0000-0000-4000-8000-000000000005', 'QAC5', 'Anna Schmidt',   'en', 'airbnb',  '305', 0, interval '1 minute'),
  ('ac0c0000-0000-4000-8000-000000000006', 'QAC6', '王 小明',          'zh', 'booking', '306', 3, interval '2 hours'),
  ('ac0c0000-0000-4000-8000-000000000007', 'QAC7', 'Tom Wilson',     'en', 'airbnb',  '307', -1, interval '1 day'),
  ('ac0c0000-0000-4000-8000-000000000008', 'QAC8', 'Marie Dubois',   'fr', 'booking', '308', -2, interval '3 days')
) as v(id, booking, guest, lang, channel, room, d_in, ago);

insert into public.guest_messages (organization_id, conversation_id, provider, direction, origin, body, sent_at)
select c.org, v.conv::uuid, 'beds24', 'guest', 'guest', v.body, now() - v.ago
from seed_ctx c,
(values
  ('ac0c0000-0000-4000-8000-000000000001', 'Can we bring our dog? He is small and very quiet.', interval '3 minutes'),
  ('ac0c0000-0000-4000-8000-000000000002', 'チェックイン前に荷物を預けられますか？', interval '30 minutes'),
  ('ac0c0000-0000-4000-8000-000000000002', 'すみません、もう一度確認させてください。', interval '5 minutes'),
  ('ac0c0000-0000-4000-8000-000000000003', '주차장이 있나요? 차를 가지고 갑니다.', interval '40 minutes'),
  ('ac0c0000-0000-4000-8000-000000000004', 'I want a refund for the last night, the heater is broken.', interval '50 minutes'),
  ('ac0c0000-0000-4000-8000-000000000004', 'Hello? Anyone there?', interval '20 minutes'),
  ('ac0c0000-0000-4000-8000-000000000004', 'Please answer, it is very cold.', interval '4 minutes'),
  ('ac0c0000-0000-4000-8000-000000000005', 'Is there a late check-out option on Sunday?', interval '1 minute'),
  ('ac0c0000-0000-4000-8000-000000000006', '可以开发票吗？', interval '2 hours'),
  ('ac0c0000-0000-4000-8000-000000000007', 'Where is the nearest supermarket?', interval '1 day'),
  ('ac0c0000-0000-4000-8000-000000000008', 'Merci pour tout !', interval '3 days')
) as v(conv, body, ago);

-- ③ 보내기 실패: 이 대화에 마지막으로 보낸 글이 실패로 남아 있다(화면의 「보내기 실패」 상태 시험용).
insert into public.guest_message_outbox (organization_id, conversation_id, kind, body, status, attempts, idempotency_key, error_code, created_by)
select org, 'ac0c0000-0000-4000-8000-000000000003', 'reply', '네, 건물 뒤에 주차장이 있습니다.', 'failed', 3, 'seed-ai-msg-c-failed', 'beds24_error', me
from seed_ctx;

insert into public.ai_handoffs
  (id, organization_id, source_product, source_type, source_id, conversation_id, building_id, reason_code, severity,
   count, status, assigned_to, claimed_at, due_at, has_new_guest_message, last_guest_message_at,
   close_reason, note, resolved_by, resolved_at, notification_incident_key, created_at, updated_at)
select v.id::uuid, c.org, 'guest_message', 'guest_conversation', v.conv::uuid, v.conv::uuid,
       case when v.bld = 'a' then c.building_a when v.bld = 'b' then c.building_b end,
       v.reason, v.severity, v.cnt, v.status,
       case v.who when 'me' then c.me when 'other' then c.other end,
       case when v.who is not null then now() - v.ago + interval '1 minute' end,
       now() - v.ago + v.due, v.has_new, case when v.has_new then now() - interval '4 minutes' end,
       v.close_reason, v.note,
       case when v.status in ('resolved', 'dismissed') then coalesce(case v.who when 'other' then c.other end, c.me) end,
       case when v.status in ('resolved', 'dismissed') then now() - v.closed_ago end,
       'guest_message.ai_handoff:' || v.id,
       now() - v.ago, now() - v.ago
from seed_ctx c,
(values
  -- 안 맡음
  ('ad0c0000-0000-4000-8000-000000000001', 'ac0c0000-0000-4000-8000-000000000001', 'a', 'no_evidence',     'urgent', 1, 'open',    null,    interval '2 minutes',  interval '15 minutes', false, null, null, null),
  ('ad0c0000-0000-4000-8000-000000000002', 'ac0c0000-0000-4000-8000-000000000002', 'b', 'low_confidence',  'normal', 1, 'open',    null,    interval '140 minutes', interval '120 minutes', true, null, null, null),
  ('ad0c0000-0000-4000-8000-000000000003', 'ac0c0000-0000-4000-8000-000000000003', 'a', 'no_evidence',     'normal', 1, 'open',    null,    interval '40 minutes', interval '120 minutes', false, null, null, null),
  ('ad0c0000-0000-4000-8000-000000000004', 'ac0c0000-0000-4000-8000-000000000004', 'b', 'refund_request',  'urgent', 3, 'open',    null,    interval '10 minutes', interval '15 minutes', true, null, null, null),
  -- 맡음
  ('ad0c0000-0000-4000-8000-000000000005', 'ac0c0000-0000-4000-8000-000000000005', 'a', 'policy_exception','normal', 1, 'claimed', 'me',    interval '6 minutes',  interval '120 minutes', false, null, null, null),
  ('ad0c0000-0000-4000-8000-000000000006', 'ac0c0000-0000-4000-8000-000000000006', null,'no_evidence',     'urgent', 1, 'claimed', 'other', interval '2 hours',    interval '15 minutes', false, null, null, null),
  -- 끝난 일(7일 안)
  ('ad0c0000-0000-4000-8000-000000000007', 'ac0c0000-0000-4000-8000-000000000007', 'a', 'no_evidence',     'normal', 1, 'resolved', 'me',   interval '30 minutes', interval '120 minutes', false, 'already_replied', null, interval '3 minutes'),
  ('ad0c0000-0000-4000-8000-000000000008', 'ac0c0000-0000-4000-8000-000000000008', 'b', 'low_confidence',  'normal', 1, 'resolved', null,   interval '1 day',      interval '120 minutes', false, 'inbox_reply', null, interval '20 hours'),
  ('ad0c0000-0000-4000-8000-000000000009', 'ac0c0000-0000-4000-8000-000000000007', 'a', 'no_evidence',     'normal', 1, 'dismissed', null,  interval '2 days',     interval '120 minutes', false, 'spam', null, interval '2 days'),
  ('ad0c0000-0000-4000-8000-00000000000a', 'ac0c0000-0000-4000-8000-000000000008', 'b', 'refund_request',  'urgent', 2, 'resolved', 'other', interval '3 days',    interval '15 minutes', false, 'other', '전화로 환불 안내함', interval '3 days'),
  ('ad0c0000-0000-4000-8000-00000000000b', 'ac0c0000-0000-4000-8000-000000000002', null,'no_evidence',     'normal', 1, 'resolved', null,   interval '5 days',     interval '120 minutes', false, 'handled_elsewhere', null, interval '5 days')
) as v(id, conv, bld, reason, severity, cnt, status, who, ago, due, has_new, close_reason, note, closed_ago);

-- 알림 사건: ① 은 넘김 타이머가 돌고(①→② 5분), 맡은 일 · 다른 열린 일은 확인됨 또는 단계 진행.
insert into public.notification_acks
  (organization_id, incident_key, event_key, current_step, next_step, step_started_at, escalation_minutes, escalation_minutes_final, acked_by, acked_at)
select c.org, 'guest_message.ai_handoff:' || v.id, 'guest_message.ai_handoff', v.step, v.next_step, now() - v.started,
       5, 10, case v.acked when 'me' then c.me when 'other' then c.other end,
       case when v.acked is not null then now() - v.started end
from seed_ctx c,
(values
  ('ad0c0000-0000-4000-8000-000000000001', 1, 2,    interval '2 minutes',  null),
  ('ad0c0000-0000-4000-8000-000000000002', 3, null, interval '120 minutes', null),
  ('ad0c0000-0000-4000-8000-000000000003', 2, 3,    interval '4 minutes',  null),
  ('ad0c0000-0000-4000-8000-000000000004', 1, 2,    interval '1 minute',   null),
  ('ad0c0000-0000-4000-8000-000000000005', 1, 2,    interval '5 minutes',  'me'),
  ('ad0c0000-0000-4000-8000-000000000006', 2, 3,    interval '110 minutes', 'other')
) as v(id, step, next_step, started, acked);

commit;

select status, coalesce(close_reason, '-'), count(*) from public.ai_handoffs where id::text like 'ad0c0000-%' group by 1, 2 order by 1, 2;
