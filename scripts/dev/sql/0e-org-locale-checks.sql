-- PMS 0-E 확인 SQL — 202612070001_org_locale_columns.sql 을 올린 **로컬 · 시험 DB 에서만**. 운영 DB 에서 돌리지 않는다.
-- 전체가 begin … rollback 이라 아무것도 남기지 않는다. 각 단계는 savepoint 로 감싸 실패를 기대값으로 확인한다.
-- 대표 · 플랫폼 운영자 uid 는 그 DB 의 실제 값으로 바꾼다(:owner_uid · :admin_uid · :org_id — psql -v 로 넘김).
--   psql "$LOCAL_DB_URL" -v owner_uid=… -v admin_uid=… -v org_id=… -f scripts/dev/sql/0e-org-locale-checks.sql
-- 같은 내용을 PGlite 로 자동 시험: src/lib/__tests__/org-locale-migration.test.ts(FOLDY_PGLITE_DIR).

begin;

-- 1) 기존 회사 값이 채워져 있고, 네 칸 기본값이 없다
select id, name, timezone, currency_code, country_code, default_locale from public.organizations;
select column_name, column_default, is_nullable from information_schema.columns
 where table_schema = 'public' and table_name = 'organizations'
   and column_name in ('timezone', 'currency_code', 'country_code', 'default_locale');  -- 기대: column_default 모두 null

-- 2) 네 칸 없이 insert → 23502
do $$ begin
  insert into public.organizations (name, slug) values ('0e-check', '0e-check');
  raise exception 'FAIL: insert without locale columns passed';
exception when not_null_violation then raise notice 'ok: not null';
end $$;
rollback to 
-- 3) Mars/Base → invalid_timezone · 'yen' → check 위반
do $$ begin
  insert into public.organizations (name, slug, timezone, currency_code, country_code, default_locale)
    values ('0e-mars', '0e-mars', 'Mars/Base', 'JPY', 'JP', 'ja');
  raise exception 'FAIL: Mars/Base passed';
exception when invalid_parameter_value then raise notice 'ok: invalid_timezone';
end $$;
do $$ begin
  update public.organizations set currency_code = 'yen' where id = (select id from public.organizations limit 1);
  raise exception 'FAIL: yen passed';
exception when check_violation then raise notice 'ok: currency check';
end $$;

select set_config('foldy.org_id', :'org_id', true);

-- 4) 대표 역할로 timezone → org_locale_locked, name · default_locale 은 통과
select set_config('request.jwt.claim.sub', :'owner_uid', true);
select set_config('request.jwt.claims', json_build_object('sub', :'owner_uid', 'role', 'authenticated')::text, true);
set local role authenticated;
do $$ begin
  update public.organizations set timezone = 'Asia/Seoul' where id = current_setting('foldy.org_id', true)::uuid;
  raise exception 'FAIL: owner changed timezone (owner_uid 가 그 회사 대표인지 확인)';
exception when insufficient_privilege then raise notice 'ok: org_locale_locked — %', sqlerrm;
end $$;
reset role;
set local role authenticated;
update public.organizations set name = name, default_locale = 'ja' where id = :'org_id';  -- 기대: UPDATE 1
reset role;

-- 5) 플랫폼 운영자 · 서비스 역할 → 통과
select set_config('request.jwt.claim.sub', :'admin_uid', true);
select set_config('request.jwt.claims', json_build_object('sub', :'admin_uid', 'role', 'authenticated')::text, true);
set local role authenticated;
update public.organizations set timezone = 'Asia/Seoul' where id = :'org_id';  -- 기대: UPDATE 1
reset role;
set local role service_role;
update public.organizations set timezone = 'Asia/Tokyo' where id = :'org_id';  -- 기대: UPDATE 1
reset role;

rollback;
