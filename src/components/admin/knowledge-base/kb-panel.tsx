"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import {
  assignRoomAccessCode,
  deleteRoomAccessCode,
  listRoomAccessCodes,
  revealRoomAccessCode,
  saveRoomAccessCode,
} from "@/actions/room-access-codes";
import {
  approveKnowledgeItem,
  createKnowledgeItem,
  deleteKnowledgeItem,
  endKnowledgeItem,
  getKnowledgeItem,
  updateKnowledgeItem,
} from "@/actions/knowledge-base";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { AdminDatePicker } from "@/components/admin/shared/admin-date-picker";
import { AdminDateRangePicker } from "@/components/admin/shared/admin-date-range-picker";
import { useAdminPanelA11y } from "@/components/admin/shared/use-admin-panel-a11y";
import { useRoomPlaceLabel } from "@/components/shared/building-names";
import type {
  AccessCodeBoard,
  AccessCodeKind,
  AccessCodeStatus,
  KbBuilding,
  KbCandidate,
  KbErrorKey,
  KbFailure,
  KbGrid,
  KbItemDetail,
  KbItemInput,
  KbItemSummary,
  KbScope,
} from "@/lib/ai/kb-types";
import { adminLocaleTag } from "@/lib/admin-export-meta";
import { haptic } from "@/lib/haptics";
import type { Dictionary, Locale } from "@/lib/i18n";
import { kbImportDay, knownKey } from "./kb-import-view";
import {
  KB_HEAVY_USAGE,
  ACCESS_CODE_INPUT_MAX,
  KB_TOPIC_ACCESS_KINDS,
  accessCodeInputError,
  accessEditKey,
  accessRowsFor,
  canMergeCandidates,
  candidateAnswer,
  dayBefore,
  isLive,
  kbDetailAfterSave,
  kbErrorKey,
  kbNeedsRefresh,
  orderedLanguages,
  shortDate,
  roomsWithKind,
  upsertAccessCode,
  type KbApproveRetry,
  kbPanelFoot,
} from "./kb-view";

type KbCopy = Dictionary["knowledgeBase"];

/** 꺼낸 비밀번호를 보여 두는 시간. */
const KB_REVEAL_MS = 10_000;

export type KbSharedLabels = Pick<
  Dictionary["admin"]["shared"],
  | "pickRange"
  | "datePrevMonth"
  | "dateNextMonth"
  | "dateThisMonth"
  | "dateReset"
  | "dateApply"
  | "datePickYear"
  | "datePickMonth"
  | "dateTypeStart"
  | "dateTypeEnd"
  | "dateToday"
>;

export type KbPanelTarget = { kind: "cell"; topicKey: string; buildingId: string | null } | { kind: "candidate"; ids: string[] };

type PanelProps = {
  target: KbPanelTarget;
  grid: KbGrid;
  candidates: KbCandidate[];
  leaving: string[];
  copy: KbCopy;
  shared: KbSharedLabels;
  locale: Locale;
  canWrite: boolean;
  canDelete: boolean;
  topicName: (key: string | null) => string;
  buildingName: (id: string | null) => string;
  pendingInCell: number;
  onClose: () => void;
  onOpenQueue: () => void;
  onApprove: (ids: string[], item: KbItemInput) => void;
  onDismiss: (ids: string[]) => void;
  /** 「자료가 맞음」 — 「자료와 다름」 후보만(가져온 글을 버리고 다시 묻지 않음). */
  onKeepApproved: (id: string) => void;
  /** 회사 시간대 — 지난 답장 날짜 표시용. 못 읽었으면 null(「—」). */
  timeZone: string | null;
  onNext: (id: string | null) => void;
  nextCandidateAfter: (ids: string[]) => string | null;
  onSaved: (message: string) => void;
  onError: (key: KbErrorKey) => void;
  /** 승인이 실패한 후보 — 고친 글 · 오류를 그대로 보여 준다. */
  retry: KbApproveRetry | null;
  /** 승인을 서버에 보내는 중 — 결정 버튼을 막는다(두 번 보내지 않게). */
  deciding: boolean;
  /** 다른 사람이 먼저 바꿨을 때 표 · 후보를 다시 받는다. */
  onRefresh: () => void;
};

export function KbPanel(props: PanelProps) {
  const { target, copy, onClose } = props;
  const [modalOpen, setModalOpen] = useState(false);
  const panelRef = useAdminPanelA11y<HTMLElement>(onClose, { disabled: modalOpen });
  const kicker = target.kind === "cell" ? props.buildingName(target.buildingId) : copy.viewQueue;
  const title =
    target.kind === "cell"
      ? props.topicName(target.topicKey)
      : props.topicName(props.candidates.find((c) => c.id === target.ids[0])?.topicKey ?? null);
  return (
    <aside className="panel kb-panel" ref={panelRef} role="dialog" tabIndex={-1} aria-label={`${kicker} · ${title}`}>
      <div className="panel__h">
        <div className="panel__top">
          <span className="panel__kicker">{kicker}</span>
          <button type="button" className="panel__x" aria-label={copy.panelClose} onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </div>
        <h2 className="kb-panel__title">{title}</h2>
      </div>
      {target.kind === "cell" ? (
        <CellPanel {...props} target={target} onModal={setModalOpen} />
      ) : (
        <CandidatePanel {...props} target={target} />
      )}
    </aside>
  );
}

function periodText(item: Pick<KbItemSummary, "validFrom" | "validUntil">, copy: KbCopy): string {
  if (item.validFrom && item.validUntil) {
    return copy.periodRange.replace("{from}", shortDate(item.validFrom)).replace("{to}", shortDate(item.validUntil));
  }
  if (item.validFrom) return copy.periodFrom.replace("{date}", shortDate(item.validFrom));
  if (item.validUntil) return copy.periodUntil.replace("{date}", shortDate(item.validUntil));
  return copy.periodAlways;
}

function langName(lang: string, locale: Locale): string {
  try {
    return new Intl.DisplayNames([adminLocaleTag(locale)], { type: "language" }).of(lang) ?? lang;
  } catch {
    return lang;
  }
}

type Mode = "view" | "edit" | "new" | "policy" | "end";

function CellPanel({
  target,
  grid,
  copy,
  shared,
  locale,
  canWrite,
  canDelete,
  pendingInCell,
  onOpenQueue,
  onSaved,
  onError,
  onRefresh,
  onClose,
  onModal,
}: PanelProps & { target: { kind: "cell"; topicKey: string; buildingId: string | null }; onModal: (open: boolean) => void }) {
  const topic = grid.topics.find((t) => t.key === target.topicKey);
  const scope: KbScope = target.buildingId ? "building" : "org";
  const cellItems = useMemo(
    () =>
      grid.items.filter(
        (i) =>
          i.topicKey === target.topicKey &&
          i.scope === scope &&
          (scope === "org" || i.buildingId === target.buildingId) &&
          i.state !== "archived" &&
          i.state !== "ended",
      ),
    [grid.items, target.topicKey, target.buildingId, scope],
  );
  const live = cellItems.find((i) => isLive(i)) ?? null;
  const scheduled = cellItems.filter((i) => i.status === "approved" && i.state === "scheduled");
  const drafts = cellItems.filter((i) => i.status === "draft");
  const orgLive = scope === "building" ? (grid.items.find((i) => i.topicKey === target.topicKey && i.scope === "org" && isLive(i)) ?? null) : null;
  const building = target.buildingId ? grid.buildings.find((b) => b.id === target.buildingId) : null;
  const roomItems = building
    ? grid.items.filter((i) => i.topicKey === target.topicKey && i.scope === "room" && i.buildingId === building.id && isLive(i))
    : [];
  const langs = orderedLanguages(grid.baseLang, grid.languages);

  const [mode, setMode] = useState<Mode>("view");
  const [detail, setDetail] = useState<KbItemDetail | null>(null);
  const [detailState, setDetailState] = useState<"idle" | "loading" | "error">(live ? "loading" : "idle");
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [range, setRange] = useState({ from: "", to: "" });
  const [endDate, setEndDate] = useState(grid.today);
  const [busy, setBusy] = useState(false);
  const [inlineError, setInlineError] = useState<KbFailure | null>(null);
  const [confirm, setConfirm] = useState<"heavy" | "delete" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const placeLabel = useRoomPlaceLabel();

  const [codesConfirm, setCodesConfirm] = useState(false);
  useEffect(() => onModal(confirm !== null || codesConfirm), [confirm, codesConfirm, onModal]);

  const liveId = live?.id ?? null;
  // 늦게 온 옛 응답이 새 상세를 덮지 않게 — 지금 답 id 로 받은 응답만 넣는다.
  const liveIdNow = useRef(liveId);
  useEffect(() => {
    liveIdNow.current = liveId;
  }, [liveId]);
  const applyDetail = useCallback((id: string, res: Awaited<ReturnType<typeof getKnowledgeItem>>) => {
    if (id !== liveIdNow.current) return;
    if (res.ok) {
      setDetail(res.item);
      setDetailState("idle");
    } else setDetailState("error");
  }, []);
  const loadDetail = (id: string) => void getKnowledgeItem(id).then((res) => applyDetail(id, res));
  useEffect(() => {
    if (!liveId) return;
    let alive = true;
    void getKnowledgeItem(liveId).then((res) => {
      if (alive) applyDetail(liveId, res);
    });
    return () => {
      alive = false;
    };
  }, [liveId, applyDetail]);

  const shown = detail;

  const startEdit = (force = false) => {
    if (!shown) return;
    if (!force && shown.usage30d >= KB_HEAVY_USAGE) {
      setConfirm("heavy");
      return;
    }
    setTexts(Object.fromEntries(shown.texts.filter((t) => !t.machineTranslated).map((t) => [t.lang, t.body])));
    setRange({ from: shown.validFrom ?? "", to: shown.validUntil ?? "" });
    setInlineError(null);
    setNotice(null);
    setMode("edit");
  };
  const startNew = () => {
    setTexts({});
    setRange({ from: "", to: "" });
    setInlineError(null);
    setMode("new");
  };
  const startPolicy = () => {
    setTexts({});
    setRange({ from: grid.today, to: "" });
    setInlineError(null);
    setMode("policy");
  };

  const filledTexts = () =>
    Object.entries(texts)
      .map(([lang, body]) => ({ lang, body: body.trim() }))
      .filter((t) => t.body.length > 0);

  const finish = (res: { ok: true; item: KbItemDetail; maskedSecrets: boolean } | KbFailure, message: string) => {
    setBusy(false);
    if (!res.ok) {
      // 다른 사람이 먼저 고침 — 지금 답을 다시 받아 보여 주고 다시 시작하게 한다(버전이 그대로면 계속 막힌다, 리뷰 4).
      if (res.error === "stale" && (mode === "edit" || mode === "end") && shown) {
        setInlineError(null);
        setMode("view");
        setNotice(copy.staleReloaded);
        loadDetail(shown.id);
        onRefresh();
        return;
      }
      setInlineError(res);
      if (kbNeedsRefresh(res.error)) onRefresh();
      onError(kbErrorKey(res.error));
      return;
    }
    // 미래 날짜 새 답(정책 바꿈)은 지금 답이 아니다 — 지금 답 자리에 넣지 않고 다시 받는다(리뷰 5).
    const next = kbDetailAfterSave(res.item.id, liveId);
    if (next === "set") setDetail(res.item);
    else if (next === "refetch" && liveId) loadDetail(liveId);
    setMode("view");
    setInlineError(null);
    setNotice(null);
    onSaved(res.maskedSecrets ? copy.toastMasked : message);
  };

  const save = async (replacesItemId?: string) => {
    const body = filledTexts();
    if (body.length === 0) {
      setInlineError({ ok: false, error: "invalid" });
      return;
    }
    setBusy(true);
    if (mode === "edit" && shown) {
      const res = await updateKnowledgeItem({
        id: shown.id,
        expectedVersion: shown.version,
        texts: body,
        validFrom: range.from || null,
        validUntil: range.to || null,
      });
      finish(res, copy.toastSaved);
      return;
    }
    const res = await createKnowledgeItem({
      topicKey: target.topicKey,
      scope,
      buildingId: target.buildingId,
      texts: body,
      validFrom: (mode === "policy" ? range.from || grid.today : range.from) || null,
      validUntil: range.to || null,
      replacesItemId: mode === "policy" ? (live?.id ?? null) : (replacesItemId ?? null),
    } satisfies KbItemInput);
    finish(res, mode === "policy" ? copy.toastItemApproved : copy.toastSaved);
  };

  const end = async () => {
    if (!shown) return;
    setBusy(true);
    const res = await endKnowledgeItem({ id: shown.id, endDate, expectedVersion: shown.version });
    finish(res, copy.toastEnded);
  };

  const approveDraft = async (id: string) => {
    setBusy(true);
    const res = await approveKnowledgeItem(id);
    finish(res, copy.toastItemApproved);
  };

  const remove = async () => {
    if (!shown) return;
    setBusy(true);
    const res = await deleteKnowledgeItem(shown.id);
    setBusy(false);
    setConfirm(null);
    if (!res.ok) {
      onError(kbErrorKey(res.error));
      return;
    }
    onSaved(copy.toastDeleted);
    onClose();
  };

  const rangeLabels = {
    prevMonth: shared.datePrevMonth,
    nextMonth: shared.dateNextMonth,
    thisMonth: shared.dateThisMonth,
    reset: shared.dateReset,
    apply: shared.dateApply,
    pickYear: shared.datePickYear,
    pickMonth: shared.datePickMonth,
    typeStart: shared.dateTypeStart,
    typeEnd: shared.dateTypeEnd,
  };

  const errorLine = inlineError ? (
    <p className="kb-sec__line" data-tone="error" role="alert">
      {copy.errors[kbErrorKey(inlineError.error)]}
      {inlineError.langs?.length ? ` (${inlineError.langs.map((l) => l.toUpperCase()).join(", ")})` : ""}
    </p>
  ) : null;

  const editor = (
    <>
      <div className="kb-sec">
        {langs.map((lang) => (
          <label key={lang} className="kb-sec">
            <span className="kb-sec__label">{langName(lang, locale)}</span>
            <textarea
              className="kb-text"
              value={texts[lang] ?? ""}
              placeholder={lang === grid.baseLang ? copy.bodyPlaceholder : copy.langTranslated.replace("{lang}", langName(grid.baseLang, locale))}
              onChange={(e) => setTexts((prev) => ({ ...prev, [lang]: e.target.value }))}
              maxLength={4000}
            />
          </label>
        ))}
        <p className="kb-sec__line">{copy.placeholderHint}</p>
      </div>
      <div className="kb-sec">
        <p className="kb-sec__label">{mode === "policy" ? `${copy.policyNew} · ${copy.periodLabel}` : copy.periodLabel}</p>
        <AdminDateRangePicker
          from={range.from}
          to={range.to}
          onChange={(from, to) => setRange({ from, to })}
          localeTag={adminLocaleTag(locale)}
          ariaLabel={copy.periodPick}
          labels={rangeLabels}
          emptyLabel={copy.periodAlways}
        />
      </div>
      {errorLine}
      {inlineError?.error === "conflict" && inlineError.conflictItemId && mode === "new" ? (
        <button type="button" className="gm-btn" disabled={busy} onClick={() => void save(inlineError.conflictItemId)}>
          {copy.conflictReplace}
        </button>
      ) : null}
    </>
  );

  let body: ReactNode;
  let foot: ReactNode = null;

  if (mode === "edit" || mode === "new") {
    body = editor;
    foot = (
      <>
        {mode === "edit" && canDelete ? (
          <button type="button" className="gm-btn kb-foot__left kb-danger" disabled={busy} onClick={() => setConfirm("delete")}>
            {copy.delete}
          </button>
        ) : null}
        <button type="button" className="gm-btn" disabled={busy} onClick={() => setMode("view")}>
          {copy.cancel}
        </button>
        <button type="button" className="gm-btn gm-btn--primary" disabled={busy} aria-busy={busy} onClick={() => void save()}>
          {copy.save}
        </button>
      </>
    );
  } else if (mode === "policy" && shown) {
    body = (
      <>
        <p className="kb-sec__info">{copy.policyInfo}</p>
        <div className="kb-sec">
          <p className="kb-sec__label">{copy.policyNow}</p>
          <p className="kb-lang__body">{shown.texts.find((t) => t.lang === grid.baseLang)?.body ?? shown.texts[0]?.body ?? ""}</p>
          <p className="kb-sec__line">{copy.policyEnds.replace("{date}", shortDate(dayBefore(range.from || grid.today)))}</p>
        </div>
        <div className="kb-sec">
          <p className="kb-sec__label">
            {copy.policyNew} · {copy.policyNewHint}
          </p>
        </div>
        {editor}
      </>
    );
    foot = (
      <>
        <button type="button" className="gm-btn" disabled={busy} onClick={() => setMode("view")}>
          {copy.cancel}
        </button>
        <button type="button" className="gm-btn gm-btn--primary" disabled={busy} aria-busy={busy} onClick={() => void save()}>
          {copy.policyApprove}
        </button>
      </>
    );
  } else if (mode === "end" && shown) {
    body = (
      <div className="kb-sec">
        <p className="kb-sec__label">{copy.endDate}</p>
        <AdminDatePicker
          value={endDate}
          onChange={setEndDate}
          min={shown.validFrom ?? undefined}
          localeTag={adminLocaleTag(locale)}
          ariaLabel={copy.endDate}
          labels={{ prevMonth: shared.datePrevMonth, nextMonth: shared.dateNextMonth, today: shared.dateToday }}
        />
        {errorLine}
      </div>
    );
    foot = (
      <>
        <button type="button" className="gm-btn" disabled={busy} onClick={() => setMode("view")}>
          {copy.cancel}
        </button>
        <button type="button" className="gm-btn gm-btn--primary" disabled={busy || !endDate} aria-busy={busy} onClick={() => void end()}>
          {copy.end}
        </button>
      </>
    );
  } else {
    body = (
      <>
        {notice ? (
          <p className="kb-sec__info" role="status">
            {notice}
          </p>
        ) : null}
        {topic?.neverAuto ? <p className="kb-sec__info">{copy.tone.human} · {copy.legendHuman}</p> : null}
        {live ? (
          <div className="kb-sec">
            <p className="kb-sec__label">
              {copy.current} · {periodText(shown ?? live, copy)}
            </p>
            {detailState === "loading" ? <p className="kb-sec__line">{copy.loading}</p> : null}
            {detailState === "error" ? (
              <p className="kb-sec__line" data-tone="error">
                {copy.errorTitle}
              </p>
            ) : null}
            {shown ? (
              <div>
                {langs.map((lang) => {
                  const text = shown.texts.find((t) => t.lang === lang);
                  return (
                    <div className="kb-lang" key={lang}>
                      <span className="kb-lang__head">
                        <b>{langName(lang, locale)}</b>
                        {text?.machineTranslated ? copy.langMachine : null}
                        {!text ? copy.langTranslated.replace("{lang}", langName(grid.baseLang, locale)) : null}
                      </span>
                      {text ? <p className="kb-lang__body">{text.body}</p> : null}
                    </div>
                  );
                })}
              </div>
            ) : null}
            <p className="kb-sec__line">
              {(shown ?? live).usage30d > 0 ? copy.usage.replace("{n}", String((shown ?? live).usage30d)) : copy.usageNone}
            </p>
          </div>
        ) : (
          <div className="kb-sec">
            <p className="kb-sec__line">{orgLive ? copy.commonUsed : copy.noAnswer}</p>
          </div>
        )}
        {scheduled.map((item) => (
          <p className="kb-sec__line" key={item.id}>
            {copy.scheduled.replace("{date}", item.validFrom ? shortDate(item.validFrom) : "")}
          </p>
        ))}
        {drafts.map((item) => (
          <div className="kb-sec" key={item.id}>
            <p className="kb-sec__line">{copy.draftLine}</p>
            {canWrite ? (
              <button type="button" className="gm-btn" disabled={busy} onClick={() => void approveDraft(item.id)}>
                {copy.approve}
              </button>
            ) : null}
          </div>
        ))}
        {building && roomItems.length > 0 ? (
          <div className="kb-sec">
            <p className="kb-sec__label">{copy.roomAnswers}</p>
            <ul className="kb-rooms">
              {building.rooms
                .filter((r) => roomItems.some((i) => i.roomId === r.id))
                .map((room) => (
                  <li key={room.id}>
                    <span>{placeLabel(room.label)}</span>
                    <span>{copy.tone.approved}</span>
                  </li>
                ))}
            </ul>
          </div>
        ) : null}
        {building && KB_TOPIC_ACCESS_KINDS[target.topicKey] ? <RoomCodes topicKey={target.topicKey} building={building} copy={copy} onSaved={onSaved} onConfirm={setCodesConfirm} /> : null}
        {pendingInCell > 0 ? (
          <div className="kb-sec">
            <p className="kb-sec__line">{copy.pendingLine.replace("{n}", String(pendingInCell))}</p>
            <div>
              <button type="button" className="gm-btn" onClick={onOpenQueue}>
                {copy.openQueue}
              </button>
            </div>
          </div>
        ) : null}
      </>
    );
    // 승인된 칸의 패널은 「기간 끝내기 · 고치기」만(시안 r-approved). 자동 금지 주제도 답은 고칠 수 있다(`kbPanelFoot`).
    const footKind = kbPanelFoot({ canWrite, hasLive: Boolean(live) });
    if (footKind !== "none") {
      foot = footKind === "edit" ? (
        <>
          <button type="button" className="gm-btn" disabled={!shown} onClick={() => setMode("end")}>
            {copy.end}
          </button>
          <button type="button" className="gm-btn gm-btn--primary" disabled={!shown} onClick={() => startEdit()}>
            {copy.edit}
          </button>
        </>
      ) : (
        <button type="button" className="gm-btn gm-btn--primary" onClick={startNew}>
          {copy.write}
        </button>
      );
    }
  }

  return (
    <>
      <div className="panel__body">{body}</div>
      {foot ? <div className="panel__foot">{foot}</div> : null}
      {confirm === "heavy" && shown ? (
        <KbConfirm
          title={copy.heavyTitle}
          body={copy.heavyBody.replace("{n}", String(shown.usage30d))}
          onClose={() => setConfirm(null)}
          actions={[
            { label: copy.cancel, onClick: () => setConfirm(null) },
            {
              label: copy.heavyAdd,
              onClick: () => {
                setConfirm(null);
                startPolicy();
              },
            },
            {
              label: copy.heavyEdit,
              primary: true,
              onClick: () => {
                setConfirm(null);
                startEdit(true);
              },
            },
          ]}
        />
      ) : null}
      {confirm === "delete" ? (
        <KbConfirm
          title={copy.deleteTitle}
          body={copy.deleteBody}
          onClose={() => setConfirm(null)}
          actions={[
            { label: copy.cancel, onClick: () => setConfirm(null) },
            { label: copy.delete, danger: true, disabled: busy, onClick: () => void remove() },
          ]}
        />
      ) : null}
    </>
  );
}

/**
 * 가운데 확인 창 — 공용 `.modal` 모양. 첫 초점은 맨 앞(취소) 버튼 — Enter 한 번에 되돌리기 어려운 일이 일어나지 않게.
 * 포커스 가두기 · 닫힐 때 연 곳으로 복귀 · 뒤 화면 스크롤 잠금은 공용 `useAdminPanelA11y` 그대로.
 */
export function KbConfirm({
  title,
  body,
  actions,
  onClose,
}: {
  title: string;
  body: string;
  actions: { label: string; onClick: () => void; primary?: boolean; danger?: boolean; disabled?: boolean }[];
  onClose: () => void;
}) {
  const [shown, setShown] = useState(false);
  // Esc 는 아래에서 직접 받는다(뒤에 열린 패널까지 함께 닫히지 않게 전파를 막아야 해서).
  const dialogRef = useAdminPanelA11y<HTMLDivElement>(onClose, { trapFocus: true, disabled: true });
  useEffect(() => {
    // 공용 훅이 창에 포커스를 둔 다음 프레임에 맨 앞 버튼으로(autoFocus 를 쓰면 훅이 「돌아갈 곳」을 이 버튼으로 잘못 기억한다).
    const raf = requestAnimationFrame(() => {
      setShown(true);
      dialogRef.current?.querySelector<HTMLElement>(".modal__foot button:not([disabled])")?.focus({ preventScroll: true });
    });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onClose, dialogRef]);
  return (
    <>
      <div className={`modal-scrim${shown ? " on" : ""}`} onClick={onClose} />
      <div ref={dialogRef} tabIndex={-1} className={`modal gm-root${shown ? " on" : ""}`} role="alertdialog" aria-modal="true" aria-label={title}>
        <div className="modal__h">
          <h2 className="modal__t">{title}</h2>
        </div>
        <div className="modal__body">
          <p className="kb-sec__line">{body}</p>
        </div>
        <div className="modal__foot" style={{ justifyContent: "flex-end" }}>
          {actions.map((a) => (
            <button
              key={a.label}
              type="button"
              disabled={a.disabled}
              className={`gm-btn gm-btn--lg${a.primary ? " gm-btn--primary" : ""}${a.danger ? " kb-danger" : ""}`}
              onClick={a.onClick}
            >
              {a.label}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}

/** 「확인 필요」 줄이 접히는 시간 — globals.css `.row-collapse` 와 같은 길이. */
const KB_ROW_LEAVE_MS = 260;

type CodeEdit = { key: string; roomId: string | null; kind: AccessCodeKind; label: string };

/**
 * 방 비밀번호 줄(결정 11) — 있음/없음 + 끝 2자리만. 관리 권한(`canManage` — manage 또는 property_info.edit, 매니저 포함)만 보기 · 넣기/바꾸기 · 지우기 · 「확인 필요」 방 고르기.
 * 「보기」 값은 상태에 잠깐만(10초), 넣은 값은 저장 뒤 입력칸을 비워 다시 보이지 않는다. 지원 보기는 읽기만.
 */
function RoomCodes({
  topicKey,
  building,
  copy,
  onSaved,
  onConfirm,
}: {
  topicKey: string;
  building: KbBuilding;
  copy: KbCopy;
  onSaved: (message: string) => void;
  onConfirm: (open: boolean) => void;
}) {
  const [board, setBoard] = useState<AccessCodeBoard | null>(null);
  const [failed, setFailed] = useState(false);
  const [revealed, setRevealed] = useState<{ id: string; value: string } | null>(null);
  // 「보기」와 쓰기(저장 · 방 고르기 · 지우기)는 따로 — 보기가 끝나도 진행 중인 저장 버튼이 다시 켜지지 않게.
  const [revealing, setRevealing] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<CodeEdit | null>(null);
  const [draft, setDraft] = useState("");
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [leaving, setLeaving] = useState<string[]>([]);
  const [removing, setRemoving] = useState<{ id: string; label: string } | null>(null);
  const placeLabel = useRoomPlaceLabel();
  const hintId = useId();

  const reload = useCallback(() => {
    void listRoomAccessCodes()
      .then((res) => {
        if (res.ok) setBoard(res.board);
        else setFailed(true);
      })
      .catch(() => setFailed(true));
  }, []);

  useEffect(() => {
    let alive = true;
    void listRoomAccessCodes()
      .then((res) => {
        if (!alive) return;
        if (res.ok) setBoard(res.board);
        else setFailed(true);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!revealed) return;
    const timer = window.setTimeout(() => setRevealed(null), KB_REVEAL_MS);
    return () => window.clearTimeout(timer);
  }, [revealed]);

  useEffect(() => onConfirm(removing !== null), [removing, onConfirm]);
  useEffect(() => () => onConfirm(false), [onConfirm]);

  if (failed) {
    return (
      <div className="kb-sec">
        <p className="kb-sec__label">{copy.roomSecret}</p>
        <p className="kb-sec__line" data-tone="error">
          {copy.roomSecretLoadFailed}
        </p>
      </div>
    );
  }
  if (!board) return null;
  const canEdit = board.canManage && !board.supportView;
  const { rows, review } = accessRowsFor(topicKey, building, board.codes, { withEmptyShared: canEdit });
  if (rows.length === 0 && review.length === 0) return null;
  const many = (KB_TOPIC_ACCESS_KINDS[topicKey]?.length ?? 0) > 1;
  const roomName = (roomId: string) => placeLabel(building.rooms.find((r) => r.id === roomId)?.label ?? "");

  // 액션이 던지면(네트워크 끊김) 일반 실패로 — 버튼이 막힌 채 남지 않게.
  const threw = (): KbFailure => ({ ok: false, error: "failed" });

  const fail = (key: KbErrorKey) => {
    if (key === "stale" || key === "not_found") {
      setError(copy.roomSecretStale);
      reload();
      return;
    }
    setError(key === "conflict" ? copy.roomSecretConflict : key === "invalid" ? copy.roomSecretInvalid : copy.errors[key]);
  };

  // 줄을 접은 뒤 목록에서 빼거나 바꾼다(확인 필요 줄 — 방 고르기 · 지우기).
  const collapse = (id: string, apply: (codes: AccessCodeStatus[]) => AccessCodeStatus[]) => {
    setLeaving((prev) => [...prev, id]);
    window.setTimeout(() => {
      setBoard((b) => (b ? { ...b, codes: apply(b.codes) } : b));
      setLeaving((prev) => prev.filter((x) => x !== id));
    }, KB_ROW_LEAVE_MS);
  };

  const reveal = async (id: string) => {
    setRevealing(id);
    setError(null);
    const res = await revealRoomAccessCode(id).catch(threw);
    setRevealing(null);
    if (res.ok) setRevealed({ id: res.id, value: res.value });
    else fail(kbErrorKey(res.error));
  };

  const startEdit = (edit: CodeEdit) => {
    setEditing(edit);
    setDraft("");
    setError(null);
  };
  const cancelEdit = () => {
    setEditing(null);
    setDraft("");
    setError(null);
  };

  const save = async () => {
    if (!editing || busy) return;
    if (accessCodeInputError(draft)) {
      setError(copy.roomSecretInvalid);
      return;
    }
    setBusy(editing.key);
    setError(null);
    const res = await saveRoomAccessCode({ buildingId: building.id, roomId: editing.roomId, kind: editing.kind, value: draft }).catch(threw);
    setBusy(null);
    if (!res.ok) {
      fail(kbErrorKey(res.error));
      return;
    }
    setDraft("");
    setEditing(null);
    setRevealed((r) => (r?.id === res.code.id ? null : r));
    setBoard((b) => (b ? { ...b, codes: upsertAccessCode(b.codes, res.code) } : b));
    onSaved(copy.roomSecretSaved);
  };

  const assign = async (id: string) => {
    const roomId = picks[id];
    if (!roomId || busy) return;
    setBusy(id);
    setError(null);
    const res = await assignRoomAccessCode({ id, roomId }).catch(threw);
    setBusy(null);
    if (!res.ok) {
      fail(kbErrorKey(res.error));
      return;
    }
    setRevealed((r) => (r?.id === id ? null : r));
    collapse(id, (codes) => upsertAccessCode(codes, res.code));
    onSaved(copy.roomSecretAssigned);
  };

  const remove = async () => {
    if (!removing || busy) return;
    const { id } = removing;
    setBusy(id);
    setError(null);
    const res = await deleteRoomAccessCode(id).catch(threw);
    setBusy(null);
    setRemoving(null);
    if (!res.ok) {
      fail(kbErrorKey(res.error));
      return;
    }
    setRevealed((r) => (r?.id === id ? null : r));
    const deleted = board.codes.find((c) => c.id === id);
    if (editing && deleted && accessEditKey(deleted) === editing.key) cancelEdit();
    collapse(id, (codes) => codes.filter((c) => c.id !== id));
    onSaved(copy.roomSecretDeleted);
  };

  const status = (code: AccessCodeStatus | null) => {
    if (!code) return copy.roomSecretUnset;
    if (revealed?.id === code.id) return <code className="kb-code__value">{revealed.value}</code>;
    return code.last2 ? copy.roomSecretSet.replace("{last2}", code.last2) : copy.roomSecretSetShort;
  };

  const revealButton = (code: AccessCodeStatus) => (
    <button
      type="button"
      className="kb-code__btn"
      disabled={revealing === code.id}
      aria-busy={revealing === code.id}
      onClick={() => (revealed?.id === code.id ? setRevealed(null) : void reveal(code.id))}
    >
      {revealed?.id === code.id ? copy.roomSecretHide : copy.roomSecretReveal}
    </button>
  );

  const deleteButton = (code: AccessCodeStatus, label: string) => (
    <button type="button" className="kb-code__btn kb-danger" disabled={busy !== null} onClick={() => setRemoving({ id: code.id, label })}>
      {copy.roomSecretDelete}
    </button>
  );

  const editor = (edit: CodeEdit) => (
    <form
      className="kb-acc__edit"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="kb-acc__fields">
        <input
          className="kb-acc__input"
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.stopPropagation();
            cancelEdit();
          }}
          maxLength={ACCESS_CODE_INPUT_MAX}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          data-1p-ignore=""
          data-lpignore="true"
          autoFocus
          aria-label={copy.roomSecretInputLabel.replace("{label}", edit.label)}
          aria-describedby={hintId}
          aria-invalid={error !== null}
        />
        <button type="button" className="gm-btn" onClick={cancelEdit}>
          {copy.roomSecretCancel}
        </button>
        <button type="submit" className="gm-btn gm-btn--primary" disabled={busy !== null || draft.trim().length === 0} aria-busy={busy === edit.key}>
          {copy.roomSecretSave}
        </button>
      </div>
      <p className="kb-acc__hint" id={hintId}>
        {copy.roomSecretInputHint}
      </p>
    </form>
  );

  return (
    <div className="kb-sec">
      <p className="kb-sec__label">{copy.roomSecret}</p>
      <ul className="kb-acc">
        {rows.map((row) => {
          const place = row.roomId ? roomName(row.roomId) : copy.roomSecretShared;
          const label = many ? `${place} · ${copy.roomSecretKind[row.kind]}` : place;
          const key = `${row.roomId ?? "shared"}-${row.kind}`;
          const code = row.code;
          const open = editing?.key === key;
          return (
            <li key={key} data-open={open ? "" : undefined}>
              <div className="kb-acc__row">
                <span className="kb-acc__label">
                  {many ? `${place} · ` : place}
                  {many ? <span className="kb-acc__kind">{copy.roomSecretKind[row.kind]}</span> : null}
                </span>
                <span className="kb-code">
                  <span className="kb-acc__state">{status(code)}</span>
                  {code && canEdit ? revealButton(code) : null}
                  {canEdit && !open ? (
                    <button
                      type="button"
                      className="kb-code__btn"
                      disabled={busy !== null}
                      onClick={() => startEdit({ key, roomId: row.roomId, kind: row.kind, label })}
                    >
                      {code ? copy.roomSecretChange : copy.roomSecretAdd}
                    </button>
                  ) : null}
                  {code && canEdit ? deleteButton(code, label) : null}
                </span>
              </div>
              {open ? editor(editing) : null}
            </li>
          );
        })}
      </ul>
      {review.length > 0 ? (
        <>
          <p className="kb-sec__label">{`${copy.roomSecretReview} · ${review.length}`}</p>
          {canEdit ? (
            <ul className="kb-acc">
              {review.map((code) => {
                const kindLabel = copy.roomSecretKind[code.kind];
                const from = code.sourceLabel ? copy.roomSecretReviewFrom.replace("{label}", placeLabel(code.sourceLabel)) : null;
                const label = from ? `${from} · ${kindLabel}` : kindLabel;
                const taken = roomsWithKind(board.codes, building.id, code.kind);
                const options = building.rooms.filter((r) => !taken.has(r.id)).map((r) => ({ value: r.id, label: roomName(r.id) }));
                return (
                  <li key={code.id} className="row-collapse" data-leaving={leaving.includes(code.id) ? "" : undefined}>
                    <div>
                      <div className="kb-acc__row">
                        <span className="kb-acc__label" title={label}>
                          {from ? `${from} · ` : null}
                          <span className="kb-acc__kind">{kindLabel}</span>
                        </span>
                        <span className="kb-code">
                          <span className="kb-acc__state">{status(code)}</span>
                          {revealButton(code)}
                          {deleteButton(code, label)}
                        </span>
                      </div>
                      <div className="kb-acc__fields kb-acc__pick">
                        {options.length > 0 ? (
                          <>
                            <AdmDropdown
                              size="sm"
                              ariaLabel={`${copy.roomSecretPickRoom} · ${label}`}
                              placeholder={copy.roomSecretPickRoom}
                              value={picks[code.id] ?? ""}
                              onChange={(roomId) => setPicks((prev) => ({ ...prev, [code.id]: roomId }))}
                              options={options}
                              disabled={busy !== null}
                            />
                            <button
                              type="button"
                              className="gm-btn gm-btn--primary"
                              disabled={busy !== null || !picks[code.id]}
                              aria-busy={busy === code.id}
                              onClick={() => void assign(code.id)}
                            >
                              {copy.roomSecretAssign}
                            </button>
                          </>
                        ) : (
                          <span className="kb-acc__hint">{copy.roomSecretNoRoomFree}</span>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : null}
          <p className="kb-sec__line">{copy.roomSecretReviewHint}</p>
        </>
      ) : null}
      {error ? (
        <p className="kb-sec__line" data-tone="error" role="alert">
          {error}
        </p>
      ) : null}
      <p className="kb-sec__line">{copy.roomSecretNote}</p>
      {removing ? (
        <KbConfirm
          title={copy.roomSecretDeleteTitle}
          body={copy.roomSecretDeleteBody.replace("{label}", removing.label)}
          onClose={() => setRemoving(null)}
          actions={[
            { label: copy.roomSecretCancel, onClick: () => setRemoving(null) },
            { label: copy.roomSecretDelete, danger: true, disabled: busy !== null, onClick: () => void remove() },
          ]}
        />
      ) : null}
    </div>
  );
}

function CandidatePanel({
  target,
  grid,
  candidates,
  leaving,
  copy,
  locale,
  timeZone,
  canWrite,
  topicName,
  buildingName,
  onApprove,
  onDismiss,
  onKeepApproved,
  onNext,
  nextCandidateAfter,
  onRefresh,
  retry,
  deciding,
}: PanelProps & { target: { kind: "candidate"; ids: string[] } }) {
  const found = target.ids
    .map((id) => candidates.find((c) => c.id === id))
    .filter((c): c is KbCandidate => Boolean(c) && !leaving.includes(c!.id));
  // 합칠 수 없는 묶음(Beds24 숙소 글 · 「자료와 다름」 포함)은 첫 후보 하나만 다룬다.
  const chosen = found.length > 1 && !canMergeCandidates(found) ? found.slice(0, 1) : found;
  const head = chosen[0] ?? null;
  // 「자료와 다름」 — 비교할 지금 승인 자료(표 요약). 승인하면 이 항목을 바꾼다(replacesItemId).
  const differs = head?.differsFromItemId ? (grid.items.find((i) => i.id === head.differsFromItemId) ?? null) : null;
  // Beds24 숙소 글은 언어별 글을 모두 승인한다(하나만 골라 다른 언어를 버리지 않게).
  const multiLang = chosen.length === 1 && head?.importDraft?.kind === "beds24_text" && Object.keys(head.bodies).length > 0;
  const initialTexts = (): Record<string, string> => {
    if (retry?.texts?.length) return Object.fromEntries(retry.texts.map((t) => [t.lang, t.body]));
    if (!head) return {};
    return multiLang ? { ...head.bodies } : { [grid.baseLang]: retry?.answer ?? candidateAnswer(head, grid.baseLang) };
  };
  // 승인이 실패해 다시 열렸으면 그때 고른 주제 · 범위 · 고친 글로 시작한다(리뷰 3).
  const [topicKey, setTopicKey] = useState(retry?.topicKey ?? differs?.topicKey ?? head?.topicKey ?? "");
  const scopes: KbScope[] = differs
    ? [differs.scope]
    : head?.roomId
      ? ["room", "building", "org"]
      : head?.buildingId
        ? ["building", "org"]
        : ["org"];
  const [scope, setScope] = useState<KbScope>(retry && scopes.includes(retry.scope) ? retry.scope : scopes[0]);
  const [editing, setEditing] = useState(Boolean(retry));
  const [texts, setTexts] = useState<Record<string, string>>(initialTexts);
  const placeLabel = useRoomPlaceLabel();
  const localeTag = adminLocaleTag(locale);

  // 다른 사람이 먼저 승인 · 버림(시안 r-race) — 목록에서 사라진 후보.
  if (!head || found.length !== target.ids.length) {
    const next = nextCandidateAfter(target.ids);
    return (
      <>
        <div className="panel__body">
          <p className="kb-sec__info">{copy.race}</p>
        </div>
        {next ? (
          <div className="panel__foot">
            <button type="button" className="gm-btn gm-btn--primary" onClick={() => onNext(next)}>
              {copy.nextCandidate}
            </button>
          </div>
        ) : null}
      </>
    );
  }

  const buildingId = scope === "org" ? null : (differs?.buildingId ?? head.buildingId);
  const roomId = scope === "room" ? (differs?.roomId ?? head.roomId) : null;
  const replaces = differs
    ? differs
    : (grid.items.find(
        (i) =>
          i.topicKey === topicKey &&
          i.scope === scope &&
          i.audience === "booked" &&
          (scope === "org" || i.buildingId === buildingId) &&
          (scope !== "room" || i.roomId === roomId) &&
          isLive(i),
      ) ?? null);
  const langOrder = orderedLanguages(grid.baseLang, Object.keys(texts)).filter((l) => l in texts);
  const filled = langOrder.map((lang) => ({ lang, body: (texts[lang] ?? "").trim() })).filter((t) => t.body.length > 0);
  // 언어별 글을 모두 승인하는 후보는 빈 언어가 있으면 막는다(말없이 그 언어를 빼지 않게).
  const emptyLang = multiLang && filled.length < langOrder.length;
  const ready = Boolean(topicKey) && filled.length > 0 && !emptyLang;
  const rawRoomLabel = head.roomId ? grid.buildings.flatMap((b) => b.rooms).find((r) => r.id === head.roomId)?.label : null;
  const roomLabel = rawRoomLabel ? placeLabel(rawRoomLabel) : null;
  const failure = retry?.failure ?? null;
  const draft = head.importDraft ?? null;
  const fieldKey = draft?.kind === "beds24_text" ? knownKey(draft.field, copy.importFields) : null;

  const approve = (replacesItemId?: string) => {
    if (!ready || deciding) return;
    haptic("light");
    onApprove(
      chosen.map((c) => c.id),
      {
        topicKey,
        scope,
        buildingId,
        roomId,
        ...(differs ? { audience: differs.audience } : {}),
        texts: filled,
        replacesItemId: replacesItemId ?? replaces?.id ?? null,
      },
    );
  };

  const scopeLabel = (s: KbScope) => (s === "room" ? copy.scopeRoom : s === "building" ? copy.scopeBuilding : copy.scopeOrg);
  const resetTexts = () => {
    setEditing(false);
    setTexts(multiLang ? { ...head.bodies } : { [grid.baseLang]: candidateAnswer(head, grid.baseLang) });
  };

  return (
    <>
      <div className="panel__body">
        <p className="kb-sec__line">
          {[
            buildingName(head.buildingId),
            roomLabel,
            draft?.kind === "beds24_text" ? (fieldKey ? copy.importFields[fieldKey] : copy.importFieldUnknown) : null,
            draft?.kind === "past_reply" && draft.count > 1 ? copy.importSimilar.replace("{n}", String(draft.count)) : null,
            draft?.kind === "past_reply" && draft.latestAt ? copy.importLatest.replace("{date}", kbImportDay(draft.latestAt, localeTag, timeZone)) : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {differs ? (
          <p className="kb-sec__info">
            <b className="kb-cand__diff">{copy.differsBadge}</b> {copy.differsNote}
          </p>
        ) : head.differsFromItemId ? (
          <div className="kb-sec__info" role="status">
            <p className="kb-sec__line">{copy.differsMissing}</p>
            <button type="button" className="kb-code__btn" onClick={onRefresh}>
              {copy.differsRefresh}
            </button>
          </div>
        ) : null}
        {differs ? <DiffersCurrent itemId={differs.id} copy={copy} locale={locale} langs={orderedLanguages(grid.baseLang, Object.keys(texts))} /> : null}
        {chosen.map((c) =>
          c.question ? (
            <div className="kb-sec" key={`q-${c.id}`}>
              <p className="kb-sec__label">{copy.question}</p>
              <p className="kb-sec__line">{c.question}</p>
            </div>
          ) : null,
        )}
        <div className="kb-sec">
          <p className="kb-sec__label">{differs ? copy.differsImported : copy.answer}</p>
          {multiLang ? (
            langOrder.map((lang) => (
              <div className="kb-lang" key={lang}>
                <span className="kb-lang__head">
                  <b>{langName(lang, locale)}</b>
                </span>
                {editing ? (
                  <textarea
                    className="kb-text"
                    aria-label={`${copy.answer} · ${langName(lang, locale)}`}
                    value={texts[lang] ?? ""}
                    onChange={(e) => setTexts((prev) => ({ ...prev, [lang]: e.target.value }))}
                    maxLength={4000}
                  />
                ) : (
                  <p className="kb-lang__body">{texts[lang]}</p>
                )}
              </div>
            ))
          ) : editing ? (
            <textarea
              className="kb-text"
              value={texts[grid.baseLang] ?? ""}
              onChange={(e) => setTexts({ [grid.baseLang]: e.target.value })}
              maxLength={4000}
              autoFocus
            />
          ) : (
            <p className="kb-lang__body">{texts[grid.baseLang]}</p>
          )}
          {chosen.length > 1
            ? chosen.slice(1).map((c) => (
                <p className="kb-sec__line" key={`a-${c.id}`}>
                  {candidateAnswer(c, grid.baseLang)}
                </p>
              ))
            : null}
          {editing ? <p className="kb-sec__line">{copy.placeholderHint}</p> : null}
          {emptyLang ? (
            <p className="kb-sec__line" role="status">
              {copy.emptyLangNote}
            </p>
          ) : null}
        </div>
        {failure ? (
          <div className="kb-sec" role="alert">
            <p className="kb-sec__label">{copy.approveFailed}</p>
            <p className="kb-sec__line" data-tone="error">
              {copy.errors[kbErrorKey(failure.error)]}
              {failure.langs?.length ? ` (${failure.langs.map((l) => l.toUpperCase()).join(", ")})` : ""}
            </p>
            {failure.error === "conflict" && failure.conflictItemId && canWrite ? (
              <div>
                <button type="button" className="gm-btn" disabled={!ready || deciding} onClick={() => approve(failure.conflictItemId)}>
                  {copy.conflictReplace}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
        {canWrite && !differs ? (
          <>
            <div className="kb-sec">
              <p className="kb-sec__label">{copy.pickTopic}</p>
              <AdmDropdown
                size="sm"
                ariaLabel={copy.pickTopic}
                value={topicKey}
                onChange={setTopicKey}
                placeholder={copy.unknownTopic}
                options={grid.topics.map((t) => ({ value: t.key, label: topicName(t.key) }))}
              />
            </div>
            {scopes.length > 1 ? (
              <fieldset className="kb-sec" style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className="kb-sec__label">{copy.pickScope}</legend>
                <div className="kb-radio">
                  {scopes.map((s) => (
                    <label key={s}>
                      <input type="radio" name="kb-scope" checked={scope === s} onChange={() => setScope(s)} />
                      {scopeLabel(s)}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : null}
            {replaces ? <p className="kb-sec__line">{copy.replacesLine}</p> : null}
          </>
        ) : null}
      </div>
      {canWrite ? (
        <div className="panel__foot">
          {editing ? (
            <button type="button" className="gm-btn" onClick={resetTexts}>
              {copy.cancel}
            </button>
          ) : (
            <>
              {differs ? (
                <button type="button" className="gm-btn kb-foot__left" disabled={deciding} onClick={() => onKeepApproved(head.id)}>
                  {copy.differsKeep}
                </button>
              ) : (
                <button type="button" className="gm-btn kb-foot__left" disabled={deciding} onClick={() => onDismiss(chosen.map((c) => c.id))}>
                  {chosen.length > 1 ? copy.dismissMany.replace("{n}", String(chosen.length)) : copy.dismiss}
                </button>
              )}
              <button type="button" className="gm-btn" onClick={() => setEditing(true)}>
                {copy.editApprove}
              </button>
            </>
          )}
          <button type="button" className="gm-btn gm-btn--primary" disabled={!ready || deciding} aria-busy={deciding} onClick={() => approve()}>
            {differs ? copy.differsReplace : chosen.length > 1 && !editing ? copy.mergeApprove.replace("{n}", String(chosen.length)) : copy.approve}
          </button>
        </div>
      ) : null}
    </>
  );
}

/** 「자료와 다름」의 지금 승인 자료 — 가져온 글과 나란히 비교하도록 언어별 글을 보여 준다. */
function DiffersCurrent({ itemId, copy, locale, langs }: { itemId: string; copy: KbCopy; locale: Locale; langs: string[] }) {
  const [state, setState] = useState<KbItemDetail | "loading" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    getKnowledgeItem(itemId)
      .then((res) => {
        if (alive) setState(res.ok ? res.item : "error");
      })
      .catch(() => {
        if (alive) setState("error");
      });
    return () => {
      alive = false;
    };
  }, [itemId, attempt]);
  if (state === "loading") {
    return (
      <div className="kb-sec kb-diff" role="status" aria-live="polite">
        <p className="kb-sec__label">{copy.differsCurrent}</p>
        <p className="kb-sec__line">{copy.loading}</p>
      </div>
    );
  }
  if (state === "error") {
    return (
      <div className="kb-sec kb-diff" role="alert">
        <p className="kb-sec__label">{copy.differsCurrent}</p>
        <p className="kb-sec__line" data-tone="error">
          {copy.differsLoadFailed}
        </p>
        <div>
          <button
            type="button"
            className="gm-btn"
            onClick={() => {
              setState("loading");
              setAttempt((n) => n + 1);
            }}
          >
            {copy.retry}
          </button>
        </div>
      </div>
    );
  }
  const shown = [...state.texts].sort((a, b) => {
    const ia = langs.indexOf(a.lang);
    const ib = langs.indexOf(b.lang);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  return (
    <div className="kb-sec kb-diff">
      <p className="kb-sec__label">{copy.differsCurrent}</p>
      {shown.map((t) => (
        <div className="kb-lang" key={t.lang}>
          <span className="kb-lang__head">
            <b>{langName(t.lang, locale)}</b>
            {t.machineTranslated ? copy.langMachine : null}
          </span>
          <p className="kb-lang__body">{t.body}</p>
        </div>
      ))}
    </div>
  );
}
