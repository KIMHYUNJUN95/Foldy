/**
 * 공용 날짜 시트(`DatePickerSheet`)의 연도 바로 고르기 범위 · 넘김 한계 계산.
 * 전부 YYYY-MM-DD / YYYY-MM 문자열만 다룬다 — `Date` 왕복은 Tokyo 자정 근처에서 하루가 밀린다.
 */

/** min · max 가 없을 때 기본 범위의 시작 해(생년월일까지 닿게). */
export const DATE_PICKER_DEFAULT_FIRST_YEAR = 1940;
/** max 가 없을 때 오늘 해에서 몇 년 뒤까지(재류카드 만료 등). */
export const DATE_PICKER_DEFAULT_YEARS_AHEAD = 10;

/**
 * 연도 칸 목록(오름차순). min / max 가 있으면 그 해로 자르고, 없으면 1940 ~ 오늘 해 + 10.
 * 보고 있던 해 · 고른 날의 해는 범위 밖이어도 빠지지 않게 넓힌다(이미 저장된 값이 사라지지 않게).
 */
export function datePickerYears({
  today,
  value,
  cursorYear,
  min,
  max,
}: {
  today: string;
  value: string;
  cursorYear: number;
  min?: string;
  max?: string;
}): number[] {
  const todayYear = Number(today.slice(0, 4));
  let first = min ? Number(min.slice(0, 4)) : DATE_PICKER_DEFAULT_FIRST_YEAR;
  let last = max ? Number(max.slice(0, 4)) : todayYear + DATE_PICKER_DEFAULT_YEARS_AHEAD;
  if (first > last) [first, last] = [last, first];
  const keep = [cursorYear, value ? Number(value.slice(0, 4)) : NaN].filter((y) => Number.isFinite(y));
  for (const y of keep) {
    if (y < first) first = y;
    if (y > last) last = y;
  }
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

/** 해를 바꿔도 달은 그대로 — 단 min / max 달을 넘으면 그 끝 달로 붙인다. 반환은 YYYY-MM. */
export function clampMonthKey(monthKey: string, min?: string, max?: string): string {
  if (min && monthKey < min.slice(0, 7)) return min.slice(0, 7);
  if (max && monthKey > max.slice(0, 7)) return max.slice(0, 7);
  return monthKey;
}

/** 날 하나가 min ~ max 밖인지(문자열 비교 — YYYY-MM-DD 는 사전순 = 날짜순). */
export function isDateOutOfRange(date: string, min?: string, max?: string): boolean {
  return Boolean((min && date < min) || (max && date > max));
}
