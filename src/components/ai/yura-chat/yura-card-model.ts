// 유라 확인 카드 — 화면의 순수 판정(Y6-0 ②). React · DOM · 서버를 모른다. 시험: src/lib/__tests__/yura-chat/yura-card-model.test.ts
//
// 상태는 서버 답만 믿는다. 화면이 스스로 정하는 것은 둘뿐이다: 시계(만료 · 되돌리기 마감 — `serverNow` 기준)와
// 「답을 못 받았다」. 둘 다 됐는지 모르는 때다 — 서버에서 읽어 확인하기 전에는 됐다고도 안 됐다고도 말하지 않는다. 누르지 못한 카드(회사 AI 멈춤 등)는 서버에서 기다리는 채로 남아 있어 `reopen` 으로 되돌아간다.
import type { YuraActionError, YuraActionResult } from "@/lib/ai-yura/actions/run-action";
import type { YuraCardView, YuraProposalStatus } from "@/lib/ai-yura/actions/proposal-model";
import { YURA_PROPOSAL_STATUSES } from "@/lib/ai-yura/actions/proposal-model";
import type { YuraCardCase, YuraCardNote } from "@/lib/yura-chat-i18n";

export type YuraCardOp = "run" | "review" | "cancel" | "undo" | "recheck";
export type YuraCardAnswer = YuraActionResult<{ card: YuraCardView; closedCardId?: string | null; reviewToken?: string }>;
/** 서버 답이 아예 오지 않은 것(연결 끊김)은 `network` — 됐는지 모른다. */
export type YuraCardOutcome = YuraCardAnswer | { ok: false; error: "network" };

type Refusal = { op: YuraCardOp; error: YuraActionError | "network"; why?: string };
export type YuraHeldCard = {
  view: YuraCardView;
  /** 서버 시각 − 기기 시각(ms) — 받은 때 한 번 잰다. */
  skew: number;
  /** 방금 생긴 카드(등장 움직임 한 번). */
  arrived: boolean;
  /** 이 화면에서 누르는 중. */
  op: YuraCardOp | null;
  /** 답을 못 받은 누름 · 그때(서버 시각 ms) · 정말 끊겼나(누르던 중에 화면이 다시 붙은 것은 아니다) · 누르기 전의 까닭과 끝난 시각. */
  lost: { op: YuraCardOp; at: number; cut: boolean; was: string } | null;
  /** 다시 누르게 풀어 준 뒤에도 늦은 실행이 올 수 있어 이때까지 더 읽는다(서버 시각 ms). */
  watch: number;
  /** 시간이 지난 뒤 서버를 읽으려다 못 읽었다. */
  unsure: boolean;
  /** 서버에서 읽었는데 이 카드가 없다. */
  missing: boolean;
  refused: Refusal | null;
  /** 높음의 둘째 단계 표시. */
  token: string | null;
  elsewhere: boolean;
};
export type YuraCardsState = { byId: Readonly<Record<string, YuraHeldCard>>; /** 카드만 읽지 못했다. */ unread: boolean };
export const YURA_CARDS_EMPTY: YuraCardsState = { byId: {}, unread: false };

const STATUSES = new Set<string>(YURA_PROPOSAL_STATUSES);
/** ndjson 으로 온 값이 카드 모양인가(그리는 데 꼭 필요한 칸만). */
export function isYuraCardView(value: unknown): value is YuraCardView {
  if (!value || typeof value !== "object") return false;
  const view = value as Partial<YuraCardView>;
  const text = [view.id, view.messageId, view.createdAt, view.serverNow, view.expiresAt];
  return text.every((item) => typeof item === "string") && STATUSES.has(view.status as string) && !!view.card && typeof view.card.copy === "string" && Array.isArray(view.card.fields);
}

// ── 합치기 ─────────────────────────────────────────────────────────────────

/** 일이 나아가는 순서 — 늦게 온 옛 답이 끝난 카드를 「기다림」으로 되돌리지 않게. */
const RANK: Record<YuraProposalStatus, number> = { pending: 0, cancelled: 1, executing: 1, expired: 1, executed: 2, failed: 2, partial: 2, unknown: 2, undoing: 3, undone: 4 };
function newer(current: YuraCardView, next: YuraCardView): boolean {
  const later = Date.parse(next.serverNow) >= Date.parse(current.serverNow);
  // 되돌리지 못하면 「됨」으로 돌아온다 — 까닭이 붙어 온다(되돌리는 중에 떠난 옛 읽기에는 없다).
  if (current.status === "undoing" && RANK[next.status] === 2) return later && next.reason !== null;
  return RANK[next.status] === RANK[current.status] ? later : RANK[next.status] > RANK[current.status];
}

const hold = (view: YuraCardView, now: number, arrived: boolean): YuraHeldCard => ({
  arrived, elsewhere: false, lost: null, missing: false, op: null, refused: null, skew: Date.parse(view.serverNow) - now, token: null, unsure: false, view, watch: 0,
});

function put(state: YuraCardsState, view: YuraCardView, now: number, arrived = false): YuraCardsState {
  const held = state.byId[view.id];
  if (!held) return { ...state, byId: { ...state.byId, [view.id]: hold(view, now, arrived) } };
  if (!newer(held.view, view)) return state;
  const moved = view.status !== held.view.status;
  return patch(state, view.id, { missing: false, skew: Date.parse(view.serverNow) - now, unsure: false, view, ...(moved ? { refused: null, token: null } : {}) });
}
function patch(state: YuraCardsState, id: string, change: Partial<YuraHeldCard>): YuraCardsState {
  const held = state.byId[id];
  return held ? { ...state, byId: { ...state.byId, [id]: { ...held, ...change } } } : state;
}
/** 새 카드 때문에 닫힌 앞 카드 — 서버가 번호만 준다. */
function close(state: YuraCardsState, id: string | null | undefined, by: YuraCardView): YuraCardsState {
  const held = id ? state.byId[id] : undefined;
  if (!held || held.view.status !== "pending") return state;
  return patch(state, held.view.id, { refused: null, token: null, view: { ...held.view, canRecheck: false, reason: "new_card", replacedBy: by.id, serverNow: by.serverNow, status: "cancelled" } });
}

export type YuraCardsAction =
  | { type: "reset" }
  /** wanted = 이번에 꼭 읽으려던 카드 — 답에 없으면 서버에 없는 것이다. */
  | { type: "load"; cards: readonly YuraCardView[] | null; now: number; wanted?: readonly string[] }
  /** 다시 읽으려다 못 읽었다. */
  | { type: "missed"; now: number }
  | { type: "arrive"; card: YuraCardView; closedCardId: string | null; now: number }
  | { type: "start"; id: string; op: YuraCardOp }
  | { type: "answer"; id: string; op: YuraCardOp; outcome: YuraCardOutcome; now: number }
  | { type: "back" | "reopen"; id: string };

const undoOf = (op: YuraCardOp) => op === "undo";

/** 서버는 카드를 잡기 전에 여러 가지를 읽는다 — 그동안의 「기다림」은 아직 실행되지 않았다는 증거가 아니다. */
const SETTLE_MS = 15_000;
const WATCH_MS = 120_000;
const traceOf = ({ finishedAt, reason }: YuraCardView) => `${reason ?? ""}|${finishedAt ?? ""}`;

/** 답을 못 받은 누름이 어떻게 됐는지 — 그 **뒤**에 만든 서버 답으로만 판단하고, 실행 · 되돌리기는 한동안 기록이 없어야 풀어 준다. */
function settleLost(state: YuraCardsState, id: string): YuraCardsState {
  const held = state.byId[id];
  if (!held?.lost || Date.parse(held.view.serverNow) < held.lost.at) return state;
  const { at, op, was } = held.lost;
  const { replacedBy, serverNow, status } = held.view;
  const untouched = undoOf(op) ? (status === "executed" || status === "partial") && traceOf(held.view) === was : op === "recheck" ? replacedBy === null : status === "pending";
  if (!untouched) return patch(state, id, { lost: null, refused: null });
  if ((op === "run" || undoOf(op)) && Date.parse(serverNow) < at + SETTLE_MS) return state;
  return patch(state, id, { lost: null, refused: { error: "network", op }, watch: at + WATCH_MS });
}

export function reduceYuraCards(state: YuraCardsState, action: YuraCardsAction): YuraCardsState {
  switch (action.type) {
    case "reset":
      return YURA_CARDS_EMPTY;
    case "load": {
      if (action.cards === null) return state.unread ? state : { ...state, unread: true };
      let next: YuraCardsState = state.unread ? { ...state, unread: false } : state;
      for (const card of action.cards) next = settleLost(put(next, card, action.now), card.id);
      const read = new Set(action.cards.map((card) => card.id));
      for (const id of action.wanted ?? []) if (!read.has(id)) next = patch(next, id, { missing: true });
      return next;
    }
    case "missed":
      return Object.values(state.byId).reduce((next, held) => (isLate(held, action.now) ? patch(next, held.view.id, { unsure: true }) : next), state);
    case "arrive":
      return close(put(state, action.card, action.now, true), action.closedCardId, action.card);
    case "start":
      return patch(state, action.id, { lost: null, missing: false, op: action.op, refused: null, watch: 0 });
    case "back":
      return patch(state, action.id, { refused: null, token: null });
    case "reopen":
      return patch(state, action.id, { refused: null });
    case "answer": {
      const { id, now, op, outcome } = action;
      const held = state.byId[id];
      if (!held) return state;
      let next = patch(state, id, { op: null });
      if (outcome.ok) {
        const { card, closedCardId, reviewToken } = outcome.data;
        if (op === "recheck") {
          next = close(put(next, card, now, true), closedCardId, card);
          return patch(next, id, { view: { ...held.view, canRecheck: false, replacedBy: card.id } });
        }
        next = put(next, card, now);
        return op === "review" && reviewToken ? patch(next, id, { token: reviewToken }) : next;
      }
      if (outcome.error === "network") return patch(next, id, { lost: { at: now + held.skew, cut: true, op, was: traceOf(held.view) } });
      if (outcome.card) next = put(next, outcome.card, now);
      if (outcome.next) return put(next, outcome.next, now, true);
      const status = next.byId[id].view.status;
      if (outcome.error === "already" && op !== "undo") {
        // 서버가 누름을 받지 않았는데 카드는 아직 기다린다 — 아무 말이 없으면 눌리지 않은 것처럼 보인다.
        if (status === "pending") return patch(next, id, { refused: { error: "failed", op } });
        return op === "run" && ["executed", "executing", "partial", "undoing", "undone"].includes(status) ? patch(next, id, { elsewhere: true }) : next;
      }
      // 카드가 이미 다른 상태로 바뀌어 왔으면 그 상태가 답이다. 「기다림」 · 되돌리기 · 다시 확인하기의 거절만 까닭을 보인다.
      if (outcome.error === "already" || (outcome.error === "expired" && op !== "recheck")) return next;
      return patch(next, id, { refused: { error: outcome.error, op, ...(outcome.why ? { why: outcome.why } : {}) }, ...(outcome.error === "review_required" ? { token: null } : {}) });
    }
  }
}

/**
 * 화면이 다시 붙을 때 보관해 둔 카드 — 누르던 중에 화면이 내려갔으면 그 답은 오지 않는다. 답을 못 받은 것으로 바꿔 서버에서 맞춘다
 * (끊긴 것은 아니라서 끊겼다고 말하지 않는다).
 */
export function restoreYuraCards(state: YuraCardsState, now: number): YuraCardsState {
  const byId = Object.fromEntries(
    Object.entries(state.byId).map(([id, held]) => [id, { ...held, arrived: false, lost: held.op ? { at: now + held.skew, cut: false, op: held.op, was: traceOf(held.view) } : held.lost, op: null }]),
  );
  return { ...state, byId };
}

// ── 시계 ───────────────────────────────────────────────────────────────────

/** 이 카드가 시계만으로 바뀌는 다음 때(기기 시각 ms). */
function nextTick({ skew, view }: YuraHeldCard, now: number): number {
  const at = view.status === "pending" ? view.expiresAt : view.undoUntil;
  const due = at ? Date.parse(at) - skew : Infinity;
  return due > now ? due : Infinity;
}
export const nextYuraCardTick = (state: YuraCardsState, now: number): number => Math.min(Infinity, ...Object.values(state.byId).map((held) => nextTick(held, now)));

/** 기기 시계로는 시간이 지났는데 서버의 답이 아직 없다 — 다른 기기에서 그 사이 실행했을 수 있다. 누르는 중에는 만료로 바꾸지 않는다(서버가 이미 잡았을 수 있다). */
const isLate = ({ op, lost, skew, view }: YuraHeldCard, now: number): boolean => view.status === "pending" && !op && lost?.op !== "run" && Date.parse(view.expiresAt) <= now + skew;

/** 시계까지 본 지금 카드. */
export function yuraCardNow(held: YuraHeldCard, now: number): YuraCardView {
  const { skew, view } = held;
  const at = now + skew;
  if (isLate(held, now)) return { ...view, canRecheck: false, reason: null, status: "expired" };
  return view.undoUntil && Date.parse(view.undoUntil) <= at ? { ...view, undoUntil: null } : view;
}

/** 서버에서 다시 읽어 맞춰야 하는 카드 — 실행 중 · 되돌리는 중 · 답을 못 받음 · 시간이 지났는데 확인 전 · 풀어 준 직후. */
export const yuraCardsUnsettled = (state: YuraCardsState, now: number): { id: string; messageId: string; late: boolean }[] =>
  Object.values(state.byId)
    .filter((held) => {
      const { lost, missing, op, skew, view, watch } = held;
      return !missing && (lost !== null || op === "run" || op === "undo" || view.status === "executing" || view.status === "undoing" || isLate(held, now) || watch > now + skew);
    })
    .map((held) => ({ id: held.view.id, late: isLate(held, now), messageId: held.view.messageId }));

// ── 무엇을 그리나 ───────────────────────────────────────────────────────────

export type YuraCardPhase =
  | { kind: "ask"; busy: "run" | "review" | "cancel" | null; step: 1 | 2; note: YuraCardNote | null; why: string | null }
  | { kind: "end"; at: YuraCardCase; note: YuraCardNote | YuraCardCase | null; why: string | null; undo: boolean; recheck: boolean; reopen: boolean };

/** 카드가 기다리는 채로 남지만 지금은 누를 수 없는 까닭. */
const BLOCKED = new Set<string>(["ai_off", "bundle_off", "consent_required", "other_company", "no_permission", "forbidden"]);

function endCase(view: YuraCardView, held: YuraHeldCard): YuraCardCase {
  const { reason, result, status } = view;
  switch (status) {
    case "cancelled":
      return reason === "new_card" || reason === "changed" ? reason : "cancelled";
    case "executed":
    case "partial":
      // 됐는데 까닭이 붙어 있으면 그 까닭은 되돌리기의 것이다 — 한 일은 그대로다.
      if (reason === "company_changed") return "undo_company";
      if (reason === "no_permission") return "undo_permission";
      if (reason === "undo_failed") return "undo_failed";
      // 일부만 된 것이 먼저다 — 「이미 처리됐다」고만 하면 되지 않은 것이 가려진다.
      return status === "partial" ? "partial" : held.elsewhere ? "elsewhere" : "done";
    case "undoing":
      return "undoing";
    case "undone":
      return (result?.undo?.failedCount ?? 0) > 0 ? "undone_partial" : "undone";
    case "unknown":
      return reason === "undo_unknown" ? "undo_unknown" : "unknown";
    case "failed":
      return reason === "send_failed" || reason === "company_changed" || reason === "no_permission" || reason === "not_found" ? reason : "failed";
    default:
      return "expired";
  }
}

function noteOf({ error, op }: Refusal): YuraCardNote | YuraCardCase {
  if (error === "network") return undoOf(op) ? "network_undo" : op === "run" ? "network" : "network_retry";
  if (error === "review_required" || error === "unavailable") return error;
  if (error === "undo_expired") return error;
  if (error === "expired") return "recheck_expired";
  if (error === "invalid" && (op === "review" || op === "recheck")) return "invalid_text";
  if (undoOf(op)) return error === "no_permission" ? "undo_permission" : error === "other_company" ? "undo_company" : "undo_failed";
  if (BLOCKED.has(error) || error === "not_found") return error as YuraCardCase;
  return "failed";
}

export function yuraCardPhase(held: YuraHeldCard, now: number, readable: boolean): YuraCardPhase {
  const view = yuraCardNow(held, now);
  const { lost, op, refused } = held;
  const why = refused?.why ?? null;
  const end = (at: YuraCardCase, more: Partial<Extract<YuraCardPhase, { kind: "end" }>> = {}): YuraCardPhase => ({ at, kind: "end", note: null, recheck: false, reopen: false, undo: false, why, ...more });
  if (held.missing && (lost || view.status === "executing" || view.status === "undoing")) return end((lost && undoOf(lost.op)) || view.status === "undoing" ? "undo_unknown" : "unknown");
  // 지난 거절은 시간이 지나면 뜻이 없다(「다시 눌러 주세요」 — 누를 것이 없다).
  if (view !== held.view && view.status === "expired") return end(held.unsure || held.missing ? "late_unknown" : "late", { why: null });
  if (view.status === "pending" || view.status === "executing") {
    if (lost?.op === "run") return end(lost.cut ? "lost" : "checking");
    if (!readable) return end(view.status === "pending" ? "unreadable" : "checking");
    if (refused && view.status === "pending") {
      if (refused.error === "not_found") return end("gone");
      if (BLOCKED.has(refused.error)) return end(refused.error as YuraCardCase, { reopen: true });
    }
    const busy = view.status === "executing" ? "run" : op === "run" || op === "review" || op === "cancel" ? op : null;
    return { busy, kind: "ask", note: refused ? (noteOf(refused) as YuraCardNote) : lost ? "network_retry" : null, step: held.token ? 2 : 1, why };
  }
  if (op === "undo") return end("undoing");
  if (lost && undoOf(lost.op) && (view.status === "executed" || view.status === "partial")) return end("checking_undo");
  const closed = refused !== null && undoOf(refused.op) && refused.error !== "undo_expired" && view.undoUntil === null;
  const note = refused && !closed ? noteOf(refused) : lost ? "network_retry" : null;
  return end(endCase(view, held), { note, recheck: view.canRecheck && !view.card.trimmed, undo: view.undoUntil !== null });
}

/** 기다리는(누를 수 있는) 카드 — 화면 밖이면 입력 칸 위 한 줄로 알린다. 내용을 보여 줄 수 없는 카드는 뺀다. */
export const waitingYuraCard = (state: YuraCardsState, now: number, readable: (view: YuraCardView) => boolean): YuraHeldCard | null =>
  Object.values(state.byId).find((held) => !(held.lost || (held.refused && (BLOCKED.has(held.refused.error) || held.refused.error === "not_found"))) && yuraCardNow(held, now).status === "pending" && readable(held.view)) ?? null;

/** 답 아래의 카드 — 만든 순서대로. 카드가 있는 답만 들어 있다. */
export function groupYuraCards(state: YuraCardsState): ReadonlyMap<string, YuraHeldCard[]> {
  const groups = new Map<string, YuraHeldCard[]>();
  for (const held of Object.values(state.byId)) groups.set(held.view.messageId, [...(groups.get(held.view.messageId) ?? []), held]);
  for (const list of groups.values()) list.sort((a, b) => Date.parse(a.view.createdAt) - Date.parse(b.view.createdAt) || a.view.id.localeCompare(b.view.id));
  return groups;
}
