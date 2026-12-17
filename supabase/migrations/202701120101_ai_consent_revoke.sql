-- 동의 거두기 · 회사 AI 다시 켜기 조건(docs/product/51a §12-4). 여러 번 돌려도 결과가 같다.
--
-- 1) ai_consents.revoked_by — 누가 거뒀는지. 동의 줄은 지우지 않고 revoked_at · revoked_by 만 적는다.
-- 2) ai_consent_withdrawn(회사, 종류) — 판정 한 곳: 「거둔 기록이 있고 지금 유효한 동의가 없음」.
--    동의 기록이 한 번도 없는 회사(이 화면이 생기기 전부터 AI 를 쓰던 회사)는 거둔 것이 아니다 → 아무것도 막지 않는다.
-- 3) ai_consent_revoke(회사, 종류) — 어드민(guest_messages.manage)만. 한 트랜잭션에서:
--    해외 처리  → 동의 거둠 + 회사 AI 멈춤 + 돌던 Beds24 · 지난 대화 가져오기 멈춤
--    지난 대화  → 동의 거둠 + 지난 대화에서 만든 자료 지움 + 돌던 지난 대화 가져오기 멈춤
--    지우는 것: guest_reply_pairs 모두(대화에서 만든 짝 · 임베딩. 다른 것이 들어오는 표가 아니다) ·
--               knowledge_candidates 중 source = 'past_conversation' 이고 승인되지 않은 것 ·
--               guest_reply_candidates 중 추가되지 않은 것(이 표는 짝에서만 만든다).
--    비우는 것(줄은 남김): 이미 승인 · 추가한 후보에 붙어 있던 지난 대화 흔적 — 손님 질문 · 근거 글 · 중심 벡터 · AI 메모 ·
--               안 고른 값 · 물어본 수 · 날짜.
--    남기는 것: 승인한 지식 · 추가한 문구 · 직원이 쓴 문구와 그 임베딩 · Beds24 · 파일 · 링크 · 직접 쓴 후보 · 대화 원본.
--               승인한 후보의 답 본문(= 승인한 글의 초안)과 되돌릴 수 없는 해시(content_hash · value_hashes)는
--               「같은 것을 또 띄우지 않기」와 되돌리기에 쓰여 남긴다.
-- 4) ai_org_set_paused — 다시 켜기는 해외 처리 동의를 거둔 상태면 거절(55000 consent_required). 멈추기는 그대로.
-- 5) 트리거 — 거둔 뒤에는 지난 대화 자료가 어떤 길로도 다시 생기지 않는다. 오류 대신 그 줄만 버린다(옛 앱 코드가 그대로 돈다).
--    저장하는 쪽은 회사별 잠금을 함께(shared), 거두는 쪽은 혼자(exclusive) 잡는다:
--    먼저 저장한 줄은 거두기가 기다렸다가 지우고, 나중에 저장하려는 줄은 거둔 것을 보고 버려진다.
--    승인 · 추가 되돌리기(→ pending)는 거절한다(55000 consent_required): 되돌리면 승인한 답은 지워지고 후보는 남길 수 없어
--    둘 다 잃는다. 같은 트랜잭션에서 지운 항목도 함께 되살아난다(ai_kb_undo_approve).
-- 6) ai_kb_import_due_organizations() — 매일 Beds24 숙소 정보는 해외 처리 동의만 본다(지난 대화 동의 조건을 뺌).
--    202701110101 과 짝인 앱(a69ec0f0)은 자기 안에서 동의 둘을 다시 본다 → 건너뛴다. 그보다 앞선 앱(origin/main)은 이 함수가
--    돌려준 회사를 그대로 믿는다(동의를 안 본다) — 그래서 이 함수가 해외 처리 동의 없는 회사를 돌려주면 안 된다.
-- 7) ai_setup_finish(회사) — 세팅 끝내기(켜기). 동의 확인과 켜기를 한 트랜잭션 · 같은 잠금(shared)으로: 거두기와 겹쳐도
--    「거둔 뒤에 켜짐」이 생기지 않는다. 어드민(guest_messages.manage)만.
--
-- 앱보다 먼저 적용한다(새 앱이 새 칸 · 함수를 쓴다). 표 · 데이터는 바꾸지 않는다.
--
-- 되돌리기(새 앱을 먼저 내린 뒤 — 옛 앱은 초안을 만들 때 멈춤 · 동의를 안 보므로, 거둔 회사는 앱을 내리기 전에 enabled = false 로
--   끄고, ai_kb_import_due_organizations · ai_reference_remask_due_organizations(202701070101 본문)부터 되돌린다): 트리거 다섯 개와 함수 ai_setup_finish · ai_consent_revoke · ai_consent_withdrawn · ai_past_material_guard_insert ·
--   ai_past_material_guard_reopen 을 지우고, ai_org_set_paused 는 202612260102, ai_kb_import_due_organizations 는 202701110101 본문으로 되돌린다.
--   revoked_by 칸은 거둔 사람 기록이므로 남긴다. 거두면서 지운 자료는 돌아오지 않는다.

begin;

set local lock_timeout = '5s';

-- ── 1) 거둔 사람 ────────────────────────────────────────────────────────────────
alter table public.ai_consents add column if not exists revoked_by uuid references auth.users(id) on delete set null;
create index if not exists ai_consents_revoked_by_idx on public.ai_consents (revoked_by) where revoked_by is not null;
comment on column public.ai_consents.revoked_by is 'Profile that withdrew the consent. Written only by ai_consent_revoke().';

-- ── 2) 판정 · 잠금 열쇠 ─────────────────────────────────────────────────────────────
create or replace function public.ai_consent_withdrawn(p_organization_id uuid, p_kind text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
           select 1 from public.ai_consents c
            where c.organization_id = p_organization_id and c.kind = p_kind and c.revoked_at is not null)
     and not exists (
           select 1 from public.ai_consents c
            where c.organization_id = p_organization_id and c.kind = p_kind and c.revoked_at is null);
$$;
revoke all on function public.ai_consent_withdrawn(uuid, text) from public, anon, authenticated;
grant execute on function public.ai_consent_withdrawn(uuid, text) to service_role;

-- ── 5) 지난 대화 자료가 다시 생기지 않게 ────────────────────────────────────────────────
-- 잠금을 먼저 잡고, 그다음 문장에서 본다(read committed — 문장마다 새로 읽어 방금 끝난 거두기가 보인다).
create or replace function public.ai_past_material_guard_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('ai_consent:' || new.organization_id::text, 0));
  if public.ai_consent_withdrawn(new.organization_id, 'past_conversation_use') then
    return null;
  end if;
  return new;
end;
$$;
revoke all on function public.ai_past_material_guard_insert() from public, anon, authenticated;

-- 승인 · 추가 되돌리기 — 거둔 뒤라면 거절한다. 오류라서 같은 트랜잭션의 「승인한 항목 지우기」도 없던 일이 된다.
create or replace function public.ai_past_material_guard_reopen()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('ai_consent:' || new.organization_id::text, 0));
  if public.ai_consent_withdrawn(new.organization_id, 'past_conversation_use') then
    raise exception 'consent_required' using errcode = '55000';
  end if;
  return new;
end;
$$;
revoke all on function public.ai_past_material_guard_reopen() from public, anon, authenticated;

drop trigger if exists guest_reply_pairs_past_consent on public.guest_reply_pairs;
create trigger guest_reply_pairs_past_consent before insert on public.guest_reply_pairs
  for each row execute function public.ai_past_material_guard_insert();

drop trigger if exists guest_reply_candidates_past_consent on public.guest_reply_candidates;
create trigger guest_reply_candidates_past_consent before insert on public.guest_reply_candidates
  for each row execute function public.ai_past_material_guard_insert();

drop trigger if exists knowledge_candidates_past_consent on public.knowledge_candidates;
create trigger knowledge_candidates_past_consent before insert on public.knowledge_candidates
  for each row when (new.source = 'past_conversation') execute function public.ai_past_material_guard_insert();

drop trigger if exists guest_reply_candidates_past_reopen on public.guest_reply_candidates;
create trigger guest_reply_candidates_past_reopen before update of status on public.guest_reply_candidates
  for each row when (new.status = 'pending' and old.status <> 'pending') execute function public.ai_past_material_guard_reopen();

drop trigger if exists knowledge_candidates_past_reopen on public.knowledge_candidates;
create trigger knowledge_candidates_past_reopen before update of status on public.knowledge_candidates
  for each row when (new.source = 'past_conversation' and new.status = 'pending' and old.status <> 'pending')
  execute function public.ai_past_material_guard_reopen();

-- ── 3) 거두기 ───────────────────────────────────────────────────────────────────
-- 두 번 불러도 같다: 두 번째는 changed = false. 유효한 동의도 거둔 기록도 없으면 아무것도 하지 않는다.
create or replace function public.ai_consent_revoke(p_organization_id uuid, p_kind text)
returns table (changed boolean, revoked_at timestamptz, deleted_pairs integer, deleted_candidates integer)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_changed integer := 0;
  v_pairs integer := 0;
  v_new integer := 0;
  v_old integer := 0;
begin
  if v_uid is null
    or p_organization_id is null
    or not (p_organization_id = any (public.selected_organization_ids()))
    or not public.has_capability(p_organization_id, v_uid, 'guest_messages.manage')
  then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('overseas_processing', 'past_conversation_use') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ai_consent:' || p_organization_id::text, 0));

  update public.ai_consents c
     set revoked_at = now(), revoked_by = v_uid
   where c.organization_id = p_organization_id and c.kind = p_kind and c.revoked_at is null;
  get diagnostics v_changed = row_count;

  if not public.ai_consent_withdrawn(p_organization_id, p_kind) then
    return query select false, null::timestamptz, 0, 0;
    return;
  end if;

  if p_kind = 'overseas_processing' then
    -- 켜진 적이 없는(세팅 중) 회사에는 「멈춤」을 남기지 않는다: 동의가 없어 아무것도 돌지 않고, 다시 동의하면 세팅이 이어진다.
    update public.ai_org_settings s
       set paused_at = now(), paused_by = v_uid
     where s.organization_id = p_organization_id and s.paused_at is null
       and (s.enabled or s.setup_completed_at is not null);
  else
    delete from public.guest_reply_pairs p where p.organization_id = p_organization_id;
    get diagnostics v_pairs = row_count;
    delete from public.knowledge_candidates k
     where k.organization_id = p_organization_id and k.source = 'past_conversation' and k.status <> 'approved';
    get diagnostics v_new = row_count;
    delete from public.guest_reply_candidates g
     where g.organization_id = p_organization_id and g.status <> 'added';
    get diagnostics v_old = row_count;
    -- 승인 · 추가한 후보 줄은 남기고 지난 대화 흔적만 비운다. 지우기 다음에 — 그 사이 승인된 줄도 여기서 걸린다.
    update public.knowledge_candidates k
       set draft_body = (k.draft_body - 'count' - 'latest_at') || '{"question": null}'::jsonb
     where k.organization_id = p_organization_id and k.source = 'past_conversation'
       and (k.draft_body ? 'count' or k.draft_body ? 'latest_at' or k.draft_body ->> 'question' is not null);
    update public.guest_reply_candidates g
       set question = '{}'::jsonb, note = '{}'::jsonb, evidence = '[]'::jsonb, centroid = null,
           ask_count = 0, first_asked_at = null, last_asked_at = null,
           -- 넣은 값만 남긴다(끝낸 것 목록 · 되돌리기가 읽는다). 안 고른 값은 지난 답장에서 온 글이다.
           options = case when g.applied_previous ? 'applied'
                          then pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('value', g.applied_previous -> 'applied'))
                          else '[]'::jsonb end
     where g.organization_id = p_organization_id;
  end if;

  update public.ai_import_jobs j
     set status = 'cancelled', error_code = 'consent_required', finished_at = now()
   where j.organization_id = p_organization_id and j.status in ('queued', 'running')
     and (j.kind = 'past_conversations' or (j.kind = 'beds24_import' and p_kind = 'overseas_processing'));

  return query
    select v_changed > 0,
           (select max(c.revoked_at) from public.ai_consents c where c.organization_id = p_organization_id and c.kind = p_kind),
           v_pairs, v_new + v_old;
end;
$$;
revoke all on function public.ai_consent_revoke(uuid, text) from public, anon;
grant execute on function public.ai_consent_revoke(uuid, text) to authenticated, service_role;

-- ── 4) 멈추기 · 다시 켜기 ─────────────────────────────────────────────────────────────
-- 202612260102 본문 + 다시 켜기 전에 해외 처리 동의를 거둔 상태인지 본다(거두기와 같은 잠금 — 겹쳐도 둘 중 하나만 이긴다).
create or replace function public.ai_org_set_paused(p_organization_id uuid, p_paused boolean)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_paused_at timestamptz;
begin
  if v_uid is null
    or p_organization_id is null
    or p_paused is null
    or not (p_organization_id = any (public.selected_organization_ids()))
    or not public.has_capability(p_organization_id, v_uid, case when p_paused then 'guest_messages.reply' else 'guest_messages.manage' end)
  then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_paused then
    insert into public.ai_org_settings as s (organization_id, paused_at, paused_by)
    values (p_organization_id, now(), v_uid)
    on conflict (organization_id) do update
      set paused_at = coalesce(s.paused_at, excluded.paused_at),
          paused_by = case when s.paused_at is null then excluded.paused_by else s.paused_by end
    returning paused_at into v_paused_at;
  else
    perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('ai_consent:' || p_organization_id::text, 0));
    if public.ai_consent_withdrawn(p_organization_id, 'overseas_processing') then
      raise exception 'consent_required' using errcode = '55000';
    end if;
    update public.ai_org_settings set paused_at = null, paused_by = null where organization_id = p_organization_id;
    v_paused_at := null;
  end if;
  return v_paused_at;
end;
$$;
revoke all on function public.ai_org_set_paused(uuid, boolean) from public, anon;
grant execute on function public.ai_org_set_paused(uuid, boolean) to authenticated, service_role;

-- ── 7) 세팅 끝내기 ───────────────────────────────────────────────────────────────
-- 처음 끝낼 때는 동의 둘, 이미 끝낸 회사가 다시 누르면 해외 처리만(지난 대화는 거둬도 AI 는 켜 둘 수 있다). 끝낸 시각은 처음 것을 지킨다.
create or replace function public.ai_setup_finish(p_organization_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.ai_org_settings%rowtype;
begin
  if v_uid is null
    or p_organization_id is null
    or not (p_organization_id = any (public.selected_organization_ids()))
    or not public.has_capability(p_organization_id, v_uid, 'guest_messages.manage')
  then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('ai_consent:' || p_organization_id::text, 0));
  select * into v_row from public.ai_org_settings s where s.organization_id = p_organization_id for update;
  if not exists (
       select 1 from public.ai_consents c
        where c.organization_id = p_organization_id and c.kind = 'overseas_processing' and c.revoked_at is null)
    or (v_row.setup_completed_at is null and not exists (
       select 1 from public.ai_consents c
        where c.organization_id = p_organization_id and c.kind = 'past_conversation_use' and c.revoked_at is null))
  then
    raise exception 'consent_required' using errcode = '55000';
  end if;
  if v_row.organization_id is null or v_row.setup_step < 5 or v_row.profile_saved_at is null then
    raise exception 'invalid_step' using errcode = '22023';
  end if;

  update public.ai_org_settings s
     set enabled = true, setup_step = 6, setup_completed_at = coalesce(s.setup_completed_at, now())
   where s.organization_id = p_organization_id;
  return not v_row.enabled or v_row.setup_completed_at is null;
end;
$$;
revoke all on function public.ai_setup_finish(uuid) from public, anon;
grant execute on function public.ai_setup_finish(uuid) to authenticated, service_role;

-- ── 5-2) 참고 자료 다시 가리기 대상 ─────────────────────────────────────────────────────
-- 202701070101 본문에 「해외 처리 동의를 거둔 회사는 뺀다」만 더했다 — 앱이 건너뛰는 회사가 한 번에 뽑는 자리를 차지하지 않게.
-- 요청(remask_requested_at)은 그대로라 다시 동의하면 이어서 한다.
create or replace function public.ai_reference_remask_due_organizations(p_limit integer default 5)
returns table (organization_id uuid)
language sql
stable
set search_path = ''
as $$
  select k.organization_id
    from public.knowledge_sources k
   where k.remask_requested_at is not null
     and (
       k.last_tried_at is null
       or k.last_tried_at < k.remask_requested_at
       or k.last_tried_at < now() - interval '30 minutes'
     )
   group by k.organization_id
  having not public.ai_consent_withdrawn(k.organization_id, 'overseas_processing')
   order by min(k.remask_requested_at), k.organization_id
   limit greatest(1, least(coalesce(p_limit, 5), 50));
$$;
revoke all on function public.ai_reference_remask_due_organizations(integer) from public, anon, authenticated;
grant execute on function public.ai_reference_remask_due_organizations(integer) to service_role;

-- ── 6) 매일 가져오기 대상 ─────────────────────────────────────────────────────────────
-- 202701110101 본문에서 지난 대화 동의 조건만 뺐다. 지난 답장 쪽은 앱이 지난 대화 동의를 따로 본다.
create or replace function public.ai_kb_import_due_organizations(p_limit integer default 5)
returns table (organization_id uuid, run_date date, timezone text)
language sql
stable
security definer
set search_path = ''
as $$
  with candidates as (
    select o.id, o.timezone, (now() at time zone o.timezone)::date as today
      from public.organizations o
     where o.status = 'active'
       and (now() at time zone o.timezone)::time >= time '06:00'
       and exists (
         select 1 from public.ai_org_settings s
          where s.organization_id = o.id and s.enabled and s.paused_at is null
       )
       and exists (
         select 1 from public.ai_consents c
          where c.organization_id = o.id and c.kind = 'overseas_processing' and c.revoked_at is null
       )
       and exists (
         select 1 from public.properties p
          where p.organization_id = o.id
            and p.external_provider = 'beds24'
            and p.external_property_id is not null
       )
  ),
  daily as (
    select c.id, c.today, c.timezone
      from candidates c
     where not exists (
             select 1 from public.ai_import_jobs j
              where j.organization_id = c.id and j.kind in ('beds24_import', 'past_conversations') and j.status in ('queued', 'running')
                and (j.kind = 'past_conversations' or j.updated_at > now() - interval '15 minutes')
           )
       and not exists (
             select 1 from public.ai_import_jobs j
              where j.organization_id = c.id and j.kind = 'beds24_import' and j.trigger = 'manual'
                and j.run_date = c.today and j.status = 'done' and j.error_code is null
           )
       and not exists (
             select 1 from public.ai_import_jobs j
              where j.organization_id = c.id and j.kind = 'beds24_import' and j.trigger = 'daily' and j.run_date = c.today
                and (
                  j.attempt >= 3
                  or coalesce(j.finished_at, j.updated_at) > now() - interval '30 minutes'
                  or not (
                    coalesce(j.error_code, '') in ('beds24_unavailable', 'mask_unavailable', 'stale', 'start_failed', 'consent_required', 'ai_disabled')
                    or j.status in ('queued', 'running')
                  )
                )
           )
  ),
  resume as (
    select distinct o.id, null::date as today, o.timezone
      from public.ai_import_jobs j
      join public.organizations o on o.id = j.organization_id and o.status = 'active'
     where j.kind = 'past_conversations' and j.status in ('queued', 'running')
       and j.updated_at < now() - interval '2 minutes'
  ),
  due as (
    select r.id, r.today, r.timezone, 0 as priority from resume r
    union all
    select d.id, d.today, d.timezone, 1 from daily d
     where not exists (select 1 from resume r where r.id = d.id)
  )
  select due.id, due.today, due.timezone
    from due
   order by due.priority, due.id
   limit greatest(1, least(coalesce(p_limit, 5), 50));
$$;
revoke all on function public.ai_kb_import_due_organizations(integer) from public, anon, authenticated;
grant execute on function public.ai_kb_import_due_organizations(integer) to service_role;

commit;
