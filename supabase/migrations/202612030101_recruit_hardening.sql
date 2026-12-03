-- 채용 점검 수정(2026-12-03) — 회사 묶기 · 표 권한 · 실시간 칸 · 원문 크기.
-- 문서: docs/product/30-recruit-workflow.md 「회사 연결 · 배포 순서」 · docs/engineering/05-rls-permissions.md 「채용 점검 수정(2026-12-03)」
--
-- ① 회사 묶기 — 채용 사이트 주소 · Firestore 프로젝트를 코드(기본값)에서 회사 설정 칸으로 옮긴다.
--    recruit_firestore_project_id : 이 회사 지원서를 읽어 올 Firebase 프로젝트 id(없으면 이 회사는 연결 안 됨 — 받기 거부)
--    recruit_site_url             : 콘솔 「사이트」 단추가 여는 주소(없으면 단추 대신 「연결 안 됨」)
--    recruit_ingest_enabled = true 인 줄은 프로젝트 id 가 꼭 있어야 한다(제약).
-- ② 표 권한 — 채용 표 3개(job_applications · job_application_deletions · recruit_sync_state)에서 anon · authenticated 의
--    모든 표 권한(TRUNCATE 포함)을 회수한다. 앱은 service_role 로만 읽고 쓴다.
--    authenticated 에는 job_applications 의 칸 단위 select 를 **실시간 신호 칸만** 다시 준다 — id · organization_id ·
--    status · updated_at. 실시간 신호(Realtime)가 select 정책 「job applications: capability can read」를 통과해야 하는데,
--    그 정책 식이 보는 칸은 organization_id 하나뿐이다(has_capability(organization_id, auth.uid(), …)).
--    이름 · 연락처 · 메모 · 원문 등 나머지 칸은 authenticated 로 읽을 수 없다(앱은 service_role 로 읽는다).
--    Realtime 은 칸 권한이 없는 칸을 신호에서 지운다 — 이 grant 가 실제 방어선이다.
-- ③ 실시간 칸 목록 — publication 에 id · organization_id · status · updated_at 만 싣는다(PG15+). 지금 Realtime(wal2json)은
--    publication 칸 목록을 보지 않으므로 이것은 덧댄 방어이고, 실제 방어는 ②의 칸 권한이다.
-- ④ raw_payload 크기 64KB 상한(앱이 먼저 줄인다 — src/lib/recruit/payload.ts 의 jsonbTextBytes 가 이 식과 같은 방식
--    (jsonb 글자 꼴 — 「": "」 · 「, 」 띄어쓰기 포함)으로 잰다). 기존 줄은 검사하지 않는다(not valid).
-- ⑤ 메모 저장 함수 recruit_save_review_note — 「화면이 본 메모 그대로일 때만」 비교를 요청 본문(POST) 안에서 한다.
--    예전처럼 .eq("review_note", 옛 메모)로 걸면 긴 메모가 주소(URL)에 실려 414 가 났다. service_role 만 실행한다.
--
-- 202609090004 주석의 「웹훅이 행을 넣는다 · owner/전무/office_admin」은 낡았다: 지금 들어오는 길은 채용 사이트를
-- **끌어오기(pull, /api/recruit/sync)** + 보내는 쪽 함수(/api/recruit/applications)이고, 읽기는 역할이 아니라
-- capability(job_application.read)다. 적용된 파일은 고치지 않고 여기와 문서 30에 바로 적는다.
--
-- 여러 번 적용해도 같다(if not exists · drop … if exists · 칸 목록이 같으면 publication 그대로).
--
-- ▶ 배포 순서: (사전 확인) → 이 마이그레이션 → 운영자 SQL(아래, 회사마다 한 번) → 앱.
--   사전 확인: select count(*) from public.organization_settings where recruit_ingest_enabled and recruit_firestore_project_id is null;
--   (이 마이그레이션 직후엔 칸이 비어 있으므로 받기 켬 회사 수와 같다 — 운영자 SQL 뒤 0 이어야 한다. 0 이면 아래 validate 를 돌린다.)
--   새 앱은 회사 설정이 없으면 지원서를 받지 않는다(예전 env 대체 없음). 운영자 SQL 을 앱보다 먼저 넣어야 끊김이 없다.
--   (예전 앱은 이 칸을 모르지만, recruit_ingest_enabled = true 인 회사 하나를 그대로 고르므로 순서 사이에도 같은 회사로 받는다.)
--
-- ▶ 운영자 SQL(자리표시만 — 실제 값은 문서 · 채팅에 적지 않는다):
--   insert into public.organization_settings (organization_id, recruit_ingest_enabled, recruit_firestore_project_id, recruit_site_url)
--   values ('<ORG_ID>', true, '<FIREBASE_PROJECT_ID>', 'https://<RECRUIT_SITE_HOST>')
--   on conflict (organization_id) do update set recruit_ingest_enabled = excluded.recruit_ingest_enabled,
--     recruit_firestore_project_id = excluded.recruit_firestore_project_id, recruit_site_url = excluded.recruit_site_url;
--
-- 되돌리기(rollback) — 앱 먼저 앞 버전으로, 그 다음:
--   alter table public.organization_settings drop constraint if exists organization_settings_recruit_ingest_needs_project;
--   alter table public.organization_settings drop column if exists recruit_site_url, drop column if exists recruit_firestore_project_id;
--   alter table public.job_applications drop constraint if exists job_applications_raw_payload_size;
--   drop function if exists public.recruit_save_review_note(uuid, uuid, text, text);
--   grant select on public.job_applications to authenticated;
--   (publication 칸 목록은 그대로 둬도 동작이 같다)

begin;

-- ① 회사 묶기 ---------------------------------------------------------------
alter table public.organization_settings
  add column if not exists recruit_firestore_project_id text null,
  add column if not exists recruit_site_url text null;

alter table public.organization_settings
  drop constraint if exists organization_settings_recruit_project_format;
alter table public.organization_settings
  add constraint organization_settings_recruit_project_format
  check (recruit_firestore_project_id is null or recruit_firestore_project_id ~ '^[a-z][a-z0-9-]{4,28}[a-z0-9]$');

alter table public.organization_settings
  drop constraint if exists organization_settings_recruit_site_url_format;
alter table public.organization_settings
  add constraint organization_settings_recruit_site_url_format
  check (recruit_site_url is null or (char_length(recruit_site_url) <= 300 and recruit_site_url ~ '^https://[^\s/?#]+(/[^\s]*)?$'));

alter table public.organization_settings
  drop constraint if exists organization_settings_recruit_ingest_needs_project;
alter table public.organization_settings
  add constraint organization_settings_recruit_ingest_needs_project
  check (not recruit_ingest_enabled or recruit_firestore_project_id is not null) not valid;
-- not valid: 이미 받기를 켠 회사가 있어도 이 마이그레이션은 실패하지 않는다(새로 쓰는 줄만 검사).
-- 운영자 SQL 로 모든 받기 켬 회사에 프로젝트 id 를 넣은 뒤(사전 확인 0건) 아래를 한 번 돌려 기존 줄까지 검사한다:
--   alter table public.organization_settings validate constraint organization_settings_recruit_ingest_needs_project;

comment on column public.organization_settings.recruit_firestore_project_id is
  '채용 지원서를 읽어 올 Firebase 프로젝트 id. 없으면 이 회사는 채용 연결 안 됨(받기 거부). 운영자 SQL 로만 넣는다.';
comment on column public.organization_settings.recruit_site_url is
  '채용 콘솔 「사이트」 단추 주소(https). 없으면 단추 대신 「연결 안 됨」을 보인다.';

-- ② 표 권한 -----------------------------------------------------------------
revoke all on table public.job_applications, public.job_application_deletions, public.recruit_sync_state
  from anon, authenticated;

-- 실시간 신호 칸 + 읽기 정책 식이 보는 칸(organization_id)만.
grant select (id, organization_id, status, updated_at) on public.job_applications to authenticated;

grant all on table public.job_applications, public.job_application_deletions, public.recruit_sync_state
  to service_role;

-- ③ 실시간 칸 목록(PG15+ · publication 이 있을 때만) ---------------------------
do $$
declare
  v_member boolean;
  v_attnames text[];
begin
  if current_setting('server_version_num')::int < 150000 then
    return;
  end if;
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    return;
  end if;
  select true, attnames::text[] into v_member, v_attnames
  from pg_publication_tables
  where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'job_applications';
  if v_member
     and (select array_agg(a order by a) from unnest(v_attnames) a)
         = array['id', 'organization_id', 'status', 'updated_at'] then
    return;
  end if;
  if v_member then
    alter publication supabase_realtime drop table public.job_applications;
  end if;
  alter publication supabase_realtime add table public.job_applications (id, organization_id, status, updated_at);
end
$$;

-- ④ 원문 크기 ----------------------------------------------------------------
alter table public.job_applications
  drop constraint if exists job_applications_raw_payload_size;
alter table public.job_applications
  add constraint job_applications_raw_payload_size
  check (octet_length(raw_payload::text) <= 65536) not valid;

-- ⑤ 메모 저장(본 메모 그대로일 때만) ------------------------------------------
-- 돌려주는 값: 'ok' · 'stale'(그 사이 메모가 바뀜) · 'not_found'(이 회사에 그 지원서 없음).
-- 메모 다듬기(앞뒤 공백 · 2000자 · 빈 값 = null)는 앱(src/lib/recruit/note.ts)이 저장값 · 비교값 모두 같은 방식으로 한다.
create or replace function public.recruit_save_review_note(
  p_organization_id uuid,
  p_id uuid,
  p_note text,
  p_expected text
) returns text
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.job_applications
     set review_note = p_note
   where organization_id = p_organization_id
     and id = p_id
     and review_note is not distinct from p_expected;
  if found then
    return 'ok';
  end if;
  if exists (select 1 from public.job_applications where organization_id = p_organization_id and id = p_id) then
    return 'stale';
  end if;
  return 'not_found';
end;
$$;

revoke all on function public.recruit_save_review_note(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.recruit_save_review_note(uuid, uuid, text, text) to service_role;

commit;
