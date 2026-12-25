/** 대화 화면 「이 주제 끄기」 → 실행 취소가 자동 발송 동의에 막힐 때. docs/product/51d §6. */
import { act, useEffect } from "react";
import { beforeAll, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
  cancelAutoReply: vi.fn(),
  listConversationAutoReply: vi.fn(async () => ({ ok: true, replies: [], active: true, autoTopics: ["wifi"] })),
  listWaitingAutoReplies: vi.fn(),
  sendAutoReplyNow: vi.fn(),
  sendConfirmedAutoReply: vi.fn(),
  setAutoReplyTopicMode: vi.fn(),
}));
vi.mock("@/actions/ai-auto-reply", () => actions);
vi.mock("@/components/guest-messages/ai-state", () => ({ EvidenceChips: () => null }));
vi.mock("@/components/guest-messages/gm-parts", () => ({ useNow: () => new Date() }));
vi.mock("@/components/providers/session-provider", () => ({ useSession: () => ({ session: { user: { id: "u1" }, supportMode: null } }) }));

const noop = () => {};
const doc = { nodeType: 9, activeElement: null, visibilityState: "visible", addEventListener: noop, removeEventListener: noop, body: {} };
vi.stubGlobal("document", doc);
vi.stubGlobal("window", { document: doc, HTMLIFrameElement: class {}, addEventListener: noop, removeEventListener: noop, setInterval: () => 0, clearInterval: noop, setTimeout: () => 0 });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Hook = typeof import("@/components/guest-messages/auto-reply-thread").useAutoReplyThread;
let useAutoReplyThread: Hook;
let createRoot: typeof import("react-dom/client").createRoot;
let copy: import("@/lib/ai-auto-reply-i18n").AutoReplyThreadCopy;
beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ useAutoReplyThread } = await import("@/components/guest-messages/auto-reply-thread"));
  copy = (await import("@/lib/ai-auto-reply-i18n")).aiAutoReplyDictionary.ko.thread;
});

const notices: Array<{ message: string; action?: { onAction: () => void } }> = [];
const seen: { current: ReturnType<Hook> | null } = { current: null };
const base = { organizationId: "o1", started: true, paused: false, conversationId: "c1", messages: [], canReply: true, canManage: true, onChanged: noop };
const notify = (message: string, action?: { onAction: () => void }) => void notices.push({ message, action });
function Probe() {
  const api = useAutoReplyThread({ ...base, copy, notify });
  useEffect(() => {
    seen.current = api;
  });
  return null;
}

it("동의가 거둬졌으면 실행 취소가 왜 안 되는지와 갈 곳을 말한다", async () => {
  const box = { nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: doc, addEventListener: noop, removeEventListener: noop };
  const root = createRoot(box as unknown as Element);
  await act(async () => root.render(<Probe />));
  actions.setAutoReplyTopicMode.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false, error: "consent_required" }).mockResolvedValueOnce({ ok: false, error: "failed" });
  await act(async () => seen.current!.topicOff!.turnOff("wifi", "와이파이"));
  await act(async () => notices[0].action!.onAction());
  expect(actions.setAutoReplyTopicMode).toHaveBeenLastCalledWith("wifi", "auto");
  expect(notices[1].message).toBe(copy.topicConsent);
  await act(async () => notices[0].action!.onAction());
  expect(notices[2].message).toBe(copy.topicFailed);
  await act(async () => root.unmount());
});
