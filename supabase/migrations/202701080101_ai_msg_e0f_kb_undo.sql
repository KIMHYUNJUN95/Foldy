-- AI 손님 메시지 묶음 E0 후속(E0f) — 후보 승인 되돌리기. docs/product/51a §10-10a.
--
-- knowledge_items 에 「이 항목이 바꾼 옛 항목」 기록 두 칸:
--   replaced_item_id     — 승인 · 직접 쓰기에서 `replacesItemId` 로 끝낸 옛 항목(결정 8). 옛 항목이 지워지면 null(이 칸만).
--   replaced_valid_until — 끝내기 전 옛 항목의 끝날(null = 끝없음). 되돌리기가 이 값으로 되살린다.
-- 같은 회사 항목만 가리키게 (replaced_item_id, organization_id) 조직 포함 외래 키.
-- 표 권한 · RLS 는 그대로(읽기 = 같은 회사 보기 권한 · 쓰기 = service_role 만, 202612260102).
--
-- 함수 ai_kb_undo_approve(조직, 사람, 새 항목, 후보들, 몇 초) → (status, restored_item_id) — 승인 되돌리기 전체를 한 트랜잭션에서.
--   후보 → 옛 항목 → 새 항목 순서로 for update 로 잡고 안에서 다시 판정한 뒤 새 항목 삭제 · 후보 대기 · 옛 끝날 되살림.
--   명시 잠금은 이 되돌리기만 잡는다 — 승인 · 고치기는 잠금 없는 REST 문장 여러 개라, 이 함수가 끝날 때까지 행 잠금에서 기다린다.
--   새 항목을 가리키던 대기 후보의 「자료와 다름」(differs_from_item_id)은 지우기 전에 되살린 옛 항목으로 다시 잇는다.
--   하나라도 못 하면 아무것도 바꾸지 않는다. status: ok · not_found · already_decided · forbidden · invalid · expired · edited ·
--   used · overlap. 조직 id 는 서버가 세션에서 넘긴다. security definer · search_path '' · service_role 만 실행.
--
-- 되돌리기:
--   drop function public.ai_kb_undo_approve(uuid, uuid, uuid, uuid[], integer);
--   alter table public.knowledge_items drop constraint knowledge_items_replaced_fkey,
--     drop column replaced_item_id, drop column replaced_valid_until;

set lock_timeout = '5s';

alter table public.knowledge_items
  add column if not exists replaced_item_id uuid,
  add column if not exists replaced_valid_until date;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'knowledge_items_replaced_fkey') then
    alter table public.knowledge_items
      add constraint knowledge_items_replaced_fkey foreign key (replaced_item_id, organization_id)
        references public.knowledge_items (id, organization_id) on delete set null (replaced_item_id);
  end if;
end $$;

create index if not exists knowledge_items_replaced_idx on public.knowledge_items (replaced_item_id) where replaced_item_id is not null;

comment on column public.knowledge_items.replaced_item_id is 'Item this one replaced (policy change, decision 8). Used by approval undo. Bundle E0f.';
comment on column public.knowledge_items.replaced_valid_until is 'valid_until of the replaced item before it was ended (null = open-ended). Restored on undo. Bundle E0f.';

-- ── 승인 되돌리기 — 한 트랜잭션 ───────────────────────────────────────────────────
create or replace function public.ai_kb_undo_approve(
  p_organization_id uuid,
  p_actor uuid,
  p_item_id uuid,
  p_candidate_ids uuid[],
  p_window_seconds integer default 600
)
returns table (status text, restored_item_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
  v_replaced uuid;
  v_item public.knowledge_items%rowtype;
  v_old public.knowledge_items%rowtype;
  v_found integer;
  v_linked integer;
  v_restore_until date;
begin
  if p_organization_id is null or p_actor is null or p_item_id is null or p_candidate_ids is null
     or p_window_seconds is null or p_window_seconds not between 1 and 3600 then
    return query select 'invalid'::text, null::uuid;
    return;
  end if;
  v_ids := array(select distinct x from unnest(p_candidate_ids) as x where x is not null);
  if cardinality(v_ids) = 0 or cardinality(v_ids) > 20 then
    return query select 'invalid'::text, null::uuid;
    return;
  end if;

  -- 명시 잠금은 여기만: 후보 → 옛 항목 → 새 항목. 승인 · 고치기는 잠금 없는 REST 문장이라 같은 행을 쓰면 이 트랜잭션이 끝날 때까지 기다린다.
  perform 1 from public.knowledge_candidates c
    where c.organization_id = p_organization_id and c.id = any(v_ids)
    order by c.id
    for update;
  get diagnostics v_found = row_count;

  select i.replaced_item_id into v_replaced
    from public.knowledge_items i
    where i.organization_id = p_organization_id and i.id = p_item_id;
  if v_replaced is not null then
    select i.* into v_old
      from public.knowledge_items i
      where i.organization_id = p_organization_id and i.id = v_replaced
      for update;
  end if;

  select i.* into v_item
    from public.knowledge_items i
    where i.organization_id = p_organization_id and i.id = p_item_id
    for update;
  if not found then
    return query select (case when v_found > 0 then 'already_decided' else 'not_found' end)::text, null::uuid;
    return;
  end if;
  if v_found <> cardinality(v_ids) then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;
  if v_item.approved_by is distinct from p_actor then
    return query select 'forbidden'::text, null::uuid;
    return;
  end if;
  if exists (
    select 1 from public.knowledge_candidates c
    where c.organization_id = p_organization_id and c.id = any(v_ids)
      and (c.status <> 'approved' or c.item_id is distinct from p_item_id)
  ) then
    return query select 'already_decided'::text, null::uuid;
    return;
  end if;
  select count(*) into v_linked
    from public.knowledge_candidates c
    where c.organization_id = p_organization_id and c.item_id = p_item_id;
  if v_linked <> cardinality(v_ids) then
    return query select 'invalid'::text, null::uuid;
    return;
  end if;
  if v_item.approved_at is null or v_item.approved_at < now() - make_interval(secs => p_window_seconds) then
    return query select 'expired'::text, null::uuid;
    return;
  end if;
  if v_item.status <> 'approved' or v_item.version <> 1 or v_item.replaced_item_id is distinct from v_replaced then
    return query select 'edited'::text, null::uuid;
    return;
  end if;
  if exists (
    select 1 from public.ai_runs r
    where r.organization_id = p_organization_id
      and r.eval_set_id is null
      and r.created_at >= v_item.approved_at
      and p_item_id = any(r.kb_item_ids)
  ) then
    return query select 'used'::text, null::uuid;
    return;
  end if;

  -- 옛 항목: 이 승인이 끝낸 그대로(새 시작일 전날 · 승인)일 때만. 되살릴 기간에 같은 칸 다른 승인 답이 있으면 멈춘다.
  if v_old.id is not null then
    if v_old.status <> 'approved' or v_item.valid_from is null
       or v_old.valid_until is distinct from (v_item.valid_from - 1) then
      return query select 'edited'::text, null::uuid;
      return;
    end if;
    v_restore_until := v_item.replaced_valid_until;
    if exists (
      select 1 from public.knowledge_items o
      where o.organization_id = p_organization_id
        and o.id <> v_old.id and o.id <> v_item.id
        and o.status = 'approved'
        and o.topic_key = v_old.topic_key and o.scope = v_old.scope and o.audience = v_old.audience
        and (v_old.scope <> 'building' or o.building_id is not distinct from v_old.building_id)
        and (v_old.scope <> 'room' or o.room_id is not distinct from v_old.room_id)
        and coalesce(o.valid_from, '-infinity'::date) <= coalesce(v_restore_until, 'infinity'::date)
        and coalesce(v_old.valid_from, '-infinity'::date) <= coalesce(o.valid_until, 'infinity'::date)
    ) then
      return query select 'overlap'::text, null::uuid;
      return;
    end if;
  end if;

  -- 지우면 differs FK 가 set null 로 비우므로, 옛 항목을 되살릴 때만 대기 후보의 비교 대상을 옛 항목으로 먼저 옮긴다.
  if v_old.id is not null then
    update public.knowledge_candidates c
      set differs_from_item_id = v_old.id
      where c.organization_id = p_organization_id and c.status = 'pending' and c.differs_from_item_id = p_item_id;
  end if;
  delete from public.knowledge_items i where i.organization_id = p_organization_id and i.id = p_item_id;
  update public.knowledge_candidates c
    set status = 'pending', decided_by = null, decided_at = null, item_id = null
    where c.organization_id = p_organization_id and c.id = any(v_ids);
  if v_old.id is not null then
    update public.knowledge_items i
      set valid_until = v_restore_until, version = i.version + 1
      where i.organization_id = p_organization_id and i.id = v_old.id;
  end if;
  return query select 'ok'::text, v_old.id;
end;
$$;

revoke all on function public.ai_kb_undo_approve(uuid, uuid, uuid, uuid[], integer) from public, anon, authenticated;
grant execute on function public.ai_kb_undo_approve(uuid, uuid, uuid, uuid[], integer) to service_role;

comment on function public.ai_kb_undo_approve(uuid, uuid, uuid, uuid[], integer) is
  'Undo a KB candidate approval atomically (delete new item, reset candidates, restore replaced item end). service_role only. Bundle E0f.';
