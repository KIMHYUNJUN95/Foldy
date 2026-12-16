"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useLayoutEffect, useMemo, useState, useTransition } from "react";
import { Check, ChevronRight } from "lucide-react";
import { assignToRoom, unassignFromRoom } from "@/actions/cleaning-assign-room";
import { dayLabel, tokyoTime } from "@/components/admin/cleaning-assign/format";
import { MobileConfirm } from "@/components/mobile/mobile-confirm";
import { useBuildingName } from "@/components/shared/building-names";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { useIsTablet } from "@/components/shell/split-list";
import { TaskToast } from "@/components/tasks/task-toast";
import { addWarningText, assignFailText, fill, type CleaningAssignCopy } from "@/lib/cleaning-assign-i18n";
import { directAddWarnings } from "@/lib/cleaning-assign/room-rules";
import {
  groupBoardRows,
  orderAssignCandidates,
  type BoardFilter,
  type BoardGroup,
  type CleaningBoardRow,
  type CleaningBoardSummary,
} from "@/lib/cleaning-board";
import { haptic } from "@/lib/haptics";
import "./cleaning-board.css";

/**
 * 모바일 청소 현황판(배정 담당 · 2026-10-28, 시안 「R · 청소 현황판」 2riUcpk…).
 *
 * 위에서부터: 제목 · 실시간 → 「18개 중 7개 끝남」 + 막대 하나(범례 = 상태 거르기)
 * → 건물별 방 목록 **하나**(2026-12-15, 시안 ED2uSz9… — 「먼저 챙길 방」을 따로 두면 같은 방이 두 번 나와 없앴다).
 * 담당 없는 방은 그 건물 맨 위에서 「담당 넣기」로 바로 잡는다. 상태는 색 + 모양: 끝남 ✓ · 청소 중 채워지는 원 · 대기 빈 원 · 담당 없음 !.
 * 시작 전 방을 누르면 담당 넣기 — 폰 · 폴드는 공용 바닥 시트, 태블릿 가로는 오른쪽 칸. 넣고 나면 확인 창 없이 「되돌리기」 토스트.
 * 시작 버튼은 없다(알바는 「오늘 내 방」에서 시작). docs/product/07-cleaning-workflow.md 「모바일 청소 현황판」
 */

/** 「 · 」로 이은 작은 글 — 조각 안에서는 꺾지 않고, 줄이 바뀌면 가운뎃점은 숨는다(점을 조각 앞에 두고 줄 시작의 점은 왼쪽 밖으로). */
function SubParts({ text }: { text: string }) {
  return (
    <span className="cbd-segs">
      {text.split(" · ").map((part, i) => (
        <Fragment key={i}>
          {i > 0 ? " " : null}
          <span className="cbd-seg">{part}</span>
        </Fragment>
      ))}
    </span>
  );
}

/** 담당 이름 — 한 줄에 다 들어가면 전부, 모자라면 「Olivia Hayes +1」. 재지 않고 CSS 로만: 전체가 두 줄로 꺾이면 짧은 이름이 덮는다. */
function WhoNames({ names }: { names: string[] }) {
  if (names.length < 2) return names[0] ?? null;
  return (
    <>
      <span className="cbd-who__all">{names.join(" · ")}</span>
      <span className="cbd-who__short" aria-hidden="true">
        <span>{names[0]}</span>
        <b>+{names.length - 1}</b>
      </span>
    </>
  );
}

/** 가로로 넘치는 거르기 — 오른쪽에 더 있을 때만 끝을 흐린다(끝까지 밀면 사라진다). ref 콜백이라 방이 나중에 생겨도 붙는다. */
function watchMoreToRight(el: HTMLElement | null) {
  if (!el) return;
  const sync = () => void el.toggleAttribute("data-more", el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
  sync();
  el.addEventListener("scroll", sync, { passive: true });
  const observer = new ResizeObserver(sync);
  observer.observe(el);
  for (const child of el.children) observer.observe(child);
  return () => {
    el.removeEventListener("scroll", sync);
    observer.disconnect();
  };
}

/** `brief` = 목록의 짧은 체크인 글(손님 이름 없음), `info` = 담당 넣기 · 화면 읽기용 전체 글(손님 이름까지). */
export type BoardViewRow = CleaningBoardRow & { brief: string; info: string; startedAt: string | null };
export type BoardViewPerson = {
  userId: string;
  name: string;
  applied: boolean;
  cancelled: boolean;
  /** PC 배정과 같은 「미신청」(서버 판정) — 담당 넣기 「더 보기」에 나오는 사람. */
  notApplied: boolean;
  /** 그날 몫(작은 방 1 · 큰 방 1.5) — 하루 몫 경고(문서 45 L6). */
  load: number;
  rooms: { propertyName: string; roomKey: string; roomLabel: string }[];
};

type Toast = { stamp: number; message: string; undo: (() => void) | null };

const FILTERS: BoardFilter[] = ["all", "open", "progress", "waiting", "done"];

/** 일부 완료는 시간이 아닌 완료 비율을 표시한다. */
export function boardNeedsClock(groups: BoardGroup<BoardViewRow>[]) {
  return groups.some((group) => group.rows.some((row) => row.kind === "progress" && !row.partial && row.startedAt));
}

export function watchBoardClock(update: (now: number) => void) {
  let timer: ReturnType<typeof setInterval> | undefined;
  const tick = () => update(Date.now());
  function sync() {
    clearInterval(timer);
    if (document.hidden) return;
    tick();
    timer = setInterval(tick, 30_000);
  }
  sync();
  document.addEventListener("visibilitychange", sync);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", sync);
  };
}

function StatusIcon({ row, now }: { row: BoardViewRow; now: number }) {
  if (row.kind === "done") {
    return (
      <svg aria-hidden="true" className="cbd-ic" viewBox="0 0 22 22">
        <circle cx="11" cy="11" r="10" fill="#7a52e6" />
        <path d="M6.5 11.3l3 3 6-6.6" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (row.kind === "progress") {
    // 한 시간에 한 바퀴 — 「얼마나 됐나」를 숫자 옆에서 모양으로도.
    // 「1/2 끝남」은 끝낸 몫만큼 채운다.
    const minutes = row.startedAt ? Math.max(0, (now - new Date(row.startedAt).getTime()) / 60000) : 0;
    const p = row.partial ? Math.min(row.partial.done / row.partial.need, 0.999) : Math.min(minutes / 60, 0.999);
    const a = p * Math.PI * 2;
    const x = 11 + 9 * Math.sin(a);
    const y = 11 - 9 * Math.cos(a);
    return (
      <svg aria-hidden="true" className="cbd-ic" viewBox="0 0 22 22">
        <circle cx="11" cy="11" r="9" fill="none" stroke="#e5ddfb" strokeWidth="2.4" />
        {p > 0.01 ? <path d={`M11 2 A9 9 0 ${p > 0.5 ? 1 : 0} 1 ${x.toFixed(2)} ${y.toFixed(2)}`} fill="none" stroke="#7a52e6" strokeWidth="2.4" strokeLinecap="round" /> : null}
      </svg>
    );
  }
  if (row.kind === "waiting") {
    return (
      <svg aria-hidden="true" className="cbd-ic" viewBox="0 0 22 22">
        <circle cx="11" cy="11" r="9" fill="none" stroke="#c7c7cc" strokeWidth="1.6" />
      </svg>
    );
  }
  return (
    <svg aria-hidden="true" className="cbd-ic" viewBox="0 0 22 22">
      <circle cx="11" cy="11" r="10" fill="#f07b1a" />
      <path d="M11 6.5v5.5" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="11" cy="15.4" r="1.3" fill="#fff" />
    </svg>
  );
}

export function CleaningBoardView({
  copy,
  date,
  locale,
  people,
  rows,
  summary,
}: {
  copy: CleaningAssignCopy;
  date: string;
  locale: string;
  people: BoardViewPerson[];
  rows: BoardViewRow[];
  summary: CleaningBoardSummary;
}) {
  const router = useRouter();
  const isTablet = useIsTablet();
  const bName = useBuildingName();
  const [filter, setFilter] = useState<BoardFilter>("all");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), toast.undo ? 6000 : 4000);
    return () => window.clearTimeout(id);
  }, [toast]);

  const roomName = (row: { propertyName: string; roomLabel: string }) => (row.roomLabel === row.propertyName ? bName(row.propertyName) : row.roomLabel);
  const fullName = (row: { propertyName: string; roomLabel: string }) =>
    row.roomLabel === row.propertyName ? bName(row.propertyName) : `${bName(row.propertyName)} ${row.roomLabel}`;

  const groups = useMemo(() => groupBoardRows(rows, filter), [rows, filter]);

  const needsClock = useMemo(() => boardNeedsClock(groups), [groups]);
  const [now, setNow] = useState(() => Date.now());
  useLayoutEffect(() => {
    if (needsClock) return watchBoardClock(setNow);
  }, [needsClock]);

  const selected = rows.find((row) => row.roomKey === openKey) ?? null;
  const pct = summary.total > 0 ? Math.round((summary.done / summary.total) * 100) : 0;
  const counts: Record<BoardFilter, number> = {
    all: summary.total,
    done: summary.done,
    open: summary.open,
    progress: summary.progress,
    waiting: summary.waiting,
  };
  const filterLabel: Record<BoardFilter, string> = {
    all: copy.boardFilterAll,
    done: copy.boardFilterDone,
    open: copy.boardFilterOpen,
    progress: copy.boardFilterProgress,
    waiting: copy.boardFilterWaiting,
  };

  const stateText = (row: BoardViewRow) => {
    if (row.kind === "done") return row.completedAt ? tokyoTime(row.completedAt) : copy.boardFilterDone;
    if (row.kind === "progress") {
      if (row.partial) return fill(copy.statusPartial, row.partial);
      const minutes = row.startedAt ? Math.max(0, Math.floor((now - new Date(row.startedAt).getTime()) / 60000)) : row.elapsedMinutes;
      return minutes === null ? copy.boardFilterProgress : fill(copy.boardMinutes, { n: minutes });
    }
    if (row.kind === "open") return row.editable ? copy.boardAdd : "";
    return copy.boardWaiting;
  };
  const whoText = (row: BoardViewRow) => (row.people.length > 0 ? row.people.map((p) => p.name).join(" · ") : copy.boardFilterOpen);

  const open = (row: BoardViewRow) => {
    if (!row.editable) return;
    haptic("light");
    setOpenKey(row.roomKey);
  };

  /** 담당 저장 — 더하고 빼는 차이만 보낸다. 성공하면 「되돌리기」(거꾸로 보내기). */
  const save = (row: BoardViewRow, next: string[], close: () => void) => {
    const before = row.people.map((p) => p.userId);
    const add = next.filter((id) => !before.includes(id));
    const remove = before.filter((id) => !next.includes(id));
    if (add.length === 0 && remove.length === 0) return;
    // 한 사람씩 보낸다 — 중간에 실패하면 앞의 변경은 이미 저장돼 있다(`done`). 그때는 「일부만 저장」을 같이 알리고 새로 읽는다.
    let done = 0;
    const apply = async (adds: string[], removes: string[]) => {
      done = 0;
      for (const userId of adds) {
        const result = await assignToRoom({ date, roomKey: row.roomKey, userId });
        if (!result.ok) return result.reason;
        done += 1;
      }
      for (const userId of removes) {
        const result = await unassignFromRoom({ date, roomKey: row.roomKey, userId });
        if (!result.ok) return result.reason;
        done += 1;
      }
      return null;
    };
    startTransition(async () => {
      const failure = await apply(add, remove);
      if (failure) {
        haptic("error");
        const reason = failure === "conflict" ? copy.boardConflict : failure === "cancelled" ? copy.boardDayCancelled : failure === "has_record" || failure === "stale" ? assignFailText(failure, copy) : copy.boardFailed;
        setToast({
          message: done > 0 ? `${reason} · ${copy.boardPartlySaved}` : reason,
          stamp: Date.now(),
          undo: null,
        });
        router.refresh();
        return;
      }
      haptic("success");
      close();
      const onlyName = add.length === 1 && remove.length === 0 ? people.find((p) => p.userId === add[0])?.name ?? null : null;
      setToast({
        message: onlyName ? fill(copy.boardSavedOne, { name: onlyName, room: roomName(row) }) : fill(copy.boardSavedMany, { room: roomName(row) }),
        stamp: Date.now(),
        // 시작한 방은 뺄 수만 있고 다시 넣을 수 없다(문서 45 A2~A4) — 되돌리기를 내밀지 않는다.
        undo: !row.canAdd ? null : () => {
          setToast(null);
          startTransition(async () => {
            const undoFailure = await apply(remove, add);
            if (undoFailure) {
              haptic("error");
              // 되돌리기도 한 사람씩 보낸다 — 중간에 멈추면 앞의 것은 이미 되돌려졌다. 저장할 때와 같은 안내.
              const reason = undoFailure === "conflict" ? copy.boardConflict : undoFailure === "cancelled" ? copy.boardDayCancelled : undoFailure === "has_record" || undoFailure === "stale" ? assignFailText(undoFailure, copy) : copy.boardFailed;
              setToast({ message: done > 0 ? `${reason} · ${copy.boardPartlySaved}` : reason, stamp: Date.now(), undo: null });
            } else haptic("light");
            router.refresh();
          });
        },
      });
    });
  };

  const rowItem = (row: BoardViewRow) => {
    const state = stateText(row);
    // 작은 글(다음 체크인 · 인원)은 담당을 정할 때 필요한 정보라 담당 없는 방에만 붙인다.
    const sub = row.kind === "open" ? row.brief : "";
    const inner = (
      <>
        <StatusIcon row={row} now={now} />
        <span className="cbd-room">{roomName(row)}</span>
        <span className="cbd-cell">
          <span className={`cbd-who is-${row.kind}${row.people.length > 1 ? " is-many" : ""}`}>
            {row.people.length > 0 ? <WhoNames names={row.people.map((p) => p.name)} /> : copy.boardFilterOpen}
          </span>
          {sub ? (
            <span className="cbd-info">
              <SubParts text={sub} />
            </span>
          ) : null}
        </span>
        {state ? <span className={row.kind === "open" ? "cbd-pill" : `cbd-st is-${row.kind}`}>{state}</span> : null}
      </>
    );
    const cls = `cbd-row${isTablet && openKey === row.roomKey ? " is-sel" : ""}`;
    return row.editable ? (
      <button key={row.roomKey} type="button" className={cls} onClick={() => open(row)} aria-label={[fullName(row), whoText(row), state, row.kind === "open" ? row.info : ""].filter(Boolean).join(" · ")}>
        {inner}
      </button>
    ) : (
      <div key={row.roomKey} className={cls}>
        {inner}
      </div>
    );
  };

  const panel = (row: BoardViewRow, close: () => void) => (
    <AssignPanel
      copy={copy}
      key={row.roomKey}
      onSave={(next) => save(row, next, close)}
      pending={pending}
      people={people}
      roomName={roomName(row)}
      row={row}
      buildingName={bName(row.propertyName)}
    />
  );

  return (
    <div className="cbd">
      <div className="cbd-col">
        <header className="cbd-head">
          <div className="cbd-head__t">
            <span className="cbd-sub">{dayLabel(date, locale)}</span>
            <h1>{copy.boardTitle}</h1>
          </div>
          <span className="cbd-live">
            <i aria-hidden="true" />
            {copy.boardLive}
          </span>
        </header>

        {rows.length === 0 ? (
          <p className="cbd-empty">{copy.boardEmpty}</p>
        ) : (
          <>
            <section className="cbd-prog" aria-label={copy.boardTitle}>
              <div className="cbd-prog__t">
                <b>{fill(copy.boardProgress, { d: summary.done, n: summary.total })}</b>
                <span>{pct}%</span>
              </div>
              <div
                className="cbd-bar"
                role="img"
                aria-label={`${copy.boardFilterDone} ${summary.done}, ${copy.boardFilterProgress} ${summary.progress}, ${copy.boardFilterWaiting} ${summary.waiting}, ${copy.boardFilterOpen} ${summary.open}`}
              >
                {summary.done > 0 ? <i className="is-done" style={{ flexGrow: summary.done }} /> : null}
                {summary.progress > 0 ? <i className="is-progress" style={{ flexGrow: summary.progress }} /> : null}
                {summary.waiting > 0 ? <i className="is-waiting" style={{ flexGrow: summary.waiting }} /> : null}
                {summary.open > 0 ? <i className="is-open" style={{ flexGrow: summary.open }} /> : null}
              </div>
              <div ref={watchMoreToRight} className="cbd-filters" data-swipe-back="off" role="group" aria-label={copy.boardFilterLabel}>
                {FILTERS.map((f) => (
                  <button
                    key={f}
                    type="button"
                    aria-pressed={filter === f}
                    className={`cbd-filter is-${f}${filter === f ? " is-on" : ""}`}
                    onClick={() => {
                      haptic("light");
                      setFilter(f);
                    }}
                  >
                    {f !== "all" ? <i aria-hidden="true" /> : null}
                    {filterLabel[f]}
                    <span>{counts[f]}</span>
                  </button>
                ))}
              </div>
            </section>

            {groups.length === 0 ? <p className="cbd-empty is-filter">{copy.boardEmptyFilter}</p> : null}
            <div className="cbd-groups">
              {groups.map((group) => (
                <section key={group.propertyName} className="cbd-group" aria-label={bName(group.propertyName)}>
                  <div className="cbd-group__h">
                    <b>{bName(group.propertyName)}</b>
                    <span>{fill(copy.boardProgress, { d: group.done, n: group.total })}</span>
                  </div>
                  {group.rows.map((row) => rowItem(row))}
                </section>
              ))}
            </div>
          </>
        )}

        <nav className="cbd-links" aria-label={copy.boardRecords}>
          <Link href="/mobile/cleaning/records">
            <span>{copy.boardRecords}</span>
            <ChevronRight aria-hidden="true" />
          </Link>
          <Link href="/mobile/cleaning?work=1">
            <span>{copy.boardWork}</span>
            <ChevronRight aria-hidden="true" />
          </Link>
        </nav>
      </div>

      {isTablet ? (
        <aside className="cbd-pane" aria-label={selected ? fullName(selected) : copy.boardPaneEmpty}>
          {selected ? panel(selected, () => setOpenKey(null)) : <p className="cbd-pane__empty">{copy.boardPaneEmpty}</p>}
        </aside>
      ) : selected ? (
        <BottomSheet ariaLabel={fullName(selected)} onClose={() => setOpenKey(null)}>
          {({ close }) => <div className="cbd-sheet">{panel(selected, close)}</div>}
        </BottomSheet>
      ) : null}

      {toast ? (
        <TaskToast
          key={toast.stamp}
          message={toast.message}
          onDismiss={() => setToast(null)}
          action={toast.undo ? { label: copy.myUndo, onAction: toast.undo } : undefined}
        />
      ) : null}
    </div>
  );
}

/** 담당 넣기 — 오늘 나온 사람(같은 건물 먼저 · 방 적은 순), 여러 명, 신청 안 한 사람은 접어 둔다. */
function AssignPanel({
  buildingName,
  copy,
  onSave,
  pending,
  people,
  roomName,
  row,
}: {
  buildingName: string;
  copy: CleaningAssignCopy;
  onSave: (next: string[]) => void;
  pending: boolean;
  people: BoardViewPerson[];
  roomName: string;
  row: BoardViewRow;
}) {
  const initial = row.people.map((p) => p.userId);
  const [picked, setPicked] = useState<string[]>(initial);
  const [showOthers, setShowOthers] = useState(false);
  // 보통 인원 · 하루 몫을 넘겨 넣으면 막지 않고 확인 창을 띄운다(문서 45 L6).
  const [confirming, setConfirming] = useState(false);
  // 시작한 방은 사람을 더 넣지 않는다 — 지금 든 사람만 보여 준다(문서 45 A2~A4).
  const candidates = row.canAdd ? people : people.filter((p) => initial.includes(p.userId));
  const { today, others } = orderAssignCandidates(candidates, row.propertyName, initial);
  const bName = useBuildingName();

  const toggle = (userId: string) => {
    haptic("light");
    setPicked((prev) => (prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]));
  };
  const add = picked.filter((id) => !initial.includes(id));
  const removed = initial.filter((id) => !picked.includes(id));
  const changed = add.length > 0 || removed.length > 0;
  const onlyAdd = add.length === 1 && removed.length === 0 ? people.find((p) => p.userId === add[0]) : undefined;
  const warning = directAddWarnings(
    { assignedCount: initial.length - removed.length, usualHeadcount: row.usualHeadcount },
    people.filter((p) => add.includes(p.userId)).map((p) => ({ load: p.load, name: p.name })),
  );
  const warningText = addWarningText(copy, warning, { room: roomName, usual: row.usualHeadcount });
  const ctaText = !changed
    ? copy.boardUnchanged
    : onlyAdd
      ? fill(copy.boardSaveOne, { name: onlyAdd.name, room: roomName })
      : fill(copy.boardSaveMany, { room: roomName });

  const personRow = (p: BoardViewPerson) => {
    const on = picked.includes(p.userId);
    const places = [...new Set(p.rooms.map((r) => bName(r.propertyName)))].join(" · ");
    const load = p.rooms.length;
    // 관리자가 그날 일정을 취소한 사람은 새로 넣을 수 없다(서버도 막는다) — 이미 이 방에 있으면 빼는 것만 된다(2026-11-02).
    const inRoom = initial.includes(p.userId);
    // 기록이 있는 사람은 그 방에서 빠지지 않는다(문서 45 표 2).
    const hasRecord = inRoom && !row.people.find((seat) => seat.userId === p.userId)?.removable;
    const locked = hasRecord || (p.cancelled && !inRoom);
    return (
      <button
        key={p.userId}
        type="button"
        className={`cbd-person${locked ? " is-locked" : ""}`}
        aria-pressed={on}
        disabled={locked}
        onClick={() => toggle(p.userId)}
      >
        <span className="cbd-person__t">
          <b>{p.name}</b>
          <span>
            {hasRecord
              ? copy.boardHasRecordTag
              : locked
                ? copy.boardCancelledTag
                : [places, load > 0 ? fill(copy.boardRoomsN, { n: load }) : copy.boardNoRooms].filter(Boolean).join(" · ")}
          </span>
        </span>
        <span className="cbd-load" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <i key={i} className={i < load ? "is-on" : undefined} />
          ))}
        </span>
        <span className={`cbd-check${on ? " is-on" : ""}`} aria-hidden="true">
          {on ? <Check strokeWidth={3.2} /> : null}
        </span>
      </button>
    );
  };

  return (
    <div className="cbd-assign">
      <div className="cbd-assign__head">
        <span className={row.kind === "open" ? "is-warn" : undefined}>{`${row.kind === "open" ? copy.boardFilterOpen : copy.boardSheetEdit.replace("{room}", roomName)} · ${buildingName}`}</span>
        <h2>{fill(copy.boardSheetQ, { room: roomName })}</h2>
        <p>{row.canAdd ? row.info || copy.boardNoIn : copy.boardCantAdd}</p>
      </div>
      <div className="cbd-assign__list">
        <span className="cbd-cap">{copy.boardPeopleHead}</span>
        {today.length === 0 ? <p className="cbd-empty is-filter">{copy.boardNoPeople}</p> : today.map(personRow)}
        {others.length > 0 ? (
          showOthers ? (
            others.map(personRow)
          ) : (
            <button type="button" className="cbd-more" onClick={() => setShowOthers(true)}>
              {fill(copy.boardOthers, { n: others.length })}
            </button>
          )
        ) : null}
      </div>
      <div className="cbd-assign__foot">
        <button
          type="button"
          className="cbd-cta"
          disabled={!changed || pending}
          aria-busy={pending}
          onClick={() => {
            if (warning.overHeadcount || warning.overCapNames.length > 0) {
              haptic("light");
              setConfirming(true);
            } else onSave(picked);
          }}
        >
          {ctaText}
        </button>
        <span className="cbd-note">{copy.boardWillShow}</span>
      </div>
      {confirming ? (
        <MobileConfirm
          title={warningText.title}
          body={warningText.hint ? `${warningText.body} ${warningText.hint}` : warningText.body}
          okLabel={warningText.confirm}
          keepLabel={copy.overKeep}
          busy={pending}
          onKeep={() => setConfirming(false)}
          onOk={() => {
            setConfirming(false);
            onSave(picked);
          }}
        />
      ) : null}
    </div>
  );
}
