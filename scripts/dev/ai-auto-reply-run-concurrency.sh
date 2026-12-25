#!/usr/bin/env bash
# 묶음 G-2 — 두 연결이 동시에 잡기 · 큐 넣기를 해도 한 번만 들어가는지. **로컬 DB 전용**(docs/product/51d §5).
# 두 연결이 서로의 자료를 봐야 해서 커밋한다: 임시 회사 하나를 만들고 끝에(실패해도) 지운다. 있는 회사 자료는 건드리지 않는다.
# 도는 동안 로컬 cron(guest-messages-ai)을 잠시 끄고 끝에 원래대로 돌린다 — 임시 회사 때문에 cron 이 앱을 부르지 않게.
# 돌리기: bash scripts/dev/ai-auto-reply-run-concurrency.sh   → 마지막 줄 「FAIL 0」 이어야 함.
set -euo pipefail
DB=supabase_db_local-sb
ORG=99999999-0000-4000-8000-0000000002a0
N=20
q() { docker exec -i "$DB" psql -U postgres -At -v ON_ERROR_STOP=1 "$@"; }

WAS_ACTIVE=$(q -c "select coalesce((select active::text from cron.job where jobname = 'guest-messages-ai'), 'none')")
cleanup() {
  q -c "delete from public.organizations where id = '$ORG'" >/dev/null
  if [ "$WAS_ACTIVE" = "true" ]; then
    q -c "select cron.alter_job((select jobid from cron.job where jobname = 'guest-messages-ai'), active := true)" >/dev/null
  fi
}
trap cleanup EXIT
if [ "$WAS_ACTIVE" = "true" ]; then
  q -c "select cron.alter_job((select jobid from cron.job where jobname = 'guest-messages-ai'), active := false)" >/dev/null
fi

q >/dev/null <<SQL
begin;
insert into public.organizations (id, name, timezone, currency_code, country_code, default_locale)
values ('$ORG', 'sim concurrency', 'Pacific/Auckland', 'NZD', 'NZ', 'en');
insert into public.ai_org_settings (organization_id, enabled, auto_started_at) values ('$ORG', true, now() - interval '1 hour');
insert into public.ai_consents (organization_id, kind, text_version) values ('$ORG', 'auto_send_terms', 'sim');
insert into public.guest_conversations (id, organization_id, provider, provider_booking_id)
select gen_random_uuid(), '$ORG', 'beds24', 'sim-conc-' || g from generate_series(1, $N) g;
insert into public.guest_messages (organization_id, conversation_id, provider, direction, body, sent_at)
select '$ORG', c.id, 'beds24', 'guest', 'q', now() - interval '10 minutes' from public.guest_conversations c where c.organization_id = '$ORG';
select public.ai_auto_reply_find_new('$ORG', now());
commit;
SQL

FAIL=0
check() { if [ "$2" = "$3" ]; then echo "$1 | PASS | $2"; else echo "$1 | FAIL | $2 (want $3)"; FAIL=$((FAIL + 1)); fi; }

# 1) 잡기 — 두 연결이 같은 때에, 잡은 채로 1초 머문다.
claim() { q -c "begin; select count(*) from public.ai_auto_reply_claim('$ORG', now(), 12); select pg_sleep(1); commit;" | sed -n 2p; }
claim > "$TMPDIR/conc-a.$$" & PA=$!
sleep 0.3
claim > "$TMPDIR/conc-b.$$" & PB=$!
wait $PA $PB
A=$(cat "$TMPDIR/conc-a.$$"); B=$(cat "$TMPDIR/conc-b.$$")
check "잡기: 두 연결이 가져간 줄 수의 합 = 전체(겹침 없음)" "$((A + B))" "$N"
check "잡기: 먼저 온 연결은 한도만큼" "$A" "12"
check "잡기: 줄마다 한 번만(attempts 1)" "$(q -c "select count(*) || '/' || max(attempts) from public.ai_auto_replies where organization_id = '$ORG' and status = 'picked'")" "$N/1"

# 2) 큐 넣기 — 두 연결이 같은 줄들을 같은 때에.
q -c "update public.ai_auto_replies set status = 'waiting', mode = 'auto', body = 'stored', body_lang = 'en', topic_key = 'wifi', send_at = now() - interval '1 minute' where organization_id = '$ORG'" >/dev/null
enqueue() {
  q -c "begin; select string_agg(x.result || ':' || x.n, ',' order by x.result) from (select e.result, count(*) as n from public.ai_auto_replies r, lateral public.ai_auto_reply_enqueue('$ORG', r.id, 'answer', 'notice', now(), 'auto', null, true) e where r.organization_id = '$ORG' group by e.result) x; select pg_sleep(1); commit;" | sed -n 2p
}
enqueue > "$TMPDIR/conc-a.$$" & PA=$!
sleep 0.3
enqueue > "$TMPDIR/conc-b.$$" & PB=$!
wait $PA $PB
check "큐 넣기: 먼저 온 연결 = 모두 ok" "$(cat "$TMPDIR/conc-a.$$")" "ok:$N"
check "큐 넣기: 기다렸다 들어온 연결 = 모두 already_done" "$(cat "$TMPDIR/conc-b.$$")" "already_done:$N"
check "큐 줄 · 대기 메시지 · 답 줄 = 한 번씩" "$(q -c "select (select count(*) from public.guest_message_outbox where organization_id = '$ORG' and kind = 'ai') || '/' || (select count(*) from public.guest_messages where organization_id = '$ORG' and direction = 'host') || '/' || (select count(*) from public.ai_auto_replies where organization_id = '$ORG' and status = 'queued')")" "$N/$N/$N"
rm -f "$TMPDIR/conc-a.$$" "$TMPDIR/conc-b.$$"
echo "FAIL $FAIL"
[ "$FAIL" = 0 ]
