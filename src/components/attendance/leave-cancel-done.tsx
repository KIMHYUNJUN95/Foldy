import Link from "next/link";
import "./leave.css";
import { formatLeaveDays, formatLeaveRange, type LeaveDoneLang } from "@/lib/annual-leave-done-format";
import type { Dictionary } from "@/lib/i18n";

// 취소 완료 — 연차는 승인 때만 차감되고 취소는 requested 상태만 가능하므로 「복구」가 아니라 「그대로」라고 알린다.
// 기간 · 일수는 page.tsx 가 서버에서 다시 읽은 본인 신청 값.

type LeaveCopy = Dictionary["leave"];

export function LeaveCancelDone({
  copy: c,
  lang,
  startDate,
  endDate,
  days,
}: {
  copy: LeaveCopy;
  lang: LeaveDoneLang;
  startDate: string;
  endDate: string;
  days: number;
}) {
  return (
    <div className="lv">
      <div className="lvd">
        <div className="lvd-l">
          <div className="lvd-mark is-gray" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path d="M9 14L4 9l5-5" />
              <path d="M4 9h10.5a5.5 5.5 0 010 11H11" />
            </svg>
          </div>
          <h1>{c.cancelDoneT}</h1>
          <p className="lvd-sub">{c.cancelDoneS}</p>
        </div>
        <div className="lvd-r">
          <div className="lvd-rows">
            <div className="lvd-row">
              <span>{c.rPeriod}</span>
              <b>{formatLeaveRange(startDate, endDate, lang)}</b>
            </div>
            <div className="lvd-row">
              <span>{c.rDays}</span>
              <b>{formatLeaveDays(days, c.dayOne, c.dayMany)}</b>
            </div>
          </div>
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
