import { isCalendarYmd } from "@/lib/tokyo-date";
import { fiscalPeriodNumber, type RevenueMode, type RevenueRange } from "@/lib/ops-revenue";

/**
 * 판매 캘린더 ops 내보내기(매출 · 가동률 · 두 기간 비교)의 기간 · 달 글자 — **서버가 세션 로케일로** 만든다
 * (CLAUDE.md §4b · 클라이언트는 `YYYY-MM` · 모드 · 범위 같은 날것 값만 보낸다. 2026-12-01).
 * 화면(`ops-revenue-console` 등)의 같은 이름 함수와 모양이 같아야 한다 — 바꾸면 양쪽을 함께.
 */
const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);

export function opsMonthLong(month: string, localeTag: string): string {
  return new Intl.DateTimeFormat(localeTag, { month: "long", timeZone: "UTC", year: "numeric" }).format(utc(`${month}-15`));
}

export function opsMonthShort(month: string, localeTag: string): string {
  return new Intl.DateTimeFormat(localeTag, { month: "short", timeZone: "UTC" }).format(utc(`${month}-15`));
}

function opsDayLabel(date: string, localeTag: string, withYear: boolean): string {
  return new Intl.DateTimeFormat(localeTag, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    ...(withYear ? { year: "numeric" } : {}),
  }).format(utc(date));
}

/** 「2026년 10월」 · 「FY…」 · 「2026」 · 「10월 3일 – 10월 9일」 — `fiscalTemplate` 은 `dictionary.opsRevenue.fiscalLabel`. */
export function opsPeriodLabel(mode: RevenueMode, range: RevenueRange, localeTag: string, fiscalTemplate: string): string {
  if (mode === "month") return opsMonthLong(range.from.slice(0, 7), localeTag);
  if (mode === "fiscal") {
    return fiscalTemplate
      .replace("{from}", range.from.slice(0, 7).replace("-", "."))
      .replace("{n}", String(fiscalPeriodNumber(Number(range.from.slice(0, 4)))))
      .replace("{to}", range.to.slice(0, 7).replace("-", "."));
  }
  if (mode === "year") return range.from.slice(0, 4);
  const sameYear = range.from.slice(0, 4) === range.to.slice(0, 4);
  return `${opsDayLabel(range.from, localeTag, true)} – ${opsDayLabel(range.to, localeTag, !sameYear)}`;
}

const MONTH_KEY = /^\d{4}-\d{2}$/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const MODES: readonly string[] = ["month", "fiscal", "year", "week", "custom"];

export function isOpsDay(value: unknown): value is string {
  return typeof value === "string" && ISO_DAY.test(value) && isCalendarYmd(value);
}
/** 클라이언트가 보낸 날짜 · 모드 값 검증 — 모양이 틀리면 내보내기를 거절한다. */
export function isOpsMonthKey(value: unknown): value is string {
  return typeof value === "string" && MONTH_KEY.test(value) && isCalendarYmd(`${value}-01`);
}
export function isOpsPeriod(value: unknown): value is { mode: RevenueMode; range: RevenueRange } {
  const v = value as { mode?: unknown; range?: { from?: unknown; to?: unknown } } | null;
  return (
    !!v &&
    typeof v.mode === "string" &&
    MODES.includes(v.mode) &&
    typeof v.range?.from === "string" &&
    typeof v.range?.to === "string" &&
    isOpsDay(v.range.from) &&
    isOpsDay(v.range.to)
  );
}
