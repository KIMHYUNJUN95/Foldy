-- 0-J J6b (DB) 되돌리기 — **사고 때만**, 한 거래로. 운영에서는 사용자 확인 뒤 대시보드로만.
-- 202612220104_j6b_cleanup.sql 이 한 것을 되돌린다:
--   apply_employment_type_change ← 202612220101(J5) 정의(잠금 · 열린 줄 다시 보기 없음 — 'stale' · 멤버 아님 'invalid' 판정 없음)
--   employment_type_history_one_open_idx 지움
--   has_capability anon 실행은 되돌리지 않음(운영은 원래 없었다 — 다시 주면 R-J5 노출이 열린다. 로컬도 같게)
--   organizations authenticated UPDATE 다시 줌(정책이 없어 0행 — J4 뒤 상태)
-- 앱은 되돌릴 필요 없음(서명 · 결과 값 그대로, 앱은 'stale' 을 「ok 아님 = 오류」로 받았을 뿐). 데이터는 바뀌지 않는다.

begin;
set local lock_timeout = '5s';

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
begin
  if p_actor_user_id is null or p_organization_id is null or p_user_id is null then
    return jsonb_build_object('result', 'invalid');
  end if;
  if p_employment_type is not null and p_effective_from is null then
    return jsonb_build_object('result', 'invalid');
  end if;
  if coalesce(cardinality(p_close_ids), 0) > 0 and p_close_to is null then
    return jsonb_build_object('result', 'invalid');
  end if;
  if not public.can_change_employment_type(p_organization_id, p_actor_user_id) then
    return jsonb_build_object('result', 'forbidden');
  end if;

  perform set_config('foldy.employment_actor', p_actor_user_id::text, true);

  if coalesce(cardinality(p_delete_ids), 0) > 0 then
    delete from public.employment_type_history h
     where h.id = any (p_delete_ids)
       and h.organization_id = p_organization_id
       and h.user_id = p_user_id;
    get diagnostics v_deleted = row_count;
  end if;

  if coalesce(cardinality(p_close_ids), 0) > 0 then
    update public.employment_type_history h
       set effective_to = p_close_to
     where h.id = any (p_close_ids)
       and h.organization_id = p_organization_id
       and h.user_id = p_user_id;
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
  '0-J J5 decision 5: one-transaction employment type change as p_actor_user_id (must be an admin of the org). Service role only.';

drop index if exists public.employment_type_history_one_open_idx;

-- has_capability anon 실행은 다시 주지 않는다(J6b 리뷰): 운영은 0104 전에도 없었고, 다시 주면 R-J5 노출(로그인 없이 남의 멤버십 · 권한 묻기)이
-- 다시 열린다. 로컬도 같은 상태로 둔다 — 0104 의 anon 회수는 되돌리지 않는다.

grant update on public.organizations to authenticated;

commit;
