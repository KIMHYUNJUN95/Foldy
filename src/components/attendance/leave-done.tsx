import Link from "next/link";
import "./leave.css";
import type { LeaveRequestView } from "@/lib/annual-leave-requests-server";
import {
  formatLeaveDays,
  formatLeaveRange,
  formatLeaveSubmittedAt,
  type LeaveDoneLang,
} from "@/lib/annual-leave-done-format";
import type { Dictionary } from "@/lib/i18n";

// 신청 완료 — 접수 · 승인 대기 · 확정 3단계. 승인은 승인자(부사장 · 대표) 중 한 명이면 되고 이 화면의 신청은 항상 방금 requested 상태라
// 현재 단계는 「승인 대기」로 고정한다.

type LeaveCopy = Dictionary["leave"];
type LeaveType = "annual" | "paid" | "special" | "other";

function typeLabel(t: LeaveType, c: LeaveCopy): string {
  return t === "annual" ? c.typeAnnual : t === "paid" ? c.typePaid : t === "special" ? c.typeSpecial : c.typeOther;
}

export function LeaveDone({
  copy: c,
  lang,
  request,
}: {
  copy: LeaveCopy;
  lang: LeaveDoneLang;
  request: LeaveRequestView;
}) {
  const requestNo = `LV-${request.id.slice(0, 8).toUpperCase()}`;
  const submittedAt = formatLeaveSubmittedAt(request.submittedAt ?? request.createdAt, lang);

  return (
    <div className="lv">
      <div className="lvd">
        <div className="lvd-l">
          <div className="lvd-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
          </div>
          <h1>{c.doneT}</h1>
          <p className="lvd-sub">{c.doneS}</p>
          <div className="lvd-rows">
            <div className="lvd-row">
              <span>{c.rType}</span>
              <b>{typeLabel(request.leaveType, c)}</b>
            </div>
            <div className="lvd-row">
              <span>{c.rPeriod}</span>
              <b>{formatLeaveRange(request.startDate, request.endDate, lang)}</b>
            </div>
            <div className="lvd-row">
              <span>{c.rDays}</span>
              <b>{formatLeaveDays(request.daysCount, c.dayOne, c.dayMany)}</b>
            </div>
            <div className="lvd-row">
              <span>{c.fEmg}</span>
              <b>{request.emergencyContact}</b>
            </div>
            <div className="lvd-row">
              <span>{c.rNo}</span>
              <b className="is-muted">{requestNo}</b>
            </div>
          </div>
        </div>
        <div className="lvd-r">
          <div className="lvd-sec">{c.apTitle}</div>
          <ol className="lvd-steps">
            <li className="lvd-step is-done">
              <i className="lvd-dot" />
              <div>
                <b>{c.ap1}</b>
                <small>{submittedAt}</small>
              </div>
            </li>
            <li className="lvd-step is-now">
              <i className="lvd-dot" />
              <div>
                <b>
                  {c.ap2}
                  <span className="now">{c.nowStep}</span>
                </b>
                <small>{c.ap2s}</small>
              </div>
            </li>
            <li className="lvd-step is-later">
              <i className="lvd-dot" />
              <div>
                <b>{c.ap3}</b>
                <small>{c.ap3s}</small>
              </div>
            </li>
          </ol>
          <div className="lvd-acts">
            <Link className="lvd-btn" href="/mobile/attendance/leave">
              {c.goHome}
            </Link>
            <Link className="lvd-btn is-pri" href="/mobile/attendance/leave/history">
              {c.goHist}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
