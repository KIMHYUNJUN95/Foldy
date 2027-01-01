"use client";

// 유라 확인 카드의 상태(Y6-0 ②) — 서버 액션 부르기 · 끊긴 뒤 맞추기 · 시계. 판정은 yura-card-model.ts(순수 · 시험 있음).
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { cancelYuraCardAction, recheckYuraCardAction, reviewYuraCardAction, runYuraCardAction, undoYuraCardAction } from "@/actions/yura-actions";
import {
  nextYuraCardTick,
  reduceYuraCards,
  restoreYuraCards,
  yuraCardsUnsettled,
  YURA_CARDS_EMPTY,
  type YuraCardAnswer,
  type YuraCardOp,
  type YuraCardOutcome,
  type YuraCardsState,
} from "@/components/ai/yura-chat/yura-card-model";
import { yuraCardTexts } from "@/components/ai/yura-chat/yura-chat-store";
import type { YuraCardView } from "@/lib/ai-yura/actions/proposal-model";
import { haptic } from "@/lib/haptics";

export type YuraCardApi = Record<YuraCardOp, (input: { id: string; text?: string; reviewToken?: string }) => Promise<YuraCardAnswer>>;
const SERVER: YuraCardApi = {
  cancel: ({ id }) => cancelYuraCardAction({ id }),
  recheck: ({ id, text }) => recheckYuraCardAction({ id, ...(text === undefined ? {} : { text }) }),
  review: ({ id, text }) => reviewYuraCardAction({ id, ...(text === undefined ? {} : { text }) }),
  run: ({ id, reviewToken }) => runYuraCardAction({ id, ...(reviewToken ? { reviewToken } : {}) }),
  undo: ({ id }) => undoYuraCardAction({ id }),
};

/** 던졌거나 답이 비었으면(로그인 화면으로 넘어감 · 배포가 바뀜) 됐는지 모른다 — 실패로 단정하지 않는다. */
async function ask(call: () => Promise<YuraCardAnswer>): Promise<YuraCardOutcome> {
  try {
    const answer = await call();
    return answer && typeof answer === "object" && typeof answer.ok === "boolean" ? answer : { error: "network", ok: false };
  } catch {
    return { error: "network", ok: false };
  }
}

function feel(op: YuraCardOp, outcome: YuraCardOutcome) {
  // 됐는지 모르는 것은 실패가 아니다.
  if (!outcome.ok) return haptic(outcome.error === "network" ? "warning" : "error");
  const { reason, status } = outcome.data.card;
  if (op === "run") return haptic(status === "executed" ? "success" : status === "partial" || status === "unknown" ? "warning" : "error");
  if (op === "undo") return haptic(status === "undone" ? "success" : reason === "undo_unknown" ? "warning" : "error");
}

const POLL_MS = [3_000, 5_000, 10_000, 20_000, 30_000];
const MAX_TIMER = 2 ** 31 - 1;

export type YuraCards = ReturnType<typeof useYuraCards>;

/** `reread` = 이 대화의 카드를 서버에서 다시 읽는다. 주어진 답에 붙은 카드는 꼭 들어 있어야 한다(못 읽었으면 null, 읽을 대화가 없으면 undefined). */
export function useYuraCards({ api = SERVER, reread, seed }: { api?: YuraCardApi; reread: (messageIds: readonly string[]) => Promise<readonly YuraCardView[] | null | undefined>; seed: YuraCardsState | null }) {
  const [state, dispatch] = useReducer(reduceYuraCards, seed, (kept) => (kept ? restoreYuraCards(kept, Date.now()) : YURA_CARDS_EMPTY));
  const [now, setNow] = useState(() => Date.now());
  const inFlight = useRef(new Set<string>());
  const latest = useRef({ api, reread, state });
  useLayoutEffect(() => {
    latest.current = { api, reread, state };
  });

  const load = useCallback((cards: readonly YuraCardView[] | null) => {
    setNow(Date.now());
    dispatch({ cards, now: Date.now(), type: "load" });
  }, []);
  const arrive = useCallback((card: YuraCardView, closedCardId: string | null) => {
    setNow(Date.now());
    dispatch({ card, closedCardId, now: Date.now(), type: "arrive" });
  }, []);
  const reset = useCallback(() => {
    inFlight.current.clear();
    dispatch({ type: "reset" });
  }, []);

  const refresh = useCallback(async () => {
    const wanted = yuraCardsUnsettled(latest.current.state, Date.now());
    const cards = await latest.current.reread([...new Set(wanted.map((item) => item.messageId))]);
    if (cards === undefined) return true;
    setNow(Date.now());
    // 못 읽은 것은 그대로 둔다 — 다음 차례에 다시 읽는다.
    dispatch(cards ? { cards, now: Date.now(), type: "load", wanted: wanted.map((item) => item.id) } : { now: Date.now(), type: "missed" });
    return cards !== null;
  }, []);

  const act = useCallback(async (id: string, op: YuraCardOp, text?: string) => {
    const held = latest.current.state.byId[id];
    // 두 번 누르기 — 다음 그리기를 기다리지 않고 여기서 막는다.
    if (!held || inFlight.current.has(id)) return;
    const flying = inFlight.current;
    flying.add(id);
    dispatch({ id, op, type: "start" });
    const outcome = await ask(() => latest.current.api[op]({ id, ...(text === undefined ? {} : { text }), ...(op === "run" && held.token ? { reviewToken: held.token } : {}) }));
    flying.delete(id);
    // 고친 글은 서버에 저장됐거나(확인 · 다시 확인) 더 쓸 데가 없으면(취소 · 보냄 · 새 카드) 비운다.
    if (outcome.ok ? outcome.data.card.status !== "failed" : "next" in outcome && outcome.next) yuraCardTexts.delete(id);
    feel(op, outcome);
    setNow(Date.now());
    dispatch({ id, now: Date.now(), op, outcome, type: "answer" });
  }, []);

  const back = useCallback((id: string) => dispatch({ id, type: "back" }), []);
  const reopen = useCallback((id: string) => dispatch({ id, type: "reopen" }), []);

  // 시계만으로 바뀌는 때(만료 · 되돌리기 마감)에만 다시 그린다.
  const tick = nextYuraCardTick(state, now);
  useEffect(() => {
    if (tick === Infinity) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(Math.max(0, tick - Date.now()) + 20, MAX_TIMER));
    return () => clearTimeout(timer);
  }, [tick]);

  // 시간이 지난 카드 · 답을 못 받은 누름은 바로 한 번 읽는다.
  const open = yuraCardsUnsettled(state, now);
  const asking = open.filter((item) => item.late || state.byId[item.id].lost !== null).map((item) => item.id).join();
  useEffect(() => {
    if (asking) void refresh();
  }, [asking, refresh]);

  // 아직 맞춰지지 않은 카드가 있으면 서버에서 다시 읽는다(점점 뜸하게). 카드가 달라지면 간격을 처음부터 센다.
  const unsettled = open.map((item) => item.id).join();
  useEffect(() => {
    if (!unsettled) return;
    let step = 0;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const wait = () => {
      timer = setTimeout(async () => {
        step += 1;
        await refresh();
        if (!stopped) wait();
      }, POLL_MS[Math.min(step, POLL_MS.length - 1)]);
    };
    wait();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [refresh, unsettled]);

  // 창으로 돌아오면 — 잠든 사이 지난 시간을 맞추고, 아직 바뀔 수 있는 카드가 있으면 다시 읽는다(다른 기기에서 눌렀을 수 있다).
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      setNow(Date.now());
      const open = Object.values(latest.current.state.byId).some(({ view }) => view.status === "pending" || view.status === "executing" || view.status === "undoing" || view.undoUntil !== null);
      if (open) void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  return useMemo(() => ({ act, arrive, back, load, now, refresh, reopen, reset, state }), [act, arrive, back, load, now, refresh, reopen, reset, state]);
}
