/**
 * 알림 엔진의 「지금 몇 시인가」 — 회사 시간대(organizations.timezone) 기준 분 단위 시각.
 *
 * 도쿄를 박지 않는다(문서 24 §6 · CLAUDE.md 규칙 11). 회사 시간대는 서버에서 `readOrgLocale()` 로 읽어 넘긴다.
 * 순수 함수라 서버 · 시험 어디서나 쓴다(쿠키 · 세션에 묶지 않음 — 문서 23 §6-1).
 */

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    formatters.set(timeZone, f);
  }
  return f;
}

/** 회사 시간대 벽시계의 하루 중 분(0~1439). */
export function minutesOfDayIn(timeZone: string, now: Date | number = new Date()): number {
  const parts = formatterFor(timeZone).formatToParts(typeof now === "number" ? new Date(now) : now);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0") % 24;
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  return hour * 60 + minute;
}

/** Postgres `time` 값(`HH:MM` · `HH:MM:SS`) → 분. 형식이 틀리면 null. */
export function timeToMinutes(value: string | null | undefined): number | null {
  if (!value) return null;
  const m = /^(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(value);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}
