/**
 * 시간대를 인자로 받는 날짜 · 돈 표기 도우미 — PMS 0-E, **새 코드 전용**. 순수 모듈(서버 import 없음).
 * 설계: docs/engineering/17-appendix/17a-0ABE.md 「0-E — 읽기 도우미」.
 *
 *   * 시간대는 회사 값(src/lib/org-locale.ts 의 timezone)을 넘긴다. 이 파일에는 시간대 · 통화 기본값이 없다.
 *   * 고정 오프셋 문자열(도쿄 「+9시간」 같은)을 쓰지 않는다 — 그날 0시의 실제 오프셋을 Intl(`timeZoneName: "longOffset"`)로 구한다(일광절약 시간대 대응).
 *   * 지금 도쿄 고정 도우미(src/lib/tokyo-date.ts)는 그대로 — 바꾸는 일은 0-E 범위 밖(17a 「도쿄 도우미 목록」).
 */

const ymdFormatters = new Map<string, Intl.DateTimeFormat>();
const offsetFormatters = new Map<string, Intl.DateTimeFormat>();
const partsFormatters = new Map<string, Intl.DateTimeFormat>();

function ymdFormatter(tz: string): Intl.DateTimeFormat {
  let f = ymdFormatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
    ymdFormatters.set(tz, f);
  }
  return f;
}

function offsetFormatter(tz: string): Intl.DateTimeFormat {
  let f = offsetFormatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longOffset" });
    offsetFormatters.set(tz, f);
  }
  return f;
}

function partsFormatter(tz: string): Intl.DateTimeFormat {
  let f = partsFormatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    partsFormatters.set(tz, f);
  }
  return f;
}

/** 그 순간의 그 시간대 오프셋 문자열(예: "-04:00" · "+05:30" · "+00:00"). */
function offsetLabelAt(ms: number, tz: string): string {
  const name = offsetFormatter(tz).formatToParts(ms).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  const m = /^GMT(?:([+-])(\d{1,2})(?::?(\d{2}))?(?::?(\d{2}))?)?$/.exec(name);
  if (!m || !m[1]) return "+00:00";
  if (m[4] && m[4] !== "00") {
    // 초 단위 오프셋(옛 LMT) — 문자열로 정확히 못 적으므로 호출부가 UTC 로 쓴다.
    throw new Error(`unsupported_offset: ${name}`);
  }
  return `${m[1]}${m[2].padStart(2, "0")}:${m[3] ?? "00"}`;
}

function offsetMsAt(ms: number, tz: string): number {
  const label = offsetLabelAt(ms, tz);
  const sign = label.startsWith("-") ? -1 : 1;
  const [h, mi] = label.slice(1).split(":").map(Number);
  return sign * (h * 60 + mi) * 60_000;
}

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 년 · 월 · 일 → UTC ms. Date.UTC 는 0~99 년을 1900 년대로 읽으므로 setUTCFullYear 로 만든다. */
function utcMs(y: number, mo: number, d: number): number {
  const date = new Date(0);
  date.setUTCFullYear(y, mo - 1, d);
  return date.getTime();
}

/** "YYYY-MM-DD"(0001~9999 년, 달력에 실제로 있는 날)만 받는다. 아니면 invalid_date_key. */
function parseDateKey(dateKey: string): [number, number, number] {
  const m = DATE_KEY.exec(dateKey);
  if (!m) throw new Error(`invalid_date_key: ${dateKey}`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const back = new Date(utcMs(y, mo, d));
  if (y < 1 || back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) {
    throw new Error(`invalid_date_key: ${dateKey}`);
  }
  return [y, mo, d];
}

function nextDateKey(dateKey: string): string {
  const [y, mo, d] = parseDateKey(dateKey);
  const next = new Date(utcMs(y, mo, d + 1));
  const ny = next.getUTCFullYear();
  // 9999-12-31 의 다음 날은 5자리 년이라 날짜 키로 못 적는다.
  if (ny > 9999) throw new Error(`invalid_date_key: ${dateKey} (no next day)`);
  return `${String(ny).padStart(4, "0")}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-${String(next.getUTCDate()).padStart(2, "0")}`;
}

/** 그 날(시간대 달력)의 첫 순간(ms). 0시가 일광절약으로 없는 날은 그날 첫 순간(전환 시각). */
function dayStartMs(dateKey: string, tz: string): number {
  const [y, mo, d] = parseDateKey(dateKey);
  const wall = utcMs(y, mo, d);
  const first = wall - offsetMsAt(wall, tz);
  const second = wall - offsetMsAt(first, tz);
  const candidates = [...new Set([first, second, wall - offsetMsAt(second, tz)])].sort((a, b) => a - b);
  const hit = candidates.find((ms) => zonedDateOf(ms, tz) === dateKey);
  if (hit === undefined) throw new Error(`day_start_not_found: ${dateKey} ${tz}`);
  return hit;
}

/** 순간을 그 시간대 벽시계 + 실제 오프셋 문자열로("2026-03-08T00:00:00-05:00"). timestamptz 필터에 그대로 쓴다. */
function formatZonedInstant(ms: number, tz: string): string {
  const parts = Object.fromEntries(partsFormatter(tz).formatToParts(ms).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offsetLabelAt(ms, tz)}`;
}

/** 그 시간대의 오늘(YYYY-MM-DD). */
export function zonedToday(tz: string, now: Date | number = new Date()): string {
  return ymdFormatter(tz).format(typeof now === "number" ? now : now.getTime());
}

/**
 * timestamptz(ISO 문자열 · ms)가 그 시간대 달력으로 몇 일인지(YYYY-MM-DD). null · 잘못된 값은 null.
 * 날짜만 있는 문자열("2026-03-08")은 오류 — Date.parse 가 UTC 0시로 읽어 서쪽 시간대에서 전날이 된다. 이미 날짜 키면 그대로 쓴다.
 */
export function zonedDateOf(value: string | number | null, tz: string): string | null {
  if (value === null || value === "") return null;
  if (typeof value === "string" && DATE_KEY.test(value)) {
    throw new Error(`date_only_not_instant: ${value}`);
  }
  const ms = typeof value === "number" ? value : Date.parse(value);
  if (Number.isNaN(ms)) return null;
  return ymdFormatter(tz).format(ms);
}

/** 그 날의 시작 경계(그날 0시, 실제 오프셋). `gte` 와 함께 쓴다. */
export function zonedDayStart(dateKey: string, tz: string): string {
  return formatZonedInstant(dayStartMs(dateKey, tz), tz);
}

/** 그 날을 **포함**하는 끝 경계(= 다음 날 시작). `lt` 와 함께 쓴다. */
export function zonedDayEndExclusive(dateKey: string, tz: string): string {
  return formatZonedInstant(dayStartMs(nextDateKey(dateKey), tz), tz);
}

export type ZonedClock = {
  /** YYYY-MM-DD (그 시간대 달력) */
  date: string;
  /** 그날 벽시계의 분(0 ~ 1439) */
  minutes: number;
  /** ISO 1=월 … 7=일 */
  weekday: number;
};

/** 그 순간의 그 시간대 벽시계 — 날짜 · 그날 분 · 요일. */
export function zonedClock(now: Date | number, tz: string): ZonedClock {
  const ms = typeof now === "number" ? now : now.getTime();
  const parts = Object.fromEntries(partsFormatter(tz).formatToParts(ms).map((p) => [p.type, p.value]));
  const day = new Date(utcMs(Number(parts.year), Number(parts.month), Number(parts.day))).getUTCDay();
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: (Number(parts.hour) % 24) * 60 + Number(parts.minute),
    weekday: day === 0 ? 7 : day,
  };
}

const HHMM = /^(\d{1,2}):(\d{2})(?::\d{2})?$/;

/**
 * 그 시간대 달력의 `dateKey` 날 벽시계 `HH:MM` 이 가리키는 순간.
 *
 *   * 일광절약 **시작일**에 그 시각이 없으면(예: 02:30) → 그 뒤 **처음 오는 실제 시각**(전환 순간, 예: 03:00).
 *   * 일광절약 **끝나는 날**에 그 시각이 두 번 오면(예: 01:30) → **앞의 것**(먼저 오는 순간).
 *
 * 고정 오프셋을 쓰지 않는다 — 그날 시작과 다음 날 시작의 실제 오프셋으로 후보를 만들고, 벽시계가 맞는 것을 고른다.
 */
export function zonedInstant(dateKey: string, hhmm: string, tz: string): Date {
  const [y, mo, d] = parseDateKey(dateKey);
  const m = HHMM.exec(hhmm);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(`invalid_time: ${hhmm}`);
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  const wall = utcMs(y, mo, d) + minutes * 60_000;
  // 하루 안의 오프셋은 많아야 둘(전환 전 · 후) — 그날 시작 직전(0시가 없는 날 대비) · 그날 시작 · 다음 날 시작에서 읽는다.
  const start = dayStartMs(dateKey, tz);
  const offsets = [offsetMsAt(start - 1, tz), offsetMsAt(start, tz), offsetMsAt(dayStartMs(nextDateKey(dateKey), tz), tz)];
  const candidates = [...new Set(offsets.map((offset) => wall - offset))].sort((a, b) => a - b);
  const hit = candidates.find((ms) => {
    const clock = zonedClock(ms, tz);
    return clock.date === dateKey && clock.minutes === minutes;
  });
  if (hit !== undefined) return new Date(hit);
  // 없는 시각(시계가 앞으로 건너뛴 구간) — 오프셋이 바뀌는 첫 순간을 찾는다(그 뒤 처음 오는 실제 시각).
  let lo = candidates[0];
  let hi = candidates[candidates.length - 1];
  const target = offsetMsAt(hi, tz);
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (offsetMsAt(mid, tz) === target) hi = mid;
    else lo = mid;
  }
  return new Date(hi);
}

/** 돈 표기 — 통화별 소수 자릿수는 Intl 이 안다(엔 0 · 달러 2). locale 은 화면 언어("ko" · "ja" · "en"). */
export function formatMoney(amount: number, currencyCode: string, locale: string): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency: currencyCode }).format(amount);
}
