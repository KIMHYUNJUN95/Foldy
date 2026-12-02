-- 제안함 — 작성자 수정 잠금 + 사용자 직접 쓰기 권한 회수 (2026-12-02, 제안함 점검).
--
-- 1) 작성자 수정 경쟁(race).
--    `updateStaffSuggestion` 서버 액션은 「작성자 + 접수(submitted)」를 먼저 읽어 확인한 뒤 이 함수를 부른다. 그 사이에
--    받는 사람이 상태를 「검토 중」으로 바꾸면, 예전 함수(202606160005, 12개 인자)는 `id + organization_id` 만 보고
--    그대로 고쳐 썼다 — 검토가 시작된 제안의 제목 · 본문 · 받는 사람 · 참조가 바뀌었다.
--    새 함수는 UPDATE 자체에 `status = 'submitted'` 와 `created_by_user_id = p_author` 를 걸고, 고친 행이 없으면
--    `suggestion_locked` 예외를 낸다. plpgsql 본문은 한 거래라 참조 다시 쓰기도 함께 되돌려진다.
--    인자가 하나 늘어서(p_author) 예전 12개 인자 함수는 지우고 새로 만든다 — 앱 배포와 이 마이그레이션 사이의 짧은
--    틈에는 수정 저장이 「저장 실패」로 돌아간다(데이터는 바뀌지 않는다). 새 앱이 먼저 나가도 13인자 함수가 없어
--    수정 저장이 save_failed 로 돌아간다(역시 데이터는 그대로). 그래서 이 마이그레이션을 적용한 직후 바로 앱을 배포한다.
--    권한은 예전과 같다: SECURITY DEFINER · search_path = public · 실행은 service_role 만.
--
-- 2) 직접 쓰기 회수(게시판 · 버그 신고 202611250004 와 같은 방식).
--    202606160001 이 staff_suggestions · staff_suggestion_references · staff_suggestion_comments 에 authenticated
--    INSERT · UPDATE · DELETE 를 줬고, Supabase 기본 권한으로 anon 에 TRUNCATE 를 포함한 모든 권한이 붙어 있다
--    (2026-12-02 운영 확인). 쓰기 RLS 정책은 처음부터 없어서 행 단위 쓰기는 막혀 있지만, TRUNCATE 는 RLS 를 타지 않는다.
--    앱의 쓰기는 전부 서버 액션(src/app/mobile/suggestions/actions.ts)의 service role 로만 한다 — 읽기는 사용자
--    클라이언트 + RLS(SELECT 정책)로 계속한다. 그래서 select 만 남긴다. service role 은 GRANT · RLS 를 모두 우회한다.
-- 문서: docs/engineering/05-rls-permissions.md 「제안함 직접 쓰기 회수 · 수정 잠금(2026-12-02)」.

begin;

drop function if exists public.update_staff_suggestion(
  uuid, uuid, text, text, text, uuid, uuid, text, uuid, text, text[], uuid[]
);

create or replace function public.update_staff_suggestion(
  p_id uuid,
  p_org uuid,
  p_author uuid,
  p_title text,
  p_body text,
  p_category text,
  p_recipient uuid,
  p_property_id uuid,
  p_property_name text,
  p_room_id uuid,
  p_room_label text,
  p_image_urls text[],
  p_reference_ids uuid[]
)
returns uuid[]
language plpgsql
security definer
set search_path = public
as $$
declare
  old_refs uuid[];
begin
  update public.staff_suggestions
    set title = p_title,
        body = p_body,
        category = p_category,
        recipient_user_id = p_recipient,
        property_id = p_property_id,
        property_name = p_property_name,
        room_id = p_room_id,
        room_label = p_room_label,
        image_urls = p_image_urls
  where id = p_id
    and organization_id = p_org
    and created_by_user_id = p_author
    and status = 'submitted';

  if not found then
    raise exception 'suggestion_locked' using errcode = 'P0001';
  end if;

  select coalesce(array_agg(user_id), '{}'::uuid[]) into old_refs
  from public.staff_suggestion_references
  where suggestion_id = p_id and organization_id = p_org;

  delete from public.staff_suggestion_references
  where suggestion_id = p_id and organization_id = p_org;

  if p_reference_ids is not null and array_length(p_reference_ids, 1) is not null then
    insert into public.staff_suggestion_references (organization_id, suggestion_id, user_id)
    select p_org, p_id, unnest(p_reference_ids);
  end if;

  return old_refs;
end;
$$;

revoke all on function public.update_staff_suggestion(
  uuid, uuid, uuid, text, text, text, uuid, uuid, text, uuid, text, text[], uuid[]
) from public, anon, authenticated;

grant execute on function public.update_staff_suggestion(
  uuid, uuid, uuid, text, text, text, uuid, uuid, text, uuid, text, text[], uuid[]
) to service_role;

revoke all on table
  public.staff_suggestions,
  public.staff_suggestion_references,
  public.staff_suggestion_comments,
  public.staff_suggestion_events
from anon;

revoke insert, update, delete, truncate, references, trigger on table
  public.staff_suggestions,
  public.staff_suggestion_references,
  public.staff_suggestion_comments,
  public.staff_suggestion_events
from authenticated;

grant select on table
  public.staff_suggestions,
  public.staff_suggestion_references,
  public.staff_suggestion_comments,
  public.staff_suggestion_events
to authenticated;

commit;
