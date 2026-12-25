-- AI 답과 직원 답이 「무엇이 달랐나」 기록(docs/product/51d §5-9 비교 보기).
--
-- 1. ai_auto_samples.difference — 정해진 코드 하나: time(시간) · allow(가능 여부) · price(금액) · place(장소) · step(할 일) · other(답한 내용).
--    글 원문은 담지 않는다. 다른 답(verdict 'different')에만 있고, 이미 쌓인 줄은 null 로 남는다(다시 비교하지 않는다).
-- 2. ai_auto_reply_record_sample 이 p_difference 를 받는다(기본값 null). 본문은 202702080102 와 같고 그 칸만 더했다.
--    인자가 늘어 옛 함수를 지우고 새로 만든다 — 둘 다 두면 인자 4개로 부르는 옛 앱이 어느 쪽인지 고르지 못해 실패한다.
--
-- 권한은 그대로: 표 · 함수 모두 service_role 만(authenticated · anon 없음).
-- 앱보다 먼저 적용한다. 옛 앱은 인자 4개로 불러 그대로 돈다(difference 는 null). 앱이 먼저면 비교 기록과 비교 보기가 실패한다.
-- 적용 뒤 확인:
--   select count(*) from pg_proc where proname = 'ai_auto_reply_record_sample';                       → 1
--   select proacl from pg_proc where proname = 'ai_auto_reply_record_sample';                         → anon · authenticated 없음
--   select count(*) filter (where difference is not null) from public.ai_auto_samples;                → 0
-- 되돌리기(앱을 먼저 되돌린 뒤): 새 함수를 지우고 202702080102 의 함수와 권한 두 줄을 다시 만든다. 칸은 남겨 두어도 된다.

begin;

set local lock_timeout = '5s';

alter table public.ai_auto_samples add column if not exists difference text;
alter table public.ai_auto_samples drop constraint if exists ai_auto_samples_difference_check;
alter table public.ai_auto_samples add constraint ai_auto_samples_difference_check check (
  difference is null
  or (verdict is not null and verdict = 'different' and difference in ('time', 'allow', 'price', 'place', 'step', 'other')));
comment on column public.ai_auto_samples.difference is
  'What differed when verdict = different: time | allow | price | place | step | other. Null = not recorded. Never message text.';

drop function if exists public.ai_auto_reply_record_sample(uuid, uuid, text, timestamptz);
drop function if exists public.ai_auto_reply_record_sample(uuid, uuid, text, timestamptz, text);
create function public.ai_auto_reply_record_sample(
  p_organization_id uuid,
  p_reply_id uuid,
  p_verdict text,
  p_now timestamptz,
  p_difference text default null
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
      and (p_verdict is distinct from 'different' or p_difference not in ('time', 'allow', 'price', 'place', 'step', 'other'))) then
    raise exception 'invalid' using errcode = '22023';
  end if;
  select r.* into v_row from public.ai_auto_replies r
   where r.id = p_reply_id and r.organization_id = p_organization_id
     for update;
  if not found or v_row.compared_at is not null then
    return false;
  end if;

  if v_row.topic_key is not null then
    insert into public.ai_auto_samples
      (organization_id, conversation_id, guest_message_id, topic_key, building_id, channel, verdict, difference, reasked, compared_at)
    values
      (p_organization_id, v_row.conversation_id, v_row.guest_message_id, v_row.topic_key, v_row.building_id, v_row.channel,
       p_verdict, p_difference,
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

revoke all on function public.ai_auto_reply_record_sample(uuid, uuid, text, timestamptz, text) from public, anon, authenticated;
grant execute on function public.ai_auto_reply_record_sample(uuid, uuid, text, timestamptz, text) to service_role;

notify pgrst, 'reload schema';

commit;
