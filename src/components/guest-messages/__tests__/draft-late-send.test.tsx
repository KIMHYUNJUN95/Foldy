import { act, useEffect } from "react";
import { expect, it, vi } from "vitest";
import { composerDrafts, draftScope } from "@/lib/guest-messages/composer-draft";
import { remainingComposerText, useComposerDraft } from "../use-composer-draft";

const noop = () => {};
const fakeDocument = { nodeType: 9, activeElement: null, addEventListener: noop, removeEventListener: noop, body: {} };
vi.stubGlobal("document", fakeDocument);
vi.stubGlobal("window", { document: fakeDocument, HTMLIFrameElement: class {}, addEventListener: noop, removeEventListener: noop });
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

it.each([
  ["새 답장", "새 답장"],
  ["원문", null],
])("답장 전송 중 화면을 닫은 뒤 늦은 성공이 도착하면 저장된 %s 처리", async (saved, expected) => {
  const { createRoot } = await import("react-dom/client");
  const scope = draftScope("org", "case");
  let complete!: () => void;
  function Probe() {
    const { clearDraft } = useComposerDraft({
      organizationId: "org", conversationId: "case", text: "원문", enabled: true,
      isUntouchedAuto: () => false, onRestore: noop, onSentElsewhere: noop,
    });
    useEffect(() => { complete = clearDraft; }, [clearDraft]);
    return null;
  }
  const container = { nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: fakeDocument, addEventListener: noop, removeEventListener: noop };
  const root = createRoot(container as unknown as Element);
  await act(async () => root.render(<Probe />));
  await act(async () => root.unmount());
  expect(composerDrafts.get(scope)).toBe("원문");
  composerDrafts.set(scope, saved);
  complete();
  expect(composerDrafts.get(scope)).toBe(expected);
  composerDrafts.clear(scope);
});

it("전송 대기 중 새로 쓴 답장과 메모를 남긴다", () => {
  expect(remainingComposerText("원문", "원문")).toBe("");
  expect(remainingComposerText("다음 글", "원문")).toBe("다음 글");
  expect(remainingComposerText("원문 추가", "원문")).toBe("원문 추가");
});
