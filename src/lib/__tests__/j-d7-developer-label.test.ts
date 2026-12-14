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
  ];

  it.each(SITES)("%s — readActiveOperatorIds 로 읽고, 판정은 글자(개발자 · isDeveloper)에만", (path) => {
    const src = read(path);
    expect(src).toContain("readActiveOperatorIds(");
    const uses = src.split("\n").filter((line) => line.includes("operatorIds.has("));
    expect(uses.length).toBeGreaterThan(0);
    for (const line of uses) {
      expect(line, line).toMatch(/developer_super_admin|isDeveloper/);
      expect(line, line).not.toMatch(/\.filter\(|\.sort\(|ROLE_ORDER/);
    }
  });

  it("연락처 정렬 · 묶음은 멤버십 역할 그대로", () => {
    const src = read("src/app/mobile/directory/page.tsx");
    expect(src).toContain("(ROLE_ORDER[a.role] ?? 99) - (ROLE_ORDER[b.role] ?? 99)");
    expect(src).toMatch(/role: m\.role,/);
  });

  it("제안함 받는 사람 — 글자만 개발자, 거르기 · 고르기는 role", () => {
    const compose = read("src/components/suggestions/suggestions-compose.tsx");
    const picker = read("src/components/suggestions/suggestions-user-picker.tsx");
    expect(compose).toContain("roleLabel(recipient.role, recipient.isDeveloper)");
    expect(picker).toContain("roleLabel(m.role, m.isDeveloper)");
  });
});
