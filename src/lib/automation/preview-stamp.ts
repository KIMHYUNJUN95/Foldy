import { zonedDayStart } from "@/lib/zoned-date";

/**
 * 자동화 미리보기 머리의 시각 — **회사 시간대**로 계산 · 표시한다(회사마다 시간대가 다르다, 규칙 11).
 * 서버 · 브라우저 어디서 돌려도 같은 값이 나오게 기기 시간대를 쓰지 않는다.
 */

function minutesIn(timezone: string, at: number): number {
  const parts = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", minute: "2-digit", timeZone: timezone }).formatToParts(at);
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value ?? 0);
  return part("hour") * 60 + part("minute");
}

/** 회사 시간대의 `dateKey` 날 `HH:MM` 이 가리키는 순간. 서머타임이 바뀌는 날도 벽시계 시각에 맞춘다. */
export function zonedWallClock(dateKey: string, hhmm: string, timezone: string): Date {
  const [hour, minute] = hhmm.split(":").map(Number);
  const minutes = (hour || 0) * 60 + (minute || 0);
  const guess = Date.parse(zonedDayStart(dateKey, timezone)) + minutes * 60_000;
  return new Date(guess + (minutes - minutesIn(timezone, guess)) * 60_000);
}

/** 보낸 기록이 있으면 그 시각, 아직이면 오늘의 발송 시각(회사 시간대). */
export function previewStamp(sentAt: string | null, sendTime: string, today: string, timezone: string): Date {
  return sentAt ? new Date(sentAt) : zonedWallClock(today, sendTime, timezone);
}

/** 회사 시간대 "HH:MM" — 브라우저 언어 자료를 읽기 전(첫 그림)에 쓰는 고정 꼴. */
export function zonedHhmm(at: Date, timezone: string): string {
  const minutes = minutesIn(timezone, at.getTime());
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** 보는 사람 언어 꼴의 시각(회사 시간대). */
export function zonedTimeFormat(localeTag: string, timezone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(localeTag, { hour: "numeric", minute: "2-digit", timeZone: timezone });
}
