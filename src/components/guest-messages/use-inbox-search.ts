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
 * 처음 검색어 — 브라우저에서 **주소가 이 목록 화면일 때**는 주소의 `q` 가 기준이고, 아니면 서버가 준 값(`fallback`)을 쓴다.
 *
 * 검색어는 `replaceState` 로 주소에만 쓰므로 서버는 그 `q` 로 화면을 그린 적이 없다. 대화를 열었다가 뒤로 오면 Next 라우터는
 * 들고 있던 목록 화면(검색 전에 그린 것)을 다시 마운트해 `initialQuery` 가 예전 값으로 온다 — 그 값을 믿으면 주소엔 `q` 가 있는데
 * 화면만 비고, 반대로 지운 검색어가 되살아난다. 그래서 다시 마운트될 때는 우리가 마지막으로 쓴 주소를 읽는다(2026-12-30).
 * 새로 고침 · 주소 직접 열기에서는 서버 값도 같은 주소에서 나온 것이라 둘이 같다(하이드레이션 차이 없음).
 *
 * 주소가 다른 화면이면 믿지 않는다 — 앞으로 이동(링크 · 사이드바)할 때 Next 는 주소를 마운트 **뒤에** 바꾸므로, 그리는 순간의
 * 주소는 아직 이전 화면 것이다(예: `/admin/recruit?q=…` → 메시지). 그때는 서버가 방금 이 이동으로 그린 값이 맞다.
 * 뒤로 · 앞으로(popstate)는 주소가 먼저 바뀌어 이 화면 경로와 같다.
 */
function initialQueryFromUrl(fallback: string, listPath: string): string {
  if (typeof window === "undefined" || window.location.pathname !== listPath) return fallback;
  return normalizeSearchQuery(new URL(window.location.href).searchParams.get("q")) ?? "";
}

type Filter = { building: string | null; channel: InboxChannelFilter };
/** 누가 · 어느 회사 · 어느 목록 화면(경로)인가 — 서버가 세션에서 정해 넘긴다. */
export type InboxSearchScope = { listPath: string; organizationId: string; userId: string };

/**
 * 대화를 열러 떠날 때 들고 있던 결과 하나 — 뒤로 오면 첫 그리기부터 그 줄들을 그린다(2026-12-30).
 *
 * 왜 필요한가: 셸은 다시 마운트되는 순간 스크롤 자리를 되돌리는데(`mobile-shell.tsx` 의 `SCROLL_POSITIONS`), 검색 결과는 그 뒤에
 * 서버 답이 와야 생겨서 자리가 맨 위로 잘렸다(실제로 260 → 35). 줄이 처음부터 있으면 셸의 되돌리기가 그대로 맞는다.
 * 저장소(sessionStorage 등)가 아니라 이 탭의 메모리에만 두고, **같은 회사 · 같은 사용자 · 같은 화면 · 같은 필터 · 같은 검색어**로
 * 5분 안에 돌아왔을 때 한 번만 쓴다. 돌아오자마자 하는 전체 검색 한 번이 서버 값으로 바꿔 쓰므로 오래된 줄이 남지 않는다.
 * 새로 고침에서는 비어 있다. 회사 · 사용자를 키에 넣는 이유: 로그아웃은 화면을 새로 읽지 않는 이동이라 이 변수가 다음 계정까지
 * 살아남는다 — 다른 회사 · 다른 사람의 손님 줄이 한순간이라도 보이면 안 된다.
 */
const KEPT_MS = 5 * 60_000;
let kept: { key: string; answer: NonNullable<State["answer"]>; at: number } | null = null;

function keptKey(scope: InboxSearchScope, filter: Filter, query: string): string {
  return JSON.stringify([scope.organizationId, scope.userId, scope.listPath, filter.building, filter.channel, query]);
}

/** 들고 있던 결과가 지금 화면 것이고 아직 5분 안이면 그것을 준다. `at` = 처음 들어 둔 때(다시 들어 둘 때 이어 쓴다). */
function keptAnswer(scope: InboxSearchScope, filter: Filter, query: string | null): { state: State; at: number | null } {
  const empty = { state: initialSearchAnswerState<InboxSearchHitRow>(), at: null };
  if (typeof window === "undefined" || !kept || !query) return empty;
  if (kept.key !== keptKey(scope, filter, query) || Date.now() - kept.at > KEPT_MS) return empty;
  // 요청 번호(stamps)는 지난 러너의 것이라 버린다 — 새 러너의 줄 다시 읽기가 막히지 않게.
  return { state: { answer: kept.answer, stamps: new Map() }, at: kept.at };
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
  filter: Filter,
  initialQuery: string,
  scope: InboxSearchScope,
) {
  // 처음 한 번 정하는 값 — 처음 검색어(주소 또는 서버 값, `initialQueryFromUrl`)와, 대화를 열었다가 돌아온 것이면 떠날 때의
  // 결과(`keptAnswer`). 입력 칸 · 첫 그리기 · 첫 검색이 모두 이 값 하나를 쓴다 — 그린 뒤 주소가 바뀌어도 서로 어긋나지 않게.
  const [start] = useState(() => {
    const query = initialQueryFromUrl(initialQuery, scope.listPath);
    return { query, ...keptAnswer(scope, filter, normalizeSearchQuery(query)) };
  });
  const [input, setInput] = useState(start.query);
  // 러너가 「결과 안 줄인가」를 바로 가르도록 상태는 ref 에 먼저 반영하고, 그리기용으로 같은 값을 state 에 둔다.
  const [state, setState] = useState<State>(start.state);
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
    const { listPath } = scope;
    // 들고 있던 결과로 시작했으면 그 처음 저장 시각 — 새 답을 받기 전에 다시 떠나면 이어 써서 5분 한도가 늘어나지 않게 한다.
    let keptSince = start.at;
    const instance = createSearchRunner({
      fetch: (q) => searchGuestConversations({ query: q, ...filterRef.current }),
      isOk: (result) => result.ok,
      onStart: () => apply({ type: "start" }),
      onResult: (q, result, { mode, seq }) => {
        if (result?.ok) keptSince = null;
        apply({ type: "result", query: q, seq, mode, result: result?.ok ? result : null });
      },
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
    // 들고 있던 결과는 한 번만 쓴다 — 이 마운트가 이미 읽었다(또는 다른 화면 것이라 버린다).
    kept = null;
    // 입력이 멈추기 전(300ms 안)에 대화 · 탭을 눌러 떠나도 마지막 검색어가 주소에 남게 — 누르는 순간(이동 전) 먼저 쓴다.
    // 사라질 때(dispose)도 쓰지만, 그때는 주소가 이미 다음 화면이라 위 확인에서 걸러진다(같은 화면 다시 그리기만 쓴다).
    const flushBeforeLeave = () => instance.flush();
    document.addEventListener("click", flushBeforeLeave, true);
    window.addEventListener("pagehide", flushBeforeLeave);
    const onVisibility = () => {
      if (document.visibilityState !== "hidden") instance.onVisible();
    };
    document.addEventListener("visibilitychange", onVisibility);
    // 처음 한 번 — 주소에 검색어가 있으면 바로 찾는다(뒤로 왔을 때도 전체 검색은 이 한 번).
    const first = normalizeSearchQuery(start.query);
    if (first) instance.submit(first);
    return () => {
      document.removeEventListener("click", flushBeforeLeave, true);
      window.removeEventListener("pagehide", flushBeforeLeave);
      document.removeEventListener("visibilitychange", onVisibility);
      // 떠날 때의 결과를 들어 둔다 — 뒤로 오면 첫 그리기에 쓴다.
      const last = stateRef.current.answer;
      if (last?.status === "ready") {
        kept = { key: keptKey(scope, filterRef.current, last.query), answer: last, at: keptSince ?? Date.now() };
      }
      instance.dispose();
      runner.current = null;
    };
    // 마운트에 한 번만 — `start` · `scope` 는 처음 값만 쓴다(회사 · 사용자 · 경로가 바뀌면 페이지가 새로 마운트된다).
    // 다시 돌면 러너를 새로 만들어 진행 중인 검색 · 줄 다시 읽기를 버리게 된다.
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
