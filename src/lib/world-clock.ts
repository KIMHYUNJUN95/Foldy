/**
 * 세계 시각 · 손님 현지 시각 — 순수 로직 한 곳(2026-11-29).
 *
 * 도메인 계약: `docs/product/05-admin-web-ia.md` 「상단 줄 — 세계 시각」 ·
 *              `docs/product/47-guest-messaging.md` 「손님 현지 시각」
 *
 * 시차 · 서머타임은 **`Intl.DateTimeFormat` 의 `timeZone` 으로만** 계산한다. 고정 오프셋 표를 들고 있으면
 * 서머타임이 바뀌는 날(3월 · 10월 · 11월)마다 한 시간씩 틀린다.
 */

/*
 * 기준 = **회사 시간대**(`organizations.timezone`, 2026-12-14). 도쿄를 박지 않는다(CLAUDE.md 규칙 11) —
 * 시차를 재는 함수는 모두 기준 시간대를 인자로 받는다(기본값 없음). 서버가 `getOrgLocale()` 로 읽어 넘긴다.
 */

/** 밤 = 현지 21:00 ~ 08:00. 이 시간대엔 손님에게 연락이 실례가 될 수 있다. */
export const NIGHT_START_HOUR = 21;
export const NIGHT_END_HOUR = 8;

/**
 * 상단 줄 팝오버의 12줄 — 동 → 서(시차 순, 첫 줄 한국 · 일본은 예전 기준 자리). 고객 1번의 체크인 손님 나라 집계(2025-12~)로 고른
 * 손님이 많은 곳이다. 회사 시간대와 지금 같은 시각인 줄이 있으면 그 줄이 기준이 되어 맨 위로, 없으면 회사 시간대 줄을 맨 위에 더한다
 * (`worldClockRows`).
 */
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
  /** 기준(회사 시간대) 대비 분(+ 는 기준보다 빠름). */
  offsetMinutes: number;
  /** 기준 날짜와 비교 — 내일이면 1, 어제면 −1. */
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

/** 한 시간대의 지금 — 시각 · 낮밤 · 기준(회사 시간대) 대비 시차 · 날짜 차이. 기준은 꼭 넘긴다(기본값 없음). */
export function readZone(date: Date, timeZone: string, baseTimeZone: string): ZoneReading {
  const wall = wallClock(date, timeZone);
  const base = wallClock(date, baseTimeZone);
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

/** 기준 대비 시차 글자 — 「+2시간」 · 「−14시간」 · 「+1시간 30분」, 날짜가 다르면 「 · 내일」. 빼기는 U+2212. */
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

// ── 회사 시간대 기준 줄 · 이름 ─────────────────────────────────────────────────────

export type WorldClockZoneLabel = {
  /** 넓은 칩 · 팝오버 기준 줄 — 「미 동부 시간」 · 「日本標準時」 · 「Eastern Time」. */
  long: string;
  /** 1360px 아래 칩 — 긴 이름 · 짧은 이름 중 짧은 쪽, 4자 이하 약어(ET · JST)면 긴 이름. */
  short: string;
};

function intlZoneName(timeZone: string, locale: string, style: "longGeneric" | "shortGeneric"): string | null {
  try {
    const part = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: style })
      .formatToParts(new Date(0))
      .find((p) => p.type === "timeZoneName");
    return part?.value ?? null;
  } catch {
    return null;
  }
}

/** 「GMT+03:00」 같은 숫자 이름이면 IANA 이름 마지막 조각(「Port_Moresby」 → 「Port Moresby」)이 더 읽기 좋다. */
function ianaTail(timeZone: string): string {
  const tail = timeZone.split("/").pop() ?? timeZone;
  return tail.replace(/_/g, " ");
}

const isOffsetName = (name: string) => /^(GMT|UTC)([+−-]|$)/.test(name);
/** 「ET」 · 「JST」 같은 4자 이하 라틴 약어 — 칩에 홀로 두면 뜻을 모른다. */
const isAbbreviation = (name: string) => /^[A-Za-z]{1,4}$/.test(name);

/**
 * DB 트리거(`organizations_assert_valid_timezone`)는 통과하지만 `Intl` 이 못 읽는 이름(`Factory` · `posixrules` 등)이 있다.
 * 그런 회사는 칩을 숨긴다(도쿄로 대신 그리지 않음).
 */
export function isUsableTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

/**
 * 시간대 → 보는 사람 언어의 이름(**하드코딩 표 없음** — `Intl` 의 시간대 이름). 1월 1일 값으로 읽어 서머타임 여부로 이름이 바뀌지
 * 않는다(generic 이름이라 원래 같다). 서버에서 만들어 props 로 넘긴다 — Node · 브라우저 ICU 차이로 hydration 이 어긋나지 않게.
 */
export function timeZoneDisplayName(timeZone: string, locale: string): WorldClockZoneLabel {
  const long = intlZoneName(timeZone, locale, "longGeneric");
  const short = intlZoneName(timeZone, locale, "shortGeneric");
  const longName = long && !isOffsetName(long) ? long : ianaTail(timeZone);
  const shortCandidate = short && !isOffsetName(short) ? short : longName;
  // 좁은 칩: 둘 중 짧은 쪽. 단 4자 이하 약어(ET · JST)면 긴 쪽 — 넘침은 CSS 말줄임 + title 이 막는다.
  const shorter = shortCandidate.length < longName.length ? shortCandidate : longName;
  const shortName = isAbbreviation(shorter) ? longName : shorter;
  return { long: longName, short: shortName };
}

export type WorldClockRow =
  | { kind: "zone"; key: WorldClockZoneKey; timeZone: string; isBase: boolean; reading: ZoneReading }
  /** 목록에 회사 시간대와 같은 시각인 줄이 없을 때 맨 위에 더하는 기준 줄 — 이름은 `timeZoneDisplayName`. */
  | { kind: "org"; timeZone: string; isBase: true; reading: ZoneReading };

/**
 * 팝오버 줄 — 회사 시간대가 기준. 지금 회사와 같은 시각(시차 0)인 첫 줄이 기준이 되어 맨 위로(서울 회사 → 「한국 · 일본」,
 * 베를린 회사 → 「유럽 · 파리 · 베를린」), 없으면 회사 시간대 줄을 맨 위에 더한다. 나머지는 원래 순서(동 → 서).
 */
export function worldClockRows(date: Date, orgTimeZone: string): WorldClockRow[] {
  const rows = WORLD_CLOCK_ZONES.map(
    (zone): WorldClockRow => ({ kind: "zone", key: zone.key, timeZone: zone.timeZone, isBase: false, reading: readZone(date, zone.timeZone, orgTimeZone) }),
  );
  const baseIndex = rows.findIndex((row) => row.reading.offsetMinutes === 0 && row.reading.dayShift === 0);
  if (baseIndex >= 0) {
    const [base] = rows.splice(baseIndex, 1);
    return [{ ...base, isBase: true }, ...rows];
  }
  return [{ kind: "org", timeZone: orgTimeZone, isBase: true, reading: readZone(date, orgTimeZone, orgTimeZone) }, ...rows];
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
  // 손님 줄은 시각 · 낮밤만 쓴다(시차 글자 없음) — 기준은 그 시간대 자신.
  if (plan.kind === "single") {
    const reading = readZone(date, plan.timeZone, plan.timeZone);
    return { kind: "single", time: reading.time, isNight: reading.isNight, basisCity: plan.basisCity };
  }
  const entries = plan.zones.map((zone) => {
    const reading = readZone(date, zone.timeZone, zone.timeZone);
    return { city: zone.city, time: reading.time, isNight: reading.isNight };
  });
  return { kind: "dual", entries, isNight: entries.every((entry) => entry.isNight) };
}
