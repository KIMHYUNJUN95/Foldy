-- 0-G G3 5/5 — 하는 일과 안 맞게 된 정책 이름만 바꾼다 (2026-12-10). 식 · 역할 · 명령은 그대로.
-- 근거: docs/engineering/17-appendix/17e-0G.md §4 — G2 에서 운영자 갈래가 빠지고 G3 에서 비상 접근 갈래가 붙은 SELECT 정책 3개.
--   「…: active members or platform admins can read」 → 「…: members or break-glass can read」(이름 63자 한도)
-- KEEP 6(beds24_sync_locks 2 · organizations 2 · platform_admins 2)은 이름이 하는 일과 맞아 그대로 둔다.
-- 다시 돌려도 같다(옛 이름이 있을 때만 바꿈). 되돌리기: 새 마이그레이션에서 이름을 거꾸로 바꾼다.

begin;
set local lock_timeout = '5s';

do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('complaint_comments', 'complaint comments: active members or platform admins can read',
                             'complaint comments: members or break-glass can read'),
      ('customer_complaints', 'customer complaints: active members or platform admins can read',
                              'customer complaints: members or break-glass can read'),
      ('external_reviews', 'external reviews: active members or platform admins can read',
                           'external reviews: members or break-glass can read')
    ) as v(tbl, old_name, new_name)
  loop
    if exists (select 1 from pg_policies p
               where p.schemaname = 'public' and p.tablename = r.tbl and p.policyname = r.old_name) then
      execute format('alter policy %I on public.%I rename to %I', r.old_name, r.tbl, r.new_name);
    end if;
  end loop;
end;
$$;

commit;
