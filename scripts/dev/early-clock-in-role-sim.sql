-- 이른 출근 막기 역할 시험 — **로컬 DB 전용**(마이그레이션도 시험도 한 트랜잭션, 마지막에 rollback). 운영에서 돌리지 않는다.
-- 돌리기(마이그레이션이 아직 없는 로컬이면 파일의 begin/commit 을 빼고 앞에 붙인다):
--   { echo 'begin;'; grep -vxE 'begin;|commit;' supabase/migrations/202701170101_attendance_early_clock_in.sql; \
--     grep -vxE 'begin;' scripts/dev/early-clock-in-role-sim.sql; } | docker exec -i supabase_db_local-sb psql -U postgres -At -v ON_ERROR_STOP=1
-- 줄마다 「이름 | PASS/FAIL | 본 값」. 마지막 줄 = 합계(FAIL 0 이어야 함). 시험용 회사 둘 · 사람 셋을 직접 만든다.
begin;

create temp table sim (k text primary key, v uuid);
insert into sim values ('orgA', gen_random_uuid()), ('orgB', gen_random_uuid()), ('staffA', gen_random_uuid()), ('staffB', gen_random_uuid()), ('outsider', gen_random_uuid());
grant select on sim to authenticated, anon, service_role;
create temp table results (n serial, name text, ok boolean, seen text);
grant select, insert on results to authenticated, anon, service_role;
grant usage on sequence results_n_seq to authenticated, anon, service_role;
create function pg_temp.v(p text) returns uuid language sql as $$ select v from sim where k = p $$;
create function pg_temp.act(p text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.v(p), 'role', 'authenticated')::text, true)
$$;
-- 오류면 sqlstate, 아니면 바뀐 줄 수.
create function pg_temp.try(p_sql text) returns text language plpgsql as $$
declare v_n bigint;
begin
  execute p_sql; get diagnostics v_n = row_count; return 'rows:' || v_n;
exception when others then return sqlstate;
end;
$$;

insert into auth.users (id, email, aud, role) select v, k || '-' || v || '@example.test', 'authenticated', 'authenticated' from sim where k in ('staffA', 'staffB', 'outsider');
insert into public.profiles (id, name, phone_number) select v, k, 'sim-' || v from sim where k in ('staffA', 'staffB', 'outsider') on conflict (id) do nothing;
insert into public.organizations (id, name, timezone, currency_code, country_code, default_locale) select v, k, 'Asia/Tokyo', 'JPY', 'JP', 'ko' from sim where k in ('orgA', 'orgB');
insert into public.memberships (organization_id, user_id, role, tier, status) values
  (pg_temp.v('orgA'), pg_temp.v('staffA'), 'staff', 'staff', 'active'), (pg_temp.v('orgB'), pg_temp.v('staffB'), 'staff', 'staff', 'active');

-- ── service_role ─────────────────────────────────────────────────────────────
set local role service_role;
insert into public.attendance_org_settings (organization_id) values (pg_temp.v('orgA'));
insert into results (name, ok, seen)
select 'service: 기본값 = 꺼짐 · 1 · 0', not early_clock_in_block_enabled and early_clock_in_open_minutes = 1 and late_grace_minutes = 0,
       concat_ws(',', early_clock_in_block_enabled, early_clock_in_open_minutes, late_grace_minutes)
  from public.attendance_org_settings where organization_id = pg_temp.v('orgA');
insert into public.attendance_org_settings (organization_id, early_clock_in_block_enabled, early_clock_in_open_minutes, late_grace_minutes) values (pg_temp.v('orgB'), true, 60, 120);
insert into results (name, ok, seen)
select 'check: ' || c.label, t.r = '23514', t.r
  from (values ('몇 분 전 61', 'early_clock_in_open_minutes = 61'), ('몇 분 전 -1', 'early_clock_in_open_minutes = -1'),
               ('봐주는 시간 121', 'late_grace_minutes = 121'), ('봐주는 시간 -1', 'late_grace_minutes = -1')) c(label, expr),
       lateral (select pg_temp.try(format('update public.attendance_org_settings set %s where organization_id = %L', c.expr, pg_temp.v('orgA'))) r) t;
insert into results (name, ok, seen)
select 'service: 설정 바꾸기', r = 'rows:1', r from pg_temp.try(format('update public.attendance_org_settings set early_clock_in_block_enabled = true where organization_id = %L', pg_temp.v('orgA'))) r;

-- 근무 새 칸
insert into results (name, ok, seen)
select 'session: ' || c.label, t.r = c.want, t.r
  from (values ('새 칸 없이(꺼진 회사 · 옛 코드)', 'null', 'null', 'rows:1'), ('기준 저장', '540', '''default''', 'rows:1'),
               ('0분 저장', '0', '''application''', 'rows:1'), ('1440 거부', '1440', '''default''', '23514'),
               ('모르는 출처 거부', '540', '''person''', '23514'), ('분만 있음 거부', '540', 'null', '23514'), ('출처만 있음 거부', 'null', '''default''', '23514')) c(label, m, s, want),
       lateral (select pg_temp.try(format(
         'insert into public.attendance_sessions (organization_id, user_id, operating_date, status, review_state, clock_in_at, clock_out_at, first_start_minutes, first_start_source) values (%L, %L, ''2026-12-17'', ''completed'', ''normal'', ''2026-12-17T00:00:00Z'', ''2026-12-17T01:00:00Z'', %s, %s)',
         pg_temp.v('orgA'), pg_temp.v('staffA'), c.m, c.s)) r) t;

-- 시도 기록
insert into results (name, ok, seen)
select 'attempt: ' || c.reason, t.r = c.want, t.r
  from (values ('too_early', 'rows:1'), ('open_session_exists', 'rows:1'), ('gps_inaccurate', 'rows:1'), ('nonsense', '23514')) c(reason, want),
       lateral (select pg_temp.try(format('insert into public.attendance_attempt_logs (organization_id, user_id, action_type, method, success, failure_reason) values (%L, %L, ''clock_in'', ''gps_qr'', false, %L)',
         pg_temp.v('orgA'), pg_temp.v('staffA'), c.reason)) r) t;
reset role;

-- ── 월 마감 트리거 · 급여 칸 ───────────────────────────────────────────────────
insert into public.attendance_month_snapshots (organization_id, user_id, target_month, status)
values (pg_temp.v('orgA'), pg_temp.v('staffA'), '2026-12-01', 'finalized');
insert into results (name, ok, seen)
select 'month guard: 마감된 달에도 새 칸만 바꾸기는 통과(급여 칸 아님)', r = 'rows:3', r
  from pg_temp.try(format('update public.attendance_sessions set first_start_minutes = null, first_start_source = null where organization_id = %L', pg_temp.v('orgA'))) r;
insert into results (name, ok, seen)
select 'month guard: 마감된 달의 출근 시각 바꾸기는 지금처럼 거부', r = 'P0001', r
  from pg_temp.try(format('update public.attendance_sessions set clock_in_at = clock_in_at + interval ''1 minute'' where organization_id = %L', pg_temp.v('orgA'))) r;

-- ── anon ─────────────────────────────────────────────────────────────────────
set local role anon;
insert into results (name, ok, seen) select 'anon: 읽기 거부', r = '42501', r from pg_temp.try('select 1 from public.attendance_org_settings') r;
insert into results (name, ok, seen) select 'anon: 쓰기 거부', r = '42501', r from pg_temp.try('update public.attendance_org_settings set late_grace_minutes = 5') r;
reset role;

-- ── 일반 구성원 · 다른 회사 · 소속 없음 ─────────────────────────────────────────
select pg_temp.act('staffA');
set local role authenticated;
insert into results (name, ok, seen) select '구성원: 자기 회사 줄만 읽음', count(*) = 1 and bool_and(organization_id = pg_temp.v('orgA')), count(*)::text from public.attendance_org_settings;
insert into results (name, ok, seen)
select '구성원: ' || c.label || ' 거부', t.r = '42501', t.r
  from (values ('넣기', format('insert into public.attendance_org_settings (organization_id) values (%L)', pg_temp.v('orgA'))),
               ('바꾸기', 'update public.attendance_org_settings set early_clock_in_block_enabled = false'),
               ('지우기', 'delete from public.attendance_org_settings')) c(label, q), lateral (select pg_temp.try(c.q) r) t;
insert into results (name, ok, seen) select '구성원: 근무 새 칸 직접 쓰기 불가', r in ('42501', 'rows:0'), r from pg_temp.try('update public.attendance_sessions set first_start_minutes = 0, first_start_source = ''default''') r;
reset role;
select pg_temp.act('staffB');
set local role authenticated;
insert into results (name, ok, seen) select '다른 회사: A 회사 설정 안 보임', count(*) = 0, count(*)::text from public.attendance_org_settings where organization_id = pg_temp.v('orgA');
reset role;
select pg_temp.act('outsider');
set local role authenticated;
insert into results (name, ok, seen) select '소속 없음: 0줄', count(*) = 0, count(*)::text from public.attendance_org_settings;
reset role;

-- ── 회사 지우기 ────────────────────────────────────────────────────────────────
insert into results (name, ok, seen)
select '회사 FK = 같이 지움', confdeltype = 'c', confdeltype::text from pg_constraint where conrelid = 'public.attendance_org_settings'::regclass and contype = 'f' and confrelid = 'public.organizations'::regclass;

select name || ' | ' || case when ok then 'PASS' else 'FAIL' end || ' | ' || coalesce(seen, '-') from results order by n;
select '합계: PASS ' || count(*) filter (where ok) || ' / FAIL ' || count(*) filter (where ok is not true) from results;
rollback;
