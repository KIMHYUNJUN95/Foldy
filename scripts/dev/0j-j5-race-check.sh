#!/usr/bin/env bash
# 0-J J5 (DB) 동시 실행 확인 — **로컬 전용**. 운영 DB 에 돌리지 않는다.
# 202612220101 적용 뒤 돌린다: bash scripts/dev/0j-j5-race-check.sh
#
# 무엇을 보나(항목 3 — change_member_tier 의 단계 읽기 경합):
#   세션 A 가 행위자(어드민 a2)를 스태프로 내리는 거래를 열어 둔 채 3초 기다린다.
#   그 사이 세션 B(로그인한 a2)가 change_member_tier 로 스태프 st 를 매니저로 올린다.
#   - B 는 a2 의 멤버십 줄을 FOR SHARE 로 잠그려다 A 를 기다려야 한다 → 세션 C 가 pg_locks 에서 「B 가 기다림(granted = false)」과
#     pg_blocking_pids(B) 에 A 가 있는지 본다.
#   - A 가 커밋한 뒤 B 는 잠금을 얻고 단계를 **그때** 다시 읽는다 → a2 는 이제 스태프라 결과는 forbidden, st 는 그대로 staff.
#   (J5 전 순서였다면 B 는 잠그기 전에 어드민으로 읽어 두었다가 A 커밋 뒤 st 를 올려 버린다.)
# J5 ⑦(202612220103 적용 뒤) — 초대 합류 경합 두 가지:
#   join1~4: 같은 사람이 두 코드(고용 형태 hourly · salaried)로 동시에 합류 → advisory lock 으로 한 줄로 선다. 먼저 들어간 쪽만
#            멤버십 · 고용 이력 · used_count 를 남기고, 뒤쪽은 이미 활성이라 그대로 돌아온다(이력 · 횟수 그대로).
#   join5~6: 책임자(a2)를 내리는 거래가 열린 사이 a2 의 코드로 합류 → 합류가 책임자 멤버십 줄(FOR SHARE)에서 기다렸다가
#            내려간 단계로 다시 읽어 invite_inactive. 멤버십은 생기지 않는다.
# 이 스크립트는 거래를 커밋해야 해서(세션이 셋) 회사 하나를 실제로 만들고 끝에 지운다(trap).
set -euo pipefail

DB=(docker exec -i supabase_db_local-sb psql -U postgres -X -v ON_ERROR_STOP=1 -qAt)
U_ADM=$(uuidgen | tr 'A-Z' 'a-z'); U_A2=$(uuidgen | tr 'A-Z' 'a-z'); U_ST=$(uuidgen | tr 'A-Z' 'a-z')
U_J1=$(uuidgen | tr 'A-Z' 'a-z'); U_J2=$(uuidgen | tr 'A-Z' 'a-z')
ORG=$(uuidgen | tr 'A-Z' 'a-z')
OUT=$(mktemp -d)

cleanup() {
  "${DB[@]}" >/dev/null <<SQL || true
delete from public.organizations where id = '$ORG';
delete from public.profiles where id in ('$U_ADM', '$U_A2', '$U_ST', '$U_J1', '$U_J2');
delete from auth.users where id in ('$U_ADM', '$U_A2', '$U_ST', '$U_J1', '$U_J2');
SQL
  rm -rf "$OUT"
}
trap cleanup EXIT

"${DB[@]}" >/dev/null <<SQL
insert into auth.users (id, aud, role, email) values
  ('$U_ADM', 'authenticated', 'authenticated', 'j5-race-adm-${U_ADM:0:8}@example.invalid'),
  ('$U_A2', 'authenticated', 'authenticated', 'j5-race-a2-${U_A2:0:8}@example.invalid'),
  ('$U_ST', 'authenticated', 'authenticated', 'j5-race-st-${U_ST:0:8}@example.invalid'),
  ('$U_J1', 'authenticated', 'authenticated', 'j5-race-j1-${U_J1:0:8}@example.invalid'),
  ('$U_J2', 'authenticated', 'authenticated', 'j5-race-j2-${U_J2:0:8}@example.invalid');
insert into public.profiles (id, name, phone_number) values
  ('$U_ADM', 'j5 race adm', '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0')),
  ('$U_A2', 'j5 race a2', '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0')),
  ('$U_ST', 'j5 race st', '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0')),
  ('$U_J1', 'j5 race j1', '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0')),
  ('$U_J2', 'j5 race j2', '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0'));
insert into public.organizations (id, name, slug, timezone, currency_code, country_code, default_locale)
values ('$ORG', 'j5 race', 'j5-race-${ORG:0:8}', 'Asia/Tokyo', 'JPY', 'JP', 'ja');
insert into public.memberships (organization_id, user_id, role, status, tier) values
  ('$ORG', '$U_ADM', 'owner', 'active', 'admin'),
  ('$ORG', '$U_A2', 'office_admin', 'active', 'admin'),
  ('$ORG', '$U_ST', 'staff', 'active', 'staff');
SQL
ST_MID=$("${DB[@]}" -c "select id from public.memberships where organization_id = '$ORG' and user_id = '$U_ST'")

# 세션 A: 행위자 a2 를 스태프로 내리고 3초 동안 커밋하지 않는다.
"${DB[@]}" >"$OUT/a.txt" 2>&1 <<SQL &
begin;
update public.memberships set tier = 'staff' where organization_id = '$ORG' and user_id = '$U_A2';
select pg_sleep(3);
commit;
select 'a committed';
SQL
PID_A=$!
sleep 1

# 세션 B: 로그인한 a2 가 st 를 매니저로 올린다(A 를 기다려야 한다).
START=$(date +%s)
"${DB[@]}" >"$OUT/b.txt" 2>&1 <<SQL &
begin;
select set_config('request.jwt.claims', json_build_object('sub', '$U_A2', 'role', 'authenticated')::text, true);
set local role authenticated;
select 'b result ' || (public.change_member_tier('$ORG', '$ST_MID', 'manager', 'staff') ->> 'result');
commit;
SQL
PID_B=$!
sleep 1

# 세션 C: B 가 A 에 막혀 기다리는지 pg_locks · pg_blocking_pids 로 본다.
WAIT=$("${DB[@]}" -c "
  select count(*) filter (where not l.granted)::text || ':' ||
         bool_or(cardinality(pg_blocking_pids(a.pid)) > 0)::text
  from pg_stat_activity a join pg_locks l on l.pid = a.pid
  where a.query like '%change_member_tier%' and a.pid <> pg_backend_pid()")

wait "$PID_A"; wait "$PID_B"
ELAPSED=$(( $(date +%s) - START ))
B_RESULT=$(grep -o 'b result .*' "$OUT/b.txt" || cat "$OUT/b.txt")
ST_TIER=$("${DB[@]}" -c "select tier from public.memberships where id = '$ST_MID'")

pass=0; fail=0
check() { if [ "$2" = "$3" ]; then pass=$((pass+1)); echo "pass  $1  ($2)"; else fail=$((fail+1)); echo "FAIL  $1  got=$2 want=$3"; fi; }
check "race1_b_waited_on_lock(not_granted:blocked)" "$WAIT" "1:true"
check "race2_b_result_after_demotion" "$B_RESULT" "b result forbidden"
check "race3_st_tier_unchanged" "$ST_TIER" "staff"
check "race4_b_took_until_a_commit" "$([ "$ELAPSED" -ge 2 ] && echo yes || echo no)" "yes"

# ── J5 ⑦ 합류 경합 ──────────────────────────────────────────────────────────────────────────────
C1="J5R-${ORG:0:6}-1"; C2="J5R-${ORG:0:6}-2"; C3="J5R-${ORG:0:6}-3"
"${DB[@]}" >/dev/null <<SQL
update public.memberships set tier = 'admin' where organization_id = '$ORG' and user_id = '$U_A2';
insert into public.invite_codes (organization_id, code, name, default_role, tier, employment_type, expires_at, max_uses, created_by_user_id) values
  ('$ORG', upper('$C1'), 'r1', 'part_time_staff', 'staff', 'hourly', now() + interval '1 day', 5, '$U_ADM'),
  ('$ORG', upper('$C2'), 'r2', 'staff', 'staff', 'salaried', now() + interval '1 day', 5, '$U_ADM'),
  ('$ORG', upper('$C3'), 'r3', 'part_time_staff', 'staff', 'hourly', now() + interval '1 day', 5, '$U_A2');
SQL

# P: j1 이 C1 로 합류하고 2초 동안 커밋하지 않는다. Q: 그 사이 j1 이 C2 로 합류.
"${DB[@]}" >"$OUT/p.txt" 2>&1 <<SQL &
begin;
select 'p ' || role || ':' || status from public.join_organization_with_invite_code('$U_J1', '$C1');
select pg_sleep(2);
commit;
SQL
PID_P=$!
sleep 0.5
"${DB[@]}" >"$OUT/q.txt" 2>&1 <<SQL &
select 'q ' || role || ':' || status from public.join_organization_with_invite_code('$U_J1', '$C2');
SQL
PID_Q=$!
wait "$PID_P"; wait "$PID_Q" || true
Q_RESULT=$(grep -o 'q .*' "$OUT/q.txt" || cat "$OUT/q.txt")
J1_ROWS=$("${DB[@]}" -c "select (select count(*) from public.memberships where organization_id = '$ORG' and user_id = '$U_J1') || ':' ||
  (select string_agg(employment_type, ',') from public.employment_type_history where organization_id = '$ORG' and user_id = '$U_J1')")
USED=$("${DB[@]}" -c "select string_agg(used_count::text, ',' order by code) from public.invite_codes where code in (upper('$C1'), upper('$C2'))")
check "join1_q_returned_existing_member" "$Q_RESULT" "q part_time_staff:active"
check "join2_one_membership_one_history" "$J1_ROWS" "1:hourly"
check "join3_used_count_c1_only" "$USED" "1,0"

# R: 책임자 a2 를 매니저로 내리고 3초 기다린다. S: 그 사이 j2 가 a2 의 고용 형태 코드 C3 으로 합류.
"${DB[@]}" >"$OUT/r.txt" 2>&1 <<SQL &
begin;
update public.memberships set tier = 'manager' where organization_id = '$ORG' and user_id = '$U_A2';
select pg_sleep(3);
commit;
SQL
PID_R=$!
sleep 1
START=$(date +%s)
"${DB[@]}" >"$OUT/s.txt" 2>&1 <<SQL &
select 's ' || role || ':' || status from public.join_organization_with_invite_code('$U_J2', '$C3');
SQL
PID_S=$!
wait "$PID_R"; wait "$PID_S" || true
ELAPSED=$(( $(date +%s) - START ))
S_RESULT=$(grep -o 'invite_inactive' "$OUT/s.txt" || cat "$OUT/s.txt")
J2_ROWS=$("${DB[@]}" -c "select count(*) from public.memberships where organization_id = '$ORG' and user_id = '$U_J2'")
check "join4_s_waited_for_demotion" "$([ "$ELAPSED" -ge 1 ] && echo yes || echo no)" "yes"
check "join5_s_rejected_after_demotion" "$S_RESULT" "invite_inactive"
check "join6_no_membership" "$J2_ROWS" "0"
echo "cases $((pass+fail)) | pass $pass | fail $fail"
