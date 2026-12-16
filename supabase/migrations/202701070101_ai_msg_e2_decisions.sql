-- 묶음 E2 판정 반영 (2026-12-16 사용자 승인 — 51a §10-13 「판정」)
--
-- 1) 판정 ① 원본 파일은 서버만: 버킷 knowledge-sources 의 사람 읽기 정책 「knowledge sources: viewers can read」 drop.
--    이제 사람(authenticated) 정책은 0개 — 올리기는 서버가 만든 서명 올림 주소(스토리지가 슈퍼유저로 넣음), 읽기 · 지우기는
--    service_role 만. 화면은 대목(가린 글)만 보고 원본은 내려받지 않는다.
-- 2) 판정 ③ 회사 비밀값이 바뀌면 다시 가리기:
--    knowledge_sources.mask_fingerprint — 대목을 가릴 때 쓴 회사 비밀값 묶음의 sha256(hex64, 서버가 계산 · 값은 저장 안 함).
--    knowledge_sources.remask_requested_at — 비밀값 원천이 바뀐 시각(트리거가 그 회사 모든 자료 줄에 찍음 — 뒤로 가지 않는 clock_timestamp).
--    원천 표: access_codes(방별 · 공용 비밀번호 — 값은 Vault, 바꿀 때마다 이 줄이 고쳐짐) · property_operation_infos
--    (shared_access · room_access · guest_info 의 와이파이 칸). 어느 길(대시보드 · 가져오기 · 운영 콘솔 · SQL)로 바뀌어도
--    잡히도록 DB 트리거로 찍는다. security definer · search_path '' · 바뀐 줄의 회사만.
--    ai_reference_remask_due_organizations(p_limit) — 다시 가리기 대상 회사(06:00 · 하루 3번 규칙 밖, 30분 간격 다시 하기).
--    ai_reference_replace_chunks 에 p_mask_fingerprint · p_remask_requested_at 추가(기존 호출은 그대로 동작).
--    ai_reference_finish_remask(...) — 저장된 대목만 다시 가린 뒤(다시 읽기 없음) 지문 · 요청 비우기를 한 번에.
--    beds24_tick_if_needed() 도 다시 가리기 대상을 할 일로 본다.
--
-- 되돌리기(앞으로만, 새 마이그레이션): 트리거 2개 · 함수 3개(트리거 함수 · 판정 · finish) drop · 인덱스 2개
--   (knowledge_sources_remask_idx · ai_runs_org_prompt_hash_idx) drop · 두 칸 drop · knowledge_sources_set_updated_at 를
--   WHEN 없이(202701050101 본문) 다시 만들기 ·
--   replace_chunks 를 202701050101 본문(8인자)으로 · beds24_tick_if_needed 를 202701050101 본문으로 · 읽기 정책 다시 만들기.

begin;
set local lock_timeout = '5s';

-- ── 1) 원본 파일은 서버만 ──────────────────────────────────────────────────────────
drop policy if exists "knowledge sources: viewers can read" on storage.objects;

-- ── 2) 새 칸 ───────────────────────────────────────────────────────────────────────
alter table public.knowledge_sources
  add column if not exists mask_fingerprint text,
  add column if not exists remask_requested_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'knowledge_sources_mask_fingerprint_check') then
    alter table public.knowledge_sources
      add constraint knowledge_sources_mask_fingerprint_check
      check (mask_fingerprint is null or mask_fingerprint ~ '^[0-9a-f]{64}$');
  end if;
end
$$;

-- 다시 가리기 대상 찾기용(대부분 null — 작은 부분 인덱스).
create index if not exists knowledge_sources_remask_idx
  on public.knowledge_sources (organization_id)
  where remask_requested_at is not null;

comment on column public.knowledge_sources.mask_fingerprint is 'sha256 of the org secret bundle used to mask the stored passages (51a 10-13 decision 3).';
comment on column public.knowledge_sources.remask_requested_at is 'Set by triggers when org secrets change; cleared by the server after re-masking (51a 10-13 decision 3).';

-- 한도 트리거(knowledge_sources_limits)는 UPDATE OF organization_id, kind, pages, bytes 만 — 새 두 칸은 한도 판정을 부르지 않는다.

-- ── 3) 비밀값 원천이 바뀌면 그 회사 자료에 다시 가리기 요청 ────────────────────────────
-- 요청 시각은 절대 뒤로 가지 않는다: greatest(기존 + 1µs, clock_timestamp()). now()(트랜잭션 시작 시각)로 덮으면 오래 걸린
-- 가져오기가 커밋할 때 이미 찍힌 더 늦은 값을 이른 값으로 바꿔, 서버가 먼저 본 시각(R)으로 finish 할 때 새 요청까지 지워 버린다.
-- 서버는 「요청 ≤ 본 시각」일 때만 비우므로, 커밋 전 값은 서버가 못 보고 · 커밋 뒤 값은 늘 앞선 값보다 커 놓치지 않는다.
-- 같은 트랜잭션 안 거르기: 이 트랜잭션이 이미 찍은 줄(xmin = 지금 트랜잭션 · 값 ≥ 트랜잭션 시작)은 다시 쓰지 않는다 — 다른
-- 트랜잭션은 커밋 전 값을 못 보니 한 번이면 충분하다. 가져오기로 출입 코드 500줄이 바뀌어도 자료 줄마다 한 번만 쓴다(자료는 회사당
-- 수십 줄). 하위 트랜잭션에서 쓴 줄은 xmin 이 달라 거르지 않을 뿐(다시 써도 결과 같음).
-- 범위(리뷰 반영):
--   access_codes — 넣기 · 지우기는 값(vault_secret_id)이 있을 때만, 고치기는 UPDATE OF vault_secret_id, organization_id 만
--     (값 바꾸기 write_access_code 는 늘 vault_secret_id 를 다시 쓴다 — Vault 값은 같은 id 로 고쳐짐). 서버 지문의 재료
--     (줄 id · 비밀 id · 고친 시각)와 맞춘다: 그 밖의 칸만 바뀌어 고친 시각만 달라지면 다음 매일 읽기가 지문 비교로 잡는다.
--   property_operation_infos — 출입 칸(shared_access · room_access) · 손님 칸 중 와이파이(guest_info 의 wifiName · wifiPassword) ·
--     건물 이름(코드 기본값과 합치는 열쇠) · 회사가 바뀔 때만. 넣기 · 지우기는 늘.
create or replace function public.knowledge_sources_request_remask()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_orgs uuid[];
begin
  if tg_table_name = 'property_operation_infos' and tg_op = 'UPDATE' then
    if new.shared_access is not distinct from old.shared_access
       and new.room_access is not distinct from old.room_access
       and (new.guest_info -> 'wifiName') is not distinct from (old.guest_info -> 'wifiName')
       and (new.guest_info -> 'wifiPassword') is not distinct from (old.guest_info -> 'wifiPassword')
       and new.canonical_name is not distinct from old.canonical_name
       and new.organization_id is not distinct from old.organization_id then
      return null;
    end if;
  end if;

  if tg_table_name = 'access_codes' then
    if (tg_op = 'INSERT' and new.vault_secret_id is null) or (tg_op = 'DELETE' and old.vault_secret_id is null) then
      return null;
    end if;
  end if;

  if tg_op = 'INSERT' then
    v_orgs := array[new.organization_id];
  elsif tg_op = 'DELETE' then
    v_orgs := array[old.organization_id];
  else
    v_orgs := array[new.organization_id, old.organization_id];
  end if;

  update public.knowledge_sources k
     set remask_requested_at = greatest(coalesce(k.remask_requested_at + interval '1 microsecond', '-infinity'::timestamptz), clock_timestamp())
   where k.organization_id = any (v_orgs)
     and not coalesce(k.xmin = pg_current_xact_id()::xid and k.remask_requested_at >= transaction_timestamp(), false);
  return null;
end
$$;
revoke all on function public.knowledge_sources_request_remask() from public, anon, authenticated;

drop trigger if exists access_codes_request_remask on public.access_codes;
create trigger access_codes_request_remask
  after insert or delete or update of vault_secret_id, organization_id on public.access_codes
  for each row execute function public.knowledge_sources_request_remask();

drop trigger if exists property_operation_infos_request_remask on public.property_operation_infos;
create trigger property_operation_infos_request_remask
  after insert or update or delete on public.property_operation_infos
  for each row execute function public.knowledge_sources_request_remask();

-- 찍기 · 지문만 바뀐 고치기는 자료의 updated_at 을 바꾸지 않는다(트리거가 회사 자료 전부를 「방금 고침」으로 만들지 않게).
-- 공용 set_updated_at() 는 그대로 두고, 202701050101 의 트리거를 WHEN 조건과 함께 다시 만든다.
drop trigger if exists knowledge_sources_set_updated_at on public.knowledge_sources;
create trigger knowledge_sources_set_updated_at
  before update on public.knowledge_sources
  for each row
  when ((to_jsonb(old) - array['remask_requested_at', 'mask_fingerprint', 'updated_at'])
        is distinct from (to_jsonb(new) - array['remask_requested_at', 'mask_fingerprint', 'updated_at']))
  execute function public.set_updated_at();

-- ── 4) 다시 가리기 대상 회사 ────────────────────────────────────────────────────────
-- 규칙: 요청이 있는 자료가 하나라도 있고, 그 자료가 요청 뒤로 시도된 적이 없거나(바로) 마지막 시도가 30분 전(실패 뒤 다시).
-- 매일 다시 읽기의 「회사 시간 06:00 뒤 · 하루 3번」 규칙은 쓰지 않는다 — 비밀이 드러난 채로 다음 날까지 두지 않으려고.
-- 저장된 대목만 다시 가리므로(다시 받기 · Claude 읽기 없음, 바뀐 대목만 임베딩) 30분 간격(하루 최대 48번)으로 충분하다.
-- AI 꺼짐 · 회사 상태와 상관없이 돈다(이미 저장된 글을 고치는 일). 서버는 자료를 잡을 때 last_tried_at 을 적는다.
create or replace function public.ai_reference_remask_due_organizations(p_limit integer default 5)
returns table (organization_id uuid)
language sql
stable
set search_path = ''
as $$
  select k.organization_id
    from public.knowledge_sources k
   where k.remask_requested_at is not null
     and (
       k.last_tried_at is null
       or k.last_tried_at < k.remask_requested_at
       or k.last_tried_at < now() - interval '30 minutes'
     )
   group by k.organization_id
   order by min(k.remask_requested_at), k.organization_id
   limit greatest(1, least(coalesce(p_limit, 5), 50));
$$;
revoke all on function public.ai_reference_remask_due_organizations(integer) from public, anon, authenticated;
grant execute on function public.ai_reference_remask_due_organizations(integer) to service_role;

-- ── 5) 대목 바꾸기에 지문 · 요청 비우기 ───────────────────────────────────────────────
-- 새 인자 두 개(기본 null — 지금 배포된 호출은 그대로 동작):
--   p_mask_fingerprint: 이번에 가린 비밀값 묶음의 지문. 오면 저장, null 이면 그대로.
--   p_remask_requested_at: 서버가 비밀값을 읽기 **전에** 본 자료의 remask_requested_at. 오면 그 시각 이전 요청만 비운다
--     (읽는 사이 새로 찍힌 요청은 남아 다음 틱에 다시 가린다).
drop function if exists public.ai_reference_replace_chunks(uuid, uuid, jsonb, text, integer, bigint, text, timestamptz);
create or replace function public.ai_reference_replace_chunks(
  p_organization_id uuid,
  p_source_id uuid,
  p_chunks jsonb,
  p_content_hash text,
  p_pages integer default null,
  p_bytes bigint default null,
  p_language text default null,
  p_now timestamptz default now(),
  p_mask_fingerprint text default null,
  p_remask_requested_at timestamptz default null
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
  if p_mask_fingerprint is not null and p_mask_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'reference_replace_bad_fingerprint';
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
         content_changed_at = case when v_changed then p_now else s.content_changed_at end,
         mask_fingerprint = coalesce(p_mask_fingerprint, s.mask_fingerprint),
         remask_requested_at = case
           when p_remask_requested_at is not null and s.remask_requested_at <= p_remask_requested_at then null
           else s.remask_requested_at
         end
   where s.id = p_source_id and s.organization_id = p_organization_id;

  return query select v_count, v_changed;
end
$$;

revoke all on function public.ai_reference_replace_chunks(uuid, uuid, jsonb, text, integer, bigint, text, timestamptz, text, timestamptz) from public, anon, authenticated;
grant execute on function public.ai_reference_replace_chunks(uuid, uuid, jsonb, text, integer, bigint, text, timestamptz, text, timestamptz) to service_role;

-- ── 6) 저장된 대목만 다시 가린 뒤 마무리 ─────────────────────────────────────────────
-- 서버가 대목 body · embedding 을 고친 뒤(service_role 직접 update) 부른다. 상태 · 성공 시각 · 해시는 건드리지 않는다
-- (warning 자료를 다시 가려도 warning 그대로). p_remask_requested_at 이전 요청만 비운다. 반환 = 비웠는지.
-- 자료가 그 회사 것이 아니면 P0002.
create or replace function public.ai_reference_finish_remask(
  p_organization_id uuid,
  p_source_id uuid,
  p_mask_fingerprint text,
  p_remask_requested_at timestamptz
)
returns boolean
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_cleared boolean;
begin
  if p_organization_id is null or p_source_id is null or p_remask_requested_at is null then
    raise exception using errcode = '22023', message = 'reference_remask_bad_args';
  end if;
  if p_mask_fingerprint is null or p_mask_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'reference_remask_bad_fingerprint';
  end if;

  update public.knowledge_sources s
     set mask_fingerprint = p_mask_fingerprint,
         remask_requested_at = case when s.remask_requested_at <= p_remask_requested_at then null else s.remask_requested_at end
   where s.id = p_source_id and s.organization_id = p_organization_id
  returning s.remask_requested_at is null into v_cleared;
  if not found then
    raise exception using errcode = 'P0002', message = 'reference_source_not_found';
  end if;
  return v_cleared;
end
$$;
revoke all on function public.ai_reference_finish_remask(uuid, uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.ai_reference_finish_remask(uuid, uuid, text, timestamptz) to service_role;

-- ── 7) 1분 틱 판정에 다시 가리기 대상 더하기 ──────────────────────────────────────────
-- 202701050101 본문 + v_has_reference_remask. 라우트(/api/beds24/tick)는 ai_reference_remask_due_organizations 를 다시 읽는다.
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
  v_has_reference_remask boolean;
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
  v_has_reference_remask := exists (select 1 from public.ai_reference_remask_due_organizations(1));

  if not v_has_jobs and not v_has_deferred and not v_has_kb_import and not v_has_reference_refresh
     and not v_has_reference_sweep and not v_has_reference_remask then
    return 'idle';
  end if;

  if not v_has_deferred and not v_has_kb_import and not v_has_reference_refresh
     and not v_has_reference_sweep and not v_has_reference_remask and not v_can_run then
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

-- ── 「자료와 다름」 비교 캐시 찾기 (ai_runs, prompt_version = 'reference_compare_v1') ──
-- 서버가 (organization_id, prompt_hash) 로 앞선 비교 결과를 찾는다. 회사 먼저(모든 읽기가 회사로 좁힘) ·
-- prompt_hash 있는 줄만(부분 인덱스라 작음). 트랜잭션 안이라 concurrently 못 씀 — ai_runs 는 아직 작아
-- 잠깐의 쓰기 잠금으로 끝난다(lock_timeout 5s 가 막히면 실패하고 다시 돌리면 됨).
create index if not exists ai_runs_org_prompt_hash_idx
  on public.ai_runs (organization_id, prompt_hash)
  where prompt_hash is not null;

commit;
