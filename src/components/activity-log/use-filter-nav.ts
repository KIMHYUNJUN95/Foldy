"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";

import type { ActivityFilters } from "@/lib/activity-log-query";
import { filtersToSearchParams, mergeActivityFilters } from "@/lib/activity-log-ui";

/**
 * 로그 거르기 → 주소(searchParams). PC · 모바일 공용.
 *
 * - **겹친 요청이 서로를 지우지 않는다**: 바꾸기는 props(서버가 마지막으로 그린 거르기)가 아니라 「마지막으로 요청한
 *   거르기」(`latest`) 위에 합친다. 기능을 고른 뒤 결과를 바로 고르면 둘 다 남는다.
 * - **찾기 입력은 이 훅 밖(목록 key 밖)에 산다** — 목록이 새로 그려져도 입력 칸 포커스 · 글자가 그대로.
 *   입력을 멈추고 `debounceMs` 뒤 같은 `latest` 위에 합쳐 보낸다.
 * - 다른 곳(뒤로 가기 · 링크)에서 주소가 바뀌면 그 값을 따라간다.
 */
export function useActivityFilterNav(filters: ActivityFilters, debounceMs: number) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const latest = useRef(filters);

  // 서버가 새 거르기로 다 그렸으면 그것이 기준. 요청이 진행 중이면 더 새 요청(`latest`)을 지키려고 건드리지 않는다.
  useEffect(() => {
    if (!pending) latest.current = filters;
  }, [filters, pending]);

  const go = useCallback(
    (next: ActivityFilters) => {
      latest.current = next;
      const query = filtersToSearchParams(next);
      startTransition(() => router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false }));
    },
    [pathname, router],
  );

  /** 마지막 요청 위에 일부만 바꾼다. 함수면 마지막 요청을 받아 새 거르기를 돌려준다. */
  const update = useCallback(
    (patch: Partial<ActivityFilters> | ((prev: ActivityFilters) => ActivityFilters)) => {
      go(typeof patch === "function" ? patch(latest.current) : mergeActivityFilters(latest.current, patch));
    },
    [go],
  );

  // ── 찾기 입력 ──
  const propSearch = filters.search ?? "";
  const [search, setSearch] = useState(propSearch);
  /** 마지막으로 보낸(또는 주소에서 받은) 찾기 글 — 같은 글을 두 번 보내지 않는다. */
  const [sent, setSent] = useState(propSearch);
  const [seenProp, setSeenProp] = useState(propSearch);
  if (seenProp !== propSearch) {
    // 렌더 중 props 따라가기(React 문서 「props 가 바뀔 때 state 조정」). 우리가 보낸 값이면 입력은 그대로 둔다.
    setSeenProp(propSearch);
    if (propSearch !== sent) {
      setSent(propSearch);
      setSearch(propSearch);
    }
  }

  useEffect(() => {
    const value = search.trim();
    if (value === sent) return;
    const timer = window.setTimeout(() => {
      setSent(value);
      update({ search: value || null });
    }, debounceMs);
    return () => window.clearTimeout(timer);
  }, [search, sent, update, debounceMs]);

  /** 거르기를 통째로 바꾼다(시트 「결과 보기」). 찾기 글은 입력 칸 값을 지킨다. */
  const replaceKeepSearch = useCallback(
    (next: ActivityFilters) => {
      const value = search.trim();
      setSent(value);
      go({ ...next, search: value || null });
    },
    [go, search],
  );

  /** 모두 지우기 — 찾기 글까지. */
  const clear = useCallback(() => {
    setSearch("");
    setSent("");
    go({});
  }, [go]);

  return { pending, update, replaceKeepSearch, clear, search, setSearch };
}
