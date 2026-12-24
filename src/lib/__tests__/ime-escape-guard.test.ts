/**
 * 변환 중 Esc 공용 막기 — 한국어 · 일본어 입력기의 「변환 취소」 Esc 가 창 · 패널 · 시트의 Esc 리스너에 닿지 않게.
 *
 * 이 저장소엔 jsdom 이 없어서 이벤트 전달 순서(window capture → document capture → document bubble → window bubble)를
 * 흉내 낸 작은 대역으로 본다. 진짜 브라우저 · 진짜 변환 상태 확인은 `scripts/dev/ime-escape-check.mjs`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { installImeEscapeGuard, isImeEscape } from "@/lib/ime-escape-guard";

type Listener = (event: KeyboardEvent) => void;
type Phase = "capture" | "bubble";

function fakePage() {
  const node = () => {
    const lists: Record<Phase, Listener[]> = { capture: [], bubble: [] };
    return {
      lists,
      addEventListener: (type: string, listener: Listener, capture?: boolean) => {
        if (type === "keydown") lists[capture ? "capture" : "bubble"].push(listener);
      },
    };
  };
  const win = node();
  const doc = node();

  function press(init: { key: string; isComposing?: boolean; keyCode?: number }) {
    let stopped = false;
    let stoppedNow = false;
    const event = {
      isComposing: false,
      keyCode: 27,
      ...init,
      preventDefault: vi.fn(),
      stopPropagation: () => {
        stopped = true;
      },
      stopImmediatePropagation: () => {
        stopped = true;
        stoppedNow = true;
      },
    };
    for (const list of [win.lists.capture, doc.lists.capture, doc.lists.bubble, win.lists.bubble]) {
      if (stopped) break;
      for (const listener of list) {
        listener(event as unknown as KeyboardEvent);
        if (stoppedNow) break;
      }
    }
    return event;
  }

  /** 화면 컴포넌트가 나중에 붙이는 리스너 네 자리. 불린 자리 이름을 돌려준다. */
  function addScreenListeners() {
    const calls: string[] = [];
    win.addEventListener("keydown", () => calls.push("window capture"), true);
    doc.addEventListener("keydown", () => calls.push("document capture"), true);
    doc.addEventListener("keydown", () => calls.push("document bubble"));
    win.addEventListener("keydown", () => calls.push("window bubble"));
    return calls;
  }

  return { win: win as unknown as Window, captureCount: () => win.lists.capture.length, press, addScreenListeners };
}

const ALL = ["window capture", "document capture", "document bubble", "window bubble"];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("isImeEscape", () => {
  it.each([
    ["변환 중 Esc", { key: "Escape", isComposing: true, keyCode: 229 }, true],
    ["isComposing 만 true", { key: "Escape", isComposing: true, keyCode: 27 }, true],
    ["compositionend 뒤에 온 Esc(keyCode 229 만 남음)", { key: "Escape", isComposing: false, keyCode: 229 }, true],
    ["평소 Esc", { key: "Escape", isComposing: false, keyCode: 27 }, false],
    ["뒤로 가기가 코드로 보내는 Esc(keyCode 0)", { key: "Escape", isComposing: false, keyCode: 0 }, false],
    ["변환 중 Enter", { key: "Enter", isComposing: true, keyCode: 229 }, false],
    ["변환 중 Tab", { key: "Tab", isComposing: true, keyCode: 229 }, false],
    ["변환 중 글자", { key: "a", isComposing: true, keyCode: 229 }, false],
  ])("%s → %s", (_name, event, expected) => {
    expect(isImeEscape(event)).toBe(expected);
  });
});

describe("installImeEscapeGuard", () => {
  it("먼저 등록되면 뒤에 붙은 모든 리스너가 변환 중 Esc 를 받지 않는다", () => {
    const page = fakePage();
    installImeEscapeGuard(page.win);
    const calls = page.addScreenListeners();
    page.press({ key: "Escape", isComposing: true, keyCode: 229 });
    page.press({ key: "Escape", isComposing: false, keyCode: 229 });
    expect(calls).toEqual([]);
  });

  it("입력기의 변환 취소는 막지 않는다(preventDefault 안 함)", () => {
    const page = fakePage();
    installImeEscapeGuard(page.win);
    const event = page.press({ key: "Escape", isComposing: true, keyCode: 229 });
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it.each([
    ["평소 Esc", { key: "Escape", keyCode: 27 }],
    ["평소 Enter", { key: "Enter", keyCode: 13 }],
    ["평소 Tab", { key: "Tab", keyCode: 9 }],
    ["변환 중 Enter", { key: "Enter", isComposing: true, keyCode: 229 }],
  ])("%s 는 그대로 모두에게 전달된다", (_name, init) => {
    const page = fakePage();
    installImeEscapeGuard(page.win);
    const calls = page.addScreenListeners();
    const event = page.press(init);
    expect(calls).toEqual(ALL);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

  it("두 번 불러도 한 번만 등록한다", () => {
    const page = fakePage();
    installImeEscapeGuard(page.win);
    installImeEscapeGuard(page.win);
    expect(page.captureCount()).toBe(1);
  });

  it("HMR 처럼 모듈이 새로 평가돼도 한 번만 등록한다", async () => {
    const page = fakePage();
    installImeEscapeGuard(page.win);
    vi.resetModules();
    const fresh = await import("@/lib/ime-escape-guard");
    expect(fresh.installImeEscapeGuard).not.toBe(installImeEscapeGuard);
    fresh.installImeEscapeGuard(page.win);
    expect(page.captureCount()).toBe(1);
  });
});

describe("src/instrumentation-client.ts", () => {
  it("불러오는 즉시(동기) window 에 등록한다", async () => {
    const page = fakePage();
    vi.stubGlobal("window", page.win);
    await import("@/instrumentation-client");
    expect(page.captureCount()).toBe(1);
  });
});
