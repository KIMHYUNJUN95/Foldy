-- 0-D ⑤ S2 — 건물 칸 더하기: 코드에 박혀 있던 우리 회사(고객 1번) 건물 규칙을 회사 데이터로 옮길 자리(2026-12-21).
-- 계획: docs/planning/22-pms-productization-workflow.md 「0-D ⑤」 묶음 S2 · 결정 ◆3 ~ ◆6(2026-12-21 사용자 확정).
--
-- 이 파일은 **스키마만** 바꾼다. 회사 이름 · 건물 이름 · 조직 id · slug 는 넣지 않는다(CLAUDE.md 규칙 11, 202612080001 과 같은 관례).
-- 우리 회사 값은 시드 스크립트 `scripts/dev/generate-buildings-seed.ts` 가 만든 SQL(조직 조건 + 건물 키로 UPDATE)로 따로 넣는다
-- (사용자 허락 뒤). 출입 번호 · 비밀번호 칸은 없다.
--
-- public.buildings 에 더하는 칸(있는 줄은 모두 기본값 = 「규칙 없음」 → 지금 화면 · 계산이 그대로):
--   * operational_excluded boolean not null default false
--       현장 운영에서 빼는 건물 — 청소 · 세팅 명단, 현장 화면, 캘린더, 체크인 · 리뷰 동기화에서 빠진다. 예약 · 매출은 그대로다.
--       (지금 isExcludedOperationalProperty 가 쓰이는 범위와 같다.)
--       옮겨 올 코드: room-label-normalization.ts isExcludedOperationalProperty · apps/checkin sync/plan.ts EXCLUDED_PROPERTY_KEYS.
--   * checkin_enabled boolean not null default false
--       셀프 체크인을 쓰는 건물. 옮겨 올 코드: apps/checkin building-key.ts 의 고정 키 목록(S3).
--   * room_code_style text not null default 'raw'  — 자동 알림 방 코드를 만드는 방식:
--       'raw'         방 이름 그대로(접두어를 쓰지 않는다)
--       'digits'      접두어 + 방 이름의 숫자 전부   (접두어가 비면 숫자만)
--       'first_digit' 접두어 + 방 이름의 첫 숫자 하나 (접두어가 비면 첫 숫자만)
--     room_code_prefix text  — 위 방식의 접두어. 영문 · 숫자 1~8자, null = 접두어 없음.
--       옮겨 올 코드: automation/data.ts cleaningRoomCode(S4). 방식이 넷이 아니라 셋인 이유: 「숫자만」은 'digits' + 접두어 없음과 같다.
--   * payroll_summary_code text — 급여 내보내기의 건물 코드(결정 ◆3: 건물당 하나). 영문 · 숫자 1~8자, null = 방 이름 그대로.
--       옮겨 올 코드: attendance-user-payroll-export.ts CLEANING_EXPORT_RULES(S4). 방 코드 접두어와 다른 값일 수 있어 칸을 나눈다.
--   * name_aliases text[] not null default '{}' — 이 건물을 가리키는 다른 표기(이름 맞추기용, S5). 50개까지 · 빈 값 없음.
--
-- 더하지 않는 것(결정대로):
--   * 알림용 짧은 이름(◆4) — name_ko/ja/en 을 쓴다. 지금 알림 이름은 메시지 종류 · 언어마다 달라 칸 하나로 못 옮긴다(S4 에서 정한다).
--   * 순서(◆5) — 이미 있는 sort_order 하나로. 새 칸 없음.
--   * 중국어 이름(◆6) — 칸을 만들지 않는다(비면 영어 이름).
--
-- 권한: 바꾸지 않는다. buildings 는 표 단위 GRANT(authenticated = SELECT 만 · service_role = 모두 · anon 없음)와
--   select 정책 하나(buildings_select_members — 그 회사 활성 구성원)뿐이고 칸 단위 GRANT 가 없다 → 새 칸도 같은 규칙을 따른다.
--   쓰기는 여전히 서버 액션(서비스 키 + organization_id 거름 + property_info.edit)만.
--
-- 잠금: 상수 기본값 칸 추가는 표를 다시 쓰지 않는다(PG 11+). check 제약은 작은 표(회사 × 건물)를 한 번 훑는다. lock_timeout 5초.
--
-- 적용 순서: 이 마이그레이션 → (사용자 허락 뒤) 우리 회사 시드 SQL → 앱 배포.
--   앱이 먼저 나가도 건물 카탈로그는 옛 칸만으로 다시 읽는다(catalog.ts 42703 대비). 설정 › 숙소 정보 화면은 이 마이그레이션이 필요하다.
--
-- 되돌리기(rollback) — 앱을 먼저 되돌린다(새 칸을 읽는 화면 · 저장이 실패한다). 설정에서 넣은 값도 사라진다:
--   alter table public.buildings
--     drop column if exists operational_excluded,
--     drop column if exists checkin_enabled,
--     drop column if exists room_code_style,
--     drop column if exists room_code_prefix,
--     drop column if exists payroll_summary_code,
--     drop column if exists name_aliases;      -- 칸에 걸린 check 제약은 같이 지워진다
--
-- 재실행 안전: add column if not exists · drop constraint if exists 뒤 다시.
--
-- 확인(읽기만):
--   select column_name, data_type, is_nullable, column_default from information_schema.columns
--    where table_schema = 'public' and table_name = 'buildings'
--      and column_name in ('operational_excluded','checkin_enabled','room_code_style','room_code_prefix','payroll_summary_code','name_aliases');
--   select grantee, privilege_type from information_schema.role_table_grants where table_name = 'buildings' order by 1, 2;
--   -- 기대: authenticated = SELECT 만, service_role = 모두, anon 없음(바뀌지 않음).
--   select count(*) from information_schema.column_privileges where table_name = 'buildings' and grantee = 'anon';   -- 0

begin;

set local lock_timeout = '5s';

alter table public.buildings
  add column if not exists operational_excluded boolean not null default false,
  add column if not exists checkin_enabled boolean not null default false,
  add column if not exists room_code_style text not null default 'raw',
  add column if not exists room_code_prefix text,
  add column if not exists payroll_summary_code text,
  add column if not exists name_aliases text[] not null default '{}'::text[];

alter table public.buildings drop constraint if exists buildings_room_code_style_known;
alter table public.buildings
  add constraint buildings_room_code_style_known
  check (room_code_style in ('raw', 'digits', 'first_digit'));

alter table public.buildings drop constraint if exists buildings_room_code_prefix_format;
alter table public.buildings
  add constraint buildings_room_code_prefix_format
  check (room_code_prefix is null or room_code_prefix ~ '^[A-Za-z0-9]{1,8}$');

alter table public.buildings drop constraint if exists buildings_payroll_summary_code_format;
alter table public.buildings
  add constraint buildings_payroll_summary_code_format
  check (payroll_summary_code is null or payroll_summary_code ~ '^[A-Za-z0-9]{1,8}$');

-- 별칭: 50개까지 · null 원소 없음 · 빈 글자 없음 · 전체 글자 수 6000 이하(하나 120자 × 50).
alter table public.buildings drop constraint if exists buildings_name_aliases_shape;
alter table public.buildings
  add constraint buildings_name_aliases_shape
  check (
    cardinality(name_aliases) <= 50
    and array_position(name_aliases, null) is null
    and array_position(name_aliases, '') is null
    and char_length(array_to_string(name_aliases, '')) <= 6000
  );

comment on column public.buildings.operational_excluded is
  'Out of field operations: left out of cleaning and setup rosters, field screens, calendars, and check-in / review sync. Reservations and revenue are unchanged. Default false.';
comment on column public.buildings.checkin_enabled is
  'Self check-in is used for this building. Default false (each company turns it on per building).';
comment on column public.buildings.room_code_style is
  'Room code style in automated messages: raw (room name as is), digits (prefix + all digits), first_digit (prefix + first digit). Default raw.';
comment on column public.buildings.room_code_prefix is
  'Room code prefix (1-8 letters or digits). null = no prefix. Unused when room_code_style is raw.';
comment on column public.buildings.payroll_summary_code is
  'Building code in payroll exports (one per building, 1-8 letters or digits). null = keep the room name.';
comment on column public.buildings.name_aliases is
  'Other spellings that point to this building (for name matching). Up to 50. Empty array = none.';

commit;
