"use client";

// 모바일 · 로그 — 폰: 목록 + 거르기 시트 + 자세히 시트 / 폴드(≥600): PC 표 재사용 + 자세히 시트 /
// 태블릿(≥1000 · 높이 ≥600): 목록 | 자세히 칸(상세 주소가 없어 `useIsTablet()` 으로 직접 그림). docs/product/57-activity-log.md §9.

import { CalendarDays, Search, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useMemo, useState, useSyncExternalStore, useTransition } from "react";

import { ActivityLogDetail } from "@/components/activity-log/activity-log-detail";
import {
  actionText,
  actorText,
  changeSummary,
  dayLabel,
  featureText,
  targetText,
  timeOfDay,
  viaText,
  type ActivityView,
} from "@/components/activity-log/activity-log-format";
import { ActivityLogTable, type ActivityTableNav } from "@/components/activity-log/activity-log-table";
import { useActivityDisplay, useActivityFeed, useLoadMoreSentinel } from "@/components/activity-log/use-activity-feed";
import { useActivityFilterNav } from "@/components/activity-log/use-filter-nav";
import "@/components/activity-log/activity-log.css";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { DatePickerSheet } from "@/components/shell/date-picker-sheet";
import { useIsTablet } from "@/components/shell/split-list";
import { ACTIVITY_FEATURE_KEYS } from "@/config/activity-log-features";
import type { ActivityFilters, ActivityLogRow, ActivityPerson } from "@/lib/activity-log-query";
import { activityDateText } from "@/lib/activity-log-model";
import { activeFilterCount, applyWhoValue, filtersToSearchParams, personWhoValue, tpl, whoValueOf } from "@/lib/activity-log-ui";
import { getDictionary, type Locale } from "@/lib/i18n";

export type ActivityLogMobileProps = {
  locale: Locale;
  userId: string;
  filters: ActivityFilters;
  initialRows: ActivityLogRow[];
  initialCursor: string | null;
  loadFailed: boolean;
  people: ActivityPerson[];
  buildingLabels: Record<string, string>;
  timeZone: string;
  /** 회사 통화 — 돈 값 표기. 못 읽었으면 null(숫자만). */
  currencyCode: string | null;
  /** 예약 상태 이름(`dictionary.admin.reservationStatusLabels`). */
  statusLabels: Readonly<Record<string, string>>;
  /** 판매 캘린더를 쓸 수 있는가 — 서버가 `canViewOpsCalendar(session)` 으로 정한다. 예약 줄 「관리 화면 열기」가 판매 캘린더 패널로. */
  salesCalendar: boolean;
  /** 회사 시간대의 오늘(날짜 시트용). */
  today: string;
};

function localeTagOf(locale: Locale): string {
  return locale === "ko" ? "ko-KR" : locale === "ja" ? "ja-JP" : "en-US";
}

type ViewMode = "both" | "phone" | "fold";
const FOLD_QUERY = "(min-width: 600px)";
function subscribeFold(onChange: () => void) {
  const mql = window.matchMedia(FOLD_QUERY);
  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
}
/**
 * 폰 목록 / 폴드 표 중 지금 폭에 맞는 하나만 그린다. 서버 · 첫 그림은 둘 다(CSS 가 하나를 숨김) — 그 뒤엔 하나만
 * 만들어 줄이 많아도 DOM 을 두 벌 들지 않는다.
 */
function useViewMode(): ViewMode {
  return useSyncExternalStore<ViewMode>(
    subscribeFold,
    () => (window.matchMedia(FOLD_QUERY).matches ? "fold" : "phone"),
    () => "both",
  );
}

export function ActivityLogMobile(props: ActivityLogMobileProps) {
  const { locale, filters, people, today } = props;
  const dict = getDictionary(locale);
  const d = dict.activityLog;
  const router = useRouter();
  const [, startRefresh] = useTransition();
  const localeTag = localeTagOf(locale);
  // 찾기 막대 · 거르기 시트는 목록 key 밖 — 목록이 새로 그려져도 입력 칸 포커스 · 글자가 남는다(§9).
  const nav = useActivityFilterNav(filters, 500);
  const [filterOpen, setFilterOpen] = useState(false);

  const filterCount = activeFilterCount(filters);
  const hasPeriod = Boolean(filters.from || filters.to);
  const periodText = hasPeriod
    ? `${filters.from ? activityDateText(filters.from, localeTag) : d.ui.openStart} – ${filters.to ? activityDateText(filters.to, localeTag) : d.ui.openEnd}`
    : d.ui.allPeriod;

  return (
    <div className="alg algm" data-pending={nav.pending ? "true" : undefined}>
      <div className="algm-bar">
        <label className="alg-search">
          <Search aria-hidden="true" />
          <input
            aria-label={d.filters.search}
            enterKeyHint="search"
            maxLength={80}
            onChange={(event) => nav.setSearch(event.target.value)}
            placeholder={d.filters.searchPlaceholder}
            type="search"
            value={nav.search}
          />
        </label>
        <button
          aria-label={filterCount > 0 ? tpl(d.ui.filterCount, { count: filterCount }) : d.ui.filterButton}
          className="algm-btn"
          data-on={filterCount > 0 || hasPeriod ? "true" : undefined}
          onClick={() => setFilterOpen(true)}
          type="button"
        >
          <SlidersHorizontal aria-hidden="true" />
          {d.ui.filterButton}
          {filterCount > 0 ? <span>{filterCount}</span> : null}
        </button>
      </div>
      <p className="algm-period">
        <CalendarDays aria-hidden="true" />
        {periodText}
      </p>

      <ActivityMobileBody
        {...props}
        key={filtersToSearchParams(filters)}
        onClear={nav.clear}
        onRetry={() => startRefresh(() => router.refresh())}
      />

      {filterOpen ? (
        <ActivityFilterSheet
          d={d}
          filters={filters}
          localeTag={localeTag}
          onApply={nav.replaceKeepSearch}
          onClose={() => setFilterOpen(false)}
          people={people}
          shared={dict.admin.shared}
          today={today}
        />
      ) : null}
    </div>
  );
}

/** 거르기마다 새로 만드는 목록 부분(받은 줄 · 펼침 · 고른 줄 · 자세히). */
function ActivityMobileBody({
  locale,
  userId,
  filters,
  initialRows,
  initialCursor,
  loadFailed,
  buildingLabels,
  timeZone,
  currencyCode,
  statusLabels,
  salesCalendar,
  onClear,
  onRetry,
}: ActivityLogMobileProps & { onClear: () => void; onRetry: () => void }) {
  const dict = getDictionary(locale);
  const d = dict.activityLog;
  const isTablet = useIsTablet();
  const mode = useViewMode();
  const localeTag = localeTagOf(locale);
  const view = useMemo<ActivityView>(
    () => ({ d, buildingLabels, localeTag, timeZone, currencyCode, statusLabels, salesCalendar }),
    [d, buildingLabels, localeTag, timeZone, currencyCode, statusLabels, salesCalendar],
  );

  const feed = useActivityFeed(initialRows, initialCursor, filters);
  const { expanded, toggle, displayRows, groupByRow } = useActivityDisplay(feed.groups, timeZone);
  const [nav, setNav] = useState<ActivityTableNav>({ activeId: null, open: false });

  const sentinel = useLoadMoreSentinel(feed.loadMore, feed.hasMore && feed.status === "idle", feed.rows.length);

  const activeRow = nav.activeId ? (feed.rows.find((row) => row.id === nav.activeId) ?? null) : null;
  const activeGroup = activeRow ? groupByRow.get(activeRow.id) : undefined;
  const detailRows = activeRow && activeGroup && activeGroup.rows[0]?.id === activeRow.id ? activeGroup.rows : activeRow ? [activeRow] : [];
  const hasFilter = activeFilterCount(filters) > 0 || Boolean(filters.from || filters.to);

  const select = (row: ActivityLogRow) => setNav({ activeId: row.id, open: true });

  const footer = (
    <div className={`alg-foot${feed.status === "error" ? " alg-foot--error" : ""}`}>
      <div aria-hidden="true" ref={sentinel} style={{ height: 1 }} />
      {feed.status === "error" ? (
        <>
          <span>{d.error}</span>
          <button className="algm-btn" onClick={() => void feed.loadMore()} type="button">
            {d.loadMore}
          </button>
        </>
      ) : feed.status === "loading" ? (
        <span>{d.loading}</span>
      ) : feed.hasMore ? (
        <button className="algm-btn" onClick={() => void feed.loadMore()} type="button">
          {d.loadMore}
        </button>
      ) : (
        <span>{d.ui.allLoaded}</span>
      )}
    </div>
  );

  let content: React.ReactNode;
  if (loadFailed) {
    content = (
      <div className="alg-empty" role="alert">
        <b>{d.error}</b>
        <div className="alg-empty__acts">
          <button className="algm-btn" onClick={onRetry} type="button">
            {d.ui.retry}
          </button>
        </div>
      </div>
    );
  } else if (feed.rows.length === 0) {
    content = hasFilter ? (
      <div className="alg-empty">
        <b>{d.empty}</b>
        <div className="alg-empty__acts">
          <button className="algm-btn" onClick={onClear} type="button">
            {d.ui.clear}
          </button>
        </div>
      </div>
    ) : (
      <div className="alg-empty">
        <b>{d.emptyFirstDay}</b>
        <div className="alg-empty__acts">
          <Link className="algm-btn" href="/mobile/settings/integrations">
            {d.ui.connectBeds24}
          </Link>
          <Link className="algm-btn" href="/mobile/users/invites">
            {d.ui.inviteStaff}
          </Link>
        </div>
      </div>
    );
  } else {
    const list = (
      <ActivityMobileList
        activeId={nav.activeId}
        displayRows={displayRows}
        groupChangesOf={(key) => groupByRow.get(key)}
        onSelect={select}
        view={view}
      />
    );
    content = isTablet ? (
      <div className="algm-split">
        <div className="algm-split__list">
          {list}
          {footer}
        </div>
        <div className="algm-split__pane">
          {activeRow ? (
            <ActivityLogDetail groupRows={detailRows} key={activeRow.id} row={activeRow} surface="mobile" view={view} />
          ) : (
            <p className="algm-pane-empty">{d.ui.selectHint}</p>
          )}
        </div>
      </div>
    ) : (
      <>
        {mode !== "fold" ? <div className="algm-phone">{list}</div> : null}
        {mode !== "phone" ? (
          <div className="algm-fold">
            <ActivityLogTable
              activeId={nav.activeId}
              displayRows={displayRows}
              embedded
              expanded={expanded}
              groups={feed.groups}
              onNav={setNav}
              onToggle={toggle}
              open={nav.open}
              userId={userId}
              view={view}
            />
          </div>
        ) : null}
        {/* 끝 표식은 하나만 — 폰 · 폴드가 같은 목록을 이어 받는다. */}
        {footer}
      </>
    );
  }

  return (
    <>
      {content}
      {!isTablet && nav.open && activeRow ? (
        <BottomSheet ariaLabel={d.detailTitle} onClose={() => setNav((prev) => ({ ...prev, open: false }))}>
          <div className="algm-sheetd">
            <ActivityLogDetail groupRows={detailRows} key={activeRow.id} row={activeRow} surface="mobile" view={view} />
          </div>
        </BottomSheet>
      ) : null}
    </>
  );
}

/* ── 목록(폰 · 태블릿 왼쪽) ─────────────────────────────── */

function ActivityMobileList({
  displayRows,
  activeId,
  onSelect,
  view,
  groupChangesOf,
}: {
  displayRows: ReturnType<typeof useActivityDisplay>["displayRows"];
  activeId: string | null;
  onSelect: (row: ActivityLogRow) => void;
  view: ActivityView;
  groupChangesOf: (rowId: string) => { rows: ActivityLogRow[] } | undefined;
}) {
  const { d } = view;
  // 날짜마다 구역 하나: 머리(h2)는 목록 밖, 그날 줄만 `role="list"` 안(목록 안에 제목을 두지 않는다).
  const sections: Array<{ key: string; dateKey: string | null; items: typeof displayRows }> = [];
  for (const item of displayRows) {
    if (item.kind === "day") {
      sections.push({ key: item.key, dateKey: item.dateKey, items: [] });
      continue;
    }
    if (sections.length === 0) sections.push({ key: "head", dateKey: null, items: [] });
    sections[sections.length - 1].items.push(item);
  }
  return (
    <div>
      {sections.map((section) => (
        <section key={section.key}>
          {section.dateKey ? <h2 className="algm-day">{dayLabel(section.dateKey, view)}</h2> : null}
          <div role="list">
            {section.items.map((item, index) => {
              // 폰 목록은 묶음을 펼치지 않는다 — 대표 줄을 누르면 자세히에 묶음 전체가 나온다.
              if (item.kind !== "row" || item.child) return null;
              const { row } = item;
              const group = item.groupSize > 1 ? groupChangesOf(row.id) : undefined;
              const changes = group ? group.rows.flatMap((r) => r.changes ?? []) : (row.changes ?? []);
              const summary = changeSummary(changes, view, row.feature);
              const via = viaText(row, d);
              return (
                <Fragment key={item.key}>
                  {index > 0 ? <div aria-hidden="true" className="algm-sep" /> : null}
                  <div role="listitem">
                    <button aria-current={row.id === activeId ? "true" : undefined} className="algm-row" onClick={() => onSelect(row)} type="button">
                      <span className="algm-row__l1">
                        <span className="algm-row__act">
                          {row.result === "failed" ? <span className="alg-fail">{d.results.failed}</span> : null}
                          <span className="algm-row__name">{actionText(row, d)}</span>
                          {item.groupSize > 1 ? <span className="alg-count">{tpl(d.groupCount, { count: item.groupSize })}</span> : null}
                        </span>
                        <span className="algm-row__time">{timeOfDay(row.created_at, view)}</span>
                      </span>
                      <span className="algm-row__l2">
                        <span className={row.actor_kind === "system" ? "alg-c-actor--system" : undefined}>{actorText(row, d)}</span>
                        {via ? ` · ${via}` : null}
                        {" · "}
                        {featureText(row.feature, d)} · {targetText(row, view)}
                      </span>
                      {summary.text ? (
                        <span className="algm-row__l3">
                          {summary.text}
                          {summary.more > 0 ? <span className="alg-more">+{summary.more}</span> : null}
                        </span>
                      ) : null}
                    </button>
                  </div>
                </Fragment>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

/* ── 거르기 시트 ─────────────────────────────────────────── */

type SharedDict = ReturnType<typeof getDictionary>["admin"]["shared"];

function ActivityFilterSheet({
  d,
  shared,
  filters,
  people,
  localeTag,
  today,
  onApply,
  onClose,
}: {
  d: ActivityView["d"];
  shared: SharedDict;
  filters: ActivityFilters;
  people: ActivityPerson[];
  localeTag: string;
  today: string;
  onApply: (next: ActivityFilters) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<ActivityFilters>(filters);
  const [picking, setPicking] = useState<"from" | "to" | null>(null);
  const who = whoValueOf(draft);

  return (
    <BottomSheet ariaLabel={d.ui.filterTitle} onClose={onClose}>
      {({ close }) => (
        <div className="algm-sheet">
          <h2>{d.ui.filterTitle}</h2>

          <div className="algm-sheet__sec">
            <span>{d.filters.period}</span>
            <div className="algm-date">
              <button className="algm-select" onClick={() => setPicking("from")} type="button">
                {draft.from ? activityDateText(draft.from, localeTag) : d.ui.periodFrom}
              </button>
              <button className="algm-select" onClick={() => setPicking("to")} type="button">
                {draft.to ? activityDateText(draft.to, localeTag) : d.ui.periodTo}
              </button>
            </div>
          </div>

          <div className="algm-sheet__sec">
            <span>{d.filters.who}</span>
            <div className="algm-seg">
              {(
                [
                  ["all", d.filters.whoAll],
                  ["staff", d.filters.whoStaff],
                  ["system", d.filters.whoSystem],
                ] as const
              ).map(([value, label]) => (
                <button
                  aria-pressed={who === value}
                  key={value}
                  onClick={() => setDraft((prev) => applyWhoValue(prev, value))}
                  type="button"
                >
                  {label}
                </button>
              ))}
            </div>
            <select
              aria-label={d.filters.person}
              className="algm-select"
              onChange={(event) => setDraft((prev) => applyWhoValue(prev, event.target.value ? personWhoValue(event.target.value) : "all"))}
              style={{ marginTop: 8 }}
              value={draft.actorUserId ?? ""}
            >
              <option value="">{d.ui.personAll}</option>
              {people.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </select>
          </div>

          <div className="algm-sheet__sec">
            <span>{d.yura.method}</span>
            <div className="algm-seg">
              {(
                [
                  [null, d.yura.methodAll],
                  ["yura", d.yura.viaOption],
                ] as const
              ).map(([value, label]) => (
                <button aria-pressed={(draft.via ?? null) === value} key={label} onClick={() => setDraft((prev) => ({ ...prev, via: value }))} type="button">
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="algm-sheet__sec">
            <span>{d.filters.feature}</span>
            <select
              aria-label={d.filters.feature}
              className="algm-select"
              onChange={(event) => setDraft((prev) => ({ ...prev, feature: event.target.value || null }))}
              value={draft.feature ?? ""}
            >
              <option value="">{d.filters.featureAll}</option>
              {ACTIVITY_FEATURE_KEYS.map((key) => (
                <option key={key} value={key}>
                  {featureText(key, d)}
                </option>
              ))}
            </select>
          </div>

          <div className="algm-sheet__sec">
            <span>{d.filters.result}</span>
            <div className="algm-seg">
              {(
                [
                  [null, d.filters.resultAll],
                  ["succeeded", d.results.succeeded],
                  ["failed", d.results.failed],
                ] as const
              ).map(([value, label]) => (
                <button
                  aria-pressed={(draft.result ?? null) === value}
                  key={label}
                  onClick={() => setDraft((prev) => ({ ...prev, result: value }))}
                  type="button"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="algm-sheet__acts">
            <button className="algm-clear" onClick={() => setDraft({})} type="button">
              {d.ui.clear}
            </button>
            <button
              className="algm-apply"
              onClick={() => {
                onApply(draft);
                close();
              }}
              type="button"
            >
              {d.ui.apply}
            </button>
          </div>

          {picking ? (
            <DatePickerSheet
              labels={{
                title: picking === "from" ? d.ui.periodFrom : d.ui.periodTo,
                prevMonth: shared.datePrevMonth,
                nextMonth: shared.dateNextMonth,
                today: shared.dateToday,
                clear: d.ui.clear,
              }}
              locale={localeTag}
              max={picking === "from" ? (draft.to ?? undefined) : undefined}
              min={picking === "to" ? (draft.from ?? undefined) : undefined}
              onClear={() => {
                setDraft((prev) => ({ ...prev, [picking]: null }));
                setPicking(null);
              }}
              onClose={() => setPicking(null)}
              onSelect={(date) => {
                setDraft((prev) => ({ ...prev, [picking]: date }));
                setPicking(null);
              }}
              today={today}
              value={(picking === "from" ? draft.from : draft.to) ?? ""}
              zIndexClassName="z-[90]"
            />
          ) : null}
        </div>
      )}
    </BottomSheet>
  );
}
