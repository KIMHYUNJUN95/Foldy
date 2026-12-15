import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { BEDS24_SEND_TIMEOUT_MS, createBeds24GuestMessageAdapter, outboundChannelRefusal } from "@/lib/guest-messages/beds24-adapter";
import {
  classifyGuestChannel,
  extractBeds24WebhookMessages,
  mapBeds24Source,
  parseBeds24Time,
  parseBeds24TimeDetailed,
  redactMessageAttachments,
  resolveOutboundChannel,
} from "@/lib/guest-messages/beds24-normalize";
import { effectiveCreditReserve, estimateBatchCost, knownRemainingCredit } from "@/lib/guest-messages/credit";
import {
  nextConversationState,
  planIngest,
  summarizeAddedMessages,
  type ApplyMessagesParams,
  type ConversationStateFields,
} from "@/lib/guest-messages/ingest-plan";
import { decideMessageOrganization, decideReconcileOrganization } from "@/lib/guest-messages/org-resolve";
import { OUTBOX_PRE_SEND_MAX_AGE_MS, processOutboxBatch, type OutboxRow } from "@/lib/guest-messages/outbox";
import { getDictionary } from "@/lib/i18n";
import { bookingStateCategory, computeWaiting, isLongWait } from "@/lib/guest-messages/waiting";
import { waitBadge, waitingText } from "@/components/guest-messages/gm-format";
import { liveRowState } from "@/lib/guest-messages/inbox-model";
import {
  DEFAULT_GUEST_MESSAGE_SETTINGS,
  readGuestMessageSettings,
  type GuestMessageChannelAdapter,
  type NormalizedMessage,
  type OutboundItem,
  type SendOutcome,
} from "@/lib/guest-messages/types";
import {
  MAX_CAPTURED_MESSAGES_CHARS,
  prepareCapturedMessagesPayload,
  shouldCaptureWebhookMessages,
  shouldCaptureWebhookMessagesForOrgs,
} from "@/lib/guest-messages/webhook-ingest";

const RECEIVED = "2026-11-12T03:00:00.000Z";

/** Beds24 명세 `Webhooks - bookings` 봉투(실제 배달은 V1 에서 확인 전). */
const ENVELOPE = {
  timeStamp: "2026-11-12T03:00:00Z",
  booking: {
    id: 93328947,
    apiReference: "HMABC123",
    propertyId: 176431,
    roomId: 708660,
    arrival: "2026-11-20",
    departure: "2026-11-23",
    status: "confirmed",
    channel: "airbnb",
    firstName: "Jane",
    lastName: "Doe",
    lang: "EN",
  },
  invoiceItems: [],
  messages: [
    { id: 5001, bookingId: 93328947, time: "2026-11-12 02:10:00", read: false, source: "guest", message: "Hi, can we check in early?" },
    { id: 5002, bookingId: 93328947, time: "2026-11-12T02:20:00Z", read: true, source: "host", message: "Sure, from 14:00." },
  ],
};

function message(partial: Partial<NormalizedMessage> & { externalId: string }): NormalizedMessage {
  return {
    provider: "beds24",
    providerBookingId: "1",
    direction: "guest",
    providerSource: "guest",
    body: "hello",
    sentAt: "2026-11-12T00:00:00.000Z",
    timeAssumedUtc: false,
    read: false,
    attachments: [],
    externalPropertyId: null,
    externalRoomId: null,
    booking: null,
    ...partial,
  };
}

describe("Beds24 webhook → normalized messages", () => {
  it("reads the envelope messages with the sibling booking as context", () => {
    const messages = extractBeds24WebhookMessages(ENVELOPE, RECEIVED);
    expect(messages).toHaveLength(2);
    const [guest, host] = messages;
    expect(guest).toMatchObject({
      externalId: "5001",
      providerBookingId: "93328947",
      direction: "guest",
      sentAt: "2026-11-12T02:10:00.000Z",
      read: false,
      externalPropertyId: "176431",
    });
    expect(guest.booking).toMatchObject({
      providerBookingId: "93328947",
      channelReference: "HMABC123",
      channel: "airbnb",
      guestName: "Jane Doe",
      guestLanguage: "en",
      checkInDate: "2026-11-20",
      checkOutDate: "2026-11-23",
      bookingStatus: "confirmed",
    });
    expect(host.direction).toBe("host");
    expect(host.read).toBe(true);
  });

  it("reads messages nested inside the booking object and takes the booking id from it", () => {
    const body = { bookings: [{ ...ENVELOPE.booking, messages: [{ id: 7, source: "guest", message: "Where is the key?" }] }] };
    const [only] = extractBeds24WebhookMessages(body, RECEIVED);
    expect(only.providerBookingId).toBe("93328947");
    expect(only.sentAt).toBe(RECEIVED); // 시각이 없으면 받은 시각
  });

  it("drops messages without an id or booking, and empty bodies; never throws", () => {
    const body = {
      messages: [
        { bookingId: 1, source: "guest", message: "no id" },
        { id: 10, source: "guest", message: "no booking" },
        { id: 11, bookingId: 1, source: "guest", message: "   " },
        "not an object",
        null,
        { id: 12, bookingId: 1, source: "guest", message: "ok", time: "garbage" },
      ],
    };
    const messages = extractBeds24WebhookMessages(body, RECEIVED);
    expect(messages.map((m) => m.externalId)).toEqual(["12"]);
    expect(messages[0].sentAt).toBe(RECEIVED);
    expect(extractBeds24WebhookMessages("raw text", RECEIVED)).toEqual([]);
    expect(extractBeds24WebhookMessages(null, RECEIVED)).toEqual([]);
  });

  it("returns nothing for an empty messages array", () => {
    expect(extractBeds24WebhookMessages({ ...ENVELOPE, messages: [] }, RECEIVED)).toEqual([]);
  });

  it("maps unknown or missing source to system (never counts as a guest message)", () => {
    expect(mapBeds24Source("internalNote")).toBe("internal");
    expect(mapBeds24Source("SYSTEM")).toBe("system");
    expect(mapBeds24Source("ota-bot")).toBe("system");
    expect(mapBeds24Source(undefined)).toBe("system");
    const [m] = extractBeds24WebhookMessages({ messages: [{ id: 1, bookingId: 2, source: "weird", message: "x" }] }, RECEIVED);
    expect(m.direction).toBe("system");
    expect(m.providerSource).toBe("weird");
  });

  it("keeps one copy per message id across envelope levels, preferring the one with booking context", () => {
    const body = [
      { messages: [{ id: 5001, bookingId: 93328947, source: "guest", message: "dup" }] },
      ENVELOPE,
    ];
    const messages = extractBeds24WebhookMessages(body, RECEIVED);
    expect(messages.filter((m) => m.externalId === "5001")).toHaveLength(1);
    expect(messages.find((m) => m.externalId === "5001")?.booking).not.toBeNull();
  });

  it("records attachments without keeping inline data", () => {
    const [m] = extractBeds24WebhookMessages(
      { messages: [{ id: 1, bookingId: 2, source: "guest", message: "", attachment: "aGVsbG8=", attachmentName: "a.jpg", attachmentMimeType: "image/jpeg" }] },
      RECEIVED,
    );
    expect(m.attachments).toEqual([{ name: "a.jpg", mimeType: "image/jpeg", url: null, inline: true }]);
  });

  it("reads timezone-less times as UTC and flags them (V1 unverified)", () => {
    expect(parseBeds24TimeDetailed("2026-11-12 02:10:00")).toEqual({ iso: "2026-11-12T02:10:00.000Z", assumedUtc: true });
    expect(parseBeds24TimeDetailed("2026-11-12T02:10:00Z")).toEqual({ iso: "2026-11-12T02:10:00.000Z", assumedUtc: false });
    const [flagged, explicit] = extractBeds24WebhookMessages(ENVELOPE, RECEIVED);
    expect(flagged.timeAssumedUtc).toBe(true);
    expect(explicit.timeAssumedUtc).toBe(false);
  });

  it("parses Beds24 times defensively", () => {
    expect(parseBeds24Time("2026-11-12 02:10:00")).toBe("2026-11-12T02:10:00.000Z");
    expect(parseBeds24Time("2026-11-12T11:10:00+09:00")).toBe("2026-11-12T02:10:00.000Z");
    expect(parseBeds24Time(1_762_913_400)).toBe(new Date(1_762_913_400_000).toISOString());
    expect(parseBeds24Time("")).toBeNull();
    expect(parseBeds24Time({})).toBeNull();
  });

  it("classifies channels, treating Beds24 booking-page bookings as direct", () => {
    expect(classifyGuestChannel({ channel: "booking" })).toBe("booking");
    expect(classifyGuestChannel({ referer: "Booking.com" })).toBe("booking");
    expect(classifyGuestChannel({ referer: "Booking Page" })).toBe("direct");
    expect(classifyGuestChannel({ channel: "direct" })).toBe("direct");
    expect(classifyGuestChannel({ referer: "Airbnb", apiSource: "beds24" })).toBe("airbnb");
    expect(classifyGuestChannel({})).toBeNull();
  });

  it("no longer treats loose 'beds24' / 'iframe' substrings as a channel (allow-list, V4 finalizes)", () => {
    expect(classifyGuestChannel({ apiSource: "beds24" })).toBe("other");
    expect(classifyGuestChannel({ referer: "iframe widget" })).toBe("other");
    expect(classifyGuestChannel({ referer: "somebookingsite" })).toBe("other");
  });

  it("falls back to the reservation source when the conversation channel is unknown", () => {
    expect(resolveOutboundChannel(null, "Airbnb")).toBe("airbnb");
    expect(resolveOutboundChannel("other", "Booking.com")).toBe("booking");
    expect(resolveOutboundChannel(null, "beds24")).toBeNull();
    expect(resolveOutboundChannel("airbnb", "Booking.com")).toBe("airbnb");
  });
});

describe("planIngest — dedupe and host echo merge", () => {
  it("skips ids already stored and repeats within the batch", () => {
    const plan = planIngest({
      incoming: [message({ externalId: "1" }), message({ externalId: "2" }), message({ externalId: "2" })],
      existingExternalIds: new Set(["1"]),
      sentOutbox: [],
    });
    expect(plan.inserts.map((m) => m.externalId)).toEqual(["2"]);
    expect(plan.duplicates).toBe(2);
  });

  it("merges a host echo into the sent outbox row by external id", () => {
    const plan = planIngest({
      incoming: [message({ externalId: "900", direction: "host", body: "Sure" })],
      existingExternalIds: new Set(),
      sentOutbox: [{ id: "ob1", external_id: "900", body: "different text", sent_at: "2026-11-12T00:00:00Z" }],
    });
    expect(plan.inserts).toHaveLength(0);
    expect(plan.echoMerges).toEqual([expect.objectContaining({ outboxId: "ob1", matchedBy: "external_id" })]);
  });

  it("falls back to body + time match when the send returned no id; guest messages never merge", () => {
    const plan = planIngest({
      incoming: [
        message({ externalId: "901", direction: "host", body: "See you  at 3pm", sentAt: "2026-11-12T01:00:00Z" }),
        message({ externalId: "902", direction: "guest", body: "See you at 3pm" }),
      ],
      existingExternalIds: new Set(),
      sentOutbox: [{ id: "ob2", external_id: null, body: "See you at 3pm", sent_at: "2026-11-12T00:59:00Z" }],
    });
    expect(plan.echoMerges).toEqual([expect.objectContaining({ outboxId: "ob2", matchedBy: "body" })]);
    expect(plan.inserts.map((m) => m.externalId)).toEqual(["902"]);
  });

  it("reports already-stored unread messages that the channel now says are read", () => {
    const plan = planIngest({
      incoming: [message({ externalId: "1", read: true }), message({ externalId: "2", read: true })],
      existingExternalIds: new Set(["1", "2"]),
      existingUnreadExternalIds: new Set(["1"]),
      sentOutbox: [],
    });
    expect(plan.markReadExternalIds).toEqual(["1"]);
  });

  it("merges echoes into outbox rows still sending / uncertain without sent_at (race with the worker)", () => {
    const plan = planIngest({
      incoming: [message({ externalId: "950", direction: "host", body: "On my way", sentAt: "2026-11-12T01:00:00Z" })],
      existingExternalIds: new Set(),
      sentOutbox: [{ id: "ob9", status: "uncertain", external_id: null, body: "On my way", sent_at: null, created_at: "2026-11-12T00:58:00Z" }],
    });
    expect(plan.echoMerges).toEqual([expect.objectContaining({ outboxId: "ob9", matchedBy: "body" })]);
  });

  it("does not body-match an old outbox row outside the window", () => {
    const plan = planIngest({
      incoming: [message({ externalId: "903", direction: "host", body: "ok", sentAt: "2026-11-12T00:00:00Z" })],
      existingExternalIds: new Set(),
      sentOutbox: [{ id: "ob3", external_id: null, body: "ok", sent_at: "2026-11-09T00:00:00Z" }],
    });
    expect(plan.echoMerges).toHaveLength(0);
    expect(plan.inserts).toHaveLength(1);
  });
});

describe("conversation state (mirror of guest_conversation_apply_messages)", () => {
  const base: ConversationStateFields = {
    status: "done",
    snooze_until: null,
    last_guest_at: null,
    last_reply_at: null,
    last_message_at: null,
  };
  const now = new Date("2026-11-12T03:00:00Z");
  const p = (partial: Partial<ApplyMessagesParams>): ApplyMessagesParams => ({
    guestAt: null,
    unreadGuestAt: null,
    replyAt: null,
    messageAt: null,
    ...partial,
  });

  it("a new unread guest message sets awaiting", () => {
    const next = nextConversationState(base, p({ guestAt: "2026-11-12T02:00:00Z", unreadGuestAt: "2026-11-12T02:00:00Z" }), now);
    expect(next).toMatchObject({ status: "awaiting", last_guest_at: "2026-11-12T02:00:00Z" });
  });

  it("an active snooze stays snoozed; an expired snooze goes back to awaiting", () => {
    const guest = p({ guestAt: "2026-11-12T02:00:00Z", unreadGuestAt: "2026-11-12T02:00:00Z" });
    const snoozed = { ...base, status: "snoozed" as const, snooze_until: "2026-11-12T05:00:00Z" };
    expect(nextConversationState(snoozed, guest, now).status).toBe("snoozed");
    const expired = { ...snoozed, snooze_until: "2026-11-12T01:00:00Z" };
    expect(nextConversationState(expired, guest, now)).toMatchObject({ status: "awaiting", snooze_until: null });
  });

  it("a reply to an expired snooze closes it (shown as awaiting); an active snooze stays snoozed", () => {
    const reply = p({ replyAt: "2026-11-12T03:00:00Z", messageAt: "2026-11-12T03:00:00Z" });
    const expired = { ...base, status: "snoozed" as const, snooze_until: "2026-11-12T01:00:00Z", last_guest_at: "2026-11-12T02:00:00Z" };
    expect(nextConversationState(expired, reply, now)).toMatchObject({ status: "done", snooze_until: null });
    const active = { ...expired, snooze_until: "2026-11-12T05:00:00Z" };
    expect(nextConversationState(active, reply, now)).toMatchObject({ status: "snoozed", snooze_until: "2026-11-12T05:00:00Z" });
  });

  it("a host reply after the last guest message closes awaiting; internal notes do not", () => {
    const waiting = { ...base, status: "awaiting" as const, last_guest_at: "2026-11-12T02:00:00Z" };
    expect(nextConversationState(waiting, p({ messageAt: "2026-11-12T02:30:00Z" }), now).status).toBe("awaiting");
    const replied = nextConversationState(waiting, p({ replyAt: "2026-11-12T02:30:00Z" }), now);
    expect(replied).toMatchObject({ status: "done", last_reply_at: "2026-11-12T02:30:00Z" });
  });

  it("a staff 'done' is not reverted by the same or older guest message arriving again (full history webhooks)", () => {
    const staffDone = { ...base, status: "done" as const, last_guest_at: "2026-11-12T02:00:00Z" };
    const again = p({ guestAt: "2026-11-12T02:00:00Z", unreadGuestAt: "2026-11-12T02:00:00Z" });
    expect(nextConversationState(staffDone, again, now).status).toBe("done");
    const newer = p({ guestAt: "2026-11-12T02:40:00Z", unreadGuestAt: "2026-11-12T02:40:00Z" });
    expect(nextConversationState(staffDone, newer, now).status).toBe("awaiting");
  });

  it("never moves timestamps backwards", () => {
    const current = { ...base, last_guest_at: "2026-11-12T02:00:00Z", last_reply_at: "2026-11-12T02:10:00Z", last_message_at: "2026-11-12T02:10:00Z" };
    const next = nextConversationState(current, p({ guestAt: "2026-11-11T00:00:00Z", replyAt: "2026-11-11T00:00:00Z", messageAt: "2026-11-11T00:00:00Z" }), now);
    expect(next).toMatchObject({ last_guest_at: "2026-11-12T02:00:00Z", last_reply_at: "2026-11-12T02:10:00Z", last_message_at: "2026-11-12T02:10:00Z" });
  });

  it("an older guest message arriving late (reconcile) does not reopen a replied conversation", () => {
    const replied = { ...base, last_guest_at: "2026-11-12T01:00:00Z", last_reply_at: "2026-11-12T02:00:00Z" };
    expect(nextConversationState(replied, p({ guestAt: "2026-11-12T01:30:00Z", unreadGuestAt: "2026-11-12T01:30:00Z" }), now).status).toBe("done");
  });
});

describe("summarizeAddedMessages — first webhook flood", () => {
  const now = new Date("2026-11-12T03:00:00Z");

  it("guest messages already read in Beds24 do not create waiting", () => {
    const params = summarizeAddedMessages(
      [{ direction: "guest", sentAt: "2026-11-12T02:00:00Z", read: true }],
      { isNewConversation: false, now },
    );
    expect(params).toEqual({ guestAt: "2026-11-12T02:00:00Z", unreadGuestAt: null, replyAt: null, messageAt: "2026-11-12T02:00:00Z" });
  });

  it("a new conversation whose newest unread guest message is older than 48h stays done", () => {
    const old = [{ direction: "guest" as const, sentAt: "2026-11-09T00:00:00Z", read: false }];
    expect(summarizeAddedMessages(old, { isNewConversation: true, now }).unreadGuestAt).toBeNull();
    // 이미 있던 대화라면 옛 메시지라도 그대로 넘긴다(DB 함수가 「새」 것인지 판정)
    expect(summarizeAddedMessages(old, { isNewConversation: false, now }).unreadGuestAt).toBe("2026-11-09T00:00:00Z");
    const recent = [{ direction: "guest" as const, sentAt: "2026-11-11T12:00:00Z", read: false }];
    expect(summarizeAddedMessages(recent, { isNewConversation: true, now }).unreadGuestAt).toBe("2026-11-11T12:00:00Z");
  });

  it("system lines alone do not move last_message_at", () => {
    const params = summarizeAddedMessages(
      [{ direction: "system", sentAt: "2026-11-12T02:40:00Z", read: false }],
      { isNewConversation: false, now },
    );
    expect(params).toEqual({ guestAt: null, unreadGuestAt: null, replyAt: null, messageAt: null });
  });

  it("guest + system mix: messageAt is the guest time", () => {
    const params = summarizeAddedMessages(
      [
        { direction: "guest", sentAt: "2026-11-12T02:00:00Z", read: false },
        { direction: "system", sentAt: "2026-11-12T02:40:00Z", read: false },
      ],
      { isNewConversation: false, now },
    );
    expect(params.messageAt).toBe("2026-11-12T02:00:00Z");
  });

  it("internal notes do not move last_message_at", () => {
    const params = summarizeAddedMessages(
      [
        { direction: "host", sentAt: "2026-11-12T02:10:00Z", read: true },
        { direction: "internal", sentAt: "2026-11-12T02:30:00Z", read: false },
      ],
      { isNewConversation: false, now },
    );
    expect(params.messageAt).toBe("2026-11-12T02:10:00Z");
    expect(params.replyAt).toBe("2026-11-12T02:10:00Z");
  });
});

function row(partial: Partial<OutboxRow> & { id: string }): OutboxRow {
  return {
    kind: "reply",
    status: "queued",
    attempts: 0,
    next_try_at: "2026-11-12T00:00:00Z",
    created_at: "2026-11-12T00:00:00Z",
    body: "hello",
    provider_booking_id: "123",
    channel: "airbnb",
    ...partial,
  };
}

function fakeAdapter(outcome: (items: OutboundItem[]) => SendOutcome) {
  const calls: OutboundItem[][] = [];
  const adapter: Pick<GuestMessageChannelAdapter, "send"> = {
    send: async (items) => {
      calls.push(items);
      return outcome(items);
    },
  };
  return { adapter, calls };
}

const okOutcome = (remaining: number | null = 90) => (items: OutboundItem[]): SendOutcome => ({
  kind: "sent",
  items: items.map((item) => ({ outboxId: item.outboxId, ok: true, externalId: `x-${item.outboxId}` })),
  credit: { remaining, resetsAt: null, requestCost: 1 },
});

describe("processOutboxBatch", () => {
  const now = new Date("2026-11-12T03:00:00Z");
  const unknownCredit = { remaining: null, resetsAt: null, requestCost: null };

  it("sends staff replies before auto messages, skipping rows not yet due", async () => {
    const { adapter, calls } = fakeAdapter(okOutcome());
    const result = await processOutboxBatch({
      rows: [
        row({ id: "a1", kind: "auto", created_at: "2026-11-11T00:00:00Z" }),
        row({ id: "r1", kind: "reply", created_at: "2026-11-12T01:00:00Z" }),
        row({ id: "r2", kind: "reply", next_try_at: "2026-11-12T04:00:00Z" }),
      ],
      adapter,
      creditReserve: 20,
      credit: unknownCredit,
      now,
    });
    expect(calls.map((c) => c.map((i) => i.outboxId))).toEqual([["r1"], ["a1"]]);
    expect(result.updates.map((u) => [u.id, u.status, u.external_id])).toEqual([
      ["r1", "sent", "x-r1"],
      ["a1", "sent", "x-a1"],
    ]);
  });

  it("holds auto messages below the credit reserve but still sends staff replies", async () => {
    const { adapter, calls } = fakeAdapter(okOutcome(15));
    const result = await processOutboxBatch({
      rows: [row({ id: "r1" }), row({ id: "a1", kind: "auto" })],
      adapter,
      creditReserve: 20,
      credit: { remaining: 25, resetsAt: now.getTime() + 120_000, requestCost: 1 },
      now,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0][0].outboxId).toBe("r1");
    expect(result.stoppedReason).toBe("credit_reserve");
    expect(result.deferredIds).toEqual(["a1"]);
  });

  it("estimates auto batch cost per item and never uses a reserve below the account low-credit line", async () => {
    // 남은 30 · 선 20 · 자동 안내 12건 → 30 − 12 < 20 이라 미룬다(건당 비용 1, 묶음 비용을 1 로 보지 않는다).
    const many = Array.from({ length: 12 }, (_, i) => row({ id: `a${i}`, kind: "auto" }));
    const first = fakeAdapter(okOutcome());
    const held = await processOutboxBatch({
      rows: many,
      adapter: first.adapter,
      creditReserve: 20,
      credit: { remaining: 30, resetsAt: now.getTime() + 60_000, requestCost: 1 },
      now,
    });
    expect(first.calls).toHaveLength(0);
    expect(held.stoppedReason).toBe("credit_reserve");
    // 설정 선이 0 이어도 계정 저크레딧 선(10)은 지킨다.
    const second = fakeAdapter(okOutcome());
    await processOutboxBatch({
      rows: [row({ id: "a1", kind: "auto" })],
      adapter: second.adapter,
      creditReserve: 0,
      credit: { remaining: 10, resetsAt: now.getTime() + 60_000, requestCost: 1 },
      now,
    });
    expect(second.calls).toHaveLength(0);
  });

  it("ignores a stale remaining-credit reading after the window reset, or with no reset time", async () => {
    const { adapter, calls } = fakeAdapter(okOutcome());
    await processOutboxBatch({
      rows: [row({ id: "a1", kind: "auto" })],
      adapter,
      creditReserve: 20,
      credit: { remaining: 3, resetsAt: now.getTime() - 1000, requestCost: 1 },
      now,
    });
    await processOutboxBatch({
      rows: [row({ id: "a2", kind: "auto" })],
      adapter,
      creditReserve: 20,
      credit: { remaining: 3, resetsAt: null, requestCost: 1 },
      now,
    });
    expect(calls).toHaveLength(2);
  });

  it("on 429 re-queues the batch after retry-after (attempts unchanged) and stops", async () => {
    const { adapter, calls } = fakeAdapter(() => ({
      kind: "rate_limited",
      retryAfterSec: 120,
      credit: { remaining: 0, resetsAt: now.getTime() + 118_000, requestCost: null },
      items: [],
    }));
    const result = await processOutboxBatch({
      rows: [row({ id: "r1", attempts: 2 }), row({ id: "a1", kind: "auto" })],
      adapter,
      creditReserve: 20,
      credit: unknownCredit,
      now,
    });
    expect(calls).toHaveLength(1);
    expect(result.stoppedReason).toBe("rate_limited");
    expect(result.updates).toEqual([
      expect.objectContaining({ id: "r1", status: "queued", attempts: 2, error_code: "rate_limited", next_try_at: "2026-11-12T03:02:00.000Z" }),
    ]);
    expect(result.deferredIds).toEqual(["a1"]);
  });

  it("does not re-send after the request went out: network error / 5xx become uncertain", async () => {
    for (const errorCode of ["request_error", "http_502"]) {
      const { adapter } = fakeAdapter(() => ({ kind: "failed", phase: "uncertain", errorCode, credit: null, items: [] }));
      const result = await processOutboxBatch({ rows: [row({ id: "r1", attempts: 0 })], adapter, creditReserve: 20, credit: unknownCredit, now });
      expect(result.updates).toEqual([expect.objectContaining({ id: "r1", status: "uncertain", attempts: 1, error_code: errorCode })]);
    }
  });

  it("a row missing from a 2xx response is uncertain, not sent", async () => {
    const { adapter } = fakeAdapter((items) => ({
      kind: "sent",
      items: [{ outboxId: items[0].outboxId, ok: false, reason: "uncertain" }],
      credit: unknownCredit,
    }));
    const result = await processOutboxBatch({ rows: [row({ id: "r1" })], adapter, creditReserve: 20, credit: unknownCredit, now });
    expect(result.updates).toEqual([expect.objectContaining({ id: "r1", status: "uncertain" })]);
  });

  it("pre-send failures (env / token) re-queue with the attempt count unchanged and stop the round", async () => {
    const { adapter, calls } = fakeAdapter(() => ({ kind: "failed", phase: "pre_send", errorCode: "guest-messages:missing-token", credit: null, items: [] }));
    const result = await processOutboxBatch({
      rows: [row({ id: "r1", attempts: 3 }), row({ id: "a1", kind: "auto" })],
      adapter,
      creditReserve: 20,
      credit: unknownCredit,
      now,
    });
    expect(calls).toHaveLength(1);
    expect(result.updates).toEqual([
      expect.objectContaining({ id: "r1", status: "queued", attempts: 3, next_try_at: "2026-11-12T03:05:00.000Z" }),
    ]);
    expect(result.stoppedReason).toBe("pre_send");
    expect(result.deferredIds).toEqual(["a1"]);
  });

  it("pre-send failures stop re-queuing once the row is older than the age cap — fails with the token reason (2026-12-03)", async () => {
    const { adapter } = fakeAdapter(() => ({ kind: "failed", phase: "pre_send", errorCode: "token_http_401", credit: null, items: [] }));
    const old = new Date(now.getTime() - OUTBOX_PRE_SEND_MAX_AGE_MS).toISOString();
    const result = await processOutboxBatch({
      rows: [row({ id: "r1", attempts: 1, created_at: old })],
      adapter,
      creditReserve: 20,
      credit: unknownCredit,
      now,
    });
    expect(result.updates).toEqual([
      expect.objectContaining({ id: "r1", status: "failed", attempts: 1, error_code: "token_http_401" }),
    ]);
  });

  it("pre-send failures never use up the photo-download tries (attempts) — a young row keeps re-queuing", async () => {
    const { adapter } = fakeAdapter(() => ({ kind: "failed", phase: "pre_send", errorCode: "token_http_401", credit: null, items: [] }));
    const result = await processOutboxBatch({ rows: [row({ id: "r1", attempts: 2 })], adapter, creditReserve: 20, credit: unknownCredit, now });
    expect(result.updates).toEqual([expect.objectContaining({ id: "r1", status: "queued", attempts: 2, error_code: "token_http_401" })]);
  });

  it("a 4xx rejection fails without retry", async () => {
    const { adapter } = fakeAdapter(() => ({ kind: "failed", phase: "rejected", errorCode: "http_400", credit: null, items: [] }));
    const result = await processOutboxBatch({ rows: [row({ id: "r1" })], adapter, creditReserve: 20, credit: unknownCredit, now });
    expect(result.updates).toEqual([expect.objectContaining({ id: "r1", status: "failed", error_code: "http_400" })]);
  });

  it("direct and unknown-channel bookings are refused by the Beds24 adapter without calling Beds24", async () => {
    const fetchImpl = vi.fn();
    const adapter = createBeds24GuestMessageAdapter({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      resolveToken: async () => ({ ok: true, token: "t" }),
      baseUrl: "https://beds24.test/api/v2",
      gate: async () => ({ blocked: false }),
    });
    const result = await processOutboxBatch({
      rows: [row({ id: "d1", channel: "direct" }), row({ id: "u1", channel: null }), row({ id: "o1", channel: "other" })],
      adapter,
      creditReserve: 20,
      credit: unknownCredit,
      now,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.updates.map((u) => [u.id, u.status, u.error_code])).toEqual([
      ["d1", "failed", "direct_booking"],
      ["u1", "failed", "unknown_channel"],
      ["o1", "failed", "unknown_channel"],
    ]);
  });
});

describe("credit helpers", () => {
  const nowMs = Date.parse("2026-11-12T03:00:00Z");
  it("known remaining is null when the reset time is unknown or past", () => {
    expect(knownRemainingCredit({ remaining: 50, resetsAt: nowMs + 1, requestCost: 1 }, nowMs)).toBe(50);
    expect(knownRemainingCredit({ remaining: 50, resetsAt: null, requestCost: 1 }, nowMs)).toBeNull();
    expect(knownRemainingCredit({ remaining: 50, resetsAt: nowMs, requestCost: 1 }, nowMs)).toBeNull();
    expect(knownRemainingCredit(null, nowMs)).toBeNull();
  });
  it("reserve and cost estimates", () => {
    expect(effectiveCreditReserve(20)).toBe(20);
    expect(effectiveCreditReserve(3)).toBe(10);
    expect(estimateBatchCost(5, null)).toBe(5);
    expect(estimateBatchCost(5, 2)).toBe(10);
    expect(estimateBatchCost(0, null)).toBe(1);
  });
  it("only allow-listed OTA channels may be sent to", () => {
    expect(outboundChannelRefusal("airbnb")).toBeNull();
    expect(outboundChannelRefusal("booking")).toBeNull();
    expect(outboundChannelRefusal("direct")).toBe("direct_booking");
    expect(outboundChannelRefusal(null)).toBe("unknown_channel");
    expect(outboundChannelRefusal("other")).toBe("unknown_channel");
  });
});

describe("Beds24 adapter send / markRead", () => {
  const nowMs = Date.parse("2026-11-12T03:00:00Z");
  const open = async () => ({ blocked: false as const });

  function response(status: number, json: unknown, headers: Record<string, string> = {}) {
    return new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json", ...headers } });
  }

  function adapterWith(fetchImpl: unknown, extra: Partial<Parameters<typeof createBeds24GuestMessageAdapter>[0]> = {}) {
    return createBeds24GuestMessageAdapter({
      fetchImpl: fetchImpl as typeof fetch,
      resolveToken: async () => ({ ok: true, token: "t" }),
      baseUrl: "https://beds24.test/api/v2/",
      now: () => nowMs,
      gate: open,
      ...extra,
    });
  }

  it("posts one array, reads new ids, marks missing rows uncertain and records credit headers", async () => {
    const onCredit = vi.fn();
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body))).toEqual([
        { bookingId: 111, message: "a" },
        { bookingId: 222, message: "b" },
        { bookingId: 333, message: "c" },
      ]);
      return response(200, [{ success: true, new: { id: 9001 } }, { success: false, errors: [{ message: "not allowed" }] }], {
        "x-five-min-limit-remaining": "88",
        "x-five-min-limit-resets-in": "200",
        "x-request-cost": "1",
      });
    });
    const outcome = await adapterWith(fetchImpl, { onCredit }).send([
      { outboxId: "o1", providerBookingId: "111", body: "a", channel: "airbnb" },
      { outboxId: "o2", providerBookingId: "222", body: "b", channel: "booking" },
      { outboxId: "o3", providerBookingId: "333", body: "c", channel: "expedia" },
    ]);
    expect(fetchImpl.mock.calls[0][0]).toBe("https://beds24.test/api/v2/bookings/messages");
    expect(outcome.kind).toBe("sent");
    expect(outcome.items).toEqual([
      { outboxId: "o1", ok: true, externalId: "9001" },
      { outboxId: "o2", ok: false, reason: "provider_rejected", detail: "not allowed" },
      { outboxId: "o3", ok: false, reason: "uncertain" },
    ]);
    expect(onCredit).toHaveBeenCalledWith({ remaining: 88, resetsAt: nowMs + 200_000, requestCost: 1 });
  });

  it("network errors and 5xx after sending are uncertain; 4xx is rejected", async () => {
    const thrown = await adapterWith(async () => {
      throw new Error("socket hang up");
    }).send([{ outboxId: "o1", providerBookingId: "111", body: "a", channel: "airbnb" }]);
    expect(thrown).toMatchObject({ kind: "failed", phase: "uncertain", errorCode: "request_error" });
    const fiveHundred = await adapterWith(async () => response(503, {})).send([{ outboxId: "o1", providerBookingId: "111", body: "a", channel: "airbnb" }]);
    expect(fiveHundred).toMatchObject({ kind: "failed", phase: "uncertain", errorCode: "http_503" });
    const bad = await adapterWith(async () => response(400, {})).send([{ outboxId: "o1", providerBookingId: "111", body: "a", channel: "airbnb" }]);
    expect(bad).toMatchObject({ kind: "failed", phase: "rejected", errorCode: "http_400" });
  });

  it("401 / 403: clears the token cache and retries once with a fresh token (2026-12-03)", async () => {
    const tokens = ["old", "new"];
    const invalidateToken = vi.fn();
    const seen: string[] = [];
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const token = String((init?.headers as Record<string, string>).token);
      seen.push(token);
      return token === "old" ? response(401, { error: "Token is invalid" }) : response(200, [{ success: true, new: { id: 77 } }]);
    });
    const adapter = adapterWith(fetchImpl, { resolveToken: async () => ({ ok: true, token: tokens.shift() ?? "new" }), invalidateToken });
    const outcome = await adapter.send([{ outboxId: "o1", providerBookingId: "111", body: "a", channel: "airbnb" }]);
    expect(seen).toEqual(["old", "new"]);
    expect(invalidateToken).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({ kind: "sent", items: [{ outboxId: "o1", ok: true, externalId: "77" }] });
  });

  it("401 twice is pre_send (nothing was processed) — never rejected, never retried a third time", async () => {
    const invalidateToken = vi.fn();
    const fetchImpl = vi.fn(async () => response(401, { error: "denied" }));
    let issued = 0;
    const adapter = adapterWith(fetchImpl, { invalidateToken, resolveToken: async () => ({ ok: true, token: `t${++issued}` }) });
    const send = await adapter.send([{ outboxId: "o1", providerBookingId: "111", body: "a", channel: "airbnb" }]);
    expect(send).toMatchObject({ kind: "failed", phase: "pre_send", errorCode: "token_http_401" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const read = await adapter.markRead(["5001"]);
    expect(read).toMatchObject({ kind: "failed", errorCode: "token_http_401" });
    expect(invalidateToken).toHaveBeenCalledTimes(2);
  });

  it("403 is not retried with a new token (scope / permission) — rejected like other 4xx", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const invalidateToken = vi.fn();
    const fetchImpl = vi.fn(async () => response(403, { error: "no access to property" }));
    const send = await adapterWith(fetchImpl, { invalidateToken }).send([{ outboxId: "o1", providerBookingId: "111", body: "a", channel: "airbnb" }]);
    expect(send).toMatchObject({ kind: "failed", phase: "rejected", errorCode: "http_403" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(invalidateToken).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("401 with a fixed token (refresh gives the same token) is pre_send at once — no second POST", async () => {
    const invalidateToken = vi.fn();
    const fetchImpl = vi.fn(async () => response(401, { error: "denied" }));
    const outcome = await adapterWith(fetchImpl, { invalidateToken }).send([{ outboxId: "o1", providerBookingId: "111", body: "a", channel: "airbnb" }]);
    expect(outcome).toMatchObject({ kind: "failed", phase: "pre_send", errorCode: "token_http_401" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(invalidateToken).toHaveBeenCalledTimes(1);
  });

  it("first POST also gets only the time left after the token lookup — one send stays inside the 20s window", async () => {
    let clock = nowMs;
    const timeouts: number[] = [];
    const real = AbortSignal.timeout.bind(AbortSignal);
    const spy = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => {
      timeouts.push(ms);
      return real(ms);
    });
    const fetchImpl = vi.fn(async () => response(200, [{ success: true, new: { id: 77 } }]));
    await adapterWith(fetchImpl, {
      now: () => clock,
      resolveToken: async () => {
        clock += 4_000;
        return { ok: true, token: "t" };
      },
    }).send([{ outboxId: "o1", providerBookingId: "111", body: "a", channel: "airbnb" }]);
    spy.mockRestore();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(timeouts).toEqual([BEDS24_SEND_TIMEOUT_MS - 4_000]);
  });
  it("401 retry stays inside one POST time limit — late 401 is pre_send, the retry POST gets only the time left", async () => {
    let clock = nowMs;
    const tokens = ["old", "new"];
    const signals: Array<AbortSignal | null | undefined> = [];
    const slow = vi.fn(async () => {
      clock += BEDS24_SEND_TIMEOUT_MS - 1_000;
      return response(401, {});
    });
    const late = await adapterWith(slow, { now: () => clock, resolveToken: async () => ({ ok: true, token: tokens.shift() ?? "new" }) }).send([
      { outboxId: "o1", providerBookingId: "111", body: "a", channel: "airbnb" },
    ]);
    expect(late).toMatchObject({ kind: "failed", phase: "pre_send", errorCode: "token_http_401" });
    expect(slow).toHaveBeenCalledTimes(1);

    clock = nowMs;
    const again = ["old", "new"];
    const quick = vi.fn(async (_url: string, init?: RequestInit) => {
      signals.push(init?.signal);
      clock += 2_000;
      return String((init?.headers as Record<string, string>).token) === "old" ? response(401, {}) : response(200, [{ success: true, new: { id: 5 } }]);
    });
    const ok = await adapterWith(quick, { now: () => clock, resolveToken: async () => ({ ok: true, token: again.shift() ?? "new" }) }).send([
      { outboxId: "o1", providerBookingId: "111", body: "a", channel: "airbnb" },
    ]);
    expect(ok).toMatchObject({ kind: "sent" });
    expect(quick).toHaveBeenCalledTimes(2);
    expect(signals.every((signal) => signal instanceof AbortSignal)).toBe(true);
  });

  it("400 stays rejected and the Beds24 reason is logged (no token)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => response(400, { success: false, error: "bookingId not found" }));
    const outcome = await adapterWith(fetchImpl).send([{ outboxId: "o1", providerBookingId: "111", body: "a", channel: "airbnb" }]);
    expect(outcome).toMatchObject({ kind: "failed", phase: "rejected", errorCode: "http_400" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("[guest-messages/beds24] send rejected", { status: 400, detail: "bookingId not found" });
    warn.mockRestore();
  });

  it("429 returns retry-after from resets-in and triggers the account cooldown", async () => {
    const onRateLimited = vi.fn();
    const adapter = adapterWith(
      async () =>
        response(429, { error: "Usage limit exceeded in last 5 minutes" }, {
          "x-five-min-limit-remaining": "0",
          "x-five-min-limit-resets-in": "40",
        }),
      { onRateLimited },
    );
    const send = await adapter.send([{ outboxId: "o1", providerBookingId: "111", body: "a", channel: "booking" }]);
    expect(send).toMatchObject({ kind: "rate_limited", retryAfterSec: 42 });
    expect(onRateLimited).toHaveBeenCalledWith(40);
    const read = await adapter.markRead(["5001"]);
    expect(read).toMatchObject({ kind: "rate_limited", retryAfterSec: 42 });
  });

  it("does not call Beds24 while paused or cooling down (gate)", async () => {
    const fetchImpl = vi.fn();
    const adapter = adapterWith(fetchImpl, { gate: async () => ({ blocked: true, retryAfterSec: 90, reason: "cooldown" }) });
    const send = await adapter.send([{ outboxId: "o1", providerBookingId: "111", body: "a", channel: "airbnb" }]);
    expect(send).toMatchObject({ kind: "rate_limited", retryAfterSec: 90 });
    expect(await adapter.markRead(["1"])).toMatchObject({ kind: "rate_limited", retryAfterSec: 90 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fails before sending without a token and never calls Beds24", async () => {
    const fetchImpl = vi.fn();
    const outcome = await adapterWith(fetchImpl, {
      resolveToken: async () => ({ ok: false, skipped: "guest-messages:missing-token" }),
    }).send([{ outboxId: "o1", providerBookingId: "111", body: "a", channel: "airbnb" }]);
    expect(outcome).toMatchObject({ kind: "failed", phase: "pre_send", errorCode: "guest-messages:missing-token" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("organization routing", () => {
  const A = "org-a";
  const B = "org-b";
  it("message organization only from a mapping to exactly one org — never the server default (2026-12-03)", () => {
    expect(decideMessageOrganization([A])).toEqual({ organizationId: A });
    expect(decideMessageOrganization([A, A])).toEqual({ organizationId: A });
    expect(decideMessageOrganization([])).toEqual({ organizationId: null });
    expect(decideMessageOrganization([A, B])).toEqual({ organizationId: null });
  });
  it("reconcile: mapping wins, an existing conversation in another org is a mismatch (skipped), no default fallback", () => {
    expect(decideReconcileOrganization({ mapped: [A], existing: [A] })).toEqual({ organizationId: A, mismatch: false });
    expect(decideReconcileOrganization({ mapped: [A], existing: [B] })).toEqual({ organizationId: null, mismatch: true });
    expect(decideReconcileOrganization({ mapped: [], existing: [B] })).toEqual({ organizationId: B, mismatch: false });
    expect(decideReconcileOrganization({ mapped: [], existing: [A, B] })).toMatchObject({ organizationId: null, mismatch: true });
    expect(decideReconcileOrganization({ mapped: [], existing: [] })).toEqual({ organizationId: null, mismatch: false });
    expect(decideReconcileOrganization({ mapped: [A, B], existing: [] })).toEqual({ organizationId: null, mismatch: false });
  });
});

describe("computeWaiting — 손님이 기다린 시간", () => {
  const conv = {
    status: "awaiting" as const,
    snooze_until: null,
    last_guest_at: "2026-11-12T01:00:00Z", // 도쿄 10:00
    last_reply_at: null,
  };
  const at = (minutes: number) => new Date(Date.parse(conv.last_guest_at) + minutes * 60_000);

  it("손님 말부터 지금까지 분", () => {
    expect(computeWaiting(conv, at(10))).toEqual({ waitingMinutes: 10 });
    expect(computeWaiting(conv, new Date("2026-11-12T01:00:59Z"))).toEqual({ waitingMinutes: 0 });
  });

  it("59분은 보통 · 60분부터 빨강(경계)", () => {
    expect(isLongWait(computeWaiting(conv, at(59)).waitingMinutes)).toBe(false);
    expect(isLongWait(computeWaiting(conv, at(60)).waitingMinutes)).toBe(true);
  });

  it("하루 넘게 기다려도 그대로 센다 · 밤에도 센다", () => {
    expect(computeWaiting(conv, at(24 * 60 + 5)).waitingMinutes).toBe(1445);
    // 도쿄 22:00 → 다음 날 08:00 = 600분, 밤을 빼지 않는다
    const night = { ...conv, last_guest_at: "2026-11-12T13:00:00Z" };
    expect(computeWaiting(night, new Date("2026-11-12T23:00:00Z")).waitingMinutes).toBe(600);
  });

  it("마지막이 우리 답장(host)이면 0 — 답장 시각이 손님 말과 같아도", () => {
    expect(computeWaiting({ ...conv, last_reply_at: "2026-11-12T01:10:00Z" }, at(120)).waitingMinutes).toBe(0);
    expect(computeWaiting({ ...conv, last_reply_at: conv.last_guest_at }, at(120)).waitingMinutes).toBe(0);
    // 답장 뒤에 손님이 또 말하면 다시 센다
    expect(computeWaiting({ ...conv, last_reply_at: "2026-11-12T00:00:00Z" }, at(30)).waitingMinutes).toBe(30);
  });

  it("처리 끝이면 0 · 손님 말이 없으면 0", () => {
    expect(computeWaiting({ ...conv, status: "done" }, at(500)).waitingMinutes).toBe(0);
    expect(computeWaiting({ ...conv, last_guest_at: null }, at(500)).waitingMinutes).toBe(0);
  });

  it("나중에가 안 끝났으면 0 · 끝났으면 손님 말부터 센다", () => {
    const now = at(120);
    expect(computeWaiting({ ...conv, status: "snoozed", snooze_until: "2026-11-12T04:00:00Z" }, now).waitingMinutes).toBe(0);
    expect(computeWaiting({ ...conv, status: "snoozed", snooze_until: "2026-11-12T02:30:00Z" }, now).waitingMinutes).toBe(120);
  });

  it("예약 분류는 UTC 날짜가 아니라 도쿄 날짜", () => {
    const booking = { booking_status: "confirmed", check_in_date: "2026-11-20", check_out_date: "2026-11-23" };
    // 2026-11-19T15:30Z = 도쿄 11-20 00:30 → 숙박 중(UTC 날짜로는 아직 19일)
    expect(bookingStateCategory(booking, new Date("2026-11-19T15:30:00Z"))).toBe("staying");
    expect(bookingStateCategory(booking, new Date("2026-11-19T14:30:00Z"))).toBe("other");
    expect(bookingStateCategory(booking, new Date("2026-11-23T00:30:00Z"))).toBe("other");
    expect(bookingStateCategory({ ...booking, booking_status: "inquiry" }, new Date())).toBe("inquiry");
  });
});

describe("waitingText · waitBadge — 문구와 색", () => {
  it("한국어 단계", () => {
    const copy = getDictionary("ko").guestMessages;
    expect(waitingText(10, copy)).toBe("10분째 대기");
    expect(waitingText(80, copy)).toBe("1시간 20분째 대기");
    expect(waitingText(120, copy)).toBe("2시간째 대기");
    expect(waitingText(24 * 60, copy)).toBe("1일 넘게 대기");
    expect(waitingText(3 * 24 * 60 + 30, copy)).toBe("3일 넘게 대기");
  });

  it("일본어 · 영어에도 같은 단계가 있다", () => {
    const ja = getDictionary("ja").guestMessages;
    const en = getDictionary("en").guestMessages;
    expect(waitingText(80, ja)).toBe("1時間20分待機中");
    expect(waitingText(24 * 60, ja)).toBe("1日以上待機中");
    expect(waitingText(80, en)).toBe("Waiting 1h 20m");
    expect(waitingText(2 * 24 * 60, en)).toBe("Waiting 2+ days");
  });

  const GUEST_AT = "2026-11-12T01:00:00Z";
  const live = (patch: Record<string, unknown> = {}) =>
    ({ status: "awaiting", state: "awaiting", snoozeUntil: null, lastGuestAt: GUEST_AT, lastReplyAt: null, ...patch }) as never;
  const after = (minutes: number) => new Date(Date.parse(GUEST_AT) + minutes * 60_000);

  it("59분은 muted · 60분은 urgent 하나뿐(굵게 단계 없음)", () => {
    const copy = getDictionary("ko").guestMessages;
    expect(waitBadge(live(), copy, "ko", after(59)).tone).toBe("muted");
    expect(waitBadge(live(), copy, "ko", after(60))).toEqual({ text: "1시간째 대기", tone: "urgent" });
  });

  it("같은 줄이어도 시간이 흐르면 숫자 · 색이 바뀐다(50분 → 70분)", () => {
    const copy = getDictionary("ko").guestMessages;
    const row = live();
    expect(waitBadge(row, copy, "ko", after(50))).toEqual({ text: "50분째 대기", tone: "muted" });
    expect(waitBadge(row, copy, "ko", after(70))).toEqual({ text: "1시간 10분째 대기", tone: "urgent" });
  });

  it("나중에 시각이 지나면 지금 시각 기준으로 대기로 바뀐다", () => {
    const copy = getDictionary("ko").guestMessages;
    const row = live({ status: "snoozed", state: "snoozed", snoozeUntil: after(30).toISOString() });
    expect(liveRowState(row, after(10))).toBe("snoozed");
    expect(liveRowState(row, after(31))).toBe("awaiting");
    expect(waitBadge(row, copy, "ko", after(90))).toEqual({ text: "1시간 30분째 대기", tone: "urgent" });
  });

  it("기다린 시간이 0이면 글자를 그리지 않는다(우리가 답한 뒤 · 1분 안)", () => {
    const copy = getDictionary("ko").guestMessages;
    expect(waitBadge(live({ lastReplyAt: after(5).toISOString() }), copy, "ko", after(20)).text).toBe("");
    expect(waitBadge(live(), copy, "ko", after(0)).text).toBe("");
  });

  it("처리 끝은 기존 표시 그대로 — 대기 시간 없음", () => {
    const copy = getDictionary("ko").guestMessages;
    const badge = waitBadge(live({ status: "done", state: "done" }), copy, "ko", after(300));
    expect(badge).toEqual({ text: copy.stateDone, tone: "muted" });
  });
});

describe("settings + capture flag", () => {
  it("reads settings with defaults for missing or bad values", () => {
    expect(readGuestMessageSettings(null)).toEqual(DEFAULT_GUEST_MESSAGE_SETTINGS);
    const settings = readGuestMessageSettings({ credit_reserve: 30, stall_hours: 6 });
    expect(settings).toEqual({ creditReserve: 30, stallHours: 6 });
  });

  it("captured payloads keep only attachment lengths and are size-capped", () => {
    const body = { messages: [{ id: 1, bookingId: 2, source: "guest", message: "pic", attachment: "A".repeat(500), attachmentName: "a.jpg" }] };
    const captured = prepareCapturedMessagesPayload(body) as { messages: Array<Record<string, unknown>> };
    expect(captured.messages[0].attachment).toEqual({ redactedLength: 500 });
    expect(captured.messages[0].attachmentName).toBe("a.jpg");
    expect(body.messages[0].attachment).toHaveLength(500); // 원본은 그대로
    expect(redactMessageAttachments("x")).toBe("x");
    const huge = { messages: [{ id: 1, bookingId: 2, source: "guest", message: "x".repeat(MAX_CAPTURED_MESSAGES_CHARS + 10) }] };
    expect(prepareCapturedMessagesPayload(huge)).toMatchObject({ truncated: true });
  });

  it("captures raw payloads only when the flag is 1 and messages are present", () => {
    expect(shouldCaptureWebhookMessages(ENVELOPE, "1")).toBe(true);
    expect(shouldCaptureWebhookMessages(ENVELOPE, undefined)).toBe(false);
    expect(shouldCaptureWebhookMessages(ENVELOPE, "0")).toBe(false);
    expect(shouldCaptureWebhookMessages({ ...ENVELOPE, messages: [] }, "1")).toBe(false);
    expect(shouldCaptureWebhookMessages({ booking: { id: 1 } }, "1")).toBe(false);
  });
});

describe("원문 기록 = env AND 배달에 든 회사들의 칸(PMS 0-A-1 ④)", () => {
  const ORG_A = "00000000-0000-4000-8000-00000000000a";
  const ORG_B = "00000000-0000-4000-8000-00000000000b";
  const run = (opts: { flag?: string; orgs: Record<string, string | null>; allowed: string[] }) =>
    shouldCaptureWebhookMessagesForOrgs({
      body: ENVELOPE,
      bookingPayloads: [ENVELOPE.booking, { ...ENVELOPE.booking, id: 2, propertyId: 999 }],
      flag: opts.flag ?? "1",
      resolveOrganizationId: async ({ externalPropertyId }) => opts.orgs[externalPropertyId ?? ""] ?? null,
      orgAllowsCapture: async (id) => opts.allowed.includes(id),
    });

  it("env 가 꺼져 있으면 회사 칸을 읽지 않고 끔", async () => {
    const orgAllowsCapture = vi.fn(async () => true);
    await expect(
      shouldCaptureWebhookMessagesForOrgs({
        body: ENVELOPE,
        bookingPayloads: [ENVELOPE.booking],
        flag: undefined,
        resolveOrganizationId: async () => ORG_A,
        orgAllowsCapture,
      }),
    ).resolves.toBe(false);
    expect(orgAllowsCapture).not.toHaveBeenCalled();
  });

  it("배달에 든 회사가 모두 켜야 기록(원문에 모든 예약이 같이 실린다)", async () => {
    const orgs = { "176431": ORG_A, "999": ORG_B };
    await expect(run({ orgs, allowed: [ORG_A, ORG_B] })).resolves.toBe(true);
    await expect(run({ orgs, allowed: [ORG_A] })).resolves.toBe(false);
  });

  it("회사를 못 정하면 기록하지 않는다", async () => {
    await expect(run({ orgs: {}, allowed: [ORG_A] })).resolves.toBe(false);
  });

  it("한 예약이라도 회사를 못 정하면 기록하지 않는다(정해진 회사가 켜 두어도 — L1)", async () => {
    await expect(run({ orgs: { "176431": ORG_A }, allowed: [ORG_A, ORG_B] })).resolves.toBe(false);
  });
});

describe("webhook ingest never throws", () => {
  it("swallows database failures so reservation processing is unaffected", async () => {
    const { ingestBeds24WebhookMessages } = await import("@/lib/guest-messages/webhook-ingest");
    const broken = {
      from: () => {
        throw new Error("db down");
      },
    } as unknown as Parameters<typeof ingestBeds24WebhookMessages>[0]["supabase"];
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      ingestBeds24WebhookMessages({
        supabase: broken,
        body: ENVELOPE,
        bookingPayloads: [ENVELOPE.booking],
        results: [],
      }),
    ).resolves.toMatchObject({ messages: 2 });
    errorSpy.mockRestore();
  });
});

// ── store: 가짜 Supabase 로 쓰기 순서 · 오류 처리 · 조직 필터 확인 ────────────────
type Call = { table: string; op: string; filters: Array<[string, string, unknown]>; payload?: unknown; options?: unknown };
type Reply = { data?: unknown; error?: { message: string; code?: string } | null };

function fakeSupabase(handler: (call: Call) => Reply, rpcData: unknown = []) {
  const calls: Call[] = [];
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const builder = (table: string) => {
    const call: Call = { table, op: "select", filters: [] };
    const run = () => {
      calls.push(call);
      const reply = handler(call);
      return { data: reply.data ?? null, error: reply.error ?? null };
    };
    const b: Record<string, unknown> = {};
    const chain = (name: string) => (...args: unknown[]) => {
      if (["insert", "upsert", "update", "delete"].includes(name)) {
        call.op = name;
        call.payload = args[0];
        call.options = args[1];
      } else if (["eq", "in", "is", "gte", "filter"].includes(name)) {
        call.filters.push(name === "filter" ? [String(args[0]), String(args[1]), args[2]] : [String(args[0]), name, args[1]]);
      }
      return b;
    };
    for (const name of ["select", "eq", "in", "is", "gte", "filter", "limit", "order", "insert", "upsert", "update", "delete"]) b[name] = chain(name);
    b.maybeSingle = async () => run();
    b.single = async () => run();
    b.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject);
    return b;
  };
  const client = {
    from: (table: string) => builder(table),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      return { data: rpcData, error: null };
    },
  };
  return { client: client as unknown as Parameters<typeof import("@/lib/guest-messages/store").ingestConversationMessages>[0], calls, rpcCalls };
}

describe("ingestConversationMessages (fake DB)", () => {
  const ORG = "00000000-0000-4000-8000-0000000000aa";
  const now = new Date("2026-11-12T03:00:00Z");
  const conversationRow = {
    id: "conv-1",
    status: "done",
    snooze_until: null,
    last_guest_at: null,
    last_reply_at: null,
    last_message_at: null,
  };

  it("filters by organization, upserts on (organization_id, provider, external_id), fills read_at for duplicates, applies state via RPC", async () => {
    const { ingestConversationMessages, EMPTY_SEED } = await import("@/lib/guest-messages/store");
    const { client, calls, rpcCalls } = fakeSupabase((call) => {
      if (call.table === "guest_conversations" && call.op === "select") return { data: conversationRow };
      if (call.table === "guest_messages" && call.op === "select") return { data: [{ external_id: "1", read_at: null }] };
      if (call.table === "guest_messages" && call.op === "upsert") return { data: [{ external_id: "2" }] };
      if (call.table === "guest_messages" && call.op === "update") return { data: [{ id: "m1" }] };
      return { data: [] };
    });
    const result = await ingestConversationMessages(client, {
      organizationId: ORG,
      provider: "beds24",
      providerBookingId: "93328947",
      seed: EMPTY_SEED,
      messages: [
        message({ externalId: "1", read: true, sentAt: "2026-11-12T02:00:00Z" }),
        message({ externalId: "2", read: false, sentAt: "2026-11-12T02:30:00Z" }),
      ],
      now,
    });
    const existing = calls.find((c) => c.table === "guest_messages" && c.op === "select")!;
    expect(existing.filters).toContainEqual(["organization_id", "eq", ORG]);
    const upsert = calls.find((c) => c.op === "upsert")!;
    expect(upsert.options).toMatchObject({ onConflict: "organization_id,provider,external_id", ignoreDuplicates: true });
    const readUpdate = calls.find((c) => c.table === "guest_messages" && c.op === "update")!;
    expect(readUpdate.filters).toContainEqual(["external_id", "in", ["1"]]);
    expect(readUpdate.filters).toContainEqual(["organization_id", "eq", ORG]);
    expect(result).toMatchObject({ inserted: 1, markedRead: 1, created: false });
    expect(rpcCalls).toEqual([
      {
        fn: "guest_conversation_apply_messages",
        args: expect.objectContaining({
          p_organization_id: ORG,
          p_guest_at: "2026-11-12T02:30:00Z",
          p_unread_guest_at: "2026-11-12T02:30:00Z",
        }),
      },
    ]);
  });

  it("an external-channel reply that ends an expired snooze closes open stalled incidents (not only awaiting → done)", async () => {
    vi.resetModules();
    const close = vi.fn();
    vi.doMock("@/lib/notifications/sources/guest-messages", async (importOriginal) => ({
      ...(await importOriginal<typeof import("@/lib/notifications/sources/guest-messages")>()),
      scheduleCloseGuestStalledIncidents: close,
      scheduleGuestMessageNewNotification: vi.fn(),
    }));
    try {
      const { ingestConversationMessages, EMPTY_SEED } = await import("@/lib/guest-messages/store");
      const reply = [message({ externalId: "r1", direction: "host", body: "On it", sentAt: "2026-11-12T02:50:00Z" })];
      const run = async (row: Record<string, unknown>, statusAfter: string, history = false) => {
        const { client } = fakeSupabase((call) => (call.table === "guest_conversations" ? { data: row } : { data: [] }), [{ status: statusAfter }]);
        await ingestConversationMessages(client, { organizationId: ORG, provider: "beds24", providerBookingId: "1", seed: EMPTY_SEED, messages: reply, now, history });
      };
      const expiredSnooze = { ...conversationRow, status: "snoozed", snooze_until: "2026-11-12T01:00:00Z", last_guest_at: "2026-11-12T00:30:00Z" };
      await run(expiredSnooze, "done");
      expect(close).toHaveBeenCalledWith(ORG, "conv-1");
      close.mockClear();
      await run({ ...conversationRow, status: "awaiting", last_guest_at: "2026-11-12T00:30:00Z" }, "done");
      expect(close).toHaveBeenCalledTimes(1);
      close.mockClear();
      // 과거 가져오기(backfill)로 답장이 들어와 done 이 돼도 닫는다 — 닫기는 해가 없다.
      await run(expiredSnooze, "done", true);
      expect(close).toHaveBeenCalledTimes(1);
      close.mockClear();
      await run(conversationRow, "done");
      await run({ ...conversationRow, status: "awaiting" }, "awaiting");
      expect(close).not.toHaveBeenCalled();
    } finally {
      vi.doUnmock("@/lib/notifications/sources/guest-messages");
      vi.resetModules();
    }
  });

  it("throws when the conversation re-read after a unique conflict fails (counted as a failed booking)", async () => {
    const { ingestConversationMessages, EMPTY_SEED } = await import("@/lib/guest-messages/store");
    let reads = 0;
    const { client } = fakeSupabase((call) => {
      if (call.table === "guest_conversations" && call.op === "select") {
        reads += 1;
        return reads === 1 ? { data: null } : { error: { message: "timeout" } };
      }
      if (call.table === "guest_conversations" && call.op === "insert") return { error: { message: "dup", code: "23505" } };
      return { data: [] };
    });
    await expect(
      ingestConversationMessages(client, { organizationId: ORG, provider: "beds24", providerBookingId: "1", seed: EMPTY_SEED, messages: [message({ externalId: "9" })], now }),
    ).rejects.toThrow(/re-read failed/);
  });

  it("does not count an echo merge when its writes fail; 23505 on insert links to the existing row", async () => {
    const { ingestConversationMessages, EMPTY_SEED } = await import("@/lib/guest-messages/store");
    const outbox = [{ id: "ob1", status: "sending", external_id: null, body: "Sure", sent_at: null, created_at: "2026-11-12T02:55:00Z" }];
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = fakeSupabase((call) => {
      if (call.table === "guest_conversations") return { data: conversationRow };
      if (call.table === "guest_message_outbox" && call.op === "select") return { data: outbox };
      if (call.table === "guest_messages" && call.op === "select") return { data: [] };
      if (call.table === "guest_messages" && call.op === "insert") return { error: { message: "boom", code: "XX000" } };
      return { data: [] };
    });
    const failed = await ingestConversationMessages(failing.client, {
      organizationId: ORG, provider: "beds24", providerBookingId: "1", seed: EMPTY_SEED,
      messages: [message({ externalId: "777", direction: "host", body: "Sure", sentAt: "2026-11-12T02:56:00Z" })], now,
    });
    expect(failed).toMatchObject({ merged: 0, failedMerges: 1 });
    const outboxSelect = failing.calls.find((c) => c.table === "guest_message_outbox" && c.op === "select")!;
    expect(outboxSelect.filters).toContainEqual(["status", "in", ["sent", "sending", "uncertain"]]);

    const linking = fakeSupabase((call) => {
      if (call.table === "guest_conversations") return { data: conversationRow };
      if (call.table === "guest_message_outbox" && call.op === "select") return { data: outbox };
      if (call.table === "guest_messages" && call.op === "select") return { data: [] };
      if (call.table === "guest_messages" && call.op === "insert") return { error: { message: "dup", code: "23505" } };
      return { data: [] };
    });
    const linked = await ingestConversationMessages(linking.client, {
      organizationId: ORG, provider: "beds24", providerBookingId: "1", seed: EMPTY_SEED,
      messages: [message({ externalId: "777", direction: "host", body: "Sure", sentAt: "2026-11-12T02:56:00Z" })], now,
    });
    expect(linked).toMatchObject({ merged: 1, failedMerges: 0 });
    const link = linking.calls.find((c) => c.table === "guest_messages" && c.op === "update")!;
    expect(link.payload).toEqual({ outbox_id: "ob1" });
    const settle = linking.calls.find((c) => c.table === "guest_message_outbox" && c.op === "update" && (c.payload as { status?: string }).status === "sent");
    expect(settle?.filters).toContainEqual(["status", "in", ["sending", "uncertain"]]);
    errorSpy.mockRestore();
  });
});
