import type { ActivityLogRow } from "@/lib/activity-log-query";
import {
  activitySubjectText,
  activityTargetText,
  activityValueText,
  type ActivityChange,
  type ActivityTextContext,
} from "@/lib/activity-log-model";
import type { Dictionary } from "@/lib/i18n";
import { zonedDateOf } from "@/lib/zoned-date";

/**
 * 로그 화면(PC · 모바일) 공용 그리기 도우미 — 사전 · 건물 이름 · 회사 시간대로 한 줄을 글자로 바꾼다.
 * 건물 · 방 이름은 정규 이름으로 저장돼 있어 여기서 보는 사람 언어로 바꾼다(CLAUDE.md §2).
 */

export type ActivityDict = Dictionary["activityLog"];

export type ActivityView = {
  d: ActivityDict;
  buildingLabels: Record<string, string>;
  localeTag: string;
  /** 회사 시간대(`organizations.timezone`) — 시각 · 날짜 줄은 이 시간대로. */
  timeZone: string;
  /** 회사 통화(`organizations.currency_code`) — 돈 값 표기. 못 읽었으면 null. */
  currencyCode: string | null;
  /** 예약 상태 이름(`dictionary.admin.reservationStatusLabels`). */
  statusLabels: Readonly<Record<string, string>>;
  /** 판매 캘린더를 쓸 수 있는가(서버 `canAccessOpsAdmin`) — 예약 줄 「관리 화면 열기」 주소를 고른다(`activityRowHref`). */
  salesCalendar: boolean;
};

const contexts = new WeakMap<ActivityView, ActivityTextContext>();
/** 화면 맥락 → 값 그리기 맥락(내보내기와 같은 모양). */
export function textContext(view: ActivityView): ActivityTextContext {
  let ctx = contexts.get(view);
  if (!ctx) {
    ctx = {
      buildingLabels: view.buildingLabels,
      localeTag: view.localeTag,
      currencyCode: view.currencyCode,
      statusLabels: view.statusLabels,
      statusByFeature: view.d.statusValues,
      priorityLabels: view.d.priorityValues,
      yes: view.d.ui.yes,
      no: view.d.ui.no,
      targetTypes: view.d.targetTypes as Record<string, string>,
      redacted: view.d.redacted,
    };
    contexts.set(view, ctx);
  }
  return ctx;
}

export function actorText(row: ActivityLogRow, d: ActivityDict): string {
  if (row.actor_kind === "system") {
    return (d.sources as Record<string, string>)[row.system_source ?? ""] ?? d.systemActor;
  }
  return row.actor_name?.trim() || d.unknownActor;
}

export function actionText(row: Pick<ActivityLogRow, "action">, d: ActivityDict): string {
  return (d.actions as Record<string, string>)[row.action] ?? row.action;
}

export function featureText(feature: string, d: ActivityDict): string {
  return (d.features as Record<string, string>)[feature] ?? feature;
}

export function targetText(row: ActivityLogRow, view: ActivityView): string {
  return activityTargetText(row, textContext(view)) || "—";
}

export type ChangeParts = { subject: string | null; field: string; before: string; after: string };

export function changeParts(change: ActivityChange, view: ActivityView, feature?: string | null): ChangeParts {
  const ctx = textContext(view);
  return {
    subject: activitySubjectText(change.subject, ctx),
    field: (view.d.fields as Record<string, string>)[change.field] ?? change.field,
    before: activityValueText(change.field, change.before, ctx, feature),
    after: activityValueText(change.field, change.after, ctx, feature),
  };
}

/** 표 칸 한 줄 — 첫 바뀐 칸 + 나머지 수. 바뀐 칸이 없으면 빈 글. */
export function changeSummary(
  changes: readonly ActivityChange[],
  view: ActivityView,
  feature?: string | null,
): { text: string; more: number } {
  const first = changes[0];
  if (!first) return { text: "", more: 0 };
  const parts = changeParts(first, view, feature);
  const head = [parts.subject, parts.field].filter(Boolean).join(" · ");
  return { text: `${head}  ${parts.before} → ${parts.after}`, more: changes.length - 1 };
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(localeTag: string, timeZone: string, kind: "time" | "full" | "day"): Intl.DateTimeFormat {
  const key = `${kind}|${localeTag}|${timeZone}`;
  let fmt = formatters.get(key);
  if (!fmt) {
    const options: Intl.DateTimeFormatOptions =
      kind === "time"
        ? { timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }
        : kind === "full"
          ? { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }
          : { timeZone: "UTC", year: "numeric", month: "long", day: "numeric", weekday: "short" };
    fmt = new Intl.DateTimeFormat(localeTag, options);
    formatters.set(key, fmt);
  }
  return fmt;
}

export function timeOfDay(iso: string, view: ActivityView): string {
  return formatter(view.localeTag, view.timeZone, "time").format(new Date(iso));
}

export function fullTime(iso: string, view: ActivityView): string {
  return formatter(view.localeTag, view.timeZone, "full").format(new Date(iso));
}

/** 회사 시간대의 날짜 키 — 날짜 줄 · 묶기용. */
export function dateKeyIn(iso: string, timeZone: string): string {
  return zonedDateOf(iso, timeZone) ?? iso.slice(0, 10);
}

/** 날짜 키 → 「2026년 12월 7일 (일)」. 이미 회사 날짜라 UTC 정오로 찍어 하루가 밀리지 않게 한다. */
export function dayLabel(dateKey: string, view: ActivityView): string {
  return formatter(view.localeTag, view.timeZone, "day").format(new Date(`${dateKey}T12:00:00Z`));
}
