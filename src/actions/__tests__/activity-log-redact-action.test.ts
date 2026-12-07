import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({
  session: null as null | { organization: { id: string }; capabilities: string[]; user: { id: string; role: string } },
  ownerRow: true,
  rpcCalls: [] as unknown[],
}));

vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => h.session,
  hasOrganizationContext: (session: { organization: { id: string } }) => session.organization.id !== "platform",
}));

function query() {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: h.ownerRow ? { id: "m1" } : null, error: null }),
  };
  return chain;
}

vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    from: () => query(),
    rpc: async (name: string, args: unknown) => {
      h.rpcCalls.push({ name, args });
      return { data: 3, error: null };
    },
  }),
}));

import { redactActivityLogSubjectAction } from "@/actions/activity-log-redact";

function sessionAs(role: string, orgId = "org-1") {
  return { organization: { id: orgId }, capabilities: ["activity_log.view"], user: { id: "u1", role } };
}

beforeEach(() => {
  h.session = null;
  h.ownerRow = true;
  h.rpcCalls = [];
});

describe("로그 이름 가리기 액션 — 회사 대표만", () => {
  it("로그인 없으면 forbidden, DB 함수를 부르지 않는다", async () => {
    await expect(redactActivityLogSubjectAction("John Smith")).resolves.toEqual({ ok: false, reason: "forbidden" });
    expect(h.rpcCalls).toEqual([]);
  });

  it.each(["senior_managing_director", "developer_super_admin", "office_admin", "cs_staff", "part_time_staff"])(
    "%s 는 forbidden",
    async (role) => {
      h.session = sessionAs(role);
      await expect(redactActivityLogSubjectAction("John Smith")).resolves.toEqual({ ok: false, reason: "forbidden" });
      expect(h.rpcCalls).toEqual([]);
    },
  );

  it("플랫폼 세션(회사 없음)은 forbidden", async () => {
    h.session = sessionAs("owner", "platform");
    await expect(redactActivityLogSubjectAction("John Smith")).resolves.toEqual({ ok: false, reason: "forbidden" });
    expect(h.rpcCalls).toEqual([]);
  });

  it("세션은 owner 여도 DB 에 활성 대표 멤버십이 없으면 forbidden", async () => {
    h.session = sessionAs("owner");
    h.ownerRow = false;
    await expect(redactActivityLogSubjectAction("John Smith")).resolves.toEqual({ ok: false, reason: "forbidden" });
    expect(h.rpcCalls).toEqual([]);
  });

  it("대표 — 짧은 이름은 invalid(DB 를 부르지 않음)", async () => {
    h.session = sessionAs("owner");
    await expect(redactActivityLogSubjectAction(" J ")).resolves.toEqual({ ok: false, reason: "invalid" });
    expect(h.rpcCalls).toEqual([]);
  });

  it("대표 — 세션 회사 · 본인으로 DB 함수를 부르고 바뀐 줄 수를 돌려준다", async () => {
    h.session = sessionAs("owner");
    await expect(redactActivityLogSubjectAction("  John Smith ")).resolves.toEqual({ ok: true, changed: 3 });
    expect(h.rpcCalls).toEqual([
      {
        name: "redact_activity_log_subject",
        args: { p_organization_id: "org-1", p_subject: "John Smith", p_actor_user_id: "u1" },
      },
    ]);
  });
});
