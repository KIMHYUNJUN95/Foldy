// 시험용 가짜 값 — 계약 모양 그대로. 실제 손님 정보가 아니다.
import type { AppGuestConversationRow, AppGuestMessage, AppGuestReservationSummary, AppGuestThread } from '../../core/contract';

export const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const ORG = '11111111-1111-4111-8111-111111111111';

export function rowOf(n: number, patch: Partial<AppGuestConversationRow> = {}): AppGuestConversationRow {
  return {
    id: ID(n),
    guestName: `Guest ${n}`,
    channel: 'airbnb',
    state: 'awaiting',
    snoozeUntil: null,
    propertyName: 'Building A',
    roomLabel: '201',
    bookingStatus: 'confirmed',
    checkInDate: '2026-12-20',
    checkOutDate: '2026-12-25',
    guestLanguage: 'en',
    lastMessageAt: `2026-12-23T0${n % 10}:00:00.000Z`,
    lastGuestAt: `2026-12-23T0${n % 10}:00:00.000Z`,
    lastLine: { direction: 'guest', body: `hello ${n}` },
    status: 'awaiting',
    lastReplyAt: null,
    outboxAlert: null,
    replyBlock: null,
    ...patch,
  };
}

export function messageOf(n: number, patch: Partial<AppGuestMessage> = {}): AppGuestMessage {
  return {
    id: ID(1000 + n),
    direction: 'guest',
    body: `message ${n}`,
    bodyTranslated: null,
    translatedLang: null,
    bodyLang: 'en',
    sentAt: `2026-12-23T01:0${n % 10}:00.000Z`,
    authorName: null,
    attachmentCount: 0,
    images: [],
    outbox: null,
    ...patch,
  };
}

export function reservationOf(patch: Partial<AppGuestReservationSummary> = {}): AppGuestReservationSummary {
  return {
    reservationId: null,
    propertyName: 'Building A',
    roomLabel: '201',
    checkInDate: '2026-12-20',
    checkOutDate: '2026-12-25',
    nights: 5,
    adults: 2,
    children: 0,
    totalGuests: 2,
    bookingStatus: 'confirmed',
    channel: 'airbnb',
    guestLanguage: 'en',
    bookingNumber: '70001',
    channelReference: null,
    guestEmail: null,
    guestCountry: null,
    ...patch,
  };
}

export function threadOf(n: number, patch: Partial<AppGuestThread> = {}): AppGuestThread {
  return {
    conversation: rowOf(n),
    messages: [messageOf(1), messageOf(2)],
    reservation: reservationOf(),
    sendEnabled: true,
    autoRuns: [],
    links: [],
    resolvedDraft: null,
    openHandoff: null,
    ...patch,
  };
}
