-- 0-G G2 — has_capability(DB) ↔ capabilityAllowed(TS) 대조 256칸. **로컬 DB 전용 · 읽기 전용(끝에 rollback).**
-- 대조표: src/lib/__tests__/g2-capability-parity-cases.ts (G2_CAPABILITY_PARITY_CASES 256칸)와 같은 차원 · 같은 기대값 규칙.
--   역할 4(owner · senior_managing_director · office_admin · part_time_staff) × 운영자 예/아니오 × 멤버십 활성/없음
--   × 개인 지정 4(none · granted · denied · granted_and_denied) × 키 4(user.manage · attendance.correction_takeover ·
--   suggestion.manage_any · board.moderate)
-- 기대값(먼저 맞는 줄): 멤버십 없음 → false · 운영자 → true · 차단 && 역할이 owner/SMD 아님 → false · 부여 → true · 역할 기본.
-- 역할 기본은 아래 role_defaults 에 손으로 적는다(TS 대조표의 ROLE_DEFAULTS 와 같게 — 레지스트리를 읽지 않는다).
--
-- 실행: docker exec -i supabase_db_local-sb psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f - < scripts/dev/g2-parity-check.sql
-- 마지막 결과 = 어긋난 칸 수(0 이어야 함)와 어긋난 칸 목록. 임시 회사 · 사용자는 rollback 으로 사라진다. 운영 DB 에서 돌리지 않는다.

begin;

create temp table g2_parity_result (
  id text, role text, operator boolean, membership text, override text, key text,
  expected boolean, actual boolean
) on commit drop;

do $$
declare
  v_org constant uuid := 'e2e2e2e2-ffff-4000-8000-000000000000';
  v_roles text[] := array['owner', 'senior_managing_director', 'office_admin', 'part_time_staff'];
  v_keys text[] := array['user.manage', 'attendance.correction_takeover', 'suggestion.manage_any', 'board.moderate'];
  v_overrides text[] := array['none', 'granted', 'denied', 'granted_and_denied'];
  v_role text; v_op boolean; v_mem text; v_ov text; v_key text;
  v_user uuid; v_n int := 0; v_expected boolean; v_granted boolean; v_denied boolean; v_default boolean;
begin
  if exists (select 1 from public.organizations where id = v_org) then
    raise exception 'g2 parity: 대조용 회사 id 가 이미 있다 — 운영 DB 이거나 이전 실행이 남았다';
  end if;
  insert into public.organizations (id, name, timezone, currency_code, country_code, default_locale)
  values (v_org, 'G2 parity (temp)', 'UTC', 'USD', 'US', 'en');

  foreach v_role in array v_roles loop
    foreach v_op in array array[true, false] loop
      foreach v_mem in array array['active', 'none'] loop
        foreach v_ov in array v_overrides loop
          v_n := v_n + 1;
          v_user := ('e2e2e2e2-0000-4000-8000-' || lpad(v_n::text, 12, '0'))::uuid;
          insert into auth.users (id, instance_id, aud, role, email)
          values (v_user, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
                  'g2parity' || v_n || '@example.test');
          insert into public.profiles (id, name, phone_number) values (v_user, 'g2 parity ' || v_n, '+0-000-g2-' || v_n)
          on conflict (id) do nothing;
          if v_mem = 'active' then
            insert into public.memberships (organization_id, user_id, role, status)
            values (v_org, v_user, v_role::public.organization_role, 'active');
          end if;
          if v_op then
            insert into public.platform_admins (user_id, is_active) values (v_user, true);
          end if;
          foreach v_key in array v_keys loop
            if v_ov in ('granted', 'granted_and_denied') then
              insert into public.membership_permission_overrides (organization_id, user_id, permission_key, effect, reason)
              values (v_org, v_user, v_key, 'grant', 'g2 parity');
            end if;
            if v_ov in ('denied', 'granted_and_denied') then
              insert into public.membership_permission_overrides (organization_id, user_id, permission_key, effect, reason)
              values (v_org, v_user, v_key, 'deny', 'g2 parity');
            end if;

            v_granted := v_ov in ('granted', 'granted_and_denied');
            v_denied := v_ov in ('denied', 'granted_and_denied');
            v_default := case v_key
              when 'user.manage' then v_role in ('owner', 'senior_managing_director')
              when 'attendance.correction_takeover' then v_role in ('owner', 'senior_managing_director')
              when 'suggestion.manage_any' then false
              when 'board.moderate' then v_role in ('owner', 'senior_managing_director', 'office_admin')
            end;
            v_expected := case
              when v_mem = 'none' then false
              when v_op then true
              when v_denied and v_role not in ('owner', 'senior_managing_director') then false
              when v_granted then true
              else v_default
            end;

            insert into g2_parity_result
            values (
              format('%s|%s|%s|%s|%s', v_role, case when v_op then 'operator' else 'member' end, v_mem, v_ov, v_key),
              v_role, v_op, v_mem, v_ov, v_key, v_expected,
              public.has_capability(v_org, v_user, v_key)
            );
          end loop;
        end loop;
      end loop;
    end loop;
  end loop;
end;
$$;

select
  (select count(*) from g2_parity_result) as cases,
  (select count(*) from g2_parity_result where actual is distinct from expected) as mismatches,
  coalesce((select string_agg(id || ' expected=' || expected || ' actual=' || actual, E'\n' order by id)
            from g2_parity_result where actual is distinct from expected), '') as mismatch_list;

rollback;
