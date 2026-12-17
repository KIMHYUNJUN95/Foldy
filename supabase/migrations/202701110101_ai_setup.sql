-- AI 세팅 마법사 · 시험 채팅(묶음 F — docs/product/51a §12-3). 여러 번 돌려도 결과가 같다.
--
-- 1) ai_org_settings — setup_step(0~6) · setup_completed_at · profile_saved_at.
--    profile_saved_at 이 null 이면 회사가 이름 · 말투 · 이모지 · 서명 · 언어를 정한 적이 없는 것 → 초안 지시문에 한 글자도 더하지 않는다.
--    (tone 은 기본값이 'polite' 라 「정하지 않음」과 「정중함을 골랐음」을 tone 만으로는 가를 수 없다.)
-- 2) 이미 손님 AI 모델을 실제로 쓴 회사 → 켜짐 · 세팅 끝. 회사 이름 · id 로 고르지 않고 기록으로만 고른다:
--    돈이나 토큰을 쓴 초안(guest_reply_assist_events) · 후보 추출(guest_reply_candidate_runs) ·
--    손님 메시지 실행(ai_runs — 초안 · 자동 · 분류 · 번역. 평가 · 시험 채팅 · 지식 읽기 · 임베딩은 손님에게 쓴 것이 아니라 제외).
--    세 곳 모두 같은 조건: 시험 모델(fake) 제외 · 비용 또는 토큰 > 0. 버튼만 누른 기록(잘못됨 · 버림 등)은 쓴 것으로 치지 않는다.
--    지식 항목만 있는 회사는 켜지 않는다. 동의 줄은 만들지 않는다: 서명한 사람이 없는 동의가 된다.
-- 3) ai_consents — 같은 회사 · 종류 · 글 판의 유효한 동의는 한 줄.
-- 4) ai_import_jobs — 지난 대화 가져오기(kind past_conversations)의 진행 칸 · 기간 필수. Beds24 가져오기와 합쳐 회사당 하나만 돈다.
-- 5) ai_runs — kind 'test_chat'. 두 비용 합(회사 · 플랫폼)이 이것도 센다.
-- 6) ai_run_reserve() — 모델을 부르기 전 한도 예약(초안 예약과 같은 잠금).
-- 7) ai_kb_import_due_organizations() — 매일 가져오기는 켜짐 · 멈추지 않음 · 동의 둘 다인 회사만. 끊긴 지난 대화 가져오기도 고른다.
-- 7b) ai_reference_refresh_due_organizations() — 매일 참고 자료 다시 읽기도 멈추지 않음 · 해외 처리 동의가 있는 회사만.
-- 8) ai_past_conversation_counts() — 지난 대화 예상(대화 수 · 직원 답장 수). 1년 치 줄을 앱으로 끌어오지 않고 DB 에서 센다.
-- 9) log_platform_access_view — 지원 접근 화면 종류에 'ai'(/admin/ai/…) 추가. 본문은 202701010102 그대로.
--
-- 권한: 새 표 없음. ai_org_settings · ai_consents · ai_import_jobs 쓰기는 그대로 service_role 만, 새 함수도 service_role 만.
--
-- 적용 전에 볼 것 — 켜질 회사(읽기 전용). **결과의 id 와 was_enabled 를 따로 적어 둔다**(되돌릴 때 필요하다. 적용 뒤에는 가를 수 없다):
--   select o.id, o.name, s.enabled as was_enabled, s.paused_at
--     from public.organizations o
--     left join public.ai_org_settings s on s.organization_id = o.id
--    where exists (select 1 from public.guest_reply_assist_events e
--                   where e.organization_id = o.id and e.model is distinct from 'fake'
--                     and (e.cost_micro_usd > 0 or e.input_tokens > 0 or e.output_tokens > 0))
--       or exists (select 1 from public.guest_reply_candidate_runs r
--                   where r.organization_id = o.id and r.model is distinct from 'fake'
--                     and (r.cost_micro_usd > 0 or r.input_tokens > 0 or r.output_tokens > 0))
--       or exists (select 1 from public.ai_runs a
--                   where a.organization_id = o.id and a.product = 'guest_message' and a.eval_set_id is null
--                     and a.kind in ('draft', 'auto_send', 'classify', 'translate') and a.model is distinct from 'fake'
--                     and (a.cost_micro_usd > 0 or a.input_tokens > 0 or a.output_tokens > 0))
--    order by o.id;
--
-- 되돌리기(새 앱을 먼저 내린 뒤, 한 트랜잭션에서 이 순서대로):
--   1. 켠 회사 되돌리기 — 적어 둔 id 만. was_enabled 가 null(줄 없음) · false 였던 회사:
--        update public.ai_org_settings set enabled = false where organization_id in (<적어 둔 id>);
--   2. 시험 채팅 실행 기록 지우기 — 남아 있으면 3 의 check 가 걸리지 않는다(비용 기록도 같이 없어지니 필요하면 먼저 내보낸다):
--        delete from public.ai_runs where kind = 'test_chat';
--   3. alter table public.ai_runs drop constraint ai_runs_kind_check;
--      alter table public.ai_runs add constraint ai_runs_kind_check
--        check (kind in ('draft', 'auto_send', 'classify', 'translate', 'embed', 'kb_extract', 'eval'));
--   4. drop function public.ai_run_reserve(uuid, text, timestamptz, bigint, bigint, bigint);
--      drop function public.ai_past_conversation_counts(uuid, timestamptz, timestamptz);
--   5. 옛 본문으로 create or replace: 두 비용 합(202701050101) · ai_kb_import_due_organizations(202701040101) ·
--      ai_reference_refresh_due_organizations(202701050101) · log_platform_access_view(202701010102).
--   6. drop index public.ai_consents_active_key, public.ai_import_jobs_import_active_key, public.ai_runs_reserved_cost_idx;
--      create index if not exists ai_runs_kb_extract_cost_idx on public.ai_runs (created_at)
--        where kind = 'kb_extract' and eval_set_id is null and cost_micro_usd > 0;
--   7. 안 끝난 지난 대화 가져오기 닫기(옛 앱은 잇지 못한다):
--        update public.ai_import_jobs set status = 'cancelled', error_code = 'stale', finished_at = now()
--         where kind = 'past_conversations' and status in ('queued', 'running');
--   8. alter table public.ai_import_jobs drop constraint ai_import_jobs_progress_check, drop constraint ai_import_jobs_past_range_check,
--        drop column total_count, drop column processed_count, drop column cursor_at;
--      alter table public.ai_org_settings drop constraint ai_org_settings_setup_step_check,
--        drop column setup_step, drop column setup_completed_at, drop column profile_saved_at;

begin;
set local lock_timeout = '5s';

-- ── 1) 회사 설정 ──────────────────────────────────────────────────────────────
alter table public.ai_org_settings
  add column if not exists setup_step smallint not null default 0,
  add column if not exists setup_completed_at timestamptz,
  add column if not exists profile_saved_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ai_org_settings_setup_step_check') then
    alter table public.ai_org_settings
      add constraint ai_org_settings_setup_step_check check (setup_step between 0 and 6);
  end if;
end
$$;

-- ── 2) 이미 쓰던 회사 ────────────────────────────────────────────────────────────
-- 줄이 있던 회사는 세팅을 시작한 적이 없을 때만(step 0) 올린다. 멈춤(paused_at)은 사람이 누른 것이라 건드리지 않는다.
insert into public.ai_org_settings as s (organization_id, enabled, setup_step, setup_completed_at)
select o.id, true, 6, now()
  from public.organizations o
 where exists (select 1 from public.guest_reply_assist_events e
                where e.organization_id = o.id and e.model is distinct from 'fake'
                  and (e.cost_micro_usd > 0 or e.input_tokens > 0 or e.output_tokens > 0))
    or exists (select 1 from public.guest_reply_candidate_runs r
                where r.organization_id = o.id and r.model is distinct from 'fake'
                  and (r.cost_micro_usd > 0 or r.input_tokens > 0 or r.output_tokens > 0))
    or exists (select 1 from public.ai_runs a
                where a.organization_id = o.id and a.product = 'guest_message' and a.eval_set_id is null
                  and a.kind in ('draft', 'auto_send', 'classify', 'translate') and a.model is distinct from 'fake'
                  and (a.cost_micro_usd > 0 or a.input_tokens > 0 or a.output_tokens > 0))
on conflict (organization_id) do update
  set enabled = true, setup_step = 6, setup_completed_at = excluded.setup_completed_at, updated_at = now()
  where s.setup_step = 0 and s.setup_completed_at is null;

-- ── 3) 동의 ───────────────────────────────────────────────────────────────────
create unique index if not exists ai_consents_active_key
  on public.ai_consents (organization_id, kind, text_version)
  where revoked_at is null;

-- ── 4) 지난 대화 가져오기 ──────────────────────────────────────────────────────────
alter table public.ai_import_jobs
  add column if not exists total_count integer not null default 0,
  add column if not exists processed_count integer not null default 0,
  -- 최근 → 옛날로 읽는다. 다음에 읽을 구간의 끝(이 시각 전까지). null = 아직 시작 안 함.
  add column if not exists cursor_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ai_import_jobs_progress_check') then
    alter table public.ai_import_jobs
      add constraint ai_import_jobs_progress_check check (total_count >= 0 and processed_count >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'ai_import_jobs_past_range_check') then
    alter table public.ai_import_jobs
      add constraint ai_import_jobs_past_range_check
      check (kind <> 'past_conversations' or (range_from is not null and range_to is not null and range_from <= range_to));
  end if;
end
$$;

-- Beds24 가져오기와 지난 대화 가져오기는 같은 답을 후보로 만든다 — 동시에 시작해도 하나만 잡힌다.
create unique index if not exists ai_import_jobs_import_active_key
  on public.ai_import_jobs (organization_id)
  where kind in ('beds24_import', 'past_conversations') and status in ('queued', 'running');

-- ── 5) 비용 ───────────────────────────────────────────────────────────────────
alter table public.ai_runs drop constraint if exists ai_runs_kind_check;
alter table public.ai_runs
  add constraint ai_runs_kind_check
  check (kind in ('draft', 'auto_send', 'classify', 'translate', 'embed', 'kb_extract', 'eval', 'test_chat'));

create index if not exists ai_runs_reserved_cost_idx
  on public.ai_runs (created_at)
  where kind in ('kb_extract', 'test_chat') and eval_set_id is null and cost_micro_usd > 0;
drop index if exists public.ai_runs_kb_extract_cost_idx;

-- 202701050101 본문 + 'test_chat'.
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
      where a.organization_id = p_organization_id and a.kind in ('kb_extract', 'test_chat') and a.eval_set_id is null
        and a.created_at >= p_since and a.cost_micro_usd > 0), 0)
  )::bigint
$$;
revoke all on function public.guest_reply_assist_cost_since_org(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.guest_reply_assist_cost_since_org(uuid, timestamptz) to service_role;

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
      where a.kind in ('kb_extract', 'test_chat') and a.eval_set_id is null and a.created_at >= p_since and a.cost_micro_usd > 0), 0)
  )::bigint
$$;
revoke all on function public.guest_reply_assist_cost_since(timestamptz) from public, anon, authenticated;
grant execute on function public.guest_reply_assist_cost_since(timestamptz) to service_role;

-- ── 6) 한도 예약 ────────────────────────────────────────────────────────────────
-- null = 한도를 넘어 예약하지 않음. 초안 예약(guest_reply_assist_reserve_v2)과 같은 잠금이라 서로를 세고 넣는다.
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
volatile
security invoker
set search_path = ''
as $$
declare
  v_reserve bigint := greatest(coalesce(p_reserve_micro_usd, 0), 0);
  v_id uuid;
begin
  if p_kind is null or p_kind not in ('kb_extract', 'test_chat') then
    raise exception 'ai_run_reserve: kind' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('guest_reply_assist_cap'));
  if public.guest_reply_assist_cost_since_org(p_organization_id, p_since) + v_reserve > coalesce(p_org_cap_micro_usd, 0) then
    return null;
  end if;
  if public.guest_reply_assist_cost_since(p_since) + v_reserve > coalesce(p_platform_cap_micro_usd, 0) then
    return null;
  end if;
  insert into public.ai_runs (organization_id, kind, cost_micro_usd)
  values (p_organization_id, p_kind, v_reserve)
  returning id into v_id;
  return v_id;
end
$$;
revoke all on function public.ai_run_reserve(uuid, text, timestamptz, bigint, bigint, bigint) from public, anon, authenticated;
grant execute on function public.ai_run_reserve(uuid, text, timestamptz, bigint, bigint, bigint) to service_role;

-- ── 7) 틱이 고르는 회사 ───────────────────────────────────────────────────────────
-- 202701040101 본문 + (a) 매일: 멈추지 않음 · 유효한 동의 둘 다(글 판은 앱이 다시 본다) · 같은 날 다시 하는 오류에 consent_required · ai_disabled(도는 중 멈춤 · 끔) ·
--                        안 끝난 지난 대화 가져오기가 없음(조용해진 것도 — 아래 (b) 가 잇거나 닫는다)
--                    + (b) 끊긴 지난 대화 가져오기(2분 넘게 소식 없음) — 세팅 중이라 enabled 는 보지 않는다. 먼저 잇는다.
--                        24시간 넘은 것도 고른다: 앱이 failed · stale 로 닫는다. 이 줄은 run_date 가 null 이다(매일 가져오기가 아님).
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
         select 1 from public.ai_consents c
          where c.organization_id = o.id and c.kind = 'past_conversation_use' and c.revoked_at is null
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

-- ── 7b) 매일 참고 자료 다시 읽기를 돌 회사 ─────────────────────────────────────────────
-- 202701050101 본문 + 멈추지 않음 · 해외 처리 동의(글 판은 앱이 다시 본다) + 도는 중 멈춤 · 동의 거둠으로 끝난 실행은 같은 날 다시.
create or replace function public.ai_reference_refresh_due_organizations(p_limit integer default 5)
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
         select 1 from public.ai_consents x
          where x.organization_id = o.id and x.kind = 'overseas_processing' and x.revoked_at is null
       )
       and exists (
         select 1 from public.knowledge_sources k
          where k.organization_id = o.id and k.kind = 'link' and k.refresh_mode = 'daily'
       )
  )
  select c.id, c.today, c.timezone
    from candidates c
   where not exists (
           select 1 from public.ai_import_jobs j
            where j.organization_id = c.id and j.kind = 'reference_refresh'
              and j.status in ('queued', 'running') and j.updated_at > now() - interval '15 minutes'
         )
     and not exists (
           select 1 from public.ai_import_jobs j
            where j.organization_id = c.id and j.kind = 'reference_refresh'
              and j.trigger = 'daily' and j.run_date = c.today
              and (
                j.attempt >= 3
                or coalesce(j.finished_at, j.updated_at) > now() - interval '30 minutes'
                or not (
                  coalesce(j.error_code, '') in ('mask_unavailable', 'embed_unavailable', 'stale', 'start_failed', 'deferred', 'ai_disabled', 'consent_required')
                  or j.status in ('queued', 'running')
                )
              )
         )
   order by c.id
   limit greatest(1, least(coalesce(p_limit, 5), 50));
$$;

revoke all on function public.ai_reference_refresh_due_organizations(integer) from public, anon, authenticated;
grant execute on function public.ai_reference_refresh_due_organizations(integer) to service_role;

-- ── 8) 지난 대화 예상 ────────────────────────────────────────────────────────────
-- 직원 답장 = origin staff, 또는 origin 을 모르는 host 글(채널에서 직접 보낸 답). 자동 안내 · AI · 시스템 글은 세지 않는다.
create or replace function public.ai_past_conversation_counts(p_organization_id uuid, p_from timestamptz, p_to timestamptz)
returns table (conversations bigint, staff_replies bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select count(distinct m.conversation_id), count(*)
    from public.guest_messages m
   where m.organization_id = p_organization_id
     and m.direction = 'host'
     and (m.origin = 'staff' or m.origin is null)
     and m.sent_at >= p_from
     and m.sent_at < p_to;
$$;
revoke all on function public.ai_past_conversation_counts(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.ai_past_conversation_counts(uuid, timestamptz, timestamptz) to service_role;

-- ── 9) 지원 접근 화면 종류 'ai' ──────────────────────────────────────────────────────
-- 본문은 202701010102 그대로, 목록에 'ai' 만 더했다.
create or replace function public.log_platform_access_view(
  target_organization_id uuid,
  access_grant_id uuid,
  screen_path text,
  screen_kind text,
  screen_surface text
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_path text := coalesce(screen_path, '');
  v_kind text := coalesce(screen_kind, '');
  v_surface text := coalesce(screen_surface, '');
  v_kinds constant text[] := array[
    'home', 'activity-log', 'ai', 'ai-replies', 'announcements', 'attendance', 'board', 'board-reports', 'bugs', 'calendar', 'checkin',
    'cleaning', 'cleaning-assign', 'complaints', 'directory', 'handoffs', 'linen-return', 'lost-found', 'maintenance', 'messages',
    'no-access', 'notifications', 'ops', 'orders', 'payroll', 'recruit', 'recurring-work', 'requests', 'settings',
    'shift', 'suggestions', 'tasks', 'unavailable', 'users'
  ];
begin
  if v_uid is null or not public.is_platform_admin() then
    return false;
  end if;
  -- Input checks: no row for anything outside the staff/admin surfaces.
  if char_length(v_path) > 300
     or v_path !~ '^/(admin|mobile)(/[A-Za-z0-9._~/-]*)?$'
     or v_surface not in ('admin', 'mobile')
     or split_part(v_path, '/', 2) <> v_surface
     or not (v_kind = any (v_kinds)) then
    return false;
  end if;
  if not exists (
    select 1 from public.platform_access_grants g
    where g.id = access_grant_id
      and g.operator_user_id = v_uid
      and g.organization_id = target_organization_id
      and g.status = 'approved'
      and g.revoked_at is null
      and now() < g.expires_at
  ) then
    return false;
  end if;

  -- Dedupe: same grant + path at most once per 10 minutes (lock serialises concurrent calls).
  perform pg_advisory_xact_lock(hashtextextended('platform_access.view|' || access_grant_id::text || '|' || v_path, 0));
  if exists (
    select 1 from public.audit_logs a
    where a.organization_id = target_organization_id
      and a.feature = 'platform_access'
      and a.action = 'platform_access.view'
      and (a.metadata ->> 'grant_id') = access_grant_id::text
      and a.target_label = v_path
      and a.created_at > now() - interval '10 minutes'
  ) then
    return true;
  end if;

  select p.name into v_name from public.profiles p where p.id = v_uid;

  insert into public.audit_logs (
    organization_id, actor_kind, actor_user_id, actor_name, action, feature, target_type, target_label,
    group_key, result, metadata
  ) values (
    target_organization_id,
    'user',
    v_uid,
    coalesce(v_name, ''),
    'platform_access.view',
    'platform_access',
    v_kind,
    v_path,
    'platform_access:' || access_grant_id::text || ':' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI'),
    'succeeded',
    jsonb_build_object('grant_id', access_grant_id, 'surface', v_surface, 'path', v_path, 'actor_kind', 'foldy_support')
  );
  return true;
end;
$function$;

revoke all on function public.log_platform_access_view(uuid, uuid, text, text, text) from public, anon;
grant execute on function public.log_platform_access_view(uuid, uuid, text, text, text) to authenticated;

commit;
