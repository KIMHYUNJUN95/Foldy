/** 묶음 G-2 액션 — 대기 답 보기 · 취소 · 지금 보내기 · 확인 후 보내기(권한 · 지원 모드 · 회사 · 스위치 · 이미 처리됨). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

const mocks = vi.hoisted(() => ({ session: null as unknown, service: null as unknown, log: vi.fn(), enqueue: vi.fn(), orgSend: true, outbox: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (run: () => unknown) => void run() }));
vi.mock("@/lib/session", () => ({ getCurrentAppSession: async () => mocks.session, hasOrganizationContext: (session: { organization?: unknown } | null) => Boolean(session?.organization) }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => mocks.service }));
vi.mock("@/lib/activity-log", () => ({ logActivityAfterResponse: mocks.log, logSystemActivities: vi.fn() }));
vi.mock("@/lib/ai/auto-reply-run", () => ({ enqueueAutoReply: mocks.enqueue }));
vi.mock("@/lib/org-settings", () => ({ isGuestMessageSendEnabledForOrg: async () => mocks.orgSend && process.env.GUEST_MESSAGES_SEND_ENABLED === "1" }));
vi.mock("@/lib/guest-messages/outbox-runner", () => ({ isGuestMessageSendEnabled: () => process.env.GUEST_MESSAGES_SEND_ENABLED === "1", runGuestOutbox: mocks.outbox }));
vi.mock("@/lib/buildings/catalog", () => ({ getOrgBuildingCatalog: async () => ({ list: [] }) }));

import * as actions from "@/actions/ai-auto-reply";

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const USER = "ad7a7c13-3c6f-4e2c-833c-2e4e3af5b4c9";
const CONV = "ac0c0000-0000-4000-8000-00000000000a";
const R_WAIT = "a0000000-0000-4000-8000-000000000001";
const R_CONFIRM = "a0000000-0000-4000-8000-000000000002";
const R_SHADOW = "a0000000-0000-4000-8000-000000000003";
const R_SENT = "a0000000-0000-4000-8000-000000000004";
const R_OTHER = "a0000000-0000-4000-8000-000000000005";
const CAPS = { admin: ["guest_messages.view", "guest_messages.reply", "guest_messages.manage"], replier: ["guest_messages.view", "guest_messages.reply"], viewer: ["guest_messages.view"], staff: [] as string[] };

let fake: ReturnType<typeof createFakeSupabase>;
let samples: Array<Record<string, unknown>>;
const as = (role: keyof typeof CAPS, org: string | null = ORG, supportMode: unknown = null) => {
  mocks.session = { user: { id: USER, name: "Tester", preferredLanguage: "ko" }, organization: org ? { id: org, name: "Org" } : null, capabilities: CAPS[role], supportMode };
};
const reply = (id: string, org: string, mode: string, status: string, body: string | null = "Yes. Wi-Fi {wifi}.") => ({
  id, organization_id: org, conversation_id: CONV, guest_message_id: `m-${id}`, mode, status, topic_key: "parking", body, body_lang: "en", send_at: "2026-12-15T03:05:00.000Z", created_at: "2026-12-15T03:00:00.000Z", acted_by: null, acted_at: null, ai_run_id: null, guest_sent_at: "2026-12-15T02:59:00.000Z",
});
const row = (id: string) => fake.tables.ai_auto_replies.find((each) => each.id === id)!;

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.stubEnv("GUEST_MESSAGES_SEND_ENABLED", "1");
  vi.stubEnv("GUEST_AI_AUTO_SEND_ENABLED", "1");
  mocks.orgSend = true;
  mocks.log.mockReset();
  mocks.outbox.mockReset();
  mocks.enqueue.mockReset();
  mocks.enqueue.mockResolvedValue({ ok: true, outboxId: "o1" });
  samples = [];
  fake = createFakeSupabase(
    {
      ai_auto_replies: [reply(R_WAIT, ORG, "auto", "waiting"), reply(R_CONFIRM, ORG, "confirm", "confirm"), reply(R_SHADOW, ORG, "shadow", "shadow"), reply(R_SENT, ORG, "auto", "sent"), reply(R_OTHER, ORG_B, "auto", "waiting")],
      ai_org_settings: [ORG, ORG_B].map((org) => ({ organization_id: org, enabled: true, auto_started_at: "2026-12-01T00:00:00.000Z", auto_paused_at: null })),
      ai_consents: [ORG, ORG_B].map((org) => ({ id: `auto-${org}`, organization_id: org, kind: "auto_send_terms", text_version: "2026-12-25", signed_at: "2026-12-01T00:00:00Z", signed_by: null, revoked_at: null, revoked_by: null })),
      ai_auto_policies: [
        { organization_id: ORG, topic_key: "parking", mode: "auto", building_id: null, channel: null },
        { organization_id: ORG, topic_key: "wifi", mode: "confirm", building_id: null, channel: null },
        { organization_id: ORG_B, topic_key: "trash", mode: "auto", building_id: null, channel: null },
      ],
    },
    { ai_auto_reply_record_sample: (args) => (samples.push(args), { data: true, error: null }) },
  );
  mocks.service = fake.client;
  as("replier");
});
afterEach(() => vi.unstubAllEnvs());

describe("listConversationAutoReply", () => {
  it("보기 권한으로 대기 답만 — 비교만 하는 답 · 끝난 답 · 다른 회사 답은 주지 않는다", async () => {
    as("viewer");
    const result = await actions.listConversationAutoReply(CONV);
    expect(result.ok && result.replies.map((each) => each.id).sort()).toEqual([R_WAIT, R_CONFIRM].sort());
    expect(result.ok && result.replies[0]).toMatchObject({ body: "Yes. Wi-Fi {wifi}." });
  });
  it("권한 없음 · 잘못된 id", async () => {
    as("staff");
    expect(await actions.listConversationAutoReply(CONV)).toEqual({ ok: false, error: "forbidden" });
    as("viewer");
    expect(await actions.listConversationAutoReply("x")).toEqual({ ok: false, error: "invalid" });
  });
  it("다른 회사에서 보면 비어 있다", async () => {
    as("viewer", ORG_B);
    const result = await actions.listConversationAutoReply(CONV);
    expect(result.ok && result.replies.map((each) => each.id)).toEqual([R_OTHER]);
  });
});

describe("대화 화면에 주는 것", () => {
  it("켜져 있음 · 자동 발송 주제(이 회사 것만) · 주제 이름", async () => {
    as("viewer");
    const result = await actions.listConversationAutoReply(CONV);
    expect(result).toMatchObject({ ok: true, active: true, autoTopics: ["parking"] });
    expect(result.ok && result.replies[0]).toMatchObject({ topicName: "주차", evidence: [] });
  });
  it("멈춘 회사는 자동 발송 대기 답을 빼고(확인 대기는 그대로), 시작하지 않은 회사는 빈 답", async () => {
    as("viewer");
    fake.tables.ai_org_settings[0].auto_paused_at = "2026-12-02T00:00:00.000Z";
    const paused = await actions.listConversationAutoReply(CONV);
    expect(paused.ok && paused.replies.some((each) => each.mode === "auto" && each.status === "waiting")).toBe(false);
    const rows = await actions.listWaitingAutoReplies();
    expect(rows.ok && rows.rows.map((each) => each.mode)).toEqual(["confirm"]);
    fake.tables.ai_org_settings[0].auto_paused_at = null;
    fake.tables.ai_org_settings[0].paused_at = "2026-12-02T00:00:00.000Z";
    const aiPaused = await actions.listWaitingAutoReplies();
    expect(aiPaused.ok && aiPaused.rows.map((each) => each.mode)).toEqual(["confirm"]);
    fake.tables.ai_org_settings[0].auto_started_at = null;
    expect(await actions.listConversationAutoReply(CONV)).toEqual({ ok: true, replies: [], active: false, autoTopics: [] });
  });
  it("자동 발송 동의가 없는 회사 — 자동 발송 대기 답은 빼고 확인 대기만(다른 회사 동의는 소용없다)", async () => {
    as("viewer");
    fake.tables.ai_consents[0].revoked_at = "2026-12-20T00:00:00Z";
    const one = await actions.listConversationAutoReply(CONV);
    expect(one.ok && one.replies.map((each) => each.id)).toEqual([R_CONFIRM]);
    const rows = await actions.listWaitingAutoReplies();
    expect(rows.ok && rows.rows.map((each) => each.mode)).toEqual(["confirm"]);
  });
  it("동의는 필요할 때만 읽는다 — 시작 전 회사의 대화 · 자동 발송 대기 답이 없는 목록은 조회가 늘지 않는다", async () => {
    as("viewer");
    const from = vi.spyOn(fake.client as unknown as { from: (table: string) => unknown }, "from");
    const consentReads = () => from.mock.calls.filter(([table]) => table === "ai_consents").length;
    fake.tables.ai_auto_replies = fake.tables.ai_auto_replies.filter((each) => each.mode !== "auto");
    await actions.listWaitingAutoReplies();
    expect(consentReads()).toBe(0);
    fake.tables.ai_org_settings[0].auto_started_at = null;
    await actions.listConversationAutoReply(CONV);
    expect(consentReads()).toBe(0);
  });
  it("목록 표시 — 이 회사의 기다리는 답만, 글은 주지 않는다. 보기 권한 없으면 거절", async () => {
    as("viewer");
    const result = await actions.listWaitingAutoReplies();
    expect(result.ok && result.rows.map((each) => each.mode).sort()).toEqual(["auto", "confirm"]);
    expect(JSON.stringify(result)).not.toContain("Wi-Fi");
    as("staff");
    expect(await actions.listWaitingAutoReplies()).toEqual({ ok: false, error: "forbidden" });
  });
});

describe("쓰기 권한", () => {
  const writes: Array<[string, () => Promise<unknown>]> = [
    ["cancel", () => actions.cancelAutoReply(R_WAIT)],
    ["send now", () => actions.sendAutoReplyNow(R_WAIT)],
    ["confirm send", () => actions.sendConfirmedAutoReply(R_CONFIRM, "ok")],
  ];
  it.each(writes)("%s — 보기만 있는 사람 · 지원 모드 · 회사 없음은 거절하고 아무것도 쓰지 않는다", async (_name, call) => {
    for (const setup of [() => as("viewer"), () => as("admin", ORG, { operatorId: "op" }), () => as("admin", null)]) {
      setup();
      expect(await call()).toEqual({ ok: false, error: "forbidden" });
    }
    expect(fake.writes).toHaveLength(0);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
});

it("지금 보내기 — DB 가 동의 없음으로 거절하면 consent_required", async () => {
  mocks.enqueue.mockResolvedValue({ ok: false, reason: "consent_required" });
  expect(await actions.sendAutoReplyNow(R_WAIT)).toEqual({ ok: false, error: "consent_required" });
});

describe("cancelAutoReply", () => {
  it("대기 중인 답을 취소하고 기록한다", async () => {
    expect(await actions.cancelAutoReply(R_WAIT)).toEqual({ ok: true });
    expect(row(R_WAIT)).toMatchObject({ status: "cancelled", acted_by: USER });
    expect(mocks.log).toHaveBeenCalledWith(expect.objectContaining({ action: "guest_ai.auto_reply_cancel", targetId: R_WAIT, organizationId: ORG }));
    expect(await actions.cancelAutoReply(R_WAIT)).toEqual({ ok: false, error: "already_done" });
  });
  it("이미 보낸 답 = already_done, 다른 회사 답 · 없는 답 = not_found", async () => {
    expect(await actions.cancelAutoReply(R_SENT)).toEqual({ ok: false, error: "already_done" });
    expect(await actions.cancelAutoReply(R_OTHER)).toEqual({ ok: false, error: "not_found" });
    expect(row(R_OTHER).status).toBe("waiting");
    expect(await actions.cancelAutoReply("nope")).toEqual({ ok: false, error: "invalid" });
  });
});

describe("sendAutoReplyNow", () => {
  it("기다리는 자동 답을 자동 길 + 누른 사람으로 넣는다", async () => {
    expect(await actions.sendAutoReplyNow(R_WAIT)).toEqual({ ok: true });
    expect(mocks.enqueue).toHaveBeenCalledWith(fake.client, ORG, expect.objectContaining({ path: "auto", actorId: USER, autoEnabled: true, reply: expect.objectContaining({ id: R_WAIT }) }));
    expect(mocks.outbox).toHaveBeenCalledWith(fake.client, ORG);
    expect(mocks.log).toHaveBeenCalledWith(expect.objectContaining({ action: "guest_ai.auto_reply_send_now", targetId: R_WAIT }));
  });
  it.each([
    ["플랫폼 스위치 꺼짐", () => vi.stubEnv("GUEST_AI_AUTO_SEND_ENABLED", "")],
    ["발송 스위치 꺼짐", () => vi.stubEnv("GUEST_MESSAGES_SEND_ENABLED", "0")],
    ["회사 발송 칸 꺼짐", () => void (mocks.orgSend = false)],
  ])("%s 이면 거절한다(send_off)", async (_name, off) => {
    off();
    expect(await actions.sendAutoReplyNow(R_WAIT)).toEqual({ ok: false, error: "send_off" });
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
  it("확인 대기 답 · 끝난 답 = already_done, 다른 회사 답 = not_found", async () => {
    expect(await actions.sendAutoReplyNow(R_CONFIRM)).toEqual({ ok: false, error: "already_done" });
    expect(await actions.sendAutoReplyNow(R_SENT)).toEqual({ ok: false, error: "already_done" });
    expect(await actions.sendAutoReplyNow(R_OTHER)).toEqual({ ok: false, error: "not_found" });
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
  it.each([
    ["staff_replied", "superseded"],
    ["new_guest_message", "superseded"],
    ["auto_paused", "paused"],
    ["conversation_paused", "paused"],
    ["switch_off", "send_off"],
    ["secret_unfilled", "secret_unfilled"],
    ["already_done", "already_done"],
  ])("DB 가 %s 로 거절하면 %s", async (reason, error) => {
    mocks.enqueue.mockResolvedValue({ ok: false, reason });
    expect(await actions.sendAutoReplyNow(R_WAIT)).toEqual({ ok: false, error });
    expect(mocks.outbox).not.toHaveBeenCalled();
    expect(mocks.log).not.toHaveBeenCalled();
  });
});

describe("sendConfirmedAutoReply", () => {
  it("직원 발송 — AI 자동 발송 스위치가 꺼져 있어도 보낸다", async () => {
    vi.stubEnv("GUEST_AI_AUTO_SEND_ENABLED", "");
    expect(await actions.sendConfirmedAutoReply(R_CONFIRM, "  Edited answer.  ")).toEqual({ ok: true });
    expect(mocks.enqueue).toHaveBeenCalledWith(fake.client, ORG, expect.objectContaining({ path: "staff", body: "Edited answer.", actorId: USER, autoEnabled: false }));
    // 고친 답은 비교 작업이 본다.
    expect(samples).toEqual([]);
    expect(mocks.log).toHaveBeenCalledWith(expect.objectContaining({ action: "guest_ai.auto_reply_confirm_send", metadata: { edited: true } }));
    // 글은 기록에 남기지 않는다.
    expect(JSON.stringify(mocks.log.mock.calls)).not.toContain("Edited answer");
  });
  it("그대로 보내면 「같음」 표본을 남긴다", async () => {
    expect(await actions.sendConfirmedAutoReply(R_CONFIRM, "Yes. Wi-Fi {wifi}.")).toEqual({ ok: true });
    expect(samples).toEqual([expect.objectContaining({ p_organization_id: ORG, p_reply_id: R_CONFIRM, p_verdict: "same" })]);
  });
  it("발송이 꺼져 있으면 send_off, 빈 글 · 너무 긴 글 · 끝난 답 · 다른 회사 답은 거절", async () => {
    expect(await actions.sendConfirmedAutoReply(R_CONFIRM, "   ")).toEqual({ ok: false, error: "invalid" });
    expect(await actions.sendConfirmedAutoReply(R_CONFIRM, "a".repeat(4001))).toEqual({ ok: false, error: "too_long" });
    expect(await actions.sendConfirmedAutoReply(R_SENT, "ok")).toEqual({ ok: false, error: "already_done" });
    expect(await actions.sendConfirmedAutoReply(R_SHADOW, "ok")).toEqual({ ok: false, error: "already_done" });
    expect(await actions.sendConfirmedAutoReply(R_OTHER, "ok")).toEqual({ ok: false, error: "not_found" });
    mocks.orgSend = false;
    expect(await actions.sendConfirmedAutoReply(R_CONFIRM, "ok")).toEqual({ ok: false, error: "send_off" });
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
});

describe("확인 후 발송 — 출입 번호", () => {
  it("직원이 새로 적은 출입 번호 자리는 채우지 않는다(AI 답에 원래 있던 것만)", async () => {
    await actions.sendConfirmedAutoReply(R_CONFIRM, "The code is {entry_code_room}.");
    expect(mocks.enqueue.mock.calls[0][2]).toMatchObject({ includeEntry: false });
    row(R_CONFIRM).body = "Your code is {entry_code_room}.";
    await actions.sendConfirmedAutoReply(R_CONFIRM, "Hi! Your code is {entry_code_room}.");
    expect(mocks.enqueue.mock.calls[1][2]).toMatchObject({ includeEntry: true });
  });
});
