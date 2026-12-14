-- 0-J J6b — DB 쪽 작은 정리(2026-12-14). 기존 마이그레이션은 고치지 않는다.
-- docs/engineering/17-appendix/17f-0J-roles.md §5 「J6b 결과」 · docs/engineering/05-rls-permissions.md 「0-J J6b」 · 07 「0-J J6b」
-- 적용 순서: 202612220103(J5 ⑦) **뒤**. 0101 의 can_change_employment_type · employment_type_history_admin_only(0103 정의)에 기대고,
-- 잠금 열쇠는 0103 join_organization_with_invite_code 와 글자 그대로 같다. 앱 배포와는 순서 상관없음(함수 서명 · 결과 값 그대로 +
-- 새 결과 'stale' 은 앱이 이미 「ok 아님 = error」로 받는다).
--
-- 1) apply_employment_type_change — 합류와 **같은 (회사, 사람) advisory lock** 을 먼저 잡는다(0103 이 남긴 J6 목록).
--    그리고 열린 줄(effective_to null)은 RPC 가 잠금 아래에서 다시 본다: 앱(setEmploymentType)은 열린 줄을 거래 밖에서 미리 읽어
--    p_delete_ids · p_close_ids 로 넘기는데, 동시에 두 바꾸기(또는 합류 + 바꾸기)가 오면 둘 다 같은 줄을 보고 열린 줄을 둘 만들 수
--    있었다. 이제 열린 줄을 새로 넣는 호출(p_employment_type 있음 + p_effective_to null)은
--      · 닫을 줄(p_close_ids)이 모두 아직 열려 있고,
--      · 이 사람의 열린 줄이 모두 지울 줄 또는 닫을 줄에 들어 있어야
--    쓴다. 아니면 **아무것도 쓰지 않고** {result: 'stale'} — 앱은 「ok 아님」이라 오류로 알리고, 다시 하면 새로 읽는다.
--    닫기는 어느 호출에서든 아직 열린 줄만 닫는다(먼저 끝난 바꾸기가 정한 끝 날짜를 덮어쓰지 않게).
--    권한 확인 뒤 · 낡음 판정 앞에서, 대상이 그 회사 멤버십 줄이 아예 없으면(상태 무관 — 그만둔 사람 이력 채우기는 정상) {result: 'invalid'}.
--    서명 · 권한(서비스 키 전용) · 다른 결과 값은 그대로.
-- 2) 「한 사람 · 한 회사 열린 줄 하나」 부분 unique 인덱스 — 앱 설계상 열린 줄은 늘 하나(바꾸기 = 지금 줄 닫고 / 미래 줄 지우고 새 줄,
--    빈 날 채우기 = 닫힌 줄, 합류 = 이력 없을 때만, 시드 = 모두 지우고 하나). 위 1) 이 막지 못하는 길(서비스 키 직접 쓰기)까지 막는 마지막 벽.
--    적용 전 확인: 이미 열린 줄이 둘 이상인 사람이 있으면 **멈춘다**(j6b_open_rows_overlap — 데이터를 고치지 않는다, 사람이 본다).
-- 3) has_capability — anon 실행 회수(R-J5). anon 은 auth.uid() 가 null 이라 「자기 자신만」 검사를 건너뛰어, 회사 · 사람 uuid 만
--    알면 로그인 없이 남의 권한을 물을 수 있었다. anon 이 부르는 정책 · 함수 · 화면 없음(05 「0-J J6b」 확인 목록). 운영은 이미 없음
--    (2026-12-10 확인) — 이 줄은 로컬 · 마이그레이션 기록을 운영과 맞춘다. authenticated · service_role 은 그대로.
-- 4) organizations — authenticated 의 UPDATE 권한 회수(J4 후보 · 리뷰 a). J4 에서 수정 정책을 지워 지금도 0행이지만, 권한까지
--    거두면 나중에 누가 정책을 다시 열어도 막힌다. 앱은 서비스 키로만 고친다(updateOrganization). SECURITY INVOKER 로 organizations 를
--    고치는 함수 0개(확인 05). anon · 다른 권한은 이번 범위 밖(그대로).
-- 되돌리기: scripts/dev/0j-j6b-rollback.sql. 확인: scripts/dev/0j-j6b-role-sim.sql · scripts/dev/0j-j6b-race-check.sh.

-- 1) apply_employment_type_change -------------------------------------------------------------------------------------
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
  '0-J J5 decision 5 + J6b: one-transaction employment type change as p_actor_user_id (must be an admin of the org). Takes the same per-(org, user) advisory lock as join_organization_with_invite_code, returns invalid when the target has no membership row in the org (any status), then re-checks open rows under it: inserting an open row needs every open row of the member listed in p_delete_ids / p_close_ids, and every p_close_ids row still open — otherwise nothing is written and {result: stale}. Closes only rows still open. Result jsonb {result: ok | forbidden | invalid | stale, id?, deleted?, closed?}. Service role only.';

-- 2) 한 사람 열린 줄 하나 ----------------------------------------------------------------------------------------------
do $precheck$
declare
  v_people integer;
begin
  select count(*) into v_people
    from (
      select 1
        from public.employment_type_history h
       where h.effective_to is null
       group by h.organization_id, h.user_id
      having count(*) > 1
    ) d;
  if v_people > 0 then
    raise exception 'j6b_open_rows_overlap: % member(s) already have more than one open employment_type_history row — fix the data first (see docs 07, 0-J J6b check query), nothing was changed', v_people
      using errcode = 'P0001';
  end if;
end;
$precheck$;

create unique index if not exists employment_type_history_one_open_idx
  on public.employment_type_history (organization_id, user_id)
  where effective_to is null;

comment on index public.employment_type_history_one_open_idx is
  '0-J J6b: at most one open (effective_to null) employment type row per member. apply_employment_type_change keeps this under the join advisory lock; the index is the last wall for direct service-key writes.';

-- 3) has_capability — anon 실행 회수 ------------------------------------------------------------------------------------
revoke execute on function public.has_capability(uuid, uuid, text) from public, anon;
grant execute on function public.has_capability(uuid, uuid, text) to authenticated, service_role;

-- 4) organizations — authenticated UPDATE 회수 -------------------------------------------------------------------------
revoke update on public.organizations from authenticated;
