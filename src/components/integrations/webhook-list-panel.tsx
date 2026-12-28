import { ChevronRight, Plus } from "lucide-react";
import type { ReactNode } from "react";

import type { WebhookHubData } from "./screen-display";
import { PaneSubLink, type IntegrationsCopy } from "./shared";
import { webhookBlockedNoteShown } from "./webhook-display";
import { WebhookLogo, WebhookName } from "./webhook-logo";

/**
 * 웹훅 목록(연동 목록 개편 ③) — 웹훅마다 한 줄(이름 · 서비스 로고 · 받는 알림 · 마지막 발송) → 기존 웹훅 상세.
 * PC 오른쪽 패널 · 모바일 화면 공용 서버 컴포넌트. 「웹훅 추가」 단추는 화면이 정해서 `addSlot` 으로 넘긴다(PC 주소 · 모바일 시트).
 * 막혔으면(한도 · 못 읽음) 같은 자리에 누를 수 없는 단추를 두고 아래에 까닭을 적는다.
 */
export function WebhookListPanel({
  copy,
  name,
  data,
  addSlot,
  blockedAddSlot,
}: {
  copy: IntegrationsCopy;
  /** 웹훅 서비스 이름(「웹훅」) — 웹훅 사전에서. */
  name: string;
  data: WebhookHubData;
  addSlot: ReactNode;
  /** 막혔을 때 기본 막힌 단추 대신 놓을 것 — 모바일은 같은 시트 단추를 막아서 넘긴다(열린 시트가 새로 고침에 내려가지 않게). */
  blockedAddSlot?: ReactNode;
}) {
  const hub = copy.webhookHub;
  return (
    <div className="itg-detail">
      <div className="itg-hd">
        <WebhookLogo kind="generic" size="head" />
        <div>
          <h2 data-large-title="">{name}</h2>
        </div>
      </div>
      <p className="itg-note">{hub.intro}</p>

      <section className="itg-hub" aria-labelledby="itg-webhook-list">
        <div className="itg-hub__hd">
          <h3 id="itg-webhook-list">{data.failed ? hub.listTitleBare : hub.listTitle.replace("{n}", String(data.rows.length))}</h3>
          {data.add === "open"
            ? addSlot
            : data.add === "blocked"
              ? (blockedAddSlot ?? (
                  <button aria-describedby={webhookBlockedNoteShown(data) ? "itg-webhook-blocked" : undefined} className="itg-btn is-sm" disabled type="button">
                    <Plus aria-hidden="true" />
                    {hub.add}
                  </button>
                ))
              : null}
        </div>
        {data.failed ? (
          // 못 읽었으면 막은 까닭도 같은 글이라 이 줄이 단추의 설명이 된다.
          <p className="itg-note" id={data.add === "blocked" ? "itg-webhook-blocked" : undefined}>
            {data.failedText}
          </p>
        ) : data.rows.length === 0 ? (
          <p className="itg-note">{hub.empty}</p>
        ) : null}
        {data.rows.map((row) => (
          <PaneSubLink className="itg-hub-row" href={row.href} key={row.id}>
            <span className="itg-row__t">
              <WebhookName kind={row.logo} name={row.name} />
              <span>{row.hint}</span>
            </span>
            {row.stopped ? <span className={`itg-tone is-${row.tone}`}>{data.stoppedLabel}</span> : null}
            <ChevronRight aria-hidden="true" />
          </PaneSubLink>
        ))}
        {data.add === "blocked" && !data.failed && data.blockedText ? (
          <p className="itg-note" id="itg-webhook-blocked">
            {data.blockedText}
          </p>
        ) : null}
      </section>
    </div>
  );
}
