-- 「유라에게 묻기」 채팅 묶음 Y2 — 보호선 · 한 사람 하루 한도 · 빠진 사람 30일 정리 (docs/product/51b-yura-chat-design.md §8 결정 A · B).
-- 여러 번 돌려도 결과가 같다. 회사 · 사람 데이터는 넣지 않는다(스키마만).
--
-- 1) ai_org_settings.yura_guard_percent(기본 80, 1~100) — 회사 월 한도의 이 비율에 닿으면 유라만 멈춘다(손님 답장 몫 보호).
--    ai_org_settings.yura_daily_limit_per_user(기본 50, 1~1000) — 한 사람이 하루에 물을 수 있는 횟수. 설정 줄이 없는 회사도 기본값으로 읽는다.
-- 2) ai_runs.user_id — 누가 물었는지(하루 한도 세기). 유라 예약만 채운다. 계정을 지우면 비운다(사용량 줄은 남는다).
-- 3) yura_run_reserve(회사, 사람, kind, 달 시작, 하루 시작, 회사 한도, 플랫폼 한도, 예약액) → jsonb
--    {"run_id": …} 또는 {"reason": "not_member" | "yura_guard_reached" | "yura_daily_reached" | "cap_reached"}.
--    멤버십 · 회사 설정은 잠금 앞에서 읽고, 사용량 합 → 보호선 → 하루 한도 → 회사 · 플랫폼 한도 → 줄 넣기는 손님 답장 예약과 같은 잠금 안에서 한다.
--    하루 한도는 질문(yura_chat)만 센다 — 기억 요약(yura_memory)은 보호선만. 모델을 부르기 전에 놓아 준 예약(decision_reasons 에 yura_released)은 세지 않는다.
--    하루의 시작(p_day_start)은 서버가 회사 시간대로 계산해 넘긴다.
-- 4) ai_run_reserve — 유라 kind 를 다시 받지 않는다(보호선을 건너뛰는 길을 닫는다). 그 밖은 202701250101 본문과 같다.
-- 5) yura_conversations.orphaned_at — 주인이 그 회사에서 빠진 것(멤버십 removed 또는 줄 없음)을 처음 본 시각. 정지 · 초대 중은 빠진 것이 아니다.
--    yura_cleanup_orphans(지금, 일수 기본 30) → {"cleared", "marked", "deleted"}: 다시 들어온 사람의 표시는 지우고,
--    새로 빠진 사람의 대화에 표시하고, 표시한 지 30일이 지난 대화를 지운다(글 · 기억은 외래 키 cascade). 날마다 서버가 부른다.
--
-- 6) memberships 트리거 yura_memberships_clear_orphan_mark — 멤버십이 removed 가 아닌 값으로 생기거나 바뀌면 그 (회사, 사람)의 표시를 바로 비운다
--    (정리 작업 사이에 돌아온 사람의 대화가 지워지지 않게). 함수 yura_clear_orphan_mark 는 security definer · 직접 부를 수 없다.
--
-- 누가 부르나: 두 함수 모두 service_role 만. 사람(authenticated)은 orphaned_at 을 읽을 수만 있다(본인 대화).
--
-- 앱보다 먼저 적용한다. 옛 앱(Y1)은 유라 예약을 부르지 않는다(Y1 에는 답 만들기가 없다) — ai_run_reserve 의 옛 kind 결과는 같다.
--
-- 되돌리기(새 앱을 먼저 내린 뒤):
--   drop trigger yura_memberships_clear_orphan_mark on public.memberships; drop function public.yura_clear_orphan_mark();
--   drop function public.yura_cleanup_orphans(timestamptz, integer);
--   drop function public.yura_run_reserve(uuid, uuid, text, timestamptz, timestamptz, bigint, bigint, bigint);
--   drop index public.yura_conversations_orphaned_idx; alter table public.yura_conversations drop column orphaned_at;
--   drop index public.ai_runs_yura_user_day_idx; alter table public.ai_runs drop column user_id;
--   alter table public.ai_org_settings drop column yura_guard_percent, drop column yura_daily_limit_per_user;
--   ai_run_reserve 는 202701250101 본문으로 되돌린다.

begin;

set local lock_timeout = '5s';

-- ── 1) 회사 설정 ───────────────────────────────────────────────────────────────
alter table public.ai_org_settings add column if not exists yura_guard_percent smallint not null default 80;
alter table public.ai_org_settings add column if not exists yura_daily_limit_per_user integer not null default 50;
alter table public.ai_org_settings drop constraint if exists ai_org_settings_yura_guard_percent_check;
alter table public.ai_org_settings
  add constraint ai_org_settings_yura_guard_percent_check check (yura_guard_percent between 1 and 100);
alter table public.ai_org_settings drop constraint if exists ai_org_settings_yura_daily_limit_check;
alter table public.ai_org_settings
  add constraint ai_org_settings_yura_daily_limit_check check (yura_daily_limit_per_user between 1 and 1000);
comment on column public.ai_org_settings.yura_guard_percent is
  'Yura guard line (%): Yura stops once company AI usage reaches this share of the monthly cap; guest replies keep the rest.';
comment on column public.ai_org_settings.yura_daily_limit_per_user is
  'How many Yura questions one person may ask per company-local day.';

-- ── 2) 누가 물었는지 ────────────────────────────────────────────────────────────
alter table public.ai_runs add column if not exists user_id uuid references auth.users (id) on delete set null;
comment on column public.ai_runs.user_id is 'Set by Yura reservations only; used to count the per-person daily limit.';
-- 하루 한도 세기 + 외래 키(계정 지우기)용.
create index if not exists ai_runs_yura_user_day_idx
  on public.ai_runs (user_id, organization_id, created_at)
  where user_id is not null;

-- ── 3) 유라 예약 ───────────────────────────────────────────────────────────────
create or replace function public.yura_run_reserve(
  p_organization_id uuid,
  p_user_id uuid,
  p_kind text,
  p_since timestamptz,
  p_day_start timestamptz,
  p_org_cap_micro_usd bigint,
  p_platform_cap_micro_usd bigint,
  p_reserve_micro_usd bigint
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_reserve bigint := greatest(coalesce(p_reserve_micro_usd, 0), 0);
  v_cap bigint := coalesce(p_org_cap_micro_usd, 0);
  v_guard integer := 80;
  v_daily integer := 50;
  v_used bigint;
  v_id uuid;
begin
  if p_kind is null or p_kind not in ('yura_chat', 'yura_memory') then
    raise exception 'yura_run_reserve: kind' using errcode = '22023';
  end if;
  if p_organization_id is null or p_user_id is null or p_since is null or p_day_start is null then
    raise exception 'yura_run_reserve: arguments' using errcode = '22023';
  end if;
  -- 지금 그 회사 사람만(빠진 사람 · 멈춘 사람의 요청은 모델에 닿지 않는다).
  if not exists (
    select 1 from public.memberships m
    where m.organization_id = p_organization_id and m.user_id = p_user_id and m.status = 'active'
  ) then
    return jsonb_build_object('reason', 'not_member');
  end if;

  select s.yura_guard_percent, s.yura_daily_limit_per_user into v_guard, v_daily
  from public.ai_org_settings s where s.organization_id = p_organization_id;
  v_guard := coalesce(v_guard, 80);
  v_daily := coalesce(v_daily, 50);

  -- 손님 답장 예약과 같은 잠금 — 합을 읽고 줄을 넣는 사이에 다른 예약이 끼어들지 못한다.
  perform pg_advisory_xact_lock(hashtext('guest_reply_assist_cap'));

  v_used := public.guest_reply_assist_cost_since_org(p_organization_id, p_since);
  if v_used * 100 >= v_cap * v_guard then
    return jsonb_build_object('reason', 'yura_guard_reached');
  end if;
  if p_kind = 'yura_chat' and (
    select count(*) from public.ai_runs a
    where a.user_id = p_user_id and a.organization_id = p_organization_id
      and a.kind = 'yura_chat' and a.created_at >= p_day_start
      -- 모델을 부르기 전에 놓아 준 예약(연결이 먼저 끊김)은 질문으로 세지 않는다.
      and not (a.decision_reasons @> array['yura_released']::text[])
  ) >= v_daily then
    return jsonb_build_object('reason', 'yura_daily_reached');
  end if;
  if v_used + v_reserve > v_cap then
    return jsonb_build_object('reason', 'cap_reached');
  end if;
  if public.guest_reply_assist_cost_since(p_since) + v_reserve > coalesce(p_platform_cap_micro_usd, 0) then
    return jsonb_build_object('reason', 'cap_reached');
  end if;

  insert into public.ai_runs (organization_id, product, kind, user_id, cost_micro_usd)
  values (p_organization_id, 'yura', p_kind, p_user_id, v_reserve)
  returning id into v_id;
  return jsonb_build_object('run_id', v_id);
end
$$;
revoke all on function public.yura_run_reserve(uuid, uuid, text, timestamptz, timestamptz, bigint, bigint, bigint) from public, anon, authenticated;
grant execute on function public.yura_run_reserve(uuid, uuid, text, timestamptz, timestamptz, bigint, bigint, bigint) to service_role;

-- ── 4) 손님 답장 쪽 예약 — 유라 kind 는 받지 않는다 ─────────────────────────────────
-- 202701250101 본문에서 kind 목록만 줄였다(유라는 yura_run_reserve 로만). 비용 합 함수는 그대로 유라도 센다.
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
  insert into public.ai_runs (organization_id, product, kind, cost_micro_usd)
  values (p_organization_id, 'guest_message', p_kind, v_reserve)
  returning id into v_id;
  return v_id;
end
$$;
revoke all on function public.ai_run_reserve(uuid, text, timestamptz, bigint, bigint, bigint) from public, anon, authenticated;
grant execute on function public.ai_run_reserve(uuid, text, timestamptz, bigint, bigint, bigint) to service_role;

-- ── 5) 빠진 사람의 대화 ─────────────────────────────────────────────────────────
alter table public.yura_conversations add column if not exists orphaned_at timestamptz;
comment on column public.yura_conversations.orphaned_at is
  'When the cleanup job first saw that the owner has left the company (membership removed or missing; suspended and invited still count as members). Cleared as soon as they rejoin; the conversation is deleted 30 days later.';
create index if not exists yura_conversations_orphaned_idx
  on public.yura_conversations (orphaned_at)
  where orphaned_at is not null;
grant update (orphaned_at) on public.yura_conversations to service_role;

-- 「빠진 사람」 = 멤버십이 removed 이거나 줄이 없다. 정지(suspended) · 초대 중(invited)은 아직 그 회사 사람으로 본다 —
-- 잠깐 멈춘 사람의 대화를 지우지 않는다. (질문 자체는 yura_run_reserve 가 active 만 받는다.)
create or replace function public.yura_cleanup_orphans(p_now timestamptz default now(), p_days integer default 30)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_cleared integer;
  v_marked integer;
  v_deleted integer;
begin
  if p_days is null or p_days < 1 then
    raise exception 'yura_cleanup_orphans: days' using errcode = '22023';
  end if;

  -- 다시 들어온 사람: 표시를 지운다. 보통은 멤버십 트리거가 그 자리에서 지운다 — 여기는 놓쳤을 때를 위한 한 번 더(지우기 전에 먼저).
  update public.yura_conversations c set orphaned_at = null
  where c.orphaned_at is not null
    and exists (
      select 1 from public.memberships m
      where m.organization_id = c.organization_id and m.user_id = c.user_id and m.status <> 'removed'
    );
  get diagnostics v_cleared = row_count;

  delete from public.yura_conversations c
  where c.orphaned_at is not null and c.orphaned_at <= v_now - make_interval(days => p_days);
  get diagnostics v_deleted = row_count;

  update public.yura_conversations c set orphaned_at = v_now
  where c.orphaned_at is null
    and not exists (
      select 1 from public.memberships m
      where m.organization_id = c.organization_id and m.user_id = c.user_id and m.status <> 'removed'
    );
  get diagnostics v_marked = row_count;

  return jsonb_build_object('cleared', v_cleared, 'marked', v_marked, 'deleted', v_deleted);
end
$$;
revoke all on function public.yura_cleanup_orphans(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.yura_cleanup_orphans(timestamptz, integer) to service_role;

-- ── 6) 다시 들어오면 그 자리에서 표시를 지운다 ───────────────────────────────────────
-- 정리 작업은 하루 한 번이라, 표시된 지 30일째 날 돌아온 사람의 대화가 다음 실행에서 지워질 수 있다.
-- 멤버십이 removed 가 아닌 값으로 생기거나 바뀌는 순간 그 (회사, 사람)의 표시를 비운다.
-- security definer: 멤버십을 바꾸는 쪽(사람 · 서버 함수)이 누구든 orphaned_at 을 고칠 수 있어야 한다 — 하는 일은 이 한 줄뿐이다.
create or replace function public.yura_clear_orphan_mark()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.yura_conversations c set orphaned_at = null
  where c.organization_id = new.organization_id and c.user_id = new.user_id and c.orphaned_at is not null;
  return null;
end
$$;
revoke all on function public.yura_clear_orphan_mark() from public, anon, authenticated;

drop trigger if exists yura_memberships_clear_orphan_mark on public.memberships;
create trigger yura_memberships_clear_orphan_mark
  after insert or update of status on public.memberships
  for each row
  when (new.status <> 'removed')
  execute function public.yura_clear_orphan_mark();

commit;
