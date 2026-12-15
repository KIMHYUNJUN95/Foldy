-- AI 손님 메시지 묶음 D — KB 검색 함수 · 판정 · 근거 기록 칸. docs/product/51a §11.
--
-- 1) ai_kb_search(조직, 건물, 방, 손님 단계, 언어, 주제들, 지금, 개수) — 첫 인자는 반드시 조직(51 §4-3).
--    승인된 것만 · 유효 기간 안(회사 시간대의 오늘) · staff_only 제외 · 문의 손님은 inquiry 항목만.
--    같은 주제는 가장 좁은 범위만 남긴다(방 › 건물 › 회사). service_role 만 부른다(사람 · 집주인 · 운영자 0).
-- 2) ai_runs 에 판정 칸 3개 — decision(draft/auto/handoff) · decision_reasons · kb_evidence(근거 스냅샷: 항목이 지워져도
--    「어떤 주제 · 범위였는지」 남김). 근거 id 는 기존 kb_item_ids 그대로.
--
-- 되돌리기:
--   drop function public.ai_kb_search(uuid, uuid, uuid, text, text, text[], timestamptz, integer);
--   alter table public.ai_runs drop constraint ai_runs_kb_evidence_array, drop column kb_evidence,
--     drop column decision_reasons, drop column decision;

set lock_timeout = '5s';

alter table public.ai_runs
  add column if not exists decision text check (decision is null or decision in ('draft', 'auto', 'handoff')),
  add column if not exists decision_reasons text[] not null default '{}'::text[],
  add column if not exists kb_evidence jsonb not null default '[]'::jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ai_runs_kb_evidence_array') then
    alter table public.ai_runs
      add constraint ai_runs_kb_evidence_array check (jsonb_typeof(kb_evidence) = 'array');
  end if;
end $$;

comment on column public.ai_runs.decision is 'Single decision result (decideAiAction): draft, auto or handoff. Bundle D.';
comment on column public.ai_runs.decision_reasons is 'Decision reason codes (src/lib/ai/decide.ts DecisionReason).';
comment on column public.ai_runs.kb_evidence is 'Evidence snapshot [{id, topicKey, scope, buildingId, roomId}]; kept even if the item is deleted.';

create index if not exists knowledge_items_org_status_scope_idx
  on public.knowledge_items (organization_id, status, scope);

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
    select (p_now at time zone o.timezone)::date as today
    from public.organizations o
    where o.id = p_organization_id
  ),
  picked as (
    select
      k.*,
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
    order by (x.lang = p_lang) desc nulls last, x.machine_translated, x.lang
    limit 1
  ) t on true
  where p.scope_rank = 1
  order by case p.scope when 'room' then 0 when 'building' then 1 else 2 end, p.topic_key, p.id
  limit greatest(1, least(coalesce(p_limit, 20), 100));
$$;

revoke all on function public.ai_kb_search(uuid, uuid, uuid, text, text, text[], timestamptz, integer) from public, anon, authenticated;
grant execute on function public.ai_kb_search(uuid, uuid, uuid, text, text, text[], timestamptz, integer) to service_role;
