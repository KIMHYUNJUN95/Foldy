import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * 0-G G5 후속 가드 — supabase/migrations/202701150101_g5b_access_autoclose_delete_log.sql 의 핵심 문장(공백만 하나로 줄여 비교).
 * 지원 접근 요청 자동 닫기(기준 시간 한 곳 · 판정 함수 하나 · PA410 · 로그 한 번) · 삭제된 회사 기록 · 권한 회수.
 * 실제 역할 시험은 scripts/dev/0g-g5b-role-sim.sql(로컬 · rollback). 의도해서 바꿀 때는 마이그레이션과 이 시험을 함께 고친다.
 */
const raw = readFileSync("supabase/migrations/202701150101_g5b_access_autoclose_delete_log.sql", "utf8");

const norm = (v: string) => v.replace(/\s+/g, " ").trim();
const code = norm(
  raw
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n"),
);

function fn(name: string): string {
  const start = code.search(new RegExp(`create (or replace )?function public\\.${name}\\(`));
  expect(start, `${name} 없음`).toBeGreaterThanOrEqual(0);
  const bodyStart = code.indexOf("$function$", start);
  const bodyEnd = code.indexOf("$function$", bodyStart + 10);
  return code.slice(start, bodyEnd + 10);
}

const FUNCTIONS = [
  "platform_access_request_ttl",
  "platform_access_request_lapsed",
  "platform_access_close_lapsed_requests",
  "request_platform_access",
  "decide_platform_access",
  "revoke_platform_access",
  "ops_list_my_access_grants",
  "org_support_access_grants",
  "ops_delete_empty_organization",
  "ops_list_operator_events",
];

describe("G5 후속 마이그레이션 — 공통", () => {
  it("거래 문장이 없다(한 거래로 적용 · 시험은 바깥 begin … rollback)", () => {
    expect(code).not.toMatch(/(^|; ?)(begin|commit|rollback);/i);
    expect(code.startsWith("set local lock_timeout = '5s';")).toBe(true);
  });

  it.each(FUNCTIONS)("%s — security definer · search_path 비움 · 한국어 없음", (name) => {
    const body = fn(name);
    expect(body).toContain("security definer");
    expect(body).toContain("set search_path = ''");
    expect(body).not.toMatch(/[가-힣]/);
  });
});

describe("요청 자동 닫기", () => {
  it("기준 시간은 도우미 한 곳 — 나머지 24시간은 하루 5번 한도뿐", () => {
    expect(fn("platform_access_request_ttl")).toContain("immutable");
    expect(fn("platform_access_request_ttl")).toContain("interval '24 hours'");
    expect(code.match(/interval '24 hours'/g)).toHaveLength(2);
    expect(fn("request_platform_access")).toContain("g.requested_at > now() - interval '24 hours') >= 5");
  });

  it("판정 함수 하나 — 딱 기준 시각이면 이미 지난 것", () => {
    expect(fn("platform_access_request_lapsed")).toContain(
      "p_status = 'requested' and p_requested_at + public.platform_access_request_ttl() <= now()",
    );
    expect(code.match(/platform_access_request_ttl\(\) <=/g)).toHaveLength(1);
    for (const name of FUNCTIONS.slice(2, 8)) expect(fn(name), name).toContain("public.platform_access_request_lapsed(");
  });

  it("도우미 · 정리 함수는 브라우저 역할이 못 부른다", () => {
    for (const sig of [
      "platform_access_request_ttl()",
      "platform_access_request_lapsed(text, timestamptz)",
      "platform_access_close_lapsed_requests()",
    ]) {
      expect(code).toContain(`revoke all on function public.${sig} from public, anon, authenticated;`);
      expect(code).not.toContain(`grant execute on function public.${sig} to authenticated`);
    }
  });

  it.each(["decide_platform_access", "revoke_platform_access"])("%s — 잠금 → 권한(42501) → 지난 요청(PA410) → 나머지(22023)", (name) => {
    const body = fn(name);
    const lock = body.indexOf("for update;");
    const owner = body.indexOf("public.is_organization_owner(");
    const lapsed = body.indexOf("errcode = 'PA410'");
    const pending = body.search(/is not (pending|open)' using errcode = '22023'/);
    expect(lock).toBeGreaterThan(0);
    expect(owner).toBeGreaterThan(lock);
    expect(lapsed).toBeGreaterThan(owner);
    expect(pending).toBeGreaterThan(lapsed);
    // cron 이 먼저 닫은 요청(승인된 적 없음)도 같은 코드.
    expect(body).toContain("(v_grant.status = 'expired' and v_grant.decided_at is null)");
  });

  // 회사 지우기는 회사 줄 → (CASCADE) 요청 줄 순서로 잠근다. 반대로 잡으면 로그의 FK 잠금과 서로 기다린다(40P01).
  it.each(["request_platform_access", "decide_platform_access", "revoke_platform_access"])("%s — 회사 줄(key share) 먼저, 요청 줄은 그다음", (name) => {
    const body = fn(name);
    const org = body.search(/from public\.organizations o where o\.id = [^;]*for key share;/);
    const grant = body.search(/update public\.platform_access_grants g set|from public\.platform_access_grants g where g\.id = grant_id for update;/);
    expect(org).toBeGreaterThan(0);
    expect(grant).toBeGreaterThan(org);
    expect(body.match(/for key share/g)).toHaveLength(1);
  });

  it("요청 — 회사 줄 → 거래 잠금(advisory) 순서, 회사 없음은 P0002", () => {
    const body = fn("request_platform_access");
    const org = body.indexOf("for key share;");
    const missing = body.indexOf("errcode = 'P0002'");
    expect(org).toBeGreaterThan(0);
    expect(missing).toBeGreaterThan(org);
    expect(body.indexOf("pg_advisory_xact_lock(")).toBeGreaterThan(missing);
  });

  it("요청 — 한도 → 지난 줄 닫기(before 구분) → 열린 요청 검사", () => {
    const body = fn("request_platform_access");
    const limit = body.indexOf("PA429");
    const approved = body.indexOf("'platform_access.expired', null, false, 'approved', 'expired'");
    const requested = body.indexOf("'platform_access.expired', null, false, 'requested', 'expired'");
    const open = body.indexOf("errcode = '23505'");
    expect(limit).toBeGreaterThan(0);
    expect(approved).toBeGreaterThan(limit);
    expect(requested).toBeGreaterThan(limit);
    expect(open).toBeGreaterThan(Math.max(approved, requested));
  });

  it("정리 함수 — 잠긴 줄 건너뛰기 · 행마다 로그 한 번 · 10분 작업 · 적용할 때 한 번 실행", () => {
    const body = fn("platform_access_close_lapsed_requests");
    expect(body).toContain("for update of g skip locked");
    expect(body.match(/platform_access_log\(/g)).toHaveLength(1);
    expect(body).toContain("'platform_access.expired', null, false, 'requested', 'expired'");
    expect(code).toMatch(/cron\.unschedule\('platform-access-close-lapsed'\)/);
    expect(code).toMatch(/cron\.schedule\('platform-access-close-lapsed', '[^']*\/10 \* \* \* \*', 'select public\.platform_access_close_lapsed_requests\(\)'\)/);
    expect(code).toMatch(/; select public\.platform_access_close_lapsed_requests\(\);/);
  });

  it("두 목록의 display_status 가 지난 요청도 expired", () => {
    for (const name of ["ops_list_my_access_grants", "org_support_access_grants"]) {
      expect(fn(name)).toContain(
        "when (g.status = 'approved' and g.expires_at <= now()) or public.platform_access_request_lapsed(g.status, g.requested_at) then 'expired'",
      );
    }
  });
});

describe("삭제된 회사 기록", () => {
  it("종류 추가 · 회사 칸(FK 없음) · 회사 삭제면 id 와 이름 필수", () => {
    expect(code).toContain("check (action in ('add', 'remove', 'organization_delete'))");
    expect(code).toContain("add column if not exists organization_id uuid, add column if not exists organization_name text, add column if not exists organization_slug text");
    expect(code).toContain("check (action <> 'organization_delete' or (organization_id is not null and organization_name is not null))");
    expect(code).not.toMatch(/references public\.organizations/);
  });

  it("지운 뒤 같은 함수 안에서 기록 — 예외를 삼키지 않는다(기록 실패 = 삭제 실패)", () => {
    const body = fn("ops_delete_empty_organization");
    const lock = body.indexOf("for update;");
    const notFound = body.indexOf("return 'not_found'");
    const notEmpty = body.indexOf("return 'org_not_empty'");
    const del = body.indexOf("delete from public.organizations");
    const log = body.indexOf("insert into public.platform_admin_events");
    expect([lock, notFound, notEmpty, del, log]).toEqual([...[lock, notFound, notEmpty, del, log]].sort((a, b) => a - b));
    expect(lock).toBeGreaterThan(0);
    expect(body).toContain("'organization_delete'");
    expect(body).not.toContain("exception when");
  });

  it("기록 목록은 새 칸을 끝에 붙이고 권한을 되돌린다", () => {
    const body = fn("ops_list_operator_events");
    expect(code).toContain("drop function if exists public.ops_list_operator_events(integer);");
    expect(body).toContain("created_at timestamptz, organization_id uuid, organization_name text, organization_slug text )");
    expect(body).toContain("errcode = '42501'");
    expect(code).toContain("revoke all on function public.ops_list_operator_events(integer) from public, anon;");
    expect(code).toContain("grant execute on function public.ops_list_operator_events(integer) to authenticated, service_role;");
  });

  it("기록 표는 API 역할 누구도 고치거나 지우지 못한다", () => {
    expect(code).toContain("revoke all on public.platform_admin_events from public, anon, authenticated;");
    expect(code).toContain("revoke insert, update, delete, truncate on public.platform_admin_events from service_role;");
  });
});
