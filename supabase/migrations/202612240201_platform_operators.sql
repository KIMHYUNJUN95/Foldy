-- 운영자 관리(/ops/operators) — 활성 플랫폼 운영자가 다른 운영자를 추가 · 해제한다 (2026-12-14, G-D5 범위 변경).
-- 근거: docs/engineering/17-appendix/17e-0G.md G-D5 · docs/engineering/05-rls-permissions.md 「운영자 관리 RPC」.
-- 회사 데이터 없음 — organization 칸을 두지 않는다. 판정은 모두 여기(DB)에서 한다. 앱은 결과 글자를 문구로 바꾸기만.
--
-- 만드는 것:
--   ① platform_admin_events — 운영자 켜짐 · 꺼짐 기록(누가 · 누구를 · 언제). platform_admins 트리거가 채운다 — 화면(RPC) · SQL 편집기 ·
--      탈퇴(src/app/account/actions.ts 의 끄기) 어느 길이든 남는다. API 역할에는 표 권한이 없다 — 읽기는 ops_list_operator_events() 로만.
--   ② 운영자 표 직접 쓰기 막기 — 예전 정책 "platform admins can manage platform admins"(FOR ALL, 202605090001) 삭제 +
--      anon · authenticated 의 insert · update · delete · truncate 회수. 읽기 정책 "platform admins can read platform admins" 와 select 권한은 그대로.
--      그래서 운영자가 API(PostgREST)로 platform_admins 를 바로 고쳐 마지막 운영자 보호 · 기록을 건너뛰는 길이 없다. 쓰기 = 아래 RPC(definer) ·
--      service role(탈퇴 끄기) · SQL 편집기(첫 운영자 · 비상)뿐.
--   ③ ops_list_operators() · ops_list_operator_events(p_limit) · ops_add_operator(p_email) · ops_remove_operator(p_user_id)
--      — security definer · search_path '' · 처음에 is_platform_admin() 확인(아니면 42501) · anon 실행 없음 · authenticated 만.
--
-- 규칙:
--   - 추가 = 이미 가입하고 이메일 확인을 마친 계정(auth.users.email_confirmed_at + profiles)만. 없거나 여러 줄이면 'not_found'. 이미 활성이면 'already'. 꺼진 줄이 있으면 다시 켠다(upsert).
--     켤 때 기존 트리거 platform_admins_keep_real_admin(R-J21)이 그 사람이 어느 회사의 하나뿐인 실제 어드민이면 'last_owner' 로 막는다
--     — 그대로 위로 던지고 앱이 「그 회사의 하나뿐인 어드민」 문구로 바꾼다.
--   - 해제 = is_active = false(지우지 않는다). 마지막 활성 운영자는 해제 불가('last_operator'). 본인 해제도 같은 규칙(확인 문구만 화면에서 다름).
--   - 경쟁: 추가 · 해제 모두 활성 운영자 줄을 id 순서로 FOR UPDATE 잠근 뒤 다시 센다 — 동시에 두 사람을 해제해 0명이 되는 일이 없다.
--     잠근 뒤 부른 사람이 아직 운영자인지도 다시 본다(서로를 동시에 해제하는 경우).
--   - 탈퇴 끄기(service role 직접 UPDATE)는 이 RPC 를 거치지 않는다 — 마지막 운영자라도 탈퇴는 막지 않는다(계정이 사라지므로). 기록은 트리거가 남긴다.
--
-- 되돌리기(새 마이그레이션으로): (정책 · 권한을 되살릴 일은 없게 한다 — 되살리면 위 우회가 다시 열린다) drop trigger platform_admins_log_event on public.platform_admins;
--   drop function public.platform_admins_log_event(); drop function public.ops_add_operator(text); drop function public.ops_remove_operator(uuid);
--   drop function public.ops_list_operators(); drop function public.ops_list_operator_events(integer); drop table public.platform_admin_events;

begin;
set local lock_timeout = '5s';

create table if not exists public.platform_admin_events (
  id bigint generated always as identity primary key,
  action text not null,
  target_user_id uuid references public.profiles(id) on delete set null,
  target_name text,
  target_email text,
  actor_id uuid references public.profiles(id) on delete set null,
  actor_name text,
  created_at timestamptz not null default now(),
  constraint platform_admin_events_action_check check (action in ('add', 'remove'))
);

comment on table public.platform_admin_events is
  'Platform operator audit trail (add/remove, actor, target). Written by trigger on platform_admins. No API grants; read via ops_list_operator_events().';

create index if not exists platform_admin_events_created_idx on public.platform_admin_events (created_at desc);
create index if not exists platform_admin_events_target_idx on public.platform_admin_events (target_user_id, created_at desc);

alter table public.platform_admin_events enable row level security;
revoke all on public.platform_admin_events from public, anon, authenticated;

-- 운영자 표 직접 쓰기 막기(②).
drop policy if exists "platform admins can manage platform admins" on public.platform_admins;
revoke insert, update, delete, truncate on public.platform_admins from public, anon, authenticated;

-- 기록 트리거 — 켜짐(add) · 꺼짐(remove)이 실제로 바뀔 때만(INSERT · is_active/user_id UPDATE · DELETE). 이름 · 이메일은 그때 값으로 남긴다(나중에 계정이 지워져도 보이게).
create or replace function public.platform_admins_log_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := (select auth.uid());
  v_actor_id uuid;
  v_actor_name text;
  v_old_on boolean := tg_op in ('UPDATE', 'DELETE') and old.is_active;
  v_new_on boolean := tg_op in ('INSERT', 'UPDATE') and new.is_active;
begin
  -- 꺼짐(remove): 활성이던 old 가 사라질 때(UPDATE 로 끄기 · user_id 바꾸기 · DELETE). 켜짐(add): 새로 활성인 new 가 생길 때.
  -- 같은 사람이 계속 활성이면(다른 칸만 바뀜) 아무것도 남기지 않는다.
  if tg_op = 'UPDATE' and v_old_on and v_new_on and old.user_id = new.user_id then
    return null;
  end if;
  if not v_old_on and not v_new_on then
    return null;
  end if;

  if v_actor is not null and exists (select 1 from public.profiles p where p.id = v_actor) then
    v_actor_id := v_actor;
    v_actor_name := (select p.name from public.profiles p where p.id = v_actor);
  end if;

  if v_old_on then
    insert into public.platform_admin_events (action, target_user_id, target_name, target_email, actor_id, actor_name)
    values (
      'remove',
      old.user_id,
      (select p.name from public.profiles p where p.id = old.user_id),
      (select u.email::text from auth.users u where u.id = old.user_id),
      v_actor_id,
      v_actor_name
    );
  end if;
  if v_new_on then
    insert into public.platform_admin_events (action, target_user_id, target_name, target_email, actor_id, actor_name)
    values (
      'add',
      new.user_id,
      (select p.name from public.profiles p where p.id = new.user_id),
      (select u.email::text from auth.users u where u.id = new.user_id),
      v_actor_id,
      v_actor_name
    );
  end if;
  return null;
end;
$function$;

revoke all on function public.platform_admins_log_event() from public, anon, authenticated;

drop trigger if exists platform_admins_log_event on public.platform_admins;
create trigger platform_admins_log_event
  after insert or update of is_active, user_id or delete
  on public.platform_admins
  for each row execute function public.platform_admins_log_event();

-- 활성 운영자 목록 — 이름 · 이메일 · 추가 시각(마지막 'add' 기록, 없으면 줄을 만든 시각) · 본인 여부.
create or replace function public.ops_list_operators()
returns table (user_id uuid, name text, email text, added_at timestamptz, is_self boolean)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not (select public.is_platform_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
  select
    pa.user_id,
    p.name,
    u.email::text,
    coalesce(
      (select max(e.created_at) from public.platform_admin_events e where e.target_user_id = pa.user_id and e.action = 'add'),
      pa.created_at
    ),
    pa.user_id = (select auth.uid())
  from (
    select distinct on (x.user_id) x.user_id, x.created_at
    from public.platform_admins x
    where x.is_active = true
    order by x.user_id, x.created_at
  ) pa
  left join public.profiles p on p.id = pa.user_id
  left join auth.users u on u.id = pa.user_id
  order by 4 asc, 2 asc;
end;
$function$;

-- 기록 — 최신 순. p_limit 은 1~200 으로 자른다.
create or replace function public.ops_list_operator_events(p_limit integer default 50)
returns table (id bigint, action text, target_name text, target_email text, actor_name text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not (select public.is_platform_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
  select e.id, e.action, e.target_name, e.target_email, e.actor_name, e.created_at
  from public.platform_admin_events e
  order by e.created_at desc, e.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
end;
$function$;

-- 추가 — 결과 {status: 'added' | 'already' | 'not_found', user_id?}. 비운영자는 42501. 하나뿐인 어드민이면 트리거가 'last_owner'(P0001).
create or replace function public.ops_add_operator(p_email text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_matches integer;
  v_user uuid;
begin
  if not (select public.is_platform_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_email = '' or char_length(v_email) > 320 then
    return jsonb_build_object('status', 'not_found');
  end if;

  -- 가입한 계정 = 이메일 확인을 마친 로그인 계정 + 프로필(platform_admins.user_id 가 profiles 를 가리킨다).
  -- 같은 이메일(대소문자만 다름)이 여러 줄이면 누구인지 단정하지 않고 not_found.
  select count(*) into v_matches
  from auth.users u
  join public.profiles p on p.id = u.id
  where lower(u.email) = v_email
    and u.email_confirmed_at is not null;
  if v_matches <> 1 then
    return jsonb_build_object('status', 'not_found');
  end if;
  select u.id into v_user
  from auth.users u
  join public.profiles p on p.id = u.id
  where lower(u.email) = v_email
    and u.email_confirmed_at is not null;
  if v_user is null then
    return jsonb_build_object('status', 'not_found');
  end if;

  -- 해제와 같은 잠금(활성 운영자 줄, id 순) — 그 사이 부른 사람이 해제됐으면 막는다.
  perform 1 from public.platform_admins pa where pa.is_active = true order by pa.id for update;
  if not (select public.is_platform_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if exists (select 1 from public.platform_admins pa where pa.user_id = v_user and pa.is_active = true) then
    return jsonb_build_object('status', 'already', 'user_id', v_user);
  end if;

  insert into public.platform_admins (user_id, role, is_active)
  values (v_user, 'developer_super_admin'::public.platform_role, true)
  on conflict (user_id, role) do update set is_active = true
  where public.platform_admins.is_active = false;

  return jsonb_build_object('status', 'added', 'user_id', v_user);
end;
$function$;

-- 해제 — 결과 {status: 'removed' | 'not_operator' | 'last_operator'}. 비운영자는 42501.
create or replace function public.ops_remove_operator(p_user_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_active integer;
begin
  if not (select public.is_platform_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- 활성 운영자 줄을 모두 잠근 뒤 다시 센다(동시에 두 명 해제 → 0명 방지). 잠근 뒤 부른 사람이 아직 운영자인지도 다시 본다.
  perform 1 from public.platform_admins pa where pa.is_active = true order by pa.id for update;
  if not (select public.is_platform_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_user_id is null
    or not exists (select 1 from public.platform_admins pa where pa.user_id = p_user_id and pa.is_active = true) then
    return jsonb_build_object('status', 'not_operator');
  end if;

  select count(distinct pa.user_id) into v_active from public.platform_admins pa where pa.is_active = true;
  if v_active <= 1 then
    return jsonb_build_object('status', 'last_operator');
  end if;

  update public.platform_admins pa set is_active = false where pa.user_id = p_user_id and pa.is_active = true;
  return jsonb_build_object('status', 'removed');
end;
$function$;

revoke all on function public.ops_list_operators() from public, anon;
revoke all on function public.ops_list_operator_events(integer) from public, anon;
revoke all on function public.ops_add_operator(text) from public, anon;
revoke all on function public.ops_remove_operator(uuid) from public, anon;
grant execute on function public.ops_list_operators() to authenticated, service_role;
grant execute on function public.ops_list_operator_events(integer) to authenticated, service_role;
grant execute on function public.ops_add_operator(text) to authenticated, service_role;
grant execute on function public.ops_remove_operator(uuid) to authenticated, service_role;

commit;
