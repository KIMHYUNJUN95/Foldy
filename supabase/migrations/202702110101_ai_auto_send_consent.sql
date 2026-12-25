-- AI 자동 발송 동의 · 자동 발송 멈춤 이유(docs/product/51d §5-7). 추가만 · 여러 번 돌려도 결과가 같다.
--
-- 1. ai_auto_policies 에 멈춘 때 · 이유(품질 확인이 자동 발송을 직원 확인으로 내렸을 때만. 사람이 방식을 다시 정하면 지운다).
-- 2. 자동 발송은 살아 있는 동의(ai_consents kind 'auto_send_terms', revoked_at is null — 옛 판도 됨)가 있어야 한다:
--    켜기(ai_auto_set_topic_mode) · 큐에 넣기(ai_auto_reply_enqueue 의 auto 길) · 보내기 직전(ai_auto_reply_drop_stale).
--    직원이 확인하고 보내는 길은 동의와 상관없다.
-- 3. ai_consent_revoke 가 'auto_send_terms' 를 받는다: 자동 발송 주제를 직원 확인으로, 기다리던 자동 답도 직원 확인으로.
--    자료 삭제 · 회사 AI 멈춤 · 가져오기 취소는 하지 않는다.
--
-- 본문은 최신 정의에서 시작했다: ai_auto_set_topic_mode · enqueue · drop_stale = 202702080102, set_staff_only = 202702080101,
-- ai_consent_revoke = 202701280101. 바뀐 곳만 다르다.
--
-- 앱보다 먼저 적용한다. 옛 앱: 동의 없이 켜면 「실패」로 보이고, 자동 답은 나가지 않는다(직원 확인 · 초안은 그대로).
-- 적용 전에 볼 것 — 동의 없이 이미 자동 발송인 주제(0 이어야 한다. 있으면 그 주제는 동의할 때까지 나가지 않는다):
--   select p.organization_id, count(*) from public.ai_auto_policies p where p.mode = 'auto' and not exists (
--     select 1 from public.ai_consents c where c.organization_id = p.organization_id and c.kind = 'auto_send_terms' and c.revoked_at is null) group by 1;
-- 되돌리기: 다섯 함수를 위에 적은 파일의 본문으로 되돌린다. 두 칸은 남겨 두어도 된다(옛 본문은 쓰지 않는다).

begin;

set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 1. 멈춘 때 · 이유
-- ---------------------------------------------------------------------------
alter table public.ai_auto_policies
  add column if not exists auto_stopped_at timestamptz,
  add column if not exists auto_stopped_reason text;
alter table public.ai_auto_policies drop constraint if exists ai_auto_policies_auto_stopped_check;
alter table public.ai_auto_policies add constraint ai_auto_policies_auto_stopped_check check (
  (auto_stopped_at is null and auto_stopped_reason is null)
  or (auto_stopped_at is not null and auto_stopped_reason is not null and auto_stopped_reason in ('low_match', 'high_reask')));
comment on column public.ai_auto_policies.auto_stopped_at is 'When the daily quality check moved this topic from auto to confirm. Cleared when a person sets the mode again.';
comment on column public.ai_auto_policies.auto_stopped_reason is 'low_match | high_reask. Set together with auto_stopped_at.';

-- ---------------------------------------------------------------------------
-- 2. 주제 방식 바꾸기 — auto 는 동의가 있어야 한다('consent_required')
-- ---------------------------------------------------------------------------
create or replace function public.ai_auto_set_topic_mode(
  p_organization_id uuid,
  p_topic_key text,
  p_mode text,
  p_actor uuid,
  p_now timestamptz,
  p_quality_days integer
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings public.ai_org_settings%rowtype;
  v_today date;
  v_samples bigint;
  v_same bigint;
  v_reask bigint;
  v_answered bigint;
  v_undo boolean := false;
begin
  if p_organization_id is null or p_now is null
    or p_topic_key is null or p_topic_key !~ '^[a-z0-9_.]{2,64}$'
    or p_mode is null or p_mode not in ('off', 'draft', 'confirm', 'auto')
    or p_quality_days is null or p_quality_days not between 1 and 366 then
    raise exception 'invalid' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('ai_consent:' || p_organization_id::text, 0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ai_auto:' || p_organization_id::text, 0));

  if p_mode in ('confirm', 'auto') then
    select * into v_settings from public.ai_org_settings s where s.organization_id = p_organization_id;
    if not found or v_settings.enabled is not true or v_settings.paused_at is not null
      or not exists (
        select 1 from public.ai_consents c
         where c.organization_id = p_organization_id and c.kind = 'overseas_processing' and c.revoked_at is null)
    then
      return 'ai_off';
    end if;
    if v_settings.auto_started_at is null then
      return 'not_started';
    end if;
    if exists (
      select 1 from public.knowledge_topics_custom t
       where t.organization_id = p_organization_id and t.key = p_topic_key and t.never_auto)
    then
      return 'not_ready';
    end if;
  end if;

  if p_mode = 'auto' then
    select (p_now at time zone o.timezone)::date into v_today from public.organizations o where o.id = p_organization_id;
    if v_today is null or not exists (
      select 1 from public.knowledge_items i
       where i.organization_id = p_organization_id
         and i.topic_key = p_topic_key
         and i.status = 'approved'
         and i.audience <> 'staff_only'
         and (i.valid_from is null or i.valid_from <= v_today)
         and (i.valid_until is null or i.valid_until >= v_today))
    then
      return 'not_ready';
    end if;

    select pg_catalog.count(*) filter (where s.verdict is not null),
           pg_catalog.count(*) filter (where s.verdict = 'same'),
           pg_catalog.count(*) filter (where s.reasked),
           pg_catalog.count(*)
      into v_samples, v_same, v_reask, v_answered
      from public.ai_auto_samples s
     where s.organization_id = p_organization_id
       and s.topic_key = p_topic_key
       and s.compared_at >= p_now - pg_catalog.make_interval(days => p_quality_days);

    select exists (
      select 1 from public.ai_auto_policies p
       where p.organization_id = p_organization_id and p.topic_key = p_topic_key
         and p.building_id is null and p.channel is null
         and (p.mode = 'auto' or (p.auto_off_at > p_now - interval '10 minutes' and p.auto_off_at <= p_now)))
      into v_undo;

    if v_undo then
      -- 앱의 qualityDemotes 와 같은 계산(10번 이상일 때만 숫자를 믿는다).
      if (v_samples >= 10 and v_same * 100 < v_settings.auto_min_match_pct::bigint * v_samples)
        or (v_answered >= 10 and v_reask * 100 > v_settings.auto_max_reask_pct::bigint * v_answered)
      then
        return 'not_ready';
      end if;
    elsif v_samples < v_settings.auto_min_samples
      or v_same * 100 < v_settings.auto_min_match_pct::bigint * v_samples
      or v_reask * 100 > v_settings.auto_max_reask_pct::bigint * v_answered
    then
      return 'not_ready';
    end if;

    -- 자동 발송 동의(거두지 않은 줄, 옛 판도 됨). 다른 이유가 있으면 그 이유가 먼저다. 「실행 취소」도 같은 문을 지난다.
    if not exists (
        select 1 from public.ai_consents c
         where c.organization_id = p_organization_id and c.kind = 'auto_send_terms' and c.revoked_at is null)
    then
      return 'consent_required';
    end if;
  end if;

  insert into public.ai_auto_policies as p (organization_id, topic_key, building_id, channel, mode, enabled_by, enabled_at)
  values (p_organization_id, p_topic_key, null, null, p_mode, p_actor, p_now)
  on conflict on constraint ai_auto_policies_scope_key do update
    set mode = excluded.mode, enabled_by = excluded.enabled_by, enabled_at = excluded.enabled_at,
        auto_off_at = case when p.mode = 'auto' and excluded.mode <> 'auto' then p_now end,
        -- 사람이 다시 정했다 — 멈춘 이유를 지운다.
        auto_stopped_at = null, auto_stopped_reason = null;

  return 'ok';
end;
$$;

revoke all on function public.ai_auto_set_topic_mode(uuid, text, text, uuid, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.ai_auto_set_topic_mode(uuid, text, text, uuid, timestamptz, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 3. 항상 직원 — 사람이 다시 정한 것이므로 멈춘 이유를 지운다
-- ---------------------------------------------------------------------------
create or replace function public.ai_auto_set_staff_only(
  p_organization_id uuid,
  p_topic_key text,
  p_staff_only boolean,
  p_name jsonb,
  p_actor uuid
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_organization_id is null or p_staff_only is null
    or p_topic_key is null or p_topic_key !~ '^[a-z0-9_.]{2,64}$' then
    raise exception 'invalid' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('ai_consent:' || p_organization_id::text, 0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ai_auto:' || p_organization_id::text, 0));

  if p_staff_only then
    if p_name is null or pg_catalog.jsonb_typeof(p_name) <> 'object' or p_name = '{}'::jsonb then
      raise exception 'invalid' using errcode = '22023';
    end if;
    insert into public.knowledge_topics_custom as t (organization_id, key, name, never_auto, created_by)
    values (p_organization_id, p_topic_key, p_name, true, p_actor)
    on conflict (organization_id, key) do update set never_auto = true;

    update public.ai_auto_policies p
       set mode = case when p.mode in ('confirm', 'auto') then 'draft' else p.mode end,
           -- 사람이 다시 정했다 — 멈춘 이유를 지운다.
           auto_stopped_at = null, auto_stopped_reason = null
     where p.organization_id = p_organization_id and p.topic_key = p_topic_key
       and (p.mode in ('confirm', 'auto') or p.auto_stopped_at is not null);
  else
    update public.knowledge_topics_custom t
       set never_auto = false
     where t.organization_id = p_organization_id and t.key = p_topic_key and t.never_auto;
  end if;

  return 'ok';
end;
$$;

revoke all on function public.ai_auto_set_staff_only(uuid, text, boolean, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.ai_auto_set_staff_only(uuid, text, boolean, jsonb, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 4. 동의 거두기 — 'auto_send_terms' 추가
-- ---------------------------------------------------------------------------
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
  if p_kind is null or p_kind not in ('overseas_processing', 'past_conversation_use', 'auto_send_terms') then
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
  elsif p_kind = 'auto_send_terms' then
    -- 자동 발송만 멈춘다. 자료를 지우지 않고, 회사 AI · 가져오기도 그대로 둔다.
    -- 잠금 순서: ai_consent(위) → ai_auto → 정책 줄 → 답 줄(id 순). 자동 발송 경로는 ai_consent 를 shared 로 먼저 잡으므로 엇갈리지 않는다.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ai_auto:' || p_organization_id::text, 0));
    update public.ai_auto_policies p
       set mode = 'confirm', enabled_by = v_uid, enabled_at = now(), auto_off_at = now(),
           auto_stopped_at = null, auto_stopped_reason = null
     where p.organization_id = p_organization_id and p.mode = 'auto';
    -- 기다리던 자동 답은 버리지 않고 직원 확인으로 넘긴다(보낼 시각 없음 — AI 가 보내지 않는다).
    perform 1 from public.ai_auto_replies r
      where r.organization_id = p_organization_id and r.status = 'waiting' and r.mode = 'auto'
      order by r.id
        for update;
    update public.ai_auto_replies r
       set status = 'confirm', mode = 'confirm', send_at = null,
           reason_codes = pg_catalog.array_append(r.reason_codes, 'consent_required')
     where r.organization_id = p_organization_id and r.status = 'waiting' and r.mode = 'auto';
  elsif p_kind = 'past_conversation_use' then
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
       set draft_body = (k.draft_body - 'count' - 'latest_at' - 'review' - 'review_state' - 'review_keep' - 'review_attempts' - 'building_hint') || '{"question": null}'::jsonb
     where k.organization_id = p_organization_id and k.source = 'past_conversation'
       and (k.draft_body ?| array['count', 'latest_at', 'review', 'review_state', 'review_keep', 'review_attempts', 'building_hint'] or k.draft_body ->> 'question' is not null);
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
     and p_kind <> 'auto_send_terms'
     and (j.kind = 'past_conversations' or (j.kind = 'beds24_import' and p_kind = 'overseas_processing'));

  return query
    select v_changed > 0,
           (select max(c.revoked_at) from public.ai_consents c where c.organization_id = p_organization_id and c.kind = p_kind),
           v_pairs, v_new + v_old;
end;
$$;

revoke all on function public.ai_consent_revoke(uuid, text) from public, anon;
grant execute on function public.ai_consent_revoke(uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. 큐에 넣기 — auto 길은 동의가 있어야 한다('consent_required', 줄은 건드리지 않는다)
-- ---------------------------------------------------------------------------
create or replace function public.ai_auto_reply_enqueue(
  p_organization_id uuid,
  p_reply_id uuid,
  p_body text,
  p_disclosure text,
  p_now timestamptz,
  p_path text,
  p_actor uuid default null,
  p_auto_enabled boolean default false
)
returns table (result text, outbox_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.ai_auto_replies%rowtype;
  v_conversation public.guest_conversations%rowtype;
  v_settings public.ai_org_settings%rowtype;
  v_body text := pg_catalog.btrim(coalesce(p_body, ''));
  v_disclosed timestamptz;
  v_id uuid;
  v_key text;
  v_skip text;
begin
  if p_organization_id is null or p_reply_id is null or p_now is null
    or p_path is null or p_path not in ('auto', 'staff')
    or (p_path = 'staff' and p_actor is null)
    or pg_catalog.length(v_body) = 0 or pg_catalog.length(v_body) > 8000 then
    raise exception 'invalid' using errcode = '22023';
  end if;

  -- AI 가 스스로 보내는 길만: 동의 거두기(exclusive)와 줄을 선다. 거두기가 먼저면 아래에서 막히고, 이쪽이 먼저면 큐에 넣은 뒤
  -- 보내기 직전 재확인(ai_auto_reply_drop_stale)이 한 번 더 막는다.
  if p_path = 'auto' then
    perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('ai_consent:' || p_organization_id::text, 0));
  end if;

  -- 잠금 순서: (동의) → 대화 줄 → 답 줄(다른 함수와 같은 순서).
  select c.* into v_conversation
    from public.guest_conversations c
    join public.ai_auto_replies r on r.conversation_id = c.id and r.organization_id = c.organization_id
   where r.id = p_reply_id and r.organization_id = p_organization_id
     for update of c;
  if not found then
    return query select 'not_found'::text, null::uuid;
    return;
  end if;
  select r.* into v_row from public.ai_auto_replies r
   where r.id = p_reply_id and r.organization_id = p_organization_id
     for update;

  if (p_path = 'auto' and v_row.status <> 'waiting')
    or (p_path = 'staff' and v_row.status not in ('waiting', 'confirm')) then
    return query select 'already_done'::text, v_row.outbox_id;
    return;
  end if;

  if p_path = 'auto' then
    if p_auto_enabled is not true then
      return query select 'switch_off'::text, null::uuid;
      return;
    end if;
    select s.* into v_settings from public.ai_org_settings s where s.organization_id = p_organization_id;
    if not found or v_settings.auto_started_at is null then
      return query select 'not_started'::text, null::uuid;
      return;
    end if;
    if v_settings.enabled is not true or v_settings.paused_at is not null then
      return query select 'ai_off'::text, null::uuid;
      return;
    end if;
    if v_settings.auto_paused_at is not null then
      return query select 'auto_paused'::text, null::uuid;
      return;
    end if;
    if not exists (
        select 1 from public.ai_consents c
         where c.organization_id = p_organization_id and c.kind = 'auto_send_terms' and c.revoked_at is null)
    then
      return query select 'consent_required'::text, null::uuid;
      return;
    end if;
    if v_conversation.ai_paused_until is not null and v_conversation.ai_paused_until > p_now then
      return query select 'conversation_paused'::text, null::uuid;
      return;
    end if;
    if p_actor is null and (v_row.send_at is null or v_row.send_at > p_now) then
      return query select 'not_due'::text, null::uuid;
      return;
    end if;
  end if;

  -- 그 고객 글 뒤로 사람 · AI 의 답이 있나(자동 안내는 답이 아니다), 더 새 고객 글이 있나.
  if exists (
    select 1 from public.guest_messages m
     where m.organization_id = p_organization_id
       and m.conversation_id = v_row.conversation_id
       and m.direction = 'host'
       and m.origin is distinct from 'auto_rule'
       and m.sent_at > v_row.guest_sent_at)
  then
    v_skip := 'staff_replied';
  elsif exists (
    select 1 from public.guest_messages m
     where m.organization_id = p_organization_id
       and m.conversation_id = v_row.conversation_id
       and m.direction = 'guest'
       and m.id <> v_row.guest_message_id
       and m.sent_at > v_row.guest_sent_at)
  then
    v_skip := 'new_guest_message';
  end if;
  if v_skip is not null then
    update public.ai_auto_replies r
       set status = 'skipped', reason_codes = pg_catalog.array_append(r.reason_codes, v_skip)
     where r.id = v_row.id;
    return query select v_skip, null::uuid;
    return;
  end if;

  if p_path = 'auto' and v_conversation.ai_disclosed_at is null
    and pg_catalog.length(pg_catalog.btrim(coalesce(p_disclosure, ''))) > 0 then
    v_body := pg_catalog.btrim(p_disclosure) || E'\n\n' || v_body;
    v_disclosed := p_now;
    update public.guest_conversations c set ai_disclosed_at = p_now
     where c.id = v_conversation.id and c.organization_id = p_organization_id;
  end if;

  v_key := 'ai:' || v_row.id::text;
  insert into public.guest_message_outbox
    (organization_id, conversation_id, kind, body, status, next_try_at, idempotency_key, created_by)
  values
    (p_organization_id, v_row.conversation_id, case when p_path = 'auto' then 'ai' else 'reply' end,
     v_body, 'queued', p_now, v_key, p_actor)
  on conflict (organization_id, idempotency_key) do nothing
  returning id into v_id;

  if v_id is null then
    -- 같은 줄이 이미 큐에 있다(있을 수 없는 길 — 상태 검사를 지났다). 다시 넣지 않는다.
    select o.id into v_id from public.guest_message_outbox o
     where o.organization_id = p_organization_id and o.idempotency_key = v_key;
    return query select 'already_done'::text, v_id;
    return;
  end if;

  insert into public.guest_messages
    (organization_id, conversation_id, provider, direction, body, sent_at, outbox_id, origin, ai_run_id, author_user_id, body_lang)
  values
    (p_organization_id, v_row.conversation_id, v_conversation.provider, 'host', v_body, p_now, v_id,
     case when p_path = 'auto' then 'ai_auto' else 'ai_draft' end, v_row.ai_run_id, p_actor, v_row.body_lang);

  update public.ai_auto_replies r
     set status = case when p_path = 'auto' then 'queued' else 'confirmed' end,
         outbox_id = v_id, disclosed_at = v_disclosed, acted_by = p_actor,
         acted_at = case when p_actor is null then r.acted_at else p_now end
   where r.id = v_row.id;

  return query select 'ok'::text, v_id;
end;
$$;

revoke all on function public.ai_auto_reply_enqueue(uuid, uuid, text, text, timestamptz, text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.ai_auto_reply_enqueue(uuid, uuid, text, text, timestamptz, text, uuid, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- 6. 보내기 직전 재확인 — 동의가 없으면 버린다(error_code 'ai_consent_required')
-- ---------------------------------------------------------------------------
create or replace function public.ai_auto_reply_drop_stale(
  p_organization_id uuid,
  p_outbox_ids uuid[],
  p_now timestamptz,
  p_auto_enabled boolean,
  p_max_age_seconds integer default 3600
)
returns setof uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings public.ai_org_settings%rowtype;
  v_org_reason text;
  v_item record;
  v_reason text;
begin
  if p_organization_id is null or p_now is null or p_outbox_ids is null
    or p_max_age_seconds is null or p_max_age_seconds not between 60 and 86400 then
    raise exception 'invalid' using errcode = '22023';
  end if;

  -- 동의 거두기와 줄을 선다(거두기가 끝난 뒤에 본 줄은 모두 막힌다).
  perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('ai_consent:' || p_organization_id::text, 0));

  select s.* into v_settings from public.ai_org_settings s where s.organization_id = p_organization_id;
  if p_auto_enabled is not true then
    v_org_reason := 'switch_off';
  elsif v_settings.organization_id is null or v_settings.auto_started_at is null
    or v_settings.enabled is not true or v_settings.paused_at is not null then
    v_org_reason := 'ai_off';
  elsif v_settings.auto_paused_at is not null then
    v_org_reason := 'auto_paused';
  elsif not exists (
        select 1 from public.ai_consents c
         where c.organization_id = p_organization_id and c.kind = 'auto_send_terms' and c.revoked_at is null)
  then
    v_org_reason := 'consent_required';
  end if;

  for v_item in
    select o.id as outbox_id, o.created_at as queued_at, o.conversation_id,
           r.id as reply_id, r.guest_message_id, r.guest_sent_at, r.disclosed_at, c.ai_paused_until
      from public.guest_message_outbox o
      join public.guest_conversations c on c.id = o.conversation_id and c.organization_id = o.organization_id
      left join public.ai_auto_replies r on r.outbox_id = o.id and r.organization_id = o.organization_id
     where o.organization_id = p_organization_id
       and o.id = any (p_outbox_ids)
       and o.kind = 'ai'
       and o.status = 'sending'
     order by o.id
       for update of o
  loop
    v_reason := v_org_reason;
    if v_reason is null and v_item.reply_id is null then
      v_reason := 'no_reply_row';
    elsif v_reason is null and v_item.ai_paused_until is not null and v_item.ai_paused_until > p_now then
      v_reason := 'conversation_paused';
    elsif v_reason is null and v_item.queued_at < p_now - pg_catalog.make_interval(secs => p_max_age_seconds) then
      v_reason := 'stale';
    elsif v_reason is null and exists (
      select 1 from public.guest_messages m
       where m.organization_id = p_organization_id
         and m.conversation_id = v_item.conversation_id
         and m.direction = 'host'
         and m.origin is distinct from 'auto_rule'
         and m.outbox_id is distinct from v_item.outbox_id
         and m.sent_at > v_item.guest_sent_at)
    then
      v_reason := 'staff_replied';
    elsif v_reason is null and exists (
      select 1 from public.guest_messages m
       where m.organization_id = p_organization_id
         and m.conversation_id = v_item.conversation_id
         and m.direction = 'guest'
         and m.id <> v_item.guest_message_id
         and m.sent_at > v_item.guest_sent_at)
    then
      v_reason := 'new_guest_message';
    end if;
    continue when v_reason is null;

    update public.guest_message_outbox o
       set status = 'cancelled', error_code = 'ai_' || v_reason
     where o.id = v_item.outbox_id and o.organization_id = p_organization_id and o.status = 'sending';
    delete from public.guest_messages m
     where m.organization_id = p_organization_id and m.outbox_id = v_item.outbox_id and m.external_id is null;
    if v_item.reply_id is not null then
      update public.ai_auto_replies r
         set status = 'skipped', reason_codes = pg_catalog.array_append(r.reason_codes, v_reason)
       where r.id = v_item.reply_id and r.status = 'queued';
      if v_item.disclosed_at is not null then
        update public.guest_conversations c set ai_disclosed_at = null
         where c.id = v_item.conversation_id and c.organization_id = p_organization_id
           and c.ai_disclosed_at = v_item.disclosed_at;
      end if;
    end if;
    return next v_item.outbox_id;
  end loop;
  return;
end;
$$;

revoke all on function public.ai_auto_reply_drop_stale(uuid, uuid[], timestamptz, boolean, integer) from public, anon, authenticated;
grant execute on function public.ai_auto_reply_drop_stale(uuid, uuid[], timestamptz, boolean, integer) to service_role;

commit;
