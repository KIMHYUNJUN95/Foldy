-- 룸 링크 점검 수정(2026-12-03) — 표 권한 · 대소문자 무시 이름 중복 · 주소 길이.
-- 문서: docs/product/35-room-links.md 「점검 수정(2026-12-03)」 · docs/engineering/05-rls-permissions.md 「룸 링크 점검 수정(2026-12-03)」
--
-- ① 표 권한 — 룸 링크 표 4개(room_listing_links · building_listing_links · room_link_buildings · room_link_rooms)에서
--    anon · authenticated 의 쓰기 권한(insert · update · delete · truncate · references · trigger)을 회수한다.
--    TRUNCATE 는 RLS 를 거치지 않는다 — 로그인만 한 사람이 표를 통째로 비울 수 있었다. 앱의 쓰기는 모두 서버 액션
--    (service_role + 회사 범위 · capability 검사)이다. 읽기(select)와 RLS 정책은 그대로 둔다.
-- ② 직접 추가한 건물 · 객실 이름 — 대소문자만 다른 이름(「Annex」 · 「annex」)도 같은 이름으로 막는다.
--    건물: (organization_id, lower(name)). 객실: 붙은 건물 안에서 lower(name) — 직접 추가 건물(manual_building_id)
--    또는 Beds24 건물(organization_id, canonical_name). 앞뒤 공백은 앱이 지워서 넣는다.
--    기존 줄이 이미 겹치면 색인을 만들지 않고 멈춘다(아래 사전 확인 — 겹친 줄을 사람이 정리한 뒤 다시 적용).
-- ③ 주소 길이 — host_url · guest_url 은 2048자 이하(앱 검사 ROOM_LINK_URL_MAX 와 같은 값). not valid 로 붙이고
--    바로 validate 한다.
--
-- 여러 번 적용해도 같다(if not exists · drop … if exists).
--
-- ▶ 사전 확인(운영 · 적용 전, 읽기만 — 모두 0줄이어야 한다):
--   select organization_id, lower(name), count(*) from public.room_link_buildings group by 1, 2 having count(*) > 1;
--   select coalesce(manual_building_id::text, organization_id::text || '/' || canonical_name), lower(name), count(*)
--     from public.room_link_rooms group by 1, 2 having count(*) > 1;
--   select count(*) from public.room_listing_links where length(host_url) > 2048 or length(guest_url) > 2048;
--   select count(*) from public.building_listing_links where length(host_url) > 2048 or length(guest_url) > 2048;
--
-- 되돌리기(rollback) — 앱은 이 마이그레이션 없이도 동작한다(권한 · 색인 · 제약만 더한다):
--   drop index if exists public.room_link_buildings_org_name_ci_key;
--   drop index if exists public.room_link_rooms_manual_building_name_ci_key;
--   drop index if exists public.room_link_rooms_canonical_name_ci_key;
--   alter table public.room_listing_links drop constraint if exists room_listing_links_url_length;
--   alter table public.building_listing_links drop constraint if exists building_listing_links_url_length;
--   (표 권한은 되돌리지 않는다 — 예전 상태가 TRUNCATE 구멍이었다.)

-- ① 표 권한 -------------------------------------------------------------------
revoke insert, update, delete, truncate, references, trigger
  on public.room_listing_links, public.building_listing_links, public.room_link_buildings, public.room_link_rooms
  from anon, authenticated;

-- ② 대소문자 무시 이름 중복 ---------------------------------------------------
do $$
begin
  if exists (
    select 1 from public.room_link_buildings
    group by organization_id, lower(name) having count(*) > 1
  ) then
    raise exception 'room_link_buildings has names that differ only by case — clean up and re-apply';
  end if;
  if exists (
    select 1 from public.room_link_rooms where manual_building_id is not null
    group by manual_building_id, lower(name) having count(*) > 1
  ) or exists (
    select 1 from public.room_link_rooms where canonical_name is not null
    group by organization_id, canonical_name, lower(name) having count(*) > 1
  ) then
    raise exception 'room_link_rooms has room names that differ only by case in one building — clean up and re-apply';
  end if;
end
$$;

create unique index if not exists room_link_buildings_org_name_ci_key
  on public.room_link_buildings (organization_id, lower(name));
create unique index if not exists room_link_rooms_manual_building_name_ci_key
  on public.room_link_rooms (manual_building_id, lower(name)) where manual_building_id is not null;
create unique index if not exists room_link_rooms_canonical_name_ci_key
  on public.room_link_rooms (organization_id, canonical_name, lower(name)) where canonical_name is not null;

-- ③ 주소 길이 ----------------------------------------------------------------
alter table public.room_listing_links drop constraint if exists room_listing_links_url_length;
alter table public.room_listing_links
  add constraint room_listing_links_url_length
  check (coalesce(length(host_url), 0) <= 2048 and coalesce(length(guest_url), 0) <= 2048) not valid;
alter table public.room_listing_links validate constraint room_listing_links_url_length;

alter table public.building_listing_links drop constraint if exists building_listing_links_url_length;
alter table public.building_listing_links
  add constraint building_listing_links_url_length
  check (coalesce(length(host_url), 0) <= 2048 and coalesce(length(guest_url), 0) <= 2048) not valid;
alter table public.building_listing_links validate constraint building_listing_links_url_length;
