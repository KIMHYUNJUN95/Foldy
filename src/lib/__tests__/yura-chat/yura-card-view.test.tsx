import { act, useMemo } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** 확인 카드를 실제 react-dom 으로 그려 눌러 본다 — 가짜는 DOM 과 서버 액션뿐이다. */
const chat = vi.hoisted(() => ({ get: vi.fn(), list: vi.fn(), remove: vi.fn() }));
/** 대화 화면(YuraChat)이 자식에게 내려 준 것 — 목록 · 대화 · 확인 창은 그리지 않고 받은 것만 부른다. */
const child = vi.hoisted(() => ({}) as Record<"confirm" | "list" | "thread", Record<string, unknown>>);
vi.mock("next/navigation", () => {
  const router = { push() {}, refresh() {} }; // 늘 같은 것이어야 한다 — 새로 만들면 화면이 끝없이 다시 읽는다.
  return { useRouter: () => router };
});
vi.mock("@/actions/yura-chat", () => ({ deleteYuraConversationAction: chat.remove, getYuraConversationAction: chat.get, listYuraConversationsAction: chat.list }));
vi.mock("@/components/ai/yura", () => ({ Yura: () => null }));
vi.mock("@/components/ai/yura-chat/yura-chat-memory", () => ({ YuraMemoryView: () => null }));
vi.mock("@/components/ai/yura-chat/yura-chat-list", () => ({ YuraList: (props: Record<string, unknown>) => ((child.list = props), null) }));
vi.mock("@/components/ai/yura-chat/yura-chat-thread", () => ({ YuraThread: (props: Record<string, unknown>) => ((child.thread = props), null) }));
vi.mock("@/components/ai/yura-chat/yura-chat-bits", async (original) => ({
  ...(await original<object>()), YcConfirm: (props: Record<string, unknown>) => ((child.confirm = props), null), YcMenu: () => null, YcToast: () => null,
}));
const h = vi.hoisted(() => ({ cancel: vi.fn(), haptic: vi.fn(), recheck: vi.fn(), review: vi.fn(), run: vi.fn(), undo: vi.fn() }));
vi.mock("@/actions/yura-actions", () => ({
  cancelYuraCardAction: h.cancel, recheckYuraCardAction: h.recheck, reviewYuraCardAction: h.review, runYuraCardAction: h.run, undoYuraCardAction: h.undo,
}));
vi.mock("@/lib/haptics", () => ({ haptic: h.haptic }));

import { AdminHoldButton } from "@/components/admin/shared/admin-hold-button";
import { useYuraCards, type YuraCards } from "@/components/ai/yura-chat/use-yura-cards";
import { YuraChat } from "@/components/ai/yura-chat/yura-chat";
import { YuraActionCard, type YuraCardHandlers } from "@/components/ai/yura-chat/yura-card";
import { reduceYuraCards, YURA_CARDS_EMPTY, type YuraCardsState } from "@/components/ai/yura-chat/yura-card-model";
import { yuraCardTexts, yuraChatStore } from "@/components/ai/yura-chat/yura-chat-store";
import type { YuraCard, YuraCardView } from "@/lib/ai-yura/actions/proposal-model";
import { YURA_CARD_COPIES, yuraChatDictionary, type YuraCardCopy } from "@/lib/yura-chat-i18n";

const t = yuraChatDictionary.ko.card;
const T0 = Date.parse("2026-12-29T12:55:00Z");
const MIN = 60_000;

type Handler = (event?: unknown) => unknown;
class FakeNode {
  [key: string]: unknown;
  attrs: Record<string, string> = {};
  childNodes: FakeNode[] = [];
  namespaceURI = "http://www.w3.org/1999/xhtml";
  nodeName: string;
  offsetHeight = 100;
  ownerDocument = fakeDoc;
  parentNode: FakeNode | null = null;
  style = { setProperty() {} };
  tagName: string;
  constructor(name: string, public nodeType = 1, public nodeValue = "") {
    this.nodeName = this.tagName = name.toUpperCase();
  }
  get firstChild(): FakeNode | null { return this.childNodes[0] ?? null; }
  get lastChild(): FakeNode | null { return this.childNodes.at(-1) ?? null; }
  get children(): FakeNode[] { return this.childNodes.filter((n) => n.nodeType === 1); }
  get parentElement(): FakeNode | null { return this.parentNode; }
  get textContent(): string { return this.nodeType === 3 ? this.nodeValue : this.childNodes.map((n) => n.textContent).join(""); }
  set textContent(text: string) { this.childNodes = text ? [new FakeNode("#text", 3, text)] : []; }
  addEventListener() {}
  removeEventListener() {}
  animate() {}
  closest() { return null; }
  contains(node: FakeNode) { return this.all().includes(node); }
  setPointerCapture() {}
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
    if (fakeDoc.activeElement && node.contains(fakeDoc.activeElement)) fakeDoc.activeElement = null;
    this.childNodes = this.childNodes.filter((n) => n !== node);
    node.parentNode = null;
    return node;
  }
  focus() { fakeDoc.activeElement = this; }
  get props(): Record<string, unknown> { return this[Object.keys(this).find((k) => k.startsWith("__reactProps$"))!] as Record<string, unknown>; }
  all(): FakeNode[] { return [this, ...this.childNodes.flatMap((n) => n.all())]; }
}
let box: FakeNode;
const fakeDoc = Object.assign(new EventTarget(), {
  activeElement: null as FakeNode | null, body: {}, nodeType: 9, visibilityState: "visible",
  createElement: (name: string) => new FakeNode(name),
  createElementNS: (_ns: string, name: string) => new FakeNode(name),
  createTextNode: (text: string) => new FakeNode("#text", 3, text),
  getElementById: (id: string) => box.all().find((n) => n.attrs.id === id || n.id === id) ?? null,
});

const COPY: YuraCardCopy = {
  busy: "만드는 중", button: "만들기", confirm: "{to} 님에게 보낼까요?", done: "만들었어요", place: "업무 관리", title: "할 일 만들기", words: { title: "제목" },
};
const CARD: YuraCard = { copy: "v_task", fields: [{ label: "title", value: { t: "text", v: "비품" } }], notify: { count: 1, kind: "people", names: ["박민지"] }, press: "tap", undoable: true };
const REPLY: YuraCard = { ...CARD, body: { editable: true, maxLength: 20, text: "안녕하세요" }, notify: { kind: "none" }, outside: { channel: "Airbnb", to: "Emma" }, undoable: false };

/** 서버의 시계는 기기보다 이만큼 앞선다. */
let ahead = 0;
const serverNow = () => Date.now() + ahead;
let db: Map<string, YuraCardView>;
const seen = (row: YuraCardView): YuraCardView => {
  const now = serverNow();
  const late = row.status === "pending" && Date.parse(row.expiresAt) <= now;
  return { ...row, ...(late ? { canRecheck: true, status: "expired" as const } : {}), serverNow: new Date(now).toISOString() };
};
const save = (id: string, over: Partial<YuraCardView>) => {
  db.set(id, { ...db.get(id)!, ...over });
  return { data: { card: seen(db.get(id)!) }, ok: true as const };
};
const made = (over: Partial<YuraCardView> = {}): YuraCardView => ({
  canRecheck: false, card: CARD, createdAt: new Date(serverNow()).toISOString(), expiresAt: new Date(serverNow() + 10 * MIN).toISOString(), finishedAt: null, id: "p1", messageId: "m1", reason: null,
  replacedBy: null, result: null, risk: "low", serverNow: new Date(serverNow()).toISOString(), status: "pending", tool: "v_task", undoUntil: null, ...over,
});
const done = (): Partial<YuraCardView> => ({ finishedAt: new Date(serverNow()).toISOString(), result: { done: 1, failed: [], failedCount: 0 }, status: "executed", undoUntil: new Date(serverNow() + 10 * MIN).toISOString() });

let cards: YuraCards;
let reads: string[][];
let offline: boolean;
const say = vi.fn();
function Page({ seed }: { seed: YuraCardsState | null }) {
  const held = useYuraCards({
    reread: async (messageIds: readonly string[] = []) => {
      reads.push([...messageIds]);
      return offline ? null : [...db.values()].map(seen);
    },
    seed,
  });
  // eslint-disable-next-line react-hooks/globals -- 시험이 밖에서 보려고 꺼낸다.
  cards = held;
  const { act: press, back, refresh, reopen } = held;
  const on = useMemo<YuraCardHandlers>(() => ({ act: press, back, navigate: () => {}, refresh: () => void refresh(), reopen, say }), [press, back, refresh, reopen]);
  return Object.values(held.state.byId).map((item) => <YuraActionCard key={item.view.id} held={item} now={held.now} locale="ko" timeZone="Asia/Tokyo" surface="admin" on={on} />);
}
let unmount: () => Promise<void> = async () => {};
async function render(node: React.ReactNode) {
  const { createRoot } = await import("react-dom/client");
  box = new FakeNode("div");
  const root = createRoot(box as unknown as Element);
  await act(async () => root.render(node));
  let gone = false;
  unmount = async () => {
    if (!gone) await act(async () => root.unmount());
    gone = true;
  };
}
async function open(row: YuraCardView, seed?: YuraCardsState) {
  db = new Map([[row.id, row]]);
  await render(<Page seed={seed ?? reduceYuraCards(YURA_CARDS_EMPTY, { cards: [seen(row)], now: Date.now(), type: "load" })} />);
}
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const button = (text: string) => {
  const hit = box.all().find((n) => (n.nodeName === "BUTTON" || n.nodeName === "A") && n.textContent.startsWith(text));
  if (!hit) throw new Error(`no button ${text} in: ${box.textContent}`);
  return hit;
};
const fire = (node: FakeNode, name: string, event: object = {}) =>
  act(async () => void (await (node.props[name] as Handler | undefined)?.({ button: 0, currentTarget: node, detail: 1, height: 20, nativeEvent: {}, pointerId: 1, pointerType: "mouse", pressure: 0.5, preventDefault() {}, target: node, width: 20, ...event })));
const click = (text: string) => fire(button(text), "onClick");
const face = (id = "p1") => box.all().find((n) => n.attrs["data-card"] === id)?.attrs["data-face"];
const shown = () => box.textContent.replace(/[\u2068\u2069]/g, "").replace(/\u00a0/g, " ");
const lines = () => box.all().filter((n) => n.nodeName === "LI").map((n) => n.textContent);

beforeEach(() => {
  vi.useFakeTimers({ now: T0, toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
  vi.stubGlobal("document", fakeDoc);
  vi.stubGlobal("window", Object.assign(new EventTarget(), { document: fakeDoc, HTMLIFrameElement: class {}, matchMedia: () => ({ matches: false }) }));
  vi.stubGlobal("self", globalThis);
  vi.stubGlobal("Node", FakeNode);
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  fakeDoc.activeElement = null;
  ahead = 0;
  reads = [];
  offline = false;
  say.mockReset();
  for (const mock of [...Object.values(chat), ...Object.values(h)]) mock.mockReset();
  h.run.mockImplementation(async ({ id }) => save(id, done()));
  h.undo.mockImplementation(async ({ id }) => save(id, { status: "undone", undoUntil: null }));
  h.cancel.mockImplementation(async ({ id }) => save(id, { status: "cancelled" }));
  h.review.mockImplementation(async ({ id }) => ({ data: { ...save(id, {}).data, reviewToken: "token-1" }, ok: true }));
  YURA_CARD_COPIES.v_task = { en: COPY, ja: COPY, ko: COPY };
});
afterEach(async () => {
  await unmount();
  delete YURA_CARD_COPIES.v_task;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("누르기", () => {
  it("서버가 됐다고 한 뒤에만 됐다고 보이고 성공 진동을 준다", async () => {
    let answer!: () => void;
    h.run.mockImplementation(({ id }) => new Promise((resolve) => (answer = () => resolve(save(id, done())))));
    await open(made());
    await click("만들기");
    expect(face()).toBe("ask1");
    expect(h.haptic).not.toHaveBeenCalledWith("success");
    await act(async () => answer());
    expect(face()).toBe("end:done");
    expect(h.haptic).toHaveBeenCalledWith("success");
  });
  it("빨리 두 번 눌러도 한 번만 보낸다", async () => {
    await open(made());
    const go = button("만들기").props.onClick as Handler;
    await act(async () => void (go(), go(), cards.act("p1", "run")));
    expect(h.run).toHaveBeenCalledTimes(1);
  });
  it("0.3초 넘게 걸리면 하고 있는 일을 낭독기에도 알린다", async () => {
    h.run.mockImplementation(() => new Promise(() => {}));
    await open(made());
    await click("만들기");
    expect(say).not.toHaveBeenCalled();
    await pass(320);
    expect(button("만드는 중").textContent).toBe("만드는 중");
    expect(say).toHaveBeenCalledWith("만드는 중");
  });
  it("높음은 확인 단계를 지나야 실행되고, 바뀐 뒤 0.5초는 누름을 받지 않고, 확인 표시를 함께 보낸다", async () => {
    await open(made({ card: REPLY, risk: "high" }));
    await click(t.nextRecipient);
    expect([h.review.mock.calls.length, h.run.mock.calls.length, face()]).toEqual([1, 0, "ask2"]);
    await click("만들기");
    await pass(450);
    await click("만들기");
    expect(h.run).not.toHaveBeenCalled();
    await pass(100);
    await click("만들기");
    expect(h.run.mock.calls).toEqual([[{ id: "p1", reviewToken: "token-1" }]]);
  });
  it("고친 글은 확인할 때 함께 보내고, 비었거나 길면 까닭을 따로 말하고 보내지 않는다", async () => {
    await open(made({ card: REPLY, risk: "high" }));
    const type = (value: string) => fire(box.all().find((n) => n.nodeName === "TEXTAREA")!, "onChange", { target: { value } });
    await type(" ");
    expect(shown()).toContain(t.note.empty_text);
    await type("가".repeat(21));
    expect(shown()).toContain("20자까지");
    await click(t.nextRecipient);
    expect(h.review).not.toHaveBeenCalled();
    await type("고친 글");
    await click(t.nextRecipient);
    expect(h.review).toHaveBeenCalledWith({ id: "p1", text: "고친 글" });
  });
  it("모르겠다는 답을 실패로 보이지 않는다", async () => {
    h.run.mockImplementation(async ({ id }) => save(id, { status: "unknown" }));
    await open(made());
    await click("만들기");
    expect(face()).toBe("end:unknown");
    expect(shown()).toContain(t.end.unknown.title);
    expect(h.haptic).not.toHaveBeenCalledWith("success");
  });
  it("거절된 뒤에도 초점은 누른 버튼에 남는다", async () => {
    let refuse!: () => void;
    h.run.mockImplementation(() => new Promise((resolve) => (refuse = () => resolve({ error: "failed", ok: false }))));
    await open(made({ card: { ...CARD, press: "hold" } }));
    const go = button("만들기");
    go.focus();
    await fire(go, "onKeyDown", { key: "Enter" });
    await pass(650);
    // 진짜 disabled 는 브라우저가 초점을 body 로 떨어뜨린다.
    expect([go.props.disabled, go.attrs["aria-disabled"]]).toEqual([false, "true"]);
    await act(async () => refuse());
    expect(h.run).toHaveBeenCalledTimes(1);
    expect(shown()).toContain(t.note.failed);
    expect(fakeDoc.activeElement === go).toBe(true);
  });
});

describe("무엇이 일어나는지 말하기", () => {
  it("되돌릴 수 없으면 그렇게 적는다", async () => {
    await open(made({ card: { ...CARD, undoable: false } }));
    expect(shown()).toContain(t.noUndo);
  });
  it("모두에게 가는 알림은 몇 명인지 적는다", async () => {
    await open(made({ card: { ...CARD, notify: { count: 12, kind: "everyone" } } }));
    expect(shown()).toContain("직원 12명 모두에게 알림이 가요");
    expect(shown()).not.toContain(t.notifyNone);
  });
  it("밖으로 나가는 카드도 알림 받는 직원을 두 단계 모두에서 보인다", async () => {
    await open(made({ card: { ...REPLY, notify: CARD.notify }, risk: "high" }));
    expect(lines()).toEqual(["Airbnb · Emma 님에게 바로 나가요", expect.stringContaining("박민지")]);
    await click(t.nextRecipient);
    expect(face()).toBe("ask2");
    expect(lines()).toEqual([expect.stringContaining("박민지")]);
  });
  it("적을 것이 없으면 빈 목록을 그리지 않는다", async () => {
    await open(made({ card: REPLY, risk: "high" }));
    expect(box.all().filter((n) => n.nodeName === "UL" && n.childNodes.length === 0)).toEqual([]);
  });
  it("보내지 못했으면 쓴 글이 남아 있다고 말한다", async () => {
    await open(made({ canRecheck: true, card: REPLY, reason: "send_failed", risk: "high", status: "failed" }));
    expect(shown()).toContain(t.bodyWritten);
  });
  it("글을 고치다 시간이 지나면 고친 글 이야기는 한 번, 한 문단에서만 한다", async () => {
    await open(made({ canRecheck: true, card: { ...REPLY, body: { ...REPLY.body!, edited: true } }, risk: "high", status: "expired" }));
    const text = box.all().filter((n) => n.nodeName === "P").map((n) => n.textContent);
    expect(text.filter((line) => line.includes(t.bodyKept))).toHaveLength(1);
    expect(text.find((line) => line.includes(t.bodyKept))).toContain("할 일 만들기");
    expect(shown()).not.toContain("바뀐 것은 없어요");
  });
});

describe("만료되는 순간", () => {
  it("다른 기기가 실행했으면 실행하지 않았다고 말하지 않는다", async () => {
    await open(made());
    save("p1", done());
    offline = true;
    await pass(10 * MIN + 100);
    expect(reads.length).toBeGreaterThan(0);
    expect(face()).toBe("end:late_unknown");
    expect(shown()).not.toContain("바뀐 것은 없어요");
    expect(shown()).toContain(t.checkStatus);
    offline = false;
    await click(t.checkStatus);
    expect(face()).toBe("end:done");
  });
  it("서버가 만료라고 답한 뒤에야 바뀐 것이 없다고 말한다", async () => {
    await open(made());
    await pass(10 * MIN + 100);
    expect(face()).toBe("end:expired");
    expect(shown()).toContain("바뀐 것은 없어요");
    expect(shown()).toContain(t.recheck);
    const count = reads.length;
    await pass(5 * MIN);
    expect(reads.length).toBe(count);
  });
});

describe("끊김", () => {
  const cut = async () => {
    h.run.mockImplementation(async () => {
      throw new Error("network");
    });
    await open(made());
    await click("만들기");
  };
  it("실패로도 성공으로도 보이지 않는다", async () => {
    await cut();
    expect(face()).toBe("end:lost");
    expect(h.haptic).not.toHaveBeenCalledWith("success");
    expect(h.haptic).not.toHaveBeenCalledWith("error");
  });
  it("늦게 끝난 실행을 놓치지 않는다 — 아직 기다림이라는 답 하나로 단정하지 않는다", async () => {
    await cut();
    await pass(4_000);
    expect(face()).toBe("end:lost");
    save("p1", done());
    await pass(6_000);
    expect(face()).toBe("end:done");
  });
  it("한동안 기록이 없으면 다시 누르게 하고, 그 뒤에도 늦은 실행을 본다", async () => {
    await cut();
    await pass(20_000);
    expect(face()).toBe("ask1");
    expect(shown()).toContain(t.note.network);
    save("p1", done());
    await pass(31_000);
    expect(face()).toBe("end:done");
  });
  it("기기 시계가 틀려도 끊긴 뒤의 답으로만 맞춘다", async () => {
    for (const offset of [3 * 60 * MIN, -3 * 60 * MIN]) {
      ahead = offset;
      await cut();
      await pass(4_000);
      expect(face()).toBe("end:lost");
      await pass(16_000);
      expect(face()).toBe("ask1");
      await unmount();
    }
  });
  it("카드가 최근 100줄 밖이면 그 답을 콕 집어 읽고, 그래도 없으면 모른다고 말하고 그만 읽는다", async () => {
    await cut();
    expect(reads.at(-1)).toEqual(["m1"]);
    db.clear();
    await pass(3_100);
    expect(face()).toBe("end:unknown");
    const count = reads.length;
    await pass(2 * MIN);
    expect(reads.length).toBe(count);
  });
});

describe("다시 읽기", () => {
  it("다른 곳에서 실행 중인 카드는 끝날 때까지 다시 읽는다", async () => {
    await open(made({ status: "executing" }));
    save("p1", done());
    await pass(3_100);
    expect(face()).toBe("end:done");
  });
  it("창으로 돌아오면 다시 읽는다", async () => {
    await open(made());
    save("p1", done());
    await act(async () => void fakeDoc.dispatchEvent(new Event("visibilitychange")));
    expect(face()).toBe("end:done");
  });
  it("누르던 중에 화면이 다시 붙으면 끊겼다고 말하지 않고 서버에서 맞춘다", async () => {
    h.run.mockImplementation(() => new Promise(() => {}));
    await open(made());
    await click("만들기");
    const kept = cards.state;
    await unmount();
    await open(db.get("p1")!, kept);
    expect(face()).toBe("end:checking");
    expect(shown()).not.toContain("끊");
    save("p1", done());
    await pass(3_100);
    expect(face()).toBe("end:done");
  });
});

describe("고치던 글", () => {
  it("사람 · 회사가 바뀌면 비운다", () => {
    yuraChatStore.open("one");
    yuraCardTexts.set("p9", "앞 사람의 글");
    yuraChatStore.reset("two");
    expect(yuraCardTexts.get("p9")).toBeNull();
  });
  it("취소하면 비우고, 대화를 지우면 그 대화 것만 비운다", async () => {
    await open(made());
    yuraCardTexts.set("p1", "글");
    await click(t.cancel);
    expect(yuraCardTexts.get("p1")).toBeNull();
    yuraChatStore.setCurrent("c1");
    yuraCardTexts.set("p1", "하나");
    yuraChatStore.setCurrent("c2");
    yuraCardTexts.set("p2", "둘");
    yuraCardTexts.forget("c1");
    expect([yuraCardTexts.get("p1"), yuraCardTexts.get("p2")]).toEqual([null, "둘"]);
  });
});

describe("대화 화면에 이어진 카드", () => {
  const talk = { archivedAt: null, createdAt: new Date(T0).toISOString(), favoritedAt: null, id: "c1", lastMessageAt: new Date(T0).toISOString(), title: "대화" };
  const line = (id: string, seq: number) => ({ content: "글", createdAt: talk.createdAt, evidence: [], id, role: "assistant", seq });
  const call = (from: "confirm" | "list", name: string, ...args: unknown[]) => act(async () => void (await (child[from][name] as Handler | ((...rest: unknown[]) => unknown))(...(args as [unknown]))));
  const openTalk = async () => {
    const owner = yuraChatStore.get().owner ?? "me";
    yuraChatStore.open(owner);
    chat.list.mockResolvedValue({ data: { items: [talk], nextCursor: null, owner }, ok: true });
    chat.remove.mockResolvedValue({ data: {}, ok: true });
    await render(<YuraChat surface="admin" manage={false} locale="ko" timeZone="Asia/Tokyo" onClose={() => {}} />);
    await call("list", "onOpen", talk.id);
  };
  it("최근 100줄보다 앞의 카드는 그 답만 따로 읽어 맞춘다", async () => {
    let row = made();
    chat.get.mockImplementation(async ({ before, limit }: { before?: number; limit?: number }) => {
      const recent = limit === 100;
      return { data: { cards: recent || (before !== undefined && before !== 8) ? [] : [seen(row)], conversation: talk, hasMore: false, messages: [recent ? line("m200", 200) : line("m1", 7)] }, ok: true };
    });
    h.run.mockImplementation(async () => {
      row = { ...row, ...done() };
      throw new Error("network");
    });
    await openTalk();
    const { act: press } = child.thread.cardOn as YuraCardHandlers;
    await act(async () => press("p1", "run"));
    expect(chat.get).toHaveBeenLastCalledWith({ before: 8, id: "c1", limit: 1 });
    const held = (child.thread.cards as YuraCards).state.byId.p1;
    expect([held.view.status, held.lost]).toEqual(["executed", null]);
  });
  it("대화를 지우면 그 대화에서 고치던 글도 비운다", async () => {
    chat.get.mockResolvedValue({ data: { cards: [], conversation: talk, hasMore: false, messages: [] }, ok: true });
    await openTalk();
    yuraCardTexts.set("p1", "고치던 글");
    await call("list", "onAction", "delete", talk);
    expect(yuraCardTexts.get("p1")).toBe("고치던 글");
    await call("confirm", "onConfirm");
    expect(chat.remove).toHaveBeenCalledWith({ id: "c1" });
    expect(yuraCardTexts.get("p1")).toBeNull();
  });
});

describe("꾹 누르기", () => {
  const hold = () => open(made({ card: { ...CARD, press: "hold" } }));
  const hint = () => box.all().find((n) => n.nodeName === "P" && n.textContent === t.holdHint && !String(n.attrs.class ?? "").includes("sr-only"));
  it("짧게 누르면 실행하지 않고 꾹 눌러 달라고 보여 준다 — 여러 번 눌러도 같다", async () => {
    await hold();
    expect(hint()).toBeUndefined();
    for (let i = 0; i < 3; i += 1) {
      await fire(button("만들기"), "onPointerDown");
      await pass(100);
      await fire(button("만들기"), "onPointerUp");
      await fire(button("만들기"), "onClick");
      await pass(700);
    }
    expect(h.run).not.toHaveBeenCalled();
    expect(hint()).toBeDefined();
  });
  it("0.6초 누르고 있으면 실행하고, 손을 뗄 때의 click 은 세지 않는다", async () => {
    h.run.mockImplementation(async () => ({ error: "failed", ok: false }));
    await hold();
    const go = button("만들기");
    await fire(go, "onPointerDown");
    await pass(620);
    expect(h.run).toHaveBeenCalledTimes(1);
    await fire(go, "onPointerUp");
    await fire(go, "onClick");
    expect(hint()).toBeUndefined();
  });
  it.each([["누름만 오는 것", false], ["손가락 흉내가 같이 오는 것", true]])("낭독기의 누름은 한 번 더 확인한 뒤 실행한다 — %s", async (_name, pointer) => {
    await hold();
    const press = async () => {
      const go = button("만들기");
      if (pointer) {
        await fire(go, "onPointerDown", { detail: 0, height: 0, pressure: 0, width: 0 });
        await fire(go, "onPointerUp", { detail: 0, height: 0, pressure: 0, width: 0 });
      }
      await fire(go, "onClick", { detail: pointer ? 1 : 0 });
    };
    await press();
    expect(h.run).not.toHaveBeenCalled();
    expect(shown()).toContain(t.holdAgain);
    await press(); // 바로 이어 온 누름은 세지 않는다
    expect(h.run).not.toHaveBeenCalled();
    await pass(600);
    await press();
    expect(h.run).toHaveBeenCalledTimes(1);
  });
  it("크기 · 힘이 없는 포인터라도 정말 꾹 누르면 실행한다", async () => {
    await hold();
    await fire(button("만들기"), "onPointerDown", { height: 1, pressure: 0, width: 1 });
    await pass(620);
    expect(h.run).toHaveBeenCalledTimes(1);
  });
  it("낭독기 확인을 기다리는 중에도 손가락으로 짧게 누른 것은 실행하지 않는다", async () => {
    await hold();
    await fire(button("만들기"), "onClick", { detail: 0 });
    await pass(600);
    await fire(button("만들기"), "onPointerDown");
    await fire(button("만들기"), "onPointerUp");
    await fire(button("만들기"), "onClick");
    expect(h.run).not.toHaveBeenCalled();
  });
  it("누르는 법은 버튼 이름이 아니라 설명으로 붙는다", async () => {
    await hold();
    const go = button("만들기");
    expect(go.all().some((n) => n.textContent === t.holdHint)).toBe(false);
    expect((fakeDoc.getElementById(go.attrs["aria-describedby"]) as FakeNode | null)?.textContent).toBe(t.holdHint);
  });
  it("Enter 를 누른 채 떠나면 멈춘다", async () => {
    await hold();
    const go = button("만들기");
    await fire(go, "onKeyDown", { key: "Enter" });
    await pass(100);
    await fire(go, "onBlur");
    await pass(700);
    expect(h.run).not.toHaveBeenCalled();
  });
  it("공용 버튼을 예전처럼 쓰는 화면은 그대로다 — 꾹 0.6초, 잠기면 disabled, 짧은 누름은 아무 일 없음", async () => {
    const confirm = vi.fn();
    await render(<AdminHoldButton className="btn" onConfirm={confirm}>승인</AdminHoldButton>);
    await fire(button("승인"), "onPointerDown");
    await pass(300);
    await fire(button("승인"), "onPointerUp");
    await fire(button("승인"), "onClick");
    await fire(button("승인"), "onClick", { detail: 0 });
    await pass(700);
    expect(confirm).not.toHaveBeenCalled();
    await fire(button("승인"), "onPointerDown");
    await pass(620);
    expect(confirm).toHaveBeenCalledTimes(1);
    await unmount();
    await render(<AdminHoldButton disabled onConfirm={confirm}>승인</AdminHoldButton>);
    expect(button("승인").props.disabled).toBe(true);
  });
});
