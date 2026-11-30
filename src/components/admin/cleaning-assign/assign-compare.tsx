"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { saveFlagThreshold } from "@/app/admin/cleaning-assign/actions";
import { exportCompareReport, exportCompareWorkbook } from "@/app/admin/cleaning-assign/compare/actions";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { AdminExportButtons } from "@/components/admin/shared/admin-export-buttons";
import { AdminMonthPicker } from "@/components/admin/shared/admin-month-picker";
import { AdminToast, useAdminToast } from "@/components/admin/shared/admin-toast";
import type { Dictionary } from "@/lib/i18n";
import { fill, type CleaningAssignCopy } from "@/lib/cleaning-assign-i18n";
import { computeCompare, devText, flaggedRows, type CompareComputedRow } from "@/lib/cleaning-assign/compare";
import { layoutCompareChart, type ChartTone } from "@/lib/cleaning-assign/compare-chart";
import type { CompareRow } from "@/lib/cleaning-assign/data";
import { FLAG_THRESHOLD_OPTIONS } from "@/lib/cleaning-assign/rules";
import { yen } from "./format";
import "./cleaning-assign.css";

/**
 * 청소 월 비교표 — 시안 「⑥ 월 비교표」. 방당 급여 = 그달 급여 ÷ 청소한 방(자기 기록이 있는 방만 1개, 문서 45 C5). 평균에서 기준(기본 25%) 넘게 벗어난 사람은
 * 「확인할 사람」(3줄까지 + 「N명 더 · 신호 있는 사람만」) · 점 그래프 · 표 신호로. 벗어났다고 잘못은 아니다 — 확인할 사람을 고르는 신호.
 * 견습(같이 한 방을 반만 세서 튐) · 직원(청소 말고 일이 많음)은 기본으로 비교에서 뺀다.
 * docs/product/37-cleaning-shift-assignment.md 「4-4」
 */

type Shared = Dictionary["admin"]["shared"];

type Row = CompareComputedRow;

const DOT_FILL: Record<ChartTone, string> = { high: "#C5282E", in: "#7A52E6", low: "#D98A1F", out: "#FFFFFF" };

/** 「75.0」 → 「75」 · 「66.5」 그대로 — 끝의 .0 만 뗀다. */
const hoursText = (minutes: number) => (minutes / 60).toFixed(1).replace(/\.0$/, "");

export function AssignCompare({ rows, ym, threshold: initialThreshold, copy, locale, shared }: { rows: CompareRow[]; ym: string; threshold: number; copy: CleaningAssignCopy; locale: string; shared: Shared }) {
  const [exclude, setExclude] = useState(true);
  const [threshold, setThreshold] = useState(initialThreshold);
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [, startTransition] = useTransition();
  const { toast, showToast, dismiss } = useAdminToast();

  // 화면과 Excel · PDF 가 같은 숫자를 쓰도록 계산은 공용 모듈 하나(`computeCompare`).
  const data = useMemo(() => computeCompare(rows, exclude), [rows, exclude]);

  const flagged = flaggedRows(data.rows, threshold);
  const checks = flagged.slice(0, 3);
  const table = onlyFlagged ? flagged : data.rows;

  // 점 그래프 — 가로 청소한 방 · 세로 급여. 자리 계산은 순수 모듈(`layoutCompareChart`).
  const avgLabel = fill(copy.chartAvg, { v: yen(data.avg) });
  const chart = useMemo(() => {
    const tone = (row: Row): ChartTone => (row.excluded ? "out" : row.dev !== null && row.dev > threshold ? "high" : row.dev !== null && row.dev < -threshold ? "low" : "in");
    const points = data.rows.filter((row) => row.cleaned > 0).map((row) => ({ dev: row.dev, key: row.userId, name: row.name, pay: row.pay, rooms: row.cleaned, tone: tone(row) }));
    return layoutCompareChart(points, data.avg, { avgLabel, width: 460 });
  }, [data, threshold, avgLabel]);

  const signal = (row: Row) => {
    if (row.excluded === "trainee") return { className: "sig", text: copy.sigTrainee };
    if (row.excluded === "staff") return { className: "sig", text: copy.sigStaff };
    if (row.dev === null) return { className: "sig", text: "—" };
    if (row.dev > threshold) return { className: "sig is-hi", text: devText(row.dev), word: copy.diffHigh };
    if (row.dev < -threshold) return { className: "sig is-lo", text: devText(row.dev), word: copy.diffLow };
    return { className: "sig", text: devText(row.dev) };
  };

  const thresholdPicker = (
    <div className="cas-thr">
      <AdmDropdown
        size="sm"
        value={String(threshold)}
        ariaLabel={fill(copy.flagged, { n: threshold })}
        onChange={(value) => {
          const next = Number(value);
          setThreshold(next);
          startTransition(async () => {
            await saveFlagThreshold({ threshold: next });
          });
        }}
        options={FLAG_THRESHOLD_OPTIONS.map((n) => ({ label: fill(copy.flagged, { n }), value: String(n) }))}
      />
    </div>
  );

  return (
    <div className="cas">
      <div className="cas-bar">
        <Link className="cas-btn is-ghost" href="/admin/cleaning-assign">
          {copy.settingsBack}
        </Link>
        <AdminMonthPicker
          ym={ym}
          localeTag={locale}
          basePath="/admin/cleaning-assign/compare"
          labels={{
            nextMonth: shared.dateNextMonth,
            nextYear: shared.dateNextYear,
            open: shared.dateSelect,
            prevMonth: shared.datePrevMonth,
            prevYear: shared.datePrevYear,
            thisMonth: shared.dateThisMonth,
          }}
        />
        <label className="cas-check">
          <input type="checkbox" checked={exclude} onChange={(event) => setExclude(event.target.checked)} />
          {copy.excludeToggle}
        </label>
        {rows.length > 0 ? thresholdPicker : null}
        <span className="cas-sp" />
        <AdminExportButtons
          onExportXls={() => exportCompareWorkbook({ exclude, threshold, ym })}
          onExportPdf={() => exportCompareReport({ exclude, threshold, ym })}
          disabled={rows.length === 0}
          onToast={showToast}
          labels={shared}
        />
      </div>

      {rows.length === 0 ? (
        <p className="cas-empty">{copy.compareEmpty}</p>
      ) : (
        <>
          <div className="cas-cmp-top">
            <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
              <div className="cas-cmp-nums">
                <div>
                  <span>{copy.avgPerRoom}</span>
                  <b>{yen(data.avg)}</b>
                </div>
                <div>
                  <span>{copy.avgMinutes}</span>
                  <b>
                    {data.avgMinutes}
                    <small style={{ fontSize: 13, fontWeight: 500, color: "#6b6878", marginLeft: 2 }}>{copy.minutesUnit}</small>
                  </b>
                </div>
                <div>
                  <span>{copy.offCount}</span>
                  <b>
                    {flagged.length}
                    <small style={{ fontSize: 13, fontWeight: 500, color: "#6b6878", marginLeft: 2 }}>{copy.unitPerson}</small>
                  </b>
                </div>
              </div>
              <section aria-label={copy.checkTitle} style={{ display: "flex", flexDirection: "column" }}>
                <div className="cas-h">
                  <h2>{copy.checkTitle}</h2>
                </div>
                {checks.length === 0 ? <p className="cas-empty">{copy.checkNone}</p> : null}
                {checks.map((row) => (
                  <div key={row.userId} className="cas-check-row">
                    <b>{row.name}</b>
                    <span>
                      {fill(copy.checkLine, { pay: yen(row.pay), rooms: row.cleaned })}
                      {" · "}
                      <span className={(row.dev ?? 0) > 0 ? "is-hi" : "is-lo"}>{fill(copy.checkPer, { dev: devText(row.dev ?? 0), per: yen(row.perRoom ?? 0) })}</span>
                      {" · "}
                      {fill(copy.checkMinutes, { min: row.perMinutes ?? 0 })}
                    </span>
                    <Link className="cas-link" href={`/admin/attendance/staff/${row.userId}?ym=${ym}`}>
                      {copy.attendanceLink}
                      <span aria-hidden="true"> ›</span>
                    </Link>
                  </div>
                ))}
                {flagged.length > 3 ? (
                  <button type="button" className="cas-more" onClick={() => setOnlyFlagged(true)}>
                    {fill(copy.checkMore, { n: flagged.length - 3 })}
                  </button>
                ) : null}
                <p className="cas-hint" style={{ marginTop: 10 }}>
                  {copy.readGuide}
                </p>
              </section>
            </div>

            <figure className="cas-fig">
              <figcaption>{copy.chartCaption}</figcaption>
              <svg role="img" aria-label={copy.chartCaption} className="cas-chart" width={chart.width} height={chart.height} viewBox={`0 0 ${chart.width} ${chart.height}`}>
                {chart.yTicks.map((tick) => (
                  <g key={tick.value}>
                    <line x1={chart.x0} x2={chart.right} y1={tick.y} y2={tick.y} stroke="#EEEDF2" />
                    <text x={chart.x0 - 8} y={tick.y + 4} fontSize="11" fill="#6B6878" textAnchor="end">
                      {yen(tick.value)}
                    </text>
                  </g>
                ))}
                <line x1={chart.x0} x2={chart.right} y1={chart.y0} y2={chart.y0} stroke="#D8D6DF" />
                {chart.xTicks.map((tick) => (
                  <text key={tick.value} x={tick.x} y={chart.y0 + 18} fontSize="11" fill="#6B6878" textAnchor="middle">
                    {tick.value}
                  </text>
                ))}
                <text x={chart.right} y={chart.y0 + 36} fontSize="11" fill="#6B6878" textAnchor="end">
                  {`${copy.chartX} →`}
                </text>
                <text x={chart.x0 - 8} y={chart.top - 10} fontSize="11" fill="#6B6878" textAnchor="end">
                  {copy.chartY}
                </text>
                {chart.avgLine ? (
                  <>
                    <line x1={chart.avgLine.x1} y1={chart.avgLine.y1} x2={chart.avgLine.x2} y2={chart.avgLine.y2} stroke="#A896EA" strokeWidth="1.5" strokeDasharray="4 4" />
                    <text x={chart.avgLine.labelX} y={chart.avgLine.labelY} fontSize="11" fill="#5B3FC4" className="cas-chart__halo">
                      {avgLabel}
                    </text>
                  </>
                ) : null}
                {chart.dots.map((dot) => (
                  <circle key={dot.key} cx={dot.cx} cy={dot.cy} r={dot.r} fill={DOT_FILL[dot.tone]} stroke={dot.tone === "out" ? "#A8A5B3" : "#FFFFFF"} strokeWidth="2">
                    <title>{`${dot.name} · ${fill(copy.checkLine, { pay: yen(dot.pay), rooms: dot.rooms })}`}</title>
                  </circle>
                ))}
                {chart.labels.map((label) => (
                  <g key={label.key} aria-hidden="true">
                    {label.leader ? <line x1={label.leader.x1} y1={label.leader.y1} x2={label.leader.x2} y2={label.leader.y2} stroke="#C9C6D3" /> : null}
                    <text x={label.x} y={label.y} fontSize="12" fill="#1D1B24" textAnchor={label.anchor} className="cas-chart__halo">
                      {label.name} <tspan fill="#6B6878">{label.pct}</tspan>
                    </text>
                  </g>
                ))}
              </svg>
              <div className="cas-legend" style={{ paddingLeft: chart.x0 }}>
                {(
                  [
                    ["high", copy.legHigh],
                    ["low", copy.legLow],
                    ["in", copy.legIn],
                    ["out", copy.legOut],
                  ] as const
                ).map(([tone, text]) => (
                  <span key={tone}>
                    <i className={`is-${tone}`} aria-hidden="true" />
                    {text}
                  </span>
                ))}
              </div>
            </figure>
          </div>

          <div className="cas-seg is-sm" role="group" aria-label={copy.compareTitle}>
            {(
              [
                [false, copy.showAll, data.rows.length],
                [true, copy.showFlagged, flagged.length],
              ] as const
            ).map(([value, text, n]) => (
              <button key={text} type="button" aria-pressed={onlyFlagged === value} className={onlyFlagged === value ? "on" : ""} onClick={() => setOnlyFlagged(value)}>
                {text}
                <span>{n}</span>
              </button>
            ))}
          </div>
          <div className="cas-table" role="table" aria-label={copy.compareTitle}>
            <div className="cas-crow is-head" role="row">
              <span>{copy.colName}</span>
              <span>{copy.colDays}</span>
              <span className="r">{copy.colAssigned}</span>
              <span className="r">{copy.colCleaned}</span>
              <span className="r">{copy.colHours}</span>
              <span className="r">{copy.colPay}</span>
              <span className="r">{copy.colPerRoom} ↓</span>
              <span className="r">{copy.colPerMinutes}</span>
              <span>{copy.colDiff}</span>
            </div>
            {table.map((row) => {
              const sig = signal(row);
              return (
                <div key={row.userId} className={`cas-crow${row.excluded ? " is-dim" : ""}`} role="row">
                  <span style={{ fontSize: 15, fontWeight: 600 }}>{row.name}</span>
                  <span>{fill(copy.daysUnit, { n: row.days })}</span>
                  <span className="r">{row.assigned}</span>
                  <span className="r">{row.cleaned}</span>
                  <span className="r">{fill(copy.hoursUnit, { n: hoursText(row.paidMinutes) })}</span>
                  <span className="r">{yen(row.pay)}</span>
                  <span className="r cas-per">{row.perRoom === null ? "—" : yen(row.perRoom)}</span>
                  <span className="r">{row.perMinutes === null ? "—" : `${row.perMinutes}${copy.minutesUnit}`}</span>
                  <span className={sig.className}>
                    {sig.text}
                    {sig.word ? <small>{sig.word}</small> : null}
                  </span>
                </div>
              );
            })}
          </div>
        </>
      )}
      {toast ? <AdminToast message={toast.message} onDismiss={dismiss} /> : null}
    </div>
  );
}
