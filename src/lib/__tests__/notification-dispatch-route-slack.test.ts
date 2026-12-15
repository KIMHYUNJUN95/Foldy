import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * dispatch 라우트에 Slack 단계가 꽂혀 있다 — 푸시 다음, 같은 시간 예산(DISPATCH_BUDGET_MS) 안에서.
 * 푸시는 Slack 몫을 남긴 예산만 쓰고, Slack 은 전체 마감까지. 푸시 sender 에는 slack 이 없다(회사 단위 대기열로 따로).
 */

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({
  calls: [] as string[],
  dispatchOptions: null as null | { senders?: Record<string, unknown>; budgetMs?: number },
  slackOptions: null as null | { deadline: number },
  push: null as null | (() => void),
  pushThrows: false,
  slackThrows: false,
}));

vi.mock("@/lib/cron-token-auth", () => ({ authorizeCronSecretOrVaultToken: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({ tag: "service" }) }));
vi.mock("@/lib/notifications/web-push-sender", () => ({ createWebPushSender: () => h.push }));
vi.mock("@/lib/notifications/dispatch", () => ({
  DISPATCH_BUDGET_MS: 40_000,
  runNotificationDispatch: vi.fn(async (_service: unknown, options: { senders?: Record<string, unknown>; budgetMs?: number }) => {
    h.calls.push("push");
    h.dispatchOptions = options;
    if (h.pushThrows) throw new Error("push boom");
    return { claimed: 0, sent: 0 };
  }),
}));
vi.mock("@/lib/notifications/slack-sender", () => ({
  runSlackQueue: vi.fn(async (_service: unknown, options: { deadline: number }) => {
    h.calls.push("slack");
    h.slackOptions = options;
    if (h.slackThrows) throw new Error("slack boom");
    return { refilled: 0, claimed: 1, sent: 1, retried: 0, failed: 0, skipped: 0, deferred: false };
  }),
}));

// 맨 앞 「답 없음」 단계(연결 묶음 1)는 notif-bundle1.test.ts 가 시험한다 — 여기선 바로 끝나게.
vi.mock("@/lib/notifications/sources/guest-messages", () => ({
  runGuestStalledCheck: vi.fn(async () => ({ candidates: 0, opened: 0, skipped: 0, failed: 0, closedAfterOpen: 0 })),
}));

import { POST } from "@/app/api/notifications/dispatch/route";

beforeEach(() => {
  h.calls = [];
  h.dispatchOptions = null;
  h.slackOptions = null;
  h.push = null;
  h.pushThrows = false;
  h.slackThrows = false;
});

describe("dispatch 라우트 — Slack 단계", () => {
  it("푸시 다음 Slack 을 돌리고 결과를 함께 돌려준다", async () => {
    const before = Date.now();
    const res = await POST(new Request("https://x/api/notifications/dispatch", { method: "POST" }) as never);
    const body = await res.json();
    expect(h.calls).toEqual(["push", "slack"]);
    expect(body).toMatchObject({ ok: true, slack: { sent: 1 } });
    // 푸시 몫 = 남은 예산 − Slack 몫(10초). 앞 단계가 지나간 몇 ms 만큼 줄 수 있다.
    expect(h.dispatchOptions?.budgetMs).toBeLessThanOrEqual(30_000);
    expect(h.dispatchOptions?.budgetMs).toBeGreaterThan(29_000);
    expect(h.slackOptions!.deadline).toBeGreaterThanOrEqual(before + 40_000);
    expect(h.slackOptions!.deadline).toBeLessThanOrEqual(Date.now() + 40_000);
  });

  it("푸시 sender 에 slack 은 없다 · VAPID 가 있으면 push 만", async () => {
    await POST(new Request("https://x", { method: "POST" }) as never);
    expect(h.dispatchOptions?.senders).toBeUndefined();
    const push = () => {};
    h.push = push;
    await POST(new Request("https://x", { method: "POST" }) as never);
    expect(h.dispatchOptions?.senders).toEqual({ push });
  });

  it("푸시 단계가 던져도 Slack 단계는 돈다 — 그 틱은 500", async () => {
    h.pushThrows = true;
    const res = await POST(new Request("https://x", { method: "POST" }) as never);
    expect(h.calls).toEqual(["push", "slack"]);
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ ok: false, push: "failed", slack: "ok" });
  });

  it("Slack 단계가 던지면 500 · 푸시는 이미 돌았다", async () => {
    h.slackThrows = true;
    const res = await POST(new Request("https://x", { method: "POST" }) as never);
    expect(h.calls).toEqual(["push", "slack"]);
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ ok: false, push: "ok", slack: "failed" });
  });
});
