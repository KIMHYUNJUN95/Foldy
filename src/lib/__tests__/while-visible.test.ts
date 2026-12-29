// 숨은 문서의 벨 · 읽기 규칙 — 숨으면 멈추고, 보일 때만 읽고, 다시 보이면 먼저 읽은 뒤 아직 울리는 것만 잇는다(docs/product/46 §6 「수신 동작」).
import { describe, expect, it } from "vitest";

import { runWhileVisible } from "@/lib/while-visible";

function fakeDocument(visible: boolean) {
  const listeners = new Set<() => void>();
  return {
    visibilityState: (visible ? "visible" : "hidden") as DocumentVisibilityState,
    addEventListener: (_type: "visibilitychange", fn: () => void) => void listeners.add(fn),
    removeEventListener: (_type: "visibilitychange", fn: () => void) => void listeners.delete(fn),
    show(on: boolean) {
      this.visibilityState = on ? "visible" : "hidden";
      for (const fn of [...listeners]) fn();
    },
    listening: () => listeners.size,
  };
}

function bell(visible: boolean) {
  const doc = fakeDocument(visible);
  const log: string[] = [];
  let answer: (still: boolean) => void = () => {};
  const stop = runWhileVisible(doc, {
    start: () => {
      log.push("ring");
      return () => log.push("quiet");
    },
    before: () => {
      log.push("read");
      return new Promise<boolean>((resolve) => (answer = resolve));
    },
  });
  return { doc, log, stop, answer: async (still = true) => (answer(still), await Promise.resolve(), await Promise.resolve()) };
}

describe("숨은 문서의 벨", () => {
  it("보이면 바로 울리고, 숨으면 멈춘다", () => {
    const { doc, log } = bell(true);
    expect(log).toEqual(["ring"]);
    doc.show(false);
    expect(log).toEqual(["ring", "quiet"]);
  });

  it("숨은 채로는 울리지 않는다", () => {
    expect(bell(false).log).toEqual([]);
  });

  it("다시 보이면 먼저 읽고 나서 울린다", async () => {
    const { doc, log, answer } = bell(false);
    doc.show(true);
    expect(log).toEqual(["read"]);
    await answer();
    expect(log).toEqual(["read", "ring"]);
  });

  it("읽는 사이 끝난 호출 · 다시 숨은 문서는 울리지 않는다", async () => {
    const ended = bell(false);
    ended.doc.show(true);
    ended.stop();
    await ended.answer();
    expect(ended.log).toEqual(["read"]);
    expect(ended.doc.listening()).toBe(0);

    const hidden = bell(false);
    hidden.doc.show(true);
    hidden.doc.show(false);
    await hidden.answer();
    expect(hidden.log).toEqual(["read"]);
  });

  it("다시 읽어 보니 끝난 호출이면 소리도 진동도 시작하지 않는다", async () => {
    const { doc, log, answer } = bell(true);
    doc.show(false);
    doc.show(true);
    await answer(false);
    expect(log).toEqual(["ring", "quiet", "read"]);
  });

  it("보임 신호가 겹쳐도 벨은 하나다", () => {
    const { doc, log, stop } = bell(true);
    doc.show(true);
    expect(log).toEqual(["ring"]);
    stop();
    stop();
    expect(log).toEqual(["ring", "quiet"]);
  });
});
