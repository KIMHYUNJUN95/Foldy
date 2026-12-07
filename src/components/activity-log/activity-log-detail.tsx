"use client";

import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { activityRowHref } from "@/config/activity-log-features";
import { isBackfilledActivity } from "@/lib/activity-log-model";
import type { ActivityLogRow } from "@/lib/activity-log-query";
import { tpl } from "@/lib/activity-log-ui";

import { actionText, actorText, changeParts, featureText, fullTime, targetText, type ActivityView } from "./activity-log-format";

const CHANGE_PAGE = 20;

/**
 * 로그 자세히 본문 — PC 오른쪽 패널 · 모바일 칸 · 시트가 같이 쓴다(겉 틀은 각자). 묶음이면 묶음 전체의 바뀐 칸을 보인다.
 * IP · 기기는 서버가 대표 · 개발자에게만 채워 보낸다(`redactActivityRow`) — 비어 있으면 칸 자체를 그리지 않는다.
 */
export function ActivityLogDetail({
  row,
  groupRows,
  view,
  surface,
  titleId,
}: {
  row: ActivityLogRow;
  /** 묶음의 모든 줄(묶음이 아니면 [row]). */
  groupRows: readonly ActivityLogRow[];
  view: ActivityView;
  surface: "admin" | "mobile";
  titleId?: string;
}) {
  const { d } = view;
  const changes = groupRows.flatMap((item) => item.changes ?? []);
  const [shown, setShown] = useState(CHANGE_PAGE);
  const href = activityRowHref(row, surface, { salesCalendar: view.salesCalendar });
  const failed = row.result === "failed";
  const hasNetwork = Boolean(row.ip || row.user_agent);
  const backfilled = isBackfilledActivity(row.metadata);
  const visible = changes.slice(0, shown);
  const rest = changes.length - visible.length;

  return (
    <div className="alg-d">
      <h2 className="alg-d__title" id={titleId}>
        {actionText(row, d)}
        {groupRows.length > 1 ? ` · ${tpl(d.groupCount, { count: groupRows.length })}` : ""}
      </h2>
      <p className="alg-d__sub">
        {fullTime(row.created_at, view)} · {actorText(row, d)}
        {failed ? <span className="alg-d__fail"> · {d.results.failed}</span> : null}
        {backfilled ? <span className="alg-d__bf"> · {d.ui.backfilled}</span> : null}
      </p>

      <dl className="alg-d__kv alg-d__sec">
        <dt>{d.cols.feature}</dt>
        <dd>{featureText(row.feature, d)}</dd>
        <dt>{d.cols.target}</dt>
        <dd>{targetText(row, view)}</dd>
        <dt>{d.cols.result}</dt>
        <dd className={failed ? "alg-d__fail" : undefined}>{failed ? d.results.failed : d.results.succeeded}</dd>
        {failed && row.error_code ? (
          <>
            <dt>{d.ui.errorCode}</dt>
            <dd className="alg-d__mono">{row.error_code}</dd>
          </>
        ) : null}
      </dl>

      <section className="alg-d__sec">
        <h3>
          {d.ui.detailChanges}
          {changes.length > CHANGE_PAGE ? ` · ${tpl(d.ui.changesOf, { shown: visible.length, count: changes.length })}` : ""}
        </h3>
        {changes.length === 0 ? (
          <p className="alg-d__note">{d.noChanges}</p>
        ) : (
          <ul className="alg-d__chg">
            {visible.map((change, index) => {
              const parts = changeParts(change, view, row.feature);
              return (
                <li key={index}>
                  {parts.subject ? <span className="alg-d__subj">{parts.subject}</span> : null}
                  <span className="alg-d__vals">
                    <span className="alg-d__field">{parts.field}</span>
                    <span className="alg-d__before">
                      <span className="sr-only">{d.before} </span>
                      {parts.before}
                    </span>
                    <span aria-hidden="true" className="alg-arrow">
                      →
                    </span>
                    <span className="alg-d__after">
                      <span className="sr-only">{d.after} </span>
                      {parts.after}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {rest > 0 ? (
          <button className="alg-d__showmore" onClick={() => setShown((n) => n + CHANGE_PAGE)} type="button">
            {tpl(d.ui.showMore, { count: Math.min(rest, CHANGE_PAGE) })}
          </button>
        ) : null}
      </section>

      {href ? (
        <section className="alg-d__sec">
          <h3>{d.ui.detailRelated}</h3>
          <Link className="alg-d__link" href={href}>
            {d.related}
            <ArrowUpRight aria-hidden="true" />
          </Link>
        </section>
      ) : null}

      {hasNetwork ? (
        <section className="alg-d__sec">
          <h3>{d.ui.detailDevice}</h3>
          <dl className="alg-d__kv">
            {row.ip ? (
              <>
                <dt>{d.cols.ip}</dt>
                <dd className="alg-d__mono">{row.ip}</dd>
              </>
            ) : null}
            {row.user_agent ? (
              <>
                <dt>{d.cols.device}</dt>
                <dd className="alg-d__mono">{row.user_agent}</dd>
              </>
            ) : null}
          </dl>
          <p className="alg-d__note">{d.ui.networkNote}</p>
        </section>
      ) : null}

      <p className="alg-d__foot">{d.ui.immutableNote}</p>
    </div>
  );
}
