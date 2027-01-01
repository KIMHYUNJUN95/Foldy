-- 「유라에게 묻기」 묶음 Y6-0 — 확인 카드의 제안 한 줄(무엇을 하려는지 · 사람이 눌렀는지 · 어떻게 끝났는지).
-- 설계: docs/product/51c-yura-actions-plan.md §3 · 권한: docs/engineering/05-rls-permissions.md
--
-- 흐름: 모델이 쓰기 도구를 부르면 실행하지 않고 이 표에 pending 한 줄만 남는다 → 본인이 카드에서 누르면 executing → 끝난 상태.
--   * 질문 · 답 · 제안은 한 거래(yura_turn_with_proposal) — 저장되지 않은 답의 카드는 남지 않는다.
--   * 대화마다 pending 은 1건(부분 유일 색인). 새 제안이 앞의 것을 같은 거래에서 닫는다.
--   * 누르기 · 되돌리기는 상태를 바꾸는 한 문장(yura_proposal_claim). 바뀐 줄이 없으면 이미 끝난 것이다.
--   * executing · undoing 에서 서버가 죽은 줄은 다시 잡히지 않는다. 화면은 시간이 지나면 「확인하지 못함」으로 읽는다(proposal-model.ts).
--   * 시간이 지난 pending 은 시계로 판정한다. 줄의 상태는 다음 카드 · 다시 확인하기 때 expired 로 정리된다.
--
-- 보관: 입력값 · 바꾸기 전 값 · 되돌릴 자료 · 카드 안의 이름과 글은 24시간 뒤 비우고(되돌리기 10분 · 다시 확인하기에만 쓴다), 줄은 30일 뒤 지운다.
--   그 사이 남는 것: 제목 키 · 상태 · 까닭 · 시각 · 건수(card.trimmed = true).
--   개인 정보(이름 · 보낼 글)가 들어갈 수 있어 짧게 둔다. 누가 무엇을 바꿨는지는 활동 로그(audit_logs)가 오래 남긴다.
-- 대화 · 계정 · 회사를 지우면 같이 지워진다. audit_logs.via_ref 는 외래 키가 아니라 번호라서 남는다.
--
-- 권한: 사람은 본인 · 고른 회사 줄의 select 만(입력값 · 바꾸기 전 값 · 되돌릴 자료 · 지문은 열 권한 없음). 쓰기는 서비스 키만.
--   서비스 키도 주인 · 회사 · 만료 시각을 고치거나 줄을 지울 수 없다.
--
-- 적용 순서: 202702160102 와 함께, 쓰기 도구가 등록된 앱보다 먼저. 여러 번 돌려도 결과가 같다. 회사 데이터는 넣지 않는다.
-- 되돌리기(쓰기 도구가 없는 앱으로 먼저 내린 뒤):
--   select cron.unschedule('yura-proposal-purge');
--   drop function public.yura_proposal_purge(); drop function public.yura_proposal_trim(jsonb); drop function public.yura_proposal_elsewhere(uuid, uuid, uuid);
--   drop function public.yura_proposal_replace(uuid, uuid, uuid, text, jsonb);
--   drop function public.yura_proposal_finish(uuid, uuid, uuid, text, text, jsonb, jsonb);
--   drop function public.yura_proposal_claim(uuid, uuid, uuid, text, text);
--   drop function public.yura_turn_with_proposal(uuid, uuid, uuid, text, jsonb, text, jsonb, uuid, jsonb);
--   drop function public.yura_proposal_insert(uuid, uuid, uuid, uuid, jsonb);
--   drop table public.yura_action_proposals;

begin;

set local lock_timeout = '5s';

create table if not exists public.yura_action_proposals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  user_id uuid not null,
  conversation_id uuid not null,
  -- 카드가 붙는 답
  message_id uuid not null references public.yura_messages (id) on delete cascade,
  surface text not null check (surface in ('admin', 'mobile')),
  bundle_key text not null,
  tool_name text not null,
  risk text not null check (risk in ('low', 'medium', 'high')),
  input jsonb not null check (jsonb_typeof(input) = 'object'),
  input_hash text not null,
  -- 중간 · 높음: 누르는 순간의 값과 견준다
  before jsonb,
  -- 카드에 보일 것 — 문구는 키, 값은 종류와 함께(화면이 사용자 언어로 그린다)
  card jsonb not null check (jsonb_typeof(card) = 'object'),
  status text not null default 'pending' check (status in ('pending', 'executing', 'executed', 'partial', 'failed', 'unknown', 'expired', 'cancelled', 'undoing', 'undone')),
  reason text check (reason in ('new_card', 'changed', 'no_permission', 'not_found', 'failed', 'send_failed', 'company_changed', 'undo_failed', 'undo_unknown')),
  expires_at timestamptz not null,
  -- 높음: 둘째 확인을 마친 입력값의 지문
  reviewed_hash text,
  claimed_at timestamptz,
  finished_at timestamptz,
  result jsonb,
  undo_data jsonb,
  undo_until timestamptz,
  -- 이 카드를 대신한 새 카드
  replaced_by uuid references public.yura_action_proposals (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint yura_action_proposals_conversation_fkey foreign key (conversation_id, organization_id, user_id)
    references public.yura_conversations (id, organization_id, user_id) on delete cascade
);

create unique index if not exists yura_action_proposals_one_pending
  on public.yura_action_proposals (conversation_id) where status = 'pending';
create index if not exists yura_action_proposals_conversation_idx on public.yura_action_proposals (conversation_id, created_at);
create index if not exists yura_action_proposals_message_idx on public.yura_action_proposals (message_id);
create index if not exists yura_action_proposals_replaced_idx on public.yura_action_proposals (replaced_by) where replaced_by is not null;
create index if not exists yura_action_proposals_created_idx on public.yura_action_proposals (created_at);

alter table public.yura_action_proposals enable row level security;

drop policy if exists "yura_action_proposals: owner can read" on public.yura_action_proposals;
create policy "yura_action_proposals: owner can read" on public.yura_action_proposals
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "org selected: yura_action_proposals" on public.yura_action_proposals;
create policy "org selected: yura_action_proposals" on public.yura_action_proposals
  as restrictive for all to authenticated
  using (organization_id = any ((select public.selected_organization_ids())::uuid[]));

revoke all on table public.yura_action_proposals from public, anon, authenticated, service_role;
grant select (
  id, organization_id, user_id, conversation_id, message_id, surface, bundle_key, tool_name, risk, card, status, reason,
  expires_at, claimed_at, finished_at, result, undo_until, replaced_by, created_at, updated_at
) on public.yura_action_proposals to authenticated;
grant select, insert on public.yura_action_proposals to service_role;
grant update (
  status, reason, input, input_hash, card, reviewed_hash, claimed_at, finished_at, result, undo_data, undo_until, replaced_by
) on public.yura_action_proposals to service_role;

drop trigger if exists yura_action_proposals_set_updated_at on public.yura_action_proposals;
create trigger yura_action_proposals_set_updated_at before update on public.yura_action_proposals
  for each row execute function public.set_updated_at();
drop trigger if exists yura_action_proposals_forbid_org_change on public.yura_action_proposals;
create trigger yura_action_proposals_forbid_org_change before update of organization_id on public.yura_action_proposals
  for each row execute function public.forbid_organization_id_change();

-- ── 제안 넣기(아래 함수들만 부른다) ─────────────────────────────────────────────
-- 대화 줄을 잠가 같은 대화의 동시 제안을 줄 세우고, 기다리던 카드를 닫은 뒤 넣는다.
-- 시간이 지난 카드는 새 카드가 닫은 것이 아니다 — 상태만 정리하고 「다시 확인하기」를 남긴다(replaced_by · closed_id 없음).
create or replace function public.yura_proposal_insert(p_org uuid, p_user uuid, p_conversation uuid, p_message uuid, p_proposal jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_risk text := p_proposal ->> 'risk';
  v_closed uuid;
  v_row public.yura_action_proposals;
begin
  perform 1 from public.yura_conversations c
   where c.id = p_conversation and c.organization_id = p_org and c.user_id = p_user
     for update;
  if not found then
    raise exception 'yura conversation not found' using errcode = 'P0002';
  end if;

  update public.yura_action_proposals p
     set status = case when p.expires_at <= now() then 'expired' else 'cancelled' end,
         reason = case when p.expires_at <= now() then null else 'new_card' end,
         finished_at = now()
   where p.conversation_id = p_conversation and p.status = 'pending'
  returning case when p.status = 'cancelled' then p.id end into v_closed;

  insert into public.yura_action_proposals (
    organization_id, user_id, conversation_id, message_id, surface, bundle_key, tool_name, risk, input, input_hash, before, card, expires_at
  ) values (
    p_org, p_user, p_conversation, p_message, p_proposal ->> 'surface', p_proposal ->> 'bundle_key', p_proposal ->> 'tool_name', v_risk,
    p_proposal -> 'input', p_proposal ->> 'input_hash', nullif(p_proposal -> 'before', 'null'::jsonb), p_proposal -> 'card',
    now() + case when v_risk = 'high' then interval '5 minutes' else interval '10 minutes' end
  ) returning * into v_row;

  update public.yura_action_proposals p set replaced_by = v_row.id where p.id = v_closed;
  return jsonb_build_object('proposal', to_jsonb(v_row), 'closed_id', v_closed);
end
$$;

-- ── 질문 + 답 + 제안을 한 거래로 ───────────────────────────────────────────────
create or replace function public.yura_turn_with_proposal(
  p_org uuid, p_user uuid, p_conversation uuid, p_question text, p_context jsonb, p_answer text, p_evidence jsonb, p_ai_run uuid, p_proposal jsonb
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_question public.yura_messages;
  v_answer public.yura_messages;
begin
  perform 1 from public.yura_conversations c
   where c.id = p_conversation and c.organization_id = p_org and c.user_id = p_user
     for update;
  if not found then
    raise exception 'yura conversation not found' using errcode = 'P0002';
  end if;
  insert into public.yura_messages (organization_id, user_id, conversation_id, role, content, context)
    values (p_org, p_user, p_conversation, 'user', p_question, nullif(p_context, 'null'::jsonb)) returning * into v_question;
  insert into public.yura_messages (organization_id, user_id, conversation_id, role, content, evidence, ai_run_id)
    values (p_org, p_user, p_conversation, 'assistant', p_answer, p_evidence, p_ai_run) returning * into v_answer;
  return jsonb_build_object('user', to_jsonb(v_question), 'assistant', to_jsonb(v_answer))
    || public.yura_proposal_insert(p_org, p_user, p_conversation, v_answer.id, p_proposal);
end
$$;

-- ── 누르기 · 되돌리기 잡기 ─────────────────────────────────────────────────────
-- 한 문장 — 두 번 누르기 · 두 기기 가운데 하나만 줄을 받는다. null = 이미 끝났거나 시간이 지났거나 내 것이 아니다.
create or replace function public.yura_proposal_claim(p_org uuid, p_user uuid, p_id uuid, p_action text, p_hash text)
returns jsonb
language sql
set search_path = ''
as $$
  update public.yura_action_proposals p
     set status = case p_action when 'undo' then 'undoing' else 'executing' end,
         claimed_at = now()
   where p.id = p_id and p.organization_id = p_org and p.user_id = p_user
     and case p_action
           when 'execute' then p.status = 'pending' and p.expires_at > now() and p.input_hash = p_hash
                               and (p.risk <> 'high' or p.reviewed_hash is not distinct from p.input_hash)
           when 'undo' then p.status in ('executed', 'partial') and p.undo_until > now()
           else false
         end
  returning to_jsonb(p)
$$;

-- ── 끝내기 ────────────────────────────────────────────────────────────────────
-- 되돌릴 자료가 있을 때만 10분을 준다. 되돌리기의 끝은 실행이 끝난 시각 · 되돌리기 마감을 바꾸지 않는다.
create or replace function public.yura_proposal_finish(p_org uuid, p_user uuid, p_id uuid, p_status text, p_reason text, p_result jsonb, p_undo jsonb)
returns jsonb
language sql
set search_path = ''
as $$
  update public.yura_action_proposals p
     set status = p_status,
         reason = p_reason,
         result = p_result,
         undo_data = case when p.status = 'executing' then nullif(p_undo, 'null'::jsonb) else p.undo_data end,
         undo_until = case when p.status <> 'executing' then p.undo_until
                           when p_status in ('executed', 'partial') and nullif(p_undo, 'null'::jsonb) is not null then now() + interval '10 minutes' end,
         finished_at = coalesce(p.finished_at, now())
   where p.id = p_id and p.organization_id = p_org and p.user_id = p_user
     and ((p.status = 'executing' and p_status in ('executed', 'partial', 'failed', 'unknown'))
       or (p.status = 'undoing' and p_status in ('undone', 'executed', 'partial', 'unknown')))
  returning to_jsonb(p)
$$;

-- ── 새 카드로 바꾸기(같은 답 아래) ─────────────────────────────────────────────
-- changed = 누르는 순간 값이 달라졌다(기다리는 카드만) · recheck = 「다시 확인하기」(시간 지남 · 바뀐 것 없는 실패만).
create or replace function public.yura_proposal_replace(p_org uuid, p_user uuid, p_id uuid, p_kind text, p_proposal jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_old public.yura_action_proposals;
  v_new jsonb;
begin
  -- 잠그는 순서는 늘 대화 → 제안.
  perform 1 from public.yura_conversations c
    join public.yura_action_proposals p on p.conversation_id = c.id
   where p.id = p_id and p.organization_id = p_org and p.user_id = p_user
     for update of c;
  select * into v_old from public.yura_action_proposals p
   where p.id = p_id and p.organization_id = p_org and p.user_id = p_user and p.replaced_by is null
     for update;
  if not found then
    return null;
  end if;

  if p_kind = 'changed' and v_old.status = 'pending' and v_old.expires_at > now() then
    update public.yura_action_proposals p set status = 'failed', reason = 'changed', finished_at = now() where p.id = p_id;
  elsif p_kind = 'recheck' and v_old.status = 'pending' and v_old.expires_at <= now() then
    update public.yura_action_proposals p set status = 'expired', finished_at = now() where p.id = p_id;
  elsif p_kind = 'recheck' and (v_old.status = 'expired' or (v_old.status = 'failed' and v_old.reason in ('failed', 'send_failed', 'company_changed'))) then
    null;
  else
    return null;
  end if;

  v_new := public.yura_proposal_insert(p_org, p_user, v_old.conversation_id, v_old.message_id, p_proposal);
  update public.yura_action_proposals p set replaced_by = (v_new #>> '{proposal,id}')::uuid where p.id = p_id;
  return v_new;
end
$$;

-- 내 카드인데 다른 회사에서 만든 것인가 — 남의 카드 · 없는 카드는 false(있는지도 알려 주지 않는다).
create or replace function public.yura_proposal_elsewhere(p_org uuid, p_user uuid, p_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (select 1 from public.yura_action_proposals p where p.id = p_id and p.user_id = p_user and p.organization_id <> p_org)
$$;

-- ── 보관 ──────────────────────────────────────────────────────────────────────
-- 카드 · 결과에서 이름과 글이 들 수 있는 것을 모두 뺀다 — 남길 것만 모양까지 보고 적는다.
-- 어떤 json 이 와도 오류를 내지 않는다(한 줄이 이상해서 모든 회사의 정리가 멈추면 안 된다). 모르는 모양은 비운다.
-- 링크는 비운 뒤에도 그대로 열리는 것만: params 가 없고, 주소에 ? · # · 글이 없는 것.
create or replace function public.yura_proposal_trim(p_value jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select case when jsonb_typeof(p_value) = 'object' then jsonb_strip_nulls(jsonb_build_object(
    'copy', case when p_value ->> 'copy' ~ '^[A-Za-z0-9_.]{1,80}$' then p_value -> 'copy' end,
    'press', case when p_value ->> 'press' in ('tap', 'hold') then p_value -> 'press' end,
    'undoable', case when jsonb_typeof(p_value -> 'undoable') = 'boolean' then p_value -> 'undoable' end,
    'done', case when jsonb_typeof(p_value -> 'done') = 'number' then p_value -> 'done' end,
    'failedCount', case when jsonb_typeof(p_value -> 'failedCount') = 'number' then p_value -> 'failedCount' end,
    'why', case when p_value ->> 'why' ~ '^[A-Za-z0-9_.]{1,80}$' then p_value -> 'why' end,
    'final', case when p_value -> 'final' = 'true'::jsonb then p_value -> 'final' end,
    'failed', case when p_value ? 'failed' then '[]'::jsonb end,
    'params', (
      select jsonb_object_agg(e.key, jsonb_build_object('t', 'number', 'v', e.value -> 'v'))
        from jsonb_each(case when jsonb_typeof(p_value -> 'params') = 'object' then p_value -> 'params' else '{}'::jsonb end) e
       where e.value ->> 't' = 'number' and jsonb_typeof(e.value -> 'v') = 'number'
    ),
    'notify', case
      when p_value #>> '{notify,kind}' = 'none' then '{"kind": "none"}'::jsonb
      when p_value #>> '{notify,kind}' in ('everyone', 'people') and jsonb_typeof(p_value #> '{notify,count}') = 'number' then
        jsonb_build_object('kind', p_value #> '{notify,kind}', 'count', p_value #> '{notify,count}', 'names', case when p_value #>> '{notify,kind}' = 'people' then '[]'::jsonb end)
    end,
    'link', case
      when p_value #>> '{link,href}' ~ '^/[A-Za-z0-9_/-]*$' and coalesce(p_value #> '{link,params}', '{}'::jsonb) = '{}'::jsonb then jsonb_build_object('href', p_value #> '{link,href}')
    end,
    'undo', case
      when jsonb_typeof(p_value #> '{undo,done}') = 'number' and jsonb_typeof(p_value #> '{undo,failedCount}') = 'number' then
        jsonb_build_object('done', p_value #> '{undo,done}', 'failed', '[]'::jsonb, 'failedCount', p_value #> '{undo,failedCount}')
    end
  )) end
$$;

create or replace function public.yura_proposal_purge()
returns void
language sql
set search_path = ''
as $$
  delete from public.yura_action_proposals p where p.created_at < now() - interval '30 days';
  update public.yura_action_proposals p
     set input = '{}'::jsonb, before = null, undo_data = null,
         card = '{"notify": {"kind": "none"}}'::jsonb || coalesce(public.yura_proposal_trim(p.card), '{}'::jsonb) || '{"fields": [], "trimmed": true}'::jsonb,
         result = public.yura_proposal_trim(p.result)
   where p.created_at < now() - interval '24 hours' and not (p.card ? 'trimmed');
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'yura_proposal_insert(uuid, uuid, uuid, uuid, jsonb)',
    'yura_turn_with_proposal(uuid, uuid, uuid, text, jsonb, text, jsonb, uuid, jsonb)',
    'yura_proposal_claim(uuid, uuid, uuid, text, text)',
    'yura_proposal_finish(uuid, uuid, uuid, text, text, jsonb, jsonb)',
    'yura_proposal_replace(uuid, uuid, uuid, text, jsonb)',
    'yura_proposal_elsewhere(uuid, uuid, uuid)',
    'yura_proposal_trim(jsonb)',
    'yura_proposal_purge()'
  ] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated, service_role';
    if f not in ('yura_proposal_purge()', 'yura_proposal_trim(jsonb)') then
      execute 'grant execute on function public.' || f || ' to service_role';
    end if;
  end loop;

  if exists (select 1 from cron.job where jobname = 'yura-proposal-purge') then
    perform cron.unschedule('yura-proposal-purge');
  end if;
  perform cron.schedule('yura-proposal-purge', '27 * * * *', 'select public.yura_proposal_purge()');
end
$$;

commit;
