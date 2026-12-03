import { describe, expect, it, vi } from "vitest";

// 서버 액션이 던질 때(네트워크 끊김 · 5xx) 화면이 오류 경계로 가지 않고 실패 결과를 받는다.
vi.mock("@/actions/guest-messages", () => {
  const boom = () => Promise.reject(new Error("network"));
  return {
    sendGuestReply: boom,
    addGuestInternalNote: boom,
    setGuestConversationDone: boom,
    snoozeGuestConversation: boom,
    unsnoozeGuestConversation: boom,
    retryGuestOutbox: boom,
  };
});
vi.mock("@/lib/guest-messages/write-freshness", () => ({ guestWriteFreshness: { markWrite: () => {} } }));

import { guestWrites } from "@/components/guest-messages/guest-writes";

const failed = { ok: false, errorKey: "failed" };

describe("guestWrites — 액션이 던져도 실패 결과로 끝난다", () => {
  it("sendReply · addNote · retry", async () => {
    await expect(guestWrites.sendReply({ conversationId: "c", body: "hi", idempotencyKey: "k" } as never)).resolves.toEqual(failed);
    await expect(guestWrites.addNote({ conversationId: "c", body: "hi" } as never)).resolves.toEqual(failed);
    await expect(guestWrites.retry("c", "o")).resolves.toEqual(failed);
  });
});
