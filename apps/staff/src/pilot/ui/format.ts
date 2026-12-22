import type { Locale } from '../i18n/dictionary';

const cache = new Map<string, Intl.DateTimeFormat>();

function formatter(kind: 'time' | 'day', locale: Locale, timeZone: string): Intl.DateTimeFormat {
  const key = `${kind}|${locale}|${timeZone}`;
  let found = cache.get(key);
  if (!found) {
    found =
      kind === 'time'
        ? new Intl.DateTimeFormat(locale, { timeZone, hour: 'numeric', minute: '2-digit' })
        : new Intl.DateTimeFormat(locale, { timeZone, month: 'long', day: 'numeric', weekday: 'short' });
    cache.set(key, found);
  }
  return found;
}

/** 숙소 시간대 기준 시각(예: 오후 3:05). */
export function formatTime(at: number, locale: Locale, timeZone: string): string {
  return formatter('time', locale, timeZone).format(at);
}

/** 숙소 시간대 기준 날짜 구분 줄(예: 11월 3일 (화)). */
export function formatDay(at: number, locale: Locale, timeZone: string): string {
  return formatter('day', locale, timeZone).format(at);
}
