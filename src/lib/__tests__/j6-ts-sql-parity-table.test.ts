import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isAnnouncementTarget, type AnnouncementAudienceMember, type AnnouncementTarget } from "@/lib/announcement-target";
import { inviteTiersFor, issuerCanStillIssue } from "@/lib/invite-list";
import type { OrgTier } from "@/config/capabilities";
import type { ActorRank } from "@/lib/user-management-gate";

/**
 * 0-J J6a(8) — 앱(TS)과 DB(SQL)에 같은 판정이 두 벌 있는 곳을 **한 표**로 맞춘다.
 *
 * 규칙: 아래 TS 함수는 모두 **표시 전용**이다(목록 · 미리보기 · 받는 사람 수 화면). 실제 허용 · 거절은 언제나 DB(RPC · 트리거 · RLS)가 한다.
 * 이 표는 같은 입력을 TS 함수에 넣고, 같은 칸의 SQL 결과(`scripts/dev/0j-j5-role-sim.sql` 의 사례 번호 · 기대값)를 옆에 적어 둔다.
 * SQL 쪽 값은 그 시뮬레이션이 실제 DB 에서 돌려 확인한다(마지막 줄 `fail 0`) — 이 파일은 그 기대값과 TS 가 같은 답인지만 본다.
 * 새 판정을 더하거나 SQL 규칙이 바뀌면 같은 줄을 여기도 고친다.
 *
 * 실행 가능한 DB 짝(PGlite)은 j4-announcement-target-parity.test.ts 가 이미 한다 — 이 표는 그 위에 사례 번호 연결을 더한다.
 */

describe("issuerCanStillIssue — 가입 RPC ②(join_organization_with_invite_code · invite_inactive) 와 같은 답", () => {
  // sqlCase = scripts/dev/0j-j5-role-sim.sql 의 사례 번호 · sql = 그 사례의 기대 결과(요약) · ts = 이 표가 요구하는 TS 답.
  const cases: {
    sqlCase: string;
    sql: string;
    rank: ActorRank | null;
    tier: OrgTier;
    emp: string | null;
    ts: boolean;
  }[] = [
    { sqlCase: "i34_adm2_code", sql: "staff:hourly 합류", rank: "admin", tier: "staff", emp: "hourly", ts: true },
    { sqlCase: "i34b_adm2_admin_code", sql: "admin:- 합류", rank: "admin", tier: "admin", emp: null, ts: true },
    { sqlCase: "i34c_adm2_staff_code", sql: "staff:- 합류", rank: "admin", tier: "staff", emp: null, ts: true },
    { sqlCase: "i35_join_issuer_demoted_emp", sql: "P0001 invite_inactive", rank: "manager", tier: "staff", emp: "hourly", ts: false },
    { sqlCase: "i35b_join_issuer_demoted_admin", sql: "P0001 invite_inactive", rank: "manager", tier: "admin", emp: null, ts: false },
    { sqlCase: "i35c_join_issuer_demoted_old_role", sql: "P0001 invite_inactive", rank: "manager", tier: "admin", emp: null, ts: false },
    { sqlCase: "i35d_join_demoted_mgr_staff_code", sql: "staff:active 합류", rank: "manager", tier: "staff", emp: null, ts: true },
    { sqlCase: "i35j_join_issuer_staff", sql: "P0001 invite_inactive", rank: "staff", tier: "staff", emp: null, ts: false },
    { sqlCase: "i35m_join_issuer_suspended", sql: "P0001 invite_inactive", rank: null, tier: "staff", emp: null, ts: false },
    { sqlCase: "i35o_join_issuer_deleted", sql: "P0001 invite_inactive", rank: null, tier: "staff", emp: null, ts: false },
    { sqlCase: "i35q_join_after_mgr_revouch", sql: "staff:active 합류", rank: "manager", tier: "staff", emp: null, ts: true },
    // i03 · i05 · i11 은 DB 에서 코드를 만들 때(트리거) 거절되는 사례다. 여기 함수는 가입할 때 판정하지만 규칙은 같아서 같은 표로 비교한다.
    { sqlCase: "i11_op_not_member", sql: "42501 invite_tier_forbidden", rank: null, tier: "staff", emp: null, ts: false },
    { sqlCase: "i03_mgr_manager", sql: "42501 invite_tier_forbidden", rank: "manager", tier: "manager", emp: null, ts: false },
    { sqlCase: "i05_mgr_staff_emp", sql: "42501 invite_employment_admin_only", rank: "manager", tier: "staff", emp: "salaried", ts: false },
  ];

  for (const c of cases) {
    it(`${c.sqlCase} — SQL「${c.sql}」 ↔ TS ${c.ts}`, () => {
      expect(issuerCanStillIssue(c.rank, c.tier, c.emp)).toBe(c.ts);
    });
  }

  it("고를 수 있는 단계(inviteTiersFor) — i02 · i03 · i04 와 같다", () => {
    expect(inviteTiersFor("admin")).toEqual(["admin", "manager", "staff"]); // i01 · i10
    expect(inviteTiersFor("manager")).toEqual(["staff"]); // i02 ok · i03 · i04 거부
    expect(inviteTiersFor("staff")).toEqual([]); // i07
    expect(inviteTiersFor(null)).toEqual([]); // i08 · i09 · i11
  });
});

describe("isAnnouncementTarget — DB announcement_target_member_matches 와 같은 답", () => {
  const m = (tier: OrgTier, employmentType: "hourly" | "salaried", teamId: string | null): AnnouncementAudienceMember => ({
    userId: `${tier}-${employmentType}-${teamId ?? "none"}`,
    tier,
    employmentType,
    teamId,
  });
  const target = (scope: "everyone" | "roles", tiers: OrgTier[], employmentTypes: ("hourly" | "salaried")[], teamIds: string[]) =>
    ({ scope, tiers, employmentTypes, teamIds }) as AnnouncementTarget;
  const FIELD = "team-field";

  // sqlCase = 0j-j5-role-sim.sql 사례 · sql = 기대(요약). c15_rule_parity_mismatch 는 모든 조합에서 옛 식과 새 DB 판정이 0건 다름을 DB 에서 확인한다.
  const cases: { sqlCase: string; sql: string; target: AnnouncementTarget; member: AnnouncementAudienceMember | null; ts: boolean }[] = [
    { sqlCase: "c1_service_everyone", sql: "활성 멤버 모두", target: target("everyone", [], [], []), member: m("staff", "hourly", null), ts: true },
    { sqlCase: "c1_service_everyone(비멤버)", sql: "멤버 아님 = 아님", target: target("everyone", [], [], []), member: null, ts: false },
    { sqlCase: "c3_mgr_staff", sql: "스태프 2명", target: target("roles", ["staff"], [], []), member: m("staff", "hourly", FIELD), ts: true },
    { sqlCase: "c3_mgr_staff(매니저 제외)", sql: "스태프만", target: target("roles", ["staff"], [], []), member: m("manager", "salaried", FIELD), ts: false },
    { sqlCase: "c4_mgr_staff_hourly", sql: "스태프 · 시급 = 2", target: target("roles", ["staff"], ["hourly"], []), member: m("staff", "hourly", FIELD), ts: true },
    { sqlCase: "c4_mgr_staff_hourly(월급)", sql: "월급은 빠짐", target: target("roles", ["staff"], ["hourly"], []), member: m("staff", "salaried", FIELD), ts: false },
    { sqlCase: "c5_adm_team_field", sql: "현장 팀 = 3", target: target("roles", [], [], [FIELD]), member: m("manager", "salaried", FIELD), ts: true },
    { sqlCase: "c5_adm_team_field(팀 없음)", sql: "팀 없는 사람은 빠짐", target: target("roles", [], [], [FIELD]), member: m("staff", "hourly", null), ts: false },
    { sqlCase: "c6_adm_team_and_tier", sql: "어드민 AND 현장 팀 = 0", target: target("roles", ["admin"], [], [FIELD]), member: m("admin", "salaried", "team-office"), ts: false },
    { sqlCase: "c7_roles_all_empty", sql: "세 칸 모두 빔 = 0", target: target("roles", [], [], []), member: m("admin", "salaried", FIELD), ts: false },
    { sqlCase: "c15_rule_parity_mismatch(칸 안 OR)", sql: "{manager,staff} 중 하나면 대상", target: target("roles", ["manager", "staff"], [], []), member: m("manager", "salaried", null), ts: true },
  ];

  for (const c of cases) {
    it(`${c.sqlCase} — SQL「${c.sql}」 ↔ TS ${c.ts}`, () => {
      expect(isAnnouncementTarget(c.target, c.member)).toBe(c.ts);
    });
  }
});

describe("가입 미리보기(auth-invite.ts) — 같은 판정 함수만 쓴다", () => {
  it("미리보기가 자기만의 책임자 판정을 두지 않고 issuerCanStillIssue 를 부른다(진짜 허용 · 거절은 가입 RPC)", () => {
    const src = readFileSync(join(process.cwd(), "src/lib/auth-invite.ts"), "utf8");
    expect(src).toContain('import { issuerCanStillIssue } from "@/lib/invite-list"');
    expect(src).toContain("issuerCanStillIssue(issuerRank, inviteTier, data.employment_type)");
    // 단계 없는 옛 코드는 미리보기에서 사용 불가(0-J J6c) — 어떤 단계로도 짐작하지 않는다.
    expect(src).toMatch(/inviteTier === null\) return \{ ok: false, error: "inactive" \}/);
    expect(src).not.toMatch(/inviteTiersFor|rankOutranksTier/);
  });

  it("세 TS 판정 모두 「표시 전용」 표시가 있다", () => {
    for (const [file, name] of [
      ["src/lib/announcement-target.ts", "isAnnouncementTarget"],
      ["src/lib/invite-list.ts", "issuerCanStillIssue"],
      ["src/lib/auth-invite.ts", "issuerCanStillIssue"],
    ]) {
      const src = readFileSync(join(process.cwd(), file), "utf8");
      expect(src, `${file} ${name}`).toContain("표시 전용 — 실제 허용/거절은 DB");
    }
  });
});
