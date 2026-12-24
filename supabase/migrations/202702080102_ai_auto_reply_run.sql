-- AI 자동 응답 묶음 G-2 — 비교와 발송 (docs/product/51d-ai-auto-reply.md §5)
--
-- 왜
--   G-1 은 설정만 만들었다. G-2 는 새 고객 글마다 AI 답을 한 번 만들어 ① 조건이 맞으면 기다린 뒤 보내고 ② 아니면
--   직원 답과 비교만 한다. 고객 글 하나에 줄 하나(`ai_auto_replies`)를 두고, 큐 넣기는 DB 함수 하나가 대화 줄을 잠근 채
--   「그 글 뒤로 직원 답 · 새 고객 글이 없음」을 확인해 큐 · 메시지 · 상태를 함께 적는다(두 번 · 잘못 나가지 않게).
--
-- 무엇 (모두 추가 · 넓히기 — 기존 줄을 지우지 않는다. 202702080101 은 고치지 않는다)
--   1. 새 표 ai_auto_replies — 고객 글당 한 줄(고유). 답 본문에는 비밀값 대신 자리표시({wifi} 등)만 둔다.
--   2. ai_org_settings.auto_quality_checked_at(하루 한 번 내리기 표시).
--   3. ai_auto_samples.verdict null 허용(AI 가 보낸 답 — 비교할 직원 답이 없어 reasked 만 센다).
--   4. ai_auto_quality 다시 만들기 — samples = 비교한 줄(verdict 있음), answered = 모든 줄(다시 물음의 분모) 추가.
--      ai_auto_set_topic_mode 도 같은 계산으로(켤 때 기준).
--   5. 함수: ai_auto_reply_find_new(새 고객 글 찾기) · ai_auto_reply_claim(잡기) · ai_auto_reply_enqueue(큐 넣기) ·
--      ai_auto_reply_drop_stale(보내기 직전 재확인) · ai_auto_reply_record_sample(비교 결과) · ai_auto_reply_mark_reask.
--      ai_auto_reply_started_orgs(cron 이 돌 회사 목록 — 인자 없음, 회사 전부를 보는 플랫폼 읽기).
--      모두 조직 인자 필수 · service_role 만 실행.
--   6. AI 비용: ai_run_reserve 가 kind 'auto_send' 도 받고, 회사 · 전체 한도 합에 'auto_send' 를 넣는다
--      (부분 인덱스도 같은 목록으로 새로 만든다). 비교 호출도 kind 'auto_send' — prompt_version 으로 구분한다.
--   7. guest_messages_cron_fire 에 'ai' 종류 + 1분 cron(guest-messages-ai). 기존 종류의 동작은 그대로.
--
-- 권한 (51a §3-3)
--   ai_auto_replies: 읽기 = guest_messages.view(authenticated) + 고른 회사 + mode 가 auto · confirm 인 줄만
--   (비교만 한 줄 · 넘김 줄은 화면에 필요 없어 새지 않는다). 쓰기 = service_role.
--
-- 적용 뒤 확인
--   select relrowsecurity from pg_class where relname = 'ai_auto_replies';                                  → t
--   select grantee, string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants
--    where table_schema = 'public' and table_name = 'ai_auto_replies' and grantee in ('anon','authenticated','service_role')
--    group by grantee;                              → authenticated SELECT / service_role DELETE,INSERT,SELECT,UPDATE
--   select proname, proacl from pg_proc where proname like 'ai\_auto\_reply\_%';      → anon · authenticated 없음
--   select count(*) from public.ai_auto_replies;                                                             → 0
--   select is_nullable from information_schema.columns where table_name = 'ai_auto_samples' and column_name = 'verdict'; → YES
--   select jobname, schedule from cron.job where jobname = 'guest-messages-ai';                          → * * * * *
--   select public.guest_messages_cron_fire('ai');             → 'idle'(자동 응답을 시작한 회사가 없으면)
--   select public.guest_messages_cron_fire('nope');           → 'invalid_kind'
--
-- 적용 순서: 202702080101 → 이 파일 → 앱 배포(앱이 먼저면 대화 화면의 대기 답 읽기와 비용 예약이 실패한다).
--   guest_messages · guest_message_outbox · ai_runs 에 잠깐 쓰기 잠금이 걸린다(잠금 대기 5초) — 한가한 시간에.
--
-- 되돌리기 (앱을 먼저 되돌린 뒤)
--   begin;
--   select cron.unschedule('guest-messages-ai');
--   -- 아직 보내지 않은 AI 답: 큐 줄을 닫고 대기 메시지를 지운다(옛 앱은 kind 'ai' 를 읽지 않아 「보내는 중」으로 남는다).
--   delete from public.guest_messages m using public.guest_message_outbox o
--    where o.id = m.outbox_id and o.kind = 'ai' and o.status = 'queued' and m.external_id is null;
--   update public.guest_message_outbox set status = 'cancelled', error_code = 'ai_rollback' where kind = 'ai' and status = 'queued';
--   -- guest_messages_cron_fire 는 202611130006 의 본문으로 다시 만든다('ai' 가지만 뺀다).
--   drop function if exists public.ai_auto_reply_mark_reask(uuid, uuid);
--   drop function if exists public.ai_auto_reply_started_orgs();
--   drop function if exists public.ai_auto_reply_record_sample(uuid, uuid, text, timestamptz);
--   drop function if exists public.ai_auto_reply_drop_stale(uuid, uuid[], timestamptz, boolean, integer);
--   drop function if exists public.ai_auto_reply_enqueue(uuid, uuid, text, text, timestamptz, text, uuid, boolean);
--   drop function if exists public.ai_auto_reply_claim(uuid, timestamptz, integer, integer, integer);
--   drop function if exists public.ai_auto_reply_find_new(uuid, timestamptz, integer, integer);
--   drop function if exists public.ai_auto_reply_has_text(public.guest_messages, timestamptz);
--   drop function if exists public.ai_auto_reply_compare_claim(uuid, timestamptz, integer);
--   drop function if exists public.ai_auto_reply_compare_due(public.ai_auto_replies, timestamptz);
--   drop table if exists public.ai_auto_replies;
--   -- 비용 합 함수를 되돌리기 전에 옛 색인을 다시 만든다(없으면 한도 확인마다 ai_runs 를 다 훑는다): 202701250101 의
--   -- ai_runs_capped_cost_idx 를 만들고 ai_runs_capped_cost_v2_idx 를 지운다.
--   drop function if exists public.ai_auto_quality(uuid, timestamptz);  -- 돌려주는 칸이 달라 먼저 지워야 한다
--   alter table public.ai_org_settings drop column if exists auto_quality_checked_at;
--   alter table public.ai_auto_policies drop column if exists auto_off_at;
--   -- ai_auto_quality · ai_auto_set_topic_mode · ai_run_reserve · guest_reply_assist_cost_since(_org) 는 앞 정의
--   -- (202702080101 · 202701250201 · 202701250101)로 다시 만든다. verdict 가 null 인 표본을 지운 뒤에만 not null 로 되돌린다.
--   commit;

begin;
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 1. ai_auto_replies — 고객 글 하나에 AI 답 한 줄
-- ---------------------------------------------------------------------------
--   status
--     new          찾음(아직 답을 만들지 않음)
--     picked       잡아서 만드는 중 — 멈춘 줄은 10분 뒤 다시(3번까지), 그 뒤 gave_up
--     waiting      자동 발송 — send_at 에 다시 확인하고 큐에 넣는다
--     confirm      직원 확인 후 발송 — 직원이 누를 때까지
--     shadow       비교만(화면에 안 보임)
--     handoff_wait 넘김 — send_at 까지 직원 답이 없으면 대기함에 연다
--     handed_off   대기함에 열었다
--     queued       발송 큐에 넣었다(kind 'ai')
--     confirmed    직원이 확인해 보냈다(직원 답장 — 발송 상태는 큐 줄을 본다)
--     sent · uncertain · failed  큐 결과
--     cancelled    직원이 취소
--     skipped      보내지 않음(직원이 먼저 답함 · 새 고객 글 · 멈춤 · 밀림 · 한도 등 — reason_codes)
--     gave_up      만들기 3번 실패
create table if not exists public.ai_auto_replies (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  conversation_id uuid not null,
  guest_message_id uuid not null,
  guest_sent_at timestamptz not null,
  topic_key text,
  building_id uuid,
  channel text,
  mode text,
  status text not null default 'new',
  body text,
  body_lang text,
  send_at timestamptz,
  ai_run_id uuid,
  reason_codes text[] not null default '{}',
  outbox_id uuid references public.guest_message_outbox(id) on delete set null,
  claimed_at timestamptz,
  attempts integer not null default 0,
  evidence_hash text,
  compared_at timestamptz,
  compare_after timestamptz,
  compare_attempts integer not null default 0,
  disclosed_at timestamptz,
  acted_by uuid references public.profiles(id) on delete set null,
  acted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ai_auto_replies_message_key unique (guest_message_id),
  constraint ai_auto_replies_id_org_key unique (id, organization_id),
  constraint ai_auto_replies_conversation_fkey foreign key (conversation_id, organization_id)
    references public.guest_conversations(id, organization_id) on delete cascade,
  constraint ai_auto_replies_message_fkey foreign key (guest_message_id, organization_id)
    references public.guest_messages(id, organization_id) on delete cascade,
  constraint ai_auto_replies_building_fkey foreign key (building_id, organization_id)
    references public.buildings(id, organization_id) on delete set null (building_id),
  constraint ai_auto_replies_run_fkey foreign key (ai_run_id, organization_id)
    references public.ai_runs(id, organization_id) on delete set null (ai_run_id),
  constraint ai_auto_replies_mode_check check (mode is null or mode in ('auto', 'confirm', 'shadow', 'handoff')),
  constraint ai_auto_replies_status_check check (status in (
    'new', 'picked', 'waiting', 'confirm', 'shadow', 'handoff_wait', 'handed_off',
    'queued', 'confirmed', 'sent', 'uncertain', 'failed', 'cancelled', 'skipped', 'gave_up')),
  constraint ai_auto_replies_topic_key_check check (topic_key is null or topic_key ~ '^[a-z0-9_.]{2,64}$'),
  constraint ai_auto_replies_channel_check check (channel is null or channel ~ '^[a-z0-9_]{2,32}$'),
  constraint ai_auto_replies_body_check check (body is null or length(body) <= 8000),
  constraint ai_auto_replies_attempts_check check (attempts >= 0 and compare_attempts >= 0),
  constraint ai_auto_replies_evidence_hash_check check (evidence_hash is null or evidence_hash ~ '^[0-9a-f]{64}$')
);

comment on table public.ai_auto_replies is 'AI auto-reply: one AI answer per guest message (51d section 5). body holds placeholders, never secret values.';

comment on column public.ai_auto_replies.evidence_hash is 'Fingerprint of the evidence used for the answer. Not sent when it differs at send time (no text inside).';
comment on column public.ai_auto_replies.compare_after is 'Do not retry the comparison before this time (grows with each failure).';

create index if not exists ai_auto_replies_org_status_idx on public.ai_auto_replies (organization_id, status, send_at);
create index if not exists ai_auto_replies_conversation_idx on public.ai_auto_replies (conversation_id, guest_sent_at desc);
create index if not exists ai_auto_replies_outbox_idx on public.ai_auto_replies (outbox_id) where outbox_id is not null;
create index if not exists ai_auto_replies_uncompared_idx on public.ai_auto_replies (organization_id, guest_sent_at)
  where compared_at is null and body is not null;
create index if not exists ai_auto_replies_building_idx on public.ai_auto_replies (building_id) where building_id is not null;
create index if not exists ai_auto_replies_run_idx on public.ai_auto_replies (ai_run_id) where ai_run_id is not null;
create index if not exists ai_auto_replies_acted_by_idx on public.ai_auto_replies (acted_by) where acted_by is not null;

drop trigger if exists ai_auto_replies_set_updated_at on public.ai_auto_replies;
create trigger ai_auto_replies_set_updated_at
  before update on public.ai_auto_replies
  for each row execute function public.set_updated_at();

alter table public.ai_auto_replies enable row level security;
revoke all on public.ai_auto_replies from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.ai_auto_replies to service_role;
grant select on public.ai_auto_replies to authenticated;

-- 비교만 한 줄(shadow) · 넘김 줄 · 아직 방식을 정하지 않은 줄은 화면에 필요 없다 — 정책에서 뺀다.
drop policy if exists "ai_auto_replies: viewers can read" on public.ai_auto_replies;
create policy "ai_auto_replies: viewers can read" on public.ai_auto_replies
  for select to authenticated
  using (
    mode in ('auto', 'confirm')
    and public.has_capability(organization_id, (select auth.uid()), 'guest_messages.view')
  );

drop policy if exists "org selected: ai_auto_replies" on public.ai_auto_replies;
create policy "org selected: ai_auto_replies" on public.ai_auto_replies
  as restrictive for all to authenticated
  using (organization_id = any ((select public.selected_organization_ids())::uuid[]));

-- ---------------------------------------------------------------------------
-- 2. 설정 칸 · 표본 verdict
-- ---------------------------------------------------------------------------

alter table public.ai_org_settings add column if not exists auto_quality_checked_at timestamptz;
comment on column public.ai_org_settings.auto_quality_checked_at is 'Auto-reply: last time topic quality was rechecked (daily demotion).';

alter table public.ai_auto_samples alter column verdict drop not null;
comment on column public.ai_auto_samples.verdict is 'same or different. null = sent by AI (no staff reply to compare, only reasked counts).';

-- ---------------------------------------------------------------------------
-- 3. 품질 숫자 — samples = 비교한 줄, answered = 모든 줄(다시 물음의 분모)
-- ---------------------------------------------------------------------------

drop function if exists public.ai_auto_quality(uuid, timestamptz);
create function public.ai_auto_quality(p_organization_id uuid, p_since timestamptz)
returns table (topic_key text, samples bigint, same_count bigint, reask_count bigint, answered bigint)
language sql
stable
set search_path = ''
as $$
  select s.topic_key,
         pg_catalog.count(*) filter (where s.verdict is not null)::bigint,
         pg_catalog.count(*) filter (where s.verdict = 'same')::bigint,
         pg_catalog.count(*) filter (where s.reasked)::bigint,
         pg_catalog.count(*)::bigint
    from public.ai_auto_samples s
   where s.organization_id = p_organization_id
     and s.compared_at >= p_since
   group by s.topic_key;
$$;

revoke all on function public.ai_auto_quality(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.ai_auto_quality(uuid, timestamptz) to service_role;

-- 주제 방식 바꾸기 — 202702080101 과 같은 본문, 자동 발송의 숫자만 위와 같은 계산으로.
--   끈 지 10분 안에 다시 켜는 것(「실행 취소」)은 내릴 때 기준으로만 본다 — 자동 발송 중에는 비교가 줄어 켤 때 기준을 못 넘기 때문.
alter table public.ai_auto_policies add column if not exists auto_off_at timestamptz;
comment on column public.ai_auto_policies.auto_off_at is 'When a person switched this topic off from auto. Undo within 10 minutes uses the demotion rule.';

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
  end if;

  insert into public.ai_auto_policies as p (organization_id, topic_key, building_id, channel, mode, enabled_by, enabled_at)
  values (p_organization_id, p_topic_key, null, null, p_mode, p_actor, p_now)
  on conflict on constraint ai_auto_policies_scope_key do update
    set mode = excluded.mode, enabled_by = excluded.enabled_by, enabled_at = excluded.enabled_at,
        auto_off_at = case when p.mode = 'auto' and excluded.mode <> 'auto' then p_now end;

  return 'ok';
end;
$$;

revoke all on function public.ai_auto_set_topic_mode(uuid, text, text, uuid, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.ai_auto_set_topic_mode(uuid, text, text, uuid, timestamptz, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 4. 새 고객 글 찾기 — 대화마다 마지막 고객 글 하나, 마지막 글에서 p_quiet_seconds 지난 것만
-- ---------------------------------------------------------------------------
--   시작 전 회사는 0. 시작한 시각 뒤에 **온**(sent_at) 그리고 **들어온**(created_at) 글만 — 나중에 가져온 옛 글을 건드리지 않는다.
--   최근 24시간만 본다(오래 꺼 뒀다 켜도 밀린 글이 몰리지 않게). 「모두 멈춤」 중에 온 글은 skipped 로 적어 재개 때 몰리지 않게 한다.
--   같은 대화의 더 옛 줄(new · waiting · confirm · handoff_wait)은 새 글이 왔으니 건너뛴다.
--   마지막 글이 글 없는 사진이어도, 아직 답하지 않은 앞 글이 있으면 찾는다(급한 말 뒤의 사진 때문에 넘김이 사라지지 않게).
create or replace function public.ai_auto_reply_has_text(p_message public.guest_messages, p_since timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.length(pg_catalog.btrim(coalesce(p_message.body, ''))) > 0
    or exists (
      select 1 from public.guest_messages t
       where t.organization_id = p_message.organization_id
         and t.conversation_id = p_message.conversation_id
         and t.direction = 'guest'
         and t.sent_at > p_since
         and t.sent_at <= p_message.sent_at
         and pg_catalog.length(pg_catalog.btrim(coalesce(t.body, ''))) > 0
         and not exists (
           select 1 from public.guest_messages h
            where h.organization_id = t.organization_id
              and h.conversation_id = t.conversation_id
              and h.direction = 'host'
              -- 자동 안내는 질문에 대한 답이 아니다.
              and h.origin is distinct from 'auto_rule'
              and h.sent_at >= t.sent_at
              and h.sent_at <= p_message.sent_at));
$$;

create or replace function public.ai_auto_reply_find_new(
  p_organization_id uuid,
  p_now timestamptz,
  p_quiet_seconds integer default 60,
  p_limit integer default 20
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_started timestamptz;
  v_paused timestamptz;
  v_since timestamptz;
  v_count integer := 0;
begin
  if p_organization_id is null or p_now is null
    or p_quiet_seconds is null or p_quiet_seconds not between 0 and 3600
    or p_limit is null or p_limit not between 1 and 200 then
    raise exception 'invalid' using errcode = '22023';
  end if;

  select s.auto_started_at, s.auto_paused_at into v_started, v_paused
    from public.ai_org_settings s where s.organization_id = p_organization_id;
  if v_started is null then
    return 0;
  end if;
  v_since := greatest(v_started, p_now - interval '24 hours');

  with last_guest as (
    select distinct on (m.conversation_id) m as msg, m.id, m.conversation_id, m.sent_at, m.created_at
      from public.guest_messages m
     where m.organization_id = p_organization_id
       and m.direction = 'guest'
       and m.sent_at > v_since
       and m.sent_at <= p_now
     order by m.conversation_id, m.sent_at desc, m.id desc
  ), picked as (
    select g.id, g.conversation_id, g.sent_at
      from last_guest g
     where g.sent_at <= p_now - pg_catalog.make_interval(secs => p_quiet_seconds)
       and g.created_at > v_started
       and public.ai_auto_reply_has_text(g.msg, v_since)
       and not exists (select 1 from public.ai_auto_replies r where r.guest_message_id = g.id)
     order by g.sent_at
     limit p_limit
  ), inserted as (
    insert into public.ai_auto_replies (organization_id, conversation_id, guest_message_id, guest_sent_at, status, reason_codes)
    select p_organization_id, p.conversation_id, p.id, p.sent_at,
           case when v_paused is null then 'new' else 'skipped' end,
           case when v_paused is null then '{}'::text[] else array['auto_paused'] end
      from picked p
    on conflict (guest_message_id) do nothing
    returning 1
  )
  select pg_catalog.count(*)::integer into v_count from inserted;

  update public.ai_auto_replies r
     set status = 'skipped', reason_codes = pg_catalog.array_append(r.reason_codes, 'new_guest_message')
   where r.organization_id = p_organization_id
     and r.status in ('new', 'waiting', 'confirm', 'handoff_wait')
     and exists (
       select 1 from public.ai_auto_replies n
        where n.organization_id = r.organization_id
          and n.conversation_id = r.conversation_id
          and n.guest_sent_at > r.guest_sent_at);

  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. 잡기 — 동시에 두 바퀴가 돌아도 한 줄은 한 쪽만(for update skip locked)
-- ---------------------------------------------------------------------------
--   new 줄, 그리고 잡은 뒤 p_retry_seconds 넘게 멈춘 picked 줄(만들다 실패 · 끊김)을 다시 잡는다. p_max_attempts 번 잡고도
--   끝나지 않은 줄은 gave_up — 고객에게 보내지 않고 대기함에도 넣지 않는다.
create or replace function public.ai_auto_reply_claim(
  p_organization_id uuid,
  p_now timestamptz,
  p_limit integer default 5,
  p_retry_seconds integer default 600,
  p_max_attempts integer default 3
)
returns setof public.ai_auto_replies
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_organization_id is null or p_now is null
    or p_limit is null or p_limit not between 1 and 100
    or p_retry_seconds is null or p_retry_seconds not between 1 and 86400
    or p_max_attempts is null or p_max_attempts not between 1 and 10 then
    raise exception 'invalid' using errcode = '22023';
  end if;

  update public.ai_auto_replies r
     set status = 'gave_up', reason_codes = pg_catalog.array_append(r.reason_codes, 'failed')
   where r.organization_id = p_organization_id
     and r.status = 'picked'
     and r.attempts >= p_max_attempts
     and r.claimed_at < p_now - pg_catalog.make_interval(secs => p_retry_seconds);

  return query
  with due as (
    select r.id
      from public.ai_auto_replies r
     where r.organization_id = p_organization_id
       and (r.status = 'new'
         or (r.status = 'picked' and r.attempts < p_max_attempts
             and r.claimed_at < p_now - pg_catalog.make_interval(secs => p_retry_seconds)))
     order by r.guest_sent_at
     limit p_limit
     for update skip locked
  )
  update public.ai_auto_replies r
     set status = 'picked', claimed_at = p_now, attempts = r.attempts + 1
    from due
   where r.id = due.id
  returning r.*;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. 큐 넣기 — 대화 줄을 잠그고 모든 것을 다시 확인한 뒤 큐 · 메시지 · 상태를 한 번에
-- ---------------------------------------------------------------------------
--   p_path = 'auto'  자동 발송(waiting 줄). 큐 kind 'ai', 메시지 origin 'ai_auto'. p_auto_enabled(플랫폼 스위치 + 회사 발송)가
--                    거짓이면 넣지 않는다. p_actor 가 없으면 send_at 이 지나야 한다(직원의 「지금 보내기」는 p_actor 를 준다).
--                    그 대화의 첫 AI 답이면 p_disclosure 를 앞에 붙이고 시각을 적는다.
--   p_path = 'staff' 직원 확인 후 발송(confirm · waiting 줄, p_actor 필수). 직원 답장과 같다 — 큐 kind 'reply', origin 'ai_draft'.
--   p_body 는 비밀값을 채운 글(큐 · 메시지에만 들어간다. ai_auto_replies.body 는 자리표시 그대로 둔다).
--   돌려주는 result: ok · not_found · already_done · switch_off · not_started · auto_paused · ai_off · conversation_paused ·
--                    not_due · staff_replied · new_guest_message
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

  -- 잠금 순서: 대화 줄 → 답 줄(다른 함수와 같은 순서).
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

-- ---------------------------------------------------------------------------
-- 7. 보내기 직전 재확인 — 발송 작업이 잡은(sending) kind 'ai' 줄 가운데 보내면 안 되는 것을 버린다
-- ---------------------------------------------------------------------------
--   스위치 꺼짐 · 회사 AI 꺼짐 · 모두 멈춤 · 대화 멈춤 · p_max_age_seconds(1시간) 넘게 밀림 · 그사이 직원 답 · 새 고객 글.
--   큐 줄 cancelled(error_code 'ai_<이유>') · 대기 메시지 줄 삭제 · 답 줄 skipped · 붙였던 안내 문구 시각 되돌리기.
--   돌려주는 값 = 버린 큐 줄 id.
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

  select s.* into v_settings from public.ai_org_settings s where s.organization_id = p_organization_id;
  if p_auto_enabled is not true then
    v_org_reason := 'switch_off';
  elsif v_settings.organization_id is null or v_settings.auto_started_at is null
    or v_settings.enabled is not true or v_settings.paused_at is not null then
    v_org_reason := 'ai_off';
  elsif v_settings.auto_paused_at is not null then
    v_org_reason := 'auto_paused';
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

-- ---------------------------------------------------------------------------
-- 8. 비교 결과 · 다시 물음
-- ---------------------------------------------------------------------------
--   표본 한 줄(고객 글당 하나). p_verdict: same · different · null(AI 가 보낸 답). 같은 대화에서 24시간 안에 같은 주제를
--   또 물은 줄이 이미 있으면 reasked 로 적는다(그 사이에 답이 있었을 때만 — 답을 받기 전에 이어 쓴 글은 다시 물음이 아니다). 주제가 없는 줄은 표본을 만들지 않고 닫기만 한다.
create or replace function public.ai_auto_reply_record_sample(
  p_organization_id uuid,
  p_reply_id uuid,
  p_verdict text,
  p_now timestamptz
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
    or (p_verdict is not null and p_verdict not in ('same', 'different')) then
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
      (organization_id, conversation_id, guest_message_id, topic_key, building_id, channel, verdict, reasked, compared_at)
    values
      (p_organization_id, v_row.conversation_id, v_row.guest_message_id, v_row.topic_key, v_row.building_id, v_row.channel,
       p_verdict,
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

-- 비교할 때가 됐나 — 잡기(ai_auto_reply_compare_claim)와 cron 「할 일」이 같은 기준을 쓴다.
create or replace function public.ai_auto_reply_compare_due(p_row public.ai_auto_replies, p_now timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_row.compared_at is null
    and p_row.body is not null
    and p_row.status in ('shadow', 'confirm', 'confirmed', 'skipped', 'cancelled', 'failed', 'handoff_wait', 'handed_off')
    and (p_row.compare_after is null or p_row.compare_after <= p_now)
    and (
      p_row.guest_sent_at < p_now - interval '24 hours'
      or exists (
        select 1 from public.guest_messages m
         where m.organization_id = p_row.organization_id
           and m.conversation_id = p_row.conversation_id
           and m.direction = 'host'
           and (m.origin is null or m.origin in ('staff', 'ai_draft'))
           and m.sent_at > p_row.guest_sent_at));
$$;

-- 비교할 줄 — 직원이 24시간 안에 답했거나 24시간이 지난 줄만(답이 아직 없는 줄이 앞을 막지 않게). 준 줄은 compare_after 로
-- 미룬다: 10분 · 20분 · 40분 … 최대 약 10시간. 비교가 끝나면 compared_at 이 적혀 다시 나오지 않는다.
create or replace function public.ai_auto_reply_compare_claim(
  p_organization_id uuid,
  p_now timestamptz,
  p_limit integer default 10
)
returns setof public.ai_auto_replies
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_organization_id is null or p_now is null or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'invalid' using errcode = '22023';
  end if;
  return query
  with due as (
    select r.id
      from public.ai_auto_replies r
     where r.organization_id = p_organization_id
       and public.ai_auto_reply_compare_due(r, p_now)
     order by r.guest_sent_at
     limit p_limit
       for update skip locked
  )
  update public.ai_auto_replies r
     set compare_attempts = r.compare_attempts + 1,
         compare_after = p_now + interval '10 minutes' * pg_catalog.power(2, least(r.compare_attempts, 6))
    from due
   where r.id = due.id
  returning r.*;
end;
$$;

-- 새 줄의 주제가 정해졌을 때 — 같은 대화에서 24시간 안에 같은 주제로 답을 받은 표본을 reasked 로.
create or replace function public.ai_auto_reply_mark_reask(p_organization_id uuid, p_reply_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer := 0;
begin
  if p_organization_id is null or p_reply_id is null then
    raise exception 'invalid' using errcode = '22023';
  end if;
  update public.ai_auto_samples s
     set reasked = true
    from public.ai_auto_replies cur
    join public.ai_auto_replies prev
      on prev.organization_id = cur.organization_id
     and prev.conversation_id = cur.conversation_id
     and prev.topic_key = cur.topic_key
     and prev.guest_sent_at < cur.guest_sent_at
     and prev.guest_sent_at >= cur.guest_sent_at - interval '24 hours'
   where cur.id = p_reply_id
     and cur.organization_id = p_organization_id
     and s.organization_id = p_organization_id
     and s.guest_message_id = prev.guest_message_id
     and s.reasked is not true
     and exists (
       select 1 from public.guest_messages h
        where h.organization_id = cur.organization_id
          and h.conversation_id = cur.conversation_id
          and h.direction = 'host'
          and h.origin is distinct from 'auto_rule'
          and h.sent_at > prev.guest_sent_at
          and h.sent_at < cur.guest_sent_at);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.ai_auto_reply_has_text(public.guest_messages, timestamptz) from public, anon, authenticated;
grant execute on function public.ai_auto_reply_has_text(public.guest_messages, timestamptz) to service_role;
revoke all on function public.ai_auto_reply_find_new(uuid, timestamptz, integer, integer) from public, anon, authenticated;
revoke all on function public.ai_auto_reply_claim(uuid, timestamptz, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.ai_auto_reply_enqueue(uuid, uuid, text, text, timestamptz, text, uuid, boolean) from public, anon, authenticated;
revoke all on function public.ai_auto_reply_drop_stale(uuid, uuid[], timestamptz, boolean, integer) from public, anon, authenticated;
revoke all on function public.ai_auto_reply_record_sample(uuid, uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.ai_auto_reply_mark_reask(uuid, uuid) from public, anon, authenticated;
revoke all on function public.ai_auto_reply_compare_due(public.ai_auto_replies, timestamptz) from public, anon, authenticated;
revoke all on function public.ai_auto_reply_compare_claim(uuid, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.ai_auto_reply_find_new(uuid, timestamptz, integer, integer) to service_role;
grant execute on function public.ai_auto_reply_claim(uuid, timestamptz, integer, integer, integer) to service_role;
grant execute on function public.ai_auto_reply_enqueue(uuid, uuid, text, text, timestamptz, text, uuid, boolean) to service_role;
grant execute on function public.ai_auto_reply_drop_stale(uuid, uuid[], timestamptz, boolean, integer) to service_role;
grant execute on function public.ai_auto_reply_record_sample(uuid, uuid, text, timestamptz) to service_role;
grant execute on function public.ai_auto_reply_mark_reask(uuid, uuid) to service_role;
grant execute on function public.ai_auto_reply_compare_due(public.ai_auto_replies, timestamptz) to service_role;
grant execute on function public.ai_auto_reply_compare_claim(uuid, timestamptz, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 9. AI 비용 — 자동 응답(kind 'auto_send')도 회사 · 전체 월 한도 안에서
-- ---------------------------------------------------------------------------
--   202701250101 · 202701250201 의 정의에 'auto_send' 만 더한다(나머지 글자는 같다).

create index if not exists ai_runs_capped_cost_v2_idx on public.ai_runs (created_at)
  where kind in ('kb_extract', 'test_chat', 'yura_chat', 'yura_memory', 'auto_send') and eval_set_id is null and cost_micro_usd > 0;
drop index if exists public.ai_runs_capped_cost_idx;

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
      where a.kind in ('kb_extract', 'test_chat', 'yura_chat', 'yura_memory', 'auto_send') and a.eval_set_id is null
        and a.created_at >= p_since and a.cost_micro_usd > 0), 0)
  )::bigint
$$;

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
      where a.organization_id = p_organization_id
        and a.kind in ('kb_extract', 'test_chat', 'yura_chat', 'yura_memory', 'auto_send')
        and a.eval_set_id is null and a.created_at >= p_since and a.cost_micro_usd > 0), 0)
  )::bigint
$$;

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
set search_path = ''
as $$
declare
  v_reserve bigint := greatest(coalesce(p_reserve_micro_usd, 0), 0);
  v_id uuid;
begin
  if p_kind is null or p_kind not in ('kb_extract', 'test_chat', 'auto_send') then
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
  values (p_organization_id, 'guest_message', p_kind, v_reserve)
  returning id into v_id;
  return v_id;
end
$$;

-- 자동 응답을 시작한, 쓰는 중인 회사 — cron 입구(`/api/guest-messages/ai`)가 돌 회사 목록. 회사 전부를 보는 플랫폼 읽기라
-- 함수 하나로 둔다(service_role 만). 배열로 돌려준다 — 줄 수 상한(1000)에 잘리지 않게.
create or replace function public.ai_auto_reply_started_orgs()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(pg_catalog.array_agg(o.id order by o.id), '{}'::uuid[])
    from public.organizations o
    join public.ai_org_settings s on s.organization_id = o.id
   where o.status = 'active'
     and s.auto_started_at is not null;
$$;

revoke all on function public.ai_auto_reply_started_orgs() from public, anon, authenticated;
grant execute on function public.ai_auto_reply_started_orgs() to service_role;

-- ---------------------------------------------------------------------------
-- 10. cron — 'ai' 종류(1분). 자동 응답을 시작한 회사가 있고 할 일이 있을 때만 부른다. 다른 종류는 202611130006 그대로.
-- ---------------------------------------------------------------------------
--   할 일: 진행 중인 줄 · 아직 비교하지 않은 최근 줄 · 줄이 없는 새 고객 글 · 하루 한 번 품질 다시 보기.
create or replace function public.guest_messages_cron_fire(p_kind text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_path text;
  v_base text;
  v_token text;
begin
  if p_kind = 'reconcile' then
    v_path := '/api/beds24/messages-reconcile';
  elsif p_kind = 'outbox' then
    -- 앱 발송 작업과 같은 기준: 보낼 시각이 된 queued 줄, 10분 넘게 멈춘 sending 줄(→ uncertain 으로 푼다).
    if not exists (
      select 1 from public.guest_message_outbox
       where (status = 'queued' and next_try_at <= now())
          or (status = 'sending' and claimed_at < now() - interval '10 minutes')
    ) then
      return 'idle';
    end if;
    v_path := '/api/guest-messages/outbox';
  elsif p_kind = 'auto' then
    if not exists (select 1 from public.auto_message_rules where enabled) then
      return 'idle';
    end if;
    v_path := '/api/guest-messages/auto';
  elsif p_kind = 'ai' then
    if not exists (
      select 1 from public.ai_org_settings s
        -- 쓰는 중인 회사만 — 실행 목록(ai_auto_reply_started_orgs)과 같게.
        join public.organizations org on org.id = s.organization_id and org.status = 'active'
       where s.auto_started_at is not null and s.enabled and s.paused_at is null
         -- 해외 처리 동의를 거둔 회사는 할 일이 없다(실행 쪽도 멈춘다).
         and exists (
           select 1 from public.ai_consents c
            where c.organization_id = s.organization_id and c.kind = 'overseas_processing' and c.revoked_at is null)
         and (
           s.auto_quality_checked_at is null
           or s.auto_quality_checked_at < now() - interval '24 hours'
           or exists (
             select 1 from public.ai_auto_replies r
              where r.organization_id = s.organization_id
                and (r.status = 'new'
                  -- 다시 잡을 수 있을 때만(ai_auto_reply_claim 의 10분), 발송 결과가 나왔을 때만 — 매분 헛돌지 않게.
                  or (r.status = 'picked' and r.claimed_at < now() - interval '10 minutes')
                  or (r.status = 'queued' and not exists (
                    select 1 from public.guest_message_outbox o where o.id = r.outbox_id and o.status in ('queued', 'sending')))
                  or (r.status in ('waiting', 'handoff_wait') and r.send_at <= now())
                  or (r.compared_at is null and r.body is not null and public.ai_auto_reply_compare_due(r, now()))))
           -- 찾기(ai_auto_reply_find_new)와 같은 기준 — 대화의 마지막 고객 글, 빈 글 아님, 1분 지남.
           or exists (
             select 1 from public.guest_messages m
              where m.organization_id = s.organization_id
                and m.direction = 'guest'
                and m.sent_at > greatest(s.auto_started_at, now() - interval '24 hours')
                and m.sent_at <= now() - interval '1 minute'
                and m.created_at > s.auto_started_at
                and public.ai_auto_reply_has_text(m, greatest(s.auto_started_at, now() - interval '24 hours'))
                and not exists (select 1 from public.ai_auto_replies r where r.guest_message_id = m.id)
                and not exists (
                  select 1 from public.guest_messages n
                   where n.organization_id = m.organization_id and n.conversation_id = m.conversation_id
                     and n.direction = 'guest' and n.sent_at <= now()
                     and (n.sent_at, n.id) > (m.sent_at, m.id)))
         )
    ) then
      return 'idle';
    end if;
    v_path := '/api/guest-messages/ai';
  else
    return 'invalid_kind';
  end if;

  select decrypted_secret into v_base
    from vault.decrypted_secrets where name = 'guest_messages_cron_base_url' limit 1;
  select decrypted_secret into v_token
    from vault.decrypted_secrets where name = 'guest_messages_cron_token' limit 1;
  if v_base is null or v_token is null then
    return 'not_configured';
  end if;

  -- 라우트가 최대 60초 돈다. 응답(JSON 요약)은 `net._http_response` 에 몇 시간 남는다.
  perform net.http_post(
    url := rtrim(v_base, '/') || v_path,
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_token
    ),
    timeout_milliseconds := 60000
  );
  return 'fired';
end;
$$;

revoke all on function public.guest_messages_cron_fire(text) from public, anon, authenticated;
grant execute on function public.guest_messages_cron_fire(text) to service_role;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'guest-messages-ai') then
    perform cron.unschedule('guest-messages-ai');
  end if;
  perform cron.schedule('guest-messages-ai', '* * * * *', $job$select public.guest_messages_cron_fire('ai')$job$);
end;
$$;

commit;
