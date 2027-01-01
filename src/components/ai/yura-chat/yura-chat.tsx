"use client";

// 「유라에게 묻기」 — 대화 · 목록 · 기억을 묶는 상태. 겉(바닥 시트 · 오른쪽 패널)은 yura-chat-host.tsx 가 입힌다.
// 열림 · 지금 대화 · 쓰던 글 · 목록 펼침 · 흐르는 답은 화면 밖 저장소(yura-chat-store.ts)에 있다 — 대시보드에서 페이지를 옮겨
// 이 화면이 새로 붙어도 이어진다. 여기 state 는 서버에서 다시 읽으면 되는 것(목록 · 메시지)뿐이다.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  deleteYuraConversationAction,
  getYuraConversationAction,
  listYuraConversationsAction,
  renameYuraConversationAction,
  searchYuraConversationsAction,
  setYuraConversationArchivedAction,
  setYuraConversationFavoriteAction,
} from "@/actions/yura-chat";
import { Yura } from "@/components/ai/yura";
import type { YuraConversation } from "@/lib/ai-yura/chat/chat-model";
import { haptic } from "@/lib/haptics";
import type { Locale } from "@/lib/i18n";
import { yuraChatDictionary, type YuraChatBlockReason } from "@/lib/yura-chat-i18n";
import { useYuraCards } from "@/components/ai/yura-chat/use-yura-cards";
import type { YuraCardHandlers } from "@/components/ai/yura-chat/yura-card";
import { fillYuraText, yuraCardPlain, yuraCardText } from "@/components/ai/yura-chat/yura-card-text";
import { useBuildingName } from "@/components/shared/building-names";
import { YcConfirm, YcIcon, YcMenu, YcToast, useYcToast, type YcMenuItem } from "@/components/ai/yura-chat/yura-chat-bits";
import { YuraList, type YuraListLoad, type YuraRowAction, type YuraSearchState } from "@/components/ai/yura-chat/yura-chat-list";
import { YuraMemoryView } from "@/components/ai/yura-chat/yura-chat-memory";
import {
  appendYuraOrderedPage,
  appendYuraPage,
  findYuraNewConversation,
  mergeYuraMessages,
  readYuraListInOrder,
  readYuraMoreInOrder,
  shiftYuraCursor,
  yuraRefreshLimit,
  createYuraListSeq,
  mergeYuraFreshWindow,
  upsertYuraConversation,
  yuraFirstQuestionMatches,
  yuraSafe,
  yuraSearchNeedsLoad,
  type YuraAskOutcome,
  type YuraChatAsk,
  type YuraChatSurface,
} from "@/components/ai/yura-chat/yura-chat-model";
import { useYuraChatSession, yuraCardTexts, yuraChatStore } from "@/components/ai/yura-chat/yura-chat-store";
import { YuraThread, type YuraThreadState } from "@/components/ai/yura-chat/yura-chat-thread";

const LIST_IDLE: YuraListLoad = { items: [], more: false, nextCursor: null, status: "idle" };
const LIST_LOADING: YuraListLoad = { ...LIST_IDLE, status: "loading" };
const SEARCH_IDLE: YuraSearchState = { items: [], query: "", status: "idle" };
const THREAD_NEW: YuraThreadState = { hasMore: false, loadingOlder: false, messages: [], status: "ready" };
const THREAD_LOADING: YuraThreadState = { ...THREAD_NEW, status: "loading" };
const NO_IDS: ReadonlySet<string> = new Set();

/** AI 설정에서 풀 수 있는 막힘 — 설정을 바꿀 수 있는 사람에게만 가는 길을 보인다. */
const SETTINGS_REASONS = new Set<YuraChatBlockReason>(["ai_off", "cap_zero", "consent_required"]);

/**
 * 늘 같은 참조인데 부를 때는 가장 최근에 그린 값을 본다 — 목록 줄(memo)에 넘겨도 줄이 다시 그려지지 않고,
 * 한 번만 도는 효과(처음 읽기 · 결과 받기)에서 불러도 낡은 값을 보지 않는다.
 */
function useLatest<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const ref = useRef(fn);
  useLayoutEffect(() => {
    ref.current = fn;
  });
  return useCallback((...args: A) => ref.current(...args), []);
}

/**
 * 목록에서 줄을 뺀다 — 「더 보기」 시작 위치보다 앞에서 빠진 만큼 그 위치도 당긴다(안 그러면 다음 쪽이 그만큼 건너뛴다).
 * 시작 위치 뒤의 줄(다시 읽은 창 뒤에 남겨 둔 줄)을 뺀 것은 위치를 바꾸지 않는다.
 */
function withoutRow(state: YuraListLoad, id: string): YuraListLoad {
  const at = state.items.findIndex((item) => item.id === id);
  if (at < 0) return state;
  const items = state.items.filter((item) => item.id !== id);
  const before = state.nextCursor !== null && at < Number(state.nextCursor) ? 1 : 0;
  return { ...state, items, nextCursor: shiftYuraCursor(state.nextCursor, before) };
}

/**
 * 다시 읽은 목록 — 맨 위부터 들고 있던 줄 수만큼(많아도 서버 한도 100줄) 읽은 창을 합친다(`mergeYuraFreshWindow`):
 * 창 뒤에 들고 있던 줄(100줄 넘게 읽어 둔 목록)은 그대로 남고 「더 보기」 위치는 창 끝이 된다. 「더 보기」 중이던 표시는 그대로.
 */
function withFreshList(state: YuraListLoad, page: { items: YuraConversation[]; nextCursor: string | null }): YuraListLoad {
  const merged = state.status === "ready" ? mergeYuraFreshWindow(state.items, page) : page;
  return { items: merged.items, more: state.status === "ready" && state.more, nextCursor: merged.nextCursor, status: "ready" };
}

export function YuraChat({
  surface,
  manage,
  locale,
  timeZone,
  onClose,
  headerProps,
}: {
  surface: YuraChatSurface;
  /** AI 설정을 바꿀 수 있는 사람(서버가 판정해 내려 준 값 — 여기서는 링크를 보일지에만 쓴다). */
  manage: boolean;
  locale: Locale;
  /** 회사 시간대(서버가 읽어 셸로 내려 준 값) — 목록 · 기억의 시각을 이 시간대로 적는다. */
  timeZone: string;
  onClose: () => void;
  /** 모바일 시트: 머리줄을 끌어 닫게 하는 손잡이 속성. */
  headerProps?: HTMLAttributes<HTMLElement>;
}) {
  const t = yuraChatDictionary[locale];
  const router = useRouter();
  const { dismiss, show, toast } = useYcToast();

  const currentId = useYuraChatSession((session) => session.currentId);
  const listOpen = useYuraChatSession((session) => session.listOpen);
  // 머리줄 유라 표정 — 글자 조각마다 바뀌지 않는 값만 본다(흐르는 글은 대화 영역이 따로 구독한다).
  const mood = useYuraChatSession((session) =>
    session.ask && !session.ask.outcome ? (session.ask.view.tool ? "search" : "think") : "idle",
  );

  // 다시 붙었다(페이지를 옮김) — 저장소에 보관해 둔 직전 목록 · 대화를 먼저 보이고 뒤에서 새로 읽는다(「불러오는 중」으로 깜빡이지 않게).
  // 사용자가 방금 연 것이면 보관값을 쓰지 않는다 — 서버가 주인을 확인해 준 목록부터 보인다(닫혀 있던 사이 계정이 바뀌었을 수 있다).
  const [seed] = useState(() => {
    const session = yuraChatStore.get();
    const kept = session.fresh ? null : yuraChatStore.kept();
    return {
      active: kept?.active.status === "ready" ? { ...kept.active, more: false } : null,
      // 사용자가 방금 열었나 — 그때만 입력 칸에 초점을 준다(다시 붙을 때 뒤 화면의 초점을 뺏지 않는다).
      fresh: session.fresh,
      thread: kept && session.currentId && kept.threadId === session.currentId && kept.thread.status === "ready" ? kept : null,
    };
  });
  const [active, setActive] = useState<YuraListLoad>(seed.active ?? LIST_LOADING);
  const [archived, setArchived] = useState<YuraListLoad>(LIST_IDLE);
  const [showArchive, setShowArchive] = useState(false);
  const [search, setSearch] = useState<YuraSearchState>(SEARCH_IDLE);
  const [searchTry, setSearchTry] = useState(0);
  const [current, setCurrent] = useState<YuraConversation | null>(seed.thread?.current ?? null);
  // 다시 붙었을 때 보던 대화가 있으면 보관해 둔 메시지로(없으면 「불러오는 중」으로) 시작해 서버에서 다시 읽는다(아래 처음 효과).
  const [thread, setThread] = useState<YuraThreadState>(() =>
    seed.thread ? { ...seed.thread.thread, loadingOlder: false } : yuraChatStore.get().currentId ? THREAD_LOADING : THREAD_NEW,
  );
  const aliveRef = useRef(true);
  // 확인 카드 — 이 대화 것만. 실행 중이거나 답을 못 받은 카드가 있으면 스스로 다시 읽는다(100줄 — 위로 넘겨 본 카드까지).
  const cards = useYuraCards({
    reread: async (messageIds) => {
      const id = yuraChatStore.get().currentId;
      if (!id) return undefined;
      const result = await yuraSafe(() => getYuraConversationAction({ id, limit: 100 }));
      if (!aliveRef.current || yuraChatStore.get().currentId !== id) return undefined;
      if (!result.ok || !result.data.cards) return null;
      const found = [...result.data.cards];
      // 100줄보다 앞의 카드는 그 답만 따로 읽는다 — 아니면 답을 못 받은 카드가 끝내 맞춰지지 않는다.
      const read = new Set(result.data.messages.map((message) => message.id));
      for (const { seq } of thread.messages.filter((message) => messageIds.includes(message.id) && !read.has(message.id))) {
        const one = await yuraSafe(() => getYuraConversationAction({ before: seq + 1, id, limit: 1 }));
        if (!aliveRef.current || yuraChatStore.get().currentId !== id) return undefined;
        if (!one.ok || !one.data.cards) return null;
        found.push(...one.data.cards);
      }
      return found;
    },
    seed: seed.thread?.cards ?? null,
  });
  const { load: loadCards, reset: resetCards } = cards;
  const building = useBuildingName();
  const [threadKey, setThreadKey] = useState(0);
  const [ungrounded, setUngrounded] = useState<ReadonlySet<string>>(seed.thread?.ungrounded ?? NO_IDS);
  const [block, setBlock] = useState<YuraChatBlockReason | null>(null);
  const [announce, setAnnounce] = useState("");
  const [pane, setPane] = useState<"chat" | "list">("chat");
  const [main, setMain] = useState<"chat" | "memory">("chat");
  const [confirm, setConfirm] = useState<YuraConversation | null>(null);
  const [deleting, setDeleting] = useState(false);

  // 대화를 바꾸거나 다시 읽으면 번호가 올라간다 — 늦게 온 응답이 다른 대화에 섞이지 않게.
  const tokenRef = useRef(0);
  const searchSeq = useRef(0);
  /** 지금 들고 있는 목록 줄 수 — 다시 읽을 때 그만큼 한 번에 읽는다(아래 보관 효과가 맞춘다). */
  const heldRef = useRef(seed.active?.items.length ?? 0);
  // 목록 응답 순서 번호 — 늦게 온 옛 응답이 새 목록을 덮지 않게(이 화면이 붙어 있는 동안 하나).
  const [listSeq] = useState(createYuraListSeq);
  // 보관함도 따로 센다 — 「더 보기」를 기다리는 동안 보관함을 다시 읽어 바꿨으면 그 응답은 버린다.
  const [archiveSeq] = useState(createYuraListSeq);
  /** 물을 때 알고 있던 대화들 — 끝 줄 없이 끊긴 새 대화가 서버에 생겼는지 가릴 때 쓴다. */
  const knownIdsRef = useRef<ReadonlySet<string>>(NO_IDS);

  // ── 목록 ────────────────────────────────────────────────────────────────

  /**
   * 목록을 읽는다. 서버가 같이 준 주인이 화면이 들고 있던 사람 · 회사와 다르면(다른 탭에서 계정 · 회사를 바꿈 — 이 탭의 셸은
   * 다시 그려지지 않아 모른다) 지난 사람 것을 전부 버리고(패널이 닫힌다) 셸을 새로 읽는다. 받은 목록은 쓰지 않는다.
   */
  const listPage = useCallback(
    async (input: { archived: boolean; cursor?: string | null; limit?: number }) => {
      const result = await yuraSafe(() => listYuraConversationsAction(input));
      if (result.ok && !yuraChatStore.confirm(result.data.owner)) {
        // 직접 내려도 안전하다: 저장소가 방금 닫혀 이 화면은 곧 내려가고, 그 전에 돌아오는 다른 요청이 지난 사람 화면에 쓰지 않게 막는다.
        // 다시 붙는 화면은 처음 효과에서 true 로 올린다.
        aliveRef.current = false;
        router.refresh();
        return { error: "forbidden", ok: false } as const;
      }
      return result;
    },
    [router],
  );

  const loadList = useCallback(async (which: "active" | "archived") => {
    const set = which === "active" ? setActive : setArchived;
    set((state) => (state.status === "ready" ? state : LIST_LOADING));
    // 더 나중에 보낸 요청의 응답이 이미 반영됐으면 늦게 온 이 응답은 버린다(못 읽은 것은 순서를 차지하지 않는다). 목록마다 따로 센다.
    const { apply, result } = await readYuraListInOrder(which === "active" ? listSeq : archiveSeq, () => listPage({ archived: which === "archived" }));
    if (!aliveRef.current || !apply) return;
    set(
      result.ok
        ? { items: result.data.items, more: false, nextCursor: result.data.nextCursor, status: "ready" }
        : (state) => (state.status === "ready" ? state : { ...LIST_IDLE, status: "error" }),
    );
  }, [archiveSeq, listPage, listSeq]);

  /**
   * 목록을 서버 것으로 바꾼다(제목 · 마지막 말한 때 · 새 대화, 그리고 다른 기기에서 지운 · 보관한 줄 — 서버가 정한다).
   * 들고 있던 줄 수만큼(많아도 100줄) 맨 위부터 읽어 합친다 — 줄이 겹치거나 빠지지 않고, 100줄 넘게 읽어 둔 뒤쪽은 남는다.
   * 요청마다 순서 번호를 받아, 더 나중 요청의 응답이 이미 반영됐으면 화면에는 쓰지 않는다(받은 줄은 돌려준다). 못 읽었으면 null.
   */
  const refreshActive = useCallback(async () => {
    const { apply, result } = await readYuraListInOrder(listSeq, () => listPage({ archived: false, limit: yuraRefreshLimit(heldRef.current) }));
    if (!aliveRef.current || !result.ok) return null;
    if (apply) setActive((state) => withFreshList(state, result.data));
    return result.data.items;
  }, [listPage, listSeq]);

  const loadMore = async () => {
    const which = showArchive ? "archived" : "active";
    const source = showArchive ? archived : active;
    const set = showArchive ? setArchived : setActive;
    const seq = which === "active" ? listSeq : archiveSeq;
    if (!source.nextCursor || source.more) return;
    set((state) => ({ ...state, more: true }));
    const { apply, result } = await readYuraMoreInOrder(seq, () => listPage({ archived: which === "archived", cursor: source.nextCursor }));
    if (!aliveRef.current) return;
    if (!apply) {
      // 기다리는 동안 목록이 다시 읽혔다(다음 위치가 바뀜) — 옛 위치로 읽어 온 이 쪽은 버린다. 「더 보기」는 새 위치에서 다시 누른다.
      set((state) => ({ ...state, more: false }));
      return;
    }
    if (!result.ok) {
      set((state) => ({ ...state, more: false }));
      show(t.toastFailed, { tone: "error" });
      return;
    }
    set((state) => ({
      ...state,
      // 보관 안 한 목록은 서버 순서로 제자리에(다시 읽은 창 뒤에 남겨 둔 줄과 겹치면 받은 것으로 바꾸고, 서버에 없는 줄은 뺀다).
      // 마지막 쪽이 비어 오면 읽기 시작한 위치(기다리는 동안 줄을 뺐으면 그만큼 당겨진 지금 위치) 뒤의 꼬리를 뺀다.
      items:
        which === "active"
          ? appendYuraOrderedPage(state.items, result.data, Number(state.nextCursor ?? source.nextCursor))
          : appendYuraPage(state.items, result.data.items),
      more: false,
      // 기다리는 동안 줄이 빠졌으면(삭제 · 보관) 그만큼 이미 당겨져 있다 — 서버가 준 다음 위치에서도 같은 만큼 뺀다.
      // (다시 읽기로 위치가 바뀐 경우는 위에서 버렸으니, 여기서 위치가 달라진 까닭은 줄을 뺀 것뿐이다.)
      nextCursor: shiftYuraCursor(result.data.nextCursor, Number(source.nextCursor) - Number(state.nextCursor ?? source.nextCursor) || 0),
    }));
  };

  /** 한 줄이 바뀌었다 — 보관 여부에 맞는 목록에 넣고, 다른 목록 · 찾기 결과 · 머리줄에도 반영한다. */
  const place = useCallback((next: YuraConversation) => {
    const into = (state: YuraListLoad, belongs: boolean): YuraListLoad => {
      if (state.status !== "ready") return state;
      return belongs ? { ...state, items: upsertYuraConversation(state.items, next) } : withoutRow(state, next.id);
    };
    setActive((state) => into(state, !next.archivedAt));
    setArchived((state) => into(state, Boolean(next.archivedAt)));
    setSearch((state) => ({
      ...state,
      items: state.items.map((hit) => (hit.id === next.id ? { ...hit, ...next } : hit)),
    }));
    setCurrent((state) => (state?.id === next.id ? next : state));
  }, []);

  const drop = useCallback((id: string) => {
    setActive((state) => withoutRow(state, id));
    setArchived((state) => withoutRow(state, id));
    setSearch((state) => ({ ...state, items: state.items.filter((hit) => hit.id !== id) }));
  }, []);

  // ── 찾기 ────────────────────────────────────────────────────────────────

  const query = search.query.trim();
  useEffect(() => {
    if (!query) return;
    const seq = ++searchSeq.current;
    const timer = setTimeout(async () => {
      const result = await yuraSafe(() => searchYuraConversationsAction({ query }));
      // 그 사이 다른 말을 쳤으면 버린다(늦게 온 옛 결과가 새 결과를 덮지 않게).
      if (!aliveRef.current || seq !== searchSeq.current) return;
      setSearch((state) =>
        result.ok ? { ...state, items: result.data.items, status: "ready" } : { ...state, items: [], status: "error" },
      );
    }, 250);
    return () => clearTimeout(timer);
  }, [query, searchTry]);

  const onSearch = useCallback((value: string) => {
    if (!value.trim()) searchSeq.current += 1;
    setSearch((state) => {
      if (!value.trim()) return { ...SEARCH_IDLE, query: value };
      // 다듬은 말이 그대로면(끝에 빈칸만 더함) 위 효과가 다시 돌지 않는다 — 「불러오는 중」으로 바꾸면 거기서 멈춘다.
      return yuraSearchNeedsLoad(state.query, value) ? { ...state, query: value, status: "loading" } : { ...state, query: value };
    });
  }, []);

  const retrySearch = useCallback(() => {
    setSearch((state) => ({ ...state, status: "loading" }));
    setSearchTry((count) => count + 1);
  }, []);

  // ── 대화 열기 ───────────────────────────────────────────────────────────

  /** 다른 대화로 간다 — 흐르던 답은 끊고, 쓰던 글 · 막힘 문구는 비운다. */
  const reset = useCallback(() => {
    tokenRef.current += 1;
    // 끊은 답이 서버에는 저장됐을 수 있다 — 목록을 다시 읽어 맞춘다.
    if (yuraChatStore.cancel()) void refreshActive();
    yuraChatStore.setDraft("");
    setBlock(null);
    setAnnounce("");
    setUngrounded(NO_IDS);
    resetCards();
    setThreadKey((key) => key + 1);
    setMain("chat");
    setPane("chat");
  }, [refreshActive, resetCards]);

  const newChat = useCallback(() => {
    reset();
    yuraChatStore.setCurrent(null);
    setCurrent(null);
    setThread(THREAD_NEW);
  }, [reset]);

  /**
   * 대화를 서버에서 읽는다. `merge` = 지금 보이는 메시지에 더한다(답이 끝난 뒤 맞추기), 아니면 바꾼다(열기 · 다시 붙기).
   * 새로 생긴 메시지가 있었는지 돌려준다(못 읽었으면 null).
   */
  const read = useLatest(async (id: string, merge: boolean): Promise<boolean | null> => {
    const token = ++tokenRef.current;
    const seen = new Set(thread.messages.map((message) => message.id));
    const result = await yuraSafe(() => getYuraConversationAction({ id }));
    if (!aliveRef.current || token !== tokenRef.current) return null;
    if (!result.ok) {
      if (result.error === "not_found") {
        // 지워진 대화 — 목록에서 빼고 새 대화로 돌아간다(없는 대화 id 를 들고 있으면 다음 질문도 막힌다).
        drop(id);
        if (yuraChatStore.get().currentId === id) newChat();
        show(t.block.not_found, { tone: "error" });
        return null;
      }
      setThread((state) => (merge && state.status === "ready" ? { ...state, loadingOlder: false } : { ...THREAD_NEW, status: "error" }));
      return null;
    }
    const { conversation, hasMore, messages } = result.data;
    setCurrent(conversation);
    loadCards(result.data.cards);
    setThread((state) => {
      const keep = merge && state.status === "ready";
      return {
        hasMore: keep && state.messages.length > 0 ? state.hasMore : hasMore,
        loadingOlder: false,
        messages: keep ? mergeYuraMessages(state.messages, messages) : messages,
        status: "ready",
      };
    });
    return messages.some((message) => !seen.has(message.id));
  });

  const open = useLatest((id: string) => {
    const known = [...active.items, ...archived.items, ...search.items].find((item) => item.id === id) ?? null;
    reset();
    yuraChatStore.setCurrent(id);
    setCurrent(known);
    setThread(THREAD_LOADING);
    void read(id, false);
  });

  const retryThread = () => {
    if (!currentId) return newChat();
    setThread(THREAD_LOADING);
    void read(currentId, false);
  };

  const older = async () => {
    const first = thread.messages[0];
    if (!currentId || !first || thread.loadingOlder) return;
    const token = tokenRef.current;
    setThread((state) => ({ ...state, loadingOlder: true }));
    const result = await yuraSafe(() => getYuraConversationAction({ before: first.seq, id: currentId }));
    if (!aliveRef.current || token !== tokenRef.current) return;
    if (!result.ok) {
      setThread((state) => ({ ...state, loadingOlder: false }));
      show(t.toastFailed, { tone: "error" });
      return;
    }
    loadCards(result.data.cards);
    setThread((state) => ({
      ...state,
      hasMore: result.data.hasMore,
      loadingOlder: false,
      messages: mergeYuraMessages(result.data.messages, state.messages),
    }));
  };

  // ── 묻기 ────────────────────────────────────────────────────────────────

  const send = (question: string) => {
    setBlock(null);
    setAnnounce("");
    knownIdsRef.current = new Set([...active.items, ...archived.items].map((item) => item.id));
    if (surface === "mobile") haptic("light");
    yuraChatStore.ask(surface, question, yuraChatStore.get().currentId);
  };

  /**
   * 끝 줄을 못 받았다(멈춤 · 연결 끊김) — 그래도 서버에는 저장됐을 수 있다. 다시 읽어 맞춘다:
   * 저장됐으면 그 답을 보이고(새 대화면 그 대화로 들어간다 — 다시 물어 대화가 둘로 갈리지 않게), 되돌려 놓은 질문 · 막힘 문구는 지운다.
   */
  const resync = async (asked: YuraChatAsk) => {
    const token = tokenRef.current;
    const saved = () => {
      setBlock(null);
      if (yuraChatStore.get().draft === asked.question) yuraChatStore.setDraft("");
    };
    if (asked.conversationId) {
      void refreshActive();
      if ((await read(asked.conversationId, true)) === true) saved();
      return;
    }
    const items = await refreshActive();
    if (!items || token !== tokenRef.current || yuraChatStore.get().currentId !== null) return;
    const found = findYuraNewConversation(knownIdsRef.current, items, asked.startedAt);
    if (!found) return;
    // 그 대화가 정말 내 질문으로 시작하는지 읽어 본다 — 다른 창 · 기기에서 같은 때 만든 대화로 들어가지 않게.
    const result = await yuraSafe(() => getYuraConversationAction({ id: found.id }));
    if (!aliveRef.current || token !== tokenRef.current || yuraChatStore.get().currentId !== null) return;
    if (!result.ok || !yuraFirstQuestionMatches(result.data.messages, asked.question)) return;
    tokenRef.current += 1;
    yuraChatStore.setCurrent(found.id);
    setCurrent(result.data.conversation);
    loadCards(result.data.cards);
    setThread({ hasMore: result.data.hasMore, loadingOlder: false, messages: result.data.messages, status: "ready" });
    saved();
  };

  /** 답이 끝났다(성공 · 막힘 · 멈춤 · 끊김). 화면이 없던 사이에 끝난 것은 다시 붙을 때 받는다. */
  const onOutcome = useLatest((outcome: YuraAskOutcome, asked: YuraChatAsk) => {
    if (!aliveRef.current) return;
    if (!outcome.ok) {
      if (outcome.reason !== "aborted") haptic("error");
      setBlock(outcome.reason);
      yuraChatStore.restoreDraft(asked.question);
      if (outcome.reason === "aborted" || outcome.reason === "network") void resync(asked);
      return;
    }
    const { done } = outcome;
    yuraChatStore.setCurrent(done.conversationId);
    if (!done.grounded) setUngrounded((ids) => new Set(ids).add(done.assistantMessage.id));
    // 카드는 답 뒤에 한 번만 알린다. 초점은 입력 칸에 그대로 둔다.
    let spoken = `${t.answerDone} ${done.assistantMessage.content}`;
    if (done.card) {
      const text = yuraCardText(done.card, { building, locale, t: t.card, timeZone });
      spoken += ` ${yuraCardPlain(fillYuraText(t.card.announce, { title: text.title, until: text.until }) ?? "")}`;
      cards.arrive(done.card, done.closedCardId ?? null);
    } else if (done.card === null) void cards.refresh().then((ok) => (ok ? undefined : loadCards(null)));
    setAnnounce(spoken);
    if (thread.status === "ready") {
      setThread((state) => ({ ...state, messages: mergeYuraMessages(state.messages, [done.userMessage, done.assistantMessage]) }));
    } else {
      // 다시 붙어 대화를 읽는 중에 답이 끝났다 — 먼저 떠난 읽기에는 이 답이 없을 수 있으니 다시 읽는다.
      void read(done.conversationId, false);
    }
    // 보관함에서 연 대화도 마지막 말한 때를 바로 맞춘다(보관 목록은 아래 목록 다시 읽기에 안 들어간다).
    if (current?.id === done.conversationId) place({ ...current, lastMessageAt: done.assistantMessage.createdAt });
    void refreshActive().then((items) => {
      const mine = items?.find((item) => item.id === done.conversationId);
      if (mine && yuraChatStore.get().currentId === mine.id) setCurrent(mine);
    });
  });

  // 처음 한 번 — 목록은 보관해 둔 것(없으면 「불러오는 중」)으로 시작해 같은 줄 수만큼 서버에서 다시 읽어 바꾼다(주인도 이때 확인된다).
  // 보던 대화가 있으면(페이지를 옮겨 다시 붙음) 서버에서 다시 읽고(보관해 둔 메시지가 있으면 그 위에 더한다), 답의 결과를 받을
  // 자리를 건다(화면이 없던 사이에 끝난 답이 있으면 바로 받는다).
  useEffect(() => {
    aliveRef.current = true;
    const limit = yuraRefreshLimit(seed.active?.items.length ?? 0);
    void readYuraListInOrder(listSeq, () => listPage({ archived: false, limit })).then(({ apply, result }) => {
      // 못 읽은 것은 순서를 차지하지 않는다. 읽었는데 더 나중 요청이 이미 반영됐으면 버린다.
      if (!aliveRef.current || !apply) return;
      // 못 읽었으면 보관해 둔 목록은 그대로 두고, 보일 것이 없을 때만 오류 칸.
      setActive((state) => (result.ok ? withFreshList(state, result.data) : state.status === "ready" ? state : { ...LIST_IDLE, status: "error" }));
    });
    const seeing = yuraChatStore.get().currentId;
    if (seeing) void read(seeing, seed.thread !== null);
    const off = yuraChatStore.onOutcome(onOutcome);
    // 「방금 열림」은 이 화면이 받았다 — 다음에 다시 붙는 화면은 조용히 붙는다. (한 박자 뒤에: 겉 패널도 같은 값을 읽고 그린다.)
    const settled = setTimeout(yuraChatStore.settle, 0);
    return () => {
      aliveRef.current = false;
      clearTimeout(settled);
      off();
    };
  }, [listPage, listSeq, onOutcome, read, seed]);

  // 창으로 돌아오면 목록을 다시 읽는다 — 다른 탭 · 기기에서 바뀐 목록을 맞추고, 그 사이 계정 · 회사가 바뀌었으면 여기서 알아챈다.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshActive();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refreshActive]);

  // 보이는 것을 저장소에 보관해 둔다 — 페이지를 옮겨 다시 붙을 때 이것부터 보인다.
  useEffect(() => {
    heldRef.current = active.items.length;
    yuraChatStore.keep({ active, cards: cards.state, current, thread, threadId: currentId, ungrounded });
  }, [active, cards.state, current, thread, currentId, ungrounded]);

  // ── 줄 메뉴 ─────────────────────────────────────────────────────────────

  const setArchivedFlag = async (item: YuraConversation, value: boolean, undoable: boolean) => {
    const before = item;
    place({ ...item, archivedAt: value ? new Date().toISOString() : null });
    const result = await yuraSafe(() => setYuraConversationArchivedAction({ archived: value, id: item.id }));
    if (!aliveRef.current) return;
    if (!result.ok) {
      place(before);
      haptic("error");
      show(t.toastFailed, { tone: "error" });
      return;
    }
    place(result.data);
    show(
      value ? t.toastArchived : t.toastUnarchived,
      undoable ? { action: { label: t.undo, run: () => void setArchivedFlag(result.data, !value, false) } } : {},
    );
  };

  const onAction = useLatest((action: YuraRowAction, item: YuraConversation) => {
    if (action === "delete") {
      setConfirm(item);
      return;
    }
    haptic("light");
    if (action === "archive") {
      void setArchivedFlag(item, !item.archivedAt, true);
      return;
    }
    const favorite = !item.favoritedAt;
    place({ ...item, favoritedAt: favorite ? new Date().toISOString() : null });
    void yuraSafe(() => setYuraConversationFavoriteAction({ favorite, id: item.id })).then((result) => {
      if (!aliveRef.current) return;
      if (result.ok) return place(result.data);
      place(item);
      show(t.toastFailed, { tone: "error" });
    });
  });

  const onRename = useLatest((item: YuraConversation, title: string) => {
    place({ ...item, title });
    void yuraSafe(() => renameYuraConversationAction({ id: item.id, title })).then((result) => {
      if (!aliveRef.current) return;
      if (!result.ok) {
        place(item);
        show(t.toastFailed, { tone: "error" });
        return;
      }
      place(result.data);
      show(t.toastRenamed);
    });
  });

  const remove = async () => {
    if (!confirm || deleting) return;
    setDeleting(true);
    const result = await yuraSafe(() => deleteYuraConversationAction({ id: confirm.id }));
    if (!aliveRef.current) return;
    setDeleting(false);
    // 이미 없는 대화(not_found)도 지워진 것으로 본다. 실패하면 확인 창을 그대로 둔다 — 단추가 다시 켜져 바로 다시 누를 수 있게.
    if (!result.ok && result.error !== "not_found") {
      haptic("error");
      show(t.toastFailed, { tone: "error" });
      return;
    }
    setConfirm(null);
    haptic("success");
    drop(confirm.id);
    yuraCardTexts.forget(confirm.id);
    if (yuraChatStore.get().currentId === confirm.id) newChat();
    show(t.toastDeleted);
  };

  // ── 그리기 ──────────────────────────────────────────────────────────────

  const settingsHref = `/${surface}/settings/ai`;
  // 모바일은 시트가 화면을 덮는다 — 다른 화면으로 가면 닫는다. 대시보드 패널은 옆에 남는다.
  const onNavigate = useCallback(() => {
    if (surface === "mobile") onClose();
  }, [onClose, surface]);

  const refreshCards = useLatest(() => {
    void cards.refresh().then((ok) => {
      if (!ok && aliveRef.current) show(t.toastFailed, { tone: "error" });
    });
  });
  const { act, back, reopen } = cards;
  const cardOn = useMemo<YuraCardHandlers>(
    () => ({ act, back, navigate: onNavigate, refresh: refreshCards, reopen, say: setAnnounce }),
    [act, back, onNavigate, refreshCards, reopen],
  );

  const menu = useMemo<YcMenuItem[]>(() => {
    const items: YcMenuItem[] = [{ key: "memory", label: t.menuMemory, onSelect: () => (setMain("memory"), setPane("chat")) }];
    if (manage) {
      items.push({
        key: "settings",
        label: t.menuAiSettings,
        onSelect: () => {
          router.push(settingsHref);
          onNavigate();
        },
      });
    }
    return items;
  }, [manage, onNavigate, router, settingsHref, t]);

  // 첫날(대화가 하나도 없음) 안내는 글만 — 연결 · 숙소 · 초대 화면은 사람마다 권한이 달라, 못 들어가는 화면으로 보내는 링크는 두지 않는다.
  const firstDay = active.status === "ready" && active.items.length === 0;
  const intro = (askNow: (question: string) => void): ReactNode => (
    <div className="yc-intro">
      <Yura state="hello" size={72} />
      <h3 className="yc-intro__title">{firstDay ? t.firstDayTitle : t.greeting}</h3>
      <p className="yc-intro__sub">{firstDay ? t.firstDayBody : t.greetingSub}</p>
      <ul className="yc-suggest" aria-label={t.suggestionsLabel}>
        {t.suggestions.map((text) => (
          <li key={text}>
            <button type="button" className="yc-suggest__btn" onClick={() => askNow(text)}>
              {text}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );

  const blockAction =
    block && manage && SETTINGS_REASONS.has(block) ? (
      <Link href={settingsHref} className="yc-block__link" onClick={onNavigate}>
        {t.menuAiSettings}
      </Link>
    ) : null;

  const title = main === "memory" ? t.memoryTitle : (current?.title.trim() ?? "") || (currentId ? t.untitled : t.panelLabel);
  const listShown = surface === "admin" ? listOpen : pane === "list";

  return (
    <div className="yc" data-surface={surface} data-pane={pane} data-list={listOpen ? "" : undefined}>
      <aside className="yc-side">
        <header className="yc-head yc-head--side" {...headerProps}>
          <button type="button" className="yc-icon-btn yc-only-phone" aria-label={t.showChat} onClick={() => setPane("chat")}>
            <YcIcon.back />
          </button>
          <h2 className="yc-head__title">{showArchive && !query ? t.archive : t.listLabel}</h2>
          <button type="button" className="yc-icon-btn" aria-label={t.newChat} onClick={newChat}>
            <YcIcon.compose />
          </button>
        </header>
        <YuraList
          t={t}
          locale={locale}
          timeZone={timeZone}
          active={active}
          archived={archived}
          search={search}
          showArchive={showArchive}
          currentId={main === "chat" ? currentId : null}
          onShowArchive={(value) => {
            setShowArchive(value);
            if (value && archived.status === "idle") void loadList("archived");
          }}
          onSearch={onSearch}
          onOpen={open}
          onAction={onAction}
          onRename={onRename}
          onMore={() => void loadMore()}
          onRetry={() => void loadList(showArchive ? "archived" : "active")}
          onRetrySearch={retrySearch}
        />
      </aside>

      <section className="yc-main" aria-label={title}>
        <header className="yc-head" {...headerProps}>
          <button
            type="button"
            className="yc-icon-btn yc-list-toggle"
            aria-label={listShown ? t.hideList : t.showList}
            aria-expanded={listShown}
            onClick={() => (surface === "admin" ? yuraChatStore.setListOpen(!listOpen) : setPane("list"))}
          >
            <YcIcon.list />
          </button>
          <Yura state={mood} size={28} className="yc-head__yura" />
          <h2 className="yc-head__title">{title}</h2>
          <button type="button" className="yc-icon-btn" aria-label={t.newChat} onClick={newChat}>
            <YcIcon.compose />
          </button>
          <YcMenu label={t.more} items={menu} className="yc-icon-btn">
            <YcIcon.more />
          </YcMenu>
          {surface === "admin" ? (
            <button type="button" className="yc-icon-btn" aria-label={t.close} onClick={onClose}>
              <YcIcon.close />
            </button>
          ) : null}
        </header>

        {main === "memory" ? (
          <div className="yc-scroll">
            <button type="button" className="yc-list__nav" data-back="" onClick={() => setMain("chat")}>
              <YcIcon.chevron />
              <span>{t.showChat}</span>
            </button>
            <YuraMemoryView t={t} locale={locale} timeZone={timeZone} onToast={(text, tone) => show(text, tone ? { tone } : {})} />
          </div>
        ) : (
          <YuraThread
            key={threadKey}
            surface={surface}
            autoFocus={surface === "admin" && (seed.fresh || threadKey > 0)}
            t={t}
            locale={locale}
            timeZone={timeZone}
            thread={thread}
            cards={cards}
            cardOn={cardOn}
            ungrounded={ungrounded}
            block={block}
            blockAction={blockAction}
            announce={announce}
            intro={intro}
            onSend={send}
            onStop={yuraChatStore.stop}
            onOlder={() => void older()}
            onRetryLoad={retryThread}
            onNavigate={onNavigate}
          />
        )}
      </section>

      <YcToast toast={toast} onDismiss={dismiss} />
      {confirm ? (
        <YcConfirm
          title={t.deleteTitle}
          body={t.deleteBody.replace("{name}", confirm.title.trim() || t.untitled)}
          confirmLabel={t.deleteConfirm}
          cancelLabel={t.cancel}
          busy={deleting}
          onConfirm={() => void remove()}
          onCancel={() => setConfirm(null)}
        />
      ) : null}
    </div>
  );
}
