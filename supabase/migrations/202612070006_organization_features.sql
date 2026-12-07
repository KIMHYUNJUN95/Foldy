-- 회사별 기능 스위치 — entitlements 첫 조각(D11, 2026-12-07).
-- 설계: docs/engineering/17-multi-tenant-foundation.md 「회사별 기능 스위치」 · docs/product/50-pms-productization.md §4-7 ·
--       docs/planning/22-pms-productization-workflow.md 0-H.
--
-- organization_features(organization_id, feature_key, enabled) — 회사마다 기능 하나를 켜고 끈다.
--   * 지금 키 네 개: recruit(채용) · tasks(할 일 · 프로젝트 · PC 할 일 콘솔 · 할 일 알림 · 반복 업무) · work_report(업무일지,
--     tasks 위에 얹힘 — 앱이 tasks 가 꺼지면 같이 끈다) · suggestions(제안함). 키 목록은 앱 등록부 `src/config/features.ts` 와
--     check 제약이 같다 — 키를 더할 때 둘 다 고친다.
--   * **행이 없으면 등록부 기본값 = 꺼짐.** 새 회사는 네 기능이 안 보인다(메뉴 · 화면 · 서버 액션 · cron 모두).
--   * 이 마이그레이션을 적용할 때 이미 있는 회사는 네 기능 모두 켠 행을 받는다(지금 동작 그대로 — 아래 백필).
--   * 끄면 메뉴 · 화면 · 액션 · cron 만 닫는다. 데이터(할 일 · 지원서 · 제안 · 일지)는 지우지 않는다 — 다시 켜면 그대로 보인다.
--   * 회사 이름 · id 는 여기 적지 않는다(CLAUDE.md 규칙 11).
--
-- 권한:
--   * 앱의 읽기는 세션 계산(요청당 한 번) · cron · 받기 API 가 **서비스 키로만** 한다(src/lib/features.ts) — 회사 id 로만 거른다.
--   * 그래서 anon · authenticated 는 표 권한이 없다(GRANT 없음 — organization_settings L6 과 같은 결정,
--     docs/engineering/05-rls-permissions.md). 사용자 JWT 로 직접 읽으면 permission denied.
--   * RLS 는 켜 두고 select 정책(그 회사의 활성 구성원 · 자기 회사 행만)도 남긴다 — 나중에 GRANT 를 되돌려도 다른 회사 행이
--     보이지 않게 하는 이중 잠금. 지금은 GRANT 가 없어 쓰이지 않는다.
--   * 쓰기(insert · update · delete) 정책 없음. 켜고 끄기는 지금 플랫폼 운영자가 SQL 로
--     (docs/engineering/07-environment-setup.md), 나중 0-G 운영자 콘솔이 서비스 키로. 화면 토글은 아직 없다.
--   * service_role: 모두. organization_id 는 바꿀 수 없다(forbid_organization_id_change, 서비스 키 포함).
--   * 한계: 이 스위치는 앱 · 서버 액션 단의 문이다. 할 일 · 제안 등 업무 표의 RLS 는 스위치를 모른다 — 꺼진 회사의 구성원이
--     자기 JWT 로 supabase-js 를 직접 부르면 **자기 회사** 행은 지금처럼 읽고 쓸 수 있다(다른 회사로 새지는 않는다).
--     이용 권한을 아는 RLS 는 0-G 후속.
--
-- 적용 순서: 이 마이그레이션 → 앱 배포. 앱이 먼저 나가면 표가 없어(42P01 · PGRST205) 앱이 「지금 동작 그대로」(모두 켬)로 읽고
--   로그를 남긴다 — 새 회사도 잠깐 네 기능이 보인다.
--
-- 읽기 오류 규칙(이용 권한이지 보안 경계가 아니다): 그 밖의 오류는 한 번 더 읽고, 그래도 실패하면 세션은 네 기능 모두 켬
--   (회사 id · 오류 코드만 로그). 잠깐의 오류로 돈 내는 기능이 사라지거나 쓰던 입력을 잃으면 안 된다 — 새 회사에 잠깐 더
--   보이는 쪽이 낫다. cron · 받기 API 는 「꺼짐」이 확인될 때만 닫고, 읽기 오류면 이번 실행을 건너뛴다(5xx · 되돌리기).
--
-- 되돌리기(rollback) — 앱을 먼저 되돌린다:
--   drop table if exists public.organization_features;
--   * 주의: 표를 지우면 운영자가 바꿔 둔 켜고 끄기가 **모두 사라진다**(되살릴 수 없다 — 지우기 전에 select 로 남겨 둘 것).
--   * 되돌린 뒤 앱(이 코드)이 남아 있으면 표 없음으로 읽어 **모든 회사 · 새 회사까지 네 기능 모두 켬**이 된다.
--
-- 재실행 안전: create table if not exists · drop policy/trigger if exists · 백필은 **표가 비어 있을 때만**
--   (`where not exists (select 1 from public.organization_features)`). 나중에 이 파일을 다시 붙여 넣어도 그 사이 생긴
--   회사(기본 꺼짐)를 켜지 않고, 이미 끈 회사도 켜지 않는다.
--
-- 확인(읽기 전용):
--   select o.id, count(f.*) filter (where f.enabled) as on_count, count(f.*) as rows
--     from public.organizations o left join public.organization_features f on f.organization_id = o.id
--    group by o.id order by o.id;
--   -- 기대: 이 마이그레이션 전에 있던 회사마다 rows = 4, on_count = 4.

begin;

set local lock_timeout = '5s';

create table if not exists public.organization_features (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  feature_key text not null,
  enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  primary key (organization_id, feature_key),
  constraint organization_features_key_known
    check (feature_key in ('recruit', 'tasks', 'work_report', 'suggestions'))
);

comment on table public.organization_features is
  '회사별 기능 스위치(D11 · entitlements 첫 조각). 행이 없으면 앱 등록부(src/config/features.ts) 기본값 = 꺼짐. 끄면 메뉴 · 화면 · 액션 · cron 만 닫고 데이터는 그대로.';
comment on column public.organization_features.feature_key is
  'recruit · tasks · work_report(tasks 위에 얹힘) · suggestions. 키를 더할 때 check 제약과 src/config/features.ts 를 함께 고친다.';
comment on column public.organization_features.updated_by is
  '마지막으로 바꾼 사람(플랫폼 운영자). SQL 로 바꾸면 비어 있을 수 있다.';

alter table public.organization_features enable row level security;

drop policy if exists organization_features_select_members on public.organization_features;
create policy organization_features_select_members
  on public.organization_features
  for select
  to authenticated
  using (organization_id = any ((select public.current_user_active_organization_ids())::uuid[]));

revoke all on table public.organization_features from public;
revoke all on table public.organization_features from anon;
revoke all on table public.organization_features from authenticated;
grant all on table public.organization_features to service_role;

drop trigger if exists organization_features_set_updated_at on public.organization_features;
create trigger organization_features_set_updated_at
  before update on public.organization_features
  for each row execute function public.set_updated_at();

drop trigger if exists organization_features_forbid_org_change on public.organization_features;
create trigger organization_features_forbid_org_change
  before update of organization_id on public.organization_features
  for each row execute function public.forbid_organization_id_change();

-- 백필: 지금 있는 회사는 네 기능 모두 켬(지금 동작 그대로). 새 회사는 행이 없어 꺼짐.
-- 표가 비어 있을 때(처음 적용)만 — 다시 붙여 넣어도 그 사이 생긴 회사를 켜지 않는다.
insert into public.organization_features (organization_id, feature_key, enabled)
select o.id, k.feature_key, true
  from public.organizations o
 cross join (values ('recruit'), ('tasks'), ('work_report'), ('suggestions')) as k(feature_key)
 where not exists (select 1 from public.organization_features)
on conflict (organization_id, feature_key) do nothing;

commit;
