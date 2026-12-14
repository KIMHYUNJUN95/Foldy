-- AI 손님 메시지 1단계 묶음 B-1 (docs/product/51a §3-1) — 기존 표에 칸 더하기 + 출처(origin) 채우기.
--
-- - guest_messages.origin: auto_rule · staff · ai_draft · ai_auto · guest · system · null(알 수 없음 — 채널에서 직접 보낸 답 등).
--   새 줄은 BEFORE INSERT/UPDATE OF outbox_id 트리거가 direction · outbox.kind 로 채운다(이미 값이 있으면 그대로).
--   ai_draft 는 서버(sendGuestReply)가 초안 id 와 함께 보낼 때 그 outbox 줄에 표시한다.
-- - guest_messages.ai_run_id: 어느 AI 실행에서 나온 글인지(ai_runs 는 B-2 에서 — 외래 키도 B-2).
-- - guest_message_outbox.kind 에 'ai'(자동 보내기도 같은 줄로).
-- - guest_conversations.ai_paused_until · ai_paused_by · ai_disclosed_at(대화 하나 끄기 · 첫 AI 답 고지).
-- - 조직 포함 외래 키는 이미 있는 고유 인덱스(guest_messages_id_org_uidx · rooms_id_org_uidx — 202612070201)를 쓴다(새로 만들지 않음).
-- - 옛 줄(운영 13만 줄)의 origin 채우기는 여기서 하지 않는다 — 적용 뒤 1만 줄씩 나눠 돌리는 절차(docs/engineering/07 「AI 묶음 B
--   origin 채우기」). 채우기 전 옛 줄의 null 은 「알 수 없음」과 같아 화면 · 집계가 깨지지 않는다.
-- - 큰 표 잠금은 짧게: 칸 더하기는 기본값 없음(메타데이터만 — 그래도 ACCESS EXCLUSIVE 를 거래 끝까지 쥔다), lock_timeout 5초.
--   체크는 not valid 로만 건다(새 줄 · 바뀐 줄은 지금부터 검사, 옛 줄 훑기 없음). 옛 줄 확인(validate)은 이 파일에서 하지 않는다 —
--   같은 거래면 ACCESS EXCLUSIVE 를 쥔 채 369MB 를 훑기 때문. 적용 뒤 따로 `scripts/ops/ai-msg-b-after-apply.sql`(docs/engineering/07).
--
-- 되돌리기: drop trigger guest_messages_fill_origin on public.guest_messages; drop function public.guest_messages_fill_origin();
--   drop function public.guest_message_origin_for(text, text);
--   alter table public.guest_messages drop column origin, drop column ai_run_id;
--   alter table public.guest_conversations drop column ai_paused_until, drop column ai_paused_by, drop column ai_disclosed_at;
--   outbox kind 체크를 ('reply','auto') 로(먼저 kind='ai' 줄이 없어야 한다).

set lock_timeout = '5s';

alter table public.guest_messages
  add column if not exists origin text,
  add column if not exists ai_run_id uuid;

alter table public.guest_messages drop constraint if exists guest_messages_origin_check;
alter table public.guest_messages
  add constraint guest_messages_origin_check
  check (origin is null or origin in ('auto_rule', 'staff', 'ai_draft', 'ai_auto', 'guest', 'system')) not valid;

alter table public.guest_message_outbox drop constraint if exists guest_message_outbox_kind_check;
alter table public.guest_message_outbox
  add constraint guest_message_outbox_kind_check check (kind in ('reply', 'auto', 'ai')) not valid;

alter table public.guest_conversations
  add column if not exists ai_paused_until timestamptz,
  add column if not exists ai_paused_by uuid references auth.users (id) on delete set null,
  add column if not exists ai_disclosed_at timestamptz;

-- 출처 판정 하나(트리거 · 옛 줄 채우기가 같이 쓴다).
create or replace function public.guest_message_origin_for(p_direction text, p_outbox_kind text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_direction
    when 'guest' then 'guest'
    when 'system' then 'system'
    when 'internal' then 'staff'
    when 'host' then case p_outbox_kind when 'reply' then 'staff' when 'auto' then 'auto_rule' when 'ai' then 'ai_auto' end
  end
$$;

-- 쓰는 쪽은 service_role · definer 함수(소유자)뿐 — authenticated 는 guest_messages 에 SELECT 만 있다.
revoke all on function public.guest_message_origin_for(text, text) from public, anon, authenticated;
grant execute on function public.guest_message_origin_for(text, text) to service_role;

create or replace function public.guest_messages_fill_origin()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_kind text;
begin
  if new.origin is not null then
    return new;
  end if;
  if new.direction = 'host' and new.outbox_id is not null then
    select o.kind into v_kind
    from public.guest_message_outbox o
    where o.id = new.outbox_id and o.organization_id = new.organization_id;
  end if;
  new.origin := public.guest_message_origin_for(new.direction, v_kind);
  return new;
end
$$;

revoke all on function public.guest_messages_fill_origin() from public, anon, authenticated;
grant execute on function public.guest_messages_fill_origin() to service_role;

drop trigger if exists guest_messages_fill_origin on public.guest_messages;
create trigger guest_messages_fill_origin
  before insert or update of outbox_id, direction on public.guest_messages
  for each row execute function public.guest_messages_fill_origin();

comment on column public.guest_messages.origin is
  'Message origin (51a 3-1): auto_rule, staff, ai_draft, ai_auto, guest, system; null = unknown (sent directly on the channel, or an old row not backfilled yet).';
comment on column public.guest_messages.ai_run_id is 'AI run (ai_runs) behind this message; set only for AI-written messages.';
comment on column public.guest_conversations.ai_paused_until is 'AI paused for this conversation until this time; null = follow the organization setting.';
comment on column public.guest_conversations.ai_disclosed_at is 'When the AI disclosure line was first added to this conversation (once).';
