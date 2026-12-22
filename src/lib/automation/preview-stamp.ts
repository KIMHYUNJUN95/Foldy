import { zonedClock, zonedInstant } from "@/lib/zoned-date";

/**
 * 자동화 미리보기 머리의 시각 — **회사 시간대**로 계산 · 표시한다(회사마다 시간대가 다르다, 규칙 11).
 * 서버 · 브라우저 어디서 돌려도 같은 값이 나오게 기기 시간대를 쓰지 않는다.
 */

/** 회사 시간대의 `dateKey` 날 `HH:MM` 이 가리키는 순간. 서머타임 규칙(없는 시각 → 그 뒤 첫 시각 · 두 번 오는 시각 → 앞의 것)은 `zonedInstant` 한 곳. */
export function zonedWallClock(dateKey: string, hhmm: string, timezone: string): Date {
  return zonedInstant(dateKey, hhmm, timezone);
}

/** 보낸 기록이 있으면 그 시각, 아직이면 오늘의 발송 시각(회사 시간대). */
export function previewStamp(sentAt: string | null, sendTime: string, today: string, timezone: string): Date {
  return sentAt ? new Date(sentAt) : zonedWallClock(today, sendTime, timezone);
}

/** 회사 시간대 "HH:MM" — 브라우저 언어 자료를 읽기 전(첫 그림)에 쓰는 고정 꼴. */
export function zonedHhmm(at: Date, timezone: string): string {
  const { minutes } = zonedClock(at, timezone);
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** 보는 사람 언어 꼴의 시각(회사 시간대). */
export function zonedTimeFormat(localeTag: string, timezone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(localeTag, { hour: "numeric", minute: "2-digit", timeZone: timezone });
}
