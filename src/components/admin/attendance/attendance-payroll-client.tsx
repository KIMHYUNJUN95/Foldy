"use client";

import { attendanceRoleLabel } from "@/lib/attendance-console-labels";
import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Ban,
  CircleAlert,
  CircleCheck,
  LogOut,
  Shield,
  Wallet,
  X,
} from "lucide-react";
import type { AdminPayrollRow } from "@/lib/admin-attendance";
import { getDictionary, type Dictionary, type Locale } from "@/lib/i18n";
import {
  exportMonthlyPayrollReport,
  exportMonthlyPayrollWorkbook,
  exportUserPayrollReport,
  exportUserPayrollWorkbook,
  finalizeAttendanceMonth,
  reopenAttendanceMonth,
} from "@/app/admin/attendance/actions";
import { AdminExportButtons, type AdminExportLabels } from "../shared/admin-export-buttons";
import { AdminReasonModal } from "../shared/admin-reason-modal";
import { AdminUndoToast } from "../shared/admin-undo-toast";
import { useAdminPanelA11y } from "../shared/use-admin-panel-a11y";
import { formatAdminYen } from "../shared/admin-format";
import type { WeeklyLimitChip } from "@/lib/staff-documents/weekly-limit";
import { WeeklyLimitBadge, WeeklyLimitNote } from "@/components/shared/weekly-limit-badge";

import type { BlockingSession } from "@/lib/attendance-finalization";
import { rowActivateProps } from "@/components/admin/shared/row-activate";

type Att = Dictionary["admin"]["attendanceConsole"];

function Ic({ children }: { children: React.ReactNode }) {
  return <span className="ic">{children}</span>;
}
function initial(name: string): string {
  return name.trim().slice(0, 1) || "·";
}
function employmentLabel(emp: AdminPayrollRow["employment"], c: Att): string {
  switch (emp) {
    case "hourly":
      return c.payEmploymentHourly;
    case "salaried":
      return c.payEmploymentSalaried;
    case "mixed":
      return c.payEmploymentMixed;
    default:
      return c.payEmploymentNone;
  }
}

function payStatusPill(row: AdminPayrollRow, c: Att): { label: string; cls: string } {
  if (row.finalized) return { label: c.payStatusFinalized, cls: "pill--done" };
  return { label: c.payStatusEstimated, cls: "pill--info" };
}

export function AttendancePayrollClient({
  ym,
  monthLabel,
  initialRows,
  initialKpi,
  locale,
  localeTag,
  weeklyLimit = {},
}: {
  ym: string;
  monthLabel: string;
  initialRows: AdminPayrollRow[];
  initialKpi: {
    hourlyTarget: number;
    expectedTotal: number;
    excludedTotal: number;
    finalizedCount: number;
  };
  locale: Locale;
  localeTag: string;
  /** 「주 28시간」 칩 — 이달 안에 끝나는 7일 창 기준(docs/product/41 R4). 권한이 없으면 빈 객체. */
  weeklyLimit?: Record<string, WeeklyLimitChip>;
}) {
  const dictionary = getDictionary(locale);
  const c = dictionary.admin.attendanceConsole;
  const shared = dictionary.admin.shared;
  const [rows, setRows] = useState(initialRows);
  // 새로고침 · 실시간 신호(LiveRefresh → router.refresh)로 서버가 새 줄을 내려주면 그걸로 맞춘다 — 렌더 중 조정
  // (effect 없이, 큐 · 연차와 같은 방식, 2026-11-11). 전에는 처음 받은 줄만 써서 다른 사람의 마감 · 수정이 안 보였다.
  const [syncedRows, setSyncedRows] = useState(initialRows);
  if (initialRows !== syncedRows) {
    setSyncedRows(initialRows);
    setRows(initialRows);
  }
  const [panelId, setPanelId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ id: number; msg: string } | null>(null);
  const showToast = (msg: string) => setToast((prev) => ({ id: (prev?.id ?? 0) + 1, msg }));
  // 「시급제만」 — 표와 Excel · PDF 를 같이 거른다. 이 화면은 시급 마감용이라 기본은 켬(2026-10-27).
  // 고용 형태가 비었는데 근무한 사람(employmentMissing)은 손봐야 하므로 숨기지 않는다.
  const [hourlyOnly, setHourlyOnly] = useState(true);
  // 한 번 클릭 마감(2026-10-15, 시안 Motion-C-Confirm-PC) — 확인 창 없이 마감 → 다음 직원으로 → 실행 취소 토스트.
  const [undo, setUndo] = useState<{ stamp: number; items: { userId: string; name: string }[] } | null>(null);
  const [undoPending, startUndo] = useTransition();
  const [fresh, setFresh] = useState<string | null>(null);
  const [advanced, setAdvanced] = useState(false);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 1800);
    return () => clearTimeout(t);
  }, [toast]);

  const visibleRows = hourlyOnly
    ? rows.filter((r) => r.employment === "hourly" || r.employment === "mixed" || r.employmentMissing)
    : rows;
  const panelRow = panelId ? rows.find((r) => r.userId === panelId) ?? null : null;

  useEffect(() => {
    if (!fresh) return;
    const t = setTimeout(() => setFresh(null), 1700);
    return () => clearTimeout(t);
  }, [fresh]);

  function openPanel(userId: string | null) {
    setAdvanced(false);
    setPanelId(userId);
  }

  // 마감 → 줄 「확정」 → 표에서 다음에 마감할 수 있는 직원으로(없으면 패널 닫힘) · 토스트에 한 명 더.
  function handleFinalized(updated: AdminPayrollRow) {
    const idx = visibleRows.findIndex((r) => r.userId === updated.userId);
    const order = [...visibleRows.slice(idx + 1), ...visibleRows.slice(0, Math.max(0, idx))];
    const next = order.find((r) => !r.finalized && r.finalizationEligible && r.employment !== "salaried");
    applyRow(updated);
    setFresh(updated.userId);
    setUndo((prev) => ({
      stamp: (prev?.stamp ?? 0) + 1,
      items: [...(prev?.items ?? []), { userId: updated.userId, name: updated.userName }],
    }));
    setAdvanced(Boolean(next));
    setPanelId(next ? next.userId : null);
  }

  function undoFinalize() {
    const items = undo?.items ?? [];
    startUndo(async () => {
      let failed = false;
      let locked = false;
      for (const it of items) {
        const res = await reopenAttendanceMonth({ userId: it.userId, ym, reason: c.payUndoReason }).catch(
          () => ({ ok: false as const, reason: "error" as const }),
        );
        if (res.ok) setRows((prev) => prev.map((r) => (r.userId === it.userId ? reopenedRow(r) : r)));
        else {
          failed = true;
          // 급여가 결재에 들어가 잠긴 달 — 「실패」 대신 무엇을 해야 하는지 알려 준다(2026-12-02).
          if (res.reason === "payroll_locked") locked = true;
        }
      }
      setUndo(null);
      showToast(locked ? c.payReopenLocked : failed ? c.actionFailed : c.payActionDoneReopen);
    });
  }

  function applyRow(updated: AdminPayrollRow) {
    setRows((prev) => prev.map((r) => (r.userId === updated.userId ? updated : r)));
  }

  // 평균 시급 = 직원별 시급을 인정 시간으로 가중 평균. 기본급 ÷ 시간으로 내면 월 10엔 올림이 섞여
  // 실제 없는 시급(¥1,613 등)이 나온다. 시급 대상이 없으면 0.
  const hourlyRows = rows.filter((r) => r.employment !== "salaried" && r.totalPaidMinutes > 0 && r.primaryRate > 0);
  const paidMinutesSum = hourlyRows.reduce((sum, r) => sum + r.totalPaidMinutes, 0);
  const avgRate = paidMinutesSum > 0 ? Math.round(hourlyRows.reduce((sum, r) => sum + r.primaryRate * r.totalPaidMinutes, 0) / paidMinutesSum) : 0;
  function hoursLabel(mins: number) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h === 0) return `${m}${c.unitMinShort}`;
    return m === 0 ? `${h}${c.unitHourShort}` : c.payHoursFmt.replace("{h}", String(h)).replace("{m}", String(m));
  }

  return (
    <div style={{ position: "relative" }}>
      {/* 화이트 리디자인(2026-10-13, 시안 AttPay-PC): 숫자 줄 → 상태 · 내보내기 줄 → 표(근무일 · 인정 시간 · 시급 · 수당 · 예상 급여 · 제외 · 상태).
          쓰이지 않던 「고용형태」 필터 칩(비활성)은 뺐다. */}
      <div className="wkpis" style={{ marginBottom: 6 }}>
        <div className="wkpi">
          <span className="wkpi__k">{c.payKpiHourly}</span>
          <span className="wkpi__v">
            {initialKpi.hourlyTarget}
            <small>{c.unitPeople}</small>
          </span>
          <span className="wkpi__d">{monthLabel}</span>
        </div>
        <div className="wkpi">
          <span className="wkpi__k">{c.payKpiExpected}</span>
          <span className="wkpi__v">
            {c.yenSym}
            {formatAdminYen(initialKpi.expectedTotal, localeTag)}
          </span>
          <span className="wkpi__d">{c.payKpiExpectedSub}</span>
        </div>
        <div className="wkpi">
          <span className="wkpi__k">{c.payKpiExcluded}</span>
          <span className={`wkpi__v${initialKpi.excludedTotal > 0 ? " is-danger" : ""}`}>
            {initialKpi.excludedTotal}
            <small>{c.unitCount}</small>
          </span>
          <span className="wkpi__d">{c.kpiPayExcludedSub}</span>
        </div>
        <div className="wkpi">
          <span className="wkpi__k">{c.payKpiAvgRate}</span>
          <span className="wkpi__v">{avgRate > 0 ? `${c.yenSym}${formatAdminYen(avgRate, localeTag)}` : "—"}</span>
          <span className="wkpi__d">{c.payKpiAvgRateSub}</span>
        </div>
        <div className="wkpi">
          <span className="wkpi__k">{c.payKpiFinalized}</span>
          <span className="wkpi__v">
            {initialKpi.finalizedCount}
            <small>{c.unitPeople}</small>
          </span>
          <span className="wkpi__d">{c.payStatusFinalized}</span>
        </div>
      </div>

      <div className="toolbar" style={{ marginTop: 10 }}>
        <span className="pay-state">{initialKpi.finalizedCount > 0 && initialKpi.finalizedCount >= rows.length ? c.payStatusFinalized : c.payStateLine}</span>
        <span className="toolbar__spacer" />
        <button
          type="button"
          className={`export-toggle${hourlyOnly ? " on" : ""}`}
          role="switch"
          aria-checked={hourlyOnly}
          onClick={() => setHourlyOnly((v) => !v)}
        >
          <span className="export-toggle__track" aria-hidden="true">
            <span className="export-toggle__knob" />
          </span>
          <span className="export-toggle__label">{c.payExportHourlyOnly}</span>
        </button>
        <AdminExportButtons
          onExportXls={() => exportMonthlyPayrollWorkbook(ym, { hourlyOnly })}
          onExportPdf={() => exportMonthlyPayrollReport(ym, { hourlyOnly })}
          disabled={rows.length === 0}
          onToast={showToast}
          labels={shared}
        />
      </div>

      {visibleRows.length === 0 ? (
        <div className="state">
          <span className="state__ic empty">
            <Ic>
              <Wallet />
            </Ic>
          </span>
          {/* 「시급제만」 때문에 빈 경우는 따로 — 멤버가 없는 것처럼 보이지 않게(2026-11-11). */}
          <div className="state__t">{rows.length > 0 ? c.payEmptyHourlyTitle : c.payEmptyTitle}</div>
          <div className="state__s">{rows.length > 0 ? c.payEmptyHourlyBody : c.payEmptyBody}</div>
        </div>
      ) : (
        <table className="qtbl pay-tbl">
          <thead>
            <tr>
              <th style={{ paddingLeft: 16 }}>{c.payColStaff}</th>
              <th className="r">{c.payColWorkDays}</th>
              <th className="r">{c.payColRecognized}</th>
              <th className="r">{c.payColRate}</th>
              <th className="r">{c.payColAllowance}</th>
              <th className="r">{c.payColExpected}</th>
              <th className="r">{c.payColExcluded}</th>
              <th className="r">{c.payColStatus}</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((r) => {
              const pill = payStatusPill(r, c);
              const sel = panelId === r.userId;
              const isSalaried = r.employment === "salaried";
              return (
                <tr
                  key={r.userId}
                  className={[sel ? "sel" : "", fresh === r.userId ? "cfm-fresh" : ""].join(" ").trim()}
                  onClick={() => openPanel(r.userId)}
                  {...rowActivateProps(() => openPanel(r.userId))}
                >
                  <td style={{ paddingLeft: 16 }}>
                    <div className="who">
                      <span className="uhead__av" style={{ width: 32, height: 32 }}>
                        {initial(r.userName)}
                      </span>
                      <div>
                        <div className="who__nm">
                          {r.userName}
                          <WeeklyLimitBadge chip={weeklyLimit[r.userId]} copy={c} />
                        </div>
                        <div className="who__sub">
                          {r.employmentMissing ? (
                            <span style={{ color: "#a8641c", fontWeight: 600 }}>{c.payEmploymentMissing}</span>
                          ) : (
                            employmentLabel(r.employment, c)
                          )}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="r num">{r.workDays > 0 ? `${r.workDays}${c.unitDay}` : <span className="dim-cell">—</span>}</td>
                  <td className="r num">{r.totalPaidMinutes > 0 ? hoursLabel(r.totalPaidMinutes) : <span className="dim-cell">—</span>}</td>
                  <td className="r num">
                    {r.primaryRate > 0 ? `${c.yenSym}${formatAdminYen(r.primaryRate, localeTag)}` : <span className="dim-cell">—</span>}
                  </td>
                  <td className="r num">
                    {r.allowanceTotal > 0 ? `${c.yenSym}${formatAdminYen(r.allowanceTotal, localeTag)}` : <span className="dim-cell">—</span>}
                  </td>
                  <td className="r num">
                    {isSalaried || (r.expectedGross === 0 && r.totalPaidMinutes === 0) ? (
                      <span className="dim-cell">—</span>
                    ) : (
                      <b>{`${c.yenSym}${formatAdminYen(r.expectedGross, localeTag)}`}</b>
                    )}
                  </td>
                  <td className="r">
                    {r.excludedCount > 0 ? (
                      <Link
                        className="pay-excl"
                        href={`/admin/attendance/queue?ym=${ym}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {c.payExcludedLink.replace("{n}", String(r.excludedCount))} ›
                      </Link>
                    ) : (
                      <span className="dim-cell">—</span>
                    )}
                  </td>
                  <td className="r">
                    <span className={`pill ${pill.cls}`}>{pill.label}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {/* 우측 상세 패널 */}
      {panelRow ? (
        <PayrollPanel
          ym={ym}
          row={panelRow}
          weekly={weeklyLimit[panelRow.userId] ?? null}
          c={c}
          shared={shared}
          roles={dictionary.roles as Record<string, string>}
          localeTag={localeTag}
          advanced={advanced}
          onClose={() => openPanel(null)}
          onFinalized={handleFinalized}
          onUpdated={(updated, msg) => {
            applyRow(updated);
            showToast(msg);
          }}
        />
      ) : null}

      {undo ? (
        <AdminUndoToast
          stamp={undo.stamp}
          message={
            undo.items.length === 1
              ? c.payUndoOne.replace("{name}", undo.items[0].name)
              : c.payUndoMany.replace("{n}", String(undo.items.length))
          }
          undoLabel={shared.undo}
          pending={undoPending}
          onUndo={undoFinalize}
          onExpire={() => setUndo(null)}
        />
      ) : toast ? (
        <div key={toast.id} role="status" className="adm-toast" onClick={() => setToast(null)}>
          {toast.msg}
        </div>
      ) : null}
    </div>
  );
}

/** 마감이 풀린 줄 — 막는 것이 없으면 다시 마감 가능. */
function reopenedRow(row: AdminPayrollRow): AdminPayrollRow {
  const b = row.blockers;
  return {
    ...row,
    finalized: false,
    finalizationEligible:
      row.employment !== "salaried" &&
      b.reviewRequired === 0 &&
      b.pendingCorrections === 0 &&
      b.openSessions === 0 &&
      b.missingPayInfo === 0,
    blockers: { ...b, alreadyFinalized: false },
  };
}

/** 마감 버튼의 자물쇠 — 마감되면 고리가 「딸깍」 내려와 잠김(`.cfm-shackle`). */
function LockIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="5" y="11" width="14" height="10" rx="2.5" />
      <path className="cfm-shackle" d="M8.5 11V7.5a3.5 3.5 0 0 1 7 0V11" />
    </svg>
  );
}

function PayrollPanel({
  ym,
  row,
  weekly,
  c,
  shared,
  roles,
  localeTag,
  advanced,
  onClose,
  onFinalized,
  onUpdated,
}: {
  ym: string;
  row: AdminPayrollRow;
  weekly: WeeklyLimitChip | null;
  c: Att;
  shared: AdminExportLabels;
  roles: Record<string, string>;
  localeTag: string;
  advanced: boolean;
  onClose: () => void;
  onFinalized: (updated: AdminPayrollRow) => void;
  onUpdated: (updated: AdminPayrollRow, toast: string) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [modal, setModal] = useState<"reopen" | null>(null);
  // 마감 직후 0.65초 — 버튼이 초록 「마감됨」 · 자물쇠 딸깍을 보여 준 뒤 다음 직원으로 넘어간다.
  const [doneFor, setDoneFor] = useState<string | null>(null);
  // 마감 시도가 「막힘」으로 돌려준 근무 목록 — 화면을 연 뒤 바뀌었을 수 있어 받은 것을 우선한다.
  const [blockedList, setBlockedList] = useState<{ for: string; list: BlockingSession[] } | null>(null);
  const done = doneFor === row.userId;
  const panelRef = useAdminPanelA11y<HTMLElement>(onClose, { disabled: modal !== null });
  const pill = payStatusPill(row, c);
  const b = row.blockers;
  const hasBlockers =
    b.reviewRequired > 0 ||
    b.pendingCorrections > 0 ||
    b.openSessions > 0 ||
    b.missingPayInfo > 0 ||
    b.alreadyFinalized;
  const blockingSessions =
    (blockedList?.for === row.userId ? blockedList.list : null) ?? b.sessions ?? [];
  const blockDayFmt = new Intl.DateTimeFormat(localeTag, {
    timeZone: "Asia/Tokyo",
    month: "short",
    day: "numeric",
    weekday: "short",
  });
  const blockerHref = (f: "review" | "corr") =>
    `/admin/attendance/queue?ym=${ym}&filter=${f}&q=${encodeURIComponent(row.userName)}`;

  function doFinalize() {
    setErr(null);
    startTransition(async () => {
      const res = await finalizeAttendanceMonth({ userId: row.userId, ym });
      if (res.ok) {
        setDoneFor(row.userId);
        const finalizedRow = { ...row, finalized: true, finalizationEligible: false };
        setTimeout(() => onFinalized(finalizedRow), 650);
      } else if (res.reason === "forbidden") {
        setErr(c.actionForbidden);
      } else if (res.reason === "blocked") {
        setErr(c.payActionBlocked);
        if (res.blockers?.sessions) setBlockedList({ for: row.userId, list: res.blockers.sessions });
      } else if (res.reason === "not_hourly") {
        setErr(c.payActionNotHourly);
      } else if (res.reason === "not_ended") {
        setErr(c.payActionNotEnded);
      } else if (res.reason === "stale") {
        // 이 패널은 새로 불러오지 않는다 — 문구도 「새로 불러와 주세요」(2026-11-11).
        setErr(c.payActionStale);
      } else {
        setErr(c.actionFailed);
      }
    });
  }
  function doReopen(reason: string) {
    if (!reason.trim()) {
      setErr(c.actionReasonRequired);
      return;
    }
    setErr(null);
    startTransition(async () => {
      const res = await reopenAttendanceMonth({
        userId: row.userId,
        ym,
        reason: reason.trim(),
      });
      if (res.ok) {
        onUpdated(reopenedRow(row), c.payActionDoneReopen);
        onClose();
      } else if (res.reason === "forbidden") {
        setErr(c.actionForbidden);
      } else if (res.reason === "reason_required") {
        setErr(c.actionReasonRequired);
      } else if (res.reason === "payroll_locked") {
        setErr(c.payReopenLocked);
      } else {
        setErr(c.actionFailed);
      }
    });
  }
  return (
    <>
      <div className="panel-scrim on" onClick={onClose} />
      <aside
        ref={panelRef}
        className={`panel on${advanced ? " cfm-next" : ""}`}
        role="dialog"
        aria-label={c.payPanelKicker}
        tabIndex={-1}
      >
        <div className="panel__h" key={`h-${row.userId}`}>
          <div className="panel__top">
            <span className="panel__kicker">{c.payPanelKicker}</span>
            <button type="button" className="panel__x" onClick={onClose} aria-label={c.panelClose}>
              <Ic>
                <X />
              </Ic>
            </button>
          </div>
          <div className="panel__title">
            <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span className="uhead__av" style={{ background: "var(--adm-primary)" }}>
                {initial(row.userName)}
              </span>
              <span>
                <span
                  className="panel__sub"
                  style={{
                    display: "block",
                    color: "var(--ink)",
                    fontSize: 17,
                    fontWeight: 600,
                  }}
                >
                  {row.userName}
                </span>
                <span className="panel__sub">{attendanceRoleLabel(row.role, roles, row.isDeveloper)}</span>
              </span>
            </span>
          </div>
          <div className="panel__chips">
            <span className={`pill ${pill.cls}`}>
              <span className="d" />
              {pill.label}
            </span>
            {row.employmentMissing ? (
              <span className="pill pill--warn">{c.payEmploymentMissing}</span>
            ) : (
              <span className="pill pill--muted">{employmentLabel(row.employment, c)}</span>
            )}
          </div>
        </div>

        <div className="panel__body" key={`b-${row.userId}`}>
          <WeeklyLimitNote chip={weekly} copy={c} />
          {/* 요약 */}
          <div className="pblock">
            <div className="pblock__t">{c.payPanelSecSummary}</div>
            <div className="kv">
              <span className="kv__k">{c.payPanelKvRecognized}</span>
              <span className="kv__v mono">{row.recognizedLabel}</span>
            </div>
            <div className="kv">
              <span className="kv__k">{c.payPanelKvRate}</span>
              <span className="kv__v">
                {row.primaryRate > 0 ? (
                  <>
                    <span className="mono">
                      {c.yenSym}
                      {formatAdminYen(row.primaryRate, localeTag)}
                    </span>
                    <span className="dim-cell"> {c.payRateUnit}</span>
                  </>
                ) : (
                  <span className="dim-cell">—</span>
                )}
              </span>
            </div>
            {row.allowanceTotal > 0 && row.employment !== "salaried" ? (
              <>
                <div className="kv">
                  <span className="kv__k">{c.payPanelKvBase}</span>
                  <span className="kv__v">
                    <span className="mono">
                      {c.yenSym}
                      {formatAdminYen(row.baseGross, localeTag)}
                    </span>
                  </span>
                </div>
                {row.allowanceRegularTotal > 0 ? (
                  <div className="kv">
                    <span className="kv__k">{c.payPanelKvAllowance}</span>
                    <span className="kv__v">
                      <span className="mono">
                        {c.yenSym}
                        {formatAdminYen(row.allowanceRegularTotal, localeTag)}
                      </span>
                    </span>
                  </div>
                ) : null}
                {row.allowanceSpecialTotal > 0 ? (
                  <div className="kv">
                    <span className="kv__k">{c.payPanelKvSpecial}</span>
                    <span className="kv__v">
                      <span className="mono">
                        {c.yenSym}
                        {formatAdminYen(row.allowanceSpecialTotal, localeTag)}
                      </span>
                    </span>
                  </div>
                ) : null}
              </>
            ) : null}
            <div className="kv">
              <span className="kv__k">{c.payPanelKvExpected}</span>
              <span className="kv__v">
                {row.employment === "salaried" ? (
                  <span className="dim-cell">—</span>
                ) : (
                  <span className="mono">
                    {c.yenSym}
                    {formatAdminYen(row.expectedGross, localeTag)}
                  </span>
                )}
              </span>
            </div>
            <div className="kv">
              <span className="kv__k">{c.payExportTransport}</span>
              <span className="kv__v">
                {row.transportApproved > 0 ? (
                  <span className="mono">
                    {c.yenSym}
                    {formatAdminYen(row.transportApproved, localeTag)}
                  </span>
                ) : (
                  <span className="dim-cell">
                    {c.yenSym}
                    {formatAdminYen(0, localeTag)}
                  </span>
                )}
              </span>
            </div>
            <div className="kv kv--total">
              <span className="kv__k">{c.payExportTotalWithTransport}</span>
              <span className="kv__v">
                {row.employment === "salaried" ? (
                  <span className="dim-cell">—</span>
                ) : (
                  <b className="mono">
                    {c.yenSym}
                    {formatAdminYen(row.expectedGross + row.transportApproved, localeTag)}
                  </b>
                )}
              </span>
            </div>
            <div className="kv">
              <span className="kv__k">{c.payPanelKvExcluded}</span>
              <span className="kv__v">
                {row.excludedCount > 0 ? (
                  <b style={{ color: "var(--warn)" }}>
                    {row.excludedCount}
                    {c.unitCount}
                  </b>
                ) : (
                  "0"
                )}
              </span>
            </div>
            {row.finalizedAtLabel ? (
              <div className="kv">
                <span className="kv__k">{c.payPanelKvFinalized}</span>
                <span className="kv__v">{row.finalizedAtLabel}</span>
              </div>
            ) : null}
            {row.employment === "salaried" ? (
              <div className="locknote" style={{ marginTop: 10 }}>
                <Ic>
                  <Shield />
                </Ic>
                {c.payRoleGuestNote}
              </div>
            ) : null}
          </div>

          {/* 막힘 항목 */}
          <div className="pblock">
            <div className="pblock__t">{c.payPanelSecBlockers}</div>
            {hasBlockers ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {b.reviewRequired > 0 ? (
                  <Link
                    className="errbar is-warn errbar--link"
                    style={{ margin: 0 }}
                    href={blockerHref("review")}
                    title={c.payPanelBlockerGo}
                  >
                    <span className="errbar__ic">
                      <Ic>
                        <AlertTriangle />
                      </Ic>
                    </span>
                    <div>
                      <div className="errbar__t">{c.payPanelBlockerReview(b.reviewRequired)}</div>
                    </div>
                    <span className="errbar__a">
                      <Ic>
                        <ArrowUpRight />
                      </Ic>
                    </span>
                  </Link>
                ) : null}
                {b.pendingCorrections > 0 ? (
                  <Link
                    className="errbar is-warn errbar--link"
                    style={{ margin: 0 }}
                    href={blockerHref("corr")}
                    title={c.payPanelBlockerGo}
                  >
                    <span className="errbar__ic">
                      <Ic>
                        <AlertTriangle />
                      </Ic>
                    </span>
                    <div>
                      <div className="errbar__t">{c.payPanelBlockerCorr(b.pendingCorrections)}</div>
                    </div>
                    <span className="errbar__a">
                      <Ic>
                        <ArrowUpRight />
                      </Ic>
                    </span>
                  </Link>
                ) : null}
                {b.openSessions > 0 ? (
                  <Link
                    className="errbar is-warn errbar--link"
                    style={{ margin: 0 }}
                    href={blockerHref("review")}
                    title={c.payPanelBlockerGo}
                  >
                    <span className="errbar__ic">
                      <Ic>
                        <AlertTriangle />
                      </Ic>
                    </span>
                    <div>
                      <div className="errbar__t">{c.payPanelBlockerOpen(b.openSessions)}</div>
                    </div>
                    <span className="errbar__a">
                      <Ic>
                        <ArrowUpRight />
                      </Ic>
                    </span>
                  </Link>
                ) : null}
                {b.missingPayInfo > 0 ? (
                  <Link
                    className="errbar is-warn errbar--link"
                    style={{ margin: 0 }}
                    href="/admin/attendance/wages"
                    title={c.payPanelBlockerMissingPayGo}
                  >
                    <span className="errbar__ic">
                      <Ic>
                        <AlertTriangle />
                      </Ic>
                    </span>
                    <div>
                      <div className="errbar__t">{c.payPanelBlockerMissingPay(b.missingPayInfo)}</div>
                    </div>
                    <span className="errbar__a">
                      <Ic>
                        <ArrowUpRight />
                      </Ic>
                    </span>
                  </Link>
                ) : null}
                {blockingSessions.length > 0 ? (
                  <div>
                    <div className="pblock__t" style={{ marginTop: 4 }}>{c.payPanelBlockerListTitle}</div>
                    <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 4 }}>
                      {blockingSessions.map((s) => (
                        <li key={s.sessionId} style={{ fontSize: 13, lineHeight: 1.45 }}>
                          <span style={{ fontVariantNumeric: "tabular-nums" }}>
                            {blockDayFmt.format(new Date(`${s.date}T12:00:00+09:00`))}
                          </span>
                          {" · "}
                          {c.payBlockReasons[s.reason]}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {b.alreadyFinalized ? (
                  <div className="locknote">
                    <Ic>
                      <CircleCheck />
                    </Ic>
                    {c.payPanelBlockerAlready}
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="locknote">
                <Ic>
                  <CircleCheck />
                </Ic>
                {c.payPanelBlockerNone}
              </div>
            )}
          </div>

          {/* 권한 구역 */}
          <div className="pblock">
            <div className="permzone">
              <div className="permzone__h">
                <span className="permzone__ic">
                  <Ic>
                    <Shield />
                  </Ic>
                </span>
                <div>
                  <div className="permzone__t">{c.payPanelPermTitle}</div>
                  <div className="permzone__s">{c.payPanelPermSub}</div>
                </div>
                <span className="permzone__role">
                  <Ic>
                    <Shield />
                  </Ic>
                  {c.panelPermRole}
                </span>
              </div>
              <div className="locknote" style={{ marginTop: 10 }}>
                <Ic>
                  <CircleAlert />
                </Ic>
                {c.payExportFinalizedNote}
              </div>
            </div>
          </div>

          {err ? (
            <div className="pblock">
              <div className="errbar">
                <span className="errbar__ic">
                  <Ic>
                    <LogOut />
                  </Ic>
                </span>
                <div>
                  <div className="errbar__t">{err}</div>
                </div>
              </div>
            </div>
          ) : null}
        </div>

        <div className="panel__foot">
          <Link
            className="btn btn--subtle btn--sm"
            href={`/admin/attendance/staff/${row.userId}?ym=${ym}`}
            style={{ flex: 1 }}
          >
            <Ic>
              <ArrowUpRight />
            </Ic>
            {c.staffViewMonthlyDetailShort}
          </Link>
          <AdminExportButtons
            onExportXls={() => exportUserPayrollWorkbook(row.userId, ym)}
            onExportPdf={() => exportUserPayrollReport(row.userId, ym)}
            disabled={pending || !row.finalized}
            disabledTitle={!row.finalized ? c.payExportFinalizedNote : undefined}
            onToast={setErr}
            labels={shared}
            variant="panel"
          />
          {done ? (
            <button type="button" className="btn btn--ok cfm-done" style={{ flex: 1.4 }} disabled aria-live="polite">
              <LockIcon />
              <span className="cfm-lab">{c.payPanelBtnFinalizedShort}</span>
            </button>
          ) : row.finalized ? (
            <button
              type="button"
              className="btn btn--danger-ghost"
              style={{ flex: 1.2 }}
              onClick={() => setModal("reopen")}
              disabled={pending}
            >
              <Ic>
                <Ban />
              </Ic>
              {c.payPanelBtnReopenShort}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn--ok"
              style={{ flex: 1.4 }}
              onClick={doFinalize}
              disabled={pending || !row.finalizationEligible || row.employment === "salaried"}
            >
              <LockIcon />
              {c.payPanelBtnFinalizeShort}
            </button>
          )}
        </div>
      </aside>
      {modal === "reopen" ? (
        <AdminReasonModal
          title={c.payPanelBtnReopen}
          description={c.payPromptReopen}
          placeholder={c.payPromptReopen}
          confirmLabel={c.payPanelBtnReopenShort}
          cancelLabel={c.dialogCancel}
          pending={pending}
          errorText={err}
          danger
          onConfirm={(reason) => {
            setModal(null);
            doReopen(reason);
          }}
          onCancel={() => setModal(null)}
        />
      ) : null}
    </>
  );
}
