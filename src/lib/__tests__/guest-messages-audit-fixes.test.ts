import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

/**
 * 손님 메시지 서버 · Beds24 경로 점검 수정(2026-12-03) — 47 §4-0 · §4-0-1 · §4-1 · §5-6.
 * 조직을 못 정한 메시지는 서버 기본 회사로 떨어지지 않는다 · 매핑 읽기 실패는 실패로 센다 · 보정 조회 페이지 상한 표시 ·
 * 보정 조회 크레딧 선 · 인가 먼저 · 자동 안내 규칙 회사 끝까지 읽기 · 되돌아옴 짝짓기 · 저장 실패 줄 나누기.
 */

const state = vi.hoisted(() => ({
  paused: false,
  authOk: true,
  ingestCalls: [] as Array<{ organizationId: string; providerBookingId: string }>,
  channelState: [] as Array<{ organizationId: string; patch: Record<string, unknown> }>,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/beds24/sync-control", () => ({ isBeds24SyncPaused: () => state.paused }));
vi.mock("@/lib/beds24/sync-locks", () => ({
  getBeds24Cooldown: async () => ({ active: false }),
  activateBeds24Cooldown: async () => {},
}));
vi.mock("@/lib/beds24/account-credit", () => ({ readBeds24AccountCredit: async () => null }));
vi.mock("@/lib/guest-messages/adapter-server", () => ({ recordGuestMessageCredit: async () => {} }));
vi.mock("@/lib/guest-messages/store", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/guest-messages/store")>();
  return {
    ...real,
    resolveConversationSeed: async () => ({}),
    ingestConversationMessages: async (_db: unknown, args: { organizationId: string; providerBookingId: string }) => {
      state.ingestCalls.push({ organizationId: args.organizationId, providerBookingId: args.providerBookingId });
      return { inserted: 1, merged: 0, duplicates: 0, conversationId: "c", mediaMessageIds: [], maskedInserted: false };
    },
    recordChannelState: async (_db: unknown, organizationId: string, patch: Record<string, unknown>) => {
      state.channelState.push({ organizationId, patch });
    },
  };
});
vi.mock("@/lib/guest-messages/cron-auth", () => ({
  authorizeGuestMessagesCron: async () => (state.authOk ? { ok: true } : { ok: false, status: 403 }),
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));

const ORG_A = "00000000-0000-4000-8000-00000000000a";
const ORG_B = "00000000-0000-4000-8000-00000000000b";
const ENV_ORG = "00000000-0000-4000-8000-0000000000ee";

/** 표 하나를 읽으면 오류를 돌려주는 가짜 — 나머지 표는 그대로. */
function withBrokenTable(client: unknown, broken: string) {
  const failing = () => {
    const chain: Record<string, unknown> = {};
    for (const name of ["select", "eq", "in", "order", "range", "limit"]) chain[name] = () => chain;
    chain.then = (resolve: (value: unknown) => unknown) => resolve({ data: null, error: { message: "boom" } });
    return chain;
  };
  const real = client as { from: (table: string) => unknown };
  return { ...real, from: (table: string) => (table === broken ? failing() : real.from(table)) } as never;
}

function db(extra: Record<string, Array<Record<string, unknown>>> = {}) {
  return createFakeSupabase({
    properties: [{ id: "p1", organization_id: ORG_A, external_provider: "beds24", external_property_id: "100" }],
    rooms: [],
    guest_conversations: [],
    guest_message_channel_state: [],
    ...extra,
  });
}

beforeEach(() => {
  state.paused = false;
  state.authOk = true;
  state.ingestCalls = [];
  state.channelState = [];
  process.env.BEDS24_DEFAULT_ORGANIZATION_ID = ENV_ORG;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  delete process.env.BEDS24_DEFAULT_ORGANIZATION_ID;
  vi.restoreAllMocks();
});

// ── #1 웹훅 받기: 기본 회사로 떨어지지 않음 · 매핑 읽기 실패는 실패 ─────────────────────────────
describe("webhook ingest — no default-organization fallback", () => {
  const body = (propertyId: number) => ({
    booking: { id: 7001, propertyId, roomId: 5, status: "confirmed" },
    messages: [{ id: 1, bookingId: 7001, time: "2026-12-03T01:00:00Z", source: "guest", message: "hello" }],
  });

  it("매핑이 없으면 서버 기본 회사가 있어도 넣지 않는다(skippedNoOrganization)", async () => {
    const { ingestBeds24WebhookMessages } = await import("@/lib/guest-messages/webhook-ingest");
    const fake = db();
    const summary = await ingestBeds24WebhookMessages({
      supabase: fake.client as never,
      body: body(999),
      bookingPayloads: [body(999).booking],
      results: [],
    });
    expect(summary).toMatchObject({ messages: 1, skippedNoOrganization: 1, failedBookings: 0, inserted: 0 });
    expect(state.ingestCalls).toEqual([]);
  });

  it("매핑을 못 읽으면 「없음」이 아니라 실패(failedBookings) — 넣지 않는다", async () => {
    const { ingestBeds24WebhookMessages } = await import("@/lib/guest-messages/webhook-ingest");
    const summary = await ingestBeds24WebhookMessages({
      supabase: withBrokenTable(db().client, "properties"),
      body: body(100),
      bookingPayloads: [body(100).booking],
      results: [],
    });
    expect(summary).toMatchObject({ skippedNoOrganization: 0, failedBookings: 1 });
    expect(state.ingestCalls).toEqual([]);
  });

  it("매핑이 한 회사면 그 회사로 넣는다", async () => {
    const { ingestBeds24WebhookMessages } = await import("@/lib/guest-messages/webhook-ingest");
    const summary = await ingestBeds24WebhookMessages({
      supabase: db().client as never,
      body: body(100),
      bookingPayloads: [body(100).booking],
      results: [],
    });
    expect(summary).toMatchObject({ skippedNoOrganization: 0, failedBookings: 0 });
    expect(state.ingestCalls).toEqual([{ organizationId: ORG_A, providerBookingId: "7001" }]);
  });

  it("예약 처리 쪽 매핑 읽기는 그대로 — 읽기 실패는 빈 목록(기본값으로 떨어짐)", async () => {
    const { readMappedOrganizationIds } = await import("@/lib/beds24/webhook-organization");
    const broken = withBrokenTable(db().client, "properties");
    await expect(readMappedOrganizationIds(broken, { externalPropertyId: "100", externalRoomId: null })).resolves.toEqual([]);
    await expect(
      readMappedOrganizationIds(broken, { externalPropertyId: "100", externalRoomId: null }, { strict: true }),
    ).rejects.toThrow("property mapping read failed");
  });
});

// ── #1 · #10 · #11 보정 조회 ────────────────────────────────────────────────────────────────
describe("reconcile", () => {
  const page = (rows: unknown[], nextPageExists: boolean) =>
    new Response(JSON.stringify({ data: rows, pages: { nextPageExists } }), { status: 200, headers: { "content-type": "application/json" } });
  const row = (id: number, bookingId: number, propertyId: number) => ({
    id,
    bookingId,
    propertyId,
    roomId: 5,
    time: "2026-12-03T01:00:00Z",
    source: "guest",
    message: "hi",
    read: false,
  });
  const deps = (fetchImpl: unknown, maxPages?: number) => ({
    fetchImpl: fetchImpl as typeof fetch,
    resolveToken: async () => ({ ok: true as const, token: "t" }),
    baseUrl: "https://beds24.test/api/v2",
    now: () => new Date("2026-12-03T02:00:00Z"),
    ...(maxPages ? { maxPages } : {}),
  });

  it("매핑도 기존 대화도 없는 예약은 서버 기본 회사가 있어도 넣지 않는다(noOrganization)", async () => {
    const { reconcileGuestMessages } = await import("@/lib/guest-messages/reconcile");
    const fake = db();
    const result = await reconcileGuestMessages([ORG_A, ENV_ORG], {
      supabase: fake.client as never,
      ...deps(async () => page([row(1, 7001, 999), row(2, 7002, 100)], false)),
    });
    expect(result.noOrganization).toBe(1);
    expect(state.ingestCalls).toEqual([{ organizationId: ORG_A, providerBookingId: "7002" }]);
    expect(result.organizations[ENV_ORG]).toEqual({ inserted: 0, merged: 0 });
  });

  it("매핑 읽기 실패는 failedBookings(다음 실행이 다시) — 실패로 본다", async () => {
    const { reconcileGuestMessages, isReconcileFailure } = await import("@/lib/guest-messages/reconcile");
    const result = await reconcileGuestMessages([ORG_A], {
      supabase: withBrokenTable(db().client, "properties"),
      ...deps(async () => page([row(1, 7001, 100)], false)),
    });
    expect(result.failedBookings).toBe(1);
    expect(state.ingestCalls).toEqual([]);
    expect(isReconcileFailure(result)).toBe(true);
  });

  it("페이지 상한에 닿고 다음 페이지가 남았으면 stoppedEarly: max_pages(실패는 아님)", async () => {
    const { reconcileGuestMessages, isReconcileFailure } = await import("@/lib/guest-messages/reconcile");
    const fetchImpl = vi.fn(async () => page([row(1, 7001, 100)], true));
    const result = await reconcileGuestMessages([ORG_A], { supabase: db().client as never, ...deps(fetchImpl, 2) });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(result.pages).toBe(2);
    expect(result.stoppedEarly).toBe("max_pages");
    expect(isReconcileFailure(result)).toBe(false);
    expect(state.channelState.at(-1)?.patch).toMatchObject({ last_reconcile_error: null });
  });

  it("마지막 페이지에서 끝나면 max_pages 가 아니다", async () => {
    const { reconcileGuestMessages } = await import("@/lib/guest-messages/reconcile");
    let n = 0;
    const result = await reconcileGuestMessages([ORG_A], {
      supabase: db().client as never,
      ...deps(async () => page([row(++n, 7000 + n, 100)], n < 2), 2),
    });
    expect(result.stoppedEarly).toBeNull();
  });

  it("크레딧 선: 여러 회사 실행은 플랫폼 기본값(한 회사의 높은 선이 모두를 막지 않음), 한 회사 실행은 그 회사 값 · 상한 150", async () => {
    const { reconcileCreditReserve } = await import("@/lib/guest-messages/reconcile");
    const high = { organization_id: ORG_B, settings: {}, night_pause: null, credit_reserve: 150, stall_hours: 3 } as never;
    const huge = { organization_id: ORG_B, settings: {}, night_pause: null, credit_reserve: 9999, stall_hours: 3 } as never;
    expect(reconcileCreditReserve(3, null)).toBe(20);
    expect(reconcileCreditReserve(1, high)).toBe(150);
    expect(reconcileCreditReserve(1, huge)).toBe(150);
    expect(reconcileCreditReserve(1, null)).toBe(20);
  });
});

// ── #9 보정 조회 라우트: 인가가 먼저 ──────────────────────────────────────────────────────────
describe("messages-reconcile route", () => {
  it("멈춤 상태여도 인가 없는 호출은 403 — 202 paused 를 알려 주지 않는다", async () => {
    state.paused = true;
    state.authOk = false;
    const route = await import("@/app/api/beds24/messages-reconcile/route");
    const response = await route.POST(new NextRequest("http://localhost/api/beds24/messages-reconcile", { method: "POST" }));
    expect(response.status).toBe(403);
  });

  it("인가된 호출은 멈춤이면 202 paused", async () => {
    state.paused = true;
    const route = await import("@/app/api/beds24/messages-reconcile/route");
    const response = await route.POST(new NextRequest("http://localhost/api/beds24/messages-reconcile", { method: "POST" }));
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ ok: true, paused: true });
  });
});

// ── #5 자동 안내 규칙 회사 끝까지 읽기 ────────────────────────────────────────────────────────
describe("auto-scheduler loadOrgsWithEnabledRules", () => {
  it("1,000줄이 넘어도 모든 회사를 읽는다(중복 없이)", async () => {
    const { loadOrgsWithEnabledRules } = await import("@/lib/guest-messages/auto-scheduler");
    const rules = [
      ...Array.from({ length: 1500 }, (_, i) => ({ id: `a-${String(i).padStart(5, "0")}`, organization_id: ORG_A, enabled: true })),
      ...Array.from({ length: 3 }, (_, i) => ({ id: `b-${i}`, organization_id: ORG_B, enabled: true })),
      { id: "c-0", organization_id: ENV_ORG, enabled: false },
    ];
    const fake = createFakeSupabase({ auto_message_rules: rules });
    const orgs = await loadOrgsWithEnabledRules(fake.client as never);
    expect([...orgs].sort()).toEqual([ORG_A, ORG_B]);
  });

  it("읽기 실패는 「규칙 없음」(빈 집합)이 아니라 던진다 — 웹훅 뒤 계획은 잡아서 오류 로그", async () => {
    const { loadOrgsWithEnabledRules, planAutoMessagesAfterWebhook } = await import("@/lib/guest-messages/auto-scheduler");
    const broken = withBrokenTable(createFakeSupabase({}).client, "auto_message_rules");
    await expect(loadOrgsWithEnabledRules(broken)).rejects.toThrow("enabled rules read failed");
    await expect(planAutoMessagesAfterWebhook(broken, [{ ok: true, reservationId: "r1" }])).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledWith("[guest-messages/auto] webhook plan failed", expect.stringContaining("enabled rules read failed"));
  });
});

// ── #6 되돌아옴 짝짓기: 이미 짝지은 큐 줄은 건너뜀 ────────────────────────────────────────────
describe("planIngest pairedOutboxIds", () => {
  it("메시지 줄이 이미 번호를 가진 큐 줄에는 같은 글의 되돌아옴을 다시 붙이지 않는다", async () => {
    const { planIngest } = await import("@/lib/guest-messages/ingest-plan");
    const outbox = (id: string, createdAt: string) => ({
      id,
      status: "sent",
      external_id: null,
      body: "See you soon",
      sent_at: createdAt,
      created_at: createdAt,
      claimed_at: createdAt,
      attachments: [],
      group_index: 0,
      reply_group_id: null,
    });
    const echo = {
      provider: "beds24",
      externalId: "9002",
      providerSource: "host",
      direction: "host",
      body: "See you soon",
      sentAt: "2026-12-03T01:00:30Z",
      read: true,
      attachments: [],
      providerBookingId: "7001",
      externalPropertyId: null,
      externalRoomId: null,
      booking: null,
    };
    const plan = planIngest({
      incoming: [echo as never],
      existingExternalIds: new Set(),
      sentOutbox: [outbox("o-old", "2026-12-03T01:00:00Z"), outbox("o-new", "2026-12-03T01:00:10Z")] as never,
      pairedOutboxIds: new Set(["o-old"]),
    });
    expect(plan.echoMerges.map((merge) => merge.outboxId)).toEqual(["o-new"]);
  });
});

// ── #7 저장 실패 줄 나누기 ──────────────────────────────────────────────────────────────────
describe("outbox save failure split", () => {
  it("나갔을 수 있는 줄(sent · uncertain)만 「모름」, 실패 줄은 실패로 다시 적기, 미룬 줄만 queued 로", async () => {
    const { splitSaveFailure } = await import("@/lib/guest-messages/outbox-runner");
    const base = { attempts: 1, next_try_at: "2026-12-03T01:05:00.000Z", external_id: null, sent_at: null };
    const failed = { id: "f", status: "failed" as const, error_code: "http_400", ...base };
    const queued = { id: "q", status: "queued" as const, error_code: "rate_limited", ...base };
    expect(
      splitSaveFailure([
        { id: "s", status: "sent", error_code: null, ...base },
        { id: "u", status: "uncertain", error_code: "http_502", ...base },
        failed,
        queued,
      ]),
    ).toEqual({ uncertain: ["s", "u"], rewrite: [failed, queued] });
  });

  // 결과 저장(첫 status=failed + external_id update)만 한 번 실패시키는 감싼 클라이언트.
  function failFirstResultSave(fake: ReturnType<typeof createFakeSupabase>) {
    const real = fake.client as unknown as { from: (table: string) => Record<string, (...args: unknown[]) => unknown> };
    let failNextResultSave = true;
    return {
      ...real,
      rpc: (real as unknown as { rpc: (...args: unknown[]) => unknown }).rpc,
      from(table: string) {
        const builder = real.from(table);
        if (table !== "guest_message_outbox") return builder;
        const update = builder.update as (values: Record<string, unknown>) => Record<string, (...args: unknown[]) => unknown>;
        return {
          ...builder,
          update(values: Record<string, unknown>) {
            if (failNextResultSave && values.status === "failed" && "external_id" in values) {
              failNextResultSave = false;
              const chain: Record<string, unknown> = {};
              for (const name of ["eq", "in", "select"]) chain[name] = () => chain;
              chain.then = (resolve: (value: unknown) => unknown) => resolve({ data: null, error: { message: "boom" } });
              return chain;
            }
            return update.call(builder, values);
          },
        };
      },
    };
  }

  function outboxRow(kind: "reply" | "auto") {
    return {
      id: "o1",
      organization_id: ORG_A,
      kind,
      status: "queued",
      attempts: 0,
      next_try_at: "2026-12-03T01:00:00Z",
      created_at: "2026-12-03T01:00:00Z",
      body: "hi",
      provider_booking_id: "7001",
      channel: "airbnb",
      conversation_id: null,
      attachments: [],
    };
  }

  const rejectingAdapter = { send: async () => ({ kind: "failed" as const, phase: "rejected" as const, errorCode: "http_400", credit: null, items: [] }) };

  it("저장이 실패하면 거절된 줄은 queued 로 되돌아가지 않는다(다시 보내지 않음) — 실패로 한 번 더 적는다", async () => {
    const { runGuestOutbox } = await import("@/lib/guest-messages/outbox-runner");
    const now = new Date("2026-12-03T02:00:00Z");
    const fake = createFakeSupabase({
      guest_message_outbox: [outboxRow("reply")],
      guest_message_channel_state: [],
      guest_conversations: [],
      guest_messages: [],
    });
    await runGuestOutbox(failFirstResultSave(fake) as never, ORG_A, { now, enabled: true, adapter: rejectingAdapter, deadlineMs: Date.now() + 60_000 }).catch(() => {});
    expect(fake.tables.guest_message_outbox[0]).toMatchObject({ status: "failed", error_code: "http_400" });
  });

  it("저장 실패 뒤 실패로 다시 적힌 자동 안내 줄은 실행 줄(auto_message_runs)도 failed 로 맞춘다", async () => {
    const { runGuestOutbox } = await import("@/lib/guest-messages/outbox-runner");
    const now = new Date("2026-12-03T02:00:00Z");
    const fake = createFakeSupabase({
      guest_message_outbox: [outboxRow("auto")],
      auto_message_runs: [{ id: "r1", organization_id: ORG_A, outbox_id: "o1", status: "queued" }],
      guest_message_channel_state: [],
      guest_conversations: [],
      guest_messages: [],
    });
    await runGuestOutbox(failFirstResultSave(fake) as never, ORG_A, { now, enabled: true, adapter: rejectingAdapter, deadlineMs: Date.now() + 60_000 }).catch(() => {});
    expect(fake.tables.guest_message_outbox[0]).toMatchObject({ status: "failed", error_code: "http_400" });
    expect(fake.tables.auto_message_runs[0]).toMatchObject({ status: "failed" });
  });
});
