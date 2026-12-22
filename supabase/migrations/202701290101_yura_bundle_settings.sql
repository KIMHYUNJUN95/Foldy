-- 「유라에게 묻기」 묶음 Y5-0 — 회사마다 유라의 도구 묶음을 어디까지 쓸지 정하는 표.
-- 설계: docs/product/51c-yura-actions-plan.md §6-2 · 권한: docs/engineering/05-rls-permissions.md
--
-- yura_bundle_settings(organization_id, bundle_key, level)
--   level: off(끔) · read(보기만) · write(낮음 · 중간 바꾸기까지) · high(높음까지)
--   * 줄이 없으면 앱 등록부(src/lib/ai-yura/tools/registry.ts)의 기본값 — 새 회사는 표가 비어 있어도 바로 동작한다. 그래서 백필이 없다.
--   * 묶음 키 목록은 등록부가 기준이다. DB 는 모양만 본다(묶음이 늘 때마다 마이그레이션을 만들지 않게).
--     등록부에 없는 키의 줄은 앱이 쓰지 않는다. 모르는 level 은 여기서 막는다.
--   * 앱이 읽지 못하면(이 표가 아직 없을 때 포함) 읽기는 기본값, 쓰기는 닫힘(src/lib/ai-yura/tools/bundle-levels.ts).
--
-- 권한(organization_features · 202612070006 과 같은 방식):
--   * 읽기 · 쓰기 모두 서버가 서비스 키로만 한다. anon · authenticated 는 표 권한이 없다(직접 읽으면 permission denied).
--   * RLS 는 켜고 select 정책(활성 구성원 · 자기 회사)만 남긴다 — 나중에 GRANT 를 되돌려도 다른 회사 줄이 보이지 않게 하는 이중 잠금.
--   * service_role 은 select · insert · update · delete 만(TRUNCATE 등 없음). organization_id 는 서비스 키로도 바꿀 수 없다.
--
-- 적용 순서: 핵심(core) 말고 다른 묶음이 등록된 앱을 배포하기 전에 적용한다. 핵심뿐인 앱은 이 표를 읽지 않는다.
-- 여러 번 돌려도 결과가 같다. 회사 데이터는 넣지 않는다.
--
-- 되돌리기: drop table if exists public.yura_bundle_settings;
--   지우면 회사가 정한 값이 사라지고 모든 회사가 등록부 기본값(쓰기는 닫힘)으로 돌아간다. 지우기 전에 select 로 남겨 둘 것.

begin;

set local lock_timeout = '5s';

create table if not exists public.yura_bundle_settings (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  -- 도구 묶음 키(앱 등록부의 key)
  bundle_key text not null,
  level text not null,
  -- 마지막으로 바꾼 사람 — 계정이 지워지면 비운다
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (organization_id, bundle_key),
  constraint yura_bundle_settings_key_shape check (bundle_key ~ '^[a-z][a-z0-9_]{1,40}$'),
  constraint yura_bundle_settings_level_known check (level in ('off', 'read', 'write', 'high'))
);

alter table public.yura_bundle_settings enable row level security;

drop policy if exists yura_bundle_settings_select_members on public.yura_bundle_settings;
create policy yura_bundle_settings_select_members
  on public.yura_bundle_settings
  for select
  to authenticated
  using (organization_id = any ((select public.current_user_active_organization_ids())::uuid[]));

-- 기본 권한(default privileges)이 새 표에 넓게 주는 것을 모두 거둔 뒤 필요한 것만 준다.
revoke all on table public.yura_bundle_settings from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.yura_bundle_settings to service_role;

drop trigger if exists yura_bundle_settings_set_updated_at on public.yura_bundle_settings;
create trigger yura_bundle_settings_set_updated_at
  before update on public.yura_bundle_settings
  for each row execute function public.set_updated_at();

drop trigger if exists yura_bundle_settings_forbid_org_change on public.yura_bundle_settings;
create trigger yura_bundle_settings_forbid_org_change
  before update of organization_id on public.yura_bundle_settings
  for each row execute function public.forbid_organization_id_change();

commit;
