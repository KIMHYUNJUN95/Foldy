"use client";

// 유라 확인 카드(Y6-0 ②) — PC 패널 · 모바일 시트가 같은 부품을 쓴다. 대화 안에 뜨고, 끝나면 같은 자리에서 짧은 결과로 접힌다.
// 글은 전부 글자로만 그린다. 모양은 yura-card.css, 문구는 yura-card-text.ts, 상태는 use-yura-cards.ts.
import { Fragment, memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { AdminHoldButton } from "@/components/admin/shared/admin-hold-button";
import { yuraCardNow, yuraCardPhase, type YuraCardOp, type YuraCardPhase, type YuraHeldCard } from "@/components/ai/yura-chat/yura-card-model";
import { yuraBodyFault, yuraCardParts, yuraCardText, type YuraCardTexts, type YuraCardWords } from "@/components/ai/yura-chat/yura-card-text";
import { yuraEvidenceHref, type YuraChatSurface } from "@/components/ai/yura-chat/yura-chat-model";
import { yuraCardTexts } from "@/components/ai/yura-chat/yura-chat-store";
import { useBuildingName } from "@/components/shared/building-names";
import type { YuraCardLink, YuraCardView } from "@/lib/ai-yura/actions/proposal-model";
import { haptic } from "@/lib/haptics";
import type { Locale } from "@/lib/i18n";
import { yuraChatDictionary, type YuraCardCase, type YuraCardDictionary } from "@/lib/yura-chat-i18n";
import "@/components/ai/yura-chat/yura-card.css";

// ── 그림 ───────────────────────────────────────────────────────────────────

const PATHS = {
  arrow: ["M5 12h13", "m13 7 5 5-5 5"],
  back: ["M10 13 6 9l4-4", "M6 9h7a4.5 4.5 0 0 1 0 9h-2"],
  bang: ["M12 6.5v7", "M12 17.3v.01"],
  bell: ["M6 9a6 6 0 0 1 12 0c0 6 2.5 7 2.5 7h-17S6 15 6 9", "M10 20a2.2 2.2 0 0 0 4 0"],
  bellOff: ["M8.5 4.6A6 6 0 0 1 18 9c0 2 .3 3.5.8 4.6", "M6 9.5C6 15 3.5 16 3.5 16H16", "M10 20a2.2 2.2 0 0 0 4 0", "M4 4l16 16"],
  check: ["M6 12.5 10.5 17 18 8"],
  clock: ["M12 5.5V12l4.5 2.5"],
  down: ["m6 9 6 6 6-6"],
  lock: ["M7 11V8a5 5 0 0 1 10 0v3", "M5.5 11h13v9h-13Z"],
  out: ["M8 16 16 8M9.5 8H16v6.5"],
  pause: ["M9 7v10M15 7v10"],
  question: ["M9.3 9.2a2.8 2.8 0 1 1 4 2.6c-.9.4-1.3 1-1.3 2", "M12 17.4v.01"],
  stop: ["M12 8v5", "M12 16.5v.01", "M10.3 4 2.7 17.2A2 2 0 0 0 4.4 20h15.2a2 2 0 0 0 1.7-2.8L13.7 4a2 2 0 0 0-3.4 0Z"],
  swap: ["M5 9h13l-3.5-3.5", "M19 15H6l3.5 3.5"],
  undo: ["M9 14 4 9l5-5", "M4 9h10a6 6 0 0 1 0 12h-3"],
  up: ["m6 15 6-6 6 6"],
  view: ["M12 19V6", "m6.5 11.5 5.5-5.5 5.5 5.5"],
  x: ["M8 8l8 8M16 8l-8 8"],
} as const;
type IconName = keyof typeof PATHS;
const HEAVY: Partial<Record<IconName, number>> = { back: 2.2, bang: 2.6, check: 2.6, clock: 2.4, lock: 2, pause: 2.6, question: 2.3, swap: 2.2, view: 2, x: 2.2 };
function Icon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={HEAVY[name] ?? 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

type Tone = "ok" | "warn" | "bad" | "plain";
const LOOK: Record<YuraCardCase, readonly [Tone, IconName | "spin"]> = {
  ai_off: ["bad", "pause"],
  bundle_off: ["bad", "lock"],
  cancelled: ["plain", "x"],
  changed: ["warn", "bang"],
  company_changed: ["bad", "swap"],
  checking: ["plain", "spin"],
  checking_undo: ["plain", "spin"],
  consent_required: ["bad", "lock"],
  done: ["ok", "check"],
  elsewhere: ["plain", "check"],
  expired: ["plain", "clock"],
  failed: ["bad", "x"],
  forbidden: ["bad", "lock"],
  gone: ["plain", "x"],
  late: ["plain", "spin"],
  late_unknown: ["warn", "question"],
  lost: ["plain", "spin"],
  new_card: ["plain", "swap"],
  no_permission: ["bad", "x"],
  not_found: ["bad", "x"],
  other_company: ["bad", "swap"],
  partial: ["warn", "bang"],
  send_failed: ["bad", "x"],
  undo_company: ["bad", "swap"],
  undo_failed: ["bad", "x"],
  undo_permission: ["bad", "x"],
  undo_unknown: ["warn", "question"],
  undoing: ["plain", "spin"],
  undone: ["plain", "back"],
  undone_partial: ["warn", "bang"],
  unknown: ["warn", "question"],
  unreadable: ["warn", "bang"],
};
/** 이 경우에 여는 화면 — 보기 · 먼저 확인 · 거기서 직접 하기. */
const LINK: Partial<Record<YuraCardCase, "linkView" | "linkCheck" | "linkDo">> = {
  ai_off: "linkDo", bundle_off: "linkDo", consent_required: "linkDo",
  done: "linkView", elsewhere: "linkView", not_found: "linkView", partial: "linkView", send_failed: "linkView", undone_partial: "linkView",
  checking: "linkCheck", checking_undo: "linkCheck", late_unknown: "linkCheck", lost: "linkCheck", undo_company: "linkCheck", undo_failed: "linkCheck", undo_unknown: "linkCheck", unknown: "linkCheck",
};

/** 이름 가운데서 줄이 갈리지 않게. */
function Named({ text }: { text: string }) {
  return yuraCardParts(text).map((part, index) =>
    index % 2 === 1 ? (
      <span key={index} className="yc-act__name">
        {part}
      </span>
    ) : (
      <Fragment key={index}>{part}</Fragment>
    ),
  );
}

/** 0.3초 안에 끝나면 도는 표시를 띄우지 않는다. */
function useSlow(busy: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => setSlow(true), 300);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [busy]);
  return busy && slow;
}

// ── 기다리는 카드 ───────────────────────────────────────────────────────────

const FEW_ROWS = 3;

function CardTable({ text, view, t }: { text: YuraCardTexts; view: YuraCardView; t: YuraCardDictionary }) {
  const [all, setAll] = useState(false);
  const table = view.card.table;
  if (!table || table.rows.length === 0) return null;
  // 접었을 때도 「새로 바뀜」 은 보여야 한다 — 앞으로 당긴다.
  const rows = all || table.rows.length <= FEW_ROWS ? table.rows : [...table.rows.filter((row) => row.changed), ...table.rows.filter((row) => !row.changed)].slice(0, FEW_ROWS);
  const three = table.columns.length === 3;
  return (
    <>
      <table className="yc-act__tb" role="table">
        <thead role="rowgroup">
          <tr role="row">
            {table.columns.map((column) => (
              <th key={column} scope="col" role="columnheader">
                {text.word(column)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row) => (
            <tr key={row.id} role="row">
              <td role="cell">{text.value(row.label)}</td>
              <td role="cell">
                {row.before ? text.value(row.before, true) : "—"}
                {row.changed ? <em>{t.changed}</em> : null}
              </td>
              {three ? (
                <td role="cell">
                  <span>
                    <Icon name="arrow" />
                    {row.after ? text.value(row.after, true) : "—"}
                  </span>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
      {table.rows.length > FEW_ROWS ? (
        <button type="button" className="yc-act__more" aria-expanded={all} onClick={() => setAll((value) => !value)}>
          {all ? t.showLess : t.showAll.replace("{count}", String(table.rows.length))}
          <Icon name={all ? "up" : "down"} />
        </button>
      ) : null}
    </>
  );
}

function Effect({ icon, children }: { icon: IconName; children: string }) {
  return (
    <li>
      <Icon name={icon} />
      <span>
        <Named text={children} />
      </span>
    </li>
  );
}

function Ask({
  view,
  phase,
  text,
  t,
  draft,
  titleId,
  onDraft,
  onAct,
  onBack,
  onSay,
}: {
  view: YuraCardView;
  phase: Extract<YuraCardPhase, { kind: "ask" }>;
  text: YuraCardTexts;
  t: YuraCardDictionary;
  draft: string | null;
  titleId: string;
  onDraft: (value: string) => void;
  onAct: (op: YuraCardOp) => void;
  onBack: () => void;
  onSay: (text: string) => void;
}) {
  const { card } = view;
  const high = view.risk === "high";
  const second = high && phase.step === 2;
  const busy = phase.busy !== null;
  const slow = useSlow(busy);
  const fieldId = useId();
  const everyone = card.notify.kind === "everyone";
  const body = card.body;
  const editing = Boolean(body?.editable && high && !second);
  const written = draft ?? body?.text ?? "";
  const fault = editing && body ? yuraBodyFault(written, body.maxLength) : null;

  // 단계가 바뀐 뒤 0.5초는 누름을 받지 않는다 — 두 번 두드려 바로 나가는 일을 막는다.
  const armedAt = useRef(0);
  const step = phase.step;
  const shownStep = useRef(step);
  useLayoutEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    armedAt.current = performance.now() + 500;
  }, [step]);
  const press = (run: () => void) => () => {
    if (busy || performance.now() < armedAt.current) return;
    haptic("light");
    run();
  };

  const goOp: YuraCardOp = high && !second ? "review" : "run";
  const goLabel = high && !second ? (card.outside ? t.nextRecipient : t.next) : text.button;
  const go = press(() => onAct(goOp));
  const spinning = slow && phase.busy !== "cancel";
  const doing = spinning && goOp === "run" ? text.busy : null;
  // 오래 걸리면 버튼 글만 바뀐다 — 보지 않는 사람에게도 알린다.
  useEffect(() => {
    if (doing) onSay(doing);
  }, [doing, onSay]);

  // 꾹 누르기 — 짧게 누르면 누르는 법을 보이고, 꾹 누를 수 없는 누름(낭독기 · 음성 조작)은 한 번 더 확인한다.
  const hintId = useId();
  const holds = card.press === "hold" && goOp === "run";
  const [hint, setHint] = useState<"short" | "again" | null>(null);
  const againAt = useRef(0);
  const assist = () => {
    if (hint === "again") {
      if (performance.now() < againAt.current) return;
      setHint(null);
      go();
      return;
    }
    againAt.current = performance.now() + 500;
    setHint("again");
  };
  const goText = (
    <>
      {spinning ? <span className="yc-act__spin" aria-hidden="true" /> : null}
      <span>{doing ?? goLabel}</span>
    </>
  );
  // 둘째 단계는 대상을 한 줄로 다시 말한다.
  const context = second ? [card.outside?.channel, ...text.subtitle, ...text.fields.map((field) => field.value)] : text.subtitle;
  const line = context.filter(Boolean).join(t.sep);
  const top = second
    ? []
    : [...(card.outside && text.outside ? [["out", text.outside] as const] : []), ...(everyone && text.notified ? [["bell", text.notifyText()] as const] : [])];
  // 받는 직원은 어느 단계에서나 보인다. 밖으로 나가는 카드에 받는 직원이 없으면 알림 이야기를 하지 않는다.
  const effects: (readonly [IconName, string])[] = [];
  if (second ? text.notified : !text.notified ? !card.outside : !everyone) effects.push([text.notified ? "bell" : "bellOff", text.notifyText()]);
  if (!second && card.undoable) effects.push(["undo", text.undoText()]);

  return (
    <div className="yc-act__in" key={second ? "second" : "first"} data-second={second ? "" : undefined}>
      <header className="yc-act__head">
        <h3 id={titleId} className="yc-act__title" data-card-title="" tabIndex={-1}>
          {second ? text.confirm : text.title}
        </h3>
        <span className="yc-act__until">{text.until}</span>
      </header>
      {line ? <p className="yc-act__ctx">{line}</p> : null}
      {top.length > 0 ? (
        <ul className="yc-act__fx yc-act__fx--top">
          {top.map(([icon, content]) => (
            <Effect key={icon} icon={icon}>
              {content}
            </Effect>
          ))}
        </ul>
      ) : null}
      {!second && text.fields.length > 0 ? (
        <dl className="yc-act__kv">
          {text.fields.map((field, index) => (
            <div key={index}>
              <dt>{field.label}</dt>
              <dd>
                {field.value}
                {field.changed ? <em>{t.changed}</em> : null}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      <CardTable text={text} view={view} t={t} />
      {editing ? (
        <div className="yc-act__field">
          <label htmlFor={fieldId}>{t.bodyLabel}</label>
          <textarea id={fieldId} value={written} readOnly={busy} aria-invalid={fault !== null || undefined} onChange={(event) => onDraft(event.target.value)} />
        </div>
      ) : body ? (
        <p className="yc-act__quote">{body.text}</p>
      ) : null}
      {effects.length > 0 ? (
        <ul className="yc-act__fx">
          {effects.map(([icon, content]) => (
            <Effect key={icon} icon={icon}>
              {content}
            </Effect>
          ))}
        </ul>
      ) : null}
      <div className="yc-act__foot">
        {card.undoable ? null : (
          <p className="yc-act__no">
            <Icon name="stop" />
            <span>{text.noUndo}</span>
          </p>
        )}
        {phase.note || fault ? (
          <p className="yc-act__note" role="alert">
            {fault ? text.note(fault, null) : text.note(phase.note!, phase.why)}
          </p>
        ) : null}
        {holds ? (
          <p id={hintId} className={hint ? "yc-act__hint" : "sr-only"} role="status">
            {hint === "again" ? t.holdAgain : t.holdHint}
          </p>
        ) : null}
        {/* 글을 고치다 버튼을 누르면 초점이 먼저 빠져 화면이 밀린다 — 누르는 동안 초점을 그대로 둔다. */}
        <div className="yc-act__acts" aria-busy={busy} onMouseDown={(event) => (editing ? event.preventDefault() : undefined)}>
          <button type="button" className="yc-act__btn" aria-disabled={busy || undefined} onClick={press(second ? onBack : () => onAct("cancel"))}>
            {slow && phase.busy === "cancel" ? <span className="yc-act__spin" aria-hidden="true" /> : null}
            <span>{second ? t.back : t.cancel}</span>
          </button>
          {holds ? (
            <AdminHoldButton
              className="yc-act__btn yc-act__btn--go"
              busy={busy}
              describedBy={hintId}
              onAssist={assist}
              onConfirm={() => {
                setHint(null);
                go();
              }}
              onShort={() => setHint("short")}
            >
              {goText}
            </AdminHoldButton>
          ) : (
            <button
              type="button"
              className={`yc-act__btn yc-act__btn--${goOp === "review" ? "next" : "go"}`}
              aria-disabled={busy || fault !== null || undefined}
              onClick={fault ? undefined : go}
            >
              {goText}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ── 끝난 카드 ───────────────────────────────────────────────────────────────

function End({
  view,
  phase,
  text,
  t,
  draft,
  surface,
  titleId,
  onAct,
  onReopen,
  onRefresh,
  onNavigate,
}: {
  view: YuraCardView;
  phase: Extract<YuraCardPhase, { kind: "end" }>;
  text: YuraCardTexts;
  t: YuraCardDictionary;
  draft: string | null;
  surface: YuraChatSurface;
  titleId: string;
  onAct: (op: YuraCardOp) => void;
  onReopen: () => void;
  onRefresh: () => void;
  onNavigate: () => void;
}) {
  const { at } = phase;
  const { card, result } = view;
  const [tone, icon] = LOOK[at];
  const failures = at === "undone_partial" ? result?.undo : at === "partial" || at === "failed" ? result : null;
  const failed = card.trimmed ? [] : (failures?.failed.slice(0, 5) ?? []);
  const more = (failures?.failedCount ?? 0) - failed.length;
  // 고친 글 — 아직 저장하지 않은 것까지. 바뀐 것이 없는 끝에서만 보인다(다시 확인하기에 이어진다).
  const edited = draft !== null && draft !== card.body?.text ? draft : card.body?.edited ? card.body.text : null;
  const kept = phase.recheck || at === "late" || at === "late_unknown" ? edited : null;
  const { sub, title } = text.endText(at, phase.note ? null : phase.why, phase.recheck && card.body?.editable ? (edited ? "edited" : at === "send_failed" ? "written" : null) : null);
  // 다시 확인하기가 글 때문에 막혔으면 비었는지 긴지 말한다.
  const note = phase.note === "invalid_text" && card.body ? (yuraBodyFault(edited ?? card.body.text, card.body.maxLength) ?? phase.note) : phase.note;
  const linkKind = LINK[at];
  const link: YuraCardLink | undefined = result?.link ?? card.link;
  const href = linkKind && link && typeof link.href === "string" ? yuraEvidenceHref(surface, { ...link, kind: "card" }) : null;
  const label = href && text.place && linkKind ? t[linkKind].replace("{place}", () => text.place ?? "") : null;
  const undoLabel = view.status === "partial" && result ? t.undoCount.replace("{count}", String(result.done)) : t.undo;
  const checking = at === "lost" || at === "checking" || at === "checking_undo";
  const waiting = at === "undoing" || at === "late" || checking;
  const slow = useSlow(waiting);
  const actions: ReactNode[] = [];
  if (phase.undo && !waiting) {
    actions.push(
      <button key="undo" type="button" className="yc-act__link" onClick={() => onAct("undo")}>
        {undoLabel} <span className="yc-act__when">{t.untilUndo.replace("{time}", text.clock(view.undoUntil ?? view.expiresAt))}</span>
      </button>,
    );
  }
  if (phase.recheck) {
    actions.push(
      <button key="recheck" type="button" className="yc-act__link" onClick={() => onAct("recheck")}>
        {t.recheck}
      </button>,
    );
  }
  if (phase.reopen) {
    actions.push(
      <button key="reopen" type="button" className="yc-act__link" onClick={onReopen}>
        {t.reopen}
      </button>,
    );
  }
  if (checking || at === "late_unknown") {
    actions.push(
      <button key="status" type="button" className="yc-act__link" onClick={onRefresh}>
        {t.checkStatus}
      </button>,
    );
  }
  if (href && label) {
    actions.push(
      <Link key="link" href={href} className="yc-act__link" onClick={onNavigate}>
        {label}
        <Icon name="out" />
      </Link>,
    );
  }

  return (
    <>
      <div className="yc-act__end">
        <span className="yc-act__mark" data-tone={tone}>
          {icon === "spin" ? slow ? <span className="yc-act__spin" aria-hidden="true" /> : null : <Icon name={icon} />}
        </span>
        <div className="yc-act__endtext">
          <strong id={titleId} data-card-title="" tabIndex={-1}>
            {title}
          </strong>
          {sub ? <p>{sub}</p> : null}
          {card.trimmed ? <p>{t.trimmed}</p> : null}
        </div>
      </div>
      {failed.length > 0 ? (
        <ul className="yc-act__fails">
          {failed.map((item, index) => (
            <li key={index}>
              {text.value(item.label)}
              <span>{text.why(item.why) ?? t.itemReason[item.reason]}</span>
            </li>
          ))}
          {more > 0 ? <li>{t.moreFailed.replace("{count}", String(more))}</li> : null}
        </ul>
      ) : null}
      {kept ? (
        <p className="yc-act__quote">
          <b>{t.bodyEdited}</b>
          {kept}
        </p>
      ) : null}
      {note ? (
        <p className="yc-act__note" role="alert">
          {text.note(note, phase.why)}
        </p>
      ) : null}
      {actions.length > 0 ? <div className="yc-act__links">{actions}</div> : null}
    </>
  );
}

// ── 카드 한 장 ──────────────────────────────────────────────────────────────

/** 대화 안에서 그 카드의 제목(초점을 받을 자리). */
export const findYuraCardTitle = (root: Element | null, id: string): HTMLElement | null => root?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"] [data-card-title]`) ?? null;

const TITLE_GAP = 20;
/**
 * 제목으로 초점을 옮기고, 가려져 있으면 대화 영역만 움직인다. `scrollIntoView` 는 넘침을 숨긴 바깥 틀(패널 · 시트)까지 밀어
 * 머리줄이 사라지므로 쓰지 않는다.
 */
export function showYuraCardTitle(title: HTMLElement | null, smooth = false) {
  title?.focus({ preventScroll: true });
  const scroll = title?.closest<HTMLElement>(".yc-scroll");
  if (!title || !scroll) return;
  const at = title.getBoundingClientRect();
  const view = scroll.getBoundingClientRect();
  if (at.top >= view.top && at.bottom <= view.bottom) return;
  scroll.scrollBy({ behavior: smooth && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto", top: at.top - view.top - TITLE_GAP });
}

export type YuraCardHandlers = {
  act: (id: string, op: YuraCardOp, text?: string) => void;
  back: (id: string) => void;
  reopen: (id: string) => void;
  refresh: () => void;
  /** 초점이 옮겨 가지 않은 바뀜을 화면 낭독기에 알린다. */
  say: (text: string) => void;
  navigate: () => void;
};

export const YuraActionCard = memo(function YuraActionCard({
  held,
  now,
  locale,
  timeZone,
  surface,
  on,
}: {
  held: YuraHeldCard;
  now: number;
  locale: Locale;
  timeZone: string;
  surface: YuraChatSurface;
  on: YuraCardHandlers;
}) {
  const t = yuraChatDictionary[locale].card;
  const building = useBuildingName();
  const { id } = held.view;
  const titleId = useId();
  const [draft, setDraft] = useState<string | null>(() => yuraCardTexts.get(id));
  const words = useMemo<YuraCardWords>(() => ({ building, locale, t, timeZone }), [building, locale, t, timeZone]);
  const text = useMemo(() => yuraCardText(held.view, words), [held.view, words]);
  const view = yuraCardNow(held, now);
  const phase = yuraCardPhase(held, now, text.readable);
  const act = (op: YuraCardOp) => {
    const changed = draft !== null && draft !== held.view.card.body?.text ? draft : undefined;
    on.act(id, op, op === "review" || op === "recheck" ? changed : undefined);
  };

  // 바뀐 자리 — 누른 사람의 초점을 새 제목으로 옮기고, 다른 곳을 보고 있으면 조용히 읽어 주기만 한다.
  const boxRef = useRef<HTMLElement | null>(null);
  const inside = useRef(false);
  const heightRef = useRef<number | null>(null);
  useEffect(() => {
    const box = boxRef.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      heightRef.current = box.offsetHeight;
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  const face = phase.kind === "ask" ? `ask${phase.step}` : `end:${phase.at}`;
  const shown = useRef(face);
  const { say } = on;
  const { replacedBy } = held.view;
  const replaced = useRef(replacedBy);
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box || (shown.current === face && replaced.current === replacedBy)) return;
    const turned = shown.current !== face;
    shown.current = face;
    replaced.current = replacedBy;
    const before = heightRef.current;
    const height = box.offsetHeight;
    // 접힐 때만 — 커질 때는 바로(맨 아래를 따라가는 스크롤과 어긋나지 않게).
    if (turned && before !== null && before > height && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      box.animate([{ height: `${before}px`, overflow: "clip" }, { height: `${height}px`, overflow: "clip" }], { duration: face.startsWith("end:und") ? 160 : 200, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
    }
    const title = document.getElementById(titleId);
    // 새 카드가 나왔으면 그 카드로 간다.
    const next = replacedBy ? findYuraCardTitle(box.closest(".yc-msgs"), replacedBy) : null;
    const focused = document.activeElement;
    const mine = inside.current && (!focused || focused === document.body || box.contains(focused));
    // 초점이 이미 제목에 있으면 다시 옮겨도 읽히지 않는다.
    const unheard = !mine || next !== null || focused === title;
    if (mine) showYuraCardTitle(next ?? title);
    // 시간이 지나 서버에 묻는 잠깐은 읽지 않는다 — 곧 답이 온다.
    if (turned && unheard && face !== "end:late") say(Array.from(title?.parentElement?.children ?? [], (child) => child.textContent).join(" "));
  }, [face, replacedBy, say, titleId]);

  return (
    <section
      ref={boxRef}
      className={phase.kind === "ask" ? "yc-act" : "yc-act yc-act--end"}
      role="group"
      aria-labelledby={titleId}
      data-card={id}
      data-face={face}
      data-arrived={held.arrived ? "" : undefined}
      onFocus={() => {
        inside.current = true;
      }}
      onBlur={(event) => {
        // 버튼이 없어지며 초점이 빠진 것(relatedTarget 없음)은 여전히 이 카드의 초점으로 본다.
        if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) inside.current = false;
      }}
    >
      {phase.kind === "ask" ? (
        <Ask
          view={view}
          phase={phase}
          text={text}
          t={t}
          draft={draft}
          titleId={titleId}
          onDraft={(value) => {
            setDraft(value);
            yuraCardTexts.set(id, value);
          }}
          onAct={act}
          onBack={() => on.back(id)}
          onSay={say}
        />
      ) : (
        <End
          view={view}
          phase={phase}
          text={text}
          t={t}
          draft={draft}
          surface={surface}
          titleId={titleId}
          onAct={(op) => {
            haptic("light");
            act(op);
          }}
          onReopen={() => on.reopen(id)}
          onRefresh={on.refresh}
          onNavigate={on.navigate}
        />
      )}
    </section>
  );
});

/** 화면 밖에서 기다리는 카드 — 입력 칸 위 한 줄. */
export function YuraWaitBar({ held, locale, timeZone, below, onOpen }: { held: YuraHeldCard; locale: Locale; timeZone: string; below: boolean; onOpen: () => void }) {
  const t = yuraChatDictionary[locale].card;
  const building = useBuildingName();
  const text = yuraCardText(held.view, { building, locale, t, timeZone });
  return (
    <button type="button" className="yc-wait" onClick={onOpen}>
      <span>{`${text.title}${t.sep}${text.until}`}</span>
      <b data-below={below ? "" : undefined}>
        {t.waitView}
        <Icon name="view" />
      </b>
    </button>
  );
}
