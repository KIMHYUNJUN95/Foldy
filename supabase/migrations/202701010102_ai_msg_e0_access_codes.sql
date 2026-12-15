-- AI 손님 메시지 묶음 E0 — 방별 손님용 비밀번호 저장소(결정 11 = A 암호화 저장소). docs/product/54 §5-1 · §5-2 · 51a §10-9.
--
-- 1) access_codes — 회사 · 건물 · 방(없으면 건물 공용) · 종류(entry · wifi_name · wifi_password) · 대상(guest | staff)마다 한 줄.
--    **값은 표에 없다** — Supabase Vault(vault.secrets, 이름 `access_code:<id>`)에만. 표에는 Vault 참조 · 끝 2자리 · 고친 사람/시각.
--    needs_review = 옛 칸(room_access)에서 옮길 때 방을 못 맞춘 줄(「확인 필요」, room_id 없음 · source_label = 옛 방 이름).
--    셀프 체크인(문서 54)이 같은 표를 쓴다 — audience 'staff' 는 그때 채운다(지금 서버는 guest 만 다룬다).
-- 2) access_code_reveals — 값을 꺼낼 때마다 한 줄(누가 · 언제 · 어느 방 · 종류 · 이유). 값은 적지 않는다. 번호 줄이 지워져도 남는다.
-- 3) 함수(모두 security definer · search_path '' · service_role 만 실행 — 화면 JWT 로는 표도 함수도 못 부른다):
--    write_access_code   — 쓰기/바꾸기(Vault 만들기 · 고치기 + 참조 upsert). 고친 사람에게 guest_messages.manage 가 있어야 한다.
--    reveal_access_codes — **값을 읽는 유일한 길**: 조직 확인 → 권한 확인(staff_view = 그 사람에게 manage) → 기록 → 값.
--                          기록 insert 가 실패하면 함수 전체가 실패해 값도 안 나간다.
--    mask_access_codes   — 글 안의 저장된 값을 `{entry_code_room}` · `{wifi}` 로 바꾼 글만 돌려준다(값은 안 돌려줘 기록 없음).
--    access_codes_delete_vault — 줄이 지워지면(직접 · 방/건물/회사 cascade) 그 Vault 줄도 지운다.
-- 4) 옛 property_operation_infos.room_access → access_codes 로 옮긴다(건물 이름 → building_id, 방 이름이 정확히 한 방에 맞으면 room_id,
--    아니면 needs_review). 옛 칸은 **비우지 않는다** — 캘린더 · 자동 안내 · 답장 칸 넣기가 아직 읽는다(54 §5-2 마지막 줄, 옮긴 뒤 비우기).
--    건물 와이파이(guest_info)는 그대로 기본값(방 값이 없을 때 대신 씀).
-- 5) log_platform_access_view — 지원 접근 화면 종류에 'ai-replies'(/admin/ai-replies — AI 답장 › 지식베이스) 추가. 본문은 202612280101 그대로.
--
-- 되돌리기(새 마이그레이션으로):
--   delete from vault.secrets where name like 'access_code:%';
--   drop function public.mask_access_codes(uuid, text[]);
--   drop function public.reveal_access_codes(uuid, uuid[], text, uuid, uuid);
--   drop function public.write_access_code(uuid, uuid, uuid, text, text, uuid);
--   drop table public.access_code_reveals; drop table public.access_codes;   (트리거 · 트리거 함수는 drop function public.access_codes_delete_vault())
--   log_platform_access_view 는 202612280101 본문으로 다시 create or replace.

set lock_timeout = '5s';

-- ── 1) 번호 표 ─────────────────────────────────────────────────────────────────────
create table if not exists public.access_codes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  building_id uuid not null,
  room_id uuid null,
  kind text not null,
  audience text not null default 'guest',
  vault_secret_id uuid null,
  last2 text null,
  needs_review boolean not null default false,
  source_label text null,
  updated_by uuid null references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint access_codes_building_fkey foreign key (building_id, organization_id)
    references public.buildings (id, organization_id) on delete cascade,
  constraint access_codes_room_fkey foreign key (room_id, organization_id)
    references public.rooms (id, organization_id) on delete cascade,
  constraint access_codes_kind_check check (kind in ('entry', 'wifi_name', 'wifi_password')),
  constraint access_codes_audience_check check (audience in ('guest', 'staff')),
  constraint access_codes_last2_check check (last2 is null or char_length(last2) <= 2),
  constraint access_codes_review_check check (
    (needs_review and room_id is null and source_label is not null and char_length(source_label) <= 120)
    or (not needs_review and source_label is null)
  )
);

comment on table public.access_codes is
  'Room / building access codes and Wi-Fi (guest | staff). Values live only in Vault (name access_code:<id>). service_role only — read values via reveal_access_codes(). Doc 54 §5-1.';
comment on column public.access_codes.room_id is 'null = building-wide (or needs_review). Room codes win over building codes.';
comment on column public.access_codes.last2 is 'Last 2 characters for the masked status (only when the value has 4+ characters).';
comment on column public.access_codes.needs_review is 'Migrated from property_operation_infos.room_access without a single matching room. Not used for sending.';

create unique index if not exists access_codes_room_kind_uidx
  on public.access_codes (organization_id, room_id, kind, audience) where room_id is not null;
create unique index if not exists access_codes_building_kind_uidx
  on public.access_codes (organization_id, building_id, kind, audience) where room_id is null and not needs_review;
create unique index if not exists access_codes_review_uidx
  on public.access_codes (organization_id, building_id, source_label, kind, audience) where needs_review;
create index if not exists access_codes_building_idx on public.access_codes (building_id, organization_id);
create index if not exists access_codes_room_idx on public.access_codes (room_id, organization_id) where room_id is not null;

drop trigger if exists access_codes_set_updated_at on public.access_codes;
create trigger access_codes_set_updated_at
  before update on public.access_codes
  for each row execute function public.set_updated_at();

create or replace function public.access_codes_delete_vault()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if old.vault_secret_id is not null then
    delete from vault.secrets s where s.id = old.vault_secret_id;
  end if;
  return old;
end;
$fn$;

comment on function public.access_codes_delete_vault() is
  'access_codes AFTER DELETE trigger — removes the Vault row of a deleted code (no orphans). Not callable.';
revoke all on function public.access_codes_delete_vault() from public, anon, authenticated;

drop trigger if exists access_codes_delete_vault on public.access_codes;
create trigger access_codes_delete_vault
  after delete on public.access_codes
  for each row execute function public.access_codes_delete_vault();

alter table public.access_codes enable row level security;
revoke all on table public.access_codes from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.access_codes to service_role;

-- ── 2) 보기 기록 ───────────────────────────────────────────────────────────────────
create table if not exists public.access_code_reveals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  code_id uuid null references public.access_codes (id) on delete set null,
  building_id uuid null,
  room_id uuid null,
  kind text not null,
  reason text not null,
  viewer_user_id uuid null references auth.users (id) on delete set null,
  conversation_id uuid null,
  created_at timestamptz not null default now(),
  constraint access_code_reveals_reason_check check (reason in ('staff_view', 'ai_fill', 'checkin_complete', 'guest_web'))
);

comment on table public.access_code_reveals is
  'Audit row per access-code value read (who · when · room · kind · reason). Never stores the value. Doc 54 §5-1.';

create index if not exists access_code_reveals_org_time_idx on public.access_code_reveals (organization_id, created_at desc);
create index if not exists access_code_reveals_code_idx on public.access_code_reveals (code_id) where code_id is not null;

alter table public.access_code_reveals enable row level security;
-- 감사 기록: service_role 도 고치기 · 지우기 · truncate 못 함(쓰기는 reveal_access_codes 안에서만, 코드 지울 때 set null 은 외래 키 동작).
revoke all on table public.access_code_reveals from public, anon, authenticated, service_role;
grant select, insert on table public.access_code_reveals to service_role;

-- ── 3) 함수 ────────────────────────────────────────────────────────────────────────
-- 같은 칸을 두 요청이 동시에 처음 쓰면 줄 잠금으로 못 막는다 → (회사, 건물, 방, 종류)마다 advisory 잠금.
create or replace function public.write_access_code(
  p_organization_id uuid,
  p_building_id uuid,
  p_room_id uuid,
  p_kind text,
  p_secret text,
  p_actor uuid
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_room_building uuid;
  v_id uuid;
  v_secret_id uuid;
  v_value text := btrim(coalesce(p_secret, ''));
begin
  if p_organization_id is null or p_building_id is null then
    raise exception 'invalid_target' using errcode = '22023';
  end if;
  if p_kind is null or p_kind not in ('entry', 'wifi_name', 'wifi_password') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;
  if v_value = '' or char_length(v_value) > 200 then
    raise exception 'invalid_secret' using errcode = '22023';
  end if;
  if p_actor is null or not public.has_capability(p_organization_id, p_actor, 'guest_messages.manage') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.buildings b where b.id = p_building_id and b.organization_id = p_organization_id) then
    raise exception 'invalid_target' using errcode = '22023';
  end if;
  if p_room_id is not null then
    select p.building_id into v_room_building
    from public.rooms r join public.properties p on p.id = r.property_id and p.organization_id = r.organization_id
    where r.id = p_room_id and r.organization_id = p_organization_id;
    if v_room_building is distinct from p_building_id then
      raise exception 'invalid_target' using errcode = '22023';
    end if;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'access_code:' || p_organization_id::text || ':' || p_building_id::text || ':' || coalesce(p_room_id::text, '-') || ':' || p_kind, 0));

  select c.id, c.vault_secret_id into v_id, v_secret_id
  from public.access_codes c
  where c.organization_id = p_organization_id
    and c.building_id = p_building_id
    and c.kind = p_kind
    and c.audience = 'guest'
    and not c.needs_review
    and c.room_id is not distinct from p_room_id
  for update;

  if v_id is null then
    v_id := gen_random_uuid();
    insert into public.access_codes (id, organization_id, building_id, room_id, kind, audience)
    values (v_id, p_organization_id, p_building_id, p_room_id, p_kind, 'guest');
  end if;

  if v_secret_id is not null and not exists (select 1 from vault.secrets s where s.id = v_secret_id) then
    v_secret_id := null;
  end if;
  if v_secret_id is null then
    select s.id into v_secret_id from vault.secrets s where s.name = 'access_code:' || v_id::text;
  end if;
  if v_secret_id is null then
    v_secret_id := vault.create_secret(v_value, 'access_code:' || v_id::text, 'Foldy access code');
  else
    perform vault.update_secret(v_secret_id, v_value, 'access_code:' || v_id::text, 'Foldy access code');
  end if;

  update public.access_codes c
  set vault_secret_id = v_secret_id,
      last2 = case when char_length(v_value) >= 4 then right(v_value, 2) else null end,
      updated_by = p_actor
  where c.id = v_id;

  return v_id;
end;
$fn$;

comment on function public.write_access_code(uuid, uuid, uuid, text, text, uuid) is
  'Create or replace one guest access code (Vault + reference). Returns the code id, never the value. Actor needs guest_messages.manage. service_role only.';
revoke all on function public.write_access_code(uuid, uuid, uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.write_access_code(uuid, uuid, uuid, text, text, uuid) to service_role;

-- 값을 읽는 유일한 길. staff_view = 사람이 「보기」(manage 권한 필요), ai_fill = 서버가 손님 답장 자리 표시를 채우거나 가리기 목록을 만들 때.
create or replace function public.reveal_access_codes(
  p_organization_id uuid,
  p_code_ids uuid[],
  p_reason text,
  p_actor uuid,
  p_conversation_id uuid default null
)
returns table (code_id uuid, secret text)
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
begin
  if p_organization_id is null or p_code_ids is null or cardinality(p_code_ids) = 0 or cardinality(p_code_ids) > 200 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_reason is null or p_reason not in ('staff_view', 'ai_fill') then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;
  if p_reason = 'staff_view'
     and (p_actor is null or not public.has_capability(p_organization_id, p_actor, 'guest_messages.manage')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  insert into public.access_code_reveals (organization_id, code_id, building_id, room_id, kind, reason, viewer_user_id, conversation_id)
  select c.organization_id, c.id, c.building_id, c.room_id, c.kind, p_reason, p_actor, p_conversation_id
  from public.access_codes c
  where c.organization_id = p_organization_id and c.id = any (p_code_ids) and c.vault_secret_id is not null;

  return query
  select c.id, ds.decrypted_secret
  from public.access_codes c
  join vault.decrypted_secrets ds on ds.id = c.vault_secret_id
  where c.organization_id = p_organization_id and c.id = any (p_code_ids);
end;
$fn$;

comment on function public.reveal_access_codes(uuid, uuid[], text, uuid, uuid) is
  'The only read path for access-code values: org check → permission (staff_view needs guest_messages.manage) → audit row → values. Other orgs'' ids return nothing. service_role only — never log the result.';
revoke all on function public.reveal_access_codes(uuid, uuid[], text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.reveal_access_codes(uuid, uuid[], text, uuid, uuid) to service_role;

-- 글 안의 저장된 값(3글자 이상, 긴 것 먼저, 앞뒤가 영문 · 숫자에 붙지 않은 곳)을 자리 표시로. NFKC 로 맞춘 뒤 비교, 바꾼 게 없으면 원래 글.
create or replace function public.mask_access_codes(p_organization_id uuid, p_texts text[])
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_out text[] := coalesce(p_texts, '{}'::text[]);
  v_text text;
  v_next text;
  v_changed boolean;
  i integer;
  r record;
begin
  if p_organization_id is null or cardinality(v_out) > 500 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  for i in 1 .. coalesce(cardinality(v_out), 0) loop
    if v_out[i] is null or v_out[i] = '' then
      continue;
    end if;
    v_text := normalize(v_out[i], NFKC);
    v_changed := false;
    for r in
      select v.value,
             case when c.kind = 'entry' then '{entry_code_room}' else '{wifi}' end as token
      from public.access_codes c
      join vault.decrypted_secrets ds on ds.id = c.vault_secret_id
      cross join lateral (select btrim(normalize(ds.decrypted_secret, NFKC)) as value) v
      where c.organization_id = p_organization_id and char_length(v.value) >= 3
      order by char_length(v.value) desc
    loop
      v_next := pg_catalog.regexp_replace(
        v_text,
        case when r.value ~ '^[A-Za-z0-9]' then '(^|[^A-Za-z0-9])' else '()' end
          || pg_catalog.regexp_replace(r.value, '([.^$*+?()\[\]{}|\\-])', '\\\1', 'g')
          || case when r.value ~ '[A-Za-z0-9]$' then '(?![A-Za-z0-9])' else '' end,
        '\1' || r.token,
        'gi'
      );
      if v_next is distinct from v_text then
        v_changed := true;
        v_text := v_next;
      end if;
    end loop;
    if v_changed then
      v_out[i] := v_text;
    end if;
  end loop;
  return v_out;
end;
$fn$;

comment on function public.mask_access_codes(uuid, text[]) is
  'Replace stored access-code values in texts with {entry_code_room} / {wifi}. Returns only masked text (no values) → no audit row. service_role only.';
revoke all on function public.mask_access_codes(uuid, text[]) from public, anon, authenticated;
grant execute on function public.mask_access_codes(uuid, text[]) to service_role;

-- ── 4) 옛 room_access 옮기기 ──────────────────────────────────────────────────────
-- 방 맞추기: 옛 방 이름(다듬고 소문자)이 그 건물 방의 name · room_label · room_label 마지막 토막 중 하나와 같은 방이 **정확히 하나**일 때만.
do $$
declare
  e record;
  v_room uuid;
  v_matches integer;
  v_id uuid;
  v_value text;
begin
  for e in
    select poi.organization_id, b.id as building_id, btrim(coalesce(x.item ->> 'roomLabel', '')) as label,
           btrim(coalesce(x.item ->> 'code', '')) as code
    from public.property_operation_infos poi
    join public.buildings b on b.organization_id = poi.organization_id and b.canonical_name = poi.canonical_name
    cross join lateral jsonb_array_elements(case when jsonb_typeof(poi.room_access) = 'array' then poi.room_access else '[]'::jsonb end) x(item)
    where jsonb_typeof(x.item) = 'object'
  loop
    v_value := e.code;
    if v_value = '' or e.label = '' or char_length(v_value) > 200 then
      continue;
    end if;
    select count(*), min(r.id::text)::uuid into v_matches, v_room
    from public.rooms r
    join public.properties p on p.id = r.property_id and p.organization_id = r.organization_id
    where r.organization_id = e.organization_id
      and p.building_id = e.building_id
      and lower(e.label) in (
        lower(btrim(r.name)),
        lower(btrim(r.room_label)),
        lower(pg_catalog.regexp_replace(btrim(r.room_label), '^.*\s', ''))
      );

    if v_matches = 1 then
      if exists (select 1 from public.access_codes c
                 where c.organization_id = e.organization_id and c.room_id = v_room and c.kind = 'entry' and c.audience = 'guest') then
        continue;
      end if;
      v_id := gen_random_uuid();
      insert into public.access_codes (id, organization_id, building_id, room_id, kind, audience)
      values (v_id, e.organization_id, e.building_id, v_room, 'entry', 'guest');
    else
      if exists (select 1 from public.access_codes c
                 where c.organization_id = e.organization_id and c.building_id = e.building_id and c.needs_review
                   and c.source_label = left(e.label, 120) and c.kind = 'entry' and c.audience = 'guest') then
        continue;
      end if;
      v_id := gen_random_uuid();
      insert into public.access_codes (id, organization_id, building_id, room_id, kind, audience, needs_review, source_label)
      values (v_id, e.organization_id, e.building_id, null, 'entry', 'guest', true, left(e.label, 120));
    end if;

    update public.access_codes c
    set vault_secret_id = vault.create_secret(v_value, 'access_code:' || v_id::text, 'Foldy access code'),
        last2 = case when char_length(v_value) >= 4 then right(v_value, 2) else null end
    where c.id = v_id;
  end loop;
end $$;

-- ── 5) 지원 접근 화면 종류 'ai-replies' ──────────────────────────────────────────────────
create or replace function public.log_platform_access_view(
  target_organization_id uuid,
  access_grant_id uuid,
  screen_path text,
  screen_kind text,
  screen_surface text
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_name text;
  v_path text := coalesce(screen_path, '');
  v_kind text := coalesce(screen_kind, '');
  v_surface text := coalesce(screen_surface, '');
  v_kinds constant text[] := array[
    'home', 'activity-log', 'ai-replies', 'announcements', 'attendance', 'board', 'board-reports', 'bugs', 'calendar', 'checkin',
    'cleaning', 'cleaning-assign', 'complaints', 'directory', 'handoffs', 'linen-return', 'lost-found', 'maintenance', 'messages',
    'no-access', 'notifications', 'ops', 'orders', 'payroll', 'recruit', 'recurring-work', 'requests', 'settings',
    'shift', 'suggestions', 'tasks', 'unavailable', 'users'
  ];
begin
  if v_uid is null or not public.is_platform_admin() then
    return false;
  end if;
  -- Input checks: no row for anything outside the staff/admin surfaces.
  if char_length(v_path) > 300
     or v_path !~ '^/(admin|mobile)(/[A-Za-z0-9._~/-]*)?$'
     or v_surface not in ('admin', 'mobile')
     or split_part(v_path, '/', 2) <> v_surface
     or not (v_kind = any (v_kinds)) then
    return false;
  end if;
  if not exists (
    select 1 from public.platform_access_grants g
    where g.id = access_grant_id
      and g.operator_user_id = v_uid
      and g.organization_id = target_organization_id
      and g.status = 'approved'
      and g.revoked_at is null
      and now() < g.expires_at
  ) then
    return false;
  end if;

  -- Dedupe: same grant + path at most once per 10 minutes (lock serialises concurrent calls).
  perform pg_advisory_xact_lock(hashtextextended('platform_access.view|' || access_grant_id::text || '|' || v_path, 0));
  if exists (
    select 1 from public.audit_logs a
    where a.organization_id = target_organization_id
      and a.feature = 'platform_access'
      and a.action = 'platform_access.view'
      and (a.metadata ->> 'grant_id') = access_grant_id::text
      and a.target_label = v_path
      and a.created_at > now() - interval '10 minutes'
  ) then
    return true;
  end if;

  select p.name into v_name from public.profiles p where p.id = v_uid;

  insert into public.audit_logs (
    organization_id, actor_kind, actor_user_id, actor_name, action, feature, target_type, target_label,
    group_key, result, metadata
  ) values (
    target_organization_id,
    'user',
    v_uid,
    coalesce(v_name, ''),
    'platform_access.view',
    'platform_access',
    v_kind,
    v_path,
    'platform_access:' || access_grant_id::text || ':' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI'),
    'succeeded',
    jsonb_build_object('grant_id', access_grant_id, 'surface', v_surface, 'path', v_path, 'actor_kind', 'foldy_support')
  );
  return true;
end;
$function$;

revoke all on function public.log_platform_access_view(uuid, uuid, text, text, text) from public, anon;
grant execute on function public.log_platform_access_view(uuid, uuid, text, text, text) to authenticated;
