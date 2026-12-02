-- PMS (a) 공용 연동 표 — Slack(0-A-2) · Beds24(0-C-1) · PriceLabs 가 함께 쓰는 바탕.
-- 설계: docs/engineering/17-appendix/17a-0ABE.md (나) · docs/engineering/17-multi-tenant-foundation.md §2-1 ·
--       docs/engineering/17-appendix/17b-0C.md · docs/planning/22-…(2026-12-02 공용 표 판정).
--
-- 만드는 것:
--   ① organization_integrations   — 회사 · 공급자 · 용도마다 연결 한 줄(상태 · 표시 이름 · 마지막 성공/실패). 비밀 없음.
--   ② organization_secret_refs    — 회사 비밀(토큰 · 웹훅 주소 등)의 **Vault 참조만**. 비밀값은 vault.secrets 에만.
--   ③ organization_slack_targets  — Slack 알림 자리(daily_report · ops_alert · automation.<lower(channel_key)>)마다 채널 · 상태.
--   ④ write_org_secret · read_org_secret · delete_org_secret — 비밀 쓰기 · 읽기 · 지우기(service_role 만).
--      + 참조 줄이 지워지면(직접 · delete_org_secret · 조직 삭제 cascade) Vault 줄도 지우는 AFTER DELETE 트리거
--        → 고아 Vault 줄을 남기지 않는다(하루 한 번 정리 작업은 두지 않음).
--   ⑤ organization_settings.guest_messages_fallback_to_primary — 손님 메시지 전용 Beds24 연결이 없을 때
--      예약용(대표) 연결로 대신 쓸지. 기본 false(이미 있는 줄도 false).
--
-- 권한:
--   ① ③ authenticated 는 select 만 — 같은 회사 활성 멤버이면서 권한 키 `integrations.read` 를 가진 사람만(RLS).
--        `integrations.read` 는 아직 capabilities 에 등록 · 역할 부여 전(17 Q2 대기) → 그동안 플랫폼 관리자만 통과.
--        쓰기 정책 없음 — 앱 서버가 service 클라이언트로만 쓴다.
--   ②     RLS 켬 · 정책 없음 · public/anon/authenticated 권한 회수 → service_role 만.
--   ④     security definer · search_path '' · public/anon/authenticated 실행 회수 → service_role 만.
--        트리거 함수 organization_secret_refs_delete_vault 도 security definer · search_path '' · 실행 회수(누구에게도 grant 없음).
--
-- Slack 알림 자리 이름(target): daily_report · ops_alert · 자동화는 automation_destinations.channel_key 단위 —
--   target = 'automation.' || lower(channel_key)  (channel_key check ^[A-Z0-9_]{1,40}$, 202610060003 과 같은 40자 한도).
--   앱 헬퍼: src/lib/org-integration-rules.ts automationSlackTarget(channelKey).
--
-- 이 파일은 앱 코드가 아직 읽지 않는다(Slack · Beds24 호출부는 0-A-2 · 0-C-1 에서) — 적용해도 동작 변화 없음.
--
-- 되돌리기(rollback) — 순서: 코드 먼저(이 표 · 함수를 쓰지 않는 앞 버전으로) → 이 파일 되돌리기.
--   주의: 참조 줄을 먼저 지워야(트리거가 Vault 줄도 지움) 고아가 남지 않는다 — 표를 바로 drop 하면 트리거가 돌지 않는다.
--   delete from public.organization_secret_refs;
--   drop trigger if exists organization_secret_refs_delete_vault on public.organization_secret_refs;
--   drop function if exists public.organization_secret_refs_delete_vault();
--   drop function if exists public.delete_org_secret(uuid, text);
--   drop function if exists public.read_org_secret(uuid, text);
--   drop function if exists public.write_org_secret(uuid, text, text, text, uuid);
--   drop table if exists public.organization_slack_targets;
--   drop table if exists public.organization_secret_refs;
--   drop table if exists public.organization_integrations;
--   alter table public.organization_settings drop column if exists guest_messages_fallback_to_primary;

-- ① 연결 ────────────────────────────────────────────────────────────────────────────────
create table if not exists public.organization_integrations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  provider text not null,
  purpose text not null,
  method text not null,
  status text not null default 'connected',
  display_label text null,
  external_account_id text null,
  scopes text[] not null default '{}',
  metadata jsonb not null default '{}'::jsonb,
  last_success_at timestamptz null,
  last_error_at timestamptz null,
  last_error_code text null,
  created_by uuid null references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint organization_integrations_provider_check
    check (provider in ('slack', 'beds24', 'pricelabs')),
  constraint organization_integrations_purpose_check
    check (
      (provider = 'slack' and purpose in ('workspace'))
      or (provider = 'beds24' and purpose in ('reservations', 'guest_messages'))
      or (provider = 'pricelabs' and purpose in ('pricing'))
    ),
  constraint organization_integrations_method_check
    check (
      (provider = 'slack' and method in ('oauth', 'webhook'))
      or (provider = 'beds24' and method in ('invite_code', 'partner'))
      or (provider = 'pricelabs' and method in ('api_key'))
    ),
  constraint organization_integrations_status_check
    check (status in ('connected', 'needs_reconnect', 'error', 'disconnected')),
  constraint organization_integrations_display_label_check
    check (display_label is null or char_length(display_label) <= 120),
  constraint organization_integrations_external_account_id_check
    check (external_account_id is null or char_length(external_account_id) <= 200),
  constraint organization_integrations_metadata_check
    check (jsonb_typeof(metadata) = 'object'),
  constraint organization_integrations_last_error_code_check
    check (last_error_code is null or last_error_code ~ '^[A-Za-z0-9_.:-]{1,64}$')
);

comment on table public.organization_integrations is
  '회사 · 공급자 · 용도마다 외부 연결 한 줄(Slack · Beds24 · PriceLabs). 비밀값은 여기 두지 않는다 — organization_secret_refs → Vault.';
comment on column public.organization_integrations.purpose is
  'slack: workspace · beds24: reservations | guest_messages · pricelabs: pricing. 끊긴 줄(disconnected) 빼고 회사 · 공급자 · 용도마다 하나.';
comment on column public.organization_integrations.method is
  'slack: oauth | webhook · beds24: invite_code | partner · pricelabs: api_key.';
comment on column public.organization_integrations.metadata is
  '비밀 아닌 부가 정보만(예: Slack 팀 이름 · Beds24 속성 수). 토큰 · 웹훅 주소 · 비밀번호 같은 비밀은 절대 넣지 않는다.';
comment on column public.organization_integrations.last_error_code is
  '마지막 실패의 짧은 코드(예: invalid_auth · http_429). 오류 원문 · 응답 본문은 넣지 않는다.';

-- 같은 회사 · 공급자 · 용도는 살아 있는 연결 하나. 끊긴 줄은 기록으로 여러 개 남을 수 있다.
create unique index if not exists organization_integrations_active_uidx
  on public.organization_integrations (organization_id, provider, purpose)
  where status <> 'disconnected';
-- 부분 유니크는 status <> 'disconnected' 조건이 붙은 조회에만 쓰인다 — RLS 조회 · 조직 삭제(cascade)용 일반 색인.
create index if not exists organization_integrations_organization_id_idx
  on public.organization_integrations (organization_id);

drop trigger if exists organization_integrations_set_updated_at on public.organization_integrations;
create trigger organization_integrations_set_updated_at
  before update on public.organization_integrations
  for each row execute function public.set_updated_at();

alter table public.organization_integrations enable row level security;

revoke all on table public.organization_integrations from public, anon, authenticated;
grant select on table public.organization_integrations to authenticated;
grant all on table public.organization_integrations to service_role;

drop policy if exists "organization integrations: integrations readers can read" on public.organization_integrations;
create policy "organization integrations: integrations readers can read"
  on public.organization_integrations
  for select to authenticated
  using (organization_id = any ((select public.capability_organization_ids('integrations.read'))::uuid[]));

-- ② 비밀 참조 ────────────────────────────────────────────────────────────────────────────
create table if not exists public.organization_secret_refs (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  purpose text not null,
  vault_secret_id uuid not null,
  last4 text null,
  updated_by uuid null references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (organization_id, purpose),
  constraint organization_secret_refs_purpose_check
    check (char_length(purpose) <= 100 and purpose ~ '^[a-z][a-z0-9]*(\.[a-z0-9_]+)+$'),
  constraint organization_secret_refs_last4_check
    check (last4 is null or char_length(last4) <= 4)
);

comment on table public.organization_secret_refs is
  '회사 비밀의 Vault 참조(비밀값 없음). Vault 이름 = org:<조직 id>:<purpose>. service_role 만 — 쓰기 · 읽기는 write/read/delete_org_secret 함수로.';
comment on column public.organization_secret_refs.purpose is
  '<공급자>.<이름>[.<이름>…] 소문자 · 숫자 · _ (예: beds24.refresh_token · slack.bot_token · slack.webhook.daily_report).';
comment on column public.organization_secret_refs.last4 is
  '화면에 「…1234」로 보여 줄 끝 4글자(선택). 비밀 전체는 넣지 않는다.';

drop trigger if exists organization_secret_refs_set_updated_at on public.organization_secret_refs;
create trigger organization_secret_refs_set_updated_at
  before update on public.organization_secret_refs
  for each row execute function public.set_updated_at();

-- 참조 줄이 지워지면 그 Vault 줄도 지운다(직접 delete · delete_org_secret · 조직 삭제 cascade 모두).
-- update(덮어쓰기)는 타지 않는다 — write_org_secret 는 같은 Vault 줄을 update_secret 으로 고친다.
create or replace function public.organization_secret_refs_delete_vault()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  delete from vault.secrets s where s.id = old.vault_secret_id;
  return old;
end;
$fn$;

comment on function public.organization_secret_refs_delete_vault() is
  'organization_secret_refs AFTER DELETE 트리거 — 지워진 참조의 Vault 줄을 지운다(고아 방지). 직접 호출용 아님.';

revoke all on function public.organization_secret_refs_delete_vault() from public, anon, authenticated;

drop trigger if exists organization_secret_refs_delete_vault on public.organization_secret_refs;
create trigger organization_secret_refs_delete_vault
  after delete on public.organization_secret_refs
  for each row execute function public.organization_secret_refs_delete_vault();

alter table public.organization_secret_refs enable row level security;

revoke all on table public.organization_secret_refs from public, anon, authenticated;
grant all on table public.organization_secret_refs to service_role;

-- ③ Slack 알림 자리 ──────────────────────────────────────────────────────────────────────
create table if not exists public.organization_slack_targets (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  target text not null,
  channel_id text null,
  channel_name text null,
  is_private boolean not null default false,
  enabled boolean not null default true,
  status text not null default 'unchecked',
  last_success_at timestamptz null,
  last_error_at timestamptz null,
  last_error_code text null,
  updated_by uuid null references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (organization_id, target),
  constraint organization_slack_targets_target_check
    check (target ~ '^(daily_report|ops_alert|automation\.[a-z0-9_]{1,40})$'),
  constraint organization_slack_targets_status_check
    check (status in ('unchecked', 'ok', 'not_in_channel', 'channel_not_found', 'archived', 'error')),
  constraint organization_slack_targets_channel_id_check
    check (channel_id is null or channel_id ~ '^[A-Z0-9]{1,32}$'),
  constraint organization_slack_targets_channel_name_check
    check (channel_name is null or char_length(channel_name) <= 100),
  constraint organization_slack_targets_last_error_code_check
    check (last_error_code is null or last_error_code ~ '^[A-Za-z0-9_.:-]{1,64}$')
);

comment on table public.organization_slack_targets is
  '회사마다 Slack 알림 자리(daily_report · ops_alert · automation.<lower(channel_key)>)의 채널 · 상태. 웹훅 주소 · 토큰은 여기 두지 않는다(organization_secret_refs).';
comment on column public.organization_slack_targets.channel_id is
  'Slack 채널 id(OAuth 방식). 웹훅 방식은 채널이 주소에 묶여 있어 null 일 수 있다.';

drop trigger if exists organization_slack_targets_set_updated_at on public.organization_slack_targets;
create trigger organization_slack_targets_set_updated_at
  before update on public.organization_slack_targets
  for each row execute function public.set_updated_at();

alter table public.organization_slack_targets enable row level security;

revoke all on table public.organization_slack_targets from public, anon, authenticated;
grant select on table public.organization_slack_targets to authenticated;
grant all on table public.organization_slack_targets to service_role;

drop policy if exists "organization slack targets: integrations readers can read" on public.organization_slack_targets;
create policy "organization slack targets: integrations readers can read"
  on public.organization_slack_targets
  for select to authenticated
  using (organization_id = any ((select public.capability_organization_ids('integrations.read'))::uuid[]));

-- ④ 비밀 함수 ────────────────────────────────────────────────────────────────────────────
-- 같은 (회사, 이름)을 두 요청이 동시에 처음 쓰면 참조 줄이 아직 없어 줄 잠금으로는 막을 수 없다 →
-- 트랜잭션 advisory 잠금으로 (회사, 이름)마다 한 줄로 세운다. Vault 이름 유일 제약이 두 번째 안전망.
create or replace function public.write_org_secret(
  p_organization_id uuid,
  p_purpose text,
  p_secret text,
  p_last4 text,
  p_actor uuid
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_name text;
  v_description text;
  v_secret_id uuid;
begin
  if p_organization_id is null
     or not exists (select 1 from public.organizations o where o.id = p_organization_id) then
    raise exception 'invalid_organization' using errcode = '22023';
  end if;
  if p_purpose is null or char_length(p_purpose) > 100 or p_purpose !~ '^[a-z][a-z0-9]*(\.[a-z0-9_]+)+$' then
    raise exception 'invalid_purpose' using errcode = '22023';
  end if;
  if p_secret is null or btrim(p_secret) = '' then
    raise exception 'empty_secret' using errcode = '22023';
  end if;
  if p_last4 is not null and char_length(p_last4) > 4 then
    raise exception 'invalid_last4' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('org_secret:' || p_organization_id::text || ':' || p_purpose, 0)
  );

  v_name := 'org:' || p_organization_id::text || ':' || p_purpose;
  v_description := 'Foldy organization secret: ' || p_purpose;

  select r.vault_secret_id into v_secret_id
  from public.organization_secret_refs r
  where r.organization_id = p_organization_id and r.purpose = p_purpose
  for update;

  if v_secret_id is not null and not exists (select 1 from vault.secrets s where s.id = v_secret_id) then
    v_secret_id := null; -- 참조가 가리키던 Vault 줄이 사라짐 → 아래에서 이름으로 찾거나 새로 만든다
  end if;
  if v_secret_id is null then
    -- 참조 없이 남은 같은 이름 줄(예전 실패 · 수동 정리 중)이 있으면 그 줄을 이어 쓴다(이름 유일 충돌 방지).
    select s.id into v_secret_id from vault.secrets s where s.name = v_name;
  end if;

  if v_secret_id is null then
    v_secret_id := vault.create_secret(p_secret, v_name, v_description);
  else
    perform vault.update_secret(v_secret_id, p_secret, v_name, v_description);
  end if;

  insert into public.organization_secret_refs (organization_id, purpose, vault_secret_id, last4, updated_by, updated_at)
  values (p_organization_id, p_purpose, v_secret_id, p_last4, p_actor, now())
  on conflict (organization_id, purpose) do update
    set vault_secret_id = excluded.vault_secret_id,
        last4 = excluded.last4,
        updated_by = excluded.updated_by,
        updated_at = now();

  return v_secret_id;
end;
$fn$;

comment on function public.write_org_secret(uuid, text, text, text, uuid) is
  '회사 비밀 쓰기(있으면 Vault 덮어쓰기, 없으면 만들기 + 참조 upsert). Vault id 를 돌려준다 — 비밀값은 돌려주지 않는다. service_role 만.';

revoke all on function public.write_org_secret(uuid, text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.write_org_secret(uuid, text, text, text, uuid) to service_role;

create or replace function public.read_org_secret(p_organization_id uuid, p_purpose text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_secret text;
begin
  if p_purpose is null or char_length(p_purpose) > 100 or p_purpose !~ '^[a-z][a-z0-9]*(\.[a-z0-9_]+)+$' then
    raise exception 'invalid_purpose' using errcode = '22023';
  end if;

  select ds.decrypted_secret into v_secret
  from public.organization_secret_refs r
  join vault.decrypted_secrets ds on ds.id = r.vault_secret_id
  where r.organization_id = p_organization_id and r.purpose = p_purpose;

  return v_secret; -- 없으면 null
end;
$fn$;

comment on function public.read_org_secret(uuid, text) is
  '회사 비밀 평문 읽기(없으면 null). 서버 전용 — 결과를 로그 · 응답에 싣지 않는다. service_role 만.';

revoke all on function public.read_org_secret(uuid, text) from public, anon, authenticated;
grant execute on function public.read_org_secret(uuid, text) to service_role;

create or replace function public.delete_org_secret(p_organization_id uuid, p_purpose text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_secret_id uuid;
  v_name text;
  v_vault_rows integer;
begin
  if p_purpose is null or char_length(p_purpose) > 100 or p_purpose !~ '^[a-z][a-z0-9]*(\.[a-z0-9_]+)+$' then
    raise exception 'invalid_purpose' using errcode = '22023';
  end if;
  if p_organization_id is null then
    raise exception 'invalid_organization' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('org_secret:' || p_organization_id::text || ':' || p_purpose, 0)
  );

  v_name := 'org:' || p_organization_id::text || ':' || p_purpose;

  -- 참조 줄을 지우면 AFTER DELETE 트리거가 그 Vault 줄을 지운다.
  delete from public.organization_secret_refs r
  where r.organization_id = p_organization_id and r.purpose = p_purpose
  returning r.vault_secret_id into v_secret_id;

  -- 참조 없이 같은 이름으로 남은 Vault 줄(트리거 이전 · 수동 작업 · 되돌리기 중 남은 것)도 지운다 —
  -- 「연결 끊기」 뒤에 그 이름의 비밀이 Vault 에 남지 않게.
  delete from vault.secrets s where s.name = v_name;
  get diagnostics v_vault_rows = row_count;

  return v_secret_id is not null or v_vault_rows > 0;
end;
$fn$;

comment on function public.delete_org_secret(uuid, text) is
  '회사 비밀 지우기 — 참조 줄을 지우면 트리거가 Vault 줄을 지우고, 같은 이름의 고아 Vault 줄도 지운다. 지운 것이 있으면 true. service_role 만.';

revoke all on function public.delete_org_secret(uuid, text) from public, anon, authenticated;
grant execute on function public.delete_org_secret(uuid, text) to service_role;

-- ⑤ 손님 메시지 대표 연결 대신 쓰기 ──────────────────────────────────────────────────────
alter table public.organization_settings
  add column if not exists guest_messages_fallback_to_primary boolean not null default false;

comment on column public.organization_settings.guest_messages_fallback_to_primary is
  'Beds24 손님 메시지 전용 연결(purpose=guest_messages)이 없을 때 예약용 연결(purpose=reservations)로 대신 읽고 보낼지. 기본 false.';
