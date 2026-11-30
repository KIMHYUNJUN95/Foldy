-- 손님 답장 사진에 GIF(2026-11-30). docs/product/47-guest-messaging.md §4-1 「사진 답장」 · docs/engineering/04-data-model.md
--
-- Beds24 문서: Airbnb 는 jpeg · png · gif, Booking.com 은 jpeg · png 만 받는다. 앱은 Airbnb 대화에서만 GIF 를 그대로(움직임 그대로)
-- 올리고, 다른 채널은 첫 장면을 JPEG 로 바꿔 올린다. 이 함수도 같은 규칙으로 한 번 더 막는다.
--
-- - guest_message_enqueue_reply: 202611300001 과 **같은 인자 · 같은 본문**에서 바뀐 것은 사진 검사뿐 —
--   · 형식: 대화의 channel = 'airbnb' 이면 jpeg · png · gif, 아니면 jpeg · png. (p_provider 는 늘 'beds24' 라 채널은 대화 줄에서 읽는다.)
--   · 경로 끝이 형식과 맞아야 한다(.jpg · .png · .gif).
--   인자가 같아 drop 없이 create or replace — 권한은 그대로지만 분명히 하려고 다시 건다(service_role 만).
-- - guest_message_outbox.attachments 설명에 .gif 추가.
-- - 표 · 조건 · 색인 · guest_message_claim_outbox 는 바꾸지 않는다. 저장소 버킷은 이미 image/gif 를 받는다.
--
-- 적용 순서: 앱보다 먼저든 나중이든 괜찮다 — 이 SQL 만 먼저 나가면 예전 앱은 GIF 를 보내지 않고, 새 앱만 먼저 나가면 Airbnb GIF 답장이
-- 「bad photo」로 넣기 실패(보내지지 않음 · 다시 시도 가능)한다. 되돌리기: 202611300001 의 「2. 답장 넣기」 함수 정의를 다시 돌린다
-- (queued GIF 줄이 있으면 먼저 cancelled 로).

set lock_timeout = '3s';

comment on column public.guest_message_outbox.attachments is
  '사진 답장 줄의 사진 [{path, mime, bytes, name}] — base64 없음, 경로는 guest-message-media 버킷 <org>/<conversation>/out/<upload>/<n>.jpg|png|gif (gif 는 Airbnb 만). 47 §4-1';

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
  v_channel text;
  v_mimes text[];
begin
  -- 대화가 이 조직 것인가 — 표의 (대화, 조직) 외래 키도 막지만, 사진 경로 검사 전에 분명한 오류로. 사진 형식 규칙에 쓸 채널도 함께 읽는다.
  select c.channel into v_channel
  from public.guest_conversations c
  where c.id = p_conversation_id and c.organization_id = p_organization_id;
  if not found then
    raise exception 'guest_message_enqueue_reply: conversation not in organization' using errcode = '22023';
  end if;
  -- 채널마다 받는 형식(앱 replyPhotoMimesFor 와 같은 규칙): Airbnb 만 GIF. p_provider 는 'beds24' 라 채널은 대화 줄에서 본다.
  v_mimes := case when v_channel = 'airbnb'
                  then array['image/jpeg', 'image/png', 'image/gif']
                  else array['image/jpeg', 'image/png'] end;
  if jsonb_typeof(v_photos) <> 'array' or jsonb_array_length(v_photos) > 5 then
    raise exception 'guest_message_enqueue_reply: bad photos' using errcode = '22023';
  end if;
  if not v_has_text and jsonb_array_length(v_photos) = 0 then
    raise exception 'guest_message_enqueue_reply: empty reply' using errcode = '22023';
  end if;
  -- 앱이 이미 본다(경로 모양 · 저장소에 있음 · 크기 · 앞 바이트). 여기서는 다른 조직 · 대화 경로, 이 채널이 받지 않는 형식,
  -- 형식과 다른 확장자(.jpg · .png · .gif)만 한 번 더 막는다.
  for v_photo in select value from jsonb_array_elements(v_photos) loop
    if jsonb_typeof(v_photo) <> 'object'
      or left(coalesce(v_photo->>'path', ''), length(v_prefix)) <> v_prefix
      or strpos(v_photo->>'path', '..') > 0
      or not (coalesce(v_photo->>'mime', '') = any(v_mimes))
      -- case 는 괄호 안에 — plpgsql 의 if 는 괄호 밖 첫 then 에서 조건을 끊는다.
      or right(v_photo->>'path', 4) <> (case v_photo->>'mime'
                                          when 'image/jpeg' then '.jpg'
                                          when 'image/png' then '.png'
                                          else '.gif' end) then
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

reset lock_timeout;
