// 보내기 크론 순서 · 시간 예산(N2 검사 1) — ★ 넘기기를 먼저(느린 푸시가 넘기기를 밀지 않게), 예산을 넘으면 남은 줄은 다음 틱으로.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { runNotificationDispatch } from "@/lib/notifications/dispatch";

function fakeService(deliveries: Array<{ id: string; channel: string }>) {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const service = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      if (fn === "notification_due_escalations") return { data: [], error: null };
      if (fn === "notification_claim_deliveries") return { data: deliveries, error: null };
      if (fn === "notification_finish_delivery") return { data: args.p_ok ? "sent" : "retry", error: null };
      return { data: null, error: null };
    },
  };
  return { service: service as never, calls };
}

const rows = [
  { id: "d1", channel: "push" },
  { id: "d2", channel: "push" },
  { id: "d3", channel: "push" },
];

describe("runNotificationDispatch — 순서 · 시간 예산", () => {
  it("★ 넘기기를 대기열보다 먼저 본다", async () => {
    const { service, calls } = fakeService(rows);
    await runNotificationDispatch(service, { senders: { push: async () => ({ ok: true }) } });
    const order = calls.map((c) => c.fn).filter((f) => f !== "notification_finish_delivery");
    expect(order).toEqual(["notification_due_escalations", "notification_claim_deliveries"]);
  });

  it("예산을 넘으면 남은 줄은 보내지 않고 다시 시도로 돌려놓는다", async () => {
    const { service, calls } = fakeService(rows);
    let now = 0;
    const push = vi.fn(async () => {
      now += 30_000;
      return { ok: true as const };
    });
    const summary = await runNotificationDispatch(service, { senders: { push }, budgetMs: 40_000, clock: () => now });
    expect(push).toHaveBeenCalledTimes(2);
    const finishes = calls.filter((c) => c.fn === "notification_finish_delivery").map((c) => c.args);
    expect(finishes).toEqual([
      expect.objectContaining({ p_id: "d1", p_ok: true }),
      expect.objectContaining({ p_id: "d2", p_ok: true }),
      expect.objectContaining({ p_id: "d3", p_ok: false, p_error: "dispatch_time_budget", p_permanent: false }),
    ]);
    expect(summary).toMatchObject({ claimed: 3, sent: 2, retried: 1 });
  });
});
