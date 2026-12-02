-- 로그인 계정 잠금 · 보안 문자 · 공개 입구 IP 제한(2026-12-02, **운영 미적용 — 적용은 사용자 허락 뒤**)
--
-- 문서: docs/engineering/05-rls-permissions.md 「로그인 계정 잠금 · 보안 문자 · 공개 입구 IP 제한(2026-12-02)」
-- 앱: src/lib/auth-attempt-limit.ts · src/app/auth/actions.ts
--
-- 202611260005 의 `public.auth_attempts` 를 넓혀 쓴다(같은 표 · 같은 매시 지우기 크론 `auth-attempts-cleanup` — 하루 지난 줄 삭제).
--
--   ① 동작 종류에 초대 코드(invite) · 채용 지원서 입구(recruit) · 화면 오류 수집(client_error) · 잠금 안내 메일(lock_notice —
--      같은 이메일에 하루 한 번만) 추가, 키 종류에 사용자(user) 추가.
--   ② 로그인 성공 여부 칸 `succeeded` — 로그인(sign_in) 이메일 줄만 채운다. 먼저 실패(false)로 적고 성공하면 true 로 고친다.
--   ③ 계정 잠금 표 `public.auth_account_locks` — 같은 계정이 연달아 틀리면 잠근다. 시간이 지나도 저절로 풀리지 않는다.
--      풀기 = 비밀번호 재설정을 마치거나(password_reset) · 사용자 관리 권한이 있는 관리자가 「잠금 풀기」(admin).
--   ④ 함수 — 모두 SECURITY DEFINER · search_path = '' · service_role 만 실행(⑥ 훅만 예외 — 아래).
--      · auth_lock_user_id: 잠금 줄에 넣을 user_id 를 이메일(소문자)로 auth.users 에서 찾는다.
--      · take_rate_limit: 창 안 횟수만 세는 제한(가입 · 메일 · 초대 코드 · 공개 입구). 통과면 남기고 0, 막히면 남기지 않고 기다릴 초.
--      · auth_login_begin: 로그인 전 판정(잠김 · IP 한도 · 보안 문자 필요 · 통과). 통과면 실패로 먼저 적고 그 줄 id 를 돌려준다.
--      · auth_login_finish: 로그인 결과 반영(성공 · 실패 · 무효). 실패가 잠금 한도에 닿으면 그때 잠근다.
--        성공이어도 그 사이 다른 요청이 잠갔으면 locked = true(앱이 막 열린 세션을 닫고 잠김 화면으로).
--   ⑤ 풀린 잠금 지우기 크론 `auth-account-locks-cleanup` — 풀린 지 이틀 지난 줄(풀리지 않은 잠금은 그대로).
--      실패 세기는 「마지막 풀기 뒤」만 보지만 auth_attempts 가 하루면 지워지므로 이틀이면 넉넉하다.
--   ⑥ Supabase Auth 「Custom Access Token」 훅 `auth_lock_access_token_hook` — 토큰을 줄 때마다(비밀번호 로그인 · 갱신 · OAuth …)
--      그 사용자에게 풀리지 않은 잠금이 있으면 거절한다. 앱을 거치지 않고 anon 키로 Auth 를 바로 불러도 잠긴 계정은 토큰을 못 받고,
--      잠길 때 열려 있던 세션도 다음 갱신(접근 토큰 만료, 1시간 안)에 끝난다. 메일 링크 로그인(재설정 등)과 1시간 안의 메일 링크
--      세션 갱신은 통과(재설정으로 풀 수 있게). **어떤 오류든 통과(fail open)** — 훅이 터지면 제품 전체 로그인이 막힌다.
--      DB 는 이메일 HMAC 를 못 만드므로(서비스 키에서 나온 키) 잠금 줄에 user_id 를 둔다 — 잠글 때 앱이 넘긴 소문자 이메일로
--      auth.users 를 찾아 채우고, 이메일 원문은 저장하지 않는다. 훅 켜기는 대시보드(Authentication → Hooks)에서 사람이 한다.
--      같은 이메일(또는 키)은 트랜잭션 advisory lock 으로 줄 세운다 — 동시에 쏟아붓는 요청이 「세기 → 적기」 사이로 빠져나가지 못하게.
--      잠그는 순서는 늘 키(이메일 · 사용자) → IP 라 서로 기다리다 멈추지(deadlock) 않는다.
--
-- 이메일 · IP 원문은 두지 않는다 — 앱이 서버 비밀값으로 HMAC-SHA256 한 64자 16진수만 보낸다(잠금 · 풀기 때만 이메일 원문을 넘겨
-- auth.users 의 id 를 찾는 데 쓰고 버린다).
-- 한도 · 창 길이는 앱이 넘긴다(한 곳에서 고치고 테스트하도록). 함수는 세고 · 적고 · 판정만 한다.
-- 표 두 개 모두 RLS 켬 · anon/authenticated 권한 없음(service_role 만). 예외: 훅을 부르는 supabase_auth_admin 은 잠금 표의
-- user_id · unlocked_at 두 칸만 읽는다(읽기 정책 하나).
--
-- 202611260005 의 `take_auth_attempt` 는 남겨 둔다 — 이 마이그레이션을 먼저 적용하고 코드가 나가기 전까지 예전 코드가 그대로 돈다.
-- 새 코드는 부르지 않는다. 다음 정리 때 지운다.
--
-- 다시 적용해도 같은 결과(if not exists · create or replace · 제약은 지우고 다시).

begin;

-- ── ① · ② auth_attempts 넓히기 ────────────────────────────────────────────────
alter table public.auth_attempts drop constraint if exists auth_attempts_action_check;
alter table public.auth_attempts add constraint auth_attempts_action_check
  check (action in ('sign_in', 'sign_up', 'resend_signup', 'password_reset', 'invite', 'recruit', 'client_error', 'lock_notice'));

alter table public.auth_attempts drop constraint if exists auth_attempts_key_kind_check;
alter table public.auth_attempts add constraint auth_attempts_key_kind_check
  check (key_kind in ('email', 'ip', 'user'));

alter table public.auth_attempts add column if not exists succeeded boolean;

-- ── ③ 계정 잠금 ──────────────────────────────────────────────────────────────
create table if not exists public.auth_account_locks (
  id bigint generated always as identity primary key,
  email_hash text not null check (char_length(email_hash) = 64),
  -- 잠글 때 그 이메일의 계정이 있으면 채운다(Access Token 훅이 이것으로 찾는다). 없는 주소도 똑같이 잠가 가입 여부를 드러내지 않는다
  -- (그때는 비어 있음). 풀 때 앱이 알면 채운다.
  user_id uuid references auth.users (id) on delete set null,
  reason text not null default 'too_many_failures' check (reason in ('too_many_failures')),
  locked_at timestamptz not null default now(),
  unlocked_at timestamptz,
  unlocked_by uuid references auth.users (id) on delete set null,
  unlock_method text check (unlock_method in ('password_reset', 'admin')),
  constraint auth_account_locks_unlock_pair check ((unlocked_at is null) = (unlock_method is null))
);

-- 풀리지 않은 잠금은 이메일당 하나.
create unique index if not exists auth_account_locks_active_uidx
  on public.auth_account_locks (email_hash) where unlocked_at is null;
create index if not exists auth_account_locks_email_idx
  on public.auth_account_locks (email_hash, unlocked_at desc);
-- Access Token 훅이 토큰마다 찾는다.
create index if not exists auth_account_locks_user_active_idx
  on public.auth_account_locks (user_id) where unlocked_at is null;

alter table public.auth_account_locks enable row level security;
revoke all on table public.auth_account_locks from public, anon, authenticated;
grant all on table public.auth_account_locks to service_role;

-- ── ④-0 실패 세기(내부용) ──────────────────────────────────────────────────────
-- 마지막 성공 · 마지막 잠금 풀기 뒤의 실패만 센다(성공하면 · 풀면 처음부터). p_window_seconds 보다 오래된 실패는 세지 않는다.
create or replace function public.auth_login_failure_count(p_email_hash text, p_window_seconds integer)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
    from public.auth_attempts a
   where a.action = 'sign_in'
     and a.key_kind = 'email'
     and a.key_hash = p_email_hash
     and a.succeeded = false
     and a.attempted_at > greatest(
       now() - make_interval(secs => p_window_seconds),
       coalesce((select max(s.attempted_at) from public.auth_attempts s
                  where s.action = 'sign_in' and s.key_kind = 'email' and s.key_hash = p_email_hash and s.succeeded = true),
                '-infinity'::timestamptz),
       coalesce((select max(l.unlocked_at) from public.auth_account_locks l where l.email_hash = p_email_hash),
                '-infinity'::timestamptz)
     );
$$;

-- ── ④-1 창 안 횟수 제한 ────────────────────────────────────────────────────────
-- 돌려주는 값: 0 = 통과(p_record 면 남김), 1 이상 = 막힘 · 그만큼 초 뒤에 다시. 막힌 시도는 남기지 않는다.
-- p_key_hash · p_ip_hash 가 null 이면 그 키는 세지 않는다(IP 를 모르는 로컬 개발 등). p_record = false 는 보기만 한다.
create or replace function public.take_rate_limit(
  p_action text,
  p_key_kind text,
  p_key_hash text,
  p_ip_hash text,
  p_window_seconds integer,
  p_key_limit integer,
  p_ip_limit integer,
  p_record boolean default true
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_since timestamptz;
  v_count integer;
  v_oldest timestamptz;
begin
  if p_window_seconds is null or p_window_seconds <= 0 then
    raise exception 'invalid window';
  end if;
  if p_key_limit is null or p_key_limit < 1 or p_ip_limit is null or p_ip_limit < 1 then
    raise exception 'invalid limit';
  end if;
  if p_key_kind not in ('email', 'user') then
    raise exception 'invalid key kind';
  end if;
  v_since := now() - make_interval(secs => p_window_seconds);

  if p_key_hash is not null then
    perform pg_advisory_xact_lock(hashtextextended('auth_attempt|' || p_action || '|' || p_key_kind || '|' || p_key_hash, 0));
    select count(*), min(attempted_at) into v_count, v_oldest
      from public.auth_attempts
     where action = p_action and key_kind = p_key_kind and key_hash = p_key_hash and attempted_at > v_since;
    if v_count >= p_key_limit then
      return greatest(1, ceil(extract(epoch from (v_oldest + make_interval(secs => p_window_seconds) - now())))::integer);
    end if;
  end if;

  if p_ip_hash is not null then
    perform pg_advisory_xact_lock(hashtextextended('auth_attempt|' || p_action || '|ip|' || p_ip_hash, 0));
    select count(*), min(attempted_at) into v_count, v_oldest
      from public.auth_attempts
     where action = p_action and key_kind = 'ip' and key_hash = p_ip_hash and attempted_at > v_since;
    if v_count >= p_ip_limit then
      return greatest(1, ceil(extract(epoch from (v_oldest + make_interval(secs => p_window_seconds) - now())))::integer);
    end if;
  end if;

  if p_record then
    if p_key_hash is not null then
      insert into public.auth_attempts (action, key_kind, key_hash) values (p_action, p_key_kind, p_key_hash);
    end if;
    if p_ip_hash is not null then
      insert into public.auth_attempts (action, key_kind, key_hash) values (p_action, 'ip', p_ip_hash);
    end if;
  end if;

  return 0;
end;
$$;

-- ── ④-1b 잠금 줄의 user_id 찾기(내부용) ──────────────────────────────────────────
-- 앱이 넘긴 이메일(소문자)로 auth.users 를 찾는다. 이메일 원문은 어디에도 남기지 않는다. 없거나 비면 null.
create or replace function public.auth_lock_user_id(p_email text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select u.id from auth.users u
   where p_email is not null and btrim(p_email) <> '' and u.email = lower(btrim(p_email))
   limit 1
$$;

-- ── ④-2 로그인 전 판정 ─────────────────────────────────────────────────────────
-- status: allowed(attempt_id 를 실패로 적어 둠) · needs_captcha · locked · ip_limited(retry_after_seconds).
-- locked_now = 이번 호출이 잠금을 새로 만들었다(앱이 안내 메일을 보낸다). 순서: 잠김 → IP 한도 → 잠금 한도 → 보안 문자 → 통과.
create or replace function public.auth_login_begin(
  p_email_hash text,
  p_ip_hash text,
  p_captcha_passed boolean,
  p_captcha_after integer,
  p_captcha_window_seconds integer,
  p_lock_after integer,
  p_lock_window_seconds integer,
  p_ip_limit integer,
  p_ip_window_seconds integer,
  p_email text default null
)
returns table (status text, retry_after_seconds integer, attempt_id bigint, locked_now boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
  v_oldest timestamptz;
  v_id bigint;
begin
  if p_email_hash is null or char_length(p_email_hash) <> 64 then
    raise exception 'invalid email hash';
  end if;
  if p_captcha_after is null or p_captcha_after < 1 or p_lock_after is null or p_lock_after <= p_captcha_after
     or p_ip_limit is null or p_ip_limit < 1 then
    raise exception 'invalid limit';
  end if;
  if coalesce(p_captcha_window_seconds, 0) <= 0 or coalesce(p_lock_window_seconds, 0) <= 0 or coalesce(p_ip_window_seconds, 0) <= 0 then
    raise exception 'invalid window';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('auth_login|email|' || p_email_hash, 0));

  if exists (select 1 from public.auth_account_locks l where l.email_hash = p_email_hash and l.unlocked_at is null) then
    return query select 'locked'::text, 0, null::bigint, false;
    return;
  end if;

  if p_ip_hash is not null then
    perform pg_advisory_xact_lock(hashtextextended('auth_login|ip|' || p_ip_hash, 0));
    select count(*), min(a.attempted_at) into v_count, v_oldest
      from public.auth_attempts a
     where a.action = 'sign_in' and a.key_kind = 'ip' and a.key_hash = p_ip_hash
       and a.attempted_at > now() - make_interval(secs => p_ip_window_seconds);
    if v_count >= p_ip_limit then
      return query select 'ip_limited'::text,
        greatest(1, ceil(extract(epoch from (v_oldest + make_interval(secs => p_ip_window_seconds) - now())))::integer),
        null::bigint, false;
      return;
    end if;
  end if;

  if public.auth_login_failure_count(p_email_hash, p_lock_window_seconds) >= p_lock_after then
    insert into public.auth_account_locks (email_hash, user_id)
      values (p_email_hash, public.auth_lock_user_id(p_email)) on conflict do nothing;
    return query select 'locked'::text, 0, null::bigint, true;
    return;
  end if;

  if not coalesce(p_captcha_passed, false)
     and public.auth_login_failure_count(p_email_hash, p_captcha_window_seconds) >= p_captcha_after then
    return query select 'needs_captcha'::text, 0, null::bigint, false;
    return;
  end if;

  insert into public.auth_attempts (action, key_kind, key_hash, succeeded)
    values ('sign_in', 'email', p_email_hash, false)
    returning id into v_id;
  if p_ip_hash is not null then
    insert into public.auth_attempts (action, key_kind, key_hash) values ('sign_in', 'ip', p_ip_hash);
  end if;

  return query select 'allowed'::text, 0, v_id, false;
end;
$$;

-- ── ④-3 로그인 결과 반영 ───────────────────────────────────────────────────────
-- p_outcome: success(줄을 성공으로 → 실패 세기가 처음부터) · failure(그대로 둠, 한도에 닿으면 잠금) · void(줄을 지움 —
-- 비밀번호를 확인하지 못한 오류라 세지도 · 지우지도 않는다). failures = 반영 뒤 보안 문자 창 안 실패 수(앱이 다음 화면에 보안 문자를 띄울지 본다).
-- locked = 지금 풀리지 않은 잠금이 있다. 성공인데 begin 과 finish 사이에 다른 요청이 잠갔으면 줄을 지우고(실패 세기를 처음으로
-- 돌리지 않는다) locked = true — 앱이 방금 연 세션을 닫는다.
create or replace function public.auth_login_finish(
  p_attempt_id bigint,
  p_outcome text,
  p_captcha_window_seconds integer,
  p_lock_after integer,
  p_lock_window_seconds integer,
  p_email text default null
)
returns table (locked_now boolean, failures integer, locked boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash text;
  v_new bigint;
begin
  if p_outcome not in ('success', 'failure', 'void') then
    raise exception 'invalid outcome';
  end if;
  if p_lock_after is null or p_lock_after < 1 or coalesce(p_captcha_window_seconds, 0) <= 0 or coalesce(p_lock_window_seconds, 0) <= 0 then
    raise exception 'invalid limit';
  end if;

  select a.key_hash into v_hash
    from public.auth_attempts a
   where a.id = p_attempt_id and a.action = 'sign_in' and a.key_kind = 'email';
  if v_hash is null then
    return query select false, 0, false;
    return;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('auth_login|email|' || v_hash, 0));

  if p_outcome = 'success' then
    if exists (select 1 from public.auth_account_locks l where l.email_hash = v_hash and l.unlocked_at is null) then
      delete from public.auth_attempts where id = p_attempt_id;
      return query select false, public.auth_login_failure_count(v_hash, p_captcha_window_seconds), true;
      return;
    end if;
    update public.auth_attempts set succeeded = true where id = p_attempt_id;
    return query select false, 0, false;
    return;
  end if;

  if p_outcome = 'void' then
    delete from public.auth_attempts where id = p_attempt_id;
    return query select false, public.auth_login_failure_count(v_hash, p_captcha_window_seconds),
      exists (select 1 from public.auth_account_locks l where l.email_hash = v_hash and l.unlocked_at is null);
    return;
  end if;

  if public.auth_login_failure_count(v_hash, p_lock_window_seconds) >= p_lock_after then
    insert into public.auth_account_locks (email_hash, user_id)
      values (v_hash, public.auth_lock_user_id(p_email)) on conflict do nothing returning id into v_new;
    return query select v_new is not null, public.auth_login_failure_count(v_hash, p_captcha_window_seconds), true;
    return;
  end if;

  return query select false, public.auth_login_failure_count(v_hash, p_captcha_window_seconds),
    exists (select 1 from public.auth_account_locks l where l.email_hash = v_hash and l.unlocked_at is null);
end;
$$;

revoke all on function public.auth_login_failure_count(text, integer) from public, anon, authenticated;
revoke all on function public.auth_lock_user_id(text) from public, anon, authenticated;
revoke all on function public.take_rate_limit(text, text, text, text, integer, integer, integer, boolean) from public, anon, authenticated;
revoke all on function public.auth_login_begin(text, text, boolean, integer, integer, integer, integer, integer, integer, text) from public, anon, authenticated;
revoke all on function public.auth_login_finish(bigint, text, integer, integer, integer, text) from public, anon, authenticated;
grant execute on function public.auth_login_failure_count(text, integer) to service_role;
grant execute on function public.auth_lock_user_id(text) to service_role;
grant execute on function public.take_rate_limit(text, text, text, text, integer, integer, integer, boolean) to service_role;
grant execute on function public.auth_login_begin(text, text, boolean, integer, integer, integer, integer, integer, integer, text) to service_role;
grant execute on function public.auth_login_finish(bigint, text, integer, integer, integer, text) to service_role;

-- ── ⑥ Custom Access Token 훅 ────────────────────────────────────────────────────
-- Supabase 문서 권고대로 SECURITY DEFINER 없이 supabase_auth_admin 권한으로 돈다(필요한 두 칸만 읽기 + 읽기 정책).
-- authentication_method 가 메일 링크(recovery · otp · magiclink · email/signup · invite)면 통과 — 메일함을 가진 주인이라 재설정으로 풀 수 있게.
-- token_refresh 는 claims.amr 에 1시간 안의 recovery · otp 가 있으면 통과(재설정 화면에서 새 비밀번호를 정하는 동안).
-- 그 밖(password · oauth · 오래된 갱신 …)은 잠겨 있으면 403 account_locked. 어떤 오류든 event 그대로(fail open).
create or replace function public.auth_lock_access_token_hook(event jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_user uuid;
  v_method text;
  v_amr jsonb;
begin
  v_user := (event ->> 'user_id')::uuid;
  v_method := event ->> 'authentication_method';
  if v_user is null or v_method in ('recovery', 'otp', 'magiclink', 'email/signup', 'invite') then
    return event;
  end if;
  if not exists (select 1 from public.auth_account_locks l where l.user_id = v_user and l.unlocked_at is null) then
    return event;
  end if;
  if v_method = 'token_refresh' then
    v_amr := event -> 'claims' -> 'amr';
    if jsonb_typeof(v_amr) = 'array' and exists (
      select 1 from jsonb_array_elements(v_amr) e
       where jsonb_typeof(e) = 'object'
         and e ->> 'method' in ('recovery', 'otp')
         and jsonb_typeof(e -> 'timestamp') = 'number'
         and (e ->> 'timestamp')::numeric >= extract(epoch from now()) - 3600
    ) then
      return event;
    end if;
  end if;
  return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'account_locked'));
exception when others then
  return event;
end;
$$;

grant usage on schema public to supabase_auth_admin;
grant select (user_id, unlocked_at) on table public.auth_account_locks to supabase_auth_admin;
drop policy if exists auth_account_locks_auth_admin_read on public.auth_account_locks;
create policy auth_account_locks_auth_admin_read on public.auth_account_locks
  for select to supabase_auth_admin using (true);
revoke all on function public.auth_lock_access_token_hook(jsonb) from public, anon, authenticated;
grant execute on function public.auth_lock_access_token_hook(jsonb) to supabase_auth_admin;

-- ── ⑤ 풀린 잠금 지우기 크론(202611260005 의 auth-attempts-cleanup 과 같은 모양) ─────────────
do $$
begin
  if exists (select 1 from cron.job where jobname = 'auth-account-locks-cleanup') then
    perform cron.unschedule('auth-account-locks-cleanup');
  end if;
  perform cron.schedule(
    'auth-account-locks-cleanup',
    '41 3 * * *',
    $cron$ delete from public.auth_account_locks where unlocked_at < now() - interval '2 days' $cron$
  );
end;
$$;

commit;
