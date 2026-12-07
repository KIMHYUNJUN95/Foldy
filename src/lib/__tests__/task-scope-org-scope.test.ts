import { describe, expect, it, vi } from "vitest";

// 두 회사(org-A · org-B)에 소속된 사람의 참여 행 — 다른 회사 것이 범위에 섞이면 안 된다.
const ME = "user-1";
const taskParticipants = [
  { user_id: ME, task_id: "tA", role: "author", tasks: { project_id: "pA", organization_id: "org-A" } },
  { user_id: ME, task_id: "tB", role: "participant", tasks: { project_id: null, organization_id: "org-B" } },
];
const projectParticipants = [
  { user_id: ME, project_id: "pA", projects: { organization_id: "org-A" } },
  { user_id: ME, project_id: "pB", projects: { organization_id: "org-B" } },
];
const tasks = [
  { id: "tA", organization_id: "org-A", project_id: "pA" },
  { id: "tB2", organization_id: "org-B", project_id: "pB" },
];

function fakeClient() {
  return {
    from(table: string) {
      let rows: Array<Record<string, unknown>> =
        table === "task_participants"
          ? [...taskParticipants]
          : table === "project_participants"
            ? [...projectParticipants]
            : [...tasks];
      const q = {
        select: () => q,
        eq: (col: string, val: unknown) => {
          const [parent, field] = col.split(".");
          rows = rows.filter((r) =>
            field ? (r[parent!] as Record<string, unknown>)[field] === val : r[col] === val,
          );
          return q;
        },
        in: (col: string, vals: unknown[]) => {
          rows = rows.filter((r) => vals.includes(r[col]));
          return q;
        },
        then: (resolve: (v: unknown) => void) => resolve({ data: rows, error: null }),
      };
      return q;
    },
  };
}

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: async () => fakeClient() }));

import { getTaskScope } from "@/lib/tasks";

const session = (orgId: string) =>
  ({ user: { id: ME }, organization: { id: orgId } }) as unknown as Parameters<typeof getTaskScope>[0];

describe("getTaskScope — 두 회사 소속 사람도 세션 조직 것만 (PMS 0-F)", () => {
  it("org-A 세션: org-B 프로젝트 · 작업은 범위에 없다", async () => {
    const scope = await getTaskScope(session("org-A"));
    expect([...scope.projectIds]).toEqual(["pA"]);
    expect(scope.taskIds.has("tA")).toBe(true);
    expect(scope.taskIds.has("tB")).toBe(false);
    expect(scope.taskIds.has("tB2")).toBe(false);
  });
  it("org-B 세션: org-A 것은 없다", async () => {
    const scope = await getTaskScope(session("org-B"));
    expect([...scope.projectIds]).toEqual(["pB"]);
    expect(scope.taskIds.has("tB")).toBe(true);
    expect(scope.taskIds.has("tA")).toBe(false);
  });
});
