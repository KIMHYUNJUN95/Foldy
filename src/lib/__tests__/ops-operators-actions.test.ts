import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  user: { id: "11111111-1111-4111-8111-111111111111" } as { id: string } | null,
  role: "developer_super_admin" as string | null,
  result: { data: null as unknown, error: null as { code?: string; message?: string } | null },
  calls: [] as [string, unknown][],
}));

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user } }) },
    rpc: async (name: string, args: unknown) => {
      state.calls.push([name, args]);
      return state.result;
    },
  }),
}));
vi.mock("@/lib/identity-rows", () => ({ getIdentityRows: async () => ({ platformAdminRole: state.role }) }));

import { addOpsOperator, removeOpsOperator } from "@/app/ops/operators/actions";

const TARGET = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  state.user = { id: "11111111-1111-4111-8111-111111111111" };
  state.role = "developer_super_admin";
  state.result = { data: null, error: null };
  state.calls = [];
});

describe("운영자 관리 액션", () => {
  it("로그인 없음 · 운영자 아님은 forbidden — RPC 를 부르지 않는다", async () => {
    state.user = null;
    expect(await addOpsOperator("a@x.test")).toEqual({ ok: false, error: "forbidden" });
    state.user = { id: "x" };
    state.role = null;
    expect(await removeOpsOperator(TARGET)).toEqual({ ok: false, error: "forbidden" });
    expect(state.calls).toEqual([]);
  });

  it("이메일 모양 · 사용자 id 모양이 틀리면 RPC 전에 거른다", async () => {
    expect(await addOpsOperator("not-an-email")).toEqual({ ok: false, error: "email_invalid" });
    expect(await addOpsOperator(`${"a".repeat(320)}@x.test`)).toEqual({ ok: false, error: "email_invalid" });
    expect(await removeOpsOperator("nope")).toEqual({ ok: false, error: "not_operator" });
    expect(state.calls).toEqual([]);
  });

  it("추가 — 결과 글자를 그대로 옮긴다(added · already · not_found)", async () => {
    state.result = { data: { status: "added" }, error: null };
    expect(await addOpsOperator("  b@x.test ")).toEqual({ ok: true });
    expect(state.calls[0]).toEqual(["ops_add_operator", { p_email: "b@x.test" }]);
    state.result = { data: { status: "already" }, error: null };
    expect(await addOpsOperator("b@x.test")).toEqual({ ok: false, error: "already" });
    state.result = { data: { status: "not_found" }, error: null };
    expect(await addOpsOperator("z@x.test")).toEqual({ ok: false, error: "not_found" });
    state.result = { data: { status: "weird" }, error: null };
    expect(await addOpsOperator("z@x.test")).toEqual({ ok: false, error: "failed" });
  });

  it("해제 — removed · last_operator · not_operator", async () => {
    state.result = { data: { status: "removed" }, error: null };
    expect(await removeOpsOperator(TARGET)).toEqual({ ok: true });
    expect(state.calls[0]).toEqual(["ops_remove_operator", { p_user_id: TARGET }]);
    state.result = { data: { status: "last_operator" }, error: null };
    expect(await removeOpsOperator(TARGET)).toEqual({ ok: false, error: "last_operator" });
    state.result = { data: { status: "not_operator" }, error: null };
    expect(await removeOpsOperator(TARGET)).toEqual({ ok: false, error: "not_operator" });
  });

  it("DB 오류 — 42501 은 forbidden, 트리거 last_owner 는 last_owner, 나머지는 failed", async () => {
    state.result = { data: null, error: { code: "42501", message: "forbidden" } };
    expect(await addOpsOperator("b@x.test")).toEqual({ ok: false, error: "forbidden" });
    state.result = { data: null, error: { code: "P0001", message: "last_owner" } };
    expect(await removeOpsOperator(TARGET)).toEqual({ ok: false, error: "last_owner" });
    state.result = { data: null, error: { code: "P0001", message: "other" } };
    expect(await removeOpsOperator(TARGET)).toEqual({ ok: false, error: "failed" });
  });
});
