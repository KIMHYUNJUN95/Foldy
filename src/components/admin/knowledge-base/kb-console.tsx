"use client";

import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  approveKnowledgeCandidates,
  dismissKnowledgeCandidates,
  listKnowledgeBase,
  listKnowledgeCandidates,
} from "@/actions/knowledge-base";
import { dismissImportedDifference } from "@/actions/knowledge-import";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { ADMIN_TOAST_ERROR_MS, AdminToast, useAdminToast, type AdminToastAction } from "@/components/admin/shared/admin-toast";
import type { KbCandidate, KbErrorKey, KbFailure, KbGrid, KbItemInput } from "@/lib/ai/kb-types";
import { adminLocaleTag } from "@/lib/admin-export-meta";
import { haptic } from "@/lib/haptics";
import type { Dictionary, Locale } from "@/lib/i18n";
import { KbImportView, KbJobPanel, useKbImportWatch, type KbImportNotice } from "./kb-import";
import { kbImportDay, knownKey } from "./kb-import-view";
import { KbPanel, type KbPanelTarget, type KbSharedLabels } from "./kb-panel";
import { KbReferenceView } from "./kb-reference";
import {
  KB_UNDO_MS,
  canMergeCandidates,
  candidateAnswer,
  kbApproveRetry,
  kbDeferredSettles,
  kbNeedsRefresh,
  kbRetryMayOpen,
  kbUndoOutcome,
  groupCandidates,
  kbCell,
  kbCoverage,
  kbErrorKey,
  pendingByCell,
  rowMatches,
  shortDate,
  textMatches,
  topicLabel,
  type KbApproveRetry,
  type KbCell,
  type KbRowFilter,
} from "./kb-view";

export type KbCopy = Dictionary["knowledgeBase"];

type LoadState = "ready" | "loading" | "error";

/**
 * 「되돌리기」 동안 서버에 보내지 않고 기다리는 승인 · 버리기(서버에 되돌리기 액션이 없다 — 토스트가 사라지면 보낸다).
 * `token` = 그 토스트의 버튼 객체 — 지금 보이는 토스트가 이 일의 것인지 가린다.
 */
type KbView = "table" | "queue" | "import" | "reference";

type DeferredOp = { ids: string[]; token: AdminToastAction; run: () => Promise<void> };

export function KbConsole({
  copy,
  topicNames,
  locale,
  initialGrid,
  initialCandidates,
  supportMode,
  shared,
  timeZone,
  initialReferenceId = null,
}: {
  copy: KbCopy;
  topicNames: Readonly<Record<string, string>>;
  locale: Locale;
  /** 회사 시간대 — 가져오기 시각 표시용. */
  timeZone: string | null;
  initialGrid: KbGrid | null;
  initialCandidates: KbCandidate[];
  supportMode: boolean;
  shared: KbSharedLabels;
  /** 메시지 근거 칩(참고 자료)에서 왔을 때 — 참고 자료 보기를 열고 그 자료 패널을 띄운다. */
  initialReferenceId?: string | null;
}) {
  const [grid, setGrid] = useState<KbGrid | null>(initialGrid);
  const [candidates, setCandidates] = useState<KbCandidate[]>(initialCandidates);
  const [load, setLoad] = useState<LoadState>(initialGrid ? "ready" : "error");
  const [view, setView] = useState<KbView>(initialReferenceId ? "reference" : "table");
  const [buildingFilter, setBuildingFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<KbRowFilter>("all");
  const [query, setQuery] = useState("");
  const [started, setStarted] = useState(false);
  const [panel, setPanelState] = useState<KbPanelTarget | null>(null);
  // 실행 기록 패널 — 지식베이스 패널과 한 번에 하나만 열린다.
  const [jobPanel, setJobPanel] = useState<string | null>(null);
  const setPanel = useCallback((next: KbPanelTarget | null) => {
    if (next) setJobPanel(null);
    setPanelState(next);
  }, []);
  const [selected, setSelected] = useState<string[]>([]);
  const [leaving, setLeaving] = useState<string[]>([]);
  const [retry, setRetry] = useState<KbApproveRetry | null>(null);
  const { toast, showToast, showActionToast, dismiss, setPaused } = useAdminToast();
  const router = useRouter();
  const deferred = useRef<DeferredOp | null>(null);

  const canWrite = Boolean(grid?.canWrite) && !supportMode;
  const readOnlyNote = supportMode || grid?.supportView ? copy.supportView : grid && !grid.canWrite ? copy.readOnly : null;

  const errorText = useCallback((key: KbErrorKey | string) => copy.errors[kbErrorKey(key)], [copy]);

  const reload = useCallback(async () => {
    setLoad("loading");
    const [g, c] = await Promise.all([listKnowledgeBase(), listKnowledgeCandidates()]);
    if (!g.ok) {
      setLoad("error");
      return;
    }
    setGrid(g.grid);
    if (c.ok) setCandidates(c.candidates);
    setLoad("ready");
  }, []);

  const refreshQuietly = useCallback(async () => {
    const [g, c] = await Promise.all([listKnowledgeBase(), listKnowledgeCandidates()]);
    if (g.ok) setGrid(g.grid);
    if (c.ok) setCandidates(c.candidates);
  }, []);

  /** 늦게 보낸 일이 실패했는데 지금 다른 「되돌리기」가 떠 있으면 — 그 토스트를 덮지 않고 끝난 뒤 보여 준다(리뷰 8). */
  const queuedNotice = useRef<{ message: string; action?: AdminToastAction } | null>(null);
  // 늦게 끝난 실패가 「지금 보고 있는 패널」을 보고 판단하게(비동기 콜백은 옛 렌더 값을 쥐고 있다).
  const panelNow = useRef<KbPanelTarget | null>(null);
  useEffect(() => {
    panelNow.current = panel;
  }, [panel]);

  const flushDeferred = useCallback(() => {
    const op = deferred.current;
    if (!op) return;
    deferred.current = null;
    void op.run();
  }, []);

  // 화면을 떠나거나 가려지면 기다리던 승인 · 버리기를 바로 보낸다 — pagehide 만으로는 탭 닫기 · 앱 전환에서 잘린다(리뷰 2).
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === "hidden") flushDeferred();
    };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", flushDeferred);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", flushDeferred);
      flushDeferred();
    };
  }, [flushDeferred]);

  // 보내기는 「되돌리기」 토스트 수명에 묶는다 — 토스트가 멈춘 동안(마우스 · Tab 초점)엔 기다리고, 사라지면 보낸다(리뷰 1).
  const showNotice = (notice: { message: string; action?: AdminToastAction }) => {
    if (notice.action) showActionToast(notice.message, notice.action);
    else showToast(notice.message, false, ADMIN_TOAST_ERROR_MS);
  };
  const showQueued = useEffectEvent(showNotice);
  useEffect(() => {
    if (kbDeferredSettles(deferred.current?.token ?? null, toast?.action)) flushDeferred();
    if (!deferred.current && !toast && queuedNotice.current) {
      const notice = queuedNotice.current;
      queuedNotice.current = null;
      showQueued(notice);
    }
  }, [toast, flushDeferred]);

  const notifyFailure = (message: string, action?: AdminToastAction) => {
    if (deferred.current) queuedNotice.current = { message, action };
    else showNotice({ message, action });
  };

  /** 줄을 바로 접고 「되돌리기」 토스트 — 토스트가 사라지면 서버에 보낸다. 실패하면 줄을 다시 편다. */
  const scheduleDecision = (
    ids: string[],
    message: string,
    send: () => Promise<{ ok: true } | KbFailure>,
    onFail?: (failure: KbFailure) => void,
  ) => {
    flushDeferred();
    setLeaving((prev) => [...prev, ...ids]);
    setSelected((prev) => prev.filter((id) => !ids.includes(id)));
    const run = async () => {
      const res = await send();
      setLeaving((prev) => prev.filter((id) => !ids.includes(id)));
      if (res.ok) {
        haptic("success");
        setCandidates((prev) => prev.filter((c) => !ids.includes(c.id)));
        void refreshQuietly();
        // 메뉴 「AI 답장」 배지(대기 후보 수)를 맞춘다(리뷰 9).
        router.refresh();
        return;
      }
      if (kbNeedsRefresh(res.error)) void refreshQuietly();
      if (onFail) onFail(res);
      else notifyFailure(errorText(res.error));
    };
    const action: AdminToastAction = {
      label: copy.toastUndo,
      onAction: () => {
        if (kbUndoOutcome(deferred.current?.token ?? null, action) === "already") {
          showToast(copy.toastAlreadySent, false, ADMIN_TOAST_ERROR_MS);
          return;
        }
        deferred.current = null;
        setLeaving((prev) => prev.filter((id) => !ids.includes(id)));
      },
    };
    deferred.current = { ids, token: action, run };
    showActionToast(message, action, KB_UNDO_MS);
  };

  const visibleCandidates = useMemo(() => candidates.filter((c) => !leaving.includes(c.id)), [candidates, leaving]);
  const pendingCount = visibleCandidates.length;
  const pending = useMemo(() => pendingByCell(visibleCandidates), [visibleCandidates]);

  const approve = (ids: string[], item: KbItemInput) => {
    const nextId = nextCandidateAfter(ids);
    setRetry(null);
    setPanel(nextId ? { kind: "candidate", ids: [nextId] } : null);
    scheduleDecision(
      ids,
      copy.toastApproved,
      async () => {
        const res = await approveKnowledgeCandidates({ candidateIds: ids, item });
        return res.ok ? { ok: true } : res;
      },
      // 실패하면 그 후보 패널을 다시 열어 오류를 붙인다 — 고친 글은 그대로, 충돌이면 「오늘부터 바꾸기」(리뷰 3).
      (failure) => {
        const next = kbApproveRetry(ids, item, failure);
        if (!next) {
          notifyFailure(errorText(failure.error));
          return;
        }
        const reopen = () => {
          setRetry(next);
          setPanel({ kind: "candidate", ids });
        };
        // 다른 칸 · 다른 후보를 보고 있으면 패널을 빼앗지 않는다 — 쓰던 글이 사라진다.
        if (kbRetryMayOpen(panelNow.current, ids, nextId)) reopen();
        else notifyFailure(copy.toastApproveFailed, { label: copy.toastReopen, onAction: reopen });
      },
    );
  };

  const dismissMany = (ids: string[]) => {
    const nextId = nextCandidateAfter(ids);
    setRetry(null);
    if (panel?.kind === "candidate") setPanel(nextId ? { kind: "candidate", ids: [nextId] } : null);
    scheduleDecision(ids, ids.length > 1 ? copy.toastDismissedMany.replace("{n}", String(ids.length)) : copy.toastDismissed, async () => {
      const res = await dismissKnowledgeCandidates(ids);
      return res.ok ? { ok: true } : res;
    });
  };

  /** 「자료가 맞음」 — 가져온 다른 글을 버리고 같은 글은 다시 묻지 않는다. 버리기처럼 「되돌리기」 동안 기다렸다 보낸다. */
  const keepApproved = (id: string) => {
    const nextId = nextCandidateAfter([id]);
    setRetry(null);
    setPanel(nextId ? { kind: "candidate", ids: [nextId] } : null);
    scheduleDecision([id], copy.differsKept, async () => {
      const res = await dismissImportedDifference(id);
      return res.ok ? { ok: true } : { ok: false, error: kbErrorKey(res.error) };
    });
  };

  const onImportNotice = (notice: KbImportNotice) => {
    if (notice.finished) {
      void refreshQuietly();
      // 메뉴 「AI 답장」 배지(대기 후보 수)를 맞춘다.
      if (notice.created > 0) router.refresh();
    }
    if (notice.created > 0) {
      showActionToast(notice.message, {
        label: copy.importOpenQueue,
        onAction: () => switchView("queue"),
      });
    } else if (notice.tone === "ok") showToast(notice.message);
    else showToast(notice.message, false, ADMIN_TOAST_ERROR_MS);
  };
  // 보기를 바꾸면 실행 패널은 닫는다(다른 보기 위에 남지 않게).
  const switchView = (next: KbView) => {
    setJobPanel(null);
    // 참고 자료 보기는 자기 패널을 쓴다 — 답 · 후보 패널이 위에 남지 않게.
    if (next === "reference") setPanelState(null);
    setView(next);
  };
  // 직접 실행 지켜보기는 콘솔이 들고 있다 — 다른 보기로 가도 끝나면 토스트 · 다시 받기.
  const importWatch = useKbImportWatch({ copy, delegated: view === "import", onNotice: onImportNotice });


  const nextCandidateAfter = (ids: string[]): string | null => {
    const order = groupCandidates(visibleCandidates).flat();
    const last = Math.max(...ids.map((id) => order.findIndex((c) => c.id === id)));
    return order.slice(last + 1).find((c) => !ids.includes(c.id))?.id ?? order.find((c) => !ids.includes(c.id))?.id ?? null;
  };

  const buildingName = useCallback(
    (id: string | null) => (id ? (grid?.buildings.find((b) => b.id === id)?.name ?? "") : copy.colOrg),
    [grid, copy.colOrg],
  );
  const topicName = useCallback(
    (key: string | null) => {
      if (!key) return copy.unknownTopic;
      const topic = grid?.topics.find((t) => t.key === key);
      return topic ? topicLabel(topic, topicNames) : (topicNames[key] ?? key);
    },
    [grid, topicNames, copy.unknownTopic],
  );

  const onSaved = (message: string) => {
    haptic("success");
    showToast(message);
    void refreshQuietly();
  };

  return (
    <div className="kb">
      {grid ? <KbHead grid={grid} copy={copy} note={readOnlyNote} /> : null}

      <div className="kb-views" role="group" aria-label={copy.viewsAria}>
        <button type="button" className="kb-view" aria-pressed={view === "table"} onClick={() => switchView("table")}>
          {copy.viewTable}
        </button>
        <button type="button" className="kb-view" aria-pressed={view === "queue"} onClick={() => switchView("queue")}>
          {copy.viewQueue}
          {pendingCount > 0 ? <span className="kb-view__n">{pendingCount}</span> : null}
        </button>
        <button type="button" className="kb-view" aria-pressed={view === "import"} onClick={() => switchView("import")}>
          {copy.viewImport}
        </button>
        <button type="button" className="kb-view" aria-pressed={view === "reference"} onClick={() => switchView("reference")}>
          {copy.ref.view}
        </button>
      </div>

      {view === "reference" ? (
        <KbReferenceView
          copy={copy}
          locale={locale}
          timeZone={timeZone}
          buildings={grid?.buildings ?? []}
          focusSourceId={initialReferenceId}
          onToast={(message, tone) => (tone === "error" ? showToast(message, false, ADMIN_TOAST_ERROR_MS) : showToast(message))}
        />
      ) : view === "import" ? (
        <KbImportView
          copy={copy}
          locale={locale}
          timeZone={timeZone}
          activeJobId={jobPanel}
          onOpenJob={(id) => {
            setPanelState(null);
            setJobPanel(id);
          }}
          onNotice={onImportNotice}
          watching={importWatch.watching}
          onStarted={importWatch.start}
          onWatchResult={importWatch.report}
        />
      ) : load === "loading" ? (
        <KbSkeleton copy={copy} topics={grid?.topics.length ?? null} buildings={grid?.buildings.length ?? null} />
      ) : load === "error" || !grid ? (
        <div className="kb-status" data-tone="error" role="alert">
          <p className="kb-status__title">{copy.errorTitle}</p>
          <p className="kb-status__body">{copy.errorBody}</p>
          <div className="kb-status__actions">
            <button type="button" className="gm-btn gm-btn--lg" onClick={() => void reload()}>
              {copy.retry}
            </button>
          </div>
        </div>
      ) : view === "table" ? (
        grid.kbEmpty && !started && pendingCount === 0 ? (
          <KbFirstDay grid={grid} copy={copy} canWrite={canWrite} onStart={() => setStarted(true)} onImport={() => switchView("import")} />
        ) : (
          <KbTable
            grid={grid}
            copy={copy}
            topicNames={topicNames}
            pending={pending}
            buildingFilter={buildingFilter}
            statusFilter={statusFilter}
            query={query}
            onBuilding={setBuildingFilter}
            onStatus={setStatusFilter}
            onQuery={setQuery}
            active={panel?.kind === "cell" ? panel : null}
            onOpen={(topicKey, buildingId) => setPanel({ kind: "cell", topicKey, buildingId })}
          />
        )
      ) : (
        <KbQueue
          copy={copy}
          candidates={candidates}
          leaving={leaving}
          baseLang={grid.baseLang}
          selected={selected}
          canWrite={canWrite}
          activeIds={panel?.kind === "candidate" ? panel.ids : []}
          topicName={topicName}
          buildingName={buildingName}
          onSelect={setSelected}
          onOpen={(ids) => setPanel({ kind: "candidate", ids })}
          onDismiss={dismissMany}
          locale={locale}
          timeZone={timeZone}
        />
      )}

      {panel && grid ? (
        <KbPanel
          key={panel.kind === "cell" ? `cell:${panel.topicKey}:${panel.buildingId ?? "org"}` : `cand:${panel.ids.join(",")}`}
          target={panel}
          grid={grid}
          candidates={candidates}
          leaving={leaving}
          copy={copy}
          shared={shared}
          locale={locale}
          canWrite={canWrite}
          canDelete={Boolean(grid.canDelete) && !supportMode}
          topicName={topicName}
          buildingName={buildingName}
          pendingInCell={panel.kind === "cell" ? (pending.get(`${panel.topicKey}|${panel.buildingId ?? "org"}`) ?? 0) : 0}
          retry={panel.kind === "candidate" && retry && retry.ids.join(",") === panel.ids.join(",") ? retry : null}
          onRefresh={() => void refreshQuietly()}
          onClose={() => {
            setRetry(null);
            setPanel(null);
          }}
          onOpenQueue={() => {
            setPanel(null);
            setView("queue");
          }}
          onApprove={approve}
          onDismiss={dismissMany}
          onKeepApproved={keepApproved}
          timeZone={timeZone}
          onNext={(id) => setPanel(id ? { kind: "candidate", ids: [id] } : null)}
          nextCandidateAfter={nextCandidateAfter}
          onSaved={onSaved}
          onError={(key) => showToast(errorText(key), false, ADMIN_TOAST_ERROR_MS)}
        />
      ) : null}

      {jobPanel ? (
        <KbJobPanel
          key={jobPanel}
          jobId={jobPanel}
          copy={copy}
          locale={locale}
          timeZone={timeZone}
          buildingName={buildingName}
          canOpenCandidate={(id) => visibleCandidates.some((c) => c.id === id)}
          onOpenCandidate={(id) => {
            setView("queue");
            setPanel({ kind: "candidate", ids: [id] });
          }}
          onClose={() => setJobPanel(null)}
        />
      ) : null}

      {toast ? (
        <AdminToast message={toast.message} action={toast.action} onDismiss={dismiss} onPauseChange={setPaused} />
      ) : null}
    </div>
  );
}

function KbHead({ grid, copy, note }: { grid: KbGrid; copy: KbCopy; note: string | null }) {
  const coverage = kbCoverage(grid);
  return (
    <div className="kb-head">
      {coverage !== null ? (
        <span className="kb-head__stat">
          <strong>{coverage}%</strong>
          {copy.statsFilled}
        </span>
      ) : null}
      <span className="kb-head__stat">{copy.statsTopics.replace("{n}", String(grid.topics.length))}</span>
      <span className="kb-head__stat">{copy.statsBuildings.replace("{n}", String(grid.buildings.length))}</span>
      {note ? <span className="kb-head__note">{note}</span> : null}
    </div>
  );
}

function KbSkeleton({ copy, topics, buildings }: { copy: KbCopy; topics: number | null; buildings: number | null }) {
  const label =
    topics !== null && buildings !== null
      ? copy.loadingCounts.replace("{topics}", String(topics)).replace("{buildings}", String(buildings))
      : copy.loading;
  return (
    <div className="kb-skel" role="status" aria-live="polite">
      <p className="kb-skel__label">{label}</p>
      {Array.from({ length: 6 }, (_, i) => (
        <div className="kb-skel__row" key={i} aria-hidden="true">
          {Array.from({ length: 6 }, (__, j) => (
            <span className="kb-skel__bar" key={j} style={{ width: j === 0 ? "70%" : `${50 + ((i + j) % 3) * 15}%` }} />
          ))}
        </div>
      ))}
    </div>
  );
}

function KbFirstDay({
  grid,
  copy,
  canWrite,
  onStart,
  onImport,
}: {
  grid: KbGrid;
  copy: KbCopy;
  canWrite: boolean;
  onStart: () => void;
  onImport: () => void;
}) {
  const defaults = grid.topics.filter((t) => !t.custom).length;
  return (
    <div className="kb-status">
      <p className="kb-status__title">{copy.emptyTitle}</p>
      <p className="kb-status__body">{grid.buildings.length === 0 ? copy.noBuildings : copy.emptyBody}</p>
      <div className="kb-status__actions">
        <button type="button" className="gm-btn gm-btn--primary gm-btn--lg" onClick={onStart}>
          {copy.emptyStart.replace("{n}", String(defaults))}
        </button>
        {/* 가져오기는 어드민만(시안 r-mgr) — 「가져오기」 보기로 넘어간다. */}
        {canWrite && grid.canDelete ? (
          <button type="button" className="gm-btn gm-btn--lg" onClick={onImport}>
            {copy.emptyImport}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function cellText(cell: KbCell, copy: KbCopy): { tone: string; meta: string[] } {
  const meta: string[] = [];
  if (cell.roomItems > 0) meta.push(copy.rooms.replace("{n}", String(cell.roomItems)));
  if (cell.translated) meta.push(copy.translated);
  if (cell.endingOn) meta.push(copy.endingSoon.replace("{date}", shortDate(cell.endingOn)));
  if (cell.pending > 0) meta.push(copy.pending.replace("{n}", String(cell.pending)));
  return { tone: copy.tone[cell.tone], meta };
}

function KbTable({
  grid,
  copy,
  topicNames,
  pending,
  buildingFilter,
  statusFilter,
  query,
  onBuilding,
  onStatus,
  onQuery,
  active,
  onOpen,
}: {
  grid: KbGrid;
  copy: KbCopy;
  topicNames: Readonly<Record<string, string>>;
  pending: ReadonlyMap<string, number>;
  buildingFilter: string;
  statusFilter: KbRowFilter;
  query: string;
  onBuilding: (id: string) => void;
  onStatus: (f: KbRowFilter) => void;
  onQuery: (q: string) => void;
  active: { topicKey: string; buildingId: string | null } | null;
  onOpen: (topicKey: string, buildingId: string | null) => void;
}) {
  const buildings = buildingFilter ? grid.buildings.filter((b) => b.id === buildingFilter) : grid.buildings;
  const rows = grid.topics
    .map((topic) => {
      const org = kbCell(grid, topic, null, pending);
      const cells = buildings.map((b) => ({ building: b, cell: kbCell(grid, topic, b.id, pending) }));
      const usage = grid.items.filter((i) => i.topicKey === topic.key).reduce((sum, i) => sum + i.usage30d, 0);
      return { topic, label: topicLabel(topic, topicNames), org, cells, usage };
    })
    .filter((row) => rowMatches(statusFilter, [row.org, ...row.cells.map((c) => c.cell)]))
    .filter((row) => {
      if (!query.trim()) return true;
      // 답 글은 요약에 없다 — 주제 이름 · 키 · 자리 표시로 찾는다.
      const placeholders = grid.items.filter((i) => i.topicKey === row.topic.key).flatMap((i) => i.placeholders);
      return textMatches(query, [row.label, row.topic.key, ...placeholders]);
    });

  const isActive = (topicKey: string, buildingId: string | null) =>
    active?.topicKey === topicKey && active.buildingId === buildingId;

  const statusOptions: { value: KbRowFilter; label: string }[] = [
    { value: "all", label: copy.statusAll },
    { value: "attention", label: copy.statusAttention },
    { value: "ending", label: copy.statusEnding },
    { value: "translated", label: copy.statusTranslated },
  ];

  return (
    <>
      <div className="kb-tools">
        <AdmDropdown
          size="sm"
          ariaLabel={copy.filterBuilding}
          value={buildingFilter}
          onChange={onBuilding}
          options={[{ value: "", label: copy.filterAllBuildings }, ...grid.buildings.map((b) => ({ value: b.id, label: b.name }))]}
        />
        <AdmDropdown
          size="sm"
          ariaLabel={copy.filterStatus}
          value={statusFilter}
          onChange={(v) => onStatus(v as KbRowFilter)}
          options={statusOptions}
        />
        <input
          type="search"
          className="kb-search"
          placeholder={copy.search}
          aria-label={copy.search}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
        />
      </div>
      <ul className="kb-legend">
        <li><b>{copy.tone.approved}</b> {copy.legendApproved}</li>
        <li><b>{copy.tone.common}</b> {copy.legendCommon}</li>
        <li><b data-tone="empty">{copy.tone.empty}</b> {copy.legendEmpty}</li>
        <li><b>{copy.tone.none}</b> {copy.legendNone}</li>
        <li><b>{copy.tone.human}</b> {copy.legendHuman}</li>
        <li><b>{copy.translated}</b> {copy.legendTranslated}</li>
      </ul>
      {grid.buildings.length === 0 ? <p className="kb-status">{copy.noBuildings}</p> : null}
      {rows.length === 0 ? (
        <p className="kb-status">{copy.noMatch}</p>
      ) : (
        <div className="kb-scroll">
          <table className="kb-table">
            <thead>
              <tr>
                <th className="kb-topic" scope="col">{copy.colTopic}</th>
                <th scope="col">{copy.colUsage}</th>
                <th scope="col">{copy.colOrg}</th>
                {buildings.map((b) => (
                  <th scope="col" key={b.id}>{b.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.topic.key}>
                  <th className="kb-topic" scope="row">{row.label}</th>
                  <td className="kb-usage">{row.usage > 0 ? row.usage : "—"}</td>
                  <td>
                    <KbCellButton
                      cell={row.org}
                      copy={copy}
                      pressed={isActive(row.topic.key, null)}
                      label={`${row.label} · ${copy.colOrg}`}
                      onClick={() => onOpen(row.topic.key, null)}
                    />
                  </td>
                  {row.cells.map(({ building, cell }) => (
                    <td key={building.id}>
                      <KbCellButton
                        cell={cell}
                        copy={copy}
                        pressed={isActive(row.topic.key, building.id)}
                        label={`${row.label} · ${building.name}`}
                        onClick={() => onOpen(row.topic.key, building.id)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function KbCellButton({
  cell,
  copy,
  pressed,
  label,
  onClick,
}: {
  cell: KbCell;
  copy: KbCopy;
  pressed: boolean;
  label: string;
  onClick: () => void;
}) {
  const { tone, meta } = cellText(cell, copy);
  return (
    <button
      type="button"
      className="kb-cell"
      aria-pressed={pressed}
      aria-label={[label, tone, ...meta].join(" · ")}
      onClick={onClick}
    >
      <span className="kb-cell__tone" data-tone={cell.tone}>
        {tone}
      </span>
      {meta.length > 0 ? <span className="kb-cell__meta">{meta.join(" · ")}</span> : null}
    </button>
  );
}

function sourceLabel(source: KbCandidate["source"], copy: KbCopy): string {
  switch (source) {
    case "edited_reply":
      return copy.sourceEditedReply;
    case "handoff":
      return copy.sourceHandoff;
    case "gap":
      return copy.sourceGap;
    case "manual_import":
      return copy.sourceManualImport;
    case "beds24_import":
      return copy.sourceBeds24Import;
    default:
      return copy.sourcePastConversation;
  }
}

/** 가져온 후보의 출처 덧말 — 칸 이름 · 언어들 · 비슷한 답 횟수. */
function importMeta(c: KbCandidate, copy: KbCopy): string[] {
  const draft = c.importDraft;
  if (!draft) return [];
  if (draft.kind === "beds24_text") {
    const key = knownKey(draft.field, copy.importFields);
    const langs = Object.keys(c.bodies).map((l) => l.toUpperCase());
    return [key ? copy.importFields[key] : copy.importFieldUnknown, ...(langs.length > 0 ? [langs.join(" ")] : [])];
  }
  return draft.count > 1 ? [copy.importSimilar.replace("{n}", String(draft.count))] : [];
}

function KbQueue({
  copy,
  candidates,
  leaving,
  baseLang,
  selected,
  canWrite,
  activeIds,
  topicName,
  buildingName,
  onSelect,
  onOpen,
  onDismiss,
  locale,
  timeZone,
}: {
  copy: KbCopy;
  candidates: KbCandidate[];
  leaving: string[];
  baseLang: string;
  selected: string[];
  canWrite: boolean;
  activeIds: string[];
  topicName: (key: string | null) => string;
  buildingName: (id: string | null) => string;
  onSelect: (ids: string[]) => void;
  onOpen: (ids: string[]) => void;
  onDismiss: (ids: string[]) => void;
  locale: Locale;
  timeZone: string | null;
}) {
  const groups = groupCandidates(candidates);
  const visible = candidates.filter((c) => !leaving.includes(c.id));
  const chosen = visible.filter((c) => selected.includes(c.id));
  const mergeable = canMergeCandidates(chosen);
  const localeTag = adminLocaleTag(locale);

  if (visible.length === 0) {
    return (
      <div className="kb-status">
        <p className="kb-status__title">{copy.queueEmpty}</p>
        <p className="kb-status__body">{copy.queueEmptyHint}</p>
      </div>
    );
  }

  const toggle = (id: string) => onSelect(selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]);

  return (
    <div className="kb-queue">
      {groups.map((group) => {
        const head = group[0];
        if (group.every((c) => leaving.includes(c.id))) return null;
        return (
          <section key={head.groupKey} aria-label={`${topicName(head.topicKey)} · ${buildingName(head.buildingId)}`}>
            <h3 className="kb-group__head">
              {topicName(head.topicKey)} · {buildingName(head.buildingId)}
            </h3>
            {group.map((c) => {
              const isSelected = selected.includes(c.id) || activeIds.includes(c.id);
              return (
                <div className="kb-cand row-collapse" key={c.id} data-leaving={leaving.includes(c.id) ? "" : undefined}>
                  <div>
                    <div className="kb-cand__row" data-selected={isSelected ? "" : undefined}>
                      {canWrite ? (
                        <input
                          type="checkbox"
                          className="kb-cand__check"
                          aria-label={copy.selectAria}
                          checked={selected.includes(c.id)}
                          onChange={() => toggle(c.id)}
                        />
                      ) : null}
                      <button type="button" className="kb-cand__body" onClick={() => onOpen([c.id])}>
                        <span className="kb-cand__meta">
                          {[sourceLabel(c.source, copy), ...importMeta(c, copy), kbImportDay(c.createdAt, localeTag, timeZone)].join(" · ")}
                          {c.differsFromItemId ? <span className="kb-cand__diff">{copy.differsBadge}</span> : null}
                        </span>
                        {c.question ? <span className="kb-cand__q">{c.question}</span> : null}
                        <span className="kb-cand__a">{candidateAnswer(c, baseLang)}</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </section>
        );
      })}
      {canWrite && chosen.length > 0 ? (
        <div className="kb-bulk" role="toolbar" aria-label={copy.selected.replace("{n}", String(chosen.length))}>
          <span className="kb-bulk__n">{copy.selected.replace("{n}", String(chosen.length))}</span>
          <button type="button" className="gm-btn" onClick={() => onSelect([])}>
            {copy.clearSelection}
          </button>
          <button type="button" className="gm-btn" onClick={() => onDismiss(chosen.map((c) => c.id))}>
            {copy.dismissMany.replace("{n}", String(chosen.length))}
          </button>
          {mergeable ? (
            <button type="button" className="gm-btn gm-btn--primary" onClick={() => onOpen(chosen.map((c) => c.id))}>
              {copy.mergeApprove.replace("{n}", String(chosen.length))}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

