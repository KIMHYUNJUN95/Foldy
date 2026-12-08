import Link from "next/link";

import type { Beds24IntegrationStatusView } from "@/actions/beds24-integration";
import {
  automationTargets,
  beds24Tone,
  isIntegrationRowSelected,
  rowTone,
  slackAutomationTone,
  slackTargetTone,
  type IntegrationRowTone,
  type SlackRowFocus,
} from "@/lib/integrations/status-rules";
import type { SlackIntegrationStatusView } from "@/lib/slack/integration";

import { ServiceLogo, ServiceVia, ToneLabel, type IntegrationsCopy } from "./shared";

/**
 * 설정 「연결」 목록(PMS 0-C-3) — PC 왼쪽 목록 · 모바일 첫 화면 공용. 서버 컴포넌트(상태 계산은 순수 규칙).
 * 묶음 두 개: 「알림 보내기」(Slack 업무일지 · 자동화 알림 · 운영 알림) · 「예약 · 가격」(Beds24 · PriceLabs 준비 중).
 * 줄마다 상태 점 + 낱말(문서 56 「상태 낱말」). PriceLabs 는 눌리지 않는 회색 줄.
 * 로고(문서 56 §14 1안): 줄 앞 28px 흰 로고 칸, 「알림 보내기」 제목 옆에 Slack 로고 · 이름 한 번 — 세 줄 설명엔 「Slack · 」 를 붙이지 않는다.
 * 한쪽 상태만 못 읽었으면(slackFailed · beds24Failed) 그쪽 줄만 「불러오지 못함」 — 「연결 안 됨」으로 잘못 보이지 않게.
 */

export type IntegrationItem = "slack" | "beds24";

type Row = { key: string; item: IntegrationItem; kind: "slack" | "beds24"; title: string; hint: string; tone: IntegrationRowTone };

export function IntegrationsList({
  copy,
  slack,
  beds24,
  automationTargetNames,
  hrefFor,
  selected,
  focus = null,
  slackFailed = false,
  beds24Failed = false,
}: {
  copy: IntegrationsCopy;
  slack: SlackIntegrationStatusView | null;
  beds24: Beds24IntegrationStatusView | null;
  slackFailed?: boolean;
  beds24Failed?: boolean;
  automationTargetNames: string[];
  /** 줄 → 주소(PC `?item=` · 모바일 하위 경로). 문자열 지도로 받는다(서버 → 클라이언트 경계 없음). */
  hrefFor: Record<IntegrationItem, string>;
  selected?: IntegrationItem | null;
  /** Slack 세 줄 중 누른 줄(`?focus=`) — 이 줄만 칠한다. 없으면 Slack 줄은 칠하지 않는다. */
  focus?: SlackRowFocus | null;
}) {
  const slackView = slack ?? { connection: null, targets: [], webhooks: [] };
  const autoTargets = automationTargets(slackView, automationTargetNames);
  const notifyRows: Row[] = [
    { key: "daily", item: "slack", kind: "slack", title: copy.slackDaily, hint: copy.slackDailyHint, tone: rowTone(slackFailed, () => slackTargetTone(slackView, "daily_report")) },
    { key: "automation", item: "slack", kind: "slack", title: copy.slackAutomation, hint: copy.slackAutomationHint, tone: rowTone(slackFailed, () => slackAutomationTone(slackView, autoTargets)) },
    { key: "ops", item: "slack", kind: "slack", title: copy.slackOps, hint: copy.slackOpsHint, tone: rowTone(slackFailed, () => slackTargetTone(slackView, "ops_alert")) },
  ];
  const bookingTone = rowTone(beds24Failed, () => beds24Tone(beds24?.connections ?? []));

  return (
    <div className="itg-groups">
      <section className="itg-group" aria-labelledby="itg-group-notify">
        <h2 id="itg-group-notify">
          {copy.groupNotify}
          {" "}
          <ServiceVia kind="slack" name={copy.slackName} />
        </h2>
        <div className="itg-rows">
          {notifyRows.map((row) => (
            <ListRow key={row.key} row={row} copy={copy} href={slackRowHref(hrefFor.slack, row.key)} on={isIntegrationRowSelected(row, selected, focus)} />
          ))}
        </div>
      </section>

      <section className="itg-group" aria-labelledby="itg-group-booking">
        <h2 id="itg-group-booking">{copy.groupBooking}</h2>
        <div className="itg-rows">
          <ListRow
            row={{ key: "beds24", item: "beds24", kind: "beds24", title: copy.beds24Name, hint: copy.beds24Hint, tone: bookingTone }}
            copy={copy}
            href={hrefFor.beds24}
            on={isIntegrationRowSelected({ key: "beds24", item: "beds24" }, selected, focus)}
          />
          <div className="itg-row is-off" aria-disabled="true">
            <ServiceLogo kind="pricelabs" />
            <span className="itg-row__t">
              <b>{copy.pricelabsName}</b>
              <span>{copy.pricelabsHint}</span>
            </span>
            <span className="itg-soon">{copy.soon}</span>
          </div>
        </div>
      </section>
    </div>
  );
}

/** Slack 줄마다 자기 주소 — 기본 주소에 `focus=<줄 key>` 를 붙인다(`?` 가 이미 있으면 `&`). */
function slackRowHref(base: string, key: string) {
  return `${base}${base.includes("?") ? "&" : "?"}focus=${key}`;
}

function ListRow({ row, copy, href, on }: { row: Row; copy: IntegrationsCopy; href: string; on: boolean }) {
  return (
    <Link className={`itg-row${on ? " on" : ""}`} href={href} aria-current={on ? "true" : undefined}>
      <ServiceLogo kind={row.kind} />
      <span className="itg-row__t">
        <b>{row.title}</b>
        <span>{row.hint}</span>
      </span>
      <ToneLabel tone={row.tone} copy={copy} />
    </Link>
  );
}
