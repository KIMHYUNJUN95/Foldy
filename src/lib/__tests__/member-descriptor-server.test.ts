import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { loadMemberDescriptors } from "@/lib/member-descriptor-server";

type Row = Record<string, unknown>;
const failing = new Set<string>();
function fakeService(tables: Record<string, Row[]>) {
  return {
    from(table: string) {
      let rows = [...(tables[table] ?? [])];
      const result = () => (failing.has(table) ? { data: null, error: { message: "boom" } } : { data: rows, error: null });
      const builder = {
        select: () => builder,
        eq: (column: string, value: unknown) => ((rows = rows.filter((row) => row[column] === value)), builder),
        in: (column: string, values: unknown[]) => ((rows = rows.filter((row) => values.includes(row[column]))), builder),
        order: () => builder,
        range: () => Promise.resolve(result()),
        then: (resolve: (value: unknown) => unknown) => resolve(result()),
      };
      return builder;
    },
  } as never;
}

const tables = {
  memberships: [{ organization_id: "org", user_id: "u1", tier: "manager", team_id: "t1" }],
  teams: [{ organization_id: "org", id: "t1", kind: "office" }],
  employment_type_history: [],
  platform_admins: [],
};

/** 표시 전용 — 읽기 실패로 급여 · 근태 · 연차 · 공지 읽음 화면 전체가 깨지지 않는다(예전 역할 읽기와 같게). */
describe("loadMemberDescriptors — 읽기 실패는 빈 표시로", () => {
  it("멤버십 읽기 실패 → 던지지 않고 빈 결과(단계 글자 없음)", async () => {
    failing.clear();
    failing.add("memberships");
    await expect(loadMemberDescriptors(fakeService(tables), "org", ["u1"])).resolves.toEqual(new Map());
  });

  it("팀 · 고용 이력 읽기 실패 → 단계는 남기고 팀 · 고용 형태는 비움", async () => {
    failing.clear();
    failing.add("teams");
    failing.add("employment_type_history");
    const map = await loadMemberDescriptors(fakeService(tables), "org", ["u1"], { employmentOn: "2026-12-18" });
    expect(map.get("u1")).toEqual({ tier: "manager", teamKind: null, employmentType: null, isDeveloper: false });
  });

  it("정상이면 그대로", async () => {
    failing.clear();
    const map = await loadMemberDescriptors(fakeService(tables), "org", ["u1"]);
    expect(map.get("u1")).toEqual({ tier: "manager", teamKind: "office", employmentType: null, isDeveloper: false });
  });
});
