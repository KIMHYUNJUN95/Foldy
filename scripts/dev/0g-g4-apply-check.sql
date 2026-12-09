-- 0-G G4 적용 확인 — **읽기 전용**(운영 DB 에서 돌려도 안전: 세션 임시 표만 만들고 업무 표는 개수만 센다. 임시 표를 쓰므로 `read only` 연결에서는 못 돌린다). 마이그레이션 202612110101 적용 전 · 뒤에 같은 파일을 돌린다.
-- 기준: docs/engineering/17-appendix/17e-0G.md §7 · docs/engineering/05-rls-permissions.md 「0-G G4」.
--
-- 적용 뒤 기대(state = 'after'):
--   table_exists = 'true'
--   has_org_column = 'false'                     — 회사 칸 없음
--   rls_enabled = 'true'
--   policies = 'delete:1,insert:1,select:1,update:1'
--   policy_select_exact · policy_insert_exact · policy_update_exact · policy_delete_exact = 'true'
--                                                — pg_policies 의 qual / with_check 가 기대 문자열과 **정확히** 같음(or true 같은 넓힘을 잡음)
--   check_defs_exact = 'true'                    — CHECK 4개 정의가 기대와 정확히 같음(길이 · 심각도 · 기간)
--   update_columns = 'body_en,body_ja,body_ko,ends_at,severity,starts_at,title_en,title_ja,title_ko'
--                                                — authenticated 가 UPDATE 할 수 있는 칸(created_by · updated_* 는 없음)
--   audit_trigger = 'platform_notices_set_audit' — 만든 사람 고정 · 고친 사람 · 때 채우기
--   checks = CHECK 4개(platform_notices_body_check,…_severity_check,…_title_check,…_window_check)
--   anon_privileges = 0
--   authenticated_bad_privileges = 0             — TRUNCATE · REFERENCES · TRIGGER 없음
--   authenticated_privileges = 'DELETE,INSERT,SELECT'          — 표 단위 권한. UPDATE 는 칸 단위라 여기 없고 update_columns 에 있다
--   rows_total                                   — 참고(개수만, 내용 안 읽음)
-- 실행: Supabase SQL 편집기 또는 psql. 세션 임시 표만 쓴다. 결과는 마지막 select 하나(name | value | before/after).

create temp table if not exists g4_check (item text, value text) on commit preserve rows;
truncate g4_check;

insert into g4_check
select 'table_exists', (to_regclass('public.platform_notices') is not null)::text;

insert into g4_check
select 'has_org_column', exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'platform_notices' and column_name = 'organization_id'
)::text
where to_regclass('public.platform_notices') is not null;

insert into g4_check
select 'rls_enabled', c.relrowsecurity::text
from pg_class c where c.oid = to_regclass('public.platform_notices');

insert into g4_check
select 'policies', coalesce((
  select string_agg(cmd || ':' || n, ',' order by cmd)
  from (select lower(cmd) as cmd, count(*) as n from pg_policies
        where schemaname = 'public' and tablename = 'platform_notices' group by lower(cmd)) t
), '')
where to_regclass('public.platform_notices') is not null;

-- 정책 본문 정확 비교(pg_policies 가 보여 주는 모양 그대로).
insert into g4_check
select 'policy_' || lower(p.cmd) || '_exact',
       ((coalesce(p.qual, '') || '|' || coalesce(p.with_check, '')) = e.expected)::text
from pg_policies p
join (values
  ('SELECT', '(( SELECT is_platform_admin() AS is_platform_admin) OR ((starts_at <= now()) AND (now() < ends_at)))|'),
  ('INSERT', '|(( SELECT is_platform_admin() AS is_platform_admin) AND (created_by = ( SELECT auth.uid() AS uid)))'),
  ('UPDATE', '( SELECT is_platform_admin() AS is_platform_admin)|( SELECT is_platform_admin() AS is_platform_admin)'),
  ('DELETE', '( SELECT is_platform_admin() AS is_platform_admin)|')
) as e(cmd, expected) on e.cmd = p.cmd
where p.schemaname = 'public' and p.tablename = 'platform_notices'
  and to_regclass('public.platform_notices') is not null;

insert into g4_check
select 'check_defs_exact', (
  select string_agg(conname || '|' || pg_get_constraintdef(oid), E'\n' order by conname)
  from pg_constraint where conrelid = to_regclass('public.platform_notices') and contype = 'c'
) = concat_ws(E'\n',
  'platform_notices_body_check|CHECK ((platform_notice_text_ok(body_ko, 1000) AND platform_notice_text_ok(body_ja, 1000) AND platform_notice_text_ok(body_en, 1000)))',
  'platform_notices_severity_check|CHECK ((severity = ANY (ARRAY[''info''::text, ''warning''::text, ''critical''::text])))',
  'platform_notices_title_check|CHECK ((platform_notice_text_ok(title_ko, 120) AND platform_notice_text_ok(title_ja, 120) AND platform_notice_text_ok(title_en, 120)))',
  'platform_notices_window_check|CHECK ((ends_at > starts_at))'
)
where to_regclass('public.platform_notices') is not null;

insert into g4_check
select 'update_columns', coalesce(string_agg(column_name, ',' order by column_name), '')
from information_schema.column_privileges
where table_schema = 'public' and table_name = 'platform_notices' and grantee = 'authenticated' and privilege_type = 'UPDATE'
  and to_regclass('public.platform_notices') is not null;

insert into g4_check
select 'audit_trigger', coalesce(string_agg(tgname, ','), '')
from pg_trigger
where tgrelid = to_regclass('public.platform_notices') and not tgisinternal
  and to_regclass('public.platform_notices') is not null;

insert into g4_check
select 'checks', coalesce((
  select string_agg(conname, ',' order by conname) from pg_constraint
  where conrelid = to_regclass('public.platform_notices') and contype = 'c'
), '')
where to_regclass('public.platform_notices') is not null;

insert into g4_check
select 'anon_privileges', count(*)::text
from information_schema.role_table_grants
where table_schema = 'public' and table_name = 'platform_notices' and grantee = 'anon'
having to_regclass('public.platform_notices') is not null;

insert into g4_check
select 'authenticated_bad_privileges', count(*)::text
from information_schema.role_table_grants
where table_schema = 'public' and table_name = 'platform_notices' and grantee = 'authenticated'
  and privilege_type in ('TRUNCATE', 'REFERENCES', 'TRIGGER')
having to_regclass('public.platform_notices') is not null;

insert into g4_check
select 'authenticated_privileges', coalesce(string_agg(privilege_type, ',' order by privilege_type), '')
from information_schema.role_table_grants
where table_schema = 'public' and table_name = 'platform_notices' and grantee = 'authenticated'
having to_regclass('public.platform_notices') is not null;

do $$
begin
  if to_regclass('public.platform_notices') is not null then
    execute 'insert into g4_check select ''rows_total'', count(*)::text from public.platform_notices';
  end if;
end;
$$;

select item as name,
       value,
       case when to_regclass('public.platform_notices') is not null then 'after' else 'before' end as state
from g4_check
order by item;
