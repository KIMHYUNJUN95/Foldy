-- 0-J J3e 되돌리기 — **사고 때만**, 사용자 확인 뒤 SQL 편집기에서 한 번에(한 거래). 문서 07 「0-J J3e」 · 17f §5 J3e.
-- 202612160101_j3e_work_conditions.sql 을 되돌린다:
--   memberships 의 소속 지점(home_site_id · 외래 키 · 색인 · 바꾸기 막기 트리거 · 함수)을 빼고,
--   work_conditions 표(정책 · 색인 포함)를 지우고, attendance_sites 의 unique (organization_id, id) 를 뺀다.
-- 순서: 앱을 먼저 되돌린다(Vercel 이전 배포 — 예전 앱은 역할로 기본값을 정한다) → 이 스크립트. 새 앱만 남은 채로 표 · 칸을 지우면
--   근무 조건 · 소속 지점을 읽다 실패해 청소 배정 화면이 오류를 낸다(읽기 실패는 숨기지 않는다).
-- 마이그레이션은 채우기를 하지 않으므로(사용자 결정 2026-12-10) 되돌릴 데이터 변경이 없다. 배포 뒤 어드민이 넣은
--   근무 조건 · 소속 지점은 이 스크립트로 사라진다(사람별 시각 cleaning_staff_profiles.default_start_time 은 그대로 남는다).
-- 몇 번 돌려도 같다(if exists). 로컬 시험: 끝의 commit 을 rollback 으로 바꿔 돌리거나, 그대로 돌린 뒤 마이그레이션을 다시 적용한다.

begin;
set local lock_timeout = '5s';

drop trigger if exists memberships_guard_home_site on public.memberships;
drop function if exists public.memberships_guard_home_site();
drop index if exists public.memberships_home_site_idx;
alter table public.memberships drop constraint if exists memberships_home_site_same_org_fkey;
alter table public.memberships drop column if exists home_site_id;

drop table if exists public.work_conditions;

alter table public.attendance_sites
  drop constraint if exists attendance_sites_organization_id_id_key;

commit;
