-- 자동 응답 점수는 「자동 발송될 수 있었던 답」만 센다(docs/product/51d §5-10).
--
-- 1. ai_auto_samples.counted — 점수에 들어가나. false 인 줄은 비교 보기에만 남는다.
-- 2. ai_auto_reply_counts(reason_codes) — 판정 한 곳. 막은 이유가 모두 회사 설정 · 스위치 · 때(주제를 켜면 풀리는 것)면 true,
--    그 메시지 · 그 답 때문에 막힌 이유(사진 · 긴 글 · 직원이 대화 중 · AI 확신 없음 …)가 하나라도 있으면 false.
--    **모르는 이유는 false** — 새 이유 코드를 더하면 여기와 시험(auto-reply-score-sql)에서 어느 쪽인지 정한다.
-- 3. ai_auto_reply_record_sample 이 그 값을 적는다. 본문은 202702120101 과 같고 한 칸만 더했다.
-- 4. ai_auto_quality · ai_auto_set_topic_mode 가 counted 인 줄만 센다. ai_auto_quality 는 뺀 수를 뒤에 세 칸 더 준다
--    (돌려주는 칸이 늘어 지우고 다시 만든다).
-- 5. 이미 쌓인 표본은 ai_auto_replies 에 남은 이유로 채운다.
--
-- 권한은 그대로: 표 · 함수 모두 service_role 만.
-- 앱보다 먼저 적용한다. 옛 앱은 새 칸을 읽지 않아 그대로 돌고 점수만 새 기준이 된다. 앱이 먼저면 비교 보기가 실패한다.
-- 적용 뒤 확인:
--   select counted, count(*) from public.ai_auto_samples group by 1;
--   select proname, proacl from pg_proc where proname in ('ai_auto_reply_counts', 'ai_auto_quality', 'ai_auto_reply_record_sample', 'ai_auto_set_topic_mode');
--     → 함수마다 1줄, anon · authenticated 없음
-- 되돌리기(앱을 먼저 되돌린 뒤): 세 함수를 202702080102(ai_auto_quality) · 202702120101 · 202702110101 본문으로 다시 만든다. 칸은 두어도 된다.

begin;

set local lock_timeout = '5s';

create or replace function public.ai_auto_reply_counts(p_reason_codes text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_reason_codes, '{}'::text[]) <@ array[
    -- 주제 방식 · 스위치 · 동의
    'policy_not_auto', 'topic_never_auto', 'auto_quality_low', 'platform_switch_off', 'switch_off', 'org_send_off', 'consent_required',
    -- 회사 AI · 자동 응답 켬/멈춤 · 한도 (switch_off · ai_off · not_started 는 보내기 함수가 쓰는 이름)
    'org_ai_off', 'org_paused', 'ai_off', 'auto_not_started', 'not_started', 'auto_paused', 'budget_exhausted',
    -- 회사가 고른 조건(건물 · 주제 · 시간 · 채널 · 단계)
    'auto_building_off', 'auto_topic_excluded', 'auto_outside_hours', 'auto_channel_off', 'auto_stage_off',
    -- 보낼 수 있던 답이 때를 놓침(직원이 먼저 답함 · 보내기가 밀림)
    'staff_replied', 'stale',
    -- 표시만
    'reference_only', 'reference_conflict'
  ]::text[];
$$;
comment on function public.ai_auto_reply_counts(text[]) is
  'True when every reason that held the answer back is a company setting, switch or timing. Unknown reasons are false.';
revoke all on function public.ai_auto_reply_counts(text[]) from public, anon, authenticated;
grant execute on function public.ai_auto_reply_counts(text[]) to service_role;

alter table public.ai_auto_samples add column if not exists counted boolean not null default true;
comment on column public.ai_auto_samples.counted is
  'Counts toward the auto-send score. False = this answer could never have been sent automatically (kept for the comparison view only).';

update public.ai_auto_samples s
   set counted = public.ai_auto_reply_counts(r.reason_codes)
  from public.ai_auto_replies r
 where r.organization_id = s.organization_id
   and r.guest_message_id = s.guest_message_id
   and s.verdict is not null
   and s.counted is distinct from public.ai_auto_reply_counts(r.reason_codes);

create or replace function public.ai_auto_reply_record_sample(
  p_organization_id uuid,
  p_reply_id uuid,
  p_verdict text,
  p_now timestamptz,
  p_difference text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.ai_auto_replies%rowtype;
  v_inserted integer := 0;
begin
  if p_organization_id is null or p_reply_id is null or p_now is null
    or (p_verdict is not null and p_verdict not in ('same', 'different'))
    or (p_difference is not null
      and (p_verdict is distinct from 'different' or p_difference not in ('time', 'allow', 'price', 'place', 'step', 'other'))) then
    raise exception 'invalid' using errcode = '22023';
  end if;
  select r.* into v_row from public.ai_auto_replies r
   where r.id = p_reply_id and r.organization_id = p_organization_id
     for update;
  if not found or v_row.compared_at is not null then
    return false;
  end if;

  if v_row.topic_key is not null then
    insert into public.ai_auto_samples
      (organization_id, conversation_id, guest_message_id, topic_key, building_id, channel, verdict, difference, counted, reasked, compared_at)
    values
      (p_organization_id, v_row.conversation_id, v_row.guest_message_id, v_row.topic_key, v_row.building_id, v_row.channel,
       p_verdict, p_difference,
       p_verdict is null or public.ai_auto_reply_counts(v_row.reason_codes),
       exists (
         select 1 from public.ai_auto_replies n
          where n.organization_id = p_organization_id
            and n.conversation_id = v_row.conversation_id
            and n.topic_key = v_row.topic_key
            and n.guest_sent_at > v_row.guest_sent_at
            and n.guest_sent_at <= v_row.guest_sent_at + interval '24 hours'
            and exists (
              select 1 from public.guest_messages h
               where h.organization_id = p_organization_id
                 and h.conversation_id = v_row.conversation_id
                 and h.direction = 'host'
                 and h.origin is distinct from 'auto_rule'
                 and h.sent_at > v_row.guest_sent_at
                 and h.sent_at < n.guest_sent_at)),
       p_now)
    on conflict (guest_message_id) do nothing;
    get diagnostics v_inserted = row_count;
  end if;

  update public.ai_auto_replies r set compared_at = p_now where r.id = v_row.id;
  return v_inserted > 0;
end;
$$;

revoke all on function public.ai_auto_reply_record_sample(uuid, uuid, text, timestamptz, text) from public, anon, authenticated;
grant execute on function public.ai_auto_reply_record_sample(uuid, uuid, text, timestamptz, text) to service_role;

drop function if exists public.ai_auto_quality(uuid, timestamptz);
create function public.ai_auto_quality(p_organization_id uuid, p_since timestamptz)
returns table (
  topic_key text, samples bigint, same_count bigint, reask_count bigint, answered bigint,
  excluded bigint, excluded_same bigint, excluded_reask bigint
)
language sql
stable
set search_path = ''
as $$
  select s.topic_key,
         pg_catalog.count(*) filter (where s.counted and s.verdict is not null)::bigint,
         pg_catalog.count(*) filter (where s.counted and s.verdict = 'same')::bigint,
         pg_catalog.count(*) filter (where s.counted and s.reasked)::bigint,
         pg_catalog.count(*) filter (where s.counted)::bigint,
         pg_catalog.count(*) filter (where not s.counted)::bigint,
         pg_catalog.count(*) filter (where not s.counted and s.verdict = 'same')::bigint,
         pg_catalog.count(*) filter (where not s.counted and s.reasked)::bigint
    from public.ai_auto_samples s
   where s.organization_id = p_organization_id
     and s.compared_at >= p_since
   group by s.topic_key;
$$;
revoke all on function public.ai_auto_quality(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.ai_auto_quality(uuid, timestamptz) to service_role;

-- 주제 방식 바꾸기 — 202702110101 과 같은 본문, counted 인 줄만 센다.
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
       and s.counted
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

notify pgrst, 'reload schema';

commit;
