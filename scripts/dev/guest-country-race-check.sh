#!/usr/bin/env bash
# 손님 나라 동시 저장 확인 — **로컬 전용**. 운영 DB 에 돌리지 않는다.
# 202701160101 적용 뒤: bash scripts/dev/guest-country-race-check.sh
#
# 세션 A 가 거래를 열어 저장한 채 2초 기다리고, 그 사이 세션 B 가 같은 예약을 upsert 한다. B 가 A 를 기다렸는지
# (pg_blocking_pids)와 둘 다 커밋한 뒤의 나라를 본다. 줄이 없을 때(둘 다 INSERT)와 있을 때(둘 다 UPDATE) 모두 본다.
# 커밋해야 하는 시험이라 회사 하나를 만들고 끝에 지운다(trap).
set -euo pipefail

DB=(docker exec -i supabase_db_local-sb psql -U postgres -X -v ON_ERROR_STOP=1 -qAt)
ORG=$(uuidgen | tr 'A-Z' 'a-z')
TAG="gc-race-${ORG:0:8}"
FAIL=0
# 예약을 먼저 지운다 — 회사를 바로 지우면 예약 삭제 트리거가 없어진 회사의 통계 줄을 만들려다 막힌다.
cleanup() {
  "${DB[@]}" -c "delete from public.reservations where organization_id = '$ORG'" -c "delete from public.organizations where id = '$ORG'" >/dev/null || true
}
trap cleanup EXIT

"${DB[@]}" -c "insert into public.organizations (id, name, slug, timezone, currency_code, country_code, default_locale)
  values ('$ORG', 'guest country race', '$TAG', 'Asia/Tokyo', 'JPY', 'JP', 'ja')" >/dev/null

# $1 열쇠 · $2 나라(빈 값 = null) · $3 근거
save_sql() {
  local pair="null, null"
  [[ -n "$2" ]] && pair="'$2', '$3'"
  cat <<SQL
insert into public.reservations (organization_id, source, source_reservation_id, property_name, room_label, guest_name, check_in_date, check_out_date, status, raw_payload, guest_country, guest_country_source)
values ('$ORG', 'Airbnb', '$1::room::R', 'P', 'R', 'G', '2026-01-01', '2026-01-03', 'confirmed', '{"bookId":"$1"}', $pair)
on conflict (organization_id, source, source_reservation_id) do update
  set raw_payload = excluded.raw_payload, guest_country = excluded.guest_country, guest_country_source = excluded.guest_country_source;
SQL
}

# 이름 · 열쇠 · 먼저 있는 줄(0/1) · A 나라 · A 근거 · B 나라 · B 근거 · 기대
run_case() {
  local name=$1 key=$2 seeded=$3 want=$8
  [[ $seeded == 1 ]] && save_sql "$key" "" "" | "${DB[@]}" >/dev/null
  { echo "set application_name = '$TAG-a'; begin; set local role service_role;"; save_sql "$key" "$4" "$5"; echo "select pg_sleep(2); commit;"; } | "${DB[@]}" >/dev/null &
  local a=$!
  for _ in $(seq 1 30); do
    [[ $("${DB[@]}" -c "select count(*) from pg_stat_activity where application_name = '$TAG-a' and query like '%pg_sleep%'") == 1 ]] && break
    sleep 0.05
  done
  { echo "set application_name = '$TAG-b'; begin; set local role service_role;"; save_sql "$key" "$6" "$7"; echo "commit;"; } | "${DB[@]}" >/dev/null &
  local b=$!
  sleep 0.6
  local blocked
  blocked=$("${DB[@]}" -c "select count(*) from pg_stat_activity w join pg_stat_activity h on h.pid = any (pg_blocking_pids(w.pid)) where w.application_name = '$TAG-b' and h.application_name = '$TAG-a'")
  wait $a; wait $b
  local seen
  seen=$("${DB[@]}" -c "select coalesce(guest_country, '-') || '/' || coalesce(guest_country_source, '-') from public.reservations where organization_id = '$ORG' and source_reservation_id = '$key::room::R'")
  if [[ $seen == "$want" && $blocked == 1 ]]; then echo "$name | PASS | $seen · 기다림 $blocked"; else echo "$name | FAIL | $seen (기대 $want) · 기다림 $blocked"; FAIL=1; fi
}

run_case "둘 다 새 줄: 강한 값 → 빈 값" r1 0 HK phone "" "" HK/phone
run_case "둘 다 새 줄: 약한 값 → 강한 값" r2 0 KR language HK phone HK/phone
run_case "둘 다 고침: 강한 값 → 약한 값" r3 1 US channel KR language US/channel
run_case "둘 다 고침: 강한 값 → 빈 값" r4 1 HK phone "" "" HK/phone
run_case "둘 다 고침: 같은 근거의 새 값" r5 1 HK phone SG phone SG/phone
exit $FAIL
