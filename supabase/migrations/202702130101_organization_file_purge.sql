-- 회사를 지우면 저장소(Storage) 파일도 지운다 — 작업 표와 예약(2026-12-25 사용자 결정: 유예 없이 바로).
--
-- DB 줄은 CASCADE 로 지워지지만 파일은 남는다. 삭제와 같은 거래에서 작업 한 줄을 남기고, 앱이 바로 지우며
-- 매일 크론(/api/cron/organization-files)이 남은 것을 이어서 지운다. 지우는 규칙은 src/lib/organization-files/purge.ts.
--
-- ops_delete_empty_organization 본문은 최신 정의 202702110102 그대로이고, 작업 한 줄 넣기만 더했다.
-- 순서: 이 파일을 앱보다 먼저 적용한다. 앱이 먼저 나가도 회사 삭제는 되지만 그사이 지운 회사의 파일은 예약되지 않는다.
-- 여러 번 돌려도 결과가 같다.
-- 되돌리기: ops_delete_empty_organization 을 202702110102 의 본문으로 되돌린 뒤
--   drop function public.organization_file_purge_pending(integer); drop table public.organization_file_purge_jobs;
--   끝나지 않은 줄(completed_at is null)이 있으면 그 회사 파일은 더는 자동으로 지워지지 않는다.

begin;

set local lock_timeout = '5s';

-- 회사가 이미 없으므로 외래 키를 두지 않는다. 회사 이름 같은 정보는 넣지 않는다.
create table if not exists public.organization_file_purge_jobs (
  organization_id uuid primary key,
  requested_at timestamptz not null default now(),
  last_attempt_at timestamptz,
  attempts integer not null default 0 check (attempts >= 0),
  completed_at timestamptz,
  last_error_code text check (last_error_code ~ '^[a-z_]{1,40}$')
);
comment on table public.organization_file_purge_jobs is
  'Storage cleanup queue for deleted organizations. Inserted only by ops_delete_empty_organization; service_role reads and updates progress.';

alter table public.organization_file_purge_jobs enable row level security;
-- 넣기 · 지우기는 서버 키에도 주지 않는다 — 앱 실수로 살아 있는 회사가 예약되지 않게.
revoke all on table public.organization_file_purge_jobs from public, anon, authenticated, service_role;
grant select, update on table public.organization_file_purge_jobs to service_role;

-- 매일 크론이 이어서 할 회사 — 끝나지 않은 작업을 오래 손대지 않은 순으로. 모든 회사를 도는 플랫폼 크론이라 회사 조건이 없다.
-- security invoker: 부르는 service_role 이 이미 표를 읽을 수 있다.
create or replace function public.organization_file_purge_pending(p_limit integer default 50)
returns table (organization_id uuid)
language sql
stable
security invoker
set search_path = ''
as $$
  select j.organization_id
    from public.organization_file_purge_jobs j
   where j.completed_at is null
   order by j.last_attempt_at asc nulls first, j.requested_at, j.organization_id
   limit least(greatest(coalesce(p_limit, 50), 1), 50);
$$;
revoke all on function public.organization_file_purge_pending(integer) from public, anon, authenticated;
grant execute on function public.organization_file_purge_pending(integer) to service_role;

create or replace function public.ops_delete_empty_organization(p_org uuid)
returns text
language plpgsql
security definer
set search_path = ''
set statement_timeout = '120s'
as $function$
declare
  v_actor uuid := (select auth.uid());
  v_actor_id uuid;
  v_actor_name text;
  v_name text;
  v_slug text;
begin
  if not public.is_platform_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select o.name, o.slug into v_name, v_slug from public.organizations o where o.id = p_org for update;
  if not found then
    return 'not_found';
  end if;
  if exists (select 1 from public.memberships m where m.organization_id = p_org) then
    return 'org_not_empty';
  end if;
  select p.id, p.name into v_actor_id, v_actor_name from public.profiles p where p.id = v_actor;
  -- 린넨 품목은 반납 상세 줄이 가리키는 동안 지워지지 않는다(RESTRICT) — 반납 기록을 먼저 지운다.
  delete from public.linen_return_records l where l.organization_id = p_org;
  delete from public.organizations o where o.id = p_org;
  insert into public.platform_admin_events (action, actor_id, actor_name, organization_id, organization_name, organization_slug)
  values ('organization_delete', v_actor_id, v_actor_name, p_org, v_name, v_slug);
  -- 파일 정리는 삭제와 한 거래로 예약한다 — 삭제만 되고 정리가 빠지는 일이 없다. 회사를 되살렸다 다시 지우면 처음부터 다시 센다.
  insert into public.organization_file_purge_jobs (organization_id) values (p_org)
  on conflict (organization_id) do update
    set requested_at = now(), last_attempt_at = null, attempts = 0, completed_at = null, last_error_code = null;
  return 'deleted';
end;
$function$;

revoke all on function public.ops_delete_empty_organization(uuid) from public, anon;
grant execute on function public.ops_delete_empty_organization(uuid) to authenticated;

commit;
