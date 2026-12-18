import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 0-J J6c 2단계 가드 — 앱(src · apps)은 옛 역할(`memberships.role` · 역할 이름 · 역할 기반 표 · 개인 부여 표)을 읽지도 쓰지도
 * 타입으로 들고 있지도 않는다. 사람은 단계(admin · manager · staff) · 팀 종류 · 고용 형태로만 정해진다(17g §4).
 *
 * 주석은 빼고 본다(옛 이름을 설명하는 글은 괜찮다). 테스트 파일은 보지 않는다.
 * ARIA `role=` · 할 일 참여자 role · 프로젝트 멤버 "owner" · `platform_admins.role`("developer_super_admin") · 채팅 role ·
 * authorRole 은 조직 역할이 아니라서 아래 패턴이 걸리지 않게 짰다.
 */
const PATTERNS: Array<[name: string, re: RegExp]> = [
  ["membership owner 비교", /\b(membership|session\.user|user|actor|me|current|target)\??\.role\s*(===|!==)\s*["']owner["']/],
  ["세션 user.role 읽기", /\.user\??\.role\b/],
  ["invite_codes.default_role", /\bdefault_role\b/],
  ["OrganizationRole 타입", /\bOrganizationRole\b/],
  ["defaultEmploymentTypeForRole", /\bdefaultEmploymentTypeForRole\b/],
  ["setMemberRole", /\bsetMemberRole\b/],
  ["defaultsToAdminSurface", /\bdefaultsToAdminSurface\b/],
  ["approved_role", /\bapproved_role\b/],
  ["target_roles", /\btarget_roles\b/],
  ["leave_approver_role", /\bleave_approver_role\b/],
  ["attendance_payroll_admin", /\battendance_payroll_admin\b/],
  ["has_org_role", /\bhas_org_role\b/],
  ["capability_roles", /\bcapability_roles\b/],
  ["membership_permission_overrides", /\bmembership_permission_overrides\b/],
  ["permission.manage 키", /["'`]permission\.manage["'`]/],
  ["inviteRoleForTier", /\binviteRoleForTier\b/],
  ["RPC 옛 역할 인자", /\bp_(expected_)?role\b/],
  ["옛 역할 이름 글자", /["'`](senior_managing_director|office_admin|cs_staff|field_manager|part_time_staff|part_time_leader)["'`]/],
];

/** 옛 역할이 살아도 되는 곳 — 이 둘뿐(17g §4). */
const EXCEPTIONS: Record<string, string> = {
  "src/lib/legacy-role-names.ts": "과거 기록(audit member.role) 이름표 · 셸이 옮겨질 때까지의 단계 → 옛 키",
  "src/types/database.ts": "DB 칼럼이 3단계까지 남는다(생성 타입)",
  "src/lib/org-scope/owned-tables.generated.ts": "DB 표 목록 생성 파일 — 표가 3단계에서 지워지면 다시 생성",
};

/**
 * **아직 옮기지 않은 파일** — 2단계를 내보내기 전에 빈 목록이 됐다(17g §6). 다시 늘리지 않는다.
 * (셸이 읽는 세션 `role` · `displayRoleOf` 는 support-mode · session 쪽 deprecated 칸이라 패턴 밖 — 3단계에서 지운다.)
 */
const PENDING: readonly string[] = [];

const MEMBERSHIP_SELECT_ROLE = /\.from\(["']memberships["']\)[\s\S]{0,160}?\.select\(\s*["'`]([^"'`]*)["'`]/g;

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== "__tests__" && name !== "node_modules" && name !== ".next") walk(path, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

function hits(file: string): string[] {
  const code = stripComments(readFileSync(file, "utf8"));
  const found: string[] = [];
  for (const [name, re] of PATTERNS) if (re.test(code)) found.push(name);
  for (const m of code.matchAll(MEMBERSHIP_SELECT_ROLE)) {
    if (/(^|[\s,])role([\s,]|$)/.test(m[1])) found.push("memberships 에서 role 고르기");
  }
  return found;
}

describe("0-J J6c 2단계 — 앱은 옛 역할을 쓰지 않는다", () => {
  const files = [...walk("src"), ...walk("apps")];
  const offenders: Record<string, string[]> = {};
  for (const file of files) {
    const found = hits(file);
    if (found.length > 0) offenders[file] = found;
  }

  it("예외 · 남은 목록 밖에서는 옛 역할 흔적이 없다", () => {
    const outside = Object.fromEntries(
      Object.entries(offenders).filter(([file]) => !(file in EXCEPTIONS) && !PENDING.includes(file)),
    );
    expect(outside).toEqual({});
  });

  it("남은 목록의 파일은 실제로 아직 걸린다(옮겼으면 목록에서 지운다)", () => {
    const stale = PENDING.filter((file) => !(file in offenders));
    expect(stale).toEqual([]);
  });

  it("남은 목록이 0 이다 — 2단계를 내보내기 전 조건", () => {
    expect(PENDING.length).toBe(0);
  });

  it("패턴이 조직 역할 아닌 role 에 걸리지 않는다", () => {
    const harmless = stripComments(
      [
        `<div role="dialog" aria-modal />`,
        `if (m.role === "owner") ownerName = m.name; // 프로젝트 멤버`,
        `const isOwner = participant.role === "owner";`,
        `platform_admins.select("user_id, role, is_active")`,
        `messages.push({ role: "assistant", content })`,
        `const authorRole = row.author_role;`,
        `role: "developer_super_admin"`,
      ].join("\n"),
    );
    for (const [name, re] of PATTERNS) expect(re.test(harmless), name).toBe(false);
  });

  it("패턴이 진짜 옛 역할 흔적에는 걸린다", () => {
    const samples: Array<[string, string]> = [
      [`if (membership.role === "owner") {}`, "membership owner 비교"],
      [`const r = session.user.role;`, "세션 user.role 읽기"],
      [`insert({ default_role: "staff" })`, "invite_codes.default_role"],
      [`const r: OrganizationRole = x;`, "OrganizationRole 타입"],
      [`rpc("apply_membership_change", { p_role: r })`, "RPC 옛 역할 인자"],
      [`if (x === "field_manager") {}`, "옛 역할 이름 글자"],
      [`can("permission.manage")`, "permission.manage 키"],
    ];
    for (const [code, name] of samples) {
      const re = PATTERNS.find(([n]) => n === name)![1];
      expect(re.test(code), code).toBe(true);
    }
    const select = `service.from("memberships").select("id, role, tier").eq("organization_id", org)`;
    expect([...select.matchAll(MEMBERSHIP_SELECT_ROLE)].some((m) => /(^|[\s,])role([\s,]|$)/.test(m[1]))).toBe(true);
  });
});
