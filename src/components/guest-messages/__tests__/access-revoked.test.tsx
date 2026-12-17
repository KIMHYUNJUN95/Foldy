import { act, useEffect } from "react";
const noop = () => {};
const fakeDocument = { nodeType: 9, activeElement: null, addEventListener: noop, removeEventListener: noop, body: {} };
vi.stubGlobal("document", fakeDocument);
vi.stubGlobal("window", { document: fakeDocument, HTMLIFrameElement: class {}, addEventListener: noop, removeEventListener: noop });
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
import { expect, it, vi } from "vitest";
import { useThread } from "../use-thread";
import { useInboxLive } from "../use-inbox-live";
import type { InboxThread, InboxListData } from "@/lib/guest-messages/inbox-model";

const read = vi.hoisted(() => vi.fn());
vi.mock("@/actions/guest-messages", () => ({ getGuestConversation: read, listGuestConversations: read, getGuestConversationRows: read, listMoreGuestConversations: read }));
vi.mock("../guest-writes", () => ({ guestWrites: {} }));
vi.mock("@/components/shared/nav-badge-overrides", () => ({ beginNavBadgeRead: () => 1, reportNavBadge: vi.fn() }));
vi.mock("@/lib/split-pane", () => ({ withPaneQuiet: (fn: () => unknown) => fn() }));

it.each(["forbidden","not_found","failed"])("대화와 목록 다시 읽기 — %s", async (errorKey) => {
  const { createRoot } = await import("react-dom/client");
  const initial = { conversation: { id: "a" }, messages: [] } as unknown as InboxThread;
  const data = { rows: [], buildings: [], awaitingCount: 0, doneCursor: "a", doneHasMore: true } as InboxListData;
  let thread!: ReturnType<typeof useThread>;
  let inbox!: ReturnType<typeof useInboxLive>;
  function Probe() {
    const detail = useThread("a", initial);
    const list = useInboxLive(data, { status: "all", building: null, channel: "all" });
    useEffect(() => { thread = detail; inbox = list; });
    return null;
  }
  const container = { nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: fakeDocument, addEventListener: noop, removeEventListener: noop };
  const root = createRoot(container as unknown as Element);
  try {
    await act(async () => root.render(<Probe />));
    read.mockResolvedValue({ ok: false, errorKey: "failed" });
    read.mockResolvedValueOnce({ ok: false, errorKey });
    await act(async () => { thread.refresh(); thread.refresh(); });
    expect(thread.thread).toBe(errorKey === "failed" ? initial : null);
    expect(inbox.list).toBe(errorKey === "forbidden" ? null : data);
    read.mockResolvedValue({ ok: false, errorKey });
    await act(async () => { thread.refresh(); await inbox.applyIds(["a"]); });
    expect(thread.thread).toBe(errorKey === "failed" ? initial : null);
    expect(inbox.list).toBe(errorKey === "forbidden" ? null : data);
    read.mockResolvedValue({ ok: false, errorKey: "failed" });
    await act(async () => { thread.refresh(); await inbox.reload(); });
    expect(thread.thread).toBe(errorKey === "failed" ? initial : null);
    expect(inbox.list).toBe(errorKey === "forbidden" ? null : data);
    if (errorKey === "failed") {
      let finish!: (result: unknown) => void;
      read.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
      read.mockResolvedValueOnce({ ok: false, errorKey: "forbidden" });
      await act(async () => {
        const old = inbox.reload();
        await inbox.loadMore();
        finish({ ok: true, ...data });
        await old;
      });
      expect(inbox.list).toBeNull();
      expect(thread.thread).toBeNull();
      read.mockResolvedValueOnce({ ok: true, ...data });
      await act(async () => { await inbox.reload(); });
      expect(inbox.list).not.toBeNull();
      expect(inbox.more).toBe("idle");
    }
  } finally {
    await act(async () => root.unmount());
  }
});
