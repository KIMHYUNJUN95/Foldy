import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/notifications/enqueue", () => ({
  enqueueNotification: vi.fn(async () => ({ status: "queued", incidentKey: null })),
  closeNotificationIncident: vi.fn(async () => true),
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const ID = "ad0c0000-0000-4000-8000-000000000001";
const CONV = "ac0c0000-0000-4000-8000-000000000001";

type FakeSession = { organization: { id: string }; user: { id: string }; capabilities: string[]; supportMode: unknown };
let session: FakeSession;
let service: ReturnType<typeof createFakeSupabase>;
const sendGuestReply = vi.fn(async () => ({ ok: true, outboxId: "o-1", sendEnabled: true }));

vi.mock("@/lib/session", () => ({
  getCurrentAppSession: vi.fn(async () => session),
  hasOrganizationContext: () => true,
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => service.client }));
vi.mock("@/actions/guest-messages", () => ({ sendGuestReply: (...args: unknown[]) => sendGuestReply(...(args as [])) }));

import {
  claimHandoff,
  closeHandoff,
  getHandoff,
  listHandoffs,
  markHandoffSeen,
  sendAndCloseHandoff,
  takeOverHandoff,
  undoCloseHandoff,
} from "@/actions/ai-handoffs";
import { countUnclaimedHandoffs } from "@/lib/nav-badges";

function row(overrides: Record<string, unknown>) {
  return {
    id: ID,
    organization_id: ORG,
    source_product: "guest_message",
    source_type: "guest_conversation",
    source_id: CONV,
    conversation_id: CONV,
    building_id: null,
    reason_code: "no_evidence",
    status: "open",
    assigned_to: null,
    claimed_at: null,
    resolved_by: null,
    resolved_at: null,
    close_reason: null,
    note: null,
    has_new_guest_message: false,
    last_guest_message_at: null,
    notification_incident_key: null,
    due_at: "2026-12-14T04:00:00.000Z",
    created_at: "2026-12-14T02:00:00.000Z",
    updated_at: "2026-12-14T02:00:00.000Z",
    ...overrides,
  };
}

function setup(rows: Record<string, unknown>[]) {
  service = createFakeSupabase({
    ai_handoffs: rows,
    ai_org_settings: [],
    notification_acks: [],
    guest_conversations: [{ id: CONV, organization_id: ORG }],
    guest_messages: [],
    buildings: [],
    memberships: [],
    profiles: [],
    knowledge_candidates: [],
  });
}

beforeEach(() => {
  session = { organization: { id: ORG }, user: { id: "u-me" }, capabilities: ["guest_messages.view", "guest_messages.reply"], supportMode: null };
  sendGuestReply.mockClear();
});

describe("넘긴 일 액션 — 지원 보기는 읽기만(51a §9 결정 1)", () => {
  it("지원 세션: 읽기는 그대로, 쓰기 6개는 모두 forbidden", async () => {
    setup([row({})]);
    session.supportMode = { organizationId: ORG };
    expect((await listHandoffs()).ok).toBe(true);
    expect((await getHandoff(ID)).ok).toBe(true);
    const forbidden = { ok: false, error: "forbidden" };
    expect(await claimHandoff(ID)).toEqual(forbidden);
    expect(await takeOverHandoff(ID)).toEqual(forbidden);
    expect(await closeHandoff(ID, "spam")).toEqual(forbidden);
    expect(await undoCloseHandoff(ID)).toEqual(forbidden);
    expect(await markHandoffSeen(ID, "2026-12-14T02:30:00.000Z")).toEqual(forbidden);
    expect(await sendAndCloseHandoff({ id: ID, body: "hi", idempotencyKey: "k".repeat(16) })).toEqual(forbidden);
    expect(sendGuestReply).not.toHaveBeenCalled();
    expect(service.tables.ai_handoffs[0].status).toBe("open");
  });
});

describe("다른 사람이 맡은 일(결정 2) · 되돌리기(결정 3)", () => {
  it("남이 맡은 일은 닫기 · 보내고 닫기 모두 forbidden, 보내지도 않는다", async () => {
    setup([row({ status: "claimed", assigned_to: "u-other", claimed_at: "2026-12-14T02:10:00.000Z" })]);
    expect(await closeHandoff(ID, "spam")).toEqual({ ok: false, error: "forbidden" });
    expect(await sendAndCloseHandoff({ id: ID, body: "hi", idempotencyKey: "k".repeat(16) })).toEqual({ ok: false, error: "forbidden" });
    expect(sendGuestReply).not.toHaveBeenCalled();
    expect(service.tables.ai_handoffs[0].status).toBe("claimed");
  });

  it("보내고 닫기는 사진 · AI 초안 id 를 답장 경로에 그대로 넘기고, 내가 닫으면 closed: true", async () => {
    setup([row({})]);
    const draftId = "ad0c0000-0000-4000-8000-0000000000d1";
    const result = await sendAndCloseHandoff({ id: ID, body: "", photos: ["p/1.jpg"], assistDraftId: draftId, idempotencyKey: "k".repeat(16) });
    expect(sendGuestReply).toHaveBeenCalledWith(expect.objectContaining({ photos: ["p/1.jpg"], assistDraftId: draftId, handoffId: ID }));
    expect(result).toMatchObject({ ok: true, sent: true, closed: true, closedHandoffIds: [ID] });
    expect(service.tables.ai_handoffs[0]).toMatchObject({ status: "resolved", close_reason: "already_replied", resolved_by: "u-me" });
  });

  it("보내는 사이 남이 가져가면 답장은 나갔지만 closed: false · taken_over(줄은 남이 맡은 채)", async () => {
    setup([row({})]);
    sendGuestReply.mockImplementationOnce(async () => {
      Object.assign(service.tables.ai_handoffs[0], { status: "claimed", assigned_to: "u-other", claimed_at: "2026-12-14T02:10:00.000Z" });
      return { ok: true, outboxId: "o-1", sendEnabled: true };
    });
    const result = await sendAndCloseHandoff({ id: ID, body: "hi", idempotencyKey: "k".repeat(16), saveAsKbCandidate: true });
    expect(result).toMatchObject({ ok: true, sent: true, closed: false, reason: "taken_over", outboxId: "o-1", kbCandidateId: null });
    expect(service.tables.ai_handoffs[0]).toMatchObject({ status: "claimed", assigned_to: "u-other", resolved_by: null });
    expect(service.tables.knowledge_candidates).toHaveLength(0);
  });

  it("보내는 사이 남이 닫았으면 closed: false · closed_elsewhere", async () => {
    setup([row({})]);
    sendGuestReply.mockImplementationOnce(async () => {
      Object.assign(service.tables.ai_handoffs[0], {
        status: "dismissed",
        close_reason: "spam",
        resolved_by: "u-other",
        resolved_at: "2026-12-14T02:10:00.000Z",
      });
      return { ok: true, outboxId: "o-1", sendEnabled: true };
    });
    expect(await sendAndCloseHandoff({ id: ID, body: "hi", idempotencyKey: "k".repeat(16) })).toMatchObject({
      ok: true,
      sent: true,
      closed: false,
      reason: "closed_elsewhere",
    });
  });

  it("보내고 닫기로 같은 대화의 다른 일도 닫혔으면 closedHandoffIds 에 전부(이 일이 맨 앞)", async () => {
    setup([row({})]);
    sendGuestReply.mockImplementationOnce(async () => {
      Object.assign(service.tables.ai_handoffs[0], { status: "resolved", close_reason: "already_replied", resolved_by: "u-me", resolved_at: "2026-12-14T02:10:00.000Z" });
      return { ok: true, outboxId: "o-1", sendEnabled: true, closedHandoffId: "other-1", closedHandoffIds: ["other-1", ID] };
    });
    expect(await sendAndCloseHandoff({ id: ID, body: "hi", idempotencyKey: "k".repeat(16) })).toMatchObject({
      closed: true,
      closedHandoffIds: [ID, "other-1"],
    });
  });

  it("봤음: 점을 껐으면 cleared true, 본 뒤 온 손님 말이 있으면 false", async () => {
    setup([row({ has_new_guest_message: true, last_guest_message_at: "2026-12-14T02:30:00.000Z" })]);
    expect(await markHandoffSeen(ID, "2026-12-14T02:20:00.000Z")).toEqual({ ok: true, cleared: false });
    expect(await markHandoffSeen(ID, "2026-12-14T02:30:00.000Z")).toEqual({ ok: true, cleared: true });
    expect(service.tables.ai_handoffs[0].has_new_guest_message).toBe(false);
  });

  it("봤음: seenAt 이 시각이 아니면 invalid", async () => {
    setup([row({})]);
    expect(await markHandoffSeen(ID, "nope")).toEqual({ ok: false, error: "invalid" });
  });

  it("남이 닫은 일은 되돌리기 forbidden", async () => {
    setup([row({ status: "dismissed", close_reason: "spam", resolved_by: "u-other", resolved_at: new Date(Date.now() - 60_000).toISOString() })]);
    expect(await undoCloseHandoff(ID)).toEqual({ ok: false, error: "forbidden" });
    expect(service.tables.ai_handoffs[0].status).toBe("dismissed");
  });
});

describe("메뉴 숫자", () => {
  it("안 맡은 손님 메시지 넘긴 일만 센다(다른 제품 · 맡음 · 다른 회사 제외)", async () => {
    setup([
      row({}),
      row({ id: "x-2", source_product: "other_product" }),
      row({ id: "x-3", status: "claimed", assigned_to: "u-1" }),
      row({ id: "x-4", organization_id: "org-b" }),
    ]);
    const client = service.client as unknown as Parameters<typeof countUnclaimedHandoffs>[0];
    expect(await countUnclaimedHandoffs(client, session)).toBe(1);
    expect(await countUnclaimedHandoffs(client, { ...session, capabilities: ["guest_messages.view"] })).toBe(0);
  });
});

describe("보내고 닫기 — 지식베이스 후보는 실제 보낸 글만(재감사 3 · 4)", () => {
  const STORED = "SIMVAL-7731";
  function setupWithMask(maskFails = false) {
    setup([row({})]);
    const tables = service.tables;
    service = createFakeSupabase(tables, {
      mask_access_codes: (args) =>
        maskFails
          ? { data: null, error: { code: "x" } }
          : { data: (args.p_texts as string[]).map((text) => text.split(STORED).join("{wifi}")), error: null },
    });
    sendGuestReply.mockImplementationOnce(async () => {
      service.tables.guest_messages.push({
        id: "gm-1",
        organization_id: ORG,
        conversation_id: CONV,
        direction: "host",
        body: `Wifi: ${STORED}`,
        body_translated: `와이파이: ${STORED}`,
        sent_at: "2026-12-14T02:30:00.000Z",
      });
      return { ok: true, outboxId: "o-1", sendEnabled: true };
    });
  }

  it("원문이 실제 보낸 글과 같으면 가린 뒤 후보로", async () => {
    setupWithMask();
    const result = await sendAndCloseHandoff({
      id: ID,
      body: `Wifi: ${STORED}`,
      original: `와이파이: ${STORED}`,
      idempotencyKey: "k".repeat(16),
      saveAsKbCandidate: true,
    });
    expect(result).toMatchObject({ ok: true, sent: true, closed: true });
    expect(service.tables.knowledge_candidates).toHaveLength(1);
    const answer = (service.tables.knowledge_candidates[0].draft_body as { answer: string }).answer;
    expect(answer).toBe("와이파이: {wifi}");
    expect(JSON.stringify(service.tables.knowledge_candidates)).not.toContain(STORED);
  });

  it("화면이 보낸 원문이 실제 보낸 글과 다르면 후보 없음 · 보내고 닫기는 성공", async () => {
    setupWithMask();
    const result = await sendAndCloseHandoff({
      id: ID,
      body: "made up",
      original: "지어낸 답",
      idempotencyKey: "k".repeat(16),
      saveAsKbCandidate: true,
    });
    expect(result).toMatchObject({ ok: true, sent: true, closed: true, kbCandidateId: null });
    expect(service.tables.knowledge_candidates).toHaveLength(0);
  });

  it("건물 정보(비밀 값) 읽기가 실패해도 후보만 안 만들고 보내고 닫기는 성공", async () => {
    setupWithMask();
    const client = service.client as unknown as { from: (table: string) => unknown };
    const from = client.from.bind(client);
    const broken: unknown = new Proxy(
      {},
      {
        get: (_, prop) =>
          prop === "then" ? (resolve: (v: unknown) => void) => resolve({ data: null, error: { code: "x" } }) : () => broken,
      },
    );
    client.from = (table: string) => (table === "property_operation_infos" ? broken : from(table));
    const result = await sendAndCloseHandoff({
      id: ID,
      body: `Wifi: ${STORED}`,
      idempotencyKey: "k".repeat(16),
      saveAsKbCandidate: true,
    });
    expect(result).toMatchObject({ ok: true, sent: true, closed: true, kbCandidateId: null });
    expect(service.tables.knowledge_candidates).toHaveLength(0);
  });

  it("가리기가 실패해도 후보만 안 만들고 보내고 닫기는 성공", async () => {
    setupWithMask(true);
    const result = await sendAndCloseHandoff({
      id: ID,
      body: `Wifi: ${STORED}`,
      idempotencyKey: "k".repeat(16),
      saveAsKbCandidate: true,
    });
    expect(result).toMatchObject({ ok: true, sent: true, closed: true, kbCandidateId: null });
    expect(service.tables.knowledge_candidates).toHaveLength(0);
  });
});
