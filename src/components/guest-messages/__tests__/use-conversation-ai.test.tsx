import { act, useEffect } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** 「AI 켜짐 ▾」 끄기/켜기 — 액션이 던져도 되돌림 · 토스트, 다른 대화 읽기는 막지 않음(51 §6-2a). */

const actions = vi.hoisted(() => ({
  getConversationAiView: vi.fn(),
  getEvidenceText: vi.fn(),
  pauseConversationAi: vi.fn(),
  resumeConversationAi: vi.fn(),
}));
vi.mock("@/actions/guest-conversation-ai", () => actions);
vi.mock("@/lib/haptics", () => ({ haptic: () => {} }));

const noop = () => {};
const fakeDocument = { nodeType: 9, activeElement: null, addEventListener: noop, removeEventListener: noop, body: {} };
vi.stubGlobal("document", fakeDocument);
vi.stubGlobal("window", { document: fakeDocument, HTMLIFrameElement: class {}, addEventListener: noop, removeEventListener: noop });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Hook = typeof import("@/components/guest-messages/ai-state").useConversationAi;
type Api = ReturnType<Hook>;
let createRoot: typeof import("react-dom/client").createRoot;
let useConversationAi: Hook;
let copy: import("@/components/guest-messages/gm-format").GmCopy["aiState"];
beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ useConversationAi } = await import("@/components/guest-messages/ai-state"));
  copy = (await import("@/lib/i18n")).getDictionary("ko").guestMessages.aiState;
});

const baseView = { paused: false, pausedByName: null, canToggle: true, supportView: false, kbEmpty: false, humanActive: null, handoff: null, provenance: [] };
const seen: { current: Api | null } = { current: null };
const notices: string[] = [];
function Probe({ id, refreshKey = "k" }: { id: string; refreshKey?: string }) {
  const api = useConversationAi(id, refreshKey, copy, (n) => notices.push(n));
  useEffect(() => {
    seen.current = api;
  });
  return null;
}

async function mount(id: string) {
  const container = { nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: fakeDocument, addEventListener: noop, removeEventListener: noop };
  const root = createRoot(container as unknown as Element);
  await act(async () => root.render(<Probe id={id} />));
  return root;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  notices.length = 0;
  seen.current = null;
  for (const fn of Object.values(actions)) fn.mockReset();
  actions.getConversationAiView.mockImplementation(async () => ({ ok: true, view: { ...baseView } }));
});

describe("useConversationAi 끄기/켜기", () => {
  it("액션이 던지면(네트워크 · 500) 켜짐으로 되돌리고 실패 토스트 — 오류가 밖으로 나가지 않는다", async () => {
    await mount("conv-a");
    expect(seen.current!.view?.paused).toBe(false);
    const call = deferred<never>();
    actions.pauseConversationAi.mockReturnValue(call.promise);
    await act(async () => seen.current!.pause());
    expect(seen.current!.view?.paused).toBe(true);
    await act(async () => {
      call.reject(new Error("network"));
      await call.promise.catch(() => {});
    });
    expect(seen.current!.view?.paused).toBe(false);
    expect(notices).toEqual([copy.toggleFailed]);
  });

  it("A 를 끄는 중에 B 로 옮기면 B 의 읽기 결과는 버리지 않는다", async () => {
    const root = await mount("conv-a");
    const call = deferred<{ ok: true; pausedUntil: string }>();
    actions.pauseConversationAi.mockReturnValue(call.promise);
    await act(async () => seen.current!.pause());
    actions.getConversationAiView.mockImplementation(async () => ({ ok: true, view: { ...baseView, kbEmpty: true } }));
    await act(async () => root.render(<Probe id="conv-b" />));
    expect(seen.current!.view?.kbEmpty).toBe(true);
    await act(async () => call.resolve({ ok: true, pausedUntil: "infinity" }));
    expect(seen.current!.view?.kbEmpty).toBe(true);
  });

  it("끄는 중에 같은 대화 읽기를 버렸으면 실패 뒤 한 번 다시 읽는다", async () => {
    const root = await mount("conv-a");
    const call = deferred<{ ok: false; error: "failed" }>();
    actions.pauseConversationAi.mockReturnValue(call.promise);
    await act(async () => seen.current!.pause());
    actions.getConversationAiView.mockImplementation(async () => ({ ok: true, view: { ...baseView, kbEmpty: true } }));
    // 새 메시지가 와서(refreshKey) 같은 대화를 읽지만 끄는 중이라 버린다.
    await act(async () => root.render(<Probe id="conv-a" refreshKey="k2" />));
    const reads = actions.getConversationAiView.mock.calls.length;
    await act(async () => call.resolve({ ok: false, error: "failed" }));
    expect(actions.getConversationAiView.mock.calls.length).toBe(reads + 1);
    expect(notices).toEqual([copy.toggleFailed]);
    expect(seen.current!.view).toMatchObject({ paused: false, kbEmpty: true });
  });
});
