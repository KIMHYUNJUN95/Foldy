// 0-G G3 3차 — 세션 둘째 막: 넘긴 메서드 헤더를 위조해도(GET) 서버 액션 · 폼 POST 면 지원 보기 세션이 안 나온다.
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ headers: new Headers(), cookie: "", rpcCalls: 0 }));

vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T>(fn: T) => fn }));
vi.mock("next/headers", () => ({
  headers: async () => state.headers,
  cookies: async () => ({
    get: (name: string) => (name === "foldy-support" && state.cookie ? { name, value: state.cookie } : undefined),
    delete: () => {},
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: async () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: "op-user", email: "op@test" } }, error: null }) },
    rpc: async () => {
      state.rpcCalls += 1;
      return { data: [], error: null };
    },
  }),
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));
vi.mock("@/lib/identity-rows", () => ({
  getIdentityRows: async () => ({ profile: { id: "op-user" }, platformAdminRole: "admin", memberships: [] }),
}));

import { getCurrentAppSession } from "@/lib/session";
import { SUPPORT_MODE_METHOD_HEADER, SUPPORT_MODE_PATH_HEADER } from "@/lib/support-mode";

const ORG = "11111111-1111-4111-8111-111111111111";
const GRANT = "33333333-3333-4333-8333-333333333333";

function forged(extra: Record<string, string>) {
  state.headers = new Headers({ [SUPPORT_MODE_METHOD_HEADER]: "GET", [SUPPORT_MODE_PATH_HEADER]: "/admin/users", ...extra });
}

describe("세션 둘째 막 — 위조한 메서드 헤더", () => {
  beforeEach(() => {
    state.cookie = `v1.${ORG}.${GRANT}.${Math.floor(Date.now() / 1000) + 3600}`;
    state.rpcCalls = 0;
  });

  it("메서드 헤더 GET + next-action → 세션 없음(서버에 묻지도 않는다)", async () => {
    forged({ "next-action": "abc" });
    await expect(getCurrentAppSession()).resolves.toBeNull();
    expect(state.rpcCalls).toBe(0);
  });

  it("urlencoded POST(메서드 헤더는 GET 으로 위조) → 세션 없음", async () => {
    forged({ "content-type": "application/x-www-form-urlencoded" });
    await expect(getCurrentAppSession()).resolves.toBeNull();
    expect(state.rpcCalls).toBe(0);
  });

  it("multipart 폼 → 세션 없음", async () => {
    forged({ "content-type": "multipart/form-data; boundary=x" });
    await expect(getCurrentAppSession()).resolves.toBeNull();
    expect(state.rpcCalls).toBe(0);
  });

  it("대조군: 진짜 GET 이면 서버에 다시 묻는 데까지 간다", async () => {
    forged({});
    await getCurrentAppSession().catch(() => null);
    expect(state.rpcCalls).toBe(1);
  });
});
