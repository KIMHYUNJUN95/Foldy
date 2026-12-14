"use client";

import { useState } from "react";
import type { OpsConsoleCopy } from "@/components/ops/ops-shell";

export type OpsJobRow = { kind: string; name: string; total: number; failed: number; pending: number; lastRun: string };

/** 작업 대기열 표 — 「실패 기록 보기」는 실패가 있던 작업만 남긴다(같은 단추로 다시 전체). */
export function OpsJobsTable({ copy, rows }: { copy: OpsConsoleCopy; rows: OpsJobRow[] }) {
  const [failuresOnly, setFailuresOnly] = useState(false);
  const visible = failuresOnly ? rows.filter((row) => row.failed > 0) : rows;
  return (
    <>
      <div className="opc__bar">
        <h2 className="opc__h2">{copy.jobsTitle}</h2>
        <span className="opc__bar-gap" />
        <button aria-pressed={failuresOnly} className="btn btn--ghost btn--sm" onClick={() => setFailuresOnly((v) => !v)} type="button">
          {failuresOnly ? copy.showAllJobs : copy.showFailures}
        </button>
      </div>
      {visible.length === 0 ? (
        <p className="opc__note">{copy.noFailures}</p>
      ) : (
        <table className="qtbl qtbl--static">
          <thead>
            <tr>
              <th>{copy.colJob}</th>
              <th className="num">{copy.colRuns}</th>
              <th className="num">{copy.colFailed}</th>
              <th className="num">{copy.colPending}</th>
              <th>{copy.colLastRun}</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={row.kind}>
                <td className="opc__strong">{row.name}</td>
                <td className="num">{row.total}</td>
                <td className="num">{row.failed > 0 ? <span className="pill pill--danger">{row.failed}</span> : 0}</td>
                <td className="num">{row.pending}</td>
                <td className="muted">{row.lastRun}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
