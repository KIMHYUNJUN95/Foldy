-- 직원 앱 Google 로그인(`POST /api/app/v1/auth/google`)의 IP 한도 — 시도 종류 `app_google_login` 을 더한다.
-- 설계: docs/planning/23a-rn-r2-design.md §4-2 · docs/engineering/05-rls-permissions.md 「로그인 잠금 · 시도 제한」.
--
-- 표 · 함수 · 권한은 그대로다(`take_rate_limit` 은 service_role 만 실행). 바뀌는 것은 `auth_attempts.action` 의 check 제약 하나.
--
-- 제약을 **지금 들어 있는 종류 + 아래 기본 목록 + 새 종류**로 다시 만든다. 목록을 고정해 다시 쓰지 않는 이유: 다른 마이그레이션
-- (202702060101 `webhook_test` 등)이 먼저 더한 종류를 이 파일이 지우면 그 한도의 insert 가 막혀 한도가 조용히 빠진다(fail open).
-- 그래서 순서가 달라도 · 다시 돌려도 기존 종류는 남는다.
--
-- 주의(반대 방향): 제약을 고정 목록으로 다시 쓰는 마이그레이션(202612020005 · 202702060101 웹훅)은 이 파일보다 **먼저** 적용한다.
-- 이 파일 뒤에 그것을 적용하거나 다시 돌리면:
--   · `app_google_login` 줄이 표에 **있으면** — 그 마이그레이션이 check 제약 위반으로 실패하고 통째로 되돌아간다.
--     (그 직전에 `app_google_login` 줄을 지우고 → 그 마이그레이션 적용 → 이 파일을 다시 실행. 운영 데이터 삭제는 사용자 허락이 따로 필요하다.)
--   · 줄이 **없으면** — 오류 없이 `app_google_login` 만 빠져 한도가 조용히 꺼진다. 이 파일을 한 번 더 돌린다.
-- 절차: docs/engineering/07-environment-setup.md 「직원 앱 Google 로그인」.
--
-- 코드가 먼저 배포돼도 로그인은 된다: 제약에 걸려 `take_rate_limit` 이 오류를 내면 서버는 통과시킨다(한도만 없는 상태).

set lock_timeout = '5s';

do $migration$
declare
  v_current text[] := '{}';
  v_actions text[];
  v_list text;
begin
  -- 지금 제약이 허용하는 종류(없으면 빈 목록).
  select coalesce(array_agg(m[1]), '{}')
    into v_current
    from pg_constraint c
    cross join lateral regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') as m
   where c.conrelid = 'public.auth_attempts'::regclass
     and c.conname = 'auth_attempts_action_check';

  select array_agg(distinct a order by a)
    into v_actions
    from unnest(
      v_current
      || array[
        'sign_in', 'sign_up', 'resend_signup', 'password_reset', 'invite', 'recruit', 'client_error', 'lock_notice',
        'app_google_login'
      ]
    ) as a;

  select string_agg(quote_literal(a), ', ') into v_list from unnest(v_actions) as a;

  alter table public.auth_attempts drop constraint if exists auth_attempts_action_check;
  execute format('alter table public.auth_attempts add constraint auth_attempts_action_check check (action in (%s))', v_list);
end
$migration$;

reset lock_timeout;
