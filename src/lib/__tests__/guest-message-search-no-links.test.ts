import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 손님 메시지 내용 검색에서 링크(http · https 주소)를 뺀다 — 202702170101.
 * 긴 링크가 trigram 색인을 부풀려 메시지 저장 · 검색이 57014(statement timeout)로 끊겼다.
 *
 * 지키는 것: body 칸은 그대로 · 색인과 검색 조건은 **같은 식** `public.guest_message_search_text(body)` ·
 * 함수는 immutable · search_path '' · 검색 함수의 인자 · 돌려주는 열 · security invoker · 권한(service_role 만) ·
 * 코드 가리기(p_code_mask) · 2글자 90일 규칙(p_body_since → $9) 은 202611200002 와 같다.
 */

const NEW_FILE = "202702170101_guest_message_search_no_links.sql";
const PREV_FILE = "202611200002_guest_name_search.sql";
const SEARCH_SIG =
  "public.guest_conversation_search(uuid, text, text[], text, text, text, text[], boolean, timestamptz, text, text, text, text, timestamptz, integer)";
const EXPR = "public.guest_message_search_text(m.body)";
/** 2글자 검색어(trigram 없음)일 때만 v_body_hit 의 내용 조건 한 줄을 바꾸는 블록 — 정확히 이 글자. */
const SHORT_BLOCK = [
  "    if char_length(v_query) < 3 then",
  "      v_body_hit := replace(v_body_hit,",
  `        'and ${EXPR} ilike $2',`,
  "        'and m.body ilike $2 and (strpos(m.body, ''://'') = 0 or public.guest_message_search_text(m.body) ilike $2)');",
  "    end if;",
].join("\n");

function read(file: string): string {
  return readFileSync(join(process.cwd(), "supabase/migrations", file), "utf8");
}

function stripComments(sql: string): string {
  return sql.replace(/--.*$/gm, "");
}

/** `create or replace function public.guest_conversation_search(` 부터 `$fn$;` 까지. */
function searchFunction(sql: string): string {
  const start = sql.indexOf("create or replace function public.guest_conversation_search(");
  expect(start, "검색 함수 정의가 있어야 한다").toBeGreaterThanOrEqual(0);
  const end = sql.indexOf("$fn$;", start);
  return sql.slice(start, end + 5);
}

function header(fn: string): string {
  return fn.slice(0, fn.indexOf("as $fn$"));
}

describe("202702170101 — 메시지 내용 검색에서 링크 빼기", () => {
  const sql = stripComments(read(NEW_FILE));
  const prev = stripComments(read(PREV_FILE));
  const fn = searchFunction(sql);
  const prevFn = searchFunction(prev);

  it("링크 뺀 글 함수 — immutable · parallel safe · strict · search_path '' · http(s) 주소만 지운다", () => {
    const m = sql.match(/create or replace function public\.guest_message_search_text\(p_body text\)([\s\S]*?)\$fn\$;/);
    expect(m, "guest_message_search_text 정의").not.toBeNull();
    const def = m![1];
    expect(def).toMatch(/returns text/);
    expect(def).toMatch(/language sql/);
    expect(def).toMatch(/\bimmutable\b/);
    expect(def).toMatch(/parallel safe/);
    expect(def).toMatch(/\bstrict\b/);
    expect(def).toMatch(/set search_path = ''/);
    expect(def).toMatch(/pg_catalog\.regexp_replace\(p_body, 'https\?:\/\//);
    expect(def).not.toMatch(/\bfrom\b/i); // 표를 읽지 않는 순수 글 함수
  });

  it("새 색인은 같은 식 · 같은 부분 조건 · fastupdate off(202612070301 유지), 옛 본문 색인은 지운다", () => {
    expect(sql).toMatch(
      /create index if not exists guest_messages_search_text_trgm_idx\s+on public\.guest_messages using gin \(public\.guest_message_search_text\(body\) extensions\.gin_trgm_ops\)\s+with \(fastupdate = off\)\s+where direction in \('guest', 'host'\);/,
    );
    expect(sql).toMatch(/drop index if exists public\.guest_messages_body_trgm_idx;/);
    // 부분 색인 통계는 플래너가 안 쓴다 — 같은 식의 표 통계가 있어야 흔한 낱말에서 색인으로 다 훑지 않는다.
    expect(sql).toMatch(
      /create statistics if not exists public\.guest_messages_search_text_stats\s+on \(public\.guest_message_search_text\(body\)\) from public\.guest_messages;/,
    );
    expect(sql.trim().endsWith("analyze public.guest_messages;")).toBe(true);
    expect(sql.indexOf("create index if not exists guest_messages_search_text_trgm_idx")).toBeLessThan(
      sql.indexOf("drop index if exists public.guest_messages_body_trgm_idx"),
    );
  });

  it("검색 조건은 색인과 같은 식만 쓴다 — 본문 날것 ilike 는 2글자 블록 밖에는 없다", () => {
    expect(fn).toContain(`and ${EXPR} ilike $2`);
    const outsideShort = fn.replace(SHORT_BLOCK, "");
    expect(outsideShort).not.toMatch(/m\.body ilike/);
    expect(fn).not.toMatch(/m\.body !~/);
    // 코드 가리기도 링크 뺀 글에서 — 가린 글에서도 맞아야 든다(202611180001 규칙 그대로).
    expect(fn).toContain(`and ($10 is null or ${EXPR} !~ $10 or regexp_replace(${EXPR}, $10, '••••', 'g') ilike $2)`);
    // 2글자 90일 규칙(앱이 p_body_since 로 넘김)
    expect(fn).toContain("and ($9 is null or m.sent_at >= $9)");
    // 맞은 말 미리보기는 원문 body 그대로
    expect(fn).toContain("select m.id, m.direction, m.body");
  });

  it("인자 · 돌려주는 열 · security invoker · search_path 는 202611200002 와 글자까지 같다", () => {
    expect(header(fn)).toBe(header(prevFn));
    expect(header(fn)).toMatch(/security invoker/);
    expect(header(fn)).toMatch(/p_code_mask text default null/);
  });

  it("2글자 검색어는 원문 ilike 로 먼저 거르고, 링크가 있는 줄만 링크 뺀 글로 다시 본다(색인 통째 읽기 + 줄마다 정규식 막기)", () => {
    expect(fn).toContain(SHORT_BLOCK);
    // v_query 를 p_like 에서 만든 바로 뒤(p_like 가 '%…%' 일 때만) — 이름 조각에서 만든 경우에는 바꾸지 않는다.
    const branch = fn.slice(fn.indexOf("if p_like is not null and char_length(p_like) >= 2"), fn.indexOf("v_patterns := public.guest_name_search_patterns(v_query);"));
    expect(branch).toContain(SHORT_BLOCK);
    expect(branch.indexOf(SHORT_BLOCK)).toBeLessThan(branch.indexOf("  else\n"));
    // 바꿀 줄이 v_body_hit 안에 정확히 한 번 있어야 replace 가 맞게 든다.
    const bodyHit = fn.slice(fn.indexOf("v_body_hit text := $f$"), fn.indexOf("$f$;", fn.indexOf("v_body_hit text := $f$")));
    expect(bodyHit.split(`and ${EXPR} ilike $2`).length - 1).toBe(1);
    expect(fn).toContain("v_body_hit text := $f$");
  });

  it("함수 몸통은 내용 검색 조건 두 줄 + 2글자 블록만 바뀐다", () => {
    const normalize = (s: string) => s.replace(/\s+/g, " ").trim();
    const expected = normalize(prevFn)
      .replace("and m.body ilike $2", `and ${EXPR} ilike $2`)
      .replace(
        "and ($10 is null or m.body !~ $10 or regexp_replace(m.body, $10, '••••', 'g') ilike $2)",
        `and ($10 is null or ${EXPR} !~ $10 or regexp_replace(${EXPR}, $10, '••••', 'g') ilike $2)`,
      );
    const withoutShort = fn.replace(SHORT_BLOCK, "").replace("v_body_hit text := $f$", "v_body_hit constant text := $f$");
    expect(normalize(withoutShort)).toBe(expected);
  });

  it("권한은 예전 그대로 — 검색은 service_role 만, 새 도우미는 PUBLIC 거두고 service_role 만(메시지 쓰기는 service_role 만)", () => {
    expect(sql).toContain(`revoke all on function ${SEARCH_SIG} from public, anon, authenticated;`);
    expect(sql).toContain(`grant execute on function ${SEARCH_SIG} to service_role;`);
    expect(sql).toContain("revoke all on function public.guest_message_search_text(text) from public, anon, authenticated;");
    expect(sql).toContain("grant execute on function public.guest_message_search_text(text) to service_role;");
    expect(sql).not.toMatch(/security definer/i);
    expect(sql).not.toMatch(/\bcascade\b/i);
  });

  it("body 칸은 건드리지 않는다 · 표를 다시 쓰는 문장 없음", () => {
    expect(sql).not.toMatch(/alter table public\.guest_messages/i);
    expect(sql).not.toMatch(/generated always/i);
  });
});
