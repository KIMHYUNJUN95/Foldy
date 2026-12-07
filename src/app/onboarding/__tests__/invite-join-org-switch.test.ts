import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const NEW_ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER = "11111111-1111-4111-8111-111111111111";

const h = vi.hoisted(() => ({
  existingActive: 0,
  profileUpdates: [] as Array<Record<string, unknown>>,
  audits: [] as Array<Record<string, unknown>>,
  order: [] as string[],
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers({ "user-agent": "iPhone" }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: USER } }, error: null }) },
  }),
}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    rpc: async () => {
      h.order.push("rpc");
      return { data: [{ organization_id: NEW_ORG, role: "part_time_staff", status: "active" }], error: null };
    },
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          eq: async () => {
            h.order.push(`count:${table}`);
            return { count: h.existingActive, error: null };
          },
        }),
      }),
      update: (values: Record<string, unknown>) => ({
        eq: async () => {
          if (table === "profiles") h.profileUpdates.push(values);
          return { error: null };
        },
      }),
      insert: async (row: Record<string, unknown>) => {
        if (table === "audit_logs") h.audits.push(row);
        return { error: null };
      },
    }),
  }),
}));

import { joinWithInviteCode } from "@/app/onboarding/actions";

describe("초대 코드로 다른 회사에 들어가기 = 회사 바꾸기", () => {
  beforeEach(() => {
    h.existingActive = 0;
    h.profileUpdates = [];
    h.audits = [];
    h.order = [];
  });

  it("처음 들어가는 회사(다른 active 소속 없음) → orgChanged 없음 · 감사 기록 없음", async () => {
    const result = await joinWithInviteCode({ inviteCode: "ABCD2345", next: "" });
    expect(result).toEqual({ ok: true, redirectTo: "/mobile" });
    expect(h.profileUpdates).toEqual([{ last_used_organization_id: NEW_ORG }]);
    expect(h.audits).toEqual([]);
  });

  it("이미 다른 회사 active 소속이 있으면 → 새 회사로 바꾸고 orgChanged · 바꾸기와 같은 감사 한 줄", async () => {
    h.existingActive = 1;
    const result = await joinWithInviteCode({ inviteCode: "ABCD2345", next: "" });
    expect(result).toEqual({ ok: true, redirectTo: "/mobile", orgChanged: true });
    // 가입 전에 센다 — 가입 뒤에 세면 방금 생긴 소속이 섞인다.
    expect(h.order).toEqual(["count:memberships", "rpc"]);
    expect(h.profileUpdates).toEqual([{ last_used_organization_id: NEW_ORG }]);
    expect(h.audits).toEqual([
      {
        organization_id: NEW_ORG,
        actor_user_id: USER,
        action: "organization.switch",
        target_type: "organization",
        target_id: NEW_ORG,
        metadata: {},
      },
    ]);
  });
});
