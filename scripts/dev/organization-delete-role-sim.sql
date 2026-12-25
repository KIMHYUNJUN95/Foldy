-- 회사 삭제 역할 시험 — 자료가 있는 회사도 운영자 콘솔(/ops)과 같은 길로 지워지는지, 다른 회사 자료와 평소의 삭제 보호는 그대로인지.
-- **로컬 DB 전용 · 처음부터 끝까지 begin … rollback**(가짜 회사 · 사람만). 운영 DB 에서 돌리지 않는다.
-- 자료 종류마다 회사를 하나씩 만들어 따로 지운다 — 하나가 막혀도 나머지가 가려지지 않는다.
-- 실행: { echo 'begin;'; cat scripts/dev/organization-delete-role-sim.sql; } | docker exec -i supabase_db_local-sb psql -U postgres -d postgres -X
--   마이그레이션을 아직 적용하지 않았으면 echo 뒤에 `grep -vE '^(begin|commit);$' supabase/migrations/202702110102_organization_delete_unblocked.sql;` 를 끼운다.
--   로컬에 202701150101(삭제 기록 칸)이 있어야 한다.
-- 결과: 마지막 표의 fail 이 0 이면 통과.

create temp table people (slot text primary key, id uuid default gen_random_uuid());
create temp table orgs (slot text primary key, id uuid default gen_random_uuid());
create temp table r (n serial, step text, expect text, got text);
grant all on people, orgs, r to authenticated, service_role;
grant usage on sequence r_n_seq to authenticated, service_role;

insert into people (slot) values ('op'), ('staff');
insert into auth.users (id, aud, role, email) select id, 'authenticated', 'authenticated', 'orgdel-' || slot || '-' || substr(id::text, 1, 8) || '@example.invalid' from people;
insert into public.profiles (id, name, phone_number) select id, 'orgdel ' || slot, '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0') from people;
insert into public.platform_admins (user_id, is_active) select id, true from people where slot = 'op';

insert into orgs (slot) values ('reservation'), ('attendance'), ('linen'), ('ai_import'), ('transport'), ('tasks'), ('logs'), ('member'), ('all'), ('keep');
insert into public.organizations (id, name, slug, timezone, currency_code, country_code, default_locale)
select id, 'orgdel ' || slot, 'orgdel-' || replace(slot, '_', '-') || '-' || substr(id::text, 1, 8), 'Australia/Sydney', 'AUD', 'AU', 'en' from orgs;

create function pg_temp.org(p text) returns uuid language sql stable as $$ select id from orgs where slot = p $$;
create function pg_temp.uid(p text) returns uuid language sql stable as $$ select id from people where slot = p $$;
create function pg_temp.val(p_step text, p_expect text, p_sql text) returns void language plpgsql as $$
declare v text;
begin
  begin
    execute p_sql into v;
  exception when others then v := 'ERR ' || sqlstate || ' ' || sqlerrm;
  end;
  insert into r (step, expect, got) values (p_step, p_expect, coalesce(v, '<null>'));
end $$;

-- ── 자료 넣기 ────────────────────────────────────────────────────────────────────
insert into public.reservations (organization_id, source, source_reservation_id, property_name, room_label, guest_name, check_in_date, check_out_date, status)
select id, 'beds24', 'orgdel-' || slot, 'House', 'House 101', 'Guest', '2026-12-30', '2027-01-03', 'confirmed' from orgs where slot in ('reservation', 'all', 'keep');

insert into public.attendance_sites (organization_id, name, latitude, longitude) select id, 'Site', 0, 0 from orgs where slot in ('attendance', 'all', 'keep');
insert into public.attendance_sessions (organization_id, user_id, operating_date, status, clock_in_at, clock_out_at, clock_in_site_id, clock_out_site_id)
select s.organization_id, pg_temp.uid('staff'), '2026-12-01', 'completed', '2026-12-01T00:00:00Z', '2026-12-01T08:00:00Z', s.id, s.id
from public.attendance_sites s where s.organization_id in (select id from orgs);

insert into public.linen_items (organization_id, name) select id, 'Towel' from orgs where slot in ('linen', 'all', 'keep');
insert into public.linen_return_records (organization_id, building_name, registered_by_user_id) select id, 'House', pg_temp.uid('staff') from orgs where slot in ('linen', 'all', 'keep');
insert into public.linen_return_record_items (return_record_id, linen_item_id, quantity)
select l.id, i.id, 1 from public.linen_return_records l join public.linen_items i using (organization_id) where l.organization_id in (select id from orgs);

insert into public.ai_consents (organization_id, kind, text_version) select id, 'past_conversation_use', 'v1' from orgs where slot in ('ai_import', 'all', 'keep');
insert into public.ai_import_jobs (organization_id, kind, consent_id, range_from, range_to)
select c.organization_id, 'past_conversations', c.id, '2026-11-01', '2026-11-30' from public.ai_consents c where c.organization_id in (select id from orgs);

insert into public.transport_reimbursement_reports (organization_id, user_id, target_month) select id, pg_temp.uid('staff'), '2026-12-01' from orgs where slot in ('transport', 'all', 'keep');
insert into public.transport_reimbursement_items (organization_id, report_id, user_id, usage_date, amount_yen, entry_mode)
select t.organization_id, t.id, t.user_id, '2026-12-01', 500, 'manual' from public.transport_reimbursement_reports t where t.organization_id in (select id from orgs);
update public.transport_reimbursement_reports set status = 'approved' where organization_id in (select id from orgs);

insert into public.tasks (organization_id, created_by_user_id, title) select id, pg_temp.uid('staff'), 'Task' from orgs where slot in ('tasks', 'all', 'keep');
insert into public.task_participants (task_id, user_id, role) select t.id, t.created_by_user_id, 'author' from public.tasks t where t.organization_id in (select id from orgs) on conflict do nothing;

insert into public.audit_logs (organization_id, action, actor_kind, feature, retention_class, expires_at)
select o.id, l.action, l.actor_kind, l.feature, l.retention_class, now() + interval '1 year'
from orgs o, (select * from public.audit_logs limit 1) l where o.slot in ('logs', 'all', 'keep');

insert into public.memberships (organization_id, user_id, role, status, tier) select id, pg_temp.uid('staff'), 'owner', 'active', 'admin' from orgs where slot = 'member';

select pg_temp.val('자료가 실제로 들어감(all): 예약 · 출퇴근 · 린넨 · 가져오기 · 교통비 · 할 일 · 로그', '1111111', format($q$
  select (select count(*) from public.reservations where organization_id = %1$L)::text || (select count(*) from public.attendance_sessions where organization_id = %1$L)
    || (select count(*) from public.linen_return_record_items i join public.linen_return_records l on l.id = i.return_record_id where l.organization_id = %1$L)
    || (select count(*) from public.ai_import_jobs where organization_id = %1$L) || (select count(*) from public.transport_reimbursement_items where organization_id = %1$L)
    || (select count(*) from public.tasks where organization_id = %1$L) || (select count(*) from public.audit_logs where organization_id = %1$L) $q$, pg_temp.org('all')));

-- ── 평소의 보호는 그대로 — 쓰고 있는 현장 · 품목 · 동의만 지우는 것은 막힌다 ─────────────────────────────
create function pg_temp.blocked(p_sql text) returns text language plpgsql as $$
begin
  begin execute p_sql; return 'ok'; exception when foreign_key_violation or restrict_violation then return 'blocked'; end;
end $$;
select pg_temp.val('출퇴근이 있는 현장만 지우기', 'blocked', format('select pg_temp.blocked(%L)', format('delete from public.attendance_sites where organization_id = %L', pg_temp.org('keep'))));
select pg_temp.val('반납 기록이 있는 린넨 품목만 지우기', 'blocked', format('select pg_temp.blocked(%L)', format('delete from public.linen_items where organization_id = %L', pg_temp.org('keep'))));
select pg_temp.val('가져오기가 있는 동의만 지우기', 'blocked', format('select pg_temp.blocked(%L)', format('delete from public.ai_consents where organization_id = %L', pg_temp.org('keep'))));

-- ── 통계 표시는 그대로 — 예약 하나를 지우면 걸친 두 달이 다시 계산 대상이 된다 ──────────────────────────────
update public.ops_stats_months set dirty = false where organization_id = pg_temp.org('keep');
delete from public.reservations where organization_id = pg_temp.org('keep');
select pg_temp.val('예약 하나 지우기: 두 달 표시', '2026-12-01,2027-01-01', format($q$ select string_agg(month::text, ',' order by month) from public.ops_stats_months where organization_id = %L and dirty $q$, pg_temp.org('keep')));

-- ── 운영자 콘솔과 같은 길로 지우기 ─────────────────────────────────────────────────────
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.uid('staff'), 'role', 'authenticated')::text, true);
set local role authenticated;
select pg_temp.val('운영자가 아닌 사람', 'ERR 42501 forbidden', format('select public.ops_delete_empty_organization(%L)', pg_temp.org('reservation')));
reset role;
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.uid('op'), 'role', 'authenticated')::text, true);
set local role authenticated;
select pg_temp.val('직원이 있는 회사는 여전히 못 지움', 'org_not_empty', format('select public.ops_delete_empty_organization(%L)', pg_temp.org('member')));
select pg_temp.val('지우기: ' || slot, 'deleted', format('select public.ops_delete_empty_organization(%L)', id)) from orgs where slot not in ('member', 'keep') order by slot = 'all', slot;
reset role;

-- ── 지운 뒤 ────────────────────────────────────────────────────────────────────
-- organization_id 칸이 있는 모든 표에서 지운 회사의 줄이 0(회사가 지워진 뒤에도 남기는 운영자 기록만 뺀다).
create function pg_temp.leftovers() returns text language plpgsql as $$
declare t record; v bigint; v_out text := '';
begin
  for t in select c.table_name from information_schema.columns c join information_schema.tables b using (table_schema, table_name)
    where c.table_schema = 'public' and c.column_name = 'organization_id' and b.table_type = 'BASE TABLE' and c.table_name <> 'platform_admin_events'
  loop
    execute format('select count(*) from public.%I where organization_id in (select id from orgs where slot not in (''member'', ''keep''))', t.table_name) into v;
    if v > 0 then v_out := v_out || t.table_name || ':' || v || ' '; end if;
  end loop;
  return coalesce(nullif(v_out, ''), 'none');
end $$;
select pg_temp.val('지운 회사의 남은 줄', 'none', 'select pg_temp.leftovers()');
select pg_temp.val('다른 회사 자료는 그대로', '1/1/1/1/1/1', format($q$
  select concat_ws('/', (select count(*) from public.attendance_sessions where organization_id = %1$L), (select count(*) from public.linen_return_records where organization_id = %1$L),
    (select count(*) from public.ai_import_jobs where organization_id = %1$L), (select count(*) from public.transport_reimbursement_items where organization_id = %1$L),
    (select count(*) from public.tasks where organization_id = %1$L), (select count(*) from public.audit_logs where organization_id = %1$L)) $q$, pg_temp.org('keep')));
select pg_temp.val('삭제 기록이 회사마다 하나', '8', 'select count(*) from public.platform_admin_events where action = ''organization_delete'' and organization_id in (select id from orgs)');

-- 줄이 많은 부모(예약 · 메시지 · 대화)를 가리키는 외래 키는 색인이 있어야 한다 — 없으면 큰 회사 삭제가 시간 제한에 걸린다.
select pg_temp.val('색인 없는 외래 키', 'none', $q$
  select coalesce(string_agg(c.conrelid::regclass || '.' || c.conname, ' ' order by c.conname), 'none') from pg_constraint c
  where c.contype = 'f' and c.confrelid in ('public.reservations'::regclass, 'public.guest_messages'::regclass, 'public.guest_conversations'::regclass)
    and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indisvalid and i.indkey[0] = any (c.conkey)
      and i.indkey[0] <> coalesce((select a.attnum from pg_attribute a where a.attrelid = c.conrelid and a.attname = 'organization_id'), 0)) $q$);
select pg_temp.val('회사 지우기만 제한 시간 120초', 'statement_timeout=120s', $q$
  select x from pg_proc p, unnest(p.proconfig) x where p.oid = 'public.ops_delete_empty_organization(uuid)'::regprocedure and x like 'statement_timeout%' $q$);

select n, step, expect, left(got, 150) as got, expect = got as ok from r order by n;
select 'TOTAL' as info, count(*) filter (where expect = got) as pass, count(*) filter (where expect is distinct from got) as fail from r;
rollback;
