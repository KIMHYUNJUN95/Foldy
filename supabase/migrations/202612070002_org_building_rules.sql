-- 회사마다 건물 · 방 규칙 — 판매 캘린더의 코드에 박혀 있던 우리 회사 규칙 셋을 데이터로 옮긴다(2026-12-07).
-- 설계: docs/engineering/17-appendix/17c-0D.md §2-2 · §2-4, docs/product/33-calendar-write-features.md 「회사별 건물 · 방 규칙」.
--
-- 1) properties.exclude_from_urgent_vacant — 「임박 빈방」 기본 선택에서 뺄 건물(예전 코드: URGENT_VACANT_EXCLUDED_PROPERTIES).
-- 2) properties.exclude_from_sales_total   — 매출 요약 · 매출 화면 합계에서 기본으로 뺄 건물(예전 코드: SALES_SUMMARY_DEFAULT_EXCLUDED).
-- 3) rooms.is_large                        — 「큰방 위쪽 정렬」 대상 방(예전 코드: OPS_LARGE_ROOMS_BY_PROPERTY). 0-D 계획의 칸 이름 그대로.
--
-- 모두 not null default false — 새 회사는 아무 규칙도 없이 시작한다. 회사 이름 · 시드 데이터는 여기 넣지 않는다
-- (우리 회사 값은 따로 한 번 돌리는 시드 SQL 로 넣는다).
-- Postgres 11+ 는 상수 default 로 칸을 더할 때 표를 다시 쓰지 않는다(잠금 짧음).
--
-- 권한: 새 정책 없음. 기존 RLS 그대로 — 읽기 = 조직 구성원, 쓰기 = 플랫폼 운영자 + `property_room_manage` 덮어쓰기
-- 권한자(202607130004 「override can manage properties/rooms」 — 이 칸도 직접 바꿀 수 있다). 앱의 쓰기는
-- 설정 › 판매 캘린더 서버 액션이 ops_calendar.write 를 확인한 뒤 서비스 키 + organization_id 거름으로 한다.
-- 표 단위 grant(202605240001)라 새 칸도 authenticated 가 읽는다.
--
-- 적용 순서: 이 마이그레이션 → 우리 회사 시드 → 앱 배포. 앱이 먼저 나가면 판매 캘린더가 칸을 못 읽어 규칙 없이 그린다
-- (임박 빈방에 사노가 섞이고 합계에 오쿠보B · 사노가 들어간다 — 읽기는 실패를 기록하고 규칙 없음으로 계속한다).
--
-- 되돌리기(rollback) — 앱을 먼저 되돌린다.
--   alter table public.rooms drop column if exists is_large;
--   alter table public.properties drop column if exists exclude_from_sales_total, drop column if exists exclude_from_urgent_vacant;
--
-- 재실행 안전: add column if not exists.

begin;

set local lock_timeout = '5s';

alter table public.properties
  add column if not exists exclude_from_urgent_vacant boolean not null default false,
  add column if not exists exclude_from_sales_total boolean not null default false;

alter table public.rooms
  add column if not exists is_large boolean not null default false;

comment on column public.properties.exclude_from_urgent_vacant is
  '판매 캘린더 「임박 빈방」 기본 선택에서 이 건물을 뺀다. 회사마다 설정 › 판매 캘린더에서 바꾼다. 0-D 에서 buildings 로 옮긴다(17c §2-2).';
comment on column public.properties.exclude_from_sales_total is
  '매출 요약 · 매출 화면 합계에서 이 건물을 기본으로 뺀다(사용자가 다시 넣을 수 있다). 0-D 에서 buildings 로 옮긴다(17c §2-2).';
comment on column public.rooms.is_large is
  '큰방 — 판매 캘린더 「큰방 위쪽 정렬」에서 건물 안 위로 모은다. 한 캘린더 행 뒤 유닛 중 하나라도 큰방이면 그 행이 큰방이다.';

commit;
