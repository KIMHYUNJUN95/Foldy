"use client";

// 「유라에게 묻기」의 화면 밖 상태 — 문서(창) 하나에 하나.
// 대시보드는 페이지를 옮길 때마다 셸(과 그 안의 떠 있는 유라)이 새로 붙는다. 열림 · 지금 대화 · 쓰던 글 · 목록 펼침, 그리고
// **흐르는 답**(POST /api/ai-yura/chat, ndjson)을 여기에 둔다: 화면이 떨어져도 요청을 끊지 않는다 — 서버는 연결이 끊기면
// 답을 버리고 아무것도 저장하지 않기 때문이다. 판정은 yura-chat-model.ts 의 `reduceYuraSession`(순수 · 시험 있음).
import { useSyncExternalStore } from "react";
import type { YuraCardsState } from "@/components/ai/yura-chat/yura-card-model";
import type { YuraChatOrigin } from "@/components/ai/yura-float-model";
import type { YuraConversation } from "@/lib/ai-yura/chat/chat-model";
import type { YuraChatBlockReason } from "@/lib/yura-chat-i18n";
import type { YuraListLoad } from "@/components/ai/yura-chat/yura-chat-list";
import { onYuraChatEnd, onYuraChatOwner } from "@/components/ai/yura-chat/yura-chat-owner";
import type { YuraThreadState } from "@/components/ai/yura-chat/yura-chat-thread";
import {
  createYuraLineBuffer,
  parseYuraStreamLine,
  reduceYuraSession,
  reduceYuraStream,
  yuraBlockReason,
  yuraKeptFor,
  YURA_SESSION_EMPTY,
  type YuraAskOutcome,
  type YuraChatAsk,
  type YuraChatSession,
  type YuraChatSurface,
  type YuraSessionAction,
} from "@/components/ai/yura-chat/yura-chat-model";

export type YuraOutcomeHandler = (outcome: YuraAskOutcome, ask: YuraChatAsk) => void;

/**
 * 화면이 마지막으로 보여 주던 것 — 다시 붙을 때 「불러오는 중」 없이 이것부터 보이고 뒤에서 새로 읽는다.
 * 그리는 데 쓰지 않는 보관값이라 구독 대상이 아니다(바뀌어도 알리지 않는다).
 */
export type YuraChatKept = {
  active: YuraListLoad;
  /** `thread` 가 어느 대화의 것인가(null = 새 대화). */
  threadId: string | null;
  current: YuraConversation | null;
  thread: YuraThreadState;
  ungrounded: ReadonlySet<string>;
  /** 이 대화의 확인 카드. */
  cards: YuraCardsState;
};

/** 확인 카드에서 고치다 만 글(카드 번호 → 글) — 페이지를 옮기거나 카드가 접혀도 남는다. 사람 · 회사가 바뀌거나 대화를 지우면 비운다. */
const cardTexts = new Map<string, { chat: string | null; text: string }>();
export const yuraCardTexts = {
  delete: (id: string) => void cardTexts.delete(id),
  forget: (chat: string) => cardTexts.forEach((item, id) => (item.chat === chat ? cardTexts.delete(id) : undefined)),
  get: (id: string): string | null => cardTexts.get(id)?.text ?? null,
  set: (id: string, text: string) => void cardTexts.set(id, { chat: (queued ?? state).currentId, text }),
};

let state: YuraChatSession = YURA_SESSION_EMPTY;
const listeners = new Set<() => void>();
let controller: AbortController | null = null;
let origin: YuraChatOrigin = "yura";
let handler: YuraOutcomeHandler | null = null;
let kept: (YuraChatKept & { owner: string | null }) | null = null;
// 글자 조각마다 그리지 않고 한 프레임에 한 번만 — 긴 답에서도 입력 · 스크롤이 끊기지 않게.
let frame: number | null = null;
let queued: YuraChatSession | null = null;

function emit() {
  listeners.forEach((fn) => fn());
}

function flush() {
  if (frame !== null) cancelAnimationFrame(frame);
  frame = null;
  if (!queued) return;
  state = queued;
  queued = null;
  emit();
}

function dispatch(action: YuraSessionAction, lazy = false) {
  const base = queued ?? state;
  const next = reduceYuraSession(base, action);
  if (next === base) return;
  if (lazy && typeof requestAnimationFrame === "function") {
    queued = next;
    if (frame === null) frame = requestAnimationFrame(flush);
    return;
  }
  queued = next;
  flush();
}

/** 끝난 결과를 화면에 넘긴다 — 붙어 있는 화면이 없으면 다음에 붙을 때까지 들고 있는다. */
function deliver() {
  const ask = state.ask;
  if (!ask?.outcome || !handler) return;
  // 화면이 먼저 받아 저장된 메시지를 넣고, 그다음에 보낸 질문(임시 말풍선)을 걷는다 — 한 번에 그려져 깜빡이지 않는다.
  handler(ask.outcome, ask);
  dispatch({ type: "askClear" });
}

async function run(own: AbortController, surface: YuraChatSurface, question: string, conversationId: string | null): Promise<YuraAskOutcome> {
  const current = () => controller === own;
  try {
    const response = await fetch("/api/ai-yura/chat", {
      body: JSON.stringify(conversationId ? { conversationId, question, surface } : { question, surface }),
      headers: { "content-type": "application/json" },
      method: "POST",
      signal: own.signal,
    });

    // 시작 전 거절 — JSON 한 덩어리(`{ ok:false, error }`).
    if (!response.ok || !response.body || (response.headers.get("content-type") ?? "").includes("application/json")) {
      const body: unknown = await response.json().catch(() => null);
      const error = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
      const reason: YuraChatBlockReason = typeof error === "string" ? yuraBlockReason(error) : response.status === 401 ? "unauthorized" : "failed";
      return { ok: false, reason };
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const buffer = createYuraLineBuffer();
    let outcome: YuraAskOutcome | null = null;

    const take = (lines: string[]) => {
      // 그 사이 다른 질문이 시작됐거나 대화를 바꿨다 — 이 흐름의 사건은 버린다(다른 답에 글자가 섞이지 않게).
      if (!current()) return;
      for (const line of lines) {
        const event = parseYuraStreamLine(line);
        if (!event || outcome) continue;
        if (event.type === "done") outcome = { done: event, ok: true };
        else if (event.type === "error") outcome = { ok: false, reason: yuraBlockReason(event.error) };
        else {
          const view = (queued ?? state).ask?.view;
          if (view) dispatch({ type: "askView", view: reduceYuraStream(view, event) }, true);
        }
      }
    };

    for (;;) {
      const { done, value } = await reader.read();
      if (done || !current()) break;
      take(buffer.push(decoder.decode(value, { stream: true })));
      if (outcome) break;
    }
    if (!outcome) take([...buffer.push(decoder.decode()), ...buffer.flush()]);
    // 끝 줄 없이 끊겼다 — 저장되지 않았다.
    return outcome ?? { ok: false, reason: "network" };
  } catch {
    return { ok: false, reason: own.signal.aborted ? "aborted" : "network" };
  }
}

export const yuraChatStore = {
  get: (): YuraChatSession => state,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },

  /** 사용자가 연다. 사람 · 회사가 바뀌었으면 지난 사람의 대화 · 쓰던 글 · 흐르던 답을 전부 버린다. */
  open(owner: string, from: YuraChatOrigin = "yura") {
    yuraChatStore.reset(owner);
    origin = from;
    dispatch({ owner, type: "open" });
  },
  /** 마지막으로 어디서 열었나 — 닫은 뒤 초점을 연 곳으로 돌려주려고(화면 상태가 아니라서 구독하지 않는다). */
  origin: (): YuraChatOrigin => origin,
  close: () => dispatch({ type: "close" }),
  /** 화면이 「방금 열림」을 받아 갔다 — 이 뒤로 다시 붙는 화면은 초점 · 등장 움직임 없이 조용히 붙는다. */
  settle: () => dispatch({ type: "settle" }),

  /**
   * 지금 사람 · 회사가 `owner` 다(셸이 알린다 — yura-chat-owner.ts). 바뀌었으면 열지 않았어도 그 순간 흐르던 요청을 끊고
   * 열림 · 대화 · 쓰던 글 · 보관해 둔 목록까지 전부 비운다.
   */
  reset(owner: string) {
    const held = (queued ?? state).owner;
    if (held === null || held === owner) return;
    controller?.abort();
    controller = null;
    kept = null;
    cardTexts.clear();
    dispatch({ owner, type: "owner" });
  },

  /**
   * 서버가 알려 준 주인(목록 액션 응답의 `owner`)과 맞춰 본다. 다른 탭에서 계정 · 회사를 바꾸면 이 탭의 셸은 다시 그려지지
   * 않아 위 `reset` 이 안 불린다 — 서버 답이 다르면 여기서 지난 사람 것을 전부 버리고(패널도 닫힌다) false 를 돌려준다.
   */
  confirm(owner: string): boolean {
    const held = (queued ?? state).owner;
    if (held === null || held === owner) return true;
    yuraChatStore.reset(owner);
    return false;
  },

  /** 유라가 내려갔다(AI 끔 · 권한 회수) — 닫고 흐르던 요청도 끊는다. 다시 보이게 돼도 저절로 열리지 않는다. */
  end() {
    controller?.abort();
    controller = null;
    dispatch({ type: "end" });
  },

  /** 보관값은 담을 때의 주인 것만 돌려준다. */
  kept: (): YuraChatKept | null => yuraKeptFor(kept, (queued ?? state).owner),
  keep(value: YuraChatKept) {
    kept = { ...value, owner: (queued ?? state).owner };
  },
  setCurrent: (id: string | null) => dispatch({ id, type: "current" }),
  setDraft: (text: string) => dispatch({ text, type: "draft" }),
  restoreDraft: (question: string) => dispatch({ question, type: "restoreDraft" }),
  setListOpen: (open: boolean) => dispatch({ open, type: "list" }),

  /** 질문을 보낸다. 결과는 `onOutcome` 으로 받는다(화면이 다시 붙어도 이어 받게). */
  ask(surface: YuraChatSurface, question: string, conversationId: string | null) {
    controller?.abort();
    const own = new AbortController();
    controller = own;
    dispatch({ conversationId, question, startedAt: Date.now(), type: "askStart" });
    void run(own, surface, question, conversationId).then((outcome) => {
      if (controller !== own) return;
      controller = null;
      dispatch({ outcome, type: "askEnd" });
      deliver();
    });
  },

  /** 「멈추기」 — 끊고, 결과(aborted)를 화면에 알린다. */
  stop() {
    controller?.abort();
  },

  /** 대화를 바꿨다 — 끊고 결과도 버린다. 끊은 것이 있었으면 true(서버에 저장됐을 수 있으니 호출부가 목록을 다시 읽는다). */
  cancel(): boolean {
    const had = controller !== null || state.ask !== null;
    controller?.abort();
    controller = null;
    dispatch({ type: "askClear" });
    return had;
  },

  /** 화면이 붙어 있는 동안 결과를 받는다. 화면이 없던 사이에 끝난 결과가 있으면 붙자마자 넘긴다. */
  onOutcome(fn: YuraOutcomeHandler) {
    handler = fn;
    queueMicrotask(() => {
      if (handler === fn) deliver();
    });
    return () => {
      if (handler === fn) handler = null;
    };
  },
};

onYuraChatOwner((owner) => yuraChatStore.reset(owner));
onYuraChatEnd(() => yuraChatStore.end());

const getServer = () => YURA_SESSION_EMPTY;

/** 상태의 한 칸만 본다 — 쓰던 글이 바뀔 때 목록까지 다시 그리지 않게. */
export function useYuraChatSession<T>(select: (session: YuraChatSession) => T): T {
  return useSyncExternalStore(
    yuraChatStore.subscribe,
    () => select(state),
    () => select(getServer()),
  );
}

export const selectYuraOpenFor = (owner: string) => (session: YuraChatSession) => session.open && session.owner === owner;
