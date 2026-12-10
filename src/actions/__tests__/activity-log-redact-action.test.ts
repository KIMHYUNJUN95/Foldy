import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Tier = "admin" | "manager" | "staff";

const h = vi.hoisted(() => ({
  session: null as null | {
    organization: { id: string };
    capabilities: string[];
    user: { id: string; role: string; orgTier: Tier | null; platformOperator: boolean };
  },
  /** DB 에서 다시 읽는 그 회사 활성 멤버십 단계(null = 활성 멤버십 없음). */
  dbTier: "admin" as Tier | null,
  dbOperator: false,
  rpcCalls: [] as unknown[],
}));

vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => h.session,
  hasOrganizationContext: (session: { organization: { id: string } }) => session.organization.id !== "platform",
}));

function query(table: string) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => {
      if (table === "platform_admins") return { data: h.dbOperator ? { id: "p1" } : null, error: null };
      return { data: h.dbTier ? { role: "office_admin", tier: h.dbTier } : null, error: null };
    },
  };
  return chain;
}

vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    from: (table: string) => query(table),
    rpc: async (name: string, args: unknown) => {
      h.rpcCalls.push({ name, args });
      return { data: 3, error: null };
    },
  }),
}));

import { redactActivityLogSubjectAction } from "@/actions/activity-log-redact";

function sessionAs(orgTier: Tier | null, orgId = "org-1", platformOperator = false) {
  return {
    organization: { id: orgId },
    capabilities: ["activity_log.view"],
    user: { id: "u1", role: "office_admin", orgTier, platformOperator },
  };
}

beforeEach(() => {
  h.session = null;
  h.dbTier = "admin";
  h.dbOperator = false;
  h.rpcCalls = [];
});

describe("로그 이름 가리기 액션 — 그 회사 어드민 단계만(0-J J3c)", () => {
  it("로그인 없으면 forbidden, DB 함수를 부르지 않는다", async () => {
    await expect(redactActivityLogSubjectAction("John Smith")).resolves.toEqual({ ok: false, reason: "forbidden" });
    expect(h.rpcCalls).toEqual([]);
  });

  it.each<Tier | null>(["manager", "staff", null])("세션 단계 %s 는 forbidden", async (tier) => {
    h.session = sessionAs(tier);
    await expect(redactActivityLogSubjectAction("John Smith")).resolves.toEqual({ ok: false, reason: "forbidden" });
    expect(h.rpcCalls).toEqual([]);
  });

  it("지원 보기 세션(운영자 · 멤버십 단계 없음)은 forbidden", async () => {
    h.session = sessionAs(null, "org-1", true);
    await expect(redactActivityLogSubjectAction("John Smith")).resolves.toEqual({ ok: false, reason: "forbidden" });
    expect(h.rpcCalls).toEqual([]);
  });

  it("플랫폼 세션(회사 없음)은 forbidden", async () => {
    h.session = sessionAs("admin", "platform");
    await expect(redactActivityLogSubjectAction("John Smith")).resolves.toEqual({ ok: false, reason: "forbidden" });
    expect(h.rpcCalls).toEqual([]);
  });

  it.each<Tier | null>(["manager", null])("세션은 어드민이어도 DB 단계가 %s 면 forbidden", async (tier) => {
    h.session = sessionAs("admin");
    h.dbTier = tier;
    await expect(redactActivityLogSubjectAction("John Smith")).resolves.toEqual({ ok: false, reason: "forbidden" });
    expect(h.rpcCalls).toEqual([]);
  });

  it("어드민 — 짧은 이름은 invalid(DB 함수를 부르지 않음)", async () => {
    h.session = sessionAs("admin");
    await expect(redactActivityLogSubjectAction(" J ")).resolves.toEqual({ ok: false, reason: "invalid" });
    expect(h.rpcCalls).toEqual([]);
  });

  it("어드민 — 세션 회사 · 본인으로 DB 함수를 부르고 바뀐 줄 수를 돌려준다", async () => {
    h.session = sessionAs("admin");
    await expect(redactActivityLogSubjectAction("  John Smith ")).resolves.toEqual({ ok: true, changed: 3 });
    expect(h.rpcCalls).toEqual([
      {
        name: "redact_activity_log_subject",
        args: { p_organization_id: "org-1", p_subject: "John Smith", p_actor_user_id: "u1" },
      },
    ]);
  });

  it.each<Tier>(["admin", "manager"])("그 회사 멤버인 운영자(%s 단계)는 forbidden — 순서 ≠ 권한(수정 1차)", async (tier) => {
    h.session = sessionAs(tier, "org-1", true);
    h.dbTier = tier;
    h.dbOperator = true;
    await expect(redactActivityLogSubjectAction("John Smith")).resolves.toEqual({ ok: false, reason: "forbidden" });
    expect(h.rpcCalls).toEqual([]);
  });

  it("세션엔 운영자 표시가 없어도 DB 에서 활성 운영자면 forbidden", async () => {
    h.session = sessionAs("admin");
    h.dbOperator = true;
    await expect(redactActivityLogSubjectAction("John Smith")).resolves.toEqual({ ok: false, reason: "forbidden" });
    expect(h.rpcCalls).toEqual([]);
  });
});
