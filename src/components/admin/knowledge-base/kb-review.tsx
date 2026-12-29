"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { getEquipmentGrid } from "@/actions/knowledge-equipment";
import { getKnowledgeItem, listExcludedReplies, restoreExcludedReply, translatePastReplies } from "@/actions/knowledge-base";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { useAdminPanelA11y } from "@/components/admin/shared/use-admin-panel-a11y";
import { hasMaskedValue, lostSentences, reviewApproveTexts, reviewText, reviewUnitSignature, type KbReviewBuckets, type KbReviewUnit } from "@/lib/ai/kb-review-model";
import type { EquipmentBuilding, EquipmentGridResult } from "@/lib/ai/equipment-types";
import { KB_APPROVE_MAX_ROOMS, type KbCandidate, type KbGrid, type KbItemInput } from "@/lib/ai/kb-types";
import { adminLocaleTag } from "@/lib/admin-export-meta";
import type { Dictionary, Locale } from "@/lib/i18n";
import { kbEquipmentDictionary, type KbEquipmentDictionary } from "@/lib/kb-equipment-i18n";
import type { KbReviewDictionary } from "@/lib/kb-review-i18n";
import { EQ_PICK_SEARCH_FROM, kbApproveTarget, kbReplacedItem, pickVisibleRooms, type KbApproveTarget, type KbPickMode } from "./kb-equipment-view";
import { kbImportDay } from "./kb-import-view";

type KbCopy = Dictionary["knowledgeBase"];

/** 근거 답장을 처음에 보여 주는 수 — 나머지는 「모두 보기」(번역도 그때). */
const EVIDENCE_FIRST = 2;
/** 한 줄에 보여 주는 선택지 수. */
const OPTIONS_IN_ROW = 3;

type Common = {
  copy: KbCopy;
  review: KbReviewDictionary;
  locale: Locale;
  baseLang: string;
  canWrite: boolean;
  topicName: (key: string | null) => string;
  buildingName: (id: string | null) => string;
};

const repliesText = (review: KbReviewDictionary, n: number) => (n === 1 ? review.repliesOne : review.replies.replace("{n}", String(n)));
const placeText = (unit: KbReviewUnit, review: KbReviewDictionary, buildingName: Common["buildingName"]) =>
  unit.needsBuilding ? review.buildingNeeded : buildingName(unit.buildingId);

/** 답 하나뿐이고 확인할 것이 없는 건 — 줄에서 바로 승인할 수 있다. */
function quickItem(unit: KbReviewUnit, locale: string, baseLang: string): KbItemInput | null {
  const [only] = unit.options;
  if (unit.conflict || !unit.topicKey || unit.needsBuilding || only.check || only.mixed || only.clashes.length > 0) return null;
  const texts = reviewApproveTexts(only, null, locale, baseLang);
  if (texts.length === 0) return null;
  return { topicKey: unit.topicKey, scope: unit.buildingId ? "building" : "org", buildingId: unit.buildingId, texts };
}

export function KbReviewNotice({
  review,
  sorted,
  excludedCount,
  unsorted,
  organizing,
  canWrite,
  showOriginals,
  onOriginals,
  onOrganize,
  onExcluded,
}: {
  review: KbReviewDictionary;
  /** 정리된 답이 있나 — 없으면 「정리했습니다」 라고 말하지 않는다. */
  sorted: boolean;
  excludedCount: number;
  unsorted: number;
  organizing: boolean;
  canWrite: boolean;
  showOriginals: boolean;
  onOriginals: () => void;
  onOrganize: () => void;
  onExcluded: () => void;
}) {
  return (
    <>
      {sorted || excludedCount > 0 ? (
        <p className="kb-rv__notice">
          {review.notice}
          {excludedCount > 0 ? (
            <>
              {" "}
              {review.noticeExcluded.replace("{n}", String(excludedCount))}{" "}
              <button type="button" className="kb-code__btn" onClick={onExcluded}>
                {review.excludedLink}
              </button>
            </>
          ) : null}
        </p>
      ) : null}
      {unsorted > 0 ? (
        <div className="kb-rv__todo" aria-live="polite">
          <div className="kb-rv__todo-text">
            <b>{review.unsortedTitle.replace("{n}", String(unsorted))}</b>
            <span>{review.unsortedBody}</span>
          </div>
          <div className="kb-rv__acts">
            <button type="button" className="gm-btn gm-btn--ghost" aria-expanded={showOriginals} onClick={onOriginals}>
              {showOriginals ? review.hideOriginals : review.showOriginals}
            </button>
            {canWrite ? (
              <button type="button" className="gm-btn gm-btn--primary" disabled={organizing} aria-busy={organizing} onClick={onOrganize}>
                {organizing ? <span className="kb-imp__spin" aria-hidden="true" /> : null}
                {organizing ? review.organizing : review.organize}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}

export function KbReviewSections({
  buckets,
  leaving,
  activeKey,
  deciding,
  onOpen,
  onApprove,
  ...common
}: Common & {
  buckets: KbReviewBuckets;
  leaving: readonly string[];
  activeKey: string | null;
  deciding: boolean;
  onOpen: (key: string, edit?: boolean) => void;
  onApprove: (ids: string[], item: KbItemInput, roomIds?: string[]) => void;
}) {
  const { review } = common;
  const sections = [
    { id: "conflict", title: review.conflictTitle, hint: review.conflictHint, units: buckets.conflicts },
    { id: "new", title: review.newTitle, hint: review.newHint, units: buckets.fresh },
  ];
  const gone = new Set(leaving);
  return sections.map(({ id, title, hint, units }) => {
    const left = units.filter((unit) => !unit.ids.every((candidate) => gone.has(candidate))).length;
    if (units.length === 0) return null;
    return (
      <section key={id} aria-label={title}>
        <h3 className="kb-rv__head">
          {title} <b>{left}</b>
          <span>{hint}</span>
        </h3>
        {units.map((unit) => (
          <div className="kb-cand row-collapse" key={unit.key} data-leaving={unit.ids.every((candidate) => gone.has(candidate)) ? "" : undefined}>
            <div>
              <ReviewRow unit={unit} active={activeKey === unit.key} deciding={deciding} onOpen={onOpen} onApprove={onApprove} {...common} />
            </div>
          </div>
        ))}
      </section>
    );
  });
}

function ReviewRow({
  unit,
  active,
  deciding,
  onOpen,
  onApprove,
  review,
  locale,
  baseLang,
  canWrite,
  topicName,
  buildingName,
}: Common & {
  unit: KbReviewUnit;
  active: boolean;
  deciding: boolean;
  onOpen: (key: string, edit?: boolean) => void;
  onApprove: (ids: string[], item: KbItemInput, roomIds?: string[]) => void;
}) {
  const quick = quickItem(unit, locale, baseLang);
  const topic = topicName(unit.topicKey);
  const label = `${topic}, ${placeText(unit, review, buildingName)}`;
  return (
    <div className="kb-rv__row" data-selected={active ? "" : undefined}>
      <div className="kb-rv__what">
        <span className="kb-rv__topic">{topic}</span>
        <span className="kb-rv__place" data-tone={unit.needsBuilding ? "check" : undefined}>
          {placeText(unit, review, buildingName)}
        </span>
      </div>
      <button type="button" className="kb-rv__answer" onClick={() => onOpen(unit.key)}>
        {unit.options.slice(0, OPTIONS_IN_ROW).map((option) => (
          <span className="kb-rv__opt" key={option.key}>
            <span className="kb-rv__text" data-many={unit.options.length > 1 ? "" : undefined}>
              {reviewText(option.texts, locale, baseLang)}
            </span>
            {unit.options.length > 1 ? <span className="kb-rv__n">{repliesText(review, option.count)}</span> : null}
          </span>
        ))}
        {unit.options.length === 1 ? <span className="kb-rv__n">{repliesText(review, unit.count)}</span> : null}
        {unit.currentItemId ? <span className="kb-rv__n" data-tone="check">{review.differs}</span> : null}
        {unit.options.some((option) => option.clashes.length > 0) ? <span className="kb-rv__n" data-tone="check">{review.clashTag}</span> : null}
      </button>
      {canWrite ? (
        <div className="kb-rv__acts">
          {unit.conflict ? (
            <button type="button" className="gm-btn kb-rv__soft" aria-label={`${review.choose}, ${label}`} onClick={() => onOpen(unit.key)}>
              {review.choose}
            </button>
          ) : quick ? (
            <>
              <button type="button" className="gm-btn gm-btn--ghost" aria-label={`${review.edit}, ${label}`} onClick={() => onOpen(unit.key, true)}>
                {review.edit}
              </button>
              <button type="button" className="gm-btn kb-rv__soft" aria-label={`${review.approve}, ${label}`} disabled={deciding} onClick={() => onApprove(unit.ids, quick)}>
                {review.approve}
              </button>
            </>
          ) : (
            <button type="button" className="gm-btn kb-rv__soft" aria-label={`${review.confirm}, ${label}`} onClick={() => onOpen(unit.key)}>
              {review.confirm}
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}

// ── 오른쪽 패널 ────────────────────────────────────────────────────────────────

// role="dialog" — 떠 있는 유라가 열린 패널을 보고 스스로 숨는다(아래 승인 버튼을 가리지 않게).
export function PanelFrame({ kicker, title, copy, onClose, children }: { kicker: string; title: string; copy: KbCopy; onClose: () => void; children: React.ReactNode }) {
  const ref = useAdminPanelA11y<HTMLElement>(onClose);
  return (
    <aside className="panel kb-panel" ref={ref} role="dialog" tabIndex={-1} aria-label={`${kicker}, ${title}`}>
      <div className="panel__h">
        <div className="panel__top">
          <span className="panel__kicker">{kicker}</span>
          <button type="button" className="panel__x" aria-label={copy.panelClose} onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </div>
        <h2 className="kb-panel__title">{title}</h2>
      </div>
      {children}
    </aside>
  );
}

const CUSTOM = "custom";
const CURRENT = "current";
const VARIES = "varies";

export function KbReviewPanel({
  unit,
  startEditing,
  grid,
  deciding,
  timeZone,
  onClose,
  onApprove,
  onDismiss,
  onKeepCurrent,
  ...common
}: Common & {
  /** null = 다른 사람이 먼저 처리해 사라진 건. */
  unit: KbReviewUnit | null;
  startEditing: boolean;
  grid: KbGrid;
  deciding: boolean;
  timeZone: string | null;
  onClose: () => void;
  onApprove: (ids: string[], item: KbItemInput, roomIds?: string[]) => void;
  onDismiss: (ids: string[]) => void;
  onKeepCurrent: (ids: string[]) => void;
}) {
  const { copy, review, topicName } = common;
  const kicker = unit && !unit.conflict ? review.newTitle : review.conflictTitle;
  return (
    <PanelFrame kicker={kicker} title={topicName(unit?.topicKey ?? null)} copy={copy} onClose={onClose}>
      {unit ? (
        <ReviewForm
          unit={unit}
          startEditing={startEditing}
          grid={grid}
          deciding={deciding}
          timeZone={timeZone}
          onApprove={onApprove}
          onDismiss={onDismiss}
          onKeepCurrent={onKeepCurrent}
          {...common}
        />
      ) : (
        <div className="panel__body">
          <p className="kb-sec__info">{review.gone}</p>
        </div>
      )}
    </PanelFrame>
  );
}

function ReviewForm({
  unit: live,
  startEditing,
  grid,
  deciding,
  timeZone,
  onApprove,
  onDismiss,
  onKeepCurrent,
  copy,
  review,
  locale,
  baseLang,
  canWrite,
  topicName,
  buildingName,
}: Common & {
  unit: KbReviewUnit;
  startEditing: boolean;
  grid: KbGrid;
  deciding: boolean;
  timeZone: string | null;
  onApprove: (ids: string[], item: KbItemInput, roomIds?: string[]) => void;
  onDismiss: (ids: string[]) => void;
  onKeepCurrent: (ids: string[]) => void;
}) {
  const name = useId();
  // 연 순간의 내용으로 고정한다 — 목록이 새로 와도 고른 답 · 쓰던 글이 바뀌지 않고, 달라졌으면 알린다.
  const [unit, setUnit] = useState(live);
  const changed = reviewUnitSignature(live) !== reviewUnitSignature(unit);
  const first = unit.options[0];
  const [choice, setChoice] = useState(startEditing ? CUSTOM : unit.currentItemId ? CURRENT : first.key);
  const [custom, setCustom] = useState(() => (startEditing ? reviewText(first.texts, locale, baseLang) : ""));
  const [topicKey, setTopicKey] = useState(unit.topicKey ?? "");
  // 승인된 답이 있으면 그 답에서 시작한다 — 무심코 누른 승인이 옛 답장으로 덮어쓰지 않게.
  // "" = 아직 안 고름(건물을 모르는 답) · "org" = 회사 공통.
  const [place, setPlaceState] = useState(unit.needsBuilding ? "" : (unit.buildingId ?? "org"));
  // 건물을 고른 뒤 「건물 전체 / 객실 선택」 — 객실 목록은 설비 표와 같은 줄(실제 객실 하나 = 한 줄)을 쓴다.
  const [mode, setMode] = useState<KbPickMode>("building");
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const [roomList, setRoomList] = useState<{ state: "idle" | "loading" | "error" } | { state: "ready"; buildings: EquipmentBuilding[] }>({ state: "idle" });
  const setPlace = (next: string) => {
    setPlaceState(next);
    setMode("building");
    setPicked(new Set());
  };
  const loadRooms = () => {
    setRoomList({ state: "loading" });
    void getEquipmentGrid()
      .then((res: EquipmentGridResult) => setRoomList(res.ok ? { state: "ready", buildings: res.buildings } : { state: "error" }))
      .catch(() => setRoomList({ state: "error" }));
  };
  const pickMode = (next: KbPickMode) => {
    setMode(next);
    if (next === "rooms" && (roomList.state === "idle" || roomList.state === "error")) loadRooms();
  };
  const localeTag = adminLocaleTag(locale);

  const option = unit.options.find((entry) => entry.key === choice) ?? null;
  // 고른 답의 글 — 선택지 하나, 또는 「건물이나 객실마다 다른 경우」.
  const chosen = option ?? (choice === VARIES ? { texts: unit.varies } : null);
  const text = choice === CUSTOM ? custom : chosen ? reviewText(chosen.texts, locale, baseLang) : "";
  const buildingId = place === "" || place === "org" ? null : place;
  const rooms = useMemo(
    () => (roomList.state === "ready" && buildingId ? (roomList.buildings.find((entry) => entry.id === buildingId)?.rooms ?? []) : []),
    [roomList, buildingId],
  );
  // 승인이 가는 곳 · 그 승인으로 바뀌는 답은 한 곳에서 정한다 — 객실로 승인하면 건물 · 회사 답은 그대로 남는다.
  const items = grid.items;
  const target = useMemo(() => kbApproveTarget({ place, mode, rooms, picked, topicKey, items }), [place, mode, rooms, picked, topicKey, items]);
  const replaces = useMemo(() => kbReplacedItem(target, topicKey, items), [target, topicKey, items]);
  const texts = reviewApproveTexts(chosen, choice === CUSTOM ? custom : null, locale, baseLang);
  // 저장되는 글 모두(보이지 않는 언어 포함)에 가려진 값이 없어야 한다.
  const masked = hasMaskedValue(text) || texts.some((entry) => hasMaskedValue(entry.body));
  const baseText = chosen && locale !== baseLang ? texts.find((entry) => entry.lang === baseLang) : undefined;
  const [current, setCurrent] = useState<LoadedTexts>(null);
  const next = choice === CUSTOM ? { [locale]: custom } : (chosen?.texts ?? {});
  // 고른 적용 범위에 이미 있는 답(지금 답과 다른 항목일 때) — 무엇이 바뀌는지 읽기 전에는 승인하지 못한다.
  const [replaced, setReplaced] = useState<{ id: string; texts: LoadedTexts } | null>(null);
  const other = replaces && replaces.id !== unit.currentItemId ? replaces : null;
  const otherId = other?.id ?? null;
  const onReplaced = useCallback(
    (loaded: LoadedTexts) => {
      if (otherId) setReplaced({ id: otherId, texts: loaded });
    },
    [otherId],
  );
  const before = !replaces ? false : other ? (replaced?.id === other.id ? replaced.texts : null) : current;
  const ready =
    !changed && Boolean(topicKey) && target.kind !== "none" && (target.kind !== "rooms" || target.blocked === null) && texts.length > 0 && !masked && before !== null;

  const pick = (key: string) => {
    // 직접 입력은 지금 고른 답에서 시작한다 — 이미 쓴 글이 있으면 그대로.
    if (key === CUSTOM && !custom.trim()) setCustom(text);
    setChoice(key);
  };
  const reload = () => {
    setUnit(live);
    if (live.currentItemId !== unit.currentItemId) setCurrent(null);
    if (choice !== CUSTOM) setChoice(live.currentItemId ? CURRENT : live.options[0].key);
  };
  const customRef = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    if (!startEditing) return;
    // 패널이 열리며 초점을 가져간 다음 입력칸으로.
    const timer = setTimeout(() => customRef.current?.focus({ preventScroll: true }), 60);
    return () => clearTimeout(timer);
  }, [startEditing]);
  const approve = () => {
    if (!ready || deciding) return;
    if (target.kind === "rooms") return onApprove(unit.ids, { topicKey, scope: "room", texts }, [...target.roomIds]);
    onApprove(unit.ids, { topicKey, scope: buildingId ? "building" : "org", buildingId, texts, replacesItemId: replaces?.id ?? null });
  };
  const rows = option ? option.evidence : unit.options.flatMap((entry) => entry.rows);

  return (
    <>
      <div className="panel__body">
        {changed ? (
          <div className="kb-sec" role="alert">
            <p className="kb-sec__info">{review.changed}</p>
            <div>
              <button type="button" className="gm-btn" onClick={reload}>
                {review.reload}
              </button>
            </div>
          </div>
        ) : null}
        <fieldset className="kb-rv__choices">
          <legend className="kb-sec__label">{unit.options.length > 1 || unit.currentItemId ? review.answers : review.answer}</legend>
          {unit.currentItemId ? (
            <Choice name={name} value={CURRENT} checked={choice === CURRENT} disabled={!canWrite} onPick={pick} meta={review.current}>
              <CurrentAnswer key={unit.currentItemId} itemId={unit.currentItemId} locale={locale} baseLang={baseLang} value={current} onLoad={setCurrent} copy={copy} />
            </Choice>
          ) : null}
          {unit.options.map((entry) => (
            <Choice
              key={entry.key}
              name={name}
              value={entry.key}
              checked={choice === entry.key}
              disabled={!canWrite}
              onPick={pick}
              meta={[repliesText(review, entry.count), entry.latestAt ? review.latest.replace("{date}", kbImportDay(entry.latestAt, localeTag, timeZone)) : null].filter(Boolean).join(", ")}
              warn={entry.stale ? review.stale : null}
            >
              {reviewText(entry.texts, locale, baseLang)}
            </Choice>
          ))}
          {Object.keys(unit.varies).length > 0 ? (
            <Choice name={name} value={VARIES} checked={choice === VARIES} disabled={!canWrite} onPick={pick} meta={review.varies}>
              {reviewText(unit.varies, locale, baseLang)}
            </Choice>
          ) : null}
          {canWrite ? (
            <Choice name={name} value={CUSTOM} checked={choice === CUSTOM} onPick={pick}>
              {review.custom}
            </Choice>
          ) : null}
          {choice === CUSTOM ? (
            <textarea
              ref={customRef}
              className="kb-text"
              aria-label={review.custom}
              placeholder={review.customPlaceholder}
              value={custom}
              maxLength={4000}
              autoFocus
              onChange={(event) => setCustom(event.target.value)}
            />
          ) : null}
        </fieldset>
        {baseText ? (
          <div className="kb-sec">
            <p className="kb-sec__label">{review.baseText.replace("{lang}", languageName(baseLang, localeTag))}</p>
            <p className="kb-sec__line" lang={baseLang}>{baseText.body}</p>
          </div>
        ) : null}
        {masked ? (
          <p className="kb-sec__info">{review.maskNote}</p>
        ) : option?.check ? (
          <p className="kb-sec__info">{review.checkNote}</p>
        ) : option?.mixed ? (
          <p className="kb-sec__info">{review.mixedNote}</p>
        ) : null}
        {option && option.clashes.length > 0 ? (
          <NoteList
            label={review.clash}
            lines={option.clashes.map((clash) => `${topicName(clash.topicKey)}, ${buildingName(clash.buildingId)}: ${clash.sentence}`)}
          />
        ) : null}
        {canWrite && choice !== CURRENT ? (
          <>
            {unit.topicKey ? null : (
              <div className="kb-sec">
                <p className="kb-sec__label">{review.topic}</p>
                <AdmDropdown
                  size="sm"
                  ariaLabel={review.topic}
                  value={topicKey}
                  onChange={setTopicKey}
                  placeholder={review.topicPick}
                  options={grid.topics.map((topic) => ({ value: topic.key, label: topicName(topic.key) }))}
                />
              </div>
            )}
            <div className="kb-sec">
              <p className="kb-sec__label">{review.scope}</p>
              <AdmDropdown
                size="sm"
                ariaLabel={review.scope}
                value={place}
                onChange={setPlace}
                placeholder={review.scopePick}
                options={[{ value: "org", label: buildingName(null) }, ...grid.buildings.map((building) => ({ value: building.id, label: building.name }))]}
              />
              {buildingId ? (
                <RoomPick
                  t={kbEquipmentDictionary[locale]}
                  mode={mode}
                  onMode={pickMode}
                  state={roomList.state}
                  rooms={rooms}
                  picked={picked}
                  onPicked={setPicked}
                  target={target}
                  onRetry={loadRooms}
                />
              ) : null}
              {replaces ? <p className="kb-sec__line">{review.replaces}</p> : null}
              {other ? (
                <>
                  <p className="kb-sec__label">{review.current}</p>
                  <p className="kb-sec__line">
                    <CurrentAnswer key={other.id} itemId={other.id} locale={locale} baseLang={baseLang} value={before} onLoad={onReplaced} copy={copy} />
                  </p>
                </>
              ) : null}
              {before ? <NoteList label={review.lost} lines={lostSentences(before, next, locale, baseLang)} /> : null}
            </div>
          </>
        ) : null}
        <Evidence key={option?.key ?? "all"} rows={rows} review={review} locale={locale} localeTag={localeTag} timeZone={timeZone} />
      </div>
      {canWrite ? (
        <div className="panel__foot">
          {choice === CURRENT ? (
            <button type="button" className="gm-btn gm-btn--primary" disabled={deciding || changed || !current} onClick={() => onKeepCurrent(unit.ids)}>
              {review.keepCurrent}
            </button>
          ) : (
            <>
              <button type="button" className="gm-btn kb-foot__left" disabled={deciding || changed} onClick={() => onDismiss(unit.ids)}>
                {review.exclude}
              </button>
              <button type="button" className="gm-btn gm-btn--primary" disabled={!ready || deciding} aria-busy={deciding} onClick={approve}>
                {unit.conflict ? review.approveChosen : review.approve}
              </button>
            </>
          )}
        </div>
      ) : null}
    </>
  );
}

function Choice({
  name,
  value,
  checked,
  disabled,
  onPick,
  meta,
  warn,
  children,
}: {
  name: string;
  value: string;
  checked: boolean;
  disabled?: boolean;
  onPick: (value: string) => void;
  meta?: string;
  warn?: string | null;
  children: React.ReactNode;
}) {
  return (
    <label className="kb-rv__choice" data-checked={checked ? "" : undefined}>
      <input type="radio" name={name} value={value} checked={checked} disabled={disabled} onChange={() => onPick(value)} />
      <span>
        <span className="kb-rv__choice-text">{children}</span>
        {meta ? <span className="kb-rv__choice-meta">{meta}</span> : null}
        {warn ? <span className="kb-rv__choice-meta" data-tone="check">{warn}</span> : null}
      </span>
    </label>
  );
}

/** 항목 글(언어별) — null = 읽는 중 · false = 못 읽음. */
type LoadedTexts = Record<string, string> | false | null;

function CurrentAnswer({
  itemId,
  locale,
  baseLang,
  value,
  onLoad,
  copy,
}: {
  itemId: string;
  locale: string;
  baseLang: string;
  value: LoadedTexts;
  onLoad: (value: LoadedTexts) => void;
  copy: KbCopy;
}) {
  useEffect(() => {
    let alive = true;
    void getKnowledgeItem(itemId)
      .then((res) => {
        if (alive) onLoad(res.ok && res.item.texts.length > 0 ? Object.fromEntries(res.item.texts.map((text) => [text.lang, text.body])) : false);
      })
      .catch(() => {
        if (alive) onLoad(false);
      });
    return () => {
      alive = false;
    };
  }, [itemId, onLoad]);
  return value === null ? copy.loading : value === false ? copy.errors.failed : reviewText(value, locale, baseLang);
}

/** 승인 전에 알아야 할 문장들 — 없으면 그리지 않는다. */
function NoteList({ label, lines }: { label: string; lines: readonly string[] }) {
  if (lines.length === 0) return null;
  return (
    <div className="kb-sec">
      <p className="kb-sec__label">{label}</p>
      <ul className="kb-rv__evidence">
        {lines.map((line, index) => (
          <li key={index}>
            <p>{line}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function languageName(lang: string, localeTag: string): string {
  try {
    return new Intl.DisplayNames([localeTag], { type: "language" }).of(lang) ?? lang;
  } catch {
    return lang;
  }
}

/** 근거 답장 — 보이는 줄만 번역한다. 번역이 안 되면 원문만 보여 준다. */
function Evidence({
  rows,
  review,
  locale,
  localeTag,
  timeZone,
}: {
  rows: KbCandidate[];
  review: KbReviewDictionary;
  locale: string;
  localeTag: string;
  timeZone: string | null;
}) {
  const [all, setAll] = useState(false);
  const listRef = useRef<HTMLUListElement | null>(null);
  const [translated, setTranslated] = useState<Record<string, string>>({});
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const shown = all ? rows : rows.slice(0, EVIDENCE_FIRST);
  const langOf = (row: KbCandidate) => (row.importDraft?.kind === "past_reply" ? row.importDraft.lang : null);
  const wanted = shown.filter((row) => langOf(row) !== locale).map((row) => row.id).join(",");
  const asked = useRef(new Set<string>());

  useEffect(() => {
    const ids = wanted.split(",").filter((id) => id && !asked.current.has(id));
    if (ids.length === 0) return;
    ids.forEach((id) => asked.current.add(id));
    void translatePastReplies(ids)
      .then((res) => {
        if (res.ok) setTranslated((prev) => ({ ...prev, ...res.translations }));
      })
      .catch(() => undefined)
      .finally(() => setDone((prev) => new Set([...prev, ...ids])));
  }, [wanted]);

  return (
    <div className="kb-sec">
      <p className="kb-sec__label">{review.evidence}</p>
      <ul className="kb-rv__evidence" ref={listRef} tabIndex={-1}>
        {shown.map((row) => {
          const lang = langOf(row);
          const answer = row.answer ?? "";
          const body = translated[row.id];
          const isTranslated = Boolean(body) && body.trim() !== answer.trim();
          const waiting = !body && lang !== locale && !done.has(row.id);
          const day = row.importDraft?.kind === "past_reply" ? kbImportDay(row.importDraft.latestAt, localeTag, timeZone) : null;
          return (
            <li key={row.id}>
              <span className="kb-rv__choice-meta">
                {[day, isTranslated && lang ? review.translatedFrom.replace("{lang}", languageName(lang, localeTag)) : null, waiting ? review.translating : null]
                  .filter(Boolean)
                  .join(", ")}
              </span>
              <p>{isTranslated ? body : answer}</p>
              {isTranslated ? (
                <p className="kb-rv__original" lang={lang ?? undefined}>
                  <b>{review.original}</b> {answer}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
      {rows.length > shown.length ? (
        <button type="button" className="kb-code__btn kb-rv__all" onClick={() => {
            setAll(true);
            listRef.current?.focus({ preventScroll: true });
          }}>
          {review.showAll.replace("{n}", String(rows.length))}
        </button>
      ) : null}
    </div>
  );
}

/** 「제외 내역」 — AI 가 뺀 답장과 이유. 필요한 것은 검토로 되돌린다. */
export function KbExcludedPanel({
  copy,
  review,
  locale,
  timeZone,
  canWrite,
  topicName,
  onClose,
  onRestored,
  onError,
}: Pick<Common, "copy" | "review" | "locale" | "canWrite" | "topicName"> & {
  timeZone: string | null;
  onClose: () => void;
  onRestored: () => void;
  onError: () => void;
}) {
  const [replies, setReplies] = useState<KbCandidate[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const localeTag = adminLocaleTag(locale);
  useEffect(() => {
    let alive = true;
    void listExcludedReplies()
      .catch(() => null)
      .then((res) => {
        if (!alive) return;
        if (res?.ok) setReplies(res.replies);
        else setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [attempt]);
  const reasons = useMemo(() => review.excludedReason, [review]);

  const restore = async (id: string) => {
    setBusy(id);
    const res = await restoreExcludedReply(id).catch(() => null);
    setBusy(null);
    if (!res?.ok) {
      onError();
      return;
    }
    setReplies((prev) => prev?.filter((row) => row.id !== id) ?? null);
    onRestored();
  };

  return (
    <PanelFrame kicker={review.view} title={review.excludedLink} copy={copy} onClose={onClose}>
      <div className="panel__body">
        <p className="kb-sec__line">{review.excludedIntro}</p>
        {failed ? (
          <div className="kb-sec" role="alert">
            <p className="kb-sec__line" data-tone="error">{copy.errors.failed}</p>
            <div>
              <button
                type="button"
                className="gm-btn"
                onClick={() => {
                  setFailed(false);
                  setAttempt((n) => n + 1);
                }}
              >
                {copy.retry}
              </button>
            </div>
          </div>
        ) : replies === null ? (
          <p className="kb-sec__line" role="status">{copy.loading}</p>
        ) : replies.length === 0 ? (
          <p className="kb-sec__line">{review.excludedEmpty}</p>
        ) : (
          <ul className="kb-rv__evidence">
            {replies.map((row) => (
              <li key={row.id}>
                <span className="kb-rv__choice-meta">
                  {[
                    row.review?.excludedReason ? reasons[row.review.excludedReason] : null,
                    row.topicKey ? topicName(row.topicKey) : null,
                    row.importDraft?.kind === "past_reply" ? kbImportDay(row.importDraft.latestAt, localeTag, timeZone) : null,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </span>
                <p>{row.answer}</p>
                {canWrite ? (
                  <button type="button" className="kb-code__btn kb-rv__all" disabled={busy !== null} aria-busy={busy === row.id} onClick={() => void restore(row.id)}>
                    {review.restore}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </PanelFrame>
  );
}

/** 건물을 고른 뒤 — 「건물 전체 / 객실 선택」과 객실 체크박스. 승인은 고른 객실마다 같은 답으로 하나씩 들어간다. */
function RoomPick({
  t,
  mode,
  onMode,
  state,
  rooms,
  picked,
  onPicked,
  target,
  onRetry,
}: {
  t: KbEquipmentDictionary;
  mode: KbPickMode;
  onMode: (mode: KbPickMode) => void;
  state: "idle" | "loading" | "error" | "ready";
  rooms: EquipmentBuilding["rooms"];
  picked: ReadonlySet<string>;
  onPicked: (next: ReadonlySet<string>) => void;
  target: KbApproveTarget;
  onRetry: () => void;
}) {
  const [query, setQuery] = useState("");
  const pick = t.pick;
  const shown = pickVisibleRooms(rooms, query);
  const toggle = (key: string) => {
    const next = new Set(picked);
    if (!next.delete(key)) next.add(key);
    onPicked(next);
  };
  const allShown = shown.length > 0 && shown.every((room) => picked.has(room.key));
  const setShown = (on: boolean) => {
    const next = new Set(picked);
    for (const room of shown) {
      if (on) next.add(room.key);
      else next.delete(room.key);
    }
    onPicked(next);
  };
  const rows = target.kind === "rooms" ? target.rows : 0;
  const blocked = target.kind === "rooms" ? target.blocked : null;
  // 이미 답이 있는 객실 — 이름을 알려 주고 한 번에 뺄 수 있게(객실별 답 바꾸기는 답 표에서).
  const taken = target.kind === "rooms" ? target.taken : [];
  const takenNames = rooms.filter((room) => taken.includes(room.key)).map((room) => room.label);
  const dropTaken = () => {
    const next = new Set(picked);
    for (const key of taken) next.delete(key);
    onPicked(next);
  };
  return (
    <>
      <div className="eq-mode" role="group" aria-label={pick.modeAria}>
        {(["building", "rooms"] as const).map((value) => (
          <button key={value} type="button" className="kb-view" aria-pressed={mode === value} onClick={() => onMode(value)}>
            {value === "building" ? pick.modeBuilding : pick.modeRooms}
          </button>
        ))}
      </div>
      {mode !== "rooms" ? null : state === "loading" || state === "idle" ? (
        <p className="kb-sec__line" role="status">
          {pick.loading}
        </p>
      ) : state === "error" ? (
        <p className="kb-sec__line" role="alert">
          {pick.loadFailed}{" "}
          <button type="button" className="eq-text" onClick={onRetry}>
            {t.retry}
          </button>
        </p>
      ) : rooms.length === 0 ? (
        <p className="kb-sec__line">{pick.noRooms}</p>
      ) : (
        <>
          <div className="eq-pickbar">
            {rooms.length > EQ_PICK_SEARCH_FROM ? (
              <input
                type="search"
                className="kb-search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={pick.searchPlaceholder}
                aria-label={pick.searchPlaceholder}
              />
            ) : null}
            <button type="button" className="eq-text" disabled={shown.length === 0} onClick={() => setShown(!allShown)}>
              {allShown ? pick.clearAll : pick.selectAll}
            </button>
          </div>
          {shown.length === 0 ? (
            <p className="kb-sec__line">{pick.noMatch}</p>
          ) : (
            <fieldset className="eq-pick" aria-label={pick.roomsAria}>
              {shown.map((room) => (
                <label key={room.key}>
                  <input type="checkbox" checked={picked.has(room.key)} onChange={() => toggle(room.key)} />
                  <span>{room.label}</span>
                </label>
              ))}
            </fieldset>
          )}
          <p className="kb-sec__line" role="status">
            {blocked === "empty"
              ? pick.noneSelected
              : blocked === "too_many"
                ? pick.tooMany.replace("{n}", String(KB_APPROVE_MAX_ROOMS))
                : blocked === "has_answer"
                  ? pick.roomHasAnswer.replace("{rooms}", takenNames.join(", "))
                  : pick.appliesTo.replace("{n}", String(rows))}
          </p>
          {blocked === "has_answer" ? (
            <button type="button" className="eq-text" onClick={dropTaken}>
              {pick.dropTaken}
            </button>
          ) : null}
        </>
      )}
    </>
  );
}
