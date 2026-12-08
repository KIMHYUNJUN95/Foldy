-- PMS 0-F 5단계 「안 C」 1/2 — 선택한 회사 도우미 `selected_organization_ids()` (2026-12-08).
-- 설계: docs/engineering/17-multi-tenant-foundation.md §3-4 「안 C」 · docs/engineering/05-rls-permissions.md 「선택한 회사 덧대기」.
--
-- 왜: 소속 RLS 도우미(`current_user_active_organization_ids()`)는 내가 속한 회사 **전부**를 연다. 두 회사에 속한 사람의
--     요청에서 앱이 `organization_id` 조건을 빠뜨리면 두 회사 줄이 섞인다. 앱은 0-F 1~4단계(orgScoped · 가드 · ESLint)로
--     막고, 이 함수는 DB 에서 한 겹 더 「지금 고른 회사 하나」로 좁힌다.
--
-- 선택한 회사는 DB 에 저장되지 않는다 — 요청마다 서버가 세션에서 계산한다(`src/lib/active-organization.ts`). 그래서 서버의
-- 사용자 클라이언트(`getSessionSupabaseClient`)가 PostgREST 요청 머리말 `x-foldy-org` 로 넘기고, 여기서
-- `current_setting('request.headers', true)` 로 읽는다(PostgREST 는 머리말 이름을 소문자로 넣는다).
--
-- 돌려주는 값:
--   · 머리말 없음 · 빈 값(브라우저 클라이언트 · 실시간 · 저장소 · 옛 코드) → `current_user_active_organization_ids()` 와 같음(지금 동작 그대로).
--   · 머리말이 uuid 이고 내 활성 소속 회사 → 그 회사 하나.
--   · 머리말이 uuid 이고 플랫폼 관리자 + 그 회사가 organizations 에 있음 → 그 회사 하나(플랫폼 관리자도 좁힌다, 2026-12-08 검사).
--   · 그 밖(소속 아닌 회사 · 없는 회사 · uuid 형식 아님 · 머리말 JSON 이 깨짐) → 빈 배열(닫힘). 예외는 던지지 않는다.
--
-- `selected_organization_header_present()`: 머리말이 「있다」고 볼지 — 값이 비어 있지 않거나 머리말 JSON 이 깨졌으면 참(닫는 쪽).
--   정책의 플랫폼 관리자 예외(`is_platform_admin() and not header_present`)가 이 함수 하나로만 판정한다 — 두 함수가 같은 규칙.
--
-- 이 장치는 **좁히기만** 한다 — 소속 밖 회사를 열 수 없으므로 머리말을 조작하는 사용자는 자기 소속 회사 사이에서만 움직인다
-- (머리말을 빼면 지금처럼 소속 전부). 악의적 사용자 방어가 아니라 **앱 버그(조건 빠뜨림) 방어**다. 서비스 롤은 RLS 를
-- 건너뛰므로 이 함수와 무관하다(서비스 롤 길은 0-F 앱 장치가 막는다).
--
-- SECURITY DEFINER: `current_user_active_organization_ids()` 와 같은 이유(memberships RLS 를 다시 타지 않게). search_path 는 비움.
-- 정책에서는 `( select public.selected_organization_ids() )` 로 감싸 InitPlan 으로 쿼리당 한 번만 계산한다.
--
-- 되돌리기(rollback) — 먼저 202612080202 의 정책을 지운 뒤:
--   drop function if exists public.selected_organization_ids();
--   drop function if exists public.selected_organization_header_present();
--   drop function if exists public.selected_organization_header_raw();

begin;

-- 머리말 원문(내부용). null = 머리말 없음 · 빈 값, '' 이 아닌 특수값 '{invalid}' = 머리말 JSON 깨짐.
create or replace function public.selected_organization_header_raw()
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_headers text := nullif(current_setting('request.headers', true), '');
  v_raw text;
begin
  if v_headers is null then
    return null;
  end if;
  begin
    v_raw := v_headers::json ->> 'x-foldy-org';
  exception when others then
    -- PostgREST 가 넣는 값은 늘 JSON 이다. 깨져 있으면 무엇을 골랐는지 모르므로 「있음 · 잘못됨」으로(닫는 쪽).
    return '{invalid}';
  end;
  return nullif(btrim(v_raw), '');
end;
$$;

create or replace function public.selected_organization_header_present()
returns boolean
language sql
stable
set search_path = ''
as $$
  select public.selected_organization_header_raw() is not null;
$$;

create or replace function public.selected_organization_ids()
returns uuid[]
language plpgsql
stable
security definer
set search_path = ''
as $$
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

  -- 플랫폼 관리자도 머리말이 있으면 그 회사 하나로 좁힌다(있는 회사일 때만).
  if public.is_platform_admin() and exists (select 1 from public.organizations o where o.id = v_org) then
    return array[v_org];
  end if;

  return '{}'::uuid[];
end;
$$;

comment on function public.selected_organization_ids() is
  'PMS 0-F 안 C: 요청 머리말 x-foldy-org 로 고른 회사(내 활성 소속, 또는 플랫폼 관리자면 있는 회사) 하나, 머리말 없으면 내 활성 소속 전부, 그 밖은 빈 배열. 좁히기만 하는 앱 버그 방어 — 권한을 넓히지 않는다.';
comment on function public.selected_organization_header_present() is
  'PMS 0-F 안 C: 요청 머리말 x-foldy-org 가 있는지(값이 있거나 머리말 JSON 이 깨짐 = 참). 정책의 플랫폼 관리자 예외 판정용.';

revoke all on function public.selected_organization_header_raw() from public, anon;
revoke all on function public.selected_organization_header_present() from public, anon;
revoke all on function public.selected_organization_ids() from public, anon;
grant execute on function public.selected_organization_header_raw() to authenticated, service_role;
grant execute on function public.selected_organization_header_present() to authenticated, service_role;
grant execute on function public.selected_organization_ids() to authenticated, service_role;

commit;
