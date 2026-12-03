import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 원문 기록(PMS 0-A-1 ④) — 라우트가 회사 판정에 넘기는 값 · 실패/느림이면 기록하지 않고 관측 기록은 남긴다(2026-12-02 검토 L2).
 * 진짜 `shouldCaptureWebhookMessagesForOrgs` 를 쓰고, 회사 찾기(`resolveMessageOrganization`) · 칸 읽기(`isWebhookCaptureEnabledForOrg`)만 가짜.
 */
const state = vi.hoisted(() => ({
  bookings: [] as Array<Record<string, unknown>>,
  processed: [] as Array<Record<string, unknown>>,
  processArgs: [] as Array<Record<string, unknown>>,
  unverifiedAts: [] as Array<string | null | undefined>,
  forwarded: 0,
  events: [] as Array<{ rawBody?: unknown; extraModes?: string[]; results: Array<{ mode: string }> }>,
  guard: (payload: Record<string, unknown>) => ({ kind: "apply", payload, verified: null }) as Record<string, unknown>,
  processResult: {
    ok: true,
    mode: "upserted",
    sourceReservationId: "x",
    originalReservationId: "x",
    mappedStatus: "confirmed",
  } as Record<string, unknown>,
  planned: [] as Array<Array<{ sourceReservationId?: unknown }>>,
  resolveCalls: [] as unknown[][],
  captureCalls: [] as unknown[][],
  resolve: async (): Promise<{ organizationId: string | null }> => ({ organizationId: "org-a" }),
  allow: async (): Promise<boolean> => true,
}));
const SUPABASE = vi.hoisted(() => ({ marker: "service-client" }));

vi.mock("server-only", () => ({}));
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, after: (task: () => unknown) => void Promise.resolve().then(task) };
});
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => SUPABASE }));
// 옛 주소의 기본 회사 범위 고르기 — 연결 줄 없음(env). 범위 없음 202 · DB 오류 503 은 beds24-webhook-home-scope 시험.
vi.mock("@/lib/beds24/sync-targets-server", () => ({ resolveBeds24OrganizationScope: async () => ({ kind: "env" }) }));
vi.mock("@/lib/beds24/sync-control", () => ({ isBeds24SyncPaused: () => false }));
vi.mock("@/lib/beds24/webhook-forward", () => ({
  parseForwardTargets: () => ["https://other.example/hook"],
  forwardBeds24Delivery: async () => {
    state.forwarded += 1;
    return [];
  },
}));
vi.mock("@/lib/beds24/webhook-events", () => ({
  recordBeds24WebhookEvent: async (args: { rawBody?: unknown; results: Array<{ mode: string }> }) => {
    state.events.push(args);
  },
  recordBeds24WebhookRejection: async () => undefined,
}));
vi.mock("@/lib/beds24/price-webhook", () => ({
  extractPriceWebhookSignal: (body: unknown) => {
    const record = body as Record<string, unknown> | null;
    return record && typeof record === "object" && record.roomId ? { action: null, externalPropertyId: null, externalRoomId: String(record.roomId) } : null;
  },
  processBeds24PriceWebhook: async (args: { body: Record<string, unknown> }) =>
    args.body?.roomId ? { handled: true, skipped: true, reason: "debounced", externalPropertyId: "1" } : { handled: false, reason: "not_a_price_delivery" },
}));
vi.mock("@/lib/beds24/booking-payload", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/beds24/booking-payload")>()),
  extractBeds24WebhookBookingCandidates: () => state.bookings,
}));
vi.mock("@/lib/beds24/webhook-booking-guard", () => ({
  createBeds24VerifyGate: () => ({ allow: async () => true, tripRateLimit: () => undefined }),
  guardBeds24WebhookBooking: async (args: { payload: Record<string, unknown> }) => state.guard(args.payload),
}));
vi.mock("@/lib/beds24/account-credit", () => ({ readBeds24AccountCredit: async () => null }));
vi.mock("@/lib/beds24/process-webhook-booking", () => ({
  processBeds24WebhookBooking: async (args: { payload: Record<string, unknown>; unverifiedAt?: string | null }) => {
    state.processed.push(args.payload);
    state.processArgs.push(args);
    state.unverifiedAts.push(args.unverifiedAt);
    return { ...state.processResult, sourceReservationId: String(args.payload.id ?? "") };
  },
}));
vi.mock("@/lib/guest-messages/auto-scheduler", () => ({
  planAutoMessagesAfterWebhook: async (_supabase: unknown, results: Array<{ sourceReservationId?: unknown }>) => {
    state.planned.push(results);
  },
}));
vi.mock("@/lib/guest-messages/media-copy-server", () => ({ copyPendingGuestMessageMedia: async () => undefined }));
vi.mock("@/lib/guest-messages/webhook-ingest", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/guest-messages/webhook-ingest")>();
  return { ...actual, ingestBeds24WebhookMessages: async () => ({ mediaMessageIds: {}, emojiSuspects: [] }) };
});
vi.mock("@/lib/guest-messages/org-resolve", () => ({
  resolveMessageOrganization: (...args: unknown[]) => {
    state.resolveCalls.push(args);
    return state.resolve();
  },
}));
vi.mock("@/lib/org-settings", () => ({
  isWebhookCaptureEnabledForOrg: (...args: unknown[]) => {
    state.captureCalls.push(args);
    return state.allow();
  },
}));

import { POST } from "@/app/api/beds24/webhook/route";

const SECRET = "test-webhook-secret";
const BOOKING = { id: 93328947, propertyId: 176431, roomId: 708660, arrival: "2026-11-20", departure: "2026-11-23" };
const BODY = {
  booking: BOOKING,
  messages: [{ id: 5001, bookingId: 93328947, time: "2026-11-12T02:10:00Z", source: "guest", message: "Hi" }],
};

function post(body: unknown) {
  return new NextRequest("http://localhost/api/beds24/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", "x-beds24-webhook-secret": SECRET },
    body: JSON.stringify(body),
  });
}

async function settle(ms = 20) {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, ms / 5));
}

beforeEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  process.env.BEDS24_WEBHOOK_SECRET = SECRET;
  process.env.BEDS24_WEBHOOK_CAPTURE_MESSAGES = "1";
  // 옛 주소의 기본 회사는 PLATFORM_HOME(0-C-2a) — 기본 회사 값은 UUID 모양이어야 해서(2026-12-03) UUID 로 맞춤.
  process.env.PLATFORM_HOME_ORGANIZATION_ID = "cccccccc-0000-4000-8000-0000000000c3";
  delete process.env.BEDS24_DEFAULT_ORGANIZATION_ID;
  state.bookings = [BOOKING];
  state.events = [];
  state.processArgs = [];
  state.resolveCalls = [];
  state.captureCalls = [];
  state.resolve = async () => ({ organizationId: "org-a" });
  state.allow = async () => true;
});

describe("라우트 → 원문 기록 회사 판정", () => {
  it("회사 찾기에 service 클라이언트 · 예약의 건물/방 번호만(기본 회사는 넘기지 않음 — 2026-12-03), 칸 읽기에 찾은 회사를 넘긴다", async () => {
    await POST(post(BODY));
    await settle();
    expect(state.resolveCalls).toEqual([
      [SUPABASE, { externalPropertyId: "176431", externalRoomId: "708660" }],
    ]);
    expect(state.captureCalls).toEqual([[SUPABASE, "org-a"]]);
    expect(state.events).toHaveLength(1);
    expect(state.events[0].extraModes).toEqual(["messages_capture"]);
  });

  it("회사 칸이 꺼져 있으면 관측 기록만(원문 없음)", async () => {
    state.allow = async () => false;
    await POST(post(BODY));
    await settle();
    expect(state.events).toHaveLength(1);
    expect(state.events[0].extraModes).toBeUndefined();
    expect(state.events[0].rawBody).toBeUndefined();
  });

  it("회사 판정이 던지면 로그 한 줄 · 기록하지 않고 관측 기록은 남긴다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    state.resolve = async () => {
      throw new Error("db down");
    };
    await POST(post(BODY));
    await settle();
    expect(state.events).toHaveLength(1);
    expect(state.events[0].extraModes).toBeUndefined();
    expect(errorSpy.mock.calls.some((call) => String(call[0]).includes("capture org check failed"))).toBe(true);
  });

  it("회사 판정이 3초를 넘으면 기다리지 않고 관측 기록을 남긴다", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    state.resolve = () => new Promise(() => {});
    vi.useFakeTimers();
    await POST(post(BODY));
    await vi.advanceTimersByTimeAsync(3_100);
    expect(state.events).toHaveLength(1);
    expect(state.events[0].extraModes).toBeUndefined();
    expect(warnSpy.mock.calls.some((call) => String(call[0]).includes("timed out"))).toBe(true);
    vi.useRealTimers();
  });

  it("env 가 꺼져 있으면 회사를 찾지도 않는다", async () => {
    process.env.BEDS24_WEBHOOK_CAPTURE_MESSAGES = "";
    await POST(post(BODY));
    await settle();
    expect(state.resolveCalls).toHaveLength(0);
    expect(state.events).toHaveLength(1);
  });
});

describe("옛 주소 — 0-C-2a 전후 같은 동작", () => {
  it("예약 처리에 기본 회사를 그대로 넘기고 회사 고정(pinned) · env 토큰 끄기 인자는 넘기지 않는다", async () => {
    await POST(post(BODY));
    await settle();
    expect(Object.keys(state.processArgs[0]).sort()).toEqual(["organizationIdDefault", "payload", "supabase", "unverifiedAt"]);
    expect(state.processArgs[0].organizationIdDefault).toBe("cccccccc-0000-4000-8000-0000000000c3");
    expect(state.resolveCalls[0]?.[2]).toBeUndefined();
    expect(state.events[0]).not.toHaveProperty("organizationId");
  });
});
