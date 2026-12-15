// 알림 연결 묶음 2 E7 — 즉시 푸시 라우트: 인증 · 허용 사건 · 정상 처리 · 매분 다시 집기.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  pushNowCalls: [] as unknown[],
  dispatchCalls: 0,
  outcome: { status: "enqueued", result: { status: "queued" }, closedAfter: false } as Record<string, unknown>,
  pending: [] as { organization_id: string; event_key: string; source_id: string }[],
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    rpc: async (fn: string, args: { p_token?: string }) => {
      if (fn === "notification_dispatch_cron_token_ok") return { data: args.p_token === VAULT_TOKEN, error: null };
      if (fn === "notification_push_now_pending") return { data: state.pending, error: null };
      return { data: null, error: null };
    },
  }),
}));
vi.mock("@/lib/notifications/dispatch", () => ({
  runNotificationDispatch: async () => {
    state.dispatchCalls += 1;
    return { sent: 2 };
  },
}));
vi.mock("@/lib/notifications/web-push-sender", () => ({ createWebPushSender: () => null }));
vi.mock("@/lib/notifications/enqueue", () => ({ enqueueNotification: vi.fn(), closeNotificationIncident: vi.fn() }));

const VAULT_TOKEN = "b".repeat(64);
const ORG = "11111111-2222-4333-8444-555555555555";
const CALL = "22222222-3333-4444-8555-666666666666";

import * as pushNow from "@/lib/notifications/sources/checkin-push-now";
import { POST } from "@/app/api/notifications/push-now/route";

const post = (body: unknown, token?: string) =>
  POST(
    new NextRequest("http://localhost/api/notifications/push-now", {
      method: "POST",
      headers: token ? { authorization: `Bearer ${token}`, "content-type": "application/json" } : { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  process.env.CRON_SECRET = "cron-test-secret";
  state.pushNowCalls = [];
  state.dispatchCalls = 0;
  state.outcome = { status: "enqueued", result: { status: "queued" }, closedAfter: false };
  state.pending = [];
  vi.restoreAllMocks();
  vi.spyOn(pushNow, "runCheckinPushNow").mockImplementation(async (_service, request) => {
    state.pushNowCalls.push(request);
    return state.outcome as never;
  });
});

describe("즉시 푸시 라우트", () => {
  it("토큰 없음 · 틀린 토큰은 403, 아무것도 넣지 않는다", async () => {
    expect((await post({ organizationId: ORG, eventKey: "checkin.staff_call", sourceId: CALL })).status).toBe(403);
    expect((await post({ organizationId: ORG, eventKey: "checkin.staff_call", sourceId: CALL }, "c".repeat(64))).status).toBe(403);
    expect(state.pushNowCalls).toHaveLength(0);
  });

  it("CRON_SECRET 도 없으면 닫힌 채 404", async () => {
    delete process.env.CRON_SECRET;
    expect((await post({ organizationId: ORG, eventKey: "checkin.staff_call", sourceId: CALL })).status).toBe(404);
  });

  it("허용 안 된 사건 · uuid 아님은 400", async () => {
    const bad = await post({ organizationId: ORG, eventKey: "checkin.call_missed", sourceId: CALL }, VAULT_TOKEN);
    expect(bad.status).toBe(400);
    expect((await post({ organizationId: ORG, eventKey: "checkin.staff_call", sourceId: "x" }, VAULT_TOKEN)).status).toBe(400);
    expect(state.pushNowCalls).toHaveLength(0);
  });

  it("정상 — 넣고 푸시 대기열을 한 번 보낸다", async () => {
    const res = await post({ organizationId: ORG, eventKey: "checkin.staff_check", sourceId: CALL }, VAULT_TOKEN);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, status: "queued", sent: 2 });
    expect(state.pushNowCalls).toEqual([{ organizationId: ORG, eventKey: "checkin.staff_check", sourceId: CALL }]);
    expect(state.dispatchCalls).toBe(1);
  });

  it("넣을 게 없으면(이미 받음 등) 보내기를 돌리지 않는다", async () => {
    state.outcome = { status: "call_closed" };
    const res = await post({ organizationId: ORG, eventKey: "checkin.staff_call", sourceId: CALL }, VAULT_TOKEN);
    expect(await res.json()).toEqual({ ok: true, status: "call_closed" });
    expect(state.dispatchCalls).toBe(0);
  });

  it("넣기 예외는 500(매분 크론이 다시 집는다)", async () => {
    vi.spyOn(pushNow, "runCheckinPushNow").mockRejectedValueOnce(new Error("db down"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await post({ organizationId: ORG, eventKey: "checkin.staff_call", sourceId: CALL }, VAULT_TOKEN)).status).toBe(500);
    errors.mockRestore();
  });
});
