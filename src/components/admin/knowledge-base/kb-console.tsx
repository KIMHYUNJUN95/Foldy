"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  approveKnowledgeCandidates,
  createDefaultKnowledgeTopics,
  dismissKnowledgeCandidates,
  listKnowledgeBase,
  listKnowledgeCandidates,
  undoApproveKnowledgeCandidates,
  undoDismissKnowledgeCandidates,
} from "@/actions/knowledge-base";
import { dismissImportedDifference } from "@/actions/knowledge-import";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { ADMIN_TOAST_ERROR_MS, AdminToast, useAdminToast } from "@/components/admin/shared/admin-toast";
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
  kbNeedsRefresh,
  kbLatestGate,
  kbUndoFailKey,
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

type KbView = "table" | "queue" | "import" | "reference";

/** 줄 접힘 시간 — globals.css `.row-collapse` 와 같은 길이. */
const KB_ROW_LEAVE_MS = 260;

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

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
  initialView = null,
  headEnd = null,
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
  /** 세팅 마법사의 「승인 대기 보기」에서 왔을 때 여는 보기. */
  initialView?: "queue" | "import" | null;
  /** 요약 줄 오른쪽 끝 — 회사 AI 켜짐 · 멈추기. */
  headEnd?: ReactNode;
}) {
  const [grid, setGrid] = useState<KbGrid | null>(initialGrid);
  const [candidates, setCandidates] = useState<KbCandidate[]>(initialCandidates);
  const [load, setLoad] = useState<LoadState>(initialGrid ? "ready" : "error");
  const [view, setView] = useState<KbView>(initialReferenceId ? "reference" : (initialView ?? "table"));
  const [buildingFilter, setBuildingFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<KbRowFilter>("all");
  const [query, setQuery] = useState("");
  const [starting, setStarting] = useState(false);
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
  const [deciding, setDeciding] = useState(false);
  const { toast, showToast, showActionToast, dismiss, setPaused } = useAdminToast();
  const router = useRouter();

  const canWrite = Boolean(grid?.canWrite) && !supportMode;
  const readOnlyNote = supportMode || grid?.supportView ? copy.supportView : grid && !grid.canWrite ? copy.readOnly : null;

  const errorText = useCallback((key: KbErrorKey | string) => copy.errors[kbErrorKey(key)], [copy]);
  const showError = (message: string) => showToast(message, false, ADMIN_TOAST_ERROR_MS);

  // 겹친 다시 받기는 마지막에 시작한 응답만 쓴다(늦게 온 옛 응답이 새 표를 덮지 않게).
  const [gate] = useState(kbLatestGate);
  const fetchBoth = useCallback(async () => {
    const n = gate.next();
    const both = await Promise.all([listKnowledgeBase(), listKnowledgeCandidates()]).catch(() => null);
    return gate.isLatest(n) ? { both } : null;
  }, [gate]);

  const reload = useCallback(async () => {
    setLoad("loading");
    const got = await fetchBoth();
    if (!got) return;
    const [g, c] = got.both ?? [null, null];
    if (!g?.ok) {
      setLoad("error");
      return;
    }
    setGrid(g.grid);
    if (c?.ok) setCandidates(c.candidates);
    setLoad("ready");
  }, [fetchBoth]);

  /** 조용히 다시 받기 — 던지지 않는다(실패하면 지금 표를 그대로 둔다). 먼저 시작한 「불러오기」를 대신했으면 뼈대도 이 결과로 끝낸다. */
  const refreshQuietly = useCallback(async () => {
    const got = await fetchBoth();
    if (!got) return;
    const [g, c] = got.both ?? [null, null];
    if (!g?.ok) {
      setLoad((prev) => (prev === "loading" ? "error" : prev));
      return;
    }
    setGrid(g.grid);
    setLoad((prev) => (prev === "loading" ? "ready" : prev));
    if (c?.ok) setCandidates(c.candidates);
  }, [fetchBoth]);

  // 서버 응답이 왔을 때 「지금 보고 있는 패널」로 판단하게(비동기 콜백은 옛 렌더 값을 쥐고 있다).
  const panelNow = useRef<KbPanelTarget | null>(null);
  useEffect(() => {
    panelNow.current = panel;
  }, [panel]);
  const panelShows = (ids: string[]) => panelNow.current?.kind === "candidate" && sameIds(panelNow.current.ids, ids);

  const visibleCandidates = useMemo(() => candidates.filter((c) => !leaving.includes(c.id)), [candidates, leaving]);
  const pendingCount = visibleCandidates.length;
  const pending = useMemo(() => pendingByCell(visibleCandidates), [visibleCandidates]);

  /** 줄을 접기 시작 — 서버가 받아 주면 `settle`, 실패하면 `restore`. */
  const fold = (ids: string[]) => {
    setLeaving((prev) => [...prev, ...ids]);
    setSelected((prev) => prev.filter((id) => !ids.includes(id)));
  };
  const restore = (ids: string[]) => setLeaving((prev) => prev.filter((id) => !ids.includes(id)));
  const settle = (ids: string[]) => {
    window.setTimeout(() => {
      setCandidates((prev) => prev.filter((c) => !ids.includes(c.id)));
      restore(ids);
      void refreshQuietly();
    }, KB_ROW_LEAVE_MS);
    // 메뉴 「AI 답장」 배지(대기 후보 수)를 맞춘다.
    router.refresh();
  };

  /** 되돌리기 결과 — 성공이면 후보가 승인 대기로 돌아오고, 막혔으면 이유(10분 지남 · 고침 · AI 가 씀)를 알린다. */
  const afterUndo = (res: { ok: true } | KbFailure) => {
    if (res.ok) {
      haptic("success");
      showToast(copy.undoDone);
    } else {
      const key = kbUndoFailKey(res);
      showError(key === "gone" ? copy.undoGone : key === "failed" ? copy.undoFailed : copy.undoBlocked[key]);
    }
    void refreshQuietly();
    router.refresh();
  };

  // 네트워크가 끊겨 던지면 「되돌리지 못했어요」 + 다시 받기(약속이 버려지지 않게).
  const undoThrew = () => afterUndo({ ok: false, error: "failed" });

  /** 승인 — 바로 보내고, 서버가 받아 준 뒤 줄을 접고 「되돌리기」 토스트. 실패하면 그 패널에 오류(고친 글 그대로). */
  const approve = async (ids: string[], item: KbItemInput) => {
    if (deciding) return;
    setRetry(null);
    setDeciding(true);
    const res = await approveKnowledgeCandidates({ candidateIds: ids, item }).catch((): KbFailure => ({ ok: false, error: "failed" }));
    setDeciding(false);
    if (!res.ok) {
      if (kbNeedsRefresh(res.error)) void refreshQuietly();
      const next = kbApproveRetry(ids, item, res);
      if (next && panelShows(ids)) setRetry(next);
      else showError(errorText(res.error));
      return;
    }
    haptic("success");
    const nextId = nextCandidateAfter(ids);
    if (panelShows(ids)) setPanel(nextId ? { kind: "candidate", ids: [nextId] } : null);
    fold(ids);
    settle(ids);
    const itemId = res.item.id;
    const approvedIds = res.approvedCandidateIds;
    showActionToast(
      res.maskedSecrets ? copy.toastMasked : copy.toastApproved,
      { label: copy.toastUndo, onAction: () => void undoApproveKnowledgeCandidates({ itemId, candidateIds: approvedIds }).then(afterUndo).catch(undoThrew) },
      KB_UNDO_MS,
    );
  };

  /** 버리기 — 줄을 바로 접고 보낸다. 받아 주면 「되돌리기」 토스트, 실패하면 줄을 다시 편다. */
  const dismissMany = async (ids: string[]) => {
    const nextId = nextCandidateAfter(ids);
    setRetry(null);
    if (panel?.kind === "candidate") setPanel(nextId ? { kind: "candidate", ids: [nextId] } : null);
    fold(ids);
    const res = await dismissKnowledgeCandidates(ids).catch((): KbFailure => ({ ok: false, error: "failed" }));
    if (!res.ok) {
      restore(ids);
      if (kbNeedsRefresh(res.error)) void refreshQuietly();
      showError(errorText(res.error));
      return;
    }
    haptic("success");
    settle(ids);
    const dismissed = res.dismissedCandidateIds;
    showActionToast(
      ids.length > 1 ? copy.toastDismissedMany.replace("{n}", String(ids.length)) : copy.toastDismissed,
      { label: copy.toastUndo, onAction: () => void undoDismissKnowledgeCandidates(dismissed).then(afterUndo).catch(undoThrew) },
      KB_UNDO_MS,
    );
  };

  /** 「자료가 맞음」 — 가져온 다른 글을 버리고 같은 글은 다시 묻지 않는다. 바로 보낸다(되돌리기 없음 — 다시 묻지 않기 기록까지 되돌리는 액션이 없다). */
  const keepApproved = async (id: string) => {
    const nextId = nextCandidateAfter([id]);
    setRetry(null);
    setPanel(nextId ? { kind: "candidate", ids: [nextId] } : null);
    fold([id]);
    const res = await dismissImportedDifference(id).catch((): KbFailure => ({ ok: false, error: "failed" }));
    if (!res.ok) {
      restore([id]);
      void refreshQuietly();
      showError(errorText(res.error));
      return;
    }
    haptic("success");
    settle([id]);
    showToast(copy.differsKept);
  };

  /** 첫날 「N개 주제로 시작」 — 서버에 회사 기본 주제를 넣고(`defaultTopicsStarted`) 표를 다시 받는다. */
  const startDefaults = async () => {
    if (starting) return;
    setStarting(true);
    try {
      const res = await createDefaultKnowledgeTopics().catch((): KbFailure => ({ ok: false, error: "failed" }));
      if (!res.ok) {
        showError(errorText(res.error));
        return;
      }
      haptic("success");
      await refreshQuietly();
    } finally {
      setStarting(false);
    }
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
      {grid ? <KbHead grid={grid} copy={copy} note={readOnlyNote} end={headEnd} /> : null}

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
        // 첫날 화면은 쓸 수 있는 사람만 — 「시작」이 서버에 회사 기본 주제를 넣는다. 읽기만 하는 사람은 빈 표를 본다.
        canWrite && grid.kbEmpty && !grid.defaultTopicsStarted && pendingCount === 0 ? (
          <KbFirstDay grid={grid} copy={copy} canWrite={canWrite} starting={starting} onStart={() => void startDefaults()} onImport={() => switchView("import")} />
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
          onDismiss={(ids) => void dismissMany(ids)}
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
          deciding={deciding}
          onApprove={(ids, item) => void approve(ids, item)}
          onDismiss={(ids) => void dismissMany(ids)}
          onKeepApproved={(id) => void keepApproved(id)}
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

function KbHead({ grid, copy, note, end }: { grid: KbGrid; copy: KbCopy; note: string | null; end: ReactNode }) {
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
      {end}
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
  starting,
  onStart,
  onImport,
}: {
  grid: KbGrid;
  copy: KbCopy;
  canWrite: boolean;
  starting: boolean;
  onStart: () => void;
  onImport: () => void;
}) {
  const defaults = grid.topics.filter((t) => !t.custom).length;
  return (
    <div className="kb-status">
      <p className="kb-status__title">{copy.emptyTitle}</p>
      <p className="kb-status__body">{grid.buildings.length === 0 ? copy.noBuildings : copy.emptyBody}</p>
      <div className="kb-status__actions">
        <button type="button" className="gm-btn gm-btn--primary gm-btn--lg" disabled={starting} aria-busy={starting} onClick={onStart}>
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

