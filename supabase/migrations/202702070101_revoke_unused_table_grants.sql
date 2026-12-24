-- 쓰지 않는 표 권한 정리 — 브라우저 역할(anon · authenticated)에 남은 권한을 예방으로 거둔다 (2026-12-24).
--
-- 왜
--   Supabase 는 public 스키마에 새 표가 생길 때 기본 권한(default privileges)으로 브라우저 역할에도 표 권한을 붙인다.
--   그중 TRUNCATE · REFERENCES · TRIGGER · MAINTAIN 은 앱이 한 번도 쓰지 않는 권한이고, RLS 는 줄 단위 읽기 · 쓰기만
--   거른다(TRUNCATE 는 RLS 를 거치지 않는다). 그동안은 표를 만들 때마다 따로 거뒀는데(선례 202611250004 ·
--   202612020006 · 202612100107) 빠진 표가 남고, 새 표에는 다시 붙었다. 여기서 남은 것과 원인을 함께 정리한다.
--   앱 동작은 바뀌지 않는다 — 읽기(SELECT)와 정책이 받쳐 주는 쓰기 권한은 건드리지 않는다.
--
-- 무엇 (세 단계, 한 트랜잭션)
--   1단계: public 의 모든 일반 · 파티션 표에서 public · anon · authenticated 의 TRUNCATE · REFERENCES · TRIGGER
--          (PG17 이상이면 MAINTAIN 도)를 거둔다. 표 이름을 적지 않고 카탈로그를 돈다 —
--          · 로컬과 운영의 표가 다르다(저장소 마이그레이션에 없는 운영 전용 표, 아직 적용 안 한 마이그레이션의 표).
--          · MAINTAIN 은 PG17 에서 생겨, 예전 회수 문장(truncate, references, trigger 만)이 지나간 표에도 남아 있다.
--          · 해당 권한이 실제로 있는 표만 고치므로 두 번 돌리면 두 번째는 아무것도 하지 않는다.
--          · 실행하는 역할이 소유하지 않은 표는 revoke 가 42501 로 실패하므로 건너뛰고 NOTICE 로 이름만 알린다.
--          SELECT · INSERT · UPDATE · DELETE 와 칸 단위 SELECT · UPDATE 권한은 그대로다(REFERENCES 는 표 단위 회수가
--          칸 단위 REFERENCES 까지 지운다 — 의도한 것).
--   2단계: 쓰기 정책이 하나도 없어 RLS 가 이미 막고 있는 표 11개의 INSERT · UPDATE · DELETE, organizations 의 DELETE 를
--          anon · authenticated 에서 거둔다(권한에서도 한 번 더 막는다). 대상은 운영 조회(2026-12-24) 기준 —
--          「운영에서 쓰기 권한이 있는데 쓰기 정책이 없는 표」다. 로컬은 기본 권한이 달라 같은 모양의 표가 더 보이지만
--          운영에는 그 권한이 없어 넣지 않았다(문서 05 참고). 쓰는 길 조사(2026-12-24):
--          · 앱 코드의 쓰기는 모두 service role(src/lib/annual-leave-*.ts · complaints.ts · external-reviews.ts ·
--            transport-reimbursement.ts · beds24/room-sync.ts · inventory-sync.ts · src/app/**/actions.ts ·
--            src/app/ops/console-actions.ts). 사용자 클라이언트(서버 · 선택 회사 머리말 · 브라우저 · apps/*)의 쓰기 없음.
--          · 이 표들에 쓰거나 FOR UPDATE 를 거는 SECURITY INVOKER 함수는 authenticated 에 실행 권한이 없거나
--            (set_annual_leave_baseline_atomic · approve_annual_leave_request_atomic — service role 만),
--            교통비 표 자신의 트리거 함수(쓰기 자체가 막혀 사용자 권한으로는 돌지 않는다)뿐이다.
--          · 외래 키 검사 · cascade 는 표 소유자 권한으로 돌아 영향 없음.
--          회수 전에 스스로 확인한다 — 쓰기 PERMISSIVE 정책이나 칸 단위 INSERT · UPDATE 권한이 하나라도 있으면
--          예외를 내고 전체를 되돌린다(표 단위 revoke 는 칸 권한까지 지우므로). organizations 는 DELETE 만 —
--          INSERT(정책 있음)는 건드리지 않는다. UPDATE 는 202612220104 에서 이미 거둬 authenticated 에 없다.
--   3단계: postgres 가 public 에 앞으로 만드는 표의 기본 권한에서 anon · authenticated 의 같은 네 권한을 거둔다.
--          `for role postgres` 를 명시한다 — 대시보드 SQL Editor(postgres) · db push · 로컬 reset 어느 역할로 돌려도
--          같은 항목을 고친다. SELECT · INSERT · UPDATE · DELETE 의 기본값과 service_role 은 바꾸지 않는다.
--          supabase_admin 의 기본 권한은 postgres 가 바꿀 수 없어(permission denied to change default privileges)
--          건드리지 않는다 — 마이그레이션 · SQL Editor 가 만드는 표는 postgres 소유라 여기서 막는 것으로 충분하다.
--          새 표 규칙: 필요한 권한만 마이그레이션에서 직접 grant 한다(docs/engineering/05-rls-permissions.md).
--
-- 적용 전 확인(읽기만) — 2단계 표에 쓰거나 잠그는 INVOKER 함수 중 authenticated 가 실행할 수 있는 것(트리거 함수 제외). 0줄이어야 한다.
--   select p.proname from pg_proc p
--    where p.pronamespace = 'public'::regnamespace and not p.prosecdef
--      and p.prorettype <> 'trigger'::regtype
--      and has_function_privilege('authenticated', p.oid, 'execute')
--      and p.prosrc ~* '(insert\s+into|update|delete\s+from|for\s+(no\s+key\s+)?(update|share|key\s+share))'
--      and p.prosrc ~* '\m(annual_leave_baselines|annual_leave_requests|attendance_open_session_reminders|complaint_comments|customer_complaints|membership_permission_overrides|properties|rooms|transport_reimbursement_item_images|transport_reimbursement_items|transport_reimbursement_reports)\M';
--
-- 적용 전 저장(읽기만) — 1단계를 표 단위로 정확히 되돌릴 grant 문을 만든다. 결과를 보관해 둔다.
--   select format('grant %s on table public.%I to %s;', string_agg(a.privilege_type, ', ' order by a.privilege_type), c.relname,
--                 case when a.grantee = 0 then 'public' else a.grantee::regrole::text end)
--     from pg_class c cross join lateral aclexplode(c.relacl) a
--    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
--      and (a.grantee = 0 or a.grantee::regrole::text in ('anon', 'authenticated'))
--      and a.privilege_type in ('TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN')
--    group by c.relname, a.grantee order by 1;
--
-- 적용 뒤 확인(읽기만)
--   (1) 0줄이어야 한다 — 브라우저 역할에 남은 네 권한. 줄이 나오면 실행한 역할이 소유하지 않아 건너뛴 표일 수 있다
--       (적용할 때 NOTICE 「skipped tables not owned by …」 로도 알린다) — 소유 역할로 따로 거둔다.
--   select c.relname, case when a.grantee = 0 then 'public' else a.grantee::regrole::text end as grantee, a.privilege_type
--     from pg_class c cross join lateral aclexplode(c.relacl) a
--    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
--      and (a.grantee = 0 or a.grantee::regrole::text in ('anon', 'authenticated'))
--      and a.privilege_type in ('TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN');
--   (2) anon 에 남은 표 권한 — 운영 기준으로 platform_service_pause 의 SELECT 한 줄이어야 한다(점검 모드 화면).
--       로컬은 기본 권한이 달라(anon 에 SELECT · INSERT · UPDATE · DELETE 도 기본으로 붙는다) 더 나온다 — 로컬에서는 (1)로 본다.
--   select table_name, privilege_type from information_schema.role_table_grants
--    where table_schema = 'public' and grantee = 'anon';
--   (3) 기본 권한 — postgres 줄에 anon · authenticated 의 D x t m 글자가 없어야 한다(service_role 은 그대로).
--   select defaclrole::regrole, defaclacl from pg_default_acl
--    where defaclnamespace = 'public'::regnamespace and defaclobjtype = 'r';
--   (4) 2단계 표 — authenticated 에 SELECT 만(organizations 는 SELECT · INSERT — UPDATE 는 원래 없다).
--   select table_name, string_agg(privilege_type, ', ' order by privilege_type) from information_schema.role_table_grants
--    where table_schema = 'public' and grantee = 'authenticated'
--      and table_name in ('annual_leave_baselines', 'annual_leave_requests', 'attendance_open_session_reminders',
--        'complaint_comments', 'customer_complaints', 'membership_permission_overrides', 'properties', 'rooms',
--        'transport_reimbursement_item_images', 'transport_reimbursement_items', 'transport_reimbursement_reports',
--        'organizations')
--    group by 1 order by 1;
--
-- 되돌리기(대시보드에 바로 붙인다 — 필요한 부분만)
--   -- 3단계(기본 권한). PG16 이하면 maintain 을 뺀다.
--   alter default privileges for role postgres in schema public
--     grant truncate, references, trigger, maintain on tables to anon, authenticated;
--   -- 2단계(authenticated). 로컬처럼 anon 에도 있던 환경이면 anon 을 같이 적는다.
--   grant insert, update, delete on table
--     public.annual_leave_baselines, public.annual_leave_requests, public.attendance_open_session_reminders,
--     public.complaint_comments, public.customer_complaints, public.membership_permission_overrides,
--     public.properties, public.rooms, public.transport_reimbursement_item_images,
--     public.transport_reimbursement_items, public.transport_reimbursement_reports
--   to authenticated;
--   grant delete on table public.organizations to authenticated;
--   -- 1단계: 「적용 전 저장」 쿼리가 만든 grant 문을 그대로 돌린다. 표 하나만이면
--   --   grant truncate, references, trigger, maintain on table public.<표> to <역할>;
--
-- 문서: docs/engineering/05-rls-permissions.md 「쓰지 않는 표 권한 정리(2026-12-24)」.

begin;

set local lock_timeout = '5s';

-- 1단계 — 모든 표의 TRUNCATE · REFERENCES · TRIGGER(· MAINTAIN).
do $stage1$
declare
  v_privs text := 'truncate, references, trigger';
  v_watch text[] := array['TRUNCATE', 'REFERENCES', 'TRIGGER'];
  v_roles oid[];
  v_table record;
  v_skipped text;
  v_left text;
begin
  if current_setting('server_version_num')::int >= 170000 then
    v_privs := v_privs || ', maintain';
    v_watch := v_watch || 'MAINTAIN'::text;
  end if;

  -- 0 = PUBLIC.
  select array_agg(r.oid) || 0::oid into strict v_roles
    from pg_catalog.pg_roles r
   where r.rolname in ('anon', 'authenticated');

  for v_table in
    select c.relname
      from pg_catalog.pg_class c
     where c.relnamespace = 'public'::regnamespace
       and c.relkind in ('r', 'p')
       and pg_catalog.pg_has_role(current_user, c.relowner, 'USAGE')
       and (
         exists (
           select 1 from pg_catalog.aclexplode(c.relacl) a
            where a.grantee = any (v_roles) and a.privilege_type = any (v_watch)
         )
         or exists (
           select 1
             from pg_catalog.pg_attribute att
            cross join lateral pg_catalog.aclexplode(att.attacl) a
            where att.attrelid = c.oid and att.attnum > 0 and not att.attisdropped
              and a.grantee = any (v_roles) and a.privilege_type = any (v_watch)
         )
       )
     order by c.relname
  loop
    execute format('revoke %s on table public.%I from public, anon, authenticated', v_privs, v_table.relname);
  end loop;

  -- 소유하지 않아 건너뛴 표(있으면 이름만 알린다 — 소유 역할로 따로 처리).
  select string_agg(c.relname, ', ' order by c.relname) into v_skipped
    from pg_catalog.pg_class c
   where c.relnamespace = 'public'::regnamespace
     and c.relkind in ('r', 'p')
     and not pg_catalog.pg_has_role(current_user, c.relowner, 'USAGE')
     and exists (
       select 1 from pg_catalog.aclexplode(c.relacl) a
        where a.grantee = any (v_roles) and a.privilege_type = any (v_watch)
     );
  if v_skipped is not null then
    raise notice 'table grants cleanup: skipped tables not owned by %: %', current_user, v_skipped;
  end if;

  -- 소유한 표에 남았으면(다른 역할이 준 권한 등) 조용히 넘어가지 않는다.
  select string_agg(distinct c.relname, ', ') into v_left
    from pg_catalog.pg_class c
   cross join lateral pg_catalog.aclexplode(c.relacl) a
   where c.relnamespace = 'public'::regnamespace
     and c.relkind in ('r', 'p')
     and pg_catalog.pg_has_role(current_user, c.relowner, 'USAGE')
     and a.grantee = any (v_roles) and a.privilege_type = any (v_watch);
  if v_left is not null then
    raise exception 'table grants cleanup: privileges still present after revoke on: %', v_left;
  end if;
end
$stage1$;

-- 2단계 — 쓰기 정책이 없는 표의 INSERT · UPDATE · DELETE, organizations 의 DELETE.
do $stage2$
declare
  v_tables constant text[] := array[
    'annual_leave_baselines',
    'annual_leave_requests',
    'attendance_open_session_reminders',
    'complaint_comments',
    'customer_complaints',
    'membership_permission_overrides',
    'properties',
    'rooms',
    'transport_reimbursement_item_images',
    'transport_reimbursement_items',
    'transport_reimbursement_reports'
  ];
  v_roles oid[];
  v_found text;
begin
  select array_agg(r.oid) || 0::oid into strict v_roles
    from pg_catalog.pg_roles r
   where r.rolname in ('anon', 'authenticated');

  -- 쓰기를 받쳐 주는 PERMISSIVE 정책이 있으면 그 권한은 쓰이는 것이다 — 멈춘다.
  select string_agg(format('%s: %s', c.relname, p.polname), '; ' order by c.relname, p.polname) into v_found
    from pg_catalog.pg_policy p
    join pg_catalog.pg_class c on c.oid = p.polrelid
   where c.relnamespace = 'public'::regnamespace
     and p.polpermissive
     and p.polroles && v_roles
     and (
       (c.relname = any (v_tables) and p.polcmd in ('a', 'w', 'd', '*'))
       or (c.relname = 'organizations' and p.polcmd in ('d', '*'))
     );
  if v_found is not null then
    raise exception 'table grants cleanup: write policy exists, grant is in use (%)', v_found;
  end if;

  -- 표 단위 revoke 는 칸 단위 권한까지 지운다 — 칸 단위 INSERT · UPDATE 가 있으면 멈춘다.
  select string_agg(distinct format('%s.%s', c.relname, att.attname), ', ') into v_found
    from pg_catalog.pg_attribute att
    join pg_catalog.pg_class c on c.oid = att.attrelid
   cross join lateral pg_catalog.aclexplode(att.attacl) a
   where c.relnamespace = 'public'::regnamespace
     and c.relname = any (v_tables)
     and att.attnum > 0 and not att.attisdropped
     and a.grantee = any (v_roles)
     and a.privilege_type in ('INSERT', 'UPDATE');
  if v_found is not null then
    raise exception 'table grants cleanup: column-level write grant exists (%)', v_found;
  end if;
end
$stage2$;

revoke insert, update, delete on table
  public.annual_leave_baselines,
  public.annual_leave_requests,
  public.attendance_open_session_reminders,
  public.complaint_comments,
  public.customer_complaints,
  public.membership_permission_overrides,
  public.properties,
  public.rooms,
  public.transport_reimbursement_item_images,
  public.transport_reimbursement_items,
  public.transport_reimbursement_reports
from anon, authenticated;

revoke delete on table public.organizations from anon, authenticated;

-- 3단계 — postgres 가 앞으로 만드는 표의 기본 권한.
do $stage3$
declare
  v_privs text := 'truncate, references, trigger';
  v_watch text[] := array['TRUNCATE', 'REFERENCES', 'TRIGGER'];
  v_left text;
begin
  if current_setting('server_version_num')::int >= 170000 then
    v_privs := v_privs || ', maintain';
    v_watch := v_watch || 'MAINTAIN'::text;
  end if;

  execute format(
    'alter default privileges for role postgres in schema public revoke %s on tables from anon, authenticated',
    v_privs
  );

  select string_agg(distinct a.grantee::regrole::text || ' ' || a.privilege_type, ', ') into v_left
    from pg_catalog.pg_default_acl d
   cross join lateral pg_catalog.aclexplode(d.defaclacl) a
   where d.defaclnamespace = 'public'::regnamespace
     and d.defaclobjtype = 'r'
     and d.defaclrole = 'postgres'::regrole
     and a.grantee in (select r.oid from pg_catalog.pg_roles r where r.rolname in ('anon', 'authenticated'))
     and a.privilege_type = any (v_watch);
  if v_left is not null then
    raise exception 'table grants cleanup: default privileges still present: %', v_left;
  end if;
end
$stage3$;

commit;
