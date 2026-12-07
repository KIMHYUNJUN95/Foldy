-- 활동 로그 — 손님 이름 보호 두 가지 (2026-12-07 사용자 결정, docs/product/57-activity-log.md §2 · §8).
--
-- 1) 손님 메시지 줄은 `guest_messages.view` 도 있어야 보인다.
--    - 정책 표 guest_messages 의 required_capability = 'guest_messages.view'(앱 사본 src/config/activity-log-features.ts 와 같이).
--    - 이미 쌓인 guest_messages 줄도 같은 키로 채운다. 줄은 고칠 수 없으므로(audit_logs_guard_immutable) 트리거에 **좁은 예외**
--      하나를 둔다: 트랜잭션 한정 설정 foldy.activity_log_policy_fill = 'on'(이 파일의 DO 블록만 켜고 끈다)이고
--      required_capability 가 **비어 있던 줄에 키를 채우는 것**(null → 값)만, 다른 칸은 그대로일 때만 받는다. 민감 키를 **빼거나
--      바꾸는** 데는 쓸 수 없다. `alter table … disable trigger` 를 쓰지 않는다 — 그건 표 잠금(ShareRowExclusive)을 커밋까지 잡아
--      그동안 모든 로그 쓰기(= 앱 쓰기)를 멈춘다. 이 방법은 고치는 줄만 잠근다. 이미 채워진 줄은 건드리지 않아 다시 돌려도 같다.
--    - 읽기 RLS("activity log readers")와 서버 읽기는 required_capability 를 그대로 보므로 바꿀 것이 없다.
--
-- 2) 개인정보 삭제 요청 때 로그 속 손님 이름 가리기 — 좁고 기록이 남는 예외 하나.
--    - public.redact_activity_log_subject(회사, 이름, 실행한 사람) — service_role 만 실행. 그 회사 줄에서만, 대소문자 무시로
--      이름(통째 · 부분)을 표시 '[redacted]' 로 바꾼다: target_label · summary.params · changes[].before/after/subject ·
--      metadata 의 글자 값. 바뀐 줄에는 metadata.redacted_at. 화면은 '[redacted]' 를 사전 말(ko · ja · en)로 그린다.
--    - **기계 값 키는 건드리지 않는다**(activity_log_is_machine_key): id · 참조 · 키 · 시각 · 코드처럼 이름이 들어갈 수 없는 값
--      (`*_id` · `*_ids` · `*_key` · `*_ref` · `*_at` · `*_code` · `id` 와 backfill_ref · backfilled · job_key · ym · slot · trigger ·
--      source · adjust_mode · decision). uuid · 표 이름 · 행동 키가 우연히 이름 조각(「ab」 등)을 품어도 깨지지 않고, 예전 기록
--      불러오기(0701)의 중복 막기 키 backfill_ref 가 바뀌어 같은 줄(과 가린 이름)이 다시 들어오는 일이 없다. 고칠 수 없음 트리거도
--      가리기 때 backfill_ref · backfilled 가 그대로인지 한 번 더 본다.
--    - 2글자 미만 · 200자 초과 · 제어 문자가 든 이름은 거절. 이미 있던 '[redacted]' 안은 다시 바꾸지 않는다(「ed」 같은 이름이
--      표시를 깨지 않게).
--    - 고칠 수 없음 트리거: 트랜잭션 한정 설정 foldy.activity_log_redact = 'on'(이 함수만 켠다)이고 target_label · summary ·
--      changes · metadata 밖의 칸이 그대로일 때만 UPDATE 를 받는다. 그 밖은 모두 그대로 막는다. service_role · authenticated 는
--      애초에 UPDATE 권한이 없어 설정을 켜도 고칠 수 없다(함수 주인만).
--    - 가린 일 자체를 한 줄 남긴다(settings · activity_log.redact) — **이름 없이 바뀐 줄 수만**.
--
-- 되돌리기(사람이 직접):
--   drop function public.redact_activity_log_subject(uuid, text, uuid);
--   drop function public.activity_log_redact_jsonb(jsonb, text); drop function public.activity_log_redact_text(text, text);
--   0101 의 audit_logs_guard_immutable 본문으로 create or replace.
--   update public.activity_log_feature_policies set required_capability = null where feature = 'guest_messages';
--   drop function public.activity_log_is_machine_key(text);
--   (이미 채운 줄의 required_capability 를 다시 비우려면 트리거를 잠깐 끄고 update 해야 한다 — 표 잠금이 걸리므로 한가한 시간에만.
--    보통은 그대로 둔다. 가린 이름은 되돌릴 수 없다.)
--
-- 확인 SQL(읽기만):
--   select feature, required_capability from public.activity_log_feature_policies where feature = 'guest_messages';
--   select count(*) from public.audit_logs where feature = 'guest_messages' and required_capability is null;  -- 0
--   select proname, proacl from pg_proc where proname = 'redact_activity_log_subject';

-- ── 1) 손님 메시지 줄은 guest_messages.view ────────────────────────────────────────────────────
insert into public.activity_log_feature_policies (feature, retention_class, required_capability) values
  ('guest_messages', 'staff', 'guest_messages.view')
on conflict (feature) do update set
  retention_class = excluded.retention_class,
  required_capability = excluded.required_capability;

-- ── 2) 고칠 수 없음 — 이름 가리기 예외만 더한다 ──────────────────────────────────────────────────
create or replace function public.audit_logs_guard_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    -- 매일 정리 함수(만료 줄만 지운다).
    if current_setting('foldy.activity_log_purge', true) = 'on' and old.expires_at < now() then
      return old;
    end if;
    -- 회사를 지울 때(cascade — 부모 줄은 이미 없다).
    if old.organization_id is not null
       and not exists (select 1 from public.organizations o where o.id = old.organization_id) then
      return old;
    end if;
    raise exception 'audit_logs rows are immutable' using errcode = '42501';
  end if;

  -- UPDATE: 사람을 지울 때(on delete set null) actor_user_id 만 null 이 되는 경우.
  if new.actor_user_id is null and old.actor_user_id is not null
     and (to_jsonb(new) - 'actor_user_id') = (to_jsonb(old) - 'actor_user_id') then
    return new;
  end if;
  -- UPDATE: 민감 키 채우기(이 파일의 DO 블록만 켠다) — 비어 있던 required_capability 에 값을 넣는 것만. 빼기 · 바꾸기는 막는다.
  if current_setting('foldy.activity_log_policy_fill', true) = 'on'
     and old.required_capability is null
     and new.required_capability is not null
     and (to_jsonb(new) - 'required_capability') = (to_jsonb(old) - 'required_capability') then
    return new;
  end if;
  -- UPDATE: 이름 가리기(redact_activity_log_subject 만 켠다) — 글자 칸 넷 밖은 그대로, 불러오기 키(0701)도 그대로여야 한다.
  if current_setting('foldy.activity_log_redact', true) = 'on'
     and (to_jsonb(new) - array['target_label', 'summary', 'changes', 'metadata'])
       = (to_jsonb(old) - array['target_label', 'summary', 'changes', 'metadata'])
     and (new.metadata -> 'backfill_ref') is not distinct from (old.metadata -> 'backfill_ref')
     and (new.metadata -> 'backfilled') is not distinct from (old.metadata -> 'backfilled') then
    return new;
  end if;
  raise exception 'audit_logs rows are immutable' using errcode = '42501';
end;
$$;

revoke all on function public.audit_logs_guard_immutable() from public, anon, authenticated;

-- 쌓인 손님 메시지 줄 채우기 — 위 좁은 예외로(표 잠금 없음, 고치는 줄만 잠긴다).
do $$
begin
  perform set_config('foldy.activity_log_policy_fill', 'on', true);
  update public.audit_logs
     set required_capability = 'guest_messages.view'
   where feature = 'guest_messages'
     and required_capability is null;
  perform set_config('foldy.activity_log_policy_fill', 'off', true);
end;
$$;

-- ── 3) 가리기 도우미 ─────────────────────────────────────────────────────────────────────────
-- 글자 하나 — 이미 있던 표시는 지켜 두고(chr(1)), 이름을 표시로 바꾼다. ***= = 이름을 정규식이 아닌 글자 그대로.
create or replace function public.activity_log_redact_text(p_text text, p_subject text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_text is null then null
    else replace(
      regexp_replace(replace(p_text, '[redacted]', chr(1)), '***=' || p_subject, chr(1), 'gi'),
      chr(1),
      '[redacted]'
    )
  end
$$;

-- 기계 값 키 — 이름이 들어갈 수 없는 id · 참조 · 키 · 시각 · 코드. 가리기가 이 키의 값은 건드리지 않는다(어느 깊이든).
-- 이름 이외의 값이 우연히 이름 조각을 품어 깨지는 것(uuid · 표 이름 · 행동 키)과, 불러오기 중복 막기 키(backfill_ref)가 바뀌는
-- 것을 막는다. 사람이 읽는 글(이름 · 방 · 메모 · 바뀐 값)은 여기에 들어가지 않는다.
create or replace function public.activity_log_is_machine_key(p_key text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_key is not null and (
    p_key in ('id', 'backfill_ref', 'backfilled', 'redacted_rows', 'job_key', 'ym', 'slot', 'trigger', 'source',
              'adjust_mode', 'decision')
    or p_key ~ '(_id|_ids|_key|_ref|_at|_code)$'
  )
$$;

-- JSON 값 — 글자 값만 바꾸고 키 · 숫자 · 참거짓은 그대로. 객체 · 배열은 안쪽까지. 기계 값 키의 값은 그대로.
create or replace function public.activity_log_redact_jsonb(p_value jsonb, p_subject text)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if p_value is null then
    return null;
  end if;
  case jsonb_typeof(p_value)
    when 'string' then
      return to_jsonb(public.activity_log_redact_text(p_value #>> '{}', p_subject));
    when 'object' then
      select coalesce(jsonb_object_agg(
               e.key,
               case when public.activity_log_is_machine_key(e.key) then e.value
                    else public.activity_log_redact_jsonb(e.value, p_subject) end), '{}'::jsonb)
        into v_result
        from jsonb_each(p_value) e;
      return v_result;
    when 'array' then
      select coalesce(jsonb_agg(public.activity_log_redact_jsonb(e.value, p_subject) order by e.ord), '[]'::jsonb)
        into v_result
        from jsonb_array_elements(p_value) with ordinality as e(value, ord);
      return v_result;
    else
      return p_value;
  end case;
end;
$$;

revoke all on function public.activity_log_is_machine_key(text) from public, anon, authenticated;
revoke all on function public.activity_log_redact_text(text, text) from public, anon, authenticated;
revoke all on function public.activity_log_redact_jsonb(jsonb, text) from public, anon, authenticated;

-- ── 4) 이름 가리기 ───────────────────────────────────────────────────────────────────────────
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
