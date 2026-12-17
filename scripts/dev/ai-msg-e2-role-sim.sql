-- 묶음 E2 「참고 자료 · 파일 · 링크」 시험 — **로컬 DB 전용**(쓰고 마지막에 rollback). 운영에서 돌리지 않는다.
-- 돌리기: docker exec -i supabase_db_local-sb psql -U postgres -At < scripts/dev/ai-msg-e2-role-sim.sql
-- 줄마다 「이름 | PASS/FAIL | 본 값」. 마지막 줄 = 합계(FAIL 0 이어야 함). docs/product/51a §10-13.
begin;

create temp table sim (k text primary key, v uuid);
insert into sim values
  ('orgA', '11111111-1111-4111-8111-111111111111'),
  ('orgB', '22222222-2222-4222-8222-222222222222'),
  ('adminA', 'ad7a7c13-3c6f-4e2c-833c-2e4e3af5b4c9'),
  ('managerA', (select user_id from public.memberships where organization_id = '11111111-1111-4111-8111-111111111111' and role = 'cs_staff' limit 1)),
  ('staffA', (select user_id from public.memberships where organization_id = '11111111-1111-4111-8111-111111111111' and role = 'staff' limit 1)),
  ('ptA', (select user_id from public.memberships where organization_id = '11111111-1111-4111-8111-111111111111' and role = 'part_time_staff' limit 1)),
  ('operator', '99999999-0000-4000-8000-0000000000e2'),
  ('owner', '99999999-0000-4000-8000-0000000000e3'),
  ('buildingA', (select id from public.buildings where organization_id = '11111111-1111-4111-8111-111111111111' order by id limit 1)),
  ('buildingB', gen_random_uuid()),
  ('roomA', (select id from public.rooms where organization_id = '11111111-1111-4111-8111-111111111111' order by id limit 1)),
  ('srcFileA', gen_random_uuid()),
  ('srcLinkA', gen_random_uuid()),
  ('srcBldA', gen_random_uuid()),
  ('srcRoomA', gen_random_uuid()),
  ('srcOldA', gen_random_uuid()),
  ('srcStaleA', gen_random_uuid()),
  ('srcProcA', gen_random_uuid()),
  ('srcB', gen_random_uuid()),
  ('chunkA', gen_random_uuid()),
  ('chunkB', gen_random_uuid()),
  ('jobA', gen_random_uuid());
grant select on sim to authenticated, service_role, anon;

-- B 회사 건물(조직 포함 외래 키 시험용 — 로컬 B 에 건물이 없을 수 있어서 rollback 안에서 만든다).
insert into public.buildings (id, organization_id, building_key, canonical_name)
values ((select v from sim where k = 'buildingB'), (select v from sim where k = 'orgB'), 'sim_e2_b', 'sim e2 B');

insert into auth.users (id, instance_id, aud, role, email) values
  ((select v from sim where k = 'operator'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sim-operator-e2@example.invalid'),
  ((select v from sim where k = 'owner'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sim-owner-e2@example.invalid');
insert into public.profiles (id, name, phone_number) values
  ((select v from sim where k = 'operator'), 'operator', '+0-000-oe2'),
  ((select v from sim where k = 'owner'), 'owner', '+0-000-ow2')
on conflict (id) do nothing;
insert into public.platform_admins (user_id, role, is_active) values ((select v from sim where k = 'operator'), 'developer_super_admin', true);
insert into public.platform_access_grants (organization_id, operator_user_id, reason, status, decided_at, decided_by, expires_at)
values ((select v from sim where k = 'orgA'), (select v from sim where k = 'operator'), 'sim', 'approved', now(), (select v from sim where k = 'adminA'), now() + interval '1 hour');

create temp table results (n serial, name text, ok boolean, seen text);
grant select, insert on results to authenticated, service_role, anon;
grant usage on sequence results_n_seq to authenticated, service_role, anon;

create function pg_temp.v(p text) returns uuid language sql as $$ select v from sim where k = p $$;
-- 1024 칸 단위 벡터(축 i). 축이 같으면 비슷함 1, 다르면 0.
create function pg_temp.vec(i int) returns extensions.vector language sql as $$
  select (select array_agg(case when g = i then 1 else 0 end order by g) from generate_series(1, 1024) g)::real[]::extensions.vector
$$;
create function public.sim_as(p_user uuid, p_org uuid default null) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_user::text, true),
         set_config('request.headers', case when p_org is null then '{}' else json_build_object('x-foldy-org', p_org)::text end, true);
$$;

insert into results (name, ok, seen)
select 'setup: 역할 · 건물 · 방 재료 있음',
       pg_temp.v('managerA') is not null and pg_temp.v('staffA') is not null and pg_temp.v('buildingA') is not null
       and pg_temp.v('buildingB') is not null and pg_temp.v('roomA') is not null,
       coalesce(pg_temp.v('roomA')::text, 'no room');

-- ── 재료(postgres 로 넣음) ────────────────────────────────────────────────────────
delete from public.ai_import_jobs where kind = 'reference_refresh' and organization_id in (pg_temp.v('orgA'), pg_temp.v('orgB'));
delete from public.knowledge_sources where organization_id in (pg_temp.v('orgA'), pg_temp.v('orgB'));
insert into public.ai_org_settings (organization_id, enabled) values (pg_temp.v('orgA'), true)
on conflict (organization_id) do update set enabled = true;
-- 202701110101 부터 매일 실행은 멈추지 않음 · 유효한 동의가 있어야 한다.
update public.ai_org_settings set paused_at = null where organization_id = pg_temp.v('orgA');
insert into public.ai_consents (organization_id, kind, text_version)
  select pg_temp.v('orgA'), k, 'sim' from unnest(array['overseas_processing', 'past_conversation_use']) k;

insert into public.knowledge_sources (id, organization_id, kind, title, url, storage_path, mime, pages, bytes, scope, building_id, room_id, refresh_mode, status, last_ok_at, fail_since) values
  (pg_temp.v('srcFileA'), pg_temp.v('orgA'), 'file', '매뉴얼', null, pg_temp.v('orgA') || '/' || pg_temp.v('srcFileA') || '/manual.pdf', 'application/pdf', 3, 1000, 'org', null, null, 'manual', 'active', now(), null),
  (pg_temp.v('srcLinkA'), pg_temp.v('orgA'), 'link', '하우스 룰', 'https://example.com/rules', null, null, null, null, 'org', null, null, 'daily', 'warning', now() - interval '2 days', now() - interval '2 days'),
  (pg_temp.v('srcBldA'), pg_temp.v('orgA'), 'link', '건물 안내', 'https://example.com/b', null, null, null, null, 'building', pg_temp.v('buildingA'), null, 'manual', 'active', now(), null),
  (pg_temp.v('srcRoomA'), pg_temp.v('orgA'), 'link', '방 안내', 'https://example.com/r', null, null, null, null, 'room', null, pg_temp.v('roomA'), 'manual', 'active', now(), null),
  (pg_temp.v('srcOldA'), pg_temp.v('orgA'), 'link', '8일 실패', 'https://example.com/old', null, null, null, null, 'org', null, null, 'manual', 'warning', now() - interval '9 days', now() - interval '8 days'),
  (pg_temp.v('srcStaleA'), pg_temp.v('orgA'), 'link', 'stale', 'https://example.com/stale', null, null, null, null, 'org', null, null, 'manual', 'stale', now() - interval '9 days', now() - interval '8 days'),
  (pg_temp.v('srcProcA'), pg_temp.v('orgA'), 'link', '처음 읽는 중', 'https://example.com/proc', null, null, null, null, 'org', null, null, 'manual', 'processing', null, null),
  (pg_temp.v('srcB'), pg_temp.v('orgB'), 'link', 'B 자료', 'https://example.com/bb', null, null, null, null, 'org', null, null, 'daily', 'active', now(), null);

insert into public.knowledge_source_chunks (id, organization_id, source_id, ord, page, body, content_hash, embedding) values
  (pg_temp.v('chunkA'), pg_temp.v('orgA'), pg_temp.v('srcFileA'), 0, 1, 'A 파일 대목', repeat('a', 64), pg_temp.vec(1)),
  (gen_random_uuid(), pg_temp.v('orgA'), pg_temp.v('srcLinkA'), 0, null, 'A 링크 대목', repeat('1', 64), pg_temp.vec(1)),
  (gen_random_uuid(), pg_temp.v('orgA'), pg_temp.v('srcBldA'), 0, null, 'A 건물 대목', repeat('2', 64), pg_temp.vec(1)),
  (gen_random_uuid(), pg_temp.v('orgA'), pg_temp.v('srcRoomA'), 0, null, 'A 방 대목(덜 비슷)', repeat('3', 64), pg_temp.vec(2)),
  (gen_random_uuid(), pg_temp.v('orgA'), pg_temp.v('srcOldA'), 0, null, 'A 8일 실패 대목', repeat('4', 64), pg_temp.vec(1)),
  (gen_random_uuid(), pg_temp.v('orgA'), pg_temp.v('srcStaleA'), 0, null, 'A stale 대목', repeat('5', 64), pg_temp.vec(1)),
  (gen_random_uuid(), pg_temp.v('orgA'), pg_temp.v('srcProcA'), 0, null, 'A 처리 중 대목', repeat('6', 64), pg_temp.vec(1)),
  (pg_temp.v('chunkB'), pg_temp.v('orgB'), pg_temp.v('srcB'), 0, null, 'B 대목', repeat('b', 64), pg_temp.vec(1));

insert into public.knowledge_mask_reports (organization_id, source_id, chunk_id, reported_by) values
  (pg_temp.v('orgA'), pg_temp.v('srcFileA'), pg_temp.v('chunkA'), pg_temp.v('adminA')),
  (pg_temp.v('orgB'), pg_temp.v('srcB'), pg_temp.v('chunkB'), null);

insert into public.ai_import_jobs (id, organization_id, kind, status, trigger) values
  (pg_temp.v('jobA'), pg_temp.v('orgA'), 'file', 'done', 'manual');
insert into public.ai_import_job_items (organization_id, job_id, source_kind, item_key, outcome, source_id) values
  (pg_temp.v('orgA'), pg_temp.v('jobA'), 'reference_file', 'file:' || pg_temp.v('srcFileA'), 'imported', pg_temp.v('srcFileA'));

insert into storage.objects (bucket_id, name) values
  ('knowledge-sources', pg_temp.v('orgA') || '/' || pg_temp.v('srcFileA') || '/manual.pdf'),
  ('knowledge-sources', pg_temp.v('orgB') || '/' || pg_temp.v('srcB') || '/b.pdf');

-- ── 읽기: 역할별 ─────────────────────────────────────────────────────────────────
do $$
declare
  who text;
  expect_rows boolean;
  n_src int; n_rep int; n_obj int; n_b int; chunk_denied boolean; n_chunk int;
begin
  foreach who in array array['adminA', 'managerA', 'staffA', 'ptA', 'owner', 'operator'] loop
    expect_rows := who in ('adminA', 'managerA', 'operator');
    perform public.sim_as(pg_temp.v(who), pg_temp.v('orgA'));
    set local role authenticated;
    select count(*) into n_src from public.knowledge_sources where organization_id = pg_temp.v('orgA');
    select count(*) into n_rep from public.knowledge_mask_reports where organization_id = pg_temp.v('orgA');
    select count(*) into n_obj from storage.objects where bucket_id = 'knowledge-sources' and name like pg_temp.v('orgA') || '/%';
    select (select count(*) from public.knowledge_sources where organization_id = pg_temp.v('orgB'))
         + (select count(*) from public.knowledge_mask_reports where organization_id = pg_temp.v('orgB'))
         + (select count(*) from storage.objects where bucket_id = 'knowledge-sources' and name like pg_temp.v('orgB') || '/%') into n_b;
    begin
      select count(*) into n_chunk from public.knowledge_source_chunks;
      chunk_denied := false;
    exception when insufficient_privilege then chunk_denied := true;
    end;
    reset role;
    insert into results (name, ok, seen) values (
      '읽기: ' || who || case when expect_rows then ' 는 A 자료 7 · 신고 1 읽음 · 원본 파일 0(판정 ① 서버만)' else ' 는 0줄' end,
      case when expect_rows then n_src = 7 and n_rep = 1 and n_obj = 0 else n_src = 0 and n_rep = 0 and n_obj = 0 end,
      n_src || '/' || n_rep || '/' || n_obj);
    insert into results (name, ok, seen) values ('격리: ' || who || ' 는 B 자료 · 신고 · 파일 0줄', n_b = 0, n_b::text);
    insert into results (name, ok, seen) values ('권한: ' || who || ' 는 대목 표 못 읽음', chunk_denied, chunk_denied::text);
  end loop;
end
$$;

-- anon: 아무것도 못 읽음.
do $$
declare
  denied boolean := true;
  n int;
begin
  set local role anon;
  begin
    select count(*) into n from public.knowledge_sources;
    denied := false;
  exception when insufficient_privilege then null;
  end;
  begin
    select count(*) into n from public.knowledge_mask_reports;
    denied := false;
  exception when insufficient_privilege then null;
  end;
  select count(*) into n from storage.objects where bucket_id = 'knowledge-sources';
  reset role;
  insert into results (name, ok, seen) values ('권한: anon 은 자료 · 신고 표 못 읽고 파일 0줄', denied and n = 0, denied || '/' || n);
end
$$;

-- 지원 보기: 승인 없는 B 는 0줄.
do $$
declare
  n int;
begin
  perform public.sim_as(pg_temp.v('operator'), pg_temp.v('orgB'));
  set local role authenticated;
  select (select count(*) from public.knowledge_sources where organization_id = pg_temp.v('orgB'))
       + (select count(*) from storage.objects where bucket_id = 'knowledge-sources' and name like pg_temp.v('orgB') || '/%') into n;
  reset role;
  insert into results (name, ok, seen) values ('지원: 승인 없는 B 를 골라도 0줄', n = 0, n::text);
end
$$;

-- 직접 쓰기 없음(어드민 · 운영자 포함) — 쓰기는 서버 액션의 service_role.
do $$
declare
  who text;
  t text;
  blocked boolean;
  n int;
begin
  foreach who in array array['adminA', 'operator'] loop
    perform public.sim_as(pg_temp.v(who), pg_temp.v('orgA'));
    foreach t in array array['knowledge_sources', 'knowledge_mask_reports', 'knowledge_source_chunks'] loop
      blocked := false;
      set local role authenticated;
      begin
        execute format('delete from public.%I where organization_id = %L', t, pg_temp.v('orgA'));
        get diagnostics n = row_count;
        blocked := n = 0;
      exception when insufficient_privilege then blocked := true;
      end;
      begin
        execute format('update public.%I set organization_id = organization_id where organization_id = %L', t, pg_temp.v('orgA'));
        get diagnostics n = row_count;
        blocked := blocked and n = 0;
      exception when insufficient_privilege then null;
      end;
      reset role;
      insert into results (name, ok, seen) values ('쓰기: ' || who || ' 도 ' || t || ' 직접 못 고침 · 못 지움', blocked, '');
    end loop;
    set local role authenticated;
    blocked := true;
    begin
      insert into public.knowledge_sources (organization_id, kind, title, url) values (pg_temp.v('orgA'), 'link', 'x', 'https://example.com/x');
      blocked := false;
    exception when insufficient_privilege then null;
    end;
    begin
      insert into public.knowledge_mask_reports (organization_id, source_id) values (pg_temp.v('orgA'), pg_temp.v('srcFileA'));
      blocked := false;
    exception when insufficient_privilege then null;
    end;
    reset role;
    insert into results (name, ok, seen) values ('쓰기: ' || who || ' 도 자료 · 신고 직접 못 넣음', blocked, '');
  end loop;
end
$$;

-- ── 버킷 ─────────────────────────────────────────────────────────────────────────
insert into results (name, ok, seen)
select '버킷: knowledge-sources 비공개 · 20MB · 형식 5개', not public and file_size_limit = 20971520 and cardinality(allowed_mime_types) = 5,
       public || '/' || file_size_limit || '/' || cardinality(allowed_mime_types)
from storage.buckets where id = 'knowledge-sources';

create function pg_temp.try_upload(p_user uuid, p_name text) returns boolean language plpgsql as $$
begin
  perform public.sim_as(p_user, null);
  set local role authenticated;
  begin
    insert into storage.objects (bucket_id, name, owner_id) values ('knowledge-sources', p_name, p_user::text);
    reset role;
    return true;
  exception when insufficient_privilege then
    reset role;
    return false;
  end;
end
$$;

do $$
declare
  good text := pg_temp.v('orgA') || '/' || gen_random_uuid() || '/rules.pdf';
begin
  insert into results (name, ok, seen) values
    ('버킷: 어드민도 직접은 못 올림(서명 올림 주소만)', not pg_temp.try_upload(pg_temp.v('adminA'), good), good),
    ('버킷: 매니저는 못 올림', not pg_temp.try_upload(pg_temp.v('managerA'), pg_temp.v('orgA') || '/' || gen_random_uuid() || '/m.pdf'), ''),
    ('버킷: 스태프는 못 올림', not pg_temp.try_upload(pg_temp.v('staffA'), pg_temp.v('orgA') || '/' || gen_random_uuid() || '/s.pdf'), ''),
    ('버킷: 집주인은 못 올림', not pg_temp.try_upload(pg_temp.v('owner'), pg_temp.v('orgA') || '/' || gen_random_uuid() || '/o.pdf'), ''),
    ('버킷: 지원 운영자는 못 올림', not pg_temp.try_upload(pg_temp.v('operator'), pg_temp.v('orgA') || '/' || gen_random_uuid() || '/op.pdf'), ''),
    ('버킷: 어드민도 B 경로엔 못 올림', not pg_temp.try_upload(pg_temp.v('adminA'), pg_temp.v('orgB') || '/' || gen_random_uuid() || '/x.pdf'), ''),
    ('버킷: 경로 칸 수가 다르면 거절', not pg_temp.try_upload(pg_temp.v('adminA'), pg_temp.v('orgA') || '/x.pdf'), ''),
    ('버킷: 둘째 칸이 uuid 아니면 거절', not pg_temp.try_upload(pg_temp.v('adminA'), pg_temp.v('orgA') || '/abc/x.pdf'), ''),
    ('버킷: 첫 칸이 uuid 아니면 거절(형 변환 오류 없이)', not pg_temp.try_upload(pg_temp.v('adminA'), 'nope/' || gen_random_uuid() || '/x.pdf'), ''),
    ('버킷: 이상한 파일 이름 거절', not pg_temp.try_upload(pg_temp.v('adminA'), pg_temp.v('orgA') || '/' || gen_random_uuid() || '/.hidden'), '');
end
$$;

-- 지우기 · 고치기: 사람은 누구도 못 함(0줄) — 지우기는 service_role 만. 직접 지우기 막는 트리거는 시험 안에서만 연다.
set local storage.allow_delete_query = 'true';
do $$
declare
  n int;
  a_name text := pg_temp.v('orgA') || '/' || pg_temp.v('srcFileA') || '/manual.pdf';
  b_name text := pg_temp.v('orgB') || '/' || pg_temp.v('srcB') || '/b.pdf';
begin
  perform public.sim_as(pg_temp.v('managerA'), pg_temp.v('orgA'));
  set local role authenticated;
  delete from storage.objects where bucket_id = 'knowledge-sources' and name = a_name;
  get diagnostics n = row_count;
  reset role;
  insert into results (name, ok, seen) values ('버킷: 매니저는 못 지움', n = 0, n::text);

  perform public.sim_as(pg_temp.v('adminA'), pg_temp.v('orgA'));
  set local role authenticated;
  update storage.objects set name = name where bucket_id = 'knowledge-sources' and name = a_name;
  get diagnostics n = row_count;
  reset role;
  insert into results (name, ok, seen) values ('버킷: 어드민도 고치기(덮어쓰기) 0줄', n = 0, n::text);

  set local role authenticated;
  delete from storage.objects where bucket_id = 'knowledge-sources' and name = b_name;
  get diagnostics n = row_count;
  reset role;
  insert into results (name, ok, seen) values ('버킷: 어드민도 B 파일 못 지움', n = 0, n::text);

  set local role authenticated;
  delete from storage.objects where bucket_id = 'knowledge-sources' and name = a_name;
  get diagnostics n = row_count;
  reset role;
  insert into results (name, ok, seen) values ('버킷: 어드민도 A 파일 직접 못 지움', n = 0, n::text);

  set local role service_role;
  delete from storage.objects where bucket_id = 'knowledge-sources' and name = a_name;
  get diagnostics n = row_count;
  reset role;
  insert into results (name, ok, seen) values ('버킷: service_role 은 지움', n = 1, n::text);
end
$$;
reset storage.allow_delete_query;

-- ── 제약 ─────────────────────────────────────────────────────────────────────────
create function pg_temp.rejects(p_sql text, p_code text) returns boolean language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when others then
  return sqlstate = p_code;
end
$$;

-- 한도 거절(P0001 + 한도 키) 확인용.
create function pg_temp.rejects_msg(p_sql text, p_msg text) returns boolean language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when others then
  return sqlstate = 'P0001' and sqlerrm = p_msg;
end
$$;

do $$
declare
  a text := pg_temp.v('orgA')::text;
  b text := pg_temp.v('orgB')::text;
begin
  insert into results (name, ok, seen) values
    ('제약: 링크는 https 만(http 거절)', pg_temp.rejects(format($q$insert into public.knowledge_sources (organization_id, kind, title, url) values (%L, 'link', 't', 'http://example.com')$q$, a), '23514'), ''),
    ('제약: 링크에 javascript: 거절', pg_temp.rejects(format($q$insert into public.knowledge_sources (organization_id, kind, title, url) values (%L, 'link', 't', 'javascript:alert(1)')$q$, a), '23514'), ''),
    ('제약: 링크에 user@host 거절', pg_temp.rejects(format($q$insert into public.knowledge_sources (organization_id, kind, title, url) values (%L, 'link', 't', 'https://u:p@example.com/')$q$, a), '23514'), ''),
    ('제약: 링크에 storage_path 거절', pg_temp.rejects(format($q$insert into public.knowledge_sources (organization_id, kind, title, url, storage_path) values (%L, 'link', 't', 'https://example.com', %L)$q$, a, a || '/x/y.pdf'), '23514'), ''),
    ('제약: 파일은 storage_path 필수', pg_temp.rejects(format($q$insert into public.knowledge_sources (organization_id, kind, title, mime, bytes) values (%L, 'file', 't', 'application/pdf', 10)$q$, a), '23514'), ''),
    ('제약: 파일 경로는 자기 회사 id 로 시작', pg_temp.rejects(format($q$insert into public.knowledge_sources (organization_id, kind, title, storage_path, mime, bytes) values (%L, 'file', 't', %L, 'application/pdf', 10)$q$, a, b || '/x/y.pdf'), '23514'), ''),
    ('제약: 파일 경로에 .. 거절', pg_temp.rejects(format($q$insert into public.knowledge_sources (organization_id, kind, title, storage_path, mime, bytes) values (%L, 'file', 't', %L, 'application/pdf', 10)$q$, a, a || '/../y.pdf'), '23514'), ''),
    ('제약: 파일은 매일 다시 읽기 거절', pg_temp.rejects(format($q$insert into public.knowledge_sources (organization_id, kind, title, storage_path, mime, bytes, refresh_mode) values (%L, 'file', 't', %L, 'application/pdf', 10, 'daily')$q$, a, a || '/x/y.pdf'), '23514'), ''),
    ('제약: 형식 밖 파일(zip) 거절', pg_temp.rejects(format($q$insert into public.knowledge_sources (organization_id, kind, title, storage_path, mime, bytes) values (%L, 'file', 't', %L, 'application/zip', 10)$q$, a, a || '/x/y.zip'), '23514'), ''),
    ('제약: warning 은 fail_since 필수', pg_temp.rejects(format($q$insert into public.knowledge_sources (organization_id, kind, title, url, status) values (%L, 'link', 't', 'https://example.com/w', 'warning')$q$, a), '23514'), ''),
    ('제약: 건물 범위인데 건물 없음 거절', pg_temp.rejects(format($q$insert into public.knowledge_sources (organization_id, kind, title, url, scope) values (%L, 'link', 't', 'https://example.com/s', 'building')$q$, a), '23514'), ''),
    ('제약: 다른 회사 건물 못 가리킴(조직 포함 외래 키)', pg_temp.rejects(format($q$insert into public.knowledge_sources (organization_id, kind, title, url, scope, building_id) values (%L, 'link', 't', 'https://example.com/s2', 'building', %L)$q$, a, pg_temp.v('buildingB')), '23503'), ''),
    ('제약: 같은 링크 · 같은 범위 두 번 거절', pg_temp.rejects(format($q$insert into public.knowledge_sources (organization_id, kind, title, url, refresh_mode) values (%L, 'link', 't', 'https://example.com/rules', 'manual')$q$, a), '23505'), ''),
    ('제약: 다른 회사 자료에 대목 못 붙임', pg_temp.rejects(format($q$insert into public.knowledge_source_chunks (organization_id, source_id, ord, body, content_hash) values (%L, %L, 9, 'x', %L)$q$, a, pg_temp.v('srcB'), repeat('c', 64)), '23503'), ''),
    ('제약: 대목 해시 형식', pg_temp.rejects(format($q$insert into public.knowledge_source_chunks (organization_id, source_id, ord, body, content_hash) values (%L, %L, 9, 'x', 'nothex')$q$, a, pg_temp.v('srcFileA')), '23514'), ''),
    ('제약: 다른 회사 대목을 신고 못 함', pg_temp.rejects(format($q$insert into public.knowledge_mask_reports (organization_id, source_id, chunk_id) values (%L, %L, %L)$q$, a, pg_temp.v('srcFileA'), pg_temp.v('chunkB')), '23503'), ''),
    ('제약: 신고 끝냄은 resolved_at 필수', pg_temp.rejects(format($q$insert into public.knowledge_mask_reports (organization_id, source_id, status) values (%L, %L, 'fixed')$q$, a, pg_temp.v('srcFileA')), '23514'), ''),
    ('제약: reference_frequent 후보는 해시 · ref: 필수', pg_temp.rejects(format($q$insert into public.knowledge_candidates (organization_id, source, source_ref) values (%L, 'reference_frequent', 'ref:x')$q$, a), '23514'), ''),
    ('제약: ai_runs 대목 해시 형식', pg_temp.rejects(format($q$insert into public.ai_runs (organization_id, kind, reference_chunk_hashes) values (%L, 'draft', array['bad'])$q$, a), '23514'), ''),
    ('제약: 파일당 바이트 상한은 20MB 를 못 넘음', pg_temp.rejects(format($q$update public.ai_org_settings set reference_file_max_bytes = 20971521 where organization_id = %L$q$, a), '23514'), ''),
    ('제약: 한도 0 거절', pg_temp.rejects(format($q$update public.ai_org_settings set reference_max_files = 0 where organization_id = %L$q$, a), '23514'), ''),
    ('제약: reference_refresh 실행은 trigger · run_date 필수', pg_temp.rejects(format($q$insert into public.ai_import_jobs (organization_id, kind, status) values (%L, 'reference_refresh', 'done')$q$, a), '23514'), ''),
    ('제약: 새 실행 kind file · link 허용', not pg_temp.rejects(format($q$insert into public.ai_import_jobs (organization_id, kind, status, trigger) values (%L, 'link', 'done', 'manual')$q$, a), '23514'), '');
end
$$;

-- 자료를 지우면 대목 · 신고는 같이 지워지고, 실행 항목 · 후보는 기록이 남는다(source_id null).
do $$
declare
  n_chunk int; n_rep int; n_item int; n_item_src int;
begin
  insert into public.knowledge_candidates (organization_id, source, source_ref, content_hash, reference_source_id)
  values (pg_temp.v('orgA'), 'reference_frequent', 'ref:' || repeat('a', 64), repeat('a', 64), pg_temp.v('srcFileA'));
  delete from public.knowledge_sources where id = pg_temp.v('srcFileA');
  select count(*) into n_chunk from public.knowledge_source_chunks where source_id = pg_temp.v('srcFileA');
  select count(*) into n_rep from public.knowledge_mask_reports where source_id = pg_temp.v('srcFileA');
  select count(*), count(source_id) into n_item, n_item_src from public.ai_import_job_items where job_id = pg_temp.v('jobA');
  insert into results (name, ok, seen) values
    ('지우기: 자료 지우면 대목 · 신고 같이 지워짐', n_chunk = 0 and n_rep = 0, n_chunk || '/' || n_rep),
    ('지우기: 실행 항목은 남고 source_id 만 비움', n_item = 1 and n_item_src = 0, n_item || '/' || n_item_src),
    ('지우기: 30일 후보는 남고 reference_source_id 만 비움',
      exists (select 1 from public.knowledge_candidates where organization_id = pg_temp.v('orgA') and source = 'reference_frequent' and reference_source_id is null), '');
  -- 아래 검색 시험용으로 파일 자료를 다시 만든다.
  insert into public.knowledge_sources (id, organization_id, kind, title, storage_path, mime, pages, bytes, status, last_ok_at) values
    (pg_temp.v('srcFileA'), pg_temp.v('orgA'), 'file', '매뉴얼', pg_temp.v('orgA') || '/' || pg_temp.v('srcFileA') || '/manual.pdf', 'application/pdf', 3, 1000, 'active', now());
  insert into public.knowledge_source_chunks (id, organization_id, source_id, ord, page, body, content_hash, embedding) values
    (pg_temp.v('chunkA'), pg_temp.v('orgA'), pg_temp.v('srcFileA'), 0, 1, 'A 파일 대목', repeat('a', 64), pg_temp.vec(1));
end
$$;

-- ── 함수 권한 ─────────────────────────────────────────────────────────────────────
do $$
declare
  fn text;
  r text;
  allowed boolean;
begin
  foreach r in array array['authenticated', 'anon'] loop
    foreach fn in array array[
      'select * from public.ai_reference_search(%L::uuid, null, null, null, 5)',
      'select * from public.ai_reference_usage_counts(%L::uuid, now() - interval ''30 days'')',
      'select * from public.ai_reference_refresh_due_organizations(5) where %L is not null',
      'select public.beds24_tick_if_needed() where %L is not null',
      'select * from public.ai_reference_replace_chunks(%L::uuid, gen_random_uuid(), ''[]''::jsonb, repeat(''a'', 64))',
      'select * from public.ai_reference_sweep_due_organizations(5) where %L is not null'
    ] loop
      perform public.sim_as(pg_temp.v('adminA'), pg_temp.v('orgA'));
      execute format('set local role %I', r);
      begin
        execute format(fn, pg_temp.v('orgA'));
        allowed := true;
      exception when insufficient_privilege then allowed := false;
      end;
      reset role;
      insert into results (name, ok, seen) values ('권한: ' || r || ' 는 ' || split_part(split_part(fn, '(', 1), '.', 2) || ' 못 부름', not allowed, case when allowed then 'allowed' else 'denied' end);
    end loop;
  end loop;
end
$$;

-- ── 검색 ─────────────────────────────────────────────────────────────────────────
do $$
declare
  ids uuid[];
  srcs uuid[];
  scopes text[];
  n_b int;
  top_sim double precision;
begin
  set local role service_role;
  select array_agg(chunk_id order by ord), array_agg(source_id order by ord), array_agg(scope order by ord)
    into ids, srcs, scopes
    from (select s.*, row_number() over () as ord
            from public.ai_reference_search(pg_temp.v('orgA'), pg_temp.v('buildingA'), pg_temp.v('roomA'), pg_temp.vec(1), 10) s) x;
  select count(*) into n_b from public.ai_reference_search(pg_temp.v('orgA'), null, null, pg_temp.vec(1), 50) s
   where s.source_id = pg_temp.v('srcB') or s.chunk_id = pg_temp.v('chunkB');
  reset role;

  insert into results (name, ok, seen) values
    ('검색: A 는 쓸 수 있는 자료 4개만(8일 실패 · stale · 처리 중 빠짐)', cardinality(srcs) = 4
       and not (pg_temp.v('srcOldA') = any (srcs)) and not (pg_temp.v('srcStaleA') = any (srcs)) and not (pg_temp.v('srcProcA') = any (srcs)),
       coalesce(cardinality(srcs), 0)::text),
    ('검색: warning 이지만 7일 안 실패 링크는 씀', pg_temp.v('srcLinkA') = any (srcs), ''),
    ('검색: 순서 방 › 건물 › 회사', scopes[1] = 'room' and scopes[2] = 'building' and scopes[3] = 'org' and scopes[4] = 'org', array_to_string(scopes, ',')),
    ('격리: A 검색에 B 대목 0개', n_b = 0, n_b::text);

  set local role service_role;
  select count(*) into n_b from public.ai_reference_search(pg_temp.v('orgA'), null, null, pg_temp.vec(1), 10) s where s.scope <> 'org';
  reset role;
  insert into results (name, ok, seen) values ('검색: 건물 · 방을 안 주면 회사 범위만', n_b = 0, n_b::text);

  set local role service_role;
  select array_agg(s.chunk_id), max(s.similarity) into ids, top_sim from public.ai_reference_search(pg_temp.v('orgB'), null, null, pg_temp.vec(1), 10) s;
  reset role;
  insert into results (name, ok, seen) values ('격리: B 검색은 B 대목만', ids = array[pg_temp.v('chunkB')] and abs(top_sim - 1) < 1e-6, coalesce(array_to_string(ids, ','), 'none'));

  -- 경계: 실패 6일 23시간은 씀, 7일 지나면 안 씀(p_now 로).
  set local role service_role;
  select count(*) into n_b from public.ai_reference_search(pg_temp.v('orgA'), null, null, pg_temp.vec(1), 10, now() + interval '6 days') s
   where s.source_id = pg_temp.v('srcLinkA');
  reset role;
  insert into results (name, ok, seen) values ('검색: 실패 7일 넘으면(p_now) 그 링크 빠짐', n_b = 0, n_b::text);

  set local role service_role;
  select count(*) into n_b from public.ai_reference_search(pg_temp.v('orgA'), null, null, null, 10) s;
  reset role;
  insert into results (name, ok, seen) values ('검색: 질문 임베딩 없으면 0줄', n_b = 0, n_b::text);
end
$$;

-- ── 30일 사용 횟수 ─────────────────────────────────────────────────────────────────
do $$
declare
  n bigint;
  n_b int;
begin
  insert into public.ai_runs (organization_id, kind, reference_chunk_ids, reference_chunk_hashes, created_at) values
    (pg_temp.v('orgA'), 'draft', array[pg_temp.v('chunkA')], array[repeat('a', 64)], now() - interval '1 day'),
    (pg_temp.v('orgA'), 'draft', '{}', array[repeat('a', 64), repeat('1', 64)], now() - interval '2 days'),
    (pg_temp.v('orgA'), 'draft', '{}', array[repeat('a', 64)], now() - interval '40 days'),
    (pg_temp.v('orgB'), 'draft', '{}', array[repeat('a', 64)], now() - interval '1 day');
  insert into public.ai_eval_sets (id, organization_id, name) values ('99999999-0000-4000-8000-0000000000e4', pg_temp.v('orgA'), 'sim');
  insert into public.ai_runs (organization_id, kind, reference_chunk_hashes, eval_set_id) values
    (pg_temp.v('orgA'), 'eval', array[repeat('a', 64)], '99999999-0000-4000-8000-0000000000e4');
  set local role service_role;
  select uses into n from public.ai_reference_usage_counts(pg_temp.v('orgA'), now() - interval '30 days') where content_hash = repeat('a', 64);
  select count(*) into n_b from public.ai_reference_usage_counts(pg_temp.v('orgA'), now() - interval '30 days', array[repeat('1', 64)]);
  reset role;
  insert into results (name, ok, seen) values
    ('횟수: 30일 안 · 이 회사 · 시험 실행 뺀 2번', n = 2, coalesce(n, -1)::text),
    ('횟수: 해시로 좁히기', n_b = 1, n_b::text);
end
$$;

-- ── 매일 06:00 링크 다시 읽기 판정 ─────────────────────────────────────────────────
create temp table tz_pick as
select name, (now() at time zone name)::time as local_time
  from pg_timezone_names
 where name in ('Asia/Tokyo', 'America/New_York', 'Europe/London', 'Pacific/Auckland', 'America/Los_Angeles', 'Asia/Kolkata', 'Pacific/Honolulu', 'Asia/Dubai');
grant select on tz_pick to service_role;

create function pg_temp.due_a() returns int language plpgsql as $$
declare n int;
begin
  set local role service_role;
  select count(*) into n from public.ai_reference_refresh_due_organizations(50) where organization_id = pg_temp.v('orgA');
  reset role;
  return n;
end
$$;

do $$
declare
  after_tz text;
  before_tz text;
  today date;
begin
  select name into after_tz from tz_pick where local_time >= time '06:00' order by local_time limit 1;
  select name into before_tz from tz_pick where local_time < time '06:00' order by local_time desc limit 1;

  if after_tz is not null then
    update public.organizations set timezone = after_tz where id = pg_temp.v('orgA');
    today := (now() at time zone after_tz)::date;
    insert into results (name, ok, seen) values ('판정: 06:00 지남 · 매일 링크 있음 · 오늘 실행 없음 → 대상', pg_temp.due_a() = 1, after_tz);

    insert into public.ai_import_jobs (organization_id, kind, status, trigger, run_date) values (pg_temp.v('orgA'), 'reference_refresh', 'done', 'daily', today);
    insert into results (name, ok, seen) values ('판정: 오늘 매일 실행 끝남 → 대상 아님', pg_temp.due_a() = 0, '');
    delete from public.ai_import_jobs where kind = 'reference_refresh' and organization_id = pg_temp.v('orgA');

    insert into public.ai_import_jobs (organization_id, kind, status, trigger, run_date) values (pg_temp.v('orgA'), 'reference_refresh', 'running', 'daily', today);
    insert into results (name, ok, seen) values ('판정: 도는 실행 있음 → 대상 아님', pg_temp.due_a() = 0, '');
    delete from public.ai_import_jobs where kind = 'reference_refresh' and organization_id = pg_temp.v('orgA');

    insert into public.ai_import_jobs (organization_id, kind, status, trigger, run_date, attempt, error_code, finished_at)
    values (pg_temp.v('orgA'), 'reference_refresh', 'done', 'daily', today, 1, 'embed_unavailable', now() - interval '10 minutes');
    insert into results (name, ok, seen) values ('판정: 일시 실패 뒤 30분 전 → 대상 아님', pg_temp.due_a() = 0, '');
    update public.ai_import_jobs set finished_at = now() - interval '40 minutes' where kind = 'reference_refresh' and organization_id = pg_temp.v('orgA');
    insert into results (name, ok, seen) values ('판정: 일시 실패 뒤 30분 지남 → 다시 대상', pg_temp.due_a() = 1, '');
    insert into public.ai_import_jobs (organization_id, kind, status, trigger, run_date, attempt, error_code, finished_at) values
      (pg_temp.v('orgA'), 'reference_refresh', 'failed', 'daily', today, 2, 'stale', now() - interval '40 minutes'),
      (pg_temp.v('orgA'), 'reference_refresh', 'done', 'daily', today, 3, 'mask_unavailable', now() - interval '40 minutes');
    insert into results (name, ok, seen) values ('판정: 오늘 시도 3번 → 대상 아님', pg_temp.due_a() = 0, '');
    delete from public.ai_import_jobs where kind = 'reference_refresh' and organization_id = pg_temp.v('orgA');

    -- 시간이 모자라 못 읽은 링크(deferred)로 끝난 실행은 30분 뒤 다시.
    insert into public.ai_import_jobs (organization_id, kind, status, trigger, run_date, attempt, error_code, finished_at)
    values (pg_temp.v('orgA'), 'reference_refresh', 'done', 'daily', today, 1, 'deferred', now() - interval '10 minutes');
    insert into results (name, ok, seen) values ('판정: deferred 뒤 30분 전 → 대상 아님', pg_temp.due_a() = 0, '');
    update public.ai_import_jobs set finished_at = now() - interval '40 minutes' where kind = 'reference_refresh' and organization_id = pg_temp.v('orgA');
    insert into results (name, ok, seen) values ('판정: deferred 뒤 30분 지남 → 다시 대상', pg_temp.due_a() = 1, '');
    update public.ai_import_jobs set error_code = 'fetch_blocked' where kind = 'reference_refresh' and organization_id = pg_temp.v('orgA');
    insert into results (name, ok, seen) values ('판정: 다시 못 하는 오류 → 대상 아님', pg_temp.due_a() = 0, '');
    delete from public.ai_import_jobs where kind = 'reference_refresh' and organization_id = pg_temp.v('orgA');

    -- 링크 하나 「지금 다시 읽기」는 매일 실행을 건너뛰게 하지 않는다.
    insert into public.ai_import_jobs (organization_id, kind, status, trigger, run_date, finished_at) values (pg_temp.v('orgA'), 'link', 'done', 'manual', today, now());
    insert into results (name, ok, seen) values ('판정: 링크 하나 수동 다시 읽기는 매일 실행에 영향 없음', pg_temp.due_a() = 1, '');

    update public.ai_org_settings set enabled = false where organization_id = pg_temp.v('orgA');
    insert into results (name, ok, seen) values ('판정: AI 꺼진 회사는 대상 아님', pg_temp.due_a() = 0, '');
    update public.ai_org_settings set enabled = true where organization_id = pg_temp.v('orgA');

    update public.knowledge_sources set refresh_mode = 'manual' where organization_id = pg_temp.v('orgA') and kind = 'link';
    insert into results (name, ok, seen) values ('판정: 「직접만」 링크뿐이면 대상 아님', pg_temp.due_a() = 0, '');
    update public.knowledge_sources set refresh_mode = 'daily' where id = pg_temp.v('srcLinkA');
  end if;

  if before_tz is not null then
    update public.organizations set timezone = before_tz where id = pg_temp.v('orgA');
    insert into results (name, ok, seen) values ('판정: 06:00 전 → 대상 아님', pg_temp.due_a() = 0, before_tz);
  end if;
end
$$;

-- ── 대목 통째로 바꾸기 RPC ─────────────────────────────────────────────────────────
grant execute on function pg_temp.rejects(text, text) to service_role;
do $$
declare
  a uuid := pg_temp.v('orgA');
  b uuid := pg_temp.v('orgB');
  src uuid := pg_temp.v('srcProcA');
  h1 text := repeat('c', 64);
  h2 text := repeat('d', 64);
  chunks jsonb;
  r record;
  n int;
  st record;
  changed_at timestamptz;
begin
  chunks := jsonb_build_array(
    jsonb_build_object('ord', 0, 'page', 1, 'body', '첫 대목', 'content_hash', repeat('e', 64), 'embedding', pg_temp.vec(3)::text, 'embed_model', 'sim'),
    jsonb_build_object('ord', 1, 'page', null, 'body', '둘째 대목(배열 임베딩)', 'content_hash', repeat('f', 64),
                       'embedding', to_jsonb((select array_agg(case when g = 4 then 1 else 0 end order by g) from generate_series(1, 1024) g)), 'embed_model', 'sim'),
    jsonb_build_object('ord', 2, 'body', '임베딩 없음', 'content_hash', repeat('0', 64)));

  set local role service_role;

  -- 다른 회사 이름으로 A 자료를 바꾸려 하면 거절 · 대목 그대로.
  insert into results (name, ok, seen) values ('RPC: 다른 회사 조직으로 부르면 거절(P0002)',
    pg_temp.rejects(format('select * from public.ai_reference_replace_chunks(%L::uuid, %L::uuid, %L::jsonb, %L)', b, src, chunks, h1), 'P0002'), '');
  insert into results (name, ok, seen) values ('RPC: 없는 자료 거절',
    pg_temp.rejects(format('select * from public.ai_reference_replace_chunks(%L::uuid, gen_random_uuid(), %L::jsonb, %L)', a, chunks, h1), 'P0002'), '');

  -- 처음 읽기 성공: 대목 3개 · active · 「바뀜」 아님.
  select * into r from public.ai_reference_replace_chunks(a, src, chunks, h1, null, null, 'ja');
  select count(*) into n from public.knowledge_source_chunks where source_id = src;
  select status, fail_since, last_error_key, content_hash, language, content_changed_at, last_ok_at, pages into st from public.knowledge_sources where id = src;
  insert into results (name, ok, seen) values ('RPC: 처음 읽기 → 대목 3 · 옛 대목 지움 · active · 바뀜 아님',
    r.chunk_count = 3 and n = 3 and not r.content_changed and st.status = 'active' and st.fail_since is null
      and st.content_hash = h1 and st.language = 'ja' and st.content_changed_at is null and st.last_ok_at is not null and st.pages is null,
    r.chunk_count || '/' || n || '/' || st.status || '/' || coalesce(st.language, '-'));
  select count(*) into n from public.knowledge_source_chunks where source_id = src and embedding is not null;
  insert into results (name, ok, seen) values ('RPC: 글 · 배열 임베딩 둘 다 받음 · null 허용', n = 2, n::text);

  -- 같은 해시로 다시 → 바뀜 아님. 다른 해시 → content_changed_at 찍힘 · warning 풀림.
  update public.knowledge_sources set status = 'warning', fail_since = now() - interval '1 day', last_error_key = 'fetch_failed' where id = src;
  select * into r from public.ai_reference_replace_chunks(a, src, chunks - 2, h1);
  select status, fail_since, last_error_key, content_changed_at, language into st from public.knowledge_sources where id = src;
  insert into results (name, ok, seen) values ('RPC: 같은 해시 → 바뀜 아님 · warning 풀림 · 언어 그대로',
    not r.content_changed and r.chunk_count = 2 and st.status = 'active' and st.fail_since is null and st.last_error_key is null
      and st.content_changed_at is null and st.language = 'ja', st.status);
  select * into r from public.ai_reference_replace_chunks(a, src, chunks, h2, null, null, null, now() + interval '1 hour');
  select content_changed_at into changed_at from public.knowledge_sources where id = src;
  insert into results (name, ok, seen) values ('RPC: 다른 해시 → content_changed_at = p_now',
    r.content_changed and changed_at > now() + interval '59 minutes', coalesce(changed_at::text, 'null'));
  select * into r from public.ai_reference_replace_chunks(a, src, chunks, h2);
  insert into results (name, ok, seen) values ('RPC: 그다음 같은 해시 → 바뀜 시각 유지',
    not r.content_changed and (select content_changed_at from public.knowledge_sources where id = src) = changed_at, '');

  -- 0개 허용(글 없는 그림).
  select * into r from public.ai_reference_replace_chunks(a, src, '[]'::jsonb, h2);
  insert into results (name, ok, seen) values ('RPC: 대목 0개 허용', r.chunk_count = 0 and not exists (select 1 from public.knowledge_source_chunks where source_id = src), '');
  select * into r from public.ai_reference_replace_chunks(a, src, chunks, h2);

  -- 실패하면 전체 취소(옛 대목 그대로).
  insert into results (name, ok, seen) values ('RPC: 임베딩 칸 수 틀리면 오류',
    pg_temp.rejects(format('select * from public.ai_reference_replace_chunks(%L::uuid, %L::uuid, %L::jsonb, %L)', a, src,
      jsonb_build_array(jsonb_build_object('ord', 0, 'body', 'x', 'content_hash', repeat('1', 64), 'embedding', '[1,2,3]')), h1), '22000'), '');
  select count(*) into n from public.knowledge_source_chunks where source_id = src;
  insert into results (name, ok, seen) values ('RPC: 실패 뒤 옛 대목 3개 그대로', n = 3, n::text);
  insert into results (name, ok, seen) values ('RPC: 대목 2001개 거절',
    pg_temp.rejects(format('select * from public.ai_reference_replace_chunks(%L::uuid, %L::uuid, %L::jsonb, %L)', a, src,
      (select jsonb_agg(jsonb_build_object('ord', g, 'body', 'x', 'content_hash', repeat('1', 64))) from generate_series(0, 2000) g), h1), '22023'), '');
  insert into results (name, ok, seen) values ('RPC: 같은 ord 두 번 거절',
    pg_temp.rejects(format('select * from public.ai_reference_replace_chunks(%L::uuid, %L::uuid, %L::jsonb, %L)', a, src,
      jsonb_build_array(jsonb_build_object('ord', 0, 'body', 'x', 'content_hash', repeat('1', 64)), jsonb_build_object('ord', 0, 'body', 'y', 'content_hash', repeat('1', 64))), h1), '23505'), '');
  insert into results (name, ok, seen) values ('RPC: 해시 꼴 틀리면 거절',
    pg_temp.rejects(format('select * from public.ai_reference_replace_chunks(%L::uuid, %L::uuid, ''[]''::jsonb, ''abc'')', a, src), '22023'), '');
  insert into results (name, ok, seen) values ('RPC: 배열 아닌 대목 거절',
    pg_temp.rejects(format('select * from public.ai_reference_replace_chunks(%L::uuid, %L::uuid, ''{}''::jsonb, %L)', a, src, h1), '22023'), '');
  insert into results (name, ok, seen) values ('RPC: 링크에 쪽 수 넘기면 check 오류',
    pg_temp.rejects(format('select * from public.ai_reference_replace_chunks(%L::uuid, %L::uuid, ''[]''::jsonb, %L, 3)', a, src, h1), '23514'), '');
  insert into results (name, ok, seen) values ('RPC: 틀린 언어 코드 거절',
    pg_temp.rejects(format('select * from public.ai_reference_replace_chunks(%L::uuid, %L::uuid, ''[]''::jsonb, %L, null, null, ''Korean'')', a, src, h1), '23514'), '');
  select count(*) into n from public.knowledge_source_chunks where source_id = pg_temp.v('srcB');
  insert into results (name, ok, seen) values ('RPC: B 자료 대목은 안 건드림', n = 1, n::text);

  -- 파일 자료: 쪽 · 바이트 고침.
  select * into r from public.ai_reference_replace_chunks(a, pg_temp.v('srcFileA'), chunks, h1, 7, 2048, 'other');
  select pages, bytes, language into st from public.knowledge_sources where id = pg_temp.v('srcFileA');
  insert into results (name, ok, seen) values ('RPC: 파일 쪽 · 바이트 · 언어 other 저장', st.pages = 7 and st.bytes = 2048 and st.language = 'other', st.pages || '/' || st.bytes);

  reset role;
end
$$;

-- 언어 칸 check(직접).
insert into results (name, ok, seen)
select '제약: 언어 ko · zh 됨 · 대문자 · 긴 이름 거절',
       not pg_temp.rejects(format('update public.knowledge_sources set language = ''ko'' where id = %L', pg_temp.v('srcBldA')), '23514')
       and not pg_temp.rejects(format('update public.knowledge_sources set language = ''zh'' where id = %L', pg_temp.v('srcBldA')), '23514')
       and pg_temp.rejects(format('update public.knowledge_sources set language = ''KO'' where id = %L', pg_temp.v('srcBldA')), '23514')
       and pg_temp.rejects(format('update public.knowledge_sources set language = ''english'' where id = %L', pg_temp.v('srcBldA')), '23514'),
       '';
insert into results (name, ok, seen)
select '제약: 링크 상한 0 · 10001 거절',
       pg_temp.rejects(format('update public.ai_org_settings set reference_max_links = 0 where organization_id = %L', pg_temp.v('orgA')), '23514')
       and pg_temp.rejects(format('update public.ai_org_settings set reference_max_links = 10001 where organization_id = %L', pg_temp.v('orgA')), '23514'),
       '';
insert into results (name, ok, seen)
select '버킷: text/plain 허용(붙여 넣은 글 .txt)', 'text/plain' = any(allowed_mime_types), array_to_string(allowed_mime_types, ',')
from storage.buckets where id = 'knowledge-sources';

-- ── AI 예산 합에 문서 읽기 비용(kb_extract) ─────────────────────────────────────────
do $$
declare
  a uuid := pg_temp.v('orgA');
  b uuid := pg_temp.v('orgB');
  since timestamptz := now() - interval '1 day';
  org0 bigint; orgb0 bigint; all0 bigint;
  org1 bigint; orgb1 bigint; all1 bigint;
  eval_id uuid;
begin
  set local role service_role;
  org0 := public.guest_reply_assist_cost_since_org(a, since);
  orgb0 := public.guest_reply_assist_cost_since_org(b, since);
  all0 := public.guest_reply_assist_cost_since(since);
  reset role;

  insert into public.ai_eval_sets (name) values ('sim e2 eval') returning id into eval_id;
  insert into public.ai_runs (organization_id, product, kind, cost_micro_usd, created_at, eval_set_id) values
    (a, 'guest_message', 'kb_extract', 1000, now(), null),                          -- 셈
    (a, 'guest_message', 'kb_extract', 500, now() - interval '2 days', null),       -- 기간 밖
    (a, 'guest_message', 'kb_extract', 700, now(), eval_id),                        -- 시험 실행
    (a, 'guest_message', 'draft', 400, now(), null),                                -- 다른 종류(이 합에 안 들어감)
    (b, 'guest_message', 'kb_extract', 300, now(), null);                           -- 다른 회사

  set local role service_role;
  org1 := public.guest_reply_assist_cost_since_org(a, since);
  orgb1 := public.guest_reply_assist_cost_since_org(b, since);
  all1 := public.guest_reply_assist_cost_since(since);
  reset role;

  insert into results (name, ok, seen) values ('예산: 회사 합에 kb_extract 비용 셈(시험 실행 · 기간 밖 · 다른 종류 빼고)', org1 - org0 = 1000, (org1 - org0)::text);
  insert into results (name, ok, seen) values ('예산: 다른 회사 kb_extract 는 A 합에 안 들어감 · B 합엔 들어감', orgb1 - orgb0 = 300, (orgb1 - orgb0)::text);
  insert into results (name, ok, seen) values ('예산: 플랫폼 합 = 두 회사 kb_extract 만', all1 - all0 = 1300, (all1 - all0)::text);
end
$$;

do $$
declare
  r text;
  allowed boolean;
begin
  foreach r in array array['authenticated', 'anon'] loop
    perform public.sim_as(pg_temp.v('adminA'), pg_temp.v('orgA'));
    execute format('set local role %I', r);
    begin
      perform public.guest_reply_assist_cost_since_org(pg_temp.v('orgA'), now() - interval '1 day');
      allowed := true;
    exception when insufficient_privilege then allowed := false;
    end;
    reset role;
    insert into results (name, ok, seen) values ('예산: ' || r || ' 는 회사 합 함수 못 부름', not allowed, case when allowed then 'allowed' else 'denied' end);
  end loop;
end
$$;

-- ── 회사 한도(트리거 · 회사 잠금) ─────────────────────────────────────────────────────
insert into results (name, ok, seen)
select '한도: 트리거 · 함수 직접 부르기 권한 없음(authenticated · anon)',
       not has_function_privilege('authenticated', 'public.knowledge_sources_enforce_limits()', 'execute')
       and not has_function_privilege('anon', 'public.knowledge_sources_enforce_limits()', 'execute')
       and not has_function_privilege('authenticated', 'public.ai_import_job_items_drop_missing_source()', 'execute'),
       '';

do $$
declare
  a uuid := pg_temp.v('orgA');
  n_files int; n_pages bigint; n_bytes bigint; n_links int;
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid();
  l1 uuid := gen_random_uuid();
  ok boolean;
begin
  select count(*) filter (where kind = 'file'), coalesce(sum(pages) filter (where kind = 'file'), 0),
         coalesce(sum(bytes) filter (where kind = 'file'), 0), count(*) filter (where kind = 'link')
    into n_files, n_pages, n_bytes, n_links
    from public.knowledge_sources where organization_id = a;
  -- 남은 칸: 파일 2개 · 쪽 10 · 바이트 900 · 링크 1. 파일당 쪽 8 · 파일당 바이트 600.
  insert into public.ai_org_settings (organization_id, reference_max_files, reference_max_pages, reference_max_bytes,
    reference_file_max_pages, reference_file_max_bytes, reference_max_links)
  values (a, n_files + 2, greatest(n_pages + 10, 8), greatest(n_bytes + 900, 600), 8, 600, n_links + 1)
  on conflict (organization_id) do update set
    reference_max_files = excluded.reference_max_files, reference_max_pages = excluded.reference_max_pages,
    reference_max_bytes = excluded.reference_max_bytes, reference_file_max_pages = excluded.reference_file_max_pages,
    reference_file_max_bytes = excluded.reference_file_max_bytes, reference_max_links = excluded.reference_max_links;

  -- 파일당 바이트
  insert into results (name, ok, seen) values ('한도: 파일당 바이트 넘으면 file_too_large',
    pg_temp.rejects_msg(format($q$insert into public.knowledge_sources (organization_id, kind, title, storage_path, mime, bytes) values (%L, 'file', 't', %L, 'application/pdf', 601)$q$, a, a || '/' || gen_random_uuid() || '/x.pdf'), 'file_too_large'), '');
  -- 처리 중 파일 2개(쪽 null) — 둘째까지 통과
  insert into public.knowledge_sources (id, organization_id, kind, title, storage_path, mime, bytes, status)
    values (s1, a, 'file', 't1', a || '/' || s1 || '/a.pdf', 'application/pdf', 400, 'processing');
  insert into public.knowledge_sources (id, organization_id, kind, title, storage_path, mime, bytes, status)
    values (s2, a, 'file', 't2', a || '/' || s2 || '/b.pdf', 'application/pdf', 500, 'processing');
  insert into results (name, ok, seen) values ('한도: 남은 파일 칸 2개까지 넣음', true, '');
  insert into results (name, ok, seen) values ('한도: 셋째 파일은 files_full(처리 중 줄도 셈)',
    pg_temp.rejects_msg(format($q$insert into public.knowledge_sources (organization_id, kind, title, storage_path, mime, bytes) values (%L, 'file', 't', %L, 'application/pdf', 10)$q$, a, a || '/' || s3 || '/c.pdf'), 'files_full'), '');
  -- 바이트: s2 를 키워 회사 합을 넘기면 bytes_full
  insert into results (name, ok, seen) values ('한도: 바이트를 늘려 회사 합 넘으면 bytes_full',
    pg_temp.rejects_msg(format($q$update public.knowledge_sources set bytes = 550 where id = %L$q$, s2), 'bytes_full'), '');
  -- 쪽 예약: 파일당 8 넘으면 file_too_many_pages, s1 에 6 · s2 에 6 → 회사 10 넘어 pages_full
  insert into results (name, ok, seen) values ('한도: 파일당 쪽 넘으면 file_too_many_pages',
    pg_temp.rejects_msg(format($q$update public.knowledge_sources set pages = 9 where id = %L$q$, s1), 'file_too_many_pages'), '');
  update public.knowledge_sources set pages = 6 where id = s1;
  insert into results (name, ok, seen) values ('한도: 첫 쪽 예약(6) 통과', (select pages from public.knowledge_sources where id = s1) = 6, '');
  insert into results (name, ok, seen) values ('한도: 둘째 쪽 예약(6)은 pages_full — 먼저 예약한 쪽을 봄',
    pg_temp.rejects_msg(format($q$update public.knowledge_sources set pages = 6 where id = %L$q$, s2), 'pages_full'), '');
  -- replace_chunks 의 최종 쪽도 같은 판정
  insert into results (name, ok, seen) values ('한도: replace_chunks 최종 쪽이 회사 합 넘으면 pages_full · 대목 그대로',
    pg_temp.rejects_msg(format($q$select * from public.ai_reference_replace_chunks(%L::uuid, %L::uuid, '[]'::jsonb, %L, 5)$q$, a, s2, repeat('b', 64)), 'pages_full')
    and (select pages from public.knowledge_sources where id = s2) is null, '');
  select true into ok from public.ai_reference_replace_chunks(a, s2, '[]'::jsonb, repeat('b', 64), 4);
  insert into results (name, ok, seen) values ('한도: replace_chunks 남은 쪽 안(4)이면 통과', (select pages from public.knowledge_sources where id = s2) = 4, '');
  -- 줄이기 · 상태 고치기는 한도를 안 봄
  update public.ai_org_settings set reference_max_pages = 1, reference_max_files = 1 where organization_id = a;
  update public.knowledge_sources set status = 'warning', fail_since = now(), pages = 3 where id = s1;
  insert into results (name, ok, seen) values ('한도: 한도를 낮춘 뒤에도 쪽 줄이기 · 상태 고치기는 됨', (select pages from public.knowledge_sources where id = s1) = 3, '');
  -- 링크 수
  insert into public.knowledge_sources (id, organization_id, kind, title, url) values (l1, a, 'link', 'l', 'https://example.com/limit-1');
  insert into results (name, ok, seen) values ('한도: 링크 하나 더는 links_full',
    pg_temp.rejects_msg(format($q$insert into public.knowledge_sources (organization_id, kind, title, url) values (%L, 'link', 'l', 'https://example.com/limit-2')$q$, a), 'links_full'), '');
  insert into results (name, ok, seen) values ('한도: 링크는 쪽 · 파일 수에 안 들어감(파일 칸이 꽉 차도 링크 고치기 됨)',
    (select count(*) from public.knowledge_sources where id = l1) = 1, '');
  -- 회사 설정 줄이 없으면 기본값(B: 링크 100)
  insert into results (name, ok, seen) values ('한도: 설정 줄 없는 회사는 기본 한도(파일당 20MB)',
    pg_temp.rejects_msg(format($q$insert into public.knowledge_sources (organization_id, kind, title, storage_path, mime, bytes) values (%L, 'file', 't', %L, 'application/pdf', 20971521)$q$, pg_temp.v('orgB'), pg_temp.v('orgB') || '/' || gen_random_uuid() || '/x.pdf'), 'file_too_large')
    and not exists (select 1 from public.ai_org_settings where organization_id = pg_temp.v('orgB')), '');
end
$$;

-- 거절 상세 코드(detail) 확인
do $$
declare
  d text; m text; c text;
begin
  begin
    insert into public.knowledge_sources (organization_id, kind, title, url) values (pg_temp.v('orgA'), 'link', 'l', 'https://example.com/limit-3');
  exception when others then
    get stacked diagnostics c = returned_sqlstate, m = message_text, d = pg_exception_detail;
  end;
  insert into results (name, ok, seen) values ('한도: 거절은 P0001 · 한도 키 · detail ai_reference_limit',
    c = 'P0001' and m = 'links_full' and d = 'ai_reference_limit', coalesce(c, '') || '/' || coalesce(m, '') || '/' || coalesce(d, ''));
end
$$;

-- ── 실행 항목: 지워진 자료는 source_id null ─────────────────────────────────────────
do $$
declare
  gone uuid := gen_random_uuid();
  n int; n_src int;
begin
  set local role service_role;
  insert into public.ai_import_job_items (organization_id, job_id, source_kind, item_key, outcome, source_id) values
    (pg_temp.v('orgA'), pg_temp.v('jobA'), 'reference_file', 'file:gone', 'imported', gone),
    (pg_temp.v('orgA'), pg_temp.v('jobA'), 'reference_file', 'file:other-org', 'imported', pg_temp.v('srcB')),
    (pg_temp.v('orgA'), pg_temp.v('jobA'), 'reference_file', 'file:live', 'imported', pg_temp.v('srcFileA'));
  reset role;
  select count(*), count(source_id) into n, n_src from public.ai_import_job_items
   where job_id = pg_temp.v('jobA') and item_key in ('file:gone', 'file:other-org', 'file:live');
  insert into results (name, ok, seen) values
    ('항목: 지워진 · 다른 회사 자료는 null, 묶음 넣기는 성공', n = 3 and n_src = 1, n || '/' || n_src),
    ('항목: 있는 자료는 그대로', (select source_id from public.ai_import_job_items where job_id = pg_temp.v('jobA') and item_key = 'file:live') = pg_temp.v('srcFileA'), '');
end
$$;

-- ── 하루 한 번 정리 대상 ─────────────────────────────────────────────────────────────
do $$
declare
  a uuid := pg_temp.v('orgA');
  d date;
  due_a boolean;
begin
  update public.organizations set timezone = 'Asia/Tokyo' where id = a;
  -- 정리 시험은 06:00 이후여야 하므로, 06:00 전 시각이면 시간대를 바꿔 06:00 이후로 맞춘다.
  if (now() at time zone 'Asia/Tokyo')::time < time '06:00' then
    update public.organizations set timezone = 'America/Los_Angeles' where id = a;
  end if;
  select (now() at time zone timezone)::date into d from public.organizations where id = a;
  delete from public.knowledge_source_sweeps where organization_id = a;
  -- 링크 다시 읽기 대상이 아니어도(파일만) 정리 대상
  select exists (select 1 from public.ai_reference_sweep_due_organizations(50) x where x.organization_id = a and x.run_date = d) into due_a;
  insert into results (name, ok, seen) values ('정리: 파일 있는 회사는 오늘(회사 날짜) 정리 대상', due_a, d::text);
  insert into public.knowledge_source_sweeps (organization_id, run_date) values (a, d) on conflict do nothing;
  select exists (select 1 from public.ai_reference_sweep_due_organizations(50) x where x.organization_id = a) into due_a;
  insert into results (name, ok, seen) values ('정리: 오늘 잡았으면(줄 있음) 대상 아님', not due_a, '');
  -- 파일 자료 줄을 다 지워도 버킷에 파일만 남은 회사는 대상
  delete from public.knowledge_source_sweeps where organization_id = a;
  delete from public.knowledge_sources where organization_id = a and kind = 'file';
  insert into storage.objects (bucket_id, name) values ('knowledge-sources', a || '/' || gen_random_uuid() || '/orphan.pdf');
  select exists (select 1 from public.ai_reference_sweep_due_organizations(50) x where x.organization_id = a) into due_a;
  insert into results (name, ok, seen) values ('정리: 자료 줄 없이 버킷 파일만 남은 회사도 대상', due_a, '');
  insert into results (name, ok, seen) values ('정리: 틱 판정이 정리 대상을 봄(idle 아님)', public.beds24_tick_if_needed() <> 'idle', '');
end
$$;

insert into results (name, ok, seen)
select '정리: knowledge_source_sweeps RLS 켜짐 · authenticated/anon 권한 없음',
       c.relrowsecurity
       and not has_table_privilege('authenticated', 'public.knowledge_source_sweeps', 'select')
       and not has_table_privilege('anon', 'public.knowledge_source_sweeps', 'select'),
       ''
from pg_class c where c.oid = 'public.knowledge_source_sweeps'::regclass;

-- 원본 해시 칸(raw_sha256): hex64 만, 한도 트리거 대상 아님(한도가 꽉 찬 뒤에도 고치기 됨).
insert into results (name, ok, seen) values
  ('원본 해시: hex64 아니면 거절', pg_temp.rejects(format($q$update public.knowledge_sources set raw_sha256 = 'XYZ' where id = %L$q$, pg_temp.v('srcB')), '23514'), ''),
  ('원본 해시: hex64 는 저장(한도 판정 없음)', pg_temp.rejects(format($q$update public.knowledge_sources set raw_sha256 = %L where id = %L; select 1/0$q$, repeat('c', 64), pg_temp.v('srcB')), '22012'), '');

-- ── 판정 반영(202701070101) ─────────────────────────────────────────────────────────
insert into results (name, ok, seen)
select '판정①: 버킷 사람 정책 0개', count(*) = 0, count(*)::text
from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'knowledge sources%';

do $$
declare
  n int;
begin
  set local role service_role;
  select count(*) into n from storage.objects where bucket_id = 'knowledge-sources' and name like pg_temp.v('orgA') || '/%';
  reset role;
  insert into results (name, ok, seen) values ('판정①: service_role 은 원본 파일 목록을 봄', n >= 1, n::text);
end
$$;

insert into results (name, ok, seen)
select '판정③: 새 칸 2개 · 한도 트리거 대상 칸(organization_id · kind · pages · bytes)에 없음',
       (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'knowledge_sources'
         and column_name in ('mask_fingerprint', 'remask_requested_at')) = 2
       and (select array_agg(a.attname::text order by a.attname) from pg_trigger t
              join pg_attribute a on a.attrelid = t.tgrelid and a.attnum = any (t.tgattr::int2[])
             where t.tgname = 'knowledge_sources_limits') = array['bytes', 'kind', 'organization_id', 'pages'],
       '';

insert into results (name, ok, seen)
select '판정③: 트리거 함수 · 새 함수 실행 권한 — authenticated · anon 없음, service_role 있음',
       not has_function_privilege('authenticated', 'public.knowledge_sources_request_remask()', 'execute')
       and not has_function_privilege('anon', 'public.knowledge_sources_request_remask()', 'execute')
       and not has_function_privilege('authenticated', 'public.ai_reference_remask_due_organizations(integer)', 'execute')
       and not has_function_privilege('anon', 'public.ai_reference_remask_due_organizations(integer)', 'execute')
       and not has_function_privilege('authenticated', 'public.ai_reference_finish_remask(uuid, uuid, text, timestamptz)', 'execute')
       and not has_function_privilege('anon', 'public.ai_reference_finish_remask(uuid, uuid, text, timestamptz)', 'execute')
       and not has_function_privilege('authenticated', 'public.ai_reference_replace_chunks(uuid, uuid, jsonb, text, integer, bigint, text, timestamptz, text, timestamptz)', 'execute')
       and has_function_privilege('service_role', 'public.ai_reference_remask_due_organizations(integer)', 'execute')
       and has_function_privilege('service_role', 'public.ai_reference_finish_remask(uuid, uuid, text, timestamptz)', 'execute')
       and (select count(*) from pg_proc where proname = 'ai_reference_replace_chunks') = 1
       and (select p.prosecdef and p.proconfig = array['search_path=""'] from pg_proc p where p.proname = 'knowledge_sources_request_remask'),
       '';

-- 사람은 새 칸을 못 씀(어드민도).
do $$
declare
  who text;
  denied boolean;
begin
  foreach who in array array['adminA', 'managerA'] loop
    perform public.sim_as(pg_temp.v(who), pg_temp.v('orgA'));
    set local role authenticated;
    begin
      update public.knowledge_sources set remask_requested_at = null, mask_fingerprint = repeat('a', 64) where organization_id = pg_temp.v('orgA');
      denied := false;
    exception when insufficient_privilege then denied := true;
    end;
    reset role;
    insert into results (name, ok, seen) values ('판정③: ' || who || ' 는 새 칸 못 씀', denied, denied::text);
  end loop;
end
$$;

-- 원천이 바뀌면 그 회사만 찍힘 · 상관없는 칸은 안 찍힘 · 지문 check.
do $$
declare
  a uuid := pg_temp.v('orgA');
  b uuid := pg_temp.v('orgB');
  n_a int; n_a_all int; n_b int;
  code_id uuid;
  info_id uuid;
begin
  update public.knowledge_sources set remask_requested_at = null where organization_id in (a, b);

  -- 상관없는 칸(note)만 바뀜 → 안 찍힘
  insert into public.property_operation_infos (organization_id, canonical_name) values (a, 'sim e2 remask') returning id into info_id;
  update public.knowledge_sources set remask_requested_at = null where organization_id in (a, b);
  update public.property_operation_infos set note = 'memo' where id = info_id;
  select count(*) filter (where remask_requested_at is not null) into n_a from public.knowledge_sources where organization_id = a;
  insert into results (name, ok, seen) values ('판정③: 건물 정보 메모만 바꾸면 안 찍힘', n_a = 0, n_a::text);

  -- 와이파이(guest_info) 바뀜 → A 전부 찍힘, B 안 찍힘
  update public.property_operation_infos set guest_info = jsonb_build_object('wifiPassword', 'sim-new-pass') where id = info_id;
  select count(*) filter (where remask_requested_at is not null), count(*) into n_a, n_a_all from public.knowledge_sources where organization_id = a;
  select count(*) filter (where remask_requested_at is not null) into n_b from public.knowledge_sources where organization_id = b;
  insert into results (name, ok, seen) values
    ('판정③: 건물 와이파이 칸 바뀜 → A 자료 모두 찍힘', n_a = n_a_all and n_a > 0, n_a || '/' || n_a_all),
    ('판정③: 다른 회사(B) 자료는 안 찍힘(건물 정보)', n_b = 0, n_b::text);

  -- 출입 코드(access_codes) 넣기 · 고치기 · 지우기 → A 만
  update public.knowledge_sources set remask_requested_at = null where organization_id in (a, b);
  insert into public.access_codes (organization_id, building_id, kind, vault_secret_id)
    values (a, pg_temp.v('buildingA'), 'entry', vault.create_secret('sim-e2-code', 'sim-e2-remask:' || gen_random_uuid()::text)) returning id into code_id;
  select count(*) filter (where remask_requested_at is not null) into n_a from public.knowledge_sources where organization_id = a;
  select count(*) filter (where remask_requested_at is not null) into n_b from public.knowledge_sources where organization_id = b;
  insert into results (name, ok, seen) values
    ('판정③: 출입 코드 넣기 → A 찍힘', n_a = n_a_all, n_a::text),
    ('판정③: 다른 회사(B) 자료는 안 찍힘(출입 코드)', n_b = 0, n_b::text);
  update public.knowledge_sources set remask_requested_at = null where organization_id = a;
  -- 값과 상관없는 칸(검토 표시 · 수정자)만 → 안 찍힘
  update public.access_codes set updated_by = null, needs_review = false where id = code_id;
  select count(*) filter (where remask_requested_at is not null) into n_a from public.knowledge_sources where organization_id = a;
  insert into results (name, ok, seen) values ('판정③: 출입 코드 값과 상관없는 칸만 → 안 찍힘', n_a = 0, n_a::text);
  -- 값 바꾸기(write_access_code 처럼 vault_secret_id · last2 를 다시 씀) → 찍힘
  update public.access_codes set vault_secret_id = vault_secret_id, last2 = '12' where id = code_id;
  select count(*) filter (where remask_requested_at is not null) into n_a from public.knowledge_sources where organization_id = a;
  insert into results (name, ok, seen) values ('판정③: 출입 코드 값 고치기 → A 찍힘', n_a = n_a_all, n_a::text);
  update public.knowledge_sources set remask_requested_at = null where organization_id = a;
  delete from public.access_codes where id = code_id;
  select count(*) filter (where remask_requested_at is not null) into n_a from public.knowledge_sources where organization_id = a;
  insert into results (name, ok, seen) values ('판정③: 출입 코드 지우기 → A 찍힘', n_a = n_a_all, n_a::text);

  insert into results (name, ok, seen) values ('판정③: 지문은 hex64 만',
    pg_temp.rejects(format($q$update public.knowledge_sources set mask_fingerprint = 'XYZ' where id = %L$q$, pg_temp.v('srcLinkA')), '23514'), '');
end
$$;

-- 리뷰 반영: 요청 시각은 뒤로 가지 않음 · 와이파이 아닌 손님 칸은 안 찍힘 · 찍기는 updated_at 을 안 바꿈.
do $$
declare
  a uuid := pg_temp.v('orgA');
  src uuid := pg_temp.v('srcLinkA');
  info_id uuid;
  later timestamptz := now() + interval '1 hour';
  r record;
  n_a int;
  cleared boolean;
begin
  select id into info_id from public.property_operation_infos where organization_id = a and canonical_name = 'sim e2 remask';
  -- 다른 트랜잭션이 이미 더 늦은 요청을 찍어 둔 상황(하위 트랜잭션으로 써서 같은 트랜잭션 거르기를 타지 않게).
  begin
    update public.knowledge_sources set remask_requested_at = later where id = src;
  exception when others then raise;
  end;
  update public.property_operation_infos set guest_info = jsonb_build_object('wifiPassword', 'sim-newer-pass') where id = info_id;
  select remask_requested_at into r from public.knowledge_sources where id = src;
  insert into results (name, ok, seen) values ('리뷰: 요청 시각은 뒤로 가지 않음(늦은 값보다 큼)', r.remask_requested_at > later, r.remask_requested_at::text);
  cleared := public.ai_reference_finish_remask(a, src, repeat('f', 64), later);
  insert into results (name, ok, seen) values ('리뷰: 먼저 본 시각(R)보다 늦은 요청은 finish 가 안 비움', not cleared, cleared::text);

  -- 손님 칸 중 와이파이가 아닌 키만 바뀜 → 안 찍힘
  update public.knowledge_sources set remask_requested_at = null where organization_id = a;
  update public.property_operation_infos set guest_info = guest_info || jsonb_build_object('checkInTime', '15:00') where id = info_id;
  select count(*) filter (where remask_requested_at is not null) into n_a from public.knowledge_sources where organization_id = a;
  insert into results (name, ok, seen) values ('리뷰: 손님 칸 중 와이파이 아닌 키만 → 안 찍힘', n_a = 0, n_a::text);

  -- 찍기는 자료 updated_at 을 바꾸지 않음
  set local session_replication_role = replica;
  update public.knowledge_sources set updated_at = '2000-01-01 00:00:00+00', remask_requested_at = null where id = src;
  set local session_replication_role = origin;
  update public.property_operation_infos set guest_info = jsonb_build_object('wifiName', 'sim-newer-name') where id = info_id;
  select updated_at, remask_requested_at into r from public.knowledge_sources where id = src;
  insert into results (name, ok, seen) values ('리뷰: 찍기는 updated_at 그대로', r.remask_requested_at is not null and r.updated_at = '2000-01-01 00:00:00+00', r.updated_at::text);
  update public.knowledge_sources set title = title || ' (sim)' where id = src;
  select updated_at into r from public.knowledge_sources where id = src;
  insert into results (name, ok, seen) values ('리뷰: 다른 칸 고치면 updated_at 은 바뀜', r.updated_at > '2000-01-01 00:00:00+00', '');
end
$$;

-- 대상 판정 · 바꾸기 RPC 의 비우기 · finish.
do $$
declare
  a uuid := pg_temp.v('orgA');
  src uuid := pg_temp.v('srcLinkA');
  t0 timestamptz := now() - interval '10 minutes';
  due boolean;
  cleared boolean;
  r record;
begin
  update public.knowledge_sources set remask_requested_at = null where organization_id = a;
  select exists (select 1 from public.ai_reference_remask_due_organizations(50) x where x.organization_id = a) into due;
  insert into results (name, ok, seen) values ('판정③: 요청 없으면 대상 아님', not due, '');

  update public.knowledge_sources set remask_requested_at = t0, last_tried_at = t0 - interval '1 day' where id = src;
  select exists (select 1 from public.ai_reference_remask_due_organizations(50) x where x.organization_id = a) into due;
  insert into results (name, ok, seen) values ('판정③: 요청 뒤 시도 없음 → 바로 대상(06:00 규칙 없음)', due, '');

  update public.knowledge_sources set last_tried_at = t0 + interval '1 minute' where id = src;
  select exists (select 1 from public.ai_reference_remask_due_organizations(50) x where x.organization_id = a) into due;
  insert into results (name, ok, seen) values ('판정③: 요청 뒤 시도했고 30분 안 → 대상 아님', not due, '');

  update public.knowledge_sources set last_tried_at = now() - interval '31 minutes', remask_requested_at = now() - interval '40 minutes' where id = src;
  select exists (select 1 from public.ai_reference_remask_due_organizations(50) x where x.organization_id = a) into due;
  insert into results (name, ok, seen) values ('판정③: 실패 뒤 30분 지나면 다시 대상', due, '');
  insert into results (name, ok, seen) values ('판정③: 틱 판정이 다시 가리기를 봄(idle 아님)', public.beds24_tick_if_needed() <> 'idle', '');

  -- replace_chunks: 본 시각 이전 요청만 비움, 지문 저장
  update public.knowledge_sources set remask_requested_at = t0 where id = src;
  perform * from public.ai_reference_replace_chunks(a, src, '[]'::jsonb, repeat('d', 64),
    p_mask_fingerprint => repeat('e', 64), p_remask_requested_at => t0 - interval '1 minute');
  select remask_requested_at, mask_fingerprint into r from public.knowledge_sources where id = src;
  insert into results (name, ok, seen) values ('판정③: replace — 읽는 사이 새 요청은 남김 · 지문 저장',
    r.remask_requested_at = t0 and r.mask_fingerprint = repeat('e', 64), coalesce(r.remask_requested_at::text, 'null'));
  perform * from public.ai_reference_replace_chunks(a, src, '[]'::jsonb, repeat('d', 64), p_remask_requested_at => t0);
  select remask_requested_at, mask_fingerprint into r from public.knowledge_sources where id = src;
  insert into results (name, ok, seen) values ('판정③: replace — 본 요청이면 비움 · 지문 null 이면 그대로',
    r.remask_requested_at is null and r.mask_fingerprint = repeat('e', 64), '');
  insert into results (name, ok, seen) values ('판정③: replace — 지문 꼴 틀리면 22023',
    pg_temp.rejects(format($q$select * from public.ai_reference_replace_chunks(%L::uuid, %L::uuid, '[]'::jsonb, %L, p_mask_fingerprint => 'bad')$q$, a, src, repeat('d', 64)), '22023'), '');

  -- finish_remask: 상태 · 해시 그대로, 비우기 규칙 같음, 다른 회사 P0002
  update public.knowledge_sources set status = 'warning', fail_since = now(), remask_requested_at = t0 where id = src;
  cleared := public.ai_reference_finish_remask(a, src, repeat('f', 64), t0 - interval '1 minute');
  insert into results (name, ok, seen) values ('판정③: finish — 새 요청 있으면 안 비움(false)', not cleared, cleared::text);
  cleared := public.ai_reference_finish_remask(a, src, repeat('f', 64), t0);
  select status, content_hash, mask_fingerprint, remask_requested_at into r from public.knowledge_sources where id = src;
  insert into results (name, ok, seen) values ('판정③: finish — 비움 · 지문 저장 · 상태(warning) · 해시 그대로',
    cleared and r.remask_requested_at is null and r.mask_fingerprint = repeat('f', 64) and r.status = 'warning' and r.content_hash = repeat('d', 64), r.status);
  insert into results (name, ok, seen) values ('판정③: finish — 다른 회사 자료면 P0002',
    pg_temp.rejects(format($q$select public.ai_reference_finish_remask(%L::uuid, %L::uuid, %L, now())$q$, pg_temp.v('orgB'), src, repeat('f', 64)), 'P0002'), '');
end
$$;

-- ── 설정 기본값 ──────────────────────────────────────────────────────────────────
insert into results (name, ok, seen)
select '설정: 기본값 20 · 500 · 200MB · 50 · 20MB · 자동 끔 · 링크 100',
       string_agg(column_name || '=' || column_default, ' ' order by column_name)
         = 'reference_auto_send=false reference_file_max_bytes=20971520 reference_file_max_pages=50 reference_max_bytes=209715200 reference_max_files=20 reference_max_links=100 reference_max_pages=500',
       string_agg(column_name || '=' || column_default, ' ' order by column_name)
from information_schema.columns
where table_schema = 'public' and table_name = 'ai_org_settings' and column_name like 'reference_%';

-- 정책 없는 대목 표 · RLS 켜짐.
insert into results (name, ok, seen)
select 'RLS: 새 표 3개 RLS 켜짐 · 대목 표 정책 0개',
       bool_and(c.relrowsecurity) and not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'knowledge_source_chunks'),
       string_agg(c.relname || '=' || c.relrowsecurity, ' ')
from pg_class c
where c.relnamespace = 'public'::regnamespace and c.relname in ('knowledge_sources', 'knowledge_source_chunks', 'knowledge_mask_reports');

select name, case when ok then 'PASS' else 'FAIL' end, seen from results order by n;
select 'TOTAL', count(*) filter (where ok) || ' pass', count(*) filter (where not ok) || ' fail' from results;

rollback;
