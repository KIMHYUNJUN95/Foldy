"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { exportAiPerformanceReport, exportAiPerformanceWorkbook } from "@/actions/ai-performance";
import { AUTO_REPLY_PATH, compareHref } from "@/components/admin/ai-auto-reply/auto-reply-view";
import { AdminDateRangePicker } from "@/components/admin/shared/admin-date-range-picker";
import { AdminExportButtons, type AdminExportLabels } from "@/components/admin/shared/admin-export-buttons";
import { ADMIN_TOAST_ERROR_MS, AdminToast, useAdminToast } from "@/components/admin/shared/admin-toast";
import { adminLocaleTag } from "@/lib/admin-export-meta";
import type { AiAutoReplyCopy } from "@/lib/ai-auto-reply-i18n";
import type { AiPerformanceCopy } from "@/lib/ai-performance-i18n";
import { countText, durationText, fillText, latestWeek, longDate, numberText, performanceHref, topicName, visibleParts } from "@/lib/ai/performance-format";
import { PERFORMANCE_MAX_DAYS, percentOf, periodDays, type PerformancePart, type PerformanceTopicRow, type PerformanceView } from "@/lib/ai/performance-model";
import type { Locale } from "@/lib/i18n";
import { ReplyTimeChart } from "./reply-time-chart";

const KB_PATH = "/admin/ai-replies";
/** 지식베이스 「답변 필요」 — 주제 하나만 여는 주소는 아직 없다. */
const NEEDS_ANSWER_PATH = `${KB_PATH}?view=gaps`;
const FIRST_TOPICS = 8;

type Common = { view: PerformanceView; copy: AiPerformanceCopy; locale: Locale };
type ModeNames = AiAutoReplyCopy["modes"];

export function PerformanceConsole({ view, copy, modes, shared, locale }: Common & { modes: ModeNames; shared: AdminExportLabels }) {
  if (view.neverStarted) return <NeverStarted copy={copy} canStart={view.canStart} />;
  return (
    <div className="pf">
      <Head view={view} copy={copy} shared={shared} locale={locale} />
      {view.total > 0 ? <Outcomes view={view} copy={copy} locale={locale} /> : null}
      <div className="pf-two">
        <ReplyTime view={view} copy={copy} locale={locale} />
        <Match view={view} copy={copy} locale={locale} />
      </div>
      {view.topics.length > 0 ? <Topics key={`${view.period.from}_${view.period.to}`} view={view} copy={copy} modes={modes} locale={locale} /> : null}
    </div>
  );
}

export function NeverStarted({ copy, canStart }: { copy: AiPerformanceCopy; canStart: boolean }) {
  return (
    <div className="pf">
      <div className="pf-empty">
        <h2>{copy.never.title}</h2>
        <p>{copy.never.body}</p>
        {canStart ? (
          <Link className="gm-btn gm-btn--primary" href={AUTO_REPLY_PATH}>
            {copy.never.start}
          </Link>
        ) : null}
      </div>
    </div>
  );
}

function headline(view: PerformanceView, copy: AiPerformanceCopy, locale: Locale): { title: string; body: string } {
  if (view.total === 0) return copy.none;
  const sent = view.parts.auto > 0;
  const one = view.total === 1;
  const title = sent ? (one ? copy.title.autoOne : copy.title.auto) : one ? copy.title.madeOne : copy.title.made;
  return {
    title: fillText(title, { t: numberText(view.total, locale), a: numberText(sent ? view.parts.auto : view.parts.prepared, locale) }),
    body: view.sending === "sending" ? fillText(view.autoTopics === 1 ? copy.sendingOne : copy.sending.sending, { n: view.autoTopics }) : copy.sending[view.sending],
  };
}

function Head({ view, copy, shared, locale }: Common & { shared: AdminExportLabels }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const { toast, showToast, dismiss } = useAdminToast();
  const { title, body } = headline(view, copy, locale);
  const { period } = view;

  function changePeriod(from: string, to: string) {
    // 「초기화」는 빈 값 — 기본 기간으로.
    const next = from && to ? { from, to } : view.defaultPeriod;
    if (periodDays(next) > PERFORMANCE_MAX_DAYS) {
      showToast(fillText(copy.rangeTooLong, { n: PERFORMANCE_MAX_DAYS }), false, ADMIN_TOAST_ERROR_MS);
      return;
    }
    const isDefault = next.from === view.defaultPeriod.from && next.to === view.defaultPeriod.to;
    startTransition(() => router.push(performanceHref(isDefault ? null : next), { scroll: false }));
  }

  return (
    <header className="pf-top" aria-busy={pending}>
      <div>
        <h2>{title}</h2>
        <p>{body}</p>
      </div>
      <div className="pf-tools">
        <AdminDateRangePicker
          from={period.from}
          to={period.to}
          onChange={changePeriod}
          localeTag={adminLocaleTag(locale)}
          ariaLabel={shared.pickRange}
          labels={{
            prevMonth: shared.datePrevMonth,
            nextMonth: shared.dateNextMonth,
            thisMonth: shared.dateThisMonth,
            reset: shared.dateReset,
            typeStart: shared.dateTypeStart,
            typeEnd: shared.dateTypeEnd,
            pickYear: shared.datePickYear,
            pickMonth: shared.datePickMonth,
            apply: shared.dateApply,
          }}
        />
        <AdminExportButtons
          onExportXls={() => exportAiPerformanceWorkbook(period)}
          onExportPdf={() => exportAiPerformanceReport(period)}
          disabled={view.total === 0 || pending}
          onToast={showToast}
          labels={shared}
        />
      </div>
      {toast ? <AdminToast message={toast.message} onDismiss={dismiss} /> : null}
    </header>
  );
}

const PART_LINKS: Partial<Record<PerformancePart, { href: string; label: "needAnswers" | "openKb" }>> = {
  nokb: { href: NEEDS_ANSWER_PATH, label: "needAnswers" },
  unknown: { href: KB_PATH, label: "openKb" },
};

function Outcomes({ view, copy, locale }: Common) {
  const parts = visibleParts(view, copy.parts);
  // 자동 발송이 없는 기간에는 「AI가 답변을 만듦」이 진한 보라다.
  const tone = (part: PerformancePart) => (part === "prepared" && view.parts.auto === 0 ? "auto" : part);
  return (
    <section className="pf-sec" aria-labelledby="pf-parts-title">
      <div>
        <h3 id="pf-parts-title">{copy.parts.title}</h3>
        <p className="pf-note">{copy.parts.note}</p>
      </div>
      <div className="pf-bar" aria-hidden="true">
        {parts.map(({ part, n }) => (n > 0 ? <i key={part} data-part={tone(part)} style={{ flexGrow: n }} /> : null))}
      </div>
      <ul className="pf-parts">
        {parts.map(({ part, name, desc, n }) => {
          const link = PART_LINKS[part];
          return (
            <li key={part}>
              <i data-part={tone(part)} aria-hidden="true" />
              <span>
                {name}
                {desc ? <small>{desc}</small> : null}
              </span>
              <b>{countText(n, copy, locale)}</b>
              <em>{percentOf(n, view.total)}%</em>
              {link && n > 0 ? (
                <Link className="pf-link" href={link.href}>
                  {copy.parts[link.label]}
                </Link>
              ) : (
                <span />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ReplyTime({ view, copy, locale }: Common) {
  const t = copy.replyTime;
  const latest = latestWeek(view.weeks);
  return (
    <section className="pf-sec" aria-labelledby="pf-time-title">
      <h3 id="pf-time-title">{t.title}</h3>
      {latest && latest.minutes !== null ? (
        <>
          <p className="pf-big">
            {durationText(latest.minutes, t)}
            <span>{fillText(t.median, { date: longDate(latest.monday, locale) })}</span>
          </p>
          <ReplyTimeChart weeks={view.weeks} startAt={view.startAt} copy={copy} locale={locale} />
          <p className="pf-note">{t.note}</p>
        </>
      ) : (
        <p className="pf-note">{t.empty}</p>
      )}
    </section>
  );
}

function Match({ view, copy, locale }: Common) {
  const t = copy.match;
  const { samples, same, matchPct, reaskPct, differences, minSamples, compareTopicKey } = view.match;
  const values = { c: numberText(samples, locale), s: numberText(same, locale) };
  return (
    <section className="pf-sec" aria-labelledby="pf-match-title">
      <h3 id="pf-match-title">
        {t.title}
        <span className="pf-when">{t.period}</span>
      </h3>
      {matchPct !== null ? (
        <>
          <p className="pf-big">
            {matchPct}%<span>{fillText(samples === 1 ? t.comparedOne : t.compared, values)}</span>
          </p>
          <div className="pf-prog" aria-hidden="true">
            <i style={{ width: `${matchPct}%` }} />
          </div>
          {reaskPct !== null ? <p className="pf-note">{fillText(t.reask, { n: reaskPct })}</p> : null}
        </>
      ) : (
        <>
          <p className={samples > 0 ? "pf-big" : "pf-big pf-big--none"}>{samples > 0 ? fillText(t.ratio, values) : t.none}</p>
          <p className="pf-note">{fillText(t.collecting, { n: minSamples })}</p>
        </>
      )}
      {differences.length > 0 ? (
        <div className="pf-df">
          <h4 id="pf-df-title">{t.differenceTitle}</h4>
          <ul aria-labelledby="pf-df-title">
            {differences.map(({ code, n }) => (
              <li key={code}>
                <span>{t.differences[code]}</span>
                <b>{countText(n, copy, locale)}</b>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {samples > 0 ? (
        <Link className="pf-link pf-link--start" href={compareTopicKey ? compareHref({ topicKey: compareTopicKey, filter: same < samples ? "different" : "same" }) : AUTO_REPLY_PATH}>
          {t.link}
        </Link>
      ) : null}
    </section>
  );
}

/** 「답변 필요」 보기에 나오는 주제인가 — 지운 주제 · 주제 없음 · 항상 직원 주제는 그 보기에 없다. */
const canImprove = (row: PerformanceTopicRow) => row.unanswered > 0 && row.key !== null && row.mode !== null && row.mode !== "staff";

function modeName(row: PerformanceTopicRow, copy: AiPerformanceCopy, modes: ModeNames): string {
  if (row.mode === null) return "–";
  return row.mode === "staff" ? copy.topics.staffOnly : modes[row.mode].name;
}

function Topics({ view, copy, modes, locale }: Common & { modes: ModeNames }) {
  const t = copy.topics;
  const [all, setAll] = useState(false);
  const firstNew = useRef<HTMLTableRowElement>(null);
  // 버튼이 사라지므로 초점을 새로 보인 첫 줄로 옮긴다.
  useEffect(() => {
    if (all) firstNew.current?.focus();
  }, [all]);

  const live = view.autoTopics > 0;
  const rows = all ? view.topics : view.topics.slice(0, FIRST_TOPICS);
  const hidden = view.topics.length - rows.length;
  const questions = view.parts.auto + view.parts.prepared + view.parts.nokb;
  const percent = (value: number | null) => (value === null ? <td className="m">{t.collecting}</td> : <td>{value}%</td>);
  return (
    <section className="pf-sec" aria-labelledby="pf-topics-title">
      <div>
        <h3 id="pf-topics-title">{t.title}</h3>
        <p className="pf-note pf-note--wide">
          {fillText(questions === 1 ? t.noteOne : t.note, { n: numberText(questions, locale) })} {t.scoreNote}
        </p>
      </div>
      <table className="pf-t" aria-labelledby="pf-topics-title">
        <thead>
          <tr>
            <th scope="col">{t.columns.topic}</th>
            <th scope="col">{t.columns.made}</th>
            <th scope="col">{t.columns.unanswered}</th>
            {live ? (
              <>
                <th scope="col">{t.columns.match}</th>
                <th scope="col">{t.columns.reask}</th>
                <th scope="col">{t.columns.mode}</th>
              </>
            ) : (
              <th scope="col">{t.columns.comparisons}</th>
            )}
            <th scope="col">
              <span className="gm-sr-only">{t.columns.action}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const name = topicName(row, t);
            return (
              <tr key={row.key ?? "none"} ref={index === FIRST_TOPICS ? firstNew : undefined} tabIndex={index === FIRST_TOPICS ? -1 : undefined}>
                <th scope="row">{name}</th>
                <td>{countText(row.made, copy, locale)}</td>
                <td>{countText(row.unanswered, copy, locale)}</td>
                {live ? (
                  <>
                    {percent(row.matchPct)}
                    {percent(row.reaskPct)}
                    <td className="m">{modeName(row, copy, modes)}</td>
                  </>
                ) : (
                  <td>{fillText(row.comparisons === 1 ? copy.timesOne : copy.times, { n: numberText(row.comparisons, locale) })}</td>
                )}
                <td>
                  {canImprove(row) ? (
                    <Link className="pf-link" href={NEEDS_ANSWER_PATH}>
                      {t.improve}
                      <span className="gm-sr-only"> {name}</span>
                    </Link>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {hidden > 0 ? (
        <button type="button" className="pf-link pf-link--start" onClick={() => setAll(true)}>
          {fillText(hidden === 1 ? t.moreOne : t.more, { n: hidden })}
        </button>
      ) : null}
    </section>
  );
}
