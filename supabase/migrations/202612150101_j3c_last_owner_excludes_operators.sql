-- 0-J J3c — 「맨 위」 판정을 owner 역할에서 어드민 단계(tier = 'admin')로 (2026-12-10 사용자 결정: 「어드민이 최고 단계, 대표라는 역할은 이제 없다」).
-- 근거: docs/engineering/17-appendix/17f-0J-roles.md §3-0 · §5 「J3c 결과」 · §7 R-J21 · R-J22 · docs/engineering/07-environment-setup.md 「0-J J3c」.
--
-- 하는 것(DB 에 남아 있던 owner 역할 판정 세 곳 — 앱 쪽은 같은 작업에서 단계로 바뀌었다)
--   1) 마지막 어드민 막기 — enforce_last_active_owner() 본문 + 트리거 memberships_enforce_last_owner 다시 만들기.
--      예전(202611110003): 활성 owner 줄이 owner · 활성에서 빠질 때 남은 활성 owner 수가 0 이면 'last_owner'.
--      지금: 활성 어드민 단계 줄이 어드민 · 활성에서 빠질 때(단계 내림 · 정지 · 퇴사 · 다른 회사로 옮김 · 지움),
--            남은 활성 어드민 가운데 활성 플랫폼 운영자(platform_admins.is_active)가 아닌 사람 수가 0 이면 'last_owner'.
--        → 운영자는 회사 안에서 멤버십 하나일 뿐(G-D1) — 운영자 어드민만 남기고 실제 어드민이 모두 빠지는 변경을 막는다.
--        → 트리거 열에 tier 를 더한다(update of role, status, tier, organization_id or delete). role 은 남긴다 — 역할만 바꾸는
--          UPDATE 에서 BEFORE 트리거가 tier 를 바꿔도 이 트리거가 돌게(UPDATE OF 는 SET 목록 열만 본다).
--        → 오류 글자 'last_owner' 는 그대로(앱이 이 글자로 「마지막 어드민」 안내를 띄운다).
--   2) is_organization_owner(org) — 비상 접근 승인자(G3): owner 역할 → 그 회사 활성 어드민 단계(요청한 운영자 본인 막기는 decide 쪽 그대로).
--   3) redact_activity_log_subject — 실행한 사람 확인: 활성 owner → 활성 어드민 단계(본문 나머지는 202612070601 그대로).
--   4) 어드민 혼자인 회사의 연차 본인 승인 — 표시 칸 annual_leave_requests.approval_kind + 함수 approve_annual_leave_request_sole_admin
--      (신청자 말고 leave.approve 를 가진 활성 · 운영자 아닌 멤버가 0 명일 때만, 세기와 승인을 한 거래에서).
--   셋 다 security definer · search_path '' · 실행 권한은 예전과 같다. 이름(owner)은 부르는 곳 · 정책이 많아 그대로 둔다.
-- 하지 않는 것: 「맨 위 한 사람」(J-D1 — J5) · platform_admins 가 바뀔 때 다시 확인(운영자를 켜고 끄는 건 회사 어드민 수를 바꾸지 않는다 — R-J21) ·
--   owner 역할 값 지우기(J5 · J6). 앱 판정은 src/lib/user-management-guard.ts removesLastOwner 가 같은 규칙으로 먼저 본다.
--
-- 운영 적용 순서(07 「0-J J3c」): scripts/dev/0j-j3c-apply-check.sql(적용 전 — 회사마다 실제 어드민 ≥ 1) → 이 파일 → 같은 확인 다시.
-- 되돌리기: scripts/dev/0j-j3c-rollback.sql(202611110003 · 202612100101 · 202612070601 본문 그대로).

begin;
set local lock_timeout = '5s';

-- 1) 마지막 어드민 막기 ------------------------------------------------------------------------------
create or replace function public.enforce_last_active_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_remaining_real integer;
begin
  if old.tier is distinct from 'admin'::public.org_tier or old.status <> 'active' then
    return null;
  end if;
  if tg_op = 'UPDATE'
     and new.tier = 'admin'::public.org_tier
     and new.status = 'active'
     and new.organization_id = old.organization_id then
    return null;
  end if;

  -- 조직 행 잠금(FOR NO KEY UPDATE — 다른 표의 FK 확인 잠금과는 부딪히지 않는다). 없으면 조직이 지워지는 중이다.
  -- 같은 회사의 두 어드민을 동시에 내리는 두 트랜잭션도 여기서 한 줄로 선다.
  perform 1 from public.organizations o where o.id = old.organization_id for no key update;
  if not found then
    return null;
  end if;

  -- AFTER 라 이 줄 자신의 변경도 이미 반영돼 있다 — 남은 활성 어드민 중 활성 플랫폼 운영자가 아닌 사람만 센다.
  select count(*) into v_remaining_real
  from public.memberships m
  where m.organization_id = old.organization_id
    and m.tier = 'admin'::public.org_tier
    and m.status = 'active'
    and not exists (
      select 1 from public.platform_admins pa
      where pa.user_id = m.user_id and pa.is_active = true
    );

  if v_remaining_real = 0 then
    raise exception 'last_owner' using errcode = 'P0001';
  end if;
  return null;
end;
$$;

revoke all on function public.enforce_last_active_owner() from public, anon, authenticated;

drop trigger if exists memberships_enforce_last_owner on public.memberships;
create trigger memberships_enforce_last_owner
  after update of role, status, tier, organization_id or delete on public.memberships
  for each row execute function public.enforce_last_active_owner();

-- 2) 비상 접근 승인자 — 그 회사의 활성 어드민 단계 · 활성 플랫폼 운영자 아님 ---------------------------------
--    (G-D2 「고객 회사가 승인」 — 운영자 B 가 고객 회사 어드민 멤버라도 운영자 A 의 비상 접근을 승인 · 회수 · 기록 보기 못 한다. 트리거와 같은 기준.)
create or replace function public.is_organization_owner(target_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.memberships m
    where m.organization_id = target_organization_id
      and m.user_id = (select auth.uid())
      and m.status = 'active'
      and m.tier = 'admin'::public.org_tier
      and not exists (
        select 1 from public.platform_admins pa
        where pa.user_id = m.user_id and pa.is_active = true
      )
  );
$function$;

-- 3) 이름 가리기 — 실행한 사람은 그 회사의 활성 어드민 단계 ---------------------------------------------
create or replace function public.redact_activity_log_subject(
  p_organization_id uuid,
  p_subject text,
  p_actor_user_id uuid default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_subject text := btrim(coalesce(p_subject, ''));
  v_needle text;
  v_count integer;
begin
  if p_organization_id is null
     or not exists (select 1 from public.organizations o where o.id = p_organization_id) then
    raise exception 'unknown organization' using errcode = '22023';
  end if;
  if char_length(v_subject) < 2 or char_length(v_subject) > 200 or v_subject ~ '[[:cntrl:]]' then
    raise exception 'invalid subject' using errcode = '22023';
  end if;
  -- 실행한 사람이 있으면 그 회사의 활성 어드민 단계 · 활성 플랫폼 운영자 아닌 멤버여야 한다(0-J J3c — 예전엔 owner 역할만,
  -- 순서 ≠ 권한: 운영자는 어드민 전용 권한 없음). 서버 액션이 먼저 거르고, 여기서 한 번 더. 오류 글자는 예전 그대로.
  if p_actor_user_id is not null and not exists (
    select 1 from public.memberships m
     where m.organization_id = p_organization_id
       and m.user_id = p_actor_user_id
       and m.tier = 'admin'::public.org_tier
       and m.status = 'active'
       and not exists (
         select 1 from public.platform_admins pa
         where pa.user_id = m.user_id and pa.is_active = true
       )
  ) then
    raise exception 'actor is not an active owner' using errcode = '42501';
  end if;

  v_needle := lower(v_subject);
  perform set_config('foldy.activity_log_redact', 'on', true);

  with cand as (
    select a.id,
           a.target_label as old_label,
           a.summary as old_summary,
           a.changes as old_changes,
           a.metadata as old_metadata,
           public.activity_log_redact_text(a.target_label, v_subject) as new_label,
           case
             when jsonb_typeof(a.summary) = 'object' and a.summary ? 'params'
               then jsonb_set(a.summary, '{params}', public.activity_log_redact_jsonb(a.summary -> 'params', v_subject))
             else a.summary
           end as new_summary,
           (
             select coalesce(jsonb_agg(
                      case when jsonb_typeof(c.value) = 'object' then
                        c.value
                        || case when c.value ? 'before'
                                then jsonb_build_object('before', public.activity_log_redact_jsonb(c.value -> 'before', v_subject))
                                else '{}'::jsonb end
                        || case when c.value ? 'after'
                                then jsonb_build_object('after', public.activity_log_redact_jsonb(c.value -> 'after', v_subject))
                                else '{}'::jsonb end
                        || case when c.value ? 'subject'
                                then jsonb_build_object('subject', public.activity_log_redact_jsonb(c.value -> 'subject', v_subject))
                                else '{}'::jsonb end
                      else c.value end
                      order by c.ord), '[]'::jsonb)
               from jsonb_array_elements(a.changes) with ordinality as c(value, ord)
           ) as new_changes,
           public.activity_log_redact_jsonb(a.metadata, v_subject) as new_metadata
      from public.audit_logs a
     where a.organization_id = p_organization_id
       and (
         strpos(lower(coalesce(a.target_label, '')), v_needle) > 0
         or strpos(lower(coalesce(a.summary::text, '')), v_needle) > 0
         or strpos(lower(a.changes::text), v_needle) > 0
         or strpos(lower(a.metadata::text), v_needle) > 0
       )
  )
  update public.audit_logs a
     set target_label = cand.new_label,
         summary = cand.new_summary,
         changes = cand.new_changes,
         metadata = cand.new_metadata || jsonb_build_object('redacted_at', now())
    from cand
   where a.id = cand.id
     and a.organization_id = p_organization_id
     and (
       cand.new_label is distinct from cand.old_label
       or cand.new_summary is distinct from cand.old_summary
       or cand.new_changes is distinct from cand.old_changes
       or cand.new_metadata is distinct from cand.old_metadata
     );
  get diagnostics v_count = row_count;

  perform set_config('foldy.activity_log_redact', 'off', true);

  -- 가린 일 한 줄 — 이름 없이 줄 수만.
  insert into public.audit_logs (organization_id, actor_user_id, feature, action, changes, metadata)
  values (
    p_organization_id,
    p_actor_user_id,
    'settings',
    'activity_log.redact',
    jsonb_build_array(jsonb_build_object('field', 'redacted_rows', 'before', null, 'after', v_count)),
    jsonb_build_object('redacted_rows', v_count)
  );

  return v_count;
end;
$$;

revoke all on function public.redact_activity_log_subject(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.redact_activity_log_subject(uuid, text, uuid) to service_role;

-- 4) 어드민 혼자인 회사의 연차 본인 승인 ----------------------------------------------------------------
-- 2026-12-10 사용자 결정(추천안): 연차 승인은 `leave.approve`(어드민 단계) 한 번. 자기 승인 금지(self_approval)는 그대로 —
-- 단 「신청자가 `leave.approve` 를 갖고, 그 회사에 신청자 말고 `leave.approve` 를 가진 활성 멤버가 0 명」일 때만
-- 본인 신청을 본인 승인으로 끝낸다(승인할 다른 사람이 없다). 활성 플랫폼 운영자는 세지 않고 신청자로도 보지 않는다(지원 보기는 멤버가 아님).
-- 판정(세기)은 이 함수 안에서 승인 쓰기와 같은 거래로 — 앱은 결과만 보여 준다.
--
-- ★ 표시 칸: approved_role 을 다시 쓰지 않고 새 칸 approval_kind 를 둔다. approved_role 은 역할 이름 칸(값 제약이 역할 이름)이고
--   0-J J3c 부터 null 로만 쓰는 지울 칸이다 — 「어떻게 승인됐나」를 역할 칸에 섞으면 J5 · J6 에서 같이 지우기 어렵다.
--   null = 보통 승인(다른 결재자), 'sole_admin_self' = 어드민 혼자 회사의 본인 승인.
alter table public.annual_leave_requests
  add column if not exists approval_kind text;

alter table public.annual_leave_requests
  drop constraint if exists annual_leave_requests_approval_kind_check;
alter table public.annual_leave_requests
  add constraint annual_leave_requests_approval_kind_check
  check (approval_kind is null or approval_kind = 'sole_admin_self');

comment on column public.annual_leave_requests.approval_kind is
  '0-J J3c: how the request was approved. null = another approver (leave.approve). sole_admin_self = the applicant was the only active non-operator member with leave.approve, so approve_annual_leave_request_sole_admin approved it as the applicant.';

-- 잠금 순서(마지막 어드민 트리거와 같은 순서 — 멤버십 줄 → 조직 줄): ① 그 회사 멤버십 줄 전부 FOR SHARE — 진행 중인 단계 올림 · 내림 ·
-- 정지가 끝날 때까지 기다린 뒤 다시 읽는다. ② 조직 줄 FOR UPDATE — 새 멤버십 INSERT(조직 FK 확인의 KEY SHARE)가 끝날 때까지 기다리고,
-- 그 뒤에 들어오는 INSERT 는 이 거래가 끝날 때까지 기다린다. ③ 그 다음 문장에서 센다(READ COMMITTED — 문장마다 새로 읽음).
-- 드물게 다른 거래와 교착이 나면 Postgres 가 한쪽을 끊는다 — 이 함수가 끊기면 앱은 신청을 대기로 둔다(닫힌 쪽).
-- p_actor_user_id = 실제로 낸 · 누른 사람(서버가 세션에서 넘김). service_role 로 불려 auth.uid() 가 없으므로 이 값이 신청 줄의 신청자와
-- 같아야 한다(`not_self`) — 관리자 대리 신청 · 남이 누른 승인이 본인 승인이 되지 않게(수정 1차 2026-12-10).
-- 이 파일에서 처음 만드는 함수라 예전 서명(4개 인자, 로컬 시험판)이 있으면 지우고 다시 만든다.
drop function if exists public.approve_annual_leave_request_sole_admin(uuid, uuid, text, numeric);

create or replace function public.approve_annual_leave_request_sole_admin(
  p_organization_id uuid,
  p_request_id uuid,
  p_actor_user_id uuid,
  p_override_reason text,
  p_expected_used_days numeric
)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_row public.annual_leave_requests%rowtype;
  v_applicant_ok boolean;
  v_others integer;
  v_used numeric;
  v_ym text;
  v_prefix text;
  v_next integer;
begin
  select * into v_row
  from public.annual_leave_requests
  where id = p_request_id and organization_id = p_organization_id
  for update;
  if not found then return 'not_found'; end if;
  if v_row.status <> 'requested' then return 'not_requested'; end if;
  if p_actor_user_id is null or p_actor_user_id <> v_row.user_id then return 'not_self'; end if;

  perform 1 from public.memberships m where m.organization_id = p_organization_id for share;
  -- FOR UPDATE 그대로(수정 1차 시험 2026-12-10): 마지막 어드민 트리거처럼 FOR NO KEY UPDATE 로 바꾸면 새 멤버십 INSERT 의
  -- 조직 FK 확인(KEY SHARE)과 겹치지 않아 「어드민 추가 중 승인」이 그대로 ok 가 된다(동시성 스크립트 insert·commit → ok). 조직 줄
  -- 다른 쓰기와 잠깐 겹치는 비용보다 막기가 중요해 둔다. 트리거 쪽은 지울 때만 잠가서 NO KEY 로 충분하다.
  -- 정지(auth banned_until)인 계정은 따로 빼지 않는다 — 멤버십 상태가 유일한 규칙(정지는 활성 멤버십이 없을 때만 걸리므로
  -- 「활성 + 정지」는 고칠 상태이고, 세면 not_sole = 대기라 닫힌 쪽). 마지막 어드민 판정과 같은 기준.
  perform 1 from public.organizations o where o.id = p_organization_id for update;
  if not found then return 'not_found'; end if;

  -- 신청자: 활성 멤버 · 활성 운영자 아님 · 단계에 leave.approve.
  select exists (
    select 1 from public.memberships m
    where m.organization_id = p_organization_id
      and m.user_id = v_row.user_id
      and m.status = 'active'
      and exists (
        select 1 from public.capability_tiers ct
        where ct.capability = 'leave.approve' and ct.tier = m.tier
      )
      and not exists (
        select 1 from public.platform_admins pa
        where pa.user_id = m.user_id and pa.is_active = true
      )
  ) into v_applicant_ok;
  if not v_applicant_ok then return 'not_approver'; end if;

  -- 신청자 말고 leave.approve 를 가진 활성 멤버(활성 운영자 빼고).
  select count(*) into v_others
  from public.memberships m
  where m.organization_id = p_organization_id
    and m.user_id <> v_row.user_id
    and m.status = 'active'
    and exists (
      select 1 from public.capability_tiers ct
      where ct.capability = 'leave.approve' and ct.tier = m.tier
    )
    and not exists (
      select 1 from public.platform_admins pa
      where pa.user_id = m.user_id and pa.is_active = true
    );
  if v_others > 0 then return 'not_sole'; end if;

  -- 아래는 approve_annual_leave_request_atomic(202611110002)과 같은 규칙 — 같은 사람 잠금 · 겹침 · 잔여 경합 · 문서 번호.
  perform pg_advisory_xact_lock(
    hashtextextended(p_organization_id::text || ':' || v_row.user_id::text || ':annual_leave', 0)
  );

  if exists (
    select 1 from public.annual_leave_requests o
    where o.organization_id = p_organization_id
      and o.user_id = v_row.user_id
      and o.status = 'approved'
      and o.id <> p_request_id
      and public.annual_leave_half_day_span(o.start_date, o.end_date, o.duration_unit)
        && public.annual_leave_half_day_span(v_row.start_date, v_row.end_date, v_row.duration_unit)
  ) then
    return 'overlap';
  end if;

  if p_expected_used_days is not null then
    select coalesce(sum(days_count), 0) into v_used
    from public.annual_leave_requests
    where organization_id = p_organization_id
      and user_id = v_row.user_id
      and status = 'approved'
      and leave_type in ('paid', 'special');
    if v_used <> p_expected_used_days then return 'stale'; end if;
  end if;

  update public.annual_leave_requests
  set status = 'approved',
      approved_by_user_id = v_row.user_id,
      approved_role = null,
      approval_kind = 'sole_admin_self',
      approved_at = now(),
      balance_override_reason = nullif(btrim(coalesce(p_override_reason, '')), '')
  where id = p_request_id;

  if v_row.document_number is null then
    v_ym := to_char(timezone('Asia/Tokyo', now()), 'YYYY-MM');
    v_prefix := 'AL-' || v_ym || '-';
    perform pg_advisory_xact_lock(
      hashtextextended(p_organization_id::text || ':annual_leave_docnum:' || v_ym, 0)
    );
    select coalesce(max(substring(document_number from char_length(v_prefix) + 1)::integer), 0) + 1
      into v_next
    from public.annual_leave_requests
    where organization_id = p_organization_id
      and document_number ~ ('^AL-' || v_ym || '-[0-9]+$');
    update public.annual_leave_requests
    set document_number = v_prefix || case when v_next < 1000 then lpad(v_next::text, 3, '0') else v_next::text end
    where id = p_request_id;
  end if;

  return 'ok';
end;
$function$;

revoke all on function public.approve_annual_leave_request_sole_admin(uuid, uuid, uuid, text, numeric) from public, anon, authenticated;
grant execute on function public.approve_annual_leave_request_sole_admin(uuid, uuid, uuid, text, numeric) to service_role;

-- 확인: 세 함수가 security definer · search_path '' · 본문이 단계를 보고 owner 역할을 안 본다 · 활성 플랫폼 운영자를 뺀다 · 트리거 · 가리기는 클라이언트가 실행 못 함,
--       트리거가 tier 열을 포함해 이 함수를 부른다.
do $check$
declare
  v_fn text;
begin
  foreach v_fn in array array['enforce_last_active_owner', 'is_organization_owner', 'redact_activity_log_subject'] loop
    if not exists (
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = v_fn
        and p.prosecdef
        and coalesce(p.proconfig, '{}'::text[]) @> array['search_path=""']
        and p.prosrc ~ 'tier = ''admin'''
        and p.prosrc !~ 'role = ''owner'''
        and p.prosrc ~ 'platform_admins pa'
        and p.prosrc ~ 'pa.is_active = true'
    ) then
      raise exception 'j3c: % is not a tier-based, operator-excluding security definer with empty search_path', v_fn;
    end if;
  end loop;

  if not exists (
    select 1 from pg_trigger t
    where t.tgname = 'memberships_enforce_last_owner'
      and t.tgrelid = 'public.memberships'::regclass
      and t.tgfoid = 'public.enforce_last_active_owner()'::regprocedure
      and not t.tgisinternal
      and pg_get_triggerdef(t.oid) ~ 'UPDATE OF role, status, tier, organization_id'
  ) then
    raise exception 'j3c: trigger memberships_enforce_last_owner missing or without tier column';
  end if;

  if has_function_privilege('anon', 'public.enforce_last_active_owner()', 'execute')
     or has_function_privilege('authenticated', 'public.enforce_last_active_owner()', 'execute')
     or has_function_privilege('anon', 'public.redact_activity_log_subject(uuid, text, uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.redact_activity_log_subject(uuid, text, uuid)', 'execute') then
    raise exception 'j3c: client roles can execute a definer function';
  end if;

  -- 4) 어드민 혼자 본인 승인: security definer · search_path '' · 서비스 키만 · 운영자 빼기 · 표시 칸.
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'approve_annual_leave_request_sole_admin'
      and p.prosecdef
      and coalesce(p.proconfig, '{}'::text[]) @> array['search_path=""']
      and p.prosrc ~ 'platform_admins'
      and p.prosrc ~ 'sole_admin_self'
      and p.prosrc ~ 'not_self'
  ) then
    raise exception 'j3c: approve_annual_leave_request_sole_admin missing or not a definer with empty search_path';
  end if;
  if has_function_privilege('anon', 'public.approve_annual_leave_request_sole_admin(uuid, uuid, uuid, text, numeric)', 'execute')
     or has_function_privilege('authenticated', 'public.approve_annual_leave_request_sole_admin(uuid, uuid, uuid, text, numeric)', 'execute') then
    raise exception 'j3c: client roles can execute approve_annual_leave_request_sole_admin';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'annual_leave_requests' and column_name = 'approval_kind'
  ) then
    raise exception 'j3c: annual_leave_requests.approval_kind missing';
  end if;
end;
$check$;

commit;
