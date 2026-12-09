-- 0-G G2 적용 확인 — **읽기 전용.** 마이그레이션 202612090101~0107 적용 전 · 뒤에 같은 파일을 돌려 상태를 본다.
-- 기준: docs/engineering/17-appendix/17e-0G.md §G2 · docs/engineering/05-rls-permissions.md 「0-G G2」.
--
-- 적용 전 기대: state = 'before' — 운영자 갈래 정책 125개(바꿀 것 110 = 없앨 것 80 + G3 비상 열람으로 넘길 것 30),
--               platform_bypass=true 키 > 0, 도우미 함수 · 트리거에 is_platform_admin 이 남아 있음.
-- 적용 뒤 기대: state = 'after'  — 운영자 갈래가 남은 정책 14개(그대로 둘 것 6 + G3 에서 바꿀 것 8, 아래 목록)뿐
--               (0108 이 organizations UPDATE 갈래를 지워 15 → 14), 목록 밖 0, public 함수 중 platform 을 부르는 것은
--               허용 4개(has_capability · guard_org_locale_change · claim_first_platform_admin · is_platform_admin)뿐,
--               platform_bypass 기본값 false, has_capability 가 platform_bypass 를 읽지 않음.
-- Q1: 레지스트리 · 시드(202609100001 생성 구간)를 다시 만들면 capability_policies.platform_bypass 가 true 로 돌아올 수 있다.
--     판정에는 쓰지 않으므로 이 확인은 「값」이 아니라 「has_capability 가 읽지 않음」을 기준으로 한다(칼럼은 삭제 때 정리).
-- 실행: Supabase SQL 편집기 또는 psql. 결과는 마지막 select 하나(편집기는 마지막 결과만 보여 준다).

do $$
begin
  -- G1(202612080401)이 먼저 들어가 있어야 한다 — 새 읽기 정책 12개(제안함 관리 4 + 할 일 관리 8).
  if (select count(*) from pg_policies
      where schemaname = 'public'
        and (policyname like 'suggestion managers can read %' or policyname like 'task managers can read %')) <> 12 then
    raise exception 'G2 확인: 202612080401 의 정책 12개가 없다 — G1 마이그레이션부터 적용할 것';
  end if;
end;
$$;

create temp table if not exists g2_check (item text, value text) on commit preserve rows;
truncate g2_check;

with allowed(tbl, pol) as (
  values
    -- KEEP — 운영자 전용 표 · 회사 읽기 · 회사 만들기(G2 범위 밖, organizations UPDATE 는 0108 에서 갈래 삭제)
    ('organizations', 'members can read own organization'),
    ('organizations', 'platform admins can create organizations'),
    ('platform_admins', 'platform admins can manage platform admins'),
    ('platform_admins', 'platform admins can read platform admins'),
    ('beds24_sync_locks', 'platform admins can manage sync locks'),
    ('beds24_sync_locks', 'platform admins can read sync locks'),
    -- REPLACE — G3 에서 비상 열람(has_platform_access)으로 바꿀 것
    ('auto_message_runs', 'auto message runs: viewers can read'),
    ('beds24_block_logs', 'platform admins can manage block logs'),
    ('beds24_price_jobs', 'platform admins can manage price jobs'),
    ('beds24_webhook_events', 'platform admins can manage webhook events'),
    ('beds24_webhook_events', 'platform admins can read webhook events'),
    ('guest_message_backfill_state', 'guest message backfill: managers can read'),
    ('guest_message_channel_state', 'guest message channel state: managers can read'),
    ('price_change_logs', 'platform admins can manage price logs')
),
platform_policies as (
  select p.schemaname, p.tablename, p.policyname
  from pg_policies p
  where coalesce(p.qual, '') || coalesce(p.with_check, '') ~* 'platform'
)
insert into g2_check
select 'policies_with_platform_branch', count(*)::text from platform_policies
union all
select 'outside_keep_replace', count(*)::text
from platform_policies pp
where not (pp.schemaname = 'public' and exists (select 1 from allowed a where a.tbl = pp.tablename and a.pol = pp.policyname))
union all
select 'outside_keep_replace_sample', coalesce(string_agg(pp.tablename || ' :: ' || pp.policyname, ' | ' order by pp.tablename), '')
from (
  select * from platform_policies pp
  where not (pp.schemaname = 'public' and exists (select 1 from allowed a where a.tbl = pp.tablename and a.pol = pp.policyname))
  order by tablename limit 10
) pp;

insert into g2_check
select 'capability_policies_platform_bypass_true', count(*)::text from public.capability_policies where platform_bypass
union all
select 'capability_policies_platform_bypass_default',
  coalesce((select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d
            join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
            where d.adrelid = 'public.capability_policies'::regclass and a.attname = 'platform_bypass'), '(none)')
union all
select 'has_capability_reads_platform_bypass',
  (select (p.prosrc ~ 'platform_bypass')::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'has_capability')
union all
select 'helpers_with_platform_branch',
  coalesce((select string_agg(p.proname, ', ' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public'
              and p.proname in ('can_view_payroll', 'can_manage_attendance_payroll', 'is_leave_approver', 'can_manage_transport',
                                'read_profile', 'selected_organization_ids',
                                'enforce_lost_item_processing', 'enforce_maintenance_report_processing',
                                'enforce_order_request_insert', 'enforce_order_request_processing')
              and p.prosrc ~* 'platform'), '')
union all
select 'functions_with_platform_outside_allowlist',
  coalesce((select string_agg(p.proname, ', ' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prokind in ('f', 'p')
              -- 운영자 판정만 본다(손님 채널 이름 'platform' · 비용 한도 p_platform_cap 같은 다른 뜻은 빼고).
              and coalesce(p.prosrc, '') ~* '(platform_admins|is_platform_admin|platform_bypass)'
              and p.proname not in ('has_capability', 'guard_org_locale_change', 'claim_first_platform_admin', 'is_platform_admin')), '')
union all
select 'org_selected_restrictive_policies', count(*)::text from pg_policies
where policyname like '%org selected%' and permissive = 'RESTRICTIVE';

select item, value,
  case
    when (select value from g2_check where item = 'outside_keep_replace') = '0'
     and (select value from g2_check where item = 'policies_with_platform_branch') = '14'
     and (select value from g2_check where item = 'capability_policies_platform_bypass_default') = 'false'
     and (select value from g2_check where item = 'has_capability_reads_platform_bypass') = 'false'
     and (select value from g2_check where item = 'helpers_with_platform_branch') = ''
     and (select value from g2_check where item = 'functions_with_platform_outside_allowlist') = ''
    then 'after'
    else 'before'
  end as state
from g2_check
order by item;
