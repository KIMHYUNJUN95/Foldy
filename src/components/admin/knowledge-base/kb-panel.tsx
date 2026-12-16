"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { listRoomAccessCodes, revealRoomAccessCode } from "@/actions/room-access-codes";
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
  KB_TOPIC_ACCESS_KINDS,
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
  type KbApproveRetry,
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
  /** 늦게 보낸 승인이 실패해 다시 연 후보 — 고친 글 · 오류를 그대로 보여 준다. */
  retry: KbApproveRetry | null;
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
    <aside className="panel kb-panel" ref={panelRef} tabIndex={-1} aria-label={`${kicker} · ${title}`}>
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

  useEffect(() => onModal(confirm !== null), [confirm, onModal]);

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
        {building && KB_TOPIC_ACCESS_KINDS[target.topicKey] ? <RoomCodes topicKey={target.topicKey} building={building} copy={copy} /> : null}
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
    // 승인된 칸의 패널은 「기간 끝내기 · 고치기」만(시안 r-approved).
    if (canWrite && !topic?.neverAuto) {
      foot = live ? (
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

/** 가운데 확인 창 — 공용 `.modal` 모양. 첫 초점은 맨 앞(취소) 버튼 — Enter 한 번에 되돌리기 어려운 일이 일어나지 않게. */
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
  useEffect(() => {
    const raf = requestAnimationFrame(() => setShown(true));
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
  }, [onClose]);
  return (
    <>
      <div className={`modal-scrim${shown ? " on" : ""}`} onClick={onClose} />
      <div className={`modal gm-root${shown ? " on" : ""}`} role="alertdialog" aria-modal="true" aria-label={title}>
        <div className="modal__h">
          <h2 className="modal__t">{title}</h2>
        </div>
        <div className="modal__body">
          <p className="kb-sec__line">{body}</p>
        </div>
        <div className="modal__foot" style={{ justifyContent: "flex-end" }}>
          {actions.map((a, i) => (
            <button
              key={a.label}
              type="button"
              autoFocus={i === 0}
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

/**
 * 방 비밀번호 줄(결정 11) — 있음/없음 + 끝 2자리만. 「보기」는 어드민(`canManage`)만, 한 번에 하나, 10초 뒤 저절로 숨김.
 * 값은 상태에 잠깐만 두고 화면을 떠나면 지운다(서버가 볼 때마다 기록).
 */
function RoomCodes({ topicKey, building, copy }: { topicKey: string; building: KbBuilding; copy: KbCopy }) {
  const [board, setBoard] = useState<AccessCodeBoard | null>(null);
  const [failed, setFailed] = useState(false);
  const [revealed, setRevealed] = useState<{ id: string; value: string } | null>(null);
  const [revealing, setRevealing] = useState<string | null>(null);
  const [revealError, setRevealError] = useState<KbErrorKey | null>(null);
  const placeLabel = useRoomPlaceLabel();

  useEffect(() => {
    let alive = true;
    void listRoomAccessCodes().then((res) => {
      if (!alive) return;
      if (res.ok) setBoard(res.board);
      else setFailed(true);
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
  const { rows, needsReview } = accessRowsFor(topicKey, building, board.codes);
  if (rows.length === 0) return null;
  const many = (KB_TOPIC_ACCESS_KINDS[topicKey]?.length ?? 0) > 1;

  const reveal = async (id: string) => {
    setRevealing(id);
    setRevealError(null);
    const res = await revealRoomAccessCode(id);
    setRevealing(null);
    if (res.ok) setRevealed({ id: res.id, value: res.value });
    else setRevealError(kbErrorKey(res.error));
  };

  return (
    <div className="kb-sec">
      <p className="kb-sec__label">{copy.roomSecret}</p>
      <ul className="kb-rooms">
        {rows.map((row) => {
          const place = row.roomId ? placeLabel(building.rooms.find((r) => r.id === row.roomId)?.label ?? "") : copy.roomSecretShared;
          const label = many ? `${place} · ${copy.roomSecretKind[row.kind]}` : place;
          const code = row.code;
          const shown = code && revealed?.id === code.id ? revealed.value : null;
          return (
            <li key={`${row.roomId ?? "shared"}-${row.kind}`}>
              <span>{label}</span>
              <span className="kb-code">
                {shown ? (
                  <code className="kb-code__value">{shown}</code>
                ) : code ? (
                  code.last2 ? copy.roomSecretSet.replace("{last2}", code.last2) : copy.roomSecretSetShort
                ) : (
                  copy.roomSecretUnset
                )}
                {code && board.canManage && !board.supportView ? (
                  <button
                    type="button"
                    className="kb-code__btn"
                    disabled={revealing === code.id}
                    aria-busy={revealing === code.id}
                    onClick={() => (shown ? setRevealed(null) : void reveal(code.id))}
                  >
                    {shown ? copy.roomSecretHide : copy.roomSecretReveal}
                  </button>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
      {needsReview > 0 ? <p className="kb-sec__line">{`${copy.roomSecretReview} · ${needsReview}`}</p> : null}
      {revealError ? (
        <p className="kb-sec__line" data-tone="error" role="alert">
          {copy.errors[revealError]}
        </p>
      ) : null}
      <p className="kb-sec__line">{copy.roomSecretNote}</p>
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
  // 늦게 보낸 승인이 실패해 다시 열렸으면 그때 고른 주제 · 범위 · 고친 글로 시작한다(리뷰 3).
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
    if (!ready) return;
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
                <button type="button" className="gm-btn" disabled={!ready} onClick={() => approve(failure.conflictItemId)}>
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
                <button type="button" className="gm-btn kb-foot__left" onClick={() => onKeepApproved(head.id)}>
                  {copy.differsKeep}
                </button>
              ) : (
                <button type="button" className="gm-btn kb-foot__left" onClick={() => onDismiss(chosen.map((c) => c.id))}>
                  {chosen.length > 1 ? copy.dismissMany.replace("{n}", String(chosen.length)) : copy.dismiss}
                </button>
              )}
              <button type="button" className="gm-btn" onClick={() => setEditing(true)}>
                {copy.editApprove}
              </button>
            </>
          )}
          <button type="button" className="gm-btn gm-btn--primary" disabled={!ready} onClick={() => approve()}>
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
