-- PMS 0-C-1 Beds24 회사별 연결 — 공용 연동 표(202612020009) 위에 Beds24 연결이 쓸 운영 자리를 더한다.
-- 설계: docs/engineering/17-appendix/17b-0C.md 「0-C-1 구현(202612020012)」 · docs/engineering/17-multi-tenant-foundation.md §2-1 · §4-1.
-- 상태: 운영 적용 전(2026-12-02). 적용은 사용자 허락 뒤에만.
--
-- 만드는 것:
--   ① 다른 회사 계정 가드 — 같은 Beds24 계정(external_account_id)을 두 회사가 동시에 「살아 있는」 연결로 갖지 못하게.
--      organization_integrations BEFORE INSERT/UPDATE 트리거(Beds24 줄만) + 같은 계정 동시 저장을 줄 세우는 advisory xact lock.
--      어기면 'external_account_in_other_org' 오류 — 앱은 「다른 회사」 결과로만 알리고 어느 회사인지는 말하지 않는다.
--      + 찾기용 부분 색인 (provider, external_account_id) · 연결별 표가 회사까지 묶어 참조할 (id, organization_id) 유니크 색인.
--   ② 크레딧 기록 열쇠 — beds24_credit_usage.credential_key 는 'main'(지금 env 토큰) 또는 'integration:<연결 id>' 만.
--      연결 id 로 FK 를 걸지 않는다: 실패한 연결 시도(setup 호출)도 기록으로 남고, 연결 줄을 지워도 크레딧 기록은 남아야 해서.
--      + 'main' 아닌 줄 찾기용 부분 색인.
--   ③ 연결별 잠금 — beds24_sync_locks.integration_id(선택). 달면 이름은 '<작업>:<연결 id>' 로 끝나야 하고 연결과 같이 지워진다.
--      기존 env 잠금 줄(integration_id null)과 beds24_try_lock · beds24_release_lock 은 그대로.
--   ④ 연결별 동기화 상태 beds24_integration_sync_state — 옛 앱 전체 한 줄 커서의 연결판. (연결 id, 회사) 를 함께 참조해
--      다른 회사 줄과 섞이지 않게. RLS 켬 · 정책 없음 · service_role 만.
--
-- env 동작은 바뀌지 않는다: 지금 돌고 있는 동기화 · 웹훅 · 크론은 env 토큰 · 'main' 기록 · 기존 잠금 줄 · 기존 상태 표를 그대로 쓴다.
--   이 파일은 기존 줄을 옮기지도 고치지도 않는다(지금 credential_key 값은 'main' 하나뿐이라 새 check 를 통과).
--
-- 운영 적용 전 확인 SQL(읽기만) — 결과가 'main' 한 줄이 아니면 적용하지 말고 멈춘다(② check 가 기존 줄에서 실패함):
--   select distinct credential_key from public.beds24_credit_usage;
--   우리 회사 = 'main' 매핑은 SQL 이 아니라 앱 규칙 src/lib/beds24/integration-rules.ts resolveBeds24CredentialKey 에 있다
--   (env 조직이고 살아 있는 DB 연결이 아직 없을 때만 'main').
--
-- ── 여기까지가 0-C-1 ── 0-C-2 에서 하는 것(이 파일에 없음 · 백필 없음):
--   동기화 · 쓰기 · 웹훅 · 크론을 연결 id 로 돌리기, 연결별 잠금 RPC(beds24_try_lock 은 integration_id 를 안 씀),
--   계정 크레딧 줄(account_credit)의 연결판, 옛 커서 · 잠금을 우리 회사 연결로 옮기는 백필, 'main' 은퇴.
--
-- 되돌리기(rollback) — 순서: 코드 먼저(연결 표를 쓰지 않는 앞 버전으로) → 아래 SQL. 기존 'main' · env 잠금 줄은 건드리지 않는다.
--   drop table if exists public.beds24_integration_sync_state;
--   delete from public.beds24_sync_locks where integration_id is not null;
--   alter table public.beds24_sync_locks drop constraint if exists beds24_sync_locks_integration_name_check;
--   alter table public.beds24_sync_locks drop column if exists integration_id;
--   drop index if exists public.beds24_credit_usage_integration_key_idx;
--   alter table public.beds24_credit_usage drop constraint if exists beds24_credit_usage_credential_key_check;
--   drop trigger if exists organization_integrations_beds24_account_guard on public.organization_integrations;
--   drop function if exists public.organization_integrations_beds24_account_guard();
--   drop index if exists public.organization_integrations_external_account_idx;
--   drop index if exists public.organization_integrations_id_org_uidx;

-- ---- ① 다른 회사 계정 가드 ---------------------------------------------------------------

create index if not exists organization_integrations_external_account_idx
  on public.organization_integrations (provider, external_account_id)
  where status <> 'disconnected' and external_account_id is not null;

-- ④ 가 (integration_id, organization_id) 로 참조할 자리(id 가 이미 기본 키라 늘 참).
create unique index if not exists organization_integrations_id_org_uidx
  on public.organization_integrations (id, organization_id);

create or replace function public.organization_integrations_beds24_account_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.provider <> 'beds24' or new.status = 'disconnected' or new.external_account_id is null then
    return new;
  end if;
  -- 같은 계정을 두 회사가 동시에 저장하는 경합: 계정 단위로 줄 세운다(트랜잭션 끝에 풀림).
  perform pg_advisory_xact_lock(hashtext('beds24:' || new.external_account_id));
  if exists (
    select 1
      from public.organization_integrations o
     where o.provider = 'beds24'
       and o.external_account_id = new.external_account_id
       and o.status <> 'disconnected'
       and o.organization_id <> new.organization_id
       and o.id <> new.id
  ) then
    raise exception 'external_account_in_other_org';
  end if;
  return new;
end;
$$;

revoke all on function public.organization_integrations_beds24_account_guard() from public, anon, authenticated;

drop trigger if exists organization_integrations_beds24_account_guard on public.organization_integrations;
create trigger organization_integrations_beds24_account_guard
  before insert or update of provider, status, external_account_id, organization_id on public.organization_integrations
  for each row execute function public.organization_integrations_beds24_account_guard();

-- ---- ② 크레딧 기록 열쇠 ------------------------------------------------------------------

alter table public.beds24_credit_usage drop constraint if exists beds24_credit_usage_credential_key_check;
alter table public.beds24_credit_usage
  add constraint beds24_credit_usage_credential_key_check
  check (credential_key = 'main' or credential_key ~ '^integration:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');

comment on column public.beds24_credit_usage.credential_key is
  '어느 Beds24 토큰으로 불렀나. ''main'' = env 토큰(우리 회사, 0-C-2 전까지) · ''integration:<organization_integrations.id>'' = 회사별 연결(FK 없음 — 실패한 연결 시도 · 지운 연결 기록도 남김).';

create index if not exists beds24_credit_usage_integration_key_idx
  on public.beds24_credit_usage (credential_key, called_at desc)
  where credential_key <> 'main';

-- ---- ③ 연결별 잠금 -----------------------------------------------------------------------

alter table public.beds24_sync_locks
  add column if not exists integration_id uuid null references public.organization_integrations(id) on delete cascade;

alter table public.beds24_sync_locks drop constraint if exists beds24_sync_locks_integration_name_check;
alter table public.beds24_sync_locks
  add constraint beds24_sync_locks_integration_name_check
  check (integration_id is null or right(name, 37) = ':' || integration_id::text);

comment on column public.beds24_sync_locks.integration_id is
  '연결별 잠금이면 연결 id(이름은 ''<작업>:<연결 id>''). null = 지금 env 잠금(우리 회사, 0-C-2 전까지).';

create index if not exists beds24_sync_locks_integration_id_idx
  on public.beds24_sync_locks (integration_id)
  where integration_id is not null;

-- ---- ④ 연결별 동기화 상태 ----------------------------------------------------------------

create table if not exists public.beds24_integration_sync_state (
  integration_id uuid primary key,
  organization_id uuid not null,
  bookings_modified_cursor timestamptz null,
  last_full_sweep_at timestamptz null,
  messages_cursor timestamptz null,
  reviews_cursor timestamptz null,
  updated_at timestamptz not null default now(),
  constraint beds24_integration_sync_state_integration_fk
    foreign key (integration_id, organization_id)
    references public.organization_integrations (id, organization_id) on delete cascade
);

comment on table public.beds24_integration_sync_state is
  '연결마다의 Beds24 동기화 커서(옛 앱 전체 한 줄의 연결판). 0-C-1 은 표만 — 읽고 쓰는 건 0-C-2. service_role 만.';

drop trigger if exists beds24_integration_sync_state_set_updated_at on public.beds24_integration_sync_state;
create trigger beds24_integration_sync_state_set_updated_at
  before update on public.beds24_integration_sync_state
  for each row execute function public.set_updated_at();

alter table public.beds24_integration_sync_state enable row level security;
revoke all on table public.beds24_integration_sync_state from public, anon, authenticated;
grant all on table public.beds24_integration_sync_state to service_role;
