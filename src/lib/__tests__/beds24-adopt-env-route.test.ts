import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * 0-C-2b-1 — POST /api/beds24/adopt-env: CRON_SECRET 만 · 기본 회사 · env refresh 토큰이 있어야 하고,
 * 회사 id 는 env(PLATFORM_HOME_ORGANIZATION_ID)에서만 온다. 응답 · RPC 인자에 토큰이 없다.
 */

const HOME = "aaaaaaaa-0000-4000-8000-000000000001";
const CONN = "0c2b1000-0000-4000-8000-0000000000aa";

const state = vi.hoisted(() => ({
  adoptCalls: [] as Array<{ organizationId: string; refreshToken: string }>,
  rpcCalls: [] as Array<{ fn: string; args: unknown }>,
  adoptResult: { ok: true, created: true, integrationId: "" } as unknown,
  ready: true,
  invalidations: 0,
}));

// 코드 스위치(0-C-2b-1 은 꺼 둠) — 아래 시험들은 켠 상태로, 끈 상태는 마지막 시험에서.
vi.mock("@/lib/beds24/adopt-env-switch", () => ({ beds24AdoptEnvReady: () => state.ready }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/beds24/env-adopt-guard", () => ({
  invalidateBeds24EnvAdoptCache: () => {
    state.invalidations += 1;
  },
}));
vi.mock("@/lib/beds24/integration-deps", () => ({ beds24IntegrationAdapterDeps: () => ({}) }));
vi.mock("@/lib/beds24/integration-adapter", () => ({
  adoptEnvBeds24Connection: async (input: { organizationId: string; refreshToken: string }) => {
    state.adoptCalls.push(input);
    return state.adoptResult;
  },
}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    rpc: async (fn: string, args: unknown) => {
      state.rpcCalls.push({ fn, args });
      return { data: { cursorCopied: true, locksCopied: 2 }, error: null };
    },
  }),
}));

import { POST } from "@/app/api/beds24/adopt-env/route";

const req = (auth?: string) =>
  new NextRequest("https://foldy.test/api/beds24/adopt-env", { method: "POST", headers: auth ? { authorization: `Bearer ${auth}` } : {} });

function stubAll() {
  vi.stubEnv("CRON_SECRET", "cron-test");
  vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", HOME);
  vi.stubEnv("BEDS24_API_BASE_URL", "https://beds24.test/v2");
  vi.stubEnv("BEDS24_API_REFRESH_TOKEN", "RT-ENV-SECRET");
}

afterEach(() => {
  vi.unstubAllEnvs();
  state.adoptCalls = [];
  state.rpcCalls = [];
  state.adoptResult = { ok: true, created: true, integrationId: CONN };
  state.ready = true;
  state.invalidations = 0;
});

describe("POST /api/beds24/adopt-env", () => {
  it("CRON_SECRET 없음 404 · 틀림 403 · 아무것도 안 부름", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await POST(req("x"))).status).toBe(404);
    stubAll();
    expect((await POST(req("wrong"))).status).toBe(403);
    expect(state.adoptCalls).toEqual([]);
  });

  it("기본 회사 · env refresh 토큰이 없으면 409", async () => {
    stubAll();
    vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", "");
    expect((await POST(req("cron-test"))).status).toBe(409);
    stubAll();
    vi.stubEnv("BEDS24_API_REFRESH_TOKEN", "");
    vi.stubEnv("BEDS24_API_TOKEN", "AT-ONLY");
    expect((await POST(req("cron-test"))).status).toBe(409);
    expect(state.adoptCalls).toEqual([]);
  });

  it("성공 — 기본 회사로 옮기고 상태 복사 RPC · 응답에 토큰 없음", async () => {
    stubAll();
    state.adoptResult = { ok: true, created: true, integrationId: CONN };
    const res = await POST(req("cron-test"));
    expect(res.status).toBe(200);
    expect(state.adoptCalls).toEqual([{ organizationId: HOME, refreshToken: "RT-ENV-SECRET" }]);
    expect(state.rpcCalls).toEqual([{ fn: "beds24_adopt_env_state", args: { p_organization_id: HOME, p_integration_id: CONN } }]);
    const body = await res.text();
    expect(body).not.toContain("RT-ENV-SECRET");
    expect(JSON.parse(body)).toMatchObject({ ok: true, integrationId: CONN, created: true });
  });

  it("이미 초대 코드로 연결 — 409 · RPC 안 부름", async () => {
    stubAll();
    state.adoptResult = { ok: false, error: "already_connected" };
    const res = await POST(req("cron-test"));
    expect(res.status).toBe(409);
    expect(state.rpcCalls).toEqual([]);
  });

  it("코드 스위치가 꺼져 있으면(0-C-2b-1 기본) 409 not_ready · 아무것도 안 부름", async () => {
    stubAll();
    state.ready = false;
    const res = await POST(req("cron-test"));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ ok: false, error: "not_ready" });
    expect(state.adoptCalls).toEqual([]);
    expect(state.rpcCalls).toEqual([]);
  });

  it("스위치를 꺼도 인증은 먼저 — 틀린 값 403", async () => {
    stubAll();
    state.ready = false;
    expect((await POST(req("wrong"))).status).toBe(403);
  });

  it("adopt 성공 뒤 이 인스턴스의 env 확인 기억을 지운다 · 실패면 안 지운다(세 번째 수정 · 작은 1)", async () => {
    stubAll();
    expect((await POST(req("cron-test"))).status).toBe(200);
    expect(state.invalidations).toBe(1);
    state.adoptResult = { ok: false, error: "unavailable" };
    expect((await POST(req("cron-test"))).status).toBe(502);
    expect(state.invalidations).toBe(1);
  });
});
