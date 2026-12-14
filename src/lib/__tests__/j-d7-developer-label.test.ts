import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
vi.mock("@/actions/member-tier", () => ({ changeMemberTier: vi.fn() }));

const { memberTierDisplay, tierLabel } = await import("@/components/shared/member-tier-ui");
const { readActiveOperatorIds } = await import("@/lib/platform-operator-flags");
const { getDictionary } = await import("@/lib/i18n");

/** 0-J J-D7 — 활성 플랫폼 운영자는 단계 대신 「개발자」로만 보인다(표시만). */
describe("J-D7 개발자 표시", () => {
  it("운영자면 단계 대신 개발자 — 세 언어", () => {
    for (const [locale, word] of [
      ["ko", "개발자"],
      ["ja", "開発者"],
      ["en", "Developer"],
    ] as const) {
      const c = getDictionary(locale).admin.users.console;
      expect(memberTierDisplay(c, "admin", true)).toBe(word);
      expect(memberTierDisplay(c, "staff", true)).toBe(word);
      // 개발자 이름은 회사 역할 이름 사전과 같은 말이다(계정 메뉴 · 활동 로그와 같은 글자).
      expect(getDictionary(locale).roles.developer_super_admin).toBe(word);
    }
  });

  it("운영자가 아니거나 못 읽었으면(false) 단계 이름 그대로", () => {
    const c = getDictionary("ko").admin.users.console;
    expect(memberTierDisplay(c, "admin", false)).toBe(c.wTierAdmin);
    expect(memberTierDisplay(c, "manager", undefined)).toBe(c.wTierManager);
    expect(memberTierDisplay(c, "staff", false)).toBe(tierLabel(c, "staff"));
  });

  type Result = { data: { user_id: string }[] | null; error: { message: string } | null };
  function fake(result: Result | "throw") {
    const calls: unknown[][] = [];
    const builder = {
      select: (...a: unknown[]) => (calls.push(["select", ...a]), builder),
      in: (...a: unknown[]) => (calls.push(["in", ...a]), builder),
      eq: async (...a: unknown[]) => {
        calls.push(["eq", ...a]);
        if (result === "throw") throw new Error("network");
        return result;
      },
    };
    return { client: { from: (t: string) => (calls.push(["from", t]), builder) }, calls };
  }

  it("readActiveOperatorIds — 활성 운영자 user_id 만, 목록으로 좁혀 읽는다", async () => {
    const { client, calls } = fake({ data: [{ user_id: "u1" }], error: null });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ids = await readActiveOperatorIds(client as any, ["u1", "u2", "u1"]);
    expect([...ids]).toEqual(["u1"]);
    expect(calls).toContainEqual(["from", "platform_admins"]);
    expect(calls).toContainEqual(["in", "user_id", ["u1", "u2"]]);
    expect(calls).toContainEqual(["eq", "is_active", true]);
  });

  it("readActiveOperatorIds — 오류 · 예외 · 빈 목록이면 빈 모음(단계 이름으로 닫힘)", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((await readActiveOperatorIds(fake({ data: null, error: { message: "x" } }).client as any, ["u1"])).size).toBe(0);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((await readActiveOperatorIds(fake("throw").client as any, ["u1"])).size).toBe(0);
    const empty = fake({ data: [{ user_id: "u1" }], error: null });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((await readActiveOperatorIds(empty.client as any, [])).size).toBe(0);
    expect(empty.calls).toEqual([]);
  });
});

/**
 * 0-J J-D7 표시 범위(2026-12-14 사용자 지시 「개발자는 개발자로만 보여야 해」) — 사람 이름 옆에 역할 글자를 찍는 곳.
 * 운영자 판정(`operatorIds`)은 글자에만 쓰고 거르기 · 정렬 · 권한에는 섞지 않는다(정적 확인).
 */
describe("J-D7 표시 범위 — 연락처 · 게시판 · 버그 신고 · 제안함 받는 사람", () => {
  const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
  const SITES = [
    "src/app/mobile/directory/page.tsx",
    "src/lib/board-queries.ts",
    "src/lib/bug-reports.ts",
    "src/lib/tasks.ts",
    // 근태 · 연차 · 급여 · 청소 배정(2026-12-14 사용자 지시 「근태 · 연차 · 급여 · 청소 배정도 개발자로 전부 다」)
    "src/lib/admin-attendance.ts",
    "src/lib/attendance-roster.ts",
    "src/lib/annual-leave-admin-server.ts",
    "src/lib/annual-leave-approvals-server.ts",
    "src/lib/cleaning-assign/data.ts",
    "src/lib/cleaning-assign/person-shift.ts",
  ];

  it.each(SITES)("%s — readActiveOperatorIds 로 읽고, 판정은 글자(개발자 · isDeveloper)에만", (path) => {
    const src = read(path);
    expect(src).toContain("readActiveOperatorIds(");
    const uses = src.split("\n").filter((line) => line.includes("operatorIds.has("));
    expect(uses.length).toBeGreaterThan(0);
    for (const line of uses) {
      expect(line, line).toMatch(/developer_super_admin|isDeveloper/i);
      expect(line, line).not.toMatch(/\.filter\(|\.sort\(|ROLE_ORDER/);
    }
  });

  it("연락처 정렬 · 묶음은 멤버십 역할 그대로", () => {
    const src = read("src/app/mobile/directory/page.tsx");
    expect(src).toContain("(ROLE_ORDER[a.role] ?? 99) - (ROLE_ORDER[b.role] ?? 99)");
    expect(src).toMatch(/role: m\.role,/);
  });

  it("할 일 공유 고르기 — 역할 코드(u.role)를 그대로 찍지 않고 서버가 만든 roleLabel", () => {
    const tasks = read("src/lib/tasks.ts");
    expect(tasks).toContain("isDeveloper ? roles.developer_super_admin");
    for (const path of ["src/components/tasks/share-picker.tsx", "src/components/tasks/projects-board.tsx", "src/components/admin/tasks/admin-tasks-console.tsx"]) {
      const src = read(path);
      expect(src, path).toContain("u.roleLabel");
      expect(src, path).not.toMatch(/>\{u\.role\}</);
    }
  });

  it("청소 배정 하루 판 — 화면용일 때만 운영자 표를 읽는다(제안 다시 계산은 안 읽음)", () => {
    const data = read("src/lib/cleaning-assign/data.ts");
    expect(data).toContain("buildDay(supabase, organizationId, date, viewerId, { developerLabel: true })");
    expect(data).toContain("const day = await buildDay(supabase, organizationId, date, ownerId);");
    expect(data).toContain("opts.developerLabel");
  });

  it("연차 화면 · 내보내기 — 모르는 역할 코드를 그대로 찍지 않는다", () => {
    expect(read("src/components/admin/attendance/leave-queue-client.tsx")).not.toContain("map[role] ?? role");
    expect(read("src/app/admin/attendance/leave/actions.ts")).not.toMatch(/\[role\] \?\? role/);
  });

  it("근태 · 연차 · 급여 · 청소 배정 화면 — 글자 함수에 개발자 표시를 넘긴다", () => {
    const expectations: Array<[string, string[]]> = [
      ["src/components/admin/attendance/attendance-wages-client.tsx", ["r.isDeveloper", "row.isDeveloper"]],
      ["src/components/admin/attendance/attendance-payroll-client.tsx", ["row.isDeveloper"]],
      ["src/components/admin/attendance/attendance-queue-client.tsx", ["r.requesterIsDeveloper"]],
      ["src/components/admin/attendance/attendance-staff-detail.tsx", ["data.user.isDeveloper"]],
      ["src/components/admin/attendance/attendance-roster-client.tsx", ["attendanceRoleLabel(e.roleCode,", "e.isDeveloper)"]],
      ["src/components/admin/attendance/leave-queue-client.tsx", ["item.applicantIsDeveloper"]],
      ["src/components/admin/attendance/leave-request-modal.tsx", ["summary.isDeveloper"]],
      ["src/components/admin/attendance/leave-documents-view.tsx", ["doc.applicantIsDeveloper"]],
      ["src/components/admin/attendance/leave-ledger-view.tsx", ["e.applicantIsDeveloper"]],
      ["src/components/admin/attendance/leave-balance-view.tsx", ["e.isDeveloper", "emp.isDeveloper"]],
      ["src/app/admin/attendance/leave/actions.ts", ["e.applicantIsDeveloper", "e.isDeveloper"]],
      ["src/components/admin/cleaning-assign/assign-day-board.tsx", ["roleLabel(p.role, copy, p.isDeveloper)"]],
      ["src/components/admin/cleaning-assign/assign-settings.tsx", ["roleLabel(p.role, copy, p.isDeveloper)"]],
      ["src/components/admin/cleaning-assign/person-shift-parts.tsx", ["roleLabel(person.role, copy, person.isDeveloper)"]],
    ];
    for (const [path, needles] of expectations) {
      const src = read(path);
      for (const needle of needles) expect(src, `${path} — ${needle}`).toContain(needle);
    }
  });

  it("제안함 받는 사람 — 글자만 개발자, 거르기 · 고르기는 role", () => {
    const compose = read("src/components/suggestions/suggestions-compose.tsx");
    const picker = read("src/components/suggestions/suggestions-user-picker.tsx");
    expect(compose).toContain("roleLabel(recipient.role, recipient.isDeveloper)");
    expect(picker).toContain("roleLabel(m.role, m.isDeveloper)");
  });
});
