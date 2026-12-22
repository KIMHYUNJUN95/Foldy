-- 「유라에게 묻기」 채팅 묶음 Y1 — 대화 · 글 · 기억 표와 RLS (docs/product/51b-yura-chat-design.md · 51 §6-3).
-- 여러 번 돌려도 결과가 같다. 회사 · 사람 데이터는 넣지 않는다(스키마만).
--
-- 1) yura_conversations — 대화 한 줄 = 한 회사의 한 사람 것. 보관(archived_at) · 즐겨찾기(favorited_at) · 마지막 글 시각.
-- 2) yura_messages — 대화의 글(사용자 · 유라). 한 번 쓰면 고치지 않는다. seq 가 읽는 순서 · 더 보기 기준.
-- 3) yura_memories — 대화 하나에 요약 한 줄 + 임베딩(KB 와 같은 1024 차원). 대화를 지우면 같이 지워진다(외래 키 cascade).
-- 4) ai_org_settings.yura_memory_enabled — 회사 설정 「유라 기억」(기본 켜짐. 줄이 없는 회사도 켜짐으로 읽는다).
-- 5) 사용량 — ai_runs 에 kind 'yura_chat' · 'yura_memory', product 'yura'. 회사 · 플랫폼 비용 합과 한도 예약(ai_run_reserve)이 이것도 센다.
-- 6) yura_conversation_search(회사, 검색어) — 내 대화의 제목 · 글 찾기(글자 그대로, pg_trgm). 부른 사람의 RLS 로 돈다.
-- 8) yura_memory_forget(회사, 사람, 기억) — 기억 지우기 + 대화에 지운 시각 남기기를 한 번에. service_role 만.
-- 7) yura_memory_search(회사, 사람, 임베딩) — 내 기억에서 가까운 것. service_role 만(임베딩 칸은 화면에 주지 않는다).
--
-- 누가 읽나: 본인만. 정책 = user_id = auth.uid()(허용) AND 고른 회사(제한). 다른 직원 · 어드민 · 운영자 지원 보기 갈래 없음.
-- 누가 쓰나: service_role(서버가 세션의 회사 · 사람으로만 쓴다). 사람(authenticated)은 select 만.
--   글 · 기억은 (대화, 회사, 사람) 세 칸이 함께 대화를 가리킨다 — 서버 버그가 있어도 남의 대화에 글을 붙일 수 없다.
--   service_role 도 필요한 것만: 대화의 주인(회사 · 사람)은 못 바꾸고, 글은 넣기만, TRUNCATE 없음.
-- 계정을 지우면(auth.users) 대화 → 글 · 기억이 모두 같이 지워진다. 회사를 지워도 같다.
--
-- 앱보다 먼저 적용한다. 옛 앱은 새 표 · 새 kind 를 쓰지 않는다(비용 합 · 예약 함수는 옛 kind 에 대해 결과가 같다).
--
-- 되돌리기(새 앱을 먼저 내린 뒤):
--   drop function public.yura_memory_forget(uuid, uuid, uuid);
--   drop function public.yura_memory_search(uuid, uuid, extensions.vector, integer, uuid);
--   drop function public.yura_conversation_search(uuid, text, integer);
--   drop table public.yura_memories, public.yura_messages, public.yura_conversations;
--   drop function public.yura_messages_touch_conversation();
--   alter table public.ai_org_settings drop column yura_memory_enabled;
--   delete from public.ai_runs where kind in ('yura_chat', 'yura_memory');
--   ai_runs_kind_check · ai_runs_product_check · guest_reply_assist_cost_since_org · guest_reply_assist_cost_since ·
--   ai_run_reserve · 색인 ai_runs_reserved_cost_idx 는 202701110101(product 는 202612260102) 본문으로 되돌리고 ai_runs_capped_cost_idx 를 지운다.

begin;

set local lock_timeout = '5s';

create extension if not exists vector with schema extensions;
create extension if not exists pg_trgm with schema extensions;

-- ── 1) 대화 ────────────────────────────────────────────────────────────────────
create table if not exists public.yura_conversations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  -- 빈 글 = 아직 제목 없음(화면이 「새 대화」로 보여 준다).
  title text not null default '' check (char_length(title) <= 200),
  archived_at timestamptz,
  favorited_at timestamptz,
  is_favorite boolean generated always as (favorited_at is not null) stored,
  last_message_at timestamptz not null default now(),
  -- 사용자가 이 대화의 기억을 지운 시각. 그 전의 글은 다시 요약하지 않는다(지운 기억이 되살아나지 않게).
  memory_cleared_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint yura_conversations_owner_key unique (id, organization_id, user_id)
);
-- 목록: 내 것 · 보관 안 한 것 · 즐겨찾기 먼저 · 마지막 글 최신순.
create index if not exists yura_conversations_list_idx
  on public.yura_conversations (user_id, organization_id, is_favorite desc, last_message_at desc, id desc)
  where archived_at is null;
create index if not exists yura_conversations_archived_idx
  on public.yura_conversations (user_id, organization_id, last_message_at desc, id desc)
  where archived_at is not null;
create index if not exists yura_conversations_org_idx on public.yura_conversations (organization_id);

-- ── 2) 글 ─────────────────────────────────────────────────────────────────────
create table if not exists public.yura_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  user_id uuid not null,
  conversation_id uuid not null,
  seq bigint generated always as identity,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (char_length(content) between 1 and 100000),
  -- 물을 때 보고 있던 화면(「이 예약」) — 가리키는 값만(종류 · id · 경로). 업무 데이터 사본은 넣지 않는다.
  context jsonb check (context is null or jsonb_typeof(context) = 'object'),
  -- 답의 근거 카드(Y2 가 채운다) — 가리키는 값만. 답할 때마다 지금 권한으로 다시 읽는다.
  evidence jsonb not null default '[]'::jsonb check (jsonb_typeof(evidence) = 'array'),
  ai_run_id uuid,
  created_at timestamptz not null default now(),
  constraint yura_messages_conversation_fkey foreign key (conversation_id, organization_id, user_id)
    references public.yura_conversations (id, organization_id, user_id) on delete cascade,
  constraint yura_messages_ai_run_fkey foreign key (ai_run_id, organization_id)
    references public.ai_runs (id, organization_id) on delete set null (ai_run_id)
);
create unique index if not exists yura_messages_conversation_seq_key on public.yura_messages (conversation_id, seq desc);
create index if not exists yura_messages_ai_run_idx on public.yura_messages (ai_run_id) where ai_run_id is not null;
-- 글자 그대로 찾기(ilike '%…%') — 3글자 이상 검색어가 이 색인을 쓴다. 더 짧으면 내 글만 차례로 읽는다.
create index if not exists yura_messages_content_trgm_idx
  on public.yura_messages using gin (content extensions.gin_trgm_ops);
create index if not exists yura_messages_owner_idx on public.yura_messages (user_id, organization_id);

-- ── 3) 기억 ────────────────────────────────────────────────────────────────────
create table if not exists public.yura_memories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  user_id uuid not null,
  conversation_id uuid not null,
  summary text not null check (char_length(btrim(summary)) between 1 and 4000),
  -- null = 아직 임베딩 못 함(다음에 다시). 화면에는 주지 않는다.
  embedding extensions.vector(1024),
  embed_model text,
  -- 이 요약이 담은 마지막 글의 시각 — 그 뒤 글이 있으면 다시 요약한다.
  covers_until timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint yura_memories_conversation_key unique (conversation_id),
  constraint yura_memories_conversation_fkey foreign key (conversation_id, organization_id, user_id)
    references public.yura_conversations (id, organization_id, user_id) on delete cascade
);
-- 한 사람의 기억은 많지 않다 — 내 것만 추린 뒤 정확히 비교한다(HNSW 는 사람으로 거르면 놓치는 줄이 생긴다).
create index if not exists yura_memories_owner_idx on public.yura_memories (user_id, organization_id, created_at desc);

-- ── 4) 회사 설정 ───────────────────────────────────────────────────────────────
alter table public.ai_org_settings add column if not exists yura_memory_enabled boolean not null default true;
comment on column public.ai_org_settings.yura_memory_enabled is
  'Yura chat memory switch (51b). Default on; a missing row also reads as on. Off = no new memories are made or used.';

-- ── updated_at · 마지막 글 시각 ─────────────────────────────────────────────────
drop trigger if exists yura_conversations_set_updated_at on public.yura_conversations;
create trigger yura_conversations_set_updated_at before update on public.yura_conversations
  for each row execute function public.set_updated_at();
drop trigger if exists yura_memories_set_updated_at on public.yura_memories;
create trigger yura_memories_set_updated_at before update on public.yura_memories
  for each row execute function public.set_updated_at();

create or replace function public.yura_messages_touch_conversation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.yura_conversations c
     set last_message_at = greatest(c.last_message_at, new.created_at)
   where c.id = new.conversation_id;
  return null;
end
$$;
revoke all on function public.yura_messages_touch_conversation() from public, anon, authenticated, service_role;

drop trigger if exists yura_messages_touch_conversation on public.yura_messages;
create trigger yura_messages_touch_conversation after insert on public.yura_messages
  for each row execute function public.yura_messages_touch_conversation();

-- ── RLS · 권한 ─────────────────────────────────────────────────────────────────
do $$
declare
  t text;
begin
  foreach t in array array['yura_conversations', 'yura_messages', 'yura_memories'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('drop policy if exists %I on public.%I', t || ': owner can read', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (user_id = (select auth.uid()))',
      t || ': owner can read', t
    );
    execute format('drop policy if exists %I on public.%I', 'org selected: ' || t, t);
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated using (organization_id = any ((select public.selected_organization_ids())::uuid[]))',
      'org selected: ' || t, t
    );
  end loop;
end
$$;

grant select on public.yura_conversations, public.yura_messages to authenticated;
-- 임베딩 칸은 화면에 주지 않는다.
grant select (id, organization_id, user_id, conversation_id, summary, covers_until, created_at, updated_at)
  on public.yura_memories to authenticated;

-- service_role: 대화의 주인 칸(organization_id · user_id)은 고칠 수 없다. 글은 넣기만(지우기는 대화 cascade).
grant select, insert, delete on public.yura_conversations to service_role;
grant update (title, archived_at, favorited_at, memory_cleared_at) on public.yura_conversations to service_role;
grant select, insert on public.yura_messages to service_role;
grant select, insert, delete on public.yura_memories to service_role;
grant update (summary, embedding, embed_model, covers_until) on public.yura_memories to service_role;

-- 글 순서 번호의 시퀀스: Supabase 기본 권한이 새 시퀀스를 모두에게 열어 둔다 → 닫는다.
-- identity 칸은 넣을 때 시퀀스 권한을 보지 않으므로 서버의 글 넣기는 그대로 된다. 직접 nextval · setval 만 막힌다.
do $$
declare
  v_seq text := pg_get_serial_sequence('public.yura_messages', 'seq');
begin
  if v_seq is not null then
    execute format('revoke all on sequence %s from public, anon, authenticated, service_role', v_seq);
  end if;
end
$$;

-- ── 5) 사용량 ──────────────────────────────────────────────────────────────────
alter table public.ai_runs drop constraint if exists ai_runs_kind_check;
alter table public.ai_runs
  add constraint ai_runs_kind_check
  check (kind in ('draft', 'auto_send', 'classify', 'translate', 'embed', 'kb_extract', 'eval', 'test_chat', 'yura_chat', 'yura_memory'));
alter table public.ai_runs drop constraint if exists ai_runs_product_check;
alter table public.ai_runs
  add constraint ai_runs_product_check
  check (product in ('guest_message', 'pricing', 'checkin', 'yura'));

create index if not exists ai_runs_capped_cost_idx
  on public.ai_runs (created_at)
  where kind in ('kb_extract', 'test_chat', 'yura_chat', 'yura_memory') and eval_set_id is null and cost_micro_usd > 0;
drop index if exists public.ai_runs_reserved_cost_idx;

-- 202701110101 본문 + 'yura_chat' · 'yura_memory'.
create or replace function public.guest_reply_assist_cost_since_org(p_organization_id uuid, p_since timestamptz)
returns bigint
language sql
stable
set search_path = ''
as $$
  select (
    coalesce((select sum(e.cost_micro_usd) from public.guest_reply_assist_events e
      where e.organization_id = p_organization_id and e.created_at >= p_since and e.cost_micro_usd > 0), 0)
    + coalesce((select sum(r.cost_micro_usd) from public.guest_reply_candidate_runs r
      where r.organization_id = p_organization_id and r.started_at >= p_since and r.cost_micro_usd > 0), 0)
    + coalesce((select sum(a.cost_micro_usd) from public.ai_runs a
      where a.organization_id = p_organization_id and a.kind in ('kb_extract', 'test_chat', 'yura_chat', 'yura_memory')
        and a.eval_set_id is null and a.created_at >= p_since and a.cost_micro_usd > 0), 0)
  )::bigint
$$;
revoke all on function public.guest_reply_assist_cost_since_org(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.guest_reply_assist_cost_since_org(uuid, timestamptz) to service_role;

create or replace function public.guest_reply_assist_cost_since(p_since timestamptz)
returns bigint
language sql
stable
set search_path = ''
as $$
  select (
    coalesce((select sum(e.cost_micro_usd) from public.guest_reply_assist_events e
      where e.created_at >= p_since and e.cost_micro_usd > 0), 0)
    + coalesce((select sum(r.cost_micro_usd) from public.guest_reply_candidate_runs r
      where r.started_at >= p_since and r.cost_micro_usd > 0), 0)
    + coalesce((select sum(a.cost_micro_usd) from public.ai_runs a
      where a.kind in ('kb_extract', 'test_chat', 'yura_chat', 'yura_memory') and a.eval_set_id is null
        and a.created_at >= p_since and a.cost_micro_usd > 0), 0)
  )::bigint
$$;
revoke all on function public.guest_reply_assist_cost_since(timestamptz) from public, anon, authenticated;
grant execute on function public.guest_reply_assist_cost_since(timestamptz) to service_role;

-- null = 한도를 넘어 예약하지 않음. 초안 예약과 같은 잠금. 유라 kind 는 product 'yura' 로 남긴다.
create or replace function public.ai_run_reserve(
  p_organization_id uuid,
  p_kind text,
  p_since timestamptz,
  p_org_cap_micro_usd bigint,
  p_platform_cap_micro_usd bigint,
  p_reserve_micro_usd bigint
)
returns uuid
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_reserve bigint := greatest(coalesce(p_reserve_micro_usd, 0), 0);
  v_id uuid;
begin
  if p_kind is null or p_kind not in ('kb_extract', 'test_chat', 'yura_chat', 'yura_memory') then
    raise exception 'ai_run_reserve: kind' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('guest_reply_assist_cap'));
  if public.guest_reply_assist_cost_since_org(p_organization_id, p_since) + v_reserve > coalesce(p_org_cap_micro_usd, 0) then
    return null;
  end if;
  if public.guest_reply_assist_cost_since(p_since) + v_reserve > coalesce(p_platform_cap_micro_usd, 0) then
    return null;
  end if;
  insert into public.ai_runs (organization_id, product, kind, cost_micro_usd)
  values (p_organization_id, case when p_kind in ('yura_chat', 'yura_memory') then 'yura' else 'guest_message' end, p_kind, v_reserve)
  returning id into v_id;
  return v_id;
end
$$;
revoke all on function public.ai_run_reserve(uuid, text, timestamptz, bigint, bigint, bigint) from public, anon, authenticated;
grant execute on function public.ai_run_reserve(uuid, text, timestamptz, bigint, bigint, bigint) to service_role;

-- ── 6) 내 대화 찾기 ─────────────────────────────────────────────────────────────
-- 부른 사람의 권한(RLS)으로 돈다 + 함수 안에서도 본인 줄만. 검색어는 글자 그대로(%, _ 는 보통 글자).
-- 보관한 대화도 찾는다(archived_at 을 함께 돌려준다). 맞은 글은 대화마다 가장 최근 것 하나.
create or replace function public.yura_conversation_search(
  p_organization_id uuid,
  p_query text,
  p_limit integer default 30
)
returns table (
  conversation_id uuid,
  title text,
  archived_at timestamptz,
  favorited_at timestamptz,
  last_message_at timestamptz,
  title_hit boolean,
  matched_message_id uuid,
  snippet text
)
language sql
stable
security invoker
set search_path = ''
as $$
  with q as (
    select
      '%' || replace(replace(replace(btrim(p_query), '\', '\\'), '%', '\%'), '_', '\_') || '%' as pattern,
      lower(btrim(p_query)) as needle
    where char_length(btrim(coalesce(p_query, ''))) between 1 and 100
  ),
  hit as (
    select distinct on (m.conversation_id) m.conversation_id, m.id, m.content
    from public.yura_messages m
    cross join q
    where m.organization_id = p_organization_id
      and m.user_id = (select auth.uid())
      and m.content ilike q.pattern
    order by m.conversation_id, m.seq desc
  )
  select
    c.id, c.title, c.archived_at, c.favorited_at, c.last_message_at,
    c.title ilike q.pattern,
    h.id,
    case when h.id is null then null
      else substr(h.content, greatest(1, strpos(lower(h.content), q.needle) - 40), 200) end
  from public.yura_conversations c
  cross join q
  left join hit h on h.conversation_id = c.id
  where c.organization_id = p_organization_id
    and c.user_id = (select auth.uid())
    and (c.title ilike q.pattern or h.id is not null)
  order by c.last_message_at desc, c.id desc
  limit greatest(1, least(coalesce(p_limit, 30), 100));
$$;
revoke all on function public.yura_conversation_search(uuid, text, integer) from public, anon, service_role;
grant execute on function public.yura_conversation_search(uuid, text, integer) to authenticated;

-- ── 7) 내 기억에서 가까운 것 ────────────────────────────────────────────────────
-- 첫 인자는 회사, 둘째는 사람(51 §4-3). 서버가 세션의 값으로만 부른다. 지금 열어 둔 대화는 뺄 수 있다.
create or replace function public.yura_memory_search(
  p_organization_id uuid,
  p_user_id uuid,
  p_embedding extensions.vector(1024),
  p_limit integer default 5,
  p_exclude_conversation_id uuid default null
)
returns table (
  memory_id uuid,
  conversation_id uuid,
  summary text,
  similarity double precision,
  created_at timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    m.id, m.conversation_id, m.summary,
    1 - (m.embedding operator(extensions.<=>) p_embedding)::double precision,
    m.created_at
  from public.yura_memories m
  where m.organization_id = p_organization_id
    and m.user_id = p_user_id
    and m.embedding is not null
    and (p_exclude_conversation_id is null or m.conversation_id <> p_exclude_conversation_id)
  order by m.embedding operator(extensions.<=>) p_embedding, m.id
  limit greatest(1, least(coalesce(p_limit, 5), 20));
$$;
revoke all on function public.yura_memory_search(uuid, uuid, extensions.vector, integer, uuid) from public, anon, authenticated;
grant execute on function public.yura_memory_search(uuid, uuid, extensions.vector, integer, uuid) to service_role;

-- ── 8) 기억 하나 지우기 ─────────────────────────────────────────────────────────
-- 기억을 지우고 그 대화에 「여기까지는 다시 요약하지 않음」 시각을 남기는 일을 한 번에 한다(둘 다 되거나 둘 다 안 된다).
-- 따로 하면 한쪽만 된 채 남을 수 있다: 시각만 남고 기억이 남거나, 기억은 지워졌는데 같은 글로 다시 생기거나.
-- 첫 인자는 회사, 둘째는 사람. 내 기억이 아니면 false(아무것도 바꾸지 않는다). service_role 만.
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
begin
  delete from public.yura_memories m
   where m.id = p_memory_id
     and m.organization_id = p_organization_id
     and m.user_id = p_user_id
  returning m.conversation_id into v_conversation_id;
  if v_conversation_id is null then
    return false;
  end if;
  update public.yura_conversations c
     set memory_cleared_at = now()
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

comment on table public.yura_conversations is 'Yura chat conversations (51b). One owner (organization, user); only the owner can read. Hard delete.';
comment on table public.yura_messages is 'Yura chat messages (51b). Insert-only; removed with the conversation.';
comment on table public.yura_memories is 'Yura per-conversation memory summary + embedding (51b). Removed with the conversation.';

commit;
