"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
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
import { approveKnowledgeGap, dismissKnowledgeGap, listKnowledgeGaps, restoreKnowledgeGap, undoApproveKnowledgeGap } from "@/actions/knowledge-gaps";
import { dismissImportedDifference } from "@/actions/knowledge-import";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { ADMIN_TOAST_ERROR_MS, AdminToast, useAdminToast } from "@/components/admin/shared/admin-toast";
import type { KbCandidate, KbErrorKey, KbFailure, KbGaps, KbGrid, KbItemInput, KbOrganizeBlock, KbOrganizeResult } from "@/lib/ai/kb-types";
import { KB_GAP_DEFAULT_DAYS, gapRows, gapSince, type KbGapRow } from "@/lib/ai/kb-gaps-model";
import { reviewBuckets, reviewCount } from "@/lib/ai/kb-review-model";
import type { KbGapsDictionary } from "@/lib/kb-gaps-i18n";
import type { KbReviewDictionary } from "@/lib/kb-review-i18n";
import { adminLocaleTag } from "@/lib/admin-export-meta";
import { haptic } from "@/lib/haptics";
import { kbEquipmentDictionary } from "@/lib/kb-equipment-i18n";
import type { Dictionary, Locale } from "@/lib/i18n";
import { KbGapExcludedPanel, KbGapPanel, KbGapsView, type KbGapApproval } from "./kb-gaps";
import { gapsByCell, shownGapGroups } from "./kb-gaps-view";
import { KbImportView, KbJobPanel, useKbImportWatch, type KbImportNotice } from "./kb-import";
import { kbImportDay, knownKey } from "./kb-import-view";
import { KbPanel, type KbPanelTarget, type KbSharedLabels } from "./kb-panel";
import { KbReferenceView } from "./kb-reference";
import { KbExcludedPanel, KbReviewNotice, KbReviewPanel, KbReviewSections } from "./kb-review";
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
  isLive,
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

/** 오른쪽 패널 — 표 칸 · 후보 하나 · 검토 한 건 · 제외 내역. 한 번에 하나만. */
type PanelTarget = KbPanelTarget | { kind: "review"; key: string; edit: boolean } | { kind: "excluded" } | { kind: "gap"; key: string } | { kind: "gapExcluded" };

/** 「정리하기」 — 남은 답장이 없을 때까지 이어 부르는 상한(한 번에 최대 45초). */
const ORGANIZE_ROUNDS = 12;

type KbView = "table" | "queue" | "gaps" | "import" | "reference";

/** 줄 접힘 시간 — globals.css `.row-collapse` 와 같은 길이. */
const KB_ROW_LEAVE_MS = 260;

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

export function KbConsole({
  copy,
  review,
  gapsCopy,
  topicNames,
  locale,
  initialGrid,
  initialGaps,
  initialCandidates,
  initialExcludedCount,
  supportMode,
  shared,
  timeZone,
  initialReferenceId = null,
  initialView = null,
  headEnd = null,
}: {
  copy: KbCopy;
  review: KbReviewDictionary;
  gapsCopy: KbGapsDictionary;
  topicNames: Readonly<Record<string, string>>;
  locale: Locale;
  /** 회사 시간대 — 가져오기 시각 표시용. */
  timeZone: string | null;
  initialGrid: KbGrid | null;
  /** null = 못 읽음(「답변 필요」 보기에서 다시 불러온다). */
  initialGaps: KbGaps | null;
  initialCandidates: KbCandidate[];
  initialExcludedCount: number;
  supportMode: boolean;
  shared: KbSharedLabels;
  /** 메시지 근거 칩(참고 자료)에서 왔을 때 — 참고 자료 보기를 열고 그 자료 패널을 띄운다. */
  initialReferenceId?: string | null;
  /** 세팅 마법사의 「승인 대기 보기」 · 「답변 필요」 알림에서 왔을 때 여는 보기. */
  initialView?: "queue" | "gaps" | "import" | null;
  /** 요약 줄 오른쪽 끝 — 회사 AI 켜짐 · 멈추기. */
  headEnd?: ReactNode;
}) {
  const [grid, setGrid] = useState<KbGrid | null>(initialGrid);
  const [candidates, setCandidates] = useState<KbCandidate[]>(initialCandidates);
  const [gaps, setGaps] = useState<KbGaps | null>(initialGaps);
  const [gapBuilding, setGapBuilding] = useState("");
  const [gapDays, setGapDays] = useState<number>(KB_GAP_DEFAULT_DAYS);
  const [gapLeaving, setGapLeaving] = useState<string | null>(null);
  // 기간의 끝 — 다시 받을 때마다 새로 잡는다(그리는 동안 시계를 보지 않게).
  const [gapNow, setGapNow] = useState(() => Date.now());
  const [excludedCount, setExcludedCount] = useState(initialExcludedCount);
  const [organizing, setOrganizing] = useState(false);
  const [showOriginals, setShowOriginals] = useState(false);
  const [load, setLoad] = useState<LoadState>(initialGrid ? "ready" : "error");
  const [view, setView] = useState<KbView>(initialReferenceId ? "reference" : (initialView ?? "table"));
  const [buildingFilter, setBuildingFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<KbRowFilter>("all");
  const [query, setQuery] = useState("");
  const [starting, setStarting] = useState(false);
  const [panel, setPanelState] = useState<PanelTarget | null>(null);
  // 실행 기록 패널 — 지식베이스 패널과 한 번에 하나만 열린다.
  const [jobPanel, setJobPanel] = useState<string | null>(null);
  const setPanel = useCallback((next: PanelTarget | null) => {
    if (next) setJobPanel(null);
    setPanelState(next);
  }, []);
  const [selected, setSelected] = useState<string[]>([]);
  const [leaving, setLeaving] = useState<string[]>([]);
  const [retry, setRetry] = useState<KbApproveRetry | null>(null);
  const [deciding, setDeciding] = useState(false);
  const { toast, showToast, showActionToast, dismiss, setPaused } = useAdminToast();
  const router = useRouter();
  const eqCopy = kbEquipmentDictionary[locale];

  const canWrite = Boolean(grid?.canWrite) && !supportMode;
  const readOnlyNote = supportMode || grid?.supportView ? copy.supportView : grid && !grid.canWrite ? copy.readOnly : null;

  const errorText = useCallback((key: KbErrorKey | string) => copy.errors[kbErrorKey(key)], [copy]);
  const showError = (message: string) => showToast(message, false, ADMIN_TOAST_ERROR_MS);

  // 겹친 다시 받기는 마지막에 시작한 응답만 쓴다(늦게 온 옛 응답이 새 표를 덮지 않게).
  const [gate] = useState(kbLatestGate);
  const fetchBoth = useCallback(async () => {
    const n = gate.next();
    const both = await Promise.all([listKnowledgeBase(), listKnowledgeCandidates(), listKnowledgeGaps().catch(() => null)]).catch(() => null);
    return gate.isLatest(n) ? { both } : null;
  }, [gate]);

  const applyCandidates = useCallback((res: { candidates: KbCandidate[]; excludedCount: number }) => {
    setCandidates(res.candidates);
    setExcludedCount(res.excludedCount);
  }, []);

  const applyGaps = useCallback((res: Awaited<ReturnType<typeof listKnowledgeGaps>> | null) => {
    if (!res?.ok) return;
    setGaps(res.gaps);
    setGapNow(Date.now());
    // 접힌 줄은 새 목록이 온 뒤에 놓는다 — 먼저 놓으면 처리한 줄이 잠깐 다시 보인다.
    setGapLeaving(null);
  }, []);

  const reload = useCallback(async () => {
    setLoad("loading");
    const got = await fetchBoth();
    if (!got) return;
    const [g, c, q] = got.both ?? [null, null, null];
    if (!g?.ok) {
      setLoad("error");
      return;
    }
    setGrid(g.grid);
    applyGaps(q);
    if (c?.ok) applyCandidates(c);
    setLoad("ready");
  }, [fetchBoth, applyCandidates, applyGaps]);

  /** 조용히 다시 받기 — 던지지 않는다(실패하면 지금 표를 그대로 둔다). 먼저 시작한 「불러오기」를 대신했으면 뼈대도 이 결과로 끝낸다. */
  const refreshQuietly = useCallback(async () => {
    const got = await fetchBoth();
    if (!got) return;
    const [g, c, q] = got.both ?? [null, null, null];
    if (!g?.ok) {
      setLoad((prev) => (prev === "loading" ? "error" : prev));
      return;
    }
    setGrid(g.grid);
    setLoad((prev) => (prev === "loading" ? "ready" : prev));
    if (c?.ok) applyCandidates(c);
    applyGaps(q);
  }, [fetchBoth, applyCandidates, applyGaps]);

  // 서버 응답이 왔을 때 「지금 보고 있는 패널」로 판단하게(비동기 콜백은 옛 렌더 값을 쥐고 있다).
  const panelNow = useRef<PanelTarget | null>(null);
  useEffect(() => {
    panelNow.current = panel;
  }, [panel]);
  const panelShows = (ids: string[]) => panelNow.current?.kind === "candidate" && sameIds(panelNow.current.ids, ids);

  const visibleCandidates = useMemo(() => candidates.filter((c) => !leaving.includes(c.id)), [candidates, leaving]);
  /** 같은 칸에 지금 쓰이는 승인된 답 — 있으면 새 답장은 「답변 불일치」. */
  const currentItemOf = useCallback(
    (topicKey: string, buildingId: string | null) =>
      grid?.items.find(
        (i) => i.topicKey === topicKey && i.scope === (buildingId ? "building" : "org") && i.buildingId === buildingId && i.audience === "booked" && isLive(i),
      )?.id ?? null,
    [grid],
  );
  // 접히는 줄까지 그리는 묶음 · 사람이 볼 건수는 남은 것만.
  const buckets = useMemo(() => reviewBuckets(candidates, currentItemOf), [candidates, currentItemOf]);
  const visibleBuckets = useMemo(() => reviewBuckets(visibleCandidates, currentItemOf), [visibleCandidates, currentItemOf]);
  const pendingCount = reviewCount(visibleBuckets);
  const pending = useMemo(() => pendingByCell(visibleCandidates), [visibleCandidates]);
  // 「답변 필요」 — 표 · 보기 이름의 숫자는 늘 최근 30일 · 모든 건물, 목록만 고른 기간 · 건물로.
  const gapGroups = useMemo(() => shownGapGroups(gaps?.groups ?? [], new Set(grid?.buildings.map((b) => b.id) ?? [])), [gaps, grid]);
  const gapDefaults = useMemo(() => {
    const since = gapSince(new Date(gapNow), KB_GAP_DEFAULT_DAYS);
    return { cells: gapsByCell(gapGroups, since), count: gapRows(gapGroups, { since, buildingId: null }).length };
  }, [gapGroups, gapNow]);
  const gapList = useMemo(() => gapRows(gapGroups, { since: gapSince(new Date(gapNow), gapDays), buildingId: gapBuilding || null }), [gapGroups, gapNow, gapDays, gapBuilding]);
  /** 지금 열린 검토 패널이 방금 처리한 건인가 — 다른 줄을 처리했다고 쓰던 패널을 닫지 않는다. */
  const reviewPanelShows = (ids: string[]) => {
    const open = panelNow.current;
    if (open?.kind !== "review") return false;
    const unit = [...buckets.conflicts, ...buckets.fresh].find((entry) => entry.key === open.key);
    return !unit || unit.ids.some((id) => ids.includes(id));
  };
  const queueRef = useRef<HTMLDivElement | null>(null);
  /** 처리한 줄이 접히면 초점이 사라진다 — 목록으로 돌려놓는다. */
  const keepFocus = () =>
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (!active || active === document.body || active.closest("[data-leaving]")) queueRef.current?.focus({ preventScroll: true });
    });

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
      showToast(review.undone);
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
  const approve = async (ids: string[], item: KbItemInput, roomIds?: string[]) => {
    if (deciding) return;
    setRetry(null);
    setDeciding(true);
    const res = await approveKnowledgeCandidates(roomIds?.length ? { candidateIds: ids, item, roomIds } : { candidateIds: ids, item }).catch((): KbFailure => ({ ok: false, error: "failed" }));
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
    else if (reviewPanelShows(ids)) setPanel(null);
    fold(ids);
    keepFocus();
    settle(ids);
    const itemId = res.item.id;
    const approvedIds = res.approvedCandidateIds;
    // 여러 객실로 승인하면 객실마다 답이 하나씩 생긴다 — 되돌릴 때 전부 같이 지운다.
    const itemIds = res.items && res.items.length > 1 ? res.items.map((entry) => entry.id) : undefined;
    // 토스트의 객실 수는 서버가 알려 준 실제 객실 수(답 줄 수와 다를 수 있다) — 없으면 고른 줄 수.
    const roomCount = "roomCount" in res && typeof res.roomCount === "number" ? res.roomCount : (itemIds?.length ?? 0);
    showActionToast(
      res.maskedSecrets ? copy.toastMasked : itemIds ? eqCopy.pick.approvedRooms.replace("{n}", String(roomCount)) : copy.toastApproved,
      {
        label: copy.toastUndo,
        onAction: () => void undoApproveKnowledgeCandidates({ itemId, candidateIds: approvedIds, ...(itemIds ? { itemIds } : {}) }).then(afterUndo).catch(undoThrew),
      },
      KB_UNDO_MS,
    );
  };

  /** 버리기 — 줄을 바로 접고 보낸다. 받아 주면 「되돌리기」 토스트, 실패하면 줄을 다시 편다. */
  const dismissMany = async (ids: string[], message?: string) => {
    const nextId = nextCandidateAfter(ids);
    setRetry(null);
    if (panel?.kind === "candidate") setPanel(nextId ? { kind: "candidate", ids: [nextId] } : null);
    else if (reviewPanelShows(ids)) setPanel(null);
    fold(ids);
    keepFocus();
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
      message ?? (ids.length > 1 ? copy.toastDismissedMany.replace("{n}", String(ids.length)) : copy.toastDismissed),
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

  /** 「답변 필요」 한 건을 처리한 뒤 — 다 처리한 주제는 줄을 접고, 다른 건물이 남았으면 목록만 다시 받는다. */
  const afterGap = (row: KbGapRow, clears: boolean) => {
    haptic("success");
    if (panelNow.current?.kind === "gap" && panelNow.current.key === row.key) setPanel(null);
    router.refresh();
    if (!clears) return void refreshQuietly();
    setGapLeaving(row.key);
    keepFocus();
    window.setTimeout(() => void refreshQuietly(), KB_ROW_LEAVE_MS);
  };
  const gapFailed = (key: KbErrorKey) => {
    if (kbNeedsRefresh(key)) void refreshQuietly();
    showError(errorText(key));
  };

  const approveGap = async ({ row, place, input, clears }: KbGapApproval) => {
    if (deciding) return;
    setDeciding(true);
    const res = await approveKnowledgeGap(input).catch((): KbFailure => ({ ok: false, error: "failed" }));
    setDeciding(false);
    // 실패하면 패널과 쓴 글은 그대로 둔다.
    if (!res.ok) return gapFailed(res.error);
    afterGap(row, clears);
    const { undo } = res;
    const message = (undo ? gapsCopy.approved : gapsCopy.updated).replace("{place}", place === "org" ? gapsCopy.org : buildingName(place));
    if (!undo) return showToast(res.maskedSecrets ? copy.toastMasked : message);
    showActionToast(
      res.maskedSecrets ? copy.toastMasked : message,
      { label: gapsCopy.undo, onAction: () => void undoApproveKnowledgeGap(undo).then(afterUndo).catch(undoThrew) },
      KB_UNDO_MS,
    );
  };

  const excludeGap = async (row: KbGapRow, buildingIds: (string | null)[], until: string, clears: boolean) => {
    if (deciding) return;
    setDeciding(true);
    const { topicKey } = row;
    const res = await dismissKnowledgeGap({ topicKey, buildingIds, days: gapDays, until }).catch((): KbFailure => ({ ok: false, error: "failed" }));
    setDeciding(false);
    if (!res.ok) return gapFailed(res.error);
    afterGap(row, clears);
    showActionToast(
      gapsCopy.excluded.replace("{n}", String(res.count)),
      {
        label: gapsCopy.undo,
        onAction: () =>
          void restoreKnowledgeGap({ topicKey, dismissedAt: res.dismissedAt })
            .then((back) => {
              if (back.ok) showToast(gapsCopy.restored);
              else showError(copy.undoFailed);
              void refreshQuietly();
            })
            .catch(undoThrew),
      },
      KB_UNDO_MS,
    );
  };

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** 「정리하기」 — 라우트를 이어 부르며 끝난 만큼 바로 보여 준다. 화면을 떠나면 멈추고, 남은 답장은 다음에 잇는다. */
  const organize = async () => {
    if (organizing) return;
    setOrganizing(true);
    let done = 0;
    let idle = 0;
    let blocked: KbOrganizeBlock | null = null;
    for (let round = 0; round < ORGANIZE_ROUNDS && mounted.current; round += 1) {
      const res = await fetch("/api/admin/knowledge-base/organize", { method: "POST" })
        .then((response) => response.json() as Promise<({ ok: true } & KbOrganizeResult) | { ok: false }>)
        .catch(() => null);
      if (!mounted.current) return;
      if (!res?.ok) {
        blocked = "failed";
        break;
      }
      const moved = res.organized + res.excluded;
      done += moved;
      idle = moved > 0 ? 0 : idle + 1;
      await refreshQuietly();
      blocked = res.blocked;
      if (blocked || res.remaining === 0) break;
      // 나누기만 끝나고 모으기는 못 한 번은 한 번 더 — 두 번 연달아 그대로면 멈춘다.
      if (idle >= 2) {
        blocked = "failed";
        break;
      }
    }
    setOrganizing(false);
    router.refresh();
    if (blocked) showError(review.blocked[blocked]);
    else if (done > 0) {
      haptic("success");
      showToast(review.organized.replace("{n}", String(done)));
    }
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


  /** 하나씩 보는 목록 — 지난 답장이 아닌 후보 + (펼쳤을 때) 정리 전 원문. */
  const listed = showOriginals ? [...buckets.others, ...buckets.unsorted] : buckets.others;
  const nextCandidateAfter = (ids: string[]): string | null => {
    const order = groupCandidates(listed.filter((c) => !leaving.includes(c.id))).flat();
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

  const gapCommon = { copy, gaps: gapsCopy, locale, timeZone, canWrite, topicName, buildingName };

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
          {review.view}
          {pendingCount > 0 ? <span className="kb-view__n">{pendingCount}</span> : null}
        </button>
        <button type="button" className="kb-view" aria-pressed={view === "gaps"} onClick={() => switchView("gaps")}>
          {gapsCopy.view}
          {gapDefaults.count > 0 ? <span className="kb-view__n">{gapDefaults.count}</span> : null}
        </button>
        <button type="button" className="kb-view" aria-pressed={view === "import"} onClick={() => switchView("import")}>
          {copy.viewImport}
        </button>
        <button type="button" className="kb-view" aria-pressed={view === "reference"} onClick={() => switchView("reference")}>
          {copy.ref.view}
        </button>
        {/* 편의시설은 숙소 정보다 — 표는 설정 › 숙소 정보에 있고, AI 는 그 표를 읽는다. */}
        <Link href="/admin/settings/properties/amenities" className="eq-text kb-views__link">
          {eqCopy.movedLink}
        </Link>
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
      ) : load === "error" || !grid || (view === "gaps" && !gaps) ? (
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
            gaps={gapDefaults.cells}
            questionsText={gapsCopy.questions}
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
      ) : view === "gaps" && gaps ? (
        <div className="kb-queue" ref={queueRef} tabIndex={-1}>
          <KbGapsView
            rows={gapList}
            questions={gaps.questions}
            grid={grid}
            building={gapBuilding}
            period={gapDays}
            alert={gaps.alert}
            canManageAlert={gaps.canManageAlert}
            leaving={gapLeaving}
            activeKey={panel?.kind === "gap" ? panel.key : null}
            onBuilding={setGapBuilding}
            onPeriod={setGapDays}
            onOpen={(key) => setPanel({ kind: "gap", key })}
            onExcluded={() => setPanel({ kind: "gapExcluded" })}
            onAlert={(alert) => setGaps((prev) => (prev ? { ...prev, alert } : prev))}
            onAlertSaved={() => showToast(gapsCopy.alertSaved)}
            onError={() => showError(copy.errors.failed)}
            {...gapCommon}
          />
        </div>
      ) : (
        <div className="kb-queue" ref={queueRef} tabIndex={-1}>
          <KbReviewNotice
            review={review}
            sorted={buckets.conflicts.length + buckets.fresh.length > 0}
            excludedCount={excludedCount}
            unsorted={visibleBuckets.unsorted.length}
            organizing={organizing}
            canWrite={canWrite}
            showOriginals={showOriginals}
            onOriginals={() => setShowOriginals((prev) => !prev)}
            onOrganize={() => void organize()}
            onExcluded={() => setPanel({ kind: "excluded" })}
          />
          <KbReviewSections
            copy={copy}
            review={review}
            locale={locale}
            baseLang={grid.baseLang}
            canWrite={canWrite}
            topicName={topicName}
            buildingName={buildingName}
            buckets={buckets}
            leaving={leaving}
            activeKey={panel?.kind === "review" ? panel.key : null}
            deciding={deciding}
            onOpen={(key, edit = false) => setPanel({ kind: "review", key, edit })}
            onApprove={(ids, item, roomIds) => void approve(ids, item, roomIds)}
          />
          {pendingCount === 0 ? (
            <div className="kb-status">
              <p className="kb-status__title">{copy.queueEmpty}</p>
              <p className="kb-status__body">{copy.queueEmptyHint}</p>
            </div>
          ) : null}
          <KbQueue
            copy={copy}
            title={buckets.conflicts.length + buckets.fresh.length > 0 && listed.length > 0 ? review.othersTitle : null}
            hint={showOriginals && buckets.unsorted.length > 0 ? review.othersHintOriginals : review.othersHint}
            candidates={listed}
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
        </div>
      )}

      {panel?.kind === "review" && grid ? (
        <KbReviewPanel
          key={panel.key}
          unit={[...visibleBuckets.conflicts, ...visibleBuckets.fresh].find((unit) => unit.key === panel.key) ?? null}
          startEditing={panel.edit}
          grid={grid}
          copy={copy}
          review={review}
          locale={locale}
          baseLang={grid.baseLang}
          canWrite={canWrite}
          topicName={topicName}
          buildingName={buildingName}
          deciding={deciding}
          timeZone={timeZone}
          onClose={() => setPanel(null)}
          onApprove={(ids, item, roomIds) => void approve(ids, item, roomIds)}
          onDismiss={(ids) => void dismissMany(ids, copy.toastDismissed)}
          onKeepCurrent={(ids) => void dismissMany(ids, review.keptCurrent)}
        />
      ) : null}
      {panel?.kind === "excluded" ? (
        <KbExcludedPanel
          copy={copy}
          review={review}
          locale={locale}
          timeZone={timeZone}
          canWrite={canWrite}
          topicName={topicName}
          onClose={() => setPanel(null)}
          onRestored={() => {
            showToast(review.restored);
            void refreshQuietly();
            router.refresh();
          }}
          onError={() => showError(copy.errors.failed)}
        />
      ) : null}

      {panel?.kind === "gap" && grid ? (
        <KbGapPanel
          key={`gap:${panel.key}`}
          row={gapList.find((row) => row.key === panel.key) ?? null}
          grid={grid}
          period={gapDays}
          deciding={deciding}
          maskNote={review.maskNote}
          onClose={() => setPanel(null)}
          onApprove={(approval) => void approveGap(approval)}
          onExclude={(row, buildingIds, until, clears) => void excludeGap(row, buildingIds, until, clears)}
          {...gapCommon}
        />
      ) : null}
      {panel?.kind === "gapExcluded" ? (
        <KbGapExcludedPanel
          onClose={() => setPanel(null)}
          onRestored={() => {
            haptic("success");
            showToast(gapsCopy.restored);
            void refreshQuietly();
          }}
          onError={() => showError(copy.errors.failed)}
          {...gapCommon}
        />
      ) : null}

      {(panel?.kind === "cell" || panel?.kind === "candidate") && grid ? (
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

function cellText(cell: KbCell, copy: KbCopy, questionsText: string): { tone: string; meta: string[] } {
  const meta: string[] = [];
  if (cell.roomItems > 0) meta.push(copy.rooms.replace("{n}", String(cell.roomItems)));
  if (cell.translated) meta.push(copy.translated);
  if (cell.endingOn) meta.push(copy.endingSoon.replace("{date}", shortDate(cell.endingOn)));
  if (cell.questions > 0) meta.push(questionsText.replace("{n}", String(cell.questions)));
  if (cell.pending > 0) meta.push(copy.pending.replace("{n}", String(cell.pending)));
  return { tone: copy.tone[cell.tone], meta };
}

function KbTable({
  grid,
  copy,
  topicNames,
  pending,
  gaps,
  questionsText,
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
  /** 칸별 답 없는 질문 수 · 그 문구(「질문 {n}건」). */
  gaps: ReadonlyMap<string, number>;
  questionsText: string;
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
      const org = kbCell(grid, topic, null, pending, gaps);
      const cells = buildings.map((b) => ({ building: b, cell: kbCell(grid, topic, b.id, pending, gaps) }));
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
                      questionsText={questionsText}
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
                        questionsText={questionsText}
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
  questionsText,
  pressed,
  label,
  onClick,
}: {
  cell: KbCell;
  copy: KbCopy;
  questionsText: string;
  pressed: boolean;
  label: string;
  onClick: () => void;
}) {
  const { tone, meta } = cellText(cell, copy, questionsText);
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
  title,
  hint,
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
  title: string | null;
  hint: string;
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

  if (candidates.length === 0) return null;

  const toggle = (id: string) => onSelect(selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]);

  return (
    <>
      {title ? (
        <h3 className="kb-rv__head">
          {title} <b>{visible.length}</b>
          <span>{hint}</span>
        </h3>
      ) : null}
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
    </>
  );
}
