/**
 * 번역 예산 · 번역 한도 알림의 「이번 달」 — 순수 모듈(서버 import 없음). 문서 24a `integration.translation_quota`.
 *
 * - 회사 한도(`organization_settings.translation_monthly_char_cap`) · 한도 알림 키(한 달 한 번)는 **회사 시간대의 달**
 *   (`organizations.timezone`, 부르는 쪽이 `readOrgLocale()` 로 읽어 넘긴다).
 * - 플랫폼 공용 바닥(DeepL 키 하나를 모든 회사가 같이 씀)은 회사마다 다른 달로 나눌 수 없다 → **플랫폼 달 하나**
 *   (`PLATFORM_BUDGET_TIMEZONE`, 지금까지와 같은 도쿄 달). 회사 값이 아니라 플랫폼(DeepL 계정) 값이다.
 * - 회사 시간대가 없거나 이상하면(Intl 이 모르는 이름) 플랫폼 달로 떨어진다 — 지금까지와 같은 동작이라 사용량이 흔들리지 않는다.
 */
import { COUNTRY_PRESETS } from "@/config/country-presets";
import { zonedDayStart, zonedToday } from "@/lib/zoned-date";

/** 플랫폼 공용 번역 바닥이 세는 달의 시간대(회사 값 아님 — DeepL 계정 하나). 플랫폼 기준 나라(JP) 프리셋의 시간대 — 글자를 직접 적지 않는다(no-new-tokyo-literal 가드). */
export const PLATFORM_BUDGET_TIMEZONE: string =
  COUNTRY_PRESETS.find((preset) => preset.countryCode === "JP")?.timezones[0] ?? "UTC";

export type MonthBounds = {
  /** "YYYY-MM" — 알림 키 · payload 의 달. */
  monthKey: string;
  /** 그 달 1일 0시(실제 오프셋, timestamptz 필터에 그대로). */
  start: string;
  /** 다음 달 1일 0시. */
  endExclusive: string;
  /** 실제로 쓴 시간대(회사 값이 이상하면 플랫폼 시간대). */
  timezone: string;
};

/** Intl 이 아는 시간대 이름인가. */
export function isValidTimezone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz.trim()) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function boundsIn(tz: string, now: Date): MonthBounds {
  const ymd = zonedToday(tz, now);
  const year = Number(ymd.slice(0, 4));
  const month = Number(ymd.slice(5, 7));
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return {
    monthKey: ymd.slice(0, 7),
    start: zonedDayStart(`${ymd.slice(0, 7)}-01`, tz),
    endExclusive: zonedDayStart(`${nextYear}-${String(nextMonth).padStart(2, "0")}-01`, tz),
    timezone: tz,
  };
}

/** 플랫폼 공용 바닥의 이번 달. */
export function platformMonthBounds(now: Date = new Date()): MonthBounds {
  return boundsIn(PLATFORM_BUDGET_TIMEZONE, now);
}

/** 회사 시간대의 이번 달. 시간대가 없거나 이상하면 플랫폼 달. */
export function orgMonthBounds(timezone: string | null | undefined, now: Date = new Date()): MonthBounds {
  if (!isValidTimezone(timezone)) return platformMonthBounds(now);
  try {
    return boundsIn(timezone, now);
  } catch {
    // 초 단위 옛 오프셋 등 zoned-date 가 못 적는 시간대 — 플랫폼 달로.
    return platformMonthBounds(now);
  }
}
