import type { FakeMessage } from './fakeThread.ts';

export type DayRow = { type: 'day'; id: string; dayKey: string; at: number };
export type MessageRow = {
  type: 'message';
  id: string;
  message: FakeMessage;
  /** 같은 사람이 5분 안에 이어 보낸 묶음의 첫 줄이면 true(위 간격을 넓힌다). */
  groupStart: boolean;
  /** 묶음의 마지막 줄이면 true(시각을 보여 준다). */
  groupEnd: boolean;
};
export type ChatRow = DayRow | MessageRow;

const GROUP_WINDOW_MS = 5 * 60_000;
const dayFormatters = new Map<string, Intl.DateTimeFormat>();

/** 주어진 시간대의 날짜 키(YYYY-MM-DD). UTC 로 자르지 않는다. */
export function dayKeyOf(at: number, timeZone: string): string {
  let formatter = dayFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    dayFormatters.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(at);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** 시간순 메시지 → 날짜 구분 줄이 낀 시간순 줄 목록. */
export function buildRows(messages: readonly FakeMessage[], timeZone: string): ChatRow[] {
  const rows: ChatRow[] = [];
  let previous: FakeMessage | null = null;
  let previousDay = '';
  let previousRow: MessageRow | null = null;

  for (const message of messages) {
    const dayKey = dayKeyOf(message.sentAt, timeZone);
    const newDay = dayKey !== previousDay;
    if (newDay) rows.push({ type: 'day', id: `day-${dayKey}`, dayKey, at: message.sentAt });

    const continues =
      !newDay &&
      previous !== null &&
      previous.kind === message.kind &&
      message.sentAt - previous.sentAt <= GROUP_WINDOW_MS;
    if (continues && previousRow) previousRow.groupEnd = false;

    const row: MessageRow = { type: 'message', id: message.id, message, groupStart: !continues, groupEnd: true };
    rows.push(row);
    previous = message;
    previousDay = dayKey;
    previousRow = row;
  }
  return rows;
}

/** 뒤집힌(inverted) 목록용: 최신이 0번. 원본은 건드리지 않는다. */
export function toInvertedRows(rows: readonly ChatRow[]): ChatRow[] {
  return [...rows].reverse();
}
