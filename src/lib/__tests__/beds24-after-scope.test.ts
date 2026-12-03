import { AsyncLocalStorage } from "node:async_hooks";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * PMS 0-C-2b-2 마지막 수정 작은 8 — 웹훅 처리기가 응답 뒤(`after()`)에 미룬 일도 처리 때의 Beds24 자격 범위(연결 · env)를 그대로 쓴다.
 * Next 의 `after()` 는 등록 때의 AsyncLocalStorage 를 붙잡아(snapshot) 응답 뒤에 돌린다 — 여기선 `AsyncLocalStorage.bind` 로 흉내 내고,
 * 미룬 일은 라우트가 끝나 범위 밖으로 나온 뒤에 돌린다.
 */
const state = vi.hoisted(() => ({
  queue: [] as Array<() => unknown>,
  scope: { kind: "env" } as Record<string, unknown>,
  seen: [] as Array<{ integrationId: string | null; envOrganizationId: string | null; fetchStatus: number }>,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, after: (task: () => unknown) => void state.queue.push(AsyncLocalStorage.bind(task)) };
});
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));
vi.mock("@/lib/beds24/sync-control", () => ({ isBeds24SyncPaused: () => false }));
vi.mock("@/lib/beds24/sync-targets-server", () => ({ resolveBeds24OrganizationScope: async () => state.scope }));
vi.mock("@/lib/beds24/webhook-handler", async () => {
  const { after, NextResponse } = await import("next/server");
  const { currentBeds24Credential, currentBeds24EnvOrganizationId } = await import("@/lib/beds24/credential-context");
  const { beds24Fetch } = await import("@/lib/beds24/credit-ledger");
  const handle = async () => {
    after(async () => {
      const res = await beds24Fetch("https://beds24.test/bookings", {}, { credentialKey: "main" }, (async () => new Response("{}")) as never);
      state.seen.push({
        integrationId: currentBeds24Credential()?.integrationId ?? null,
        envOrganizationId: currentBeds24EnvOrganizationId(),
        fetchStatus: res.status,
      });
    });
    return NextResponse.json({ ok: true });
  };
  return { handleBeds24WebhookGet: handle, handleBeds24WebhookPost: handle };
});

import { currentBeds24Credential, currentBeds24EnvOrganizationId } from "@/lib/beds24/credential-context";
import { invalidateBeds24EnvAdoptCache, setBeds24EnvAdoptLookupForTests } from "@/lib/beds24/env-adopt-guard";
import { POST } from "@/app/api/beds24/webhook/route";

const SECRET = "after-scope-secret";
const HOME = "aaaaaaaa-0000-4000-8000-000000000001";
const CONN = "c0ffee00-0000-4000-8000-00000000000a";

const post = () =>
  new NextRequest("http://localhost/api/beds24/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", "x-beds24-webhook-secret": SECRET },
    body: "{}",
  });

async function flush() {
  // 라우트가 끝난 뒤 — 범위 밖에서 돌린다.
  expect(currentBeds24Credential()).toBeUndefined();
  expect(currentBeds24EnvOrganizationId()).toBeNull();
  for (const task of state.queue.splice(0)) await task();
}

beforeEach(() => {
  process.env.BEDS24_WEBHOOK_SECRET = SECRET;
  process.env.PLATFORM_HOME_ORGANIZATION_ID = HOME;
  process.env.BEDS24_API_BASE_URL = "https://beds24.test";
  state.queue = [];
  state.seen = [];
  setBeds24EnvAdoptLookupForTests(async () => false);
});
afterEach(() => {
  setBeds24EnvAdoptLookupForTests(null);
  invalidateBeds24EnvAdoptCache();
});

describe("after() 안에서도 Beds24 자격 범위가 살아 있다", () => {
  it("env 범위(기본 회사, 연결 줄 없음) — 미룬 일의 env 호출이 거절되지 않는다", async () => {
    state.scope = { kind: "env" };
    expect((await POST(post())).status).toBe(200);
    await flush();
    expect(state.seen).toEqual([{ integrationId: null, envOrganizationId: HOME, fetchStatus: 200 }]);
  });

  it("연결 범위 — 미룬 일도 그 연결 범위", async () => {
    state.scope = {
      kind: "integration",
      credential: { organizationId: HOME, integrationId: CONN, baseUrl: "https://beds24.test", resolveToken: async () => ({ ok: true, token: "t" }) },
    };
    expect((await POST(post())).status).toBe(200);
    await flush();
    expect(state.seen.map((s) => [s.integrationId, s.envOrganizationId])).toEqual([[CONN, null]]);
  });

  it("범위를 붙잡지 않으면(대조) env 호출은 거절된다 — 위 통과가 흉내 덕이 아님을 확인", async () => {
    const { beds24Fetch } = await import("@/lib/beds24/credit-ledger");
    const res = await beds24Fetch("https://beds24.test/bookings", {}, { credentialKey: "main" }, (async () => new Response("{}")) as never);
    expect(res.status).toBe(403);
  });
});
