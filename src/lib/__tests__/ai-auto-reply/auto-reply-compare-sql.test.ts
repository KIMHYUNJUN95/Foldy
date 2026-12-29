/**
 * 비교한 직원 글 기록(202702190101, 51d §5-16) — 파일 모양은 언제나, 실제 함수는 **로컬 Supabase 에서만**(운영에서 돌리지 않는다).
 *   FOLDY_LOCAL_DB_CONTAINER=supabase_db_local-sb npx vitest run src/lib/__tests__/ai-auto-reply/auto-reply-compare-sql.test.ts
 * 아직 적용하지 않은 DB 면 먼저: docker exec -i supabase_db_local-sb psql -U postgres -X -v ON_ERROR_STOP=1 < supabase/migrations/202702190101_ai_compare_staff_answer.sql
 * 시험마다 가짜 회사를 만들고 한 트랜잭션 안에서 rollback 한다 — 남는 것이 없다.
 */
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const CONTAINER = process.env.FOLDY_LOCAL_DB_CONTAINER;
const run = promisify(execFile);
const NEW = readFileSync("supabase/migrations/202702190101_ai_compare_staff_answer.sql", "utf8");
const OLD = readFileSync("supabase/migrations/202702120102_ai_auto_score_counted.sql", "utf8");
const SIGNATURE = "public.ai_auto_reply_record_sample(uuid, uuid, text, timestamptz, text, uuid[])";

if (!CONTAINER) process.stderr.write("[auto-reply-compare-sql] FOLDY_LOCAL_DB_CONTAINER 없음 — 실제 DB 시험은 건너뜀\n");

describe("마이그레이션 모양", () => {
  const code = NEW.replace(/^\s*--.*$/gm, "");

  it("옛 서명을 지우고 새 함수 하나만 — security definer · search_path 비움 · service_role 만", () => {
    expect(code).toContain("drop function if exists public.ai_auto_reply_record_sample(uuid, uuid, text, timestamptz, text);");
    expect(code.match(/create (?:or replace )?function/g)).toHaveLength(1);
    expect(code).toContain("security definer\nset search_path = ''");
    expect(code).toContain("p_staff_message_ids uuid[] default null");
    expect(code).toContain(`revoke all on function ${SIGNATURE} from public, anon, authenticated;`);
    expect(code).toContain(`grant execute on function ${SIGNATURE} to service_role;`);
    expect(code.match(/grant /g)).toHaveLength(1);
  });

  it("「다시 물음」 · 점수 계산은 앞 정의와 글자까지 같다", () => {
    const part = (sql: string) => {
      const from = sql.indexOf("p_verdict is null or public.ai_auto_reply_counts(v_row.reason_codes),");
      return sql.slice(from, sql.indexOf("p_now)", from));
    };
    expect(part(OLD)).toContain("interval '24 hours'");
    expect(part(NEW)).toBe(part(OLD));
  });
});

const A = "a0a0a0a0-0000-4000-8000-00000000a601";
const B = "a0a0a0a0-0000-4000-8000-00000000b601";

/** 가짜 회사 둘 · 대화 셋(A1 · A2 · B1)과 글을 넣고 `sql` 을 돌린 뒤 되돌린다. `pg_temp.v('이름')` = 그 줄 id. */
async function psql(sql: string): Promise<string[]> {
  const setup = `begin; set local timezone = 'UTC';
    insert into public.organizations (id, name, timezone, currency_code, country_code, default_locale) values
      ('${A}', 'Compare Test Inn', 'Asia/Tokyo', 'JPY', 'JP', 'ja'), ('${B}', 'Compare Test Lodge', 'America/New_York', 'USD', 'US', 'en');
    create temp table ids (name text primary key, id uuid default gen_random_uuid()) on commit drop;
    grant select on ids to service_role, authenticated;
    insert into ids (name) values ('A1'), ('A2'), ('B1'), ('gA1'), ('hA1'), ('hA1b'), ('gA1later'), ('hA2'), ('hB1'), ('rA1');
    create function pg_temp.v(n text) returns uuid language sql as $f$ select id from ids where name = n $f$;
    insert into public.guest_conversations (id, organization_id, provider, provider_booking_id) values
      (pg_temp.v('A1'), '${A}', 'beds24', 'cmp-1'), (pg_temp.v('A2'), '${A}', 'beds24', 'cmp-2'), (pg_temp.v('B1'), '${B}', 'beds24', 'cmp-1');
    insert into public.guest_messages (id, organization_id, conversation_id, provider, direction, origin, body, sent_at) values
      (pg_temp.v('gA1'), '${A}', pg_temp.v('A1'), 'beds24', 'guest', 'guest', 'q', '2026-12-01T01:00Z'),
      (pg_temp.v('hA1'), '${A}', pg_temp.v('A1'), 'beds24', 'host', 'staff', 'a', '2026-12-01T01:10Z'),
      (pg_temp.v('hA1b'), '${A}', pg_temp.v('A1'), 'beds24', 'host', null, 'b', '2026-12-01T01:20Z'),
      (pg_temp.v('gA1later'), '${A}', pg_temp.v('A1'), 'beds24', 'guest', 'guest', 'q2', '2026-12-01T01:30Z'),
      (pg_temp.v('hA2'), '${A}', pg_temp.v('A2'), 'beds24', 'host', 'staff', 'c', '2026-12-01T01:10Z'),
      (pg_temp.v('hB1'), '${B}', pg_temp.v('B1'), 'beds24', 'host', 'staff', 'd', '2026-12-01T01:10Z');
    insert into public.ai_auto_replies (id, organization_id, conversation_id, guest_message_id, guest_sent_at, status, body, topic_key, reason_codes) values
      (pg_temp.v('rA1'), '${A}', pg_temp.v('A1'), pg_temp.v('gA1'), '2026-12-01T01:00Z', 'shadow', 'x', 'wifi', '{policy_not_auto}');
    create function pg_temp.try(q text) returns text language plpgsql as $f$ declare o text; begin execute q into o; return coalesce(o, 'null'); exception when others then return sqlstate; end $f$;`;
  const { stdout } = await run("docker", ["exec", "-i", CONTAINER!, "psql", "-U", "postgres", "-X", "-At", "-q", "-v", "ON_ERROR_STOP=1", "-c", `${setup}\n${sql}\nrollback;`]);
  return stdout.split("\n").filter(Boolean);
}
const record = (verdict: string, ids: string, org = A) =>
  `public.ai_auto_reply_record_sample(p_organization_id => '${org}', p_reply_id => pg_temp.v('rA1'), p_verdict => ${verdict}, p_now => now(), p_difference => null, p_staff_message_ids => ${ids})`;
const attempt = (call: string) => `select pg_temp.try($q$select ${call}$q$);`;

describe.skipIf(!CONTAINER)("비교한 직원 글 적기 — 로컬 Supabase", () => {
  it("그 대화의 직원 글을 적고, 두 번째는 받지 않는다", async () => {
    expect(
      await psql(`set local role service_role;
        select ${record("'same'", "array[pg_temp.v('hA1'), pg_temp.v('hA1b')]")};
        select ${record("'different'", "array[pg_temp.v('hA1')]")};
        select verdict, counted, reasked, staff_message_ids = array[pg_temp.v('hA1'), pg_temp.v('hA1b')] from public.ai_auto_samples where organization_id = '${A}';`),
    ).toEqual(["t", "f", "same|t|f|t"]);
  }, 30_000);

  it("지금 배포된 앱의 부르기(이름 붙은 인자 4개 · 5개)가 그대로 된다 — 직원 글은 null", async () => {
    const old = (extra: string) => `public.ai_auto_reply_record_sample(p_organization_id => '${A}', p_reply_id => pg_temp.v('rA1'), p_verdict => 'different', p_now => now()${extra})`;
    for (const extra of ["", ", p_difference => 'time'"])
      expect(await psql(`set local role service_role; select ${old(extra)}; select coalesce(difference, '-'), staff_message_ids is null from public.ai_auto_samples where organization_id = '${A}';`)).toEqual(["t", `${extra ? "time" : "-"}|t`]);
    expect(await psql("select count(*) from pg_proc where proname = 'ai_auto_reply_record_sample';")).toEqual(["1"]);
  }, 30_000);

  it("다른 회사 · 다른 대화 · 고객 글 · 없는 글 · 겹친 id · 빈 목록 · 판정 없음은 거절하고 줄을 건드리지 않는다", async () => {
    const bad = ["array[pg_temp.v('hB1')]", "array[pg_temp.v('hA1'), pg_temp.v('hB1')]", "array[pg_temp.v('hA2')]", "array[pg_temp.v('gA1later')]", "array[gen_random_uuid()]", "array[pg_temp.v('hA1'), pg_temp.v('hA1')]", "array[pg_temp.v('hA1'), null]", "array[]::uuid[]", "array_fill(pg_temp.v('hA1'), array[21])"];
    const lines = await psql(`set local role service_role;
      ${bad.map((ids) => attempt(record("'same'", ids))).join("\n")}
      ${attempt(record("null", "array[pg_temp.v('hA1')]"))}
      ${attempt(record("'same'", "array[pg_temp.v('hB1')]", B))}
      select count(*) from public.ai_auto_samples where organization_id in ('${A}', '${B}');
      select compared_at is null from public.ai_auto_replies where id = pg_temp.v('rA1');`);
    expect(lines).toEqual([...bad.map(() => "22023"), "22023", "false", "0", "t"]);
  }, 30_000);

  it("표에 바로 적어도 판정 없는 줄 · 20개 넘는 목록은 막힌다", async () => {
    const insert = (verdict: string, ids: string) =>
      `select pg_temp.try($q$insert into public.ai_auto_samples (organization_id, conversation_id, guest_message_id, topic_key, verdict, staff_message_ids) values ('${A}', pg_temp.v('A1'), pg_temp.v('gA1'), 'wifi', ${verdict}, ${ids}) returning 'ok'$q$);`;
    expect(await psql([insert("null", "array[pg_temp.v('hA1')]"), insert("'same'", "array_fill(pg_temp.v('hA1'), array[21])"), insert("'same'", "array[]::uuid[]"), insert("'same'", "array[pg_temp.v('hA1')]")].join("\n"))).toEqual(["23514", "23514", "23514", "ok"]);
  }, 30_000);

  it("로그인 사용자 · 비로그인은 실행하지 못한다", async () => {
    expect(await psql(`select has_function_privilege(r, '${SIGNATURE}', 'execute') from unnest(array['anon', 'authenticated', 'service_role']) r;
      set local role authenticated; ${attempt(record("'same'", "null"))}`)).toEqual(["f", "f", "t", "42501"]);
  }, 30_000);
});
