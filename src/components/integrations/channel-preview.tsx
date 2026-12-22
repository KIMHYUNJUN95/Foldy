"use client";

import { useMemo } from "react";

import type { Locale } from "@/lib/i18n";
import { buildChannelMessagePreview } from "@/lib/notification-channels/message-preview";

import { previewHeadText } from "./display-rules";
import type { IntegrationsCopy } from "./shared";

/**
 * 알림 한 줄의 「미리보기」(0-I ①-b) — 그 채널에 실제로 나가는 모양을 Slack 메시지처럼 그린다(안쪽 값 · JSON 을 내지 않는다).
 * 내용은 서버와 같은 순수 함수(`buildChannelMessagePreview`)가 만든다 — 화면이 문구를 따로 짓지 않으므로 실제 발송과 어긋나지 않는다.
 * 값은 예시다(손님 · 예약 정보를 읽지 않는다).
 */

export const LANG_NAME: Record<Locale, string> = { ko: "한국어", ja: "日本語", en: "English" };

export function ChannelMessagePreview({
  copy,
  id,
  eventKey,
  eventTitle,
  channelName,
  locale,
  includeBookingDetails,
  currency,
  checked,
}: {
  copy: IntegrationsCopy;
  id: string;
  eventKey: string;
  eventTitle: string;
  channelName: string;
  /** 발송 언어 — 보는 사람 언어가 아니다. */
  locale: Locale;
  includeBookingDetails: boolean;
  currency: string;
  /** 체크하지 않은 알림도 미리 볼 수 있다 — 그때는 「체크하면 이렇게 발송됩니다」를 붙인다. */
  checked: boolean;
}) {
  const ch = copy.channels;
  const preview = useMemo(() => {
    try {
      return buildChannelMessagePreview({ currency, eventKey, includeBookingDetails, locale });
    } catch {
      return null;
    }
  }, [currency, eventKey, includeBookingDetails, locale]);

  return (
    <div aria-label={ch.previewRegion.replace("{name}", eventTitle)} className="itg-pv" id={id} role="region">
      <p className="itg-pv__h">{previewHeadText(ch.previewHead, channelName, LANG_NAME[locale])}</p>
      {!checked ? <p className="itg-pv__w">{ch.previewUnchecked}</p> : null}
      {preview ? (
        <div className="itg-slack">
          <span aria-hidden="true" className="itg-slack__av">
            {/* eslint-disable-next-line @next/next/no-img-element -- 작은 SVG, 이미지 최적화가 필요 없다 */}
            <img alt="" draggable={false} src="/brand/logo-mark.svg" suppressHydrationWarning />
          </span>
          <div className="itg-slack__m">
            <p className="itg-slack__who">
              <b>{ch.previewSender}</b>
              <i>{ch.previewAppBadge}</i>
            </p>
            <div className="itg-slack__b" lang={locale}>
              <p className="itg-slack__t">{preview.title}</p>
              {preview.rows.map((row, index) => (
                <p className="itg-slack__g" key={index}>
                  {row.map((cell) => (
                    <span key={cell.label}>
                      <b>{cell.label}</b>
                      {cell.value}
                    </span>
                  ))}
                </p>
              ))}
              {preview.lines.map((line) => (
                <p className="itg-slack__l" key={line}>
                  {line}
                </p>
              ))}
              {preview.context ? <p className="itg-slack__c">{preview.context}</p> : null}
              {/* 보기 값이라 실제 링크가 아니다 — 글만 그린다. */}
              {preview.linkLabel ? <p className="itg-slack__k">{preview.linkLabel}</p> : null}
            </div>
          </div>
        </div>
      ) : (
        <p className="itg-note">{ch.previewUnavailable}</p>
      )}
      <p className="itg-note">{ch.previewNote}</p>
    </div>
  );
}
