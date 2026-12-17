-- 손님 나라 저장 규칙 · 권한 시험 — **로컬 DB 전용**(쓰고 마지막에 rollback). 운영에서 돌리지 않는다.
-- 돌리기: docker exec -i supabase_db_local-sb psql -U postgres -At < scripts/dev/guest-country-role-sim.sql
-- 줄마다 「이름 | PASS/FAIL | 본 값」. 마지막 줄 = 합계(FAIL 0 이어야 함).
-- 대상: supabase/migrations/202701160101_guest_country.sql · 동시 실행은 guest-country-race-check.sh
begin;

create temp table results (n serial, name text, ok boolean, seen text);
grant select, insert on results to authenticated, anon, service_role;
grant usage on sequence results_n_seq to authenticated, anon, service_role;

create function pg_temp.try(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;
grant execute on function pg_temp.try(text) to authenticated, anon, service_role;

-- 이 시험만의 회사 둘. 있는 회사의 줄은 건드리지 않는다.
create temp table org (k text primary key, id uuid default gen_random_uuid());
insert into org (k) values ('a'), ('b');
grant select on org to authenticated, anon, service_role;
insert into public.organizations (id, name, slug, timezone, currency_code, country_code, default_locale)
select id, 'guest country sim ' || k, 'guest-country-sim-' || k || '-' || left(id::text, 8), 'Asia/Tokyo', 'JPY', 'JP', 'ja' from org;

-- 앱이 하는 것과 같은 저장(upsert).
create function pg_temp.save(p_org text, p_key text, p_country text, p_source text, p_booking text) returns void language sql as $$
  insert into public.reservations as r
    (organization_id, source, source_reservation_id, property_name, room_label, guest_name, check_in_date, check_out_date, status, raw_payload, guest_country, guest_country_source)
  values ((select id from org where k = p_org), 'Airbnb', p_key, 'P', 'R', 'G', '2026-01-01', '2026-01-03', 'confirmed',
          jsonb_strip_nulls(jsonb_build_object('bookId', p_booking)), p_country, p_source)
  on conflict (organization_id, source, source_reservation_id) do update
    set raw_payload = excluded.raw_payload, guest_country = excluded.guest_country, guest_country_source = excluded.guest_country_source;
$$;
create function pg_temp.pair(p_org text, p_key text) returns text language sql as $$
  select coalesce(guest_country, '-') || '/' || coalesce(guest_country_source, '-')
    from public.reservations where organization_id = (select id from org where k = p_org) and source_reservation_id = p_key;
$$;
create function pg_temp.want(p_name text, p_want text, p_seen text) returns void language sql as $$
  insert into results (name, ok, seen) values (p_name, p_want is not distinct from p_seen, p_seen);
$$;

-- ── 모양 · 권한 ──────────────────────────────────────────────────────────────
select pg_temp.want('shape: 제약 3개 모두 검증됨', '3', (select count(*)::text from pg_constraint
  where conrelid = 'public.reservations'::regclass and conname like 'reservations_guest_country%' and convalidated));
select pg_temp.want('shape: 트리거 이름이 updated_at 트리거 뒤', 'true', (select (max(tgname::text collate "C") = 'reservations_zz_guest_country')::text
  from pg_trigger where tgrelid = 'public.reservations'::regclass and not tgisinternal and (tgtype & 2) = 2));
select pg_temp.want('fn: invoker · search_path 고정', 'true', (select (not prosecdef and proconfig @> array['search_path=""'])::text
  from pg_proc where oid = 'public.reservations_keep_guest_country()'::regprocedure));
select pg_temp.want('fn: anon · authenticated 실행 불가', 'false', (has_function_privilege('anon', 'public.reservations_keep_guest_country()', 'execute')
  or has_function_privilege('authenticated', 'public.reservations_keep_guest_country()', 'execute'))::text);

select pg_temp.want('fn(표시): invoker · search_path 고정 · 브라우저 실행 불가', 'true', (select (not prosecdef and proconfig @> array['search_path=""']
  and not has_function_privilege('anon', oid, 'execute') and not has_function_privilege('authenticated', oid, 'execute'))::text
  from pg_proc where oid = 'public.reservations_mark_guest_country_named()'::regprocedure));

-- ── service_role: 강한 근거가 이긴다 ─────────────────────────────────────────
set local role service_role;
do $$
declare
  v_rank text[] := array['language', 'phone', 'channel', 'passport'];
  v_key text;
begin
  -- 근거 4 × 4 조합 + 빈 값. 새 근거가 같거나 강하면 새 값, 아니면 그대로.
  for i in 1..4 loop
    for j in 1..4 loop
      v_key := format('m%s%s::room::R', i, j);
      perform pg_temp.save('a', v_key, 'HK', v_rank[i], 'm' || i || j);
      perform pg_temp.save('a', v_key, 'TW', v_rank[j], 'm' || i || j);
      perform pg_temp.want(format('순위: %s 위에 %s', v_rank[i], v_rank[j]),
        case when j >= i then 'TW/' || v_rank[j] else 'HK/' || v_rank[i] end, pg_temp.pair('a', v_key));
    end loop;
    perform pg_temp.save('a', v_key, null, null, 'm' || i || '4');
    perform pg_temp.want(format('빈 값은 지우지 않는다(%s 뒤 passport)', v_rank[i]), 'TW/passport', pg_temp.pair('a', v_key));
  end loop;
end;
$$;

-- UPDATE 길(웹훅의 같은 줄 고치기) · 나라를 아예 안 보내는 옛 앱.
select pg_temp.save('a', 'u::room::R', 'HK', 'phone', 'u');
update public.reservations set guest_country = null, guest_country_source = null, room_label = 'R2' where source_reservation_id = 'u::room::R' and organization_id = (select id from org where k = 'a');
select pg_temp.want('update: 빈 값 + 다른 칸 수정 → 나라 유지', 'HK/phone', pg_temp.pair('a', 'u::room::R'));
select pg_temp.want('update: 다른 칸은 바뀜', 'R2', (select room_label from public.reservations where source_reservation_id = 'u::room::R' and organization_id = (select id from org where k = 'a')));
update public.reservations set status = 'cancelled' where source_reservation_id = 'u::room::R' and organization_id = (select id from org where k = 'a');
select pg_temp.want('update: 나라 칸을 모르는 쓰기(취소) → 유지', 'HK/phone', pg_temp.pair('a', 'u::room::R'));

-- ── 같은 줄에 다른 Beds24 예약이 덮여 쓰인다: 옛 손님의 나라를 이어받지 않는다 ──
do $$
declare
  v_org uuid := (select id from org where k = 'a');
begin
  perform pg_temp.save('a', 'x1::room::R', 'US', 'channel', '700');
  perform pg_temp.save('a', 'x1::room::R', 'KR', 'language', '701');
  perform pg_temp.want('다른 예약: 약해도 새 값', 'KR/language', pg_temp.pair('a', 'x1::room::R'));
  perform pg_temp.save('a', 'x1::room::R', 'KR', 'language', '702');
  perform pg_temp.want('다른 예약: 우연히 같은 나라면 그대로 저장', 'KR/language', pg_temp.pair('a', 'x1::room::R'));
  perform pg_temp.save('a', 'x1::room::R', null, null, '703');
  perform pg_temp.want('다른 예약: 모르면 비움', '-/-', pg_temp.pair('a', 'x1::room::R'));

  perform pg_temp.save('a', 'x2::room::R', 'US', 'channel', '710');
  update public.reservations set raw_payload = '{"bookId": "711"}' where organization_id = v_org and source_reservation_id = 'x2::room::R';
  perform pg_temp.want('다른 예약: 나라 칸 없이 원본만 바꿔도 비움', '-/-', pg_temp.pair('a', 'x2::room::R'));

  perform pg_temp.save('a', 'x3::room::R', 'US', 'channel', '720');
  update public.reservations set raw_payload = '{"id": 720, "status": "cancelled"}' where organization_id = v_org and source_reservation_id = 'x3::room::R';
  perform pg_temp.want('같은 예약: 원본만 바꾸면(취소) 유지 · 번호 칸 이름이 달라도', 'US/channel', pg_temp.pair('a', 'x3::room::R'));
  perform pg_temp.save('a', 'x3::room::R', null, null, null);
  perform pg_temp.want('번호를 모르는 새 원본: 유지', 'US/channel', pg_temp.pair('a', 'x3::room::R'));
  perform pg_temp.save('a', 'x3::room::R', 'KR', 'language', '721');
  perform pg_temp.want('번호를 모르던 줄: 예전 규칙(강한 값 유지)', 'US/channel', pg_temp.pair('a', 'x3::room::R'));

  -- 한 문장 · 한 트랜잭션의 여러 줄: 앞 줄의 「나라 칸을 썼다」 표시가 뒤 줄로 새지 않는다.
  perform pg_temp.save('a', 'x4::room::R', 'US', 'channel', '730');
  perform pg_temp.save('a', 'x5::room::R', 'FR', 'channel', '731');
  update public.reservations set guest_country = 'CA', guest_country_source = 'channel' where organization_id = v_org and source_reservation_id = 'x4::room::R';
  update public.reservations set raw_payload = jsonb_build_object('bookId', source_reservation_id) where organization_id = v_org and source_reservation_id in ('x4::room::R', 'x5::room::R');
  perform pg_temp.want('다른 예약: 표시가 다음 수정으로 새지 않음', '-/- -/-', pg_temp.pair('a', 'x4::room::R') || ' ' || pg_temp.pair('a', 'x5::room::R'));
end;
$$;

-- ── 방 이동: 새 줄이 이어받는다 ──────────────────────────────────────────────
select pg_temp.save('a', 'mv::room::A', 'HK', 'phone', '900');
select pg_temp.save('a', 'mv::room::B', null, null, '900');
select pg_temp.want('이동: 빈 새 줄이 이어받음', 'HK/phone', pg_temp.pair('a', 'mv::room::B'));
select pg_temp.save('a', 'mv::room::C', 'TW', 'channel', '900');
select pg_temp.want('이동: 새 줄이 더 강하면 새 값', 'TW/channel', pg_temp.pair('a', 'mv::room::C'));
select pg_temp.save('a', 'mv::room::D', 'KR', 'language', '900');
select pg_temp.want('이동: 가장 강한 옛 줄에서', 'TW/channel', pg_temp.pair('a', 'mv::room::D'));
select pg_temp.save('a', 'mv::room::E', null, null, '901');
select pg_temp.want('이동: 같은 채널 번호 · 다른 예약(그룹)은 안 섞임', '-/-', pg_temp.pair('a', 'mv::room::E'));
select pg_temp.save('a', 'mv::room::F', null, null, null);
select pg_temp.want('이동: 예약번호를 모르면 이어받지 않음', '-/-', pg_temp.pair('a', 'mv::room::F'));
select pg_temp.save('b', 'mv::room::B', null, null, '900');
select pg_temp.want('이동: 다른 회사의 같은 번호는 안 섞임', '-/-', pg_temp.pair('b', 'mv::room::B'));

-- ── 잘못된 값 거절 ───────────────────────────────────────────────────────────
select pg_temp.want('check: 소문자', '23514', pg_temp.try($q$select pg_temp.save('a', 'c1::room::R', 'hk', 'phone', 'c1')$q$));
select pg_temp.want('check: 세 글자', '23514', pg_temp.try($q$select pg_temp.save('a', 'c2::room::R', 'HKG', 'phone', 'c2')$q$));
select pg_temp.want('check: 모르는 근거', '23514', pg_temp.try($q$select pg_temp.save('a', 'c3::room::R', 'HK', 'guess', 'c3')$q$));
select pg_temp.want('check: 근거 없는 나라', '23514', pg_temp.try($q$select pg_temp.save('a', 'c4::room::R', 'HK', null, 'c4')$q$));
select pg_temp.want('check: 나라 없는 근거', '23514', pg_temp.try($q$select pg_temp.save('a', 'c5::room::R', null, 'phone', 'c5')$q$));

-- ── updated_at: 나라만 채우면 그대로, 다른 칸이 바뀌면 움직인다 ──────────────
select pg_temp.save('a', 't::room::R', null, null, 't');
reset role;
alter table public.reservations disable trigger user;
update public.reservations set updated_at = '2026-01-01T00:00:00Z' where source_reservation_id = 't::room::R' and organization_id = (select id from org where k = 'a');
alter table public.reservations enable trigger user;
set local role service_role;
update public.reservations set guest_country = 'HK', guest_country_source = 'phone' where source_reservation_id = 't::room::R' and organization_id = (select id from org where k = 'a');
select pg_temp.want('updated_at: 나라만 → 그대로 · 나라는 저장', '2026-01-01 HK/phone', (select to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD') from public.reservations where source_reservation_id = 't::room::R' and organization_id = (select id from org where k = 'a')) || ' ' || pg_temp.pair('a', 't::room::R'));
update public.reservations set guest_country = 'SG', guest_country_source = 'phone', guest_name = 'H' where source_reservation_id = 't::room::R' and organization_id = (select id from org where k = 'a');
select pg_temp.want('updated_at: 다른 칸도 → 움직임', 'true', (select (updated_at = now())::text from public.reservations where source_reservation_id = 't::room::R' and organization_id = (select id from org where k = 'a')));

-- ── 브라우저 역할: 새 칸을 읽지도 쓰지도 못한다 ─────────────────────────────
reset role;
set local role authenticated;
select pg_temp.want('authenticated: 원래 칸은 읽기 문법 통과', 'ok', pg_temp.try('select id, check_in_date from public.reservations limit 1'));
select pg_temp.want('authenticated: 나라 칸 읽기 거부', '42501', pg_temp.try('select guest_country from public.reservations limit 1'));
select pg_temp.want('authenticated: 근거 칸 읽기 거부', '42501', pg_temp.try('select guest_country_source from public.reservations limit 1'));
select pg_temp.want('authenticated: 나라 칸 쓰기 거부', '42501', pg_temp.try($q$update public.reservations set guest_country = 'KR', guest_country_source = 'passport'$q$));
reset role;
set local role anon;
select pg_temp.want('anon: 나라 칸 읽기 거부', '42501', pg_temp.try('select guest_country from public.reservations limit 1'));
reset role;

select name || ' | ' || case when ok then 'PASS' else 'FAIL' end || ' | ' || coalesce(seen, '(null)') from results order by n;
select '합계 | ' || case when bool_and(ok) then 'PASS' else 'FAIL' end || ' | 통과 ' || count(*) filter (where ok) || ' · 실패 ' || count(*) filter (where not coalesce(ok, false)) from results;
rollback;
