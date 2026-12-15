import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const enqueueCalls: Array<{ eventKey: string; sourceId: string; incidentKey: string }> = [];
const closedIncidents: string[] = [];
const enqueueMode = { status: "queued" as "queued" | "failed" | "skipped" | "throw" };
vi.mock("@/lib/notifications/enqueue", () => ({
  enqueueNotification: vi.fn(async (_service: unknown, input: { eventKey: string; sourceId: string }) => {
    const incidentKey = `${input.eventKey}:${input.sourceId}`;
    enqueueCalls.push({ eventKey: input.eventKey, sourceId: input.sourceId, incidentKey });
    if (enqueueMode.status === "throw") throw new Error("enqueue boom");
    if (enqueueMode.status === "skipped") return { status: "skipped", reason: "no_recipients" };
    return { status: enqueueMode.status, created: 1, failed: 0, pushQueued: 0, pushFailed: 0, plan: {}, incidentKey, incidentId: "inc" };
  }),
  closeNotificationIncident: vi.fn(async (_service: unknown, input: { incidentKey: string }) => {
    closedIncidents.push(input.incidentKey);
    return true;
  }),
}));

const slackQueued: Array<{ organizationId: string; eventKey: string; sourceType: string; sourceId: string; payload?: unknown; href?: string | null }> = [];
const slackMode = { throws: false };
vi.mock("@/lib/notifications/slack-sender", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/notifications/slack-sender")>();
  return {
    handoffSlackQueueInput: actual.handoffSlackQueueInput,
    queueSlackNotification: vi.fn(async (_service: unknown, input: (typeof slackQueued)[number]) => {
      if (slackMode.throws) throw new Error("slack queue boom");
      slackQueued.push(input);
      return "queued";
    }),
  };
});

import {
  canUndoClose,
  checkCloseInput,
  closeStatusFor,
  handoffDueAt,
  handoffGroupOf,
  isHandoffOverdue,
  minutesUntil,
  nextEscalationAt,
  reopenStatusFor,
  sortHandoffs,
  suggestSaveAsKb,
} from "@/lib/ai-handoffs/model";
import {
  claimHandoffRow,
  clearHandoffNewMessage,
  closeHandoffRow,
  closeOpenHandoffForConversation,
  loadHandoffQueue,
  openOrMergeHandoff,
  takeOverHandoffRow,
  undoCloseHandoffRow,
} from "@/lib/ai-handoffs/server";
import { markHandoffGuestMessage } from "@/lib/ai-handoffs/store";
import type { HandoffItem } from "@/lib/ai-handoffs/types";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

const NOW = new Date("2026-12-14T03:00:00.000Z");
const ORG = "org-a";
const OTHER_ORG = "org-b";

describe("넘긴 일 판정(순수)", () => {
  it("묶음: 열림 = 안 맡음 · 맡음 = 나/다른 사람 · 닫힘 = 끝난 일", () => {
    expect(handoffGroupOf({ status: "open", assigned_to: null }, "me")).toBe("unclaimed");
    expect(handoffGroupOf({ status: "claimed", assigned_to: "me" }, "me")).toBe("mine");
    expect(handoffGroupOf({ status: "claimed", assigned_to: "you" }, "me")).toBe("others");
    expect(handoffGroupOf({ status: "resolved", assigned_to: "me" }, "me")).toBe("done");
    expect(handoffGroupOf({ status: "dismissed", assigned_to: null }, "me")).toBe("done");
  });

  it("기한 지남은 열린 일만", () => {
    const past = "2026-12-14T02:59:00.000Z";
    expect(isHandoffOverdue({ status: "open", due_at: past }, NOW)).toBe(true);
    expect(isHandoffOverdue({ status: "claimed", due_at: past }, NOW)).toBe(true);
    expect(isHandoffOverdue({ status: "resolved", due_at: past }, NOW)).toBe(false);
    expect(isHandoffOverdue({ status: "open", due_at: null }, NOW)).toBe(false);
    expect(isHandoffOverdue({ status: "open", due_at: "2026-12-14T03:10:00.000Z" }, NOW)).toBe(false);
  });

  it("기한: 회사 설정, 없으면 급함 15분 · 보통 2시간", () => {
    expect(handoffDueAt("urgent", null, NOW)).toBe("2026-12-14T03:15:00.000Z");
    expect(handoffDueAt("normal", null, NOW)).toBe("2026-12-14T05:00:00.000Z");
    expect(handoffDueAt("urgent", { handoff_due_minutes_urgent: 5, handoff_due_minutes_normal: 30 }, NOW)).toBe("2026-12-14T03:05:00.000Z");
  });

  it("「N분 뒤 다음 사람에게」: ① 은 첫 넘김 분, ② 부터 마지막 넘김 분, 확인 · 끝 단계는 없음", () => {
    const base = { acked_at: null, step_started_at: "2026-12-14T02:58:00.000Z", escalation_minutes: 5, escalation_minutes_final: 10 };
    expect(nextEscalationAt({ ...base, current_step: 1, next_step: 2 })).toBe("2026-12-14T03:03:00.000Z");
    expect(nextEscalationAt({ ...base, current_step: 2, next_step: 3 })).toBe("2026-12-14T03:08:00.000Z");
    expect(nextEscalationAt({ ...base, current_step: 3, next_step: null })).toBeNull();
    expect(nextEscalationAt({ ...base, acked_at: NOW.toISOString(), current_step: 1, next_step: 2 })).toBeNull();
    expect(nextEscalationAt(null)).toBeNull();
    expect(minutesUntil("2026-12-14T03:03:00.000Z", NOW)).toBe(3);
    expect(minutesUntil("2026-12-14T03:00:20.000Z", NOW)).toBe(1);
    expect(minutesUntil("2026-12-14T02:00:00.000Z", NOW)).toBe(0);
  });

  it("닫기 이유: 넷 + 기타(메모 필수), 스팸 · 답 필요 없음은 dismissed", () => {
    expect(checkCloseInput("other", "  ")).toEqual({ ok: false, error: "note_required" });
    expect(checkCloseInput("other", "전화로 처리")).toMatchObject({ ok: true, status: "resolved", note: "전화로 처리" });
    expect(checkCloseInput("spam", null)).toMatchObject({ ok: true, status: "dismissed" });
    expect(checkCloseInput("no_reply_needed", undefined)).toMatchObject({ ok: true, status: "dismissed" });
    expect(checkCloseInput("already_replied", "")).toMatchObject({ ok: true, status: "resolved", note: null });
    expect(checkCloseInput("inbox_reply", null)).toEqual({ ok: false, error: "invalid" });
    expect(checkCloseInput("whatever", null)).toEqual({ ok: false, error: "invalid" });
    expect(checkCloseInput("other", "x".repeat(1001))).toEqual({ ok: false, error: "invalid" });
    expect(closeStatusFor("inbox_reply")).toBe("resolved");
  });

  it("되돌리기: 10분 안 · 맡은 사람 있으면 맡음으로", () => {
    expect(canUndoClose({ status: "resolved", resolved_at: "2026-12-14T02:55:00.000Z" }, NOW)).toBe(true);
    expect(canUndoClose({ status: "resolved", resolved_at: "2026-12-14T02:49:00.000Z" }, NOW)).toBe(false);
    expect(canUndoClose({ status: "open", resolved_at: null }, NOW)).toBe(false);
    expect(reopenStatusFor({ assigned_to: "me" })).toBe("claimed");
    expect(reopenStatusFor({ assigned_to: null })).toBe("open");
  });

  it("「다음부터 AI가 답하게」는 근거 없음일 때만 미리 켬", () => {
    expect(suggestSaveAsKb("no_evidence")).toBe(true);
    expect(suggestSaveAsKb("low_confidence")).toBe(false);
  });

  it("정렬: 기한 지남 맨 위 → 기한 빠른 순 → 기한 없음 뒤", () => {
    const item = (id: string, dueAt: string | null, overdue: boolean) =>
      ({ id, dueAt, overdue, createdAt: "2026-12-14T00:00:00.000Z", resolvedAt: null }) as HandoffItem;
    const sorted = sortHandoffs(
      [item("late", "2026-12-14T04:00:00.000Z", false), item("none", null, false), item("over", "2026-12-14T02:00:00.000Z", true), item("soon", "2026-12-14T03:10:00.000Z", false)],
      "unclaimed",
    );
    expect(sorted.map((i) => i.id)).toEqual(["over", "soon", "late", "none"]);
  });
});

/** `ai_handoff_open_or_merge` 흉내 — 같은 (조직, 대상)의 열린 줄이 있으면 count + 1. */
function fakeDb() {
  let seq = 0;
  const fake = createFakeSupabase(
    {
      ai_handoffs: [],
      ai_org_settings: [],
      notification_acks: [],
      guest_conversations: ["c-1", "c-2", "c-3"].map((id) => ({ id, organization_id: ORG })),
      buildings: [],
      memberships: [],
      profiles: [],
    },
    {
      ai_handoff_open_or_merge: (args, tables) => {
        const rows = tables.ai_handoffs;
        const open = rows.find(
          (r) =>
            r.organization_id === args.p_organization_id &&
            r.source_type === args.p_source_type &&
            r.source_id === args.p_source_id &&
            (r.status === "open" || r.status === "claimed"),
        );
        if (open) {
          open.count = (open.count as number) + 1;
          return { data: [{ id: open.id, created: false, count: open.count, notification_incident_key: open.notification_incident_key }], error: null };
        }
        seq += 1;
        const row = {
          id: `h-${seq}`,
          organization_id: args.p_organization_id,
          source_product: "guest_message",
          source_type: args.p_source_type,
          source_id: args.p_source_id,
          reason_code: args.p_reason_code,
          severity: args.p_severity,
          building_id: args.p_building_id,
          conversation_id: args.p_conversation_id,
          due_at: args.p_due_at,
          count: 1,
          status: "open",
          assigned_to: null,
          claimed_at: null,
          note: null,
          close_reason: null,
          has_new_guest_message: false,
          last_guest_message_at: null,
          linked_task: null,
          notification_incident_key: null,
          resolved_by: null,
          resolved_at: null,
          created_at: "2026-12-14T02:00:00.000Z",
          updated_at: "2026-12-14T02:00:00.000Z",
        };
        rows.push(row);
        return { data: [{ id: row.id, created: true, count: 1, notification_incident_key: null }], error: null };
      },
    },
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { ...fake, service: fake.client as any };
}

async function open(service: unknown, conversationId = "c-1", org = ORG) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return openOrMergeHandoff(service as any, {
    organizationId: org,
    sourceType: "guest_conversation",
    sourceId: conversationId,
    reasonCode: "no_evidence",
    conversationId,
    now: NOW,
  });
}

describe("대기함 ↔ 알림 (51a §6 시험 7)", () => {
  beforeEach(() => {
    enqueueCalls.length = 0;
    closedIncidents.length = 0;
    slackQueued.length = 0;
    enqueueMode.status = "queued";
    slackMode.throws = false;
  });

  it("묶임은 사건 하나: 같은 대화에 세 번 넘겨도 줄 하나 · count 3 · 알림 한 번", async () => {
    const { service, tables } = fakeDb();
    const first = await open(service);
    await open(service);
    const third = await open(service);
    expect(first.created).toBe(true);
    expect(third).toMatchObject({ id: first.id, created: false, count: 3 });
    expect(tables.ai_handoffs).toHaveLength(1);
    expect(enqueueCalls).toEqual([{ eventKey: "guest_message.ai_handoff", sourceId: first.id, incidentKey: `guest_message.ai_handoff:${first.id}` }]);
    expect(tables.ai_handoffs[0].notification_incident_key).toBe(`guest_message.ai_handoff:${first.id}`);
    // Slack 도 새로 열릴 때 한 번만(묶임은 새 사건 없음).
    expect(slackQueued).toEqual([
      {
        organizationId: ORG,
        eventKey: "guest_message.ai_handoff",
        sourceType: "ai_handoff",
        sourceId: first.id,
        payload: { handoffId: first.id, reasonCode: "no_evidence", conversationId: expect.any(String) },
        href: `/mobile/handoffs/${first.id}`,
      },
    ]);
  });

  it.each(["failed", "skipped", "throw"] as const)("앱 안 알림이 %s 여도 Slack 대기열에는 들어간다(회사 단위)", async (mode) => {
    enqueueMode.status = mode;
    const { service } = fakeDb();
    const first = await open(service);
    expect(first.created).toBe(true);
    expect(slackQueued.map((q) => q.sourceId)).toEqual([first.id]);
  });

  it("Slack 대기열 쓰기가 던져도 넘김은 열린 채 남는다", async () => {
    slackMode.throws = true;
    const { service, tables } = fakeDb();
    const first = await open(service);
    expect(first.created).toBe(true);
    expect(tables.ai_handoffs).toHaveLength(1);
  });

  it("맡기 = 사건 확인(맡은 사람으로), 동시에 두 번째 맡기는 already_claimed + 누가 맡았는지", async () => {
    const { service, rpcCalls } = fakeDb();
    const opened = await open(service);
    const won = await claimHandoffRow(service, { organizationId: ORG, id: opened.id, userId: "u-1", now: NOW });
    expect(won.ok).toBe(true);
    const acks = rpcCalls.filter((c) => c.name === "notification_ack");
    expect(acks).toEqual([
      { name: "notification_ack", args: { p_organization_id: ORG, p_incident_key: `guest_message.ai_handoff:${opened.id}`, p_user_id: "u-1" } },
    ]);
    const lost = await claimHandoffRow(service, { organizationId: ORG, id: opened.id, userId: "u-2", now: NOW });
    expect(lost).toEqual({ ok: false, error: "already_claimed", claimedBy: "u-1" });
    expect(rpcCalls.filter((c) => c.name === "notification_ack")).toHaveLength(1);
  });

  it("닫기 = 사건 닫힘(맡기 없이 바로 닫아도) · 이미 닫힌 일은 already_closed", async () => {
    const { service, tables } = fakeDb();
    const opened = await open(service);
    const closed = await closeHandoffRow(service, {
      organizationId: ORG,
      id: opened.id,
      userId: "u-1",
      reason: "spam",
      status: "dismissed",
      note: null,
      now: NOW,
    });
    expect(closed.ok).toBe(true);
    expect(closedIncidents).toEqual([`guest_message.ai_handoff:${opened.id}`]);
    expect(tables.ai_handoffs[0]).toMatchObject({ status: "dismissed", close_reason: "spam", resolved_by: "u-1" });
    const again = await closeHandoffRow(service, { organizationId: ORG, id: opened.id, userId: "u-1", reason: "spam", status: "dismissed", note: null });
    expect(again).toEqual({ ok: false, error: "already_closed" });
  });

  it("다른 회사 id 로는 맡기 · 닫기 · 가져오기가 안 된다", async () => {
    const { service } = fakeDb();
    const opened = await open(service);
    expect(await claimHandoffRow(service, { organizationId: OTHER_ORG, id: opened.id, userId: "x" })).toEqual({ ok: false, error: "not_found" });
    expect(await takeOverHandoffRow(service, { organizationId: OTHER_ORG, id: opened.id, userId: "x" })).toEqual({ ok: false, error: "not_found" });
    expect(
      await closeHandoffRow(service, { organizationId: OTHER_ORG, id: opened.id, userId: "x", reason: "spam", status: "dismissed", note: null }),
    ).toEqual({ ok: false, error: "not_found" });
    const queue = await loadHandoffQueue(service, { organizationId: OTHER_ORG, userId: "x", now: NOW });
    expect(queue.counts).toEqual({ unclaimed: 0, mine: 0, others: 0, done: 0, overdue: 0 });
  });

  it("메시지함 답장은 그 대화의 열린 일을 「메시지함에서 답함」으로, 대기함 보내기는 「이미 답함」으로 닫는다", async () => {
    const { service, tables } = fakeDb();
    const a = await open(service, "c-1");
    const b = await open(service, "c-2");
    expect(await closeOpenHandoffForConversation(service, { organizationId: ORG, conversationId: "c-1", userId: "u-1", now: NOW })).toEqual([a.id]);
    expect(
      await closeOpenHandoffForConversation(service, { organizationId: ORG, conversationId: "c-2", userId: "u-1", handoffId: b.id, now: NOW }),
    ).toEqual([b.id]);
    expect(tables.ai_handoffs.map((r) => r.close_reason)).toEqual(["inbox_reply", "already_replied"]);
    expect(await closeOpenHandoffForConversation(service, { organizationId: ORG, conversationId: "c-9", userId: "u-1" })).toEqual([]);
  });

  it("되돌리기: 맡았던 일은 맡음으로(새 알림 없음), 안 맡은 일은 열림 + 새 사건", async () => {
    const { service, tables } = fakeDb();
    const a = await open(service, "c-1");
    await claimHandoffRow(service, { organizationId: ORG, id: a.id, userId: "u-1", now: NOW });
    await closeHandoffRow(service, { organizationId: ORG, id: a.id, userId: "u-1", reason: "already_replied", status: "resolved", note: null, now: NOW });
    enqueueCalls.length = 0;
    const undone = await undoCloseHandoffRow(service, { organizationId: ORG, id: a.id, userId: "u-1", now: new Date(NOW.getTime() + 60_000) });
    expect(undone.ok).toBe(true);
    expect(tables.ai_handoffs[0]).toMatchObject({ status: "claimed", assigned_to: "u-1", close_reason: null, resolved_at: null });
    expect(enqueueCalls).toHaveLength(0);

    const b = await open(service, "c-2");
    await closeHandoffRow(service, { organizationId: ORG, id: b.id, userId: "u-1", reason: "spam", status: "dismissed", note: null, now: NOW });
    enqueueCalls.length = 0;
    expect((await undoCloseHandoffRow(service, { organizationId: ORG, id: b.id, userId: "u-1", now: new Date(NOW.getTime() + 60_000) })).ok).toBe(true);
    expect(tables.ai_handoffs[1].status).toBe("open");
    expect(enqueueCalls).toHaveLength(1);

    await closeHandoffRow(service, { organizationId: ORG, id: b.id, userId: "u-1", reason: "spam", status: "dismissed", note: null, now: NOW });
    expect(await undoCloseHandoffRow(service, { organizationId: ORG, id: b.id, userId: "u-1", now: new Date(NOW.getTime() + 11 * 60_000) })).toEqual({
      ok: false,
      error: "undo_expired",
    });
  });

  it("결정 2: 다른 사람이 맡은 일은 닫을 수 없다 — 가져온 뒤에만, 메시지함 자동 닫기도 건너뛴다", async () => {
    const { service, tables } = fakeDb();
    const a = await open(service, "c-1");
    await claimHandoffRow(service, { organizationId: ORG, id: a.id, userId: "u-1", now: NOW });
    expect(
      await closeHandoffRow(service, { organizationId: ORG, id: a.id, userId: "u-2", reason: "spam", status: "dismissed", note: null, now: NOW }),
    ).toEqual({ ok: false, error: "forbidden" });
    expect(await closeOpenHandoffForConversation(service, { organizationId: ORG, conversationId: "c-1", userId: "u-2", now: NOW })).toEqual([]);
    expect(tables.ai_handoffs[0]).toMatchObject({ status: "claimed", assigned_to: "u-1", resolved_by: null });
    await takeOverHandoffRow(service, { organizationId: ORG, id: a.id, userId: "u-2", now: NOW });
    const closed = await closeHandoffRow(service, { organizationId: ORG, id: a.id, userId: "u-2", reason: "spam", status: "dismissed", note: null, now: NOW });
    expect(closed.ok).toBe(true);
  });

  it("결정 3: 되돌리기는 닫은 사람만", async () => {
    const { service, tables } = fakeDb();
    const a = await open(service, "c-1");
    await closeHandoffRow(service, { organizationId: ORG, id: a.id, userId: "u-1", reason: "spam", status: "dismissed", note: null, now: NOW });
    const later = new Date(NOW.getTime() + 60_000);
    expect(await undoCloseHandoffRow(service, { organizationId: ORG, id: a.id, userId: "u-2", now: later })).toEqual({ ok: false, error: "forbidden" });
    expect(tables.ai_handoffs[0].status).toBe("dismissed");
    expect((await undoCloseHandoffRow(service, { organizationId: ORG, id: a.id, userId: "u-1", now: later })).ok).toBe(true);
  });

  it("한 대화에 대화 단위 · 메시지 단위 일이 같이 열려 있으면 둘 다 닫고 둘 다 돌려준다(보낸 일이 맨 앞)", async () => {
    const { service, tables } = fakeDb();
    const a = await open(service, "c-1");
    tables.ai_handoffs.push({ ...tables.ai_handoffs[0], id: "h-msg", source_type: "guest_message", source_id: "m-1" });
    expect(
      await closeOpenHandoffForConversation(service, { organizationId: ORG, conversationId: "c-1", userId: "u-1", handoffId: "h-msg", now: NOW }),
    ).toEqual(["h-msg", a.id]);
  });

  it("같은 키 다시 보내기(openedBefore): 첫 답장 뒤에 새로 넘어온 일은 닫지 않는다", async () => {
    const { service, tables } = fakeDb();
    await open(service, "c-1");
    expect(
      await closeOpenHandoffForConversation(service, {
        organizationId: ORG,
        conversationId: "c-1",
        userId: "u-1",
        openedBefore: "2026-12-14T01:00:00.000Z",
        now: NOW,
      }),
    ).toEqual([]);
    expect(tables.ai_handoffs[0].status).toBe("open");
  });

  it("봤음: 남이 맡은 일 · 본 뒤에 온 손님 말의 점은 끄지 않는다", async () => {
    const { service, tables } = fakeDb();
    const a = await open(service, "c-1");
    await markHandoffGuestMessage(service, { organizationId: ORG, conversationId: "c-1", at: "2026-12-14T02:30:00.000Z" });
    await clearHandoffNewMessage(service, { organizationId: ORG, id: a.id, userId: "u-1", seenAt: "2026-12-14T02:20:00.000Z" });
    expect(tables.ai_handoffs[0].has_new_guest_message).toBe(true);
    await claimHandoffRow(service, { organizationId: ORG, id: a.id, userId: "u-1", now: NOW });
    await clearHandoffNewMessage(service, { organizationId: ORG, id: a.id, userId: "u-2", seenAt: "2026-12-14T02:30:00.000Z" });
    expect(tables.ai_handoffs[0].has_new_guest_message).toBe(true);
    await clearHandoffNewMessage(service, { organizationId: ORG, id: a.id, userId: "u-1", seenAt: "2026-12-14T02:30:00.000Z" });
    expect(tables.ai_handoffs[0].has_new_guest_message).toBe(false);
  });

  it("손님이 또 보냄 → 열린 일에만 새 메시지 점, 기한 · 상태 그대로", async () => {
    const { service, tables } = fakeDb();
    const a = await open(service, "c-1");
    const dueBefore = tables.ai_handoffs[0].due_at;
    await markHandoffGuestMessage(service, { organizationId: ORG, conversationId: "c-1", at: "2026-12-14T02:30:00.000Z" });
    expect(tables.ai_handoffs[0]).toMatchObject({ id: a.id, has_new_guest_message: true, status: "open", due_at: dueBefore });
    // 넘기기 전 말 · 다른 회사는 건드리지 않는다.
    const b = await open(service, "c-2");
    await markHandoffGuestMessage(service, { organizationId: ORG, conversationId: "c-2", at: "2026-12-14T01:00:00.000Z" });
    await markHandoffGuestMessage(service, { organizationId: OTHER_ORG, conversationId: "c-2", at: "2026-12-14T02:30:00.000Z" });
    expect(tables.ai_handoffs.find((r) => r.id === b.id)?.has_new_guest_message).toBe(false);
  });

  it("다른 회사 대화 · 모르는 대상으로는 열 수 없다(source_id 외래 키 대신)", async () => {
    const { service, tables } = fakeDb();
    await expect(open(service, "c-1", OTHER_ORG)).rejects.toThrow("ai_handoffs_source_not_found");
    await expect(open(service, "c-404")).rejects.toThrow("ai_handoffs_source_not_found");
    await expect(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      openOrMergeHandoff(service as any, { organizationId: ORG, sourceType: "checkin", sourceId: "c-1", reasonCode: "no_evidence" }),
    ).rejects.toThrow("ai_handoffs_unsupported_source");
    expect(tables.ai_handoffs).toHaveLength(0);
    expect(enqueueCalls).toHaveLength(0);
  });

  it("빈 회사: 묶음 넷이 모두 비어 있다", async () => {
    const { service } = fakeDb();
    const queue = await loadHandoffQueue(service, { organizationId: ORG, userId: "u-1", now: NOW });
    expect([queue.unclaimed, queue.mine, queue.others, queue.done]).toEqual([[], [], [], []]);
  });
});
