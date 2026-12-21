-- 0-D ⑤ S3-1 — 건물 칸 더하기(셀프 체크인): 체크인 앱에 박혀 있던 우리 회사(고객 1번) 건물 규칙을 회사 데이터로 옮길 자리(2026-12-21).
-- 계획: docs/planning/22-pms-productization-workflow.md 「0-D ⑤」 묶음 S3 · 결정 ◆1 · ◆6(2026-12-21 바꿈) ·
--       docs/planning/01-decision-log.md 「S3 결정 4개」.
--
-- 이 파일은 **스키마만** 바꾼다. 회사 이름 · 건물 이름 · 조직 id · slug 는 넣지 않는다(CLAUDE.md 규칙 11, 202701210101 과 같은 관례).
-- 우리 회사 값은 시드 스크립트 `scripts/dev/generate-buildings-seed.ts` 가 만든 SQL(조직 조건 + 건물 키로 UPDATE)로 따로 넣는다
-- (사용자 허락 뒤). 출입 번호 · 비밀번호 칸은 없다. 체크인 앱이 이 칸을 읽는 것은 S3-2 다(이 파일만으로는 동작이 바뀌지 않는다).
--
-- public.buildings 에 더하는 칸:
--   * guest_link_id text not null default <무작위 10자>
--       손님 체크인 주소 `/p/<guest_link_id>` 의 id(결정 ◆1). **모든 회사를 통틀어 겹치지 않는다**(유일 인덱스) — 주소에 회사가
--       없어도 건물 하나로 풀린다. 소문자 · 숫자로 시작, 소문자 · 숫자 · `_` · `-`, 3~40자.
--       기본값 = gen_random_uuid() 16진수 앞 10자(40비트). 이미 있는 줄도 이 마이그레이션에서 줄마다 다른 무작위 id 를 받는다.
--       건물 키(building_key)와 달리 **바꿀 수 있다** — 다시 만들기 = 이 칸 UPDATE 하나(옛 주소는 그때부터 안 열린다).
--       옮겨 올 코드: apps/checkin building-key.ts BUILDING_KEYS · app/p/[building] · api/guest/claim 의 고정 키 검사.
--   * whole_unit boolean not null default false
--       건물 하나를 통째로 빌려 주는 숙소(독채). 손님에게 방 번호 대신 건물 이름을 보여 준다.
--       옮겨 올 코드: apps/checkin kiosk/rooms.ts 의 건물 키 접두어 분기.
--   * room_label_aliases jsonb not null default '{}'
--       방 이름 예외 목록: 예약의 방 이름(원래 글자) → 손님에게 보일 방 번호. 예 {"R2_B": "2"}. 공통 규칙으로 안 풀리는 방만 적는다.
--       객체 · 값은 1~40자 글자 · 키 1~80자 · 200개까지. (S8 에서 방마다 「손님에게 보일 방 번호」 칸으로 옮긴다.)
--       옮겨 올 코드: apps/checkin kiosk/rooms.ts 의 방 하나짜리 예외.
--   * extra_names jsonb not null default '{}'
--       name_ko / name_ja / name_en 밖 언어의 건물 이름(결정 ◆6). 예 {"zh-Hans": "…"}. 그 언어가 없으면 영어 이름.
--       객체 · 키는 언어 태그 모양(`zh-Hans`, `fr`, `pt-BR`) · ko / ja / en 은 못 넣는다(전용 칸이 있다) · 값은 빈 글자가 아닌
--       1~120자 글자 · 20개까지. 손님 언어가 늘어도 마이그레이션이 필요 없다.
--       옮겨 올 코드: apps/checkin i18n 사전의 건물 이름 묶음.
--
-- 권한: 바꾸지 않는다. buildings 는 표 단위 GRANT(authenticated = SELECT 만 · service_role = 모두 · anon 없음)와
--   select 정책 하나(buildings_select_members — 그 회사 활성 구성원)뿐이고 칸 단위 GRANT 가 없다 → 새 칸도 같은 규칙을 따른다.
--   쓰기는 여전히 서버(서비스 키 + organization_id 거름)만. 손님(anon)은 이 표를 못 읽는다 — 체크인 앱 서버가 서비스 키로
--   guest_link_id 한 줄을 찾는다(S3-2).
--   유일 인덱스가 모든 회사에 걸쳐 있으므로 「이미 쓰는 id」 오류로 다른 회사에 그 id 가 있다는 것은 알 수 있다(값 · 회사는 모른다).
--   주소 자체가 손님에게 공개하는 값이라 받아들인다. 쓰는 쪽은 unique_violation(23505)을 「다른 id 를 고르세요」로 답한다.
--
-- 잠금: guest_link_id 는 줄마다 다른 기본값(volatile)이라 표를 한 번 다시 쓴다(ACCESS EXCLUSIVE). 표가 작아(회사 × 건물) 순간이다.
--   UPDATE 로 채우지 않는 이유: 다시 쓰기는 트리거를 건드리지 않아 updated_at 이 그대로 남는다. lock_timeout 5초.
--   무작위 id 가 겹치면(40비트 — 사실상 없음) 유일 인덱스 만들기가 실패하고 전체가 되돌아간다 → 다시 돌리면 된다.
--
-- 적용 순서(운영): 202701210101 → 이 마이그레이션 → 체크인 칸 시드 SQL(사용자 허락 뒤) → (그 뒤) S3-3 배포.
--   S3-3 = 체크인 앱이 주소 /p/<guest_link_id> 로 건물을 찾는 배포. 시드 전에 나가면 옛 주소가 끊긴다.
--   메인 앱이 먼저 나가도 건물 카탈로그는 옛 칸만으로 다시 읽는다(catalog.ts 42703 대비 — 새 칸은 기본값, 링크 id 는 null = 모름).
--
-- 되돌리기(rollback) — 이 칸을 읽는 앱(S3-2)을 먼저 되돌린다. 넣어 둔 값 · 손님 링크 id 가 사라진다:
--   drop index if exists public.buildings_guest_link_id_key;
--   alter table public.buildings
--     drop column if exists guest_link_id,
--     drop column if exists whole_unit,
--     drop column if exists room_label_aliases,
--     drop column if exists extra_names;      -- 칸에 걸린 check 제약은 같이 지워진다
--
-- 재실행 안전: add column if not exists(이미 있는 id 를 다시 만들지 않는다) · create unique index if not exists ·
--   drop constraint if exists 뒤 다시.
--
-- 확인(읽기만):
--   select column_name, data_type, is_nullable, column_default from information_schema.columns
--    where table_schema = 'public' and table_name = 'buildings'
--      and column_name in ('guest_link_id','whole_unit','room_label_aliases','extra_names');
--   select count(*), count(distinct guest_link_id) from public.buildings;        -- 두 수가 같다
--   select count(*) from public.buildings where guest_link_id !~ '^[0-9a-f]{10}$'; -- 시드 전 0
--   select grantee, privilege_type from information_schema.role_table_grants where table_name = 'buildings' order by 1, 2;
--   -- 기대: authenticated = SELECT 만, service_role = 모두, anon 없음(바뀌지 않음).
--   select count(*) from information_schema.column_privileges where table_name = 'buildings' and grantee = 'anon';   -- 0

begin;

set local lock_timeout = '5s';

alter table public.buildings
  add column if not exists guest_link_id text not null default substr(replace(gen_random_uuid()::text, '-', ''), 1, 10),
  add column if not exists whole_unit boolean not null default false,
  add column if not exists room_label_aliases jsonb not null default '{}'::jsonb,
  add column if not exists extra_names jsonb not null default '{}'::jsonb;

-- 모든 회사를 통틀어 하나(회사 조건 없음). 소문자만 받으므로 대소문자 접기는 필요 없다.
create unique index if not exists buildings_guest_link_id_key on public.buildings (guest_link_id);

alter table public.buildings drop constraint if exists buildings_guest_link_id_format;
alter table public.buildings
  add constraint buildings_guest_link_id_format
  check (guest_link_id ~ '^[a-z0-9][a-z0-9_-]{2,39}$');

-- 방 이름 예외: 객체 · 200개까지 · 키 1~80자 · 값은 1~40자 글자(숫자 · null · 객체 · 빈 글자 안 됨). 키 · 값 앞뒤 공백 안 됨.
-- 객체가 아니면 jsonpath 함수를 부르지 않는다(case — AND 의 평가 순서에 기대지 않는다).
alter table public.buildings drop constraint if exists buildings_room_label_aliases_shape;
alter table public.buildings
  add constraint buildings_room_label_aliases_shape
  check (
    case
      when jsonb_typeof(room_label_aliases) = 'object' then
        jsonb_array_length(jsonb_path_query_array(room_label_aliases, '$.keyvalue()')) <= 200
        and not jsonb_path_exists(
          room_label_aliases,
          '$.keyvalue() ? (!(@.key like_regex "^[^[:space:]](.{0,78}[^[:space:]])?$") || @.value.type() != "string" || !(@.value like_regex "^[^[:space:]](.{0,38}[^[:space:]])?$"))'
        )
      else false
    end
  );

-- 추가 언어 이름: 객체 · 20개까지 · 키는 언어 태그 모양(ko / ja / en 과 그 지역 갈래 en-US 등은 제외 — 전용 칸이 있다) ·
-- 값은 1~120자 글자, 앞뒤 공백 안 됨(빈 글자 · 공백뿐인 글자도 안 됨).
alter table public.buildings drop constraint if exists buildings_extra_names_shape;
alter table public.buildings
  add constraint buildings_extra_names_shape
  check (
    case
      when jsonb_typeof(extra_names) = 'object' then
        jsonb_array_length(jsonb_path_query_array(extra_names, '$.keyvalue()')) <= 20
        and not jsonb_path_exists(
          extra_names,
          '$.keyvalue() ? (!(@.key like_regex "^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$") || @.key like_regex "^(ko|ja|en)(-|$)" || @.value.type() != "string" || !(@.value like_regex "^[^[:space:]](.{0,118}[^[:space:]])?$"))'
        )
      else false
    end
  );

comment on column public.buildings.guest_link_id is
  'Guest check-in link id (/p/<id>). Globally unique (across every tenant). Random by default; can be regenerated with an update.';
comment on column public.buildings.whole_unit is
  'The building is rented as one unit: guests see the building name instead of a room number. Default false.';
comment on column public.buildings.room_label_aliases is
  'Room label exceptions: raw reservation room label -> room number shown to guests. Empty object = none.';
comment on column public.buildings.extra_names is
  'Building names in languages other than ko / ja / en, keyed by locale tag (e.g. zh-Hans). Missing language falls back to name_en.';

commit;
