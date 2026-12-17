/**
 * 손님 메시지함 표시 도움 — 순수(클라이언트 · 서버 어디서나). 시각은 **도쿄 시간대**로 그린다(CLAUDE.md 7).
 */

import type { Dictionary } from "@/lib/i18n";
import {
  STAFF_VIEW_LANGS,
  type InboxChannelFilter,
  type InboxConversationRow,
  type OutboxErrorKey,
  type StaffViewLang,
} from "@/lib/guest-messages/inbox-model";
import { liveRowState, liveWaitingMinutes } from "@/lib/guest-messages/inbox-model";
import { bookingStateCategory, isLongWait } from "@/lib/guest-messages/waiting";
import type { GuestChannelKey } from "@/lib/guest-messages/types";
import { tokyoDateOf } from "@/lib/tokyo-date";
import { messagePlainText } from "@/lib/guest-messages/message-body";
import type { InboxSearchHit, InboxSearchMatch } from "@/lib/guest-messages/inbox-search";

export type GmCopy = Dictionary["guestMessages"];

export const CHANNEL_DOT: Record<GuestChannelKey | "none", string> = {
  airbnb: "#FF385C",
  booking: "#003B95",
  expedia: "#8B8898",
  agoda: "#8B8898",
  vrbo: "#8B8898",
  direct: "#8B8898",
  other: "#8B8898",
  none: "#8B8898",
};

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));
}

export function durationLabel(minutes: number, copy: GmCopy): string {
  if (minutes < 60) return fill(copy.waitMinutes, { n: Math.max(0, minutes) });
  if (minutes < 24 * 60) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m === 0 ? fill(copy.waitHoursOnly, { h }) : fill(copy.waitHours, { h, m });
  }
  return fill(copy.waitDays, { d: Math.floor(minutes / (24 * 60)) });
}

export function channelName(channel: GuestChannelKey | null, copy: GmCopy): string {
  switch (channel) {
    case "airbnb":
      return copy.channelAirbnb;
    case "booking":
      return copy.channelBooking;
    case "expedia":
      return copy.channelExpedia;
    case "agoda":
      return copy.channelAgoda;
    case "vrbo":
      return copy.channelVrbo;
    case "direct":
      return copy.channelDirect;
    default:
      return copy.channelOther;
  }
}

/** 「번역해서 보기」 언어 고르기 — 원문 · 보는 사람 언어 먼저 · 나머지 둘. */
export function viewLangOptions(copy: GmCopy, locale: string): Array<{ value: StaffViewLang | null; label: string }> {
  const order = [...STAFF_VIEW_LANGS].sort((a, b) => (a === locale ? -1 : b === locale ? 1 : 0));
  return [
    { value: null, label: copy.translateViewOff },
    ...order.map((lang) => ({
      value: lang,
      label: fill(copy.translateViewIn, {
        lang: languageName(lang, locale) ?? lang,
      }),
    })),
  ];
}

/** 채널 필터 칸 이름 — Airbnb · Booking.com 은 상표라 그대로, 「모든 채널 · 직접 예약 · 그 밖」은 사전. */
export function channelFilterLabel(filter: InboxChannelFilter, copy: GmCopy): string {
  switch (filter) {
    case "airbnb":
      return copy.channelAirbnb;
    case "booking":
      return copy.channelBooking;
    case "direct":
      return copy.channelDirect;
    case "other":
      return copy.channelOtherFilter;
    default:
      return copy.channelAll;
  }
}

/** 예약 상태 한 마디 — 숙박 중 · 오늘 체크인은 도쿄 날짜로. */
export function bookingStateLabel(
  row: Pick<InboxConversationRow, "bookingStatus" | "checkInDate" | "checkOutDate">,
  copy: GmCopy,
  now: Date,
  long = false,
): string {
  const status = row.bookingStatus?.trim().toLowerCase() ?? "";
  if (status === "cancelled") return copy.statusCancelled;
  const category = bookingStateCategory(
    {
      booking_status: row.bookingStatus,
      check_in_date: row.checkInDate,
      check_out_date: row.checkOutDate,
    },
    now,
  );
  if (category === "inquiry") return long ? copy.statusInquiryLong : copy.statusInquiry;
  if (category === "request") return copy.statusRequest;
  if (category === "staying") {
    return row.checkInDate === tokyoDateOf(now.toISOString()) ? copy.statusCheckinToday : copy.statusStaying;
  }
  if (status === "new") return copy.statusNew;
  if (status === "confirmed") return copy.statusConfirmed;
  return copy.statusOther;
}

const TZ = "Asia/Tokyo";

function localeTag(locale: string): string {
  return locale === "ja" ? "ja-JP" : locale === "en" ? "en-US" : "ko-KR";
}

export function formatTime(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(localeTag(locale), {
    hour: "numeric",
    minute: "2-digit",
    timeZone: TZ,
  }).format(new Date(iso));
}

/** 「내일 9:00」 같은 다시 보일 시각 — 오늘이면 시각만, 그 밖은 월/일 + 시각. */
export function formatWhen(iso: string, locale: string, now: Date): string {
  const sameDay = tokyoDateOf(iso) === tokyoDateOf(now.toISOString());
  const options: Intl.DateTimeFormatOptions = sameDay
    ? { hour: "numeric", minute: "2-digit", timeZone: TZ }
    : {
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZone: TZ,
      };
  return new Intl.DateTimeFormat(localeTag(locale), options).format(new Date(iso));
}

export function formatDay(ymd: string, locale: string, now: Date, copy: GmCopy): string {
  const today = tokyoDateOf(now.toISOString());
  if (ymd === today) return copy.dayToday;
  const yesterday = tokyoDateOf(new Date(now.getTime() - 86_400_000).toISOString());
  if (ymd === yesterday) return copy.dayYesterday;
  return new Intl.DateTimeFormat(localeTag(locale), {
    month: "long",
    day: "numeric",
    weekday: "long",
    timeZone: "UTC",
  }).format(new Date(`${ymd}T00:00:00Z`));
}

/** 체크인–체크아웃 「11/20 (목) – 11/23 (일)」. 날짜 문자열이라 UTC 로 읽어 요일을 고정한다. */
export function formatStayRange(checkIn: string | null, checkOut: string | null, locale: string): string | null {
  if (!checkIn || !checkOut) return null;
  const fmt = new Intl.DateTimeFormat(localeTag(locale), {
    month: "numeric",
    day: "numeric",
    weekday: "short",
    timeZone: "UTC",
  });
  return `${fmt.format(new Date(`${checkIn}T00:00:00Z`))} – ${fmt.format(new Date(`${checkOut}T00:00:00Z`))}`;
}

/** 체크인 · 체크아웃을 따로(화면이 날짜 하나씩 끊기지 않게 묶는다). */
export function formatStayParts(checkIn: string | null, checkOut: string | null, locale: string): { from: string; to: string } | null {
  if (!checkIn || !checkOut) return null;
  const fmt = new Intl.DateTimeFormat(localeTag(locale), {
    month: "numeric",
    day: "numeric",
    weekday: "short",
    timeZone: "UTC",
  });
  return {
    from: fmt.format(new Date(`${checkIn}T00:00:00Z`)),
    to: fmt.format(new Date(`${checkOut}T00:00:00Z`)),
  };
}

export function formatShortRange(checkIn: string | null, checkOut: string | null): string | null {
  if (!checkIn || !checkOut) return null;
  const a = checkIn.slice(5).replace("-", "/");
  const b = checkOut.slice(5).replace("-", "/");
  return `${a}–${b}`;
}

export function languageName(code: string | null, locale: string): string | null {
  if (!code) return null;
  try {
    const display = new Intl.DisplayNames([localeTag(locale)], {
      type: "language",
    });
    return display.of(code === "zh-hant" ? "zh-Hant" : code) ?? code;
  } catch {
    return code;
  }
}

export function outboxErrorText(key: OutboxErrorKey, copy: GmCopy, channel: string): string {
  switch (key) {
    case "directBooking":
      return copy.errDirectBooking;
    case "unknownChannel":
      return copy.errUnknownChannel;
    case "rejected":
      return fill(copy.errRejected, { channel });
    case "invalidBooking":
      return copy.errInvalidBooking;
    case "uncertain":
      return fill(copy.uncertainLabel, { channel });
    case "rateLimited":
      return copy.errRateLimited;
    case "notConfigured":
      return copy.errNotConfigured;
    case "bookingNotSendable":
      return copy.errBookingNotSendable;
    case "photoChannel":
      return copy.errPhotoChannel;
    case "photoUnavailable":
      return copy.errPhotoUnavailable;
    default:
      return copy.errOther;
  }
}

/** 정해 둔 문구 줄 — 세 언어가 다 있으면 null(아무것도 안 그림), 빠진 언어만 「영어 없음」 식으로. */
export function missingLangsLabel(
  bodies: Record<"ko" | "ja" | "en", string>,
  copy: Pick<GmCopy, "langAutonymKo" | "langAutonymJa" | "langAutonymEn" | "replyLangsNone" | "replyLangsMissing">,
): string | null {
  const names: Array<[string, string]> = [
    [bodies.ko, copy.langAutonymKo],
    [bodies.ja, copy.langAutonymJa],
    [bodies.en, copy.langAutonymEn],
  ];
  const missing = names.filter(([body]) => !body.trim()).map(([, name]) => name);
  if (missing.length === 0) return null;
  if (missing.length === names.length) return copy.replyLangsNone;
  return copy.replyLangsMissing.replace("{lang}", missing.join(" · "));
}

export function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // `randomUUID` 가 없는 곳(http 로 연 사내 주소 등 보안 문맥 아님)에서도 서버가 받는 v4 uuid 꼴로 — 예전 `k-…` 는 업무 만들기에서 거절됐다.
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") crypto.getRandomValues(bytes);
  else for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** 「N분째 대기」 · 「1시간 20분째 대기」 · 하루 넘으면 「N일 넘게 대기」. */
export function waitingText(minutes: number, copy: GmCopy): string {
  if (minutes >= 24 * 60) return fill(copy.waitedDays, { d: Math.floor(minutes / (24 * 60)) });
  return fill(copy.waitedFor, { wait: durationLabel(minutes, copy) });
}

/** 줄 오른쪽 위 기다린 시간 · 상태 글자 + 색(1시간 이상이면 빨강 하나). */
export function waitBadge(
  row: InboxConversationRow,
  copy: GmCopy,
  locale: string,
  now: Date,
): { text: string; tone: "urgent" | "muted" } {
  const state = liveRowState(row, now);
  if (state === "done") return { text: copy.stateDone, tone: "muted" };
  if (state === "snoozed" && row.snoozeUntil) {
    return {
      text: fill(copy.stateSnoozedUntil, {
        time: formatWhen(row.snoozeUntil, locale, now),
      }),
      tone: "muted",
    };
  }
  const minutes = liveWaitingMinutes(row, now);
  // 1분이 안 됐거나 기다리지 않는 줄(우리가 답함 등)은 글자를 그리지 않는다.
  if (minutes <= 0) return { text: "", tone: "muted" };
  return { text: waitingText(minutes, copy), tone: isLongWait(minutes) ? "urgent" : "muted" };
}

export function lastLineText(row: InboxConversationRow, copy: GmCopy, now: Date): string {
  if (row.replyBlock === "direct_booking" && liveRowState(row, now) !== "done" && !row.lastLine) return copy.directNoReply;
  if (!row.lastLine) return "";
  // 사진 · 링크 앵커는 글로 바꾼다(주소 대신 「사진」, 47 §5-8).
  const plain = messagePlainText(row.lastLine.body);
  const body = plain.text.replace(/\s+/g, " ").trim() || (plain.imageCount > 0 ? copy.photoLabel : copy.attachmentOnly);
  if (liveRowState(row, now) === "awaiting" && row.lastLine.direction === "guest") return body;
  return fill(row.lastLine.direction === "guest" ? copy.prefixGuest : copy.prefixReply, { text: body });
}

const SEARCH_HIT_KEYS: Record<InboxSearchHit, keyof GmCopy> = {
  name: "searchHitName",
  booking: "searchHitBooking",
  place: "searchHitPlace",
  phone: "searchHitPhone",
  email: "searchHitEmail",
  message: "searchHitMessage",
};

/** 검색 결과 줄 맨 아래 — 「맞은 곳: 이름 · 메시지」. 전화 · 이메일은 값 없이 맞았다는 것만(47 §5-10). */
export function searchHitText(match: InboxSearchMatch, copy: GmCopy): string {
  return fill(copy.searchMatched, { hits: match.hits.map((hit) => String(copy[SEARCH_HIT_KEYS[hit]])).join(" · ") });
}

/** 멈춘 이유 코드(보정 조회 · 가져오기) → 문구. 모르는 코드는 「그 밖」. */
export function reasonText(code: string | null, copy: GmCopy): string {
  switch (code) {
    case "paused":
      return copy.reasonPaused;
    case "cooldown":
      return copy.reasonCooldown;
    case "low_credit":
      return copy.reasonLowCredit;
    case "missing_env":
      return copy.reasonMissingEnv;
    case "token":
      return copy.reasonToken;
    case "rate_limited":
      return copy.reasonRateLimited;
    case "http_error":
      return copy.reasonHttp;
    case "request_error":
      return copy.reasonRequest;
    case "failed_bookings":
      return copy.reasonFailedBookings;
    case "credit_unknown":
      return copy.reasonCreditUnknown;
    case "max_pages":
      return copy.reasonMaxPages;
    case "lost_lease":
      return copy.reasonLostLease;
    case "time_budget":
      return copy.reasonTimeBudget;
    default:
      return fill(copy.reasonOther, { code: code ?? "?" });
  }
}

/** 손님 말 번역이 안 됐을 때 줄 옆에 붙는 말 — 한도 · 동의 거둠만 따로, 나머지는 모두 번역 실패. */
export function translationFailureText(errorKey: string, copy: Dictionary["guestMessages"]): string {
  if (errorKey === "translation_consent") return copy.translateConsent;
  return errorKey === "translation_budget" ? copy.translateBudget : copy.translateFailed;
}

/** 답장 번역 미리 보기가 안 됐을 때 물어볼 말 — 서명을 붙인 글이 한도를 넘으면(`too_long`) 번역 실패가 아니라 줄여야 한다고 말한다. */
export function previewFailureText(errorKey: string | null | undefined, copy: Dictionary["guestMessages"], limit: number): string {
  if (errorKey === "too_long") return fill(copy.previewTooLong, { n: limit });
  if (errorKey === "translation_consent") return copy.translateConsentAsk;
  return errorKey === "translation_budget" ? copy.translateBudgetAsk : copy.translateFailedAsk;
}
