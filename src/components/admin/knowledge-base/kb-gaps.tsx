"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { getKnowledgeItem } from "@/actions/knowledge-base";
import { listExcludedKnowledgeGaps, listKnowledgeGapQuestions, restoreKnowledgeGap, saveKnowledgeGapAlert, translateKnowledgeGapQuestions } from "@/actions/knowledge-gaps";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { adminLocaleTag } from "@/lib/admin-export-meta";
import { KB_GAP_ALERT_COUNTS, KB_GAP_ALERT_DAYS, KB_GAP_DETAIL_MAX, KB_GAP_PERIODS, type KbGapAlert, type KbGapRow } from "@/lib/ai/kb-gaps-model";
import { hasMaskedValue, reviewText } from "@/lib/ai/kb-review-model";
import type { KbGapApproveInput, KbGapExchange, KbGapExcluded, KbGapTranslation, KbGrid } from "@/lib/ai/kb-types";
import { ASSIST_PLACEHOLDER_LABELS, fillAssistPlaceholders } from "@/lib/guest-messages/ai-assist-model";
import type { Dictionary, Locale } from "@/lib/i18n";
import type { KbGapsDictionary } from "@/lib/kb-gaps-i18n";
import { KB_GAP_ORG, addReplyToDraft, firstGapPlace, gapItemAt, gapPartsAt, type KbGapDraft } from "./kb-gaps-view";
import { kbImportDay } from "./kb-import-view";
import { PanelFrame } from "./kb-review";

type KbCopy = Dictionary["knowledgeBase"];

/** 처음에 보여 주는 질문 수 — 나머지는 「모두 보기」(번역도 그때). */
const QUESTIONS_FIRST = 2;
/** 한 줄에 이름을 적는 건물 수. */
const PLACES_IN_ROW = 2;

const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (whole, key: string) => String(values[key] ?? whole));

type Common = {
  copy: KbCopy;
  gaps: KbGapsDictionary;
  locale: Locale;
  timeZone: string | null;
  canWrite: boolean;
  topicName: (key: string | null) => string;
  buildingName: (id: string | null) => string;
};

/** 보이는 질문을 보는 사람 언어로. 못 옮긴 것은 원문 그대로, 같은 질문은 한 번만 부른다. */
function useGapTranslations(ids: readonly string[], withReplies: boolean) {
  const [translated, setTranslated] = useState<Record<string, KbGapTranslation>>({});
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const asked = useRef(new Set<string>());
  const wanted = ids.join(",");
  useEffect(() => {
    const next = wanted.split(",").filter((id) => id && !asked.current.has(id));
    for (let from = 0; from < next.length; from += KB_GAP_DETAIL_MAX) {
      const chunk = next.slice(from, from + KB_GAP_DETAIL_MAX);
      chunk.forEach((id) => asked.current.add(id));
      void translateKnowledgeGapQuestions(chunk, withReplies)
        .then((res) => {
          if (res.ok) setTranslated((prev) => ({ ...prev, ...res.translations }));
        })
        .catch(() => undefined)
        .finally(() => setDone((prev) => new Set([...prev, ...chunk])));
    }
  }, [wanted, withReplies]);
  return { translated, done };
}

// ── 목록 ──────────────────────────────────────────────────────────────────────

export function KbGapsView({
  rows,
  questions,
  grid,
  building,
  period,
  alert,
  canManageAlert,
  leaving,
  activeKey,
  onBuilding,
  onPeriod,
  onOpen,
  onExcluded,
  onAlert,
  onAlertSaved,
  onError,
  ...common
}: Common & {
  rows: readonly KbGapRow[];
  questions: Readonly<Record<string, string>>;
  grid: KbGrid;
  building: string;
  period: number;
  alert: KbGapAlert;
  canManageAlert: boolean;
  /** 방금 처리해 접히는 줄. */
  leaving: string | null;
  activeKey: string | null;
  onBuilding: (id: string) => void;
  onPeriod: (days: number) => void;
  onOpen: (key: string) => void;
  onExcluded: () => void;
  onAlert: (alert: KbGapAlert) => void;
  onAlertSaved: () => void;
  onError: () => void;
}) {
  const { gaps } = common;
  const { translated } = useGapTranslations(rows.map((row) => row.latestMessageId), false);
  const sections = [
    { kind: "missing", title: gaps.missingTitle, hint: gaps.missingHint },
    { kind: "partial", title: gaps.partialTitle, hint: gaps.partialHint },
  ] as const;
  const left = rows.filter((row) => row.key !== leaving);
  return (
    <>
      <div className="kb-gap__top">
        <p className="kb-rv__notice">{gaps.intro}</p>
        <div className="kb-tools">
          <AdmDropdown
            size="sm"
            ariaLabel={gaps.buildingFilter}
            value={building}
            onChange={onBuilding}
            options={[{ value: "", label: gaps.allBuildings }, ...grid.buildings.map((each) => ({ value: each.id, label: each.name }))]}
          />
          <AdmDropdown
            size="sm"
            ariaLabel={gaps.periodFilter}
            value={String(period)}
            onChange={(value) => onPeriod(Number(value))}
            options={KB_GAP_PERIODS.map((days) => ({ value: String(days), label: fill(gaps.period, { n: days }) }))}
          />
          <span className="kb-gap__links">
            <button type="button" className="kb-code__btn" onClick={onExcluded}>
              {gaps.excludedLink}
            </button>
            {canManageAlert ? <AlertSettings gaps={gaps} alert={alert} onChange={onAlert} onSaved={onAlertSaved} onError={onError} /> : null}
          </span>
        </div>
      </div>
      {left.length === 0 ? (
        <div className="kb-status">
          <p className="kb-status__title">{gaps.emptyTitle}</p>
          <p className="kb-status__body">{fill(gaps.emptyBody, { n: period })}</p>
        </div>
      ) : null}
      {sections.map(({ kind, title, hint }) => {
        const mine = rows.filter((row) => row.kind === kind);
        const count = mine.filter((row) => row.key !== leaving).length;
        if (count === 0) return null;
        return (
          <section key={kind} aria-label={title}>
            <h3 className="kb-rv__head">
              {title} <b>{count}</b>
              <span>{hint}</span>
            </h3>
            {mine.map((row) => (
              <div className="kb-cand row-collapse" key={row.key} data-leaving={row.key === leaving ? "" : undefined}>
                <div>
                  <GapRow row={row} question={translated[row.latestMessageId]?.question ?? questions[row.latestMessageId] ?? gaps.noText} active={row.key === activeKey} onOpen={onOpen} {...common} />
                </div>
              </div>
            ))}
          </section>
        );
      })}
    </>
  );
}

function GapRow({ row, question, active, onOpen, gaps, locale, timeZone, canWrite, topicName, buildingName }: Common & { row: KbGapRow; question: string; active: boolean; onOpen: (key: string) => void }) {
  const names = row.parts.map(({ group }) => (group.buildingId ? buildingName(group.buildingId) : gaps.unknownBuilding));
  const place = [names.slice(0, PLACES_IN_ROW).join(", "), names.length > PLACES_IN_ROW ? fill(gaps.more, { n: names.length - PLACES_IN_ROW }) : ""].filter(Boolean).join(" ");
  const action = row.kind === "partial" ? gaps.improve : gaps.write;
  return (
    <div className="kb-rv__row" data-selected={active ? "" : undefined}>
      <div className="kb-rv__what">
        <span className="kb-rv__topic">{topicName(row.topicKey)}</span>
        <span className="kb-rv__place" title={names.length > PLACES_IN_ROW ? names.join(", ") : undefined}>{place}</span>
      </div>
      <button type="button" className="kb-rv__answer" onClick={() => onOpen(row.key)}>
        <span className="kb-rv__text">{question}</span>
        <span className="kb-rv__n">
          <b className="kb-gap__n">{fill(gaps.questions, { n: row.count })}</b> {fill(gaps.latest, { date: kbImportDay(row.latestAt, adminLocaleTag(locale), timeZone) })}
        </span>
      </button>
      {canWrite ? (
        <div className="kb-rv__acts">
          <button type="button" className="gm-btn kb-rv__soft" aria-label={`${action}, ${topicName(row.topicKey)}, ${place}`} onClick={() => onOpen(row.key)}>
            {action}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** 알림 설정 — 고르는 즉시 저장한다. 실패하면 전 값으로 돌아간다. */
function AlertSettings({ gaps, alert, onChange, onSaved, onError }: { gaps: KbGapsDictionary; alert: KbGapAlert; onChange: (alert: KbGapAlert) => void; onSaved: () => void; onError: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLSpanElement | null>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  const titleId = useId();
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  const save = async (next: KbGapAlert) => {
    if (busy) return;
    setBusy(true);
    onChange(next);
    const res = await saveKnowledgeGapAlert(next).catch(() => null);
    setBusy(false);
    if (res?.ok) onSaved();
    else {
      onChange(alert);
      onError();
    }
  };
  return (
    <span
      className="kb-gap__alert"
      ref={root}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || !open) return;
        setOpen(false);
        button.current?.focus();
      }}
    >
      <button type="button" ref={button} className="kb-code__btn" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((prev) => !prev)}>
        {gaps.alertLink}
      </button>
      {open ? (
        <div className="kb-gap__pop" role="dialog" aria-labelledby={titleId}>
          <div className="kb-gap__pop-head">
            <b id={titleId}>{gaps.alertTitle}</b>
            <button type="button" role="switch" className="gm-switch" aria-checked={alert.enabled} aria-labelledby={titleId} disabled={busy} onClick={() => void save({ ...alert, enabled: !alert.enabled })} />
          </div>
          {alert.enabled ? (
            <>
              <p>{gaps.alertLead}</p>
              <div className="kb-gap__pop-row">
                <AdmDropdown
                  size="sm"
                  ariaLabel={gaps.alertDaysLabel}
                  value={String(alert.days)}
                  onChange={(value) => void save({ ...alert, days: Number(value) })}
                  disabled={busy}
                  options={KB_GAP_ALERT_DAYS.map((n) => ({ value: String(n), label: fill(gaps.alertDays, { n }) }))}
                />
                <AdmDropdown
                  size="sm"
                  ariaLabel={gaps.alertCountLabel}
                  value={String(alert.count)}
                  onChange={(value) => void save({ ...alert, count: Number(value) })}
                  disabled={busy}
                  options={KB_GAP_ALERT_COUNTS.map((n) => ({ value: String(n), label: fill(gaps.alertCount, { n }) }))}
                />
              </div>
            </>
          ) : null}
          <p className="kb-gap__pop-note">{gaps.alertNote}</p>
        </div>
      ) : null}
    </span>
  );
}

// ── 오른쪽 패널 ────────────────────────────────────────────────────────────────

/** 지금 답에서 시작하는 글. `item` 이 있으면 그 답을 바꾼다. null = 읽는 중 · false = 못 읽음. */
type Base = { of: string; text: string; lang: string; item: { itemId: string; version: number } | null; /** 다른 언어 글도 있다. */ others: boolean } | false | null;

export type KbGapApproval = { row: KbGapRow; place: string; input: KbGapApproveInput; clears: boolean };

export function KbGapPanel({
  row,
  onClose,
  ...rest
}: Common & {
  /** null = 다른 사람이 먼저 처리해 사라진 주제. */
  row: KbGapRow | null;
  grid: KbGrid;
  period: number;
  deciding: boolean;
  maskNote: string;
  onClose: () => void;
  onApprove: (approval: KbGapApproval) => void;
  onExclude: (row: KbGapRow, buildingIds: (string | null)[], until: string, clears: boolean) => void;
}) {
  const { copy, gaps, topicName } = rest;
  return (
    <PanelFrame kicker={row?.kind === "partial" ? gaps.partialTitle : row ? gaps.missingTitle : gaps.view} title={row ? topicName(row.topicKey) : gaps.view} copy={copy} onClose={onClose}>
      {row ? (
        <GapForm row={row} {...rest} />
      ) : (
        <div className="panel__body">
          <p className="kb-sec__info">{gaps.gone}</p>
        </div>
      )}
    </PanelFrame>
  );
}

function GapForm({
  row,
  grid,
  period,
  deciding,
  maskNote,
  onApprove,
  onExclude,
  copy,
  gaps,
  locale,
  timeZone,
  canWrite,
  buildingName,
}: Common & {
  row: KbGapRow;
  grid: KbGrid;
  period: number;
  deciding: boolean;
  maskNote: string;
  onApprove: (approval: KbGapApproval) => void;
  onExclude: (row: KbGapRow, buildingIds: (string | null)[], until: string, clears: boolean) => void;
}) {
  const { items, baseLang } = grid;
  const [chosen, setPlace] = useState(() => firstGapPlace(row, items));
  // 고른 건물의 질문을 다른 사람이 먼저 처리했으면 남은 곳으로.
  const place = gapPartsAt(row, chosen).length > 0 ? chosen : firstGapPlace(row, items);
  const parts = gapPartsAt(row, place);
  const count = parts.reduce((sum, part) => sum + part.count, 0);
  const buildingIds = parts.map((part) => part.group.buildingId);
  const until = parts.map((part) => part.group.times[0]).sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  const clears = parts.length === row.parts.length;

  // 지금 답 — 그 범위의 답이 있으면 그것을 바꾸고, 회사 공통 답만 있으면 그 글에서 시작해 건물 답을 새로 만든다.
  const own = gapItemAt(items, row.topicKey, place);
  const source = own ?? gapItemAt(items, row.topicKey, KB_GAP_ORG);
  const [bases, setBases] = useState<Record<string, Base>>({});
  const [attempt, setAttempt] = useState(0);
  const base: Base = source ? (bases[place] ?? null) : { of: "", text: "", lang: locale, item: null, others: false };
  const sourceId = source?.id ?? null;
  const sourceVersion = source?.version ?? null;
  const replacing = own !== null;
  useEffect(() => {
    if (!sourceId) return;
    let alive = true;
    void getKnowledgeItem(sourceId)
      .catch(() => null)
      .then((res) => {
        if (!alive) return;
        // 다른 사람이 답을 고치면(판이 바뀜) 다시 읽는다 — 쓰던 글은 따로 있어 그대로 남는다.
        const of = `${sourceId}:${sourceVersion}`;
        setBases((prev) => {
          const last = prev[place];
          if (last && last.of === of) return prev;
          // 다시 읽기에 실패하면 옛 판으로 승인하게 두지 않는다 — 「다시 시도」를 보인다.
          if (!res?.ok || res.item.texts.length === 0) return { ...prev, [place]: false };
          const texts = Object.fromEntries(res.item.texts.map((each) => [each.lang, each.body]));
          const lang = [locale, baseLang].find((each) => texts[each]) ?? res.item.texts[0].lang;
          return { ...prev, [place]: { of, others: res.item.texts.length > 1, text: reviewText(texts, locale, baseLang), lang, item: replacing ? { itemId: res.item.id, version: res.item.version } : null } };
        });
      });
    return () => {
      alive = false;
    };
  }, [sourceId, sourceVersion, place, locale, baseLang, replacing, attempt]);

  // 쓰던 글은 범위마다 따로 — 바꿨다 돌아와도 남는다. 답이 없는 주제는 어느 범위든 같은 글.
  const draftKey = source ? place : "new";
  const [drafts, setDrafts] = useState<Record<string, KbGapDraft & { /** 쓰기 시작할 때의 답 — 그사이 답이 바뀌었는지 본다. */ from: string }>>({});
  const draft: KbGapDraft = drafts[draftKey] ?? { text: base ? base.text : "", lang: base ? base.lang : locale, used: [] };
  const setDraft = (next: KbGapDraft) => setDrafts((prev) => ({ ...prev, [draftKey]: { ...next, from: prev[draftKey]?.from ?? (base ? base.text : "") } }));
  const changed = Boolean(base) && drafts[draftKey] !== undefined && drafts[draftKey].from !== (base ? base.text : "");
  const masked = hasMaskedValue(draft.text);
  const ready = Boolean(base) && draft.text.trim().length > 0 && !masked && !(source && draft.text.trim() === (base ? base.text.trim() : ""));

  const approve = () => {
    if (!ready || deciding || !base) return;
    onApprove({
      row,
      place,
      clears,
      input: { topicKey: row.topicKey, buildingId: place === KB_GAP_ORG ? null : place, text: { lang: draft.lang, body: draft.text.trim() }, replaces: base.item },
    });
  };
  const known = row.parts.flatMap(({ group }) => (group.buildingId ? [group.buildingId] : []));
  const options = [...known.map((id) => ({ value: id, label: buildingName(id) })), { value: KB_GAP_ORG, label: gaps.org }];

  return (
    <>
      <div className="panel__body">
        <div className="kb-sec">
          <p className="kb-sec__label">{gaps.scope}</p>
          <div className="kb-gap__scope">
            <AdmDropdown size="sm" ariaLabel={gaps.scope} value={place} onChange={setPlace} options={options} />
          </div>
          {row.count > count ? <p className="kb-sec__line">{fill(gaps.rest, { n: row.count - count })}</p> : null}
        </div>
        <Questions
          key={buildingIds.join(",")}
          topicKey={row.topicKey}
          buildingIds={buildingIds}
          period={period}
          count={count}
          latestAt={until}
          used={draft.used}
          canUse={canWrite && Boolean(base)}
          onUse={(reply) => setDraft(addReplyToDraft(draft, reply))}
          copy={copy}
          gaps={gaps}
          locale={locale}
          timeZone={timeZone}
        />
        {canWrite ? (
          <div className="kb-sec">
            <p className="kb-sec__label">{gaps.answer}</p>
            {base === null ? (
              <p className="kb-sec__line" role="status">{copy.loading}</p>
            ) : base === false ? (
              <div role="alert">
                <p className="kb-sec__line" data-tone="error">{copy.errors.failed}</p>
                <button
                  type="button"
                  className="gm-btn"
                  onClick={() => {
                    setBases((prev) => ({ ...prev, [place]: null }));
                    setAttempt((n) => n + 1);
                  }}
                >
                  {copy.retry}
                </button>
              </div>
            ) : (
              <>
                <textarea
                  className="kb-text"
                  data-long={draft.text.length > 120 || undefined}
                  lang={draft.lang}
                  aria-label={gaps.answer}
                  placeholder={gaps.placeholder}
                  maxLength={4000}
                  value={draft.text}
                  // 다 지우고 새로 쓰면 보는 사람 언어로 저장한다.
                  onChange={(event) => setDraft({ ...draft, text: event.target.value, lang: draft.text.trim() ? draft.lang : locale })}
                />
                {changed ? <p className="kb-sec__info" role="status">{fill(gaps.changed, { text: base.text })}</p> : null}
                {masked ? <p className="kb-sec__info">{maskNote}</p> : null}
                {own && base.others ? <p className="kb-sec__line">{gaps.otherLangs}</p> : null}
                {source ? <p className="kb-sec__line">{own ? gaps.tipImprove : gaps.tip}</p> : draft.used.length > 0 ? <p className="kb-sec__line">{gaps.tip}</p> : null}
              </>
            )}
          </div>
        ) : null}
      </div>
      {canWrite ? (
        <div className="panel__foot">
          <button type="button" className="gm-btn kb-foot__left" disabled={deciding} onClick={() => onExclude(row, buildingIds, until, clears)}>
            {gaps.exclude}
          </button>
          <button type="button" className="gm-btn gm-btn--primary" disabled={!ready || deciding} aria-busy={deciding} onClick={approve}>
            {gaps.approve}
          </button>
        </div>
      ) : null}
    </>
  );
}

function Questions({
  topicKey,
  buildingIds,
  period,
  count,
  latestAt,
  used,
  canUse,
  onUse,
  copy,
  gaps,
  locale,
  timeZone,
}: Pick<Common, "copy" | "gaps" | "locale" | "timeZone"> & {
  topicKey: string;
  buildingIds: (string | null)[];
  period: number;
  count: number;
  /** 새 질문이 오면 바뀐다 — 그때 다시 읽는다. */
  latestAt: string;
  used: readonly string[];
  canUse: boolean;
  onUse: (reply: { id: string; text: string; lang: string }) => void;
}) {
  const [rows, setRows] = useState<KbGapExchange[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [all, setAll] = useState(false);
  const listRef = useRef<HTMLUListElement | null>(null);
  const places = JSON.stringify(buildingIds);
  useEffect(() => {
    let alive = true;
    void listKnowledgeGapQuestions({ topicKey, buildingIds: JSON.parse(places) as (string | null)[], days: period })
      .catch(() => null)
      .then((res) => {
        if (!alive) return;
        if (res?.ok) setRows(res.exchanges);
        setFailed(!res?.ok);
      });
    return () => {
      alive = false;
    };
  }, [topicKey, places, period, latestAt, attempt]);

  const shown = useMemo(() => (rows ? (all ? rows : rows.slice(0, QUESTIONS_FIRST)) : []), [rows, all]);
  const { translated, done } = useGapTranslations(shown.map((row) => row.id), true);
  const localeTag = adminLocaleTag(locale);
  // 가린 자리는 이름으로 보여 준다 — 답변에 넣을 때는 자리 표시 그대로(보낼 때 그 객실의 값으로 채워진다).
  const label = (text: string) => fillAssistPlaceholders(text, { entryCode: null, wifi: null }, locale in ASSIST_PLACEHOLDER_LABELS.wifi ? locale : "en").text;

  return (
    <div className="kb-sec">
      <p className="kb-sec__label">{fill(gaps.guestQuestions, { n: count })}</p>
      {failed && !rows ? (
        <div role="alert">
          <p className="kb-sec__line" data-tone="error">{copy.errors.failed}</p>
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
      ) : !rows ? (
        <p className="kb-sec__line" role="status">{copy.loading}</p>
      ) : (
        <ul className="kb-rv__evidence" ref={listRef} tabIndex={-1}>
          {shown.map((row) => {
            const text = translated[row.id];
            const waiting = !done.has(row.id);
            const reply = text?.reply ?? row.reply;
            return (
              <li key={row.id}>
                <span className="kb-rv__choice-meta">
                  {[row.channel ? channelName(row.channel) : null, kbImportDay(row.at, localeTag, timeZone), waiting ? gaps.translating : null].filter(Boolean).join(", ")}
                </span>
                <p className="kb-gap__q">{text?.question ?? row.question ?? gaps.noText}</p>
                {text?.question && row.question ? (
                  <p className="kb-rv__original">
                    <b>{gaps.original}</b> {row.question}
                  </p>
                ) : null}
                {reply ? (
                  <>
                    <p className="kb-gap__r">
                      <b>{gaps.reply}</b> {label(reply)}
                    </p>
                    {used.includes(row.id) ? (
                      <span className="kb-gap__used" role="status">{gaps.used}</span>
                    ) : canUse ? (
                      <button
                        type="button"
                        className="kb-code__btn kb-rv__all"
                        // 번역이 오는 중에 누르면 원문이 들어간다 — 기다린다.
                        disabled={waiting}
                        onClick={() => onUse({ id: row.id, text: reply, lang: text?.reply ? locale : (row.replyLang ?? locale) })}
                      >
                        {gaps.use}
                      </button>
                    ) : null}
                  </>
                ) : (
                  <p className="kb-gap__r">{gaps.noReply}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {rows && rows.length > shown.length ? (
        <button
          type="button"
          className="kb-code__btn kb-rv__all"
          onClick={() => {
            setAll(true);
            listRef.current?.focus({ preventScroll: true });
          }}
        >
          {fill(gaps.showAll, { n: rows.length })}
        </button>
      ) : null}
      {rows && all && count > rows.length ? <p className="kb-sec__line">{fill(gaps.recentOnly, { n: rows.length })}</p> : null}
    </div>
  );
}

const CHANNELS: Readonly<Record<string, string>> = { airbnb: "Airbnb", booking: "Booking.com" };
/** 브랜드 이름이 정해진 채널만 — 다른 채널은 저장된 값을 그대로 찍지 않는다. */
const channelName = (channel: string) => CHANNELS[channel.toLowerCase()] ?? null;

/** 「제외 내역」 — 한 번에 뺀 질문이 한 줄. */
export function KbGapExcludedPanel({
  copy,
  gaps,
  locale,
  timeZone,
  canWrite,
  topicName,
  buildingName,
  onClose,
  onRestored,
  onError,
}: Common & { onClose: () => void; onRestored: () => void; onError: () => void }) {
  const [rows, setRows] = useState<KbGapExcluded[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const localeTag = adminLocaleTag(locale);
  useEffect(() => {
    let alive = true;
    void listExcludedKnowledgeGaps()
      .catch(() => null)
      .then((res) => {
        if (!alive) return;
        if (res?.ok) setRows(res.excluded);
        else setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [attempt]);
  const restore = async (row: KbGapExcluded) => {
    setBusy(row.key);
    const res = await restoreKnowledgeGap({ topicKey: row.topicKey, dismissedAt: row.dismissedAt }).catch(() => null);
    setBusy(null);
    if (!res?.ok) return onError();
    setRows((prev) => prev?.filter((each) => each.key !== row.key) ?? null);
    onRestored();
  };
  return (
    <PanelFrame kicker={gaps.view} title={gaps.excludedLink} copy={copy} onClose={onClose}>
      <div className="panel__body">
        <p className="kb-sec__line">{gaps.excludedIntro}</p>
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
        ) : rows === null ? (
          <p className="kb-sec__line" role="status">{copy.loading}</p>
        ) : rows.length === 0 ? (
          <p className="kb-sec__line">{gaps.excludedEmpty}</p>
        ) : (
          <ul className="kb-rv__evidence">
            {rows.map((row) => (
              <li key={row.key}>
                <span className="kb-rv__choice-meta">
                  {[
                    topicName(row.topicKey),
                    ...row.buildingIds.map((id) => (id ? buildingName(id) : gaps.unknownBuilding)),
                    fill(gaps.questions, { n: row.count }),
                    fill(gaps.excludedOn, { date: kbImportDay(row.dismissedAt, localeTag, timeZone) }),
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </span>
                <p>{row.question ?? gaps.noText}</p>
                {canWrite ? (
                  <button type="button" className="kb-code__btn kb-rv__all" disabled={busy !== null} aria-busy={busy === row.key} onClick={() => void restore(row)}>
                    {gaps.restore}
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
