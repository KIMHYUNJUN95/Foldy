import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 연결 주소 웹훅 `/api/beds24/webhook/[integrationId]`(PMS 0-C-2a, K2).
 * - 인증: 연결 id(줄) + 그 회사 `beds24.webhook_secret`(헤더 `x-beds24-webhook-secret`, 없으면 `?secret=`) — 실패는 모두 같은 401.
 * - 처리: 옛 주소와 같은 공용 처리기, 회사는 연결 줄의 회사로 고정(pinned).
 * - env 토큰(우리 회사 Beds24 계정)을 쓰는 단계(확인 읽기 · 가격 다시 읽기 · 이모지 다시 읽기 · 가격 넘겨주기)는 기본 회사 연결일 때만.
 * 진짜 인증 · 진짜 처리기를 쓰고, DB · Vault · 예약 처리 같은 아래 모듈만 가짜.
 */
const ORG_HOME = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ID_HOME = "c0ffee00-0000-4000-8000-00000000000a";
const ID_B = "c0ffee00-0000-4000-8000-00000000000b";
const ID_OFF = "c0ffee00-0000-4000-8000-0000000000ff";
const SECRET_HOME = "home-secret-0123456789abcdefghijklmnopqrstu";
const SECRET_B = "b-secret-0123456789abcdefghijklmnopqrstuvwxyz";

const state = vi.hoisted(() => ({
  rows: {} as Record<string, { id: string; organization_id: string; status: string; provider: string; metadata?: unknown }>,
  secrets: {} as Record<string, string>,
  secretReads: [] as Array<[string, string]>,
  bookings: [] as Array<Record<string, unknown>>,
  extractCalls: 0,
  guardArgs: [] as Array<Record<string, unknown>>,
  gateAllows: [] as boolean[],
  processArgs: [] as Array<Record<string, unknown>>,
  priceCalls: [] as Array<Record<string, unknown>>,
  forwarded: 0,
  events: [] as Array<Record<string, unknown>>,
  rejections: [] as Array<Record<string, unknown>>,
  ingestArgs: [] as Array<Record<string, unknown>>,
  resolveCalls: [] as unknown[][],
  emojiHeals: 0,
  creditReads: 0,
  paused: false,
  scopes: [] as Array<string | null>,
  credentialDeadlines: [] as Array<number | undefined>,
  touches: [] as Array<{ values: Record<string, unknown>; filters: Record<string, unknown>; or: string }>,
  touchMode: "ok" as "ok" | "error" | "throw",
}));

vi.mock("server-only", () => ({}));
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>();
  return { ...actual, after: (task: () => unknown) => void Promise.resolve().then(task) };
});

function serviceClient() {
  return {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let values: Record<string, unknown> | null = null;
      const chain = {
        select: () => chain,
        // 마지막 신호 적기(update … .or(1분 조건)) — touchMode 로 실패 · 던짐을 흉내 낸다.
        update: (next: Record<string, unknown>) => {
          values = next;
          return chain;
        },
        or: async (filter: string) => {
          state.touches.push({ values: { ...(values ?? {}) }, filters: { table, ...filters }, or: filter });
          if (state.touchMode === "throw") throw new Error("touch boom");
          return { error: state.touchMode === "error" ? { code: "XX000", message: "fail" } : null };
        },
        eq: (column: string, value: unknown) => {
          filters[column] = value;
          return chain;
        },
        maybeSingle: async () => {
          if (table !== "organization_integrations") return { data: null, error: null };
          const row = state.rows[String(filters.id)];
          const match = row && (!("provider" in filters) || row.provider === filters.provider);
          return { data: match ? row : null, error: null };
        },
      };
      return chain;
    },
  };
}
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => serviceClient() }));
vi.mock("@/lib/org-secrets", () => ({
  readOrgSecret: async (organizationId: string, purpose: string) => {
    state.secretReads.push([organizationId, purpose]);
    return purpose === "beds24.webhook_secret" ? (state.secrets[organizationId] ?? null) : null;
  },
}));
vi.mock("@/lib/beds24/sync-control", () => ({ isBeds24SyncPaused: () => state.paused }));
vi.mock("@/lib/beds24/webhook-forward", () => ({
  parseForwardTargets: () => ["https://other.example/hook"],
  forwardBeds24Delivery: async () => {
    state.forwarded += 1;
    return [];
  },
}));
vi.mock("@/lib/beds24/webhook-events", () => ({
  recordBeds24WebhookEvent: async (args: Record<string, unknown>) => {
    state.events.push(args);
  },
  recordBeds24WebhookRejection: async (args: Record<string, unknown>) => {
    state.rejections.push(args);
  },
}));
vi.mock("@/lib/beds24/price-webhook", () => ({
  extractPriceWebhookSignal: (body: unknown) => {
    const record = body as Record<string, unknown> | null;
    return record && typeof record === "object" && record.roomId ? { action: null, externalPropertyId: null, externalRoomId: String(record.roomId) } : null;
  },
  processBeds24PriceWebhook: async (args: Record<string, unknown>) => {
    state.priceCalls.push(args);
    return { handled: true, skipped: true, reason: "debounced", externalPropertyId: "1" };
  },
}));
vi.mock("@/lib/beds24/booking-payload", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/beds24/booking-payload")>()),
  extractBeds24WebhookBookingCandidates: () => {
    state.extractCalls += 1;
    return state.bookings;
  },
}));
vi.mock("@/lib/beds24/webhook-booking-guard", () => ({
  createBeds24VerifyGate: () => ({ allow: async () => true, tripRateLimit: () => undefined }),
  guardBeds24WebhookBooking: async (args: Record<string, unknown> & { payload: Record<string, unknown>; gate?: { allow: () => Promise<boolean> } }) => {
    state.guardArgs.push(args);
    if (args.gate) state.gateAllows.push(await args.gate.allow());
    return { kind: "apply", payload: args.payload, verified: null };
  },
}));
vi.mock("@/lib/beds24/account-credit", () => ({
  readBeds24AccountCredit: async () => {
    state.creditReads += 1;
    return null;
  },
}));
vi.mock("@/lib/beds24/process-webhook-booking", () => ({
  processBeds24WebhookBooking: async (args: Record<string, unknown> & { payload: Record<string, unknown> }) => {
    const { currentBeds24Credential } = await import("@/lib/beds24/credential-context");
    state.processArgs.push(args);
    state.scopes.push(currentBeds24Credential()?.integrationId ?? null);
    return { ok: true, mode: "upserted", sourceReservationId: String(args.payload.id ?? ""), originalReservationId: "x", mappedStatus: "confirmed" };
  },
}));
vi.mock("@/lib/guest-messages/auto-scheduler", () => ({ planAutoMessagesAfterWebhook: async () => undefined }));
vi.mock("@/lib/guest-messages/media-copy-server", () => ({ copyPendingGuestMessageMedia: async () => undefined }));
// 이모지 복구의 회사 범위 고르기는 beds24-webhook-emoji-scope.test.ts 가 본다 — 여기선 바로 돈다.
vi.mock("@/lib/beds24/sync-targets-server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/beds24/sync-targets-server")>();
  return {
  ...actual,
  beds24IntegrationCredential: (organizationId: string, integrationId: string, options?: { deadlineMs?: number }) => {
    state.credentialDeadlines.push(options?.deadlineMs);
    return actual.beds24IntegrationCredential(organizationId, integrationId, options);
  },
  withGuestMessagesOrganizationCredential: async (_org: string, fn: () => Promise<unknown>) => ({ ok: true, value: await fn() }),
  };
});
vi.mock("@/lib/guest-messages/emoji-repair", () => ({
  healEmojiAfterWebhook: async () => {
    state.emojiHeals += 1;
  },
}));
vi.mock("@/lib/guest-messages/webhook-ingest", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/guest-messages/webhook-ingest")>();
  return {
    ...actual,
    ingestBeds24WebhookMessages: async (args: Record<string, unknown>) => {
      state.ingestArgs.push(args);
      return { mediaMessageIds: {}, emojiSuspects: [{ organizationId: String((args.pinOrganization as { organizationId?: string } | undefined)?.organizationId), conversationId: "c", providerBookingId: "1", insertedAt: "x" }] };
    },
  };
});
vi.mock("@/lib/guest-messages/org-resolve", () => ({
  resolveMessageOrganization: async (...args: unknown[]) => {
    state.resolveCalls.push(args);
    return { organizationId: (args[2] as { organizationId?: string } | undefined)?.organizationId ?? null };
  },
}));
vi.mock("@/lib/org-settings", () => ({ isWebhookCaptureEnabledForOrg: async () => true }));

import { GET, POST } from "@/app/api/beds24/webhook/[integrationId]/route";

const BOOKING = { id: 93328947, propertyId: 176431, roomId: 708660, arrival: "2026-11-20", departure: "2026-11-23" };
const BODY = {
  booking: BOOKING,
  messages: [{ id: 5001, bookingId: 93328947, time: "2026-11-12T02:10:00Z", source: "guest", message: "Hi" }],
};

function ctx(integrationId: string) {
  return { params: Promise.resolve({ integrationId }) };
}
function post(integrationId: string, body: unknown, headers: Record<string, string> = {}, query = "") {
  return new NextRequest(`http://localhost/api/beds24/webhook/${integrationId}${query}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}
function get(integrationId: string, headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost/api/beds24/webhook/${integrationId}?roomId=708660&action=x`, { method: "GET", headers });
}

async function settle(ms = 20) {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, ms / 5));
}

beforeEach(() => {
  process.env.PLATFORM_HOME_ORGANIZATION_ID = ORG_HOME;
  process.env.BEDS24_WEBHOOK_SECRET = "legacy-env-secret-should-not-open-integration-route";
  process.env.BEDS24_WEBHOOK_CAPTURE_MESSAGES = "1";
  state.rows = {
    [ID_HOME]: { id: ID_HOME, organization_id: ORG_HOME, status: "connected", provider: "beds24" },
    [ID_B]: { id: ID_B, organization_id: ORG_B, status: "connected", provider: "beds24", metadata: { property_ids: [301, "302"] } },
    [ID_OFF]: { id: ID_OFF, organization_id: ORG_B, status: "disconnected", provider: "beds24" },
  };
  state.secrets = { [ORG_HOME]: SECRET_HOME, [ORG_B]: SECRET_B };
  state.secretReads = [];
  state.bookings = [BOOKING];
  state.extractCalls = 0;
  state.guardArgs = [];
  state.gateAllows = [];
  state.processArgs = [];
  state.scopes = [];
  state.credentialDeadlines = [];
  state.priceCalls = [];
  state.forwarded = 0;
  state.events = [];
  state.rejections = [];
  state.ingestArgs = [];
  state.resolveCalls = [];
  state.emojiHeals = 0;
  state.creditReads = 0;
  state.paused = false;
  state.touches = [];
  state.touchMode = "ok";
});

describe("연결 주소 — 인증 실패는 모두 같은 401", () => {
  async function expectUnauthorized(response: Response) {
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ ok: false, error: "unauthorized" });
  }

  it("B 회사 연결 id + A(기본) 회사 비밀 → 401 · 처리 안 함", async () => {
    await expectUnauthorized(await POST(post(ID_B, BODY, { "x-beds24-webhook-secret": SECRET_HOME }), ctx(ID_B)));
    expect(state.extractCalls).toBe(0);
    expect(state.processArgs).toHaveLength(0);
  });

  it("끊긴 연결 id · 없는 id · uuid 아닌 id · 비밀 없음 · 길이 다른 비밀 → 같은 401", async () => {
    await expectUnauthorized(await POST(post(ID_OFF, BODY, { "x-beds24-webhook-secret": SECRET_B }), ctx(ID_OFF)));
    const unknown = "c0ffee00-0000-4000-8000-000000000999";
    await expectUnauthorized(await POST(post(unknown, BODY, { "x-beds24-webhook-secret": SECRET_B }), ctx(unknown)));
    await expectUnauthorized(await POST(post("not-a-uuid", BODY, { "x-beds24-webhook-secret": SECRET_B }), ctx("not-a-uuid")));
    await expectUnauthorized(await POST(post(ID_B, BODY), ctx(ID_B)));
    await expectUnauthorized(await POST(post(ID_B, BODY, { "x-beds24-webhook-secret": "short" }), ctx(ID_B)));
    await expectUnauthorized(await GET(get(ID_B, { "x-beds24-webhook-secret": SECRET_HOME }), ctx(ID_B)));
    expect(state.extractCalls).toBe(0);
    expect(state.priceCalls).toHaveLength(0);
  });

  it("Bearer · 옛 env 비밀 · 틀린 ?secret= · 다른 회사 ?secret= 는 열지 않는다 — 헤더가 있으면 헤더가 이긴다", async () => {
    await expectUnauthorized(await POST(post(ID_B, BODY, { authorization: `Bearer ${SECRET_B}` }), ctx(ID_B)));
    await expectUnauthorized(await POST(post(ID_B, BODY, {}, "?secret=wrong"), ctx(ID_B)));
    await expectUnauthorized(await POST(post(ID_B, BODY, {}, `?secret=${SECRET_HOME}`), ctx(ID_B)));
    await expectUnauthorized(await POST(post(ID_B, BODY, { "x-beds24-webhook-secret": "wrong" }, `?secret=${SECRET_B}`), ctx(ID_B)));
    await expectUnauthorized(
      await POST(post(ID_B, BODY, { "x-beds24-webhook-secret": "legacy-env-secret-should-not-open-integration-route" }), ctx(ID_B)),
    );
  });

  it("?secret= 로도 받는다(Beds24 カスタムヘッダー 칸은 내용이 있으면 배달을 멈춤, 2026-12-08)", async () => {
    const response = await POST(post(ID_B, BODY, {}, `?secret=${encodeURIComponent(SECRET_B)}`), ctx(ID_B));
    expect(response.status).toBe(200);
  });

  it("Vault 에 그 회사 웹훅 비밀이 없으면 401", async () => {
    delete state.secrets[ORG_B];
    await expectUnauthorized(await POST(post(ID_B, BODY, { "x-beds24-webhook-secret": SECRET_B }), ctx(ID_B)));
  });

  it("멈춤 스위치면 인증 전에 202(옛 주소와 같음)", async () => {
    state.paused = true;
    const response = await POST(post(ID_B, BODY), ctx(ID_B));
    expect(response.status).toBe(202);
  });
});

describe("연결 주소 — 통과하면 공용 처리기가 연결 줄의 회사로 돈다", () => {
  it("다른 회사(B) 연결: 회사 고정 · env 토큰 단계 끔 · 넘겨주기 없음 · 기록에 회사", async () => {
    const response = await POST(post(ID_B, BODY, { "x-beds24-webhook-secret": SECRET_B }), ctx(ID_B));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, processed: 1, succeeded: 1 });
    await settle();
    expect(state.secretReads).toEqual([[ORG_B, "beds24.webhook_secret"]]);
    expect(state.guardArgs[0]).toMatchObject({ organizationIdDefault: ORG_B, pinOrganization: { propertyIds: ["301", "302"] } });
    expect(state.gateAllows).toEqual([false]);
    expect(state.creditReads).toBe(0);
    expect(state.processArgs[0]).toMatchObject({
      organizationIdDefault: ORG_B,
      pinOrganization: { propertyIds: ["301", "302"] },
      envTokenAllowed: false,
    });
    expect(state.ingestArgs[0]).toMatchObject({ pinOrganization: { organizationId: ORG_B, propertyIds: ["301", "302"] } });
    expect(state.resolveCalls[0]?.slice(2)).toEqual([{ organizationId: ORG_B, propertyIds: ["301", "302"] }]);
    expect(state.events[0]).toMatchObject({ organizationId: ORG_B });
    expect(state.emojiHeals).toBe(0);
    expect(state.forwarded).toBe(0);
    // 0-C-2b-2 ⑨ 처리는 그 연결 자격 범위 안에서(잠금 · 쿨다운 · 토큰이 그 연결 것)
    expect(state.scopes).toEqual([ID_B]);
    // 세 번째 수정 · 중간 — 연결 토큰 refresh 가 함수 시간 안의 마감을 안다(받은 때 + 40초).
    expect(state.credentialDeadlines).toHaveLength(1);
    const deadline = state.credentialDeadlines[0]!;
    expect(deadline - performance.now()).toBeGreaterThan(30_000);
    expect(deadline - performance.now()).toBeLessThanOrEqual(40_000);
  });

  it("다른 회사(B) 가격 배달: env 토큰으로 다시 읽지 않는다 · 200 으로 받기만", async () => {
    state.bookings = [];
    const response = await POST(post(ID_B, { roomId: 708660, action: "x" }, { "x-beds24-webhook-secret": SECRET_B }), ctx(ID_B));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, accepted: true, processed: 0 });
    const getResponse = await GET(get(ID_B, { "x-beds24-webhook-secret": SECRET_B }), ctx(ID_B));
    expect(getResponse.status).toBe(200);
    await settle();
    expect(state.priceCalls).toHaveLength(0);
    expect(state.forwarded).toBe(0);
  });

  it("기본 회사 연결: env 토큰 단계 켬 · 가격은 그 회사 방으로만 찾음 · 넘겨주기는 여전히 없음", async () => {
    const response = await POST(post(ID_HOME, BODY, { "x-beds24-webhook-secret": SECRET_HOME }), ctx(ID_HOME));
    expect(response.status).toBe(200);
    await settle();
    // metadata.property_ids 가 없는 줄 → 빈 목록(같은 회사 매핑만 받음)
    expect(state.processArgs[0]).toMatchObject({ organizationIdDefault: ORG_HOME, pinOrganization: { propertyIds: [] }, envTokenAllowed: true });
    expect(state.scopes).toEqual([ID_HOME]);
    expect(state.gateAllows).toEqual([true]);
    expect(state.emojiHeals).toBe(1);

    state.bookings = [];
    const price = await POST(post(ID_HOME, { roomId: 708660, action: "x" }, { "x-beds24-webhook-secret": SECRET_HOME }), ctx(ID_HOME));
    expect(price.status).toBe(200);
    expect(state.priceCalls[0]).toMatchObject({ organizationId: ORG_HOME });
    expect(state.forwarded).toBe(0);
  });
});

describe("연결 주소 — 「마지막 신호」(last_webhook_at, 마이그레이션 202612070401)", () => {
  it("인증 통과 배달만 그 연결 줄 · 그 회사로 적는다 · 1분 조건(null 또는 1분 전보다 옛날)", async () => {
    const response = await POST(post(ID_B, BODY, { "x-beds24-webhook-secret": SECRET_B }), ctx(ID_B));
    expect(response.status).toBe(200);
    await settle();
    expect(state.touches).toHaveLength(1);
    const touch = state.touches[0]!;
    expect(touch.filters).toMatchObject({ table: "organization_integrations", id: ID_B, organization_id: ORG_B, provider: "beds24" });
    expect(typeof touch.values.last_webhook_at).toBe("string");
    const cutoff = touch.or.match(/^last_webhook_at\.is\.null,last_webhook_at\.lt\.(.+)$/)?.[1];
    expect(cutoff).toBeTruthy();
    expect(Date.parse(String(touch.values.last_webhook_at)) - Date.parse(cutoff!)).toBe(60_000);
  });

  it("인증 실패(401)면 적지 않는다", async () => {
    const response = await POST(post(ID_B, BODY, { "x-beds24-webhook-secret": SECRET_HOME }), ctx(ID_B));
    expect(response.status).toBe(401);
    await settle();
    expect(state.touches).toHaveLength(0);
  });

  it.each(["error", "throw"] as const)("적기가 %s 여도 웹훅은 그대로 200 · 처리됨", async (mode) => {
    state.touchMode = mode;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await POST(post(ID_B, BODY, { "x-beds24-webhook-secret": SECRET_B }), ctx(ID_B));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, processed: 1, succeeded: 1 });
    await settle();
    expect(state.touches).toHaveLength(1);
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(SECRET_B);
    errorSpy.mockRestore();
  });

  it("GET 확인 배달도 인증을 통과하면 적는다", async () => {
    const response = await GET(get(ID_B, { "x-beds24-webhook-secret": SECRET_B }), ctx(ID_B));
    expect(response.status).toBeLessThan(400);
    await settle();
    expect(state.touches).toHaveLength(1);
  });
});
