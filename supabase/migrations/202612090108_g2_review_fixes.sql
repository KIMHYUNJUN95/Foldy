-- 0-G G2 독립 검사(pms-plan, 2026-12-09) 고침 — 202612090101 ~ 0107 위에 덧댐(그 파일들은 고치지 않는다).
-- 설계: docs/engineering/17-appendix/17e-0G.md §G2 · docs/engineering/05-rls-permissions.md 「0-G G2」.
--
-- 1) read_profile — **본인 행만.** 0101 이 운영자 갈래를 빼면서 「같은 회사 활성 멤버」 갈래를 새로 넣어, 동료가 생년월일 ·
--    국적 · 입사일까지 읽을 수 있었다(회귀). 202611110003 은 동료에게 id · name · phone_number 칸만 열어 두었다.
-- 2) membership_permission_overrides 읽기 — 역할 이름(owner) 대신 회사 권한 키 `permission.manage`(G-D8 · G-D1:
--    어드민 · 그 회사 활성 멤버인 운영자도 읽음).
-- 3) organizations UPDATE — 운영자 갈래(`is_platform_admin()`) 삭제. 운영자가 JWT 로 남의 회사 이름 · 상태를 바꿀 수 있었다.
--    organizations SELECT · 회사 만들기 등 KEEP 과 REPLACE 8개는 G3 에서.
begin;
set local lock_timeout = '5s';
set local search_path = public, extensions;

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
    and p.id = auth.uid();
$function$;

revoke all on function public.read_profile(uuid) from public, anon;
grant execute on function public.read_profile(uuid) to authenticated, service_role;

do $$
begin
  if not exists (select 1 from public.capability_policies where capability = 'permission.manage') then
    raise exception 'G2 고침: 권한 키 permission.manage 가 capability_policies 에 없다';
  end if;
end;
$$;

drop policy if exists "membership_permission_overrides_owner_admin_select" on public.membership_permission_overrides;
create policy "membership_permission_overrides_owner_admin_select" on public.membership_permission_overrides
  as permissive for select to authenticated
  using (public.has_capability(organization_id, (select auth.uid()), 'permission.manage'));

drop policy if exists "owners can update organization" on public.organizations;
create policy "owners can update organization" on public.organizations
  as permissive for update to public
  using (public.has_org_role(id, array['owner'::public.organization_role]))
  with check (public.has_org_role(id, array['owner'::public.organization_role]));

commit;
