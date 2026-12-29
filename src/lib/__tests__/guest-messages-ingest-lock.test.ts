import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 웹훅 손님 메시지 받기 잠금(47 §4) — Beds24 가 같은 배달을 두 주소로 동시에 보내도 같은 회사 · 예약은 한 번에 하나만 넣는다.
 * 잠금 표는 가짜(`beds24_try_lock` 의 「없거나 만료면 내 것」 규칙만 흉내), 실제 원자성은 SQL 이 보장한다(202609300001).
 */
vi.mock("server-only", () => ({}));
const notif = vi.hoisted(() => ({ newMessage: vi.fn(), closeStalled: vi.fn() }));
vi.mock("@/lib/notifications/sources/guest-messages", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/notifications/sources/guest-messages")>()),
  scheduleGuestMessageNewNotification: notif.newMessage,
  scheduleCloseGuestStalledIncidents: notif.closeStalled,
}));
const ORG_A = "00000000-0000-4000-8000-0000000000aa";
const ORG_B = "00000000-0000-4000-8000-0000000000bb";
const orgs = vi.hoisted(() => ({ byProperty: {} as Record<string, string | null> }));
vi.mock("@/lib/guest-messages/org-resolve", () => ({
  resolveMessageOrganization: async (_db: unknown, ids: { externalPropertyId: string | null }) => ({
    organizationId: (ids.externalPropertyId && orgs.byProperty[ids.externalPropertyId]) ?? null,
    readFailed: false,
  }),
}));

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";
import {
  createGuestMessageIngestWaitBudget,
  GUEST_MESSAGE_INGEST_LOCK_TTL_MS,
  GUEST_MESSAGE_INGEST_LOCK_WAITS_MS,
  GUEST_MESSAGE_INGEST_WAIT_BUDGET_MS,
  guestMessageIngestLockName,
  withGuestMessageIngestLock,
} from "@/lib/guest-messages/ingest-lock";
import { ingestBeds24WebhookMessages } from "@/lib/guest-messages/webhook-ingest";

type Row = Record<string, unknown>;
type Client = Parameters<typeof withGuestMessageIngestLock>[0];

/** `beds24_try_lock` · `beds24_release_lock` 흉내 — 이름이 없거나 만료면 내 것. */
function lockRpc(tables: Record<string, Row[]>, args: Record<string, unknown>) {
  const rows = (tables.beds24_sync_locks ??= []);
  const now = Date.now();
  const existing = rows.find((row) => row.name === args.p_name);
  const metadata = { lockId: args.p_lock_id };
  const expires_at = new Date(now + Number(args.p_ttl_ms)).toISOString();
  if (!existing) {
    rows.push({ name: args.p_name, locked_by: args.p_locked_by, expires_at, metadata, integration_id: null });
    return { data: true, error: null };
  }
  if (Date.parse(String(existing.expires_at)) > now) return { data: false, error: null };
  Object.assign(existing, { locked_by: args.p_locked_by, expires_at, metadata });
  return { data: true, error: null };
}

function lockDb(extra: Record<string, Row[]> = {}, rpc: Record<string, (args: Record<string, unknown>, tables: Record<string, Row[]>) => { data: unknown; error: unknown }> = {}) {
  return createFakeSupabase(
    { beds24_sync_locks: [], ...extra },
    {
      beds24_try_lock: (args, tables) => lockRpc(tables, args),
      beds24_release_lock: (args, tables) => {
        const row = (tables.beds24_sync_locks ?? []).find(
          (r) => r.name === args.p_name && (r.metadata as Row | undefined)?.lockId === args.p_lock_id,
        );
        if (row) row.expires_at = new Date().toISOString();
        return { data: Boolean(row), error: null };
      },
      ...rpc,
    },
  );
}

const fast = { waitsMs: [5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5] };
const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("withGuestMessageIngestLock", () => {
  const KEY = { organizationId: ORG_A, provider: "beds24", providerBookingId: "93328947" };

  it("이름은 회사로 범위를 잡는다 — 연결 id 없이(옛 주소 · 연결별 주소가 같은 이름)", () => {
    expect(guestMessageIngestLockName(KEY)).toBe(`guest_msg_ingest:${ORG_A}:beds24:93328947`);
    expect(guestMessageIngestLockName({ ...KEY, organizationId: ORG_B })).not.toBe(guestMessageIngestLockName(KEY));
  });

  it("같은 회사 · 예약 둘이 동시에 오면 하나씩 돈다 — 진 쪽은 기다렸다가 이어서 돈다", async () => {
    const { client, rpcCalls } = lockDb();
    let inFlight = 0;
    let maxInFlight = 0;
    const order: string[] = [];
    const work = (label: string) => async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      order.push(`${label}:start`);
      await tick(20);
      order.push(`${label}:end`);
      inFlight -= 1;
      return label;
    };
    const results = await Promise.all([
      withGuestMessageIngestLock(client as unknown as Client, KEY, work("a"), fast),
      withGuestMessageIngestLock(client as unknown as Client, KEY, work("b"), fast),
    ]);
    expect(results).toEqual(["a", "b"]);
    expect(maxInFlight).toBe(1);
    expect(order).toEqual(["a:start", "a:end", "b:start", "b:end"]);
    expect(rpcCalls.filter((call) => call.name === "beds24_try_lock").length).toBeGreaterThan(2);
    expect(rpcCalls[0].args).toMatchObject({ p_ttl_ms: GUEST_MESSAGE_INGEST_LOCK_TTL_MS });
  });

  it("다른 회사 · 다른 예약은 서로 막지 않는다", async () => {
    const { client } = lockDb();
    let inFlight = 0;
    let maxInFlight = 0;
    const work = async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await tick(15);
      inFlight -= 1;
    };
    const sleep = vi.fn(async () => undefined);
    await Promise.all([
      withGuestMessageIngestLock(client as unknown as Client, KEY, work, { sleep }),
      withGuestMessageIngestLock(client as unknown as Client, { ...KEY, organizationId: ORG_B }, work, { sleep }),
      withGuestMessageIngestLock(client as unknown as Client, { ...KEY, providerBookingId: "11111111" }, work, { sleep }),
    ]);
    expect(maxInFlight).toBe(3);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("잠금 확인이 실패하면 막지 않고 바로 넣는다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { client } = lockDb({}, { beds24_try_lock: () => ({ data: null, error: { code: "57014" } }) });
    const sleep = vi.fn(async () => undefined);
    const fn = vi.fn(async () => "done");
    await expect(withGuestMessageIngestLock(client as unknown as Client, KEY, fn, { sleep })).resolves.toBe("done");
    expect(fn).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("rpc 자체가 없거나 던져도 그냥 넣는다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = { from: () => { throw new Error("db down"); } } as unknown as Client;
    await expect(withGuestMessageIngestLock(broken, KEY, async () => 7)).resolves.toBe(7);
    errorSpy.mockRestore();
  });

  it("끝내 못 잡으면(남이 오래 쥠) 기다린 뒤 잠금 없이 넣는다 — 데이터를 잃지 않는다", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const name = guestMessageIngestLockName(KEY);
    const { client, tables } = lockDb({
      beds24_sync_locks: [{ name, locked_by: "other", expires_at: new Date(Date.now() + 60_000).toISOString(), metadata: { lockId: "theirs" } }],
    });
    const sleep = vi.fn<(ms: number) => Promise<void>>(async () => undefined);
    const fn = vi.fn(async () => "ran");
    await expect(withGuestMessageIngestLock(client as unknown as Client, KEY, fn, { waitsMs: [1, 2, 3], sleep })).resolves.toBe("ran");
    expect(sleep.mock.calls.map((call) => call[0])).toEqual([1, 2, 3]);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("without lock"),
      expect.objectContaining({ organizationId: ORG_A, provider: "beds24", providerBookingId: "93328947" }),
    );
    // 남의 잠금 줄은 그대로.
    expect(tables.beds24_sync_locks).toEqual([expect.objectContaining({ name, metadata: { lockId: "theirs" } })]);
    warnSpy.mockRestore();
  });

  it("놓을 때 내 줄만 지운다 — 줄이 쌓이지 않고, 다른 예약 · 남의 줄은 남는다", async () => {
    const other = { name: guestMessageIngestLockName({ ...KEY, providerBookingId: "2" }), locked_by: "guest-messages-webhook", expires_at: new Date(Date.now() + 60_000).toISOString(), metadata: { lockId: "x" } };
    const { client, tables, writes } = lockDb({ beds24_sync_locks: [other] });
    await withGuestMessageIngestLock(client as unknown as Client, KEY, async () => {
      expect(tables.beds24_sync_locks.map((row) => row.name)).toContain(guestMessageIngestLockName(KEY));
    });
    expect(tables.beds24_sync_locks).toEqual([other]);
    const deletes = writes.filter((write) => write.op === "delete");
    expect(deletes).toHaveLength(1);
    expect(deletes[0].matched).toHaveLength(1);
  });

  it("만료로 남이 가져간 뒤 늦게 놓아도 남의 줄은 지우지 않는다", async () => {
    const { client, tables } = lockDb();
    const name = guestMessageIngestLockName(KEY);
    await withGuestMessageIngestLock(client as unknown as Client, KEY, async () => {
      const row = tables.beds24_sync_locks.find((r) => r.name === name)!;
      row.metadata = { lockId: "someone-else" };
    });
    expect(tables.beds24_sync_locks).toEqual([expect.objectContaining({ name, metadata: { lockId: "someone-else" } })]);
  });

  it("배달 하나의 기다림 예산을 예약들이 나눠 쓴다 — 다 쓰면 뒤 예약은 한 번만 잡아 보고 바로 넣는다", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const held = (id: string) => ({ name: guestMessageIngestLockName({ ...KEY, providerBookingId: id }), locked_by: "other", expires_at: new Date(Date.now() + 60_000).toISOString(), metadata: { lockId: "theirs" } });
    const { client, rpcCalls } = lockDb({ beds24_sync_locks: [held("1"), held("2"), held("3")] });
    const sleep = vi.fn<(ms: number) => Promise<void>>(async () => undefined);
    const budget = createGuestMessageIngestWaitBudget(700);
    for (const id of ["1", "2", "3"]) {
      await withGuestMessageIngestLock(client as unknown as Client, { ...KEY, providerBookingId: id }, async () => undefined, { waitsMs: [300, 300, 300], sleep, budget });
    }
    // 300 + 300 = 600 까지만 쉬고(다음 300 은 예산 밖), 뒤 예약은 기다리지 않는다.
    expect(sleep.mock.calls.map((call) => call[0])).toEqual([300, 300]);
    expect(budget.remainingMs).toBe(100);
    const claims = rpcCalls.filter((call) => call.name === "beds24_try_lock").map((call) => (call.args as Row).p_name);
    expect(claims.filter((name) => String(name).endsWith(":1"))).toHaveLength(3);
    expect(claims.filter((name) => String(name).endsWith(":2"))).toHaveLength(1);
    expect(claims.filter((name) => String(name).endsWith(":3"))).toHaveLength(1);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("without lock"),
      expect.objectContaining({ organizationId: ORG_A, provider: "beds24", providerBookingId: "3", reason: "wait_budget_spent" }),
    );
    warnSpy.mockRestore();
  });

  it("기본 예산 3초 = 기본 간격 합 — 막힌 예약 하나는 남은 예산이 다음 간격과 같아도 멈추지 않고 5번 다 기다린다", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(GUEST_MESSAGE_INGEST_WAIT_BUDGET_MS).toBe(3_000);
    expect(GUEST_MESSAGE_INGEST_LOCK_WAITS_MS.reduce((sum, ms) => sum + ms, 0)).toBe(GUEST_MESSAGE_INGEST_WAIT_BUDGET_MS);
    const name = guestMessageIngestLockName(KEY);
    const { client } = lockDb({
      beds24_sync_locks: [{ name, locked_by: "other", expires_at: new Date(Date.now() + 60_000).toISOString(), metadata: { lockId: "theirs" } }],
    });
    const sleep = vi.fn<(ms: number) => Promise<void>>(async () => undefined);
    const budget = createGuestMessageIngestWaitBudget();
    await withGuestMessageIngestLock(client as unknown as Client, KEY, async () => undefined, { sleep, budget });
    expect(sleep.mock.calls.map((call) => call[0])).toEqual([150, 300, 500, 800, 1250]);
    expect(budget.remainingMs).toBe(0);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("without lock"), expect.objectContaining({ reason: "busy_after_wait" }));
    warnSpy.mockRestore();
  });

  it("지우기가 실패하면 내 이름 · 내 lockId 로 만료만 시킨다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { client, tables, rpcCalls } = lockDb();
    const failing = {
      rpc: client.rpc,
      from: (table: string) => {
        const builder = client.from(table);
        return { ...builder, delete: () => ({ eq: () => ({ eq: () => ({ eq: async () => ({ data: null, error: { code: "42501" } }) }) }) }) };
      },
    };
    const name = guestMessageIngestLockName(KEY);
    await withGuestMessageIngestLock(failing as unknown as Client, KEY, async () => undefined);
    const lockId = (rpcCalls.find((call) => call.name === "beds24_try_lock")!.args as Row).p_lock_id;
    expect(rpcCalls.filter((call) => call.name === "beds24_release_lock")).toEqual([
      { name: "beds24_release_lock", args: { p_lock_id: lockId, p_name: name } },
    ]);
    const row = tables.beds24_sync_locks.find((r) => r.name === name)!;
    expect(Date.parse(String(row.expires_at))).toBeLessThanOrEqual(Date.now());
    errorSpy.mockRestore();
  });

  it("함수가 던져도 잠금을 놓는다", async () => {
    const { client, tables } = lockDb();
    await expect(withGuestMessageIngestLock(client as unknown as Client, KEY, async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(tables.beds24_sync_locks).toEqual([]);
  });
});

// ── 웹훅 받기 전체: 실제 store 로 두 배달을 동시에 ─────────────────────────────
const PROPERTY_A = "176431";
const PROPERTY_B = "176999";
const body = (bookingId: number, propertyId: string, messageIds: number[]) => ({
  timeStamp: "2026-11-12T03:00:00Z",
  booking: { id: bookingId, propertyId: Number(propertyId), roomId: 708660, arrival: "2026-11-20", departure: "2026-11-23", status: "confirmed", channel: "airbnb", firstName: "Jane", lastName: "Doe", lang: "EN" },
  messages: messageIds.map((id, index) => ({ id, bookingId, time: `2026-11-12T02:1${index}:00Z`, read: false, source: "guest", message: `q${id}` })),
});

function webhookDb() {
  return lockDb({}, { guest_conversation_apply_messages: () => ({ data: [{ status: "awaiting" }], error: null }) });
}

async function deliver(client: unknown, payload: ReturnType<typeof body>) {
  return ingestBeds24WebhookMessages({
    supabase: client as Parameters<typeof ingestBeds24WebhookMessages>[0]["supabase"],
    body: payload,
    bookingPayloads: [payload.booking],
    results: [],
    now: new Date("2026-11-12T03:00:00Z"),
    ingestLockWaitsMs: fast.waitsMs,
  });
}

describe("ingestBeds24WebhookMessages — 같은 배달이 두 주소로 동시에", () => {
  beforeEach(() => {
    notif.newMessage.mockClear();
    orgs.byProperty = { [PROPERTY_A]: ORG_A, [PROPERTY_B]: ORG_B };
  });

  it("메시지 upsert 는 한 번만, 새 메시지 알림 · 사진 사본 대상도 한 번만 — 진 쪽은 이미 있는 것을 읽고 끝난다", async () => {
    const { client, tables, writes } = webhookDb();
    const payload = body(93328947, PROPERTY_A, [5001, 5002]);
    const [first, second] = await Promise.all([deliver(client, payload), deliver(client, payload)]);

    const messageUpserts = writes.filter((write) => write.table === "guest_messages" && write.op === "upsert");
    expect(messageUpserts).toHaveLength(1);
    expect(tables.guest_messages).toHaveLength(2);
    expect(tables.guest_conversations).toHaveLength(1);
    expect(first.inserted + second.inserted).toBe(2);
    const media = [first, second].flatMap((summary) => summary.mediaMessageIds[ORG_A] ?? []);
    expect(media).toHaveLength(2);
    expect(notif.newMessage).toHaveBeenCalledTimes(1);
    expect(second.failedBookings + first.failedBookings).toBe(0);
    // 잠금 줄은 다 치워졌다.
    expect(tables.beds24_sync_locks).toEqual([]);
  });

  it("다른 회사의 같은 예약 번호는 서로 막지 않고 각자 넣는다", async () => {
    const { client, tables, rpcCalls } = webhookDb();
    await Promise.all([deliver(client, body(1, PROPERTY_A, [1])), deliver(client, body(1, PROPERTY_B, [2]))]);
    expect(tables.guest_messages.map((row) => row.organization_id).sort()).toEqual([ORG_A, ORG_B]);
    const names = rpcCalls.filter((call) => call.name === "beds24_try_lock").map((call) => (call.args as Row).p_name);
    expect(new Set(names)).toEqual(new Set([`guest_msg_ingest:${ORG_A}:beds24:1`, `guest_msg_ingest:${ORG_B}:beds24:1`]));
  });

  it("회사를 못 정하는 배달(연결 없는 빈 회사)은 잠금도 잡지 않고 깨지지 않는다", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    orgs.byProperty = {};
    const { client, rpcCalls } = webhookDb();
    const summary = await deliver(client, body(5, PROPERTY_A, [9]));
    expect(summary).toMatchObject({ skippedNoOrganization: 1, failedBookings: 0, inserted: 0 });
    expect(rpcCalls.filter((call) => call.name === "beds24_try_lock")).toHaveLength(0);
    warnSpy.mockRestore();
  });

  it("예약 여러 개가 다 막혀 있어도 배달 하나의 기다림은 예산 안에서 끝난다", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const ids = [11, 12, 13, 14];
    const held = ids.map((id) => ({ name: `guest_msg_ingest:${ORG_A}:beds24:${id}`, locked_by: "other", expires_at: new Date(Date.now() + 60_000).toISOString(), metadata: { lockId: "theirs" } }));
    const { client, tables, rpcCalls } = lockDb({ beds24_sync_locks: held }, { guest_conversation_apply_messages: () => ({ data: [{ status: "awaiting" }], error: null }) });
    const payloads = ids.map((id) => body(id, PROPERTY_A, [id * 10]));
    const summary = await ingestBeds24WebhookMessages({
      supabase: client as unknown as Parameters<typeof ingestBeds24WebhookMessages>[0]["supabase"],
      body: payloads,
      bookingPayloads: payloads.map((p) => p.booking),
      results: [],
      now: new Date("2026-11-12T03:00:00Z"),
      ingestLockWaitsMs: [5, 5, 5],
      ingestLockWaitBudgetMs: 10,
    });
    expect(summary.inserted).toBe(4);
    expect(tables.guest_messages).toHaveLength(4);
    // 예약 4개 × 첫 시도 1번 + 예산 10ms / 5ms = 다시 잡기 2번.
    expect(rpcCalls.filter((call) => call.name === "beds24_try_lock")).toHaveLength(6);
    warnSpy.mockRestore();
  });

  it("잠금 확인이 실패해도 메시지는 들어간다(지금 동작으로 후퇴)", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { client, tables } = lockDb({}, {
      beds24_try_lock: () => ({ data: null, error: { code: "PGRST202" } }),
      guest_conversation_apply_messages: () => ({ data: [{ status: "awaiting" }], error: null }),
    });
    const summary = await deliver(client, body(7, PROPERTY_A, [70, 71]));
    expect(summary.inserted).toBe(2);
    expect(tables.guest_messages).toHaveLength(2);
    errorSpy.mockRestore();
  });
});
