-- AI 손님 메시지 — 설비 체크표 · 객실별 답 · 자료에서 자동 채우기. docs/product/51a §10-18.
--
-- 표 4개(모두 회사별 · 조직 포함 외래 키 · 건물 / 방 / 참고 자료가 지워지면 같이 지워짐):
--   equipment_kinds_custom — 회사가 더한 설비 종류(기본 5종은 코드 사전에 있어 줄이 없다). key 는 `custom_…`.
--   equipment_values       — 사람이 정한 값(있음 / 없음). 건물 단위 종류는 building_id, 방 단위 종류는 room_id 하나만.
--   equipment_findings     — 자료(참고 자료 대목 · 채널 리스팅)에서 AI 가 읽은 값 + 근거 인용. 사람 값은 건드리지 않는다.
--   equipment_fill_runs    — 자료 하나를 마지막으로 채운 기록(내용 해시 + 종류 + 지시문 판이 같으면 다시 채우지 않는다).
--
-- 권한: 읽기 = 같은 회사 `guest_messages.view`(지원 보기 포함) + 「고른 회사만」 RESTRICTIVE. 사람 쓰기 정책 없음 —
--   쓰기는 서버(service_role)가 세션 조직으로만. anon · authenticated 는 TRUNCATE · REFERENCES · TRIGGER 등 없음(REVOKE ALL 뒤 SELECT 만).
--
-- 함수(모두 service_role 만 · search_path ''):
--   ai_kb_search(…, p_layered boolean default false) — true 면 주제마다 회사 · 건물 · 방 답을 같이(좁은 답 먼저). 기본값은 지금처럼
--     가장 좁은 답 하나라, 이 마이그레이션을 배포보다 먼저 적용해도 지금 코드가 그대로 돈다. 인자가 늘어 옛 서명은 지우고 다시 만든다.
--     한도(p_limit)는 주제 단위로 자른다 — 한 주제의 회사 · 건물 · 방 답이 갈라져 반쪽만 나가지 않게.
--   ai_kb_approve_rooms — 후보를 여러 방에 한 번에 승인(방마다 항목 하나 · 같은 글). 후보 잡기 · 겹침 검사 · 항목 · 글 · 후보 잇기를 한 트랜잭션으로.
--   ai_kb_undo_approve_many — 그 승인을 한 트랜잭션으로 되돌린다. 묶음은 함수가 직접 찾는다(같은 출처 표시 + 같은 승인 시각) —
--     부르는 쪽이 항목 id 를 안 넘기거나 일부만 넘겨도 반쪽이 남지 않는다.
--   ai_equipment_set — 사람 값 여러 건물 / 방을 한 트랜잭션으로 쓰기 · 지우기(모든 id 가 이 회사 것인지 · 설비 단위와 칸이 맞는지 안에서 다시 본다).
--   ai_equipment_store_findings — 자료 하나의 읽은 값을 통째로 바꾸고 실행 기록을 닫는다. 읽은 뒤 자료 글이 바뀌었거나(해시) 다시
--     가리기가 걸렸으면 저장하지 않는다(-2).
--
-- 되돌리기 — **코드를 먼저 되돌린다.** 새 코드는 p_layered · 아래 함수들을 부르므로 함수를 먼저 지우면 초안 · 판정 · 승인이 깨진다.
--   또 새 방식으로 답을 승인한 뒤(「건물 · 방 답은 회사 답에 더하는 말」로 쓴 답) **코드만** 되돌리면, 옛 코드는 가장 좁은 답 하나만
--   읽어서 회사 답 없이 덧붙이는 말만 — 반쪽 답이 — 손님에게 나간다. 코드를 되돌리기 전에 그 사이 승인한 건물 · 방 답
--   (knowledge_items.scope in ('building','room') · approved_at ≥ 배포 시각)을 혼자서도 읽히는 글인지 확인하거나 보관으로 돌린다.
--   drop function public.ai_equipment_store_findings(uuid, text, uuid, text, jsonb, text, integer, integer, text);
--   drop function public.ai_equipment_set(uuid, uuid, text, text, text, uuid[], uuid[]);
--   drop function public.ai_kb_undo_approve_many(uuid, uuid, uuid[], uuid[], integer);
--   drop function public.ai_kb_approve_rooms(uuid, uuid, uuid[], uuid[], text, text, text, text, date, date, jsonb);
--   drop function public.ai_kb_search(uuid, uuid, uuid, text, text, text[], timestamptz, integer, boolean);
--   -- 그 뒤 202701010101 의 ai_kb_search(8 인자) 정의 · 권한을 다시 실행한다.
--   drop table public.equipment_fill_runs, public.equipment_findings, public.equipment_values, public.equipment_kinds_custom;

begin;
set local lock_timeout = '5s';

-- ── 1) 표 ────────────────────────────────────────────────────────────────────────
create table if not exists public.equipment_kinds_custom (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  key text not null check (key ~ '^custom_[a-z0-9]{6,24}$'),
  level text not null check (level in ('building', 'room')),
  name jsonb not null check (jsonb_typeof(name) = 'object'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint equipment_kinds_custom_org_key unique (organization_id, key)
);

create table if not exists public.equipment_values (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  kind_key text not null check (kind_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  building_id uuid,
  room_id uuid,
  value text not null check (value in ('present', 'absent')),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint equipment_values_target_check check ((building_id is null) <> (room_id is null)),
  constraint equipment_values_building_fkey foreign key (building_id, organization_id)
    references public.buildings (id, organization_id) on delete cascade,
  constraint equipment_values_room_fkey foreign key (room_id, organization_id)
    references public.rooms (id, organization_id) on delete cascade
);
create unique index if not exists equipment_values_building_key
  on public.equipment_values (organization_id, kind_key, building_id) where building_id is not null;
create unique index if not exists equipment_values_room_key
  on public.equipment_values (organization_id, kind_key, room_id) where room_id is not null;
create index if not exists equipment_values_building_idx on public.equipment_values (building_id) where building_id is not null;
create index if not exists equipment_values_room_idx on public.equipment_values (room_id) where room_id is not null;
create index if not exists equipment_values_updated_by_idx on public.equipment_values (updated_by) where updated_by is not null;

create table if not exists public.equipment_findings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  source_kind text not null check (source_kind in ('reference', 'listing')),
  source_id uuid,
  listing_id text check (listing_id is null or listing_id ~ '^[0-9]{4,24}$'),
  kind_key text not null check (kind_key ~ '^[a-z][a-z0-9_]{1,39}$'),
  building_id uuid,
  room_id uuid,
  value text not null check (value in ('present', 'absent')),
  quote text check (quote is null or char_length(quote) between 1 and 500),
  title text not null check (char_length(title) between 1 and 300),
  created_at timestamptz not null default now(),
  constraint equipment_findings_target_check check ((building_id is null) <> (room_id is null)),
  constraint equipment_findings_source_check check (
    (source_kind = 'reference' and source_id is not null and listing_id is null)
    or (source_kind = 'listing' and source_id is null and listing_id is not null)
  ),
  constraint equipment_findings_source_fkey foreign key (source_id, organization_id)
    references public.knowledge_sources (id, organization_id) on delete cascade,
  constraint equipment_findings_building_fkey foreign key (building_id, organization_id)
    references public.buildings (id, organization_id) on delete cascade,
  constraint equipment_findings_room_fkey foreign key (room_id, organization_id)
    references public.rooms (id, organization_id) on delete cascade
);
create index if not exists equipment_findings_org_kind_idx on public.equipment_findings (organization_id, kind_key);
create index if not exists equipment_findings_source_idx on public.equipment_findings (source_id) where source_id is not null;
create index if not exists equipment_findings_listing_idx on public.equipment_findings (organization_id, listing_id) where listing_id is not null;
create index if not exists equipment_findings_building_idx on public.equipment_findings (building_id) where building_id is not null;
create index if not exists equipment_findings_room_idx on public.equipment_findings (room_id) where room_id is not null;

create table if not exists public.equipment_fill_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  source_kind text not null check (source_kind in ('reference', 'listing')),
  source_id uuid,
  listing_id text check (listing_id is null or listing_id ~ '^[0-9]{4,24}$'),
  status text not null check (status in ('running', 'done', 'failed')),
  fill_key text check (fill_key is null or char_length(fill_key) <= 100),
  filled integer not null default 0 check (filled >= 0),
  conflicts integer not null default 0 check (conflicts >= 0),
  error_code text check (error_code is null or char_length(error_code) <= 60),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint equipment_fill_runs_source_check check (
    (source_kind = 'reference' and source_id is not null and listing_id is null)
    or (source_kind = 'listing' and source_id is null and listing_id is not null)
  ),
  constraint equipment_fill_runs_source_fkey foreign key (source_id, organization_id)
    references public.knowledge_sources (id, organization_id) on delete cascade
);
create unique index if not exists equipment_fill_runs_source_key
  on public.equipment_fill_runs (organization_id, source_id) where source_id is not null;
create unique index if not exists equipment_fill_runs_listing_key
  on public.equipment_fill_runs (organization_id, listing_id) where listing_id is not null;
create index if not exists equipment_fill_runs_source_idx on public.equipment_fill_runs (source_id) where source_id is not null;

comment on table public.equipment_kinds_custom is 'Equipment kinds a company added (default kinds live in code). 51a §10-18.';
comment on table public.equipment_values is 'Equipment checklist values set by people (present / absent), per building or room. 51a §10-18.';
comment on table public.equipment_findings is 'Equipment values the AI read from reference sources or channel listings, with the quote. Never overrides people. 51a §10-18.';
comment on table public.equipment_fill_runs is 'Last equipment auto-fill per source (skip key = content hash + kinds + prompt version). 51a §10-18.';

-- ── 2) 권한 · RLS — 다른 knowledge_* 표와 같은 꼴 ─────────────────────────────────
do $$
declare
  t text;
begin
  foreach t in array array['equipment_kinds_custom', 'equipment_values', 'equipment_findings', 'equipment_fill_runs']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || ': viewers can read', t);
    execute format(
      'create policy %I on public.%I as permissive for select to authenticated using ('
        || '(public.has_capability(organization_id, (select auth.uid()), %L))'
        || ' or organization_id = any ((select public.platform_access_organization_ids())::uuid[]))',
      t || ': viewers can read', t, 'guest_messages.view'
    );
    execute format('drop policy if exists %I on public.%I', 'org selected: ' || t, t);
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated using (organization_id = any ((select public.selected_organization_ids())::uuid[]))',
      'org selected: ' || t, t
    );
  end loop;
end $$;

-- ── 3) 지식 찾기 — 층으로 읽기(p_layered) ─────────────────────────────────────────
drop function if exists public.ai_kb_search(uuid, uuid, uuid, text, text, text[], timestamptz, integer);

create or replace function public.ai_kb_search(
  p_organization_id uuid,
  p_building_id uuid default null,
  p_room_id uuid default null,
  p_audience text default 'booked',
  p_lang text default null,
  p_topic_keys text[] default null,
  p_now timestamptz default now(),
  p_limit integer default 20,
  p_layered boolean default false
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
  ),
  -- 한도는 주제 단위로 — 한 주제의 층(회사 · 건물 · 방)은 함께 들어가거나 함께 빠진다. 좁은 답이 있는 주제가 먼저.
  -- 첫 주제는 한도를 넘어도 통째로 준다(층은 주제마다 많아야 3개).
  kept as (
    select
      p.*,
      min(case p.scope when 'room' then 0 when 'building' then 1 else 2 end) over (partition by p.topic_key) as topic_order
    from picked p
    where coalesce(p_layered, false) or p.scope_rank = 1
  ),
  counted as (
    select
      k.*,
      count(*) over (order by k.topic_order, k.topic_key) as running_rows,
      dense_rank() over (order by k.topic_order, k.topic_key) as topic_seq
    from kept k
  )
  select
    p.id, p.scope, p.topic_key, p.audience, p.building_id, p.room_id, p.valid_from, p.valid_until, p.status,
    t.lang, t.body
  from counted p
  left join lateral (
    select x.lang, x.body
    from public.knowledge_item_texts x
    where x.item_id = p.id and x.organization_id = p_organization_id
    order by (x.lang = p_lang) desc nulls last, (x.lang = p.base_lang) desc nulls last, x.machine_translated, x.lang
    limit 1
  ) t on true
  where p.running_rows <= greatest(1, least(coalesce(p_limit, 20), 100)) or p.topic_seq = 1
  order by p.topic_order, p.topic_key, case p.scope when 'room' then 0 when 'building' then 1 else 2 end, p.id;
$$;

revoke all on function public.ai_kb_search(uuid, uuid, uuid, text, text, text[], timestamptz, integer, boolean) from public, anon, authenticated;
grant execute on function public.ai_kb_search(uuid, uuid, uuid, text, text, text[], timestamptz, integer, boolean) to service_role;

comment on function public.ai_kb_search(uuid, uuid, uuid, text, text, text[], timestamptz, integer, boolean) is
  'Approved KB answers for a guest target. Default: narrowest scope per topic. p_layered: org + building + room answers together (narrowest first). p_limit cuts at topic boundaries, never inside a topic. service_role only. 51a §10-18.';

-- ── 4) 여러 방 승인 · 되돌리기 — 각각 한 트랜잭션 ─────────────────────────────────
-- 승인: 후보 잡기 · 방 확인 · 겹침 검사 · 방마다 항목 + 글 · 후보 잇기를 한 번에. 하나라도 안 되면 아무것도 안 바뀐다.
-- 글(p_texts: [{lang, body}])은 서버가 비밀 값을 가린 뒤 넘긴다. 방 목록은 서버가 같은 실제 객실의 유닛까지 펼친 것.
-- 돌려주는 item_ids 는 p_room_ids 순서(같은 값은 처음 것만).
create or replace function public.ai_kb_approve_rooms(
  p_organization_id uuid,
  p_actor uuid,
  p_candidate_ids uuid[],
  p_room_ids uuid[],
  p_topic_key text,
  p_audience text,
  p_source text,
  p_source_ref text,
  p_valid_from date,
  p_valid_until date,
  p_texts jsonb
)
returns table (status text, item_ids uuid[], conflict_item_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_rooms uuid[];
  v_found integer;
  v_conflict uuid;
  v_items uuid[] := '{}'::uuid[];
  v_item uuid;
  v_room record;
  v_now timestamptz := now();
begin
  if p_organization_id is null or p_actor is null or p_candidate_ids is null or p_room_ids is null
     or p_topic_key is null or p_audience is null or p_source is null
     or p_source_ref is null or p_source_ref not like 'candidate:%'
     or p_texts is null or jsonb_typeof(p_texts) <> 'array' or jsonb_array_length(p_texts) not between 1 and 20
     or (p_valid_from is not null and p_valid_until is not null and p_valid_until < p_valid_from) then
    return query select 'invalid'::text, null::uuid[], null::uuid;
    return;
  end if;
  v_ids := array(select distinct x from unnest(p_candidate_ids) as x where x is not null order by x);
  v_rooms := array(
    select s.x from (
      select t.x, min(t.ord) as first_ord from unnest(p_room_ids) with ordinality as t(x, ord) where t.x is not null group by t.x
    ) s order by s.first_ord
  );
  if cardinality(v_ids) = 0 or cardinality(v_ids) > 20 or cardinality(v_rooms) = 0 or cardinality(v_rooms) > 300 then
    return query select 'invalid'::text, null::uuid[], null::uuid;
    return;
  end if;
  -- 글: 언어마다 하나 · 빈 글 없음(표의 제약과 같은 규칙 — 여기서 먼저 걸러 'invalid' 로 답한다).
  if exists (
    select 1 from jsonb_array_elements(p_texts) as t(v)
    where jsonb_typeof(t.v) <> 'object' or coalesce(t.v->>'lang', '') !~ '^[a-z]{2}(-[a-z]{2,4})?$' or length(btrim(coalesce(t.v->>'body', ''))) = 0
  ) or (select count(distinct t.v->>'lang') from jsonb_array_elements(p_texts) as t(v)) <> jsonb_array_length(p_texts) then
    return query select 'invalid'::text, null::uuid[], null::uuid;
    return;
  end if;

  -- 잠금 순서는 되돌리기와 같다: 후보(id 순) 먼저.
  perform 1 from public.knowledge_candidates c
    where c.organization_id = p_organization_id and c.id = any(v_ids)
    order by c.id
    for update;
  get diagnostics v_found = row_count;
  if v_found <> cardinality(v_ids) then
    return query select 'not_found'::text, null::uuid[], null::uuid;
    return;
  end if;
  if exists (
    select 1 from public.knowledge_candidates c
    where c.organization_id = p_organization_id and c.id = any(v_ids) and c.status <> 'pending'
  ) then
    return query select 'already_decided'::text, null::uuid[], null::uuid;
    return;
  end if;
  select count(*) into v_found from public.rooms r
    where r.organization_id = p_organization_id and r.id = any(v_rooms);
  if v_found <> cardinality(v_rooms) then
    return query select 'invalid'::text, null::uuid[], null::uuid;
    return;
  end if;

  -- 같은 회사 · 같은 주제의 여러 방 승인이 동시에 돌아 겹치는 답을 둘 다 만들지 않게.
  perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text || ':kb:' || p_topic_key, 0));
  select i.id into v_conflict
    from public.knowledge_items i
    where i.organization_id = p_organization_id
      and i.topic_key = p_topic_key
      and i.status = 'approved'
      and i.audience = p_audience
      and i.scope = 'room'
      and i.room_id = any(v_rooms)
      and coalesce(i.valid_from, date '0001-01-01') <= coalesce(p_valid_until, date '9999-12-31')
      and coalesce(p_valid_from, date '0001-01-01') <= coalesce(i.valid_until, date '9999-12-31')
    order by array_position(v_rooms, i.room_id), i.id
    limit 1;
  if v_conflict is not null then
    return query select 'conflict'::text, null::uuid[], v_conflict;
    return;
  end if;

  for v_room in
    select r.id, p.building_id
    from unnest(v_rooms) with ordinality as t(id, ord)
    join public.rooms r on r.organization_id = p_organization_id and r.id = t.id
    left join public.properties p on p.organization_id = p_organization_id and p.id = r.property_id
    order by t.ord
  loop
    insert into public.knowledge_items (
      organization_id, scope, building_id, room_id, topic_key, status, audience, source, source_ref,
      valid_from, valid_until, approved_by, approved_at, created_by, version
    ) values (
      p_organization_id, 'room', v_room.building_id, v_room.id, p_topic_key, 'approved', p_audience, p_source, p_source_ref,
      p_valid_from, p_valid_until, p_actor, v_now, p_actor, 1
    ) returning id into v_item;
    insert into public.knowledge_item_texts (organization_id, item_id, lang, body, machine_translated)
      select p_organization_id, v_item, t.v->>'lang', t.v->>'body', false
      from jsonb_array_elements(p_texts) as t(v);
    v_items := v_items || v_item;
  end loop;

  update public.knowledge_candidates c
    set status = 'approved', decided_by = p_actor, decided_at = v_now, item_id = v_items[1]
    where c.organization_id = p_organization_id and c.id = any(v_ids);
  return query select 'ok'::text, v_items, null::uuid;
end;
$$;

revoke all on function public.ai_kb_approve_rooms(uuid, uuid, uuid[], uuid[], text, text, text, text, date, date, jsonb) from public, anon, authenticated;
grant execute on function public.ai_kb_approve_rooms(uuid, uuid, uuid[], uuid[], text, text, text, text, date, date, jsonb) to service_role;

comment on function public.ai_kb_approve_rooms(uuid, uuid, uuid[], uuid[], text, text, text, text, date, date, jsonb) is
  'Approve KB candidates into one item per room (same text), atomically: claim, conflict check, items, texts, link. service_role only. 51a §10-18.';

-- 되돌리기: 묶음은 함수가 찾는다 — 후보가 가리키는 항목과 **같은 출처 표시 + 같은 승인 시각**인 방 항목 전부.
-- p_item_ids 는 없어도 되고(있으면 그 묶음 안의 것이어야 한다), 일부만 와도 묶음 전체를 되돌린다 — 반쪽이 남지 않는다.
-- 돌려주는 값이 늘어(지운 항목 · 방) 옛 정의는 지우고 다시 만든다.
drop function if exists public.ai_kb_undo_approve_many(uuid, uuid, uuid[], uuid[], integer);

create function public.ai_kb_undo_approve_many(
  p_organization_id uuid,
  p_actor uuid,
  p_item_ids uuid[],
  p_candidate_ids uuid[],
  p_window_seconds integer default 600
)
returns table (status text, item_ids uuid[], room_ids uuid[])
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_given uuid[];
  v_items uuid[];
  v_rooms uuid[];
  v_found integer;
  v_anchors integer;
  v_anchor_id uuid;
  v_anchor public.knowledge_items%rowtype;
  v_linked integer;
begin
  if p_organization_id is null or p_actor is null or p_candidate_ids is null
     or p_window_seconds is null or p_window_seconds not between 1 and 3600 then
    return query select 'invalid'::text, null::uuid[], null::uuid[];
    return;
  end if;
  v_ids := array(select distinct x from unnest(p_candidate_ids) as x where x is not null);
  v_given := array(select distinct x from unnest(coalesce(p_item_ids, '{}'::uuid[])) as x where x is not null);
  if cardinality(v_ids) = 0 or cardinality(v_ids) > 20 or cardinality(v_given) > 300 then
    return query select 'invalid'::text, null::uuid[], null::uuid[];
    return;
  end if;

  -- 잠금 순서는 ai_kb_undo_approve 와 같다: 후보 → 항목(id 순).
  perform 1 from public.knowledge_candidates c
    where c.organization_id = p_organization_id and c.id = any(v_ids)
    order by c.id
    for update;
  get diagnostics v_found = row_count;
  if v_found <> cardinality(v_ids) then
    return query select 'not_found'::text, null::uuid[], null::uuid[];
    return;
  end if;
  if exists (
    select 1 from public.knowledge_candidates c
    where c.organization_id = p_organization_id and c.id = any(v_ids) and (c.status <> 'approved' or c.item_id is null)
  ) then
    return query select 'already_decided'::text, null::uuid[], null::uuid[];
    return;
  end if;
  select count(distinct c.item_id), (array_agg(c.item_id))[1] into v_anchors, v_anchor_id
    from public.knowledge_candidates c
    where c.organization_id = p_organization_id and c.id = any(v_ids);
  if v_anchors <> 1 then
    return query select 'invalid'::text, null::uuid[], null::uuid[];
    return;
  end if;
  select i.* into v_anchor from public.knowledge_items i
    where i.organization_id = p_organization_id and i.id = v_anchor_id;
  if not found then
    return query select 'already_decided'::text, null::uuid[], null::uuid[];
    return;
  end if;
  if v_anchor.scope <> 'room' or v_anchor.source_ref is null or v_anchor.source_ref not like 'candidate:%' or v_anchor.approved_at is null then
    return query select 'invalid'::text, null::uuid[], null::uuid[];
    return;
  end if;

  -- 한 번의 승인으로 만든 방 항목 전부.
  perform 1 from public.knowledge_items i
    where i.organization_id = p_organization_id and i.scope = 'room'
      and i.source_ref = v_anchor.source_ref and i.approved_at = v_anchor.approved_at
    order by i.id
    for update;
  select array_agg(i.id order by i.id), array_agg(i.room_id order by i.id) into v_items, v_rooms
    from public.knowledge_items i
    where i.organization_id = p_organization_id and i.scope = 'room'
      and i.source_ref = v_anchor.source_ref and i.approved_at = v_anchor.approved_at;
  if v_items is null or not (v_anchor_id = any(v_items)) then
    return query select 'already_decided'::text, null::uuid[], null::uuid[];
    return;
  end if;
  if not (v_given <@ v_items) then
    return query select 'invalid'::text, null::uuid[], null::uuid[];
    return;
  end if;
  if exists (
    select 1 from public.knowledge_items i
    where i.organization_id = p_organization_id and i.id = any(v_items) and i.approved_by is distinct from p_actor
  ) then
    return query select 'forbidden'::text, null::uuid[], null::uuid[];
    return;
  end if;
  -- 이 항목들을 가리키는 후보가 넘긴 후보뿐인지.
  select count(*) into v_linked
    from public.knowledge_candidates c
    where c.organization_id = p_organization_id and c.item_id = any(v_items);
  if v_linked <> cardinality(v_ids) then
    return query select 'invalid'::text, null::uuid[], null::uuid[];
    return;
  end if;
  if v_anchor.approved_at < now() - make_interval(secs => p_window_seconds) then
    return query select 'expired'::text, null::uuid[], null::uuid[];
    return;
  end if;
  if exists (
    select 1 from public.knowledge_items i
    where i.organization_id = p_organization_id and i.id = any(v_items)
      and (i.status <> 'approved' or i.version <> 1 or i.replaced_item_id is not null)
  ) then
    return query select 'edited'::text, null::uuid[], null::uuid[];
    return;
  end if;
  if exists (
    select 1 from public.ai_runs r
    join public.knowledge_items i on i.organization_id = p_organization_id and i.id = any(v_items)
    where r.organization_id = p_organization_id
      and r.eval_set_id is null
      and r.created_at >= i.approved_at
      and i.id = any(r.kb_item_ids)
  ) then
    return query select 'used'::text, null::uuid[], null::uuid[];
    return;
  end if;

  delete from public.knowledge_items i where i.organization_id = p_organization_id and i.id = any(v_items);
  update public.knowledge_candidates c
    set status = 'pending', decided_by = null, decided_at = null, item_id = null
    where c.organization_id = p_organization_id and c.id = any(v_ids);
  return query select 'ok'::text, v_items, v_rooms;
end;
$$;

revoke all on function public.ai_kb_undo_approve_many(uuid, uuid, uuid[], uuid[], integer) from public, anon, authenticated;
grant execute on function public.ai_kb_undo_approve_many(uuid, uuid, uuid[], uuid[], integer) to service_role;

comment on function public.ai_kb_undo_approve_many(uuid, uuid, uuid[], uuid[], integer) is
  'Undo a KB candidate approval that created room items, atomically. The function finds the whole set itself (same source_ref + approved_at). service_role only. 51a §10-18.';

-- ── 5) 설비 값 쓰기(사람) — 한 트랜잭션 ───────────────────────────────────────────
-- 돌려주는 값: 바뀐 칸 수. 건물 · 방 id 가 하나라도 이 회사 것이 아니거나 설비 단위(p_level)와 칸이 안 맞으면 -1(아무것도 안 바뀜).
-- 회사가 더한 설비(custom_…)는 단위를 표에서 다시 본다. 기본 설비의 단위는 코드 사전에 있어 서버가 넘긴 값을 쓴다.
drop function if exists public.ai_equipment_set(uuid, uuid, text, text, uuid[], uuid[]);

create or replace function public.ai_equipment_set(
  p_organization_id uuid,
  p_actor uuid,
  p_kind_key text,
  p_level text,
  p_value text,
  p_building_ids uuid[],
  p_room_ids uuid[]
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_buildings uuid[];
  v_rooms uuid[];
  v_count integer;
  v_changed integer := 0;
begin
  if p_organization_id is null or p_kind_key is null or p_kind_key !~ '^[a-z][a-z0-9_]{1,39}$'
     or p_level is null or p_level not in ('building', 'room')
     or (p_value is not null and p_value not in ('present', 'absent')) then
    return -1;
  end if;
  if left(p_kind_key, 7) = 'custom_' and not exists (
    select 1 from public.equipment_kinds_custom k
    where k.organization_id = p_organization_id and k.key = p_kind_key and k.level = p_level
  ) then
    return -1;
  end if;
  v_buildings := array(select distinct x from unnest(coalesce(p_building_ids, '{}'::uuid[])) as x where x is not null);
  v_rooms := array(select distinct x from unnest(coalesce(p_room_ids, '{}'::uuid[])) as x where x is not null);
  if cardinality(v_buildings) + cardinality(v_rooms) = 0 or cardinality(v_buildings) > 500 or cardinality(v_rooms) > 2000 then
    return -1;
  end if;
  -- 건물 단위 설비를 방 칸에, 방 단위 설비를 건물 칸에 적지 않는다.
  if (p_level = 'building' and cardinality(v_rooms) > 0) or (p_level = 'room' and cardinality(v_buildings) > 0) then
    return -1;
  end if;
  select count(*) into v_count from public.buildings b where b.organization_id = p_organization_id and b.id = any(v_buildings);
  if v_count <> cardinality(v_buildings) then
    return -1;
  end if;
  select count(*) into v_count from public.rooms r where r.organization_id = p_organization_id and r.id = any(v_rooms);
  if v_count <> cardinality(v_rooms) then
    return -1;
  end if;

  if p_value is null then
    delete from public.equipment_values v
      where v.organization_id = p_organization_id and v.kind_key = p_kind_key
        and (v.building_id = any(v_buildings) or v.room_id = any(v_rooms));
    get diagnostics v_changed = row_count;
    return v_changed;
  end if;

  insert into public.equipment_values (organization_id, kind_key, building_id, value, updated_by, updated_at)
    select p_organization_id, p_kind_key, x, p_value, p_actor, now() from unnest(v_buildings) as x
    on conflict (organization_id, kind_key, building_id) where building_id is not null
    do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  get diagnostics v_count = row_count;
  v_changed := v_changed + v_count;
  insert into public.equipment_values (organization_id, kind_key, room_id, value, updated_by, updated_at)
    select p_organization_id, p_kind_key, x, p_value, p_actor, now() from unnest(v_rooms) as x
    on conflict (organization_id, kind_key, room_id) where room_id is not null
    do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  get diagnostics v_count = row_count;
  return v_changed + v_count;
end;
$$;

revoke all on function public.ai_equipment_set(uuid, uuid, text, text, text, uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.ai_equipment_set(uuid, uuid, text, text, text, uuid[], uuid[]) to service_role;

comment on function public.ai_equipment_set(uuid, uuid, text, text, text, uuid[], uuid[]) is
  'Set or clear human equipment values for many buildings / rooms atomically (ownership re-checked). service_role only. 51a §10-18.';

-- ── 6) 자료에서 읽은 값 바꿔 넣기 — 한 트랜잭션 ───────────────────────────────────
-- p_findings: [{ kind_key, building_id | room_id, value, quote, title }]. 그 자료의 옛 값은 통째로 지운다.
-- 건물 · 방이 이 회사 것이 아니면 조직 포함 외래 키가 막는다(전체 취소).
-- p_content_hash(참고 자료만): 대목을 읽을 때의 자료 해시. 자료 줄을 잠그고 다시 봐서 해시가 달라졌거나 다시 가리기가 걸려
-- 있으면 아무것도 안 바꾸고 -2 — 옛 글에서 읽은 값을 새 글의 열쇠로 닫지 않는다.
drop function if exists public.ai_equipment_store_findings(uuid, text, uuid, text, jsonb, text, integer, integer);

create or replace function public.ai_equipment_store_findings(
  p_organization_id uuid,
  p_source_kind text,
  p_source_id uuid,
  p_listing_id text,
  p_findings jsonb,
  p_fill_key text,
  p_filled integer,
  p_conflicts integer,
  p_content_hash text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inserted integer := 0;
  v_hash text;
  v_remask timestamptz;
begin
  if p_organization_id is null or p_source_kind not in ('reference', 'listing')
     or (p_source_kind = 'reference') <> (p_source_id is not null)
     or (p_source_kind = 'listing') <> (p_listing_id is not null)
     or jsonb_typeof(coalesce(p_findings, '[]'::jsonb)) <> 'array' then
    return -1;
  end if;

  if p_source_id is not null then
    select s.content_hash, s.remask_requested_at into v_hash, v_remask
      from public.knowledge_sources s
      where s.organization_id = p_organization_id and s.id = p_source_id
      for share;
    if not found then
      return -1;
    end if;
    if v_remask is not null or (p_content_hash is not null and v_hash is distinct from p_content_hash) then
      return -2;
    end if;
  end if;

  delete from public.equipment_findings f
    where f.organization_id = p_organization_id
      and ((p_source_id is not null and f.source_id = p_source_id) or (p_listing_id is not null and f.listing_id = p_listing_id));

  insert into public.equipment_findings (organization_id, source_kind, source_id, listing_id, kind_key, building_id, room_id, value, quote, title)
    select p_organization_id, p_source_kind, p_source_id, p_listing_id,
      x.kind_key, x.building_id, x.room_id, x.value, nullif(left(x.quote, 500), ''), left(x.title, 300)
    from jsonb_to_recordset(coalesce(p_findings, '[]'::jsonb))
      as x(kind_key text, building_id uuid, room_id uuid, value text, quote text, title text);
  get diagnostics v_inserted = row_count;

  if p_source_id is not null then
    insert into public.equipment_fill_runs (organization_id, source_kind, source_id, status, fill_key, filled, conflicts, error_code, started_at, finished_at)
      values (p_organization_id, p_source_kind, p_source_id, 'done', p_fill_key, greatest(coalesce(p_filled, 0), 0), greatest(coalesce(p_conflicts, 0), 0), null, now(), now())
      on conflict (organization_id, source_id) where source_id is not null
      do update set status = 'done', fill_key = excluded.fill_key, filled = excluded.filled, conflicts = excluded.conflicts, error_code = null, finished_at = now();
  else
    insert into public.equipment_fill_runs (organization_id, source_kind, listing_id, status, fill_key, filled, conflicts, error_code, started_at, finished_at)
      values (p_organization_id, p_source_kind, p_listing_id, 'done', p_fill_key, greatest(coalesce(p_filled, 0), 0), greatest(coalesce(p_conflicts, 0), 0), null, now(), now())
      on conflict (organization_id, listing_id) where listing_id is not null
      do update set status = 'done', fill_key = excluded.fill_key, filled = excluded.filled, conflicts = excluded.conflicts, error_code = null, finished_at = now();
  end if;
  return v_inserted;
end;
$$;

revoke all on function public.ai_equipment_store_findings(uuid, text, uuid, text, jsonb, text, integer, integer, text) from public, anon, authenticated;
grant execute on function public.ai_equipment_store_findings(uuid, text, uuid, text, jsonb, text, integer, integer, text) to service_role;

comment on function public.ai_equipment_store_findings(uuid, text, uuid, text, jsonb, text, integer, integer, text) is
  'Replace the equipment findings of one source and close its fill run, atomically. service_role only. 51a §10-18.';

commit;
