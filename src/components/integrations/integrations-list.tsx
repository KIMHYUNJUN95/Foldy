import Link from "next/link";
import type { ReactNode } from "react";

import type { Beds24IntegrationStatusView } from "@/actions/beds24-integration";
import {
  automationTargets,
  beds24Tone,
  isIntegrationRowSelected,
  rowTone,
  slackAutomationTone,
  slackTargetTone,
  slackWorkspaceTone,
  type IntegrationRowTone,
  type SlackRowFocus,
} from "@/lib/integrations/status-rules";
import type { SlackIntegrationStatusView } from "@/lib/slack/integration";

import type { ChannelDisplayTone } from "./display-rules";
import { ServiceLogo, ServiceVia, ToneLabel, type IntegrationsCopy } from "./shared";
import { channelListEmpty, type WebhookLogoKind } from "./webhook-display";
import { WebhookLogo, WebhookName } from "./webhook-logo";

/**
 * 설정 「연결」 목록(PMS 0-C-3) — PC 왼쪽 목록 · 모바일 첫 화면 공용. 서버 컴포넌트(상태 계산은 순수 규칙).
 * 묶음 두 개: 「알림 보내기」(Slack 업무일지 · 자동화 알림 · 운영 알림) · 「예약 · 가격」(Beds24 · PriceLabs 준비 중).
 * 줄마다 상태 점 + 낱말(문서 56 「상태 낱말」). PriceLabs 는 눌리지 않는 회색 줄.
 * 로고(문서 56 §14 1안): 줄 앞 28px 흰 로고 칸, 「알림 보내기」 제목 옆에 Slack 로고 · 이름 한 번 — 세 줄 설명엔 「Slack · 」 를 붙이지 않는다.
 * 「알림 채널」 묶음은 Slack 채널과 웹훅이 같이 있어 제목 옆 Slack 표시를 두지 않는다(0-I D) — 줄마다 자기 로고가 있다.
 * 한쪽 상태만 못 읽었으면(slackFailed · beds24Failed) 그쪽 줄만 「불러오지 못함」 — 「연결 안 됨」으로 잘못 보이지 않게.
 */

export type IntegrationItem = "slack" | "beds24";

/** 알림 채널 한 줄(0-I ①) — 이름 · 받는 알림 수 · 마지막 발송 · 상태. */
export type ChannelListRow = { id: string; name: string; count: number; lastSent: string | null; tone: ChannelDisplayTone };
export type ChannelListProps = {
  rows: ChannelListRow[];
  /** 채널 상세 주소의 앞부분 — 뒤에 채널 id 를 붙인다. */
  hrefBase: string;
  selectedId?: string | null;
  /** 「채널 선택 필요」 줄의 주소 뒤에 붙이는 값(`&change=1`) — 상세가 채널 고르기를 편 채로 열린다. 바꿀 권한이 없으면 주지 않는다. */
  needsChannelQuery?: string;
  /** 「채널 추가」 — PC 는 링크, 모바일은 시트를 여는 단추. 바꿀 권한이 없으면 null. */
  addSlot: ReactNode;
  failed: boolean;
  /** 웹훅 줄(0-I D) — Slack 채널 줄 아래에 같은 꼴로 그린다. 주소는 채널과 같은 `hrefBase` + id. 초안은 서버 쪽에서 이미 빠져 있다. */
  webhooks?: {
    /** 웹훅을 못 읽었다 — 줄 대신 「불러오지 못함」 한 줄을 그리고, 빈 상태는 그리지 않는다. */
    failed: boolean;
    rows: Array<{ id: string; name: string; logo: WebhookLogoKind; count: number; lastSent: string | null; stopped: boolean }>;
    copy: { name: string; loadFailed: string; connected: string; stopped: string; rowCount: string; rowCountNone: string; lastSent: string; neverSent: string };
  };
};

type Row = { key: string; item: IntegrationItem; kind: "slack" | "beds24"; title: string; hint: string; tone: IntegrationRowTone };

export function IntegrationsList({
  copy,
  slack,
  beds24,
  automationTargetNames,
  hrefFor,
  selected,
  focus = null,
  channels,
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
  /** 주면 「알림 보내기」 세 줄 대신 「알림 채널」 묶음을 그린다(0-I ①). Slack 연결 자체는 맨 아래 한 줄로 연다. */
  channels?: ChannelListProps;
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
      {channels ? (
        <section className="itg-group" aria-labelledby="itg-group-notify">
          <h2 id="itg-group-notify">
            {copy.channels.group}
          </h2>
          {channels.failed ? (
            <p className="itg-alert" role="status">
              {copy.channels.loadFailed}
            </p>
          ) : channelListEmpty({ channelRows: channels.rows.length, webhookRows: channels.webhooks?.rows.length ?? 0, webhooksFailed: channels.webhooks?.failed ?? false }) ? (
            <div className="itg-empty">
              <b>{copy.channels.empty}</b>
              <span>{copy.channels.emptyHint}</span>
            </div>
          ) : null}
          <div className="itg-rows">
            {channels.rows.map((row) => {
              const on = channels.selectedId === row.id;
              return (
                <Link className={`itg-row${on ? " on" : ""}`} href={`${channels.hrefBase}${row.id}${row.tone === "needs_channel" ? channels.needsChannelQuery ?? "" : ""}`} aria-current={on ? "true" : undefined} key={row.id}>
                  <ServiceLogo kind="slack" />
                  <span className="itg-row__t">
                    <b>{row.name}</b>
                    <span>
                      {row.count > 0 ? copy.channels.rowCount.replace("{n}", String(row.count)) : copy.channels.rowCountNone}
                      {" · "}
                      {row.lastSent ? copy.channels.lastSent.replace("{when}", row.lastSent) : copy.channels.neverSent}
                    </span>
                  </span>
                  <ToneLabel tone={row.tone} copy={copy} />
                </Link>
              );
            })}
            {channels.webhooks?.rows.map((row) => {
              const on = channels.selectedId === row.id;
              const wh = channels.webhooks!.copy;
              return (
                <Link className={`itg-row${on ? " on" : ""}`} href={`${channels.hrefBase}${row.id}`} aria-current={on ? "true" : undefined} key={row.id}>
                  <WebhookLogo kind={row.logo} />
                  <span className="itg-row__t">
                    <WebhookName kind={row.logo} name={row.name} />
                    <span>
                      {row.count > 0 ? wh.rowCount.replace("{n}", String(row.count)) : wh.rowCountNone}
                      {" · "}
                      {row.lastSent ? wh.lastSent.replace("{when}", row.lastSent) : wh.neverSent}
                    </span>
                  </span>
                  <span className={`itg-tone is-${row.stopped ? "failing" : "connected"}`}>{row.stopped ? wh.stopped : wh.connected}</span>
                </Link>
              );
            })}
            {channels.webhooks?.failed ? (
              <div className="itg-row is-off" role="status">
                <WebhookLogo kind="generic" />
                <span className="itg-row__t">
                  <b>{channels.webhooks.copy.name}</b>
                  <span>{channels.webhooks.copy.loadFailed}</span>
                </span>
                <ToneLabel tone="load_failed" copy={copy} />
              </div>
            ) : null}
            <ListRow
              row={{ key: "manage", item: "slack", kind: "slack", title: copy.channels.manageSlack, hint: copy.channels.manageSlackHint, tone: rowTone(slackFailed, () => slackWorkspaceTone(slackView)) }}
              copy={copy}
              href={hrefFor.slack}
              on={selected === "slack"}
            />
          </div>
          {channels.addSlot ? <div className="itg-actions itg-group__act">{channels.addSlot}</div> : null}
        </section>
      ) : (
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
      )}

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
