-- AI 손님 메시지 1단계 묶음 B-3 (docs/product/51a D4) — guest_reply_candidates → knowledge_candidates 복사.
--
-- 옛 표는 지우지 않는다(지금 화면 · 서버는 묶음 E 까지 옛 표를 쓴다). 같은 줄은 한 번만 옮긴다
-- (organization_id, source='past_conversation', source_ref = 'guest_reply_candidates:<id>') — 다시 돌려도 안전.
-- 옛 칸은 draft_body 에 그대로(legacy 표시), 비밀 값 지문(value_hashes) · 뜻 숫자(centroid)는 옮기지 않는다.
-- 건물은 property_name(정본 이름) → buildings.canonical_name 으로 id 를 찾는다(못 찾으면 null).
--
-- 되돌리기: delete from public.knowledge_candidates where source_ref like 'guest_reply_candidates:%';

insert into public.knowledge_candidates (
  organization_id, source, source_ref, topic_key, building_id, draft_body, status, decided_by, decided_at, created_at
)
select
  c.organization_id,
  'past_conversation',
  'guest_reply_candidates:' || c.id::text,
  case when c.field is not null then 'building.' || lower(regexp_replace(c.field, '([A-Z])', '_\1', 'g')) end,
  b.id,
  jsonb_strip_nulls(jsonb_build_object(
    'legacy', 'guest_reply_candidates',
    'kind', c.kind,
    'run_id', c.run_id,
    'title', c.title,
    'question', c.question,
    'bodies', c.bodies,
    'note', c.note,
    'ask_count', c.ask_count,
    'first_asked_at', c.first_asked_at,
    'last_asked_at', c.last_asked_at,
    'evidence', c.evidence,
    'similar_saved_reply_id', c.similar_saved_reply_id,
    'property_name', c.property_name,
    'field', c.field,
    'options', c.options,
    'result_saved_reply_id', c.result_saved_reply_id
  )),
  case c.status when 'added' then 'approved' else c.status end,
  c.decided_by,
  c.decided_at,
  c.created_at
from public.guest_reply_candidates c
left join public.buildings b
  on b.organization_id = c.organization_id and b.canonical_name = c.property_name
on conflict (organization_id, source, source_ref) do nothing;
