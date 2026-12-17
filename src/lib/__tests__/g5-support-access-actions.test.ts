// G5 회사 쪽 지원 접근 액션 — 어드민 단계만 · 운영자 · 지원 보기 · 매니저 · 직원은 막힘 · 거절 이유 500자 · DB 오류 → 화면 코드.
import { beforeEach, describe, expect, it, vi } from "vitest";

const state: { auth: unknown; rpcs: Array<{ fn: string; args: Record<string, unknown> }>; rpcError: { code: string } | null } = {
  auth: null,
  rpcs: [],
  rpcError: null,
};

vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/admin-session", () => ({ getAdminSessionForApi: async () => state.auth }));
vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: async () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      state.rpcs.push({ fn, args });
      return { data: null, error: state.rpcError };
    },
  }),
}));

import { closeSupportAccess, decideSupportAccess } from "@/actions/support-access";

const ORG = "11111111-1111-4111-8111-111111111111";
const GRANT = "33333333-3333-4333-8333-333333333333";

function auth(over: { orgTier?: string | null; platformOperator?: boolean; supportMode?: unknown } = {}) {
  return {
    ok: true,
    session: {
      organization: { id: ORG, name: "x" },
      user: { id: "u", orgTier: over.orgTier === undefined ? "admin" : over.orgTier, platformOperator: over.platformOperator ?? false },
      supportMode: over.supportMode ?? null,
    },
  };
}

beforeEach(() => {
  state.auth = null;
  state.rpcs = [];
  state.rpcError = null;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("지원 접근 승인 · 거절 · 닫기 — 어드민 단계만", () => {
  it("로그인 없음 → unauthenticated, DB 안 부름", async () => {
    state.auth = { ok: false, status: 401 };
    expect(await decideSupportAccess(GRANT, true)).toEqual({ ok: false, error: "unauthenticated" });
    expect(state.rpcs).toEqual([]);
  });

  it.each([
    ["매니저", { orgTier: "manager" }],
    ["직원", { orgTier: "staff" }],
    ["단계 없음", { orgTier: null }],
    ["운영자", { platformOperator: true }],
    ["지원 보기 세션", { supportMode: { grantId: "g" } }],
  ])("%s 는 forbidden — 승인 · 닫기 모두 DB 를 안 부른다", async (_name, over) => {
    state.auth = auth(over);
    expect(await decideSupportAccess(GRANT, true)).toEqual({ ok: false, error: "forbidden" });
    expect(await closeSupportAccess(GRANT)).toEqual({ ok: false, error: "forbidden" });
    expect(state.rpcs).toEqual([]);
  });

  it("어드민 승인 → decide_platform_access(approve true, 이유 null)", async () => {
    state.auth = auth();
    expect(await decideSupportAccess(GRANT, true, "무시되는 말")).toEqual({ ok: true });
    expect(state.rpcs[0]).toEqual({ fn: "decide_platform_access", args: { grant_id: GRANT, approve: true, p_note: null } });
  });

  it("거절은 이유(앞뒤 공백 뺌)를 같이 보내고, 이유가 비면 null", async () => {
    state.auth = auth();
    await decideSupportAccess(GRANT, false, "  지금은 안 돼요  ");
    await decideSupportAccess(GRANT, false, "   ");
    expect(state.rpcs[0]!.args).toMatchObject({ approve: false, p_note: "지금은 안 돼요" });
    expect(state.rpcs[1]!.args).toMatchObject({ approve: false, p_note: null });
  });

  it("거절 이유 500자까지 · 501자는 invalid · 잘못된 id 도 invalid", async () => {
    state.auth = auth();
    expect(await decideSupportAccess(GRANT, false, "가".repeat(500))).toEqual({ ok: true });
    expect(await decideSupportAccess(GRANT, false, "가".repeat(501))).toEqual({ ok: false, error: "invalid" });
    expect(await decideSupportAccess("nope", true)).toEqual({ ok: false, error: "invalid" });
    expect(await closeSupportAccess("nope")).toEqual({ ok: false, error: "invalid" });
    expect(state.rpcs).toHaveLength(1);
  });

  it("지금 닫기 → revoke_platform_access", async () => {
    state.auth = auth();
    expect(await closeSupportAccess(GRANT)).toEqual({ ok: true });
    expect(state.rpcs[0]).toEqual({ fn: "revoke_platform_access", args: { grant_id: GRANT } });
  });

  it("DB 오류 코드 → forbidden · stale(이미 처리됨) · failed", async () => {
    state.auth = auth();
    state.rpcError = { code: "42501" };
    expect(await decideSupportAccess(GRANT, true)).toEqual({ ok: false, error: "forbidden" });
    state.rpcError = { code: "22023" };
    expect(await decideSupportAccess(GRANT, true)).toEqual({ ok: false, error: "stale" });
    state.rpcError = { code: "XX000" };
    expect(await closeSupportAccess(GRANT)).toEqual({ ok: false, error: "failed" });
  });

  it("시간이 지나 닫힌 요청(PA410)은 이미 처리됨과 구별해 expired", async () => {
    state.auth = auth();
    state.rpcError = { code: "PA410" };
    expect(await decideSupportAccess(GRANT, true)).toEqual({ ok: false, error: "expired" });
    expect(await decideSupportAccess(GRANT, false, "늦은 거절")).toEqual({ ok: false, error: "expired" });
    expect(await closeSupportAccess(GRANT)).toEqual({ ok: false, error: "expired" });
  });
});
