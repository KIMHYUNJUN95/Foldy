"use client";

import { ChevronRight } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { isBackfilledActivity, type ActivityChange, type ActivityGroup } from "@/lib/activity-log-model";
import type { ActivityLogRow } from "@/lib/activity-log-query";
import {
  ACTIVITY_COLUMNS,
  ACTIVITY_FOLD_COLUMN_WIDTHS,
  ACTIVITY_FOLD_COLUMNS,
  activityKeyIntent,
  autofitWidth,
  clampColumnWidth,
  columnWidthStorageKey,
  parseStoredColumnWidths,
  reduceActivityNav,
  tpl,
  type ActivityColumn,
  type ActivityColumnWidths,
  type ActivityDisplayRow,
} from "@/lib/activity-log-ui";

import {
  actionText,
  actorText,
  changeSummary,
  dayLabel,
  featureText,
  targetText,
  timeOfDay,
  viaText,
  type ActivityView,
} from "./activity-log-format";

/* ── 열 너비 저장(사람마다 localStorage) ───────────────────── */

const WIDTH_EVENT = "foldy:activity-log-cols";

function subscribeWidths(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(WIDTH_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(WIDTH_EVENT, callback);
  };
}

function readStoredWidths(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStoredWidths(key: string, widths: ActivityColumnWidths) {
  try {
    window.localStorage.setItem(key, JSON.stringify(widths));
  } catch {
    // 저장이 막힌 브라우저(사생활 보호 모드) — 이번 화면에서만 쓴다.
  }
  window.dispatchEvent(new Event(WIDTH_EVENT));
}

/** 저장된 열 너비 — 서버 그림에서는 기본값, 브라우저에서는 저장값(수화 어긋남 없이). */
function useColumnWidths(userId: string) {
  const key = columnWidthStorageKey(userId);
  const raw = useSyncExternalStore(
    subscribeWidths,
    () => readStoredWidths(key),
    () => null,
  );
  const stored = useMemo(() => parseStoredColumnWidths(raw), [raw]);
  const save = useCallback((widths: ActivityColumnWidths) => writeStoredWidths(key, widths), [key]);
  return [stored, save] as const;
}

/* ── 표 ─────────────────────────────────────────────────── */

export type ActivityTableNav = { activeId: string | null; open: boolean };

type Props = {
  displayRows: ActivityDisplayRow<ActivityLogRow>[];
  groups: ActivityGroup<ActivityLogRow>[];
  expanded: ReadonlySet<string>;
  view: ActivityView;
  userId: string;
  activeId: string | null;
  open: boolean;
  onNav: (next: ActivityTableNav) => void;
  onToggle: (groupKey: string) => void;
  /** 표 아래(더 보기 · 끝 표시). 스크롤 상자 안에 들어가야 끝이 보일 때 이어 받는다. */
  footer?: ReactNode;
  /** 폴드(모바일) — 페이지가 스크롤하므로 표 상자 높이를 묶지 않는다. */
  embedded?: boolean;
};

export function ActivityLogTable({
  displayRows,
  groups,
  expanded,
  view,
  userId,
  activeId,
  open,
  onNav,
  onToggle,
  footer,
  embedded = false,
}: Props) {
  const { d } = view;
  const [stored, save] = useColumnWidths(userId);
  const [dragging, setDragging] = useState<{ col: ActivityColumn; width: number } | null>(null);
  const widths = dragging ? { ...stored, [dragging.col]: dragging.width } : stored;
  const tableRef = useRef<HTMLTableElement | null>(null);

  // 묶음 전체의 바뀐 칸 — 접힌 대표 줄 「바뀐 내용」은 묶음 전부를 센다.
  const groupChanges = useMemo(() => {
    const map = new Map<string, ActivityChange[]>();
    for (const group of groups) {
      if (group.rows.length > 1) map.set(group.key, group.rows.flatMap((row) => row.changes ?? []));
    }
    return map;
  }, [groups]);

  const navRows = useMemo(
    () => displayRows.filter((item): item is Extract<typeof item, { kind: "row" }> => item.kind === "row"),
    [displayRows],
  );
  const activeIndex = activeId ? navRows.findIndex((item) => item.row.id === activeId) : -1;
  const activeItem = activeIndex >= 0 ? navRows[activeIndex] : null;

  // 고른 줄이 바뀌면 보이게 — 키보드로 끝까지 내려가도 따라간다.
  useEffect(() => {
    if (!activeId) return;
    document.getElementById(`alg-r-${activeId}`)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  const selectRow = useCallback(
    (rowId: string) => {
      tableRef.current?.focus({ preventScroll: true });
      onNav({ activeId: rowId, open: true });
    },
    [onNav],
  );

  function onKeyDown(event: React.KeyboardEvent<HTMLTableElement>) {
    if (event.target !== event.currentTarget) return;
    const intent = activityKeyIntent(event.key);
    if (!intent) return;
    event.preventDefault();
    if (intent === "toggle") {
      if (activeItem && activeItem.groupSize > 1) onToggle(activeItem.groupKey);
      return;
    }
    const next = reduceActivityNav({ active: activeIndex, open }, intent, navRows.length);
    onNav({ activeId: next.active >= 0 ? navRows[next.active].row.id : null, open: next.open });
  }

  /* 열 너비 — 끌기 · 두 번 눌러 맞추기 */
  function startResize(col: ActivityColumn, event: React.PointerEvent<HTMLSpanElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = widths[col];
    let latest = startWidth;
    setDragging({ col, width: startWidth });
    const move = (e: PointerEvent) => {
      latest = clampColumnWidth(col, startWidth + (e.clientX - startX));
      setDragging({ col, width: latest });
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      setDragging(null);
      if (latest !== startWidth) save({ ...stored, [col]: latest });
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  }

  function autofit(col: ActivityColumn) {
    const table = tableRef.current;
    if (!table) return;
    const cells = table.querySelectorAll<HTMLElement>(`[data-col="${col}"]`);
    const measured: number[] = [];
    cells.forEach((cell) => {
      const inner = cell.firstElementChild as HTMLElement | null;
      // 행동 칸은 이름만 줄어들어(건수 · 실패 표시는 그대로) 잘린 만큼이 이름 안에 숨는다.
      const name = inner?.querySelector<HTMLElement>("b");
      const hidden = name ? name.scrollWidth - name.clientWidth : 0;
      // 칸 안 글은 한 줄로 잘려 있어 scrollWidth 가 실제 글 너비(+ 칸 여백)다.
      measured.push(Math.max(cell.scrollWidth, inner ? inner.scrollWidth + 24 : 0) + hidden);
    });
    save({ ...stored, [col]: autofitWidth(col, measured, 2) });
  }

  const colLabels: Record<ActivityColumn, string> = d.cols;
  // 폴드(embedded)는 열을 줄이고 비율 너비 — 끌어 바꾸기 손잡이를 두지 않는다(손가락 가로 끌기와 부딪힘).
  const columns: readonly ActivityColumn[] = embedded ? ACTIVITY_FOLD_COLUMNS : ACTIVITY_COLUMNS;
  const totalWidth = ACTIVITY_COLUMNS.reduce((sum, col) => sum + widths[col], 0);

  return (
    <div
      className={`alg-grid-wrap${embedded ? " alg-grid-wrap--embedded" : ""}`}
      data-swipe-back={embedded ? "off" : undefined}
    >
      <table
        aria-activedescendant={activeId ? `alg-r-${activeId}` : undefined}
        aria-label={d.title}
        className="alg-grid"
        onKeyDown={onKeyDown}
        ref={tableRef}
        role="grid"
        style={{ width: embedded ? "100%" : totalWidth }}
        tabIndex={0}
      >
        <colgroup>
          {columns.map((col) => (
            <col
              key={col}
              style={{ width: embedded ? ACTIVITY_FOLD_COLUMN_WIDTHS[col as keyof typeof ACTIVITY_FOLD_COLUMN_WIDTHS] : widths[col] }}
            />
          ))}
        </colgroup>
        <thead>
          <tr>
            {columns.map((col) => (
              <th data-col={col} key={col} scope="col">
                <span className="alg-th-in">
                  <span className="alg-th">{colLabels[col]}</span>
                  {embedded ? null : (
                    <span
                      aria-hidden="true"
                      className="alg-rs"
                      data-dragging={dragging?.col === col ? "true" : undefined}
                      onDoubleClick={() => autofit(col)}
                      onPointerDown={(event) => startResize(col, event)}
                      title={d.ui.resizeHint}
                    />
                  )}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {displayRows.map((item) => {
            if (item.kind === "day") {
              return (
                <tr className="alg-day" key={item.key}>
                  <th colSpan={columns.length} scope="colgroup">
                    {dayLabel(item.dateKey, view)}
                  </th>
                </tr>
              );
            }
            const isOpenGroup = expanded.has(item.groupKey);
            return (
              <ActivityRow
                changes={item.groupSize > 1 && !item.child && !isOpenGroup ? (groupChanges.get(item.groupKey) ?? item.row.changes) : item.row.changes}
                columns={columns}
                embedded={embedded}
                isOpenGroup={isOpenGroup}
                item={item}
                key={item.key}
                onSelect={selectRow}
                onToggle={onToggle}
                selected={item.row.id === activeId}
                view={view}
              />
            );
          })}
        </tbody>
      </table>
      {footer}
    </div>
  );
}

/* ── 한 줄 ─────────────────────────────────────────────── */

type RowProps = {
  item: Extract<ActivityDisplayRow<ActivityLogRow>, { kind: "row" }>;
  /** 접힌 대표 줄은 묶음 전체, 나머지는 그 줄의 바뀐 칸. */
  changes: ActivityChange[] | null | undefined;
  selected: boolean;
  isOpenGroup: boolean;
  columns: readonly ActivityColumn[];
  embedded: boolean;
  view: ActivityView;
  onSelect: (rowId: string) => void;
  onToggle: (groupKey: string) => void;
};

// ↑↓ 한 번에 고른 줄 두 개만 다시 그린다(수백 줄 전부 다시 그리면 키 입력이 느려짐).
export const ActivityRow = memo(function ActivityRow({
  item,
  changes,
  selected,
  isOpenGroup,
  columns,
  embedded,
  view,
  onSelect,
  onToggle,
}: RowProps) {
  const { d } = view;
  const { row } = item;
  const isHead = !item.child && item.groupSize > 1;
  const summary = changeSummary(changes ?? [], view, row.feature);
  const via = viaText(row, d);
  return (
    <tr
      aria-selected={selected}
      className={`alg-row${item.child ? " alg-row--child" : ""}`}
      data-active={selected ? "true" : undefined}
      id={`alg-r-${row.id}`}
      onClick={() => onSelect(row.id)}
    >
      <td className="alg-c-time" data-col="time">
        <span>{timeOfDay(row.created_at, view)}</span>
      </td>
      <td className={row.actor_kind === "system" ? "alg-c-actor--system" : undefined} data-col="actor">
        <span>
          {actorText(row, d)}
          {via && !embedded ? <span className="alg-via"> · {via}</span> : null}
        </span>
        {via && embedded ? <span className="alg-sub">{via}</span> : null}
      </td>
      {columns.includes("feature") ? (
        <td data-col="feature">
          <span>{featureText(row.feature, d)}</span>
        </td>
      ) : null}
      <td className="alg-c-action" data-col="action">
        <span>
          {isHead ? (
            <button
              aria-expanded={isOpenGroup}
              aria-label={isOpenGroup ? d.ui.collapse : d.ui.expand}
              className="alg-tog"
              data-press="off"
              onClick={(event) => {
                event.stopPropagation();
                onToggle(item.groupKey);
              }}
              tabIndex={-1}
              type="button"
            >
              <ChevronRight aria-hidden="true" />
            </button>
          ) : null}
          {/* 실패 표시는 이름 앞 — 칸이 좁아 글이 잘려도 늘 보인다. */}
          {row.result === "failed" ? <span className="alg-fail">{d.results.failed}</span> : null}
          <b>{actionText(row, d)}</b>
          {isHead ? <span className="alg-count">{tpl(d.groupCount, { count: item.groupSize })}</span> : null}
          {/* 예전 기록에서 불러온 줄 — 조용한 글자만(칩 · 막대 없음). */}
          {isBackfilledActivity(row.metadata) ? <span className="alg-bf">{d.ui.backfilled}</span> : null}
        </span>
        {embedded ? <span className="alg-sub">{targetText(row, view)}</span> : null}
      </td>
      {columns.includes("target") ? (
        <td data-col="target">
          <span>{targetText(row, view)}</span>
        </td>
      ) : null}
      <td className="alg-c-changes" data-col="changes">
        <span>
          {summary.text ? summary.text : "—"}
          {summary.more > 0 ? <span className="alg-more">+{summary.more}</span> : null}
        </span>
      </td>
    </tr>
  );
});
