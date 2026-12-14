-- AI 손님 메시지 1단계 묶음 B-2 (docs/product/51a §3-2 · §3-3) — 새 표 · RLS · 끄기 함수.
--
-- 읽기(authenticated): 멤버 + guest_messages.view(has_capability — 0-J 단계 판정) + 고른 조직(제한 정책).
--   플랫폼 운영자 「지원 접근」 갈래는 넣지 않는다(51a §3-3 — 운영자 · 집주인 · 스태프 단계 0줄).
-- 쓰기: service_role(서버 액션이 권한 키를 확인한 뒤). 예외 하나 — 회사 전체 AI 끄기 · 켜기는
--   ai_org_set_paused(조직, 끔?) : 끄기 = guest_messages.reply, 다시 켜기 = guest_messages.manage(51a §6 시험 6).
-- 기계 표(ai_runs · ai_draft_outcomes · ai_eval_*) · 임베딩 칸: service_role 만.
-- TRUNCATE 등 넓은 권한은 주지 않는다(service_role 도 select · insert · update · delete 만).
--
-- 되돌리기: drop function public.ai_org_set_paused(uuid, boolean);
--   alter table public.guest_messages drop constraint guest_messages_ai_run_fkey;
--   drop function public.ai_check_eval_set_org();
--   drop table public.ai_eval_results, public.ai_eval_sets, public.ai_import_jobs, public.ai_consents, public.ai_handoffs,
--     public.ai_draft_outcomes, public.ai_runs, public.ai_auto_policies, public.knowledge_candidates,
--     public.knowledge_topics_custom, public.knowledge_item_texts, public.knowledge_items, public.ai_org_settings;

set lock_timeout = '5s';

create extension if not exists vector with schema extensions;

-- ── 회사 AI 설정(D3 — 따로 표) ─────────────────────────────────────────────────
create table if not exists public.ai_org_settings (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  enabled boolean not null default false,
  paused_at timestamptz,
  paused_by uuid references auth.users (id) on delete set null,
  guest_display_name text check (guest_display_name is null or length(btrim(guest_display_name)) between 1 and 80),
  signature jsonb not null default '{}'::jsonb check (jsonb_typeof(signature) = 'object'),
  tone text not null default 'polite' check (length(btrim(tone)) between 1 and 32),
  emoji boolean not null default false,
  languages text[] not null default array['ko', 'ja', 'en']::text[] check (cardinality(languages) between 1 and 20),
  -- null = 제품 기본 고지 문구(i18n). 회사가 정하면 언어별 글이 비면 안 된다.
  disclosure_text jsonb check (
    disclosure_text is null
    or (jsonb_typeof(disclosure_text) = 'object'
        and disclosure_text <> '{}'::jsonb
        and not jsonb_path_exists(disclosure_text, '$.* ? (@.type() != "string" || @ like_regex "^\\s*$")'))
  ),
  access_info_days_before integer not null default 1 check (access_info_days_before between 0 and 30),
  human_active_minutes integer not null default 30 check (human_active_minutes between 0 and 1440),
  max_consecutive_auto integer not null default 3 check (max_consecutive_auto between 0 and 50),
  -- null = 요금제 한도(entitlements) · 플랫폼 기본.
  monthly_budget_micro_usd bigint check (monthly_budget_micro_usd is null or monthly_budget_micro_usd >= 0),
  retention_days integer not null default 365 check (retention_days between 30 and 3650),
  schedule jsonb not null default '{}'::jsonb check (jsonb_typeof(schedule) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ── 지식(KB) ──────────────────────────────────────────────────────────────────
create table if not exists public.knowledge_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  scope text not null check (scope in ('org', 'building', 'room')),
  building_id uuid,
  room_id uuid,
  topic_key text not null check (topic_key ~ '^[a-z0-9_.]{2,64}$'),
  status text not null default 'draft' check (status in ('draft', 'approved', 'archived')),
  audience text not null default 'booked' check (audience in ('booked', 'inquiry', 'staff_only')),
  source text not null check (source in ('manual', 'questionnaire', 'beds24_import', 'past_conversation', 'saved_reply', 'staff_edit')),
  source_ref text,
  valid_from date,
  valid_until date,
  approved_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz,
  version integer not null default 1 check (version >= 1),
  use_count integer not null default 0 check (use_count >= 0),
  last_used_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint knowledge_items_id_org_key unique (id, organization_id),
  constraint knowledge_items_scope_shape check (
    (scope = 'org' and building_id is null and room_id is null)
    or (scope = 'building' and building_id is not null and room_id is null)
    or (scope = 'room' and room_id is not null)
  ),
  constraint knowledge_items_valid_check check (valid_until is null or valid_from is null or valid_until >= valid_from),
  constraint knowledge_items_building_fkey foreign key (building_id, organization_id)
    references public.buildings (id, organization_id) on delete cascade,
  constraint knowledge_items_room_fkey foreign key (room_id, organization_id)
    references public.rooms (id, organization_id) on delete cascade
);
create index if not exists knowledge_items_org_topic_idx on public.knowledge_items (organization_id, topic_key, status);
create index if not exists knowledge_items_building_idx on public.knowledge_items (building_id) where building_id is not null;
create index if not exists knowledge_items_room_idx on public.knowledge_items (room_id) where room_id is not null;

create table if not exists public.knowledge_item_texts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  item_id uuid not null,
  lang text not null check (lang ~ '^[a-z]{2}(-[a-z]{2,4})?$'),
  body text not null check (length(btrim(body)) > 0),
  machine_translated boolean not null default false,
  embedding extensions.vector(1024),
  embed_model text,
  content_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint knowledge_item_texts_id_org_key unique (id, organization_id),
  constraint knowledge_item_texts_item_lang_key unique (item_id, lang),
  constraint knowledge_item_texts_item_fkey foreign key (item_id, organization_id)
    references public.knowledge_items (id, organization_id) on delete cascade
);
create index if not exists knowledge_item_texts_org_idx on public.knowledge_item_texts (organization_id);
create index if not exists knowledge_item_texts_embedding_hnsw
  on public.knowledge_item_texts using hnsw (embedding extensions.vector_cosine_ops);

create table if not exists public.knowledge_topics_custom (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  key text not null check (key ~ '^[a-z0-9_.]{2,64}$'),
  name jsonb not null check (jsonb_typeof(name) = 'object' and name <> '{}'::jsonb),
  never_auto boolean not null default false,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint knowledge_topics_custom_id_org_key unique (id, organization_id),
  constraint knowledge_topics_custom_org_key unique (organization_id, key)
);

-- 「승인 대기」 목록 하나(D4). 옛 guest_reply_candidates 는 B-3 에서 복사만 — 옛 표는 지우지 않는다.
create table if not exists public.knowledge_candidates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  source text not null check (source in ('edited_reply', 'handoff', 'gap', 'manual_import', 'past_conversation')),
  source_ref text,
  topic_key text check (topic_key is null or topic_key ~ '^[a-z0-9_.]{2,64}$'),
  building_id uuid,
  draft_body jsonb not null default '{}'::jsonb check (jsonb_typeof(draft_body) = 'object'),
  status text not null default 'pending' check (status in ('pending', 'approved', 'dismissed')),
  item_id uuid,
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint knowledge_candidates_id_org_key unique (id, organization_id),
  constraint knowledge_candidates_source_key unique (organization_id, source, source_ref),
  constraint knowledge_candidates_building_fkey foreign key (building_id, organization_id)
    references public.buildings (id, organization_id) on delete set null (building_id),
  constraint knowledge_candidates_item_fkey foreign key (item_id, organization_id)
    references public.knowledge_items (id, organization_id) on delete set null (item_id)
);
create index if not exists knowledge_candidates_org_status_idx on public.knowledge_candidates (organization_id, status, created_at desc);
create index if not exists knowledge_candidates_building_idx on public.knowledge_candidates (building_id) where building_id is not null;
create index if not exists knowledge_candidates_item_idx on public.knowledge_candidates (item_id) where item_id is not null;

-- ── 자동 정책 ─────────────────────────────────────────────────────────────────
create table if not exists public.ai_auto_policies (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  topic_key text not null check (topic_key ~ '^[a-z0-9_.*]{1,64}$'),
  building_id uuid,
  channel text check (channel is null or channel ~ '^[a-z0-9_]{2,32}$'),
  mode text not null default 'draft' check (mode in ('off', 'draft', 'auto')),
  enabled_by uuid references auth.users (id) on delete set null,
  enabled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ai_auto_policies_id_org_key unique (id, organization_id),
  constraint ai_auto_policies_scope_key unique nulls not distinct (organization_id, topic_key, building_id, channel),
  constraint ai_auto_policies_building_fkey foreign key (building_id, organization_id)
    references public.buildings (id, organization_id) on delete cascade
);
create index if not exists ai_auto_policies_building_idx on public.ai_auto_policies (building_id) where building_id is not null;

-- ── 시험 세트(내보내기 문) ────────────────────────────────────────────────────
create table if not exists public.ai_eval_sets (
  id uuid primary key default gen_random_uuid(),
  -- null = 플랫폼 공용 세트.
  organization_id uuid references public.organizations (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  question_count integer not null default 0 check (question_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ai_eval_sets_org_idx on public.ai_eval_sets (organization_id);

create table if not exists public.ai_eval_results (
  id uuid primary key default gen_random_uuid(),
  eval_set_id uuid not null references public.ai_eval_sets (id) on delete cascade,
  organization_id uuid references public.organizations (id) on delete cascade,
  prompt_version text not null,
  model text not null,
  score numeric check (score is null or (score >= 0 and score <= 1)),
  risky_count integer not null default 0 check (risky_count >= 0),
  question_count integer not null default 0 check (question_count >= 0),
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  ran_at timestamptz not null default now()
);
create index if not exists ai_eval_results_set_idx on public.ai_eval_results (eval_set_id, ran_at desc);
create index if not exists ai_eval_results_org_idx on public.ai_eval_results (organization_id);

-- ── 실행 기록 ─────────────────────────────────────────────────────────────────
create table if not exists public.ai_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  product text not null default 'guest_message' check (product in ('guest_message', 'pricing', 'checkin')),
  kind text not null check (kind in ('draft', 'auto_send', 'classify', 'translate', 'embed', 'kb_extract', 'eval')),
  conversation_id uuid,
  message_id uuid,
  provider text,
  model text,
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  cost_micro_usd bigint not null default 0 check (cost_micro_usd >= 0),
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  kb_item_ids uuid[] not null default '{}'::uuid[],
  confidence numeric check (confidence is null or (confidence >= 0 and confidence <= 1)),
  outcome text check (outcome is null or outcome in ('sent_auto', 'to_review', 'handed_off', 'failed')),
  prompt_version text,
  prompt_hash text,
  eval_set_id uuid references public.ai_eval_sets (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint ai_runs_id_org_key unique (id, organization_id),
  constraint ai_runs_conversation_fkey foreign key (conversation_id, organization_id)
    references public.guest_conversations (id, organization_id) on delete set null (conversation_id),
  constraint ai_runs_message_fkey foreign key (message_id, organization_id)
    references public.guest_messages (id, organization_id) on delete set null (message_id)
);
create index if not exists ai_runs_org_created_idx on public.ai_runs (organization_id, created_at desc);
create index if not exists ai_runs_conversation_idx on public.ai_runs (conversation_id) where conversation_id is not null;
create index if not exists ai_runs_message_idx on public.ai_runs (message_id) where message_id is not null;
create index if not exists ai_runs_eval_set_idx on public.ai_runs (eval_set_id) where eval_set_id is not null;

-- 시험 세트는 공용(organization_id null)이거나 같은 회사 것만 — 결과 · 실행 줄이 남의 회사 세트를 가리키지 않게.
create or replace function public.ai_check_eval_set_org()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_set_org uuid;
begin
  if new.eval_set_id is null then
    return new;
  end if;
  select s.organization_id into v_set_org from public.ai_eval_sets s where s.id = new.eval_set_id;
  if v_set_org is not null and v_set_org is distinct from new.organization_id then
    raise exception 'ai eval set belongs to another organization' using errcode = '23514';
  end if;
  return new;
end
$$;
revoke all on function public.ai_check_eval_set_org() from public, anon, authenticated;
grant execute on function public.ai_check_eval_set_org() to service_role;

drop trigger if exists ai_eval_results_check_set_org on public.ai_eval_results;
create trigger ai_eval_results_check_set_org
  before insert or update of eval_set_id, organization_id on public.ai_eval_results
  for each row execute function public.ai_check_eval_set_org();
drop trigger if exists ai_runs_check_set_org on public.ai_runs;
create trigger ai_runs_check_set_org
  before insert or update of eval_set_id, organization_id on public.ai_runs
  for each row execute function public.ai_check_eval_set_org();

alter table public.guest_messages drop constraint if exists guest_messages_ai_run_fkey;
-- 큰 표(guest_messages) — not valid 로만(옛 줄 훑기 없음 · 짧은 잠금). validate 와 ai_run_id 색인은 거래 밖에서 따로
-- (`scripts/ops/ai-msg-b-after-apply.sql` — 색인은 concurrently, 거래 안에선 못 돈다). 그 전에도 새 줄은 외래 키 검사를 받는다.
alter table public.guest_messages
  add constraint guest_messages_ai_run_fkey foreign key (ai_run_id, organization_id)
  references public.ai_runs (id, organization_id) on delete set null (ai_run_id) not valid;

create table if not exists public.ai_draft_outcomes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  run_id uuid not null,
  outcome text not null check (outcome in ('as_is', 'edited', 'discarded')),
  edit_distance integer check (edit_distance is null or edit_distance >= 0),
  sent_by uuid references auth.users (id) on delete set null,
  elapsed_ms integer check (elapsed_ms is null or elapsed_ms >= 0),
  created_at timestamptz not null default now(),
  constraint ai_draft_outcomes_run_key unique (run_id),
  constraint ai_draft_outcomes_run_fkey foreign key (run_id, organization_id)
    references public.ai_runs (id, organization_id) on delete cascade
);
create index if not exists ai_draft_outcomes_org_idx on public.ai_draft_outcomes (organization_id, created_at desc);

-- ── 넘긴 일 대기함(공용) ──────────────────────────────────────────────────────
create table if not exists public.ai_handoffs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  source_product text not null default 'guest_message' check (source_product in ('guest_message', 'pricing', 'checkin')),
  source_type text not null check (source_type ~ '^[a-z0-9_]{2,48}$'),
  source_id uuid not null,
  reason_code text not null check (reason_code ~ '^[a-z0-9_.]{2,64}$'),
  severity text not null default 'normal' check (severity in ('urgent', 'normal')),
  building_id uuid,
  conversation_id uuid,
  due_at timestamptz,
  count integer not null default 1 check (count >= 1),
  status text not null default 'open' check (status in ('open', 'claimed', 'resolved', 'dismissed')),
  assigned_to uuid references auth.users (id) on delete set null,
  note text,
  linked_task uuid,
  notification_incident_key text,
  resolved_by uuid references auth.users (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ai_handoffs_id_org_key unique (id, organization_id),
  constraint ai_handoffs_building_fkey foreign key (building_id, organization_id)
    references public.buildings (id, organization_id) on delete set null (building_id),
  constraint ai_handoffs_conversation_fkey foreign key (conversation_id, organization_id)
    references public.guest_conversations (id, organization_id) on delete cascade,
  -- tasks 는 지운 표시(deleted_at)라 줄이 남는다 — 하드 삭제 때만 비운다.
  constraint ai_handoffs_linked_task_fkey foreign key (linked_task, organization_id)
    references public.tasks (id, organization_id) on delete set null (linked_task)
);
-- 같은 대상의 열린 일은 한 줄(51 §3-2).
create unique index if not exists ai_handoffs_open_key
  on public.ai_handoffs (organization_id, source_type, source_id) where status in ('open', 'claimed');
create index if not exists ai_handoffs_org_status_idx on public.ai_handoffs (organization_id, status, due_at);
create index if not exists ai_handoffs_building_idx on public.ai_handoffs (building_id) where building_id is not null;
create index if not exists ai_handoffs_conversation_idx on public.ai_handoffs (conversation_id) where conversation_id is not null;
create index if not exists ai_handoffs_linked_task_idx on public.ai_handoffs (linked_task) where linked_task is not null;

-- ── 동의 · 가져오기 ───────────────────────────────────────────────────────────
create table if not exists public.ai_consents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  kind text not null check (kind in ('overseas_processing', 'past_conversation_use', 'auto_send_terms')),
  text_version text not null check (length(btrim(text_version)) between 1 and 40),
  signed_by uuid references auth.users (id) on delete set null,
  signed_at timestamptz not null default now(),
  revoked_at timestamptz,
  constraint ai_consents_id_org_key unique (id, organization_id)
);
create index if not exists ai_consents_org_kind_idx on public.ai_consents (organization_id, kind, signed_at desc);

create table if not exists public.ai_import_jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  kind text not null check (kind in ('questionnaire', 'beds24_property', 'past_conversations')),
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'cancelled')),
  range_from date,
  range_to date,
  building_ids uuid[] not null default '{}'::uuid[],
  consent_id uuid,
  imported_count integer not null default 0 check (imported_count >= 0),
  candidate_count integer not null default 0 check (candidate_count >= 0),
  approved_count integer not null default 0 check (approved_count >= 0),
  error_code text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint ai_import_jobs_id_org_key unique (id, organization_id),
  constraint ai_import_jobs_range_check check (range_to is null or range_from is null or range_to >= range_from),
  constraint ai_import_jobs_consent_fkey foreign key (consent_id, organization_id)
    references public.ai_consents (id, organization_id) on delete restrict
);
create index if not exists ai_import_jobs_org_idx on public.ai_import_jobs (organization_id, created_at desc);
create index if not exists ai_import_jobs_consent_idx on public.ai_import_jobs (consent_id) where consent_id is not null;

-- ── updated_at ───────────────────────────────────────────────────────────────
do $$
declare
  t text;
begin
  foreach t in array array[
    'ai_org_settings', 'knowledge_items', 'knowledge_item_texts', 'knowledge_topics_custom', 'knowledge_candidates',
    'ai_auto_policies', 'ai_eval_sets', 'ai_handoffs', 'ai_import_jobs'
  ] loop
    execute format('drop trigger if exists %I on public.%I', t || '_set_updated_at', t);
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()', t || '_set_updated_at', t);
  end loop;
end
$$;

-- ── RLS · 권한 ───────────────────────────────────────────────────────────────
do $$
declare
  t text;
begin
  foreach t in array array[
    'ai_org_settings', 'knowledge_items', 'knowledge_item_texts', 'knowledge_topics_custom', 'knowledge_candidates',
    'ai_auto_policies', 'ai_runs', 'ai_draft_outcomes', 'ai_handoffs', 'ai_consents', 'ai_import_jobs',
    'ai_eval_sets', 'ai_eval_results'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;

  -- 사람이 읽는 표: view 키 + 고른 조직. 지원 접근(운영자) 갈래 없음.
  foreach t in array array[
    'ai_org_settings', 'knowledge_items', 'knowledge_topics_custom', 'knowledge_candidates',
    'ai_auto_policies', 'ai_handoffs', 'ai_consents', 'ai_import_jobs', 'knowledge_item_texts'
  ] loop
    if t <> 'knowledge_item_texts' then
      execute format('grant select on public.%I to authenticated', t);
    end if;
    execute format('drop policy if exists %I on public.%I', t || ': viewers can read', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (public.has_capability(organization_id, (select auth.uid()), %L))',
      t || ': viewers can read', t, 'guest_messages.view'
    );
    execute format('drop policy if exists %I on public.%I', 'org selected: ' || t, t);
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated using (organization_id = any ((select public.selected_organization_ids())::uuid[]))',
      'org selected: ' || t, t
    );
  end loop;
end
$$;

-- 임베딩 칸은 화면에 주지 않는다(service_role 만).
grant select (id, organization_id, item_id, lang, body, machine_translated, embed_model, content_hash, created_at, updated_at)
  on public.knowledge_item_texts to authenticated;

-- 동의는 지우지 않는다(철회 = revoked_at). 조직을 지울 때만 같이 지워진다.
revoke delete on public.ai_consents from service_role;

-- ── 회사 전체 AI 끄기 · 켜기 ───────────────────────────────────────────────────
-- 끄기 = guest_messages.reply(매니저 이상), 다시 켜기 = guest_messages.manage(어드민). 이미 꺼져 있으면 처음 끈 시각 · 사람을 둔다.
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
    update public.ai_org_settings
    set paused_at = null, paused_by = null
    where organization_id = p_organization_id;
    v_paused_at := null;
  end if;
  return v_paused_at;
end
$$;

revoke all on function public.ai_org_set_paused(uuid, boolean) from public, anon;
grant execute on function public.ai_org_set_paused(uuid, boolean) to authenticated, service_role;

comment on table public.ai_org_settings is 'Per-organization AI guest messaging settings (51a 3-2, D3). No row = defaults (off).';
comment on table public.knowledge_candidates is 'Single pending-approval list (51a D4); succeeds guest_reply_candidates.';
comment on table public.ai_handoffs is 'Shared queue of work AI could not finish (51 3-2); one open row per source.';
comment on table public.ai_runs is 'AI run log (service_role only). Stores prompt version and hash, never the full prompt.';
