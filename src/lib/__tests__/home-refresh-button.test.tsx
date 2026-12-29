// 「다시 시도」를 실제로 누른다(jsdom 없음 — react-dom + 최소 DOM). 다시 읽는 동안 표시가 바뀌고, 끝나면 다시 누를 수 있다.
import { act, Suspense, use, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { HomeRefreshButton } from "@/components/mobile/home-refresh-button";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

type Node = Record<string, unknown> & { childNodes: Node[]; textContent: string };
const noop = () => {};
const doc: Record<string, unknown> = { nodeType: 9, activeElement: null, body: {}, addEventListener: noop, removeEventListener: noop };
function element(tag: string): Node {
  const node = {
    nodeType: 1, nodeName: tag.toUpperCase(), tagName: tag.toUpperCase(), namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: doc, style: {}, childNodes: [] as Node[], textContent: "",
    setAttribute: noop, removeAttribute: noop, addEventListener: noop, removeEventListener: noop,
    appendChild: (child: Node) => { node.childNodes.push(child); return child; },
    removeChild: (child: Node) => { node.childNodes.splice(node.childNodes.indexOf(child), 1); return child; },
    insertBefore: (child: Node) => { node.childNodes.push(child); return child; },
  };
  return node as unknown as Node;
}
doc.createElement = element;

beforeEach(() => {
  router.refresh.mockReset();
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", Object.assign(new EventTarget(), { document: doc, HTMLIFrameElement: class {} }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => vi.unstubAllGlobals());

it("누르면 서버부터 다시 읽고, 그동안 aria-busy · 진행 글자 · 두 번 눌림 막기 — 또 실패해도 다시 누를 수 있다", async () => {
  // Next 의 refresh 처럼 새 화면이 올 때까지 전환을 붙잡는다.
  let arrive = noop;
  function Page() {
    const [next, setNext] = useState<Promise<void> | null>(null);
    router.refresh.mockImplementation(() => setNext(new Promise<void>((resolve) => { arrive = resolve; })));
    if (next) use(next);
    return <HomeRefreshButton label="다시 시도" pendingLabel="불러오는 중…" />;
  }
  const { createRoot } = await import("react-dom/client");
  const container = element("div");
  const root = createRoot(container as unknown as Element);
  await act(async () => root.render(<Suspense fallback={null}><Page /></Suspense>));
  const button = container.childNodes[0];
  const props = () => button[Object.keys(button).find((key) => key.startsWith("__reactProps$"))!] as { onClick: () => void; children: string; disabled: boolean; "aria-busy": boolean };
  const idle = { children: "다시 시도", disabled: false, "aria-busy": false };
  expect(props()).toMatchObject(idle);
  for (const times of [1, 2]) {
    await act(async () => props().onClick());
    expect(router.refresh).toHaveBeenCalledTimes(times);
    expect(props()).toMatchObject({ children: "불러오는 중…", disabled: true, "aria-busy": true });
    await act(async () => arrive());
    expect(props()).toMatchObject(idle);
  }
  await act(async () => root.unmount());
});
