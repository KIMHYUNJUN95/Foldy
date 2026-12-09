-- 0-G G4 역할 시험 — platform_notices 를 실제 역할(authenticated · anon)로 읽고 쓴다. **로컬 DB 전용 · 처음부터 끝까지 begin … rollback.**
--   실행: psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -f scripts/dev/0g-g4-role-sim.sql
--   운영 DB 에는 돌리지 않는다(운영자 줄을 임시로 넣는다 — rollback 으로 사라지지만 운영에서 돌릴 이유가 없다).
-- 시험 사용자는 DB 에서 자동으로 고른다(profiles · memberships · platform_admins):
--   op_mem   = 회사 멤버십이 있는 운영자(없으면 멤버 한 명을 이 트랜잭션 안에서만 운영자로 만든다)
--   op_nomem = 멤버십이 없는 운영자(활성 운영자 중에서, 없으면 멤버십 없는 프로필을 임시 운영자로)
--   staff    = 운영자가 아닌 회사 멤버 · member2 = 또 다른 운영자 아닌 멤버(한 명뿐이면 staff 와 같은 사람)
-- 결과: 마지막 표의 ok 가 모두 true 이고 맨 아래 한 줄 summary 가 「fail 0」이면 통과.

\set ON_ERROR_STOP off
begin;

create temp table seeds(role text primary key, uid uuid);

-- 1) 멤버십 있는 비운영자 둘(staff · member2)
insert into seeds
select 'staff', m.user_id from (
  select distinct user_id from public.memberships
  where user_id not in (select user_id from public.platform_admins where is_active)
  order by user_id limit 1
) m;
insert into seeds
select 'member2', coalesce(
  (select user_id from (select distinct user_id from public.memberships
     where user_id not in (select user_id from public.platform_admins where is_active)
       and user_id <> (select uid from seeds where role = 'staff') order by user_id limit 1) x),
  (select uid from seeds where role = 'staff'));

-- 2) op_mem: 멤버십 있는 활성 운영자, 없으면 멤버 한 명을 임시 운영자로
insert into seeds
select 'op_mem', pa.user_id from public.platform_admins pa
where pa.is_active and exists (select 1 from public.memberships m where m.user_id = pa.user_id)
order by pa.user_id limit 1;
do $$
declare cand uuid;
begin
  if not exists (select 1 from seeds where role = 'op_mem') then
    select user_id into cand from public.memberships
    where user_id not in (select uid from seeds) order by user_id limit 1;
    if cand is null then
      select uid into cand from seeds where role = 'staff';
      -- staff 를 운영자로 쓰면 staff 시험이 흐려지므로 member2 와 같은 사람이면 안 된다.
      raise exception 'seed: 운영자로 쓸 멤버가 부족합니다(멤버 2명 이상 필요)';
    end if;
    insert into public.platform_admins(user_id, is_active) values (cand, true) on conflict (user_id, role) do update set is_active = true;
    insert into seeds values ('op_mem', cand);
  end if;
end $$;

-- 3) op_nomem: 멤버십 없는 활성 운영자, 없으면 멤버십 없는 프로필을 임시 운영자로
insert into seeds
select 'op_nomem', pa.user_id from public.platform_admins pa
where pa.is_active and pa.user_id <> (select uid from seeds where role = 'op_mem')
  and not exists (select 1 from public.memberships m where m.user_id = pa.user_id)
order by pa.user_id limit 1;
do $$
declare cand uuid;
begin
  if not exists (select 1 from seeds where role = 'op_nomem') then
    select p.id into cand from public.profiles p
    where not exists (select 1 from public.memberships m where m.user_id = p.id)
      and p.id not in (select uid from seeds) order by p.id limit 1;
    if cand is null then
      raise exception 'seed: 멤버십 없는 프로필이 없습니다(운영자 · 멤버십 없음 시험용)';
    end if;
    insert into public.platform_admins(user_id, is_active) values (cand, true) on conflict (user_id, role) do update set is_active = true;
    insert into seeds values ('op_nomem', cand);
  end if;
end $$;

select 'seeds' as info, role, uid from seeds order by role;

select set_config('g4.staff', (select uid::text from seeds where role = 'staff'), false);
select set_config('g4.member2', (select uid::text from seeds where role = 'member2'), false);
select set_config('g4.op_mem', (select uid::text from seeds where role = 'op_mem'), false);
select set_config('g4.op_nomem', (select uid::text from seeds where role = 'op_nomem'), false);

create temp table r(n serial, step text, expect text, got text);
grant all on r to authenticated, anon;
grant usage on sequence r_n_seq to authenticated, anon;
grant select on seeds to authenticated, anon;

create function pg_temp.as_user(u text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
$$;
grant execute on function pg_temp.as_user(text) to authenticated, anon;

-- 준비(postgres 는 RLS 우회): 기간 안 1 · 지난 1 · 앞날 1. 아이디 끝 1 · 2 · 3.
insert into public.platform_notices(id, title_ko, title_ja, title_en, body_ko, body_ja, body_en, starts_at, ends_at) values
 ('00000000-0000-4000-8000-0000000000a1', '안', '安', 'in',     'b', 'b', 'b', now() - interval '1 hour', now() + interval '1 hour'),
 ('00000000-0000-4000-8000-0000000000a2', '지', '過', 'past',   'b', 'b', 'b', now() - interval '3 hour', now() - interval '2 hour'),
 ('00000000-0000-4000-8000-0000000000a3', '앞', '先', 'future', 'b', 'b', 'b', now() + interval '2 hour', now() + interval '3 hour');

-- (created_at 은 아래 「트리거」 단계에서 확인)
-- 한 줄 시도 도우미: 문장을 실행해 SQLSTATE 를 기록(성공이면 'ok').
create function pg_temp.try(p_step text, p_expect text, p_sql text) returns void language plpgsql as $$
declare v text := 'ok';
begin
  begin
    execute p_sql;
  exception when others then v := sqlstate;
  end;
  insert into r(step, expect, got) values (p_step, p_expect, v);
end $$;
grant execute on function pg_temp.try(text, text, text) to authenticated, anon;

create function pg_temp.ins(p_title text, p_body text, p_sev text, p_start text, p_end text, p_by text) returns text language sql as $$
  select format($f$insert into public.platform_notices(title_ko,title_ja,title_en,body_ko,body_ja,body_en,severity,starts_at,ends_at,created_by)
    values (%1$L,%1$L,%1$L,%2$L,%2$L,%2$L,%3$L,%4$s,%5$s,%6$L)$f$, p_title, p_body, p_sev, p_start, p_end, p_by);
$$;
grant execute on function pg_temp.ins(text, text, text, text, text, text) to authenticated, anon;

---------------------------------------------------------------- 일반 직원
set local role authenticated;
select pg_temp.as_user(current_setting('g4.staff'));
insert into r(step, expect, got) select '직원 읽기(기간 안만)', '1', count(*)::text from public.platform_notices where id::text like '00000000-0000-4000-8000-0000000000a%';
select pg_temp.try('직원 INSERT', '42501', pg_temp.ins('x', 'x', 'info', 'now()', $$now() + interval '1 day'$$, current_setting('g4.staff')));
with u as (update public.platform_notices set title_en = 'hack' where id = '00000000-0000-4000-8000-0000000000a1' returning 1)
insert into r(step, expect, got) select '직원 UPDATE 줄 수', '0', count(*)::text from u;
with d as (delete from public.platform_notices where id = '00000000-0000-4000-8000-0000000000a1' returning 1)
insert into r(step, expect, got) select '직원 DELETE 줄 수', '0', count(*)::text from d;

---------------------------------------------------------------- 다른 회사 멤버(운영자 아님)
select pg_temp.as_user(current_setting('g4.member2'));
insert into r(step, expect, got) select '멤버2 읽기(기간 안만)', '1', count(*)::text from public.platform_notices where id::text like '00000000-0000-4000-8000-0000000000a%';
select pg_temp.try('멤버2 INSERT', '42501', pg_temp.ins('x', 'x', 'info', 'now()', $$now() + interval '1 day'$$, current_setting('g4.member2')));

---------------------------------------------------------------- 멤버십 있는 운영자
select pg_temp.as_user(current_setting('g4.op_mem'));
insert into r(step, expect, got) select '운영자(멤버십 있음) 읽기 — 전부', '3', count(*)::text from public.platform_notices where id::text like '00000000-0000-4000-8000-0000000000a%';
select pg_temp.try('운영자(멤버십 있음) INSERT', 'ok', pg_temp.ins('n', 'n', 'info', 'now()', $$now() + interval '1 day'$$, current_setting('g4.op_mem')));
select pg_temp.try('운영자 INSERT 끝<시작 (CHECK)', '23514', pg_temp.ins('n', 'n', 'info', 'now()', $$now() - interval '1 day'$$, current_setting('g4.op_mem')));
select pg_temp.try('운영자 INSERT 심각도 loud (CHECK)', '23514', pg_temp.ins('n', 'n', 'loud', 'now()', $$now() + interval '1 day'$$, current_setting('g4.op_mem')));
select pg_temp.try('운영자 INSERT 본문 줄바꿈만 (CHECK)', '23514', pg_temp.ins('n', E'\n\n \t', 'info', 'now()', $$now() + interval '1 day'$$, current_setting('g4.op_mem')));
select pg_temp.try('운영자 INSERT 제목 전각 공백만 (CHECK)', '23514', pg_temp.ins(E'　　', 'n', 'info', 'now()', $$now() + interval '1 day'$$, current_setting('g4.op_mem')));
select pg_temp.try('운영자 INSERT 제목 U+200B 만 (CHECK)', '23514', pg_temp.ins(E'\u200B\u200B', 'n', 'info', 'now()', $$now() + interval '1 day'$$, current_setting('g4.op_mem')));
select pg_temp.try('운영자 INSERT 본문 U+FEFF 만 (CHECK)', '23514', pg_temp.ins('n', E'\uFEFF', 'info', 'now()', $$now() + interval '1 day'$$, current_setting('g4.op_mem')));
select pg_temp.try('운영자 INSERT 본문 1001자 (CHECK)', '23514', pg_temp.ins('n', repeat('a', 1001), 'info', 'now()', $$now() + interval '1 day'$$, current_setting('g4.op_mem')));
select pg_temp.try('운영자 INSERT 본문 원문 2001자 (CHECK)', '23514', pg_temp.ins('n', repeat(' ', 1000) || 'a' || repeat(' ', 1000), 'info', 'now()', $$now() + interval '1 day'$$, current_setting('g4.op_mem')));
select pg_temp.try('운영자 INSERT 남의 created_by', '42501', pg_temp.ins('n', 'n', 'info', 'now()', $$now() + interval '1 day'$$, current_setting('g4.staff')));
select pg_temp.try('운영자 UPDATE created_by 바꾸기', '42501', format($q$update public.platform_notices set created_by = %L where id = '00000000-0000-4000-8000-0000000000a1'$q$, current_setting('g4.staff')));
select pg_temp.try('운영자 UPDATE updated_by 직접 쓰기', '42501', format($q$update public.platform_notices set updated_by = %L where id = '00000000-0000-4000-8000-0000000000a1'$q$, current_setting('g4.staff')));
select pg_temp.try('운영자 UPDATE 글 칸', 'ok', $q$update public.platform_notices set title_en = 'edited' where id = '00000000-0000-4000-8000-0000000000a1'$q$);
insert into r(step, expect, got)
  select '운영자 UPDATE 뒤 updated_by = 본인', 'true', (updated_by = current_setting('g4.op_mem')::uuid)::text
  from public.platform_notices where id = '00000000-0000-4000-8000-0000000000a1';
with d as (delete from public.platform_notices where id = '00000000-0000-4000-8000-0000000000a2' returning 1)
insert into r(step, expect, got) select '운영자 DELETE 줄 수', '1', count(*)::text from d;

---------------------------------------------------------------- 멤버십 없는 운영자
select pg_temp.as_user(current_setting('g4.op_nomem'));
insert into r(step, expect, got) select '운영자(멤버십 없음) 읽기 — 전부', '2', count(*)::text from public.platform_notices where id::text like '00000000-0000-4000-8000-0000000000a%';
select pg_temp.try('운영자(멤버십 없음) INSERT', 'ok', pg_temp.ins('n', 'n', 'warning', 'now()', $$now() + interval '1 day'$$, current_setting('g4.op_nomem')));
select pg_temp.try('운영자(멤버십 없음) 남의 created_by', '42501', pg_temp.ins('n', 'n', 'info', 'now()', $$now() + interval '1 day'$$, current_setting('g4.staff')));
select pg_temp.try('운영자(멤버십 없음) UPDATE created_by 바꾸기', '42501', format($q$update public.platform_notices set created_by = %L where id = '00000000-0000-4000-8000-0000000000a3'$q$, current_setting('g4.staff')));
select pg_temp.try('운영자(멤버십 없음) UPDATE 기간', 'ok', $q$update public.platform_notices set ends_at = ends_at + interval '1 hour' where id = '00000000-0000-4000-8000-0000000000a3'$q$);

---------------------------------------------------------------- anon
reset role;
set local role anon;
select pg_temp.try('anon SELECT', '42501', 'select count(*) from public.platform_notices');
select pg_temp.try('anon INSERT', '42501', pg_temp.ins('n', 'n', 'info', 'now()', $$now() + interval '1 day'$$, current_setting('g4.staff')));
reset role;

---------------------------------------------------------------- 트리거(postgres 로 — 권한이 있어도 created_by 는 고정)
update public.platform_notices set created_by = current_setting('g4.staff')::uuid, created_at = now() - interval '9 days'
  where id = '00000000-0000-4000-8000-0000000000a3';
insert into r(step, expect, got)
  select '트리거: postgres 가 created_by · created_at 을 바꿔도 원래대로', 'true',
         (created_by is null and created_at >= now() - interval '1 minute')::text
  from public.platform_notices where id = '00000000-0000-4000-8000-0000000000a3';

insert into public.platform_notices(id, title_ko, title_ja, title_en, body_ko, body_ja, body_en, starts_at, ends_at, created_at)
  values ('00000000-0000-4000-8000-0000000000a4', 't', 't', 't', 'b', 'b', 'b', now(), now() + interval '1 hour', now() - interval '30 days');
insert into r(step, expect, got)
  select '트리거: INSERT 때 과거 created_at 을 보내도 now()', 'true', (created_at >= now() - interval '1 minute')::text
  from public.platform_notices where id = '00000000-0000-4000-8000-0000000000a4';

select n, step, expect, got, (expect = got) as ok from r order by n;
select 'summary' as info, count(*) as steps, count(*) filter (where expect = got) as pass, count(*) filter (where expect <> got) as fail from r;
rollback;
