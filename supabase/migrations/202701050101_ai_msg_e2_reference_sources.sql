-- 묶음 E2 「참고 자료 · 파일 · 링크」(2026-12-16). 근거: docs/product/51a §10-2 · §10-3 · §10-4 · §10-7 결정 13~23 · §10-13(이 묶음 DB 계약).
--
-- 1) knowledge_sources — 참고 자료 한 줄(파일 또는 링크). 범위 org/building/room(조직 포함 외래 키). 링크는 https 만 ·
--    파일은 비공개 버킷 `knowledge-sources` 의 `<organization_id>/<source_id>/<파일 이름>` 경로. 파일은 늘 「직접만」(manual).
--    status: processing(처음 읽는 중 — 대목 없음) · active · warning(최근 다시 읽기 실패 — 마지막 내용 유지) · stale(7일 이상
--    실패 — 근거로 안 씀) · failed(처음 읽기부터 실패 — 대목 없음). 다시 읽는 동안에도 status 는 그대로(last_tried_at 만).
-- 2) knowledge_source_chunks — AI 가 읽는 대목(가린 본) + 임베딩(1024, hnsw). service_role 전용(임베딩 표와 같음).
-- 3) knowledge_mask_reports — 「가리기가 틀림」 신고(open/fixed/dismissed). 대목은 다시 읽으면 바뀌어 chunk_id 는 set null.
-- 4) ai_org_settings — 참고 자료 한도(회사 20파일 · 500쪽 · 200MB / 파일당 50쪽 · 20MB) · 자료만으로 된 답 자동 보내기(기본 꺼짐).
--    파일당 바이트 상한은 버킷 상한(20MB)을 넘을 수 없다(check).
-- 5) ai_import_jobs kind 에 file · link(사람이 넣기 · 「지금 다시 읽기」) · reference_refresh(매일 06:00 링크 다시 읽기).
--    ai_import_job_items source_kind 에 reference_file · reference_link + source_id(자료가 지워지면 null — 기록은 남김).
--    knowledge_candidates source 에 reference_frequent(30일 3번) + reference_source_id. ai_runs 에 근거로 쓴 대목 id · 해시.
--    「30일 3번」은 대목 id 가 아니라 **내용 해시**로 센다(다시 읽으면 대목 id 가 바뀌어도 같은 구절은 같은 해시).
-- 6) 비공개 버킷 knowledge-sources(20MB · PDF · Word(docx) · txt · JPG · PNG). 사람 올리기 · 지우기 · 고치기 정책 없음 —
--    올리기 = 서버가 만든 서명 올림 주소만, 지우기 = service_role 만. 읽기 = guest_messages.view 또는 지원 보기(승인된 운영자).
-- 7) ai_reference_search(조직, 건물, 방, 질문 임베딩, 개수, 지금) — 첫 인자 조직 · service_role 만. 쓸 수 있는 자료만
--    (status active · warning 이고 fail_since 가 지금 - 7일 보다 뒤이거나 없음 — 한 규칙, 정확히 7일이면 못 씀). 비슷한 대목 위 N개를 고른 뒤
--    방 › 건물 › 회사 순서, 같은 범위 안은 비슷한 순서로 돌려준다.
-- 8) ai_reference_usage_counts(조직, 언제부터, 해시들) — 30일 사용 횟수(시험 실행 제외). service_role 만.
-- 9) ai_reference_refresh_due_organizations(p_limit) — 매일 06:00(회사 시간대) 링크 다시 읽기를 돌 회사. E1 판정과 같은 꼴.
-- 10) beds24_tick_if_needed() — 위 회사가 있어도 기존 1분 틱 라우트를 부른다(새 cron 없음). 나머지는 202701040101 그대로.
-- 11) ai_reference_replace_chunks(조직, 자료, 대목 jsonb, 내용 해시, 쪽, 바이트, 언어, 지금) — 다시 읽기 성공을 한 번에:
--     그 자료 대목 지우기 + 새 대목 넣기 + 자료 줄(active · 해시 · 쪽 · 바이트 · 언어 · 성공 시각 · 「내용 바뀜」) 고치기.
--     자료가 그 회사 것이 아니면 거절. 대목 2000개 상한. service_role 만.
-- 12) 회사 · 플랫폼 AI 예산 합(guest_reply_assist_cost_since_org · guest_reply_assist_cost_since)에 문서 읽기 비용
--     ai_runs kind 'kb_extract'(시험 실행 아님 · 비용 > 0 · 기간 안)를 더한다. 이름 · 인자 · 권한 · 보안 설정은 202612020008 ·
--     202611180005 그대로(호출자 권한 · search_path '' · stable · service_role 만).
-- 13) 회사 한도는 DB 가 한 곳에서 지킨다 — knowledge_sources BEFORE INSERT/UPDATE 트리거가 회사 잠금(advisory xact lock)을
--     잡고 파일 수 · 회사 쪽 · 회사 바이트 · 파일당 쪽/바이트 · 링크 수를 센다. 넘으면 P0001 + 한도 키(TS ReferenceLimitError 와 같은 이름).
--     동시에 넣기 · 쪽 예약(pages 를 먼저 적기) · ai_reference_replace_chunks 의 최종 쪽 모두 같은 잠금 안에서 차례로 판정된다.
-- 14) ai_import_job_items.source_id 가 없는(지워진) 자료를 가리키면 넣을 때 null 로 바꾼다 — 묶음 넣기 전체가 외래 키로 실패하지 않게.
-- 15) knowledge_source_sweeps(회사 · 날짜) + ai_reference_sweep_due_organizations(p_limit) — 파일 자료나 버킷 파일이 있는 회사의
--     하루 한 번 정리(버려진 올리기 · 남은 파일). 매일 링크가 없어도, AI 가 꺼져도 돈다. 틱 판정에도 더한다.
--
-- 권한: 새 표 쓰기는 service_role(서버 액션 · 틱)만. 읽기 = 멤버 + guest_messages.view + 지원 보기(운영자, 읽기만) + 고른 조직(제한).
--       knowledge_source_chunks 는 사람이 읽지 않는다.
-- 되돌리기: 한도 · 항목 트리거 2개 drop · 정리 표 · 정리 판정 함수 drop · 예산 합 함수 2개를 202612020008 · 202611180005 본문으로 · 새 함수 5개 drop · beds24_tick_if_needed 를 202701040101 본문으로 · storage 정책 3개 drop · 버킷 지우기(빈 뒤) ·
--   새 표 3개 drop · 새 칸 drop · check 를 202701040101 목록으로.

begin;

set local lock_timeout = '5s';

-- ── 1) 참고 자료 ───────────────────────────────────────────────────────────────
create table if not exists public.knowledge_sources (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  kind text not null check (kind in ('file', 'link')),
  title text not null check (length(btrim(title)) between 1 and 200),
  url text,
  storage_path text,
  mime text,
  pages integer check (pages is null or pages between 0 and 100000),
  bytes bigint check (bytes is null or bytes between 0 and 21474836480),
  scope text not null default 'org' check (scope in ('org', 'building', 'room')),
  building_id uuid,
  room_id uuid,
  refresh_mode text not null default 'manual' check (refresh_mode in ('daily', 'manual')),
  status text not null default 'processing' check (status in ('processing', 'active', 'warning', 'stale', 'failed')),
  last_ok_at timestamptz,
  last_tried_at timestamptz,
  fail_since timestamptz,
  last_error_key text check (last_error_key is null or last_error_key ~ '^[a-z0-9_]{1,64}$'),
  content_hash text check (content_hash is null or content_hash ~ '^[0-9a-f]{64}$'),
  -- 자료 글의 주 언어(번역 판단용, ③-F). ISO 639 짧은 코드(소문자 2~3자) 또는 'other'. 모르면 null.
  language text constraint knowledge_sources_language_check check (language is null or language ~ '^([a-z]{2,3}|other)$'),
  -- 다시 읽기가 지난번과 다른 content_hash 를 만든 마지막 시각(화면 「내용 바뀜」). 처음 읽기는 null 그대로.
  content_changed_at timestamptz,
  -- 받은 원본 바이트의 sha256(가리기 전). 매일 다시 읽을 때 원본이 같으면 꺼내기 · Claude 읽기를 건너뛴다. 해시라 민감하지 않음.
  raw_sha256 text constraint knowledge_sources_raw_sha256_check check (raw_sha256 is null or raw_sha256 ~ '^[0-9a-f]{64}$'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint knowledge_sources_id_org_key unique (id, organization_id),
  constraint knowledge_sources_scope_shape check (
    (scope = 'org' and building_id is null and room_id is null)
    or (scope = 'building' and building_id is not null and room_id is null)
    or (scope = 'room' and room_id is not null)
  ),
  constraint knowledge_sources_link_shape check (
    kind <> 'link'
    or (url is not null and storage_path is null and mime is null and pages is null and bytes is null
        and length(url) <= 2048 and url ~ '^https://[^\s/?#@]+([/?#][^\s]*)?$')
  ),
  constraint knowledge_sources_file_shape check (
    kind <> 'file'
    or (url is null and storage_path is not null and refresh_mode = 'manual' and bytes is not null
        and mime in ('application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                     'text/plain', 'image/jpeg', 'image/png'))
  ),
  constraint knowledge_sources_storage_path_check check (
    storage_path is null
    or (length(storage_path) <= 512
        and storage_path like organization_id::text || '/%'
        and position('..' in storage_path) = 0
        and storage_path !~ '//')
  ),
  constraint knowledge_sources_fail_check check (status not in ('warning', 'stale') or fail_since is not null),
  constraint knowledge_sources_building_fkey foreign key (building_id, organization_id)
    references public.buildings (id, organization_id) on delete cascade,
  constraint knowledge_sources_room_fkey foreign key (room_id, organization_id)
    references public.rooms (id, organization_id) on delete cascade
);
create unique index if not exists knowledge_sources_storage_path_key
  on public.knowledge_sources (storage_path) where storage_path is not null;
create unique index if not exists knowledge_sources_link_key
  on public.knowledge_sources (organization_id, url, scope, coalesce(building_id, '00000000-0000-0000-0000-000000000000'::uuid),
                               coalesce(room_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where kind = 'link';
create index if not exists knowledge_sources_org_idx on public.knowledge_sources (organization_id, kind, status);
create index if not exists knowledge_sources_daily_idx on public.knowledge_sources (organization_id)
  where kind = 'link' and refresh_mode = 'daily';
create index if not exists knowledge_sources_building_idx on public.knowledge_sources (building_id) where building_id is not null;
create index if not exists knowledge_sources_room_idx on public.knowledge_sources (room_id) where room_id is not null;
create index if not exists knowledge_sources_created_by_idx on public.knowledge_sources (created_by) where created_by is not null;

-- ── 2) 대목(service_role 전용) ─────────────────────────────────────────────────
create table if not exists public.knowledge_source_chunks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  source_id uuid not null,
  ord integer not null check (ord between 0 and 100000),
  page integer check (page is null or page between 1 and 100000),
  body text not null check (length(btrim(body)) between 1 and 8000),
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  embedding extensions.vector(1024),
  embed_model text check (embed_model is null or length(embed_model) between 1 and 80),
  created_at timestamptz not null default now(),
  constraint knowledge_source_chunks_id_org_key unique (id, organization_id),
  constraint knowledge_source_chunks_ord_key unique (source_id, ord),
  constraint knowledge_source_chunks_source_fkey foreign key (source_id, organization_id)
    references public.knowledge_sources (id, organization_id) on delete cascade
);
create index if not exists knowledge_source_chunks_org_hash_idx on public.knowledge_source_chunks (organization_id, content_hash);
-- 회사 안 검색은 정확히 훑는다(ai_reference_search). hnsw 는 회사가 커졌을 때 · 공용 시험용.
create index if not exists knowledge_source_chunks_embedding_hnsw
  on public.knowledge_source_chunks using hnsw (embedding extensions.vector_cosine_ops);

-- ── 3) 「가리기가 틀림」 신고 ─────────────────────────────────────────────────────
create table if not exists public.knowledge_mask_reports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  source_id uuid not null,
  chunk_id uuid,
  page integer check (page is null or page between 1 and 100000),
  reported_by uuid references auth.users (id) on delete set null,
  status text not null default 'open' check (status in ('open', 'fixed', 'dismissed')),
  note text check (note is null or length(note) <= 1000),
  resolved_by uuid references auth.users (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint knowledge_mask_reports_resolved_check check ((status = 'open') = (resolved_at is null)),
  constraint knowledge_mask_reports_source_fkey foreign key (source_id, organization_id)
    references public.knowledge_sources (id, organization_id) on delete cascade,
  constraint knowledge_mask_reports_chunk_fkey foreign key (chunk_id, organization_id)
    references public.knowledge_source_chunks (id, organization_id) on delete set null (chunk_id)
);
create index if not exists knowledge_mask_reports_org_idx on public.knowledge_mask_reports (organization_id, status, created_at desc);
create index if not exists knowledge_mask_reports_source_idx on public.knowledge_mask_reports (source_id);
create index if not exists knowledge_mask_reports_chunk_idx on public.knowledge_mask_reports (chunk_id) where chunk_id is not null;
create index if not exists knowledge_mask_reports_reported_by_idx on public.knowledge_mask_reports (reported_by) where reported_by is not null;
create index if not exists knowledge_mask_reports_resolved_by_idx on public.knowledge_mask_reports (resolved_by) where resolved_by is not null;

-- ── 4) 회사 설정: 한도 · 자동 보내기 ──────────────────────────────────────────────
alter table public.ai_org_settings
  add column if not exists reference_max_files integer not null default 20,
  add column if not exists reference_max_pages integer not null default 500,
  add column if not exists reference_max_bytes bigint not null default 209715200,
  add column if not exists reference_file_max_pages integer not null default 50,
  add column if not exists reference_file_max_bytes bigint not null default 20971520,
  add column if not exists reference_auto_send boolean not null default false,
  add column if not exists reference_max_links integer not null default 100;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ai_org_settings_reference_caps_check') then
    alter table public.ai_org_settings
      add constraint ai_org_settings_reference_caps_check check (
        reference_max_files between 1 and 1000
        and reference_max_pages between 1 and 100000
        and reference_max_bytes between 1 and 21474836480
        and reference_file_max_pages between 1 and 1000
        -- 버킷 knowledge-sources 상한(20MB)보다 크게 둘 수 없다.
        and reference_file_max_bytes between 1 and 20971520
      );
  end if;
  -- 링크 개수 상한(회사별). 파일 한도와 따로 센다.
  if not exists (select 1 from pg_constraint where conname = 'ai_org_settings_reference_max_links_check') then
    alter table public.ai_org_settings
      add constraint ai_org_settings_reference_max_links_check check (reference_max_links between 1 and 10000);
  end if;
end
$$;

-- ── 5) 실행 · 항목 · 후보 · 실행 기록 ──────────────────────────────────────────────
alter table public.ai_import_jobs drop constraint if exists ai_import_jobs_kind_check;
alter table public.ai_import_jobs
  add constraint ai_import_jobs_kind_check
  check (kind in ('questionnaire', 'beds24_property', 'past_conversations', 'beds24_import', 'file', 'link', 'reference_refresh'));

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ai_import_jobs_reference_refresh_check') then
    alter table public.ai_import_jobs
      add constraint ai_import_jobs_reference_refresh_check
      check (kind <> 'reference_refresh' or (trigger is not null and run_date is not null));
  end if;
end
$$;

create unique index if not exists ai_import_jobs_reference_active_key
  on public.ai_import_jobs (organization_id)
  where kind = 'reference_refresh' and status in ('queued', 'running');
create unique index if not exists ai_import_jobs_reference_daily_key
  on public.ai_import_jobs (organization_id, run_date, attempt)
  where kind = 'reference_refresh' and trigger = 'daily';

alter table public.ai_import_job_items drop constraint if exists ai_import_job_items_source_kind_check;
alter table public.ai_import_job_items
  add constraint ai_import_job_items_source_kind_check
  check (source_kind in ('beds24_property_texts', 'beds24_airbnb_listing', 'past_conversations', 'reference_file', 'reference_link'));
alter table public.ai_import_job_items add column if not exists source_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ai_import_job_items_source_fkey') then
    alter table public.ai_import_job_items
      add constraint ai_import_job_items_source_fkey foreign key (source_id, organization_id)
      references public.knowledge_sources (id, organization_id) on delete set null (source_id);
  end if;
end
$$;
create index if not exists ai_import_job_items_source_idx on public.ai_import_job_items (source_id) where source_id is not null;

alter table public.knowledge_candidates drop constraint if exists knowledge_candidates_source_check;
alter table public.knowledge_candidates
  add constraint knowledge_candidates_source_check
  check (source in ('edited_reply', 'handoff', 'gap', 'manual_import', 'past_conversation', 'beds24_import', 'reference_frequent'));
alter table public.knowledge_candidates add column if not exists reference_source_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'knowledge_candidates_reference_source_fkey') then
    alter table public.knowledge_candidates
      add constraint knowledge_candidates_reference_source_fkey foreign key (reference_source_id, organization_id)
      references public.knowledge_sources (id, organization_id) on delete set null (reference_source_id);
  end if;
  -- 30일 3번 후보는 내용 해시가 꼭 있다(같은 구절 묶음 · source_ref = 'ref:' || 해시).
  if not exists (select 1 from pg_constraint where conname = 'knowledge_candidates_reference_frequent_check') then
    alter table public.knowledge_candidates
      add constraint knowledge_candidates_reference_frequent_check
      check (source <> 'reference_frequent' or (content_hash is not null and source_ref = 'ref:' || content_hash));
  end if;
end
$$;
create index if not exists knowledge_candidates_reference_source_idx
  on public.knowledge_candidates (reference_source_id) where reference_source_id is not null;

alter table public.ai_runs
  add column if not exists reference_chunk_ids uuid[] not null default '{}'::uuid[],
  add column if not exists reference_chunk_hashes text[] not null default '{}'::text[];

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ai_runs_reference_chunk_hashes_check') then
    alter table public.ai_runs
      add constraint ai_runs_reference_chunk_hashes_check check (
        cardinality(reference_chunk_hashes) <= 50
        and cardinality(reference_chunk_ids) <= 50
        and array_to_string(reference_chunk_hashes, ',') ~ '^([0-9a-f]{64}(,[0-9a-f]{64})*)?$'
      );
  end if;
end
$$;
comment on column public.ai_runs.reference_chunk_ids is 'Reference chunks used as evidence (knowledge_source_chunks.id; may be gone after re-read). Bundle E2.';
comment on column public.ai_runs.reference_chunk_hashes is 'Content hashes of the reference chunks used; 30-day frequent-passage count keys on these. Bundle E2.';

-- ── updated_at ───────────────────────────────────────────────────────────────
do $$
declare
  t text;
begin
  foreach t in array array['knowledge_sources', 'knowledge_mask_reports'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_set_updated_at', t);
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()', t || '_set_updated_at', t);
  end loop;
end
$$;

-- ── RLS · 권한 ───────────────────────────────────────────────────────────────
do $$
declare
  t text;
begin
  foreach t in array array['knowledge_sources', 'knowledge_source_chunks', 'knowledge_mask_reports'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;

  -- 사람이 읽는 표: view 키 또는 지원 보기(운영자) + 고른 조직(제한). 대목 표는 사람이 읽지 않는다(정책 없음).
  foreach t in array array['knowledge_sources', 'knowledge_mask_reports'] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || ': viewers can read', t);
    execute format(
      'create policy %I on public.%I as permissive for select to authenticated using ('
      || '(public.has_capability(organization_id, (select auth.uid()), %L))'
      || ' or organization_id = any ((select public.platform_access_organization_ids())::uuid[]))',
      t || ': viewers can read', t, 'guest_messages.view'
    );
    execute format('drop policy if exists %I on public.%I', 'org selected: ' || t, t);
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated using (organization_id = any ((select public.selected_organization_ids())::uuid[]))',
      'org selected: ' || t, t
    );
  end loop;
end
$$;

-- ── 6) 비공개 버킷 ──────────────────────────────────────────────────────────
-- 경로: <organization_id>/<source_id>/<파일 이름>. 화면은 서버가 만든 짧은 서명 URL 로만 본다.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('knowledge-sources', 'knowledge-sources', false, 20971520, array[
  'application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain', 'image/jpeg', 'image/png'
])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- 첫 칸이 uuid 가 아니면 has_capability 에 null(→ 거절) — case 로 감싸 잘못된 경로가 형 변환 오류를 내지 않게.
drop policy if exists "knowledge sources: viewers can read" on storage.objects;
create policy "knowledge sources: viewers can read"
  on storage.objects
  as permissive for select
  to authenticated
  using (
    bucket_id = 'knowledge-sources'
    and split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and (
      public.has_capability(
        case
          when split_part(name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            then split_part(name, '/', 1)::uuid
        end,
        (select auth.uid()),
        'guest_messages.view'
      )
      or split_part(name, '/', 1) = any ((select public.platform_access_organization_ids())::text[])
    )
  );

-- 사람(authenticated) 올리기 · 지우기 · 고치기 정책은 두지 않는다(2026-12-16 독립 검사). 올리기 = 서버가 회사 한도를 잡은 뒤 만든
-- 서명 올림 주소(createSignedUploadUrl — 토큰이 경로 하나만 허락)로만, 지우기 = 서버(service_role)만. 직접 올리기 길이 있으면
-- 한도 · 자료 줄 없이 파일이 쌓인다. 예전 판을 적용한 로컬 DB 를 위해 이름만 지운다.
drop policy if exists "knowledge sources: managers can upload" on storage.objects;
drop policy if exists "knowledge sources: managers can delete" on storage.objects;

-- ── 7) 참고 자료 검색 ─────────────────────────────────────────────────────────────
-- 쓸 수 있는 자료(한 규칙): status in (active, warning) 이고 (fail_since 가 없거나 p_now - 7일 보다 뒤 — `>`).
-- 경계: 실패한 지 **정확히 7일**이 된 자료는 이미 빠진다(7일 이상 = 못 씀). 서버의 stale 판정(TS)도 이 SQL 을 기준으로 맞춘다.
-- stale 로 바뀌기 전(앱이 상태를 늦게 고쳐도) 7일 넘은 실패는 여기서 빠진다.
-- 회사 안 대목만 정확히 훑는다(materialized — hnsw 의 걸러 내기 뒤 개수 모자람을 피함). 비슷한 위 N개를 고른 뒤
-- 방 › 건물 › 회사, 같은 범위 안은 비슷한 순서.
create or replace function public.ai_reference_search(
  p_organization_id uuid,
  p_building_id uuid default null,
  p_room_id uuid default null,
  p_query_embedding extensions.vector(1024) default null,
  p_limit integer default 8,
  p_now timestamptz default now()
)
returns table (
  chunk_id uuid,
  source_id uuid,
  title text,
  kind text,
  scope text,
  body text,
  page integer,
  content_hash text,
  similarity double precision
)
language sql
stable
set search_path = ''
as $$
  with usable as materialized (
    select s.id, s.title, s.kind, s.scope
    from public.knowledge_sources s
    where s.organization_id = p_organization_id
      and s.status in ('active', 'warning')
      and (s.fail_since is null or s.fail_since > p_now - interval '7 days')
      and (
        s.scope = 'org'
        or (s.scope = 'building' and p_building_id is not null and s.building_id = p_building_id)
        or (s.scope = 'room' and p_room_id is not null and s.room_id = p_room_id)
      )
  ),
  scored as materialized (
    select c.id, c.source_id, u.title, u.kind, u.scope, c.body, c.page, c.content_hash,
           1 - (c.embedding operator(extensions.<=>) p_query_embedding) as similarity
    from public.knowledge_source_chunks c
    join usable u on u.id = c.source_id
    where c.organization_id = p_organization_id
      and c.embedding is not null
      and p_query_embedding is not null
  ),
  top as (
    select * from scored
    order by similarity desc, id
    limit greatest(1, least(coalesce(p_limit, 8), 50))
  )
  select t.id, t.source_id, t.title, t.kind, t.scope, t.body, t.page, t.content_hash, t.similarity
  from top t
  order by case t.scope when 'room' then 0 when 'building' then 1 else 2 end, t.similarity desc, t.id;
$$;

revoke all on function public.ai_reference_search(uuid, uuid, uuid, extensions.vector, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.ai_reference_search(uuid, uuid, uuid, extensions.vector, integer, timestamptz) to service_role;

-- ── 8) 30일 사용 횟수(내용 해시) ───────────────────────────────────────────────────
create or replace function public.ai_reference_usage_counts(
  p_organization_id uuid,
  p_since timestamptz,
  p_hashes text[] default null
)
returns table (content_hash text, uses bigint, last_used_at timestamptz)
language sql
stable
set search_path = ''
as $$
  select u.h, count(distinct r.id)::bigint, max(r.created_at)
  from public.ai_runs r
  cross join lateral unnest(r.reference_chunk_hashes) as u(h)
  where r.organization_id = p_organization_id
    and r.created_at >= p_since
    and r.eval_set_id is null
    and cardinality(r.reference_chunk_hashes) > 0
    and (p_hashes is null or u.h = any (p_hashes))
  group by u.h;
$$;

revoke all on function public.ai_reference_usage_counts(uuid, timestamptz, text[]) from public, anon, authenticated;
grant execute on function public.ai_reference_usage_counts(uuid, timestamptz, text[]) to service_role;

-- ── 9) 오늘 매일 링크 다시 읽기를 돌 회사 ─────────────────────────────────────────
-- E1 ai_kb_import_due_organizations 와 같은 꼴: 활성 회사 · AI 켜짐 · 「매일」 링크가 있음 · 회사 시간 06:00 지남 ·
-- 15분 안 하트비트가 있는 reference_refresh 실행 없음 · 오늘 매일 실행이 없거나 마지막 시도가 일시 실패
-- (mask_unavailable · embed_unavailable · stale · start_failed · deferred — 시간이 모자라 못 읽은 링크가 남음)로 끝난 지
-- 30분 지났고 시도 3번 미만.
-- 링크 하나하나의 실패는 실행 실패가 아니다(자료 줄의 warning · fail_since 로 남고 실행은 done).
-- 「지금 다시 읽기」(kind link · manual)는 링크 하나라 매일 실행을 건너뛰게 하지 않는다.
create or replace function public.ai_reference_refresh_due_organizations(p_limit integer default 5)
returns table (organization_id uuid, run_date date, timezone text)
language sql
stable
security definer
set search_path = ''
as $$
  with candidates as (
    select o.id, o.timezone, (now() at time zone o.timezone)::date as today
      from public.organizations o
     where o.status = 'active'
       and (now() at time zone o.timezone)::time >= time '06:00'
       and exists (
         select 1 from public.ai_org_settings s
          where s.organization_id = o.id and s.enabled
       )
       and exists (
         select 1 from public.knowledge_sources k
          where k.organization_id = o.id and k.kind = 'link' and k.refresh_mode = 'daily'
       )
  )
  select c.id, c.today, c.timezone
    from candidates c
   where not exists (
           select 1 from public.ai_import_jobs j
            where j.organization_id = c.id and j.kind = 'reference_refresh'
              and j.status in ('queued', 'running') and j.updated_at > now() - interval '15 minutes'
         )
     and not exists (
           select 1 from public.ai_import_jobs j
            where j.organization_id = c.id and j.kind = 'reference_refresh'
              and j.trigger = 'daily' and j.run_date = c.today
              and (
                j.attempt >= 3
                or coalesce(j.finished_at, j.updated_at) > now() - interval '30 minutes'
                or not (
                  coalesce(j.error_code, '') in ('mask_unavailable', 'embed_unavailable', 'stale', 'start_failed', 'deferred')
                  or j.status in ('queued', 'running')
                )
              )
         )
   order by c.id
   limit greatest(1, least(coalesce(p_limit, 5), 50));
$$;

revoke all on function public.ai_reference_refresh_due_organizations(integer) from public, anon, authenticated;
grant execute on function public.ai_reference_refresh_due_organizations(integer) to service_role;

-- ── 11) 대목 통째로 바꾸기(다시 읽기 성공) ──────────────────────────────────────────
-- 한 트랜잭션: 자료 줄 잠금(그 회사 것인지 확인) → 그 자료 대목 모두 지우기 → 새 대목 넣기 → 자료 줄 성공으로 고치기.
-- p_chunks = [{ord, page, body, content_hash, embedding, embed_model}] (최대 2000개, 0개 허용 — 글 없는 그림 등).
--   embedding 은 pgvector 글('[0.1,...]') 또는 JSON 숫자 배열 또는 null. 1024 칸이 아니면 형 변환 오류로 전체 취소.
-- 자료 줄: status active · fail_since · last_error_key 비움 · last_ok_at = last_tried_at = p_now · content_hash = p_content_hash ·
--   pages · bytes · language 는 값이 오면 바꾸고 null 이면 그대로(링크는 pages · bytes 가 늘 null — 넘기면 check 오류).
--   content_changed_at = 지난 해시가 있고 새 해시와 다를 때만 p_now(처음 읽기는 바뀜 아님).
-- 실패 쪽(warning · fail_since · last_error_key)은 서버가 자료 줄만 고친다 — 대목은 그대로 둔다.
create or replace function public.ai_reference_replace_chunks(
  p_organization_id uuid,
  p_source_id uuid,
  p_chunks jsonb,
  p_content_hash text,
  p_pages integer default null,
  p_bytes bigint default null,
  p_language text default null,
  p_now timestamptz default now()
)
returns table (chunk_count integer, content_changed boolean)
language plpgsql
volatile
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_old_hash text;
  v_count integer;
  v_changed boolean;
begin
  if p_organization_id is null or p_source_id is null or p_now is null then
    raise exception using errcode = '22023', message = 'reference_replace_bad_args';
  end if;
  if p_content_hash is null or p_content_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'reference_replace_bad_hash';
  end if;
  if p_chunks is null or jsonb_typeof(p_chunks) <> 'array' then
    raise exception using errcode = '22023', message = 'reference_replace_bad_chunks';
  end if;
  v_count := jsonb_array_length(p_chunks);
  if v_count > 2000 then
    raise exception using errcode = '22023', message = 'reference_replace_too_many_chunks';
  end if;
  if exists (select 1 from jsonb_array_elements(p_chunks) e where jsonb_typeof(e) <> 'object') then
    raise exception using errcode = '22023', message = 'reference_replace_bad_chunks';
  end if;

  select s.content_hash into v_old_hash
    from public.knowledge_sources s
   where s.id = p_source_id and s.organization_id = p_organization_id
   for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'reference_source_not_found';
  end if;
  v_changed := v_old_hash is not null and v_old_hash <> p_content_hash;

  delete from public.knowledge_source_chunks c
   where c.source_id = p_source_id and c.organization_id = p_organization_id;

  insert into public.knowledge_source_chunks (organization_id, source_id, ord, page, body, content_hash, embedding, embed_model)
  select p_organization_id, p_source_id, x.ord, x.page, x.body, x.content_hash,
         case jsonb_typeof(x.embedding)
           when 'string' then (x.embedding #>> '{}')::extensions.vector(1024)
           when 'array' then (x.embedding::text)::extensions.vector(1024)
           else null
         end,
         x.embed_model
    from jsonb_to_recordset(p_chunks) as x(ord integer, page integer, body text, content_hash text, embedding jsonb, embed_model text);

  update public.knowledge_sources s
     set status = 'active',
         fail_since = null,
         last_error_key = null,
         last_ok_at = p_now,
         last_tried_at = p_now,
         content_hash = p_content_hash,
         pages = coalesce(p_pages, s.pages),
         bytes = coalesce(p_bytes, s.bytes),
         language = coalesce(p_language, s.language),
         content_changed_at = case when v_changed then p_now else s.content_changed_at end
   where s.id = p_source_id and s.organization_id = p_organization_id;

  return query select v_count, v_changed;
end
$$;

revoke all on function public.ai_reference_replace_chunks(uuid, uuid, jsonb, text, integer, bigint, text, timestamptz) from public, anon, authenticated;
grant execute on function public.ai_reference_replace_chunks(uuid, uuid, jsonb, text, integer, bigint, text, timestamptz) to service_role;

-- ── 12) AI 예산 합에 문서 읽기 비용 더하기 ─────────────────────────────────────────
-- 참고 자료를 Claude 로 읽은 비용은 ai_runs kind 'kb_extract'(src/lib/ai/reference-server.ts recordReaderUsage)로 남는다.
-- 회사 한도 · 플랫폼 한도(guest_reply_assist_reserve 등이 부르는 두 합)가 이 비용도 세야 읽기가 한도를 넘지 않는다.
-- 시험 실행(eval_set_id 있음)은 빼고, 비용 0 줄은 더해도 같아서 뺀다. 나머지 본문 · 인자 · 권한은 그대로.
create index if not exists ai_runs_kb_extract_cost_idx
  on public.ai_runs (created_at)
  where kind = 'kb_extract' and eval_set_id is null and cost_micro_usd > 0;

create or replace function public.guest_reply_assist_cost_since_org(p_organization_id uuid, p_since timestamptz)
returns bigint
language sql
stable
set search_path = ''
as $$
  select (
    coalesce((select sum(e.cost_micro_usd) from public.guest_reply_assist_events e
      where e.organization_id = p_organization_id and e.created_at >= p_since and e.cost_micro_usd > 0), 0)
    + coalesce((select sum(r.cost_micro_usd) from public.guest_reply_candidate_runs r
      where r.organization_id = p_organization_id and r.started_at >= p_since and r.cost_micro_usd > 0), 0)
    + coalesce((select sum(a.cost_micro_usd) from public.ai_runs a
      where a.organization_id = p_organization_id and a.kind = 'kb_extract' and a.eval_set_id is null
        and a.created_at >= p_since and a.cost_micro_usd > 0), 0)
  )::bigint
$$;

revoke all on function public.guest_reply_assist_cost_since_org(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.guest_reply_assist_cost_since_org(uuid, timestamptz) to service_role;

create or replace function public.guest_reply_assist_cost_since(p_since timestamptz)
returns bigint
language sql
stable
set search_path = ''
as $$
  select (
    coalesce((select sum(e.cost_micro_usd) from public.guest_reply_assist_events e
      where e.created_at >= p_since and e.cost_micro_usd > 0), 0)
    + coalesce((select sum(r.cost_micro_usd) from public.guest_reply_candidate_runs r
      where r.started_at >= p_since and r.cost_micro_usd > 0), 0)
    + coalesce((select sum(a.cost_micro_usd) from public.ai_runs a
      where a.kind = 'kb_extract' and a.eval_set_id is null and a.created_at >= p_since and a.cost_micro_usd > 0), 0)
  )::bigint
$$;

revoke all on function public.guest_reply_assist_cost_since(timestamptz) from public, anon, authenticated;
grant execute on function public.guest_reply_assist_cost_since(timestamptz) to service_role;

-- ── 13) 회사 한도 — 한 곳 · 회사 잠금 ─────────────────────────────────────────────
-- 서버의 「세고 → 넣기」는 동시에 두 요청이 오면 서로를 못 봐 한도를 넘는다(처리 중 파일은 pages 가 null 이라 더 쉽다).
-- 그래서 판정을 이 트리거 하나로 모은다. 회사마다 advisory xact lock 을 잡고(트랜잭션 끝에 풀림) 다른 줄을 센다 —
-- 같은 회사의 두 번째 요청은 첫 번째가 끝날 때까지 기다린 뒤 그 줄을 보고 판정한다(READ COMMITTED · 문장마다 새 스냅숏).
-- 잡는 순서: UPDATE 는 줄 잠금 → 회사 잠금, INSERT 는 회사 잠금만 — 거꾸로 잡는 길이 없어 교착이 없다.
-- 판정(파일): 넣기 · 회사가 바뀜 · 종류가 바뀜일 때만 파일 수, bytes 가 늘 때만 파일당 · 회사 바이트, pages 가 늘 때만
--   파일당 · 회사 쪽. 줄거나 같으면 보지 않는다(회사가 한도를 낮춘 뒤에도 다시 읽기 · 상태 고치기는 막지 않음).
-- 판정(링크): 넣기 · 종류/회사가 바뀜일 때만 링크 수. 링크는 쪽 · 바이트에 들어가지 않는다(결정 20).
-- 쪽 예약: 서버는 꺼낸 쪽 수를 알게 되면 임베딩 전에 pages 를 먼저 적는다(update) — 여기서 거절되면 비용을 쓰지 않는다.
-- 한도 값: ai_org_settings 줄, 없으면 칸 기본값과 같은 수(20 · 500 · 200MB · 50 · 20MB · 100 — 역할 시험이 둘을 맞춰 본다).
-- 거절: errcode P0001 · message = file_too_large | file_too_many_pages | files_full | bytes_full | pages_full | links_full ·
--   detail 'ai_reference_limit'.
create or replace function public.knowledge_sources_enforce_limits()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_fresh boolean;
  v_max_files integer;
  v_max_pages integer;
  v_max_bytes bigint;
  v_file_max_pages integer;
  v_file_max_bytes bigint;
  v_max_links integer;
  v_files integer;
  v_pages bigint;
  v_bytes bigint;
  v_links integer;
  v_more_bytes boolean;
  v_more_pages boolean;
begin
  v_fresh := tg_op = 'INSERT' or new.organization_id <> old.organization_id or new.kind <> old.kind;
  v_more_bytes := v_fresh or coalesce(new.bytes, 0) > coalesce(old.bytes, 0);
  v_more_pages := v_fresh or coalesce(new.pages, 0) > coalesce(old.pages, 0);
  if not v_fresh and not v_more_bytes and not v_more_pages then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('ai_reference_limits:' || new.organization_id::text, 0));

  select coalesce(max(s.reference_max_files), 20), coalesce(max(s.reference_max_pages), 500),
         coalesce(max(s.reference_max_bytes), 209715200), coalesce(max(s.reference_file_max_pages), 50),
         coalesce(max(s.reference_file_max_bytes), 20971520), coalesce(max(s.reference_max_links), 100)
    into v_max_files, v_max_pages, v_max_bytes, v_file_max_pages, v_file_max_bytes, v_max_links
    from public.ai_org_settings s
   where s.organization_id = new.organization_id;

  if new.kind = 'link' then
    if v_fresh then
      select count(*) into v_links
        from public.knowledge_sources k
       where k.organization_id = new.organization_id and k.kind = 'link' and k.id <> new.id;
      if v_links + 1 > v_max_links then
        raise exception using errcode = 'P0001', message = 'links_full', detail = 'ai_reference_limit';
      end if;
    end if;
    return new;
  end if;

  select count(*), coalesce(sum(k.pages), 0), coalesce(sum(k.bytes), 0)
    into v_files, v_pages, v_bytes
    from public.knowledge_sources k
   where k.organization_id = new.organization_id and k.kind = 'file' and k.id <> new.id;

  if v_more_bytes and coalesce(new.bytes, 0) > v_file_max_bytes then
    raise exception using errcode = 'P0001', message = 'file_too_large', detail = 'ai_reference_limit';
  end if;
  if v_fresh and v_files + 1 > v_max_files then
    raise exception using errcode = 'P0001', message = 'files_full', detail = 'ai_reference_limit';
  end if;
  if v_more_bytes and v_bytes + coalesce(new.bytes, 0) > v_max_bytes then
    raise exception using errcode = 'P0001', message = 'bytes_full', detail = 'ai_reference_limit';
  end if;
  if v_more_pages and coalesce(new.pages, 0) > v_file_max_pages then
    raise exception using errcode = 'P0001', message = 'file_too_many_pages', detail = 'ai_reference_limit';
  end if;
  if v_more_pages and v_pages + coalesce(new.pages, 0) > v_max_pages then
    raise exception using errcode = 'P0001', message = 'pages_full', detail = 'ai_reference_limit';
  end if;
  return new;
end
$$;
revoke all on function public.knowledge_sources_enforce_limits() from public, anon, authenticated;

drop trigger if exists knowledge_sources_limits on public.knowledge_sources;
create trigger knowledge_sources_limits
  before insert or update of organization_id, kind, pages, bytes on public.knowledge_sources
  for each row execute function public.knowledge_sources_enforce_limits();

-- ── 14) 실행 항목이 지워진 자료를 가리키면 null ─────────────────────────────────────
-- 읽는 사이 자료가 지워지면(사람이 지움 · 건물 cascade) 항목의 source_id 외래 키가 묶음 넣기 전체를 깬다.
-- 넣기 · 고치기 전에 그 회사에 그 자료가 없으면 null 로 바꾼다(기록은 남고 「지워진 자료」로 보인다).
-- 다른 회사 자료 id 도 같은 길로 null — 다른 회사 줄에 붙지 않는다.
create or replace function public.ai_import_job_items_drop_missing_source()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.source_id is not null and not exists (
    select 1 from public.knowledge_sources k
     where k.id = new.source_id and k.organization_id = new.organization_id
  ) then
    new.source_id := null;
  end if;
  return new;
end
$$;
revoke all on function public.ai_import_job_items_drop_missing_source() from public, anon, authenticated;

drop trigger if exists ai_import_job_items_missing_source on public.ai_import_job_items;
create trigger ai_import_job_items_missing_source
  before insert or update of source_id on public.ai_import_job_items
  for each row execute function public.ai_import_job_items_drop_missing_source();

-- ── 15) 하루 한 번 정리(버려진 올리기 · 남은 파일) ──────────────────────────────────────
-- 매일 링크 다시 읽기와 따로 고른다 — 파일만 쓰는 회사 · 자료를 다 지운 회사(버킷에 파일만 남음)도 돌아야 한다.
-- 서버: 판정 함수가 준 (회사, 날짜)로 knowledge_source_sweeps 에 insert(on conflict do nothing = 잡기) → 정리 →
--   finished_at · removed_count. 중간에 죽으면 그날은 다시 안 돌고 다음 날 돈다. 오래된 줄(30일)은 서버가 지워도 된다.
create table if not exists public.knowledge_source_sweeps (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  run_date date not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  removed_count integer check (removed_count is null or removed_count between 0 and 100000),
  primary key (organization_id, run_date)
);
alter table public.knowledge_source_sweeps enable row level security;
revoke all on public.knowledge_source_sweeps from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.knowledge_source_sweeps to service_role;
comment on table public.knowledge_source_sweeps is 'Daily reference storage sweep claims per org (company date). service_role only (51a 10-13).';

-- 대상: 파일 자료 줄이 있거나 버킷에 그 회사 경로 파일이 있는 회사 · 회사 시간 06:00 지남 · 오늘(회사 날짜) 정리 줄 없음.
-- AI 꺼짐 · 회사 상태와 상관없이(치우기만 한다). security definer — storage.objects 를 읽는다.
create or replace function public.ai_reference_sweep_due_organizations(p_limit integer default 5)
returns table (organization_id uuid, run_date date)
language sql
stable
security definer
set search_path = ''
as $$
  with bucket_orgs as (
    select distinct split_part(o.name, '/', 1) as org_text
      from storage.objects o
     where o.bucket_id = 'knowledge-sources'
  ),
  candidates as (
    select g.id, (now() at time zone g.timezone)::date as today
      from public.organizations g
     where (now() at time zone g.timezone)::time >= time '06:00'
       and (
         exists (select 1 from public.knowledge_sources k where k.organization_id = g.id and k.kind = 'file')
         or g.id::text in (select b.org_text from bucket_orgs b)
       )
  )
  select c.id, c.today
    from candidates c
   where not exists (
           select 1 from public.knowledge_source_sweeps w
            where w.organization_id = c.id and w.run_date = c.today
         )
   order by c.id
   limit greatest(1, least(coalesce(p_limit, 5), 50));
$$;

revoke all on function public.ai_reference_sweep_due_organizations(integer) from public, anon, authenticated;
grant execute on function public.ai_reference_sweep_due_organizations(integer) to service_role;

-- ── 10) 1분 틱 판정에 「매일 링크 다시 읽기 할 회사」 더하기 ─────────────────────────
-- 라우트(/api/beds24/tick)는 ai_reference_refresh_due_organizations · ai_reference_sweep_due_organizations 를 다시 읽고 자기 판정으로 돌린다.
create or replace function public.beds24_tick_if_needed()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base text;
  v_url text;
  v_token text;
  v_has_jobs boolean;
  v_has_deferred boolean;
  v_can_run boolean;
  v_has_kb_import boolean;
  v_has_reference_refresh boolean;
  v_has_reference_sweep boolean;
begin
  if exists (
    select 1 from public.beds24_sync_locks
     where name = 'beds24_tick' and expires_at > now()
  ) then
    return 'busy';
  end if;

  with pending as (
    select distinct j.organization_id
      from public.beds24_price_jobs j
     where j.status = 'queued'
        or (j.status = 'processing' and j.started_at < now() - interval '15 minutes')
  ),
  countable as (
    select p.organization_id,
           case when i.id is null then 'api_cooldown' else 'api_cooldown:' || i.id::text end as cooldown_name
      from pending p
      left join public.organization_integrations i
        on i.organization_id = p.organization_id
       and i.provider = 'beds24'
       and i.purpose = 'reservations'
       and i.status <> 'disconnected'
     where i.id is null or i.status in ('connected', 'error')
  )
  select exists (select 1 from countable),
         exists (
           select 1 from countable c
            where not exists (
              select 1 from public.beds24_sync_locks l
               where l.name = c.cooldown_name and l.expires_at > now()
            )
         )
    into v_has_jobs, v_can_run;

  v_has_deferred := exists (select 1 from public.beds24_deferred_refreshes where attempts < 5);
  v_has_kb_import := exists (select 1 from public.ai_kb_import_due_organizations(1));
  v_has_reference_refresh := exists (select 1 from public.ai_reference_refresh_due_organizations(1));
  v_has_reference_sweep := exists (select 1 from public.ai_reference_sweep_due_organizations(1));

  if not v_has_jobs and not v_has_deferred and not v_has_kb_import and not v_has_reference_refresh and not v_has_reference_sweep then
    return 'idle';
  end if;

  if not v_has_deferred and not v_has_kb_import and not v_has_reference_refresh and not v_has_reference_sweep and not v_can_run then
    return 'cooldown';
  end if;

  v_base := public.app_cron_base_url();
  if v_base is not null then
    v_url := v_base || '/api/beds24/tick';
  else
    select decrypted_secret into v_url
      from vault.decrypted_secrets where name = 'beds24_tick_url' limit 1;
  end if;
  select decrypted_secret into v_token
    from vault.decrypted_secrets where name = 'beds24_tick_token' limit 1;
  if v_url is null or v_token is null then
    return 'not_configured';
  end if;

  perform net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_token
    ),
    timeout_milliseconds := 60000
  );
  return 'fired';
end;
$$;

revoke all on function public.beds24_tick_if_needed() from public, anon, authenticated;
grant execute on function public.beds24_tick_if_needed() to service_role;

comment on table public.knowledge_sources is 'AI reference material (file or https link) read at answer time after approved KB (51a 10-2, 10-13).';
comment on table public.knowledge_source_chunks is 'Masked reference passages + embeddings. service_role only (51a 10-13).';
comment on table public.knowledge_mask_reports is 'Wrong-masking reports on reference passages (51a 10-2 decision 18).';

commit;
