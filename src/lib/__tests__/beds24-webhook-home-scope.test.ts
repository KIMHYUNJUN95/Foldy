import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 옛 웹훅 주소(기본 회사) — 기본 회사가 Beds24 연결을 가지면(0-C-2b-2 ⑩ 넘기기 뒤) 처리를 그 연결 자격 범위 안에서 돈다(⑨).
 * 크론 · 연결 주소와 같은 잠금 · 쿨다운 이름을 쓰게 하려는 것. 연결 줄이 없을 때만 env, 쓸 수 없으면 202 미룸, 조회 오류면 503.
 */
const state = vi.hoisted(() => ({
  scope: { kind: "env" } as Record<string, unknown>,
  scopeError: false,
  serviceConfigError: false,
  scopes: [] as Array<string | null>,
  resolved: [] as string[],
}));

vi.mock("server-only", () => ({}));
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, after: (task: () => unknown) => void Promise.resolve().then(task) };
});
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => {
    if (state.serviceConfigError) throw new Error("Missing Supabase service environment variables");
    return {};
  },
}));
vi.mock("@/lib/beds24/sync-control", () => ({ isBeds24SyncPaused: () => false }));
vi.mock("@/lib/beds24/sync-targets-server", () => ({
  resolveBeds24OrganizationScope: async (_db: unknown, organizationId: string) => {
    state.resolved.push(organizationId);
    if (state.scopeError) throw new Error("db down");
    return state.scope;
  },
}));
vi.mock("@/lib/beds24/webhook-handler", async () => {
  const { currentBeds24Credential } = await import("@/lib/beds24/credential-context");
  const { NextResponse } = await import("next/server");
  const record = () => {
    state.scopes.push(currentBeds24Credential()?.integrationId ?? null);
    return NextResponse.json({ ok: true });
  };
  return { handleBeds24WebhookGet: async () => record(), handleBeds24WebhookPost: async () => record() };
});

import { GET, POST } from "@/app/api/beds24/webhook/route";

const SECRET = "test-webhook-secret";
const HOME = "aaaaaaaa-0000-4000-8000-000000000001";
const INTEGRATION = "c0ffee00-0000-4000-8000-00000000000a";

function post() {
  return new NextRequest("http://localhost/api/beds24/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", "x-beds24-webhook-secret": SECRET },
    body: "{}",
  });
}
function get() {
  return new NextRequest("http://localhost/api/beds24/webhook?roomId=1", { headers: { "x-beds24-webhook-secret": SECRET } });
}

beforeEach(() => {
  process.env.BEDS24_WEBHOOK_SECRET = SECRET;
  process.env.PLATFORM_HOME_ORGANIZATION_ID = HOME;
  state.scope = { kind: "env" };
  state.scopeError = false;
  state.serviceConfigError = false;
  state.scopes = [];
  state.resolved = [];
});

describe("옛 웹훅 주소 — 기본 회사 연결 범위", () => {
  it("기본 회사에 연결이 있으면 POST · GET 모두 그 연결 범위 안에서", async () => {
    state.scope = {
      kind: "integration",
      credential: { organizationId: HOME, integrationId: INTEGRATION, baseUrl: "https://beds24.test", resolveToken: async () => ({ ok: true, token: "t" }) },
    };
    expect((await POST(post())).status).toBe(200);
    expect((await GET(get())).status).toBe(200);
    expect(state.resolved).toEqual([HOME, HOME]);
    expect(state.scopes).toEqual([INTEGRATION, INTEGRATION]);
  });

  it("연결 줄이 없으면(env) 바깥 범위 없이 받는다", async () => {
    expect((await POST(post())).status).toBe(200);
    expect(state.scopes).toEqual([null]);
  });

  it("옮겨 담은 연결을 쓸 수 없으면(none) 처리하지 않고 202 deferred — env 로 가지 않는다", async () => {
    state.scope = { kind: "none", reason: "needs_reconnect" };
    const res = await POST(post());
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ ok: true, deferred: "needs_reconnect" });
    expect((await GET(get())).status).toBe(202);
    expect(state.scopes).toEqual([]);
  });

  it("연결 조회가 DB 오류면 503(Beds24 가 다시 보냄) — 처리하지 않는다", async () => {
    state.scopeError = true;
    expect((await POST(post())).status).toBe(503);
    expect((await GET(get())).status).toBe(503);
    expect(state.scopes).toEqual([]);
  });

  it("서비스 클라이언트 설정 오류(환경값 없음)는 503 이 아니라 202 deferred — 재배달이 고칠 수 없으니 받고, 정합 크론이 따라잡는다(마지막 수정 작은 2)", async () => {
    state.serviceConfigError = true;
    const res = await POST(post());
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ ok: true, deferred: "service_not_configured" });
    expect((await GET(get())).status).toBe(202);
    expect(state.resolved).toEqual([]);
    expect(state.scopes).toEqual([]);
  });
});
