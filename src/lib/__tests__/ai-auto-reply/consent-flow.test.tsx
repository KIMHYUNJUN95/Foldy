/** 자동 발송 동의 창 — 진짜 콘솔 + 창을 react-dom + act 로 돌린다(jsdom 없음, early-clock-in-behavior 와 같은 방식). docs/product/51d. */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutoReplyMode, AutoReplyTopic, AutoReplyView } from "@/lib/ai/auto-reply-types";

const h = vi.hoisted(() => ({
  setMode: vi.fn(),
  getView: vi.fn(),
  sign: vi.fn(),
  topics: { current: null as null | { view: AutoReplyView; onMode: (key: string, mode: AutoReplyMode) => void } },
}));
vi.mock("@/actions/ai-auto-reply", () => ({
  getAutoReplyView: h.getView,
  setAutoReplyTopicMode: h.setMode,
  saveAutoReplyBuilding: vi.fn(),
  saveAutoReplyConditions: vi.fn(),
  saveAutoReplyHandoffWords: vi.fn(),
  setAutoReplyPaused: vi.fn(),
  setAutoReplyStaffOnlyTopic: vi.fn(),
  startAutoReply: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/actions/ai-setup", () => ({ signAiConsents: h.sign }));
vi.mock("@/components/admin/ai-auto-reply/auto-reply-panels", () => ({ BuildingPanel: () => null, StaffPanel: () => null, TimePanel: () => null }));
vi.mock("@/components/admin/ai-auto-reply/auto-reply-sections", () => ({
  BuildingsView: () => null,
  ConditionsView: () => null,
  StartScreen: () => null,
  TopicsView: (props: NonNullable<typeof h.topics.current>) => {
    h.topics.current = props;
    return null;
  },
}));
vi.mock("@/components/admin/shared/admin-toast", async (original) => ({
  ...(await original<typeof import("@/components/admin/shared/admin-toast")>()),
  AdminToast: ({ message }: { message: string }) => <output>{message}</output>,
}));

import { AutoReplyConsole } from "@/components/admin/ai-auto-reply/auto-reply-console";
import { modeButtonId } from "@/components/admin/ai-auto-reply/auto-reply-view";
import { aiAutoReplyDictionary } from "@/lib/ai-auto-reply-i18n";

const copy = aiAutoReplyDictionary.ko;

class FakeNode {
  [key: string]: unknown;
  attrs: Record<string, string> = {};
  childNodes: FakeNode[] = [];
  namespaceURI = "http://www.w3.org/1999/xhtml";
  nodeName: string;
  open = false;
  ownerDocument = fakeDoc;
  parentNode: FakeNode | null = null;
  style = { setProperty() {} };
  tagName: string;
  nodeType: number;
  nodeValue: string;
  constructor(name: string, nodeType = 1, nodeValue = "") {
    this.nodeName = this.tagName = name.toUpperCase();
    this.nodeType = nodeType;
    this.nodeValue = nodeValue;
  }
  get firstChild(): FakeNode | null { return this.childNodes[0] ?? null; }
  get lastChild(): FakeNode | null { return this.childNodes.at(-1) ?? null; }
  get textContent(): string { return this.nodeType === 3 ? this.nodeValue : this.childNodes.map((n) => n.textContent).join(""); }
  set textContent(text: string) { this.childNodes = text ? [new FakeNode("#text", 3, text)] : []; }
  addEventListener() {}
  removeEventListener() {}
  setAttribute(name: string, value: unknown) { this.attrs[name] = String(value); }
  removeAttribute(name: string) { delete this.attrs[name]; }
  insertBefore(node: FakeNode, before: FakeNode | null) {
    node.parentNode?.removeChild(node);
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, node);
    node.parentNode = this;
    return node;
  }
  appendChild(node: FakeNode) { return this.insertBefore(node, null); }
  removeChild(node: FakeNode) {
    this.childNodes = this.childNodes.filter((n) => n !== node);
    node.parentNode = null;
    return node;
  }
  focus() { fakeDoc.activeElement = this; }
  showModal() { this.open = true; }
  close() {
    if (!this.open) return;
    this.open = false;
    (this.props.onClose as () => void)();
  }
  get props(): Record<string, unknown> {
    return this[Object.keys(this).find((k) => k.startsWith("__reactProps$"))!] as Record<string, unknown>;
  }
  all(): FakeNode[] { return [this, ...this.childNodes.flatMap((n) => n.all())]; }
}
const menu = { focus: vi.fn() };
const fakeDoc = Object.assign(new EventTarget(), {
  activeElement: null as FakeNode | null, body: {}, nodeType: 9, visibilityState: "visible",
  createElement: (name: string) => new FakeNode(name),
  createElementNS: (_ns: string, name: string) => new FakeNode(name),
  createTextNode: (text: string) => new FakeNode("#text", 3, text),
  getElementById: (id: string) => (id === modeButtonId("wifi") ? menu : null),
});

const topic = (patch: Partial<AutoReplyTopic> = {}): AutoReplyTopic => ({
  key: "wifi", name: "와이파이", companyRule: false, state: "ready", mode: "confirm", samples: 41, excluded: 0, matchPct: 97, reaskPct: 2, answeredBuildings: "all", stopped: null, ...patch,
});
const view = (patch: Partial<AutoReplyView> = {}): AutoReplyView => ({
  canManage: true, canPause: true, aiOn: true, sendingOn: true, autoSendAgreed: false, startedAt: "2026-12-20T00:00:00Z", pausedAt: null, timezone: "Asia/Tokyo",
  conditions: { schedule: { mode: "always" }, waitMinutes: 15, channels: ["airbnb"], stages: ["staying"] },
  handoffWords: [], thresholds: { minSamples: 30, minMatchPct: 85, maxReaskPct: 10 }, disclosure: "",
  topics: [topic()], buildings: [], today: { answered: 0, handedOff: 0 }, ...patch,
});

let box: FakeNode;
let unmount: () => Promise<void>;
async function mount(initialView: AutoReplyView) {
  const { createRoot } = await import("react-dom/client");
  box = new FakeNode("div");
  const root = createRoot(box as unknown as Element);
  await act(async () => root.render(<AutoReplyConsole copy={copy} locale="ko" initialView={initialView} viewLangOptions={[]} supportMode={false} />));
  let gone = false;
  unmount = async () => {
    if (gone) return;
    gone = true;
    await act(async () => root.unmount());
  };
}
const pick = (mode: AutoReplyMode, key = "wifi") => act(async () => h.topics.current!.onMode(key, mode));
const modeNow = () => h.topics.current!.view.topics[0].mode;
const dialog = () => box.all().find((n) => n.nodeName === "DIALOG" && n.open) ?? null;
const within = (test: (n: FakeNode) => boolean) => dialog()!.all().find(test)!;
const button = (text: string) => within((n) => n.nodeName === "BUTTON" && n.textContent === text);
const click = (node: FakeNode) => act(async () => (node.props.onClick as () => void)());
const check = () => act(async () => (within((n) => n.nodeName === "INPUT").props.onChange as (e: unknown) => void)({ target: { checked: true } }));
const alertText = () => dialog()?.all().find((n) => n.attrs.role === "alert")?.textContent ?? null;
const toastText = () => box.all().find((n) => n.nodeName === "OUTPUT")?.textContent ?? null;
const agree = async () => {
  await check();
  await click(button(copy.consent.agree));
};

beforeEach(() => {
  vi.stubGlobal("document", fakeDoc);
  vi.stubGlobal("window", Object.assign(new EventTarget(), { HTMLIFrameElement: class {}, document: fakeDoc, setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {}, matchMedia: () => ({ matches: false }) }));
  vi.stubGlobal("self", globalThis);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fakeDoc.activeElement = null;
  menu.focus.mockReset();
  h.setMode.mockReset().mockResolvedValue({ ok: true });
  h.sign.mockReset().mockResolvedValue({ ok: true, state: {} });
  // 다시 받기는 기본으로 실패 — 화면이 스스로 든 값을 본다.
  h.getView.mockReset().mockResolvedValue({ ok: false, error: "failed" });
});
afterEach(async () => {
  await unmount();
  vi.unstubAllGlobals();
});

describe("자동 발송 고르기", () => {
  it("동의 전이면 창을 열고 아무것도 저장하지 않는다 — 주제 이름과 기다리는 시간이 들어간다", async () => {
    await mount(view());
    await pick("auto");
    expect(dialog()!.textContent).toContain("와이파이 답변을 AI가 자동으로 보낼까요?");
    expect(dialog()!.textContent).toContain("직원이 15분 동안 답하지 않으면 보내요");
    expect(button(copy.consent.agree).props.disabled).toBe(true);
    expect(modeNow()).toBe("confirm");
    expect(h.setMode).not.toHaveBeenCalled();
    expect(h.sign).not.toHaveBeenCalled();
  });

  it("동의했으면 창 없이 바로 켠다", async () => {
    await mount(view({ autoSendAgreed: true }));
    await pick("auto");
    expect(dialog()).toBeNull();
    expect(h.setMode).toHaveBeenCalledWith("wifi", "auto");
    expect(modeNow()).toBe("auto");
  });

  it("다른 방식은 동의를 묻지 않는다", async () => {
    await mount(view());
    await pick("draft");
    expect(dialog()).toBeNull();
    expect(h.setMode).toHaveBeenCalledWith("wifi", "draft");
  });

  it("취소하면 방식은 그대로, 초점은 그 메뉴로", async () => {
    await mount(view());
    await pick("auto");
    await click(button(copy.consent.cancel));
    expect(dialog()).toBeNull();
    expect(modeNow()).toBe("confirm");
    expect(h.sign).not.toHaveBeenCalled();
    expect(menu.focus).toHaveBeenCalledTimes(1);
  });

  it("전문은 눌러야 펼쳐진다", async () => {
    await mount(view());
    await pick("auto");
    const list = () => within((n) => n.nodeName === "UL");
    expect(list().props.hidden).toBe(true);
    await click(button(copy.consent.full));
    expect(list().props.hidden).toBe(false);
    expect(list().childNodes).toHaveLength(5);
    expect(button(copy.consent.fullClose).attrs["aria-expanded"]).toBe("true");
  });
});

describe("동의하고 켜기", () => {
  it("서명한 뒤 켜고 창을 닫는다. 다음 주제부터는 묻지 않는다", async () => {
    await mount(view());
    await pick("auto");
    await agree();
    expect(h.sign).toHaveBeenCalledWith(["auto_send_terms"]);
    expect(h.setMode).toHaveBeenCalledWith("wifi", "auto");
    expect(h.sign.mock.invocationCallOrder[0]).toBeLessThan(h.setMode.mock.invocationCallOrder[0]);
    expect(dialog()).toBeNull();
    expect(modeNow()).toBe("auto");
    expect(h.topics.current!.view.autoSendAgreed).toBe(true);
  });

  it("두 번 눌러도 한 번만 서명한다", async () => {
    let release!: (value: unknown) => void;
    h.sign.mockReturnValue(new Promise((resolve) => (release = resolve)));
    await mount(view());
    await pick("auto");
    await check();
    const go = button(copy.consent.agree);
    const press = go.props.onClick as () => void;
    await act(async () => {
      press();
      press();
    });
    expect(h.sign).toHaveBeenCalledTimes(1);
    expect(button(copy.consent.agree).props.disabled).toBe(true);
    await act(async () => release({ ok: true, state: {} }));
    expect(dialog()).toBeNull();
  });

  it("서명이 실패하면 창 안에 이유를 적고 켜지 않는다", async () => {
    h.sign.mockResolvedValue({ ok: false, error: "forbidden" });
    await mount(view());
    await pick("auto");
    await agree();
    expect(alertText()).toBe(copy.errors.forbidden);
    expect(h.setMode).not.toHaveBeenCalled();
    expect(modeNow()).toBe("confirm");
  });

  it("서명 요청이 던져도 창 안에 이유가 남는다", async () => {
    h.sign.mockRejectedValue(new Error("network"));
    await mount(view());
    await pick("auto");
    await agree();
    expect(alertText()).toBe(copy.errors.failed);
  });

  it("서명은 됐는데 켜기가 실패하면 창 안에만 알리고, 다시 고를 때 묻지 않는다", async () => {
    h.setMode.mockResolvedValueOnce({ ok: false, error: "not_ready" });
    await mount(view());
    await pick("auto");
    await agree();
    expect(alertText()).toBe(copy.errors.not_ready);
    expect(toastText()).toBeNull();
    expect(modeNow()).toBe("confirm");
    await click(button(copy.consent.cancel));
    await pick("auto");
    expect(dialog()).toBeNull();
    expect(h.sign).toHaveBeenCalledTimes(1);
    expect(modeNow()).toBe("auto");
  });

  it("켜기만 실패했을 때 창에서 다시 누르면 서명을 또 하지 않는다", async () => {
    h.setMode.mockResolvedValueOnce({ ok: false, error: "failed" });
    await mount(view());
    await pick("auto");
    await agree();
    await click(button(copy.consent.agree));
    expect(h.sign).toHaveBeenCalledTimes(1);
    expect(h.setMode).toHaveBeenCalledTimes(2);
    expect(dialog()).toBeNull();
  });
});

/** 요청을 붙잡아 두고 나중에 답한다. */
function hold(fn: { mockReturnValueOnce: (value: Promise<unknown>) => unknown }) {
  let release!: (value: unknown) => void;
  fn.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
  return (value: unknown) => act(async () => release(value));
}
const signedOk = { ok: true, state: {} };
/** 저장 중 Esc 를 거듭 누르면 브라우저가 cancel 을 막아도 창을 닫는다. */
const forceClose = () => act(async () => dialog()!.close());

describe("서명을 기다리는 동안 창이 닫혔을 때", () => {
  it("그새 고른 「초안만」을 자동 발송이 덮지 않는다 — 동의는 남고 새 값을 다시 받는다", async () => {
    const answer = hold(h.sign);
    await mount(view());
    await pick("auto");
    await agree();
    await forceClose();
    await pick("draft");
    await answer(signedOk);
    expect(h.setMode.mock.calls).toEqual([["wifi", "draft"]]);
    expect(modeNow()).toBe("draft");
    expect(h.topics.current!.view.autoSendAgreed).toBe(true);
    expect(h.getView).toHaveBeenCalledTimes(1);
  });

  it("아무것도 고르지 않았어도 켜지 않는다", async () => {
    const answer = hold(h.sign);
    await mount(view());
    await pick("auto");
    await agree();
    await forceClose();
    await answer(signedOk);
    expect(h.setMode).not.toHaveBeenCalled();
    expect(modeNow()).toBe("confirm");
    expect(h.getView).toHaveBeenCalledTimes(1);
  });

  it("창을 다시 열었으면 새 창에서 누를 때만 켠다 — 서명은 또 하지 않는다", async () => {
    const answer = hold(h.sign);
    await mount(view());
    await pick("auto");
    await agree();
    await forceClose();
    await pick("auto");
    await answer(signedOk);
    expect(h.setMode).not.toHaveBeenCalled();
    expect(dialog()).not.toBeNull();
    await agree();
    expect(h.sign).toHaveBeenCalledTimes(1);
    expect(h.setMode.mock.calls).toEqual([["wifi", "auto"]]);
    expect(dialog()).toBeNull();
  });

  it("화면을 떠났으면 켜지 않는다", async () => {
    const answer = hold(h.sign);
    await mount(view());
    await pick("auto");
    await agree();
    await unmount();
    await answer(signedOk);
    expect(h.setMode).not.toHaveBeenCalled();
  });

  it("켜기 요청 중에 닫고 다른 방식을 고르면 나중에 고른 값이 남는다", async () => {
    const answer = hold(h.setMode);
    await mount(view());
    await pick("auto");
    await agree();
    await forceClose();
    await pick("draft");
    await answer({ ok: true });
    expect(h.setMode.mock.calls).toEqual([["wifi", "auto"], ["wifi", "draft"]]);
    expect(modeNow()).toBe("draft");
  });

  it("저장 중의 Esc 는 막고, 저장 전의 Esc 는 닫게 둔다", async () => {
    const answer = hold(h.sign);
    await mount(view());
    await pick("auto");
    const esc = async () => {
      const preventDefault = vi.fn();
      await act(async () => (dialog()!.props.onCancel as (e: unknown) => void)({ preventDefault }));
      return preventDefault.mock.calls.length;
    };
    expect(await esc()).toBe(0);
    await agree();
    expect(await esc()).toBe(1);
    await answer(signedOk);
  });
});

describe("서명 전에 떠난 다시 받기", () => {
  it("늦게 도착해도 동의를 되돌리지 않는다", async () => {
    // 다른 저장이 기준 미달로 거절되면 화면이 전체를 다시 받는다 — 그 응답을 붙잡아 둔다.
    const lateView = hold(h.getView);
    await mount(view());
    h.setMode.mockResolvedValueOnce({ ok: false, error: "not_ready" });
    await pick("draft");
    expect(h.getView).toHaveBeenCalledTimes(1);
    await pick("auto");
    await agree();
    await lateView({ ok: true, view: view() });
    expect(h.topics.current!.view.autoSendAgreed).toBe(true);
    expect(modeNow()).toBe("auto");
    // 버린 만큼 켠 뒤에 다시 받는다.
    expect(h.getView).toHaveBeenCalledTimes(2);
  });
});

describe("건물마다 다른 기다리는 시간", () => {
  const building = (patch: Partial<AutoReplyView["buildings"][number]>) => ({ id: "b1", name: "하늘", enabled: true, excludedTopics: [], schedule: null, waitMinutes: null, channels: null, stages: null, ...patch });
  it.each([
    ["켜진 건물이 다른 시간", building({ waitMinutes: 0 }), true],
    ["회사와 같은 시간", building({ waitMinutes: 15 }), false],
    ["회사 기본", building({}), false],
    ["꺼진 건물", building({ enabled: false, waitMinutes: 60 }), false],
  ])("%s", async (_name, item, shown) => {
    await mount(view({ buildings: [item] }));
    await pick("auto");
    expect(dialog()!.textContent.includes("시간을 따로 정한 건물은 그 시간을 따라요")).toBe(shown);
  });
});

describe("다른 사람이 방금 동의를 거뒀을 때", () => {
  it("consent_required 면 방식을 되돌리고 창을 연다(알림은 없다)", async () => {
    h.setMode.mockResolvedValueOnce({ ok: false, error: "consent_required" });
    await mount(view({ autoSendAgreed: true }));
    await pick("auto");
    expect(modeNow()).toBe("confirm");
    expect(dialog()!.textContent).toContain("와이파이");
    expect(toastText()).toBeNull();
    await agree();
    expect(modeNow()).toBe("auto");
    expect(dialog()).toBeNull();
  });
});
