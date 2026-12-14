import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * 0-G G5 가드 — supabase/migrations/202612270101_g5_ops_console.sql 의 핵심 문장을 확인한다(공백만 하나로 줄여 비교).
 * 기간 CHECK 1~24 · 승인 시 duration_hours 로 만료 · 승인자 is_organization_owner · R6 정책 삭제 · 권한 회수 · DB 한국어 없음.
 * 실제 역할 시험은 scripts/dev/0g-g5-role-sim.sql(로컬 · rollback). 의도해서 바꿀 때는 마이그레이션과 이 시험을 함께 고친다.
 * 환경변수 G5_OPS_CONSOLE_MIGRATION 으로 다른 파일을 읽을 수 있다(변형해서 이 시험이 깨지는지 보는 용도).
 */
const path = process.env.G5_OPS_CONSOLE_MIGRATION ?? "supabase/migrations/202612270101_g5_ops_console.sql";
const raw = readFileSync(path, "utf8");

const norm = (v: string) => v.replace(/\s+/g, " ").trim();
/** 줄 주석을 뗀 본문(함수 본문 안의 -- 주석도 뗀다). */
const code = norm(
  raw
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n"),
);

/** create or replace function public.<name>( … $function$; 한 덩어리. */
function fn(name: string): string {
  const start = code.indexOf(`create or replace function public.${name}(`);
  expect(start, `${name} 없음`).toBeGreaterThanOrEqual(0);
  const bodyStart = code.indexOf("$function$", start);
  const bodyEnd = code.indexOf("$function$", bodyStart + 10);
  return code.slice(start, bodyEnd + 10);
}

const NEW_FUNCTIONS = [
  ["request_platform_access", "uuid, text, integer"],
  ["decide_platform_access", "uuid, boolean, text"],
  ["ops_list_my_access_grants", ""],
  ["org_support_access_grants", "uuid"],
  ["ops_set_organization_feature", "uuid, text, boolean"],
  ["ops_set_organization_locale", "uuid, text, text"],
] as const;

describe("G5 마이그레이션 — 운영자 콘솔 · 지원 접근", () => {
  it("한 거래(begin … commit) · lock_timeout", () => {
    expect(code.startsWith("begin; set local lock_timeout = '5s';")).toBe(true);
    expect(code.endsWith("commit;")).toBe(true);
  });

  it("기간 칸 — 기본 4 · CHECK 1~24 · 메모 500자", () => {
    expect(code).toContain("add column if not exists duration_hours smallint not null default 4");
    expect(code).toContain("add column if not exists decision_note text");
    expect(code).toContain(
      "add constraint platform_access_grants_duration_range check (duration_hours between 1 and 24)",
    );
    expect(code).toContain(
      "add constraint platform_access_grants_decision_note_len check (decision_note is null or char_length(decision_note) <= 500)",
    );
  });

  it("request_platform_access — 예전 시그니처를 지우고 기간 인자(기본 4) · 1~24 밖이면 22023 · PA429 그대로", () => {
    expect(code).toContain("drop function if exists public.request_platform_access(uuid, text);");
    const body = fn("request_platform_access");
    expect(body).toContain("target_organization_id uuid, access_reason text, p_duration_hours integer default 4 )");
    expect(body).toContain(
      "if p_duration_hours is null or p_duration_hours < 1 or p_duration_hours > 24 then raise exception 'platform_access: duration must be 1-24 hours' using errcode = '22023';",
    );
    expect(body).toContain("using errcode = 'PA429'");
    expect(body).toContain("if v_uid is null or not public.is_platform_admin() then");
    expect(body).toContain("values (target_organization_id, v_uid, v_reason, p_duration_hours::smallint)");
    expect(body).toContain("security definer set search_path = ''");
  });

  it("decide_platform_access — 승인자 is_organization_owner · 본인 아님 · 만료 = 승인 시각 + duration_hours", () => {
    expect(code).toContain("drop function if exists public.decide_platform_access(uuid, boolean);");
    const body = fn("decide_platform_access");
    expect(body).toContain("(grant_id uuid, approve boolean, p_note text default null)");
    expect(body).toContain(
      "if not found or v_grant.operator_user_id = v_uid or not public.is_organization_owner(v_grant.organization_id) then raise exception 'platform_access: forbidden' using errcode = '42501';",
    );
    expect(body).toContain("expires_at = now() + make_interval(hours => g.duration_hours)");
    expect(body).not.toMatch(/interval '24 hours'/);
    expect(body).not.toContain("has_org_role");
    expect(body).toContain("set status = 'denied', decided_at = now(), decided_by = v_uid, decision_note = v_note");
  });

  it("기록 — metadata 에 duration_hours · has_note(글은 넣지 않음)", () => {
    const body = fn("platform_access_log");
    expect(body).toContain("'duration_hours', p_grant.duration_hours");
    expect(body).toContain("'has_note', p_grant.decision_note is not null");
    expect(body).not.toContain("p_grant.decision_note,");
  });

  it("읽기 함수 — 운영자 본인만 · 회사 어드민만 · 표시 상태 expired", () => {
    const mine = fn("ops_list_my_access_grants");
    expect(mine).toContain("if not (select public.is_platform_admin()) then raise exception 'ops: forbidden' using errcode = '42501';");
    expect(mine).toContain("where g.operator_user_id = (select auth.uid())");
    expect(mine).toContain("case when g.status = 'approved' and g.expires_at <= now() then 'expired' else g.status end");
    const org = fn("org_support_access_grants");
    expect(org).toContain(
      "if p_org is null or not public.is_organization_owner(p_org) then raise exception 'platform_access: forbidden' using errcode = '42501';",
    );
    expect(org).not.toMatch(/email/i);
  });

  it("운영자 쓰기 함수 — is_platform_admin 아니면 42501 · audit_logs settings · foldy_support", () => {
    for (const name of ["ops_set_organization_feature", "ops_set_organization_locale"]) {
      const body = fn(name);
      expect(body).toContain("if v_uid is null or not public.is_platform_admin() then raise exception 'ops: forbidden' using errcode = '42501';");
      expect(body).toContain("insert into public.audit_logs");
      expect(body).toContain("'settings',");
      expect(body).toContain("'actor_kind', 'foldy_support'");
    }
    expect(fn("ops_set_organization_feature")).toContain("insert into public.organization_features");
    expect(fn("ops_set_organization_locale")).toContain("pg_catalog.pg_timezone_names");
  });

  it("R6 — beds24_sync_locks 운영자 정책 둘 삭제 · API 역할 표 권한 회수", () => {
    expect(code).toContain('drop policy if exists "platform admins can manage sync locks" on public.beds24_sync_locks;');
    expect(code).toContain('drop policy if exists "platform admins can read sync locks" on public.beds24_sync_locks;');
    expect(code).toContain("revoke all on public.beds24_sync_locks from anon, authenticated;");
    expect(code).not.toMatch(/create policy[^;]*beds24_sync_locks/);
  });

  it("새 함수 모두 security definer · search_path '' · public/anon 회수 · authenticated 만", () => {
    for (const [name, args] of NEW_FUNCTIONS) {
      expect(fn(name)).toContain("security definer set search_path = ''");
      expect(code).toContain(`revoke all on function public.${name}(${args}) from public, anon;`);
      expect(code).toContain(`grant execute on function public.${name}(${args}) to authenticated;`);
    }
    expect(code).toContain(
      "revoke all on function public.platform_access_log(public.platform_access_grants, text, uuid, boolean, text, text) from public, anon, authenticated;",
    );
    expect(code).not.toMatch(/grant execute on function [^;]* to anon/);
  });

  it("DB 에 한국어를 넣지 않는다(주석 밖)", () => {
    expect(code).not.toMatch(/[가-힣]/);
  });
});
