#!/usr/bin/env bash
# 0-J J3c 어드민 혼자 본인 승인 — 동시성 시험(**로컬 전용**). 운영 DB 에서 돌리지 않는다.
# 두 psql 세션: A 가 「두 번째 어드민 추가」(새 멤버십 INSERT 또는 스태프 → 어드민 단계 올림)를 열어 두고 커밋하지 않은 채
# B 가 어드민 1명의 본인 신청에 approve_annual_leave_request_sole_admin 을 부른다. B 는 A 가 끝날 때까지 기다리고, A 가 커밋하면
# not_sole(신청은 대기 그대로), A 가 되돌리면 ok 여야 한다. 회사 · 사람은 이 스크립트가 만들고 끝에 지운다(사람 이름 · 메일 없음).
# 실행: bash scripts/dev/0j-j3c-sole-admin-concurrency.sh [컨테이너 이름, 기본 supabase_db_local-sb]
set -euo pipefail
C="${1:-supabase_db_local-sb}"
psqlq() { docker exec -i "$C" psql -U postgres -X -At -v ON_ERROR_STOP=1 "$@"; }

run_case() {
  local mode="$1" finish="$2"   # mode: insert | promote · finish: commit | rollback
  local ids org adm st newp req
  ids=$(psqlq <<'SQL'
with p as (
  insert into public.profiles (id, name, phone_number)
  select gen_random_uuid(), 'j3c conc ' || s, '+81-90-' || lpad((floor(random() * 1e8))::bigint::text, 8, '0')
  from unnest(array['adm', 'st', 'new']) s returning id, name
), o as (
  insert into public.organizations (name, slug, timezone, currency_code, country_code, default_locale)
  values ('j3c conc org', 'j3c-conc-' || substr(md5(random()::text), 1, 10), 'Asia/Tokyo', 'JPY', 'JP', 'ja') returning id
)
select (select id from o) || ' ' || (select id from p where name like '%adm') || ' ' || (select id from p where name like '% st')
       || ' ' || (select id from p where name like '%new');
SQL
)
  read -r org adm st newp <<<"$ids"
  psqlq -c "insert into public.memberships (organization_id, user_id, role, status, tier) values
    ('$org', '$adm', 'owner', 'active', 'admin'), ('$org', '$st', 'staff', 'active', 'staff');" >/dev/null
  req=$(psqlq -c "insert into public.annual_leave_requests (organization_id, user_id, applicant_name, leave_type, start_date, end_date,
    days_count, reason, emergency_contact, status, submitted_at) values ('$org', '$adm', 'sim', 'other', date '2027-02-01', date '2027-02-01',
    1, 'sim', '+81-90-0000-0000', 'requested', now()) returning id;" | head -1)

  local change
  if [ "$mode" = insert ]; then
    change="insert into public.memberships (organization_id, user_id, role, status, tier) values ('$org', '$newp', 'office_admin', 'active', 'admin');"
  else
    change="update public.memberships set tier = 'admin' where organization_id = '$org' and user_id = '$st';"
  fi

  # 세션 A: 바꾸고 3초 들고 있다가 끝냄.
  ( psqlq -c "begin; $change select pg_sleep(3); $finish;" >/dev/null ) &
  local apid=$!
  sleep 1
  # 세션 B: A 가 열려 있는 동안 부른다.
  local t0 t1 res status
  t0=$(date +%s)
  res=$(psqlq -c "select public.approve_annual_leave_request_sole_admin('$org', '$req', '$adm', null, null);" | head -1)
  t1=$(date +%s)
  wait "$apid"
  status=$(psqlq -c "select status || ' / ' || coalesce(approval_kind, '-') from public.annual_leave_requests where id = '$req';" | head -1)
  printf '%-8s %-9s → %-9s 기다림 %ss  신청 %s\n' "$mode" "$finish" "$res" "$((t1 - t0))" "$status"

  # 정리 — 마지막 어드민 막기 트리거를 잠시 끄고(이 세션만) 시험 행을 지운다.
  psqlq >/dev/null <<SQL
begin;
set local session_replication_role = replica;
delete from public.annual_leave_requests where organization_id = '$org';
delete from public.memberships where organization_id = '$org';
delete from public.organizations where id = '$org';
delete from public.profiles where id in ('$adm', '$st', '$newp');
commit;
SQL
}

echo "mode     A 끝       → B 결과    (기대: commit → not_sole · 대기 / rollback → ok · 승인)"
run_case insert commit
run_case insert rollback
run_case promote commit
run_case promote rollback
