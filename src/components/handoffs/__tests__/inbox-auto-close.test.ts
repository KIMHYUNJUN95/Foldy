import { beforeEach, describe, expect, it, vi } from "vitest";

const undoCloseHandoff = vi.fn();
vi.mock("@/actions/ai-handoffs", () => ({ undoCloseHandoff: (id: string) => undoCloseHandoff(id) }));
vi.mock("@/components/guest-messages/guest-writes", () => ({ guestWrites: { sendReply: vi.fn() } }));
vi.mock("@/lib/haptics", () => ({ haptic: vi.fn() }));

import { composerShowsQueuedToast, type ReplySendResult } from "@/components/guest-messages/reply-send";
import { autoCloseToastMessage, closedIdsOf, sendWithAutoCloseToast, undoAll } from "@/components/handoffs/inbox-auto-close";
import { getDictionary } from "@/lib/i18n";

const ko = getDictionary("ko").handoffs;
const input = { conversationId: "c1", body: "hi", idempotencyKey: "k" };
const ok = (over: Partial<Extract<ReplySendResult, { ok: true }>> = {}): ReplySendResult => ({
  ok: true,
  outboxId: "o",
  duplicate: false,
  sendEnabled: true,
  closedHandoffId: null,
  ...over,
});

/** 답장 칸(Composer)이 하는 순서 그대로 — 보내기 경로 → 「보냈어요」 토스트(한 칸 토스트라 마지막이 남는다). */
async function composerFlow(result: ReplySendResult, onUndo: (ids: string[]) => void = () => undefined) {
  const toasts: { message: string; action?: { label: string; onAction: () => void } }[] = [];
  const notify = (message: string, action?: { label: string; onAction: () => void }) => toasts.push({ message, action });
  const sent = await sendWithAutoCloseToast(async () => result, input, ko, notify, onUndo);
  if (composerShowsQueuedToast(sent)) notify("보냈어요");
  return toasts;
}

beforeEach(() => undoCloseHandoff.mockReset());

describe("메시지함 자동 닫기 토스트", () => {
  it("넘긴 일이 같이 닫히면 되돌리기 토스트가 마지막에 남는다(「보냈어요」가 덮지 않음)", async () => {
    const toasts = await composerFlow(ok({ closedHandoffId: "h1", closedHandoffIds: ["h1"] }));
    expect(toasts.map((t) => t.message)).toEqual([ko.autoClosedToast]);
    expect(toasts[0].action?.label).toBe(ko.undo);
  });

  it("닫힌 넘긴 일이 없으면(남이 맡은 일 — 서버가 null) 「보냈어요」 그대로", async () => {
    const toasts = await composerFlow(ok());
    expect(toasts).toEqual([{ message: "보냈어요", action: undefined }]);
  });

  it("여러 건이 닫히면 토스트 하나 「N건」, 되돌리기는 전부", async () => {
    const onUndo = vi.fn();
    const toasts = await composerFlow(ok({ closedHandoffId: "h1", closedHandoffIds: ["h1", "h2"] }), onUndo);
    expect(toasts).toHaveLength(1);
    expect(toasts[0].message).toBe("넘긴 일 2건도 함께 닫았어요");
    toasts[0].action?.onAction();
    expect(onUndo).toHaveBeenCalledWith(["h1", "h2"]);
  });

  it("보내기 꺼짐이면 「저장만 함」을 같은 토스트에(되돌리기 유지)", async () => {
    const toasts = await composerFlow(ok({ sendEnabled: false, closedHandoffId: "h1", closedHandoffIds: ["h1"] }));
    expect(toasts[0].message).toBe(ko.autoClosedSavedToast);
    expect(toasts[0].action).toBeDefined();
    expect(autoCloseToastMessage(3, false, ko)).toContain("저장했어요");
    expect(autoCloseToastMessage(3, false, ko)).toContain("3건");
  });

  it("예전 한 칸만 와도 동작", () => {
    expect(closedIdsOf({ closedHandoffId: "h1" })).toEqual(["h1"]);
    expect(closedIdsOf({ closedHandoffId: "h1", closedHandoffIds: ["h1", "h2"] })).toEqual(["h1", "h2"]);
    expect(closedIdsOf({ closedHandoffId: null, closedHandoffIds: [] })).toEqual([]);
  });

  it("보내기 경로가 이미 띄운 토스트(보내고 닫기 · 거절)는 답장 칸이 건너뛴다", () => {
    expect(composerShowsQueuedToast({ ...ok({ closedHandoffId: "h" }), toastShown: true })).toBe(false);
    expect(composerShowsQueuedToast({ ok: false, errorKey: "forbidden", toastShown: true })).toBe(false);
  });
});

describe("되돌리기 — 실패도 알린다", () => {
  it("모두 되면 「다시 열었어요」", async () => {
    undoCloseHandoff.mockResolvedValue({ ok: true, item: {} });
    const notify = vi.fn();
    await expect(undoAll(["h1", "h2"], ko, notify)).resolves.toBe(true);
    expect(undoCloseHandoff).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenCalledWith(ko.reopenedToast);
  });

  it("남이 닫은 일(forbidden) · 네트워크 실패(throw)는 오류 문구", async () => {
    undoCloseHandoff.mockResolvedValueOnce({ ok: false, error: "forbidden" });
    const notify = vi.fn();
    await expect(undoAll(["h1"], ko, notify)).resolves.toBe(false);
    expect(notify).toHaveBeenCalledWith(ko.errors.forbidden);

    undoCloseHandoff.mockRejectedValueOnce(new Error("network"));
    const notify2 = vi.fn();
    await undoAll(["h1"], ko, notify2);
    expect(notify2).toHaveBeenCalledWith(ko.errors.failed);
  });
});
