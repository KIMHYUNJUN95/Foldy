import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { isTrainer, type StaffProfile } from "@/lib/cleaning-assign/data";
import { getDictionary, locales } from "@/lib/i18n";
import {
  EMPTY_MEMBER_DESCRIPTOR,
  memberTierEmploymentLabel,
  memberTierTeamLabel,
  type MemberDescriptor,
} from "@/lib/member-descriptor";
import { loadMemberDescriptors } from "@/lib/member-descriptor-server";

/**
 * J6c 2단계(17g) — 사람 표시는 단계 · 팀 종류 · 고용 형태로만. 옛 역할(memberships.role)은 읽지 않는다.
 * ① 글자 함수 ② 빈 회사 ③ 교육 담당은 profile.trainer 하나 ④ 이력 없음 = 정직원.
 */

const member = (over: Partial<MemberDescriptor> = {}): MemberDescriptor => ({ ...EMPTY_MEMBER_DESCRIPTOR, ...over });

describe("사람 표시 글자 — 세 언어", () => {
  it("단계 · 팀 / 단계 · 고용 형태 (ko)", () => {
    const c = getDictionary("ko").admin.users.console;
    expect(memberTierTeamLabel(member({ tier: "manager", teamKind: "field" }), c)).toBe(`매니저 · ${c.teamFieldOption}`);
    expect(memberTierEmploymentLabel(member({ tier: "staff", employmentType: "hourly" }), c)).toBe("스태프 · 아르바이트");
    expect(memberTierEmploymentLabel(member({ tier: "staff", employmentType: "salaried" }), c)).toBe("스태프 · 정직원");
  });

  it("팀이 없으면 「미지정」, 아무것도 모르면 팀 글자만", () => {
    const c = getDictionary("ko").admin.users.console;
    expect(memberTierTeamLabel(member({ tier: "admin" }), c)).toBe(`어드민 · ${c.teamUnassigned}`);
    expect(memberTierEmploymentLabel(member(), c)).toBe("—");
  });

  it("개발자는 단계 대신 「개발자」, 모든 언어에서 코드(`_`)가 나오지 않는다", () => {
    for (const locale of locales) {
      const c = getDictionary(locale).admin.users.console;
      expect(memberTierEmploymentLabel(member({ tier: "admin", isDeveloper: true }), c)).toContain(c.wTierDeveloper);
      for (const tier of ["admin", "manager", "staff"] as const) {
        for (const teamKind of ["office", "field", null] as const) {
          const label = memberTierTeamLabel(member({ tier, teamKind }), c);
          expect(label, `${locale} ${tier} ${teamKind}`).not.toContain("_");
          expect(label).not.toBe("");
        }
      }
    }
  });
});

type Row = Record<string, unknown>;
function fakeService(tables: Record<string, Row[]>) {
  const calls: string[] = [];
  const client = {
    from(table: string) {
      calls.push(table);
      let rows = [...(tables[table] ?? [])];
      const builder = {
        select: () => builder,
        eq: (column: string, value: unknown) => {
          rows = rows.filter((row) => row[column] === value);
          return builder;
        },
        in: (column: string, values: unknown[]) => {
          rows = rows.filter((row) => values.includes(row[column]));
          return builder;
        },
        order: () => builder,
        range: (from: number, to: number) => Promise.resolve({ data: rows.slice(from, to + 1), error: null }),
        then: (resolve: (value: { data: Row[]; error: null }) => unknown) => resolve({ data: rows, error: null }),
      };
      return builder;
    },
  };
  return { client: client as never, calls };
}

describe("loadMemberDescriptors — 빈 회사 · 이력 없음", () => {
  it("사람이 없으면 아무것도 읽지 않고 빈 결과", async () => {
    const { client, calls } = fakeService({});
    expect((await loadMemberDescriptors(client, "org", [])).size).toBe(0);
    expect(calls).toEqual([]);
  });

  it("팀 · 이력 · 운영자 표가 모두 비어도 동작 — 팀 없음, 이력 없음 = 정직원", async () => {
    const { client } = fakeService({
      memberships: [{ organization_id: "org", user_id: "u1", tier: "staff", team_id: null, role: "part_time_staff" }],
      teams: [],
      employment_type_history: [],
      platform_admins: [],
    });
    const map = await loadMemberDescriptors(client, "org", ["u1"], { employmentOn: "2026-12-18" });
    expect(map.get("u1")).toEqual({ tier: "staff", teamKind: null, employmentType: "salaried", isDeveloper: false });
  });

  it("다른 회사 멤버십은 읽지 않는다", async () => {
    const { client } = fakeService({
      memberships: [{ organization_id: "other", user_id: "u1", tier: "admin", team_id: null }],
      platform_admins: [],
    });
    expect((await loadMemberDescriptors(client, "org", ["u1"])).size).toBe(0);
  });

  it("옛 역할 칸을 select 하지 않는다", () => {
    const src = readFileSync("src/lib/member-descriptor-server.ts", "utf8");
    expect(src).toContain('select("user_id, tier, team_id")');
    expect(src).not.toMatch(/select\([^)]*\brole\b|\.role\b/);
  });
});

describe("청소 배정 교육 담당 — profile.trainer 하나만(17g 결정 2)", () => {
  const profile = (trainer: boolean): StaffProfile => ({
    priority: false,
    trainee: false,
    traineeCheckAt: 0,
    trainer,
    defaultStartMinutes: null,
    memo: null,
    mainProperties: [],
  });

  it("켜져 있으면 교육 담당, 꺼져 있으면 아니다", () => {
    expect(isTrainer(profile(true))).toBe(true);
    expect(isTrainer(profile(false))).toBe(false);
  });

  it("isTrainer 는 역할 · 단계를 인자로 받지 않는다", () => {
    expect(isTrainer.length).toBe(1);
    const src = readFileSync("src/lib/cleaning-assign/data.ts", "utf8");
    expect(src).not.toMatch(/field_manager/);
  });
});
