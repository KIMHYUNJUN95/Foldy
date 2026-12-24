-- 시급 · 고용 형태 이력 — 「같은 회사 · 같은 사람의 기간은 겹칠 수 없다」 제약 (2026-12-24).
--
-- 왜
--   급여 계산(resolveEffective · member_employment_type)은 그날을 덮는 줄이 하나라고 본다. 겹치면 「늦게 시작한 줄」을 쓰지만
--   같은 날 시작한 줄이 둘이면 어느 쪽인지 정해지지 않는다. 쓰는 길은 이제 모두 한 거래(apply_hourly_rate_change ·
--   apply_employment_type_change · 초대 합류)지만, 서비스 키로 직접 쓰는 길까지 막는 마지막 벽을 DB 에 둔다.
--
-- 무엇 (한 트랜잭션)
--   1) 적용 전 확인 — 두 표에 끝 날짜가 시작일보다 앞선 줄, 또는 같은 회사 · 같은 사람끼리 겹치는 줄이 하나라도 있으면
--      **멈춘다**(wage_history_overlap — 데이터는 고치지 않는다, 사람이 본다). 운영 확인(2026-12-24, 읽기): 고용 형태 28줄 ·
--      시급 12줄, 겹침 0 · 뒤집힌 기간 0 · 열린 줄 둘인 사람 0.
--   2) btree_gist(extensions 스키마) + 두 표에 exclusion 제약:
--        (organization_id =, user_id =, daterange(effective_from, effective_to, '[]') &&) — effective_to null = 끝 없음.
--      하루 차이로 맞닿은 기간([1/1, 1/31] · [2/1, …])은 통과한다. 다른 회사 · 다른 사람은 서로 상관없다.
--      위반은 SQLSTATE 23P01 — 앱은 「다른 사람이 먼저 바꿨어요」(stale)로 알린다.
--   3) apply_employment_type_change 다시 정의 — 202612220104 정의에 두 가지만 더한다(서명 · 권한 · 결과 값 그대로):
--      · 열린 새 줄을 넣을 때, 지우기 · 닫기 뒤에도 새 시작일 이후에 걸쳐 남는 **닫힌** 줄을 정리한다: 시작일 이후에 시작하는
--        줄은 지우고, 시작일에 걸친 줄은 전날로 줄인다. 예정된 값을 더 이른 날로 당길 때(예: 3/1 예정 → 2/10 로) 앞 줄
--        [1/1, 2/28] 이 새 줄 [2/10, …) 과 겹쳐 제약에 막히던 것을 푼다. 계산은 겹칠 때 늦게 시작한 줄을 썼으므로 결과는 같다.
--      · 닫힌 줄을 넣을 때(빈 날 채우기) 겹치는 줄이 있으면 쓰지 않고 stale(앱이 거래 밖에서 본 「가장 이른 줄」이 그 사이 바뀜).
--   쓰는 길 확인(지우기 · 닫기 → 넣기 순서라 제약을 통과):
--      · apply_hourly_rate_change(202702100101) · apply_employment_type_change(아래) — 지우기 → 닫기 → 넣기.
--      · join_organization_with_invite_code(202701180201) — 그 사람 이력이 하나도 없을 때만 한 줄 넣는다.
--      · 개발용 시드(src/app/api/dev/attendance/seed-pay) — 모두 지운 뒤 한 줄 넣는다.
--      · set_attendance_history_atomic(20260811012820, 앱이 부르지 않는 옛 함수) — 지우기 → 닫기 → 넣기 순서라 보통은 통과하지만,
--        닫힌 줄을 줄이지 않아 「예정 값을 이른 날로 당기기」는 23P01 로 실패한다(전에는 겹친 줄이 남았다). 그대로 둔다.
--   search_path = '' 인 함수 안에서도 제약은 그대로 돈다 — 제약의 연산자는 만들 때 OID 로 고정된다(시험: wage-history-no-overlap-migration).
--
-- 운영 순서 (중요)
--   ① 202702100101 → ② 앱 배포 → ③ 이 파일.
--   ② 전에 넣으면 지금 배포된 앱의 시급 바꾸기(새 줄을 **먼저 넣고** 옛 줄을 닫는다)가 23P01 로 막힌다.
--   잠금: 두 표에 ACCESS EXCLUSIVE(수십 줄짜리 표 — 순간). 5초 안에 못 잡으면 실패하고 아무것도 바뀌지 않는다 → 다시 실행.
--
-- 되돌리기 (데이터는 그대로)
--   alter table public.hourly_rate_history drop constraint if exists hourly_rate_history_no_overlap;
--   alter table public.employment_type_history drop constraint if exists employment_type_history_no_overlap;
--   apply_employment_type_change 는 그대로 두어도 된다(제약 없이도 맞게 돈다). 예전 정의가 필요하면 202612220104 의 1) 을 다시 실행.
--   btree_gist 는 남겨 둔다(다른 곳에 영향 없음).

begin;

set local lock_timeout = '5s';

lock table public.hourly_rate_history, public.employment_type_history in access exclusive mode;

-- 1) 적용 전 확인 -------------------------------------------------------------------------------------------------------
do $precheck$
declare
  v_rate_inverted integer;
  v_emp_inverted integer;
  v_rate_overlap integer;
  v_emp_overlap integer;
begin
  select count(*) into v_rate_inverted
    from public.hourly_rate_history h
   where h.effective_to is not null and h.effective_to < h.effective_from;
  select count(*) into v_emp_inverted
    from public.employment_type_history h
   where h.effective_to is not null and h.effective_to < h.effective_from;

  select count(*) into v_rate_overlap
    from public.hourly_rate_history a
    join public.hourly_rate_history b
      on b.organization_id = a.organization_id
     and b.user_id = a.user_id
     and b.id > a.id
     and (b.effective_to is null or a.effective_from <= b.effective_to)
     and (a.effective_to is null or b.effective_from <= a.effective_to);
  select count(*) into v_emp_overlap
    from public.employment_type_history a
    join public.employment_type_history b
      on b.organization_id = a.organization_id
     and b.user_id = a.user_id
     and b.id > a.id
     and (b.effective_to is null or a.effective_from <= b.effective_to)
     and (a.effective_to is null or b.effective_from <= a.effective_to);

  if v_rate_inverted + v_emp_inverted + v_rate_overlap + v_emp_overlap > 0 then
    raise exception 'wage_history_overlap: hourly_rate_history has % overlapping pair(s) and % row(s) ending before they start; employment_type_history has % overlapping pair(s) and % row(s) ending before they start — fix the data first, nothing was changed',
      v_rate_overlap, v_rate_inverted, v_emp_overlap, v_emp_inverted
      using errcode = 'P0001';
  end if;
end;
$precheck$;

-- 2) 겹침 금지 제약 -----------------------------------------------------------------------------------------------------
create extension if not exists btree_gist with schema extensions;

alter table public.hourly_rate_history
  add constraint hourly_rate_history_no_overlap
  exclude using gist (
    organization_id with =,
    user_id with =,
    daterange(effective_from, effective_to, '[]') with &&
  );

alter table public.employment_type_history
  add constraint employment_type_history_no_overlap
  exclude using gist (
    organization_id with =,
    user_id with =,
    daterange(effective_from, effective_to, '[]') with &&
  );

comment on constraint hourly_rate_history_no_overlap on public.hourly_rate_history is
  'One member''s hourly rate periods never overlap within an organization (effective_to null = open-ended). Writers delete / close before inserting (apply_hourly_rate_change). Violation = 23P01, shown as stale by the app.';
comment on constraint employment_type_history_no_overlap on public.employment_type_history is
  'One member''s employment type periods never overlap within an organization (effective_to null = open-ended). Writers delete / close before inserting (apply_employment_type_change, invite join). Violation = 23P01, shown as stale by the app.';

-- 3) apply_employment_type_change — 202612220104 정의 + 닫힌 줄 정리 · 빈 날 채우기 겹침 확인 ---------------------------------
create or replace function public.apply_employment_type_change(
  p_actor_user_id uuid,
  p_organization_id uuid,
  p_user_id uuid,
  p_employment_type text default null,
  p_effective_from date default null,
  p_effective_to date default null,
  p_delete_ids uuid[] default '{}',
  p_close_ids uuid[] default '{}',
  p_close_to date default null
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
  v_more integer := 0;
  v_delete uuid[] := coalesce(p_delete_ids, '{}');
  v_close  uuid[] := coalesce(p_close_ids, '{}');
begin
  if p_actor_user_id is null or p_organization_id is null or p_user_id is null then
    return jsonb_build_object('result', 'invalid');
  end if;
  if p_employment_type is not null and p_effective_from is null then
    return jsonb_build_object('result', 'invalid');
  end if;
  if cardinality(v_close) > 0 and p_close_to is null then
    return jsonb_build_object('result', 'invalid');
  end if;

  -- J6b: 합류(join_organization_with_invite_code, 0103)와 같은 열쇠 — 같은 사람 · 같은 회사의 합류 · 바꾸기가 한 줄로 선다.
  perform pg_advisory_xact_lock(
    hashtextextended('foldy.invite_join:' || p_organization_id::text || ':' || p_user_id::text, 0)
  );

  if not public.can_change_employment_type(p_organization_id, p_actor_user_id) then
    return jsonb_build_object('result', 'forbidden');
  end if;

  -- J6b: 대상이 그 회사에 멤버십 줄이 아예 없으면 쓰지 않는다(상태는 안 본다 — 그만둔 사람의 이력 채우기는 정상).
  if not exists (
    select 1 from public.memberships m
     where m.organization_id = p_organization_id
       and m.user_id = p_user_id
  ) then
    return jsonb_build_object('result', 'invalid');
  end if;

  -- J6b: 앱이 거래 밖에서 미리 읽은 열린 줄이 낡았으면(그 사이 다른 바꾸기 · 합류가 끝남) 아무것도 쓰지 않는다.
  if cardinality(v_close) > 0 and exists (
    select 1
      from unnest(v_close) as c(id)
     where not exists (
       select 1 from public.employment_type_history h
        where h.id = c.id
          and h.organization_id = p_organization_id
          and h.user_id = p_user_id
          and h.effective_to is null
     )
  ) then
    return jsonb_build_object('result', 'stale');
  end if;
  if p_employment_type is not null and p_effective_to is null and exists (
    select 1 from public.employment_type_history h
     where h.organization_id = p_organization_id
       and h.user_id = p_user_id
       and h.effective_to is null
       and not (h.id = any (v_delete) or h.id = any (v_close))
  ) then
    return jsonb_build_object('result', 'stale');
  end if;
  -- 겹침 금지(202702100102): 닫힌 줄을 넣는 호출(빈 날 채우기)은 지울 줄을 뺀 나머지와 겹치면 쓰지 않는다 —
  -- 앱이 거래 밖에서 본 「가장 이른 줄」이 그 사이 바뀐 것이다.
  if p_employment_type is not null and p_effective_to is not null and exists (
    select 1 from public.employment_type_history h
     where h.organization_id = p_organization_id
       and h.user_id = p_user_id
       and not (h.id = any (v_delete))
       and h.effective_from <= p_effective_to
       and coalesce(
             case when h.id = any (v_close) and h.effective_to is null then p_close_to else h.effective_to end,
             'infinity'::date
           ) >= p_effective_from
  ) then
    return jsonb_build_object('result', 'stale');
  end if;

  perform set_config('foldy.employment_actor', p_actor_user_id::text, true);

  if cardinality(v_delete) > 0 then
    delete from public.employment_type_history h
     where h.id = any (v_delete)
       and h.organization_id = p_organization_id
       and h.user_id = p_user_id;
    get diagnostics v_deleted = row_count;
  end if;

  if cardinality(v_close) > 0 then
    update public.employment_type_history h
       set effective_to = p_close_to
     where h.id = any (v_close)
       and h.organization_id = p_organization_id
       and h.user_id = p_user_id
       and h.effective_to is null;
    get diagnostics v_closed = row_count;
  end if;

  -- 겹침 금지(202702100102): 열린 새 줄은 시작일부터 끝없이 덮는다. 위 지우기 · 닫기 뒤에도 시작일 이후에 걸쳐 남은 **닫힌** 줄
  -- (예정 값을 더 이른 날로 당길 때의 앞 줄, 예정 값을 여러 번 쌓았을 때의 사이 줄)을 정리한다. 열린 줄은 위 stale 판정으로
  -- 이미 모두 지울 줄 · 닫을 줄에 들어 있다.
  if p_employment_type is not null and p_effective_to is null then
    delete from public.employment_type_history h
     where h.organization_id = p_organization_id
       and h.user_id = p_user_id
       and h.effective_from >= p_effective_from;
    get diagnostics v_more = row_count;
    v_deleted := v_deleted + v_more;

    update public.employment_type_history h
       set effective_to = p_effective_from - 1
     where h.organization_id = p_organization_id
       and h.user_id = p_user_id
       and h.effective_from < p_effective_from
       and h.effective_to >= p_effective_from;
    get diagnostics v_more = row_count;
    v_closed := v_closed + v_more;
  end if;

  if p_employment_type is not null then
    insert into public.employment_type_history
      (organization_id, user_id, employment_type, effective_from, effective_to, created_by_user_id)
    values
      (p_organization_id, p_user_id, p_employment_type, p_effective_from, p_effective_to, p_actor_user_id)
    returning id into v_id;
  end if;

  perform set_config('foldy.employment_actor', '', true);
  return jsonb_build_object('result', 'ok', 'id', v_id, 'deleted', v_deleted, 'closed', v_closed);
end;
$function$;

revoke all on function public.apply_employment_type_change(uuid, uuid, uuid, text, date, date, uuid[], uuid[], date)
  from public, anon, authenticated;
grant execute on function public.apply_employment_type_change(uuid, uuid, uuid, text, date, date, uuid[], uuid[], date)
  to service_role;

comment on function public.apply_employment_type_change(uuid, uuid, uuid, text, date, date, uuid[], uuid[], date) is
  '0-J J5 decision 5 + J6b + no-overlap (202702100102): one-transaction employment type change as p_actor_user_id (must be an admin of the org). Takes the same per-(org, user) advisory lock as join_organization_with_invite_code, returns invalid when the target has no membership row in the org (any status), then re-checks open rows under it: inserting an open row needs every open row of the member listed in p_delete_ids / p_close_ids, and every p_close_ids row still open — otherwise nothing is written and {result: stale}. Inserting a closed row (gap fill) that would overlap a remaining row is also stale. Closes only rows still open; when inserting an open row it also deletes closed rows starting on / after p_effective_from and trims a closed row covering it to the day before, so periods never overlap. Result jsonb {result: ok | forbidden | invalid | stale, id?, deleted?, closed?}. Service role only.';

commit;
