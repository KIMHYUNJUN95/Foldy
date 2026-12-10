-- 0-J J3c 되돌리기 — **사고 때만**, 사용자 확인 뒤 SQL 편집기에서 한 번에(한 거래). 문서 07 「0-J J3c」 · 17f §5 J3c.
-- 202612150101_j3c_last_owner_excludes_operators.sql 을 되돌린다 — 세 함수 본문 · 트리거를 예전 그대로:
--   enforce_last_active_owner() = 202611110003_user_management_hardening.sql(활성 owner 역할 전체를 센다 · search_path = public),
--   트리거 열 = update of role, status, organization_id or delete(202611110003),
--   is_organization_owner(uuid) = 202612100101_g3_platform_access_grants.sql(활성 owner 역할),
--   redact_activity_log_subject(uuid, text, uuid) = 202612070601_activity_log_guest_privacy.sql(실행한 사람 = 활성 owner 역할),
--   approve_annual_leave_request_sole_admin = 지움(표시 칸 approval_kind 는 기록이라 남김 — 끝 주석 참고).
-- 순서: 앱을 먼저 되돌린다(Vercel 이전 배포) → 이 스크립트. 앱만 새 것이면 어드민 단계지만 owner 역할이 아닌 사람의
--   이름 가리기가 DB 에서 'actor is not an active owner' 로 막힌다(안전한 쪽 — 데이터는 안 바뀐다).
-- 로컬 시험: 끝의 commit 을 rollback 으로 바꿔 돌린다.

begin;
set local lock_timeout = '5s';

create or replace function public.enforce_last_active_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_remaining integer;
begin
  if old.role <> 'owner' or old.status <> 'active' then
    return null;
  end if;
  if tg_op = 'UPDATE'
     and new.role = 'owner'
     and new.status = 'active'
     and new.organization_id = old.organization_id then
    return null;
  end if;

  -- 조직 행 잠금(FOR NO KEY UPDATE — 다른 표의 FK 확인 잠금과는 부딪히지 않는다). 없으면 조직이 지워지는 중이다.
  perform 1 from public.organizations o where o.id = old.organization_id for no key update;
  if not found then
    return null;
  end if;

  -- AFTER 라 이 줄 자신의 변경도 이미 반영돼 있다 — 남은 활성 owner 를 그대로 센다.
  select count(*) into v_remaining
  from public.memberships m
  where m.organization_id = old.organization_id
    and m.role = 'owner'
    and m.status = 'active';

  if v_remaining = 0 then
    raise exception 'last_owner' using errcode = 'P0001';
  end if;
  return null;
end;
$$;

revoke all on function public.enforce_last_active_owner() from public, anon, authenticated;

drop trigger if exists memberships_enforce_last_owner on public.memberships;
create trigger memberships_enforce_last_owner
  after update of role, status, organization_id or delete on public.memberships
  for each row execute function public.enforce_last_active_owner();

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
      and m.role = 'owner'
  );
$function$;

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
  -- 실행한 사람이 있으면 그 회사의 활성 대표여야 한다(서버 액션이 먼저 거르고, 여기서 한 번 더).
  if p_actor_user_id is not null and not exists (
    select 1 from public.memberships m
     where m.organization_id = p_organization_id
       and m.user_id = p_actor_user_id
       and m.role = 'owner'
       and m.status = 'active'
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

-- 4) 어드민 혼자 본인 승인 되돌리기 — 함수를 지운다. 표시 칸 approval_kind 는 **남긴다**(이미 본인 승인된 신청의 기록 — 지우면
--    휴가계에서 「본인 승인」 표시가 사라진다). 앱을 먼저 되돌리면 칸은 읽히지 않을 뿐이다. 칸까지 지울 때만 아래 두 줄을 푼다.
drop function if exists public.approve_annual_leave_request_sole_admin(uuid, uuid, uuid, text, numeric);
-- alter table public.annual_leave_requests drop constraint if exists annual_leave_requests_approval_kind_check;
-- alter table public.annual_leave_requests drop column if exists approval_kind;

commit;
