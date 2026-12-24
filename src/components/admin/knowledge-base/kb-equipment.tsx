"use client";

// 설정 › 숙소 정보 › 「편의시설」 — 건물 · 객실별 편의시설 표(docs/product/51a §10-18).
// 값은 서버가 권한 · 회사 격리를 다시 본다(화면의 canEdit · canManage 는 버튼을 감추는 용도일 뿐).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import {
  addEquipmentLink,
  createEquipmentKind,
  deleteEquipmentKind,
  getEquipmentGrid,
  runEquipmentFill,
  setEquipment,
} from "@/actions/knowledge-equipment";
import { listReferenceSources } from "@/actions/knowledge-reference";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { useBuildingName } from "@/components/shared/building-names";
import { useLiveChanges } from "@/components/shared/live-refresh";
import { adminLocaleTag } from "@/lib/admin-export-meta";
import type {
  EquipmentBuilding,
  EquipmentCell,
  EquipmentEvidence,
  EquipmentFailure,
  EquipmentGridResult,
  EquipmentGroup,
  EquipmentKind,
  EquipmentLevel,
  EquipmentLinkResult,
  EquipmentSimpleResult,
  EquipmentValue,
} from "@/lib/ai/equipment-types";
import type { ReferenceLimits, ReferenceUsage } from "@/lib/ai/reference-model";
import { haptic } from "@/lib/haptics";
import type { Locale } from "@/lib/i18n";
import { kbEquipmentDictionary, type KbEquipmentDictionary } from "@/lib/kb-equipment-i18n";
import { equipmentLiveSources } from "@/lib/live-sources";
import {
  EQ_FILTER_ALL,
  EQ_POLL_AFTER_ADD,
  EQ_POLL_MS,
  EQ_SOURCES,
  eqApply,
  eqBuildingCheck,
  eqBulkTargets,
  eqCell,
  eqCellSources,
  eqChangedTargets,
  eqCounts,
  eqErrorKey,
  eqFillBlock,
  eqGroupKinds,
  eqGroups,
  eqKindsOf,
  eqQuoteText,
  eqRevert,
  eqRoomKey,
  eqSetInput,
  eqSourceCounts,
  eqSourceMatches,
  eqSourcesIn,
  eqToggleBuilding,
  eqToggleRoom,
  eqUndoInputs,
  eqUndoOutcome,
  eqVisible,
  type EqFilter,
  type EqSourceFilter,
  type EqStatusFilter,
  type EqTarget,
} from "./kb-equipment-view";
import { KbConfirm } from "./kb-panel";
import { REF_FILE_ACCEPT, uploadReferenceFile } from "./kb-reference-upload";
import { refCheckFile, refMimeOf } from "./kb-reference-view";
import { KB_UNDO_MS, kbLatestGate, orderedLanguages } from "./kb-view";

type GridOk = Extract<EquipmentGridResult, { ok: true }>;
/** 어떤 신호든 표 전체를 한 번 다시 읽는다 — 몰려 온 신호는 공용 묶음이 하나로 합친다. */
const LIVE_KEYS = ["grid"];
type Copy = KbEquipmentDictionary;
type Anchor = { rect: DOMRect; el: HTMLElement; kbd: boolean };
type MenuTarget = { anchor: Anchor; kindKey: string; target: EqTarget; place: string };
/** 방금 저장한 수정 — 토스트 말고도 키보드로 되돌릴 수 있게 잠깐 들고 있는다(칸 옆 버튼 · Ctrl/⌘+Z). */
type LastUndo = { run: () => void; kindKey: string; at: EqTarget | "bulk" };
type RefMeta = { usage: ReferenceUsage; limits: ReferenceLimits; consentWithdrawn: boolean };

const FAILED: EquipmentFailure = { ok: false, error: "failed" };
const fill = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((out, [key, value]) => out.replaceAll(`{${key}}`, String(value)), text);

export type KbEquipmentToasts = {
  show: (message: string, tone?: "ok" | "error") => void;
  action: (message: string, label: string, onAction: () => void, ms: number) => void;
};

export function KbEquipmentView({
  locale,
  baseLang,
  languages,
  loadingLabel,
  toasts,
}: {
  locale: Locale;
  /** 회사 기준 언어 · 쓰는 언어 — 설비 이름을 받는 칸. 답 표를 못 받았으면 화면 언어 하나. */
  baseLang: string;
  languages: readonly string[];
  loadingLabel: string;
  toasts: KbEquipmentToasts;
}) {
  const t = kbEquipmentDictionary[locale];
  const [grid, setGrid] = useState<GridOk | null>(null);
  const [load, setLoad] = useState<"loading" | "ready" | "error" | "forbidden">("loading");
  const [filter, setFilter] = useState<EqFilter>(EQ_FILTER_ALL);
  const [wantedGroup, setGroup] = useState<EquipmentGroup | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [menu, setMenu] = useState<MenuTarget | null>(null);
  const [adding, setAdding] = useState<Anchor | null>(null);
  const [deleting, setDeleting] = useState<EquipmentKind | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [bulkKind, setBulkKind] = useState("");
  const [meta, setMeta] = useState<RefMeta | null>(null);
  const [blockError, setBlockError] = useState<string | null>(null);
  const [pollLeft, setPollLeft] = useState(0);
  const [gate] = useState(kbLatestGate);
  const saving = useRef(0);
  const [lastUndo, setLastUndo] = useState<LastUndo | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const bulkBar = useRef<HTMLDivElement>(null);
  const toolsRef = useStickyHeight();
  const localize = useBuildingName();

  const fetchGrid = useCallback(
    (quiet: boolean) => {
      const n = gate.next();
      return getEquipmentGrid()
        .catch((): EquipmentFailure => FAILED)
        .then((res: EquipmentGridResult) => {
          // 늦게 온 옛 응답 · 저장 중에 온 응답은 쓰지 않는다(먼저 반영한 값이 깜빡이지 않게).
          if (!gate.isLatest(n) || (quiet && saving.current > 0)) return;
          if (res.ok) {
            setGrid(res);
            // 메뉴를 연 사이 그 항목 · 객실이 없어졌으면 메뉴도 닫는다(나중에 옛 자리에 다시 뜨지 않게).
            setMenu((now) => (now && res.kinds.some((kind) => kind.key === now.kindKey) && cellAt(res.buildings, now.kindKey, now.target) ? now : null));
            // 묶음 사이에는 도는 줄이 잠깐 없다 — 멈춘 것처럼 보여도 몇 번 더 읽는다.
            if (res.fill.status === "running") setPollLeft((now) => Math.max(now, 3));
            setLoad("ready");
          } else if (!quiet) setLoad(res.error === "forbidden" ? "forbidden" : "error");
        });
    },
    [gate],
  );

  useEffect(() => {
    void fetchGrid(false);
  }, [fetchGrid]);

  const canEdit = Boolean(grid?.canEdit);
  const canManage = Boolean(grid?.canManage);

  const fetchMeta = useCallback(
    () =>
      listReferenceSources()
        .catch(() => null)
        .then((res) => {
          if (!res?.ok) return null;
          setMeta({ usage: res.usage, limits: res.limits, consentWithdrawn: res.consentWithdrawn });
          return res;
        }),
    [],
  );
  useEffect(() => {
    if (canManage) void fetchMeta();
  }, [canManage, fetchMeta]);

  // 자동 입력이 도는 동안(그리고 주소 · 파일을 넣은 직후 몇 번)만 다시 읽는다 — 응답이 온 뒤에 다음 요청.
  const running = grid?.fill.status === "running";
  const polling = running || pollLeft > 0;
  useEffect(() => {
    if (!polling) return;
    let stopped = false;
    let timer: number | undefined;
    const next = () => {
      timer = window.setTimeout(() => {
        void fetchGrid(true).then(() => {
          if (stopped) return;
          setPollLeft((left) => Math.max(0, left - 1));
          next();
        });
      }, EQ_POLL_MS);
    };
    next();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [polling, fetchGrid]);

  // 다른 사람이 고치거나 자동 입력이 값을 바꾸면 새로고침 없이 다시 읽는다. 신호에는 값이 없고 서버가 권한을 다시 본다.
  // 자동 입력이 도는 동안은 위의 다시 읽기가 맡고(끝난 뒤에도 몇 번 더 읽는다), 읽는 중에 온 신호는 끝난 뒤 한 번으로 모은다.
  const organizationId = grid?.organizationId;
  const liveSources = useMemo(() => (organizationId ? equipmentLiveSources(organizationId) : []), [organizationId]);
  const liveRead = useRef({ busy: false, again: false });
  const refetch = async () => {
    const state = liveRead.current;
    if (running) return;
    state.again = true;
    if (state.busy) return;
    state.busy = true;
    while (state.again) {
      state.again = false;
      await fetchGrid(true);
    }
    state.busy = false;
  };
  useLiveChanges(liveSources, { toKeys: () => LIVE_KEYS, onFlush: () => void refetch(), onCatchUp: () => void refetch() });

  const nameOf = useCallback(
    (building: EquipmentBuilding) => localize(building.name),
    [localize],
  );

  const groups = useMemo(() => eqGroups(grid?.kinds ?? []), [grid?.kinds]);
  // 고른 묶음이 사라졌으면(항목을 모두 숨기거나 지움) 첫 묶음으로.
  const group = wantedGroup && groups.includes(wantedGroup) ? wantedGroup : (groups[0] ?? null);
  const shownKinds = useMemo(() => eqGroupKinds(grid?.kinds ?? [], group), [grid?.kinds, group]);
  const kinds = useMemo(() => eqKindsOf(shownKinds), [shownKinds]);
  const counts = useMemo(() => eqCounts(shownKinds, grid?.buildings ?? []), [shownKinds, grid?.buildings]);
  const visible = useMemo(() => eqVisible(grid?.buildings ?? [], shownKinds, filter, nameOf), [grid?.buildings, shownKinds, filter, nameOf]);
  // 묶음 대상은 화면에 보이는 줄만 — 필터 · 검색으로 가려진 객실에는 저장하지 않는다.
  const bulk = useMemo(() => eqBulkTargets(grid?.buildings ?? [], visible, selected), [grid?.buildings, visible, selected]);
  const picked = bulk.picked;
  const sourcesIn = useMemo(() => eqSourcesIn(grid?.buildings ?? []), [grid?.buildings]);

  useEffect(() => {
    if (!lastUndo) return;
    const timer = window.setTimeout(() => setLastUndo((now) => (now === lastUndo ? null : now)), KB_UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [lastUndo]);

  const errorText = (key: string) => t.errors[eqErrorKey(key)];

  /**
   * 값 바꾸기 — 표에 먼저 반영하고 보낸다. 실패하면 **이 저장이 바꾼 칸만** 되돌린다(그 사이 다른 저장이 성공한 값은 그대로),
   * 받아 주면 「되돌리기」 토스트. 되돌리기가 일부만 되면 서버 값을 다시 읽고 따로 알린다.
   */
  const change = async (kindKey: string, value: EquipmentValue | null, targets: EqTarget[], many: boolean) => {
    if (!grid) return;
    const before = grid.buildings;
    const changed = eqChangedTargets(before, kindKey, value, targets);
    if (changed.length === 0) return;
    const applied = eqApply(before, kindKey, value, changed);
    setGrid({ ...grid, buildings: applied });
    setLastUndo(null);
    saving.current += 1;
    const res = await setEquipment(eqSetInput(before, kindKey, value, changed)).catch((): EquipmentSimpleResult => FAILED);
    saving.current -= 1;
    if (!res.ok) {
      setGrid((now) => (now ? { ...now, buildings: eqRevert(now.buildings, applied, before, kindKey, changed) } : now));
      void fetchGrid(true);
      toasts.show(errorText(res.error), "error");
      return;
    }
    haptic("success");
    void fetchGrid(true);
    let used = false;
    const undo = async () => {
      if (used) return;
      used = true;
      setLastUndo((now) => (now === entry ? null : now));
      saving.current += 1;
      const results = await Promise.all(eqUndoInputs(before, kindKey, changed).map((input) => setEquipment(input).catch((): EquipmentSimpleResult => FAILED)));
      saving.current -= 1;
      await fetchGrid(true);
      const outcome = eqUndoOutcome(results);
      toasts.show(outcome === "ok" ? t.undone : outcome === "partial" ? t.undoPartial : t.undoFailed, outcome === "ok" ? "ok" : "error");
    };
    const entry: LastUndo = { run: () => void undo(), kindKey, at: many ? "bulk" : changed[0] };
    setLastUndo(entry);
    toasts.action(many ? fill(t.savedMany, { n: changed.length }) : t.saved, t.undo, entry.run, KB_UNDO_MS);
  };

  // 닫을 때 포커스 되돌리기는 이벤트 쪽에서 한다 — setState 갱신 함수 안에서 focus() 를 부르면 렌더 중 부수 효과가 된다.
  const menuRef = useRef<MenuTarget | null>(null);
  const addingRef = useRef<Anchor | null>(null);
  useEffect(() => {
    menuRef.current = menu;
    addingRef.current = adding;
  }, [menu, adding]);
  const closeMenu = useCallback((refocus: boolean) => {
    const el = menuRef.current?.anchor.el;
    setMenu(null);
    if (refocus) el?.focus();
  }, []);
  const closeAdd = useCallback((refocus: boolean) => {
    const el = addingRef.current?.el;
    setAdding(null);
    if (refocus) el?.focus();
  }, []);

  // 삭제 확인 창이 닫히면 「설비 추가」 버튼으로 — 창을 연 삭제 버튼은 추가 창과 함께 사라져 포커스가 갈 곳이 없다.
  const closeDelete = () => {
    setDeleting(null);
    requestAnimationFrame(() => addButton.current?.focus({ preventScroll: true }));
  };

  const removeKind = async (kind: EquipmentKind) => {
    setDeleteBusy(true);
    const res = await deleteEquipmentKind(kind.key).catch((): EquipmentSimpleResult => FAILED);
    setDeleteBusy(false);
    closeDelete();
    if (!res.ok) return toasts.show(errorText(res.error), "error");
    haptic("success");
    toasts.show(t.deleted);
    void fetchGrid(true);
  };

  /** 기본 항목 표시 / 숨김 — 값은 지우지 않아 되돌릴 수 있으므로 확인 창 없이 바로. */
  const toggleKind = async (kind: EquipmentKind, show: boolean): Promise<boolean> => {
    const res = await (show ? createEquipmentKind({ restoreKey: kind.key }) : deleteEquipmentKind(kind.key)).catch((): EquipmentSimpleResult => FAILED);
    if (!res.ok) {
      toasts.show(errorText(res.error), "error");
      return false;
    }
    haptic("success");
    toasts.show(show ? t.shownDone : t.hiddenDone);
    await fetchGrid(true);
    return true;
  };

  if (load === "loading" && !grid) {
    return (
      <div className="kb-skel" role="status" aria-live="polite">
        <p className="kb-skel__label">{t.loading || loadingLabel}</p>
        {Array.from({ length: 5 }, (_, i) => (
          <div className="kb-skel__row" key={i} aria-hidden="true">
            {Array.from({ length: 6 }, (__, j) => (
              <span className="kb-skel__bar" key={j} style={{ width: `${40 + ((i + j) % 3) * 18}%` }} />
            ))}
          </div>
        ))}
      </div>
    );
  }
  if (load === "forbidden") {
    return (
      <div className="kb-status">
        <p className="kb-status__title">{t.forbiddenTitle}</p>
        <p className="kb-status__body">{t.forbiddenBody}</p>
      </div>
    );
  }
  if (!grid) {
    return (
      <div className="kb-status" data-tone="error" role="alert">
        <p className="kb-status__title">{t.errorTitle}</p>
        <p className="kb-status__body">{t.errorBody}</p>
        <div className="kb-status__actions">
          <button
            type="button"
            className="gm-btn gm-btn--lg"
            onClick={() => {
              setLoad("loading");
              void fetchGrid(false);
            }}
          >
            {t.retry}
          </button>
        </div>
      </div>
    );
  }
  if (grid.buildings.length === 0) {
    return (
      <div className="kb-status">
        <p className="kb-status__title">{t.emptyBuildingsTitle}</p>
        <p className="kb-status__body">{t.emptyBuildingsBody}</p>
      </div>
    );
  }

  const block = eqFillBlock(blockError, Boolean(meta?.consentWithdrawn));
  const bulkKey = kinds.room.some((kind) => kind.key === bulkKind) ? bulkKind : (kinds.room[0]?.key ?? "");
  const cols = (canEdit ? 1 : 0) + 1 + Math.max(1, kinds.room.length);
  const tableMin = (canEdit ? 40 : 0) + 220 + kinds.room.length * 136;
  const menuKind = menu ? grid.kinds.find((kind) => kind.key === menu.kindKey) : null;
  const menuCell = menu ? cellAt(grid.buildings, menu.kindKey, menu.target) : null;
  const valueLabel = (value: EquipmentValue | null) => (value === "present" ? t.present : value === "absent" ? t.absent : t.unknown);

  const openMenu = (event: React.MouseEvent<HTMLButtonElement>, kindKey: string, target: EqTarget, place: string) => {
    const el = event.currentTarget;
    setAdding(null);
    setMenu({ anchor: { rect: el.getBoundingClientRect(), el, kbd: event.detail === 0 }, kindKey, target, place });
  };

  const undoAt = (kindKey: string, target: EqTarget) =>
    lastUndo && lastUndo.at !== "bulk" && lastUndo.kindKey === kindKey && lastUndo.at.buildingId === target.buildingId && lastUndo.at.roomKey === target.roomKey;

  const cellButton = (cell: EquipmentCell, kind: EquipmentKind, target: EqTarget, place: string) => (
    <>
    <EqValue
      t={t}
      cell={cell}
      interactive={canEdit || Boolean(cell.evidence || cell.conflict)}
      open={Boolean(menu && menu.kindKey === kind.key && menu.target.buildingId === target.buildingId && menu.target.roomKey === target.roomKey)}
      hit={filter.source !== "all" && eqSourceMatches(cell, filter.source)}
      label={fill(t.cellAria, { place, kind: kind.name, value: valueLabel(cell.value) })}
      onOpen={(event) => openMenu(event, kind.key, target, place)}
    />
    {undoAt(kind.key, target) ? (
      // 키보드로 값을 바꾼 뒤 Tab 한 번에 닿는 되돌리기 — 포커스가 올 때만 보인다(토스트의 버튼과 같은 일).
      <button type="button" className="eq-skip" aria-keyshortcuts="Control+Z Meta+Z" onClick={() => lastUndo?.run()}>
        {t.undoLast}
      </button>
    ) : null}
    </>
  );

  // Ctrl/⌘+Z — 방금 수정 되돌리기(글 입력 칸에서는 브라우저의 입력 취소 그대로).
  const onRootKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!lastUndo || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== "z") return;
    const el = event.target;
    if (el instanceof HTMLInputElement ? !["checkbox", "radio"].includes(el.type) : el instanceof HTMLTextAreaElement) return;
    event.preventDefault();
    lastUndo.run();
  };

  return (
    <div className="eq" onKeyDown={onRootKeyDown}>
      {canManage ? (
        <EqFill
          t={t}
          grid={grid}
          meta={meta}
          block={block}
          onBlock={setBlockError}
          onMeta={fetchMeta}
          onChanged={() => {
            setPollLeft(EQ_POLL_AFTER_ADD);
            void fetchGrid(true);
          }}
          toasts={toasts}
        />
      ) : (
        <p className="kb-sec__line">{t.fillViewOnly}</p>
      )}

      {groups.length > 1 || canManage ? (
        <div className="eq-head">
        <div className="kb-views eq-groups" role="group" aria-label={t.groupAria}>
          {groups.map((key) => (
            <button
              key={key}
              type="button"
              className="kb-view"
              aria-pressed={key === group}
              onClick={() => {
                closeMenu(false);
                setGroup(key);
              }}
            >
              {t.groups[key]}
            </button>
          ))}
        </div>
          {canManage ? (
            <button
              ref={addButton}
              type="button"
              className="eq-add"
              aria-haspopup="dialog"
              aria-expanded={Boolean(adding)}
              onClick={(event) => {
                const el = event.currentTarget;
                setMenu(null);
                setAdding((now) => (now ? null : { rect: el.getBoundingClientRect(), el, kbd: event.detail === 0 }));
              }}
            >
              {t.addKind}
            </button>
          ) : null}
        </div>
      ) : null}

      <div ref={toolsRef} className="kb-tools eq-tools">
        <AdmDropdown
          size="sm"
          ariaLabel={t.filterBuildingAria}
          value={filter.buildingId}
          onChange={(buildingId) => setFilter((now) => ({ ...now, buildingId }))}
          options={[{ value: "", label: t.filterBuildingAll }, ...grid.buildings.map((b) => ({ value: b.id, label: nameOf(b) }))]}
        />
        <AdmDropdown
          size="sm"
          ariaLabel={t.filterStatusAria}
          value={filter.status}
          onChange={(status) => setFilter((now) => ({ ...now, status: status as EqStatusFilter }))}
          options={[
            { value: "all", label: t.statusAll },
            { value: "unknown", label: t.statusUnknown },
            { value: "conflict", label: t.statusConflict },
          ]}
        />
        <AdmDropdown
          size="sm"
          ariaLabel={t.filterSourceAria}
          value={filter.source}
          onChange={(source) => setFilter((now) => ({ ...now, source: source as EqSourceFilter }))}
          options={[
            { value: "all", label: t.sourceAll },
            ...EQ_SOURCES.filter((source) => sourcesIn.includes(source) || source === filter.source).map((source) => ({ value: source, label: t.sources[source] })),
            { value: "human", label: t.sourceHuman },
          ]}
        />
        <input
          type="search"
          className="kb-search"
          value={filter.query}
          onChange={(event) => setFilter((now) => ({ ...now, query: event.target.value }))}
          placeholder={t.searchPlaceholder}
          aria-label={t.searchPlaceholder}
        />
        <p className="eq-count" role="status">
          {counts.unknown > 0 ? (
            <>
              <b>{fill(t.countUnknown, { n: counts.unknown })}</b>, {t.countUnknownNote}
            </>
          ) : (
            t.countAllSet
          )}
          {counts.conflict > 0 ? <span className="eq-count__more">{fill(t.countConflict, { n: counts.conflict })}</span> : null}
        </p>
      </div>

      {visible.length === 0 ? (
        <div className="kb-status">
          <p className="kb-status__title">{t.emptyFilterTitle}</p>
          <p className="kb-status__body">{t.emptyFilterBody}</p>
          <div className="kb-status__actions">
            <button type="button" className="gm-btn gm-btn--lg" onClick={() => setFilter(EQ_FILTER_ALL)}>
              {t.resetFilters}
            </button>
          </div>
        </div>
      ) : (
        <EqScroll>
          <table className="eq-tbl" aria-label={t.tableAria} style={{ minWidth: tableMin }} data-check={canEdit ? "" : undefined}>
            <colgroup>
              {canEdit ? <col style={{ width: 40 }} /> : null}
              <col style={{ width: 220 }} />
              {kinds.room.map((kind) => (
                <col key={kind.key} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {canEdit ? <th scope="col" className="eq-c0" /> : null}
                <th scope="col" className="eq-c1">
                  {t.colRoom}
                </th>
                {kinds.room.map((kind) => (
                  <th scope="col" key={kind.key}>
                    {kind.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map(({ building, rooms }) => {
                const name = nameOf(building);
                const check = eqBuildingCheck(building.id, rooms, selected);
                return (
                  <BuildingRows key={building.id}>
                    <tr data-b="">
                      {canEdit ? (
                        <td className="eq-c0">
                          {rooms.length > 0 ? (
                            <IndeterminateCheckbox
                              state={check}
                              label={fill(t.selectBuilding, { name })}
                              onChange={() => setSelected((now) => eqToggleBuilding(now, building.id, rooms))}
                            />
                          ) : null}
                        </td>
                      ) : null}
                      <th scope="row" className="eq-c1">
                        {name}
                        <small>{fill(t.roomCount, { n: building.rooms.length })}</small>
                      </th>
                      <td colSpan={cols - (canEdit ? 2 : 1)}>
                        <span className="eq-bk">
                          {kinds.building.map((kind) => (
                            <span className="eq-b" key={kind.key}>
                              {kind.name}
                              {cellButton(eqCell(building.cells, kind.key), kind, { buildingId: building.id, roomKey: null }, name)}
                            </span>
                          ))}
                        </span>
                      </td>
                    </tr>
                    {building.rooms.length === 0 ? (
                      <tr>
                        {canEdit ? <td className="eq-c0" /> : null}
                        <td className="eq-c1 eq-none" colSpan={cols - (canEdit ? 1 : 0)}>
                          {t.emptyRooms}
                        </td>
                      </tr>
                    ) : null}
                    {rooms.map((room) => {
                      const key = eqRoomKey(building.id, room);
                      const on = selected.has(key);
                      return (
                        <tr key={room.key} data-s={on ? "" : undefined}>
                          {canEdit ? (
                            <td className="eq-c0">
                              <label className="eq-hit">
                                <input
                                  type="checkbox"
                                  checked={on}
                                  aria-label={fill(t.selectRoom, { name: `${name} ${room.label}` })}
                                  onChange={() => setSelected((now) => eqToggleRoom(now, key))}
                                />
                              </label>
                              {on ? (
                                // 고른 줄에서 Tab 한 번 → 묶음 막대로 건너뛰기(포커스가 올 때만 보인다).
                                <button type="button" className="eq-skip" onClick={() => bulkBar.current?.querySelector<HTMLElement>("button")?.focus()}>
                                  {fill(t.bulkJump, { n: picked.length })}
                                </button>
                              ) : null}
                            </td>
                          ) : null}
                          <th scope="row" className="eq-c1 eq-room">
                            {room.label}
                          </th>
                          {kinds.room.map((kind) => (
                            <td key={kind.key}>
                              {cellButton(eqCell(room.cells, kind.key), kind, { buildingId: building.id, roomKey: room.key }, `${name} ${room.label}`)}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </BuildingRows>
                );
              })}
            </tbody>
          </table>
        </EqScroll>
      )}

      {canEdit && picked.length > 0 && bulkKey ? (
        <div ref={bulkBar} className="kb-bulk eq-bulk" role="region" aria-label={fill(t.bulkCount, { n: picked.length })}>
          <span className="kb-bulk__n">
            {fill(t.bulkCount, { n: picked.length })}
            {bulk.hidden > 0 ? <small>{fill(t.bulkHidden, { n: bulk.hidden })}</small> : null}
          </span>
          <AdmDropdown
            size="sm"
            placement="up"
            ariaLabel={t.bulkKindAria}
            value={bulkKey}
            onChange={setBulkKind}
            options={kinds.room.map((kind) => ({ value: kind.key, label: kind.name }))}
          />
          {(["present", "absent"] as const).map((value) => (
            <button
              key={value}
              type="button"
              className="gm-btn"
              onClick={() =>
                void change(
                  bulkKey,
                  value,
                  picked.map(({ buildingId, room }) => ({ buildingId, roomKey: room.key })),
                  true,
                )
              }
            >
              {valueLabel(value)}
            </button>
          ))}
          {lastUndo?.at === "bulk" ? (
            <button type="button" className="eq-text" aria-keyshortcuts="Control+Z Meta+Z" onClick={() => lastUndo.run()}>
              {t.undo}
            </button>
          ) : null}
          <button type="button" className="eq-text" onClick={() => setSelected(new Set())}>
            {t.bulkClear}
          </button>
        </div>
      ) : null}

      {menu && menuKind && menuCell ? (
        <EqPopover anchor={menu.anchor} width={264} rows={visible} onClose={closeMenu}>
          <EqMenu
            t={t}
            cell={menuCell}
            title={`${menu.place} · ${menuKind.name}`}
            canEdit={canEdit}
            valueLabel={valueLabel}
            onClose={closeMenu}
            onPick={(value) => {
              closeMenu(true);
              void change(menu.kindKey, value, [menu.target], false);
            }}
          />
        </EqPopover>
      ) : null}

      {adding ? (
        <EqPopover anchor={adding} width={440} align="end" onClose={closeAdd}>
          <EqAdd
            t={t}
            locale={locale}
            baseLang={baseLang}
            languages={languages}
            custom={grid.kinds.filter((kind) => kind.custom)}
            presets={[...grid.kinds.filter((kind) => !kind.custom).map((kind) => ({ kind, shown: true })), ...grid.hiddenKinds.map((kind) => ({ kind, shown: false }))]}
            onToggle={toggleKind}
            onDelete={(kind) => {
              closeAdd(false);
              setDeleting(kind);
            }}
            onDone={(ok, message, level) => {
              if (!ok) return toasts.show(message, "error");
              if (level === "room") setGroup("custom");
              closeAdd(true);
              haptic("success");
              toasts.show(message);
              void fetchGrid(true);
            }}
          />
        </EqPopover>
      ) : null}

      {deleting ? (
        <KbConfirm
          title={fill(t.deleteTitle, { name: deleting.name })}
          body={t.deleteBody}
          onClose={() => (deleteBusy ? undefined : closeDelete())}
          actions={[
            { label: t.cancel, onClick: closeDelete, disabled: deleteBusy },
            { label: t.deleteConfirm, danger: true, disabled: deleteBusy, onClick: () => void removeKind(deleting) },
          ]}
        />
      ) : null}
    </div>
  );
}

/**
 * 붙어 있는 필터 줄의 높이(`--eq-tools-h`)와 이 화면이 스크롤되는 상자의 보이는 높이(`--eq-view-h`)를 `.eq` 에 알린다 —
 * 표 머리는 필터 줄 바로 아래에 붙고(언어 · 폭에 따라 줄이 접힌다), 넘치는 표의 상자는 보이는 높이 안에 든다.
 */
function useStickyHeight() {
  const observer = useRef<ResizeObserver | null>(null);
  return useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    const root = el?.parentElement;
    if (!el || !root) return;
    let scroller: HTMLElement | null = root.parentElement;
    while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const sync = () => {
      root.style.setProperty("--eq-tools-h", `${el.offsetHeight}px`);
      if (scroller) root.style.setProperty("--eq-view-h", `${scroller.clientHeight}px`);
    };
    sync();
    observer.current = new ResizeObserver(sync);
    observer.current.observe(el);
    if (scroller) observer.current.observe(scroller);
  }, []);
}

/**
 * 표 상자 — 폭 안에 다 들어오면 페이지와 함께 스크롤되고 머리가 화면 위에 붙는다.
 * 옆으로 넘치면 표가 자기 상자 안에서 스크롤되고(머리는 상자 위에 붙음) 더 있는 쪽 가장자리를 옅게 흐린다.
 */
function EqScroll({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    const box = wrap.current;
    if (!el || !box) return;
    const sync = () => {
      box.toggleAttribute("data-wide", el.scrollWidth > el.clientWidth + 1);
      box.toggleAttribute("data-more-end", el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
      box.toggleAttribute("data-more-start", el.scrollLeft > 1);
    };
    sync();
    el.addEventListener("scroll", sync, { passive: true });
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => {
      el.removeEventListener("scroll", sync);
      observer.disconnect();
    };
  }, []);
  return (
    <div ref={wrap} className="eq-scrollwrap">
      <div ref={ref} className="eq-scroll">
        {children}
      </div>
    </div>
  );
}

function BuildingRows({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

function cellAt(buildings: readonly EquipmentBuilding[], kindKey: string, target: EqTarget): EquipmentCell | null {
  const building = buildings.find((entry) => entry.id === target.buildingId);
  if (!building) return null;
  if (target.roomKey === null) return eqCell(building.cells, kindKey);
  const room = building.rooms.find((entry) => entry.key === target.roomKey);
  return room ? eqCell(room.cells, kindKey) : null;
}

function IndeterminateCheckbox({ state, label, onChange }: { state: "none" | "some" | "all"; label: string; onChange: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === "some";
  }, [state]);
  return (
    <label className="eq-hit">
      <input ref={ref} type="checkbox" checked={state === "all"} aria-label={label} onChange={onChange} />
    </label>
  );
}

const CHECK = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </svg>
);

/** 칸 하나 — 값은 글로(있음 · 없음 · 미확인), 자동 입력한 값은 아래 줄에 가져온 곳을, 자료와 다른 값은 옆에 작은 글로 알린다(색만으로 구분하지 않는다). */
function EqValue({
  t,
  cell,
  interactive,
  open,
  hit,
  label,
  onOpen,
}: {
  t: Copy;
  cell: EquipmentCell;
  interactive: boolean;
  open: boolean;
  /** 고른 「가져온 곳」에 맞는 칸 — 옅은 바탕으로 짚어 준다. */
  hit: boolean;
  label: string;
  onOpen: (event: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  const sources = eqCellSources(cell);
  const body = (
    <>
      <span>{cell.value === "present" ? t.present : cell.value === "absent" ? t.absent : t.unknown}</span>
      {cell.value === "present" ? CHECK : null}
      {cell.conflict ? <span className="eq-v__tag">{t.cellConflict}</span> : null}
      {sources.length > 0 ? (
        <span className="eq-v__srcs">
          {sources.map((source) => (
            <span key={source} className="eq-src" data-src={source}>
              {t.sources[source]}
            </span>
          ))}
        </span>
      ) : null}
    </>
  );
  const extra = [...sources.map((source) => t.sources[source]), cell.conflict ? t.cellConflict : ""].filter(Boolean).join(", ");
  if (!interactive) {
    return (
      <span className="eq-v" data-v={cell.value ?? "unknown"} data-hit={hit ? "" : undefined} data-static="">
        {body}
      </span>
    );
  }
  return (
    <button
      type="button"
      className="eq-v"
      data-v={cell.value ?? "unknown"}
      data-hit={hit ? "" : undefined}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label={extra ? `${label} (${extra})` : label}
      onClick={onOpen}
    >
      {body}
    </button>
  );
}

/**
 * 눌린 자리에 붙는 작은 창(값 메뉴 · 설비 추가). 화면 아래가 모자라면 위로 뒤집고, 바깥 누름 · Esc · 표 스크롤 · 창 크기 변경에 닫힌다.
 * 키보드로 열면 움직임 없이 바로 뜬다.
 */
function EqPopover({
  anchor,
  width,
  align = "start",
  rows,
  onClose,
  children,
}: {
  anchor: Anchor;
  width: number;
  align?: "start" | "end";
  /** 지금 보이는 줄 — 실시간으로 바뀌면 누른 칸을 따라 자리를 다시 잡고, 그 칸이 사라졌으면 닫는다. */
  rows?: unknown;
  onClose: (refocus: boolean) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!anchor.el.isConnected) return onClose(false);
    const rect = anchor.el.getBoundingClientRect();
    const wanted = align === "end" ? rect.right - width : rect.left - 12;
    const left = Math.max(12, Math.min(wanted, window.innerWidth - width - 12));
    const height = el.offsetHeight;
    const below = rect.bottom + 4;
    const up = below + height > window.innerHeight - 12 && rect.top - 4 - height >= 12;
    el.style.left = `${left}px`;
    el.style.top = `${up ? rect.top - 4 - height : Math.max(12, Math.min(below, window.innerHeight - height - 12))}px`;
    el.style.transformOrigin = `${Math.round(rect.left + Math.min(rect.width, 48) / 2 - left)}px ${up ? "100%" : "0"}`;
    el.dataset.ready = "";
  }, [anchor, align, width, rows, onClose]);

  useEffect(() => {
    const el = ref.current;
    const inside = (target: EventTarget | null) => target instanceof Node && Boolean(el?.contains(target) || anchor.el.contains(target));
    const onDown = (event: PointerEvent) => {
      if (!inside(event.target)) onClose(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose(true);
    };
    const onScroll = (event: Event) => {
      if (!(event.target instanceof Node && el?.contains(event.target))) onClose(false);
    };
    const onResize = () => onClose(false);
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [anchor, onClose]);

  return (
    <div ref={ref} className="eq-pop" style={{ width }} data-kbd={anchor.kbd ? "" : undefined}>
      {children}
    </div>
  );
}

/** 이 값을 말하는 자료 전부 — Beds24 · 리스팅은 등록된 항목 이름까지 한 줄로, 참고 자료는 인용문을 아래에. */
function EvidenceLines({ t, evidence, also = [] }: { t: Copy; evidence: EquipmentEvidence; also?: EquipmentEvidence[] }) {
  return (
    <ul className="eq-pop__srcs">
      {[evidence, ...also].map((entry) => (
        <li key={`${entry.source}/${entry.listingId ?? entry.title}/${entry.quote}`}>
          <p className="eq-pop__src">
            <span className="eq-src" data-src={entry.source}>
              {entry.source === "beds24" ? t.menuSourceBeds24 : `${entry.source === "listing" ? t.menuSourceListing : t.menuSourceReference} · ${entry.title}`}
            </span>
          </p>
          {entry.quote ? <p className={entry.source === "reference" ? "eq-pop__quote" : "eq-pop__item"}>{entry.source === "reference" ? entry.quote : eqQuoteText(entry.quote)}</p> : null}
        </li>
      ))}
    </ul>
  );
}

function EqMenu({
  t,
  cell,
  title,
  canEdit,
  valueLabel,
  onPick,
  onClose,
}: {
  t: Copy;
  cell: EquipmentCell;
  title: string;
  canEdit: boolean;
  valueLabel: (value: EquipmentValue | null) => string;
  onPick: (value: EquipmentValue | null) => void;
  onClose: (refocus: boolean) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const items = list.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]");
    const target = [...(items ?? [])].find((item) => item.getAttribute("aria-checked") === "true") ?? items?.[0] ?? list.current;
    target?.focus({ preventScroll: true });
  }, []);
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Tab") return onClose(false);
    const items = [...(list.current?.querySelectorAll<HTMLElement>("[role=menuitemradio]") ?? [])];
    if (items.length === 0) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    const move = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    const to = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : move ? (at + move + items.length) % items.length : -1;
    if (to < 0) return;
    event.preventDefault();
    items[to]?.focus();
  };
  const values: Array<EquipmentValue | null> = ["present", "absent", null];
  return (
    <div ref={list} role={canEdit ? "menu" : "group"} aria-label={`${t.menuAria} — ${title}`} tabIndex={-1} onKeyDown={onKeyDown} className="eq-menu">
      <p className="eq-pop__title">{title}</p>
      {canEdit ? (
        values.map((value) => {
          const on = cell.value === value && (value === null || cell.origin !== null);
          return (
            <button key={value ?? "unknown"} type="button" role="menuitemradio" aria-checked={on} className="eq-menu__item" onClick={() => onPick(value)}>
              <span>{valueLabel(value)}</span>
              {on ? CHECK : null}
            </button>
          );
        })
      ) : (
        <p className="eq-pop__note">{t.menuReadOnly}</p>
      )}
      <div className="eq-pop__info">
        {cell.value === null ? (
          <p className="eq-pop__note">{t.menuUnknownNote}</p>
        ) : cell.origin === "ai" ? (
          <>
            <p className="eq-pop__note">{t.menuAiFilled}</p>
            {cell.evidence ? <EvidenceLines t={t} evidence={cell.evidence} also={cell.also} /> : null}
          </>
        ) : (
          <p className="eq-pop__note">{t.menuHumanSet}</p>
        )}
        {cell.conflict ? (
          <>
            <p className="eq-pop__note eq-pop__note--strong">{t.menuConflict.replace("{value}", valueLabel(cell.conflict.value))}</p>
            <EvidenceLines t={t} evidence={cell.conflict.evidence} also={cell.conflict.also} />
          </>
        ) : null}
      </div>
    </div>
  );
}

/** 자동 입력 — 주소 한 칸 · 파일 올리기 · 진행 상태 · 다시 입력. 표가 주인공이라 한두 줄로 둔다. */
function EqFill({
  t,
  grid,
  meta,
  block,
  onBlock,
  onMeta,
  onChanged,
  toasts,
}: {
  t: Copy;
  grid: GridOk;
  meta: RefMeta | null;
  block: "consent" | "ai_off" | null;
  onBlock: (error: string) => void;
  onMeta: () => Promise<{ usage: ReferenceUsage; limits: ReferenceLimits } | null>;
  onChanged: () => void;
  toasts: KbEquipmentToasts;
}) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState<"link" | "uploading" | "saving" | "run" | null>(null);
  const [notice, setNotice] = useState<"listing_unreadable" | "listing_not_linked" | "listing_mismatch" | "invalid_url" | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const disabled = block !== null || busy !== null;
  const status = grid.fill;

  const failed = (error: string) => {
    if (error === "consent_required" || error === "ai_disabled") onBlock(error);
    toasts.show(t.errors[eqErrorKey(error)], "error");
  };

  const submitLink = async () => {
    const value = url.trim();
    if (!value || disabled) return;
    setNotice(null);
    setBusy("link");
    const res = await addEquipmentLink({ url: value }).catch((): EquipmentLinkResult => FAILED);
    setBusy(null);
    if (res.ok) {
      setUrl("");
      toasts.show(res.kind === "listing" ? t.fillAddedListing : t.fillAddedReference);
      return onChanged();
    }
    // 주소 칸에서 고칠 수 있는 문제는 칸 아래에 앱 문구로(브라우저 기본 말풍선은 쓰지 않는다).
    if (res.error === "listing_unreadable" || res.error === "listing_not_linked" || res.error === "listing_mismatch" || res.error === "invalid_url") return setNotice(res.error);
    failed(res.error);
  };

  const upload = async (raw: File) => {
    setNotice(null);
    setBusy("uploading");
    const limits = meta ?? (await onMeta());
    if (!limits) {
      setBusy(null);
      return failed("failed");
    }
    const mime = refMimeOf(raw);
    const problem = refCheckFile({ mime, bytes: raw.size, usage: limits.usage, limits: limits.limits });
    if (problem || !mime) {
      setBusy(null);
      return failed(problem ?? "unsupported_type");
    }
    const res = await uploadReferenceFile({ raw, mime, usage: limits.usage, limits: limits.limits, onStep: setBusy });
    setBusy(null);
    if (!res.ok) return failed(res.error);
    toasts.show(t.fillAddedFile);
    void onMeta();
    onChanged();
  };

  const run = async (from: "sources" | "listings") => {
    if (disabled) return;
    setBusy("run");
    const res = await runEquipmentFill({ from }).catch((): EquipmentSimpleResult => FAILED);
    setBusy(null);
    if (!res.ok) return failed(res.error);
    onChanged();
  };

  const listings = grid.listings;
  const left = listings ? listings.total - listings.done - listings.mismatched : 0;
  const bySource = eqSourceCounts(grid.buildings).map(({ source, n }) => `${t.sources[source]} ${n}`).join(", ");
  const results = [
    status.filled > 0 ? `${fill(t.fillDone, { n: status.filled })}${bySource ? ` (${bySource})` : ""}` : "",
    status.conflicts > 0 ? fill(t.fillDoneConflicts, { n: status.conflicts }) : "",
    listings && listings.failed > 0 ? fill(t.fillListingsFailed, { n: listings.failed }) : "",
    listings && listings.mismatched > 0 ? fill(t.fillListingsMismatch, { n: listings.mismatched }) : "",
  ].filter(Boolean);
  const state =
    busy === "uploading" ? t.fillUploading
    : busy === "saving" ? t.fillReading
    : status.status === "running" && listings && listings.running > 0 && left > 0 ? fill(t.fillListingsRunning, { done: listings.done, total: listings.total })
    : busy === "run" || status.status === "running" ? t.fillRunning
    : status.capped ? t.fillCapped
    // 여러 리스팅 중 마지막 하나를 못 읽었다고 전체를 「실패」로 말하지 않는다 — 입력한 칸과 못 읽은 수를 같이 적는다.
    : status.status === "failed" && !(listings && listings.done > 0 && listings.failed > 0) ? t.fillFailed
    : status.status === "idle" ? ""
    : results.length > 0 ? results.join(" · ")
    : t.fillDoneNone;
  const runningNow = busy === "run" || status.status === "running";

  return (
    <section className="eq-fill" aria-label={t.fillTitle}>
      <p className="eq-fill__lead">
        <b>{t.fillTitle}</b>
        {block === "consent" ? t.fillNoConsent : block === "ai_off" ? t.fillAiOff : t.fillLead}
      </p>
      <div className="eq-fill__row">
        <form
          className="eq-fill__form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submitLink();
          }}
        >
          <input
            type="text"
            inputMode="url"
            autoCapitalize="off"
            aria-invalid={notice === "invalid_url" ? true : undefined}
            aria-describedby={notice ? "eq-fill-notice" : undefined}
            className="kb-search eq-fill__url"
            value={url}
            onChange={(event) => {
              setUrl(event.target.value);
              if (notice === "invalid_url") setNotice(null);
            }}
            placeholder={t.fillUrlPlaceholder}
            aria-label={t.fillUrlLabel}
            title={t.fillUrlLabel}
            disabled={block !== null}
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" className="gm-btn" disabled={disabled || !url.trim()}>
            {busy === "link" ? t.fillUrlSending : t.fillUrlSubmit}
          </button>
        </form>
        <button type="button" className="gm-btn" disabled={disabled} title={t.fillFileHint} onClick={() => fileInput.current?.click()}>
          {t.fillFile}
        </button>
        <input
          ref={fileInput}
          type="file"
          hidden
          aria-hidden="true"
          tabIndex={-1}
          accept={REF_FILE_ACCEPT}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void upload(file);
          }}
        />
        {listings && (left > 0 || listings.total === 0) && !runningNow ? (
          <button type="button" className="gm-btn" disabled={disabled} onClick={() => void run("listings")}>
            {listings.total === 0 ? t.fillListingsBeds24 : fill(listings.done > 0 ? t.fillListingsRest : t.fillListings, { n: left })}
          </button>
        ) : null}
        <span className="eq-fill__state" role="status" data-busy={runningNow || busy === "uploading" || busy === "saving" ? "" : undefined}>
          {state}
        </span>
        {runningNow ? null : (
          <button type="button" className="eq-text" disabled={disabled} onClick={() => void run("sources")}>
            {state === t.fillFailed ? t.fillRetry : t.fillAgain}
          </button>
        )}
      </div>
      {notice ? (
        <p id="eq-fill-notice" className="kb-sec__info" role="alert">
          {notice === "invalid_url" ? t.errors.invalid_url : notice === "listing_unreadable" ? t.fillListingUnreadable : (notice === "listing_mismatch" ? t.fillListingMismatch : t.fillListingNotLinked)}
        </p>
      ) : null}
    </section>
  );
}

/** 설비 추가 — 회사 기준 언어 이름(다른 언어는 선택) · 건물/객실 단위. 아래에 회사가 추가한 설비와 삭제. */
function EqAdd({
  t,
  locale,
  baseLang,
  languages,
  custom,
  presets,
  onToggle,
  onDone,
  onDelete,
}: {
  t: Copy;
  locale: Locale;
  baseLang: string;
  languages: readonly string[];
  custom: EquipmentKind[];
  presets: Array<{ kind: EquipmentKind; shown: boolean }>;
  onToggle: (kind: EquipmentKind, show: boolean) => Promise<boolean>;
  onDone: (ok: boolean, message: string, level: EquipmentLevel) => void;
  onDelete: (kind: EquipmentKind) => void;
}) {
  const langs = useMemo(() => orderedLanguages(baseLang, languages), [baseLang, languages]);
  const langName = useMemo(() => {
    const names = new Intl.DisplayNames([adminLocaleTag(locale)], { type: "language" });
    return (lang: string) => names.of(lang) ?? lang;
  }, [locale]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [level, setLevel] = useState<EquipmentLevel>("room");
  const [others, setOthers] = useState(false);
  const [saving, setSaving] = useState(false);
  const [missing, setMissing] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    first.current?.focus({ preventScroll: true });
  }, []);

  const submit = async () => {
    const name: Record<string, string> = {};
    for (const lang of langs) {
      const value = (names[lang] ?? "").trim();
      if (value) name[lang] = value;
    }
    if (!name[baseLang]) {
      setMissing(true);
      return first.current?.focus();
    }
    setSaving(true);
    const res = await createEquipmentKind({ level, name }).catch((): EquipmentSimpleResult => FAILED);
    setSaving(false);
    onDone(res.ok, res.ok ? t.added : t.errors[eqErrorKey(res.error)], level);
  };
  // 서버가 받을 때까지 그 줄만 잠근다 — 연달아 다른 항목을 눌러도 된다.
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = async (kind: EquipmentKind, show: boolean) => {
    setPending((now) => new Set(now).add(kind.key));
    await onToggle(kind, show);
    setPending((now) => new Set([...now].filter((key) => key !== kind.key)));
  };
  const byGroup = useMemo(() => {
    const order: EquipmentGroup[] = ["building", ...eqGroups(presets.map((entry) => entry.kind))];
    return order.map((group) => ({ group, rows: presets.filter((entry) => entry.kind.group === group) })).filter((entry) => entry.rows.length > 0);
  }, [presets]);

  return (
    <form
      className="eq-addform"
      role="dialog"
      aria-label={t.addKind}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <p className="eq-pop__title">{t.addTitle}</p>
      {(others ? langs : langs.slice(0, 1)).map((lang, i) => (
        <label className="eq-field" key={lang}>
          <span>{langs.length > 1 ? fill(t.addNameIn, { lang: langName(lang) }) : t.addName}</span>
          <input
            ref={i === 0 ? first : undefined}
            className="kb-search"
            value={names[lang] ?? ""}
            maxLength={40}
            placeholder={i === 0 ? t.addNamePlaceholder : undefined}
            aria-invalid={i === 0 && missing ? true : undefined}
            onChange={(event) => {
              setMissing(false);
              setNames((now) => ({ ...now, [lang]: event.target.value }));
            }}
          />
        </label>
      ))}
      {missing ? (
        <p className="kb-sec__line" data-tone="error" role="alert">
          {t.addNameRequired}
        </p>
      ) : null}
      {langs.length > 1 && !others ? (
        <button type="button" className="eq-text eq-text--start" onClick={() => setOthers(true)}>
          {t.addOtherLanguages}
        </button>
      ) : null}
      <fieldset className="eq-level">
        <legend>{t.addLevel}</legend>
        {(["room", "building"] as const).map((value) => (
          <label key={value}>
            <input type="radio" name="eq-level" checked={level === value} onChange={() => setLevel(value)} />
            {value === "room" ? t.addLevelRoom : t.addLevelBuilding}
          </label>
        ))}
      </fieldset>
      <button type="submit" className="gm-btn gm-btn--primary eq-addform__go" disabled={saving}>
        {saving ? t.addSaving : t.addSubmit}
      </button>
      {custom.length > 0 ? (
        <div className="eq-custom">
          <p className="kb-sec__label">{t.customTitle}</p>
          <ul>
            {custom.map((kind) => (
              <li key={kind.key}>
                <span>
                  {kind.name}
                  <small>{kind.level === "room" ? t.addLevelRoom : t.addLevelBuilding}</small>
                </span>
                <button type="button" className="eq-text kb-danger" aria-label={fill(t.deleteKind, { name: kind.name })} onClick={() => onDelete(kind)}>
                  {t.deleteConfirm}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="eq-custom eq-presets">
        <p className="kb-sec__label">{t.presetTitle}</p>
        <p className="eq-pop__note">{t.presetNote}</p>
        {byGroup.map(({ group, rows }) => (
          <fieldset key={group}>
            <legend>{t.groups[group]}</legend>
            {rows.map(({ kind, shown }) => (
              <label key={kind.key}>
                <input type="checkbox" checked={pending.has(kind.key) ? !shown : shown} disabled={pending.has(kind.key)} onChange={() => void toggle(kind, !shown)} />
                {kind.name}
              </label>
            ))}
          </fieldset>
        ))}
      </div>
    </form>
  );
}
