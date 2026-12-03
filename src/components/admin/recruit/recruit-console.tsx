"use client";

import { LiveWash } from "@/components/shared/live-wash";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft, ChevronRight, ExternalLink, MoveRight, Search, X } from "lucide-react";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { AdminDateRangePicker } from "@/components/admin/shared/admin-date-range-picker";
import { AdminExportButtons } from "@/components/admin/shared/admin-export-buttons";
import { AdminToast, useAdminToast } from "@/components/admin/shared/admin-toast";
import { adminActionErrorMessage } from "@/components/admin/shared/admin-action-error";
import { RECRUIT_DELETED_EVENT } from "./recruit-panel-client";
import {
  exportRecruitReport,
  exportRecruitWorkbook,
  setApplicationStatus,
  type RecruitExportRequest,
  type RecruitStatusTarget,
} from "@/app/admin/recruit/actions";
import type { Dictionary, Locale } from "@/lib/i18n";
import type {
  ApplicationFilter,
  ApplicationListRow,
  ApplicationSummary,
} from "@/lib/recruit/applications";
import {
  localizeRecruitDaysPerWeek,
  localizeRecruitEmployment,
  localizeRecruitGender,
  localizeRecruitStartDate,
  localizeRecruitWorkDays,
} from "@/lib/recruit/choice-labels";
import { filterApplicationsBySearch, recruitSearchWithQuery } from "@/lib/recruit/search";
import { nextStatusOf, type JobApplicationStatus } from "@/lib/recruit/status";
import { tokyoDateOf } from "@/lib/tokyo-date";

/**
 * 채용 지원서 목록 — 디자인 「Foldy Recruiting Console」 1a·1d·1f 구현, 화이트 리디자인(2026-10-14, 시안 Recruit-PC).
 *
 * **표이고 카드가 아니다.** 하루 10건이 몰릴 때 필요한 건 비교와 훑기이고, 카드 그리드는 같은
 * 항목을 눈으로 정렬하기 어렵다. 표가 못 담는 판단 근거(경험·재지원·비자 만료·첨부 없음)는
 * 행 안의 **신호 칩** 한 줄이 맡는다.
 *
 * **전화·주소·국적은 목록에 없다.** 어깨너머 노출을 줄이고, 「열어볼 가치가 있는가」 판단에는
 * 필요하지 않기 때문이다. 국적을 목록 앞에 세우면 국적으로 훑는 화면이 된다.
 *
 * **전진은 목록에서, 되돌리기는 상세에서.** 194건을 훑으며 서류검토로 넘기는 건 대량 작업이라
 * 행 hover 버튼과 벌크 바로 처리한다. 되돌리기는 개별 확인이 필요해 패널 하단에만 둔다.
 *
 * 도메인 계약: docs/product/30-recruit-workflow.md
 */

const PAGE_SIZE = 14;

type Props = {
  copy: Dictionary["recruit"];
  sharedCopy: Dictionary["admin"]["shared"];
  locale: Locale;
  localeTag: string;
  rows: ApplicationListRow[];
  summary: ApplicationSummary;
  /**
   * 단계 탭 숫자 — 지금 걸린 기간 · 직무 · 형태 · 첨부 필터와 같은 조건(`countApplicationsByStatus`). 검색어는 브라우저에서
   * 거르므로 세지 않는다(탭 묶음 title 에 적어 둔다). 읽기 실패면 null → 숫자를 그리지 않는다(틀린 숫자보다 낫다).
   */
  statusCounts: { total: number; byStatus: Record<JobApplicationStatus, number> } | null;
  /** 이 회사의 채용 사이트 주소(`organization_settings.recruit_site_url`). 연결 안 한 회사는 null → 링크 대신 「연결 안 됨」. */
  siteUrl: string | null;
  facets: { jobTitles: string[]; employmentTypes: string[] };
  filter: ApplicationFilter;
  selectedId: string | null;
  /** 도쿄 오늘(YYYY-MM-DD) — 「새 지원」 표시. 서버가 정해 넘겨 하이드레이션이 갈리지 않게 한다. */
  todayKey: string;
  /** 목록이 조회 상한에 닿았다 — 더 있을 수 있다. */
  truncated?: boolean;
};

export function RecruitConsole({
  copy,
  sharedCopy,
  localeTag,
  rows,
  summary,
  statusCounts,
  siteUrl,
  facets,
  filter,
  selectedId,
  todayKey,
  truncated = false,
}: Props) {
  const router = useRouter();
  const { toast, showToast, dismiss } = useAdminToast();
  const [picked, setPicked] = useState<string[]>([]);
  const [page, setPage] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const [pending, startTransition] = useTransition();
  const errorCopy = {
    actionFailed: copy.actionFailed,
    actionForbidden: sharedCopy.actionForbidden,
    actionStale: sharedCopy.actionStale,
  };

  // 상세 패널에서 지우면 패널은 사라진다 — 「삭제했어요」는 남는 콘솔이 띄운다.
  useEffect(() => {
    const onDeleted = () => showToast(copy.deleted);
    window.addEventListener(RECRUIT_DELETED_EVENT, onDeleted);
    return () => window.removeEventListener(RECRUIT_DELETED_EVENT, onDeleted);
  }, [showToast, copy.deleted]);

  /** 필터는 전부 쿼리스트링이다 — 서버 렌더 한 번으로 끝나고, 링크로 공유된다. */
  function pushFilter(patch: Record<string, string | null>) {
    const params = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === "") params.delete(key);
      else params.set(key, value);
    }
    // 조건이 바뀌면 선택과 페이지는 의미를 잃는다.
    params.delete("application");
    setPicked([]);
    setPage(0);
    router.push(`/admin/recruit?${params.toString()}`);
  }

  /**
   * 검색어는 **브라우저에서 거른다.** 서버 필터처럼 `router.push` 하지 않는다.
   *
   * 글자마다 서버를 다시 타면 그 사이 목록은 이전 결과에 머문다. 특히 글자를 **지울 때**
   * 손에 있는 건 이미 좁혀진 목록뿐이라 응답이 올 때까지 넓어지지 않는다 — 「한 글자만 쳐도 바로,
   * 지우면 바로 전체」가 안 되던 원인이다. 목록은 탭 기준 전량이 이미 와 있으므로
   * (`page.tsx` 가 `query: null` 로 부른다) 여기서 거르면 즉시 끝난다.
   *
   * 주소의 `?q=` 는 `changeQuery` 가 `replaceState` 로 따라 맞춘다(새로고침 · 공유용). 들어온 `?q=` 는 초기값이 된다.
   */
  const [query, setQuery] = useState(filter.query ?? "");

  /** 검색어를 주소에 남긴다 — 새로고침 · 링크 공유 때 복원. 서버를 다시 타지 않고(`replaceState`) 기록도 쌓지 않는다. */
  function changeQuery(next: string) {
    setQuery(next);
    setPage(0);
    syncQueryToUrl(next);
  }

  const visibleRows = useMemo(() => filterApplicationsBySearch(rows, query), [rows, query]);

  // 검색 결과가 줄면 보고 있던 페이지가 사라진다. 마지막 페이지로 당긴다.
  const lastPage = Math.max(0, Math.ceil(visibleRows.length / PAGE_SIZE) - 1);
  const safePage = Math.min(page, lastPage);
  const pageRows = useMemo(
    () => visibleRows.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE),
    [visibleRows, safePage],
  );

  /** 선택 중 지금 목록에 실제로 있는 행 — 새로 불러온 뒤 사라진 id 는 벌크 · 내보내기에서 뺀다. */
  const presentPicked = useMemo(() => {
    const ids = new Set(picked);
    return rows.filter((row) => ids.has(row.id));
  }, [rows, picked]);

  function togglePick(id: string) {
    setPicked((prev) => (prev.includes(id) ? prev.filter((v) => v !== id) : [...prev, id]));
  }

  /**
   * 상태 옮기기 — 화면이 본 상태(`from`)를 같이 보낸다(2026-12-03). 그 사이 다른 사람이 옮긴 건은 서버가 건드리지 않고
   * stale 로 알려 준다 → 「그 사이 바뀜」 토스트 + 새로 불러오기.
   * `onChanged` 는 **실제로 바뀐 id** 로 부른다 — 일괄이 일부만 성공하면 바뀐 것만 선택에서 빼고 실패한 것만 남긴다
   * (다시 누를 때 이미 옮긴 건이 한 단계 더 가지 않게). 예외로 끝나면 무엇이 바뀌었는지 몰라 선택은 그대로 두고 새로 받는다.
   */
  function runStatusMoves(
    moves: { targets: RecruitStatusTarget[]; to: JobApplicationStatus }[],
    onChanged?: (changedIds: string[]) => void,
  ) {
    if (moves.length === 0) return;
    startTransition(async () => {
      try {
        const results = await Promise.all(moves.map((move) => setApplicationStatus(move.targets, move.to)));
        const changedIds = results.flatMap((result) => (result.ok || result.error === "stale" ? (result.ids ?? []) : []));
        if (changedIds.length > 0) onChanged?.(changedIds);
        const failed = results.find((result) => !result.ok);
        if (!failed) {
          showToast(copy.statusChanged);
          return;
        }
        const reason = failed.ok ? undefined : failed.error;
        showToast(adminActionErrorMessage(reason, errorCopy));
        // 일부만 바뀌었거나 그 사이 바뀐 건이 있으면 지금 상태를 다시 받는다.
        if (results.some((result) => result.ok || result.error === "stale" || result.error === "not_found")) router.refresh();
      } catch {
        showToast(copy.actionFailed);
        router.refresh();
      }
    });
  }

  function advance(row: ApplicationListRow, to: JobApplicationStatus) {
    runStatusMoves([{ targets: [{ id: row.id, from: row.status }], to }]);
  }

  /**
   * 벌크는 **다음 단계로 미는 것만** 가능하다. 선택한 건들의 상태가 섞여 있을 수 있으므로,
   * 각자의 다음 단계로 보낸다 — 「전부 면접으로」처럼 단계를 건너뛰지 않는다.
   * **지금 목록에 있는 선택만** 보낸다 — 새로 불러온 뒤 사라진 행(다른 사람이 지움 · 다른 탭으로 감)은 빠진다.
   */
  function advancePicked() {
    const byTarget = new Map<JobApplicationStatus, RecruitStatusTarget[]>();
    for (const row of presentPicked) {
      const to = nextStatusOf(row.status);
      if (!to) continue;
      byTarget.set(to, [...(byTarget.get(to) ?? []), { id: row.id, from: row.status }]);
    }
    runStatusMoves(
      Array.from(byTarget.entries()).map(([to, targets]) => ({ targets, to })),
      (changedIds) => {
        const changed = new Set(changedIds);
        setPicked((prev) => prev.filter((id) => !changed.has(id)));
      },
    );
  }

  /**
   * 내보낼 대상 — **선택이 있으면 선택한 것만.**
   *
   * 목록에서 몇 건만 골라 넘기는 일이 실제 업무다(면접 후보를 뽑아 공유하는 등). 선택이 없으면
   * 지금 필터에 걸린 전부를 낸다.
   *
   * 목록은 이미 필터를 통과한 행이므로 여기서 다시 서버에 묻지 않는다.
   */
  const exportRows = useMemo(
    () => (presentPicked.length > 0 ? presentPicked : visibleRows),
    [presentPicked, visibleRows],
  );

  // 행 내용은 보내지 않는다 — id 만 넘기고 서버가 DB 에서 다시 읽어 만든다.
  const exportPayload = useMemo<RecruitExportRequest>(
    () => ({
      ids: exportRows.map((row) => row.id),
      from: filter.from,
      to: filter.to,
      selected: presentPicked.length > 0,
    }),
    [exportRows, presentPicked.length, filter.from, filter.to],
  );

  const statusTabs: { key: JobApplicationStatus | "all"; label: string; count: number | null }[] = [
    { key: "pending", label: copy.status.pending, count: statusCounts?.byStatus.pending ?? null },
    { key: "screening", label: copy.status.screening, count: statusCounts?.byStatus.screening ?? null },
    { key: "interview", label: copy.status.interview, count: statusCounts?.byStatus.interview ?? null },
    { key: "all", label: copy.statusAll, count: statusCounts?.total ?? null },
  ];

  /** 빈 상태에서 하나씩 떼어낼 수 있도록, 지금 걸린 조건을 사람이 읽을 문장으로 모은다. */
  const activeFilters: {
    label: string;
    /** 쿼리스트링 필터는 URL 을 고쳐 지운다. */
    clear?: Record<string, string | null>;
    /** 검색어는 화면 상태가 먼저고 주소는 따라온다. */
    onClear?: () => void;
  }[] = [];
  if (filter.status !== "all") {
    activeFilters.push({ label: copy.status[filter.status], clear: { status: "all" } });
  }
  // 검색 결과가 0건일 때 「무엇 때문에 비었는지」가 보여야 한다. 검색어는 서버 필터가 아니라
  // 브라우저에서 거르므로 다른 칩들과 달리 화면 상태를 지우는 칩으로 넣는다.
  if (query.trim()) activeFilters.push({ label: query.trim(), onClear: () => changeQuery("") });
  if (filter.jobTitle) activeFilters.push({ label: filter.jobTitle, clear: { job: null } });
  if (filter.employmentType) {
    activeFilters.push({
      label: localizeRecruitEmployment(filter.employmentType, copy.choice) ?? filter.employmentType,
      clear: { employment: null },
    });
  }
  if (filter.from && filter.to) {
    activeFilters.push({ label: `${filter.from} ~ ${filter.to}`, clear: { from: null, to: null } });
  }
  if (filter.withResumeOnly) {
    activeFilters.push({ label: copy.filterResumeOnly, clear: { resume: null } });
  }


  const startOfToday = todayKey;
  const fmtApplied = (iso: string | null) => {
    if (!iso) return "—";
    const day = tokyoDateOf(iso);
    const time = new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit" });
    return day ? `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))} ${time}` : "—";
  };

  return (
    <div className="rc rcw">
      {/* 화이트 리디자인(2026-10-14, 시안 Recruit-PC · Recruit-Bulk-PC): 숫자 카드 넷을 빼고 단계 탭 숫자로 대신한다.
          1줄 = 단계 탭 · 실시간 · 내보내기, 2줄 = 기간 · 직무 · 고용형태 · 첨부만 · 검색. */}
      <div className="cviewbar rcw-bar">
        <div className="lviews" role="tablist" style={{ margin: 0 }} title={copy.tabCountsFiltered}>
          {statusTabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={filter.status === tab.key}
              className={filter.status === tab.key ? "on" : ""}
              onClick={() => pushFilter({ status: tab.key === "pending" ? null : tab.key })}
            >
              {tab.label}
              {tab.count === null ? null : <b className="rcw-tabn">{tab.count}</b>}
            </button>
          ))}
        </div>
        <span className="rcw-live" role="status">
          <i aria-hidden="true" />
          {copy.wLive.replace("{n}", String(summary.today))}
        </span>
        <span className="rcw-sp" />
        {siteUrl ? (
          <a className="chipbtn rcw-site" href={siteUrl} rel="noopener noreferrer" target="_blank">
            <ExternalLink aria-hidden="true" className="ic" />
            {copy.wSite}
          </a>
        ) : (
          // 회사마다 자기 채용 사이트를 연결한다 — 코드에 박힌 주소로 남의 사이트를 열지 않는다.
          <span className="rcw-site-off">{copy.siteNotConnected}</span>
        )}
        <AdminExportButtons
          onExportXls={() => exportRecruitWorkbook(exportPayload)}
          onExportPdf={() => exportRecruitReport(exportPayload)}
          onToast={showToast}
          disabled={exportRows.length === 0}
          labels={sharedCopy}
        />
      </div>

      <div className="rcw-filters">
        <AdminDateRangePicker
          from={filter.from ?? ""}
          to={filter.to ?? ""}
          onChange={(from, to) => pushFilter({ from: from || null, to: to || null })}
          localeTag={localeTag}
          ariaLabel={sharedCopy.pickRange}
          emptyLabel={copy.exportRangeAll}
          labels={{
            prevMonth: sharedCopy.datePrevMonth,
            nextMonth: sharedCopy.dateNextMonth,
            thisMonth: sharedCopy.dateThisMonth,
            reset: sharedCopy.dateReset,
            typeStart: sharedCopy.dateTypeStart,
            typeEnd: sharedCopy.dateTypeEnd,
            pickYear: sharedCopy.datePickYear,
            pickMonth: sharedCopy.datePickMonth,
            apply: sharedCopy.dateApply,
          }}
        />
        <AdmDropdown
          size="sm"
          ariaLabel={copy.filterJob}
          value={filter.jobTitle ?? ""}
          onChange={(value) => pushFilter({ job: value || null })}
          options={[{ value: "", label: copy.wAllJobs }, ...facets.jobTitles.map((title) => ({ value: title, label: title }))]}
        />
        <AdmDropdown
          size="sm"
          ariaLabel={copy.filterEmployment}
          value={filter.employmentType ?? ""}
          onChange={(value) => pushFilter({ employment: value || null })}
          options={[{ value: "", label: copy.wAllEmployment }, ...facets.employmentTypes.map((type) => ({ value: type, label: localizeRecruitEmployment(type, copy.choice) ?? type }))]}
        />
        <button
          type="button"
          className="rcw-toggle"
          role="switch"
          aria-checked={filter.withResumeOnly}
          onClick={() => pushFilter({ resume: filter.withResumeOnly ? null : "1" })}
        >
          <span className={`rcw-box${filter.withResumeOnly ? " on" : ""}`} aria-hidden="true">
            <Check strokeWidth={3} />
          </span>
          {copy.filterResumeOnly}
        </button>
        {/* 제출이 없다. 타이핑이 곧 검색이다 — Enter 로 페이지가 새로 뜨지 않도록 막아만 둔다. */}
        <form className="rcw-search" onSubmit={(event) => event.preventDefault()} role="search">
          <Search size={14} aria-hidden="true" />
          <input
            ref={searchRef}
            name="q"
            value={query}
            onChange={(event) => changeQuery(event.target.value)}
            placeholder={copy.wSearch}
            aria-label={copy.wSearch}
            autoComplete="off"
            type="text"
          />
          {query ? (
            <button
              type="button"
              className="rcw-search__x"
              aria-label={copy.searchClear}
              onClick={() => {
                changeQuery("");
                searchRef.current?.focus();
              }}
            >
              <X size={14} aria-hidden="true" />
            </button>
          ) : null}
        </form>
      </div>

      {truncated ? (
        <p className="rcw-note" role="status">
          {copy.listTruncated.replace("{n}", String(rows.length))}
        </p>
      ) : null}

      {presentPicked.length > 0 ? (
        <div className="rcw-bulk" role="region" aria-label={copy.bulkSelected.replace("{n}", String(presentPicked.length))}>
          <b>{copy.bulkSelected.replace("{n}", String(presentPicked.length))}</b>
          <span>{copy.exportSelectedHint.replace("{n}", String(presentPicked.length))}</span>
          <span className="rcw-sp" />
          <button type="button" className="rcw-bulk__go" onClick={advancePicked} disabled={pending}>
            {copy.wBulkAdvance}
          </button>
          <button type="button" className="rcw-bulk__clear" onClick={() => setPicked([])}>
            {copy.bulkClear}
          </button>
        </div>
      ) : null}

      {visibleRows.length === 0 ? (
        <div className="rcw-empty">
          <span className="rcw-empty__ic" aria-hidden="true">
            <Search size={22} />
          </span>
          <b>{summary.total === 0 ? copy.emptyNoData : copy.emptyTitle}</b>
          {summary.total > 0 ? (
            <>
              {/* 부제 없이 — 어떤 조건이 걸려 0건인지는 아래 칩이 그 자리에서 보여 준다. */}
              <div className="rcw-empty__acts">
                {activeFilters.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    className="rcw-active"
                    onClick={() => {
                      if (item.onClear) item.onClear();
                      else if (item.clear) pushFilter(item.clear);
                    }}
                  >
                    {item.label}
                    <X size={12} aria-hidden="true" />
                  </button>
                ))}
              </div>
              <div className="rcw-empty__acts">
                {filter.status !== "pending" && summary.byStatus.pending > 0 ? (
                  <button type="button" className="rcw-btn is-soft" onClick={() => pushFilter({ status: null })}>
                    {copy.emptyResetOne.replace("{n}", String(summary.byStatus.pending))}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="rcw-btn is-gray"
                  onClick={() => {
                    changeQuery("");
                    pushFilter({ status: null, job: null, employment: null, from: null, to: null, resume: null, q: null });
                  }}
                >
                  {copy.emptyResetAll}
                </button>
              </div>
            </>
          ) : null}
        </div>
      ) : (
        <div className="rcw-tbl">
          <div className="rcw-th">
            <span aria-hidden="true" />
            <span>{copy.colApplicant}</span>
            <span>{copy.colJob}</span>
            <span>{copy.wColWork}</span>
            <span className="r">{copy.colApplied}</span>
            <span aria-hidden="true" />
          </div>

          <div className="rcw-rows">
            <LiveWash move sig={pageRows.map((row) => row.id).join(",")}>{pageRows.map((row) => {
              const next = nextStatusOf(row.status);
              const isNew = tokyoDateOf(row.appliedAt) === startOfToday;
              const on = picked.includes(row.id);
              const signals = signalsOf(row, copy);
              return (
                <div
                  key={row.id} data-live={row.id}
                  className={`rcw-tr${selectedId === row.id ? " on" : ""}${on ? " pk" : ""}${isNew ? " is-new" : ""}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => router.push(`/admin/recruit?${detailQuery(row.id)}`)}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      router.push(`/admin/recruit?${detailQuery(row.id)}`);
                    }
                  }}
                >
                  <button
                    type="button"
                    className="rcw-pick"
                    aria-label={copy.selectRow}
                    aria-pressed={on}
                    onClick={(event) => {
                      event.stopPropagation();
                      togglePick(row.id);
                    }}
                  >
                    <span className={`rcw-box${on ? " on" : ""}`}>
                      <Check strokeWidth={3} aria-hidden="true" />
                    </span>
                  </button>

                  <span className="rcw-who">
                    <span className="rcw-who__h">
                      <b>{row.name}</b>
                      <span>{[row.age, localizeRecruitGender(row.gender, copy.choice)].filter(Boolean).join(" · ")}</span>
                      {isNew ? <em>{copy.wNew}</em> : null}
                    </span>
                    <span className="rcw-who__s">
                      {signals.plain.join(" · ")}
                      {signals.alert ? (
                        <b className="is-bad">
                          {signals.plain.length ? " · " : ""}
                          {signals.alert}
                        </b>
                      ) : null}
                    </span>
                  </span>

                  <span className="rcw-two">
                    <span>{row.jobTitle ?? copy.notCollected}</span>
                    {row.employmentType ? <small>{localizeRecruitEmployment(row.employmentType, copy.choice)}</small> : null}
                  </span>

                  <span className="rcw-two">
                    <span>{localizeRecruitDaysPerWeek(row.daysPerWeek, copy.choice) ?? "—"}</span>
                    <small>{[localizeRecruitWorkDays(row.workDays, copy.weekDays).join(" "), localizeRecruitStartDate(row.startDate, copy.choice)].filter(Boolean).join(" · ") || "—"}</small>
                  </span>

                  <span className="rcw-at num">{fmtApplied(row.appliedAt)}</span>

                  <span className="rcw-act">
                    {next ? (
                      <button
                        type="button"
                        className="rcw-adv"
                        disabled={pending}
                        onClick={(event) => {
                          event.stopPropagation();
                          advance(row, next);
                        }}
                      >
                        {copy.wAdvanceShort[next]}
                        <MoveRight size={13} aria-hidden="true" />
                      </button>
                    ) : null}
                  </span>
                </div>
              );
            })}</LiveWash>
          </div>

          <div className="rcw-pager">
            <span className="num">
              {copy.wPage
                .replace("{from}", String(safePage * PAGE_SIZE + 1))
                .replace("{to}", String(Math.min(visibleRows.length, (safePage + 1) * PAGE_SIZE)))
                .replace("{total}", String(visibleRows.length))}
            </span>
            <span className="rcw-sp" />
            <button type="button" className="rcw-pg" aria-label={copy.prevPage} disabled={safePage === 0} onClick={() => setPage(Math.max(0, safePage - 1))}>
              <ChevronLeft size={15} aria-hidden="true" />
            </button>
            <button type="button" className="rcw-pg" aria-label={copy.nextPage} disabled={safePage >= lastPage} onClick={() => setPage(Math.min(lastPage, safePage + 1))}>
              <ChevronRight size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {toast ? <AdminToast message={toast.message} onDismiss={dismiss} /> : null}
    </div>
  );
}

function syncQueryToUrl(value: string) {
  const url = new URL(window.location.href);
  url.search = recruitSearchWithQuery(url.search, value);
  window.history.replaceState(null, "", url);
}

function detailQuery(id: string): string {
  const params = new URLSearchParams(window.location.search);
  params.set("application", id);
  return params.toString();
}

/**
 * 신호 한 줄 — 표 칸으로는 표현 못 하는 판단 근거(동종 경험 · 재지원 · 이력서 · 첨부 없음 · 구 폼), 끝에 체류 만료만 빨갛게.
 * 화이트 리디자인(2026-10-14): 색 칩 대신 글자 한 줄. **체류 자격은 90일 이내 만료만** — 국적 · 비자 종류는 패널에서만 본다.
 */
function signalsOf(row: ApplicationListRow, copy: Dictionary["recruit"]): { plain: string[]; alert: string | null } {
  const plain: string[] = [];
  if (row.hasIndustryExp) plain.push(copy.chipExperience);
  if (row.repeatCount > 0) plain.push(copy.chipRepeat.replace("{n}", String(row.repeatCount + 1)));
  plain.push(row.hasResume ? copy.colResume : copy.chipNoResume);
  if (row.isLegacyForm) plain.push(copy.chipLegacy);
  let alert: string | null = null;
  if (row.visaAlert === "expired") alert = copy.chipVisaExpired;
  else if ((row.visaAlert === "critical" || row.visaAlert === "soon") && row.visaDaysLeft !== null) {
    alert = copy.chipVisaDays.replace("{n}", String(row.visaDaysLeft));
  }
  return { plain, alert };
}
