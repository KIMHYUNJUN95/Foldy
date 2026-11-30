-- 손님 답장에 사진 붙이기(2026-11-30). docs/product/47-guest-messaging.md §4-1 「사진 답장」 · docs/engineering/04-data-model.md
--
-- 답장 하나 = 글 줄(글이 있을 때) + 사진마다 줄 하나. 사진 줄은 Beds24 에 사진 한 장씩 **따로** 보내므로(무게 · 실패를 나눔),
-- 줄마다 자기 상태(queued · sent · failed …)와 자기 대기 메시지 줄(guest_messages, outbox_id 고유)을 가진다.
-- 한 답장의 줄들은 reply_group_id(첫 줄 id)로 묶고 group_index(0 = 글, 1~5 = 사진)로 순서를 둔다.
--
-- - guest_message_outbox.attachments: 사진 줄의 사진 정보 `[{ path, mime, bytes, name }]` — **base64 는 넣지 않는다**(발송 작업이
--   보낼 때 저장소에서 읽는다). 경로는 `<조직>/<대화>/out/<올림 번호>/<n>.jpg|png`(guest-message-media 버킷).
-- - 글 칸 조건: 「글이 있다」 → 「글이 있거나 사진이 있다」.
-- - guest_message_enqueue_reply: p_photos 를 받는다. 같은 키 다시 보내기의 「같은 글인가」는 글 + 사진 경로 목록을 함께 본다.
--   첫 줄이 받은 키를 갖고, 나머지 줄은 `<키>:p<n>`(앱 키에는 `:` 가 없다 — isValidIdempotencyKey).
--   대기 메시지 줄: 글 줄은 예전 그대로, 사진 줄은 본문 '' + attachments `[{ kind: 'outgoing_photo', path, mime, bytes, name }]`
--   (받은 사진 사본 `image_copy` 와 다른 모양 — 화면이 우리가 올린 사진을 바로 보인다).
-- - 실행 권한은 예전처럼 service_role 만.
-- - guest_message_claim_outbox: 발송 작업의 잡기 — 같은 대화의 먼저 만든 끝나지 않은 답장 줄이 있으면 잡지 않는다(아래 3).
--
-- 적용 순서: 이 SQL 을 **앱 코드 배포 전에** 적용한다 — 새 코드는 새 칸(attachments · group_index)을 읽고 p_photos 를 보내서, 앱이 먼저
-- 나가면 받기 웹훅 · 보정 조회의 되돌아옴 읽기와 모든 발송 · 답장 넣기가 실패한다. 예전 코드는 새 인자를 보내지 않아 기본값 '[]' 로 예전처럼 돈다.
-- 되돌리기: 앱을 되돌리기 **전에** queued 사진 줄을 cancelled 로(예전 앱은 사진 줄을 빈 글로 보낸다). 사진 줄이 없으면
-- 202611130001 의 함수 정의를 다시 돌리고 아래 칸 · 조건을 지운다.

set lock_timeout = '3s';

-- ── 1. 발송 큐 칸 ──────────────────────────────────────────────────────────
alter table public.guest_message_outbox
  add column if not exists attachments jsonb not null default '[]'::jsonb,
  add column if not exists reply_group_id uuid,
  add column if not exists group_index smallint not null default 0;

alter table public.guest_message_outbox drop constraint if exists guest_message_outbox_attachments_check;
alter table public.guest_message_outbox
  add constraint guest_message_outbox_attachments_check
  check (jsonb_typeof(attachments) = 'array' and jsonb_array_length(attachments) <= 5);

alter table public.guest_message_outbox drop constraint if exists guest_message_outbox_group_index_check;
alter table public.guest_message_outbox
  add constraint guest_message_outbox_group_index_check check (group_index between 0 and 5);

-- 202611120002 의 칸 안 조건(이름은 PG 가 붙인 guest_message_outbox_body_check) → 글 또는 사진.
alter table public.guest_message_outbox drop constraint if exists guest_message_outbox_body_check;
alter table public.guest_message_outbox
  add constraint guest_message_outbox_body_check
  check (length(btrim(body)) > 0 or jsonb_array_length(attachments) > 0);

create index if not exists guest_message_outbox_reply_group_idx
  on public.guest_message_outbox (reply_group_id) where reply_group_id is not null;

comment on column public.guest_message_outbox.attachments is
  '사진 답장 줄의 사진 [{path, mime, bytes, name}] — base64 없음, 경로는 guest-message-media 버킷 <org>/<conversation>/out/<upload>/<n>.jpg|png. 47 §4-1';
comment on column public.guest_message_outbox.reply_group_id is
  '한 답장(글 + 사진들)의 줄 묶음 = 첫 줄 id. 예전 줄 · 자동 안내 · 사진 없는 답장은 null.';

-- ── 2. 답장 넣기 ────────────────────────────────────────────────────────────
drop function if exists public.guest_message_enqueue_reply(uuid, uuid, text, text, text, text, text, uuid, timestamptz, text);
drop function if exists public.guest_message_enqueue_reply(uuid, uuid, text, text, text, text, text, uuid, timestamptz, text, jsonb);
create or replace function public.guest_message_enqueue_reply(
  p_organization_id uuid,
  p_conversation_id uuid,
  p_provider text,
  p_body text,
  p_original text,
  p_original_lang text,
  p_idempotency_key text,
  p_user_id uuid,
  p_now timestamptz default now(),
  p_body_lang text default null,
  p_photos jsonb default '[]'::jsonb
)
returns table (outbox_id uuid, duplicate boolean, same_body boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_group uuid;
  v_body text;
  v_paths jsonb;
  v_photos jsonb := coalesce(p_photos, '[]'::jsonb);
  v_wanted jsonb;
  v_has_text boolean := length(btrim(coalesce(p_body, ''))) > 0;
  v_prefix text := p_organization_id::text || '/' || p_conversation_id::text || '/out/';
  v_photo jsonb;
  v_n integer := 0;
  v_row uuid;
  v_at timestamptz;
begin
  -- 대화가 이 조직 것인가 — 표의 (대화, 조직) 외래 키도 막지만, 사진 경로 검사 전에 분명한 오류로.
  if not exists (
    select 1 from public.guest_conversations c where c.id = p_conversation_id and c.organization_id = p_organization_id
  ) then
    raise exception 'guest_message_enqueue_reply: conversation not in organization' using errcode = '22023';
  end if;
  if jsonb_typeof(v_photos) <> 'array' or jsonb_array_length(v_photos) > 5 then
    raise exception 'guest_message_enqueue_reply: bad photos' using errcode = '22023';
  end if;
  if not v_has_text and jsonb_array_length(v_photos) = 0 then
    raise exception 'guest_message_enqueue_reply: empty reply' using errcode = '22023';
  end if;
  -- 앱이 이미 본다(경로 모양 · 저장소에 있음 · 크기). 여기서는 다른 조직 · 대화 경로와 모르는 형식만 한 번 더 막는다.
  for v_photo in select value from jsonb_array_elements(v_photos) loop
    if jsonb_typeof(v_photo) <> 'object'
      or left(coalesce(v_photo->>'path', ''), length(v_prefix)) <> v_prefix
      or strpos(v_photo->>'path', '..') > 0
      or coalesce(v_photo->>'mime', '') not in ('image/jpeg', 'image/png') then
      raise exception 'guest_message_enqueue_reply: bad photo' using errcode = '22023';
    end if;
  end loop;
  select coalesce(jsonb_agg(value->>'path' order by ordinality), '[]'::jsonb)
    into v_wanted
  from jsonb_array_elements(v_photos) with ordinality;

  select o.id, coalesce(o.reply_group_id, o.id) into v_id, v_group
  from public.guest_message_outbox o
  where o.organization_id = p_organization_id and o.idempotency_key = p_idempotency_key;
  if v_id is null then
    begin
      if v_has_text then
        insert into public.guest_message_outbox
          (organization_id, conversation_id, kind, body, status, next_try_at, idempotency_key, created_by, group_index, created_at)
        values
          (p_organization_id, p_conversation_id, 'reply', p_body, 'queued', p_now, p_idempotency_key, p_user_id, 0, p_now)
        returning id into v_id;
        insert into public.guest_messages
          (organization_id, conversation_id, provider, direction, body, body_translated, translated_lang, body_lang, sent_at, author_user_id, outbox_id)
        values
          (p_organization_id, p_conversation_id, p_provider, 'host', p_body, p_original,
           case when p_original is null then null else p_original_lang end,
           case when p_original is null then null else p_body_lang end, p_now, p_user_id, v_id);
      end if;

      -- 사진 줄 — 글 다음 순서(만든 시각을 1ms 씩 뒤로: 발송 작업 · 대화가 이 순서로 본다).
      for v_photo in select value from jsonb_array_elements(v_photos) loop
        v_n := v_n + 1;
        v_at := p_now + make_interval(secs => v_n * 0.001);
        insert into public.guest_message_outbox
          (organization_id, conversation_id, kind, body, attachments, status, next_try_at, idempotency_key, created_by,
           reply_group_id, group_index, created_at)
        values
          (p_organization_id, p_conversation_id, 'reply', '',
           jsonb_build_array(jsonb_build_object(
             'path', v_photo->>'path', 'mime', v_photo->>'mime',
             'bytes', coalesce((v_photo->>'bytes')::bigint, 0), 'name', coalesce(v_photo->>'name', 'photo'))),
           'queued', p_now,
           case when v_id is null then p_idempotency_key else p_idempotency_key || ':p' || v_n end,
           p_user_id, v_id, v_n, v_at)
        returning id into v_row;
        if v_id is null then
          v_id := v_row;
          update public.guest_message_outbox set reply_group_id = v_row where id = v_row;
        end if;
        insert into public.guest_messages
          (organization_id, conversation_id, provider, direction, body, sent_at, author_user_id, outbox_id, attachments)
        values
          (p_organization_id, p_conversation_id, p_provider, 'host', '', v_at, p_user_id, v_row,
           jsonb_build_array(jsonb_build_object(
             'kind', 'outgoing_photo', 'path', v_photo->>'path', 'mime', v_photo->>'mime',
             'bytes', coalesce((v_photo->>'bytes')::bigint, 0), 'name', coalesce(v_photo->>'name', 'photo'))));
      end loop;
      if v_has_text and v_n > 0 then
        update public.guest_message_outbox set reply_group_id = v_id where id = v_id;
      end if;
      return query select v_id, false, true;
      return;
    exception when unique_violation then
      -- 같은 순간 같은 키가 먼저 들어갔다(두 번 누름) — 이 블록의 줄은 모두 되돌려진다. 아래에서 먼저 들어간 줄과 비교.
      select o.id, coalesce(o.reply_group_id, o.id) into v_id, v_group
      from public.guest_message_outbox o
      where o.organization_id = p_organization_id and o.idempotency_key = p_idempotency_key;
      if v_id is null then
        -- 받은 키 줄은 없는데 부딪쳤다(사진 줄 키 `<키>:p<n>` 만) — 엉뚱한 번호를 돌려주지 않고 그대로 실패.
        raise exception 'guest_message_enqueue_reply: duplicate key without row' using errcode = '23505';
      end if;
    end;
  end if;

  -- 같은 키가 이미 있다 — 묶음의 글(글 줄, 없으면 '')과 사진 경로 목록이 이번 것과 같은가.
  select coalesce(max(o.body) filter (where jsonb_array_length(o.attachments) = 0), ''),
         coalesce(jsonb_agg(o.attachments->0->>'path' order by o.group_index)
                    filter (where jsonb_array_length(o.attachments) > 0), '[]'::jsonb)
    into v_body, v_paths
  from public.guest_message_outbox o
  where o.organization_id = p_organization_id
    and (o.id = v_group or o.reply_group_id = v_group);
  return query select v_id, true, (v_body = coalesce(p_body, '') and v_paths = v_wanted);
end;
$$;
revoke all on function public.guest_message_enqueue_reply(uuid, uuid, text, text, text, text, text, uuid, timestamptz, text, jsonb) from public, anon, authenticated;
grant execute on function public.guest_message_enqueue_reply(uuid, uuid, text, text, text, text, text, uuid, timestamptz, text, jsonb) to service_role;

-- ── 3. 발송 잡기 ────────────────────────────────────────────────────────────
-- 답장 줄은 같은 대화에서 **만든 순서대로** 나가야 한다. 바퀴 1 이 사진 5장을 보내는 동안(sending) 새 답장의 바퀴 2 가 새 글 줄을
-- 먼저 보내던 틈을 막는다: 같은 대화에 먼저 만든 끝나지 않은 답장 줄 — sending, 또는 queued 인데 이번에 같이 잡지 않는 줄
-- (다시 시도 시각이 아직 안 됨 · 목록 밖) — 이 있으면 그 줄은 이번에 잡지 않는다(queued 그대로, 다음 바퀴).
-- 조직마다 트랜잭션 잠금(pg_advisory_xact_lock)으로 잡기를 한 줄로 세워, 두 바퀴가 서로 「아직 queued」로 보고 함께 잡지 않게 한다.
-- 자동 안내 줄은 이 순서와 무관(막지도 · 막히지도 않음 — 답장 뒤에 보내고, 크레딧 선으로 오래 밀릴 수 있다).
create or replace function public.guest_message_claim_outbox(
  p_organization_id uuid,
  p_ids uuid[],
  p_now timestamptz default now()
)
returns setof public.guest_message_outbox
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtext('guest_message_claim_outbox:' || p_organization_id::text));
  return query
  update public.guest_message_outbox o
     set status = 'sending', claimed_at = p_now
   where o.organization_id = p_organization_id
     and o.id = any(p_ids)
     and o.status = 'queued'
     and (
       o.kind <> 'reply'
       or not exists (
         select 1
         from public.guest_message_outbox e
         where e.organization_id = p_organization_id
           and e.conversation_id = o.conversation_id
           and e.kind = 'reply'
           and e.id <> o.id
           and (e.created_at, e.id) < (o.created_at, o.id)
           and (
             e.status = 'sending'
             or (e.status = 'queued' and not (e.id = any(p_ids) and e.next_try_at <= p_now))
           )
       )
     )
  returning o.*;
end;
$$;
revoke all on function public.guest_message_claim_outbox(uuid, uuid[], timestamptz) from public, anon, authenticated;
grant execute on function public.guest_message_claim_outbox(uuid, uuid[], timestamptz) to service_role;

reset lock_timeout;
