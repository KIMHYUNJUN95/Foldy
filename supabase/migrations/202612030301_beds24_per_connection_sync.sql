-- PMS 0-C-2b-1 — Beds24 연결별 동기화 · 계정 크레딧 · env 상태 넘기기.
-- 설계 · 이유: docs/engineering/17-appendix/17b-0C.md 「0-C-2b-1 구현」.
-- 번호: main 의 202612030101 · 202612030102(운영 적용 끝)와 다른 작업 트리의 202612030201 뒤로 — 앞 번호면 db push 가 순서 어긋남으로 본다.
--
-- 이 파일이 하는 것(새 함수 3개 + 옛 함수 1개를 위임으로 다시 정의 + 조건부 백필):
--   ① beds24_try_integration_lock — 연결별 잠금(이름 '<작업>:<연결 id>' + integration_id). 옛 beds24_try_lock 과 같은 규칙
--      (없으면 넣고, 있으면 만료된 것만 가져감). 연결이 지워지면 잠금 줄도 같이 지워진다(0012 FK).
--   ② beds24_record_account_credit_for — 계정 크레딧 기록의 연결판(줄 이름 'account_credit:<연결 id>').
--      판정표는 202611180004 의 beds24_record_account_credit 그대로. 옛 3인자 함수는 ('account_credit', null) 로 위임한다
--      — env 경로 동작은 바뀌지 않는다. 연결 줄이 없으면(연결 실패 뒤 지워진 줄) 조용히 아무것도 안 한다.
--   ③ beds24_adopt_env_state(회사, 연결) — env 경로가 쓰던 상태를 그 회사의 예약 연결로 **복사**한다(옮기지 않는다):
--      옛 한 줄 커서 beds24_sync_state → beds24_integration_sync_state(이미 있으면 그대로),
--      'api_cooldown' · 'account_credit' 줄 → '<이름>:<연결 id>'(이미 있으면 그대로),
--      organization_settings.guest_messages_fallback_to_primary = true(env 토큰 하나가 손님 메시지도 맡던 지금 동작 유지) —
--      **처음 옮길 때(커서 줄이 새로 생길 때) · 설정 줄이 없을 때만.** 다시 불러도 사람이 끈 값을 덮지 않는다.
--      'main' 기록 · env 잠금 줄은 지우지 않는다 — 요금 · 리뷰 · tick · 손님 메시지 백필 · 이모지 되살리기가 아직 env 경로라
--      (0-C-2b-2 에서 옮긴 뒤 'main' 은퇴).
--   ④ 맨 끝 DO 블록 — metadata.imported_from_env = true 인 살아 있는 Beds24 예약 연결이 **정확히 한 줄**일 때만 ③ 을 부른다.
--      그런 줄은 앱 쪽 1회 단계(POST /api/beds24/adopt-env)만 만든다 — 이 파일을 먼저 적용하면 아무 일도 안 한다(다시 돌려도 같다).
--      회사 id 를 SQL 에 박지 않는다.
--
-- 적용 순서(운영):
--   1) Vercel 에 PLATFORM_HOME_ORGANIZATION_ID(우리 회사 id) — 0-C-2a 에서 이미 필요.
--   2) 이 파일 적용(지금은 ④ 가 아무것도 안 함). 옛 함수 위임만 바뀌고 env 동작은 같다.
--   3) 이 브랜치 코드 배포 — 연결 줄이 없으면 지금과 똑같이 env 로 돈다. 다른 회사 연결이 돌려면 ① ② 가 먼저 있어야 한다.
--   4) [0-C-2b-2 가 남은 크론을 연결로 옮긴 뒤] 앱 쪽 1회 단계: CRON_SECRET 으로 POST /api/beds24/adopt-env —
--      env refresh 토큰을 우리 회사 연결 줄 + 회사 비밀(Vault)로 넣고 ③ 을 부른다. env 토큰은 지우지 않는다(되돌리기용).
--   5) 확인 SQL(읽기만):
--      select id, organization_id, status, metadata->>'imported_from_env' from public.organization_integrations where provider = 'beds24';
--      select integration_id, bookings_modified_cursor from public.beds24_integration_sync_state;
--      select name, integration_id from public.beds24_sync_locks where integration_id is not null;
--
-- 되돌리기(rollback) — 순서: 코드 먼저(0-C-2a 버전) → 연결 줄 끊기(설정 › 연결) → 아래 SQL:
--   drop function if exists public.beds24_adopt_env_state(uuid, uuid);
--   drop function if exists public.beds24_try_integration_lock(uuid, text, text, integer, text);
--   -- 옛 3인자 beds24_record_account_credit 는 202611180004 의 정의(187~280줄)를 다시 실행해 되돌린 뒤:
--   drop function if exists public.beds24_record_account_credit_for(text, uuid, timestamptz, text, jsonb);
--   -- 복사한 연결 상태는 연결 줄과 같이 지워진다(FK cascade). 옛 커서 · 'main' 줄은 처음부터 건드리지 않았다.

-- ---- ① 연결별 잠금 ---------------------------------------------------------------------

create or replace function public.beds24_try_integration_lock(
  p_integration_id uuid,
  p_name text,
  p_locked_by text,
  p_ttl_ms integer,
  p_lock_id text
) returns boolean
language sql
volatile
security invoker
set search_path = ''
as $$
  with claimed as (
    insert into public.beds24_sync_locks as l
      (name, integration_id, locked_by, locked_at, expires_at, metadata, updated_at)
    values (
      p_name || ':' || p_integration_id::text,
      p_integration_id,
      p_locked_by,
      now(),
      now() + make_interval(secs => p_ttl_ms / 1000.0),
      jsonb_build_object('lockId', p_lock_id),
      now()
    )
    on conflict (name) do update
      set locked_by = excluded.locked_by,
          locked_at = excluded.locked_at,
          expires_at = excluded.expires_at,
          metadata = excluded.metadata,
          reason = null,
          updated_at = excluded.updated_at
      where l.expires_at <= now()
    returning 1
  )
  select exists (select 1 from claimed);
$$;

revoke all on function public.beds24_try_integration_lock(uuid, text, text, integer, text) from public, anon, authenticated;
grant execute on function public.beds24_try_integration_lock(uuid, text, text, integer, text) to service_role;

-- ---- ② 계정 크레딧 — 연결판 + 옛 함수 위임 ------------------------------------------------

create or replace function public.beds24_record_account_credit_for(
  p_name text,
  p_integration_id uuid,
  p_expires_at timestamptz,
  p_source text,
  p_metadata jsonb
)
returns void
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_slack constant interval := interval '30 seconds';
  v_row public.beds24_sync_locks%rowtype;
  v_in_est boolean := coalesce(p_metadata -> 'expiresEstimated' = 'true'::jsonb, false);
  v_old_est boolean;
  v_in_rem numeric := case when jsonb_typeof(p_metadata -> 'remaining') = 'number'
    then (p_metadata ->> 'remaining')::numeric end;
  v_old_rem numeric;
  v_rel text;
  v_lower boolean;
  v_expires timestamptz := p_expires_at;
  v_metadata jsonb := p_metadata;
begin
  if p_integration_id is null then
    if p_name <> 'account_credit' then
      raise exception 'beds24_record_account_credit_for: name must be account_credit without integration';
    end if;
  else
    if p_name <> 'account_credit:' || p_integration_id::text then
      raise exception 'beds24_record_account_credit_for: name must be account_credit:<integration id>';
    end if;
    -- 연결 실패 뒤 지워진 줄 — FK 오류 대신 조용히 끝(그 호출의 크레딧은 credit_usage 에 이미 남았다).
    if not exists (select 1 from public.organization_integrations where id = p_integration_id) then
      return;
    end if;
  end if;

  -- 1
  insert into public.beds24_sync_locks (name, integration_id, locked_by, locked_at, expires_at, reason, metadata, updated_at)
  values (p_name, p_integration_id, p_source, v_now, p_expires_at, null, p_metadata, v_now)
  on conflict (name) do nothing;
  if found then
    return;
  end if;

  select * into v_row from public.beds24_sync_locks where name = p_name for update;
  if not found then
    return;
  end if;
  v_old_est := coalesce(v_row.metadata -> 'expiresEstimated' = 'true'::jsonb, false);
  v_old_rem := case when jsonb_typeof(v_row.metadata -> 'remaining') = 'number'
    then (v_row.metadata ->> 'remaining')::numeric end;

  if v_row.expires_at <= v_now then
    v_rel := 'newer';                                   -- 2
  elsif p_expires_at <= v_now then
    return;                                             -- 3
  elsif not v_old_est and not v_in_est then
    v_rel := case
      when p_expires_at < v_row.expires_at - v_slack then 'older'
      when p_expires_at > v_row.expires_at + v_slack then 'newer'
      else 'same' end;
  elsif not v_old_est and v_in_est then
    v_rel := case when p_expires_at > v_row.expires_at + v_slack then 'same' else 'older' end;
  elsif v_old_est and not v_in_est then
    v_rel := case when v_row.expires_at > p_expires_at + v_slack then 'same' else 'newer' end;
  else
    v_rel := 'same';
  end if;

  -- 4
  if v_rel = 'older' then
    return;
  end if;

  -- 6
  if v_rel = 'same' then
    v_lower := v_in_rem is not null and (v_old_rem is null or v_in_rem <= v_old_rem);
    if not v_lower and not (v_old_est and not v_in_est) then
      return;
    end if;
    v_metadata := (v_row.metadata - 'expiresEstimated') || (p_metadata - 'expiresEstimated');
    if v_in_est and not v_old_est then
      v_expires := v_row.expires_at;
      v_metadata := v_metadata
        || jsonb_build_object('resetsAt', coalesce(v_row.metadata -> 'resetsAt', 'null'::jsonb));
    elsif v_in_est then
      v_expires := p_expires_at;
      v_metadata := v_metadata || '{"expiresEstimated": true}'::jsonb;
    end if;
    if not v_lower then
      v_metadata := v_metadata || jsonb_build_object('remaining', coalesce(v_row.metadata -> 'remaining', 'null'::jsonb));
    end if;
  end if;

  -- 2 · 5 · 6 쓰기
  update public.beds24_sync_locks
     set locked_by = p_source,
         locked_at = v_now,
         expires_at = v_expires,
         reason = null,
         metadata = v_metadata,
         updated_at = v_now
   where name = p_name;
end;
$$;

revoke all on function public.beds24_record_account_credit_for(text, uuid, timestamptz, text, jsonb) from public, anon, authenticated;
grant execute on function public.beds24_record_account_credit_for(text, uuid, timestamptz, text, jsonb) to service_role;

create or replace function public.beds24_record_account_credit(
  p_expires_at timestamptz,
  p_source text,
  p_metadata jsonb
)
returns void
language sql
volatile
security invoker
set search_path = ''
as $$
  select public.beds24_record_account_credit_for('account_credit', null, p_expires_at, p_source, p_metadata);
$$;

revoke all on function public.beds24_record_account_credit(timestamptz, text, jsonb) from public, anon, authenticated;
grant execute on function public.beds24_record_account_credit(timestamptz, text, jsonb) to service_role;

-- ---- ③ env 상태 → 연결로 복사 -----------------------------------------------------------

create or replace function public.beds24_adopt_env_state(
  p_organization_id uuid,
  p_integration_id uuid
) returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_cursor timestamptz;
  v_sweep timestamptz;
  v_cursor_copied integer := 0;
  v_locks_copied integer := 0;
begin
  if not exists (
    select 1 from public.organization_integrations
     where id = p_integration_id
       and organization_id = p_organization_id
       and provider = 'beds24'
       and purpose = 'reservations'
       and status <> 'disconnected'
  ) then
    raise exception 'beds24_adopt_env_state: no live beds24 reservations connection for this organization';
  end if;

  select last_modified_cursor, last_full_sweep_at into v_cursor, v_sweep
    from public.beds24_sync_state where id = true;

  insert into public.beds24_integration_sync_state
    (integration_id, organization_id, bookings_modified_cursor, last_full_sweep_at)
  values (p_integration_id, p_organization_id, v_cursor, v_sweep)
  on conflict (integration_id) do nothing;
  get diagnostics v_cursor_copied = row_count;

  insert into public.beds24_sync_locks
    (name, integration_id, locked_by, locked_at, expires_at, reason, metadata, updated_at)
  select l.name || ':' || p_integration_id::text, p_integration_id, l.locked_by, l.locked_at, l.expires_at, l.reason, l.metadata, now()
    from public.beds24_sync_locks l
   where l.name in ('api_cooldown', 'account_credit')
     and l.integration_id is null
  on conflict (name) do nothing;
  get diagnostics v_locks_copied = row_count;

  if v_cursor_copied > 0 then
    insert into public.organization_settings (organization_id, guest_messages_fallback_to_primary)
    values (p_organization_id, true)
    on conflict (organization_id) do update set guest_messages_fallback_to_primary = true;
  else
    insert into public.organization_settings (organization_id, guest_messages_fallback_to_primary)
    values (p_organization_id, true)
    on conflict (organization_id) do nothing;
  end if;

  return jsonb_build_object('cursorCopied', v_cursor_copied, 'locksCopied', v_locks_copied);
end;
$$;

revoke all on function public.beds24_adopt_env_state(uuid, uuid) from public, anon, authenticated;
grant execute on function public.beds24_adopt_env_state(uuid, uuid) to service_role;

-- ---- ④ 조건부 백필 — env 에서 넘어온 연결이 정확히 한 줄일 때만 ---------------------------------

do $$
declare
  v_count integer;
  v_integration uuid;
  v_organization uuid;
begin
  select count(*) into v_count
    from public.organization_integrations
   where provider = 'beds24'
     and purpose = 'reservations'
     and status <> 'disconnected'
     and metadata ->> 'imported_from_env' = 'true';
  if v_count <> 1 then
    return;
  end if;
  select id, organization_id into v_integration, v_organization
    from public.organization_integrations
   where provider = 'beds24'
     and purpose = 'reservations'
     and status <> 'disconnected'
     and metadata ->> 'imported_from_env' = 'true';
  perform public.beds24_adopt_env_state(v_organization, v_integration);
end;
$$;
