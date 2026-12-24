-- AI 자동 응답 묶음 G-1 — 설정 표 · 비교 결과 표 · 켜기 함수 (docs/product/51d-ai-auto-reply.md §3 · §4)
--
-- 왜
--   고객에게 자동으로 답하는 기능(묶음 G)의 설정을 담을 자리를 만든다. G-1 에서는 아무것도 발송하지 않는다 —
--   표 · 설정 읽기/쓰기만 한다. 자동 발송 켜기는 화면이 아니라 DB 함수가 기준(최근 비교 수 · 같음 · 다시 물음 ·
--   승인된 답변 · 자동 금지 주제)을 다시 확인하고, 두 사람이 동시에 눌러도 회사마다 한 줄로 서게 한다.
--
-- 무엇 (모두 추가 · 넓히기 — 기존 줄을 지우지 않는다)
--   1. ai_auto_policies.mode 에 'confirm'(직원 확인 후 발송) 추가.
--   2. ai_org_settings 에 자동 응답 칸 11개 추가. schedule 에 시간표 꼴 검사 추가({} 는 그대로 통과).
--      max_consecutive_auto 기본값 3 → 2, 지금 3 인 줄도 2 로(화면에서 바꾼 적 없는 값).
--   3. 새 표 ai_auto_building_settings(건물별 설정 — 줄이 없으면 꺼짐) · ai_auto_samples(비교 결과, 글 원문 없음).
--   4. 함수: ai_auto_schedule_ok · ai_auto_words_ok(검사용) · ai_auto_quality · ai_auto_topic_answers(읽기) ·
--      ai_auto_start · ai_auto_set_topic_mode · ai_auto_set_staff_only(쓰기). 모두 service_role 만 실행.
--
-- 권한 (51a §3-3)
--   ai_auto_building_settings: 읽기 = guest_messages.view(authenticated) + 고른 회사, 쓰기 = service_role.
--   ai_auto_samples: service_role 만(정책 없음).
--
-- 적용 뒤 확인
--   select pg_get_constraintdef(oid) from pg_constraint where conname = 'ai_auto_policies_mode_check';
--     → 'off','draft','confirm','auto'
--   select count(*) from public.ai_org_settings where max_consecutive_auto = 3;                      → 0
--   select count(*) from public.ai_org_settings where auto_started_at is not null;                   → 0
--   select relname, relrowsecurity from pg_class where relname in ('ai_auto_building_settings','ai_auto_samples');  → 둘 다 t
--   select grantee, string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants
--    where table_schema = 'public' and table_name in ('ai_auto_building_settings','ai_auto_samples')
--      and grantee in ('anon','authenticated','service_role') group by table_name, grantee;
--     → building_settings: authenticated SELECT · service_role DELETE,INSERT,SELECT,UPDATE / samples: service_role 만
--   select proname, proacl from pg_proc where proname like 'ai\_auto\_%';   → anon · authenticated 없음
--
-- 되돌리기 (앱을 먼저 되돌린 뒤)
--   begin;
--   drop function if exists public.ai_auto_set_staff_only(uuid, text, boolean, jsonb, uuid);
--   drop function if exists public.ai_auto_set_topic_mode(uuid, text, text, uuid, timestamptz, integer);
--   drop function if exists public.ai_auto_start(uuid, uuid, jsonb, integer, timestamptz);
--   drop function if exists public.ai_auto_topic_answers(uuid, timestamptz);
--   drop function if exists public.ai_auto_quality(uuid, timestamptz);
--   drop table if exists public.ai_auto_samples;
--   drop table if exists public.ai_auto_building_settings;
--   update public.ai_auto_policies set mode = 'draft' where mode = 'confirm';
--   alter table public.ai_auto_policies drop constraint ai_auto_policies_mode_check,
--     add constraint ai_auto_policies_mode_check check (mode in ('off', 'draft', 'auto'));
--   alter table public.ai_org_settings
--     drop constraint if exists ai_org_settings_schedule_shape_check,
--     drop column if exists auto_started_at, drop column if exists auto_started_by,
--     drop column if exists auto_paused_at, drop column if exists auto_paused_by,
--     drop column if exists auto_wait_minutes, drop column if exists auto_channels, drop column if exists auto_stages,
--     drop column if exists auto_handoff_words, drop column if exists auto_min_samples,
--     drop column if exists auto_min_match_pct, drop column if exists auto_max_reask_pct,
--     alter column max_consecutive_auto set default 3;
--   drop function if exists public.ai_auto_words_ok(text[]);
--   drop function if exists public.ai_auto_schedule_ok(jsonb);
--   commit;
--   (max_consecutive_auto 를 2 로 바꾼 줄은 되돌리지 않는다 — 더 조심스러운 값이라 그대로 둬도 안전하다.)

begin;
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- 1. 검사용 함수 (check 제약에서 쓴다 — 표를 읽지 않는 순수 함수)
-- ---------------------------------------------------------------------------

-- 시간표 꼴: {} · {"mode":"always"} · {"mode":"weekly","days":{mon..sun: {"kind":"all"|"off"} | {"kind":"range","from":"HH:MM","to":"HH:MM"}}}
-- 요일 7개가 모두 있어야 하고, from = to 는 받지 않는다(종일은 all). from > to = 다음 날 그 시각까지.
create or replace function public.ai_auto_schedule_ok(p_schedule jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_days jsonb;
  v_day text;
  v_hours jsonb;
  v_kind text;
begin
  if p_schedule is null or pg_catalog.jsonb_typeof(p_schedule) <> 'object' then
    return false;
  end if;
  if p_schedule = '{}'::jsonb or p_schedule = '{"mode":"always"}'::jsonb then
    return true;
  end if;
  if (p_schedule ->> 'mode') is distinct from 'weekly'
    or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(p_schedule)) <> 2 then
    return false;
  end if;
  v_days := p_schedule -> 'days';
  if v_days is null or pg_catalog.jsonb_typeof(v_days) <> 'object'
    or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(v_days)) <> 7 then
    return false;
  end if;
  foreach v_day in array array['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] loop
    v_hours := v_days -> v_day;
    if v_hours is null or pg_catalog.jsonb_typeof(v_hours) <> 'object' then
      return false;
    end if;
    v_kind := v_hours ->> 'kind';
    if v_kind in ('all', 'off') then
      if (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(v_hours)) <> 1 then
        return false;
      end if;
    elsif v_kind = 'range' then
      if (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(v_hours)) <> 3
        or pg_catalog.jsonb_typeof(v_hours -> 'from') is distinct from 'string'
        or pg_catalog.jsonb_typeof(v_hours -> 'to') is distinct from 'string'
        or (v_hours ->> 'from') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        or (v_hours ->> 'to') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        or (v_hours ->> 'from') = (v_hours ->> 'to') then
        return false;
      end if;
    else
      return false;
    end if;
  end loop;
  return true;
end;
$$;

-- 넘길 단어: 최대 50개, 각 1~40자(앞뒤 공백 없음), null 없음.
create or replace function public.ai_auto_words_ok(p_words text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_words is not null
    and pg_catalog.cardinality(p_words) <= 50
    and not exists (
      select 1 from pg_catalog.unnest(p_words) as w(word)
       where w.word is null
          or pg_catalog.char_length(w.word) not between 1 and 40
          or w.word <> pg_catalog.btrim(w.word)
    );
$$;

revoke all on function public.ai_auto_schedule_ok(jsonb) from public, anon, authenticated;
revoke all on function public.ai_auto_words_ok(text[]) from public, anon, authenticated;
grant execute on function public.ai_auto_schedule_ok(jsonb) to service_role;
grant execute on function public.ai_auto_words_ok(text[]) to service_role;

-- ---------------------------------------------------------------------------
-- 2. ai_auto_policies — 'confirm' 방식
-- ---------------------------------------------------------------------------

alter table public.ai_auto_policies drop constraint if exists ai_auto_policies_mode_check;
alter table public.ai_auto_policies
  add constraint ai_auto_policies_mode_check check (mode in ('off', 'draft', 'confirm', 'auto'));

-- ---------------------------------------------------------------------------
-- 3. ai_org_settings — 자동 응답 칸
-- ---------------------------------------------------------------------------

alter table public.ai_org_settings
  add column if not exists auto_started_at timestamptz,
  add column if not exists auto_started_by uuid references auth.users (id) on delete set null,
  add column if not exists auto_paused_at timestamptz,
  add column if not exists auto_paused_by uuid references auth.users (id) on delete set null,
  add column if not exists auto_wait_minutes integer not null default 15,
  add column if not exists auto_channels text[] not null default array['airbnb', 'booking']::text[],
  add column if not exists auto_stages text[] not null default array['before_checkin', 'staying']::text[],
  add column if not exists auto_handoff_words text[] not null default '{}'::text[],
  add column if not exists auto_min_samples integer not null default 30,
  add column if not exists auto_min_match_pct integer not null default 85,
  add column if not exists auto_max_reask_pct integer not null default 10;

alter table public.ai_org_settings
  drop constraint if exists ai_org_settings_auto_wait_minutes_check,
  drop constraint if exists ai_org_settings_auto_channels_check,
  drop constraint if exists ai_org_settings_auto_stages_check,
  drop constraint if exists ai_org_settings_auto_handoff_words_check,
  drop constraint if exists ai_org_settings_auto_thresholds_check,
  drop constraint if exists ai_org_settings_schedule_shape_check;

alter table public.ai_org_settings
  add constraint ai_org_settings_auto_wait_minutes_check check (auto_wait_minutes between 0 and 240),
  add constraint ai_org_settings_auto_channels_check
    check (auto_channels <@ array['airbnb', 'booking']::text[] and array_position(auto_channels, null) is null),
  add constraint ai_org_settings_auto_stages_check
    check (auto_stages <@ array['inquiry', 'before_checkin', 'staying', 'after_checkout']::text[] and array_position(auto_stages, null) is null),
  add constraint ai_org_settings_auto_handoff_words_check check (public.ai_auto_words_ok(auto_handoff_words)),
  -- 회사는 제품 기준보다 더 엄하게만 정할 수 있다(비교 30번 이상 · 같음 85% 이상 · 다시 물음 10% 이하).
  add constraint ai_org_settings_auto_thresholds_check
    check (auto_min_samples between 30 and 100000 and auto_min_match_pct between 85 and 100 and auto_max_reask_pct between 0 and 10),
  add constraint ai_org_settings_schedule_shape_check check (public.ai_auto_schedule_ok(schedule));

alter table public.ai_org_settings alter column max_consecutive_auto set default 2;
update public.ai_org_settings set max_consecutive_auto = 2 where max_consecutive_auto = 3;

-- ---------------------------------------------------------------------------
-- 4. ai_auto_building_settings — 건물별 설정(줄이 없으면 꺼짐 = 새 건물 규칙)
-- ---------------------------------------------------------------------------

create table if not exists public.ai_auto_building_settings (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  building_id uuid not null,
  enabled boolean not null default false,
  excluded_topics text[] not null default '{}'::text[],
  -- 아래 넷은 null = 회사 기본.
  schedule jsonb,
  channels text[],
  wait_minutes integer,
  stages text[],
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ai_auto_building_settings_pkey primary key (organization_id, building_id),
  constraint ai_auto_building_settings_building_fkey foreign key (building_id, organization_id)
    references public.buildings (id, organization_id) on delete cascade,
  constraint ai_auto_building_settings_excluded_topics_check
    check (cardinality(excluded_topics) <= 200 and array_position(excluded_topics, null) is null),
  constraint ai_auto_building_settings_schedule_check check (schedule is null or public.ai_auto_schedule_ok(schedule)),
  constraint ai_auto_building_settings_channels_check
    check (channels is null or (channels <@ array['airbnb', 'booking']::text[] and array_position(channels, null) is null)),
  constraint ai_auto_building_settings_wait_minutes_check check (wait_minutes is null or wait_minutes between 0 and 240),
  constraint ai_auto_building_settings_stages_check
    check (stages is null or (stages <@ array['inquiry', 'before_checkin', 'staying', 'after_checkout']::text[] and array_position(stages, null) is null))
);

create index if not exists ai_auto_building_settings_building_idx on public.ai_auto_building_settings (building_id);
create index if not exists ai_auto_building_settings_updated_by_idx on public.ai_auto_building_settings (updated_by) where updated_by is not null;

drop trigger if exists ai_auto_building_settings_set_updated_at on public.ai_auto_building_settings;
create trigger ai_auto_building_settings_set_updated_at before update on public.ai_auto_building_settings
  for each row execute function public.set_updated_at();

alter table public.ai_auto_building_settings enable row level security;
revoke all on public.ai_auto_building_settings from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.ai_auto_building_settings to service_role;
grant select on public.ai_auto_building_settings to authenticated;

drop policy if exists "ai_auto_building_settings: viewers can read" on public.ai_auto_building_settings;
create policy "ai_auto_building_settings: viewers can read" on public.ai_auto_building_settings
  for select to authenticated
  using (public.has_capability(organization_id, (select auth.uid()), 'guest_messages.view'));

drop policy if exists "org selected: ai_auto_building_settings" on public.ai_auto_building_settings;
create policy "org selected: ai_auto_building_settings" on public.ai_auto_building_settings
  as restrictive for all to authenticated
  using (organization_id = any ((select public.selected_organization_ids())::uuid[]));

-- ---------------------------------------------------------------------------
-- 5. ai_auto_samples — AI 답과 직원 답 비교 결과(G-2 가 채운다). 글 원문은 담지 않는다. service_role 만.
-- ---------------------------------------------------------------------------

create table if not exists public.ai_auto_samples (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  conversation_id uuid not null,
  guest_message_id uuid not null,
  topic_key text not null,
  building_id uuid,
  channel text,
  verdict text not null,
  reasked boolean not null default false,
  compared_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  -- 고객 메시지 하나에 한 줄.
  constraint ai_auto_samples_message_key unique (guest_message_id),
  constraint ai_auto_samples_conversation_fkey foreign key (conversation_id, organization_id)
    references public.guest_conversations (id, organization_id) on delete cascade,
  constraint ai_auto_samples_message_fkey foreign key (guest_message_id, organization_id)
    references public.guest_messages (id, organization_id) on delete cascade,
  constraint ai_auto_samples_building_fkey foreign key (building_id, organization_id)
    references public.buildings (id, organization_id) on delete set null (building_id),
  constraint ai_auto_samples_topic_key_check check (topic_key ~ '^[a-z0-9_.]{2,64}$'),
  constraint ai_auto_samples_channel_check check (channel is null or channel ~ '^[a-z0-9_]{2,32}$'),
  constraint ai_auto_samples_verdict_check check (verdict in ('same', 'different'))
);

create index if not exists ai_auto_samples_org_topic_time_idx on public.ai_auto_samples (organization_id, topic_key, compared_at);
create index if not exists ai_auto_samples_conversation_idx on public.ai_auto_samples (conversation_id);
create index if not exists ai_auto_samples_building_idx on public.ai_auto_samples (building_id) where building_id is not null;

alter table public.ai_auto_samples enable row level security;
revoke all on public.ai_auto_samples from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.ai_auto_samples to service_role;

-- ---------------------------------------------------------------------------
-- 6. 읽기 함수 — 주제별 숫자를 DB 에서 센다(목록 1000줄 상한에 걸리지 않게). service_role 만.
-- ---------------------------------------------------------------------------

create or replace function public.ai_auto_quality(p_organization_id uuid, p_since timestamptz)
returns table (topic_key text, samples bigint, same_count bigint, reask_count bigint)
language sql
stable
set search_path = ''
as $$
  select s.topic_key,
         pg_catalog.count(*)::bigint,
         pg_catalog.count(*) filter (where s.verdict = 'same')::bigint,
         pg_catalog.count(*) filter (where s.reasked)::bigint
    from public.ai_auto_samples s
   where s.organization_id = p_organization_id
     and s.compared_at >= p_since
   group by s.topic_key;
$$;

-- 주제별 「지금 쓸 수 있는 승인된 답변」 — 회사 공통 답이 있는지 · 건물 답이 있는 건물들. 오늘 = 회사 시간대.
create or replace function public.ai_auto_topic_answers(p_organization_id uuid, p_now timestamptz)
returns table (topic_key text, org_wide boolean, building_ids uuid[])
language sql
stable
set search_path = ''
as $$
  select i.topic_key,
         pg_catalog.bool_or(i.scope = 'org'),
         coalesce(pg_catalog.array_agg(distinct i.building_id) filter (where i.building_id is not null), '{}'::uuid[])
    from public.knowledge_items i
    join public.organizations o on o.id = i.organization_id
   where i.organization_id = p_organization_id
     and i.status = 'approved'
     and i.audience <> 'staff_only'
     and (i.valid_from is null or i.valid_from <= (p_now at time zone o.timezone)::date)
     and (i.valid_until is null or i.valid_until >= (p_now at time zone o.timezone)::date)
   group by i.topic_key;
$$;

revoke all on function public.ai_auto_quality(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.ai_auto_topic_answers(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.ai_auto_quality(uuid, timestamptz) to service_role;
grant execute on function public.ai_auto_topic_answers(uuid, timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- 7. 쓰기 함수 — 회사마다 한 줄로 서서(advisory lock) 다시 확인하고 쓴다. service_role 만.
--    잠금 차례는 언제나 ai_consent(공유) → ai_auto(혼자). 동의 거두기(ai_consent 혼자)와 엇갈리지 않는다.
-- ---------------------------------------------------------------------------

-- 시작하기: 처음 한 번만 시작 값(시간표 · 기다리는 시간)을 적고, 그때 있는 활성 건물을 모두 켠다.
-- 이미 시작한 회사는 아무것도 바꾸지 않는다('already') — 건물 설정을 덮지 않는다.
create or replace function public.ai_auto_start(
  p_organization_id uuid,
  p_actor uuid,
  p_schedule jsonb,
  p_wait_minutes integer,
  p_now timestamptz
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_settings public.ai_org_settings%rowtype;
begin
  if p_organization_id is null or p_now is null or p_wait_minutes is null
    or p_wait_minutes not between 0 and 240 or not public.ai_auto_schedule_ok(p_schedule) then
    raise exception 'invalid' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('ai_consent:' || p_organization_id::text, 0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ai_auto:' || p_organization_id::text, 0));

  select * into v_settings from public.ai_org_settings s where s.organization_id = p_organization_id for update;
  if not found or v_settings.enabled is not true or v_settings.paused_at is not null
    or not exists (
      select 1 from public.ai_consents c
       where c.organization_id = p_organization_id and c.kind = 'overseas_processing' and c.revoked_at is null)
  then
    return 'ai_off';
  end if;
  if v_settings.auto_started_at is not null then
    return 'already';
  end if;

  update public.ai_org_settings s
     set auto_started_at = p_now,
         auto_started_by = p_actor,
         schedule = p_schedule,
         auto_wait_minutes = p_wait_minutes
   where s.organization_id = p_organization_id;

  insert into public.ai_auto_building_settings (organization_id, building_id, enabled, updated_by)
  select b.organization_id, b.id, true, p_actor
    from public.buildings b
   where b.organization_id = p_organization_id and b.status = 'active'
  on conflict (organization_id, building_id) do nothing;

  return 'ok';
end;
$$;

-- 주제 방식 바꾸기(회사 줄 = building_id null · channel null).
--   끄기 · 초안만: 언제나 된다(더 조심스러운 쪽).
--   직원 확인 후 발송 · 자동 발송: 회사 AI 켜짐 + 동의(ai_off) → 시작함(not_started) → 회사가 항상 직원으로 정하지 않음(not_ready).
--   자동 발송: 추가로 승인된 답변 있음 + 최근 p_quality_days 일 비교 수 · 같음 · 다시 물음이 회사 기준을 넘음(아니면 not_ready).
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

    select pg_catalog.count(*),
           pg_catalog.count(*) filter (where s.verdict = 'same'),
           pg_catalog.count(*) filter (where s.reasked)
      into v_samples, v_same, v_reask
      from public.ai_auto_samples s
     where s.organization_id = p_organization_id
       and s.topic_key = p_topic_key
       and s.compared_at >= p_now - pg_catalog.make_interval(days => p_quality_days);

    if v_samples < v_settings.auto_min_samples
      or v_same * 100 < v_settings.auto_min_match_pct::bigint * v_samples
      or v_reask * 100 > v_settings.auto_max_reask_pct::bigint * v_samples
    then
      return 'not_ready';
    end if;
  end if;

  insert into public.ai_auto_policies as p (organization_id, topic_key, building_id, channel, mode, enabled_by, enabled_at)
  values (p_organization_id, p_topic_key, null, null, p_mode, p_actor, p_now)
  on conflict on constraint ai_auto_policies_scope_key do update
    set mode = excluded.mode, enabled_by = excluded.enabled_by, enabled_at = excluded.enabled_at;

  return 'ok';
end;
$$;

-- 회사가 정하는 「항상 직원」 — knowledge_topics_custom.never_auto. 기본 주제는 그 키의 줄을 만들어 표시한다(이름은 p_name).
-- 켜면 그 주제의 직원 확인 후 발송 · 자동 발송 정책(건물 · 채널 줄 포함)을 초안만으로 내린다. 풀 때는 방식을 올리지 않는다.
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
       set mode = 'draft'
     where p.organization_id = p_organization_id and p.topic_key = p_topic_key and p.mode in ('confirm', 'auto');
  else
    update public.knowledge_topics_custom t
       set never_auto = false
     where t.organization_id = p_organization_id and t.key = p_topic_key and t.never_auto;
  end if;

  return 'ok';
end;
$$;

revoke all on function public.ai_auto_start(uuid, uuid, jsonb, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.ai_auto_set_topic_mode(uuid, text, text, uuid, timestamptz, integer) from public, anon, authenticated;
revoke all on function public.ai_auto_set_staff_only(uuid, text, boolean, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.ai_auto_start(uuid, uuid, jsonb, integer, timestamptz) to service_role;
grant execute on function public.ai_auto_set_topic_mode(uuid, text, text, uuid, timestamptz, integer) to service_role;
grant execute on function public.ai_auto_set_staff_only(uuid, text, boolean, jsonb, uuid) to service_role;

commit;
