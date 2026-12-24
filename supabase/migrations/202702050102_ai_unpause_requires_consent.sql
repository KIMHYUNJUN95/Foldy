-- 회사 AI 다시 켜기 — 살아 있는 해외 처리 동의가 있어야 한다 (2026-12-24). 여러 번 돌려도 결과가 같다.
-- 문서: docs/product/51a §12-4(동의 거두기 · AI 멈춤). 앞선 정의: 202701120101_ai_consent_revoke.sql 「4) 멈추기 · 다시 켜기」.
--
-- 왜: 202701120101 의 ai_org_set_paused(회사, false) 는 「동의를 거둔 상태」(ai_consent_withdrawn)만 거절했다. 동의 기록이 한 번도
--     없는 회사는 거둔 것이 아니라서 DB 가 켜 줬다. 앱은 이미 「살아 있는 해외 처리 동의가 있는 회사에서만 AI 사용」으로 막는다
--     (src/actions/ai-setup.ts setAiPaused → consentAllows(…, "live")). 로그인 사용자는 이 함수를 직접 부를 수 있으므로
--     (authenticated 실행 권한) DB 도 같은 규칙으로 맞춘다 — 방어선 한 겹.
--
-- 무엇을: ai_org_set_paused 를 create or replace. **다시 켜기 갈래의 판정 한 줄만** 바꾼다.
--     앞:  if public.ai_consent_withdrawn(p_organization_id, 'overseas_processing') then raise consent_required
--     뒤:  if not exists (살아 있는 overseas_processing 동의: revoked_at is null) then raise consent_required
--   · 같은 파일 ai_setup_finish(세팅 끝내기 = 켜기)의 해외 처리 판정과 같은 꼴 · 같은 잠금(shared) · 같은 오류(consent_required / 55000).
--   · 「살아 있는 동의」는 판(text_version)을 보지 않는다 — 옛 판 동의도 된다(앱의 "live" = 지금 판 또는 옛 판, 거두지 않은 것).
--   · 거둔 상태는 살아 있는 동의가 없는 상태에 들어가므로 앞 규칙이 거절하던 것은 그대로 거절한다. 새로 거절하는 것은
--     「동의 기록이 아예 없는 회사」뿐.
--   · 권한 검사(멈추기 = guest_messages.reply · 다시 켜기 = guest_messages.manage · 선택한 회사) · 잠금 · 멈추기 갈래 · 반환 ·
--     security definer · search_path · revoke/grant 는 202701120101 과 글자 그대로 같다.
--
-- 바꾸지 않는 것: 표 · 데이터. **멈춤 상태를 건드리지 않는다** — 이미 켜져 있는 회사를 끄지 않고, 멈춘 회사를 켜지도 않는다.
--     동의 기록 없이 켜져 있는 회사는 그대로 켜진 채 남는다(그 회사의 AI 사용은 앱이 호출마다 동의를 보고 막는다). 멈추기는
--     동의와 무관하게 언제나 된다.
--
-- 적용 순서: 앱 배포와 순서 무관(앱이 먼저 같은 규칙으로 막고 있다). 선행: 202701120101.
--
-- 확인(읽기만):
--   -- 1줄 · security definer(t) · search_path='' · 본문에 새 판정이 있다(t) · 옛 판정이 없다(f):
--   select p.prosecdef, p.proconfig,
--          p.prosrc like '%c.revoked_at is null%' as has_live_consent_check,
--          p.prosrc like '%ai_consent_withdrawn%' as has_old_check
--     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public' and p.proname = 'ai_org_set_paused';
--   -- 실행 권한 — authenticated · service_role 만(t, t), anon · public 은 아니다(f):
--   select has_function_privilege('authenticated', 'public.ai_org_set_paused(uuid, boolean)', 'execute') as authenticated,
--          has_function_privilege('service_role', 'public.ai_org_set_paused(uuid, boolean)', 'execute') as service_role,
--          has_function_privilege('anon', 'public.ai_org_set_paused(uuid, boolean)', 'execute') as anon;
--   -- 참고(읽기만): 멈춰 있는데 살아 있는 해외 처리 동의가 없는 회사 수 — 이 회사들은 동의한 뒤에야 다시 켤 수 있다:
--   select count(*) from public.ai_org_settings s
--    where s.paused_at is not null
--      and not exists (select 1 from public.ai_consents c
--                       where c.organization_id = s.organization_id and c.kind = 'overseas_processing' and c.revoked_at is null);
--
-- 되돌리기(rollback): ai_org_set_paused 를 202701120101 의 본문(「4) 멈추기 · 다시 켜기」)으로 다시 create or replace 한다.
--   앱은 자기 규칙으로 계속 막으므로 코드와 순서 무관. 아래를 줄 앞의 「--   」만 떼고 그대로 실행한다(202701120101 과 글자 그대로 같다):
--   begin;
--   set local lock_timeout = '5s';
--   create or replace function public.ai_org_set_paused(p_organization_id uuid, p_paused boolean)
--   returns timestamptz
--   language plpgsql
--   security definer
--   set search_path = ''
--   as $$
--   declare
--     v_uid uuid := auth.uid();
--     v_paused_at timestamptz;
--   begin
--     if v_uid is null
--       or p_organization_id is null
--       or p_paused is null
--       or not (p_organization_id = any (public.selected_organization_ids()))
--       or not public.has_capability(p_organization_id, v_uid, case when p_paused then 'guest_messages.reply' else 'guest_messages.manage' end)
--     then
--       raise exception 'forbidden' using errcode = '42501';
--     end if;
--
--     if p_paused then
--       insert into public.ai_org_settings as s (organization_id, paused_at, paused_by)
--       values (p_organization_id, now(), v_uid)
--       on conflict (organization_id) do update
--         set paused_at = coalesce(s.paused_at, excluded.paused_at),
--             paused_by = case when s.paused_at is null then excluded.paused_by else s.paused_by end
--       returning paused_at into v_paused_at;
--     else
--       perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('ai_consent:' || p_organization_id::text, 0));
--       if public.ai_consent_withdrawn(p_organization_id, 'overseas_processing') then
--         raise exception 'consent_required' using errcode = '55000';
--       end if;
--       update public.ai_org_settings set paused_at = null, paused_by = null where organization_id = p_organization_id;
--       v_paused_at := null;
--     end if;
--     return v_paused_at;
--   end;
--   $$;
--   revoke all on function public.ai_org_set_paused(uuid, boolean) from public, anon;
--   grant execute on function public.ai_org_set_paused(uuid, boolean) to authenticated, service_role;
--   commit;

begin;

set local lock_timeout = '5s';

create or replace function public.ai_org_set_paused(p_organization_id uuid, p_paused boolean)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_paused_at timestamptz;
begin
  if v_uid is null
    or p_organization_id is null
    or p_paused is null
    or not (p_organization_id = any (public.selected_organization_ids()))
    or not public.has_capability(p_organization_id, v_uid, case when p_paused then 'guest_messages.reply' else 'guest_messages.manage' end)
  then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_paused then
    insert into public.ai_org_settings as s (organization_id, paused_at, paused_by)
    values (p_organization_id, now(), v_uid)
    on conflict (organization_id) do update
      set paused_at = coalesce(s.paused_at, excluded.paused_at),
          paused_by = case when s.paused_at is null then excluded.paused_by else s.paused_by end
    returning paused_at into v_paused_at;
  else
    perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('ai_consent:' || p_organization_id::text, 0));
    if not exists (
         select 1 from public.ai_consents c
          where c.organization_id = p_organization_id and c.kind = 'overseas_processing' and c.revoked_at is null)
    then
      raise exception 'consent_required' using errcode = '55000';
    end if;
    update public.ai_org_settings set paused_at = null, paused_by = null where organization_id = p_organization_id;
    v_paused_at := null;
  end if;
  return v_paused_at;
end;
$$;
revoke all on function public.ai_org_set_paused(uuid, boolean) from public, anon;
grant execute on function public.ai_org_set_paused(uuid, boolean) to authenticated, service_role;

commit;
