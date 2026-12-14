import { beforeEach, describe, expect, it, vi } from "vitest";

// G5 운영자 콘솔 액션 — 운영자 아님은 forbidden(redirect 없음) · RPC 오류 코드 → 화면 오류 · 입력 검사.
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "foldy-support" && state.supportCookie ? { value: state.supportCookie } : undefined),
    set: vi.fn(),
  }),
}));

const state = vi.hoisted(() => ({
  user: { id: "11111111-1111-4111-8111-111111111111" } as { id: string } | null,
  role: "developer_super_admin" as string | null,
  result: { data: null as unknown, error: null as { code?: string } | null },
  calls: [] as [string, unknown][],
  serviceUsed: false,
  supportCookie: null as string | null,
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
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => {
    state.serviceUsed = true;
    throw new Error("service role must not be reached");
  },
}));
vi.mock("@/lib/identity-rows", () => ({ getIdentityRows: async () => ({ platformAdminRole: state.role }) }));

import {
  createOpsOrganization,
  deleteOpsOrganization,
  renameOpsOrganization,
  requestOpsAccess,
  setOpsOrganizationFeature,
  setOpsOrganizationLocale,
  startOpsSupportView,
} from "@/app/ops/console-actions";

const ORG = "22222222-2222-4222-8222-222222222222";
const GRANT = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  state.user = { id: "11111111-1111-4111-8111-111111111111" };
  state.role = "developer_super_admin";
  state.result = { data: null, error: null };
  state.calls = [];
  state.serviceUsed = false;
  state.supportCookie = null;
});

describe("G5 운영자 콘솔 액션 — 운영자만", () => {
  it.each([
    ["로그인 없음", () => (state.user = null)],
    ["운영자 아님", () => (state.role = null)],
  ])("%s → 모든 액션이 forbidden, RPC · service role 을 건드리지 않는다", async (_label, arrange) => {
    arrange();
    const results = await Promise.all([
      createOpsOrganization({ name: "New Co", addOwner: true }),
      renameOpsOrganization(ORG, "Renamed"),
      deleteOpsOrganization(ORG),
      setOpsOrganizationFeature(ORG, "tasks", true),
      setOpsOrganizationLocale(ORG, "Australia/Sydney", "AUD"),
      requestOpsAccess(ORG, "sync error", 4),
      startOpsSupportView(ORG, GRANT),
    ]);
    for (const result of results) expect(result).toEqual({ ok: false, error: "forbidden" });
    expect(state.calls).toEqual([]);
    expect(state.serviceUsed).toBe(false);
  });
  it("지원 보기 쿠키가 살아 있으면 운영자라도 모든 액션이 forbidden", async () => {
    state.supportCookie = `v1.${ORG}.${GRANT}.${Math.floor(Date.now() / 1000) + 3600}`;
    const results = await Promise.all([
      createOpsOrganization({ name: "New Co", addOwner: true }),
      renameOpsOrganization(ORG, "Renamed"),
      deleteOpsOrganization(ORG),
      setOpsOrganizationFeature(ORG, "tasks", true),
      setOpsOrganizationLocale(ORG, "Australia/Sydney", "AUD"),
      requestOpsAccess(ORG, "sync error", 4),
      startOpsSupportView(ORG, GRANT),
    ]);
    for (const result of results) expect(result).toEqual({ ok: false, error: "forbidden" });
    expect(state.calls).toEqual([]);
    expect(state.serviceUsed).toBe(false);
  });

  it("만료된 지원 보기 쿠키는 막지 않는다", async () => {
    state.supportCookie = `v1.${ORG}.${GRANT}.${Math.floor(Date.now() / 1000) - 60}`;
    state.result = { data: "updated", error: null };
    expect(await setOpsOrganizationFeature(ORG, "tasks", true)).toEqual({ ok: true, changed: true });
  });
});

describe("G5 운영자 콘솔 액션 — 입력 · RPC", () => {
  it("모르는 기능 키 · 틀린 통화 · 범위 밖 시간은 RPC 전에 invalid", async () => {
    expect(await setOpsOrganizationFeature(ORG, "payroll", true)).toEqual({ ok: false, error: "invalid" });
    expect(await setOpsOrganizationLocale(ORG, "Australia/Sydney", "aud")).toEqual({ ok: false, error: "invalid" });
    expect(await requestOpsAccess(ORG, "why", 0)).toEqual({ ok: false, error: "invalid" });
    expect(await requestOpsAccess(ORG, "why", 25)).toEqual({ ok: false, error: "invalid" });
    expect(await requestOpsAccess(ORG, "   ", 4)).toEqual({ ok: false, error: "invalid" });
    expect(state.calls).toEqual([]);
  });

  it("기능 스위치는 ops_set_organization_feature 로, 바뀌었는지는 RPC 결과로", async () => {
    state.result = { data: "updated", error: null };
    expect(await setOpsOrganizationFeature(ORG, "tasks", false)).toEqual({ ok: true, changed: true });
    expect(state.calls[0]).toEqual(["ops_set_organization_feature", { p_org: ORG, p_feature: "tasks", p_enabled: false }]);
  });

  it("시간대 · 통화는 받은 값 그대로(기본 도시 · 통화를 채우지 않음)", async () => {
    state.result = { data: "unchanged", error: null };
    expect(await setOpsOrganizationLocale(ORG, "America/Toronto", "CAD")).toEqual({ ok: true, changed: false });
    expect(state.calls[0]).toEqual(["ops_set_organization_locale", { p_org: ORG, p_timezone: "America/Toronto", p_currency: "CAD" }]);
  });

  it.each([
    ["PA429", "rate_limited"],
    ["23505", "already_open"],
    ["42501", "forbidden"],
    ["P0002", "not_found"],
    ["22023", "invalid"],
    ["XX000", "failed"],
  ])("비상 접근 요청 RPC 오류 %s → %s", async (code, error) => {
    state.result = { data: null, error: { code } };
    expect(await requestOpsAccess(ORG, "sync error", 4)).toEqual({ ok: false, error });
    expect(state.calls[0]).toEqual(["request_platform_access", { target_organization_id: ORG, access_reason: "sync error", p_duration_hours: 4 }]);
  });

  it("지원 보기 — 열린 승인이 없으면 expired(쿠키 없음)", async () => {
    state.result = { data: [], error: null };
    expect(await startOpsSupportView(ORG, GRANT)).toEqual({ ok: false, error: "expired" });
  });
});
