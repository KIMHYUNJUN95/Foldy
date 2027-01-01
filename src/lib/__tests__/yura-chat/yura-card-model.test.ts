import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  groupYuraCards,
  isYuraCardView,
  nextYuraCardTick,
  reduceYuraCards,
  restoreYuraCards,
  waitingYuraCard,
  yuraCardPhase,
  yuraCardsUnsettled,
  YURA_CARDS_EMPTY,
  type YuraCardOutcome,
  type YuraCardsState,
} from "@/components/ai/yura-chat/yura-card-model";
import { fillYuraText, yuraCardPlain, yuraCardText } from "@/components/ai/yura-chat/yura-card-text";
import { parseYuraStreamLine } from "@/components/ai/yura-chat/yura-chat-model";
import type { YuraCard, YuraCardView } from "@/lib/ai-yura/actions/proposal-model";
import type { Locale } from "@/lib/i18n";
import { YURA_CARD_CASES, YURA_CARD_COPIES, YURA_CARD_NOTES, yuraChatDictionary, type YuraCardCopy } from "@/lib/yura-chat-i18n";

/** 확인 카드 화면 — 상태는 서버 답만 믿는다 · 시계 · 끊김 · 문구. */
const T0 = Date.parse("2026-12-29T12:55:00Z");
const iso = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
const CARD: YuraCard = {
  copy: "t_task",
  fields: [{ label: "title", value: { t: "text", v: "비품 주문" } }, { label: "due", value: { t: "date", v: "2026-12-30" } }],
  notify: { count: 1, kind: "people", names: ["박민지"] },
  press: "tap",
  undoable: true,
};
const view = (over: Partial<YuraCardView> = {}): YuraCardView => ({
  canRecheck: false, card: CARD, createdAt: iso(0), expiresAt: iso(10), finishedAt: null, id: "p1", messageId: "m1", reason: null, replacedBy: null, result: null, risk: "low", serverNow: iso(0), status: "pending", tool: "t_task", undoUntil: null, ...over,
});
const done = (over: Partial<YuraCardView> = {}) => view({ finishedAt: iso(1), result: { done: 1, failed: [], failedCount: 0 }, serverNow: iso(1), status: "executed", undoUntil: iso(11), ...over });
const load = (cards: YuraCardView[], state: YuraCardsState = YURA_CARDS_EMPTY, now = T0) => reduceYuraCards(state, { cards, now, type: "load" });
const answer = (state: YuraCardsState, op: "run" | "review" | "cancel" | "undo" | "recheck", outcome: YuraCardOutcome, now = T0 + 60_000) =>
  reduceYuraCards(reduceYuraCards(state, { id: "p1", op, type: "start" }), { id: "p1", now, op, outcome, type: "answer" });
const phase = (state: YuraCardsState, now = T0 + 60_000, id = "p1") => yuraCardPhase(state.byId[id], now, true);

describe("상태는 서버 답만", () => {
  it("누르는 동안은 됐다고 보이지 않고, 답의 status 로만 끝난다", () => {
    const pressed = reduceYuraCards(load([view()]), { id: "p1", op: "run", type: "start" });
    expect(phase(pressed)).toMatchObject({ busy: "run", kind: "ask" });
    expect(phase(answer(load([view()]), "run", { data: { card: done() }, ok: true }))).toMatchObject({ at: "done", kind: "end", undo: true });
    // ok: true 는 「누르기를 처리했다」일 뿐 — 실패한 카드는 실패로.
    expect(phase(answer(load([view()]), "run", { data: { card: view({ canRecheck: true, reason: "failed", serverNow: iso(1), status: "failed" }) }, ok: true }))).toMatchObject({ at: "failed", recheck: true });
  });

  it("늦게 온 옛 읽기가 끝난 카드를 기다림으로 되돌리지 않는다", () => {
    const state = answer(load([view()]), "run", { data: { card: done() }, ok: true });
    expect(load([view({ serverNow: iso(5) })], state).byId.p1.view.status).toBe("executed");
    // 되돌리는 중에 떠난 옛 읽기(까닭 없음)도 버리고, 되돌리지 못한 답은 받는다.
    const undoing = load([done({ serverNow: iso(2), status: "undoing" })], state);
    expect(load([done({ serverNow: iso(3) })], undoing).byId.p1.view.status).toBe("undoing");
    expect(phase(load([done({ reason: "undo_failed", serverNow: iso(3) })], undoing))).toMatchObject({ at: "undo_failed", undo: true });
  });

  it.each([["company_changed", "undo_company"], ["no_permission", "undo_permission"], ["undo_failed", "undo_failed"]] as const)("됨 · 일부 + %s = 되돌리지 않은 것(버튼은 남는다)", (reason, at) => {
    for (const status of ["executed", "partial"] as const) {
      expect(phase(load([done({ reason, status })]))).toMatchObject({ at, undo: true });
      expect(phase(load([done({ reason, status, undoUntil: null })]))).toMatchObject({ at, undo: false });
    }
    expect(phase(load([view({ reason: "company_changed", status: "failed" })]))).toMatchObject({ at: "company_changed" });
    expect(phase(load([view({ reason: "no_permission", status: "failed" })]))).toMatchObject({ at: "no_permission" });
  });

  it("값이 바뀌었으면 앞 카드는 닫히고 새 카드가 기다린다", () => {
    const next = view({ createdAt: iso(1), id: "p2", serverNow: iso(1) });
    const state = answer(load([view()]), "run", { card: view({ reason: "changed", replacedBy: "p2", serverNow: iso(1), status: "cancelled" }), error: "changed", next, ok: false });
    expect(phase(state)).toMatchObject({ at: "changed" });
    expect(state.byId.p2).toMatchObject({ arrived: true });
    expect(waitingYuraCard(state, T0 + 60_000, () => true)?.view.id).toBe("p2");
    // 내용을 보여 줄 수 없는 카드는 누를 수 없으니 「확인」하라고 부르지 않는다.
    expect(waitingYuraCard(state, T0 + 60_000, () => false)).toBeNull();
    expect(groupYuraCards(state).get("m1")?.map((held) => held.view.id)).toEqual(["p1", "p2"]);
  });

  it("새 카드가 오면 닫힌 앞 카드는 취소로 보인다", () => {
    const state = reduceYuraCards(load([view()]), { card: view({ id: "p2", messageId: "m2", serverNow: iso(1) }), closedCardId: "p1", now: T0 + 60_000, type: "arrive" });
    expect(phase(state)).toMatchObject({ at: "new_card", recheck: false });
  });

  it("이미 처리된 카드라도 일부만 됐으면 일부라고 말한다", () => {
    const some = done({ result: { done: 9, failed: [], failedCount: 3 }, status: "partial" });
    expect(phase(answer(load([view()]), "run", { card: some, error: "already", ok: false }))).toMatchObject({ at: "partial", undo: true });
  });
  it("실행을 누른 것이 아니면 「이미 처리된 카드」라고 하지 않고 된 결과를 보인다", () => {
    for (const op of ["cancel", "review"] as const) expect(phase(answer(load([view()]), op, { card: done(), error: "already", ok: false }))).toMatchObject({ at: "done", undo: true });
  });
  it("같은 순위의 답은 나중 것만 받는다 — 먼저 떠난 읽기가 새 값을 덮지 않는다", () => {
    const state = load([done({ serverNow: iso(3), undoUntil: null })]);
    expect(load([done({ serverNow: iso(2) })], state).byId.p1.view.undoUntil).toBeNull();
  });
  it("상태가 바뀌어 오면 지난 거절은 지운다", () => {
    const state = answer(load([view()]), "run", { error: "failed", ok: false });
    expect(phase(load([done({ serverNow: iso(2) })], state))).toMatchObject({ at: "done", note: null });
  });
  it("이미 끝난 카드는 새 카드가 와도 취소로 바꾸지 않는다", () => {
    const state = reduceYuraCards(load([done()]), { card: view({ id: "p2", serverNow: iso(2) }), closedCardId: "p1", now: T0, type: "arrive" });
    expect(phase(state)).toMatchObject({ at: "done" });
  });
  it("이미 눌렀다는데 카드가 아직 기다림이면 처리하지 못했다고 알린다", () => {
    expect(phase(answer(load([view()]), "run", { card: view({ serverNow: iso(1) }), error: "already", ok: false }))).toMatchObject({ kind: "ask", note: "failed" });
  });
  it("모름 · 보내지 못함 · 일부 되돌림을 저마다의 말로", () => {
    expect(phase(load([view({ status: "unknown" })]))).toMatchObject({ at: "unknown" });
    expect(phase(load([view({ reason: "undo_unknown", status: "unknown" })]))).toMatchObject({ at: "undo_unknown" });
    expect(phase(load([view({ reason: "send_failed", status: "failed" })]))).toMatchObject({ at: "send_failed" });
    const back = { done: 9, failed: [], failedCount: 0, undo: { done: 7, failed: [], failedCount: 2 } };
    expect(phase(load([done({ result: back, status: "undone", undoUntil: null })]))).toMatchObject({ at: "undone_partial" });
  });
  it("비운 카드는 다시 확인하기를 보이지 않는다", () => {
    expect(phase(load([view({ canRecheck: true, card: { ...CARD, trimmed: true }, status: "expired" })]))).toMatchObject({ at: "expired", recheck: false });
  });
  it("문구를 모르면 누르게 하지 않고, 실행 중이면 확인하고 있다고 말한다", () => {
    const blind = (v: YuraCardView) => yuraCardPhase(load([v]).byId.p1, T0, false);
    expect(blind(view())).toMatchObject({ at: "unreadable" });
    expect(blind(view({ status: "executing" }))).toMatchObject({ at: "checking" });
  });
  it("다른 곳에서 실행 중이면 버튼이 살아 있지 않다", () => {
    expect(phase(load([view({ status: "executing" })]))).toMatchObject({ busy: "run", kind: "ask" });
  });
  it("되돌리는 동안에는 되돌리는 중으로 보인다", () => {
    expect(phase(reduceYuraCards(load([done()]), { id: "p1", op: "undo", type: "start" }))).toMatchObject({ at: "undoing" });
  });
  it("이미 처리된 카드", () => {
    expect(phase(answer(load([view()]), "run", { card: done(), error: "already", ok: false }))).toMatchObject({ at: "elsewhere", undo: true });
    expect(phase(answer(load([view()]), "run", { card: view({ serverNow: iso(1), status: "cancelled" }), error: "already", ok: false }))).toMatchObject({ at: "cancelled" });
  });
});

describe("누르지 못한 까닭", () => {
  it.each(["ai_off", "bundle_off", "consent_required", "other_company", "no_permission", "forbidden"] as const)("%s 는 접히지만 카드로 돌아갈 수 있다", (error) => {
    const state = answer(load([view()]), "run", { error, ok: false });
    expect(phase(state)).toMatchObject({ at: error, reopen: true });
    expect(waitingYuraCard(state, T0 + 60_000, () => true)).toBeNull();
    expect(phase(reduceYuraCards(state, { id: "p1", type: "reopen" }))).toMatchObject({ kind: "ask", note: null });
    // 시간이 지나면 지난 까닭은 지우고 서버에서 확인한다.
    expect(phase(state, T0 + 11 * 60_000)).toMatchObject({ at: "late", note: null, recheck: false });
  });
  it("잠깐의 실패는 카드를 그대로 두고 한 줄로 알린다", () => {
    expect(phase(answer(load([view()]), "run", { error: "failed", ok: false }))).toMatchObject({ kind: "ask", note: "failed" });
    expect(phase(answer(load([view()]), "run", { error: "not_found", ok: false }))).toMatchObject({ at: "gone", reopen: false });
  });
  it("되돌리기 · 다시 확인하기의 거절은 끝난 카드에 한 줄로", () => {
    expect(phase(answer(load([done()]), "undo", { card: done(), error: "undo_expired", ok: false }))).toMatchObject({ at: "done", note: "undo_expired" });
    // 되돌리기 마감이 지나면 「잠시 뒤 다시 눌러 주세요」도 함께 사라진다.
    expect(phase(answer(load([done()]), "undo", { error: "failed", ok: false }), T0 + 12 * 60_000)).toMatchObject({ at: "done", note: null, undo: false });
    expect(phase(answer(load([done()]), "undo", { error: "failed", ok: false }))).toMatchObject({ at: "done", note: "undo_failed" });
    const late = view({ canRecheck: true, status: "expired" });
    expect(phase(answer(load([late]), "recheck", { card: late, error: "bundle_off", ok: false }))).toMatchObject({ at: "expired", note: "bundle_off", recheck: true });
  });
});

describe("답을 받지 못함", () => {
  const cut: YuraCardOutcome = { error: "network", ok: false };
  const at = (seconds: number) => T0 + 60_000 + seconds * 1000;
  const sec = (seconds: number) => new Date(at(seconds)).toISOString();
  it("기다림이라는 답 하나로 단정하지 않고 15초 뒤의 답으로만 다시 누르게 한다", () => {
    const lost = answer(load([view()]), "run", cut);
    expect(phase(lost)).toMatchObject({ at: "lost" });
    for (const [seconds, now] of [[-30, 1], [1, 1], [14, 14]]) expect(phase(load([view({ serverNow: sec(seconds) })], lost, at(now)), at(now))).toMatchObject({ at: "lost" });
    const free = load([view({ serverNow: sec(16) })], lost, at(16));
    expect(phase(free, at(16))).toMatchObject({ kind: "ask", note: "network" });
    // 그 뒤에도 늦은 실행이 올 수 있어 한동안 더 읽는다.
    expect(yuraCardsUnsettled(free, at(16))).not.toEqual([]);
    expect(yuraCardsUnsettled(free, at(200))).toEqual([]);
    expect(phase(load([done({ serverNow: sec(40) })], free, at(40)))).toMatchObject({ at: "done", note: null });
  });
  it("되돌리기도 같다 — 되돌렸는지 확인한다고 말한다", () => {
    const lost = answer(load([done()], YURA_CARDS_EMPTY, at(0)), "undo", cut);
    expect(phase(lost)).toMatchObject({ at: "checking_undo" });
    expect(phase(load([done({ serverNow: sec(1) })], lost, at(1)), at(1))).toMatchObject({ at: "checking_undo" });
    expect(phase(load([done({ serverNow: sec(16) })], lost, at(16)), at(16))).toMatchObject({ at: "done", note: "network_undo", undo: true });
    expect(phase(load([done({ finishedAt: sec(1), reason: "undo_failed", serverNow: sec(2) })], lost, at(2)), at(2))).toMatchObject({ at: "undo_failed", note: null });
  });
  it("앞서 되돌리지 못한 카드를 다시 되돌리다 끊겨도 끝없이 확인 중으로 남지 않는다", () => {
    const failed = done({ reason: "undo_failed" });
    const lost = answer(load([failed], YURA_CARDS_EMPTY, at(0)), "undo", cut);
    expect(phase(load([{ ...failed, serverNow: sec(2) }], lost, at(2)), at(2))).toMatchObject({ at: "checking_undo" });
    expect(phase(load([{ ...failed, serverNow: sec(16) }], lost, at(16)), at(16))).toMatchObject({ at: "undo_failed", note: "network_undo" });
  });
  it("누르던 중에 화면이 다시 붙은 것은 끊겼다고 하지 않는다", () => {
    const pressed = (op: "run" | "undo", card: YuraCardView) => restoreYuraCards(reduceYuraCards(load([card]), { id: "p1", op, type: "start" }), at(0));
    const back = pressed("run", view());
    expect(phase(back)).toMatchObject({ at: "checking" });
    expect(yuraCardsUnsettled(back, at(0))).not.toEqual([]);
    expect(phase(load([view({ serverNow: sec(1) })], back, at(1)), at(1))).toMatchObject({ at: "checking" });
    expect(phase(load([view({ serverNow: sec(16) })], back, at(16)), at(16))).toMatchObject({ kind: "ask", note: "network" });
    expect(phase(load([done({ serverNow: sec(2) })], back, at(2)))).toMatchObject({ at: "done" });
    expect(phase(pressed("undo", done()))).toMatchObject({ at: "checking_undo" });
  });
  it("실행하지 않는 누름은 실행 이야기 없이 바로 다시 누를 수 있다", () => {
    for (const op of ["review", "cancel"] as const) expect(phase(answer(load([view({ risk: "high" })]), op, cut))).toMatchObject({ kind: "ask", note: "network_retry", step: 1 });
    const late = view({ canRecheck: true, status: "expired" });
    const lost = answer(load([late]), "recheck", cut);
    expect(phase(load([{ ...late, serverNow: sec(1) }], lost, at(1)), at(1))).toMatchObject({ at: "expired", note: "network_retry", recheck: true });
    // 새 카드는 만들어졌는데 답만 잃었으면 다시 누르라고 하지 않는다.
    expect(phase(load([{ ...late, canRecheck: false, replacedBy: "p2", serverNow: sec(1) }], lost, at(1)), at(1))).toMatchObject({ note: null, recheck: false });
  });
  it("누르기 전에 떠난 읽기로는 맞추지 않는다", () => {
    const lost = answer(load([view()]), "cancel", cut);
    expect(load([view({ serverNow: sec(-1) })], lost, at(1)).byId.p1.lost).not.toBeNull();
    expect(load([view({ serverNow: sec(1) })], lost, at(1)).byId.p1.lost).toBeNull();
  });
  it("서버에 없는 카드는 모른다고 말하고 그만 읽는다", () => {
    const lost = answer(load([view()]), "run", cut);
    const gone = reduceYuraCards(lost, { cards: [], now: at(3), type: "load", wanted: ["p1"] });
    expect(phase(gone)).toMatchObject({ at: "unknown" });
    expect(yuraCardsUnsettled(gone, at(3))).toEqual([]);
    // 일부만 읽은 것(위로 넘겨 보기)은 「없다」가 아니다.
    expect(phase(load([], lost))).toMatchObject({ at: "lost" });
  });
});

describe("시간이 지남", () => {
  it("서버가 답하기 전에는 실행하지 않았다고 말하지 않는다", () => {
    const state = load([view()]);
    const late = T0 + 10 * 60_000;
    expect(phase(state, late)).toMatchObject({ at: "late", recheck: false });
    expect(yuraCardsUnsettled(state, late)).toMatchObject([{ id: "p1", messageId: "m1" }]);
    expect(phase(reduceYuraCards(state, { now: late, type: "missed" }), late)).toMatchObject({ at: "late_unknown", recheck: false });
    // 만료되기 전에 못 읽은 것은 상관없다.
    expect(phase(reduceYuraCards(state, { now: T0, type: "missed" }), late)).toMatchObject({ at: "late" });
    expect(phase(load([view({ canRecheck: true, serverNow: iso(10), status: "expired" })], state, late), late)).toMatchObject({ at: "expired", recheck: true });
    expect(phase(load([done({ serverNow: iso(10) })], state, late), late)).toMatchObject({ at: "done" });
  });
});

describe("시계 — 기기 시계가 틀려도", () => {
  it("serverNow 와의 차이로 만료 · 되돌리기 마감을 센다", () => {
    const wrong = T0 + 3 * 3_600_000; // 기기가 3시간 빠르다
    const state = load([view()], YURA_CARDS_EMPTY, wrong);
    expect(phase(state, wrong + 9 * 60_000)).toMatchObject({ kind: "ask" });
    expect(phase(state, wrong + 10 * 60_000)).toMatchObject({ at: "late" });
    expect(nextYuraCardTick(state, wrong)).toBe(wrong + 10 * 60_000);
    expect(phase(load([done()], YURA_CARDS_EMPTY, wrong), wrong + 10 * 60_000)).toMatchObject({ at: "done", undo: false });
  });
  it("새 답이 올 때마다 시계 차이를 다시 잰다", () => {
    const state = load([view()]);
    // 기기 시계가 그 사이 1시간 앞으로 밀렸다.
    const moved = load([view({ serverNow: iso(1) })], state, T0 + 61 * 60_000);
    expect(phase(moved, T0 + 62 * 60_000)).toMatchObject({ kind: "ask" });
  });
  it("끊긴 때도 서버 시각으로 적는다", () => {
    const wrong = T0 - 3 * 3_600_000;
    const lost = answer(load([view()], YURA_CARDS_EMPTY, wrong), "run", { error: "network", ok: false }, wrong + 60_000);
    expect(lost.byId.p1.lost?.at).toBe(T0 + 60_000);
  });
  it("누르는 중에는 만료로 바꾸지 않는다", () => {
    const pressed = reduceYuraCards(load([view()]), { id: "p1", op: "run", type: "start" });
    expect(phase(pressed, T0 + 11 * 60_000)).toMatchObject({ busy: "run", kind: "ask" });
  });
});

describe("높음의 두 단계 · 다시 확인하기", () => {
  it("확인하면 둘째 단계, 뒤로 가면 첫 단계, review_required 면 첫 단계", () => {
    const two = answer(load([view({ risk: "high" })]), "review", { data: { card: view({ risk: "high", serverNow: iso(1) }), reviewToken: "h" }, ok: true });
    expect(phase(two)).toMatchObject({ step: 2 });
    expect(phase(reduceYuraCards(two, { id: "p1", type: "back" }))).toMatchObject({ step: 1 });
    expect(phase(answer(two, "run", { error: "review_required", ok: false }))).toMatchObject({ note: "review_required", step: 1 });
  });
  it("새 카드가 나오면 앞 카드의 버튼이 없어진다", () => {
    const late = view({ canRecheck: true, status: "expired" });
    const state = answer(load([late]), "recheck", { data: { card: view({ id: "p2", serverNow: iso(1) }), closedCardId: null }, ok: true });
    expect(phase(state)).toMatchObject({ at: "expired", recheck: false });
    expect(phase(state, T0 + 60_000, "p2")).toMatchObject({ kind: "ask" });
  });
});

describe("답 흐름 · 못 읽은 카드", () => {
  const message = { content: "a", createdAt: iso(0), evidence: [], id: "m1", role: "assistant", seq: 1 };
  const line = (more: object) => parseYuraStreamLine(JSON.stringify({ assistantMessage: message, conversationId: "c", created: false, grounded: true, type: "done", userMessage: message, ...more }));
  it("done 의 카드를 받고, 모양이 틀리면 null 로 알린다", () => {
    expect(line({ card: view(), closedCardId: "p0" })).toMatchObject({ card: { id: "p1" }, closedCardId: "p0" });
    expect(line({ card: { id: "x" } })).toMatchObject({ card: null });
    expect(line({})).not.toHaveProperty("card");
    expect(isYuraCardView({ ...view(), status: "weird" })).toBe(false);
  });
  it("cards: null 이면 있던 카드는 그대로 두고 못 읽었다고만 표시한다", () => {
    const state = reduceYuraCards(load([view()]), { cards: null, now: T0, type: "load" });
    expect(state).toMatchObject({ byId: { p1: {} }, unread: true });
    expect(load([], state).unread).toBe(false);
  });
});

describe("문구", () => {
  const copy = (title: string): YuraCardCopy => ({
    button: "go", busy: "busy", place: "place", done: { other: "{name} made", plain: "made" }, title, words: { due: "due", over_limit: "over", title: "title" },
  });
  beforeEach(() => {
    YURA_CARD_COPIES.t_task = { en: copy("New task"), ja: copy("タスクを作成"), ko: copy("할 일 만들기") };
  });
  afterEach(() => {
    delete YURA_CARD_COPIES.t_task;
  });
  /** 줄이 안 갈리는 빈칸은 견줄 때 보통 빈칸으로 본다. */
  const flat = (value: string | null) => value?.replace(/\u00a0/g, " ");
  const text = (v: YuraCardView, locale: Locale = "ko") => yuraCardText(v, { building: (name) => `<${name}>`, locale, t: yuraChatDictionary[locale].card, timeZone: "Asia/Tokyo" });

  it("시각은 회사 시간대로, 언어마다 확정된 모양", () => {
    expect((["ko", "ja", "en"] as const).map((l) => text(view(), l).until)).toEqual(["22:05까지 확인", "22:05までに確認", "Confirm by 22:05"]);
    expect((["ko", "ja", "en"] as const).map((l) => flat(text(view(), l).fields[1].value))).toEqual(["12월 30일 수요일", "12月30日(水)", "Wed, Dec 30"]);
  });
  it("연도는 멀리 떨어진 날에만", () => {
    const value = (v: string) => flat(text(view()).value({ t: "date", v }, true));
    expect([value("2027-01-02"), value("2027-12-30")]).toEqual(["1월 2일", "2027년 12월 30일"]);
  });
  it("알림 받는 사람 — 사람 수마다", () => {
    const notify = (names: string[], count: number, l: Locale) => yuraCardPlain(text(view({ card: { ...CARD, notify: { count, kind: "people", names } } }), l).notifyText());
    expect(notify(["A"], 1, "ko")).toBe("A 님에게 알림이 가요");
    expect(notify(["A", "B"], 2, "ko")).toBe("A · B 님, 2명에게 알림이 가요");
    expect(notify(["A", "B"], 2, "ja")).toBe("AさんとBさんの2名に通知が届きます");
    expect(notify(["A", "B", "C", "D"], 6, "en")).toBe("A, B, C and 3 more will be notified");
    expect(notify(["A", "B", "C"], 3, "en")).toBe("A, B, and C will be notified");
    expect(notify([], 1, "en")).toBe("1 person will be notified");
  });
  it("알림 받는 사람이 없으면 간 알림도 다시 갈 알림도 말하지 않는다", () => {
    const none = view({ card: { ...CARD, notify: { count: 0, kind: "people", names: [] }, undoNotifies: true } });
    expect(text(none).undoText()).toBe("10분 동안 되돌릴 수 있어요");
    expect(text(none).endText("undone", null).sub).not.toContain("알림");
    expect(text(view({ card: { ...CARD, undoNotifies: true } })).undoText()).toContain("되돌리면");
    expect(text(view()).endText("undone", null).sub).toContain("이미 간 알림은 남아 있어요");
  });
  it("도구가 되돌린 말을 따로 적어도 간 알림 이야기는 틀이 붙이고, 되돌릴 시간은 틀이 채운다", () => {
    YURA_CARD_COPIES.t_task.ko = { ...copy("할 일 만들기"), undoable: "{minutes}분 안에 지울 수 있어요", undone: "만든 할 일을 지웠어요" };
    expect(text(view()).undoText()).toBe("10분 안에 지울 수 있어요");
    expect(text(view()).endText("undone", null).sub).toBe("만든 할 일을 지웠어요. 이미 간 알림은 남아 있어요");
  });
  it("영어 — 되돌린 건수를 「안 됨」으로 읽히지 않게, 끝난 카드의 링크는 View", () => {
    const some = done({ result: { done: 9, failed: [], failedCount: 3, undo: { done: 9, failed: [], failedCount: 0 } }, status: "undone" });
    expect(text(some, "en").endText("undone", null).title).toBe("Undid 9");
    expect(yuraChatDictionary.en.card.linkView).toBe("View {place}");
  });
  it("모르는 표 머리가 있어도 누르게 하지 않는다", () => {
    const table = { columns: ["title", "mystery"] as [string, string], rows: [] };
    expect(text(view({ card: { ...CARD, table } })).readable).toBe(false);
  });
  it("모르는 문구가 하나라도 있으면 누르게 하지 않는다", () => {
    expect(text(view()).readable).toBe(true);
    expect(text(view({ card: { ...CARD, copy: "nope" } })).readable).toBe(false);
    expect(text(view({ card: { ...CARD, copy: "constructor" } })).readable).toBe(false);
    expect(text(view({ card: { ...CARD, fields: [{ label: "mystery", value: { t: "text", v: "x" } }] } })).readable).toBe(false);
  });
  it("건물은 화면 언어로, 숫자 방에만 「호」", () => {
    const value = (room: string) => text(view()).value({ building: "하늘채", room, t: "room" });
    expect(value("101")).toBe("<하늘채> 101호");
    expect(value("Loft")).toBe("<하늘채> Loft");
    expect(value("하늘채")).toBe("<하늘채>");
  });
  it("비운 카드도 빈칸 없이 — 이름 없는 문구 · 끝난 시각", () => {
    const old = done({ card: { copy: "t_task", fields: [], notify: { count: 1, kind: "people", names: [] }, press: "tap", trimmed: true, undoable: true }, undoUntil: null });
    const done1 = text(old).endText("done", null);
    expect([flat(done1.sub), done1.title]).toEqual(["할 일 만들기 · 12월 29일 21:56", "made"]);
    // 받는 사람을 모르면 서버가 none 으로 준다 — 「알림이 없었다」는 뜻이 아니라 알림 이야기를 아예 하지 않는다.
    for (const notify of [{ kind: "none" as const }, { count: 2, kind: "people" as const, names: [] }]) {
      const { sub } = text({ ...old, card: { ...old.card, notify }, status: "undone" }).endText("undone", null);
      expect(flat(sub)).toBe("할 일 만들기 · 12월 29일 21:56");
    }
  });
  it("도구만의 까닭은 아는 키만 보인다", () => {
    expect(text(view()).note("failed", "over_limit")).toBe("over");
    expect(text(view()).note("failed", "unknown_code")).toBe(yuraChatDictionary.ko.card.note.failed);
  });
  it("모든 경우 · 알림에 채워지지 않은 자리가 없다", () => {
    for (const locale of ["ko", "ja", "en"] as const) {
      for (const copyKey of ["t_task", "nope"]) {
        const made = text(done({ card: { ...CARD, copy: copyKey }, result: { done: 9, failed: [], failedCount: 3, undo: { done: 7, failed: [], failedCount: 2 } } }), locale);
        for (const at of YURA_CARD_CASES) {
          const { sub, title } = made.endText(at, null);
          expect(title, `${locale} ${at}`).toBeTruthy();
          expect(`${title}${sub}`, `${locale} ${at}`).not.toMatch(/[{}]|undefined|null/);
        }
        for (const note of YURA_CARD_NOTES) expect(made.note(note, null)).toBeTruthy();
      }
    }
  });
  it("한국어 카드 문구에 한자가 없다", () => {
    expect(JSON.stringify(yuraChatDictionary.ko.card)).not.toMatch(/[\u4e00-\u9fff]/);
  });
  it("채우기 — 단수 · 이름 없는 문구", () => {
    expect(fillYuraText({ one: "1 room", other: "{count} rooms" }, { count: 1 })).toBe("1 room");
    expect(fillYuraText("{name}", { name: "$& {count}" })).toBe("$& {count}");
    expect(fillYuraText("{toString}", {})).toBeNull();
  });
});
