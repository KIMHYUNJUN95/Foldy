/**
 * 세계 시각 · 손님 현지 시각 — 순수 로직 한 곳(2026-11-29).
 *
 * 도메인 계약: `docs/product/05-admin-web-ia.md` 「상단 줄 — 세계 시각」 ·
 *              `docs/product/47-guest-messaging.md` 「손님 현지 시각」
 *
 * 시차 · 서머타임은 **`Intl.DateTimeFormat` 의 `timeZone` 으로만** 계산한다. 고정 오프셋 표를 들고 있으면
 * 서머타임이 바뀌는 날(3월 · 10월 · 11월)마다 한 시간씩 틀린다.
 */

/** 기준 — 회사가 일하는 시각(한국 · 일본은 같은 시각이다). */
export const BASE_TIME_ZONE = "Asia/Tokyo";

/** 밤 = 현지 21:00 ~ 08:00. 이 시간대엔 손님에게 연락이 실례가 될 수 있다. */
export const NIGHT_START_HOUR = 21;
export const NIGHT_END_HOUR = 8;

/** 상단 줄 팝오버의 12줄 — 기준(도쿄) 먼저, 나머지는 동 → 서(시차 순). 실제 체크인 손님 나라 집계(2025-12~) 기준. */
export const WORLD_CLOCK_ZONES = [
  { key: "koreaJapan", timeZone: "Asia/Tokyo" },
  { key: "auckland", timeZone: "Pacific/Auckland" },
  { key: "sydney", timeZone: "Australia/Sydney" },
  { key: "taipei", timeZone: "Asia/Taipei" },
  { key: "bangkok", timeZone: "Asia/Bangkok" },
  { key: "india", timeZone: "Asia/Kolkata" },
  { key: "israel", timeZone: "Asia/Jerusalem" },
  { key: "paris", timeZone: "Europe/Paris" },
  { key: "london", timeZone: "Europe/London" },
  { key: "newYork", timeZone: "America/New_York" },
  { key: "losAngeles", timeZone: "America/Los_Angeles" },
  { key: "hawaii", timeZone: "Pacific/Honolulu" },
] as const;

export type WorldClockZoneKey = (typeof WORLD_CLOCK_ZONES)[number]["key"];

export type ZoneReading = {
  /** `HH:MM`(24시간). */
  time: string;
  hour: number;
  minute: number;
  isNight: boolean;
  /** 도쿄 대비 분(+ 는 도쿄보다 빠름). */
  offsetMinutes: number;
  /** 도쿄 날짜와 비교 — 내일이면 1, 어제면 −1. */
  dayShift: -1 | 0 | 1;
};

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

type WallClock = { year: number; month: number; day: number; hour: number; minute: number };

function wallClock(date: Date, timeZone: string): WallClock {
  const parts: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(date)) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour % 24, minute: parts.minute };
}

/** 그 시간대의 UTC 대비 분. 벽시계 시각을 UTC 로 읽은 값과 실제 시각의 차이(분 단위로 내림한 뒤). */
function utcOffsetMinutes(date: Date, wall: WallClock): number {
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  const minuteFloor = Math.floor(date.getTime() / 60_000) * 60_000;
  return Math.round((asUtc - minuteFloor) / 60_000);
}

function dayNumber(wall: WallClock): number {
  return Date.UTC(wall.year, wall.month - 1, wall.day) / 86_400_000;
}

export function isNightHour(hour: number): boolean {
  return hour >= NIGHT_START_HOUR || hour < NIGHT_END_HOUR;
}

/** 한 시간대의 지금 — 시각 · 낮밤 · 도쿄 대비 시차 · 날짜 차이. */
export function readZone(date: Date, timeZone: string): ZoneReading {
  const wall = wallClock(date, timeZone);
  const base = wallClock(date, BASE_TIME_ZONE);
  const shift = dayNumber(wall) - dayNumber(base);
  return {
    time: `${String(wall.hour).padStart(2, "0")}:${String(wall.minute).padStart(2, "0")}`,
    hour: wall.hour,
    minute: wall.minute,
    isNight: isNightHour(wall.hour),
    offsetMinutes: utcOffsetMinutes(date, wall) - utcOffsetMinutes(date, base),
    dayShift: shift > 0 ? 1 : shift < 0 ? -1 : 0,
  };
}

export type OffsetCopy = {
  /** 「{sign}{h}시간」 */
  offsetHours: string;
  /** 「{sign}{h}시간 {m}분」 */
  offsetHoursMinutes: string;
  /** 시차 없음(기준) */
  offsetBase: string;
  dayTomorrow: string;
  dayYesterday: string;
};

/** 도쿄 대비 시차 글자 — 「+2시간」 · 「−14시간」 · 「+1시간 30분」, 날짜가 다르면 「 · 내일」. 빼기는 U+2212. */
export function formatOffset(reading: Pick<ZoneReading, "offsetMinutes" | "dayShift">, copy: OffsetCopy): string {
  const { offsetMinutes, dayShift } = reading;
  let text: string;
  if (offsetMinutes === 0) {
    text = copy.offsetBase;
  } else {
    const sign = offsetMinutes > 0 ? "+" : "−";
    const abs = Math.abs(offsetMinutes);
    const hours = Math.floor(abs / 60);
    const minutes = abs % 60;
    text = (minutes === 0 ? copy.offsetHours : copy.offsetHoursMinutes)
      .replace("{sign}", sign)
      .replace("{h}", String(hours))
      .replace("{m}", String(minutes));
  }
  if (dayShift === 1) return `${text} · ${copy.dayTomorrow}`;
  if (dayShift === -1) return `${text} · ${copy.dayYesterday}`;
  return text;
}

// ── 손님 나라 → 시간대 ─────────────────────────────────────────────────────────

/** 손님 줄에 이름을 붙이는 도시(나라 하나에 시간대가 여럿일 때만). */
export type GuestCityKey = "sydney" | "newYork" | "losAngeles" | "toronto" | "vancouver";

export type GuestClockPlan =
  /** 한 시각. `basisCity` 가 있으면 「시드니 기준」처럼 기준 도시를 적는다. */
  | { kind: "single"; timeZone: string; basisCity: GuestCityKey | null }
  /** 동부 · 서부 두 시각을 한 줄에(미국 · 캐나다). */
  | { kind: "dual"; zones: readonly [{ city: GuestCityKey; timeZone: string }, { city: GuestCityKey; timeZone: string }] };

/**
 * 나라 코드 → 대표 시간대. **표에 없는 나라는 숨긴다**(틀린 시각을 보이느니 안 보이는 편이 낫다).
 * 한국 · 일본은 시차가 없어 표에 넣지 않는다. 시간대가 여럿인 나라는 인구가 가장 많은 쪽(인도네시아 = 자카르타 등).
 */
const COUNTRY_TIME_ZONE: Record<string, string> = {
  CN: "Asia/Shanghai",
  TW: "Asia/Taipei",
  HK: "Asia/Hong_Kong",
  MO: "Asia/Macau",
  SG: "Asia/Singapore",
  MY: "Asia/Kuala_Lumpur",
  TH: "Asia/Bangkok",
  VN: "Asia/Ho_Chi_Minh",
  PH: "Asia/Manila",
  ID: "Asia/Jakarta",
  IN: "Asia/Kolkata",
  MN: "Asia/Ulaanbaatar",
  AE: "Asia/Dubai",
  IL: "Asia/Jerusalem",
  TR: "Europe/Istanbul",
  NZ: "Pacific/Auckland",
  GB: "Europe/London",
  // 영국 번호 일부(+44 7911 …)는 전화번호 메타데이터가 건지 · 저지 · 맨섬으로 읽는다 — 시각은 런던과 같다.
  GG: "Europe/Guernsey",
  JE: "Europe/Jersey",
  IM: "Europe/Isle_of_Man",
  IE: "Europe/Dublin",
  PT: "Europe/Lisbon",
  FR: "Europe/Paris",
  DE: "Europe/Berlin",
  IT: "Europe/Rome",
  ES: "Europe/Madrid",
  NL: "Europe/Amsterdam",
  BE: "Europe/Brussels",
  CH: "Europe/Zurich",
  AT: "Europe/Vienna",
  DK: "Europe/Copenhagen",
  SE: "Europe/Stockholm",
  NO: "Europe/Oslo",
  FI: "Europe/Helsinki",
  PL: "Europe/Warsaw",
  CZ: "Europe/Prague",
  GR: "Europe/Athens",
  MX: "America/Mexico_City",
  BR: "America/Sao_Paulo",
  AR: "America/Argentina/Buenos_Aires",
};

export function guestClockPlan(countryCode: string | null | undefined): GuestClockPlan | null {
  const code = (countryCode ?? "").toUpperCase();
  if (!code || code === "KR" || code === "JP") return null;
  if (code === "AU") return { kind: "single", timeZone: "Australia/Sydney", basisCity: "sydney" };
  if (code === "US")
    return {
      kind: "dual",
      zones: [
        { city: "newYork", timeZone: "America/New_York" },
        { city: "losAngeles", timeZone: "America/Los_Angeles" },
      ],
    };
  if (code === "CA")
    return {
      kind: "dual",
      zones: [
        { city: "toronto", timeZone: "America/Toronto" },
        { city: "vancouver", timeZone: "America/Vancouver" },
      ],
    };
  const timeZone = COUNTRY_TIME_ZONE[code];
  return timeZone ? { kind: "single", timeZone, basisCity: null } : null;
}

export type GuestClockReading =
  | { kind: "single"; time: string; isNight: boolean; basisCity: GuestCityKey | null }
  | { kind: "dual"; entries: Array<{ city: GuestCityKey; time: string; isNight: boolean }>; isNight: boolean };

/** 계획 + 지금 → 화면에 그릴 값. 두 시각이면 **둘 다 밤일 때만** 밤(안내 한 줄이 헛울리지 않게). */
export function readGuestClock(plan: GuestClockPlan, date: Date): GuestClockReading {
  if (plan.kind === "single") {
    const reading = readZone(date, plan.timeZone);
    return { kind: "single", time: reading.time, isNight: reading.isNight, basisCity: plan.basisCity };
  }
  const entries = plan.zones.map((zone) => {
    const reading = readZone(date, zone.timeZone);
    return { city: zone.city, time: reading.time, isNight: reading.isNight };
  });
  return { kind: "dual", entries, isNight: entries.every((entry) => entry.isNight) };
}
