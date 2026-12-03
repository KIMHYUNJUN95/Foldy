-- 재류카드 · 직원 서류 점검 수정(2026-12-03) — 표 권한 · 읽기 정책 · 열람 기록 · 자동 읽기 횟수 · 저장소 상한.
-- 문서: docs/product/41-residence-card-workflow.md 「점검 수정(2026-12-03)」 · docs/engineering/05-rls-permissions.md 「직원 서류 점검 수정(2026-12-03)」
--
-- ① 표 권한 — staff_id_documents · staff_document_print_logs · staff_id_ocr_reads 에서 anon · authenticated 의
--    모든 표 권한(TRUNCATE · TRIGGER · REFERENCES 포함)을 회수한다. 운영에서 anon · authenticated 에 TRUNCATE · TRIGGER 가
--    남아 있었다. 앱은 이 세 표를 service_role 로만 읽고 쓴다.
--    authenticated 의 staff_id_documents select 도 회수한다(202610230002 에서 준 것) — 본인 서류 · 확인 화면 모두
--    서버(service_role)가 읽고, 이 표를 쓰는 실시간 신호(Realtime)는 없다(2026-12-03 점검 ⑤ 결정).
-- ② 읽기 정책 — 「own or staff_documents.view can read id documents」를 is_platform_admin() 갈래 없이 다시 만든다(결정 B).
--    ①로 authenticated 표 권한이 없어 지금은 쓰이지 않지만, 권한이 다시 붙더라도 개발자 계정이 다른 회사 서류를
--    읽는 길이 없도록 한다. 앱 쪽 capability 판정(platformBypass)은 그대로 둔다 — 개발자 세션의 조직은 자기 활성 멤버십
--    (없으면 「platform」)이라 다른 회사로 건너갈 수 없다(docs/planning/01 2026-12-03 결정 B).
-- ③ 열람 기록 — staff_document_print_logs 에 action('view' | 'print', 기본 'print') 칸. 인쇄 화면을 여는 것만으로 사진 ·
--    카드 내용이 보이므로 서버가 화면을 그릴 때 'view' 를 남긴다. 기존 줄은 모두 'print'(기본값으로 채워진다).
-- ④ 자동 읽기 횟수 — record_staff_id_ocr_read(…) 가 「세기 → 넣기」를 한 거래 안에서 한다. 조직 단위
--    pg_advisory_xact_lock 으로 같은 조직의 동시 요청을 줄 세워, 예전처럼 동시에 눌러 하루 한도(사람 10 · 조직 200)를
--    넘기지 못한다. 한도 안이면 기록을 넣고 true, 넘으면 넣지 않고 false. security invoker · service_role 만 실행.
-- ⑤ 저장소 상한 — staff-documents 버킷 file_size_limit 8MB → 4MB, 형식 image/jpeg 만.
--    앱은 항상 JPEG(긴 변 2000px · 품질 0.92)로 다시 만들어 올린다(id-card-camera.tsx). 보통 0.4~1.5MB 지만
--    잡음이 많은 사진은 2MB 를 넘을 수 있고, 앱에 크기 초과 시 다시 줄이는 단계가 없어 2MB 는 정상 업로드를 막을 수 있다 —
--    그래서 4MB(4194304)로 둔다. png · webp 는 앱이 만들지 않는다.
--
-- 여러 번 적용해도 같다(drop … if exists · add column if not exists · create or replace · 같은 값으로 update).
--
-- ▶ 배포 순서: 이 마이그레이션 → 앱.
--   예전 앱은 action 없이 넣어도 기본값 'print' 라 그대로 동작하고, 이 함수를 부르지 않는다(예전 세기 방식 그대로).
--   새 앱이 먼저 나가면 마이그레이션 전 동안 자동 읽기가 「실패」로 끝나고 인쇄 화면 열람 기록이 로그 오류로만 남는다.
--
-- 되돌리기(rollback) — 앱 먼저 앞 버전으로, 그 다음:
--   drop function if exists public.record_staff_id_ocr_read(uuid, uuid, uuid, text, text, timestamptz, integer, integer);
--   alter table public.staff_document_print_logs drop constraint if exists staff_document_print_logs_action_check;
--   alter table public.staff_document_print_logs drop column if exists action;
--   update storage.buckets set file_size_limit = 8388608, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
--     where id = 'staff-documents';
--   grant select on public.staff_id_documents to authenticated;
--   (정책 ②는 is_platform_admin() 갈래를 다시 넣지 않아도 앱 동작이 같다 — 앱은 service_role 로 읽는다)

begin;

-- ① 표 권한 ------------------------------------------------------------------
revoke all on table public.staff_id_documents from anon, authenticated;
revoke all on table public.staff_document_print_logs from anon, authenticated;
revoke all on table public.staff_id_ocr_reads from anon, authenticated;
grant all on table public.staff_id_documents to service_role;
grant all on table public.staff_document_print_logs to service_role;
grant all on table public.staff_id_ocr_reads to service_role;

-- ② 읽기 정책(개발자 갈래 없이) ---------------------------------------------------
drop policy if exists "own or staff_documents.view can read id documents" on public.staff_id_documents;
create policy "own or staff_documents.view can read id documents"
  on public.staff_id_documents
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or public.has_capability(organization_id, (select auth.uid()), 'staff_documents.view')
  );

-- ③ 열람 기록 칸 ---------------------------------------------------------------
alter table public.staff_document_print_logs
  add column if not exists action text not null default 'print';
alter table public.staff_document_print_logs
  drop constraint if exists staff_document_print_logs_action_check;
alter table public.staff_document_print_logs
  add constraint staff_document_print_logs_action_check check (action in ('view', 'print'));
comment on column public.staff_document_print_logs.action is
  '보기(view, 인쇄 화면을 서버가 그릴 때) · 인쇄(print, 브라우저 인쇄 직전). docs/product/41 §3-4';

-- ④ 자동 읽기 횟수(원자적) --------------------------------------------------------
create or replace function public.record_staff_id_ocr_read(
  p_organization_id uuid,
  p_user_id uuid,
  p_document_id uuid,
  p_consent_version text,
  p_locale text,
  p_since timestamptz,
  p_user_limit integer,
  p_org_limit integer
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_count integer;
  v_org_count integer;
begin
  if p_organization_id is null or p_user_id is null or p_document_id is null or p_since is null
     or p_user_limit is null or p_org_limit is null or p_user_limit < 1 or p_org_limit < 1 then
    raise exception 'record_staff_id_ocr_read: invalid arguments' using errcode = '22023';
  end if;

  -- 같은 조직의 동시 요청을 거래 끝까지 줄 세운다(세기 → 넣기 사이에 다른 요청이 끼지 못하게).
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('staff_id_ocr_reads:' || p_organization_id::text, 0));

  select count(*) into v_org_count
    from public.staff_id_ocr_reads r
   where r.organization_id = p_organization_id
     and r.created_at >= p_since;
  if v_org_count >= p_org_limit then
    return false;
  end if;

  select count(*) into v_user_count
    from public.staff_id_ocr_reads r
   where r.organization_id = p_organization_id
     and r.user_id = p_user_id
     and r.created_at >= p_since;
  if v_user_count >= p_user_limit then
    return false;
  end if;

  insert into public.staff_id_ocr_reads (organization_id, user_id, document_id, consent_version, locale)
  values (p_organization_id, p_user_id, p_document_id, p_consent_version, p_locale);
  return true;
end;
$$;

comment on function public.record_staff_id_ocr_read(uuid, uuid, uuid, text, text, timestamptz, integer, integer) is
  '자동 읽기 하루 한도 확인 + 기록을 한 거래로(조직 단위 advisory lock). 한도 안이면 넣고 true. service_role 만. docs/product/41 §10';

revoke all on function public.record_staff_id_ocr_read(uuid, uuid, uuid, text, text, timestamptz, integer, integer)
  from public, anon, authenticated;
grant execute on function public.record_staff_id_ocr_read(uuid, uuid, uuid, text, text, timestamptz, integer, integer)
  to service_role;

-- ⑤ 저장소 상한 ----------------------------------------------------------------
update storage.buckets
   set file_size_limit = 4194304,
       allowed_mime_types = array['image/jpeg']
 where id = 'staff-documents';

commit;
