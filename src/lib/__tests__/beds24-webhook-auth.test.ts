import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Beds24 웹훅 수신 인증 — 2026-11-13 보안 점검.
 * 비밀값이 서버에 없으면 열린 채 받지 않는다(예전 fail-open: 누구나 가짜 예약을 upsert 할 수 있었다).
 * Beds24 가 쓰는 전달 방식(헤더 · Bearer · ?secret=)은 그대로 받는다.
 */
const state = vi.hoisted(() => ({ priceCalls: 0, bookingCalls: 0 }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));
// 옛 주소의 기본 회사 범위 고르기 — 연결 줄 없음(env). 범위 없음 202 · DB 오류 503 은 beds24-webhook-home-scope 시험.
vi.mock("@/lib/beds24/sync-targets-server", () => ({ resolveBeds24OrganizationScope: async () => ({ kind: "env" }) }));
vi.mock("@/lib/beds24/sync-control", () => ({ isBeds24SyncPaused: () => false }));
vi.mock("@/lib/beds24/webhook-forward", () => ({
  parseForwardTargets: () => [],
  forwardBeds24Delivery: async () => [],
}));
vi.mock("@/lib/beds24/webhook-events", () => ({
  recordBeds24WebhookEvent: async () => undefined,
  recordBeds24WebhookRejection: async () => undefined,
}));
vi.mock("@/lib/beds24/price-webhook", () => ({
  extractPriceWebhookSignal: () => null,
  processBeds24PriceWebhook: async () => {
    state.priceCalls += 1;
    return { handled: false, reason: "test" };
  },
}));
vi.mock("@/lib/beds24/booking-payload", () => ({
  extractBeds24WebhookBookingCandidates: () => {
    state.bookingCalls += 1;
    return [];
  },
}));
vi.mock("@/lib/beds24/process-webhook-booking", () => ({ processBeds24WebhookBooking: async () => ({}) }));
vi.mock("@/lib/guest-messages/auto-scheduler", () => ({ planAutoMessagesAfterWebhook: async () => undefined }));
vi.mock("@/lib/guest-messages/media-copy-server", () => ({ copyPendingGuestMessageMedia: async () => undefined }));
vi.mock("@/lib/guest-messages/webhook-ingest", () => ({
  ingestBeds24WebhookMessages: async () => undefined,
  prepareCapturedMessagesPayload: () => null,
  shouldCaptureWebhookMessages: () => false,
  shouldCaptureWebhookMessagesForOrgs: async () => false,
}));

import { GET, POST } from "@/app/api/beds24/webhook/route";

const SECRET = "test-webhook-secret";
const URL_BASE = "http://localhost/api/beds24/webhook";

function get(query: string, headers: Record<string, string> = {}) {
  return new NextRequest(`${URL_BASE}?roomId=1&action=x${query}`, { method: "GET", headers });
}
function post(query = "", headers: Record<string, string> = {}) {
  return new NextRequest(`${URL_BASE}${query}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: "{}",
  });
}

const savedSecret = process.env.BEDS24_WEBHOOK_SECRET;
const savedHome = process.env.PLATFORM_HOME_ORGANIZATION_ID;
const savedDefault = process.env.BEDS24_DEFAULT_ORGANIZATION_ID;
beforeEach(() => {
  state.priceCalls = 0;
  state.bookingCalls = 0;
  process.env.BEDS24_WEBHOOK_SECRET = SECRET;
  // 옛 주소 = 기본 회사(PLATFORM_HOME) 전용(0-C-2a). 아래 기존 단언은 바꾸지 않았다 — env 이름만 옮김.
  process.env.PLATFORM_HOME_ORGANIZATION_ID = "aaaaaaaa-0000-4000-8000-000000000001";
  delete process.env.BEDS24_DEFAULT_ORGANIZATION_ID;
});
afterEach(() => {
  if (savedSecret === undefined) delete process.env.BEDS24_WEBHOOK_SECRET;
  else process.env.BEDS24_WEBHOOK_SECRET = savedSecret;
  if (savedHome === undefined) delete process.env.PLATFORM_HOME_ORGANIZATION_ID;
  else process.env.PLATFORM_HOME_ORGANIZATION_ID = savedHome;
  if (savedDefault === undefined) delete process.env.BEDS24_DEFAULT_ORGANIZATION_ID;
  else process.env.BEDS24_DEFAULT_ORGANIZATION_ID = savedDefault;
});

describe("Beds24 웹훅 — 비밀값이 서버에 없으면 닫힌다", () => {
  it("POST: 비밀값 미설정이면 503, 본문을 처리하지 않는다", async () => {
    delete process.env.BEDS24_WEBHOOK_SECRET;
    const response = await POST(post("?secret=anything"));
    expect(response.status).toBe(503);
    expect(state.bookingCalls).toBe(0);
  });
  it("GET: 비밀값 미설정이면 503, 가격 배달을 처리하지 않는다", async () => {
    process.env.BEDS24_WEBHOOK_SECRET = "   ";
    const response = await GET(get("&secret=anything"));
    expect(response.status).toBe(503);
    expect(state.priceCalls).toBe(0);
  });
});

describe("Beds24 웹훅 — 틀린 값 · 없는 값은 403", () => {
  it("POST: 값 없음 403", async () => {
    expect((await POST(post())).status).toBe(403);
    expect(state.bookingCalls).toBe(0);
  });
  it("POST: 틀린 값 403", async () => {
    expect((await POST(post("?secret=wrong", { "x-beds24-webhook-secret": "wrong" }))).status).toBe(403);
  });
  it("GET: 틀린 값 403", async () => {
    expect((await GET(get("&secret=wrong"))).status).toBe(403);
    expect(state.priceCalls).toBe(0);
  });
});

describe("Beds24 웹훅 — 기존 전달 방식은 그대로 통과", () => {
  it("POST: ?secret= 쿼리", async () => {
    expect((await POST(post(`?secret=${SECRET}`))).status).toBe(200);
    expect(state.bookingCalls).toBe(1);
  });
  it("POST: x-beds24-webhook-secret 헤더", async () => {
    expect((await POST(post("", { "x-beds24-webhook-secret": SECRET }))).status).toBe(200);
  });
  it("POST: Authorization Bearer", async () => {
    expect((await POST(post("", { authorization: `Bearer ${SECRET}` }))).status).toBe(200);
  });
  it("GET: ?secret= 쿼리(가격 V1 배달)", async () => {
    expect((await GET(get(`&secret=${SECRET}`))).status).toBe(200);
    expect(state.priceCalls).toBe(1);
  });
});

describe("Beds24 웹훅(옛 주소) — 기본 회사(PLATFORM_HOME)가 없으면 닫힌다(0-C-2a)", () => {
  it("POST: PLATFORM_HOME 이 비면 503 not_configured · BEDS24_DEFAULT_ORGANIZATION_ID 로 대체하지 않는다 · 처리 안 함", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    delete process.env.PLATFORM_HOME_ORGANIZATION_ID;
    process.env.BEDS24_DEFAULT_ORGANIZATION_ID = "bbbbbbbb-0000-4000-8000-000000000002";
    const response = await POST(post("", { "x-beds24-webhook-secret": SECRET }));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false, error: "not_configured" });
    expect(state.bookingCalls).toBe(0);
    const logged = JSON.stringify(errors.mock.calls);
    expect(logged).toContain("home_org_not_configured");
    expect(logged).not.toContain(SECRET);
    errors.mockRestore();
  });
  it("GET: PLATFORM_HOME 이 비면 503 · 가격 처리 안 함", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    process.env.PLATFORM_HOME_ORGANIZATION_ID = "  ";
    expect((await GET(get(`&secret=${SECRET}`))).status).toBe(503);
    expect(state.priceCalls).toBe(0);
    errors.mockRestore();
  });
  it("비밀이 틀리면 기본 회사 설정과 상관없이 403(설정 상태를 밖에 알리지 않음)", async () => {
    delete process.env.PLATFORM_HOME_ORGANIZATION_ID;
    expect((await POST(post("", { "x-beds24-webhook-secret": "wrong" }))).status).toBe(403);
  });
});
