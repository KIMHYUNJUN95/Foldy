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
# 이 스크립트는 거래를 커밋해야 해서(세션이 셋) 회사 하나를 실제로 만들고 끝에 지운다(trap).
set -euo pipefail

DB=(docker exec -i supabase_db_local-sb psql -U postgres -X -v ON_ERROR_STOP=1 -qAt)
U_ADM=$(uuidgen | tr 'A-Z' 'a-z'); U_A2=$(uuidgen | tr 'A-Z' 'a-z'); U_ST=$(uuidgen | tr 'A-Z' 'a-z')
ORG=$(uuidgen | tr 'A-Z' 'a-z')
OUT=$(mktemp -d)

cleanup() {
  "${DB[@]}" >/dev/null <<SQL || true
delete from public.organizations where id = '$ORG';
delete from public.profiles where id in ('$U_ADM', '$U_A2', '$U_ST');
delete from auth.users where id in ('$U_ADM', '$U_A2', '$U_ST');
SQL
  rm -rf "$OUT"
}
trap cleanup EXIT

"${DB[@]}" >/dev/null <<SQL
insert into auth.users (id, aud, role, email) values
  ('$U_ADM', 'authenticated', 'authenticated', 'j5-race-adm-${U_ADM:0:8}@example.invalid'),
  ('$U_A2', 'authenticated', 'authenticated', 'j5-race-a2-${U_A2:0:8}@example.invalid'),
  ('$U_ST', 'authenticated', 'authenticated', 'j5-race-st-${U_ST:0:8}@example.invalid');
insert into public.profiles (id, name, phone_number) values
  ('$U_ADM', 'j5 race adm', '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0')),
  ('$U_A2', 'j5 race a2', '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0')),
  ('$U_ST', 'j5 race st', '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0'));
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
echo "cases $((pass+fail)) | pass $pass | fail $fail"
