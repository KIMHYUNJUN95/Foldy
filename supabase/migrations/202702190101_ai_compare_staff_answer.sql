-- 어느 직원 글과 비교했는지 기록(docs/product/51d §5-16).
--
-- 1. ai_auto_samples.staff_message_ids — 그 질문에 답한 것으로 보고 비교한 직원 글(guest_messages.id, 1~20개). 글은 담지 않는다.
--    null = 적기 전에 비교한 줄, 직원이 AI 답을 그대로 보낸 줄, AI 가 보낸 답. 글이 지워져도 id 는 남는다(화면이 남은 글만 읽는다).
-- 2. ai_auto_reply_record_sample 이 p_staff_message_ids 를 받는다(기본값 null). 판정이 있을 때만 받고, 그 회사 · 그 대화의 우리 쪽
--    글인지 다시 확인한다. 나머지 본문(다시 물음 · 점수)은 202702120102 와 같다.
--    인자가 늘어 옛 함수를 지우고 새로 만든다 — 둘 다 두면 인자 4 · 5개로 부르는 옛 앱이 어느 쪽인지 고르지 못해 실패한다.
--
-- 권한은 그대로: 표 · 함수 모두 service_role 만(authenticated · anon 없음).
-- 앱보다 먼저 적용한다. 옛 앱은 인자 4 · 5개로 불러 그대로 돈다(새 칸은 null). 앱이 먼저면 비교 기록과 비교 보기가 실패한다.
-- 적용 뒤 확인:
--   select count(*) from pg_proc where proname = 'ai_auto_reply_record_sample';                       → 1
--   select proacl from pg_proc where proname = 'ai_auto_reply_record_sample';                         → anon · authenticated 없음
--   select count(*) filter (where staff_message_ids is not null) from public.ai_auto_samples;         → 0
-- 되돌리기(앱을 먼저 되돌린 뒤):
--   drop function public.ai_auto_reply_record_sample(uuid, uuid, text, timestamptz, text, uuid[]);
--   그다음 202702120102 의 ai_auto_reply_record_sample 과 권한 두 줄을 다시 만든다. 칸은 남겨 두어도 된다.

begin;

set local lock_timeout = '5s';

alter table public.ai_auto_samples add column if not exists staff_message_ids uuid[];
alter table public.ai_auto_samples drop constraint if exists ai_auto_samples_staff_message_ids_check;
alter table public.ai_auto_samples add constraint ai_auto_samples_staff_message_ids_check check (
  staff_message_ids is null
  or (verdict is not null and pg_catalog.cardinality(staff_message_ids) between 1 and 20));
comment on column public.ai_auto_samples.staff_message_ids is
  'guest_messages ids of the staff replies this answer was compared with. Null = compared before 202702190101, sent as is, or sent by AI. Never message text.';

drop function if exists public.ai_auto_reply_record_sample(uuid, uuid, text, timestamptz, text);
drop function if exists public.ai_auto_reply_record_sample(uuid, uuid, text, timestamptz, text, uuid[]);
create function public.ai_auto_reply_record_sample(
  p_organization_id uuid,
  p_reply_id uuid,
  p_verdict text,
  p_now timestamptz,
  p_difference text default null,
  p_staff_message_ids uuid[] default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.ai_auto_replies%rowtype;
  v_inserted integer := 0;
begin
  if p_organization_id is null or p_reply_id is null or p_now is null
    or (p_verdict is not null and p_verdict not in ('same', 'different'))
    or (p_difference is not null
      and (p_verdict is distinct from 'different' or p_difference not in ('time', 'allow', 'price', 'place', 'step', 'other')))
    or (p_staff_message_ids is not null
      and (p_verdict is null or pg_catalog.cardinality(p_staff_message_ids) not between 1 and 20)) then
    raise exception 'invalid' using errcode = '22023';
  end if;
  select r.* into v_row from public.ai_auto_replies r
   where r.id = p_reply_id and r.organization_id = p_organization_id
     for update;
  if not found or v_row.compared_at is not null then
    return false;
  end if;
  -- 그 회사 · 그 대화의 우리 쪽 글만. 없는 글 · 겹친 id · null 이 섞여도 수가 맞지 않아 거절된다.
  if p_staff_message_ids is not null and (
    select pg_catalog.count(*) from public.guest_messages m
     where m.id = any (p_staff_message_ids)
       and m.organization_id = p_organization_id
       and m.conversation_id = v_row.conversation_id
       and m.direction = 'host') <> pg_catalog.cardinality(p_staff_message_ids) then
    raise exception 'invalid' using errcode = '22023';
  end if;

  if v_row.topic_key is not null then
    insert into public.ai_auto_samples
      (organization_id, conversation_id, guest_message_id, topic_key, building_id, channel, verdict, difference, staff_message_ids, counted, reasked, compared_at)
    values
      (p_organization_id, v_row.conversation_id, v_row.guest_message_id, v_row.topic_key, v_row.building_id, v_row.channel,
       p_verdict, p_difference, p_staff_message_ids,
       p_verdict is null or public.ai_auto_reply_counts(v_row.reason_codes),
       exists (
         select 1 from public.ai_auto_replies n
          where n.organization_id = p_organization_id
            and n.conversation_id = v_row.conversation_id
            and n.topic_key = v_row.topic_key
            and n.guest_sent_at > v_row.guest_sent_at
            and n.guest_sent_at <= v_row.guest_sent_at + interval '24 hours'
            and exists (
              select 1 from public.guest_messages h
               where h.organization_id = p_organization_id
                 and h.conversation_id = v_row.conversation_id
                 and h.direction = 'host'
                 and h.origin is distinct from 'auto_rule'
                 and h.sent_at > v_row.guest_sent_at
                 and h.sent_at < n.guest_sent_at)),
       p_now)
    on conflict (guest_message_id) do nothing;
    get diagnostics v_inserted = row_count;
  end if;

  update public.ai_auto_replies r set compared_at = p_now where r.id = v_row.id;
  return v_inserted > 0;
end;
$$;

revoke all on function public.ai_auto_reply_record_sample(uuid, uuid, text, timestamptz, text, uuid[]) from public, anon, authenticated;
grant execute on function public.ai_auto_reply_record_sample(uuid, uuid, text, timestamptz, text, uuid[]) to service_role;

notify pgrst, 'reload schema';

commit;
