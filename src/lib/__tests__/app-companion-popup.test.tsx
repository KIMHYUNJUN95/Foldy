// 동반 화면의 팝업 공지 — 쉬는 동안 갖고 있던 목록으로는 뜨지 않는다(웹 탭에서 방금 읽은 공지가 번쩍였다). jsdom 없음: react-dom + 최소 DOM.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { CompanionPopup } from "@/app/mobile/app-companion/companion-popup";

vi.mock("@/components/announcements/announcement-popup", () => ({
  AnnouncementPopup: ({ announcements }: { announcements: { id: string }[] }) => announcements.map(({ id }) => id).join(","),
}));

type Node = Record<string, unknown> & { childNodes: Node[]; textContent: string };
const noop = () => {};
const listeners = new Set<() => void>();
const doc: Record<string, unknown> = {
  nodeType: 9, activeElement: null, body: {},
  addEventListener: (type: string, fn: () => void) => { if (type === "visibilitychange") listeners.add(fn); },
  removeEventListener: (_type: string, fn: () => void) => void listeners.delete(fn),
};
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
doc.createTextNode = (text: string) => ({ nodeType: 3, nodeValue: text, ownerDocument: doc });

const pane = { away: false };
beforeEach(() => {
  pane.away = false;
  listeners.clear();
  vi.stubGlobal("document", doc);
  vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 FoldyStaff/1.0.0" });
  vi.stubGlobal("window", Object.assign(new EventTarget(), { document: doc, HTMLIFrameElement: class {}, __foldyPane: pane }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => vi.unstubAllGlobals());

const list = (...ids: string[]) => ids.map((id) => ({ id, content: "", imageUrls: [], isImportant: false, organizationId: "o", title: id }));

async function mount() {
  const box = element("div");
  const root = createRoot(box as unknown as Element);
  return {
    render: (announcements: ReturnType<typeof list>) => act(async () => root.render(<CompanionPopup announcements={announcements} locale="ko" userId="u" />)),
    away: (away: boolean) => act(async () => {
      pane.away = away;
      for (const fn of [...listeners]) fn();
    }),
    shown: () => box.textContent + box.childNodes.map((child) => child.nodeValue).join(""),
    unmount: () => act(async () => root.unmount()),
  };
}

it("쉬었다 깨어나면 새 목록이 올 때까지 그리지 않는다 — 웹 탭에서 읽은 공지가 뜨지 않는다", async () => {
  const page = await mount();
  const first = list("n1");
  await page.render(first);
  expect(page.shown()).toBe("n1");
  await page.away(true);
  expect(page.shown()).toBe("");
  await page.away(false);
  // 새로 읽는 중이거나 읽기가 실패해 같은 목록으로 다시 그려진다.
  await page.render(first);
  expect(page.shown()).toBe("");
  await page.render(list());
  expect(page.shown()).toBe("");
  await page.render(list("n2"));
  expect(page.shown()).toBe("n2");
  await page.unmount();
  expect(listeners.size).toBe(0);
});

it("쉬는 중에 열린 화면도 깨어난 뒤의 목록을 기다린다", async () => {
  pane.away = true;
  const page = await mount();
  const first = list("n1");
  await page.render(first);
  await page.away(false);
  expect(page.shown()).toBe("");
  await page.render(list("n1"));
  expect(page.shown()).toBe("n1");
  await page.unmount();
});
