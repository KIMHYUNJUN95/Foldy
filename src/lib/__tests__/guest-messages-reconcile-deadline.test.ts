import { describe, expect, it, vi } from "vitest";

/**
 * PMS 0-C-2b-2 수정 E — 손님 메시지 보정도 대상 몫을 지킨다: 요청마다 `min(30초, 남은 몫)` signal, 시간이 끊으면 `time_budget`.
 */
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => {
    throw new Error("no db in tests");
  },
}));
vi.mock("@/lib/beds24/account-credit", () => ({ readBeds24AccountCredit: async () => null }));
vi.mock("@/lib/beds24/sync-locks", () => ({
  getBeds24Cooldown: async () => ({ active: false }),
  activateBeds24Cooldown: async () => undefined,
}));
vi.mock("@/lib/beds24/sync-control", () => ({ isBeds24SyncPaused: () => false }));
vi.mock("@/lib/guest-messages/adapter-server", () => ({ recordGuestMessageCredit: async () => undefined }));
vi.mock("@/lib/guest-messages/store", () => ({
  groupMessagesByBooking: () => new Map(),
  ingestConversationMessages: async () => ({ inserted: 0, merged: 0 }),
  recordChannelState: async () => undefined,
  resolveConversationSeed: async () => null,
}));

import { reconcileGuestMessages } from "@/lib/guest-messages/reconcile";

const db = {
  from() {
    const chain = {
      select: () => chain,
      in: () => Promise.resolve({ data: [], error: null }),
      eq: () => Promise.resolve({ data: [], error: null }),
    };
    return chain;
  },
} as never;

const page = (next: boolean) =>
  new Response(JSON.stringify({ success: true, data: [], pages: { nextPageExists: next } }), { status: 200 });

describe("손님 메시지 보정 — 대상 몫(수정 E)", () => {
  it("마감이 있으면 요청마다 signal 을 붙이고, 시간이 끊으면 time_budget 으로 멈춘다", async () => {
    let calls = 0;
    const signals: Array<AbortSignal | undefined> = [];
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      signals.push(init?.signal ?? undefined);
      calls += 1;
      if (calls === 1) return page(true);
      const error = new Error("timed out");
      error.name = "TimeoutError";
      throw error;
    });
    const result = await reconcileGuestMessages(["org-1"], {
      supabase: db,
      fetchImpl: fetchImpl as never,
      resolveToken: async () => ({ ok: true, token: "t" }) as never,
      baseUrl: "https://beds24.test",
      deadlineMs: performance.now() + 20_000,
    });
    expect(signals.every((s) => s instanceof AbortSignal)).toBe(true);
    expect(result.stoppedEarly).toBe("time_budget");
    expect(result.pages).toBe(1);
  });

  it("마감이 이미 지났으면 부르지 않는다", async () => {
    const fetchImpl = vi.fn(async () => page(false));
    const result = await reconcileGuestMessages(["org-1"], {
      supabase: db,
      fetchImpl: fetchImpl as never,
      resolveToken: async () => ({ ok: true, token: "t" }) as never,
      baseUrl: "https://beds24.test",
      deadlineMs: performance.now() - 1,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.stoppedEarly).toBe("time_budget");
  });
});
