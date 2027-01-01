import { beforeEach, describe, expect, it, vi } from "vitest";

// G5 회사 만들기 · 이름 바꾸기 · 지우기(service role) — 기록 한 줄 · slug 충돌 · 대표 실패 되돌리기 · 지우기 기준(전체 멤버십).
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: vi.fn() }) }));

type Op = { table: string; ops: [string, unknown[]][] };
type Reply = { data?: unknown; error?: { code?: string } | null; count?: number | null };

const state = vi.hoisted(() => ({
  queries: [] as Op[],
  respond: (() => ({ data: null, error: null })) as (q: Op) => Reply,
  logged: [] as unknown[],
  rpcCalls: [] as [string, unknown][],
  rpcReply: { data: null, error: null } as Reply,
  purged: [] as string[],
}));

vi.mock("@/lib/organization-files/purge", () => ({ scheduleOrganizationFilePurge: (id: string) => state.purged.push(id) }));

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "11111111-1111-4111-8111-111111111111" } } }) },
    rpc: async (name: string, args: unknown) => {
      state.rpcCalls.push([name, args]);
      return state.rpcReply;
    },
  }),
}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    from(table: string) {
      const query: Op = { table, ops: [] };
      state.queries.push(query);
      const chain: Record<string, unknown> = {};
      for (const name of ["select", "insert", "upsert", "update", "delete", "eq", "single", "maybeSingle"]) {
        chain[name] = (...args: unknown[]) => {
          query.ops.push([name, args]);
          return chain;
        };
      }
      chain.then = (resolve: (value: Reply) => unknown) => resolve(state.respond(query));
      return chain;
    },
  }),
}));
vi.mock("@/lib/identity-rows", () => ({
  getIdentityRows: async () => ({ platformAdminRole: "developer_super_admin", profile: { name: "Op Kim" } }),
}));
vi.mock("@/lib/activity-log", () => ({
  logActivity: async (entry: unknown) => {
    state.logged.push(entry);
    return true;
  },
}));

import { createOpsOrganization, deleteOpsOrganization, renameOpsOrganization } from "@/app/ops/console-actions";

const ORG = "22222222-2222-4222-8222-222222222222";
const has = (q: Op, op: string) => q.ops.some(([name]) => name === op);

beforeEach(() => {
  state.queries = [];
  state.logged = [];
  state.rpcCalls = [];
  state.purged = [];
  state.rpcReply = { data: null, error: null };
  state.respond = () => ({ data: null, error: null });
});

describe("회사 만들기", () => {
  it("성공하면 그 회사 로그에 organization.create 한 줄(feature settings · actor_kind foldy_support)", async () => {
    state.respond = (q) => (q.table === "organizations" && has(q, "insert") ? { data: { id: ORG }, error: null } : { error: null });
    expect(await createOpsOrganization({ name: "New Co", addOwner: true })).toEqual({ ok: true, id: ORG });
    expect(state.logged).toEqual([
      expect.objectContaining({
        organizationId: ORG,
        feature: "settings",
        action: "organization.create",
        targetLabel: "New Co",
        metadata: { actor_kind: "foldy_support" },
        changes: [{ field: "name", before: null, after: "New Co" }],
      }),
    ]);
  });

  it("slug 가 겹치면(23505) slug_taken", async () => {
    state.respond = () => ({ data: null, error: { code: "23505" } });
    expect(await createOpsOrganization({ name: "New Co", addOwner: false })).toEqual({ ok: false, error: "slug_taken" });
    expect(state.logged).toEqual([]);
  });

  it("대표 멤버십이 실패하면 만든 회사 줄을 지워 되돌리고 기록하지 않는다", async () => {
    state.respond = (q) => {
      if (q.table === "organizations" && has(q, "insert")) return { data: { id: ORG }, error: null };
      if (q.table === "memberships") return { error: { code: "XX000" } };
      return { error: null };
    };
    expect(await createOpsOrganization({ name: "New Co", addOwner: true })).toEqual({ ok: false, error: "failed" });
    const rollback = state.queries.find((q) => q.table === "organizations" && has(q, "delete"));
    expect(rollback?.ops).toContainEqual(["eq", ["id", ORG]]);
    expect(state.logged).toEqual([]);
  });
});

describe("회사 이름 바꾸기", () => {
  it("바뀌면 organization.rename 한 줄(전 이름 → 새 이름)", async () => {
    state.respond = (q) => (has(q, "maybeSingle") ? { data: { name: "Old Co" }, error: null } : { data: [{ id: ORG }], error: null });
    expect(await renameOpsOrganization(ORG, "  New Co ")).toEqual({ ok: true });
    expect(state.logged).toEqual([
      expect.objectContaining({ action: "organization.rename", changes: [{ field: "name", before: "Old Co", after: "New Co" }] }),
    ]);
  });

  it("같은 이름이면 쓰지도 기록하지도 않는다", async () => {
    state.respond = () => ({ data: { name: "Same" }, error: null });
    expect(await renameOpsOrganization(ORG, "Same")).toEqual({ ok: true, changed: false });
    expect(state.queries.some((q) => has(q, "update"))).toBe(false);
    expect(state.logged).toEqual([]);
  });

  it("없는 회사면 not_found", async () => {
    state.respond = () => ({ data: null, error: null });
    expect(await renameOpsOrganization(ORG, "X")).toEqual({ ok: false, error: "not_found" });
  });
});

describe("회사 지우기", () => {
  it("한 거래 DB 함수로 지운다 — service role 로 세거나 지우지 않는다", async () => {
    state.rpcReply = { data: "deleted", error: null };
    expect(await deleteOpsOrganization(ORG)).toEqual({ ok: true });
    expect(state.rpcCalls).toEqual([["ops_delete_empty_organization", { p_org: ORG }]]);
    expect(state.queries).toEqual([]);
    expect(state.purged).toEqual([ORG]);
  });

  it("멤버십이 있으면 org_not_empty", async () => {
    state.rpcReply = { data: "org_not_empty", error: null };
    expect(await deleteOpsOrganization(ORG)).toEqual({ ok: false, error: "org_not_empty" });
    expect(state.purged).toEqual([]);
  });

  it("없는 회사면 not_found · 운영자 아니면 forbidden", async () => {
    state.rpcReply = { data: "not_found", error: null };
    expect(await deleteOpsOrganization(ORG)).toEqual({ ok: false, error: "not_found" });
    state.rpcReply = { data: null, error: { code: "42501" } };
    expect(await deleteOpsOrganization(ORG)).toEqual({ ok: false, error: "forbidden" });
    expect(state.purged).toEqual([]);
  });
});
