"use client";

// Admin · 로그 — /admin/activity-log 본문(사이드바/탑바는 AdminShell). 엑셀처럼 촘촘한 표 + 오른쪽 자세히 패널.
// 거르기는 주소(searchParams)에 두고 서버가 첫 페이지를 그린다 — 바뀌면 router.replace 로 다시 그린다.
// 다음 페이지는 키셋 「더 보기」(표 끝이 보이면 저절로). docs/product/57-activity-log.md §9.

import { Search, SearchX, TriangleAlert, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";

import { exportActivityLogReport, exportActivityLogWorkbook } from "@/actions/activity-log";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { AdminDateRangePicker } from "@/components/admin/shared/admin-date-range-picker";
import { AdminExportButtons } from "@/components/admin/shared/admin-export-buttons";
import { AdminToast, useAdminToast } from "@/components/admin/shared/admin-toast";
import { useAdminPanelA11y } from "@/components/admin/shared/use-admin-panel-a11y";
import { ACTIVITY_FEATURE_KEYS } from "@/config/activity-log-features";
import type { ActivityFilters, ActivityLogRow, ActivityPerson } from "@/lib/activity-log-query";
import { ACTIVITY_EXPORT_MAX } from "@/lib/activity-log-model";
import { applyWhoValue, filtersToSearchParams, personWhoValue, tpl, whoValueOf } from "@/lib/activity-log-ui";
import { getDictionary, type Locale } from "@/lib/i18n";

import "@/components/activity-log/activity-log.css";
import { ActivityLogDetail } from "@/components/activity-log/activity-log-detail";
import { featureText, type ActivityView } from "@/components/activity-log/activity-log-format";
import { ActivityLogTable, type ActivityTableNav } from "@/components/activity-log/activity-log-table";
import { useActivityDisplay, useActivityFeed, useLoadMoreSentinel } from "@/components/activity-log/use-activity-feed";
import { useActivityFilterNav } from "@/components/activity-log/use-filter-nav";

export type ActivityLogConsoleProps = {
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
};

function localeTagOf(locale: Locale): string {
  return locale === "ko" ? "ko-KR" : locale === "ja" ? "ja-JP" : "en-US";
}

export function ActivityLogConsole(props: ActivityLogConsoleProps) {
  const { locale, filters, initialRows, initialCursor, loadFailed, people } = props;
  const dict = getDictionary(locale);
  const d = dict.activityLog;
  const shared = dict.admin.shared;
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const { toast, showToast, dismiss } = useAdminToast();
  const localeTag = localeTagOf(locale);
  // 거르기 막대 · 찾기 입력은 목록 key 밖 — 목록이 새로 그려져도 포커스 · 입력 글자가 남는다(§9).
  const nav = useActivityFilterNav(filters, 400);
  const listKey = filtersToSearchParams(filters);

  // 목록(key 안)이 알려 준 수. 새 거르기로 아직 못 받았으면 서버가 준 첫 페이지 기준.
  const [reported, setReported] = useState<ActivityMeta | null>(null);
  const meta: ActivityMeta =
    reported && reported.key === listKey
      ? reported
      : {
          key: listKey,
          count: initialRows.length,
          hasMore: initialCursor !== null,
          failed: initialRows.reduce((sum, row) => sum + (row.result === "failed" ? 1 : 0), 0),
        };

  const whoOptions = [
    { value: "all", label: `${d.filters.who} · ${d.filters.whoAll}` },
    { value: "staff", label: d.filters.whoStaff },
    { value: "system", label: d.filters.whoSystem },
    ...people.map((person) => ({ value: personWhoValue(person.id), label: person.name })),
  ];
  const featureOptions = [
    { value: "all", label: d.filters.featureAll },
    ...ACTIVITY_FEATURE_KEYS.map((key) => ({ value: key, label: featureText(key, d) })),
  ];
  const resultOptions = [
    { value: "all", label: d.filters.resultAll },
    { value: "succeeded", label: d.results.succeeded },
    { value: "failed", label: d.results.failed },
  ];

  const viaOptions = [
    { value: "all", label: d.yura.methodAll },
    { value: "yura", label: d.yura.viaOption },
  ];

  async function exportXls() {
    const result = await exportActivityLogWorkbook(filters);
    if (result.ok && result.rowCount >= ACTIVITY_EXPORT_MAX) showToast(d.ui.exportTruncated);
    return result;
  }
  async function exportPdf() {
    const result = await exportActivityLogReport(filters);
    if (result.ok && result.rowCount >= ACTIVITY_EXPORT_MAX) showToast(d.ui.exportTruncated);
    return result;
  }

  // 더 받을 줄이 있으면 실패 수는 「불러온 것 중」 — 전체 실패 수로 읽히지 않게.
  const failedText = meta.hasMore ? d.ui.failedCountLoaded : d.ui.failedCount;

  return (
    <div className="alg" data-pending={nav.pending || refreshing ? "true" : undefined}>
      <div className="cviewbar alg-viewbar">
        <AdminDateRangePicker
          ariaLabel={shared.pickRange}
          emptyLabel={d.ui.allPeriod}
          from={filters.from ?? ""}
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
          localeTag={localeTag}
          onChange={(from, to) => nav.update({ from: from || null, to: to || null })}
          to={filters.to ?? ""}
        />
        <AdmDropdown
          ariaLabel={d.filters.who}
          noResultLabel={d.ui.noPeople}
          onChange={(value) => nav.update((prev) => applyWhoValue(prev, value))}
          options={whoOptions}
          searchable
          searchPlaceholder={d.ui.personSearch}
          size="sm"
          value={whoValueOf(filters)}
        />
        <AdmDropdown
          ariaLabel={d.filters.feature}
          onChange={(value) => nav.update({ feature: value === "all" ? null : value })}
          options={featureOptions}
          size="sm"
          value={filters.feature ?? "all"}
        />
        <AdmDropdown
          ariaLabel={d.filters.result}
          onChange={(value) => nav.update({ result: value === "all" ? null : value })}
          options={resultOptions}
          size="sm"
          value={filters.result ?? "all"}
        />
        <AdmDropdown
          ariaLabel={d.yura.method}
          onChange={(value) => nav.update({ via: value === "yura" ? value : null })}
          options={viaOptions}
          size="sm"
          value={filters.via ?? "all"}
        />
        <label className="alg-search">
          <Search aria-hidden="true" />
          <input
            aria-label={d.filters.search}
            maxLength={80}
            onChange={(event) => nav.setSearch(event.target.value)}
            placeholder={d.filters.searchPlaceholder}
            type="search"
            value={nav.search}
          />
        </label>
        <div className="alg-end">
          {loadFailed ? null : (
            <span aria-live="polite" className="alg-meta">
              {tpl(d.ui.shown, { count: meta.count.toLocaleString(localeTag) })}
              {meta.hasMore ? "+" : ""}
              {meta.failed > 0 ? <span className="alg-meta__fail"> · {tpl(failedText, { count: meta.failed })}</span> : null}
            </span>
          )}
          <AdminExportButtons
            disabled={loadFailed || meta.count === 0}
            labels={shared}
            onExportPdf={exportPdf}
            onExportXls={exportXls}
            onToast={showToast}
          />
        </div>
      </div>
      <ActivityLogBody
        {...props}
        key={listKey}
        listKey={listKey}
        onClear={nav.clear}
        onMeta={setReported}
        onRetry={() => startRefresh(() => router.refresh())}
      />
      {toast ? <AdminToast message={toast.message} onDismiss={dismiss} /> : null}
    </div>
  );
}

type ActivityMeta = { key: string; count: number; hasMore: boolean; failed: number };

/** 거르기마다 새로 만드는 목록 부분(받은 줄 · 펼침 · 고른 줄 · 패널). */
function ActivityLogBody({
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
  listKey,
  onClear,
  onMeta,
  onRetry,
}: ActivityLogConsoleProps & {
  listKey: string;
  onClear: () => void;
  onMeta: (meta: ActivityMeta) => void;
  onRetry: () => void;
}) {
  const dict = getDictionary(locale);
  const d = dict.activityLog;
  const localeTag = localeTagOf(locale);
  const view = useMemo<ActivityView>(
    () => ({ d, buildingLabels, localeTag, timeZone, currencyCode, statusLabels, salesCalendar }),
    [d, buildingLabels, localeTag, timeZone, currencyCode, statusLabels, salesCalendar],
  );

  const feed = useActivityFeed(initialRows, initialCursor, filters);
  const { expanded, toggle, displayRows, groupByRow } = useActivityDisplay(feed.groups, timeZone);
  const [nav, setNav] = useState<ActivityTableNav>({ activeId: null, open: false });

  const sentinel = useLoadMoreSentinel(feed.loadMore, feed.hasMore && feed.status === "idle", feed.rows.length);

  const failedCount = feed.rows.reduce((sum, row) => sum + (row.result === "failed" ? 1 : 0), 0);
  useEffect(() => {
    onMeta({ key: listKey, count: feed.rows.length, hasMore: feed.hasMore, failed: failedCount });
  }, [onMeta, listKey, feed.rows.length, feed.hasMore, failedCount]);

  const activeRow = nav.activeId ? (feed.rows.find((row) => row.id === nav.activeId) ?? null) : null;
  const activeGroup = activeRow ? groupByRow.get(activeRow.id) : undefined;
  // 묶음 대표 줄이면 묶음 전체, 펼친 자식 줄이면 그 줄만.
  const detailRows = activeRow && activeGroup && activeGroup.rows[0]?.id === activeRow.id ? activeGroup.rows : activeRow ? [activeRow] : [];
  const panelOpen = nav.open && activeRow !== null;

  const navRowIds = useMemo(() => displayRows.flatMap((item) => (item.kind === "row" ? [item.row.id] : [])), [displayRows]);

  // 패널이 열려 있어도 ↑↓ 로 줄을 옮긴다. 입력 칸 · 표 · 패널 본문(스크롤 · 긴 변경 목록) 안에서는 가로채지 않는다.
  useEffect(() => {
    if (!panelOpen) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [role='grid'], .panel__body")) return;
      event.preventDefault();
      setNav((prev) => {
        const index = prev.activeId ? navRowIds.indexOf(prev.activeId) : -1;
        const nextIndex = Math.min(navRowIds.length - 1, Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1)));
        return { activeId: navRowIds[nextIndex] ?? prev.activeId, open: true };
      });
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [panelOpen, navRowIds]);

  const closePanel = useCallback(() => {
    setNav((prev) => ({ ...prev, open: false }));
    // 닫으면 표로 포커스를 돌려 키보드 이동을 이어 간다.
    window.requestAnimationFrame(() => document.querySelector<HTMLElement>(".alg-grid")?.focus({ preventScroll: true }));
  }, []);

  const hasFilter = Boolean(filters.from || filters.to || filters.actorUserId || (filters.who && filters.who !== "all") || filters.feature || filters.result || filters.via || filters.search);

  let body: React.ReactNode;
  if (loadFailed) {
    body = (
      <div className="alg-empty" role="alert">
        <TriangleAlert aria-hidden="true" />
        <b>{d.error}</b>
        <div className="alg-empty__acts">
          <button className="btn btn--pri btn--sm" onClick={onRetry} type="button">
            {d.ui.retry}
          </button>
        </div>
      </div>
    );
  } else if (feed.rows.length === 0) {
    body = hasFilter ? (
      <div className="alg-empty">
        <SearchX aria-hidden="true" />
        <b>{d.empty}</b>
        <div className="alg-empty__acts">
          <button className="btn btn--ghost btn--sm" onClick={onClear} type="button">
            {d.ui.clear}
          </button>
        </div>
      </div>
    ) : (
      <div className="alg-empty">
        <b>{d.emptyFirstDay}</b>
        <div className="alg-empty__acts">
          <Link className="btn btn--ghost btn--sm" href="/admin/settings/integrations">
            {d.ui.connectBeds24}
          </Link>
          <Link className="btn btn--ghost btn--sm" href="/admin/users/invites">
            {d.ui.inviteStaff}
          </Link>
        </div>
      </div>
    );
  } else {
    body = (
      <>
        <ActivityLogTable
          activeId={nav.activeId}
          displayRows={displayRows}
          expanded={expanded}
          footer={
            <div className={`alg-foot${feed.status === "error" ? " alg-foot--error" : ""}`}>
              <div aria-hidden="true" ref={sentinel} style={{ height: 1 }} />
              {feed.status === "error" ? (
                <>
                  <span>{d.error}</span>
                  <button className="btn btn--ghost btn--sm" onClick={() => void feed.loadMore()} type="button">
                    {d.loadMore}
                  </button>
                </>
              ) : feed.status === "loading" ? (
                <span>{d.loading}</span>
              ) : feed.hasMore ? (
                <button className="btn btn--ghost btn--sm" onClick={() => void feed.loadMore()} type="button">
                  {d.loadMore}
                </button>
              ) : (
                <span>{d.ui.allLoaded}</span>
              )}
            </div>
          }
          groups={feed.groups}
          onNav={setNav}
          onToggle={toggle}
          open={nav.open}
          userId={userId}
          view={view}
        />
        <p className="alg-hint">
          {d.ui.keyboardHint} · {d.ui.retentionNote}
        </p>
      </>
    );
  }

  return (
    <>
      <div className="cbody alg-body">{body}</div>
      {panelOpen && activeRow ? (
        <ActivityPanel
          closeLabel={dict.common.close}
          kicker={d.detailTitle}
          onClose={closePanel}
          titleId="alg-panel-title"
        >
          <ActivityLogDetail groupRows={detailRows} key={activeRow.id} row={activeRow} surface="admin" titleId="alg-panel-title" view={view} />
        </ActivityPanel>
      ) : null}
    </>
  );
}

function ActivityPanel({
  children,
  closeLabel,
  kicker,
  onClose,
  titleId,
}: {
  children: React.ReactNode;
  closeLabel: string;
  kicker: string;
  onClose: () => void;
  titleId: string;
}) {
  const panelRef = useAdminPanelA11y<HTMLElement>(onClose, { quietRestore: true });
  return (
    <>
      <div className="panel-scrim on" onClick={onClose} />
      <aside aria-labelledby={titleId} className="panel on alg-panel" ref={panelRef} role="dialog" tabIndex={-1}>
        <div className="panel__h">
          <div className="panel__top">
            <span className="panel__kicker">{kicker}</span>
            <button aria-label={closeLabel} className="panel__x" onClick={onClose} type="button">
              <X aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="panel__body">
          {children}
        </div>
      </aside>
    </>
  );
}
