-- AI 손님 메시지 1단계 묶음 C — 「넘긴 일」 대기함(docs/product/51a §3-2 · §4-3 · §9).
-- 더하기만 한다(칸 · 함수 · enum 값). 쓰기는 서버(service_role)만 — 사람 쓰기 정책은 그대로 없음(51a §3-3).

-- 앱 안 알림 저장 종류(카탈로그 `guest_message.ai_handoff` 의 legacyType). enum 값 추가는 되돌릴 수 없다(쓰는 줄이 없으면 무해).
alter type public.notification_type add value if not exists 'guest_message_activity';

begin;

-- ── 대기함 칸 ────────────────────────────────────────────────────────────────
alter table public.ai_handoffs
  add column if not exists close_reason text,
  add column if not exists claimed_at timestamptz,
  add column if not exists has_new_guest_message boolean not null default false,
  add column if not exists last_guest_message_at timestamptz;

alter table public.ai_handoffs drop constraint if exists ai_handoffs_close_reason_check;
alter table public.ai_handoffs
  add constraint ai_handoffs_close_reason_check check (
    close_reason is null
    or close_reason in ('already_replied', 'no_reply_needed', 'spam', 'handled_elsewhere', 'other', 'inbox_reply')
  );
-- 닫는 이유는 닫힌 줄에만, 「기타」는 메모가 있어야 한다.
alter table public.ai_handoffs drop constraint if exists ai_handoffs_close_reason_state_check;
alter table public.ai_handoffs
  add constraint ai_handoffs_close_reason_state_check check (
    (close_reason is null or status in ('resolved', 'dismissed'))
    and (close_reason is distinct from 'other' or length(btrim(coalesce(note, ''))) > 0)
  );
alter table public.ai_handoffs drop constraint if exists ai_handoffs_note_length_check;
alter table public.ai_handoffs
  add constraint ai_handoffs_note_length_check check (note is null or length(note) <= 1000);

-- 「끝난 일 7일」 목록.
create index if not exists ai_handoffs_org_done_idx
  on public.ai_handoffs (organization_id, resolved_at desc) where status in ('resolved', 'dismissed');
create index if not exists ai_handoffs_assigned_to_idx on public.ai_handoffs (assigned_to) where assigned_to is not null;
create index if not exists ai_handoffs_resolved_by_idx on public.ai_handoffs (resolved_by) where resolved_by is not null;

-- ── 회사 설정: 기한(51 §3-2 「급함 15분 · 보통 2시간」) ─────────────────────────
alter table public.ai_org_settings
  add column if not exists handoff_due_minutes_urgent integer not null default 15,
  add column if not exists handoff_due_minutes_normal integer not null default 120;
alter table public.ai_org_settings drop constraint if exists ai_org_settings_handoff_due_check;
alter table public.ai_org_settings
  add constraint ai_org_settings_handoff_due_check check (
    handoff_due_minutes_urgent between 1 and 1440 and handoff_due_minutes_normal between 1 and 10080
  );

-- ── 열기 또는 묶기(같은 대상의 열린 줄은 하나, `ai_handoffs_open_key`) ─────────────
-- 한 문장이라 동시에 두 번 와도 줄 하나 + count 2. 묶일 때 기한은 그대로(맡은 뒤에도 안 바뀜), 더 급한 넘김이 오면 급함 + 더 이른 기한.
create or replace function public.ai_handoff_open_or_merge(
  p_organization_id uuid,
  p_source_product text,
  p_source_type text,
  p_source_id uuid,
  p_reason_code text,
  p_severity text,
  p_building_id uuid,
  p_conversation_id uuid,
  p_due_at timestamptz
)
returns table (id uuid, created boolean, count integer, notification_incident_key text)
language sql
volatile
security invoker
set search_path = ''
as $$
  insert into public.ai_handoffs as h (
    organization_id, source_product, source_type, source_id, reason_code, severity, building_id, conversation_id, due_at
  )
  values (
    p_organization_id, p_source_product, p_source_type, p_source_id, p_reason_code, p_severity, p_building_id, p_conversation_id, p_due_at
  )
  on conflict (organization_id, source_type, source_id) where status in ('open', 'claimed')
  do update set
    count = h.count + 1,
    severity = case when excluded.severity = 'urgent' then 'urgent' else h.severity end,
    due_at = case
      when excluded.severity = 'urgent' and h.severity <> 'urgent' then least(h.due_at, excluded.due_at)
      else h.due_at
    end
  returning h.id, (xmax = 0) as created, h.count, h.notification_incident_key;
$$;

revoke all on function public.ai_handoff_open_or_merge(uuid, text, text, uuid, text, text, uuid, uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function public.ai_handoff_open_or_merge(uuid, text, text, uuid, text, text, uuid, uuid, timestamptz)
  to service_role;

-- ── 지원 접근(운영자 지원 보기)은 읽기만(51a §9 결정 1) ──────────────────────────
-- 손님 메시지 표들(202612100102)과 같은 갈래. 쓰기 정책은 그대로 없음 — 서버 액션도 지원 세션 쓰기를 forbidden 으로 막는다.
-- 회사 선택 RESTRICTIVE 정책(`org selected: ai_handoffs`)은 그대로 걸린다.
drop policy if exists "ai_handoffs: viewers can read" on public.ai_handoffs;
create policy "ai_handoffs: viewers can read" on public.ai_handoffs
  as permissive for select to authenticated
  using (
    (public.has_capability(organization_id, (select auth.uid()), 'guest_messages.view'))
    or organization_id = any ((select public.platform_access_organization_ids())::uuid[])
  );

-- 지원 접근 화면 기록: 새 화면 폴더 `handoffs`(/admin/handoffs · /mobile/handoffs)를 화면 종류 목록에 더한다.
-- 본문은 202612100106 그대로, v_kinds 에 'handoffs' 하나만 추가.
create or replace function public.log_platform_access_view(
  target_organization_id uuid,
  access_grant_id uuid,
  screen_path text,
  screen_kind text,
  screen_surface text
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_path text := coalesce(screen_path, '');
  v_kind text := coalesce(screen_kind, '');
  v_surface text := coalesce(screen_surface, '');
  v_kinds constant text[] := array[
    'home', 'activity-log', 'announcements', 'attendance', 'board', 'board-reports', 'bugs', 'calendar', 'checkin',
    'cleaning', 'cleaning-assign', 'complaints', 'directory', 'handoffs', 'linen-return', 'lost-found', 'maintenance', 'messages',
    'no-access', 'notifications', 'ops', 'orders', 'payroll', 'recruit', 'recurring-work', 'requests', 'settings',
    'shift', 'suggestions', 'tasks', 'unavailable', 'users'
  ];
begin
  if v_uid is null or not public.is_platform_admin() then
    return false;
  end if;
  -- Input checks: no row for anything outside the staff/admin surfaces.
  if char_length(v_path) > 300
     or v_path !~ '^/(admin|mobile)(/[A-Za-z0-9._~/-]*)?$'
     or v_surface not in ('admin', 'mobile')
     or split_part(v_path, '/', 2) <> v_surface
     or not (v_kind = any (v_kinds)) then
    return false;
  end if;
  if not exists (
    select 1 from public.platform_access_grants g
    where g.id = access_grant_id
      and g.operator_user_id = v_uid
      and g.organization_id = target_organization_id
      and g.status = 'approved'
      and g.revoked_at is null
      and now() < g.expires_at
  ) then
    return false;
  end if;

  -- Dedupe: same grant + path at most once per 10 minutes (lock serialises concurrent calls).
  perform pg_advisory_xact_lock(hashtextextended('platform_access.view|' || access_grant_id::text || '|' || v_path, 0));
  if exists (
    select 1 from public.audit_logs a
    where a.organization_id = target_organization_id
      and a.feature = 'platform_access'
      and a.action = 'platform_access.view'
      and (a.metadata ->> 'grant_id') = access_grant_id::text
      and a.target_label = v_path
      and a.created_at > now() - interval '10 minutes'
  ) then
    return true;
  end if;

  select p.name into v_name from public.profiles p where p.id = v_uid;

  insert into public.audit_logs (
    organization_id, actor_kind, actor_user_id, actor_name, action, feature, target_type, target_label,
    group_key, result, metadata
  ) values (
    target_organization_id,
    'user',
    v_uid,
    coalesce(v_name, ''),
    'platform_access.view',
    'platform_access',
    v_kind,
    v_path,
    'platform_access:' || access_grant_id::text || ':' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI'),
    'succeeded',
    jsonb_build_object('grant_id', access_grant_id, 'surface', v_surface, 'path', v_path, 'actor_kind', 'foldy_support')
  );
  return true;
end;
$function$;


revoke all on function public.log_platform_access_view(uuid, uuid, text, text, text) from public, anon;
grant execute on function public.log_platform_access_view(uuid, uuid, text, text, text) to authenticated;


commit;
