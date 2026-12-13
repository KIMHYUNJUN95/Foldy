import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 0-J J5 (DB) 지킴이 — 202612220101_j5_tier_teams_targets.sql.
 * 실제 역할 시험은 scripts/dev/0j-j5-role-sim.sql(로컬 · rollback). 여기서는 글자로 지킬 약속만 본다:
 *  - 공지 대상 판정은 한 곳(announcement_target_member_matches) — 본문이 J4 is_announcement_target 과 글자 그대로 같고
 *    auth.uid() 자리만 p_user. 그래서 J4 PGlite 같은-답 시험(j4-announcement-target-parity)이 지금 판정도 덮는다.
 *  - is_announcement_target · count_announcement_recipients 는 그 함수를 부른다(두 벌 없음).
 *  - change_member_tier 는 로그인 사용자만(anon · service_role 회수), J5 함수는 모두 search_path = ''.
 *  - 단계 읽기는 행 잠금 뒤(멤버십 id 순서), apply_membership_change 도 같은 J-D3 규칙, 고용 형태는 모든 쓰기를 트리거가 본다.
 * 동시 실행은 scripts/dev/0j-j5-race-check.sh(로컬, pg_locks 로 기다림 확인).
 */

const MIGRATIONS = join(process.cwd(), "supabase/migrations");
const J4 = readFileSync(join(MIGRATIONS, "202612170101_j4_rls_capabilities.sql"), "utf8");
const J5 = readFileSync(join(MIGRATIONS, "202612220101_j5_tier_teams_targets.sql"), "utf8");

function functionDefinition(sql: string, name: string): string {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  expect(start, name).toBeGreaterThanOrEqual(0);
  const end = sql.indexOf("$function$;", sql.indexOf("$function$", start) + "$function$".length);
  expect(end, name).toBeGreaterThan(start);
  return sql.slice(start, end + "$function$;".length);
}

function body(def: string): string {
  const open = def.indexOf("$function$");
  return def.slice(open + "$function$".length, def.lastIndexOf("$function$")).trim();
}

const J5_FUNCTIONS = [
  "team_default_name",
  "memberships_default_team",
  "can_change_employment_type",
  "employment_type_history_admin_only",
  "platform_admins_keep_real_admin",
  "member_management_rank",
  "tier_change_allowed",
  "change_member_tier",
  "apply_membership_change",
  "apply_employment_type_change",
  "announcement_target_member_matches",
  "is_announcement_target",
  "count_announcement_recipients",
  "announcement_team_snapshot",
  "announcements_sync_target",
];

describe("J5 마이그레이션 — 판정 한 곳", () => {
  it("공용 판정 본문 = J4 is_announcement_target 본문(auth.uid() → p_user)", () => {
    const j4 = body(functionDefinition(J4, "is_announcement_target"));
    const shared = body(functionDefinition(J5, "announcement_target_member_matches"));
    expect(j4).toContain("m.user_id = (select auth.uid())");
    expect(shared).toBe(j4.replace("m.user_id = (select auth.uid())", "m.user_id = p_user"));
  });

  it("is_announcement_target 와 받는 사람 수는 공용 판정을 부른다", () => {
    const target = body(functionDefinition(J5, "is_announcement_target"));
    expect(target).toContain("public.announcement_target_member_matches(");
    expect(target).not.toContain("m.tier = any");
    const count = body(functionDefinition(J5, "count_announcement_recipients"));
    expect(count).toContain("public.announcement_target_member_matches(");
    expect(count).not.toContain("m.tier = any");
  });

  it("받는 사람 수는 빼는 사람 id 를 받지 않고 공지 id 로 정한다(J5 ⑤ 고치기 2)", () => {
    const def = functionDefinition(J5, "count_announcement_recipients");
    expect(def).toContain("p_announcement_id uuid default null");
    expect(def).not.toContain("p_exclude_user_id");
    expect(body(def)).toContain("a.organization_id = p_organization_id");
    expect(body(def)).toContain("'invalid_announcement' using errcode = '22023'");
  });
});

describe("J5 마이그레이션 — 권한 · 설정", () => {
  it("J5 함수는 모두 search_path = ''", () => {
    for (const name of J5_FUNCTIONS) {
      expect(functionDefinition(J5, name), name).toContain("set search_path = ''");
    }
  });

  it("change_member_tier 는 authenticated 만 실행", () => {
    expect(J5).toMatch(
      /revoke all on function public\.change_member_tier\([^)]*\) from public, anon, service_role;/,
    );
    expect(J5).toMatch(/grant execute on function public\.change_member_tier\([^)]*\) to authenticated;/);
  });

  it("단계 바꾸기는 expected tier · 행 잠금 · last_owner 를 다룬다", () => {
    const fn = body(functionDefinition(J5, "change_member_tier"));
    expect(fn).toContain("for update");
    expect(fn).toContain("for share");
    expect(fn).toContain("is distinct from p_expected_tier");
    expect(fn).toContain("'stale'");
    expect(fn).toContain("'last_owner'");
    expect(fn).toContain("'self'");
    // 행위자는 인자로 받지 않는다
    expect(fn).toContain("auth.uid()");
  });

  it("내부 판정 함수는 API 역할에 열지 않는다", () => {
    for (const name of [
      "announcement_target_member_matches",
      "member_management_rank",
      "tier_change_allowed",
      "can_change_employment_type",
    ]) {
      expect(J5, name).toMatch(
        new RegExp(`revoke all on function public\\.${name}\\([^)]*\\)\\s+from public, anon, authenticated;`),
      );
    }
  });

  it("내부 함수 announcement_team_snapshot · team_default_name 은 authenticated 에 열지 않는다(이름은 i18n 사전)", () => {
    for (const name of ["announcement_team_snapshot", "team_default_name"]) {
      expect(J5, name).toMatch(
        new RegExp(`revoke all on function public\\.${name}\\([^)]*\\) from public, anon, authenticated;`),
      );
      expect(J5, name).toMatch(new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to service_role;`));
    }
  });
});

describe("J5 마이그레이션 — 잠금 순서 · J-D3 · 기록 (항목 1 · 3 · 7)", () => {
  it("change_member_tier: 행위자 줄 FOR SHARE · 대상 줄 FOR UPDATE 를 id 순서로 잡은 뒤 단계를 읽는다", () => {
    const fn = body(functionDefinition(J5, "change_member_tier"));
    expect(fn).toContain("if v_actor_mid < p_membership_id then");
    const lastLock = fn.lastIndexOf("for share;");
    const rankAfter = fn.indexOf("v_rank := public.member_management_rank(", lastLock);
    expect(rankAfter, "잠근 뒤 단계를 다시 읽음").toBeGreaterThan(lastLock);
    expect(fn.indexOf("public.tier_change_allowed(v_rank", rankAfter)).toBeGreaterThan(rankAfter);
  });

  it("change_member_tier: ok 이면 같은 거래 안에서 audit_logs 에 member.tier", () => {
    const fn = body(functionDefinition(J5, "change_member_tier"));
    expect(fn).toMatch(/insert into public\.audit_logs[\s\S]*'member\.tier', 'users', 'membership'/);
  });

  it("apply_membership_change: 단계가 바뀌면 J-D3(tier_change_allowed + member_management_rank) → forbidden", () => {
    const fn = body(functionDefinition(J5, "apply_membership_change"));
    expect(fn).toContain("v_tier is distinct from v_m.tier");
    expect(fn).toContain("public.tier_change_allowed(");
    expect(fn).toContain("public.member_management_rank(v_m.organization_id, p_actor_user_id)");
    expect(fn).toContain("'forbidden'");
    expect(fn).toContain("for share");
    // 상태 바꾸기: 스태프가 아닌 대상은 어드민 행위자만
    expect(fn).toMatch(/p_status is distinct from v_m\.status and v_m\.tier <> 'staff'[\s\S]*is distinct from 'admin' then\s+return jsonb_build_object\('result', 'forbidden'\)/);
    expect(J5).toMatch(/revoke all on function public\.apply_membership_change\([^)]*\) from public, anon, authenticated;/);
  });

  it("고용 형태: 트리거는 넣기 · 고치기 · 지우기 모두, 행위자는 한 거래 RPC 가 넘긴다", () => {
    expect(J5).toMatch(/create trigger employment_type_history_admin_only\s+before insert or update or delete/);
    const trig = body(functionDefinition(J5, "employment_type_history_admin_only"));
    expect(trig).toContain("current_setting('foldy.employment_actor', true)");
    expect(trig).toContain("'employment_type_actor_required'");
    expect(trig).toContain("pg_trigger_depth() > 1");
    const rpc = body(functionDefinition(J5, "apply_employment_type_change"));
    expect(rpc).toContain("public.can_change_employment_type(p_organization_id, p_actor_user_id)");
    expect(rpc).toContain("set_config('foldy.employment_actor', p_actor_user_id::text, true)");
    expect(J5).toMatch(/grant execute on function public\.apply_employment_type_change\([^)]*\)\s+to service_role;/);
  });
});
