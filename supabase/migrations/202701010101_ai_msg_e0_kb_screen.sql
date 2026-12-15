-- AI 손님 메시지 묶음 E0 — 지식베이스 화면 서버. docs/product/51a §10 · §10-8.
--
-- 1) knowledge_candidates.room_id — 방 단위 후보(넘긴 일 대화의 방). 조직 포함 외래 키 · 방이 지워지면 null.
-- 2) 지원 접근(운영자 지원 보기)은 KB 표 4개를 읽기만(51a §9-2a 와 같은 갈래, §10-4 「묶음 E 에서 정함」).
--    쓰기 정책은 그대로 없음 — 서버 액션이 지원 세션 쓰기를 forbidden 으로 막는다. 회사 선택 RESTRICTIVE 정책은 그대로.
-- 3) ai_kb_search — 고른 언어 글이 없으면 **회사 기본 언어(organizations.default_locale) 글**을 먼저 준다(결정 4:
--    빠진 언어는 기본 언어 답을 번역). 그 밖(범위 순서 · 기간 · 거르기)은 202612290101 그대로.
-- 4) ai_kb_usage_counts(조직, 언제부터, 항목들) — 「지난 30일 N번 쓰임」. ai_runs.kb_item_ids 를 센다(시험 실행 제외).
--    service_role 만 실행.
--
-- 되돌리기:
--   drop function public.ai_kb_usage_counts(uuid, timestamptz, uuid[]);
--   (ai_kb_search 는 202612290101 본문으로 다시 create or replace)
--   policies: 202612260102 의 「<표>: viewers can read」 본문(has_capability 만)으로 다시 만든다.
--   alter table public.knowledge_candidates drop constraint knowledge_candidates_room_fkey, drop column room_id;

set lock_timeout = '5s';

-- ── 1) 후보 방 칸 ────────────────────────────────────────────────────────────────
alter table public.knowledge_candidates add column if not exists room_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'knowledge_candidates_room_fkey') then
    alter table public.knowledge_candidates
      add constraint knowledge_candidates_room_fkey foreign key (room_id, organization_id)
        references public.rooms (id, organization_id) on delete set null (room_id);
  end if;
end $$;

create index if not exists knowledge_candidates_room_idx on public.knowledge_candidates (room_id) where room_id is not null;

comment on column public.knowledge_candidates.room_id is 'Room-scoped candidate (e.g. handoff conversation room). Bundle E0.';

-- ── 2) 지원 접근 읽기 갈래 ───────────────────────────────────────────────────────
do $$
declare
  t text;
begin
  foreach t in array array['knowledge_items', 'knowledge_item_texts', 'knowledge_topics_custom', 'knowledge_candidates'] loop
    execute format('drop policy if exists %I on public.%I', t || ': viewers can read', t);
    execute format(
      'create policy %I on public.%I as permissive for select to authenticated using ('
      || '(public.has_capability(organization_id, (select auth.uid()), %L))'
      || ' or organization_id = any ((select public.platform_access_organization_ids())::uuid[]))',
      t || ': viewers can read', t, 'guest_messages.view'
    );
  end loop;
end
$$;

-- ── 3) 검색: 빠진 언어는 회사 기본 언어 글 ───────────────────────────────────────
create or replace function public.ai_kb_search(
  p_organization_id uuid,
  p_building_id uuid default null,
  p_room_id uuid default null,
  p_audience text default 'booked',
  p_lang text default null,
  p_topic_keys text[] default null,
  p_now timestamptz default now(),
  p_limit integer default 20
)
returns table (
  item_id uuid,
  scope text,
  topic_key text,
  audience text,
  building_id uuid,
  room_id uuid,
  valid_from date,
  valid_until date,
  status text,
  lang text,
  body text
)
language sql
stable
set search_path = ''
as $$
  with org as (
    select (p_now at time zone o.timezone)::date as today, o.default_locale::text as base_lang
    from public.organizations o
    where o.id = p_organization_id
  ),
  picked as (
    select
      k.*,
      org.base_lang,
      rank() over (
        partition by k.topic_key
        order by case k.scope when 'room' then 0 when 'building' then 1 else 2 end
      ) as scope_rank
    from public.knowledge_items k
    cross join org
    where k.organization_id = p_organization_id
      and k.status = 'approved'
      and k.audience <> 'staff_only'
      and (p_audience = 'booked' or k.audience = 'inquiry')
      and (k.valid_from is null or k.valid_from <= org.today)
      and (k.valid_until is null or k.valid_until >= org.today)
      and (
        k.scope = 'org'
        or (k.scope = 'building' and p_building_id is not null and k.building_id = p_building_id)
        or (k.scope = 'room' and p_room_id is not null and k.room_id = p_room_id)
      )
      and (p_topic_keys is null or k.topic_key = any (p_topic_keys))
  )
  select
    p.id, p.scope, p.topic_key, p.audience, p.building_id, p.room_id, p.valid_from, p.valid_until, p.status,
    t.lang, t.body
  from picked p
  left join lateral (
    select x.lang, x.body
    from public.knowledge_item_texts x
    where x.item_id = p.id and x.organization_id = p_organization_id
    order by (x.lang = p_lang) desc nulls last, (x.lang = p.base_lang) desc nulls last, x.machine_translated, x.lang
    limit 1
  ) t on true
  where p.scope_rank = 1
  order by case p.scope when 'room' then 0 when 'building' then 1 else 2 end, p.topic_key, p.id
  limit greatest(1, least(coalesce(p_limit, 20), 100));
$$;

revoke all on function public.ai_kb_search(uuid, uuid, uuid, text, text, text[], timestamptz, integer) from public, anon, authenticated;
grant execute on function public.ai_kb_search(uuid, uuid, uuid, text, text, text[], timestamptz, integer) to service_role;

-- ── 4) 쓰인 횟수 ─────────────────────────────────────────────────────────────────
-- ai_runs_org_created_idx (organization_id, created_at desc) 로 회사 · 기간을 먼저 좁힌다.
create or replace function public.ai_kb_usage_counts(
  p_organization_id uuid,
  p_since timestamptz,
  p_item_ids uuid[] default null
)
returns table (item_id uuid, uses bigint)
language sql
stable
set search_path = ''
as $$
  select u.item_id, count(*)::bigint as uses
  from public.ai_runs r
  cross join lateral unnest(r.kb_item_ids) as u(item_id)
  where r.organization_id = p_organization_id
    and r.created_at >= p_since
    and r.eval_set_id is null
    and (p_item_ids is null or u.item_id = any (p_item_ids))
  group by u.item_id;
$$;

revoke all on function public.ai_kb_usage_counts(uuid, timestamptz, uuid[]) from public, anon, authenticated;
grant execute on function public.ai_kb_usage_counts(uuid, timestamptz, uuid[]) to service_role;

comment on function public.ai_kb_usage_counts(uuid, timestamptz, uuid[]) is
  'KB item evidence use counts since p_since (ai_runs.kb_item_ids, eval runs excluded). service_role only. Bundle E0.';
