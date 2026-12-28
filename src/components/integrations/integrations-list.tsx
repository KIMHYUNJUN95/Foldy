import Link from "next/link";
import type { ReactNode } from "react";

import type { ServiceKey, ServiceListRow } from "./screen-display";
import { ServiceLogo, type IntegrationsCopy } from "./shared";
import { WebhookLogo } from "./webhook-logo";

/**
 * 설정 › 외부 서비스 연동 첫 목록 — 서비스마다 한 줄(PC 왼쪽 목록 · 모바일 첫 화면 공용). 서버 컴포넌트.
 * 묶음 두 개: 「알림 · 자동화」(Slack · 웹훅) · 「예약 · 가격」(Beds24). 쓸 수 없는 서비스는 줄을 두지 않는다.
 * 줄 끝 = 서비스 안에서 가장 급한 상태 한 칸(`list-status.ts`). 연결 안 됨이면 바꿀 권한이 있는 사람에게만 「연결하기」.
 * 채널마다의 설정은 서비스 안에서 한다 — 이 목록에는 채널 줄이 없다. 문서 56.
 */

export function IntegrationsList({
  copy,
  rows,
  selected = null,
}: {
  copy: IntegrationsCopy;
  rows: ServiceListRow[];
  /** 칠할 줄(PC 오른쪽 패널에 열린 서비스). 모바일은 SplitList 가 칠한다. */
  selected?: ServiceKey | null;
}) {
  const byKey = (key: ServiceKey) => rows.find((row) => row.key === key);
  const render = (key: ServiceKey) => {
    const row = byKey(key);
    if (!row) return null;
    return <ServiceRow key={key} row={row} copy={copy} on={selected === key} />;
  };

  return (
    <div className="itg-groups">
      <section className="itg-group" aria-labelledby="itg-group-alerts">
        <h2 id="itg-group-alerts">{copy.list.groupAlerts}</h2>
        <div className="itg-rows">
          {render("slack")}
          {render("webhook")}
        </div>
      </section>
      <section className="itg-group" aria-labelledby="itg-group-booking">
        <h2 id="itg-group-booking">{copy.groupBooking}</h2>
        <div className="itg-rows">{render("beds24")}</div>
      </section>
    </div>
  );
}

function ServiceRow({ row, copy, on }: { row: ServiceListRow; copy: IntegrationsCopy; on: boolean }) {
  if (!row.href) {
    // 누를 곳이 없으면 「연결하기」도 없다 — 상태 낱말만.
    return (
      <div className="itg-row is-off">
        <RowInner row={row.end === "connect" ? { ...row, end: "status" } : row} copy={copy} />
      </div>
    );
  }
  return (
    <Link className={`itg-row${on ? " on" : ""}`} href={row.href} aria-current={on ? "true" : undefined}>
      <RowInner row={row} copy={copy} />
    </Link>
  );
}

function RowInner({ row, copy }: { row: ServiceListRow; copy: IntegrationsCopy }) {
  return (
    <>
      {row.key === "webhook" ? <WebhookLogo kind="generic" /> : <ServiceLogo kind={row.key} />}
      <span className="itg-row__t">
        <b>{row.title}</b>
        <span>{row.hint}</span>
      </span>
      <RowEnd row={row} copy={copy} />
    </>
  );
}

function RowEnd({ row, copy }: { row: ServiceListRow; copy: IntegrationsCopy }): ReactNode {
  if (row.end === "connect") return <span className="itg-go">{copy.list.connect}</span>;
  const { status } = row;
  const label = status.kind === "attention" ? copy.list.attention.replace("{n}", String(status.count)) : copy.tone[status.tone];
  return <span className={`itg-tone is-${status.tone}`}>{label}</span>;
}
