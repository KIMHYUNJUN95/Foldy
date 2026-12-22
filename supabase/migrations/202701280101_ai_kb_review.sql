-- 지식베이스 「검토 필요」(docs/product/51a §10-17) — 지난 대화 동의를 거둘 때 답장 정리 흔적도 비운다. 여러 번 돌려도 결과가 같다.
--
-- 앱은 지난 답장 후보의 draft_body 에 정리 결과를 더 적는다: review(정리한 답 · 묶음) · review_state · review_keep · review_attempts · building_hint(그 대화의 건물).
-- 승인되지 않은 줄은 지금처럼 통째로 지워진다. 승인된 줄은 남으므로 이 다섯 칸도 count · latest_at 처럼 비운다.
-- ai_consent_revoke 는 202701120101 본문 그대로이고 그 한 문장만 다르다(표 · 권한 · 다른 함수는 안 바뀜).
--
-- 앱보다 먼저 적용한다(옛 앱에는 없는 칸이라 아무 영향이 없다).
-- 되돌리기: ai_consent_revoke 를 202701120101 본문으로 되돌린다.

begin;

set local lock_timeout = '5s';

create or replace function public.ai_consent_revoke(p_organization_id uuid, p_kind text)
returns table (changed boolean, revoked_at timestamptz, deleted_pairs integer, deleted_candidates integer)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_changed integer := 0;
  v_pairs integer := 0;
  v_new integer := 0;
  v_old integer := 0;
begin
  if v_uid is null
    or p_organization_id is null
    or not (p_organization_id = any (public.selected_organization_ids()))
    or not public.has_capability(p_organization_id, v_uid, 'guest_messages.manage')
  then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('overseas_processing', 'past_conversation_use') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ai_consent:' || p_organization_id::text, 0));

  update public.ai_consents c
     set revoked_at = now(), revoked_by = v_uid
   where c.organization_id = p_organization_id and c.kind = p_kind and c.revoked_at is null;
  get diagnostics v_changed = row_count;

  if not public.ai_consent_withdrawn(p_organization_id, p_kind) then
    return query select false, null::timestamptz, 0, 0;
    return;
  end if;

  if p_kind = 'overseas_processing' then
    -- 켜진 적이 없는(세팅 중) 회사에는 「멈춤」을 남기지 않는다: 동의가 없어 아무것도 돌지 않고, 다시 동의하면 세팅이 이어진다.
    update public.ai_org_settings s
       set paused_at = now(), paused_by = v_uid
     where s.organization_id = p_organization_id and s.paused_at is null
       and (s.enabled or s.setup_completed_at is not null);
  else
    delete from public.guest_reply_pairs p where p.organization_id = p_organization_id;
    get diagnostics v_pairs = row_count;
    delete from public.knowledge_candidates k
     where k.organization_id = p_organization_id and k.source = 'past_conversation' and k.status <> 'approved';
    get diagnostics v_new = row_count;
    delete from public.guest_reply_candidates g
     where g.organization_id = p_organization_id and g.status <> 'added';
    get diagnostics v_old = row_count;
    -- 승인 · 추가한 후보 줄은 남기고 지난 대화 흔적만 비운다. 지우기 다음에 — 그 사이 승인된 줄도 여기서 걸린다.
    update public.knowledge_candidates k
       set draft_body = (k.draft_body - 'count' - 'latest_at' - 'review' - 'review_state' - 'review_keep' - 'review_attempts' - 'building_hint') || '{"question": null}'::jsonb
     where k.organization_id = p_organization_id and k.source = 'past_conversation'
       and (k.draft_body ?| array['count', 'latest_at', 'review', 'review_state', 'review_keep', 'review_attempts', 'building_hint'] or k.draft_body ->> 'question' is not null);
    update public.guest_reply_candidates g
       set question = '{}'::jsonb, note = '{}'::jsonb, evidence = '[]'::jsonb, centroid = null,
           ask_count = 0, first_asked_at = null, last_asked_at = null,
           -- 넣은 값만 남긴다(끝낸 것 목록 · 되돌리기가 읽는다). 안 고른 값은 지난 답장에서 온 글이다.
           options = case when g.applied_previous ? 'applied'
                          then pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('value', g.applied_previous -> 'applied'))
                          else '[]'::jsonb end
     where g.organization_id = p_organization_id;
  end if;

  update public.ai_import_jobs j
     set status = 'cancelled', error_code = 'consent_required', finished_at = now()
   where j.organization_id = p_organization_id and j.status in ('queued', 'running')
     and (j.kind = 'past_conversations' or (j.kind = 'beds24_import' and p_kind = 'overseas_processing'));

  return query
    select v_changed > 0,
           (select max(c.revoked_at) from public.ai_consents c where c.organization_id = p_organization_id and c.kind = p_kind),
           v_pairs, v_new + v_old;
end;
$$;
revoke all on function public.ai_consent_revoke(uuid, text) from public, anon;
grant execute on function public.ai_consent_revoke(uuid, text) to authenticated, service_role;

commit;
