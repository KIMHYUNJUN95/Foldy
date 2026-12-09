-- 0-G G2 1/7 — 운영자(platform_admins) 통과를 DB 함수에서 뺀다 (2026-12-09).
-- 근거: docs/engineering/17-appendix/17e-0G.md §3(G-D1) · §5 · §6 G2 · R-G7.
--
-- 바뀌는 것
--   1) has_capability: 「운영자면 platform_bypass 키 전부 통과」 갈래를 지운다. 대신 G-D1 —
--      활성 운영자(platform_admins.is_active) **이면서 그 회사 활성 멤버**면 모든 키 참(역할 · 개인 거부와 무관).
--      운영자라도 멤버가 아닌 회사에서는 다른 사람과 똑같이 거짓(비상 접근은 G3 에서 has_platform_access 로).
--      운영자 개인 부여 예외(멤버 아니어도 grant 인정)도 지운다 — 부여는 활성 멤버에게만.
--   2) capability_policies.platform_bypass 를 모두 false, 기본값 false(이제 has_capability 가 읽지 않는 칸 — 지우는 건 G5).
--   3) 도우미 4개(can_view_payroll · can_manage_attendance_payroll · is_leave_approver · can_manage_transport) ·
--      처리 트리거 4개(발주 처리 · 발주 등록 · 수리 처리 · 분실물 처리)에서 is_platform_admin() 갈래를 지운다.
--   4) read_profile: 「운영자면 누구 프로필이든」 → 본인 + 같은 회사 활성 멤버만(profiles SELECT 정책과 같은 규칙).
--   5) selected_organization_ids: 머리말로 고른 회사가 내 소속이 아니면 운영자라도 빈 배열(닫힘). 머리말 없음 = 내 소속 전부.
--   6) 0-F 「org selected: *」 RESTRICTIVE 15개에서 「운영자 + 머리말 없음 = 통과」 갈래를 지운다(R-G7).
-- 서명 · 반환형 · 권한(GRANT)은 그대로(create or replace 는 기존 ACL 을 유지한다). database.ts 바뀔 것 없음.
--
-- 되돌리기: 새 마이그레이션으로 202612080401(has_capability) · 202612080201(selected_organization_ids) ·
--   202612080202(RESTRICTIVE 15) 의 정의를 다시 만들고 platform_bypass 를 원래 값으로 되돌린다(G1 이 넣은 키는 true).

begin;
set local lock_timeout = '5s';

-- 1) has_capability ----------------------------------------------------------------------------------
create or replace function public.has_capability(
  target_organization_id uuid,
  target_user_id uuid,
  target_capability text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  with me as (
    select
      exists (
        select 1 from public.platform_admins pa
        where pa.user_id = target_user_id and pa.is_active = true
      ) as is_platform,
      (
        select m.role from public.memberships m
        where m.organization_id = target_organization_id
          and m.user_id = target_user_id
          and m.status = 'active'
        limit 1
      ) as role
  ),
  effects as (
    select
      bool_or(o.effect = 'grant') as granted,
      bool_or(o.effect = 'deny') as denied
    from public.membership_permission_overrides o
    where o.organization_id = target_organization_id
      and o.user_id = target_user_id
      and o.permission_key = target_capability
      and o.revoked_at is null
      and (o.expires_at is null or o.expires_at > now())
  )
  select
    -- 로그인 사용자는 자기 자신만 물을 수 있다(서비스 롤 · SQL 직접 실행은 auth.uid() 가 null).
    (auth.uid() is null or target_user_id = auth.uid())
    and (
      -- G-D1: 활성 운영자 + 이 회사 활성 멤버 = 모든 키.
      (coalesce((select is_platform from me), false) and (select role from me) is not null)
      or (
        not (
          coalesce((select denied from effects), false)
          and coalesce((select role from me), 'staff'::public.organization_role)
              not in ('owner', 'senior_managing_director')
        )
        and (
          -- 개인 부여는 이 회사 활성 멤버일 때만.
          (coalesce((select granted from effects), false) and (select role from me) is not null)
          or exists (
            select 1 from public.capability_roles cr
            where cr.capability = target_capability
              and (
                cr.role = (select role from me)
                or ((select role from me) = 'senior_managing_director' and cr.role = 'owner')
              )
          )
        )
      )
    );
$function$;

-- 2) platform_bypass 는 더 이상 쓰지 않는다 -----------------------------------------------------------
update public.capability_policies set platform_bypass = false where platform_bypass is distinct from false;
alter table public.capability_policies alter column platform_bypass set default false;

-- 3) 도우미 4개 ---------------------------------------------------------------------------------------
create or replace function public.can_view_payroll(target_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $function$
  -- 금액이 든 표(시급 · 고용형태 · 월 마감 · 추가수당) 읽기 — 근태 관리만으로는 안 열린다.
  select public.has_capability(target_organization_id, auth.uid(), 'payroll.view')
    or public.has_capability(target_organization_id, auth.uid(), 'payroll.manage')
    or public.has_capability(target_organization_id, auth.uid(), 'wages.manage');
$function$;

create or replace function public.can_manage_attendance_payroll(target_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $function$
  -- 근태 표(출퇴근 · 휴게 · 정정 · 변경 기록 · QR · 시도 기록) 읽기 — 근태 관리 또는 급여 보기.
  select public.has_capability(target_organization_id, auth.uid(), 'attendance.manage')
    or public.has_capability(target_organization_id, auth.uid(), 'payroll.view');
$function$;

create or replace function public.is_leave_approver(target_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $function$
  select public.has_capability(target_organization_id, auth.uid(), 'leave.approve');
$function$;

create or replace function public.can_manage_transport(target_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $function$
  select public.has_capability(target_organization_id, auth.uid(), 'transport.manage');
$function$;

-- 4) 처리 트리거 4개 (본문은 그대로, 운영자 갈래만 뺌) -------------------------------------------------
create or replace function public.enforce_order_request_processing()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if (select auth.uid()) is null then
    return new;
  end if;

  if new.organization_id is distinct from old.organization_id
     or new.reported_by_user_id is distinct from old.reported_by_user_id then
    raise exception 'order request ownership cannot change' using errcode = '42501';
  end if;

  if (new.status is distinct from old.status
      or new.delivery_date is distinct from old.delivery_date
      or new.delivery_start_date is distinct from old.delivery_start_date
      or new.delivery_end_date is distinct from old.delivery_end_date
      or new.admin_memo is distinct from old.admin_memo)
     and not (
       public.has_capability(old.organization_id, (select auth.uid()), 'order_processor')
     ) then
    raise exception 'order request processing is office-level only' using errcode = '42501';
  end if;

  return new;
end;
$function$;

create or replace function public.enforce_order_request_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if (select auth.uid()) is null then
    return new;
  end if;
  if public.has_capability(new.organization_id, (select auth.uid()), 'order_processor') then
    return new;
  end if;
  if new.status is distinct from 'requested'::public.order_request_status
     or new.delivery_date is not null
     or new.delivery_start_date is not null
     or new.delivery_end_date is not null
     or new.admin_memo is not null then
    raise exception 'order request must start as requested with empty processing fields' using errcode = '42501';
  end if;
  return new;
end;
$function$;

create or replace function public.enforce_maintenance_report_processing()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_org uuid := case when tg_op = 'INSERT' then new.organization_id else old.organization_id end;
  v_handler boolean;
  v_new jsonb;
  v_old jsonb;
begin
  if (select auth.uid()) is null then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and (new.organization_id is distinct from old.organization_id
          or new.reported_by_user_id is distinct from old.reported_by_user_id) then
    raise exception 'maintenance report ownership cannot change' using errcode = '42501';
  end if;

  v_handler := public.has_capability(v_org, (select auth.uid()), 'maintenance_status_change');
  if v_handler then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.status is distinct from 'open'::public.maintenance_status
       or new.completed_at is not null
       or new.completed_by is not null
       or new.completed_by_admin is distinct from false
       or new.resolution_memo is not null
       or coalesce(cardinality(new.resolution_image_urls), 0) > 0 then
      raise exception 'maintenance report must start open with empty processing fields' using errcode = '42501';
    end if;
    return new;
  end if;

  -- 처리 권한 없는 사람(신고자 본인 포함)은 아무 칸도 못 바꾼다(updated_at 은 트리거가 찍는다).
  -- 단, 외래 키 `on delete set null`(청소 기록 · 예약 · 처리자 프로필이 지워질 때)은 지운 사람의 권한으로 이 행을 고치므로 막지 않는다 —
  -- 막으면 청소 기록 되돌리기 같은 남의 화면 동작이 깨진다. 그 칸이 null 로 바뀌는 것만 비교에서 뺀다.
  v_new := to_jsonb(new) - 'updated_at';
  v_old := to_jsonb(old) - 'updated_at';
  if new.cleaning_session_id is null then v_new := v_new - 'cleaning_session_id'; v_old := v_old - 'cleaning_session_id'; end if;
  if new.reservation_id is null then v_new := v_new - 'reservation_id'; v_old := v_old - 'reservation_id'; end if;
  if new.completed_by is null then v_new := v_new - 'completed_by'; v_old := v_old - 'completed_by'; end if;
  if v_new is distinct from v_old then
    raise exception 'maintenance report can only be changed by handlers' using errcode = '42501';
  end if;
  return new;
end;
$function$;

create or replace function public.enforce_lost_item_processing()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_org uuid := case when tg_op = 'INSERT' then new.organization_id else old.organization_id end;
  v_handler boolean;
  v_new jsonb;
  v_old jsonb;
begin
  if (select auth.uid()) is null then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and (new.organization_id is distinct from old.organization_id
          or new.reported_by_user_id is distinct from old.reported_by_user_id) then
    raise exception 'lost item ownership cannot change' using errcode = '42501';
  end if;

  v_handler := public.has_capability(v_org, (select auth.uid()), 'lost_found.handle');
  if v_handler then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.status is distinct from 'registered'::public.lost_item_status
       or new.handled_at is not null
       or new.handled_by is not null
       or new.handled_by_admin is distinct from false
       or new.handling_memo is not null
       or coalesce(cardinality(new.handling_image_urls), 0) > 0
       or new.return_method is not null
       or nullif(new.return_tracking_no, '') is not null
       or new.hold_until is not null
       or new.hold_reason is not null then
      raise exception 'lost item must start registered with empty processing fields' using errcode = '42501';
    end if;
    return new;
  end if;

  -- 외래 키 `on delete set null` 은 막지 않는다(수리와 같은 이유).
  v_new := to_jsonb(new) - 'updated_at';
  v_old := to_jsonb(old) - 'updated_at';
  if new.cleaning_session_id is null then v_new := v_new - 'cleaning_session_id'; v_old := v_old - 'cleaning_session_id'; end if;
  if new.reservation_id is null then v_new := v_new - 'reservation_id'; v_old := v_old - 'reservation_id'; end if;
  if new.handled_by is null then v_new := v_new - 'handled_by'; v_old := v_old - 'handled_by'; end if;
  if v_new is distinct from v_old then
    raise exception 'lost item can only be changed by handlers' using errcode = '42501';
  end if;
  return new;
end;
$function$;

-- 5) read_profile — 본인 + 같은 회사 활성 멤버 ---------------------------------------------------------
create or replace function public.read_profile(target_user_id uuid default null)
returns setof public.profiles
language sql
stable
security definer
set search_path = public
as $function$
  select p.*
  from public.profiles p
  where p.id = coalesce(target_user_id, auth.uid())
    and auth.uid() is not null
    and (
      p.id = auth.uid()
      or exists (
        select 1
        from public.memberships own_membership
        join public.memberships other_membership
          on other_membership.organization_id = own_membership.organization_id
        where own_membership.user_id = auth.uid()
          and own_membership.status = 'active'
          and other_membership.user_id = p.id
          and other_membership.status = 'active'
      )
    );
$function$;

-- 6) selected_organization_ids — 소속 아닌 회사는 운영자라도 닫힘 ------------------------------------------
create or replace function public.selected_organization_ids()
returns uuid[]
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_member uuid[] := public.current_user_active_organization_ids();
  v_raw text := public.selected_organization_header_raw();
  v_org uuid;
begin
  if v_raw is null then
    return v_member;
  end if;

  -- uuid 변환 실패로 예외가 나지 않게 형식부터 본다('{invalid}' 도 여기서 닫힘).
  if v_raw !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return '{}'::uuid[];
  end if;
  v_org := v_raw::uuid;

  if v_org = any (v_member) then
    return array[v_org];
  end if;

  -- 0-G G2: 운영자 예외 없음. 비상 접근 회사는 G3 에서 더한다.
  return '{}'::uuid[];
end;
$function$;

comment on function public.selected_organization_ids() is
  'PMS 0-F 안 C · 0-G G2: 요청 머리말 x-foldy-org 로 고른 회사(내 활성 소속일 때만) 하나, 머리말 없으면 내 활성 소속 전부, 그 밖은 빈 배열. 운영자 예외 없음(G2). 좁히기만 하는 앱 버그 방어.';

-- 7) 0-F RESTRICTIVE 15개 — 「운영자 + 머리말 없음」 갈래 제거 ------------------------------------------
do $do$
declare
  t text;
begin
  foreach t in array array[
    'reservations', 'reservation_internal_notes', 'guest_conversations', 'guest_messages',
    'guest_message_outbox', 'customer_complaints', 'lost_items', 'staff_id_documents',
    'job_applications', 'attendance_sessions', 'attendance_breaks', 'attendance_correction_requests',
    'attendance_month_snapshots', 'attendance_pay_allowances', 'hourly_rate_history'
  ] loop
    execute format('drop policy if exists %I on public.%I', 'org selected: ' || t, t);
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated '
      || 'using (organization_id = any ((select public.selected_organization_ids())::uuid[])) '
      || 'with check (organization_id = any ((select public.selected_organization_ids())::uuid[]))',
      'org selected: ' || t, t
    );
  end loop;
end;
$do$;

commit;
