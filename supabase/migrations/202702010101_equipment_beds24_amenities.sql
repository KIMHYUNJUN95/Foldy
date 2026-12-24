-- 편의시설(설비 체크표) — Beds24 숙소 · 객실 설정을 자료로 받기 + 기본 항목 숨기기. docs/product/51a §10-18.
--
--   equipment_findings · equipment_fill_runs — 자료 종류 `beds24` 추가(source_id · listing_id 둘 다 없음, 실행 기록은 회사에 하나).
--   equipment_kinds_custom — key 가 기본 항목 키이고 name 이 `{}` 인 줄 = 그 회사가 숨긴 기본 항목. 값은 지우지 않는다.
--   ai_equipment_store_findings — `beds24` 를 받는다. 서명 · 권한 · 다른 종류의 동작은 그대로.
--
-- 표 · 칸 · RLS · 권한은 바뀌지 않는다(제약을 넓히기만 한다). 앱보다 먼저 적용해도 지금 코드가 그대로 돈다. 앱이 먼저 나가도
-- 다른 자동 입력은 그대로 돌고, Beds24 설정 읽기와 숨기기만 저장되지 않는다.
--
-- 되돌리기 — 코드를 먼저 되돌린 뒤:
--   delete from public.equipment_findings where source_kind = 'beds24';
--   delete from public.equipment_fill_runs where source_kind = 'beds24';
--   delete from public.equipment_kinds_custom where key !~ '^custom_';
--   그다음 202701300101 의 제약과 함수로 다시 만든다.

begin;
set local lock_timeout = '5s';

alter table public.equipment_findings drop constraint if exists equipment_findings_source_kind_check;
alter table public.equipment_findings add constraint equipment_findings_source_kind_check check (source_kind in ('reference', 'listing', 'beds24'));
alter table public.equipment_findings drop constraint if exists equipment_findings_source_check;
alter table public.equipment_findings add constraint equipment_findings_source_check check (
  (source_kind = 'reference' and source_id is not null and listing_id is null)
  or (source_kind = 'listing' and source_id is null and listing_id is not null)
  or (source_kind = 'beds24' and source_id is null and listing_id is null)
);

alter table public.equipment_fill_runs drop constraint if exists equipment_fill_runs_source_kind_check;
alter table public.equipment_fill_runs add constraint equipment_fill_runs_source_kind_check check (source_kind in ('reference', 'listing', 'beds24'));
alter table public.equipment_fill_runs drop constraint if exists equipment_fill_runs_source_check;
alter table public.equipment_fill_runs add constraint equipment_fill_runs_source_check check (
  (source_kind = 'reference' and source_id is not null and listing_id is null)
  or (source_kind = 'listing' and source_id is null and listing_id is not null)
  or (source_kind = 'beds24' and source_id is null and listing_id is null)
);
create unique index if not exists equipment_fill_runs_beds24_key
  on public.equipment_fill_runs (organization_id) where source_kind = 'beds24';

alter table public.equipment_kinds_custom drop constraint if exists equipment_kinds_custom_key_check;
alter table public.equipment_kinds_custom add constraint equipment_kinds_custom_key_check check (
  key ~ '^custom_[a-z0-9]{6,24}$'
  or (key ~ '^[a-z][a-z0-9_]{1,39}$' and key !~ '^custom_' and name = '{}'::jsonb)
);
comment on table public.equipment_kinds_custom is
  'Equipment kinds a company added (custom_…), plus default kinds it hides (default key with an empty name). 51a §10-18.';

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
  if p_organization_id is null or p_source_kind is null or p_source_kind not in ('reference', 'listing', 'beds24')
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
      and ((p_source_id is not null and f.source_id = p_source_id) or (p_listing_id is not null and f.listing_id = p_listing_id)
        or (p_source_kind = 'beds24' and f.source_kind = 'beds24'));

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
  elsif p_source_kind = 'beds24' then
    insert into public.equipment_fill_runs (organization_id, source_kind, status, fill_key, filled, conflicts, error_code, started_at, finished_at)
      values (p_organization_id, p_source_kind, 'done', p_fill_key, greatest(coalesce(p_filled, 0), 0), greatest(coalesce(p_conflicts, 0), 0), null, now(), now())
      on conflict (organization_id) where source_kind = 'beds24'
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

commit;
