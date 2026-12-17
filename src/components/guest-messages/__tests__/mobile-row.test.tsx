import { act, createElement, type ComponentProps } from "react";
import { expect, it, vi } from "vitest";
import { MobileConversationRow } from "../mobile-conversation-row";

const renderRow = vi.hoisted(() => vi.fn(() => null));
vi.mock("../gm-parts", () => ({ ConversationRowBody: renderRow }));

it("목록에서 바뀐 줄만 다시 그리고 시각이 바뀌면 모두 다시 그린다", async () => {
  const noop = () => {};
  const doc = { nodeType: 9, activeElement: null, addEventListener: noop, removeEventListener: noop, body: {} };
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", { document: doc, HTMLIFrameElement: class {}, addEventListener: noop, removeEventListener: noop });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    const { createRoot } = await import("react-dom/client");
    const node = { nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: doc, addEventListener: noop, removeEventListener: noop };
    const root = createRoot(node as unknown as Element);
    const props = { copy: {}, locale: "ko", withDates: false, now: new Date() } as ComponentProps<typeof MobileConversationRow>;
    const rows = Array.from({ length: 100 }, () => ({} as typeof props.row));
    const draw = () => act(async () => {
      root.render(rows.map((row, key) => createElement(MobileConversationRow, { ...props, row, key })));
    });
    await draw();
    expect(renderRow).toHaveBeenCalledTimes(100);
    rows[5] = { ...rows[5], guestName: "Alex" };
    await draw();
    expect(renderRow).toHaveBeenCalledTimes(101);
    props.now = new Date(props.now.getTime() + 60000);
    await draw();
    expect(renderRow).toHaveBeenCalledTimes(201);
    await act(async () => root.unmount());
  } finally {
    vi.unstubAllGlobals();
  }
});
