// 손님 메시지 화면의 글자 — 웹 화면(gm-format · auto-format)과 같은 규칙을 계약 타입으로 옮겼다. 순수 로직.
// 문구는 모두 웹 사전에서 뽑은 `GuestCopy` 에서 온다. 모르는 값(새 채널 · 새 상태)은 「그 밖」으로 그리고 멈추지 않는다.
import type {
  AppGuestAutoRun,
  AppGuestChannelFilter,
  AppGuestChannelKey,
  AppGuestConversationRow,
  AppGuestMessage,
  AppGuestReservationSummary,
  AppGuestSearchHit,
} from '../core/contract';
import { fill, type GuestCopy } from '../i18n/copy';
import { messagePlainText } from './body';
import { bookingStateCategory, isLongWait, liveRowState, tokyoDateKey, waitingMinutes } from './model';

/** 채널 점 색 — 브랜드 색이라 그대로 둔다(Airbnb 빨강 · Booking 파랑). */
export function channelDot(channel: string | null): string {
  if (channel === 'airbnb') return '#FF385C';
  if (channel === 'booking') return '#003B95';
  return '#8B8898';
}

export function durationLabel(minutes: number, copy: GuestCopy): string {
  if (minutes < 60) return fill(copy.waitMinutes, { n: Math.max(0, minutes) });
  if (minutes < 24 * 60) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m === 0 ? fill(copy.waitHoursOnly, { h }) : fill(copy.waitHours, { h, m });
  }
  return fill(copy.waitDays, { d: Math.floor(minutes / (24 * 60)) });
}

export function channelName(channel: AppGuestChannelKey | string | null, copy: GuestCopy): string {
  switch (channel) {
    case 'airbnb':
      return copy.channelAirbnb;
    case 'booking':
      return copy.channelBooking;
    case 'expedia':
      return copy.channelExpedia;
    case 'agoda':
      return copy.channelAgoda;
    case 'vrbo':
      return copy.channelVrbo;
    case 'direct':
      return copy.channelDirect;
    default:
      return copy.channelOther;
  }
}

export function channelFilterLabel(filter: AppGuestChannelFilter, copy: GuestCopy): string {
  switch (filter) {
    case 'airbnb':
      return copy.channelAirbnb;
    case 'booking':
      return copy.channelBooking;
    case 'direct':
      return copy.channelDirect;
    case 'other':
      return copy.channelOtherFilter;
    default:
      return copy.channelAll;
  }
}

export function bookingStateLabel(row: Pick<AppGuestConversationRow, 'bookingStatus' | 'checkInDate' | 'checkOutDate'>, copy: GuestCopy, now: Date, long = false): string {
  const status = row.bookingStatus?.trim().toLowerCase() ?? '';
  if (status === 'cancelled') return copy.statusCancelled;
  const category = bookingStateCategory(row, now);
  if (category === 'inquiry') return long ? copy.statusInquiryLong : copy.statusInquiry;
  if (category === 'request') return copy.statusRequest;
  if (category === 'staying') return row.checkInDate === tokyoDateKey(now) ? copy.statusCheckinToday : copy.statusStaying;
  if (status === 'new') return copy.statusNew;
  if (status === 'confirmed') return copy.statusConfirmed;
  return copy.statusOther;
}

const TZ = 'Asia/Tokyo';

function localeTag(locale: string): string {
  return locale === 'ja' ? 'ja-JP' : locale === 'en' ? 'en-US' : 'ko-KR';
}

function format(locale: string, options: Intl.DateTimeFormatOptions, at: Date): string {
  if (!Number.isFinite(at.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(localeTag(locale), options).format(at);
  } catch {
    return '';
  }
}

export function formatTime(iso: string, locale: string): string {
  return format(locale, { hour: 'numeric', minute: '2-digit', timeZone: TZ }, new Date(iso));
}

/** 오늘이면 시각만, 그 밖은 월/일 + 시각. */
export function formatWhen(iso: string, locale: string, now: Date): string {
  const sameDay = tokyoDateKey(iso) === tokyoDateKey(now);
  return format(
    locale,
    sameDay ? { hour: 'numeric', minute: '2-digit', timeZone: TZ } : { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: TZ },
    new Date(iso),
  );
}

export function formatDay(ymd: string, locale: string, now: Date, copy: GuestCopy): string {
  if (ymd === tokyoDateKey(now)) return copy.dayToday;
  if (ymd === tokyoDateKey(new Date(now.getTime() - 86_400_000))) return copy.dayYesterday;
  return format(locale, { month: 'long', day: 'numeric', weekday: 'long', timeZone: 'UTC' }, new Date(`${ymd}T00:00:00Z`));
}

/** 체크인 · 체크아웃을 따로 — 날짜 문자열이라 UTC 로 읽어 요일을 고정한다. */
export function formatStayParts(checkIn: string | null, checkOut: string | null, locale: string): { from: string; to: string } | null {
  if (!checkIn || !checkOut) return null;
  const options: Intl.DateTimeFormatOptions = { month: 'numeric', day: 'numeric', weekday: 'short', timeZone: 'UTC' };
  return { from: format(locale, options, new Date(`${checkIn}T00:00:00Z`)), to: format(locale, options, new Date(`${checkOut}T00:00:00Z`)) };
}

export function formatShortRange(checkIn: string | null, checkOut: string | null): string | null {
  if (!checkIn || !checkOut) return null;
  return `${checkIn.slice(5).replace('-', '/')}–${checkOut.slice(5).replace('-', '/')}`;
}

/** Hermes 에는 `Intl.DisplayNames` 가 없다 — 그때 쓰는 이름표(화면 언어 · 언어 코드). 없는 코드는 코드 그대로. */
const LANGUAGE_NAMES: Record<'ko' | 'ja' | 'en', Record<string, string>> = {
  ko: {
    ko: '한국어',
    ja: '일본어',
    en: '영어',
    zh: '중국어',
    'zh-hant': '중국어(번체)',
    fr: '프랑스어',
    de: '독일어',
    es: '스페인어',
    it: '이탈리아어',
    pt: '포르투갈어',
    ru: '러시아어',
    th: '태국어',
    vi: '베트남어',
    id: '인도네시아어',
    nl: '네덜란드어',
    ar: '아랍어',
    tr: '터키어',
    pl: '폴란드어',
    sv: '스웨덴어',
  },
  ja: {
    ko: '韓国語',
    ja: '日本語',
    en: '英語',
    zh: '中国語',
    'zh-hant': '中国語（繁体字）',
    fr: 'フランス語',
    de: 'ドイツ語',
    es: 'スペイン語',
    it: 'イタリア語',
    pt: 'ポルトガル語',
    ru: 'ロシア語',
    th: 'タイ語',
    vi: 'ベトナム語',
    id: 'インドネシア語',
    nl: 'オランダ語',
    ar: 'アラビア語',
    tr: 'トルコ語',
    pl: 'ポーランド語',
    sv: 'スウェーデン語',
  },
  en: {
    ko: 'Korean',
    ja: 'Japanese',
    en: 'English',
    zh: 'Chinese',
    'zh-hant': 'Traditional Chinese',
    fr: 'French',
    de: 'German',
    es: 'Spanish',
    it: 'Italian',
    pt: 'Portuguese',
    ru: 'Russian',
    th: 'Thai',
    vi: 'Vietnamese',
    id: 'Indonesian',
    nl: 'Dutch',
    ar: 'Arabic',
    tr: 'Turkish',
    pl: 'Polish',
    sv: 'Swedish',
  },
};

/** 언어 이름 — 기기가 `Intl.DisplayNames` 를 모르면 이름표에서, 거기도 없으면 코드 그대로. */
export function languageName(code: string | null, locale: string): string | null {
  if (!code) return null;
  const table = LANGUAGE_NAMES[locale === 'ja' || locale === 'en' ? locale : 'ko'];
  const fallback = table[code.toLowerCase()] ?? code;
  try {
    const Names = (Intl as unknown as { DisplayNames?: new (l: string[], o: { type: string }) => { of(c: string): string | undefined } }).DisplayNames;
    if (!Names) return fallback;
    return new Names([localeTag(locale)], { type: 'language' }).of(code === 'zh-hant' ? 'zh-Hant' : code) ?? fallback;
  } catch {
    return fallback;
  }
}

export function waitingText(minutes: number, copy: GuestCopy): string {
  if (minutes >= 24 * 60) return fill(copy.waitedDays, { d: Math.floor(minutes / (24 * 60)) });
  return fill(copy.waitedFor, { wait: durationLabel(minutes, copy) });
}

/** 줄 오른쪽 위 기다린 시간 · 상태 글자 + 색(1시간 이상이면 빨강 하나). */
export function waitBadge(row: AppGuestConversationRow, copy: GuestCopy, locale: string, now: Date): { text: string; tone: 'urgent' | 'muted' } {
  const state = liveRowState(row, now);
  if (state === 'done') return { text: copy.stateDone, tone: 'muted' };
  if (state === 'snoozed' && row.snoozeUntil) {
    return { text: fill(copy.stateSnoozedUntil, { time: formatWhen(row.snoozeUntil, locale, now) }), tone: 'muted' };
  }
  const minutes = waitingMinutes(row, now);
  if (minutes <= 0) return { text: '', tone: 'muted' };
  return { text: waitingText(minutes, copy), tone: isLongWait(minutes) ? 'urgent' : 'muted' };
}

export function lastLineText(row: AppGuestConversationRow, copy: GuestCopy, now: Date): string {
  if (row.replyBlock === 'direct_booking' && liveRowState(row, now) !== 'done' && !row.lastLine) return copy.directNoReply;
  if (!row.lastLine) return '';
  const plain = messagePlainText(row.lastLine.body);
  const body = plain.text.replace(/\s+/g, ' ').trim() || (plain.imageCount > 0 ? copy.photoLabel : copy.attachmentOnly);
  if (liveRowState(row, now) === 'awaiting' && row.lastLine.direction === 'guest') return body;
  return fill(row.lastLine.direction === 'guest' ? copy.prefixGuest : copy.prefixReply, { text: body });
}

export function outboxAlertText(row: Pick<AppGuestConversationRow, 'outboxAlert'>, copy: GuestCopy): { text: string; urgent: boolean } | null {
  if (row.outboxAlert === 'failed') return { text: copy.outboxFailedShort, urgent: true };
  if (row.outboxAlert === 'uncertain') return { text: copy.outboxUncertainShort, urgent: true };
  if (row.outboxAlert === 'queued') return { text: copy.outboxQueuedShort, urgent: false };
  return null;
}

const HIT_KEYS: Record<AppGuestSearchHit, keyof GuestCopy> = {
  name: 'searchHitName',
  booking: 'searchHitBooking',
  place: 'searchHitPlace',
  phone: 'searchHitPhone',
  email: 'searchHitEmail',
  message: 'searchHitMessage',
};

/** 「맞은 곳: 이름 · 메시지」 — 전화 · 이메일은 값 없이 맞았다는 것만. */
export function searchHitText(hits: readonly AppGuestSearchHit[], copy: GuestCopy): string {
  const names = hits.map((hit) => (HIT_KEYS[hit] ? copy[HIT_KEYS[hit]] : null)).filter((name): name is string => Boolean(name));
  return fill(copy.searchMatched, { hits: names.join(' · ') });
}

export type OutboxErrorKey =
  | 'directBooking'
  | 'unknownChannel'
  | 'rejected'
  | 'invalidBooking'
  | 'bookingNotSendable'
  | 'photoChannel'
  | 'photoUnavailable'
  | 'uncertain'
  | 'rateLimited'
  | 'notConfigured'
  | 'other';

export function outboxErrorKey(code: string | null | undefined): OutboxErrorKey {
  switch (code) {
    case 'direct_booking':
      return 'directBooking';
    case 'unknown_channel':
      return 'unknownChannel';
    case 'provider_rejected':
      return 'rejected';
    case 'invalid_booking_id':
      return 'invalidBooking';
    case 'booking_not_sendable':
      return 'bookingNotSendable';
    case 'photo_channel':
      return 'photoChannel';
    case 'attachment_unavailable':
    case 'attachment_invalid':
      return 'photoUnavailable';
    case 'uncertain':
      return 'uncertain';
    case 'rate_limited':
      return 'rateLimited';
    case null:
    case undefined:
      return 'other';
    default:
      if (code.startsWith('http_4')) return 'rejected';
      if (code === 'missing_env' || code.includes('token') || code.includes('config')) return 'notConfigured';
      return 'other';
  }
}

export function outboxErrorText(key: OutboxErrorKey, copy: GuestCopy, channel: string): string {
  switch (key) {
    case 'directBooking':
      return copy.errDirectBooking;
    case 'unknownChannel':
      return copy.errUnknownChannel;
    case 'rejected':
      return fill(copy.errRejected, { channel });
    case 'invalidBooking':
      return copy.errInvalidBooking;
    case 'uncertain':
      return fill(copy.uncertainLabel, { channel });
    case 'rateLimited':
      return copy.errRateLimited;
    case 'notConfigured':
      return copy.errNotConfigured;
    case 'bookingNotSendable':
      return copy.errBookingNotSendable;
    case 'photoChannel':
      return copy.errPhotoChannel;
    case 'photoUnavailable':
      return copy.errPhotoUnavailable;
    default:
      return copy.errOther;
  }
}

export type FootLine = { text: string; urgent: boolean; icon: 'clock' | 'alert' | null };

/** 우리가 보낸 글 아래 한 줄 — 보냄 · 보내는 중 · 기다림 · 확인 못 함 · 취소 · 실패(까닭). */
export function hostFoot(
  message: Pick<AppGuestMessage, 'sentAt' | 'bodyLang' | 'bodyTranslated' | 'outbox'>,
  ctx: { copy: GuestCopy; locale: string; channel: string; sendEnabled: boolean },
): FootLine {
  const { copy, locale, channel } = ctx;
  const status = message.outbox?.status ?? 'sent';
  switch (status) {
    case 'sent': {
      const lang = message.bodyLang && message.bodyTranslated ? ` · ${languageName(message.bodyLang, locale) ?? message.bodyLang}` : '';
      return { text: `${formatTime(message.sentAt, locale)} · ${copy.sentLabel}${lang}`, urgent: false, icon: null };
    }
    case 'sending':
      return { text: copy.sendingLabel, urgent: false, icon: null };
    case 'queued':
      return { text: `${copy.queuedLabel} · ${ctx.sendEnabled ? copy.queuedHint : copy.queuedHintDisabled}`, urgent: false, icon: 'clock' };
    case 'uncertain':
      return { text: fill(copy.uncertainLabel, { channel }), urgent: true, icon: 'alert' };
    case 'cancelled':
      return { text: copy.cancelledLabel, urgent: false, icon: null };
    default:
      return { text: `${copy.failedLabel} · ${outboxErrorText(outboxErrorKey(message.outbox?.errorCode), copy, channel)}`, urgent: true, icon: 'alert' };
  }
}

export function noteFoot(message: Pick<AppGuestMessage, 'sentAt' | 'authorName'>, copy: GuestCopy, locale: string): string {
  return `${copy.internalNote}${message.authorName ? ` · ${message.authorName}` : ''} · ${formatTime(message.sentAt, locale)}`;
}

/** 「11/13 18:00」 꼴(언어별 월 · 일, 24시간, 도쿄). */
export function formatAutoAt(iso: string, locale: string): string {
  return format(locale, { month: locale === 'en' ? 'short' : 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: TZ }, new Date(iso));
}

const VAR_LABEL: Record<string, keyof GuestCopy> = {
  guest_name: 'varGuestName',
  checkin_date: 'varCheckin',
  checkout_date: 'varCheckout',
  nights: 'varNights',
  guests: 'varGuests',
  building: 'varBuilding',
  room: 'varRoom',
  checkin_time: 'fieldCheckIn',
  checkout_time: 'fieldCheckOut',
  wifi_name: 'fieldWifiName',
  wifi_password: 'fieldWifiPassword',
  directions: 'fieldDirections',
  luggage: 'fieldLuggage',
  parking: 'fieldParking',
  trash: 'fieldTrash',
  free_text: 'fieldFreeText',
  entry_code_shared: 'varEntryShared',
  entry_code_room: 'varEntryRoom',
};

function missingText(names: readonly string[], copy: GuestCopy): string {
  return names.map((name) => (Object.prototype.hasOwnProperty.call(VAR_LABEL, name) ? copy[VAR_LABEL[name]] : name)).join(' · ');
}

type RunState = Pick<AppGuestAutoRun, 'status' | 'skipReason' | 'outboxStatus'> & { missingVariables: readonly string[] };

/** 자동 안내 상태 글자 + 급함(빨강). 큐에 넣은 뒤는 큐 상태를 따른다. */
export function autoRunStatusText(run: RunState, copy: GuestCopy): { text: string; urgent: boolean } {
  if (run.outboxStatus) {
    switch (run.outboxStatus) {
      case 'sent':
        return { text: copy.autoRunSent, urgent: false };
      case 'failed':
        return { text: copy.autoRunFailed, urgent: true };
      case 'uncertain':
        return { text: copy.autoRunUncertain, urgent: true };
      case 'cancelled':
        return { text: copy.autoRunCancelled, urgent: false };
      default:
        return { text: copy.autoRunQueued, urgent: false };
    }
  }
  switch (run.status) {
    case 'scheduled':
      return { text: copy.autoRunScheduled, urgent: false };
    case 'paused':
      return { text: copy.autoRunPaused, urgent: false };
    case 'queued':
      return { text: copy.autoRunQueued, urgent: false };
    case 'sent':
      return { text: copy.autoRunSent, urgent: false };
    case 'failed':
      return { text: copy.autoRunFailed, urgent: true };
    case 'skipped':
      switch (run.skipReason) {
        case 'empty_variable':
          return { text: fill(copy.autoRunBlocked, { fields: missingText(run.missingVariables, copy) }), urgent: true };
        case 'direct_booking':
          return { text: copy.autoSkipDirect, urgent: false };
        case 'unknown_channel':
          return { text: copy.autoSkipUnknown, urgent: false };
        case 'past_due':
          return { text: copy.autoSkipPast, urgent: false };
        case 'no_body':
          return { text: copy.autoSkipNoBody, urgent: false };
        default:
          return { text: copy.autoRunCancelled, urgent: false };
      }
    default:
      return { text: copy.autoRunCancelled, urgent: false };
  }
}

export function nightsText(reservation: Pick<AppGuestReservationSummary, 'nights'>, copy: GuestCopy): string | null {
  if (reservation.nights === null) return null;
  return reservation.nights === 1 ? copy.nightOne : fill(copy.nights, { n: reservation.nights });
}

export function guestsText(reservation: Pick<AppGuestReservationSummary, 'adults' | 'children' | 'totalGuests'>, copy: GuestCopy): string | null {
  if (reservation.adults !== null) {
    return [fill(copy.adults, { n: reservation.adults }), reservation.children ? fill(copy.children, { n: reservation.children }) : null].filter(Boolean).join(' · ');
  }
  return reservation.totalGuests !== null ? fill(copy.guestsTotal, { n: reservation.totalGuests }) : null;
}
