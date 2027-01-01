-- 전화번호 중복 허용 — profiles_phone_number_unique 를 없앤다(사용자 결정 2027-01-02).
--
-- 지금까지: 살아 있는 계정(deleted_at is null) 전체에서 phone_number 하나만(202606180004 → 202606240006).
-- 문제:
--   1. 회사 경계를 넘는 규칙이다. 누가 번호를 잘못 넣으면 다른 회사 직원의 가입 · 번호 수정이 막히고, 그 회사 관리자는 풀 수 없다.
--   2. 「이미 등록된 번호」 오류로 어떤 번호가 가입돼 있는지 알아낼 수 있다.
--   3. 글자 그대로 비교해서 하이픈 · 빈칸이 다르면 어차피 통과한다 — 막는 효과가 없다.
-- 전화번호는 연락처일 뿐이다. 로그인 · 직원 찾기 · 초대 · 채용 연결 어디에서도 열쇠로 쓰지 않는다
-- (phone_number 로 거르는 조회 · on conflict 없음 — 그래서 일반 색인도 만들지 않는다).
--
-- 적용 순서: 앱과 상관없이 먼저 적용해도 된다(권장 = DB 먼저). 옛 앱의 「전화번호 중복」 분기는 그냥 더는 타지 않는다.
--   앱이 먼저 배포된 사이에는 중복 번호 저장이 「프로필 저장 실패」(profile_failed)로 나온다 — 데이터는 안전하지만 이유를 알 수 없다.
-- 적용 뒤 확인:
--   select count(*) from pg_indexes where schemaname = 'public' and indexname = 'profiles_phone_number_unique';   → 0
-- 되돌리기(앱의 phone_duplicate 안내도 함께 되살려야 한다):
--   create unique index profiles_phone_number_unique on public.profiles (phone_number) where deleted_at is null;
--   그사이 같은 번호를 쓰는 계정이 하나라도 생겼으면 이 문장은 실패한다(23505). 먼저 아래로 찾아 정리해야 한다.
--     select phone_number, count(*) from public.profiles where deleted_at is null group by 1 having count(*) > 1;

begin;

set local lock_timeout = '5s';

drop index if exists public.profiles_phone_number_unique;

commit;
