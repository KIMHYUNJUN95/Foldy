-- 0-D ① 건물(숙소 건물) 표 — 코드에 박혀 있던 건물 지식(이름 3개 언어 · 순서 · 주소 · 지도 · 키)을 회사별 데이터로(2026-12-08).
-- 설계: docs/engineering/17-appendix/17c-0D.md §2 · docs/engineering/17-multi-tenant-foundation.md §4 · docs/planning/22-pms-productization-workflow.md 0-D.
--
-- 이 파일은 **스키마만** 만든다. 회사 이름 · 건물 이름 · 주소 · id 는 여기 넣지 않는다(CLAUDE.md 규칙 11).
-- 우리 회사 값은 시드 스크립트 `scripts/dev/generate-buildings-seed.ts` 가 만든 SQL 로 따로 넣는다(사용자 허락 뒤).
--
-- 1) public.buildings — 회사 × 건물 한 줄.
--    * building_key  : 바뀌지 않는 키(`^[a-z0-9_]{1,40}$`, 회사 안 고유). 사전 · 체크인 · 공개 주소가 이 키를 쓴다 → 트리거로 못 바꾼다.
--    * canonical_name: 예약 · 이력에 남는 기준 이름(회사 안 고유). 옮기는 동안 이름 글자로 이어진 표와 맞추는 기준.
--    * name_ko/ja/en : 보는 사람 언어 이름. 비면 canonical_name 으로 보인다(앱 규칙).
--    * sort_order    : 캘린더 · 목록 순서. status = archived 면 캘린더 · 목록에서 빠진다(예전 예약 기록은 그대로).
--    * kind          : hotel(객실 여럿) · house(독채).
--    * address_* · map_url(https 만) · lat/lng(둘 다 있거나 둘 다 없음) · map_style(지도 이름표 위치 조정 · 층수 등, 객체).
--    * timezone · country_code: **null = 회사 값(organizations.timezone · country_code)을 따른다.** DB 기본값을 두지 않는다
--      (도쿄를 박지 않는다). timezone 은 organizations 와 같은 검사 트리거(assert_valid_timezone)를 쓴다.
--    * guest_keybox_visible: 열쇠함 번호를 손님에게 보여도 되는 건물(체크인 앱 GUEST_KEYBOX_BUILDINGS 를 옮길 칸 — 읽기 전환은 ②).
--    * property_client_id: 4차(집주인 · 위탁) 자리. 표가 아직 없어 외래키 없음 — 그 표가 생기면 같은 회사 복합 외래키를 단다.
-- 2) properties.building_id — 같은 회사 건물만 가리킨다: (building_id, organization_id) → buildings (id, organization_id)
--    (202612070201 의 복합 외래키 관례). 건물을 지우면 building_id 만 null(on delete set null (building_id) — PG 15+).
--    null = 「연결 안 된 Beds24 숙소」 — 앱은 가상 건물로 보인다(④ 에서 건물 만들기 · 자동 연결).
-- 3) rooms.property_client_id — 4차 자리(방 단위 위탁). 외래키 없음(위와 같은 이유).
--
-- 권한:
--   * RLS 켬. select = 그 회사의 활성 구성원만(current_user_active_organization_ids). anon · 다른 회사 = 0줄.
--   * insert · update · delete 정책 없음 + authenticated 에 쓰기 GRANT 없음. 쓰기는 서버 액션이 서비스 키 + organization_id 거름 +
--     `property_info.edit` 확인으로만 한다(②). anon 은 표 권한 없음.
--   * organization_id · building_key 는 서비스 키로도 못 바꾼다(트리거).
--
-- 적용 순서: 이 마이그레이션 → (사용자 허락 뒤) 우리 회사 시드 SQL → ② 앱 배포. 앱(①)은 아직 이 표를 읽지 않는다 —
--   마이그레이션만 먼저 나가도 지금 화면은 그대로.
--
-- 되돌리기(rollback) — ② 앱이 나갔다면 앱을 먼저 되돌린다:
--   alter table public.rooms drop column if exists property_client_id;
--   alter table public.properties drop constraint if exists properties_building_org_fkey;
--   drop index if exists public.properties_building_id_idx;
--   alter table public.properties drop column if exists building_id;
--   drop table if exists public.buildings;          -- 설정에서 고친 건물 값도 사라진다(되살릴 수 없음 — 먼저 select 로 남길 것)
--   drop function if exists public.buildings_forbid_key_change();
--
-- 재실행 안전: create table/index if not exists · add column if not exists · drop policy/trigger/constraint if exists 뒤 다시.
--
-- 확인(읽기만):
--   select relrowsecurity from pg_class where oid = 'public.buildings'::regclass;                        -- t
--   select polname, polcmd from pg_policy where polrelid = 'public.buildings'::regclass;                 -- buildings_select_members | r
--   select grantee, privilege_type from information_schema.role_table_grants where table_name = 'buildings' order by 1, 2;
--   -- 기대: authenticated = SELECT 만, service_role = 모두, anon 없음.

begin;

set local lock_timeout = '5s';

-- ── 1. buildings ──
create table if not exists public.buildings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  building_key text not null,
  canonical_name text not null,
  name_ko text,
  name_ja text,
  name_en text,
  sort_order integer not null default 0,
  kind text not null default 'hotel',
  status text not null default 'active',
  address_ko text,
  address_ja text,
  address_en text,
  map_url text,
  lat double precision,
  lng double precision,
  map_style jsonb not null default '{}'::jsonb,
  timezone text,
  country_code text,
  guest_keybox_visible boolean not null default false,
  property_client_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint buildings_key_format check (building_key ~ '^[a-z0-9_]{1,40}$'),
  constraint buildings_canonical_name_present check (char_length(btrim(canonical_name)) between 1 and 120),
  constraint buildings_names_length check (
    coalesce(char_length(name_ko), 0) <= 120
    and coalesce(char_length(name_ja), 0) <= 120
    and coalesce(char_length(name_en), 0) <= 120),
  constraint buildings_kind_known check (kind in ('hotel', 'house')),
  constraint buildings_status_known check (status in ('active', 'archived')),
  constraint buildings_address_length check (
    coalesce(char_length(address_ko), 0) <= 500
    and coalesce(char_length(address_ja), 0) <= 500
    and coalesce(char_length(address_en), 0) <= 500),
  constraint buildings_map_url_https check (
    map_url is null or (map_url ~ '^https://[^[:space:]]+$' and char_length(map_url) <= 2048)),
  constraint buildings_lat_range check (lat is null or lat between -90 and 90),
  constraint buildings_lng_range check (lng is null or lng between -180 and 180),
  constraint buildings_lat_lng_pair check ((lat is null) = (lng is null)),
  constraint buildings_map_style_object check (jsonb_typeof(map_style) = 'object'),
  constraint buildings_country_code_format check (country_code is null or country_code ~ '^[A-Z]{2}$'),
  constraint buildings_org_key_unique unique (organization_id, building_key),
  constraint buildings_org_canonical_unique unique (organization_id, canonical_name),
  -- 같은 회사 복합 외래키(properties.building_id)의 대상. id 가 기본 키라 늘 참.
  constraint buildings_id_org_unique unique (id, organization_id)
);

comment on table public.buildings is
  '회사별 건물(0-D). 이름 3개 언어 · 순서 · 주소 · 지도 · 바뀌지 않는 키. 쓰기는 서버 액션(서비스 키 + property_info.edit)만, 읽기는 그 회사 활성 구성원.';
comment on column public.buildings.building_key is
  '바뀌지 않는 건물 키(^[a-z0-9_]{1,40}$, 회사 안 고유). 사전 · 체크인 · 공개 주소가 쓴다 — 트리거로 못 바꾼다.';
comment on column public.buildings.canonical_name is
  '예약 · 이력에 남는 기준 이름(회사 안 고유). 이름 글자로 이어진 표를 맞추는 기준 — 화면에는 name_* 를 그린다.';
comment on column public.buildings.name_ko is '보는 사람 언어 이름(ko). 비면 canonical_name.';
comment on column public.buildings.status is 'active · archived. archived = 캘린더 · 목록에서 뺀다(예전 예약 기록은 그대로).';
comment on column public.buildings.map_style is
  '지도 표시 보조(객체): labelNudge [x,y] px · floors · size [w,h] · mapLabel · area · adjoin. 빈 객체 = 기본값.';
comment on column public.buildings.timezone is 'null = 회사 시간대(organizations.timezone)를 따른다. 값이 있으면 pg_timezone_names 에 있는 이름만.';
comment on column public.buildings.country_code is 'null = 회사 나라(organizations.country_code)를 따른다.';
comment on column public.buildings.guest_keybox_visible is
  '열쇠함 번호를 손님에게 보여도 되는 건물. 체크인 앱 GUEST_KEYBOX_BUILDINGS 가 옮겨 올 칸(읽기 전환은 0-D ②).';
comment on column public.buildings.property_client_id is '4차(집주인 · 위탁) 자리. 표가 생기면 같은 회사 복합 외래키를 단다.';

create index if not exists buildings_org_sort_idx on public.buildings (organization_id, sort_order);

alter table public.buildings enable row level security;

drop policy if exists buildings_select_members on public.buildings;
create policy buildings_select_members
  on public.buildings
  for select
  to authenticated
  using (organization_id = any ((select public.current_user_active_organization_ids())::uuid[]));

revoke all on table public.buildings from public;
revoke all on table public.buildings from anon;
revoke all on table public.buildings from authenticated;
grant select on table public.buildings to authenticated;
grant all on table public.buildings to service_role;

-- building_key 는 처음 저장한 뒤 바꾸지 않는다(서비스 키 포함) — 사전 · 체크인 · 공개 주소 · 기록이 깨진다.
create or replace function public.buildings_forbid_key_change()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.building_key is distinct from old.building_key then
    raise exception 'building_key_locked: building_key cannot be changed once created'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.buildings_forbid_key_change() from public, anon, authenticated;

drop trigger if exists buildings_set_updated_at on public.buildings;
create trigger buildings_set_updated_at
  before update on public.buildings
  for each row execute function public.set_updated_at();

drop trigger if exists buildings_forbid_org_change on public.buildings;
create trigger buildings_forbid_org_change
  before update of organization_id on public.buildings
  for each row execute function public.forbid_organization_id_change();

drop trigger if exists buildings_forbid_key_change on public.buildings;
create trigger buildings_forbid_key_change
  before update of building_key on public.buildings
  for each row execute function public.buildings_forbid_key_change();

drop trigger if exists buildings_assert_valid_timezone on public.buildings;
create trigger buildings_assert_valid_timezone
  before insert or update of timezone on public.buildings
  for each row execute function public.assert_valid_timezone();

-- ── 2. properties.building_id — 같은 회사 건물만 ──
alter table public.properties
  add column if not exists building_id uuid;

alter table public.properties drop constraint if exists properties_building_org_fkey;
alter table public.properties
  add constraint properties_building_org_fkey
  foreign key (building_id, organization_id)
  references public.buildings (id, organization_id)
  on delete set null (building_id);

comment on column public.properties.building_id is
  '이 Beds24 숙소가 속한 건물(같은 회사만 — 복합 외래키). null = 연결 안 됨(앱은 가상 건물로 보인다, 0-D ④ 에서 연결).';
comment on constraint properties_building_org_fkey on public.properties is
  '숙소의 회사 = 건물 회사(0-D, 202612080001). 건물을 지우면 building_id 만 null.';

create index if not exists properties_building_id_idx
  on public.properties (building_id)
  where building_id is not null;

-- ── 3. rooms.property_client_id — 4차 자리 ──
alter table public.rooms
  add column if not exists property_client_id uuid;

comment on column public.rooms.property_client_id is '4차(방 단위 위탁) 자리. 표가 생기면 같은 회사 복합 외래키를 단다.';

commit;
