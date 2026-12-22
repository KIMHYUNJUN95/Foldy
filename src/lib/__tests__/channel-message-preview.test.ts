import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { getDictionary, type Locale } from "@/lib/i18n";
import {
  RESERVATION_ALERT_EVENTS,
  buildChannelMessagePreview,
  channelDateLabel,
  channelPreviewSample,
  formatChannelAmount,
  isReservationAlertEvent,
} from "@/lib/notification-channels/message-preview";
import { channelEligibleEntries, pickChannelSampleEvent, reservationAlertKind } from "@/lib/notification-channels/model";
import { CHANNEL_PREVIEW_COPY } from "@/lib/notification-channels/preview-copy";
import { channelEventTitle } from "@/lib/notifications/slack-sender";

/**
 * 0-I ①-b 알림 채널 글 모양 — 카드 / 짧은 글 고르기 · 날짜(보내는 언어) · 금액(회사 통화) · 시험 발송 표시 · 보기 사건 고르기.
 * 화면 미리보기 · 시험 발송 · 실제 보내기가 같은 모양(`ChannelMessagePreview`)을 쓴다.
 */

const LOCALES: Locale[] = ["ko", "ja", "en"];
const ALERTS = ["reservation.cancelled", "reservation.same_day_cancel", "reservation.same_day_new"];
const base = { currency: "JPY", includeBookingDetails: true, locale: "ko" as Locale };

describe("카드 / 짧은 글 고르기", () => {
  it("예약 알림 = 취소 · 당일 취소 · 당일 새 예약 셋뿐", () => {
    expect([...RESERVATION_ALERT_EVENTS].sort()).toEqual([...ALERTS].sort());
    expect(isReservationAlertEvent("reservation.new")).toBe(false);
    expect(reservationAlertKind("reservation.cancelled")).toBe("cancel");
    expect(reservationAlertKind("reservation.same_day_cancel")).toBe("cancel");
    expect(reservationAlertKind("reservation.same_day_new")).toBe("same_day");
  });

  it.each(ALERTS)("「예약 정보 포함」 켬 + %s → 카드(손님 이름 · 금액 · 예약 번호)", (eventKey) => {
    const preview = buildChannelMessagePreview({ ...base, eventKey });
    expect(preview.kind).toBe("card");
    expect(preview.lines).toEqual([]);
    expect(preview.context).toContain("샘플 손님");
    expect(preview.context).toContain("HMSAMPLE01");
    expect(JSON.stringify(preview.rows)).toContain("24,000");
    expect(preview.testNote).toBeNull();
  });

  it.each(ALERTS)("「예약 정보 포함」 끔 + %s → 짧은 글 — 손님 이름 · 금액 · 예약 번호 없음", (eventKey) => {
    const preview = buildChannelMessagePreview({ ...base, eventKey, includeBookingDetails: false });
    expect(preview.kind).toBe("text");
    expect(preview.rows).toEqual([]);
    expect(preview.context).toBeNull();
    expect(preview.lines).toEqual(["샘플 숙소 101 · 12월 24일(목)"]);
    for (const hidden of ["샘플 손님", "HMSAMPLE01", "24,000"]) expect(JSON.stringify(preview)).not.toContain(hidden);
  });

  it("켜 있어도 예약 알림이 아닌 사건은 짧은 글", () => {
    for (const entry of channelEligibleEntries().filter((e) => !ALERTS.includes(e.key))) {
      expect(buildChannelMessagePreview({ ...base, eventKey: entry.key }).kind, entry.key).toBe("text");
    }
  });

  it("사건이 없거나 모르는 사건 → 일반 제목만(안쪽 키를 내지 않는다)", () => {
    for (const eventKey of [null, "zzz.unknown"]) {
      const preview = buildChannelMessagePreview({ ...base, eventKey });
      expect(preview).toMatchObject({ kind: "text", lines: [], title: getDictionary("ko").notificationSlack.fallbackTitle });
      expect(JSON.stringify(preview)).not.toContain("zzz");
    }
  });

  it("전화번호 · 메시지 내용 칸은 어느 모양에도 없다", () => {
    for (const eventKey of ALERTS) {
      const labels = buildChannelMessagePreview({ ...base, eventKey }).rows.flat().map((cell) => cell.label);
      const a = getDictionary("ko").automationMessages.alert;
      expect(labels.every((label) => [a.fieldRoom, a.fieldChannel, a.fieldStay, a.fieldAmount, a.fieldCancelAmount, a.fieldGuests].includes(label))).toBe(true);
    }
  });
});

describe("날짜 — 보내는 언어", () => {
  it("ko · ja · en", () => {
    expect(channelDateLabel("2026-12-24", "ko")).toBe("12월 24일(목)");
    expect(channelDateLabel("2026-12-24", "ja")).toBe("12月24日(木)");
    expect(channelDateLabel("2026-12-24", "en")).toBe("Thu, Dec 24");
  });

  it("오늘과 연도가 다르면 연도를 붙인다 · 같으면 뺀다", () => {
    expect(channelDateLabel("2027-01-03", "ko", "2026-12-22")).toBe("2027년 1월 3일(일)");
    expect(channelDateLabel("2027-01-03", "ja", "2026-12-22")).toBe("2027年1月3日(日)");
    expect(channelDateLabel("2027-01-03", "en", "2026-12-22")).toBe("Sun, Jan 3, 2027");
    expect(channelDateLabel("2026-12-24", "ko", "2026-12-22")).toBe("12월 24일(목)");
  });

  it("달력 날짜 그대로 — 실행 환경 시간대에 밀리지 않는다 · 모양이 다르면 받은 글 그대로", () => {
    expect(channelDateLabel("2026-01-01", "en")).toBe("Thu, Jan 1");
    expect(channelDateLabel("soon", "ko")).toBe("soon");
  });

  it("짧은 글 미리보기의 날짜가 언어를 따른다", () => {
    const line = (locale: Locale) => buildChannelMessagePreview({ ...base, eventKey: "reservation.cancelled", includeBookingDetails: false, locale }).lines[0];
    expect(line("ja")).toBe("サンプル宿 101 · 12月24日(木)");
    expect(line("en")).toBe("Sample Stay 101 · Thu, Dec 24");
  });
});

describe("금액 — 회사 통화", () => {
  const yen = String.fromCharCode(0xa5);
  it("통화의 소수 자릿수 · 기호를 따른다", () => {
    expect(formatChannelAmount(449_550, "JPY")).toBe(`${yen}449,550`);
    expect(formatChannelAmount(240, "USD")).toBe("$240.00");
    expect(formatChannelAmount(1234.5, "EUR")).toBe("€1,234.50");
    expect(formatChannelAmount(52_000, "KRW")).toBe("₩52,000");
  });

  it("이상한 통화 코드는 숫자 + 코드", () => {
    expect(formatChannelAmount(1200, "??")).toBe("1,200 ??");
  });

  it("카드 금액 칸 · 잠금화면 줄이 회사 통화로 — 보기 금액도 그 통화 자릿수에 맞춘다", () => {
    expect(channelPreviewSample("JPY", "ko").amount).toBe(24_000);
    expect(channelPreviewSample("USD", "ko").amount).toBe(240);
    const usd = buildChannelMessagePreview({ ...base, currency: "USD", eventKey: "reservation.same_day_new", locale: "en" });
    expect(JSON.stringify(usd.rows)).toContain("$240.00");
    expect(usd.lockScreenText.endsWith("$240.00")).toBe(true);
    expect(JSON.stringify(usd)).not.toContain(yen);
  });
});

describe("시험 발송 표시", () => {
  const NOTE = {
    ko: ["[테스트]", "테스트 발송입니다 · 실제 예약이 아닙니다"],
    ja: ["[テスト]", "テスト送信です · 実際の予約ではありません"],
    en: ["[Test]", "This is a test · not a real booking"],
  } as const;

  it.each(LOCALES)("%s: 제목 · 잠금화면 줄 앞에 표시 + 「실제 예약이 아닙니다」 줄 — 카드 · 짧은 글 모두", (locale) => {
    for (const includeBookingDetails of [true, false]) {
      const plain = buildChannelMessagePreview({ ...base, eventKey: "reservation.cancelled", includeBookingDetails, locale });
      const test = buildChannelMessagePreview({ ...base, eventKey: "reservation.cancelled", includeBookingDetails, locale, test: true });
      expect(test.title).toBe(`${NOTE[locale][0]} ${plain.title}`);
      expect(test.lockScreenText).toBe(`${NOTE[locale][0]} ${plain.lockScreenText}`);
      expect(test.testNote).toBe(NOTE[locale][1]);
      expect({ ...test, lockScreenText: "", testNote: null, title: "" }).toEqual({ ...plain, lockScreenText: "", testNote: null, title: "" });
    }
  });

  it("예약 사건이 아니면 「실제 알림이 아닙니다」", () => {
    expect(buildChannelMessagePreview({ ...base, eventKey: "cleaning.completed", test: true }).testNote).toBe("테스트 발송입니다 · 실제 알림이 아닙니다");
    expect(buildChannelMessagePreview({ ...base, eventKey: null, test: true }).testNote).toBe("테스트 발송입니다 · 실제 알림이 아닙니다");
  });
});

describe("시험 발송에 쓸 사건 고르기", () => {
  const order = ["cleaning.completed", "reservation.new", "reservation.same_day_new", "reservation.cancelled", "order.created"];
  it("켠 알림 중 화면 순서로 첫 예약 알림", () => {
    expect(pickChannelSampleEvent(["order.created", "reservation.cancelled", "reservation.same_day_new"], order)).toBe("reservation.same_day_new");
  });
  it("예약 알림이 없으면 화면 순서로 첫 알림", () => {
    expect(pickChannelSampleEvent(["order.created", "cleaning.completed"], order)).toBe("cleaning.completed");
    expect(pickChannelSampleEvent(["reservation.new"], order)).toBe("reservation.new");
  });
  it("켠 알림이 없으면 null", () => {
    expect(pickChannelSampleEvent([], order)).toBeNull();
  });
});

// 화면이 사전 전체를 싣지 않게 옮긴 작은 표 — 사전(원본)과 어긋나면 미리보기 · 시험 발송이 실제 글과 달라진다.
describe("미리보기 문구 표 = 사전", () => {
  it.each(LOCALES)("%s: 카드 문구 · 링크 글 · 일반 제목이 사전과 같다", (locale) => {
    const dictionary = getDictionary(locale);
    const copy = CHANNEL_PREVIEW_COPY[locale];
    const m = dictionary.automationMessages;
    expect(copy.card).toEqual({ alert: m.alert, dayFormat: m.dayFormat, mdFormat: m.mdFormat, weekdays: m.weekdays, ymdFormat: m.ymdFormat });
    expect(copy.fallbackTitle).toBe(dictionary.notificationSlack.fallbackTitle);
    expect(copy.openInDashboard).toBe(dictionary.notificationSlack.openInDashboard);
  });

  it.each(LOCALES)("%s: 시험 발송 표시 · 보기 값 이름이 사전과 같다", (locale) => {
    const slack = getDictionary(locale).notificationSlack;
    const copy = CHANNEL_PREVIEW_COPY[locale];
    expect(copy.test).toEqual({ bookingNote: slack.testBookingNote, note: slack.testNote, prefix: slack.testPrefix });
    expect(copy.sample).toEqual({ buildingName: slack.sampleBuilding, guestName: slack.sampleGuest });
    expect(channelPreviewSample("USD", locale)).toMatchObject({ buildingName: slack.sampleBuilding, guestName: slack.sampleGuest });
  });

  it.each(LOCALES)("%s: 채널로 갈 수 있는 사건의 제목이 빠짐없이 · 사전과 같다", (locale) => {
    const dictionary = getDictionary(locale);
    const expected = Object.fromEntries(channelEligibleEntries().map((entry) => [entry.key, channelEventTitle(dictionary, locale, entry.key)]));
    expect(Object.values(expected).every((title) => typeof title === "string" && title)).toBe(true);
    expect(CHANNEL_PREVIEW_COPY[locale].eventTitles).toEqual(expected);
  });
});
