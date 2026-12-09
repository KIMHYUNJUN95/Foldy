-- 0-G G3 6/6 — 지원 보기(비상 접근) 도우미 함수 2개 (2026-12-10).
--   current_platform_access(org) returns table(grant_id uuid, expires_at timestamptz)
--     부른 운영자 본인의 그 회사 「승인 · 안 지남 · 안 닫힘」 grant 만(0~1줄). 운영자 아님 · 없음 = 0줄. 쿠키의 grant_id · 만료 대조용.
--     RLS 판정은 정책의 `organization_id = any ((select platform_access_organization_ids()))` 가 한다(이 함수는 앱 확인용).
-- 근거: docs/engineering/17-appendix/17e-0G.md §6-3 · docs/product/57-activity-log.md (기능 platform_access · 액션 platform_access.view).
--
-- log_platform_access_view(target_organization_id, access_grant_id, screen_path, screen_kind, screen_surface) returns boolean
--   - 운영자 본인의 JWT(authenticated)로 부른다 — service role 이 필요 없다(미들웨어에 비밀 키를 두지 않는다).
--   - 넣기 전에 DB 가 다시 확인: 활성 운영자 · 그 grant 가 「부른 사람 + 그 회사 + approved + 안 지남 + 안 닫힘」.
--     하나라도 아니면 false(넣지 않음 · 예외 아님 — 기록 실패가 화면을 막지 않게).
--   - 작성자 표시: actor_name = profiles.name(이름만 — DB 에 한국어 없음), metadata.actor_kind = 'foldy_support'.
--     「Foldy 운영팀 · 이름」은 화면 i18n 이 붙인다(platform_access_log 와 같은 규칙). 칸 audit_logs.actor_kind 는 그대로 'user'.
--   - audit_logs 에 운영자용 INSERT 정책은 더하지 않는다 — 이 함수(SECURITY DEFINER)만 넣는다.
--   - 받는 값 확인(아니면 false · 넣지 않음):
--       path  = `/admin` · `/mobile` 또는 `/admin/…` · `/mobile/…`, 300자 이하, 글자는 [A-Za-z0-9._~/-] 만(? # % 공백 없음 — 퍼센트 인코딩 경로는 10분 중복 막기를 피해 가므로 거절).
--       kind  = 허용 목록(아래 v_kinds — src/app/admin · src/app/mobile 첫 폴더 + 'home'). 새 화면 폴더를 만들면 여기에 더한다
--               (가드 테스트 g3-platform-access-migrations.test.ts 가 폴더와 목록을 대조).
--       surface = 'admin' · 'mobile' 이고 path 첫 칸과 같아야 한다.
--   - 중복 줄 막기: 같은 grant + path 는 10분에 한 줄. advisory xact lock(grant|path)으로 동시 호출도 한 줄,
--     이미 있으면 넣지 않고 true(「최근에 기록됨」). 부분 색인 audit_logs_platform_access_view_dedupe_idx 가 받친다.
-- 되돌리기(새 마이그레이션): drop function public.log_platform_access_view(uuid, uuid, text, text, text); drop function public.current_platform_access(uuid);
--   drop index public.audit_logs_platform_access_view_dedupe_idx;

begin;
set local lock_timeout = '5s';
set local search_path = public, extensions;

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
    'cleaning', 'cleaning-assign', 'complaints', 'directory', 'linen-return', 'lost-found', 'maintenance', 'messages',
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

create index if not exists audit_logs_platform_access_view_dedupe_idx
  on public.audit_logs (organization_id, ((metadata ->> 'grant_id')), target_label, created_at desc)
  where feature = 'platform_access' and action = 'platform_access.view';

revoke all on function public.log_platform_access_view(uuid, uuid, text, text, text) from public, anon;
grant execute on function public.log_platform_access_view(uuid, uuid, text, text, text) to authenticated;

create or replace function public.current_platform_access(org uuid)
returns table (
  grant_id uuid,
  expires_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $function$
  select g.id, g.expires_at
  from public.platform_access_grants g
  where public.is_platform_admin()
    and g.operator_user_id = auth.uid()
    and g.organization_id = org
    and g.status = 'approved'
    and g.revoked_at is null
    and now() < g.expires_at
$function$;

revoke all on function public.current_platform_access(uuid) from public, anon;
grant execute on function public.current_platform_access(uuid) to authenticated;

commit;
