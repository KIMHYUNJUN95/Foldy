// 연차 완료 · 취소 완료 화면의 표시 값 — 날짜 범위 · 일수(영어 단수/복수) · 접수 시각(도쿄).
const LOCALE_TAG = { ko: "ko-KR", ja: "ja-JP", en: "en-US" } as const;
export type LeaveDoneLang = keyof typeof LOCALE_TAG;

export function leaveLocaleTag(lang: LeaveDoneLang): string {
  return LOCALE_TAG[lang];
}

function formatDay(ymd: string, tag: string): string {
  // 입력이 도쿄 달력 날짜(시간대 없음)라 UTC 로 그대로 찍는다.
  return new Intl.DateTimeFormat(tag, { month: "short", day: "numeric", weekday: "short", timeZone: "UTC" }).format(
    new Date(`${ymd}T00:00:00Z`),
  );
}

/** 「12월 7일 (월) – 12월 8일 (화)」, 같은 날이면 하나만. */
export function formatLeaveRange(start: string, end: string, lang: LeaveDoneLang): string {
  const tag = LOCALE_TAG[lang];
  return !end || start === end ? formatDay(start, tag) : `${formatDay(start, tag)} – ${formatDay(end, tag)}`;
}

/** 일수 문구 — one/many 는 `{n}` 자리표시 문구(영어만 단수/복수가 다르다). */
export function formatLeaveDays(n: number, one: string, many: string): string {
  return (n === 1 ? one : many).replace("{n}", String(n));
}

/** 접수 시각(timestamptz) → 도쿄 시각 「11월 27일 11:00」. */
export function formatLeaveSubmittedAt(iso: string, lang: LeaveDoneLang): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(LOCALE_TAG[lang], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Tokyo",
  }).format(d);
}
