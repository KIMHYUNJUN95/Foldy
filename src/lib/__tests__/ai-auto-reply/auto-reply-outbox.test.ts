import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

/**
 * 발송 큐의 AI 자동 응답 줄(kind ai) — docs/product/51d §5-2.
 * 직원 답장 다음 차례 · 보내기 직전 재확인(DB 함수 `ai_auto_reply_drop_stale`) · 확인 못 하면 보내지 않음 · 결과를 답 줄에 잇기.
 * DB 함수 자체는 `scripts/dev/ai-auto-reply-run-role-sim.sql` 이 실제 DB 에서 본다 — 여기는 발송 작업이 그 결과를 어떻게 쓰는지.
 */

const logs = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/beds24/sync-control", () => ({ isBeds24SyncPaused: () => false }));
vi.mock("@/lib/beds24/sync-locks", () => ({ getBeds24Cooldown: async () => ({ active: false }), activateBeds24Cooldown: async () => {} }));
vi.mock("@/lib/beds24/account-credit", () => ({ readBeds24AccountCredit: async () => null }));
vi.mock("@/lib/guest-messages/adapter-server", () => ({ recordGuestMessageCredit: async () => {} }));
vi.mock("@/lib/activity-log", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  logSystemActivities: async (rows: Array<Record<string, unknown>>) => {
    logs.rows.push(...rows);
  },
}));

const ORG = "00000000-0000-4000-8000-00000000000a";
const OTHER = "00000000-0000-4000-8000-00000000000b";
const CONV = "00000000-0000-4000-8000-0000000000c1";
const NOW = new Date("2027-02-08T02:00:00Z");
const DISCLOSED = "2027-02-08T01:59:00Z";

function outboxRow(id: string, kind: "reply" | "ai", createdAt: string, organizationId = ORG) {
  return {
    id,
    organization_id: organizationId,
    kind,
    status: "queued",
    attempts: 0,
    next_try_at: createdAt,
    created_at: createdAt,
    body: `body ${id}`,
    provider_booking_id: "7001",
    channel: "airbnb",
    conversation_id: CONV,
    attachments: [],
  };
}

function replyRow(id: string, outboxId: string, organizationId = ORG) {
  return { id, organization_id: organizationId, conversation_id: CONV, status: "queued", outbox_id: outboxId, disclosed_at: DISCLOSED, updated_at: "2027-02-08T01:59:00Z", topic_key: "wifi" };
}

function setup(outbox: ReturnType<typeof outboxRow>[], replies: ReturnType<typeof replyRow>[], dropStale?: (args: Record<string, unknown>) => { data: unknown; error: { code: string; message: string } | null }) {
  return createFakeSupabase(
    {
      guest_message_outbox: outbox,
      ai_auto_replies: replies,
      guest_message_channel_state: [],
      guest_conversations: [{ id: CONV, organization_id: ORG, provider: "beds24", provider_booking_id: "7001", channel: "airbnb", reservation_id: null, booking_status: "confirmed", ai_disclosed_at: DISCLOSED }],
      guest_messages: [],
    },
    { ai_auto_reply_drop_stale: (args) => (dropStale ? dropStale(args) : { data: [], error: null }) },
  );
}

type SendItem = { outboxId: string };
const sentAdapter = () => {
  const send = vi.fn(async (items: SendItem[]) => ({
    kind: "sent" as const,
    items: items.map((item) => ({ outboxId: item.outboxId, ok: true as const, externalId: null })),
    credit: { remaining: 900, resetsAt: null, requestCost: 1 },
  }));
  return send;
};
const sentIds = (send: ReturnType<typeof sentAdapter>) => send.mock.calls.flatMap((call) => call[0].map((item) => item.outboxId));

async function run(fake: ReturnType<typeof setup>, deps: Record<string, unknown>) {
  const { runGuestOutbox } = await import("@/lib/guest-messages/outbox-runner");
  return runGuestOutbox(fake.client as never, ORG, { now: NOW, enabled: true, deadlineMs: Date.now() + 60_000, ...deps });
}

beforeEach(() => {
  logs.rows.length = 0;
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("발송 큐 — AI 자동 응답 줄", () => {
  it("직원 답장을 먼저 읽고 AI 줄은 그 뒤 — AI 줄이 더 오래됐어도", async () => {
    const fake = setup([outboxRow("ai1", "ai", "2027-02-08T01:00:00Z"), outboxRow("r1", "reply", "2027-02-08T01:30:00Z")], [replyRow("a1", "ai1")]);
    const send = sentAdapter();
    await run(fake, { adapter: { send }, aiAutoEnabled: true });
    expect(fake.rpcCalls.find((call) => call.name === "guest_message_claim_outbox")?.args).toMatchObject({ p_ids: ["r1", "ai1"] });
    expect(sentIds(send).sort()).toEqual(["ai1", "r1"]);
  });

  it("보낸 뒤: 답 줄 sent · 표본은 판정 없이 · 활동 로그 한 줄(글 · 주제 없음)", async () => {
    const fake = setup([outboxRow("ai1", "ai", "2027-02-08T01:50:00Z")], [replyRow("a1", "ai1")]);
    const result = await run(fake, { adapter: { send: sentAdapter() }, aiAutoEnabled: true });
    expect(result).toMatchObject({ ran: true, sent: 1 });
    expect(fake.tables.ai_auto_replies[0].status).toBe("sent");
    expect(fake.rpcCalls.find((call) => call.name === "ai_auto_reply_record_sample")?.args).toMatchObject({ p_organization_id: ORG, p_reply_id: "a1", p_verdict: null });
    expect(logs.rows).toHaveLength(1);
    expect(logs.rows[0]).toMatchObject({ organizationId: ORG, action: "guest_ai.auto_sent", targetId: "a1", result: "succeeded" });
    expect(JSON.stringify(logs.rows)).not.toMatch(/body ai1|wifi/);
  });

  it("재확인에 스위치 값 · 1시간 · 잡은 AI 줄만 넘긴다. 스위치 기본값은 env(꺼짐)", async () => {
    const fake = setup([outboxRow("r1", "reply", "2027-02-08T01:30:00Z"), outboxRow("ai1", "ai", "2027-02-08T01:50:00Z")], [replyRow("a1", "ai1")]);
    await run(fake, { adapter: { send: sentAdapter() } });
    expect(fake.rpcCalls.find((call) => call.name === "ai_auto_reply_drop_stale")?.args).toEqual({
      p_organization_id: ORG,
      p_outbox_ids: ["ai1"],
      p_now: NOW.toISOString(),
      p_auto_enabled: false,
      p_max_age_seconds: 3600,
    });
    vi.stubEnv("GUEST_AI_AUTO_SEND_ENABLED", "1");
    const on = setup([outboxRow("ai1", "ai", "2027-02-08T01:50:00Z")], [replyRow("a1", "ai1")]);
    await run(on, { adapter: { send: sentAdapter() } });
    expect(on.rpcCalls.find((call) => call.name === "ai_auto_reply_drop_stale")?.args).toMatchObject({ p_auto_enabled: true });
  });

  it("AI 줄이 없으면 재확인 함수를 부르지 않는다(직원 답장 · 자동 안내의 길은 그대로)", async () => {
    const fake = setup([outboxRow("r1", "reply", "2027-02-08T01:30:00Z")], []);
    const send = sentAdapter();
    expect(await run(fake, { adapter: { send } })).toMatchObject({ ran: true, sent: 1 });
    expect(fake.rpcCalls.some((call) => call.name.startsWith("ai_auto_reply_"))).toBe(false);
  });

  it("재확인이 버린 줄은 보내지 않는다 — 직원 답장은 그대로 나간다", async () => {
    const outbox = [outboxRow("r1", "reply", "2027-02-08T01:30:00Z"), outboxRow("ai1", "ai", "2027-02-08T01:50:00Z")];
    const fake = setup(outbox, [replyRow("a1", "ai1")], () => {
      // DB 함수가 하는 일: 큐 줄 cancelled · 답 줄 skipped.
      outbox[1].status = "cancelled";
      fake.tables.ai_auto_replies[0].status = "skipped";
      return { data: ["ai1"], error: null };
    });
    const send = sentAdapter();
    const result = await run(fake, { adapter: { send }, aiAutoEnabled: true });
    expect(sentIds(send)).toEqual(["r1"]);
    expect(result).toMatchObject({ ran: true, sent: 1 });
    expect(fake.tables.guest_message_outbox.map((row) => row.status)).toEqual(["sent", "cancelled"]);
    expect(logs.rows).toHaveLength(0);
  });

  it("재확인을 못 하면 AI 줄은 보내지 않고 queued 로 되돌린다 — 직원 답장은 나간다", async () => {
    const fake = setup([outboxRow("r1", "reply", "2027-02-08T01:30:00Z"), outboxRow("ai1", "ai", "2027-02-08T01:50:00Z")], [replyRow("a1", "ai1")], () => ({
      data: null,
      error: { code: "57014", message: "timeout" },
    }));
    const send = sentAdapter();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await run(fake, { adapter: { send }, aiAutoEnabled: true });
    quiet.mockRestore();
    expect(sentIds(send)).toEqual(["r1"]);
    expect(result).toMatchObject({ ran: true, sent: 1 });
    expect(fake.tables.guest_message_outbox.find((row) => row.id === "ai1")?.status).toBe("queued");
    expect(fake.tables.ai_auto_replies[0].status).toBe("queued");
  });

  it("못 보냄: 답 줄 failed · 붙였던 안내 문구 시각을 되돌린다 · 로그는 failed", async () => {
    const fake = setup([outboxRow("ai1", "ai", "2027-02-08T01:50:00Z")], [replyRow("a1", "ai1")]);
    const send = vi.fn(async () => ({ kind: "failed" as const, phase: "rejected" as const, errorCode: "http_400", credit: null, items: [] }));
    await run(fake, { adapter: { send }, aiAutoEnabled: true });
    expect(fake.tables.guest_message_outbox[0].status).toBe("failed");
    expect(fake.tables.ai_auto_replies[0].status).toBe("failed");
    expect(fake.tables.guest_conversations[0].ai_disclosed_at).toBeNull();
    expect(logs.rows[0]).toMatchObject({ action: "guest_ai.auto_sent", result: "failed", errorCode: "send_failed" });
  });

  it("결과 모름: 답 줄 uncertain — 다시 보내지 않고, 표본 · 로그도 아직 없다. 나중에 큐 줄이 sent 가 되면 sent 로", async () => {
    const fake = setup([outboxRow("ai1", "ai", "2027-02-08T01:50:00Z")], [replyRow("a1", "ai1")]);
    const send = vi.fn(async () => {
      throw new Error("boom");
    });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await run(fake, { adapter: { send }, aiAutoEnabled: true }).catch(() => {});
    expect(fake.tables.guest_message_outbox[0].status).toBe("uncertain");
    expect(fake.tables.ai_auto_replies[0].status).toBe("uncertain");
    expect(fake.rpcCalls.some((call) => call.name === "ai_auto_reply_record_sample")).toBe(false);
    expect(logs.rows).toHaveLength(0);
    // 두 번째 바퀴: 다시 보내지 않는다.
    const again = sentAdapter();
    await run(fake, { adapter: { send: again }, aiAutoEnabled: true });
    quiet.mockRestore();
    expect(again).not.toHaveBeenCalled();
    // 되돌아온 글로 큐 줄이 sent 가 됐다.
    fake.tables.guest_message_outbox[0].status = "sent";
    const { syncAiReplyResults } = await import("@/lib/guest-messages/outbox-runner");
    expect(await syncAiReplyResults(fake.client as never, ORG, NOW)).toBe(1);
    expect(fake.tables.ai_auto_replies[0].status).toBe("sent");
  });

  it("결과 잇기는 회사 안에서만 — 다른 회사의 답 줄은 건드리지 않는다", async () => {
    const fake = setup([{ ...outboxRow("ai9", "ai", "2027-02-08T01:50:00Z", OTHER), status: "sent" }], [replyRow("a9", "ai9", OTHER)]);
    const { syncAiReplyResults } = await import("@/lib/guest-messages/outbox-runner");
    expect(await syncAiReplyResults(fake.client as never, ORG, NOW)).toBe(0);
    expect(fake.tables.ai_auto_replies[0].status).toBe("queued");
  });
});
