-- 알바 급여 점검 수정 (2026-12-02) — docs/product/40-part-time-payroll-workflow.md §4-3 · §4-4 · §6 · docs/engineering/05-rls-permissions.md 「알바 급여 점검 수정(2026-12-02)」
--
-- 왜. 급여 표들은 RLS 만 켜고 정책이 없어 서버(service_role)만 쓴다. 하지만 상태 확인과 쓰기가 서로 다른 요청이라
-- 그 사이에 회차 상태가 바뀌면 잠긴 달에 손 입력이 들어가거나(결재 요청 직후 저장), 지급 체크가 생긴 뒤 결재가
-- 되돌려지는 틈이 있었다. 이 파일은 그 확인 + 쓰기를 한 거래 · 한 행 잠금으로 묶는다.
--
-- 1) payroll_write_month_inputs — 손 입력 · 「지난달 값 가져오기」 · 그 되돌리기. 회차 줄을 FOR SHARE 로 잠그고 '준비 중' 일 때만 쓴다.
-- 2) payroll_set_payment_check — 지급 체크 한 칸. 회차 줄을 FOR SHARE 로 잠그고 '지급 중' · '지급 완료' 일 때만 쓴다.
-- 3) payroll_round_rollback — 사장 결재 되돌리기 · 지급 중 되돌리기. 회차 줄을 FOR UPDATE 로 잠근 뒤 지급 체크가 하나라도 있으면 막는다.
--    (FOR SHARE 를 쥔 쓰기가 끝날 때까지 기다린 뒤, 다음 문장에서 체크를 다시 본다 — 같은 문장의 하위 질의는 기다리는 동안
--    들어온 줄을 못 볼 수 있어 문장을 나눈다.)
-- 4) member_bank_accounts.pending_changed_by — 확인 대기 계좌를 바꾼 사람. 바꾼 사람은 스스로 확인하지 못한다(서버 액션).
--    예전 확인 대기 줄(모두 본인 변경)은 바꾼 사람 = 본인으로 채운다.
-- 5) 급여 표 8개 — anon · authenticated 의 표 권한을 모두 회수(정책이 없어 지금도 못 읽지만 TRUNCATE · REFERENCES · TRIGGER 가 남아 있었다).
--    예전 근태 표 11개(202606170001) — authenticated 의 쓰기 · truncate 회수, 읽기(정책 · 실시간)는 그대로. anon 은 모두 회수.
--
-- 6) payroll_month_inputs_version · payroll_request_approval — 결재 요청. 회차 줄을 FOR UPDATE 로 잠근 뒤 손 입력 판이
--    계산할 때 읽은 판과 같을 때만 스냅샷을 쓴다(다르면 'stale' — 계산 뒤 들어온 손 입력이 빠진 숫자를 굳히지 않게).
-- 7) payroll_bank_save · payroll_bank_confirm — 계좌 쓰기와 바뀐 기록 한 줄을 한 거래로(기록 없는 변경을 남기지 않게).
--
-- 함수는 모두 SECURITY DEFINER · search_path = public · 실행은 service_role 만. 권한 검사(누가 부를 수 있나)는 서버 액션이 먼저 한다.
--
-- 배포 순서: 이 마이그레이션을 **먼저** 적용하고 앱을 배포한다. 새 앱은 새 함수 · 새 칸을 부르므로 마이그레이션 없이 나가면
-- 손 입력 저장 · 지급 체크 · 결재 요청 · 결재 되돌리기 · 계좌 저장 · 확인이 「오류」로 막힌다. 마이그레이션만 먼저 들어간 동안 옛 앱은 그대로 돈다
-- (새 함수를 안 부르고, 새 칸은 비어 있어도 되고, 회수한 권한은 옛 앱도 쓰지 않는다).
--
-- 여러 번 돌려도 같다.

begin;

-- 4) 계좌 — 확인 대기를 만든 사람 -----------------------------------------------------------------------------------
alter table public.member_bank_accounts
  add column if not exists pending_changed_by uuid references public.profiles(id) on delete set null;

comment on column public.member_bank_accounts.pending_changed_by is
  '확인 대기(pending) 계좌를 바꾼 사람 — 본인 또는 관리자. 이 사람은 그 변경을 스스로 확인하지 못한다. 202612020101 · docs/product/39 §3-A';

-- 고치기 전의 확인 대기 줄은 모두 본인 변경이었다(예전엔 관리자 저장 = 바로 확인) — 바꾼 사람 = 본인으로 채운다.
update public.member_bank_accounts set pending_changed_by = user_id
where pending and pending_changed_by is null;

-- 배포 틈(마이그레이션 → 앱) 동안 옛 앱이 확인 대기 줄을 써도 바꾼 사람 칸이 비지 않게 — 쓴 사람(updated_by), 없으면 본인.
create or replace function public.member_bank_accounts_fill_pending_changed_by()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.pending and new.pending_changed_by is null then
    new.pending_changed_by := coalesce(new.updated_by, new.user_id);
  end if;
  return new;
end;
$$;

comment on function public.member_bank_accounts_fill_pending_changed_by() is
  '확인 대기 계좌의 바꾼 사람 칸을 채운다(옛 앱 쓰기 대비). 202612020101';

revoke all on function public.member_bank_accounts_fill_pending_changed_by() from public, anon, authenticated;

drop trigger if exists member_bank_accounts_fill_pending_changed_by on public.member_bank_accounts;
create trigger member_bank_accounts_fill_pending_changed_by
  before insert or update on public.member_bank_accounts
  for each row execute function public.member_bank_accounts_fill_pending_changed_by();

-- 1) 손 입력 쓰기 ------------------------------------------------------------------------------------------------------
-- p_rows = [{ "user_id": uuid, "patch": { 칸 이름: 값, … } }, …]. 패치에 있는 칸만 바꾸고, 새 줄의 빠진 칸은 표 기본값.
-- 회차 줄이 없으면 '준비 중' 으로 먼저 만든다 — 그래야 동시에 들어온 결재 요청과 같은 줄을 두고 잠근다.
create or replace function public.payroll_write_month_inputs(
  p_org uuid,
  p_month date,
  p_actor uuid,
  p_rows jsonb
)
returns setof public.payroll_month_inputs
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_row jsonb;
  v_user uuid;
  v_patch jsonb;
begin
  if p_org is null or p_month is null or p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'invalid' using errcode = '22023';
  end if;

  insert into public.payroll_month_approvals (organization_id, target_month, status)
  values (p_org, p_month, 'preparing')
  on conflict (organization_id, target_month) do nothing;

  select a.status into v_status
  from public.payroll_month_approvals a
  where a.organization_id = p_org and a.target_month = p_month
  for share;

  if v_status is distinct from 'preparing' then
    raise exception 'payroll_locked' using errcode = 'P0001';
  end if;

  for v_row in select value from jsonb_array_elements(p_rows)
  loop
    v_user := (v_row->>'user_id')::uuid;
    v_patch := coalesce(v_row->'patch', '{}'::jsonb);
    if v_user is null or jsonb_typeof(v_patch) <> 'object' then
      raise exception 'invalid' using errcode = '22023';
    end if;

    return query
    insert into public.payroll_month_inputs as t (
      organization_id, user_id, target_month,
      overtime, weekend, special,
      prev_adjustment, prev_adjustment_kind, prev_adjustment_month,
      year_end_adjustment,
      withholding_override, withholding_override_reason,
      employment_insurance_override, memo, payment_method_override,
      updated_by, updated_at
    )
    values (
      p_org, v_user, p_month,
      coalesce((v_patch->>'overtime')::int, 0),
      coalesce((v_patch->>'weekend')::int, 0),
      coalesce((v_patch->>'special')::int, 0),
      coalesce((v_patch->>'prev_adjustment')::int, 0),
      coalesce(v_patch->>'prev_adjustment_kind', 'taxable'),
      (v_patch->>'prev_adjustment_month')::date,
      coalesce((v_patch->>'year_end_adjustment')::int, 0),
      (v_patch->>'withholding_override')::int,
      v_patch->>'withholding_override_reason',
      (v_patch->>'employment_insurance_override')::int,
      v_patch->>'memo',
      v_patch->>'payment_method_override',
      p_actor, now()
    )
    on conflict (organization_id, user_id, target_month) do update set
      overtime = case when v_patch ? 'overtime' then (v_patch->>'overtime')::int else t.overtime end,
      weekend = case when v_patch ? 'weekend' then (v_patch->>'weekend')::int else t.weekend end,
      special = case when v_patch ? 'special' then (v_patch->>'special')::int else t.special end,
      prev_adjustment = case when v_patch ? 'prev_adjustment' then (v_patch->>'prev_adjustment')::int else t.prev_adjustment end,
      prev_adjustment_kind = case when v_patch ? 'prev_adjustment_kind' then v_patch->>'prev_adjustment_kind' else t.prev_adjustment_kind end,
      prev_adjustment_month = case when v_patch ? 'prev_adjustment_month' then (v_patch->>'prev_adjustment_month')::date else t.prev_adjustment_month end,
      year_end_adjustment = case when v_patch ? 'year_end_adjustment' then (v_patch->>'year_end_adjustment')::int else t.year_end_adjustment end,
      withholding_override = case when v_patch ? 'withholding_override' then (v_patch->>'withholding_override')::int else t.withholding_override end,
      withholding_override_reason = case when v_patch ? 'withholding_override_reason' then v_patch->>'withholding_override_reason' else t.withholding_override_reason end,
      employment_insurance_override = case when v_patch ? 'employment_insurance_override' then (v_patch->>'employment_insurance_override')::int else t.employment_insurance_override end,
      memo = case when v_patch ? 'memo' then v_patch->>'memo' else t.memo end,
      payment_method_override = case when v_patch ? 'payment_method_override' then v_patch->>'payment_method_override' else t.payment_method_override end,
      updated_by = p_actor,
      updated_at = now()
    returning t.*;
  end loop;
end
$$;

comment on function public.payroll_write_month_inputs(uuid, date, uuid, jsonb) is
  '알바 급여 손 입력 쓰기 — 회차가 준비 중일 때만(회차 줄 FOR SHARE). 아니면 payroll_locked. 202612020101 · docs/product/40 §4-2';

revoke all on function public.payroll_write_month_inputs(uuid, date, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.payroll_write_month_inputs(uuid, date, uuid, jsonb) to service_role;

-- 2) 지급 체크 한 칸 ----------------------------------------------------------------------------------------------------
-- p_kind = envelope | received | transfer. p_on = 켬/끔. 결과: 'ok' | 'not_paying' | 'order'.
-- 순서 규칙(봉투 → 본인 확인)은 표의 check 제약이 지키고, 어기면 'order' 로 돌려준다.
create or replace function public.payroll_set_payment_check(
  p_org uuid,
  p_month date,
  p_user uuid,
  p_kind text,
  p_on boolean,
  p_actor uuid
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_by uuid := case when p_on then p_actor else null end;
  v_at timestamptz := case when p_on then now() else null end;
begin
  if p_kind is null or p_kind not in ('envelope', 'received', 'transfer') or p_on is null or p_user is null then
    raise exception 'invalid' using errcode = '22023';
  end if;

  select a.status into v_status
  from public.payroll_month_approvals a
  where a.organization_id = p_org and a.target_month = p_month
  for share;

  if v_status is null or v_status not in ('paying', 'paid') then
    return 'not_paying';
  end if;

  -- 빈 줄을 먼저 만들고 그 줄을 고친다 — INSERT … ON CONFLICT 는 새 줄 값으로 check 제약을 먼저 보므로
  -- 「봉투 있음 + 본인 확인 켬」도 새 줄(봉투 없음) 기준으로 막혀 버린다.
  insert into public.payroll_payment_checks (organization_id, user_id, target_month)
  values (p_org, p_user, p_month)
  on conflict (organization_id, user_id, target_month) do nothing;

  begin
    update public.payroll_payment_checks c set
      envelope_by = case when p_kind = 'envelope' then v_by else c.envelope_by end,
      envelope_at = case when p_kind = 'envelope' then v_at else c.envelope_at end,
      received_by = case when p_kind = 'received' then v_by else c.received_by end,
      received_at = case when p_kind = 'received' then v_at else c.received_at end,
      transferred_by = case when p_kind = 'transfer' then v_by else c.transferred_by end,
      transferred_at = case when p_kind = 'transfer' then v_at else c.transferred_at end,
      updated_at = now()
    where c.organization_id = p_org and c.user_id = p_user and c.target_month = p_month;
  exception when check_violation then
    return 'order';
  end;

  return 'ok';
end
$$;

comment on function public.payroll_set_payment_check(uuid, date, uuid, text, boolean, uuid) is
  '알바 급여 지급 체크 한 칸 — 회차가 지급 중 · 지급 완료일 때만(회차 줄 FOR SHARE). 202612020101 · docs/product/40 §4-4';

revoke all on function public.payroll_set_payment_check(uuid, date, uuid, text, boolean, uuid) from public, anon, authenticated;
grant execute on function public.payroll_set_payment_check(uuid, date, uuid, text, boolean, uuid) to service_role;

-- 3) 되돌리기 (지급 체크가 없을 때만) ----------------------------------------------------------------------------------
-- p_to = 'preparing'          : 지급 중 되돌리기 · 돌려보내기 — 스냅샷 · 결재를 모두 버린다.
-- p_to = 'approval_president' : 사장 결재 되돌리기 — p_from 은 'paying', 사장 결재자 = p_actor 일 때만.
-- 결과: 'ok' | 'conflict'(상태가 이미 바뀜 · 결재자가 아님) | 'has_checks'(지급 체크가 하나라도 있음).
create or replace function public.payroll_round_rollback(
  p_org uuid,
  p_month date,
  p_from text,
  p_to text,
  p_actor uuid default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_president uuid;
begin
  if p_to is null or p_to not in ('preparing', 'approval_president') then
    raise exception 'invalid' using errcode = '22023';
  end if;

  select a.status, a.president_approved_by into v_status, v_president
  from public.payroll_month_approvals a
  where a.organization_id = p_org and a.target_month = p_month
  for update;

  if v_status is null or v_status is distinct from p_from then
    return 'conflict';
  end if;
  if p_to = 'approval_president' and (p_from <> 'paying' or v_president is distinct from p_actor) then
    return 'conflict';
  end if;

  -- 줄을 잠근 뒤의 새 문장 — 잠금을 기다리는 동안 들어온 지급 체크도 본다.
  if exists (
    select 1 from public.payroll_payment_checks c
    where c.organization_id = p_org and c.target_month = p_month
      and (c.envelope_at is not null or c.received_at is not null or c.transferred_at is not null)
  ) then
    return 'has_checks';
  end if;

  if p_to = 'preparing' then
    update public.payroll_month_approvals set
      status = 'preparing',
      snapshot = null,
      requested_by = null,
      requested_at = null,
      senmu_approver_id = null,
      president_approver_id = null,
      senmu_approved_by = null,
      senmu_approved_at = null,
      president_approved_by = null,
      president_approved_at = null,
      paid_at = null,
      sent_by = null,
      sent_at = null,
      updated_at = now()
    where organization_id = p_org and target_month = p_month;
  else
    update public.payroll_month_approvals set
      status = 'approval_president',
      president_approved_by = null,
      president_approved_at = null,
      updated_at = now()
    where organization_id = p_org and target_month = p_month;
  end if;

  return 'ok';
end
$$;

comment on function public.payroll_round_rollback(uuid, date, text, text, uuid) is
  '알바 급여 회차 되돌리기 — 회차 줄 FOR UPDATE 뒤 지급 체크가 없을 때만. 202612020101 · docs/product/40 §4-3';

revoke all on function public.payroll_round_rollback(uuid, date, text, text, uuid) from public, anon, authenticated;
grant execute on function public.payroll_round_rollback(uuid, date, text, text, uuid) to service_role;

-- 6) 결재 요청 — 손 입력 판 + 요청 전환을 한 거래로 ---------------------------------------------------------------------
-- 판(version) = 그 달 손 입력 줄들의 (사람, 고친 시각) 해시. 서버 액션이 **계산용으로 읽기 전에** 판을 받아 두고,
-- 요청 함수가 회차 줄을 FOR UPDATE 로 잠근 뒤(진행 중인 손 입력 쓰기가 끝날 때까지 기다림) 새 문장에서 다시 셈해 비교한다.
-- 시각 비교(updated_at > 읽기 시작 시각)는 쓰는 거래가 읽기 전에 시작해 읽은 뒤에 커밋되면 놓치므로 판을 쓴다.
-- 「지난달 값 가져오기」 · 그 되돌리기도 payroll_write_month_inputs 로 같은 줄을 고치므로 같은 판에 잡힌다.
create or replace function public.payroll_month_inputs_version(
  p_org uuid,
  p_month date
)
returns text
language sql
stable
security definer
set search_path = public
as $$
  -- 계산에 들어가는 손 입력 · 사람별 설정(지급 방식 · 원천세 구분 · 부양 · 고용보험) · 시급 이력. 줄 수 · 지운 줄도 지문을 바꾼다.
  select md5(
    'i=' || coalesce((
      select string_agg(i.user_id::text || ':' || extract(epoch from i.updated_at)::text, ',' order by i.user_id)
      from public.payroll_month_inputs i
      where i.organization_id = p_org and i.target_month = p_month), '')
    || '|s=' || coalesce((
      select string_agg(s.user_id::text || ':' || extract(epoch from s.updated_at)::text, ',' order by s.user_id)
      from public.payroll_member_settings s
      where s.organization_id = p_org), '')
    || '|h=' || coalesce((
      select string_agg(h.id::text || ':' || h.hourly_rate::text || ':' || h.effective_from::text || ':' || coalesce(h.effective_to::text, '-'),
                        ',' order by h.id)
      from public.hourly_rate_history h
      where h.organization_id = p_org), '')
  )
$$;

comment on function public.payroll_month_inputs_version(uuid, date) is
  '알바 급여 손 입력 판(사람 · 고친 시각 해시) — 결재 요청 경합 확인용. 202612020101 · docs/product/40 §4-3';

revoke all on function public.payroll_month_inputs_version(uuid, date) from public, anon, authenticated;
grant execute on function public.payroll_month_inputs_version(uuid, date) to service_role;

-- 결과: 'ok' | 'conflict'(준비 중이 아님) | 'stale'(판이 바뀜 — 다시 확인하고 요청).
-- 숫자 계산 · 스냅샷 만들기는 서버 액션이 한다(그대로). 이 함수는 상태 확인 · 판 비교 · 지난 지급 체크 지우기 · 쓰기만.
create or replace function public.payroll_request_approval(
  p_org uuid,
  p_month date,
  p_actor uuid,
  p_inputs_version text,
  p_status text,
  p_snapshot jsonb,
  p_requested_at timestamptz,
  p_senmu_approver uuid,
  p_president_approver uuid
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
begin
  if p_org is null or p_month is null or p_actor is null or p_inputs_version is null
    or p_status is null or p_status not in ('approval_senmu', 'approval_president')
    or p_snapshot is null or p_president_approver is null or p_requested_at is null
    or (p_status = 'approval_senmu') <> (p_senmu_approver is not null) then
    raise exception 'invalid' using errcode = '22023';
  end if;

  insert into public.payroll_month_approvals (organization_id, target_month, status)
  values (p_org, p_month, 'preparing')
  on conflict (organization_id, target_month) do nothing;

  select a.status into v_status
  from public.payroll_month_approvals a
  where a.organization_id = p_org and a.target_month = p_month
  for update;

  if v_status is distinct from 'preparing' then
    return 'conflict';
  end if;

  -- 잠금 뒤의 새 문장 — 기다리는 동안 커밋된 손 입력도 본다.
  if public.payroll_month_inputs_version(p_org, p_month) is distinct from p_inputs_version then
    return 'stale';
  end if;

  -- 지난 회차의 지급 체크(돌려보내기 뒤 다시 요청) — 같은 거래에서 지운다.
  delete from public.payroll_payment_checks
  where organization_id = p_org and target_month = p_month;

  update public.payroll_month_approvals set
    status = p_status,
    snapshot = p_snapshot,
    requested_by = p_actor,
    requested_at = p_requested_at,
    senmu_approver_id = p_senmu_approver,
    president_approver_id = p_president_approver,
    senmu_approved_by = null,
    senmu_approved_at = null,
    president_approved_by = null,
    president_approved_at = null,
    paid_at = null,
    sent_by = null,
    sent_at = null,
    updated_at = now()
  where organization_id = p_org and target_month = p_month;

  return 'ok';
end
$$;

comment on function public.payroll_request_approval(uuid, date, uuid, text, text, jsonb, timestamptz, uuid, uuid) is
  '알바 급여 결재 요청 — 회차 줄 FOR UPDATE 뒤 준비 중 · 손 입력 판이 같을 때만 스냅샷을 쓴다(conflict · stale). 202612020101 · docs/product/40 §4-3';

revoke all on function public.payroll_request_approval(uuid, date, uuid, text, text, jsonb, timestamptz, uuid, uuid) from public, anon, authenticated;
grant execute on function public.payroll_request_approval(uuid, date, uuid, text, text, jsonb, timestamptz, uuid, uuid) to service_role;

-- 7) 계좌 저장 · 확인 + 바뀐 기록을 한 거래로 ---------------------------------------------------------------------------
-- 예전엔 계좌를 쓰고 기록을 따로 넣어, 기록만 실패하면 「기록 없는 계좌 변경」이 남았다. 이제 둘 중 하나라도 실패하면 모두 되돌린다.
-- 확인 대기 여부(p_pending) · 기록 칸(p_history)은 서버 액션이 셈한다(그대로). p_account = 다섯 칸.
create or replace function public.payroll_bank_save(
  p_org uuid,
  p_user uuid,
  p_actor uuid,
  p_account jsonb,
  p_pending boolean,
  p_history jsonb
)
returns setof public.member_bank_accounts
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_org is null or p_user is null or p_actor is null or p_pending is null
    or p_account is null or jsonb_typeof(p_account) <> 'object'
    or p_history is null or jsonb_typeof(p_history) <> 'object' then
    raise exception 'invalid' using errcode = '22023';
  end if;

  return query
  insert into public.member_bank_accounts as b (
    organization_id, user_id, bank_name, branch_name, account_type, account_number, holder_kana,
    pending, pending_changed_by, updated_by, updated_at
  )
  values (
    p_org, p_user,
    p_account->>'bank_name', p_account->>'branch_name', p_account->>'account_type',
    p_account->>'account_number', p_account->>'holder_kana',
    p_pending, case when p_pending then p_actor else null end, p_actor, now()
  )
  on conflict (organization_id, user_id) do update set
    bank_name = excluded.bank_name,
    branch_name = excluded.branch_name,
    account_type = excluded.account_type,
    account_number = excluded.account_number,
    holder_kana = excluded.holder_kana,
    pending = excluded.pending,
    pending_changed_by = excluded.pending_changed_by,
    updated_by = excluded.updated_by,
    updated_at = excluded.updated_at
  returning b.*;

  insert into public.member_bank_account_changes (
    organization_id, user_id, kind, by_self, changed_by, prev_bank_name, prev_last4, new_bank_name, new_last4
  )
  values (
    p_org, p_user,
    p_history->>'kind',
    coalesce((p_history->>'by_self')::boolean, false),
    p_actor,
    p_history->>'prev_bank_name', p_history->>'prev_last4',
    p_history->>'new_bank_name', p_history->>'new_last4'
  );
end
$$;

comment on function public.payroll_bank_save(uuid, uuid, uuid, jsonb, boolean, jsonb) is
  '급여 계좌 저장 + 바뀐 기록 한 줄을 한 거래로. 202612020101 · docs/product/39 §3-A · 40 §2';

revoke all on function public.payroll_bank_save(uuid, uuid, uuid, jsonb, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.payroll_bank_save(uuid, uuid, uuid, jsonb, boolean, jsonb) to service_role;

-- 확인 — 화면을 연 때의 다섯 칸 · 바꾼 사람(p_expect)이 지금도 같고 확인 대기일 때만. 아니면 빈 결과(아무것도 안 바꿈).
create or replace function public.payroll_bank_confirm(
  p_org uuid,
  p_user uuid,
  p_actor uuid,
  p_expect jsonb
)
returns setof public.member_bank_accounts
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.member_bank_accounts;
begin
  if p_org is null or p_user is null or p_actor is null or p_expect is null or jsonb_typeof(p_expect) <> 'object' then
    raise exception 'invalid' using errcode = '22023';
  end if;

  update public.member_bank_accounts b set
    pending = false,
    confirmed_bank_name = b.bank_name,
    confirmed_branch_name = b.branch_name,
    confirmed_account_type = b.account_type,
    confirmed_account_number = b.account_number,
    confirmed_holder_kana = b.holder_kana,
    confirmed_by = p_actor,
    confirmed_at = now(),
    pending_changed_by = null
  where b.organization_id = p_org and b.user_id = p_user
    and b.pending
    and b.bank_name = p_expect->>'bank_name'
    and b.branch_name = p_expect->>'branch_name'
    and b.account_type = p_expect->>'account_type'
    and b.account_number = p_expect->>'account_number'
    and b.holder_kana = p_expect->>'holder_kana'
    and b.pending_changed_by is not distinct from (p_expect->>'pending_changed_by')::uuid
  returning b.* into v_row;

  if not found then
    return;
  end if;

  insert into public.member_bank_account_changes (
    organization_id, user_id, kind, by_self, changed_by, new_bank_name, new_last4
  )
  values (p_org, p_user, 'confirmed', false, p_actor, v_row.bank_name, right(v_row.account_number, 4));

  return next v_row;
end
$$;

comment on function public.payroll_bank_confirm(uuid, uuid, uuid, jsonb) is
  '급여 계좌 확인 + 기록 한 줄을 한 거래로 — 연 화면의 값 · 바꾼 사람이 그대로이고 확인 대기일 때만. 202612020101 · docs/product/39 §3-A · 40 §2';

revoke all on function public.payroll_bank_confirm(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.payroll_bank_confirm(uuid, uuid, uuid, jsonb) to service_role;

-- 5) 표 권한 회수 -----------------------------------------------------------------------------------------------------
-- 급여 표 8개 — 정책이 없어 지금도 행은 못 읽지만, 기본 권한으로 받은 TRUNCATE · REFERENCES · TRIGGER 까지 모두 회수한다.
revoke all on table
  public.payroll_month_approvals,
  public.payroll_month_approval_events,
  public.payroll_payment_checks,
  public.payroll_month_inputs,
  public.payroll_member_settings,
  public.org_payroll_settings,
  public.member_bank_accounts,
  public.member_bank_account_changes
from anon, authenticated;

-- 예전 근태 표 11개 — 쓰기는 모두 서버(service_role)를 거친다. anon 은 모두, authenticated 는 쓰기 · truncate 만 회수.
-- 읽기(select)는 남긴다 — 본인 · 급여 열람 권한 정책과 실시간 구독이 쓴다.
revoke all on table
  public.attendance_sites,
  public.attendance_qr_tokens,
  public.attendance_sessions,
  public.attendance_breaks,
  public.attendance_attempt_logs,
  public.attendance_correction_requests,
  public.attendance_session_audits,
  public.employment_type_history,
  public.hourly_rate_history,
  public.attendance_month_snapshots,
  public.attendance_export_logs
from anon;

revoke insert, update, delete, truncate, references, trigger on table
  public.attendance_sites,
  public.attendance_qr_tokens,
  public.attendance_sessions,
  public.attendance_breaks,
  public.attendance_attempt_logs,
  public.attendance_correction_requests,
  public.attendance_session_audits,
  public.employment_type_history,
  public.hourly_rate_history,
  public.attendance_month_snapshots,
  public.attendance_export_logs
from authenticated;

commit;
