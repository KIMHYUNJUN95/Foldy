/**
 * 알림 채널로 가는 글의 모양(0-I ①-b) — **순수하다**(DB · 시계 · 서버 전용 모듈 없음 · 사전 전체도 싣지 않는다 — 화면이 같이 쓴다).
 *
 * 실제 보내기(`slack-sender.ts`) · 시험 발송(`testSlackTarget`) · 설정 화면 미리보기가 같은 모양(`ChannelMessagePreview`)을 쓴다.
 * - 카드(`kind: "card"`) = 채널이 「예약 정보 포함」을 켰고 사건이 예약 알림(`RESERVATION_ALERT_EVENTS`)일 때.
 *   내용은 예전 취소 · 당일예약 카드 그대로 — `buildReservationAlertCard` 를 다시 쓴다(docs/product/36 「취소 · 당일예약 = Slack 카드」).
 * - 짧은 글(`kind: "text"`) = 그 밖의 모든 경우. 고정 제목 + 코드 라벨(건물 · 방 코드 · 날짜)뿐 — 손님 이름 · 금액 없음.
 * - 날짜는 보내는 언어로, 금액은 회사 통화로. 엔 · 도쿄를 박지 않는다.
 */
import { buildReservationAlertCard, type AlertCard } from "@/lib/automation/messages";
import type { AutomationReservation } from "@/lib/automation/reservation-fields";
import type { Locale } from "@/lib/i18n";
import { isReservationAlertEvent, reservationAlertKind } from "@/lib/notification-channels/model";
import { CHANNEL_PREVIEW_COPY } from "@/lib/notification-channels/preview-copy";
import { catalogEntry } from "@/lib/notifications/catalog";

export { RESERVATION_ALERT_EVENTS, isReservationAlertEvent } from "@/lib/notification-channels/model";

export type ChannelMessagePreview = {
  kind: "card" | "text";
  /** 굵은 맨 윗줄. 시험 발송이면 앞에 「[테스트]」. */
  title: string;
  /** 카드 본문 — 묶음마다 칸 1 ~ 2개(묶음 사이는 빈 줄, 칸마다 한 줄 「**라벨** 값」). 짧은 글이면 []. */
  rows: Array<Array<{ label: string; value: string }>>;
  /** 짧은 글의 제목 아래 줄. 카드면 []. */
  lines: string[];
  /** 카드의 작은 회색 줄(손님 이름 · 예약 번호 · 취소 시각). 짧은 글이면 null. */
  context: string | null;
  /** 링크 글(화면에 그리는 그대로). 실제 글에서는 기준 주소가 없으면 링크가 빠진다. */
  linkLabel: string | null;
  /** 시험 발송 표시 줄. 시험이 아니면 null. */
  testNote: string | null;
  /** 잠금화면 · 배너 알림 한 줄. */
  lockScreenText: string;
};

export type ChannelPreviewSample = {
  buildingName: string;
  roomLabel: string;
  guestName: string;
  /** 채널 예약 번호. */
  reservationNumber: string;
  channelName: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  amount: number;
};

const CARD_LINK_MARK = " ›";

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

const INTL_TAG: Record<Locale, string> = { ko: "ko-KR", ja: "ja-JP", en: "en-US" };

/**
 * 짧은 글의 날짜 — 「12월 24일(목)」 · 「12月24日(木)」 · 「Thu, Dec 24」(컨펌된 시안 모양 — 카드의 「12/24(목)」 과 다르다).
 * `today`(회사 시간대의 오늘)와 연도가 다르면 연도를 붙인다. 달력 날짜(YYYY-MM-DD)를 그대로 읽는다 — 시간대 계산 없음. 모양이 다르면 받은 글 그대로.
 */
export function channelDateLabel(dateKey: string, locale: Locale, today?: string | null): string {
  const match = DATE_KEY.exec(dateKey);
  if (!match) return dateKey;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const at = new Date(Date.UTC(y, m - 1, d));
  const withYear = !!today && today.slice(0, 4) !== match[1];
  if (locale === "en") {
    return new Intl.DateTimeFormat(INTL_TAG.en, {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
      weekday: "short",
      ...(withYear ? { year: "numeric" as const } : {}),
    }).format(at);
  }
  const weekday = new Intl.DateTimeFormat(INTL_TAG[locale], { timeZone: "UTC", weekday: "short" }).format(at);
  return locale === "ko" ? `${withYear ? `${y}년 ` : ""}${m}월 ${d}일(${weekday})` : `${withYear ? `${y}年` : ""}${m}月${d}日(${weekday})`;
}

/**
 * 금액 — 회사 통화 기호 + 그 통화의 소수 자릿수(0자리 통화는 정수 · 2자리 통화는 소수 둘째 자리). 자릿수 구분은 언어와 상관없이 같은 모양(예전 카드 그대로).
 * 통화 코드가 이상하면 숫자 + 코드.
 */
export function formatChannelAmount(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en", { currency, currencyDisplay: "narrowSymbol", style: "currency" }).format(amount);
  } catch {
    return `${Math.round(amount).toLocaleString("en")} ${currency}`.trim();
  }
}

/** 미리보기 · 시험 발송의 고정 보기 값 — 실제 건물 · 손님 · 예약이 아니다. 이름은 보내는 언어로, 금액은 그 통화의 소수 자릿수에 맞춘다. */
export function channelPreviewSample(currency: string, locale: Locale): ChannelPreviewSample {
  const names = CHANNEL_PREVIEW_COPY[locale].sample;
  let digits = 0;
  try {
    digits = new Intl.NumberFormat("en", { currency, style: "currency" }).resolvedOptions().maximumFractionDigits ?? 0;
  } catch {
    digits = 0;
  }
  return {
    amount: digits === 0 ? 24_000 : 240,
    buildingName: names.buildingName,
    channelName: "Airbnb",
    checkIn: "2026-12-24",
    checkOut: "2026-12-26",
    guestName: names.guestName,
    guests: 2,
    reservationNumber: "HMSAMPLE01",
    roomLabel: "101",
  };
}

/** 카드 → 공용 모양. */
export function alertCardPreview(card: AlertCard): ChannelMessagePreview {
  return {
    context: card.context,
    kind: "card",
    lines: [],
    linkLabel: card.link ? `${card.link.label}${CARD_LINK_MARK}` : null,
    lockScreenText: card.notify,
    rows: card.rows,
    testNote: null,
    title: card.header,
  };
}

/** 공용 모양(카드) → 카드. `url` 이 없으면 링크를 뺀다. */
export function previewAlertCard(preview: ChannelMessagePreview, url: string | null): AlertCard {
  const label = preview.linkLabel?.endsWith(CARD_LINK_MARK) ? preview.linkLabel.slice(0, -CARD_LINK_MARK.length) : preview.linkLabel;
  return {
    context: preview.context ?? "",
    header: preview.title,
    link: url && label ? { label, url } : null,
    notify: preview.lockScreenText,
    rows: preview.rows,
  };
}

/** 짧은 글 → 공용 모양. `lines` 의 빈 값은 뺀다. */
export function textMessagePreview(title: string, lines: ReadonlyArray<string | null | undefined>, linkLabel: string | null): ChannelMessagePreview {
  const kept = lines.filter((line): line is string => !!line);
  return {
    context: null,
    kind: "text",
    lines: kept,
    linkLabel,
    lockScreenText: kept.length > 0 ? `${title} · ${kept.flatMap((line) => line.split("\n")).join(" · ")}` : title,
    rows: [],
    testNote: null,
    title,
  };
}

/** 시험 발송 표시 — 제목 · 잠금화면 줄 앞에 「[테스트]」, 아래에 「실제 예약이 아닙니다」 줄. */
export function markTestMessage(preview: ChannelMessagePreview, locale: Locale, eventKey: string | null): ChannelMessagePreview {
  const copy = CHANNEL_PREVIEW_COPY[locale].test;
  return {
    ...preview,
    lockScreenText: `${copy.prefix} ${preview.lockScreenText}`,
    testNote: eventKey?.startsWith("reservation.") ? copy.bookingNote : copy.note,
    title: `${copy.prefix} ${preview.title}`,
  };
}

function sampleReservation(sample: ChannelPreviewSample): AutomationReservation {
  return {
    channelReservationId: sample.reservationNumber,
    checkIn: sample.checkIn,
    checkOut: sample.checkOut,
    guestName: sample.guestName,
    id: "",
    lastKnownAmount: sample.amount,
    propertyName: sample.buildingName,
    raw: { numAdult: sample.guests, price: sample.amount, referer: sample.channelName },
    roomLabel: sample.roomLabel,
    status: "",
    updatedAt: "",
  };
}

/**
 * 그 채널 설정으로 사건 하나가 어떤 글로 가는지 — 보기 값으로 만든다. 화면 미리보기와 시험 발송(`test: true`)이 같이 쓴다.
 * `eventKey` 가 null 이거나 모르는 사건이면 일반 제목만.
 */
export function buildChannelMessagePreview(input: {
  eventKey: string | null;
  locale: Locale;
  includeBookingDetails: boolean;
  /** 회사 통화 코드(ISO 4217). */
  currency: string;
  sample?: ChannelPreviewSample;
  /** 시험 발송 표시를 붙인다. */
  test?: boolean;
}): ChannelMessagePreview {
  const { eventKey, locale } = input;
  // 사전 전체를 싣지 않는다(화면이 이 함수를 부른다) — 사전에서 옮긴 작은 표. 실제 보내기는 사전을 쓰고, 시험이 두 값이 같은지 본다.
  const copy = CHANNEL_PREVIEW_COPY[locale];
  const sample = input.sample ?? channelPreviewSample(input.currency, locale);
  let preview: ChannelMessagePreview;
  if (eventKey && input.includeBookingDetails && isReservationAlertEvent(eventKey)) {
    preview = alertCardPreview(
      buildReservationAlertCard({
        copy: copy.card,
        formatAmount: (amount) => formatChannelAmount(amount, input.currency),
        kind: reservationAlertKind(eventKey),
        // 주소는 보기 값이다 — 링크 글만 쓰고 주소는 어디에도 내지 않는다.
        openUrl: "#",
        propertyLabel: sample.buildingName,
        reservation: sampleReservation(sample),
        roomLabel: sample.roomLabel,
      }),
    );
  } else {
    const title = (eventKey && copy.eventTitles[eventKey]) || copy.fallbackTitle;
    const place = eventKey && catalogEntry(eventKey)?.buildingScoped ? `${sample.buildingName} ${sample.roomLabel} · ${channelDateLabel(sample.checkIn, locale)}` : null;
    preview = textMessagePreview(title, [place], copy.openInDashboard);
  }
  return input.test ? markTestMessage(preview, locale, eventKey) : preview;
}
