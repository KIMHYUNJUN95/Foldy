-- 핫픽스 「판매 캘린더 보기」(202612161101) 되돌리기. 앱 배포를 먼저 되돌린 뒤 돌린다
-- (새 앱이 ops_calendar.view 를 보는데 키를 지우면 매니저 · 어드민 모두 판매 캘린더 메뉴 판정이 ops_admin.access 로만 남는다 —
--  어드민은 그대로 보이고, 매니저는 다시 못 본다).
-- 지우는 것은 이 핫픽스가 넣은 줄 · 정책뿐. 예전 ops_admin.access 정책 · 다른 키는 건드리지 않는다.

begin;
set local lock_timeout = '5s';

drop policy if exists "sales calendar viewers can read organization price jobs" on public.beds24_price_jobs;
drop policy if exists "sales calendar viewers can read organization price logs" on public.price_change_logs;
drop policy if exists "sales calendar viewers can read organization block logs" on public.beds24_block_logs;

delete from public.capability_roles where capability = 'ops_calendar.view';
delete from public.capability_policies where capability = 'ops_calendar.view';
delete from public.capability_tiers where capability = 'ops_calendar.view';

-- 마이그레이션 기록 줄(대시보드로 적용했다면 같이)
delete from supabase_migrations.schema_migrations where version = '202612161101';

commit;
