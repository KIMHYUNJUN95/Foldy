-- 손님 나라 — 예약마다 나라와 근거를 저장한다 (docs/product/59-guest-country.md §3 「저장」)
--
-- 왜: 손님 나라는 지금 화면을 열 때마다 raw_payload 에서 계산한다. 채널이 전화번호를 나중에 지우면 이미 알던 나라도
--   사라진다. 그래서 판정 결과(나라 · 근거)를 칸에 남기고, **약한 근거가 강한 근거를 덮지 못하게** DB 가 지킨다.
--
-- 계약
--   guest_country         ISO 3166-1 두 글자 대문자. 모르면 null.
--   guest_country_source  passport > channel > phone > language. 나라가 없으면 null(둘은 늘 함께).
--   - 빈 값 · 더 약한 근거가 오면 저장된 짝을 그대로 둔다. 같은 근거의 새 값 · 더 강한 근거는 바꾼다.
--   - 방을 옮기면 예약 줄의 열쇠가 바뀌어 새 줄이 생긴다 → 같은 Beds24 예약의 다른 줄에서 더 강한 짝을 이어받는다.
--   - 같은 줄에 **다른 Beds24 예약**이 덮여 쓰이면(두 번호를 다 알고 서로 다를 때) 다른 손님이다 → 옛 나라를 버리고 새 값을
--     그대로 둔다. 나라 칸을 쓰지 않은 수정이면 비운다.
--   - 나라 두 칸만 바뀐 수정은 updated_at 을 움직이지 않는다. 과거 채우기가 「예약이 바뀌었다」로 읽혀
--     자동 안내(updated_at 커서)를 다시 깨우면 안 된다.
--
-- 왜 BEFORE 트리거인가: 저장은 PostgREST 의 INSERT … ON CONFLICT DO UPDATE 와 UPDATE 두 길이다. 두 길 모두 줄을 잠근 뒤
--   BEFORE UPDATE 를 부르고 OLD 는 그때의 최신 줄이라, 동시에 들어와도 나중 것이 먼저 것을 보고 판정한다.
--   앱이 읽고 비교하고 쓰면 그 사이에 바뀐다.
--
-- 권한: RLS 정책은 그대로. 새 칸은 authenticated 에 열지 않는다(reservations 는 칸마다 select 를 주는 표다) —
--   화면은 서버가 service_role 로 읽고 회사로 나눈다.
-- 인덱스: 새로 만들지 않는다. 집계는 회사 + 날짜로 읽고, 이어받기는 기존 (organization_id, original_reservation_id) 를 쓴다.
-- 잠금: 빈 칸 추가와 NOT VALID 제약은 표를 훑지 않는다. 훑는 VALIDATE 는 따로 — 읽기 · 쓰기를 막지 않는 잠금이다.
--
-- 순서: 이 마이그레이션 → 앱 배포 → 과거 채우기(scripts/dev/guest-country-backfill.ts). 앱이 먼저 나가면 없는 칸에 써서
--   예약 저장이 실패한다. 단계마다 사용자 허락을 따로 받는다.
-- 되돌리기: 앱을 먼저 되돌린 뒤
--   drop trigger reservations_zz_guest_country on public.reservations;
--   drop trigger reservations_zy_guest_country_named on public.reservations;
--   drop function public.reservations_keep_guest_country();
--   drop function public.reservations_mark_guest_country_named();
--   alter table public.reservations drop column guest_country, drop column guest_country_source;
-- 잘못 들어간 강한 값을 손으로 비우거나 낮추려면 한 트랜잭션에서 이 트리거를 잠깐 꺼야 한다(일부러 막은 것).
--
-- 확인:
--   select guest_country_source, count(*) from public.reservations group by 1;
--   select conname, convalidated from pg_constraint where conrelid = 'public.reservations'::regclass and conname like '%guest_country%';

begin;
set local lock_timeout = '5s';

alter table public.reservations
  add column if not exists guest_country text,
  add column if not exists guest_country_source text;

comment on column public.reservations.guest_country is
  'Guest country, ISO 3166-1 alpha-2 upper case. Null = unknown. Not nationality unless source = passport.';
comment on column public.reservations.guest_country_source is
  'Evidence for guest_country: passport > channel > phone > language. language is a guess. A weaker or empty value never replaces a stronger one (trigger reservations_zz_guest_country).';

do $$
begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.reservations'::regclass and conname = 'reservations_guest_country_iso2') then
    alter table public.reservations add constraint reservations_guest_country_iso2
      check (guest_country ~ '^[A-Z]{2}$') not valid;
  end if;
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.reservations'::regclass and conname = 'reservations_guest_country_source_known') then
    alter table public.reservations add constraint reservations_guest_country_source_known
      check (guest_country_source in ('passport', 'channel', 'phone', 'language')) not valid;
  end if;
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.reservations'::regclass and conname = 'reservations_guest_country_pair') then
    alter table public.reservations add constraint reservations_guest_country_pair
      check ((guest_country is null) = (guest_country_source is null)) not valid;
  end if;
end
$$;

-- 「이 수정이 나라 칸을 직접 썼다」 표시. 줄 트리거의 NEW 만으로는 「안 썼다」와 「같은 값을 썼다」가 구별되지 않는데,
-- UPDATE OF 트리거는 SET 에 그 칸이 있을 때만 돈다. 표시는 바로 다음에 도는 zz 트리거가 같은 줄에서 읽고 지운다.
create or replace function public.reservations_mark_guest_country_named()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform pg_catalog.set_config('foldy.guest_country_named', '1', true);
  return new;
end;
$$;

revoke all on function public.reservations_mark_guest_country_named() from public, anon, authenticated;

create or replace function public.reservations_keep_guest_country()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  -- 뒤로 갈수록 강하다. 없거나 모르는 근거는 0 — 모르는 글자는 아래 check 제약이 거절한다.
  c_strength constant text[] := array['language', 'phone', 'channel', 'passport'];
  v_new integer := coalesce(array_position(c_strength, new.guest_country_source), 0);
  -- readBeds24OwnBookingId(src/lib/beds24/reservation-id.ts)와 같은 칸 · 같은 순서.
  v_booking_id text := coalesce(nullif(btrim(new.raw_payload ->> 'bookId'), ''), nullif(btrim(new.raw_payload ->> 'book_id'), ''), nullif(btrim(new.raw_payload ->> 'id'), ''));
  v_old_booking_id text;
  v_named boolean;
  v_country text;
  v_source text;
  v_rest public.reservations;
begin
  if tg_op = 'INSERT' then
    -- 같은 예약의 다른 줄(방 이동 전 줄)에서 이어받는다. 채널 번호만 같은 그룹 예약의 다른 방은 다른 손님일 수 있어
    -- Beds24 자기 번호까지 같아야 한다. 같은 열쇠의 줄은 보지 않는다 — 그 줄은 ON CONFLICT 의 UPDATE 가 잠근 뒤 판정한다.
    if v_new < array_length(c_strength, 1) then
      if v_booking_id is not null then
        select r.guest_country, r.guest_country_source
          into v_country, v_source
          from public.reservations r
         where r.organization_id = new.organization_id
           -- 생성 칸(original_reservation_id)은 BEFORE 트리거의 NEW 에 아직 없다.
           and r.original_reservation_id = split_part(new.source_reservation_id, '::room::', 1)
           and r.source_reservation_id <> new.source_reservation_id
           and array_position(c_strength, r.guest_country_source) > v_new
           and coalesce(nullif(btrim(r.raw_payload ->> 'bookId'), ''), nullif(btrim(r.raw_payload ->> 'book_id'), ''), nullif(btrim(r.raw_payload ->> 'id'), '')) = v_booking_id
         order by array_position(c_strength, r.guest_country_source) desc, r.updated_at desc
         limit 1;
        if found then
          new.guest_country := v_country;
          new.guest_country_source := v_source;
        end if;
      end if;
    end if;
    return new;
  end if;

  v_named := coalesce(pg_catalog.current_setting('foldy.guest_country_named', true), '') = '1';
  if v_named then
    perform pg_catalog.set_config('foldy.guest_country_named', '', true);
  end if;

  v_old_booking_id := coalesce(nullif(btrim(old.raw_payload ->> 'bookId'), ''), nullif(btrim(old.raw_payload ->> 'book_id'), ''), nullif(btrim(old.raw_payload ->> 'id'), ''));
  if v_old_booking_id <> v_booking_id then
    if not v_named then
      new.guest_country := null;
      new.guest_country_source := null;
    end if;
    return new;
  end if;

  if new.guest_country is not distinct from old.guest_country
     and new.guest_country_source is not distinct from old.guest_country_source then
    return new;
  end if;

  if v_new < coalesce(array_position(c_strength, old.guest_country_source), 0) then
    new.guest_country := old.guest_country;
    new.guest_country_source := old.guest_country_source;
    return new;
  end if;

  -- 나라 두 칸 말고 아무것도 안 바뀌었으면 updated_at 을 그대로 둔다.
  -- last_known_amount 는 앞 트리거가 raw_payload 에서 뽑아 채우는 칸, original_reservation_id 는 아직 계산 전인 생성 칸이다.
  v_rest := new;
  v_rest.guest_country := old.guest_country;
  v_rest.guest_country_source := old.guest_country_source;
  v_rest.updated_at := old.updated_at;
  v_rest.last_known_amount := old.last_known_amount;
  v_rest.original_reservation_id := old.original_reservation_id;
  if v_rest is not distinct from old then
    new.updated_at := old.updated_at;
  end if;
  return new;
end;
$$;

revoke all on function public.reservations_keep_guest_country() from public, anon, authenticated;

create or replace trigger reservations_zy_guest_country_named
  before update of guest_country, guest_country_source on public.reservations
  for each row execute function public.reservations_mark_guest_country_named();

-- 이름의 zz: BEFORE 트리거는 이름 순서로 돈다 — reservations_set_updated_at 뒤여야 updated_at 을 되돌릴 수 있다.
create or replace trigger reservations_zz_guest_country
  before insert or update on public.reservations
  for each row execute function public.reservations_keep_guest_country();

commit;

-- 기존 줄 검사 — 표를 훑지만 SHARE UPDATE EXCLUSIVE 라 읽기 · 쓰기를 막지 않는다.
alter table public.reservations validate constraint reservations_guest_country_iso2;
alter table public.reservations validate constraint reservations_guest_country_source_known;
alter table public.reservations validate constraint reservations_guest_country_pair;

-- 새 칸을 PostgREST 가 바로 알게 한다.
notify pgrst, 'reload schema';
