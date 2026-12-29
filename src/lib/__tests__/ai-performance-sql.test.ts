/**
 * AI 성과 집계 함수(202702180101, 51e) — 파일 모양은 언제나, 실제 셈은 **로컬 Supabase 에서만**(운영에서 돌리지 않는다).
 *   FOLDY_LOCAL_DB_CONTAINER=supabase_db_local-sb npx vitest run src/lib/__tests__/ai-performance-sql.test.ts
 * 함수가 아직 없으면 먼저: docker exec -i supabase_db_local-sb psql -U postgres -X -v ON_ERROR_STOP=1 < supabase/migrations/202702180101_ai_performance.sql
 * 시험마다 가짜 회사를 만들고 한 트랜잭션 안에서 rollback 한다 — 남는 것이 없다.
 */
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const CONTAINER = process.env.FOLDY_LOCAL_DB_CONTAINER;
const run = promisify(execFile);
const SQL = readFileSync("supabase/migrations/202702180101_ai_performance.sql", "utf8");
const FUNCTIONS = ["ai_performance_outcomes(uuid, timestamptz, timestamptz)", "ai_performance_reply_times(uuid, timestamptz[])", "ai_performance_facts(uuid, timestamptz)"];

if (!CONTAINER) process.stderr.write("[ai-performance-sql] FOLDY_LOCAL_DB_CONTAINER 없음 — 실제 DB 시험은 건너뜀\n");

describe("마이그레이션 모양", () => {
  it("세 함수 모두 stable · search_path 비움 · service_role 만", () => {
    const body = SQL.replace(/^--.*$/gm, "");
    expect(body.match(/create or replace function/g)).toHaveLength(3);
    expect(body.match(/\nstable\nset search_path = ''\n/g)).toHaveLength(3);
    expect(body).not.toMatch(/security definer/i);
    for (const name of FUNCTIONS) {
      expect(body).toContain(`revoke all on function public.${name} from public, anon, authenticated;`);
      expect(body).toContain(`grant execute on function public.${name} to service_role;`);
    }
    expect(body.match(/grant /g)).toHaveLength(3);
    expect(body).not.toMatch(/create index/i);
  });

  it("모든 표 읽기에 회사 조건이 있다", () => {
    const body = SQL.replace(/--.*$/gm, "");
    const reads = body.match(/(?:from|join) public\.(?:ai_auto_replies|ai_auto_samples|guest_messages)/g) ?? [];
    const scoped = body.match(/organization_id = (?:p_organization_id|r\.organization_id)/g) ?? [];
    expect(reads.length).toBeGreaterThan(5);
    expect(scoped).toHaveLength(reads.length);
  });
});

const A = "a0a0a0a0-0000-4000-8000-00000000a501";
const B = "a0a0a0a0-0000-4000-8000-00000000b501";

/** 가짜 회사 둘을 넣고 `sql` 을 돌린 뒤 되돌린다. `|` 로 나뉜 줄. */
async function psql(sql: string): Promise<string[]> {
  const setup = `begin; set local timezone = 'UTC';
    insert into public.organizations (id, name, timezone, currency_code, country_code, default_locale) values
      ('${A}', 'Perf Test Inn', 'America/New_York', 'USD', 'US', 'en'), ('${B}', 'Perf Test Lodge', 'Asia/Tokyo', 'JPY', 'JP', 'ja');
    create temp table conv (org uuid, no int, id uuid default gen_random_uuid()) on commit drop;
    insert into conv (org, no) select o, n from unnest(array['${A}', '${B}']::uuid[]) o, generate_series(1, 30) n;
    insert into public.guest_conversations (id, organization_id, provider, provider_booking_id) select id, org, 'beds24', 'perf-' || no from conv;
    create function pg_temp.msg(o uuid, c int, d text, org_in text, t timestamptz) returns uuid language sql as $f$
      insert into public.guest_messages (organization_id, conversation_id, provider, direction, origin, sent_at)
      select o, id, 'beds24', d, org_in, t from conv where org = o and no = c returning id $f$;
    create function pg_temp.reply(o uuid, c int, t timestamptz, s text, b text, k text, r text[]) returns void language sql as $f$
      insert into public.ai_auto_replies (organization_id, conversation_id, guest_message_id, guest_sent_at, status, body, topic_key, reason_codes, send_at)
      select o, id, pg_temp.msg(o, c, 'guest', 'guest', t), t, s, b, k, r, t + interval '3 minutes' from conv where org = o and no = c $f$;`;
  const { stdout } = await run("docker", ["exec", "-i", CONTAINER!, "psql", "-U", "postgres", "-X", "-At", "-q", "-v", "ON_ERROR_STOP=1", "-c", `${setup}\n${sql}\nrollback;`]);
  return stdout.split("\n").filter(Boolean);
}
const times = (org: string, ...bounds: string[]) => `select week_no, round(median_minutes::numeric, 2), answers from public.ai_performance_reply_times('${org}', array[${bounds.map((b) => `'${b}'`).join(",")}]::timestamptz[]);`;

describe.skipIf(!CONTAINER)("집계 — 로컬 Supabase", () => {
  it("칸 재료: 기간의 [시작, 끝) · 처리 중 뺌 · 빈 본문 · 이유 정리 · 다른 회사 안 섞임", async () => {
    const lines = await psql(`
      select null from (select
        pg_temp.reply('${A}', 1, '2026-12-01T05:00Z', 'sent', 'x', 'wifi', '{}'),
        pg_temp.reply('${A}', 1, '2026-12-01T06:00Z', 'shadow', 'x', 'wifi', '{policy_not_auto}'),
        pg_temp.reply('${A}', 1, '2026-12-01T07:00Z', 'shadow', 'x', 'wifi', '{stale}'),
        pg_temp.reply('${A}', 2, '2026-12-01T08:00Z', 'skipped', '  ', null, '{topic_unknown,no_evidence,topic_unknown}'),
        pg_temp.reply('${A}', 3, '2026-12-01T09:00Z', 'handed_off', null, null, '{forbidden.refund,handoff:refund,severity:high}'),
        pg_temp.reply('${A}', 4, '2026-12-01T10:00Z', 'new', null, null, '{}'),
        pg_temp.reply('${A}', 4, '2026-12-01T11:00Z', 'picked', null, null, '{}'),
        pg_temp.reply('${A}', 5, '2026-12-01T04:59:59Z', 'sent', 'x', 'wifi', '{}'),
        pg_temp.reply('${A}', 5, '2026-12-02T05:00Z', 'sent', 'x', 'wifi', '{}'),
        pg_temp.reply('${A}', 6, '2026-12-01T12:00Z', 'sent', 'y', 'wifi', '{}'),
        pg_temp.reply('${B}', 1, '2026-12-01T06:00Z', 'sent', 'x', 'parking', '{}')) q;
      -- 직원이 「지금 보내기」를 누른 줄
      update public.ai_auto_replies set acted_by = (select id from public.profiles limit 1), acted_at = now() where organization_id = '${A}' and body = 'y';
      set local role service_role;
      select e->>'status', e->>'by_staff', e->>'has_body', coalesce(e->>'topic_key', '-'), e->>'reasons', e->>'n'
        from jsonb_array_elements(public.ai_performance_outcomes('${A}', '2026-12-01T05:00Z', '2026-12-02T05:00Z')) e order by 1, 2, 3;
      select public.ai_performance_outcomes('${A}', '2025-01-01', '2025-01-02');`);
    expect(lines).toEqual([
      'handed_off|false|false|-|["forbidden.refund"]|1',
      "sent|false|true|wifi|[]|1",
      "sent|true|true|wifi|[]|1",
      "shadow|false|true|wifi|[]|2",
      'skipped|false|false|-|["no_evidence", "topic_unknown"]|1',
      "[]",
    ]);
  }, 30_000);

  it("첫 답변 시간: 이어 보낸 글 · 밖에서 보낸 글 · 자동 안내 · 12시간 · 주 경계", async () => {
    const lines = await psql(`
      select null from (select
        -- 주 경계 앞에서 시작해 이어 보낸 글은 새 질문이 아니다
        pg_temp.msg('${A}', 1, 'guest', 'guest', '2026-12-06T23:58Z'), pg_temp.msg('${A}', 1, 'guest', 'guest', '2026-12-07T00:01Z'), pg_temp.msg('${A}', 1, 'host', 'staff', '2026-12-07T00:08Z'),
        -- 자동 안내는 답도, 앞 글도 아니다: 10:00 질문 → 10:20 답 = 20분
        pg_temp.msg('${A}', 2, 'guest', 'guest', '2026-12-07T10:00Z'), pg_temp.msg('${A}', 2, 'host', 'auto_rule', '2026-12-07T10:02Z'),
        pg_temp.msg('${A}', 2, 'guest', 'guest', '2026-12-07T10:04Z'), pg_temp.msg('${A}', 2, 'host', 'ai_auto', '2026-12-07T10:20Z'),
        -- 5분 넘게 떨어지면 새 질문: 40 · 30분
        pg_temp.msg('${A}', 3, 'guest', 'guest', '2026-12-08T10:00Z'), pg_temp.msg('${A}', 3, 'guest', 'guest', '2026-12-08T10:10Z'), pg_temp.msg('${A}', 3, 'host', 'ai_draft', '2026-12-08T10:40Z'),
        -- 12시간 뒤 답은 세지 않는다
        pg_temp.msg('${A}', 4, 'guest', 'guest', '2026-12-09T00:00Z'), pg_temp.msg('${A}', 4, 'host', 'staff', '2026-12-09T12:01Z'),
        -- 답은 다음 주로 넘어가도 질문한 주에 센다: 100분
        pg_temp.msg('${A}', 5, 'guest', 'guest', '2026-12-13T23:00Z'), pg_temp.msg('${A}', 5, 'host', 'staff', '2026-12-14T00:40Z'),
        -- 첫 답이 Foldy 밖에서 나갔다 — 뒤의 Foldy 답으로 시간을 재지 않는다. 답 뒤에 밖에서 보낸 글은 상관없다(5분)
        pg_temp.msg('${A}', 6, 'guest', 'guest', '2026-12-15T10:00Z'), pg_temp.msg('${A}', 6, 'host', null, '2026-12-15T10:01Z'), pg_temp.msg('${A}', 6, 'host', 'staff', '2026-12-15T15:00Z'),
        pg_temp.msg('${A}', 7, 'guest', 'guest', '2026-12-22T10:00Z'), pg_temp.msg('${A}', 7, 'host', 'staff', '2026-12-22T10:05Z'), pg_temp.msg('${A}', 7, 'host', null, '2026-12-22T10:06Z'),
        -- 다른 회사
        pg_temp.msg('${B}', 1, 'guest', 'guest', '2026-12-08T10:00Z'), pg_temp.msg('${B}', 1, 'host', 'staff', '2026-12-08T10:01Z')) q;
      set local role service_role;
      ${times(A, "2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28")}`);
    expect(lines).toEqual(["1|10.00|1", "2|35.00|4", "4|5.00|1"]);
  }, 30_000);

  it("정한 계산식(대화 전체의 바로 앞 글로 묶기)과 무작위 자료에서 같다", async () => {
    const [result] = await psql(`
      select setseed(0.42);
      insert into public.guest_messages (organization_id, conversation_id, provider, direction, origin, sent_at)
        select c.org, c.id, 'beds24', case when d < 0.55 then 'guest' when d < 0.95 then 'host' else 'system' end,
               case when d < 0.55 then 'guest' when d < 0.95 then (array['staff', 'ai_draft', 'ai_auto', 'auto_rule', null])[1 + floor(random() * 5)::int] else 'system' end,
               timestamptz '2026-11-30' + (sum(power(random(), 6) * 900 + 0.01) over (partition by c.id order by n)) * interval '1 minute'
          from conv c, generate_series(1, 300) n, lateral (select random() + 0 * n as d) r;
      with g as (select conversation_id, sent_at, direction, lag(sent_at) over w prev, lag(direction) over w pd from public.guest_messages
                  where organization_id = '${A}' and direction in ('guest', 'host') and (direction = 'guest' or origin in ('staff', 'ai_draft', 'ai_auto'))
                  window w as (partition by conversation_id order by sent_at)),
      q as (select *, floor(extract(epoch from sent_at - timestamptz '2026-12-07') / 604800)::int + 1 as wk from g
             where direction = 'guest' and (pd is distinct from 'guest' or sent_at - prev > interval '5 minutes') and sent_at >= '2026-12-07' and sent_at < '2027-01-04'),
      a as (select q.wk, (select min(h.sent_at) from g h where h.conversation_id = q.conversation_id and h.direction = 'host' and h.sent_at > q.sent_at and h.sent_at <= q.sent_at + interval '12 hours') - q.sent_at as d, q.conversation_id c, q.sent_at s from q),
      b as (select a.wk, a.d from a where a.d is not null and not exists (select 1 from public.guest_messages o where o.conversation_id = a.c and o.direction = 'host' and o.origin is null and o.sent_at > a.s and o.sent_at < a.s + a.d)),
      want as (select wk, round((percentile_cont(0.5) within group (order by extract(epoch from d)) / 60)::numeric, 4) m, count(*) n from b group by wk),
      got as (select week_no wk, round(median_minutes::numeric, 4) m, answers n from public.ai_performance_reply_times('${A}', array['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04']::timestamptz[]))
      select (select count(*) from want), (select sum(n) > 100 from want), (select count(*) from (table want except table got) x), (select count(*) from (table got except table want) y);`).then((lines) => lines.filter((line) => line.includes("|")));
    expect(result).toBe("4|t|0|0");
  }, 60_000);

  it("다른 점은 점수에 들어가는 비교만, 첫 자동 발송, 기록 유무", async () => {
    const lines = await psql(`
      select null from (select
        pg_temp.reply('${A}', 1, '2026-12-03T00:00Z', 'sent', 'x', 'wifi', '{}'), pg_temp.reply('${A}', 2, '2026-12-02T00:00Z', 'sent', 'x', 'wifi', '{}'),
        pg_temp.reply('${A}', 3, '2026-12-01T00:00Z', 'confirmed', 'x', 'wifi', '{}')) q;
      -- 가장 이른 sent 지만 직원이 누른 것 — 첫 자동 발송이 아니다
      select null from (select pg_temp.reply('${A}', 4, '2026-11-30T00:00Z', 'sent', 'y', 'wifi', '{}')) q;
      update public.ai_auto_replies set acted_at = now() where organization_id = '${A}' and body = 'y';
      insert into public.ai_auto_samples (organization_id, conversation_id, guest_message_id, topic_key, verdict, difference, counted, compared_at)
        select r.organization_id, r.conversation_id, r.guest_message_id, 'wifi', v.verdict, v.difference, v.counted, v.at::timestamptz
          from (select *, row_number() over (order by guest_sent_at) n from public.ai_auto_replies where organization_id = '${A}' and body = 'x') r
          join (values (1, 'different', 'time', true, '2026-12-05'), (2, 'different', null, true, '2026-12-05'), (3, 'different', 'time', false, '2026-12-05')) v(n, verdict, difference, counted, at) on v.n = r.n;
      set local role service_role;
      select f->'differences', (f->>'first_auto_at')::timestamptz = '2026-12-02T00:03Z', f->'has_rows' from public.ai_performance_facts('${A}', '2026-12-01') f;
      select public.ai_performance_facts('${A}', '2026-12-06')->'differences';
      select public.ai_performance_facts('${B}', '2026-12-01');`);
    expect(lines).toEqual(['{"time": 1, "other": 1}|t|true', "{}", '{"has_rows": false, "differences": {}, "first_auto_at": null}']);
  }, 30_000);

  it("로그인 사용자 · 익명은 부를 수 없다", async () => {
    const calls = [`ai_performance_outcomes('${A}', now(), now())`, `ai_performance_reply_times('${A}', array[now(), now()])`, `ai_performance_facts('${A}', now())`];
    for (const role of ["authenticated", "anon"]) {
      for (const each of calls) await expect(psql(`set local role ${role}; select public.${each};`)).rejects.toThrow(/permission denied for function/);
    }
  }, 60_000);
});
