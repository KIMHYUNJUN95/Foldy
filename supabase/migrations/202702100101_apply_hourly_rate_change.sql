-- 시급 바꾸기를 한 거래로 — apply_hourly_rate_change (2026-12-24).
--
-- 왜
--   setHourlyRate(src/app/admin/attendance/actions.ts)는 「새 줄 넣기 → 예정 줄 지우기 → 열린 줄 닫기」를 따로 세 번 요청했다.
--   두 사람이 동시에 바꾸면 열린 줄 둘 · 같은 날 시급 둘이 남고, 급여 계산(resolveEffective)이 어느 쪽을 쓸지 정해지지 않는다.
--   고용 형태는 이미 한 거래다(apply_employment_type_change, 202612220104). 시급도 같은 틀로 맞춘다.
--
-- 무엇
--   public.apply_hourly_rate_change(행위자, 회사, 사람, 시급, 시작일, 빈 날 채우기?, 끝 날짜?, 열린 줄 확인?, 화면이 본 열린 줄 id?)
--   · security definer · search_path '' · 실행은 service_role 만(앱 서버가 서비스 키로 부른다).
--   · 같은 (회사, 사람)의 시급 바꾸기는 advisory lock 으로 한 줄로 선다. 지울 줄 · 닫을 줄은 앱이 id 로 넘기지 않고
--     **함수가 잠금 아래에서 직접 읽는다** — 미리 읽은 id 가 낡을 틈이 없고, 그 회사 · 그 사람 줄만 건드린다.
--   · 「화면을 본 뒤 남이 바꿨다」는 p_check_open = true + p_expected_open_id(화면이 본 열린 줄 id, 없었으면 null)로 잡는다.
--     지금 열린 줄이 그것과 다르면 아무것도 쓰지 않고 {result: 'stale'}. 보통 바꾸기는 늘 열린 줄을 새 줄로 바꾸므로 이것 하나로 충분하다.
--   · 보통 바꾸기(p_gap_fill = false): 시작일 이후에 시작하는 줄을 지우고 → 시작일에 걸친 줄을 전날로 닫고 → 열린 새 줄을 넣는다.
--     (지우기 · 닫기 → 넣기 순서 — 202702100102 의 겹침 금지 제약을 통과한다.)
--     예정된 값을 더 이른 날로 당길 때 앞 줄(이미 닫힌 줄)이 새 줄과 겹치던 것도 여기서 전날로 줄인다 — 급여 계산은
--     겹칠 때 늦게 시작한 줄을 썼으므로 금액은 같다.
--     지난 날짜(UTC 어제보다 앞)로 보통 바꾸기를 부르면 invalid — 지난 이력을 지우지 않게 하는 마지막 벽(정확한 「오늘」은 앱이 본다).
--   · 빈 날 채우기(p_gap_fill = true): 기존 줄은 건드리지 않고 [시작일, 끝 날짜] 줄 하나만 넣는다. 겹치는 줄이 있으면
--     (앱이 거래 밖에서 본 「가장 이른 줄」이 그 사이 바뀜) 쓰지 않고 stale.
--   · 행위자가 그 회사 활성 멤버가 아니면 forbidden, 대상이 그 회사 멤버십 줄이 없으면 invalid(상태는 안 본다 — 고용 형태 함수와 같다).
--     세부 권한(wages.manage) · 날짜 규칙 · 마감된 달 · 월급제 막기는 지금처럼 앱이 본다(DB 에 새 권한 규칙을 만들지 않는다).
--   · 결과 jsonb {result: ok | forbidden | invalid | stale, id?, deleted?, closed?}.
--
-- 운영 순서 (중요)
--   ① 이 파일(202702100101) → ② 앱 배포 → ③ 202702100102(겹침 금지 제약).
--   · 이 파일은 함수 하나를 **더하기만** 한다 — 표 · 기존 함수 · 권한은 그대로라, 지금 배포된 앱(먼저 넣고 지우고 닫기)과 함께 있어도 안전하다.
--   · ① 전에 새 앱이 배포되면 시급 바꾸기가 실패한다(함수 없음 → 화면에 「저장하지 못했어요」). 데이터는 바뀌지 않는다.
--   · ③ 을 ② 전에 넣으면 지금 배포된 앱의 「먼저 넣기」가 겹침 제약에 막힌다.
--
-- 되돌리기
--   앱을 이전 배포로 되돌린 뒤(새 앱은 이 함수를 부른다):
--     drop function if exists public.apply_hourly_rate_change(uuid, uuid, uuid, numeric, date, boolean, date, boolean, uuid);
--   (202702100102 를 이미 넣었다면 그쪽을 먼저 되돌린다 — 이전 앱의 「먼저 넣기」는 제약과 함께 못 돈다.)

begin;

set local lock_timeout = '5s';

create or replace function public.apply_hourly_rate_change(
  p_actor_user_id uuid,
  p_organization_id uuid,
  p_user_id uuid,
  p_hourly_rate numeric,
  p_effective_from date,
  p_gap_fill boolean default false,
  p_effective_to date default null,
  p_check_open boolean default false,
  p_expected_open_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_id uuid;
  v_deleted integer := 0;
  v_closed integer := 0;
  v_gap_fill boolean := coalesce(p_gap_fill, false);
begin
  if p_actor_user_id is null or p_organization_id is null or p_user_id is null then
    return jsonb_build_object('result', 'invalid');
  end if;
  if p_hourly_rate is null or p_hourly_rate <= 0 or p_effective_from is null then
    return jsonb_build_object('result', 'invalid');
  end if;
  -- 끝 날짜는 빈 날 채우기에서만. 보통 바꾸기는 늘 열린 줄을 넣는다.
  if p_effective_to is not null and (not v_gap_fill or p_effective_to < p_effective_from) then
    return jsonb_build_object('result', 'invalid');
  end if;

  -- 보통 바꾸기는 시작일 이후 줄을 지운다 — 지난 날짜로 부르면 지난 이력이 지워지므로 여기서도 막는다.
  -- 「오늘」은 회사 시간대로 앱이 정확히 본다(오늘 이후만). 여기는 시간대 차이를 넉넉히 둔 마지막 벽(UTC 어제까지 허용).
  if not v_gap_fill and p_effective_from < (now() at time zone 'UTC')::date - 1 then
    return jsonb_build_object('result', 'invalid');
  end if;

  -- 같은 사람 · 같은 회사의 시급 바꾸기는 한 줄로 선다.
  perform pg_advisory_xact_lock(
    hashtextextended('foldy.hourly_rate_change:' || p_organization_id::text || ':' || p_user_id::text, 0)
  );

  -- 행위자는 그 회사 활성 멤버여야 한다(세부 권한 wages.manage 는 앱이 본다 — 멤버가 아니면 앱에서도 권한이 없다).
  if not exists (
    select 1 from public.memberships m
     where m.organization_id = p_organization_id
       and m.user_id = p_actor_user_id
       and m.status = 'active'
  ) then
    return jsonb_build_object('result', 'forbidden');
  end if;

  -- 대상이 그 회사 멤버십 줄이 아예 없으면 쓰지 않는다(상태는 안 본다 — 그만둔 사람의 빈 날 채우기는 정상).
  if not exists (
    select 1 from public.memberships m
     where m.organization_id = p_organization_id
       and m.user_id = p_user_id
  ) then
    return jsonb_build_object('result', 'invalid');
  end if;

  -- 화면이 본 열린 줄과 지금 열린 줄이 다르면(그 사이 다른 바꾸기가 끝남) 아무것도 쓰지 않는다.
  if coalesce(p_check_open, false) and (
    exists (
      select 1 from public.hourly_rate_history h
       where h.organization_id = p_organization_id
         and h.user_id = p_user_id
         and h.effective_to is null
         and h.id is distinct from p_expected_open_id
    )
    or (
      p_expected_open_id is not null and not exists (
        select 1 from public.hourly_rate_history h
         where h.id = p_expected_open_id
           and h.organization_id = p_organization_id
           and h.user_id = p_user_id
           and h.effective_to is null
      )
    )
  ) then
    return jsonb_build_object('result', 'stale');
  end if;

  if v_gap_fill then
    -- 빈 날 채우기: 기존 줄은 그대로. 넣을 기간 [시작일, 끝 날짜(없으면 끝 없음)]과 겹치는 줄이 있으면 쓰지 않는다.
    if exists (
      select 1 from public.hourly_rate_history h
       where h.organization_id = p_organization_id
         and h.user_id = p_user_id
         and (p_effective_to is null or h.effective_from <= p_effective_to)
         and (h.effective_to is null or h.effective_to >= p_effective_from)
    ) then
      return jsonb_build_object('result', 'stale');
    end if;
  else
    -- 보통 바꾸기: 시작일 이후에 시작하는 줄(아직 오지 않은 예정 값)은 새 줄이 대신한다.
    delete from public.hourly_rate_history h
     where h.organization_id = p_organization_id
       and h.user_id = p_user_id
       and h.effective_from >= p_effective_from;
    get diagnostics v_deleted = row_count;

    -- 시작일에 걸친 줄(열린 줄, 또는 지운 예정 값 앞에서 닫혀 있던 줄)은 전날로 닫는다.
    update public.hourly_rate_history h
       set effective_to = p_effective_from - 1
     where h.organization_id = p_organization_id
       and h.user_id = p_user_id
       and h.effective_from < p_effective_from
       and (h.effective_to is null or h.effective_to >= p_effective_from);
    get diagnostics v_closed = row_count;
  end if;

  insert into public.hourly_rate_history
    (organization_id, user_id, hourly_rate, effective_from, effective_to, created_by_user_id)
  values
    (p_organization_id, p_user_id, p_hourly_rate, p_effective_from,
     case when v_gap_fill then p_effective_to else null end, p_actor_user_id)
  returning id into v_id;

  return jsonb_build_object('result', 'ok', 'id', v_id, 'deleted', v_deleted, 'closed', v_closed);
end;
$function$;

revoke all on function public.apply_hourly_rate_change(uuid, uuid, uuid, numeric, date, boolean, date, boolean, uuid)
  from public, anon, authenticated;
grant execute on function public.apply_hourly_rate_change(uuid, uuid, uuid, numeric, date, boolean, date, boolean, uuid)
  to service_role;

comment on function public.apply_hourly_rate_change(uuid, uuid, uuid, numeric, date, boolean, date, boolean, uuid) is
  'One-transaction hourly rate change as p_actor_user_id (must be an active member of the org; the wages.manage capability is checked by the app). Takes a per-(org, user) advisory lock and reads the rows to delete / close itself. p_check_open + p_expected_open_id: the open row the screen saw — if the open row differs now, nothing is written and {result: stale}. Normal change: delete rows starting on / after p_effective_from, close the row covering it at the day before, insert an open row. Gap fill (p_gap_fill): insert [p_effective_from, p_effective_to] only, stale when it overlaps any row. Result jsonb {result: ok | forbidden | invalid | stale, id?, deleted?, closed?}. Service role only.';

commit;
