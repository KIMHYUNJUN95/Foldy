"use client";

import { useCallback, useDeferredValue, useEffect, useRef, useState } from "react";
import { getGuestConversationRows, searchGuestConversations } from "@/actions/guest-messages";
import type { InboxChannelFilter, InboxConversationRow } from "@/lib/guest-messages/inbox-model";
import {
  heldSearchIds,
  initialSearchAnswerState,
  normalizeSearchQuery,
  reduceSearchAnswer,
  searchViewState,
  type InboxSearchMatch,
  type SearchAnswerAction,
  type SearchAnswerState,
} from "@/lib/guest-messages/inbox-search";
import { createSearchRunner, type SearchRunner } from "@/lib/guest-messages/search-runner";

export type InboxSearchHitRow = { row: InboxConversationRow; match: InboxSearchMatch };

type State = SearchAnswerState<InboxSearchHitRow>;

/** 주소의 `q` 만 바꾼다(서버 렌더 없이) — 필터를 바꿔 다시 그려도, 새로 고쳐도 검색어가 남는다. */
function writeQueryToUrl(query: string) {
  const url = new URL(window.location.href);
  if (query) url.searchParams.set("q", query);
  else url.searchParams.delete("q");
  window.history.replaceState(null, "", `${url.pathname}${url.search}`);
}

/**
 * 손님 메시지 검색(47 §5-10) — 입력이 300ms 멈추면 서버에서 찾는다. 언제 물을지는 `createSearchRunner` 가 정한다:
 * 지난 검색어의 답은 버리고, 묻는 동안 새 말은 마지막 하나만 기다리며, 주소 `q` 는 입력이 멈춘 뒤에 쓴다
 * (그 전에 누르거나 화면이 사라지면 그때 바로 — 목록 화면 주소일 때만).
 * - `active` — 검색어가 2글자 이상이면 목록 대신 결과를 그린다.
 * - `changed(ids)` — 실시간 신호 · 내 동작(처리 끝 · 나중에 · 답장) 뒤. 결과 안 대화만 `getGuestConversationRows` 로 그 줄을 고친다
 *   (자리 유지 · 상태 탭과 무관이라 처리 끝도 남음). 검색 전체는 다시 돌리지 않는다(2026-12-29, 운영 57014).
 * - `catchUp()` — 오래 숨음 · 다시 붙음 · 홍수. 새로 맞은 대화 끼워 넣기와 같이 60초 간격 · 보일 때만 합치기 검색.
 * 검색은 상태 탭을 보지 않는다(받지도 않는다). 그래서 이 훅은 상태 탭 `key` 바깥(`InboxSearchProvider`)에 둔다 — 탭을 바꿔도
 * 러너 · 결과가 그대로 살아 있어 다시 묻지도 · 깜빡이지도 않고, 바꾸기 직전에 시작한 줄 다시 읽기의 답도 버려지지 않는다.
 */
export function useInboxSearch(
  filter: { building: string | null; channel: InboxChannelFilter },
  initialQuery: string,
) {
  const [input, setInput] = useState(initialQuery);
  // 러너가 「결과 안 줄인가」를 바로 가르도록 상태는 ref 에 먼저 반영하고, 그리기용으로 같은 값을 state 에 둔다.
  const [state, setState] = useState<State>(initialSearchAnswerState);
  const stateRef = useRef<State>(state);
  const apply = useCallback((action: SearchAnswerAction<InboxSearchHitRow>) => {
    const next = reduceSearchAnswer(stateRef.current, action);
    if (next === stateRef.current) return;
    stateRef.current = next;
    setState(next);
  }, []);
  const filterRef = useRef(filter);
  useEffect(() => {
    filterRef.current = filter;
  });
  // 결과 목록 다시 그리기는 입력보다 뒤로 — 글자 치는 칸은 늘 바로 반응한다.
  const query = normalizeSearchQuery(useDeferredValue(input));
  const runner = useRef<SearchRunner | null>(null);

  useEffect(() => {
    const listPath = window.location.pathname;
    const instance = createSearchRunner({
      fetch: (q) => searchGuestConversations({ query: q, ...filterRef.current }),
      isOk: (result) => result.ok,
      onStart: () => apply({ type: "start" }),
      onResult: (q, result, { mode, seq }) =>
        apply({ type: "result", query: q, seq, mode, result: result?.ok ? result : null }),
      // 권한 · 회사 판정 · 출입 코드 가리기는 목록 줄 다시 읽기와 같은 서버 액션이 한다. 검색은 상태 탭과 무관 — `matches` 는 보지 않고,
      // 처리 끝 경계 한 줄 읽기도 필요 없어 `doneHasMore: false`.
      fetchRows: (ids) => getGuestConversationRows({ ids, status: "all", ...filterRef.current, doneHasMore: false }),
      rowsOk: (result) => result.ok,
      onRows: (q, result, { seq }) => apply({ type: "rows", query: q, seq, result: result?.ok ? result : null }),
      heldIds: (q) => heldSearchIds(stateRef.current, q),
      isVisible: () => document.visibilityState !== "hidden",
      // 목록 화면 주소에만 쓴다 — 이미 다른 화면(대화 상세)으로 넘어간 뒤 사라지며 쓰면 그 화면 주소를 망친다.
      onCommit: (q) => {
        if (window.location.pathname === listPath) writeQueryToUrl(q ?? "");
      },
    });
    runner.current = instance;
    // 입력이 멈추기 전(300ms 안)에 대화 · 탭을 눌러 떠나도 마지막 검색어가 주소에 남게 — 누르는 순간(이동 전) 먼저 쓴다.
    // 사라질 때(dispose)도 쓰지만, 그때는 주소가 이미 다음 화면이라 위 확인에서 걸러진다(같은 화면 다시 그리기만 쓴다).
    const flushBeforeLeave = () => instance.flush();
    document.addEventListener("click", flushBeforeLeave, true);
    window.addEventListener("pagehide", flushBeforeLeave);
    const onVisibility = () => {
      if (document.visibilityState !== "hidden") instance.onVisible();
    };
    document.addEventListener("visibilitychange", onVisibility);
    // 처음 한 번 — 주소에 검색어가 있으면 바로 찾는다.
    const first = normalizeSearchQuery(initialQuery);
    if (first) instance.submit(first);
    return () => {
      document.removeEventListener("click", flushBeforeLeave, true);
      window.removeEventListener("pagehide", flushBeforeLeave);
      document.removeEventListener("visibilitychange", onVisibility);
      instance.dispose();
      runner.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const change = useCallback((value: string) => {
    setInput(value);
    const q = normalizeSearchQuery(value);
    // 지운 뒤 같은 말을 다시 쳤을 때 예전 결과가 새 결과처럼 보이지 않게.
    if (!q) apply({ type: "clear" });
    runner.current?.type(q);
  }, [apply]);

  const submit = useCallback(() => runner.current?.submit(normalizeSearchQuery(input)), [input]);
  const clear = useCallback(() => change(""), [change]);
  const changed = useCallback((ids: readonly string[]) => runner.current?.changed(ids), []);
  const catchUp = useCallback(() => runner.current?.catchUp(), []);

  const { current, loading, stale } = searchViewState(state.answer, query);
  return {
    input,
    query,
    active: query !== null,
    /** 검색어는 있는데 2글자가 안 된다. */
    tooShort: query === null && input.trim().length > 0,
    loading,
    answer: current,
    /** 새 검색어의 답을 기다리는 동안 앞 결과를 흐리게 둔다(빈 화면 깜빡임 대신). */
    stale,
    change,
    submit,
    clear,
    changed,
    catchUp,
  };
}
