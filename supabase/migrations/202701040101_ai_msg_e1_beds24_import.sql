-- 묶음 E1 「Beds24 가져오기」(2026-12-15). 근거: docs/product/51a §10 · §10-7(E1 결정) · §10-11(서버 계약).
--
-- 1) knowledge_candidates — source 에 'beds24_import'(숙소 글) 추가. 지난 90일 직원 답장은 기존 'past_conversation'.
--    새 칸: differs_from_item_id(「자료와 다름」 — 비교한 승인 자료) · content_hash(가린 글의 sha256) · import_job_id(만든 실행).
-- 2) ai_import_jobs — kind 'beds24_import'(숙소 글 + 지난 답장을 한 실행 줄로). 새 칸: trigger(daily | manual) · run_date(회사 시간대
--    날짜) · attempt(매일 실행의 그날 시도 번호 1~3) · started_at · skipped_count · failed_count · deferred_count.
--    겹침 막기: 회사마다 queued/running 인 beds24_import 는 하나(고유 부분 인덱스). 매일 실행은 회사 · 날짜 · 시도 번호마다 하나
--    + attempt 1~3 check — 하루 매일 실행(= Beds24 읽기)은 DB 로도 최대 3번.
-- 3) ai_import_job_items — 실행 안의 항목 결과(가져옴 · 자료와 같음 · 전에 버림 · 건너뜀 · 못 가져옴 · 미룸) + 이유 키 · 다른 방법 키.
--    건물에 안 이어진 숙소는 실행당 요약 한 줄(skipped · property_not_mapped).
--    「바뀐 것 없음」(해시 같음)은 줄을 남기지 않고 작업의 skipped_count 로만 센다.
-- 4) ai_import_text_hashes — 항목 키(숙소 · 칸 · 언어)마다 지난번 가린 글의 해시. 같으면 후보를 만들지 않는다. service_role 전용.
-- 5) knowledge_source_dismissals — 「자료가 틀림」(가져온 글이 맞고 자료가 틀렸다는 게 아니라, 가져온 차이를 버림) 기록.
--    같은 자료 · 같은 내용 해시면 다시 묻지 않는다.
-- 6) ai_org_settings — import_max_candidates_per_run(기본 30) · import_max_pending(기본 100). 설정 줄이 없으면 코드 기본값(같은 값).
-- 7) ai_kb_import_due_organizations(p_limit) — AI 손님 메시지가 켜진(ai_org_settings.enabled) · Beds24 숙소가 있는 회사 중 회사 시간대
--    06:00 이 지났고 · 오늘 「지금 가져오기」가 끝까지 성공(done · 오류 없음)하지 않았고 · 오늘 매일 실행이 없거나 마지막 시도가
--    일시 실패(beds24_unavailable · mask_unavailable · stale · start_failed)로 끝난 지 30분이 지났고 시도가 3번 미만인 회사.
-- 8) beds24_tick_if_needed() — 위 회사가 있으면 기존 1분 틱 라우트를 부른다(새 cron 없음). 나머지 판정은 202612030402 그대로.
--
-- 권한: 새 표 쓰기는 service_role(서버 액션 · 틱)만. 읽기 = 멤버 + guest_messages.view + 지원 보기(운영자, 읽기만) + 고른 조직(제한).
--       ai_import_text_hashes 는 사람이 읽지 않는다(service_role 만). ai_import_jobs 에도 지원 보기 갈래를 더한다.
-- 되돌리기: 새 표 3개 drop · 새 칸 drop · check 를 원래 목록으로 · 새 함수 drop · beds24_tick_if_needed 를 202612030402 본문으로.

begin;

-- ── 1) 후보 ───────────────────────────────────────────────────────────────────
alter table public.knowledge_candidates drop constraint if exists knowledge_candidates_source_check;
alter table public.knowledge_candidates
  add constraint knowledge_candidates_source_check
  check (source in ('edited_reply', 'handoff', 'gap', 'manual_import', 'past_conversation', 'beds24_import'));

alter table public.knowledge_candidates
  add column if not exists differs_from_item_id uuid,
  add column if not exists content_hash text,
  add column if not exists import_job_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'knowledge_candidates_content_hash_check') then
    alter table public.knowledge_candidates
      add constraint knowledge_candidates_content_hash_check check (content_hash is null or content_hash ~ '^[0-9a-f]{64}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'knowledge_candidates_differs_fkey') then
    alter table public.knowledge_candidates
      add constraint knowledge_candidates_differs_fkey foreign key (differs_from_item_id, organization_id)
      references public.knowledge_items (id, organization_id) on delete set null (differs_from_item_id);
  end if;
end
$$;

-- ── 2) 실행 ───────────────────────────────────────────────────────────────────
alter table public.ai_import_jobs drop constraint if exists ai_import_jobs_kind_check;
alter table public.ai_import_jobs
  add constraint ai_import_jobs_kind_check
  check (kind in ('questionnaire', 'beds24_property', 'past_conversations', 'beds24_import'));

alter table public.ai_import_jobs
  add column if not exists trigger text,
  add column if not exists run_date date,
  add column if not exists attempt integer not null default 1,
  add column if not exists started_at timestamptz,
  add column if not exists skipped_count integer not null default 0,
  add column if not exists failed_count integer not null default 0,
  add column if not exists deferred_count integer not null default 0;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ai_import_jobs_trigger_check') then
    alter table public.ai_import_jobs
      add constraint ai_import_jobs_trigger_check check (trigger is null or trigger in ('daily', 'manual'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'ai_import_jobs_e1_counts_check') then
    alter table public.ai_import_jobs
      add constraint ai_import_jobs_e1_counts_check check (skipped_count >= 0 and failed_count >= 0 and deferred_count >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'ai_import_jobs_attempt_check') then
    alter table public.ai_import_jobs
      add constraint ai_import_jobs_attempt_check check (attempt between 1 and 3);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'ai_import_jobs_beds24_import_check') then
    alter table public.ai_import_jobs
      add constraint ai_import_jobs_beds24_import_check check (kind <> 'beds24_import' or (trigger is not null and run_date is not null));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'knowledge_candidates_import_job_fkey') then
    alter table public.knowledge_candidates
      add constraint knowledge_candidates_import_job_fkey foreign key (import_job_id, organization_id)
      references public.ai_import_jobs (id, organization_id) on delete set null (import_job_id);
  end if;
end
$$;

create unique index if not exists ai_import_jobs_beds24_active_key
  on public.ai_import_jobs (organization_id)
  where kind = 'beds24_import' and status in ('queued', 'running');
drop index if exists public.ai_import_jobs_beds24_daily_key;
create unique index ai_import_jobs_beds24_daily_key
  on public.ai_import_jobs (organization_id, run_date, attempt)
  where kind = 'beds24_import' and trigger = 'daily';
create index if not exists knowledge_candidates_import_job_idx
  on public.knowledge_candidates (import_job_id) where import_job_id is not null;
create index if not exists knowledge_candidates_differs_idx
  on public.knowledge_candidates (differs_from_item_id) where differs_from_item_id is not null;

-- ── 3) 실행 항목 ──────────────────────────────────────────────────────────────
create table if not exists public.ai_import_job_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  job_id uuid not null,
  source_kind text not null check (source_kind in ('beds24_property_texts', 'beds24_airbnb_listing', 'past_conversations')),
  item_key text not null check (length(item_key) between 1 and 300),
  building_id uuid,
  field text check (field is null or field ~ '^[a-z0-9_]{1,40}$'),
  lang text check (lang is null or lang ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$'),
  outcome text not null,
  reason_key text check (reason_key is null or reason_key ~ '^[a-z0-9_]{1,64}$'),
  alt_key text check (alt_key is null or alt_key ~ '^[a-z0-9_]{1,64}$'),
  candidate_id uuid,
  content_hash text check (content_hash is null or content_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  constraint ai_import_job_items_job_fkey foreign key (job_id, organization_id)
    references public.ai_import_jobs (id, organization_id) on delete cascade,
  constraint ai_import_job_items_building_fkey foreign key (building_id, organization_id)
    references public.buildings (id, organization_id) on delete set null (building_id),
  constraint ai_import_job_items_candidate_fkey foreign key (candidate_id, organization_id)
    references public.knowledge_candidates (id, organization_id) on delete set null (candidate_id),
  constraint ai_import_job_items_reason_check check (outcome in ('imported', 'matches_kb') or reason_key is not null)
);
alter table public.ai_import_job_items drop constraint if exists ai_import_job_items_outcome_check;
alter table public.ai_import_job_items
  add constraint ai_import_job_items_outcome_check
  check (outcome in ('imported', 'matches_kb', 'dismissed_before', 'skipped', 'failed', 'deferred'));
create index if not exists ai_import_job_items_job_idx on public.ai_import_job_items (job_id, created_at);
create index if not exists ai_import_job_items_org_idx on public.ai_import_job_items (organization_id, created_at desc);
create index if not exists ai_import_job_items_candidate_idx on public.ai_import_job_items (candidate_id) where candidate_id is not null;
create index if not exists ai_import_job_items_building_idx on public.ai_import_job_items (building_id) where building_id is not null;

-- ── 4) 지난번 해시 ─────────────────────────────────────────────────────────────
create table if not exists public.ai_import_text_hashes (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  item_key text not null check (length(item_key) between 1 and 300),
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  seen_at timestamptz not null default now(),
  primary key (organization_id, item_key)
);

-- ── 5) 「자료가 틀림」 뒤 다시 묻지 않기 ──────────────────────────────────────────
create table if not exists public.knowledge_source_dismissals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  item_id uuid not null,
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  dismissed_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint knowledge_source_dismissals_key unique (organization_id, item_id, content_hash),
  constraint knowledge_source_dismissals_item_fkey foreign key (item_id, organization_id)
    references public.knowledge_items (id, organization_id) on delete cascade
);
create index if not exists knowledge_source_dismissals_item_idx on public.knowledge_source_dismissals (item_id);
create index if not exists knowledge_source_dismissals_by_idx on public.knowledge_source_dismissals (dismissed_by) where dismissed_by is not null;

-- ── 6) 상한 ───────────────────────────────────────────────────────────────────
alter table public.ai_org_settings
  add column if not exists import_max_candidates_per_run integer not null default 30,
  add column if not exists import_max_pending integer not null default 100;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ai_org_settings_import_caps_check') then
    alter table public.ai_org_settings
      add constraint ai_org_settings_import_caps_check
      check (import_max_candidates_per_run between 0 and 200 and import_max_pending between 0 and 1000);
  end if;
end
$$;

-- ── RLS · 권한 ───────────────────────────────────────────────────────────────
do $$
declare
  t text;
begin
  foreach t in array array['ai_import_job_items', 'ai_import_text_hashes', 'knowledge_source_dismissals'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;

  -- 사람이 읽는 표: view 키 또는 지원 보기(운영자) + 고른 조직(제한). 해시 표는 사람이 읽지 않는다.
  foreach t in array array['ai_import_jobs', 'ai_import_job_items', 'knowledge_source_dismissals'] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || ': viewers can read', t);
    execute format(
      'create policy %I on public.%I as permissive for select to authenticated using ('
      || '(public.has_capability(organization_id, (select auth.uid()), %L))'
      || ' or organization_id = any ((select public.platform_access_organization_ids())::uuid[]))',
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

-- ── 7) 오늘 매일 가져오기를 돌 회사 ───────────────────────────────────────────────
-- 앱(kb-import-model `planDailyAttempt`)과 같은 판정. 「일시 실패」 시각은 coalesce(finished_at, updated_at) — 하트비트가 멈춘 줄은 앱이
-- stale 로 닫을 때 finished_at 을 마지막 하트비트(updated_at)로 둔다.
-- 자격(연결 · 기본 회사 env)은 앱이 고른다 — 없으면 앱이 실행 줄을 cancelled(no_connection)로 남겨 오늘 다시 부르지 않는다.
drop function if exists public.ai_kb_import_due_organizations(integer);
create function public.ai_kb_import_due_organizations(p_limit integer default 5)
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
          where s.organization_id = o.id and s.enabled
       )
       and exists (
         select 1 from public.properties p
          where p.organization_id = o.id
            and p.external_provider = 'beds24'
            and p.external_property_id is not null
       )
  )
  select c.id, c.today, c.timezone
    from candidates c
   where not exists (
           select 1 from public.ai_import_jobs j
            where j.organization_id = c.id and j.kind = 'beds24_import'
              and j.status in ('queued', 'running') and j.updated_at > now() - interval '15 minutes'
         )
     and not exists (
           select 1 from public.ai_import_jobs j
            where j.organization_id = c.id and j.kind = 'beds24_import'
              and j.trigger = 'manual' and j.run_date = c.today and j.status = 'done' and j.error_code is null
         )
     and not exists (
           select 1 from public.ai_import_jobs j
            where j.organization_id = c.id and j.kind = 'beds24_import'
              and j.trigger = 'daily' and j.run_date = c.today
              and (
                j.attempt >= 3
                or coalesce(j.finished_at, j.updated_at) > now() - interval '30 minutes'
                or not (
                  coalesce(j.error_code, '') in ('beds24_unavailable', 'mask_unavailable', 'stale', 'start_failed')
                  or j.status in ('queued', 'running')
                )
              )
         )
   order by c.id
   limit greatest(1, least(coalesce(p_limit, 5), 50));
$$;

revoke all on function public.ai_kb_import_due_organizations(integer) from public, anon, authenticated;
grant execute on function public.ai_kb_import_due_organizations(integer) to service_role;

-- ── 8) 1분 틱 판정에 「매일 가져오기 할 회사」 더하기 ──────────────────────────────
create or replace function public.beds24_tick_if_needed()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base text;
  v_url text;
  v_token text;
  v_has_jobs boolean;
  v_has_deferred boolean;
  v_can_run boolean;
  v_has_kb_import boolean;
begin
  if exists (
    select 1 from public.beds24_sync_locks
     where name = 'beds24_tick' and expires_at > now()
  ) then
    return 'busy';
  end if;

  with pending as (
    select distinct j.organization_id
      from public.beds24_price_jobs j
     where j.status = 'queued'
        or (j.status = 'processing' and j.started_at < now() - interval '15 minutes')
  ),
  countable as (
    select p.organization_id,
           case when i.id is null then 'api_cooldown' else 'api_cooldown:' || i.id::text end as cooldown_name
      from pending p
      left join public.organization_integrations i
        on i.organization_id = p.organization_id
       and i.provider = 'beds24'
       and i.purpose = 'reservations'
       and i.status <> 'disconnected'
     where i.id is null or i.status in ('connected', 'error')
  )
  select exists (select 1 from countable),
         exists (
           select 1 from countable c
            where not exists (
              select 1 from public.beds24_sync_locks l
               where l.name = c.cooldown_name and l.expires_at > now()
            )
         )
    into v_has_jobs, v_can_run;

  v_has_deferred := exists (select 1 from public.beds24_deferred_refreshes where attempts < 5);
  v_has_kb_import := exists (select 1 from public.ai_kb_import_due_organizations(1));

  if not v_has_jobs and not v_has_deferred and not v_has_kb_import then
    return 'idle';
  end if;

  if not v_has_deferred and not v_has_kb_import and not v_can_run then
    return 'cooldown';
  end if;

  v_base := public.app_cron_base_url();
  if v_base is not null then
    v_url := v_base || '/api/beds24/tick';
  else
    select decrypted_secret into v_url
      from vault.decrypted_secrets where name = 'beds24_tick_url' limit 1;
  end if;
  select decrypted_secret into v_token
    from vault.decrypted_secrets where name = 'beds24_tick_token' limit 1;
  if v_url is null or v_token is null then
    return 'not_configured';
  end if;

  perform net.http_post(
    url := v_url,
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

revoke all on function public.beds24_tick_if_needed() from public, anon, authenticated;
grant execute on function public.beds24_tick_if_needed() to service_role;

comment on table public.ai_import_job_items is 'Per-item outcome of an AI knowledge import run (51a 10-11). Unchanged items are counted on the job only.';
comment on table public.ai_import_text_hashes is 'Last masked-content hash per import item key; equal hash = no new candidate (51a 10-11). service_role only.';
comment on table public.knowledge_source_dismissals is 'Imported differences a person dismissed; same item + content hash is not asked again (51a 10-11).';

commit;
