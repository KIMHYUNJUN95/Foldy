#!/usr/bin/env bash
# 0-J J6b (DB) 동시 실행 확인 — **로컬 전용**. 운영 DB 에 돌리지 않는다.
# 202612220104_j6b_cleanup.sql 적용 뒤 돌린다: bash scripts/dev/0j-j6b-race-check.sh
#
# 무엇을 보나(apply_employment_type_change 의 합류 잠금 · 열린 줄 다시 보기):
#   chg1~4: 두 고용 형태 바꾸기가 **같은 미리 읽기**(열린 줄 R 을 닫겠다)로 동시에 온다(앱 setEmploymentType 이 거래 밖에서 읽는 경우).
#           A 는 R 을 닫고 새 줄을 넣은 채 3초 기다리고, B 는 A 의 잠금에서 기다렸다가 R 이 이미 닫힌 것을 보고 stale(아무것도 안 씀).
#           결과: 열린 줄 하나(A 의 것), R 의 끝 날짜는 A 가 정한 그대로.
#   join1~4: 초대 합류(고용 형태 코드)가 거래를 연 사이 어드민이 같은 사람의 고용 형태를 바꾼다(미리 읽기 = 이력 없음).
#           바꾸기는 합류의 잠금(같은 열쇠)에서 기다렸다가 합류가 넣은 열린 줄을 보고 stale. 결과: 열린 줄 하나(합류의 것).
#   join5~8: 반대 순서 — 바꾸기가 먼저 잠금을 잡는다. 대상은 아직 멤버십 줄이 없어(합류 전) 바꾸기는 invalid(아무것도 안 씀,
#           J6b 리뷰 — 회사 밖 사람에게 이력을 쓰지 않음)지만 잠금은 거래 끝까지 쥔다. 합류는 기다렸다가 고용 형태 코드대로
#           이력을 넣는다. 결과: 열린 줄 하나(합류의 것).
# 이 스크립트는 거래를 커밋해야 해서(세션이 셋) 회사 하나를 실제로 만들고 끝에 지운다(trap).
set -euo pipefail

DB=(docker exec -i supabase_db_local-sb psql -U postgres -X -v ON_ERROR_STOP=1 -qAt)
U_ADM=$(uuidgen | tr 'A-Z' 'a-z'); U_ST=$(uuidgen | tr 'A-Z' 'a-z')
U_J1=$(uuidgen | tr 'A-Z' 'a-z'); U_J2=$(uuidgen | tr 'A-Z' 'a-z')
ORG=$(uuidgen | tr 'A-Z' 'a-z')
OUT=$(mktemp -d)

cleanup() {
  "${DB[@]}" >/dev/null <<SQL || true
delete from public.organizations where id = '$ORG';
delete from public.profiles where id in ('$U_ADM', '$U_ST', '$U_J1', '$U_J2');
delete from auth.users where id in ('$U_ADM', '$U_ST', '$U_J1', '$U_J2');
SQL
  rm -rf "$OUT"
}
trap cleanup EXIT

"${DB[@]}" >/dev/null <<SQL
insert into auth.users (id, aud, role, email) values
  ('$U_ADM', 'authenticated', 'authenticated', 'j6b-race-adm-${U_ADM:0:8}@example.invalid'),
  ('$U_ST', 'authenticated', 'authenticated', 'j6b-race-st-${U_ST:0:8}@example.invalid'),
  ('$U_J1', 'authenticated', 'authenticated', 'j6b-race-j1-${U_J1:0:8}@example.invalid'),
  ('$U_J2', 'authenticated', 'authenticated', 'j6b-race-j2-${U_J2:0:8}@example.invalid');
insert into public.profiles (id, name, phone_number) values
  ('$U_ADM', 'j6b race adm', '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0')),
  ('$U_ST', 'j6b race st', '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0')),
  ('$U_J1', 'j6b race j1', '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0')),
  ('$U_J2', 'j6b race j2', '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0'));
insert into public.organizations (id, name, slug, timezone, currency_code, country_code, default_locale)
values ('$ORG', 'j6b race', 'j6b-race-${ORG:0:8}', 'Asia/Tokyo', 'JPY', 'JP', 'ja');
insert into public.memberships (organization_id, user_id, role, status, tier) values
  ('$ORG', '$U_ADM', 'owner', 'active', 'admin'),
  ('$ORG', '$U_ST', 'staff', 'active', 'staff');
insert into public.employment_type_history (organization_id, user_id, employment_type, effective_from, created_by_user_id)
values ('$ORG', '$U_ST', 'hourly', '2030-01-01', '$U_ADM');
SQL
R_ID=$("${DB[@]}" -c "select id from public.employment_type_history where organization_id = '$ORG' and user_id = '$U_ST'")

pass=0; fail=0
check() { if [ "$2" = "$3" ]; then pass=$((pass+1)); echo "pass  $1  ($2)"; else fail=$((fail+1)); echo "FAIL  $1  got=$2 want=$3"; fi; }
# 이름(application_name)이 p_name 인 세션이 advisory lock 을 기다리는지(granted = false) · 막는 세션이 있는지
waiting() {
  "${DB[@]}" -c "
    select count(*) filter (where l.locktype = 'advisory' and not l.granted)::text || ':' ||
           coalesce(bool_or(cardinality(pg_blocking_pids(a.pid)) > 0), false)::text
    from pg_stat_activity a join pg_locks l on l.pid = a.pid
    where a.application_name = '$1'"
}
apply_sql() { # actor user type from close_ids close_to
  echo "select public.apply_employment_type_change('$U_ADM', '$ORG', '$1', '$2', '$3', null, '{}', '$4', $5) ->> 'result'"
}

# ── chg: 두 바꾸기가 같은 미리 읽기로 ────────────────────────────────────────────────────────────────
"${DB[@]}" >"$OUT/a.txt" 2>&1 <<SQL &
set application_name = 'j6b_race_a';
begin;
select 'a ' || ($(apply_sql "$U_ST" salaried 2030-02-01 "{$R_ID}" "'2030-01-31'"));
select pg_sleep(3);
commit;
SQL
PID_A=$!
sleep 1
START=$(date +%s)
"${DB[@]}" >"$OUT/b.txt" 2>&1 <<SQL &
set application_name = 'j6b_race_b';
select 'b ' || ($(apply_sql "$U_ST" hourly 2030-03-01 "{$R_ID}" "'2030-02-28'"));
SQL
PID_B=$!
sleep 1
WAIT=$(waiting j6b_race_b)
wait "$PID_A"; wait "$PID_B"
ELAPSED=$(( $(date +%s) - START ))
B_RESULT=$(grep -o 'b .*' "$OUT/b.txt" || cat "$OUT/b.txt")
ST_HISTORY=$("${DB[@]}" -c "select string_agg(employment_type || '@' || effective_from || '~' || coalesce(effective_to::text, 'open'), ' ' order by effective_from)
  from public.employment_type_history where organization_id = '$ORG' and user_id = '$U_ST'")
check "chg1_b_waited_on_advisory_lock(not_granted:blocked)" "$WAIT" "1:true"
check "chg2_b_stale" "$B_RESULT" "b stale"
check "chg3_one_open_row_close_date_kept" "$ST_HISTORY" "hourly@2030-01-01~2030-01-31 salaried@2030-02-01~open"
check "chg4_b_took_until_a_commit" "$([ "$ELAPSED" -ge 1 ] && echo yes || echo no)" "yes"

# ── join: 합류가 먼저, 바꾸기가 뒤 ────────────────────────────────────────────────────────────────
C1="J6R-${ORG:0:6}-1"; C2="J6R-${ORG:0:6}-2"
"${DB[@]}" >/dev/null <<SQL
insert into public.invite_codes (organization_id, code, name, default_role, tier, employment_type, expires_at, max_uses, created_by_user_id) values
  ('$ORG', upper('$C1'), 'r1', 'staff', 'staff', 'salaried', now() + interval '1 day', 5, '$U_ADM'),
  ('$ORG', upper('$C2'), 'r2', 'staff', 'staff', 'salaried', now() + interval '1 day', 5, '$U_ADM');
SQL

"${DB[@]}" >"$OUT/p.txt" 2>&1 <<SQL &
set application_name = 'j6b_race_p';
begin;
select 'p ' || role || ':' || status from public.join_organization_with_invite_code('$U_J1', '$C1');
select pg_sleep(3);
commit;
SQL
PID_P=$!
sleep 1
"${DB[@]}" >"$OUT/q.txt" 2>&1 <<SQL &
set application_name = 'j6b_race_q';
select 'q ' || ($(apply_sql "$U_J1" hourly 2030-01-01 "{}" "null"));
SQL
PID_Q=$!
sleep 1
WAIT=$(waiting j6b_race_q)
wait "$PID_P"; wait "$PID_Q"
Q_RESULT=$(grep -o 'q .*' "$OUT/q.txt" || cat "$OUT/q.txt")
J1_ROWS=$("${DB[@]}" -c "select count(*) filter (where effective_to is null) || ':' || string_agg(employment_type, ',')
  from public.employment_type_history where organization_id = '$ORG' and user_id = '$U_J1'")
check "join1_change_waited_on_join_lock(not_granted:blocked)" "$WAIT" "1:true"
check "join2_change_stale" "$Q_RESULT" "q stale"
check "join3_one_open_row_from_join" "$J1_ROWS" "1:salaried"
check "join4_join_ok" "$(grep -o 'p .*' "$OUT/p.txt" || cat "$OUT/p.txt")" "p staff:active"

# ── join: 바꾸기가 먼저, 합류가 뒤 ────────────────────────────────────────────────────────────────
"${DB[@]}" >"$OUT/r.txt" 2>&1 <<SQL &
set application_name = 'j6b_race_r';
begin;
select 'r ' || ($(apply_sql "$U_J2" hourly 2030-01-01 "{}" "null"));
select pg_sleep(3);
commit;
SQL
PID_R=$!
sleep 1
"${DB[@]}" >"$OUT/s.txt" 2>&1 <<SQL &
set application_name = 'j6b_race_s';
select 's ' || role || ':' || status from public.join_organization_with_invite_code('$U_J2', '$C2');
SQL
PID_S=$!
sleep 1
WAIT=$(waiting j6b_race_s)
wait "$PID_R"; wait "$PID_S"
J2_ROWS=$("${DB[@]}" -c "select count(*) filter (where effective_to is null) || ':' || string_agg(employment_type, ',')
  from public.employment_type_history where organization_id = '$ORG' and user_id = '$U_J2'")
check "join5_join_waited_on_change_lock(not_granted:blocked)" "$WAIT" "1:true"
check "join6_join_ok" "$(grep -o 's .*' "$OUT/s.txt" || cat "$OUT/s.txt")" "s staff:active"
check "join7_one_open_row_from_join" "$J2_ROWS" "1:salaried"
check "join8_change_on_non_member_invalid" "$(grep -o 'r .*' "$OUT/r.txt" || cat "$OUT/r.txt")" "r invalid"
echo "cases $((pass+fail)) | pass $pass | fail $fail"
