"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { listActivityLogsAction } from "@/actions/activity-log";
import { groupActivityRows, type ActivityGroup } from "@/lib/activity-log-model";
import type { ActivityFilters, ActivityLogRow } from "@/lib/activity-log-query";
import { buildActivityDisplayRows } from "@/lib/activity-log-ui";

import { dateKeyIn } from "./activity-log-format";

/**
 * 로그 목록 — 서버가 준 첫 페이지 + 키셋 「더 보기」(아래 끝이 보이면 저절로). 거르기가 바뀌면 부모가 `key` 로 새로 만든다.
 * 묶기는 받은 줄 전체로 다시 계산한다(페이지 경계에서 나뉜 묶음도 이어 붙는다).
 */
export function useActivityFeed(initialRows: ActivityLogRow[], initialCursor: string | null, filters: ActivityFilters) {
  const [rows, setRows] = useState(initialRows);
  const [cursor, setCursor] = useState(initialCursor);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const busy = useRef(false);

  const loadMore = useCallback(async () => {
    if (!cursor || busy.current) return;
    busy.current = true;
    setStatus("loading");
    const result = await listActivityLogsAction(filters, cursor).catch(() => null);
    busy.current = false;
    if (!result || !result.ok) {
      setStatus("error");
      return;
    }
    setRows((prev) => {
      const seen = new Set(prev.map((row) => row.id));
      return [...prev, ...result.rows.filter((row) => !seen.has(row.id))];
    });
    setCursor(result.nextCursor);
    setStatus("idle");
  }, [cursor, filters]);

  const groups = useMemo(() => groupActivityRows(rows), [rows]);
  return { rows, groups, hasMore: cursor !== null, status, loadMore };
}

/**
 * 목록 끝 표식 — 보이면 `onVisible`. 실패 상태에서는 부모가 `enabled=false` 로 둬 저절로 다시 부르지 않는다.
 * `version`(받은 줄 수)이 바뀌면 다시 본다 — 받은 뒤에도 끝이 계속 보이면 이어서 받는다.
 */
export function useLoadMoreSentinel(onVisible: () => void, enabled: boolean, version: number) {
  const ref = useRef<HTMLDivElement | null>(null);
  const callback = useRef(onVisible);
  useEffect(() => {
    callback.current = onVisible;
  }, [onVisible]);
  useEffect(() => {
    const node = ref.current;
    if (!node || !enabled) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) callback.current();
      },
      { rootMargin: "320px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [enabled, version]);
  return ref;
}

/**
 * 묶음 펼침 + 날짜 줄이 끼어든 화면 줄 + 줄 id → 묶음 줄들. PC 표 · 폴드 표 · 폰 목록이 같이 쓴다.
 */
export function useActivityDisplay(groups: ActivityGroup<ActivityLogRow>[], timeZone: string) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = useCallback((groupKey: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  }, []);
  const displayRows = useMemo(
    () => buildActivityDisplayRows(groups, expanded, (iso) => dateKeyIn(iso, timeZone)),
    [groups, expanded, timeZone],
  );
  const groupByRow = useMemo(() => {
    const map = new Map<string, ActivityGroup<ActivityLogRow>>();
    for (const group of groups) for (const row of group.rows) map.set(row.id, group);
    return map;
  }, [groups]);
  return { expanded, toggle, displayRows, groupByRow };
}
