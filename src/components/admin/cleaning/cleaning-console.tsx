"use client";

// 관리자 청소 콘솔 — /admin/cleaning 의 내용 영역(사이드바/상단바는 AdminShell 이 맡음).
// 두 개의 분할 보기: 오늘 현황 (실시간 객실 상태 보드)과 기록 (필터 가능한 기록 표), 그리고
// 공용 오른쪽 상세 패널과 강제 완료 모달. 데이터는 2026-07-14 부터 실제 데이터다(cleaning_sessions +
// reservations, src/lib/admin-cleaning.ts 경유) — docs/product/07-cleaning-workflow.md 참고
// → "2026-07-14 어드민 청소 대시보드 — 백엔드 연동". 원래 디자인 인계본의 clean-views.js shell()/opsbar()/viewtabs() 를
// 따른다.
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Info } from "lucide-react";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { AdminDatePicker } from "@/components/admin/shared/admin-date-picker";
import { ADMIN_TOAST_ERROR_MS, AdminToast, useAdminToast } from "@/components/admin/shared/admin-toast";
import { getDictionary, type Dictionary, type Locale } from "@/lib/i18n";
import { createWriteGate, offerForceCompleteUndo } from "@/lib/cleaning-force-complete-undo";
import type { AdminCleaningHistoryItem, AdminCleaningTask, AdminSettingTarget } from "@/lib/admin-cleaning";
import type { CleaningStaffOption } from "@/lib/cleaning";
import {
  fetchAdminCleaningHistory,
  forceCompleteCleaningSession,
  undoForceCompleteCleaningSession,
  type ForceCompleteCleaningInput,
} from "@/app/admin/cleaning/actions";
import { roomStatusOf } from "@/components/admin/cleaning/cleaning-console-shared";
import "./cleaning-console.css";
import { cleaningBuildingOrder, nowLabelTokyo, type BuildingKey, type CleaningTaskType } from "./cleaning-console-data";
import { buildConsoleCopy, buildStaffDirectory } from "./cleaning-console-shared";
import type { HistoryCompletionFilter, HistorySessionStatusFilter } from "./cleaning-history-board";
import { TodayBoard } from "./cleaning-today-board";
import { HistoryBoard } from "./cleaning-history-board";
import { CleaningDetailPanel } from "./cleaning-detail-panel";
import { CleaningForceCompleteModal, type ForceCompleteResult } from "./cleaning-force-complete-modal";
import { useRoomPlaceLabel, useBuildingCatalog, useBuildingLabels } from "@/components/shared/building-names";

type CleaningConsoleProps = {
  locale: Locale;
  /** 보고 있는 운영일(YYYY-MM-DD). 오늘이 아닐 수 있다 — 과거·미래 조회(2026-08-04). */
  viewDate: string;
  /** 서버가 계산한 "오늘" 운영일. 클라이언트에서 Date 로 다시 구하면 시차·렌더 순수성 문제가 생긴다. */
  operatingToday: string;
  tasks: AdminCleaningTask[];
  setupTargets: AdminSettingTarget[];
  staff: CleaningStaffOption[];
  loadError: boolean;
  initialHistory: AdminCleaningHistoryItem[];
  initialHistoryFrom: string;
  initialHistoryTo: string;
  /**
   * 강제완료(관리자 대리 완료) 권한. 서버(canForceCompleteCleaning)에서 결정해 내려준다 —
   * UI 게이트일 뿐이며 서버 액션의 권한 검사를 대체하지 않는다.
   */
  canForceComplete: boolean;
};

function syncAgoText(lastSyncAt: number, t: Dictionary["cleaning"]["console"], locale: Locale): string {
  const mins = Math.round((Date.now() - lastSyncAt) / 60000);
  if (mins < 1) return t.syncAgo;
  return new Intl.RelativeTimeFormat(locale, { numeric: "always", style: "short" }).format(-mins, "minute");
}

// 컴포넌트 안에 두지 않고 모듈 수준 헬퍼로 둔 것은 순수하지 않은 `Date.now()` 호출이 렌더 범위의
// 순수성 검사 밖에 있게 하기 위해서다. 아래의 이벤트 핸들러에서만 호출한다.
function nowTimestamp(): number {
  return Date.now();
}

export function CleaningConsole({
  locale,
  viewDate,
  operatingToday,
  tasks,
  setupTargets,
  staff,
  loadError,
  initialHistory,
  initialHistoryFrom,
  initialHistoryTo,
  canForceComplete,
}: CleaningConsoleProps) {
  const bRoom = useRoomPlaceLabel();
  const router = useRouter();
  const dictionary = getDictionary(locale);
  const t = useMemo(() => buildConsoleCopy(dictionary), [dictionary]);
  const buildingLabels = useBuildingLabels();
  const buildingCatalog = useBuildingCatalog();
  const buildingOrder = useMemo(() => cleaningBuildingOrder(buildingCatalog), [buildingCatalog]);
  const shared = dictionary.admin.shared;
  const { toast, showToast, showActionToast, dismiss, setPaused } = useAdminToast();

  const staffDirectory = useMemo(() => buildStaffDirectory(staff), [staff]);

  // 보고 있는 날짜의 성격. 과거·미래는 한계가 서로 달라 안내와 동작이 갈린다(2026-08-04).
  const isToday = viewDate === operatingToday;
  const isPast = viewDate < operatingToday;
  const isFuture = viewDate > operatingToday;

  const [view, setView] = useState<"today" | "history">("today");
  const [group, setGroup] = useState<"building" | "status">("building");
  const [propFilter, setPropFilter] = useState<BuildingKey | "all">("all");
  const [staffFilter, setStaffFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<CleaningTaskType | "all">("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedSetupKey, setSelectedSetupKey] = useState<string | null>(null);
  const [modalTask, setModalTask] = useState<AdminCleaningTask | null>(null);

  const [history, setHistory] = useState<AdminCleaningHistoryItem[]>(initialHistory);
  const [historyFrom, setHistoryFrom] = useState(initialHistoryFrom);
  const [historyTo, setHistoryTo] = useState(initialHistoryTo);
  // 기록 탭에는 두 개의 서로 다른 축이 있다: 세션 상태(진행중/완료/취소)와 완료 유형(정상/대리).
  // 예전에는 후자 하나만 있으면서 이름이 "상태"라 모바일의 "상태"와 뜻이 어긋났다.
  const [historySessionStatus, setHistorySessionStatus] = useState<HistorySessionStatusFilter>("all");
  const [historyCompletion, setHistoryCompletion] = useState<HistoryCompletionFilter>("all");
  const [isHistoryPending, startHistoryFetch] = useTransition();
  // 기간을 빨리 바꿔 요청이 겹치면 늦게 온 옛 응답이 새 기간 위에 덮이지 않게 — 마지막 요청만 반영한다.
  const historyRequestSeq = useRef(0);
  const [isForcePending, startForceComplete] = useTransition();
  const [isUndoPending, startUndo] = useTransition();
  // 강제 완료 · 완료 취소 · 다시 완료는 한 번에 하나만(2차 점검 3) — 패널 단추와 토스트 「실행 취소」가 같은 기록에 겹치면
  // 성공한 쪽이 다른 쪽의 「바뀌었어요」 안내에 덮였다. 모든 시작점이 이 문을 지난다.
  const writeGate = useRef(createWriteGate());
  // 토스트의 「실행 취소」는 몇 초 뒤에 눌린다 — 그때 보고 있는 기간을 읽게 ref 로 둔다(점검 B1, 만들 때 값을 잡아 두지 않는다).
  const historyRangeRef = useRef({ from: initialHistoryFrom, to: initialHistoryTo });
  // 완료 · 취소가 끝난 뒤 새 데이터(router.refresh)가 올 때까지 버튼을 막는다(점검 B2) — 그 전에 또 누르면 낡은 기록으로
  // 「그 사이 기록이 바뀌었어요」가 성공 토스트 위에 뜬다. 끝난 순간의 `tasks` 를 들고 있다가 새 `tasks` 가 오면 풀린다.
  const tasksRef = useRef(tasks);
  const [staleTasks, setStaleTasks] = useState<AdminCleaningTask[] | null>(null);
  const awaitingRefresh = staleTasks !== null && staleTasks === tasks;
  useEffect(() => {
    tasksRef.current = tasks;
  }, [tasks]);
  useEffect(() => {
    if (!awaitingRefresh) return;
    // 새로고침이 실패해도 버튼이 영영 잠기지 않게 — 잠깐 뒤 푼다.
    const id = setTimeout(() => setStaleTasks(null), 8000);
    return () => clearTimeout(id);
  }, [awaitingRefresh]);

  const [lastSyncAt, setLastSyncAt] = useState(() => Date.now());
  const [, setTick] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 15000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (view !== "today") return;
    const id = setInterval(() => {
      router.refresh();
      setLastSyncAt(nowTimestamp());
    }, 60000);
    return () => clearInterval(id);
  }, [view, router]);

  // 취소 카드(예약 대상이 없는 임의 청소가 취소된 건)는 청소 "대상"이 아니므로 KPI 분모에서 뺀다.
  // 카드 자체는 오늘 현황 보드에 계속 보인다.
  const countableTasks = tasks.filter((task) => task.status !== "cancelled");
  // 방 기준(2인 방 「1/2 끝남」은 진행 중) — `roomStatusOf`.
  const pendingCount = countableTasks.filter((task) => roomStatusOf(task) === "pending").length;
  const progressCount = countableTasks.filter((task) => roomStatusOf(task) === "progress").length;
  const doneCount = countableTasks.filter((task) => roomStatusOf(task) === "done").length;
  const rate = countableTasks.length ? Math.round((doneCount / countableTasks.length) * 100) : 0;
  const setupCount = setupTargets.length;

  const selectedTask = view === "today" && selectedId ? (tasks.find((task) => task.id === selectedId) ?? null) : null;
  const selectedHistory = view === "history" && selectedId ? (history.find((h) => h.id === selectedId) ?? null) : null;
  const selectedSetupTarget =
    view === "today" && selectedSetupKey ? (setupTargets.find((target) => target.roomKey === selectedSetupKey) ?? null) : null;

  function handleSelect(id: string) {
    setSelectedSetupKey(null);
    setSelectedId(id);
  }

  function handleSelectSetupTarget(roomKey: string) {
    setSelectedId(null);
    setSelectedSetupKey(roomKey);
  }

  function handleCloseDetail() {
    setSelectedId(null);
    setSelectedSetupKey(null);
  }

  function handleClearFilters() {
    setPropFilter("all");
    setStaffFilter("all");
    setTypeFilter("all");
    setHistorySessionStatus("all");
    setHistoryCompletion("all");
    setQuery("");
  }

  function handleViewChange(next: "today" | "history") {
    if (next === view) return;
    setView(next);
    setQuery("");
    setSelectedId(null);
    setSelectedSetupKey(null);
  }

  // 연결된 분실물/수리 보고 기록으로 이동한다. 기록 행에는 `reports` 가 없고
  // (오늘의 세션 기반 작업만 있음 — admin-cleaning.ts 참고), 그래서 오늘 보드에서만 실행된다.
  // 한 세션에 연결된 기록이 여럿인 경우는 드물며, 그때는 목록 화면으로 대체한다.
  function handleOpenReport(kind: "lost" | "issue") {
    const reports = selectedTask?.reports ?? selectedHistory?.reports;
    const ids = kind === "lost" ? reports?.lostIds : reports?.issueIds;
    if (!ids || ids.length === 0) return;
    const base = kind === "lost" ? "/admin/lost-found" : "/admin/maintenance";
    router.push(ids.length === 1 ? `${base}/${ids[0]}` : base);
  }

  function handleHistoryRangeChange(from: string, to: string) {
    setHistoryFrom(from);
    setHistoryTo(to);
    historyRangeRef.current = { from, to };
    reloadHistory(from, to);
  }

  /** 지금 보고 있는 기간 다시 읽기 — 늦게 불리는 토스트 동작에서도 최신 기간(점검 B1). */
  function reloadCurrentHistory() {
    reloadHistory(historyRangeRef.current.from, historyRangeRef.current.to);
  }

  /** 쓰기가 끝난 뒤 새 데이터가 올 때까지 버튼을 막고 새로고침한다(점검 B2). */
  function refreshAfterWrite() {
    setStaleTasks(tasksRef.current);
    router.refresh();
    reloadCurrentHistory();
  }

  function reloadHistory(from: string, to: string) {
    const seq = ++historyRequestSeq.current;
    startHistoryFetch(async () => {
      const res = await fetchAdminCleaningHistory(from, to);
      if (seq !== historyRequestSeq.current) return;
      if (res.ok) {
        setHistory(res.items);
      } else {
        showToast(t.errS);
      }
    });
  }

  /** 쓰기 뒤 초점을 패널로 되돌린다(2차 점검 9) — 모달 · 토스트가 닫히며 BODY 로 가던 것. 단추가 잠겨 있으면 패널 자체. */
  function focusPanel() {
    requestAnimationFrame(() => {
      const panel = document.querySelector<HTMLElement>("[data-cleaning-panel]");
      if (!panel) return;
      const primary = panel.querySelector<HTMLButtonElement>("[data-panel-primary]");
      (primary && !primary.disabled ? primary : panel).focus();
    });
  }

  /** 실패 안내 — 읽을 시간을 주고(2차 점검 2), 새 현황을 받아 패널 안내 · 단추가 같은 판정을 따르게 한다. */
  function showFailure(message: string) {
    showToast(message, false, ADMIN_TOAST_ERROR_MS);
    refreshAfterWrite();
  }

  // 강제 완료 → 「실행 취소」 토스트 → 완료 취소 → 「실행 취소」(같은 값으로 다시 완료)가 이어지는 한 길(2026-11-25).
  function runForceComplete(input: ForceCompleteCleaningInput, roomLabel: string, onDone?: () => void) {
    if (!writeGate.current.tryBegin()) return;
    // 남아 있는 토스트의 「실행 취소」는 이제 낡은 기록을 가리킨다 — 쓰기를 시작하면 닫는다.
    dismiss();
    startForceComplete(async () => {
      try {
        const res = await forceCompleteCleaningSession(input);
        if (res.ok) {
          const message = `${t.tDone} · ${roomLabel}`;
          // 「실행 취소」는 그 기록이 **지금** 도쿄 오늘일 때만 — 지난 날짜 화면의 완료 · 자정을 넘긴 완료는 서버가 어차피 막는다(점검 C1 · C2).
          if (offerForceCompleteUndo(res.cleaningDate, nowTimestamp())) {
            showActionToast(message, {
              label: shared.undo,
              // 완료한 순간의 값 — 그 뒤 직원이 고친 기록이면 서버가 `changed` 로 거절한다(2차 점검 1).
              onAction: () => runUndoForceComplete(res.sessionId, res.updatedAt, roomLabel),
            });
          } else {
            showToast(message);
          }
          onDone?.();
          // 기록 탭이 낡은 채로 남지 않게 지금 보는 기간도 다시 읽는다.
          refreshAfterWrite();
        } else {
          if (res.reason === "processed") onDone?.();
          showFailure(res.reason === "processed" ? t.tDoneProcessed : res.reason === "future" ? t.tDoneFuture : t.tDoneFailed);
        }
      } finally {
        writeGate.current.end();
        focusPanel();
      }
    });
  }

  function runUndoForceComplete(sessionId: string, expectedUpdatedAt: string, roomLabel: string) {
    if (!writeGate.current.tryBegin()) return;
    dismiss();
    startUndo(async () => {
      try {
        const res = await undoForceCompleteCleaningSession(sessionId, expectedUpdatedAt);
        if (res.ok) {
          showActionToast(`${t.tUndoDone} · ${roomLabel}`, {
            label: shared.undo,
            onAction: () => runForceComplete(res.redo, roomLabel),
          });
          refreshAfterWrite();
        } else {
          showFailure(
            res.reason === "forbidden"
              ? t.tUndoForbidden
              : res.reason === "expired"
                ? t.tUndoExpired
                : res.reason === "changed"
                  ? t.tUndoChanged
                  : res.reason === "busy"
                    ? t.tUndoBusy
                    : t.tUndoFailed,
          );
        }
      } finally {
        writeGate.current.end();
        focusPanel();
      }
    });
  }

  function handleForceCompleteConfirm(result: ForceCompleteResult) {
    const roomLabel = bRoom(modalTask?.room ?? "");
    runForceComplete({ ...result, cleaningDate: viewDate }, roomLabel, () => setModalTask(null));
  }

  function handleUndoForceComplete(task: AdminCleaningTask) {
    if (!task.sessionId || !task.sessionUpdatedAt) return;
    // 화면을 띄운 채 자정을 넘겼으면 「오늘」이 바뀌었다 — 누르는 순간 다시 계산해 서버에 묻지 않고 같은 안내를 띄운다(점검 C2).
    if (!offerForceCompleteUndo(viewDate, nowTimestamp())) {
      showToast(t.tUndoExpired, false, ADMIN_TOAST_ERROR_MS);
      router.refresh();
      return;
    }
    runUndoForceComplete(task.sessionId, task.sessionUpdatedAt, bRoom(task.room));
  }

  function handleSync() {
    router.refresh();
    setLastSyncAt(nowTimestamp());
    showToast(t.tSynced);
  }

  const staffOptions = [...staffDirectory.values()].sort((x, y) => x.name.localeCompare(y.name, "ko"));
  const kpis: Array<{ k: string; v: string | number; unit?: string; tone?: "danger" | "live" }> = [
    { k: t.kpiTarget, v: countableTasks.length, unit: dictionary.admin.console.unitRooms },
    { k: t.kpiPending, v: pendingCount, unit: dictionary.admin.console.unitRooms, tone: pendingCount > 0 && !isFuture ? "danger" : undefined },
    { k: t.kpiProgress, v: progressCount, unit: dictionary.admin.console.unitRooms, tone: progressCount > 0 ? "live" : undefined },
    { k: t.kpiDone, v: doneCount, unit: dictionary.admin.console.unitRooms },
    { k: t.kpiRate, v: rate, unit: "%" },
    { k: t.kpiSetup, v: setupCount, unit: dictionary.admin.console.unitRooms },
  ];

  return (
    <>
      {/* 화이트 리디자인(2026-10-13): 보기 탭 · 날짜 · 실시간 줄이 맨 위, 오른쪽에 묶기 · 필터.
          숫자 줄은 오늘 현황에만 — 기록에는 기록 전용 숫자 줄이 따로 있다. */}
      <div className="cl-bar">
        <div className="cl-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={view === "today"} className={view === "today" ? "on" : ""} onClick={() => handleViewChange("today")}>
            {t.vToday}
          </button>
          <button type="button" role="tab" aria-selected={view === "history"} className={view === "history" ? "on" : ""} onClick={() => handleViewChange("history")}>
            {t.vHistory}
          </button>
        </div>
        {view === "today" ? (
          <>
            {/* 날짜 이동 — 공용 `AdminDatePicker` 의 nav 변형(CLAUDE.md §4a: 콘솔 달력은 공용
                프리미티브만). 청소 대상은 예약에서 파생되므로 미래도 계산된다 → allowFuture. */}
            <AdminDatePicker
              date={viewDate}
              todayDate={operatingToday}
              localeTag={locale}
              basePath="/admin/cleaning"
              allowFuture
              labels={{
                prevDay: shared.datePrevDay,
                nextDay: shared.dateNextDay,
                prevMonth: shared.datePrevMonth,
                nextMonth: shared.dateNextMonth,
                open: shared.dateSelect,
                today: shared.dateToday,
                todayTag: shared.dateTodayTag,
                pastTag: isFuture ? t.dateFutureTag : shared.datePastTag,
              }}
            />
            <button type="button" className="cl-sync" onClick={handleSync}>
              <i aria-hidden="true" />
              {t.syncLabel} · {syncAgoText(lastSyncAt, t, locale)}
            </button>
            <span className="cl-bar__sp" />
            <div className="cl-group" role="group">
              <button type="button" className={group === "building" ? "on" : ""} onClick={() => setGroup("building")}>
                {t.byBuilding}
              </button>
              <button type="button" className={group === "status" ? "on" : ""} onClick={() => setGroup("status")}>
                {t.byStatus}
              </button>
            </div>
            <AdmDropdown
              size="sm"
              value={propFilter}
              onChange={(v) => setPropFilter(v as BuildingKey | "all")}
              ariaLabel={t.building}
              options={[{ value: "all", label: t.allProp }, ...buildingOrder.map((b) => ({ value: b, label: buildingLabels[b] ?? b }))]}
            />
            <AdmDropdown
              size="sm"
              value={staffFilter}
              onChange={setStaffFilter}
              ariaLabel={t.staff}
              options={[{ value: "all", label: t.allStaff }, ...staffOptions.map((s) => ({ value: s.id, label: s.name }))]}
            />
            <AdmDropdown
              size="sm"
              value={typeFilter}
              onChange={(v) => setTypeFilter(v as CleaningTaskType | "all")}
              ariaLabel={t.type}
              options={[
                { value: "all", label: t.allCleanType },
                { value: "checkout", label: t.tyCheckout },
                { value: "simple", label: t.tySimple },
                { value: "longstay", label: t.tyLongstay },
              ]}
            />
          </>
        ) : null}
      </div>

      {view === "today" ? (
        <div className="cl-kpis">
          {kpis.map((kpi) => (
            <div className="cl-kpi" key={kpi.k}>
              <span className="cl-kpi__k">{kpi.k}</span>
              <span className={`cl-kpi__v${kpi.tone ? ` is-${kpi.tone}` : ""}`}>
                {loadError ? "-" : kpi.v}
                {!loadError && kpi.unit ? <small>{kpi.unit}</small> : null}
              </span>
              {loadError ? <span className="cl-kpi__d">{t.errT}</span> : null}
            </div>
          ))}
        </div>
      ) : null}

      {/* 오늘이 아닌 날짜의 한계를 명시한다. 과거는 재계산이라 그날 화면과 다를 수 있고, 미래는
          예약이 덜 차서 실제보다 적게 보인다 — 둘 다 말해 주지 않으면 숫자를 오해한다. */}
      {view === "today" && !isToday ? (
        <div className="cdatenote">
          <span className="ic">
            <Info />
          </span>
          {isPast ? t.datePastNotice : t.dateFutureNotice}
        </div>
      ) : null}

      <div className="cbody">
        {view === "today" ? (
          <TodayBoard
            locale={locale}
            tasks={tasks}
            setupTargets={setupTargets}
            staffDirectory={staffDirectory}
            t={t}
            buildingLabels={buildingLabels}
            group={group}
            propFilter={propFilter}
            staffFilter={staffFilter}
            typeFilter={typeFilter}
            query={query}
            selectedId={selectedId}
            onSelect={handleSelect}
            selectedSetupKey={selectedSetupKey}
            onSelectSetupTarget={handleSelectSetupTarget}
            onClearFilters={handleClearFilters}
          />
        ) : (
          <HistoryBoard
            history={history}
            t={t}
            sharedLabels={dictionary.admin.shared}
            buildingLabels={buildingLabels}
            staffDirectory={staffDirectory}
            locale={locale}
            propFilter={propFilter}
            onPropFilterChange={setPropFilter}
            staffFilter={staffFilter}
            onStaffFilterChange={setStaffFilter}
            sessionStatusFilter={historySessionStatus}
            onSessionStatusFilterChange={setHistorySessionStatus}
            completionFilter={historyCompletion}
            onCompletionFilterChange={setHistoryCompletion}
            query={query}
            onQueryChange={setQuery}
            from={historyFrom}
            to={historyTo}
            onRangeChange={handleHistoryRangeChange}
            rangeLoading={isHistoryPending}
            selectedId={selectedId}
            onSelect={handleSelect}
            onToast={showToast}
            onClearFilters={handleClearFilters}
          />
        )}
      </div>

      <CleaningDetailPanel
        task={selectedTask}
        history={selectedHistory}
        setupTarget={selectedSetupTarget}
        t={t}
        buildingLabels={buildingLabels}
        staffDirectory={staffDirectory}
        locale={locale}
        onClose={handleCloseDetail}
        onOpenForceComplete={setModalTask}
        onOpenReport={handleOpenReport}
        // 미래 날짜에는 대리 완료를 노출하지 않는다 — 아직 일어나지 않은 청소를 완료로 만들 수
        // 있으면 안 된다. 서버가 최종 방어선이고 이건 UI 게이트다(2026-08-04).
        canForceComplete={canForceComplete && !isFuture}
        onUndoForceComplete={isToday ? handleUndoForceComplete : undefined}
        undoPending={isUndoPending || isForcePending || awaitingRefresh}
        disabled={modalTask !== null}
        viewDate={viewDate}
      />

      {modalTask && canForceComplete ? (
        <CleaningForceCompleteModal
          task={modalTask}
          locale={locale}
          // 지난 날은 「지금」이 그날 시각이 아니다 — 비워서 끝 시각을 직접 고르게 하고 「지금」 버튼도 감춘다(2026-11-02).
          nowLabel={isPast ? "" : nowLabelTokyo()}
          t={t}
          buildingLabels={buildingLabels}
          staffDirectory={staffDirectory}
          pending={isForcePending}
          onCancel={() => setModalTask(null)}
          onConfirm={handleForceCompleteConfirm}
        />
      ) : null}

      {toast ? (
        <AdminToast
          key={toast.id}
          message={toast.message}
          action={toast.action}
          onDismiss={dismiss}
          onPauseChange={setPaused}
        />
      ) : null}
    </>
  );
}
