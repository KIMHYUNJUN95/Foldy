-- PMS 0-E — 회사(조직)마다 시간대 · 통화 · 나라 · 기본 언어.
-- 설계: docs/engineering/17-appendix/17a-0ABE.md 「# 0-E」 · docs/engineering/17-multi-tenant-foundation.md §2-4.
--
-- 1) organizations 에 네 칸(timezone · currency_code · country_code · default_locale) — 모두 not null, **DB 기본값 없음**.
--    기존 회사(Haru · Foldy Demo)는 임시 기본값('Asia/Tokyo' · 'JPY' · 'JP' · 'ko')으로 채운 뒤 같은 거래 안에서 기본값을 지운다.
--    → 새 회사는 네 칸을 꼭 넣어야 한다(앱: src/config/country-presets.ts 의 resolveOrgLocaleFromCountry).
--    Postgres 11+ 는 상수 default 로 칸을 더할 때 표를 다시 쓰지 않는다(잠금 짧음).
-- 2) public.assert_valid_timezone() — check 는 다른 표를 못 보므로 트리거로 pg_catalog.pg_timezone_names 에 있는 이름만 받는다.
-- 3) public.guard_org_locale_change() — timezone · currency_code · country_code 는 처음 저장한 뒤 플랫폼 운영자 · 서비스 역할만 바꾼다.
--    기존 RLS 「owners can update organization」(202605090001:192)이 대표에게 모든 칸 update 를 열어 두었기 때문(컬럼 grant 대신 트리거 —
--    기존 정책 · 다른 칸 update 를 건드리지 않는다). default_locale · name 은 대표도 그대로 바꾼다.
--    RLS 새 정책 없음.
--
-- 되돌리기(rollback) — 아직 읽는 코드가 src/lib/org-locale.ts 뿐이라 화면 영향 없음. 회사 만들기 코드(admin/settings/actions.ts)를 먼저 되돌린다.
--   drop trigger if exists organizations_guard_locale_change on public.organizations;
--   drop trigger if exists organizations_assert_valid_timezone on public.organizations;
--   drop function if exists public.guard_org_locale_change();
--   drop function if exists public.assert_valid_timezone();
--   alter table public.organizations drop column if exists default_locale, drop column if exists country_code,
--     drop column if exists currency_code, drop column if exists timezone;
--
-- 적용 순서: 이 마이그레이션 → 앱 배포. 그 사이(몇 분) 예전 앱의 「회사 만들기」(플랫폼 운영자만)는 네 칸이 없어 not null 로 실패한다 — 그 동안 회사를 만들지 않는다.
--   반대 순서(앱 먼저)면 새 앱의 회사 만들기가 없는 칸 때문에 실패한다. 읽기 경로는 아직 없어 어느 순서든 화면 영향 없음.
-- 재실행 안전: add column if not exists · create or replace · drop trigger if exists.

begin;

-- organizations 는 몇 줄뿐이지만 add column 은 ACCESS EXCLUSIVE — 기다림이 길면 실패하고 다시 돌린다.
set local lock_timeout = '5s';

-- ── 1. 칸 더하기(기존 행 채우기) → 기본값 지우기 ──
alter table public.organizations
  add column if not exists timezone text not null default 'Asia/Tokyo',
  add column if not exists currency_code text not null default 'JPY'
    constraint organizations_currency_code_format check (currency_code ~ '^[A-Z]{3}$'),
  add column if not exists country_code text not null default 'JP'
    constraint organizations_country_code_format check (country_code ~ '^[A-Z]{2}$'),
  add column if not exists default_locale public.app_language not null default 'ko';

alter table public.organizations
  alter column timezone drop default,
  alter column currency_code drop default,
  alter column country_code drop default,
  alter column default_locale drop default;

comment on column public.organizations.timezone is
  '회사 시간대(IANA, 예: Asia/Tokyo). 트리거가 pg_timezone_names 로 검사. 새 코드는 src/lib/org-locale.ts 로 읽는다. 바꾸기는 플랫폼 운영자만(org_locale_locked). 지금 도쿄 고정 코드는 0-E 범위 밖.';
comment on column public.organizations.currency_code is
  '회사 통화(ISO 4217, 예: JPY). 새 코드는 src/lib/org-locale.ts 로 읽는다. 바꾸기는 플랫폼 운영자만(org_locale_locked).';
comment on column public.organizations.country_code is
  '회사 나라(ISO 3166-1 alpha-2, 예: JP). 가입은 출시된 나라만(src/config/country-presets.ts). 바꾸기는 플랫폼 운영자만(org_locale_locked).';
comment on column public.organizations.default_locale is
  '회사 기본 화면 언어(app_language). 계산에 쓰지 않으므로 대표도 바꿀 수 있다. 새 코드는 src/lib/org-locale.ts 로 읽는다.';

-- ── 2. 시간대 이름 검사 ──
create or replace function public.assert_valid_timezone()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- 빈 값은 not null 제약이 23502 로 막는다(이 트리거가 먼저 돌아 다른 오류를 내지 않게).
  if new.timezone is null then
    return new;
  end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.timezone) then
    raise exception 'invalid_timezone: %', new.timezone using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke all on function public.assert_valid_timezone() from public, anon, authenticated;

drop trigger if exists organizations_assert_valid_timezone on public.organizations;
create trigger organizations_assert_valid_timezone
  before insert or update of timezone on public.organizations
  for each row execute function public.assert_valid_timezone();

-- ── 3. 시간대 · 통화 · 나라 바꾸기 잠금 ──
-- security invoker — current_user 는 호출한 역할(authenticated · service_role …). 허용 목록은 202611260003 과 같은 모양.
create or replace function public.guard_org_locale_change()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.timezone is not distinct from old.timezone
     and new.currency_code is not distinct from old.currency_code
     and new.country_code is not distinct from old.country_code then
    return new;
  end if;

  -- 주의: SECURITY DEFINER 함수 안에서는 current_user 가 함수 주인(보통 postgres)이라 여기서 통과한다.
  -- 앞으로 organizations 를 쓰는 SECURITY DEFINER 함수를 만들면 그 함수가 public.is_platform_admin() 을 직접 확인해야 한다.
  if current_user in ('service_role', 'postgres', 'supabase_admin') then
    return new;
  end if;

  if public.is_platform_admin() then
    return new;
  end if;

  raise exception 'org_locale_locked: timezone, currency_code and country_code are changed by platform operators only'
    using errcode = '42501';
end;
$$;

revoke all on function public.guard_org_locale_change() from public, anon, authenticated;

drop trigger if exists organizations_guard_locale_change on public.organizations;
create trigger organizations_guard_locale_change
  before update of timezone, currency_code, country_code on public.organizations
  for each row execute function public.guard_org_locale_change();

commit;
