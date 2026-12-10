-- 0-J J3a 적용 확인 · 차이 지문 — **실제 표에는 쓰지 않는다**(세션 임시 표만 · 사람 이름 · 메일은 읽지 않는다).
-- 출력: 사람마다 `org8|user8|role|lost|gained`(잃는 키 · 얻는 키) + 차이 지문(md5) + 점검 항목. 앞 8글자만 찍는다(지문은 전체 id 로 만든다).
-- 기준: docs/engineering/17-appendix/17f-0J-roles.md §5 J3 · docs/engineering/07-environment-setup.md 「0-J J3」.
--
-- 쓰는 법(07 「0-J J3」 순서):
--   ① dry-run — 이 파일을 그대로 돌린다(v_expected_md5 = ''). 지금 판정(has_capability) 과 단계 판정(has_tier_capability) 의 차이를
--      사람별로 보여 준다. 아무것도 바꾸지 않는다(임시 표뿐).
--   ② 사용자가 차이 목록을 확인한다(허용: 대표 suggestion.manage_any · 사무 관리자 correction_takeover 얻음 — 2026-12-10 승인).
--   ③ 실제 실행 — 한 거래로: `begin;` + 이 파일(v_expected_md5 에 ① 의 md5) + 202612140101_j3_tier_capability_switch.sql 본문.
--      표 3개를 잠근 채(share row exclusive) 차이를 다시 계산하고 ① 과 다르면 예외 → 마이그레이션까지 모두 되돌린다.
--      (마이그레이션 안의 `begin;` 은 경고만 내고 지나가고, 끝의 `commit;` 이 전부 확정한다.)
--   ④ 적용 뒤 — 이 파일을 다시 돌린다(v_expected_md5 = ''). state = 'after', diff_rows = '0', 아래 기대값.
--
-- 적용 뒤 기대(state = 'after'):
--   diff_rows = '0'                         — has_capability = has_tier_capability (모든 활성 멤버 × 모든 키)
--   tier_null_all = '0' · tier_nullable = 'NO'
--   has_capability_delegates = 'true'       — 본문이 has_tier_capability 를 부른다
--   has_capability_acl                      — 적용 전과 같음. 운영 = postgres · authenticated · service_role(anon 은 보안 점검에서 이미 회수)
--                                             로컬은 anon 이 남아 있을 수 있다 — 마이그레이션은 authenticated 실행만 확인한다
--   apply_membership_change_args            — … p_status membership_status DEFAULT NULL::membership_status, p_tier org_tier DEFAULT NULL::org_tier
--   apply_membership_change_client_execute = 'false|false'  — anon | authenticated
--   fill_tier_remaps_on_role_change = 'false'
--   archive_rows                            — 적용 때 살아 있던 개인 부여 · 막기 수(원래 표 overrides_active 와 같은 시점 값)
--   overrides_total                         — 원래 표 줄 수(J3 는 지우지 · 회수하지 않는다 — 전과 같아야 한다)
-- 주의: has_capability(지금 판정) 는 개인 부여의 expires_at 을 now() 와 비교한다 — ① 과 ③ 사이에 만료되는 부여가 있으면 지문이 달라져
--       ③ 이 멈춘다. 그때는 ① 부터 다시.

drop table if exists pg_temp.j3_cells;
drop table if exists pg_temp.j3_diff;
drop table if exists pg_temp.j3_check;
create temp table j3_check (item text, value text);

do $do$
declare
  -- ③ 실제 실행 때만 ① 의 md5 를 넣는다. 비어 있으면 확인만(dry-run · 적용 뒤).
  v_expected_md5 constant text := '';
  v_md5 text;
begin
  -- 실제 실행(바깥 begin 안)에서는 이 잠금이 commit 까지 간다. psql 자동 커밋에서는 이 블록이 끝나면 풀린다(dry-run 은 상관없음).
  set local lock_timeout = '5s';
  lock table public.memberships, public.membership_permission_overrides, public.platform_admins in share row exclusive mode;

  if exists (select 1 from public.memberships m where m.status = 'active' and m.tier is null) then
    raise exception 'j3 check: active memberships with null tier exist';
  end if;

  -- SQL 직접 실행이라 auth.uid() 가 null — 두 함수 모두 「자기 자신만」 검사를 통과한다.
  create temp table j3_cells as
  select m.organization_id, m.user_id, m.role, cp.capability,
         public.has_capability(m.organization_id, m.user_id, cp.capability) as now_allowed,
         public.has_tier_capability(m.organization_id, m.user_id, cp.capability) as tier_allowed
  from public.memberships m
  cross join public.capability_policies cp
  where m.status = 'active';

  create temp table j3_diff as
  select c.organization_id, c.user_id, c.role::text as role,
         coalesce(string_agg(c.capability, ',' order by c.capability) filter (where c.now_allowed and not c.tier_allowed), '') as lost,
         coalesce(string_agg(c.capability, ',' order by c.capability) filter (where c.tier_allowed and not c.now_allowed), '') as gained
  from j3_cells c
  group by c.organization_id, c.user_id, c.role
  having bool_or(c.now_allowed is distinct from c.tier_allowed);

  select md5(coalesce(string_agg(concat_ws('|', d.organization_id, d.user_id, d.role, d.lost, d.gained), E'\n'
                                 order by d.organization_id, d.user_id), ''))
    into v_md5
  from j3_diff d;

  insert into j3_check values ('diff_md5', v_md5), ('diff_rows', (select count(*) from j3_diff)::text);

  if v_expected_md5 <> '' and v_md5 is distinct from v_expected_md5 then
    raise exception 'j3 check: diff fingerprint % differs from the dry-run value %', v_md5, v_expected_md5;
  end if;
end;
$do$;

insert into j3_check
select 'state',
       case when pg_get_functiondef('public.has_capability(uuid,uuid,text)'::regprocedure) like '%has_tier_capability%'
            then 'after' else 'before' end;
insert into j3_check
select 'has_capability_delegates',
       (pg_get_functiondef('public.has_capability(uuid,uuid,text)'::regprocedure) like '%has_tier_capability%')::text;
insert into j3_check
select 'has_capability_acl', proacl::text from pg_proc where oid = 'public.has_capability(uuid,uuid,text)'::regprocedure;
insert into j3_check select 'tier_null_all', count(*)::text from public.memberships where tier is null;
insert into j3_check
select 'tier_nullable', is_nullable from information_schema.columns
where table_schema = 'public' and table_name = 'memberships' and column_name = 'tier';
insert into j3_check
select 'apply_membership_change_args', coalesce(string_agg(pg_get_function_arguments(p.oid), ' / '), '')
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'apply_membership_change';
insert into j3_check
select 'apply_membership_change_client_execute',
       coalesce(string_agg(has_function_privilege('anon', p.oid, 'execute')::text || '|'
                           || has_function_privilege('authenticated', p.oid, 'execute')::text, ' / '), '')
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'apply_membership_change';
insert into j3_check
select 'fill_tier_remaps_on_role_change',
       (pg_get_functiondef('public.memberships_fill_tier()'::regprocedure) ~* 'old\.role')::text;
insert into j3_check
select 'archive_rows',
       case when to_regclass('public.membership_permission_overrides_j3_archive') is null then 'none'
            else (xpath('/row/c/text()', query_to_xml('select count(*) as c from public.membership_permission_overrides_j3_archive', false, true, '')))[1]::text
       end;
insert into j3_check select 'overrides_total', count(*)::text from public.membership_permission_overrides;
insert into j3_check
select 'overrides_active', count(*)::text from public.membership_permission_overrides
where revoked_at is null and (expires_at is null or expires_at > now());
insert into j3_check
select 'tier_by_role', coalesce(string_agg(r || ':' || t || '=' || n, ',' order by r, t), '')
from (select role::text as r, coalesce(tier::text, 'null') as t, count(*) as n
      from public.memberships where status = 'active' group by 1, 2) s;

-- 결과 하나: 위는 점검 항목, 아래는 사람별 차이(org8|user8|role|lost|gained).
select kind, line
from (
  select 0 as ord, 'check' as kind, item || ' = ' || coalesce(value, 'null') as line, item as sort_key
  from j3_check
  union all
  select 1, 'diff',
         concat_ws('|', left(d.organization_id::text, 8), left(d.user_id::text, 8), d.role,
                   'lost:' || d.lost, 'gained:' || d.gained),
         d.organization_id::text || d.role || d.user_id::text
  from j3_diff d
) s
order by ord, sort_key;
