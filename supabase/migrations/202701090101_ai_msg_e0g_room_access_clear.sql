-- AI 손님 메시지 묶음 E0 후속(E0g) — 옛 방 출입 번호 칸(property_operation_infos.room_access, 평문) 비우기. docs/product/51a §10-9 · §10-9a.
--
-- ★ 배포 순서: **앱 먼저 배포 → 그 다음 이 마이그레이션.** 거꾸로 하면 옛 앱의 캘린더 저장(room_access 에 값 쓰기)이 아래 check 에 걸려 실패한다.
--   앱만 올라가 있고 이 마이그레이션 전인 사이에는 직원 화면 셋(오늘 청소 · 캘린더 · 예약 패널)의 방 번호 꺼내기가 실패한다
--   (옛 함수는 새 이유 · p_building_id 를 모름 → 로그만, 화면은 번호 없이 그대로). 손님 답장 채우기(ai_fill)는 옛 함수로 그대로 동작.
--
-- 0) 방 이름 맞추기 키 access_code_label_key(text) — 앱 access-codes-server.ts 의 norm 과 같게: 공백류(스페이스 · 탭 · 줄바꿈 · NBSP U+00A0 ·
--    전각 공백 U+3000) 묶음 → 스페이스 하나, 앞뒤 자르기, 소문자. 마지막 토막 = 키에서 '^.* ' 를 뗀 것.
-- 1) access_code_reveals 이유에 직원 화면 셋을 더한다(기록 이유 칸 check 도 같이):
--      staff_duty         — 모바일 「오늘 청소」: 오늘(Asia/Tokyo 날짜 — 앱 getCleaningOperatingDateKey 와 같음) 그 사람에게 배정된 방의 번호만.
--      staff_calendar     — 모바일 캘린더 방 번호 목록: 그 회사 활성 멤버(전 RLS 읽기 규칙 current_user_active_organization_ids 와 같음).
--      staff_conversation — 예약 패널 「출입 번호」 · 답장 칸 직원용 번호: guest_messages.view 와 (manage 또는 property_info.edit),
--                           그 대화의 방 번호만. 대화의 건물은 서버가 회사 카탈로그(별칭 포함 — SQL 로 옮길 수 없음)로 찾아 p_building_id 로
--                           넘기고, DB 는 그 건물이 이 회사 것인지 · 대화의 방(room_id)/숙소(property_id) 연결과 어긋나지 않는지 · 꺼낼 줄이 모두
--                           그 건물 줄인지 다시 본다. 이 이유를 부를 수 있는 사람은 모두 staff_view(지식베이스 「보기」)도 되는 사람이라
--                           건물을 잘못 넘겨도 더 볼 수 있는 값은 없다.
--    셋 다 DB 가 받은 id 전부를 다시 확인한다 — 하나라도 맞지 않으면 전체 42501(값도 기록도 없음).
--    staff_view · write_access_code 권한: 2026-12-16 사용자 결정으로 guest_messages.view + (manage 또는 property_info.edit). 지원 보기는 앱이 막는다.
--    reveal_access_codes 는 인자(p_building_id)가 늘어 옛 5인자 함수를 지우고 새로 만든다 — 5인자로 부르던 호출(ai_fill)은 기본값으로 그대로 맞는다.
-- 2) 옛 칸 → 저장소 다시 옮기기. 지식베이스에서 지운 번호를 되살리지 않게:
--    · 「옮긴 건물」 = 이 마이그레이션 시작 때 저장소에 방 entry 줄(room_id 있음 또는 확인 필요 줄)이 하나라도 있던 건물. 공용 줄만 있던 건물은
--      옮긴 건물이 아니다(E0 가 방 번호를 옮긴 적 없음).
--    · 옮긴 건물이 아니면 E0 규칙 그대로 새 줄(방 하나에 맞으면 방 줄, 아니면 확인 필요 줄).
--    · 옮긴 건물: 같은 방 줄(또는 같은 이름의 확인 필요 줄)이 있으면 지식베이스에서 아무도 안 고쳤을 때(updated_by null)만 값이 다르면 옛 칸
--      값으로 바꾼다. 라벨이 방 하나에 정확히 맞는데 그 방 줄이 없으면 지식베이스에서 지운 것으로 보고 **아무것도 넣지 않는다**(확인 필요 줄도 —
--      확인 필요 줄은 직원 캘린더 · 오늘 청소에서 같은 이름이면 보이므로 지운 번호가 다시 보이게 된다). 방에 맞지 않는 라벨만 확인 필요 줄로
--      넣는다 — 단 같은 값이 그 건물 방 줄 · 확인 필요 줄에 이미 있으면 안 넣는다.
--      확인 필요 줄은 손님 답장 채우기 · 자동 안내에 쓰이지 않는다(앱 fillRowFor).
--    여러 번 돌려도 같다(두 번째엔 모든 값이 이미 있는 줄에 맞는다).
-- 3) 옛 칸을 '[]' 로 비우고, 다시 평문이 들어오지 못하게 check(room_access = '[]') 를 단다. 칸은 지우지 않는다 — 배포 사이 옛 앱이 이 칸을
--    select 한다. 지우기는 옛 앱이 모두 내려간 뒤 따로.
--    비우는 동안만 property_operation_infos_touch 트리거(202611130003)를 끈다 — 켜 두면 room_access 가 바뀌어 회사마다 updated_at 이 지금으로,
--    staff_info_saved 가 true 로 바뀐다(사람이 저장한 것처럼 보임). 같은 트랜잭션 안(access exclusive 잠금)이라 그 사이 다른 쓰기는 없다.
--    knowledge_sources 다시 가리기 표시 트리거(202701070101)는 켜 둔다 — 비울 때 회사마다 한 번 켜지고(가린 글 다시 만들기), 그 뒤엔
--    이 칸이 바뀌지 않아 다시 켜지지 않는다.
--
-- 잠금 순서(같은 순서로만 잡는다): property_operation_infos(access exclusive — 옮기기와 비우기 사이 쓰기 · 읽기 막기) →
--   access_code_reveals(check 바꾸기) → access_codes · vault.secrets(옮기기) → knowledge_sources(비울 때 트리거) .
--   reveal_access_codes 는 access_code_reveals insert → access_codes · vault 읽기만 해서 이 순서와 엇갈리지 않는다.
--
-- 되돌리기(새 마이그레이션으로): check 를 지우고(alter table public.property_operation_infos drop constraint property_operation_infos_room_access_empty),
--   6인자 reveal_access_codes 를 지우고 202701010102 본문(5인자)으로, write_access_code 를 202701010102 본문으로,
--   reason check 를 ('staff_view','ai_fill','checkin_complete','guest_web') 로, access_code_label_key 를 지운다. 값은 저장소에 남는다.

begin;

set local lock_timeout = '5s';

lock table public.property_operation_infos in access exclusive mode;

-- ── 0) 방 이름 키 ─────────────────────────────────────────────────────────────────
create or replace function public.access_code_label_key(p_label text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $fn$
  select pg_catalog.lower(pg_catalog.btrim(pg_catalog.regexp_replace(
    coalesce(p_label, ''),
    '[' || pg_catalog.chr(32) || pg_catalog.chr(9) || pg_catalog.chr(10) || pg_catalog.chr(11) || pg_catalog.chr(12) || pg_catalog.chr(13)
        || pg_catalog.chr(160) || pg_catalog.chr(12288) || ']+',
    ' ', 'g')))
$fn$;
comment on function public.access_code_label_key(text) is
  'Room-label match key for access codes: whitespace runs (incl. NBSP, U+3000) → one space, trimmed, lower-cased. Mirrors norm() in src/lib/ai/access-codes-server.ts.';
revoke all on function public.access_code_label_key(text) from public, anon, authenticated;
grant execute on function public.access_code_label_key(text) to service_role;

-- ── 1) 기록 이유 · 권한 ─────────────────────────────────────────────────────────────
alter table public.access_code_reveals drop constraint if exists access_code_reveals_reason_check;
alter table public.access_code_reveals add constraint access_code_reveals_reason_check
  check (reason in ('staff_view', 'ai_fill', 'checkin_complete', 'guest_web', 'staff_duty', 'staff_calendar', 'staff_conversation'));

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
  -- 2026-12-16 사용자 결정: 메시지 보기 + (manage 또는 property_info.edit) — 매니저도 방 번호를 고친다(앱 ACCESS_CODE_ACTION_CAPABILITY 와 같음).
  if p_actor is null
     or not public.has_capability(p_organization_id, p_actor, 'guest_messages.view')
     or not (public.has_capability(p_organization_id, p_actor, 'guest_messages.manage')
             or public.has_capability(p_organization_id, p_actor, 'property_info.edit')) then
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
  'Create or replace one guest access code (Vault + reference). Returns the code id, never the value. Actor needs guest_messages.view + (guest_messages.manage or property_info.edit). service_role only.';
revoke all on function public.write_access_code(uuid, uuid, uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.write_access_code(uuid, uuid, uuid, text, text, uuid) to service_role;

drop function if exists public.reveal_access_codes(uuid, uuid[], text, uuid, uuid);

create or replace function public.reveal_access_codes(
  p_organization_id uuid,
  p_code_ids uuid[],
  p_reason text,
  p_actor uuid,
  p_conversation_id uuid default null,
  p_building_id uuid default null
)
returns table (code_id uuid, secret text)
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_conv record;
  v_conv_key text;
  v_linked_building uuid;
begin
  if p_organization_id is null or p_code_ids is null or cardinality(p_code_ids) = 0 or cardinality(p_code_ids) > 200 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_reason is null or p_reason not in ('staff_view', 'ai_fill', 'staff_duty', 'staff_calendar', 'staff_conversation') then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;
  -- 지식베이스 「보기」 · 대화 패널: 메시지 보기 + (manage 또는 property_info.edit) — 2026-12-16 사용자 결정(매니저 포함).
  if p_reason in ('staff_view', 'staff_conversation')
     and (p_actor is null
          or not public.has_capability(p_organization_id, p_actor, 'guest_messages.view')
          or not (public.has_capability(p_organization_id, p_actor, 'guest_messages.manage')
                  or public.has_capability(p_organization_id, p_actor, 'property_info.edit'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- 직원 화면 셋: 받은 id 전부가 이 회사의 손님용 출입 번호(entry) 방 줄 · 확인 필요 줄이어야 한다(건물 공용 번호 X).
  if p_reason in ('staff_duty', 'staff_calendar', 'staff_conversation') then
    if p_actor is null then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    if exists (
      select 1 from unnest(p_code_ids) u(id)
      where not exists (
        select 1 from public.access_codes c
        where c.id = u.id and c.organization_id = p_organization_id and c.kind = 'entry' and c.audience = 'guest'
          and (c.room_id is not null or c.needs_review)
      )
    ) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
  end if;

  -- 오늘 청소: 그 사람이 오늘 맡은 방(같은 건물 이름 · 방 이름이 그 건물의 방 하나에만 맞음) 또는 같은 이름의 확인 필요 줄.
  if p_reason = 'staff_duty' then
    if not public.has_capability(p_organization_id, p_actor, 'cleaning.work') then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    if exists (
      select 1
      from public.access_codes c
      join public.buildings b on b.id = c.building_id and b.organization_id = c.organization_id
      where c.organization_id = p_organization_id and c.id = any (p_code_ids)
        and not exists (
          select 1 from public.cleaning_assignments a
          where a.organization_id = p_organization_id
            and a.user_id = p_actor
            and a.work_date = (pg_catalog.now() at time zone 'Asia/Tokyo')::date
            and a.property_name = b.canonical_name
            and public.access_code_label_key(a.room_label) <> ''
            and (
              (c.needs_review and public.access_code_label_key(c.source_label) = public.access_code_label_key(a.room_label))
              or (
                c.room_id is not null
                and 1 = (
                  select count(*) from public.rooms r
                  join public.properties p on p.id = r.property_id and p.organization_id = r.organization_id
                  where r.organization_id = p_organization_id and p.building_id = c.building_id
                    and public.access_code_label_key(a.room_label) in (
                      public.access_code_label_key(r.name), public.access_code_label_key(r.room_label),
                      pg_catalog.regexp_replace(public.access_code_label_key(r.room_label), '^.* ', '')
                    )
                )
                and exists (
                  select 1 from public.rooms r
                  where r.id = c.room_id and r.organization_id = p_organization_id
                    and public.access_code_label_key(a.room_label) in (
                      public.access_code_label_key(r.name), public.access_code_label_key(r.room_label),
                      pg_catalog.regexp_replace(public.access_code_label_key(r.room_label), '^.* ', '')
                    )
                )
              )
            )
        )
    ) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
  end if;

  -- 캘린더: 그 회사 활성 멤버(지원 보기 운영자는 멤버가 아니라 거절).
  if p_reason = 'staff_calendar'
     and not exists (
       select 1 from public.memberships m
       where m.organization_id = p_organization_id and m.user_id = p_actor and m.status = 'active'
     ) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- 대화: 서버가 찾은 건물(p_building_id) — 이 회사 건물이고 대화의 방 · 숙소 연결과 어긋나지 않아야 한다. 그 건물의 그 대화 방
  -- (room_id — 없으면 방 이름이 건물의 방 하나에만 맞을 때 그 방) 또는 대화 방 이름(전체 · 마지막 토막)과 같은 확인 필요 줄.
  if p_reason = 'staff_conversation' then
    select g.room_id, g.property_id
    into v_conv
    from public.guest_conversations g
    where g.organization_id = p_organization_id and g.id = p_conversation_id;
    if not found
       or p_building_id is null
       or not exists (select 1 from public.buildings b where b.id = p_building_id and b.organization_id = p_organization_id) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    select public.access_code_label_key(g.room_label) into v_conv_key
    from public.guest_conversations g
    where g.organization_id = p_organization_id and g.id = p_conversation_id;
    if v_conv.room_id is not null then
      select p.building_id into v_linked_building
      from public.rooms r join public.properties p on p.id = r.property_id and p.organization_id = r.organization_id
      where r.id = v_conv.room_id and r.organization_id = p_organization_id;
    elsif v_conv.property_id is not null then
      select p.building_id into v_linked_building
      from public.properties p
      where p.id = v_conv.property_id and p.organization_id = p_organization_id;
    end if;
    if v_linked_building is not null and v_linked_building <> p_building_id then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    if exists (
      select 1
      from public.access_codes c
      where c.organization_id = p_organization_id and c.id = any (p_code_ids)
        and not (
          c.building_id = p_building_id
          and (
            (c.needs_review and v_conv_key <> ''
              and public.access_code_label_key(c.source_label) in (v_conv_key, pg_catalog.regexp_replace(v_conv_key, '^.* ', '')))
            or (c.room_id is not null and v_conv.room_id is not null and c.room_id = v_conv.room_id)
            or (
              c.room_id is not null and v_conv.room_id is null and v_conv_key <> ''
              and 1 = (
                select count(*) from public.rooms r
                join public.properties p on p.id = r.property_id and p.organization_id = r.organization_id
                where r.organization_id = p_organization_id and p.building_id = c.building_id
                  and public.access_code_label_key(v_conv_key) in (
                      public.access_code_label_key(r.name), public.access_code_label_key(r.room_label),
                      pg_catalog.regexp_replace(public.access_code_label_key(r.room_label), '^.* ', '')
                    )
              )
              and exists (
                select 1 from public.rooms r
                where r.id = c.room_id and r.organization_id = p_organization_id
                  and public.access_code_label_key(v_conv_key) in (
                      public.access_code_label_key(r.name), public.access_code_label_key(r.room_label),
                      pg_catalog.regexp_replace(public.access_code_label_key(r.room_label), '^.* ', '')
                    )
              )
            )
          )
        )
    ) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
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

comment on function public.reveal_access_codes(uuid, uuid[], text, uuid, uuid, uuid) is
  'The only read path for access-code values: org check → permission (staff_view: guest_messages.view + manage/property_info.edit · staff_duty: assigned today · staff_calendar: active member · staff_conversation: view + manage/property_info.edit, that conversation''s room in p_building_id) → audit row → values. Other orgs'' ids return nothing. service_role only — never log the result.';
revoke all on function public.reveal_access_codes(uuid, uuid[], text, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.reveal_access_codes(uuid, uuid[], text, uuid, uuid, uuid) to service_role;

-- ── 2) 옛 칸 → 저장소 ─────────────────────────────────────────────────────────────
-- 시작 때 이미 방 entry 줄(방 줄 · 확인 필요 줄)이 있던 건물 — E0 가 옮긴 건물. 공용 줄만 있으면 아님.
drop table if exists pg_temp.e0g_seeded_buildings;
create temp table e0g_seeded_buildings on commit drop as
select distinct c.organization_id, c.building_id
from public.access_codes c
where c.kind = 'entry' and c.audience = 'guest' and (c.room_id is not null or c.needs_review);

do $$
declare
  e record;
  v_room uuid;
  v_matches integer;
  v_id uuid;
  v_ex_id uuid;
  v_ex_secret uuid;
  v_ex_updated_by uuid;
begin
  for e in
    select poi.organization_id, b.id as building_id,
           pg_catalog.btrim(pg_catalog.regexp_replace(coalesce(x.item ->> 'roomLabel', ''),
             '[' || pg_catalog.chr(32) || pg_catalog.chr(9) || pg_catalog.chr(10) || pg_catalog.chr(11) || pg_catalog.chr(12) || pg_catalog.chr(13)
                 || pg_catalog.chr(160) || pg_catalog.chr(12288) || ']+', ' ', 'g')) as label,
           btrim(coalesce(x.item ->> 'code', '')) as code,
           exists (select 1 from e0g_seeded_buildings s where s.organization_id = poi.organization_id and s.building_id = b.id) as seeded
    from public.property_operation_infos poi
    join public.buildings b on b.organization_id = poi.organization_id and b.canonical_name = poi.canonical_name
    cross join lateral jsonb_array_elements(case when jsonb_typeof(poi.room_access) = 'array' then poi.room_access else '[]'::jsonb end) x(item)
    where jsonb_typeof(x.item) = 'object'
  loop
    if e.code = '' or e.label = '' or char_length(e.code) > 200 then
      continue;
    end if;
    select count(*), min(r.id::text)::uuid into v_matches, v_room
    from public.rooms r
    join public.properties p on p.id = r.property_id and p.organization_id = r.organization_id
    where r.organization_id = e.organization_id
      and p.building_id = e.building_id
      and public.access_code_label_key(e.label) in (
                      public.access_code_label_key(r.name), public.access_code_label_key(r.room_label),
                      pg_catalog.regexp_replace(public.access_code_label_key(r.room_label), '^.* ', '')
                    );

    v_ex_id := null;
    v_ex_secret := null;
    v_ex_updated_by := null;
    if v_matches = 1 then
      select c.id, c.vault_secret_id, c.updated_by into v_ex_id, v_ex_secret, v_ex_updated_by
      from public.access_codes c
      where c.organization_id = e.organization_id and c.room_id = v_room and c.kind = 'entry' and c.audience = 'guest';
    end if;
    if v_ex_id is null then
      select c.id, c.vault_secret_id, c.updated_by into v_ex_id, v_ex_secret, v_ex_updated_by
      from public.access_codes c
      where c.organization_id = e.organization_id and c.building_id = e.building_id and c.needs_review
        and public.access_code_label_key(c.source_label) = public.access_code_label_key(left(e.label, 120)) and c.kind = 'entry' and c.audience = 'guest'
      order by c.created_at, c.id
      limit 1;
    end if;

    if v_ex_id is not null then
      -- 지식베이스에서 고친 줄(updated_by 있음)은 건드리지 않는다. 옮긴 그대로인 줄만 캘린더의 마지막 값으로.
      if v_ex_updated_by is null and v_ex_secret is not null
         and exists (select 1 from vault.decrypted_secrets ds
                     where ds.id = v_ex_secret and ds.decrypted_secret is distinct from e.code) then
        perform vault.update_secret(v_ex_secret, e.code);
        update public.access_codes c
        set last2 = case when char_length(e.code) >= 4 then right(e.code, 2) else null end
        where c.id = v_ex_id;
      end if;
      continue;
    end if;

    -- 옮긴 건물에서 방에 정확히 맞는데 그 방 줄이 없음 = 지식베이스에서 지운 것. 확인 필요 줄로도 되살리지 않는다.
    if e.seeded and v_matches = 1 then
      continue;
    end if;
    -- 옮긴 건물의 방에 안 맞는 라벨: 같은 값이 방 줄 · 확인 필요 줄에 있으면 건너뛰고, 없으면 확인 필요 줄로만(채우기 · 자동 안내엔 안 쓰임).
    if e.seeded and exists (
      select 1 from public.access_codes c
      join vault.decrypted_secrets ds on ds.id = c.vault_secret_id
      where c.organization_id = e.organization_id and c.building_id = e.building_id and c.kind = 'entry' and c.audience = 'guest'
        and (c.room_id is not null or c.needs_review) and ds.decrypted_secret = e.code
    ) then
      continue;
    end if;

    v_id := gen_random_uuid();
    if v_matches = 1 then
      insert into public.access_codes (id, organization_id, building_id, room_id, kind, audience)
      values (v_id, e.organization_id, e.building_id, v_room, 'entry', 'guest');
    else
      insert into public.access_codes (id, organization_id, building_id, room_id, kind, audience, needs_review, source_label)
      values (v_id, e.organization_id, e.building_id, null, 'entry', 'guest', true, left(e.label, 120));
    end if;
    update public.access_codes c
    set vault_secret_id = vault.create_secret(e.code, 'access_code:' || v_id::text, 'Foldy access code'),
        last2 = case when char_length(e.code) >= 4 then right(e.code, 2) else null end
    where c.id = v_id;
  end loop;
end $$;

drop table e0g_seeded_buildings;

-- ── 3) 비우기 + 다시 못 쓰게 ─────────────────────────────────────────────────────────
-- updated_at · staff_info_saved 를 바꾸지 않게 이 update 동안만 touch 트리거를 끈다(머리말 3).
alter table public.property_operation_infos disable trigger property_operation_infos_touch;
update public.property_operation_infos
set room_access = '[]'::jsonb
where room_access is distinct from '[]'::jsonb;
alter table public.property_operation_infos enable trigger property_operation_infos_touch;

alter table public.property_operation_infos drop constraint if exists property_operation_infos_room_access_empty;
alter table public.property_operation_infos add constraint property_operation_infos_room_access_empty
  check (room_access = '[]'::jsonb);

comment on column public.property_operation_infos.room_access is
  'Retired (E0g, 51a §10-9). Always []: room access codes live in access_codes (Vault). Kept only so older app builds can still select it.';

commit;
