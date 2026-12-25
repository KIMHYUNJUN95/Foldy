"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import { listAutoReplyComparisons, translateAutoReplyComparisons } from "@/actions/ai-auto-reply";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import {
  AUTO_REPLY_COMPARE_FILTERS,
  AUTO_REPLY_COMPARE_PAGE,
  type AutoReplyCompareCursor,
  type AutoReplyCompareFilter,
  type AutoReplyComparisonItem,
  type AutoReplyComparisonPage,
  type AutoReplyComparisonTranslation,
  type AutoReplyTopic,
  type AutoReplyTranslationGap,
  type AutoReplyView,
} from "@/lib/ai/auto-reply-types";
import type { AiAutoReplyCopy } from "@/lib/ai-auto-reply-i18n";
import { isStaffViewLang, type StaffViewLang } from "@/lib/guest-messages/inbox-model";
import type { Locale } from "@/lib/i18n";
import { compareDate, compareSummary, fill } from "./auto-reply-view";

type Copy = AiAutoReplyCopy["compare"];
export type ViewLangOption = { value: StaffViewLang | null; label: string };

// ── 글 한 칸 ─────────────────────────────────────────────────────────────────

/** 한글만 낱말 단위로 줄을 바꾼다 — 일본어 · 중국어에 걸면 줄이 어색하게 끊긴다. 가린 자리의 이름표([와이파이 정보])는 보는 사람 언어라 뺀다. */
function isKorean(text: string): boolean {
  const words = text.replace(/\[[^\]]*\]/g, "");
  return /\p{Script=Hangul}/u.test(words) && !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(words);
}

/** 넉 줄이 넘으면 접고 「더 보기」. 접히는지는 실제로 그려 본 높이로 안다(언어 · 화면 폭마다 다르다). */
function LongText({ text, more }: { text: string; more: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const measure = () => setOver(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, open]);
  return (
    <>
      <p ref={ref} className="ac__text" data-open={open || undefined} data-ko={isKorean(text) || undefined}>
        {text}
      </p>
      {over && !open ? (
        <button
          type="button"
          className="ar-link"
          onClick={() => {
            setOpen(true);
            // 버튼이 사라지니 초점은 펼친 글로.
            ref.current?.setAttribute("tabindex", "-1");
            ref.current?.focus({ preventScroll: true });
          }}
        >
          {more}
        </button>
      ) : null}
    </>
  );
}

const Muted = ({ children }: { children: ReactNode }) => <p className="ac__muted">{children}</p>;

function CompareRow({
  item,
  translated,
  filter,
  copy,
  channels,
  locale,
  timeZone,
}: {
  item: AutoReplyComparisonItem;
  translated: AutoReplyComparisonTranslation | undefined;
  filter: AutoReplyCompareFilter;
  copy: Copy;
  channels: AiAutoReplyCopy["channels"];
  locale: Locale;
  timeZone: string;
}) {
  const question = translated?.question ?? item.question;
  const ai = translated?.ai ?? item.ai;
  const meta = [compareDate(item.askedAt, locale, timeZone), (channels as Record<string, string>)[item.channel ?? ""], item.building].filter(Boolean).join(" · ");
  const { staff } = item;
  return (
    <tr>
      {filter === "different" ? <th scope="row">{item.difference ? copy.differences[item.difference] : <span className="ac__muted">{copy.noDifference}</span>}</th> : null}
      <td>
        {question ? <LongText text={question} more={copy.more} /> : <Muted>{copy.missing}</Muted>}
        <div className="ac__meta">
          <span>{meta}</span>
          <Link className="ar-link" href={`/admin/messages?c=${item.conversationId}`}>
            {copy.open}
          </Link>
          {item.counted ? null : <span>{copy.notCounted}</span>}
          {item.reasked && filter !== "reasked" ? <span className="ac__asked">{copy.askedAgain}</span> : null}
        </div>
      </td>
      <td>{ai ? <LongText text={ai} more={copy.more} /> : <Muted>{copy.missing}</Muted>}</td>
      <td>
        {staff.kind === "reply" ? (
          <LongText text={translated?.staff ?? staff.text} more={copy.more} />
        ) : (
          <Muted>{staff.kind === "as_is" ? copy.asIs : staff.kind === "ai_sent" ? copy.aiSent : copy.missing}</Muted>
        )}
      </td>
    </tr>
  );
}

/** 기다리는 동안의 줄 — 글이 들어올 자리와 같은 칸. */
function SkeletonRows({ columns }: { columns: number }) {
  const widths = [[60], [80, 55], [92, 64], [88, 48]].slice(4 - columns);
  return [0, 1, 2, 3].map((row) => (
    <tr key={row} aria-hidden="true">
      {widths.map((lines, column) => (
        <td key={column}>
          {lines.map((width) => (
            <div key={width} className="ac-sk" style={{ width: `${width}%` }} />
          ))}
        </td>
      ))}
    </tr>
  ));
}

// ── 화면 ─────────────────────────────────────────────────────────────────────

type Shelf = { items: AutoReplyComparisonItem[]; next: AutoReplyCompareCursor | null; failed: null | "offline" | "server" };

/**
 * 비교 보기 — 한 주제의 AI 답과 직원 답을 나란히. docs/product/51d §5-9.
 * 주제가 바뀌면 새로 그린다(`key`). 필터마다 받은 목록을 들고 있어 오가도 다시 받지 않는다.
 */
export function ComparisonsView({
  topic,
  view,
  copy: all,
  locale,
  filter,
  viewLangOptions,
  fixHref,
  modeSelect,
  onFilter,
  onBack,
}: {
  topic: AutoReplyTopic;
  view: Pick<AutoReplyView, "thresholds" | "timezone">;
  copy: AiAutoReplyCopy;
  locale: Locale;
  filter: AutoReplyCompareFilter;
  viewLangOptions: ViewLangOption[];
  /** 답변을 고칠 수 있는 사람에게만. */
  fixHref: string | null;
  modeSelect: ReactNode;
  onFilter: (next: AutoReplyCompareFilter) => void;
  onBack: () => void;
}) {
  const copy = all.compare;
  const [shelves, setShelves] = useState<Partial<Record<AutoReplyCompareFilter, Shelf>>>({});
  const [stats, setStats] = useState<AutoReplyComparisonPage["stats"]>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  /** 「더 보기」가 실패한 필터 — 그새 다른 필터로 옮겼으면 거기에는 알리지 않는다. */
  const [moreFailed, setMoreFailed] = useState<AutoReplyCompareFilter | null>(null);
  const loading = useRef(new Set<AutoReplyCompareFilter>());
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLTableSectionElement>(null);
  /** 이어 받은 첫 줄 — 누른 「더 보기」가 사라질 수 있어 초점을 그리로 옮긴다. */
  const focusRow = useRef<number | null>(null);
  /** 지금 보는 필터 — 이어 받는 사이 옮겼으면 초점을 건드리지 않는다. */
  const shownFilter = useRef(filter);
  useEffect(() => {
    shownFilter.current = filter;
  }, [filter]);
  const shelf = shelves[filter];

  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  useEffect(() => {
    if (focusRow.current === null) return;
    const row = body.current?.rows[focusRow.current];
    focusRow.current = null;
    row?.setAttribute("tabindex", "-1");
    row?.focus({ preventScroll: true });
  }, [shelf]);

  const topicKey = topic.key;
  useEffect(() => {
    if (shelf || loading.current.has(filter)) return;
    const inFlight = loading.current;
    inFlight.add(filter);
    void listAutoReplyComparisons({ topicKey, filter })
      .catch(() => null)
      .then((result) => {
        inFlight.delete(filter);
        if (result?.ok && result.page.stats) setStats(result.page.stats);
        setShelves((current) => ({ ...current, [filter]: result?.ok ? { items: result.page.items, next: result.page.next, failed: null } : { items: [], next: null, failed: result ? "server" : "offline" } }));
      });
  }, [shelf, filter, topicKey]);

  async function loadMore() {
    if (!shelf?.next || loadingMore) return;
    setLoadingMore(true);
    setMoreFailed(null);
    const result = await listAutoReplyComparisons({ topicKey, filter, cursor: shelf.next }).catch(() => null);
    setLoadingMore(false);
    if (!result?.ok) {
      setMoreFailed(filter);
      return;
    }
    const { items, next } = result.page;
    if (shownFilter.current === filter && (document.activeElement === document.body || document.activeElement?.closest(".ac-more"))) focusRow.current = shelf.items.length;
    setShelves((current) => ({ ...current, [filter]: { items: [...(current[filter]?.items ?? []), ...items], next, failed: null } }));
  }

  const { translations, translating, gap, lang, setLang } = useTranslations(shelf?.items ?? []);

  function pickFilter(next: AutoReplyCompareFilter) {
    setMoreFailed(null);
    onFilter(next);
  }

  const counts: Record<AutoReplyCompareFilter, number | null> = stats
    ? {
        // 목록에는 점수에서 뺀 답도 나온다 — 단추의 수는 목록과 같게.
        different: stats.samples - stats.same + (stats.excluded - stats.excludedSame),
        same: stats.same + stats.excludedSame,
        reasked: stats.reask + stats.excludedReask,
      }
    : { different: null, same: null, reasked: null };
  const columns = filter === "different" ? 4 : 3;
  const status = translating ? copy.translating : gap ? copy.gaps[gap] : "";

  return (
    <div className="ar ac-view">
      <div className="ac-top">
        <button type="button" className="ac-back" onClick={onBack}>
          <ChevronLeft aria-hidden="true" />
          {copy.back}
        </button>
        <header className="ar-head">
          <div className="ar-head__text">
            <h2 ref={heading} tabIndex={-1}>
              {topic.name}
            </h2>
            <p>{stats ? compareSummary(stats, view.thresholds, copy) : "\u00a0"}</p>
          </div>
          <div className="ac-act">
            {fixHref ? (
              <Link className="ar-link" href={fixHref}>
                {all.topics.fixAnswer}
              </Link>
            ) : null}
            {modeSelect}
          </div>
        </header>
      </div>

      <div className="ac-bar">
        <div className="kb-views" role="group" aria-label={copy.filterAria}>
          {AUTO_REPLY_COMPARE_FILTERS.filter((value) => value !== "reasked" || filter === "reasked" || (counts.reasked ?? 0) > 0).map((value) => (
            <button type="button" key={value} className="kb-view" aria-pressed={filter === value} onClick={() => pickFilter(value)}>
              {copy.filters[value]}
              {counts[value] === null ? null : <span className="ac-n">{counts[value]}</span>}
            </button>
          ))}
        </div>
        <div className="ac-lang">
          <span className="ac-status" role="status">
            {status}
          </span>
          <AdmDropdown
            ariaLabel={copy.langAria}
            options={viewLangOptions.map((option) => ({ value: option.value ?? "", label: option.label }))}
            value={lang ?? ""}
            onChange={(value) => setLang(isStaffViewLang(value) ? value : null)}
          />
        </div>
      </div>

      {shelf?.failed ? (
        <div className="ac-empty" role="alert">
          <strong>{copy.error.title}</strong>
          <p>{shelf.failed === "offline" ? copy.error.body : all.load.body}</p>
          <button type="button" className="ar-link" onClick={() => {
              setShelves((current) => ({ ...current, [filter]: undefined }));
              heading.current?.focus({ preventScroll: true });
            }}
          >
            {copy.error.retry}
          </button>
        </div>
      ) : shelf && shelf.items.length === 0 ? (
        <EmptyState filter={filter} stats={stats} copy={copy} onFilter={pickFilter} />
      ) : (
        <>
          <table className="ac" data-filter={filter} aria-busy={!shelf || undefined} aria-label={fill(copy.tableAria, { name: topic.name, filter: copy.filters[filter] })}>
            <thead>
              <tr>
                {filter === "different" ? <th scope="col">{copy.columns.difference}</th> : null}
                <th scope="col">{copy.columns.question}</th>
                <th scope="col">{copy.columns.ai}</th>
                <th scope="col">{copy.columns.staff}</th>
              </tr>
            </thead>
            <tbody ref={body}>
              {shelf ? (
                shelf.items.map((item) => (
                  <CompareRow
                    key={item.id}
                    item={item}
                    translated={translations[item.id]}
                    filter={filter}
                    copy={copy}
                    channels={all.channels}
                    locale={locale}
                    timeZone={view.timezone}
                  />
                ))
              ) : (
                <SkeletonRows columns={columns} />
              )}
            </tbody>
          </table>
          {shelf?.next ? (
            <div className="ac-more">
              <button type="button" className="gm-btn" disabled={loadingMore} onClick={() => void loadMore()}>
                {loadingMore ? copy.loadingMore : copy.loadMore}
              </button>
              {moreFailed === filter ? (
                <p className="ar-note" data-tone="error" role="alert">
                  {copy.error.title}
                </p>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

function EmptyState({
  filter,
  stats,
  copy,
  onFilter,
}: {
  filter: AutoReplyCompareFilter;
  stats: AutoReplyComparisonPage["stats"];
  copy: Copy;
  onFilter: (next: AutoReplyCompareFilter) => void;
}) {
  const samples = stats ? stats.samples + stats.excluded : 0;
  const none = samples === 0 && filter !== "reasked";
  const other: AutoReplyCompareFilter = filter === "same" ? "different" : "same";
  const text = none ? copy.empty.none : copy.empty[filter];
  return (
    <div className="ac-empty">
      <strong>{text.title}</strong>
      {text.body ? <p>{fill(text.body, { n: samples })}</p> : null}
      {samples > 0 ? (
        <button type="button" className="ar-link" onClick={() => onFilter(other)}>
          {other === "same" ? copy.empty.seeSame : copy.empty.seeDifferent}
        </button>
      ) : null}
    </div>
  );
}

/**
 * 번역해서 보기 — 고른 언어로 화면에 있는 줄만 옮긴다(처음은 원문: 번역은 회사의 달 한도를 쓴다).
 * 못 옮긴 줄은 원문으로 두고 이유를 알린다. 언어를 다시 고르면 못 옮긴 줄만 다시 해 본다.
 */
function useTranslations(items: readonly AutoReplyComparisonItem[]) {
  const [lang, setLangState] = useState<StaffViewLang | null>(null);
  const [byLang, setByLang] = useState<Partial<Record<StaffViewLang, Record<string, AutoReplyComparisonTranslation>>>>({});
  const [pending, setPending] = useState(0);
  const [gap, setGap] = useState<AutoReplyTranslationGap | null>(null);
  /** 같은 언어를 다시 고른 횟수 — 못 옮긴 줄을 다시 해 본다. */
  const [tries, setTries] = useState(0);
  const asked = useRef(new Set<string>());
  /** 지금 고른 언어 — 늦게 온 답의 이유를 다른 언어 화면에 띄우지 않게. */
  const current = useRef<StaffViewLang | null>(null);
  const wanted = items.map((item) => item.id).join(",");

  function setLang(next: StaffViewLang | null) {
    current.current = next;
    setLangState(next);
    setGap(null);
    setTries((count) => count + 1);
  }

  useEffect(() => {
    if (!lang) return;
    const ids = wanted.split(",").filter((id) => id && !asked.current.has(`${lang}:${id}`));
    if (ids.length === 0) return;
    ids.forEach((id) => asked.current.add(`${lang}:${id}`));
    void (async () => {
      setPending((count) => count + 1);
      for (let at = 0; at < ids.length; at += AUTO_REPLY_COMPARE_PAGE) {
        const part = ids.slice(at, at + AUTO_REPLY_COMPARE_PAGE);
        const result = await translateAutoReplyComparisons(part, lang).catch(() => null);
        const missed = !result?.ok ? "failed" : result.partial;
        if (result?.ok) setByLang((all) => ({ ...all, [lang]: { ...all[lang], ...result.translations } }));
        if (missed) {
          part.forEach((id) => asked.current.delete(`${lang}:${id}`));
          if (current.current === lang) setGap(missed);
        }
      }
      setPending((count) => count - 1);
    })();
  }, [lang, wanted, tries]);

  return { translations: (lang && byLang[lang]) || {}, translating: pending > 0 && lang !== null, gap, lang, setLang };
}
