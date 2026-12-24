// 손님 메시지 목록의 판정 — 순서 · 상태 · 기다린 시간 · 필터. 순수 로직(React · 네이티브 없음).
// 웹 화면(src/lib/guest-messages 의 inbox-model · waiting)과 같은 규칙을 계약 타입으로 옮겼다.
import { CARD_MIN_WIDTH, SIDEBAR_MIN_HEIGHT } from '../core/layout';
import { GUEST_MESSAGES_LIMITS } from '../core/contract';
import type { AppGuestChannelFilter, AppGuestConversationRow, AppGuestStatusFilter } from '../core/contract';

export type InboxFilter = { status: AppGuestStatusFilter; building: string | null; channel: AppGuestChannelFilter };

export const DEFAULT_FILTER: InboxFilter = { status: 'all', building: null, channel: 'all' };

/** 1시간 넘게 기다리면 급한 표시. */
export const LONG_WAIT_MINUTES = 60;

export function filterKeyOf(filter: InboxFilter): string {
  return `${filter.status}|${filter.channel}|${filter.building ?? ''}`;
}

export function statusIncludesDone(status: AppGuestStatusFilter): boolean {
  return status === 'done' || status === 'all';
}

type RowOrder = Pick<AppGuestConversationRow, 'id' | 'status' | 'lastMessageAt'>;

/** 열린 대화 먼저 → 글이 있는 대화 먼저 → 최근 글 먼저 → id. */
export function compareRows(a: RowOrder, b: RowOrder): number {
  const openA = a.status !== 'done';
  const openB = b.status !== 'done';
  if (openA !== openB) return openA ? -1 : 1;
  if (!a.lastMessageAt !== !b.lastMessageAt) return a.lastMessageAt ? -1 : 1;
  if (a.lastMessageAt && b.lastMessageAt && a.lastMessageAt !== b.lastMessageAt) return a.lastMessageAt < b.lastMessageAt ? 1 : -1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

type RowState = Pick<AppGuestConversationRow, 'status' | 'snoozeUntil'>;

/** 지금 시각으로 본 상태 — 나중에 보기 시각이 지났으면 답 기다림. */
export function liveRowState(row: RowState, now: Date): 'awaiting' | 'snoozed' | 'done' {
  if (row.status !== 'snoozed') return row.status;
  const until = row.snoozeUntil ? Date.parse(row.snoozeUntil) : NaN;
  return Number.isFinite(until) && until > now.getTime() ? 'snoozed' : 'awaiting';
}

/** 손님이 답을 기다린 분. 답했거나 끝났거나 미뤄 둔 대화는 0. */
export function waitingMinutes(row: Pick<AppGuestConversationRow, 'status' | 'snoozeUntil' | 'lastGuestAt' | 'lastReplyAt'>, now: Date): number {
  if (!row.lastGuestAt || liveRowState(row, now) !== 'awaiting') return 0;
  const asked = Date.parse(row.lastGuestAt);
  if (!Number.isFinite(asked)) return 0;
  if (row.lastReplyAt && Date.parse(row.lastReplyAt) >= asked) return 0;
  return Math.max(0, Math.floor((now.getTime() - asked) / 60_000));
}

export function isLongWait(minutes: number): boolean {
  return minutes >= LONG_WAIT_MINUTES;
}

const TOKYO_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 운영 날짜(도쿄) `YYYY-MM-DD` — 웹과 같은 기준. */
export function tokyoDateKey(at: Date | string): string {
  const ms = typeof at === 'string' ? Date.parse(at) : at.getTime();
  if (!Number.isFinite(ms)) return '';
  return new Date(ms + TOKYO_OFFSET_MS).toISOString().slice(0, 10);
}

export type BookingStateCategory = 'inquiry' | 'request' | 'staying' | 'other';

export function bookingStateCategory(row: Pick<AppGuestConversationRow, 'bookingStatus' | 'checkInDate' | 'checkOutDate'>, now: Date): BookingStateCategory {
  const status = row.bookingStatus?.trim().toLowerCase() ?? '';
  if (status === 'inquiry') return 'inquiry';
  if (status === 'request') return 'request';
  const today = tokyoDateKey(now);
  if (today && status !== 'cancelled' && row.checkInDate && row.checkOutDate && row.checkInDate <= today && today < row.checkOutDate) {
    return 'staying';
  }
  return 'other';
}

/** 검색어 다듬기 — 빈칸을 하나로, 60자까지, 빈칸 빼고 2자 미만이면 null. */
export function normalizeSearchQuery(raw: string): string | null {
  const { searchQueryMaxLength, searchQueryMinLength } = GUEST_MESSAGES_LIMITS;
  const query = Array.from(raw.replace(/\s+/g, ' ').trim()).slice(0, searchQueryMaxLength).join('').trim();
  return Array.from(query.replace(/\s/g, '')).length >= searchQueryMinLength ? query : null;
}

/** 건물 · 방 — 이름은 회사가 넣은 데이터 그대로. 방 이름이 건물 이름으로 시작하면 겹쳐 적지 않는다. */
export function placeLabel(propertyName: string | null, roomLabel: string | null): string {
  const room = roomLabel?.trim() ?? '';
  const prop = propertyName?.trim() ?? '';
  if (room && prop && room.startsWith(prop)) {
    const rest = room.slice(prop.length).trim();
    return rest && rest !== prop ? `${prop} · ${rest}` : prop;
  }
  if (room && prop) return `${prop} · ${room}`;
  return room || prop;
}

/**
 * 목록 | 대화 두 칸으로 그릴지 — 웹 화면의 태블릿 기준(기기 폭 1000 이상 · 높이 600 이상)과 같다.
 * 앱 틀이 사이드바가 되는 폭(1248)과는 다른 기준이라, 레일 모드의 가로 태블릿도 두 칸이 된다.
 */
export function splitAt(width: number, height: number): boolean {
  return width >= CARD_MIN_WIDTH && height >= SIDEBAR_MIN_HEIGHT;
}

/**
 * 알림 · 링크로 온 대화는 한 번만 연다. 같은 목표(`id:seq`)가 이미 열렸으면, 사용자가 닫은 뒤 회사 바꾸기가 거절되거나
 * 로그아웃이 실패해 화면이 다시 그려져도 또 열지 않는다. 문지기가 막아 못 열었으면(false) 다음에 다시 해 본다.
 */
export function onceOpener(): (key: string, open: () => boolean) => void {
  let done: string | null = null;
  return (key, open) => {
    if (done === key) return;
    if (open()) done = key;
  };
}

/** 빈 목록의 안내 — 아무것도 거르지 않은 「전체」가 비었으면 이 회사에 아직 대화가 없는 것이다. */
export function emptyKind(filter: InboxFilter): 'company' | 'awaiting' | 'filtered' {
  if (filter.status === 'awaiting') return 'awaiting';
  return filter.status === 'all' && filter.building === null && filter.channel === 'all' ? 'company' : 'filtered';
}
