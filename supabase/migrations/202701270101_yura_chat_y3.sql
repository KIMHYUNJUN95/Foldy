-- 「유라에게 묻기」 채팅 묶음 Y3 — 기억 저장 함수 + 기억 지우기 함수의 잠금 순서 고침 (docs/product/51b-yura-chat-design.md §10).
-- 여러 번 돌려도 결과가 같다. 회사 · 사람 데이터는 넣지 않는다(함수만). 표 · 칸 · 권한은 바꾸지 않는다.
--
-- 1) yura_memory_upsert(회사, 사람, 대화, 요약, 임베딩, 임베딩 모델, 덮은 시각, 읽을 때 본 지운 시각) → boolean(줄을 썼으면 true)
--   대화 하나에 기억 줄 하나(unique conversation_id)를 넣거나 고친다. 한 문장(insert … on conflict)이라 동시에 불려도 줄이 둘이 되지 않는다.
--   · 그 대화가 그 회사 · 그 사람 것이 아니면 쓰지 않는다(false).
--   · 그 사람이 지금 그 회사의 일하는 구성원(memberships.status = 'active')이 아니면 쓰지 않는다 — 요약을 만드는 사이에 빠진 사람의 기억이 새로 생기지 않는다.
--   · 「읽을 때 본 지운 시각」(p_expected_cleared_at)이 지금 대화의 memory_cleared_at 과 다르면 쓰지 않는다(is distinct from).
--     요약 작업이 글을 읽은 뒤 사용자가 「기억 지우기」를 했다는 뜻이다 — 시각 크기 비교만으로는 놓치는 경우(시계 차이 · 같은 순간)까지 막는다.
--   · 덮은 시각이 지운 시각보다 뒤가 아니면 쓰지 않는다(위 조건에 더한 두 번째 확인).
--   · 이미 있는 줄의 덮은 시각이 같거나 더 뒤면 고치지 않는다 — 늦게 끝난 옛 요약이 새 요약을 덮지 못한다.
--   · 임베딩이 없으면(만들기 실패 · 시간 모자람) null 로 저장한다. 그 줄은 검색(yura_memory_search)에 나오지 않고, 다음 요약 때 다시 채워진다.
--   security invoker · service_role 만 실행. 쓰는 권한은 Y1 이 준 것 그대로(insert · update(summary, embedding, embed_model, covers_until)).
--
-- 2) yura_memory_forget(회사, 사람, 기억) — 이름 · 인자 · 돌려주는 값 · 권한은 Y1 그대로, 본문만 바꾼다.
--   · 잠금 순서: Y1 본문은 「기억 줄 지우기 → 대화 줄 고치기」였고 저장 함수는 「대화 줄 → 기억 줄」이라, 둘이 겹치면 서로를 기다리다 멈출 수 있었다.
--     이제 둘 다 「대화 줄 먼저 → 기억 줄」이다: 기억 줄에서 대화 번호만 잠금 없이 읽고 → 대화 줄을 for no key update 로 잡고 → 기억을 지우고 → 대화에 시각을 남긴다.
--     저장 함수는 대화 줄을 for share 로 잡는다(저장끼리는 서로 막지 않고, 지우기와는 서로 기다린다).
--   · 지운 시각: now()(거래 시작 시각) 대신 clock_timestamp()(실제 시계). 긴 거래 안에서도 그 전에 쓰인 글보다 뒤 시각이 남는다.
--
-- 앱보다 먼저 적용한다. 옛 앱은 저장 함수를 부르지 않고, 지우기 함수는 부르는 모양이 같다.
--
-- 되돌리기(새 앱을 먼저 내린 뒤):
--   drop function public.yura_memory_upsert(uuid, uuid, uuid, text, extensions.vector, text, timestamptz, timestamptz);
--   yura_memory_forget 은 202701250101(Y1) 본문으로 되돌린다.

begin;

set local lock_timeout = '5s';

-- ── 1) 기억 저장 ───────────────────────────────────────────────────────────────
create or replace function public.yura_memory_upsert(
  p_organization_id uuid,
  p_user_id uuid,
  p_conversation_id uuid,
  p_summary text,
  p_embedding extensions.vector(1024),
  p_embed_model text,
  p_covers_until timestamptz,
  p_expected_cleared_at timestamptz
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_cleared_at timestamptz;
  v_written integer;
begin
  if p_organization_id is null or p_user_id is null or p_conversation_id is null or p_covers_until is null then
    return false;
  end if;

  -- 잠금 순서: 대화 줄 먼저(지우기 함수와 같다), 그 다음에 기억 줄.
  select c.memory_cleared_at
    into v_cleared_at
    from public.yura_conversations c
   where c.id = p_conversation_id
     and c.organization_id = p_organization_id
     and c.user_id = p_user_id
     for share;
  if not found then
    return false;
  end if;
  if v_cleared_at is distinct from p_expected_cleared_at then
    return false;
  end if;
  if v_cleared_at is not null and p_covers_until <= v_cleared_at then
    return false;
  end if;
  if not exists (
    select 1
      from public.memberships ms
     where ms.organization_id = p_organization_id
       and ms.user_id = p_user_id
       and ms.status = 'active'
  ) then
    return false;
  end if;

  insert into public.yura_memories as m (organization_id, user_id, conversation_id, summary, embedding, embed_model, covers_until)
  values (
    p_organization_id,
    p_user_id,
    p_conversation_id,
    p_summary,
    p_embedding,
    case when p_embedding is null then null else p_embed_model end,
    p_covers_until
  )
  on conflict (conversation_id) do update
    set summary = excluded.summary,
        embedding = excluded.embedding,
        embed_model = excluded.embed_model,
        covers_until = excluded.covers_until
    where m.covers_until < excluded.covers_until;
  get diagnostics v_written = row_count;
  return v_written > 0;
end;
$$;

revoke all on function public.yura_memory_upsert(uuid, uuid, uuid, text, extensions.vector, text, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.yura_memory_upsert(uuid, uuid, uuid, text, extensions.vector, text, timestamptz, timestamptz) to service_role;

comment on function public.yura_memory_upsert(uuid, uuid, uuid, text, extensions.vector, text, timestamptz, timestamptz) is
  'Yura chat memory: insert or refresh the single memory row of a conversation. Refuses other owners, non-active members, a memory_cleared_at that changed since the caller read it, summaries older than memory_cleared_at, and summaries not newer than the stored one.';

-- ── 2) 기억 하나 지우기 — 잠금 순서 · 시각만 고친다 ──────────────────────────────────
create or replace function public.yura_memory_forget(
  p_organization_id uuid,
  p_user_id uuid,
  p_memory_id uuid
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_conversation_id uuid;
  v_deleted integer;
begin
  -- 대화 번호만 읽는다(잠그지 않는다). 기억 줄의 대화 번호는 바뀌지 않는다.
  select m.conversation_id
    into v_conversation_id
    from public.yura_memories m
   where m.id = p_memory_id
     and m.organization_id = p_organization_id
     and m.user_id = p_user_id;
  if v_conversation_id is null then
    return false;
  end if;

  -- 잠금 순서: 대화 줄 먼저(저장 함수와 같다).
  perform 1
     from public.yura_conversations c
    where c.id = v_conversation_id
      and c.organization_id = p_organization_id
      and c.user_id = p_user_id
      for no key update;
  if not found then
    return false;
  end if;

  delete from public.yura_memories m
   where m.id = p_memory_id
     and m.organization_id = p_organization_id
     and m.user_id = p_user_id;
  get diagnostics v_deleted = row_count;
  if v_deleted = 0 then
    -- 기다리는 사이 다른 지우기가 먼저 끝났다 — 그쪽이 시각을 남겼다.
    return false;
  end if;

  update public.yura_conversations c
     set memory_cleared_at = clock_timestamp()
   where c.id = v_conversation_id
     and c.organization_id = p_organization_id
     and c.user_id = p_user_id;
  if not found then
    raise exception 'yura_memory_forget: conversation missing' using errcode = 'P0002';
  end if;
  return true;
end
$$;
revoke all on function public.yura_memory_forget(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.yura_memory_forget(uuid, uuid, uuid) to service_role;

commit;
