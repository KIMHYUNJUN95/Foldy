import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  CAPABILITIES,
  CAPABILITY_KEYS,
  assignableCapabilities,
  canBeDenied,
  capabilityAllowed,
  capabilityPolicy,
  evaluateCapability,
  type Capability,
} from "@/config/capabilities";
import { organizationRoles } from "@/config/roles";
import {
  buildCapabilityRolesSeedSql,
  extractCapabilityRolesSeedSql,
} from "@/lib/capability-seed";

const SEED_MIGRATION_PATH = "supabase/migrations/202609100001_capability_foundation.sql";

/**
 * 「뒤 마이그레이션에서 시드한 키」 — 옛 생성 구간(202609100001)은 이미 운영에 적용됐으므로 고치지 않는다.
 * 그 뒤에 생긴 키는 자기 마이그레이션의 `-- >>> j1 capability registry rows` 구간에 policies · roles 줄이 있어야 하고,
 * 아래 시험이 그 줄을 레지스트리와 **정확히** 비교한다(목록에만 넣고 시드를 빼먹으면 깨진다).
 */
const LATER_SEEDED_KEYS: Readonly<Partial<Record<Capability, string>>> = {
  "work_conditions.manage": "supabase/migrations/202612120101_j1_org_tiers.sql",
};
const LATER_BEGIN = "-- >>> j1 capability registry rows";
const LATER_END = "-- <<< j1 capability registry rows";

function laterRegistryBlock(path: string): string {
  const file = readFileSync(path, "utf8");
  const begin = file.indexOf(LATER_BEGIN);
  const end = file.indexOf(LATER_END);
  if (begin < 0 || end < begin) throw new Error(`${path} 에서 ${LATER_BEGIN} 구간을 찾지 못했다`);
  return file.slice(begin + LATER_BEGIN.length, end);
}

/**
 * 권한 설계가 실패하는 방식은 언제나 **두 벌이 갈라지는 것**이다.
 *
 * 역할표는 `src/config/capabilities.ts` 한 곳에 있지만, RLS 가 SQL 안에서 판정해야 하므로 DB 에도
 * 사본이 필요하다. 이 테스트가 그 사본이 원본과 같은지 지킨다 — 레지스트리만 고치고 마이그레이션을
 * 안 고치면 여기서 깨지고, **붙여넣을 SQL 을 그대로 출력해 준다.**
 *
 * 설계: `docs/engineering/14-permission-architecture.md`
 */
describe("capability registry", () => {
  it("마이그레이션 시드가 레지스트리와 일치한다", () => {
    const file = readFileSync(SEED_MIGRATION_PATH, "utf8");
    const current = extractCapabilityRolesSeedSql(file);

    expect(current, `${SEED_MIGRATION_PATH} 에서 생성 구간 경계를 찾지 못했다`).not.toBeNull();

    const expected = buildCapabilityRolesSeedSql({ excludeKeys: Object.keys(LATER_SEEDED_KEYS) });
    if (current?.trim() !== expected.trim()) {
      throw new Error(
        `capability_roles 시드가 레지스트리와 다르다.\n` +
          `${SEED_MIGRATION_PATH} 의 생성 구간을 아래로 교체할 것:\n\n${expected}\n`,
      );
    }
  });

  it("뒤 마이그레이션 시드 키는 옛 생성 구간에 없고, 자기 마이그레이션에 레지스트리와 같은 줄이 있다", () => {
    const oldBlock = extractCapabilityRolesSeedSql(readFileSync(SEED_MIGRATION_PATH, "utf8")) ?? "";
    for (const [key, path] of Object.entries(LATER_SEEDED_KEYS) as [Capability, string][]) {
      expect(CAPABILITY_KEYS, key).toContain(key);
      expect(oldBlock.includes(`'${key}'`), `${key} 가 옛 구간에도 있다 — 목록에서 빼야 한다`).toBe(false);
      const block = laterRegistryBlock(path);
      const policy = CAPABILITIES[key];
      const policyRows = [...block.matchAll(new RegExp(`\\('${key.replace(/\./g, "\\.")}', (true|false), (true|false), (true|false)\\)`, "g"))];
      expect(policyRows.length, `${key} capability_policies 줄`).toBe(1);
      expect(policyRows[0].slice(1).map((v) => v === "true"), `${key} 정책 값`).toEqual([
        policy.individualGrant,
        policy.individualDeny,
        policy.platformBypass,
      ]);
      const roleRows = [...block.matchAll(new RegExp(`\\('${key.replace(/\./g, "\\.")}', '([a-z_]+)'::public\\.organization_role\\)`, "g"))]
        .map((m) => m[1])
        .sort();
      expect(roleRows, `${key} capability_roles 줄`).toEqual([...policy.roles].sort());
    }
  });

  it("모든 키의 역할이 실재하는 조직 역할이다", () => {
    for (const capability of CAPABILITY_KEYS) {
      for (const role of CAPABILITIES[capability].roles) {
        expect(organizationRoles as readonly string[]).toContain(role);
      }
    }
  });

  it("역할 부여가 없는 키에는 차단을 켜지 않는다", () => {
    // 뺄 것이 없는데 차단을 허용하면 관리 화면에 의미 없는 조작이 생긴다.
    for (const capability of CAPABILITY_KEYS) {
      const policy = CAPABILITIES[capability];
      if ((policy.roles as readonly string[]).length === 0) {
        expect(policy.individualDeny, `${capability}`).toBe(false);
      }
    }
  });

  it("개인 지정이 불가능한 키는 관리 화면 목록에 뜨지 않는다", () => {
    // 권한 관리 권한 자체가 그렇다 — 개인 지정으로 뺏고 줄 수 있으면 잠금 사고가 난다.
    expect(assignableCapabilities()).not.toContain("permission.manage");
  });

  it("사용자 관리 위임은 그 회사 대표만 줄 수 있다(Q4 2026-12-08)", () => {
    // 위임받은 사람이 다시 위임하면 권한이 무한히 번진다(2026-07-13 결정). 권한 카드가 이 규칙을
    // 잃지 않도록 못박는다 — 대표(또는 그 회사 활성 멤버인 운영자)만 판정은 `canDelegateOwnerOnlyKeys`(user-management-gate · users-hardening 테스트).
    expect(CAPABILITIES["user.manage"].developerOnly).toBe(true);
  });

  it("대표 전용 위임 키(`developerOnly` 표시)는 개인 부여가 가능해야 의미가 있다", () => {
    for (const capability of CAPABILITY_KEYS) {
      // 리터럴 유니온을 그대로 좁히면 뒤 조건이 never 로 좁혀진다 — 넓은 타입으로 읽는다.
      const policy = capabilityPolicy(capability);
      if (!policy.developerOnly) continue;
      expect(policy.individualGrant || policy.individualDeny, `${capability}`).toBe(true);
      expect(policy.systemOnly, `${capability}`).toBe(false);
    }
  });
});

describe("판정식", () => {
  const base = { capability: "order_processor" as const, granted: false, denied: false };

  it("역할로 부여된다", () => {
    expect(evaluateCapability({ ...base, role: "office_admin" })).toBe(true);
    expect(evaluateCapability({ ...base, role: "staff" })).toBe(false);
  });

  it("개인 부여가 역할 없음을 이긴다", () => {
    expect(evaluateCapability({ ...base, role: "staff", granted: true })).toBe(true);
  });

  it("차단이 역할 부여를 이긴다", () => {
    expect(evaluateCapability({ ...base, role: "office_admin", denied: true })).toBe(false);
  });

  it("차단이 개인 부여도 이긴다", () => {
    // 「빼라」가 「줘라」보다 강해야 판단이 갈릴 때 안전한 쪽으로 실패한다.
    expect(
      evaluateCapability({ ...base, role: "staff", granted: true, denied: true }),
    ).toBe(false);
  });

  it("owner·전무는 차단되지 않는다", () => {
    // 소유자를 잠그면 되돌릴 사람이 없다.
    for (const role of ["owner", "senior_managing_director"] as const) {
      expect(canBeDenied(role)).toBe(false);
      expect(evaluateCapability({ ...base, role, denied: true })).toBe(true);
    }
  });

  it("0-G G2: 차단 면역은 owner · 전무뿐 — developer_super_admin 은 DB has_capability 처럼 차단된다", () => {
    expect(canBeDenied("developer_super_admin")).toBe(true);
    expect(
      evaluateCapability({ capability: "user.manage", role: "developer_super_admin", granted: true, denied: true }),
    ).toBe(false);
  });

  it("0-G G1: 운영자 통과는 역할이 아니라 platformOperator 로만 — 개발자 역할 문자열만으로는 안 열린다", () => {
    // 세션 role 은 늘 멤버십 역할이다. 예전엔 role === developer_super_admin 이면 모든 키가 열렸다.
    expect(
      evaluateCapability({ capability: "user.manage", role: "developer_super_admin", granted: false, denied: false }),
    ).toBe(false);
    // 0-G G2: 운영자 통과는 evaluateCapability 에 없다 — 멤버십까지 보는 capabilityAllowed 하나에만(g2-capability-parity.test.ts).
    expect(
      capabilityAllowed({ capability: "user.manage", orgRole: "staff", granted: false, denied: true, platformOperator: true }),
    ).toBe(true);
    expect(
      capabilityAllowed({ capability: "user.manage", orgRole: null, granted: false, denied: false, platformOperator: true }),
    ).toBe(false);
  });

  // 2026-10-21 — 개발자 예외: 부여 · 차단 행은 키 정책(individualGrant · individualDeny)과 무관하게 판정에 든다.
  // 정책 플래그는 「대표 · 전무가 걸 수 있는가」만 정한다(grantMemberOverride).
  it("차단을 허용하지 않는 키라도 차단 행이 있으면 막힌다(개발자가 건 차단)", () => {
    expect(
      evaluateCapability({
        capability: "job_application.read",
        role: "staff",
        granted: true,
        denied: true,
      }),
    ).toBe(false);
  });

  it("자동화 관리는 대표 · 전무 기본, 나머지는 개인 지정으로만 열린다(0-G G1)", () => {
    // `automation.manage` — 예전엔 역할 기본이 비어 개발자만 통과했다. 회사를 산 대표가 자기 자동화를 못 바꾸면 안 된다.
    for (const role of organizationRoles) {
      const expected = role === "owner" || role === "senior_managing_director";
      expect(
        evaluateCapability({ capability: "automation.manage", role, granted: false, denied: false }),
        `${role}`,
      ).toBe(expected);
    }
    expect(
      evaluateCapability({
        capability: "automation.manage",
        role: "field_manager",
        granted: true,
        denied: false,
      }),
    ).toBe(true);
  });

  it("사용자 관리는 대표 · 전무가 기본, 나머지는 개인 부여로만 (2026-10-20)", () => {
    for (const role of organizationRoles) {
      const expected = role === "owner" || role === "senior_managing_director";
      expect(evaluateCapability({ capability: "user.manage", role, granted: false, denied: false }), `${role}`).toBe(expected);
    }
    expect(evaluateCapability({ capability: "user.manage", role: "office_admin", granted: true, denied: false })).toBe(true);
  });

  it("채용 열람은 대표·전무 + 지정된 개인만", () => {
    const capability = "job_application.read" as const;
    for (const role of ["owner", "senior_managing_director"] as const) {
      expect(evaluateCapability({ capability, role, granted: false, denied: false }), role).toBe(true);
    }
    // 사무직 자동 열람은 없앴다 — 지정된 사람만 본다(2026-09-10 결정).
    for (const role of ["office_admin", "cs_staff", "field_manager", "staff", "part_time_staff"] as const) {
      expect(evaluateCapability({ capability, role, granted: false, denied: false }), role).toBe(false);
      expect(evaluateCapability({ capability, role, granted: true, denied: false }), `${role} granted`).toBe(true);
    }
  });

  it("개인 부여를 허용하지 않는 키라도 부여 행이 있으면 열린다(개발자가 건 부여)", () => {
    expect(
      evaluateCapability({
        capability: "permission.manage",
        role: "staff",
        granted: true,
        denied: false,
      }),
    ).toBe(true);
  });

  it("전무는 owner 가 가진 것을 모두 가진다", () => {
    // DB 헬퍼 has_org_role 이 「owner 가 목록에 있으면 전무도 통과」로 동작한다. 앱이 다르면
    // 같은 권한이 앱에서는 열리고 RLS 에서는 막히는(또는 그 반대) 상태가 된다.
    for (const capability of CAPABILITY_KEYS) {
      const owner = evaluateCapability({ capability, role: "owner", granted: false, denied: false });
      const smd = evaluateCapability({
        capability,
        role: "senior_managing_director",
        granted: false,
        denied: false,
      });
      expect(smd, `${capability}`).toBe(owner);
    }
  });
  it("G2: 플랫폼 운영자는 그 회사 활성 멤버일 때만 모든 권한을 갖는다(DB has_capability 와 같은 답)", () => {
    // G-D1 고침(2026-12-09): 소속 회사 안에서는 모든 키 · 차단도 무시. 멤버가 아니면 아무 키도 없다(비상 접근은 G3).
    for (const capability of CAPABILITY_KEYS) {
      expect(
        capabilityAllowed({ capability, orgRole: "staff", granted: false, denied: true, platformOperator: true }),
        `${capability} (member, denied)`,
      ).toBe(true);
      expect(
        capabilityAllowed({ capability, orgRole: null, granted: true, denied: false, platformOperator: true }),
        `${capability} (non-member)`,
      ).toBe(false);
    }
  });
  it("G2: platformBypass 는 아무도 통과시키지 않는다 — 운영자가 아닌 직원은 역할 · 부여 · 차단대로", () => {
    for (const capability of CAPABILITY_KEYS) {
      expect(
        capabilityAllowed({ capability, orgRole: "part_time_staff", granted: false, denied: false, platformOperator: false }),
        capability,
      ).toBe(evaluateCapability({ capability, role: "part_time_staff", granted: false, denied: false }));
    }
  });
  it("통과가 꺼진 키에서도 개발자는 일반 규칙으로 판정된다", () => {
    // 예전에는 `return policy.platformBypass` 라 통과가 꺼진 키에서 개발자가 개인 부여를 갖고도
    // 거부됐다. SQL 은 흘려보내고 있어 둘의 답이 갈렸다(2026-09-10 감사).
    // 지금은 모든 키가 통과 true 라 이 테스트는 회귀 가드다.
    for (const capability of CAPABILITY_KEYS) {
      const policy = CAPABILITIES[capability];
      if (policy.platformBypass) continue;
      expect(
        evaluateCapability({ capability, role: "developer_super_admin", granted: true, denied: false }),
        `${capability}`,
      ).toBe(policy.individualGrant);
    }
  });
});

// 2026-10-21 — 역할 = 기본 틀, 대표 · 전무 · 개발자가 사람마다 켜고 끈다. 역할 이름 · 표시로 고정돼 있던 권한을 키로 옮겼다.
describe("역할 기본 틀 — 옮겨 온 키", () => {
  type OrgRole = (typeof organizationRoles)[number];
  const can = (role: OrgRole, capability: Capability, over: { granted?: boolean; denied?: boolean } = {}) =>
    evaluateCapability({ capability, role, granted: over.granted ?? false, denied: over.denied ?? false });

  it("관리자 웹 · 분실물 처리는 알바(아르바이트 · 리더)가 역할로 못 받는다", () => {
    for (const role of organizationRoles) {
      expect(can(role, "admin_web.access"), role).toBe(role !== "part_time_staff" && role !== "staff");
      expect(can(role, "lost_found.handle"), role).toBe(role !== "part_time_staff" && role !== "staff");
    }
  });

  it("근태 · 급여 · 시급 · 교통비 · 연차 결재는 역할로는 대표 · 전무만", () => {
    const keys: Capability[] = ["attendance.manage", "payroll.view", "payroll.manage", "wages.manage", "transport.manage", "leave.approve"];
    for (const capability of keys) {
      for (const role of organizationRoles) {
        expect(can(role, capability), `${capability} ${role}`).toBe(role === "owner" || role === "senior_managing_director");
      }
    }
  });

  it("근태 관리를 받은 아르바이트 리더에게 급여 보기는 따라오지 않는다", () => {
    expect(can("staff", "attendance.manage", { granted: true })).toBe(true);
    expect(can("staff", "payroll.view")).toBe(false);
  });

  it("역할로 받은 기본 기능도 사람마다 끌 수 있고, 대표 · 전무는 못 끈다", () => {
    expect(can("field_manager", "admin_web.access", { denied: true })).toBe(false);
    expect(can("staff", "admin_web.access")).toBe(false);
    expect(can("staff", "admin_web.access", { granted: true })).toBe(true);
    expect(can("owner", "attendance.manage", { denied: true })).toBe(true);
    expect(can("senior_managing_director", "payroll.view", { denied: true })).toBe(true);
  });
});
/**
 * G-D8(사용자 결정 2026-12-09): 어드민(대표 · 전무)은 자기 회사에서 **모든 키를 기본으로** 갖는다.
 * 예외는 `suggestion.manage_any` 하나(개인 부여만, D1). 새 키는 어드민 두 역할을 함께 적는다 —
 * 판정기가 전무에게 owner 를 물려주더라도 레지스트리 자체가 규칙을 드러내야 한다.
 */
const ADMIN_DEFAULT_EXCEPTIONS: readonly Capability[] = ["suggestion.manage_any"];

describe("G-D8 어드민 기본 = 모든 키", () => {
  it("예외 목록은 suggestion.manage_any 하나뿐이다 (늘리려면 사용자 결정이 필요)", () => {
    expect([...ADMIN_DEFAULT_EXCEPTIONS]).toEqual(["suggestion.manage_any"]);
  });

  it.each(CAPABILITY_KEYS.filter((key) => !ADMIN_DEFAULT_EXCEPTIONS.includes(key)))(
    "G-D8: %s 는 roles 에 owner 와 senior_managing_director 를 둘 다 적는다",
    (key) => {
      const roles = CAPABILITIES[key].roles as readonly string[];
      expect(roles, `G-D8 위반 — 어드민(대표 · 전무)은 모든 키 기본, 예외는 suggestion.manage_any 하나: ${key}`).toEqual(
        expect.arrayContaining(["owner", "senior_managing_director"]),
      );
    },
  );
});
