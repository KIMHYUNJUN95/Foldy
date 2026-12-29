/** 성과 화면 · 내보내기가 같이 쓰는 표기(순수) — docs/product/51e. */

import type { AiPerformanceCopy } from "@/lib/ai-performance-i18n";
import type { PerformancePart, PerformancePeriod, PerformanceTopicRow, PerformanceView, ReplyWeek } from "@/lib/ai/performance-model";
import type { Locale } from "@/lib/i18n";

export const AI_PERFORMANCE_PATH = "/admin/ai-replies/performance";

/** 기간이 든 주소 — null 이면 기본 기간. */
export const performanceHref = (period: PerformancePeriod | null): string =>
  period ? `${AI_PERFORMANCE_PATH}?from=${period.from}&to=${period.to}` : AI_PERFORMANCE_PATH;

export const fillText = (template: string, values: Record<string, string | number>): string =>
  template.replace(/\{(\w+)\}/g, (whole, key: string) => (Object.hasOwn(values, key) ? String(values[key]) : whole));

export const numberText = (n: number, locale: Locale): string => n.toLocaleString(locale);
export const countText = (n: number, copy: AiPerformanceCopy, locale: Locale): string => fillText(copy.count, { n: numberText(n, locale) });

/** 60분을 넘으면 시간으로 — 「1시간 5분」. 반올림한 분으로 나눈다(59.6분 = 1시간). */
export function durationText(minutes: number, copy: AiPerformanceCopy["replyTime"]): string {
  const total = Math.round(minutes);
  if (total < 1) return copy.underMinute;
  if (total < 60) return fillText(copy.minutes, { n: total });
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m === 0 ? fillText(copy.hours, { h }) : fillText(copy.hoursMinutes, { h, m });
}

const at = (ymd: string) => new Date(`${ymd}T00:00:00Z`);

/** 그래프 밑 짧은 날짜 — 11/23 · Nov 23. */
export function shortDate(ymd: string, locale: Locale): string {
  if (locale === "en") return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(at(ymd));
  return `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8))}`;
}

/** 문장 속 날짜 — 12월 21일 · 12月21日 · Dec 21. */
export const longDate = (ymd: string, locale: Locale): string =>
  new Intl.DateTimeFormat(locale === "en" ? "en-US" : locale, { timeZone: "UTC", month: locale === "en" ? "short" : "long", day: "numeric" }).format(at(ymd));

/** 화면에 놓을 칸 — 자동 발송이 없는 기간은 그 줄이 없고 이름도 「AI가 답변을 만듦」, 「그 밖」은 있을 때만. */
export function visibleParts(view: Pick<PerformanceView, "parts">, copy: AiPerformanceCopy["parts"]): Array<{ part: PerformancePart; name: string; desc: string | null; n: number }> {
  const sent = view.parts.auto > 0;
  return (["auto", "prepared", "staff", "nokb", "unknown", "other"] as const)
    .filter((part) => (part !== "auto" || sent) && (part !== "other" || view.parts.other > 0))
    .map((part) => ({
      part,
      name: part === "prepared" && !sent ? copy.names.made : copy.names[part],
      desc: part === "prepared" && !sent ? null : (copy.descs[part] ?? null),
      n: view.parts[part],
    }));
}

export const topicName = (row: Pick<PerformanceTopicRow, "key" | "name">, copy: AiPerformanceCopy["topics"]): string =>
  row.key === null ? copy.noTopic : (row.name ?? `${copy.removed} (${row.key})`);

export const latestWeek = (weeks: readonly ReplyWeek[]): ReplyWeek | null => weeks.findLast((week) => week.minutes !== null) ?? null;
