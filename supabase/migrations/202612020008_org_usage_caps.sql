-- PMS 0-A-1 ③ — AI 답장 도우미 한도 · 번역 장부를 회사별로(두 겹 한도).
-- 설계: docs/engineering/17-appendix/17a-0ABE.md 「0-A ③ (다)」.
--
-- 한도는 두 겹: 회사 한도(organization_settings, null 이면 env 기본 · 플랫폼 상한보다 클 수 없음)
--            그리고 플랫폼 전체 한도(env GUEST_AI_MONTHLY_CAP_USD). 둘 중 하나라도 넘으면 막는다.
-- 회사 합 = 그 회사 것만, 플랫폼 합 = 모든 회사 합(기존 guest_reply_assist_cost_since 그대로).
-- 회사가 하나뿐이면 회사 합 = 전체 합이라 지금과 동작이 같다.
--
-- 잠금: 기존 전체 잠금(hashtext('guest_reply_assist_cap')) 하나만 — 회사별 잠금은 두지 않는다(2026-12-02 검토 L7).
--   전체 잠금 하나로 회사 합 · 플랫폼 합이 모두 정확하고, 옛 함수(v1)와도 같은 줄을 선다. 잠금이 하나라 교착이 없다.
-- 옛 함수(guest_reply_assist_reserve · guest_reply_candidate_run_start · translation_usage_since)는 남긴다 — 코드만 되돌려도 돈다.
-- 필요한 인덱스는 이미 있다: guest_reply_assist_events (organization_id, created_at desc) ·
--   guest_reply_candidate_runs (organization_id, started_at desc) · translation_usage (organization_id, created_at).
--
-- 되돌리기(rollback) — 순서: 코드 먼저(v2 를 부르지 않는 앞 버전으로) → 이 파일 → 202612020007.
--   (코드는 v2 함수가 없으면(PGRST202 · 42883) v1 + 플랫폼 한도로 돌아가지만, 회사 한도가 빠지므로 코드를 먼저 되돌린다.)
--   drop function if exists public.guest_reply_candidate_run_start_v2(uuid, uuid, timestamptz, bigint, bigint, bigint);
--   drop function if exists public.guest_reply_assist_reserve_v2(uuid, uuid, uuid, uuid, uuid, timestamptz, bigint, bigint, bigint);
--   drop function if exists public.guest_reply_assist_cost_since_org(uuid, timestamptz);
--   drop function if exists public.translation_usage_since_org(uuid, timestamptz);

-- ── 회사 한 곳의 이번 달 AI 비용 ───────────────────────────────────────────────
create or replace function public.guest_reply_assist_cost_since_org(p_organization_id uuid, p_since timestamptz)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $fn$
  select (
    coalesce((select sum(e.cost_micro_usd) from public.guest_reply_assist_events e
      where e.organization_id = p_organization_id and e.created_at >= p_since and e.cost_micro_usd > 0), 0)
    + coalesce((select sum(r.cost_micro_usd) from public.guest_reply_candidate_runs r
      where r.organization_id = p_organization_id and r.started_at >= p_since and r.cost_micro_usd > 0), 0)
  )::bigint
$fn$;

revoke all on function public.guest_reply_assist_cost_since_org(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.guest_reply_assist_cost_since_org(uuid, timestamptz) to service_role;

-- ── 초안 한 번 예약(두 겹 한도) ────────────────────────────────────────────────
create or replace function public.guest_reply_assist_reserve_v2(
  p_organization_id uuid,
  p_conversation_id uuid,
  p_user_id uuid,
  p_draft_id uuid,
  p_message_id uuid,
  p_since timestamptz,
  p_org_cap_micro_usd bigint,
  p_platform_cap_micro_usd bigint,
  p_reserve_micro_usd bigint
)
returns boolean
language plpgsql
volatile
security invoker
set search_path = ''
as $fn$
declare
  v_reserve bigint := greatest(coalesce(p_reserve_micro_usd, 0), 0);
begin
  perform pg_advisory_xact_lock(hashtext('guest_reply_assist_cap'));
  if public.guest_reply_assist_cost_since_org(p_organization_id, p_since) + v_reserve > coalesce(p_org_cap_micro_usd, 0) then
    return false;
  end if;
  if public.guest_reply_assist_cost_since(p_since) + v_reserve > coalesce(p_platform_cap_micro_usd, 0) then
    return false;
  end if;
  insert into public.guest_reply_assist_events (organization_id, conversation_id, user_id, kind, draft_id, message_id, cost_micro_usd)
  values (p_organization_id, p_conversation_id, p_user_id, 'pending', p_draft_id, p_message_id, v_reserve);
  return true;
end
$fn$;

revoke all on function public.guest_reply_assist_reserve_v2(uuid, uuid, uuid, uuid, uuid, timestamptz, bigint, bigint, bigint) from public, anon, authenticated;
grant execute on function public.guest_reply_assist_reserve_v2(uuid, uuid, uuid, uuid, uuid, timestamptz, bigint, bigint, bigint) to service_role;

-- ── 과거 답장 후보 「다시 찾기」 시작(두 겹 한도) ──────────────────────────────
-- 결과: ('started', run_id) · ('busy', 지금 도는 run_id) · ('cap', null). 나머지는 v1 과 같다.
create or replace function public.guest_reply_candidate_run_start_v2(
  p_organization_id uuid,
  p_user_id uuid,
  p_since timestamptz,
  p_org_cap_micro_usd bigint,
  p_platform_cap_micro_usd bigint,
  p_reserve_micro_usd bigint
)
returns table (outcome text, run_id uuid)
language plpgsql
volatile
security invoker
set search_path = ''
as $fn$
declare
  v_running uuid;
  v_new uuid;
  v_reserve bigint := greatest(coalesce(p_reserve_micro_usd, 0), 0);
begin
  perform pg_advisory_xact_lock(hashtext('guest_reply_assist_cap'));
  -- 15분 넘게 끝나지 않은 실행은 멈춘 것으로 닫고 잡아 둔 비용을 푼다(v1 과 같음).
  update public.guest_reply_candidate_runs r
    set status = 'failed', error_key = 'stale', finished_at = now(), cost_micro_usd = 0
    where r.organization_id = p_organization_id and r.status = 'running' and r.started_at < now() - interval '15 minutes';
  select r.id into v_running from public.guest_reply_candidate_runs r
    where r.organization_id = p_organization_id and r.status = 'running' limit 1;
  if v_running is not null then
    return query select 'busy'::text, v_running;
    return;
  end if;
  if public.guest_reply_assist_cost_since_org(p_organization_id, p_since) + v_reserve > coalesce(p_org_cap_micro_usd, 0)
     or public.guest_reply_assist_cost_since(p_since) + v_reserve > coalesce(p_platform_cap_micro_usd, 0) then
    return query select 'cap'::text, null::uuid;
    return;
  end if;
  insert into public.guest_reply_candidate_runs (organization_id, started_by, cost_micro_usd)
    values (p_organization_id, p_user_id, v_reserve)
    returning id into v_new;
  return query select 'started'::text, v_new;
end
$fn$;

revoke all on function public.guest_reply_candidate_run_start_v2(uuid, uuid, timestamptz, bigint, bigint, bigint) from public, anon, authenticated;
grant execute on function public.guest_reply_candidate_run_start_v2(uuid, uuid, timestamptz, bigint, bigint, bigint) to service_role;

-- ── 회사 한 곳의 번역 장부 합 ──────────────────────────────────────────────────
create or replace function public.translation_usage_since_org(p_organization_id uuid, p_since timestamptz)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(u.char_count), 0)::bigint from public.translation_usage u
  where u.organization_id = p_organization_id and u.created_at >= p_since;
$$;
revoke all on function public.translation_usage_since_org(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.translation_usage_since_org(uuid, timestamptz) to service_role;
