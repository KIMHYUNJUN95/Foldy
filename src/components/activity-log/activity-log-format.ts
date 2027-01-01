import type { ActivityLogRow } from "@/lib/activity-log-query";
import {
  activityActorText,
  activityDateText,
  activitySubjectText,
  activityTargetText,
  activityValueText,
  activityViaText,
  type ActivityChange,
  type ActivityTextContext,
} from "@/lib/activity-log-model";
import { stayNeedsYear } from "@/lib/activity-log-detail-model";
import type { Dictionary } from "@/lib/i18n";
import { localizeRoomPlaceLabel } from "@/lib/room-label-normalization";
import { isCalendarYmd } from "@/lib/tokyo-date";
import { yuraLevelsFor } from "@/lib/yura-levels-i18n";
import { zonedDateOf } from "@/lib/zoned-date";
import { WEBHOOK_PROVIDER } from "@/lib/notification-channels/webhook-payload";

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
  /** 판매 캘린더를 쓸 수 있는가(서버 `canViewOpsCalendar`) — 예약 줄 「관리 화면 열기」 주소를 고른다(`activityRowHref`). */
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
      foldySupport: { actor: view.d.foldySupportActor, team: view.d.foldySupportTeam },
      yuraLevels: yuraLevelsFor(view.localeTag),
    };
    contexts.set(view, ctx);
  }
  return ctx;
}

export function actorText(row: ActivityLogRow, d: ActivityDict): string {
  return activityActorText(row, { ...d, sources: d.sources as Record<string, string> });
}

/** 이름 옆 「유라로」 · 「유라로 되돌림」, 아니면 null. */
export function viaText(row: Pick<ActivityLogRow, "via">, d: ActivityDict): string | null {
  return activityViaText(row.via, d.yura);
}

/** 웹훅 줄의 이름 열쇠 — `integration.channel_*` + `metadata.provider = "webhook"` 일 때만(56b · 「무엇을 했는지」 = `metadata.setting`). */
export function webhookActionKey(
  row: { action: string; metadata?: Record<string, unknown> | null },
): keyof ActivityDict["webhookActions"] | null {
  const m = row.metadata;
  if (!m || m.provider !== WEBHOOK_PROVIDER) return null;
  if (row.action === "integration.channel_add") return "add";
  if (row.action === "integration.channel_remove") return "remove";
  if (row.action !== "integration.channel_event_update") return null;
  switch (m.setting) {
    case "webhook_status":
      return m.status === "paused" ? "paused" : m.status === "active" ? "active" : null;
    case "webhook_test":
      return "test";
    case "webhook_url":
      return "url";
    case "webhook_secret":
      return "secret";
    case "webhook_resend":
      return "resend";
    default:
      return null;
  }
}

export function actionText(row: Pick<ActivityLogRow, "action"> & { metadata?: Record<string, unknown> | null }, d: ActivityDict): string {
  const webhook = webhookActionKey(row);
  if (webhook) return d.webhookActions[webhook];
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
    subject: activitySubjectText(change.subject, ctx, change.field),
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
type FormatKind = "time" | "full" | "day" | "zonedDay" | "stay" | "stayYear" | "monthDay" | "date";

const FORMAT_OPTIONS: Record<FormatKind, (timeZone: string) => Intl.DateTimeFormatOptions> = {
  time: (timeZone) => ({ timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }),
  full: (timeZone) => ({ timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }),
  // 날짜 키(이미 회사 날짜) — UTC 정오로 찍는다.
  day: () => ({ timeZone: "UTC", year: "numeric", month: "long", day: "numeric", weekday: "short" }),
  // 순간 → 회사 시간대의 「2026년 12월 8일 (화)」.
  zonedDay: (timeZone) => ({ timeZone, year: "numeric", month: "long", day: "numeric", weekday: "short" }),
  // 숙박 날짜 키 — 「12월 20일 (일)」.
  stay: () => ({ timeZone: "UTC", month: "long", day: "numeric", weekday: "short" }),
  // 해가 다르거나 올해가 아닌 숙박 — 「2027년 1월 2일 (토)」.
  stayYear: () => ({ timeZone: "UTC", year: "numeric", month: "long", day: "numeric", weekday: "short" }),
  // 여러 날에 걸친 묶인 기록 줄 앞 날짜 — 「12월 8일」(회사 시간대).
  monthDay: (timeZone) => ({ timeZone, month: "long", day: "numeric" }),
  // 보관 기한 — 「2033년 12월 8일」.
  date: (timeZone) => ({ timeZone, year: "numeric", month: "long", day: "numeric" }),
};

function formatter(localeTag: string, timeZone: string, kind: FormatKind): Intl.DateTimeFormat {
  const key = `${kind}|${localeTag}|${timeZone}`;
  let fmt = formatters.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(localeTag, FORMAT_OPTIONS[kind](timeZone));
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

/** 자세히 부제 — 「2026년 12월 8일 (화) 14:32:07」(회사 시간대, 초까지). */
export function longTime(iso: string, view: ActivityView): string {
  const date = new Date(iso);
  return `${formatter(view.localeTag, view.timeZone, "zonedDay").format(date)} ${formatter(view.localeTag, view.timeZone, "time").format(date)}`;
}

/** 묶음의 처음 ~ 마지막. 같은 날이면 끝은 시각만, 한 순간이면 하나만. */
export function timeSpanText(span: { first: string; last: string }, view: ActivityView): string {
  if (span.first === span.last) return longTime(span.first, view);
  const sameDay = dateKeyIn(span.first, view.timeZone) === dateKeyIn(span.last, view.timeZone);
  const end = sameDay ? timeOfDay(span.last, view) : longTime(span.last, view);
  return view.d.detail.timeRange.replace("{start}", longTime(span.first, view)).replace("{end}", end);
}

/** 숙박 날짜 키 → 「12월 20일 (일)」, `withYear` 면 「2027년 1월 2일 (토)」. */
export function stayDayText(dateKey: string, view: ActivityView, withYear = false): string {
  return formatter(view.localeTag, view.timeZone, withYear ? "stayYear" : "stay").format(new Date(`${dateKey}T12:00:00Z`));
}

/** 숙박 「체크인 → 체크아웃」 — 해가 다르거나 올해(회사 날짜)가 아니면 둘 다 연도까지. */
export function stayRangeText(checkIn: string, checkOut: string, view: ActivityView, now: Date = new Date()): string {
  const withYear = stayNeedsYear(checkIn, checkOut, dateKeyIn(now.toISOString(), view.timeZone));
  return `${stayDayText(checkIn, view, withYear)} → ${stayDayText(checkOut, view, withYear)}`;
}

/** 묶음이 회사 날짜로 여러 날에 걸치나. */
export function spansSeveralDays(rows: ReadonlyArray<{ created_at: string }>, timeZone: string): boolean {
  const keys = new Set(rows.map((row) => dateKeyIn(row.created_at, timeZone)));
  return keys.size > 1;
}

/** 묶인 기록 한 줄의 시각 — 여러 날에 걸친 묶음이면 날짜도(「12월 8일 14:32:07」). */
export function groupedLineTime(iso: string, view: ActivityView, severalDays: boolean): string {
  const time = timeOfDay(iso, view);
  return severalDays ? `${formatter(view.localeTag, view.timeZone, "monthDay").format(new Date(iso))} ${time}` : time;
}

/** 보관 기한 순간 → 회사 시간대 날짜 「2033년 12월 8일」. */
export function retentionDateText(iso: string, view: ActivityView): string {
  return formatter(view.localeTag, view.timeZone, "date").format(new Date(iso));
}

/** 시스템 줄 「보낸 곳」 — 출처(Beds24 웹훅 …) + 알면 일의 종류(예약 상태 변경 …). */
export function systemSourceText(row: Pick<ActivityLogRow, "actor_kind" | "system_source" | "action">, d: ActivityDict): string | null {
  if (row.actor_kind !== "system") return null;
  const source = row.system_source ?? "";
  const head =
    (d.detail.sourceDetail as Record<string, string>)[source] ?? (d.sources as Record<string, string>)[source] ?? d.systemActor;
  const event = (d.detail.sourceEvents as Record<string, string>)[row.action];
  return event ? `${head} · ${event}` : head;
}

/** 회사 시간대의 날짜 키 — 날짜 줄 · 묶기용. */
export function dateKeyIn(iso: string, timeZone: string): string {
  return zonedDateOf(iso, timeZone) ?? iso.slice(0, 10);
}

/** 날짜 키 → 「2026년 12월 7일 (일)」. 이미 회사 날짜라 UTC 정오로 찍어 하루가 밀리지 않게 한다. */
export function dayLabel(dateKey: string, view: ActivityView): string {
  return formatter(view.localeTag, view.timeZone, "day").format(new Date(`${dateKey}T12:00:00Z`));
}

export type YuraCardSummary = { proposedAt: string; fields: Array<{ label: string; value: string }> };

/** 카드 값 하나(`YuraCardValue`) → 보는 사람 언어의 글. 모르는 종류 · 문구 키 · 틀린 모양은 null(날 값으로 찍지 않는다). */
function cardValueText(raw: unknown, view: ActivityView): string | null {
  if (typeof raw !== "object" || raw === null) return null;
  const value = raw as Record<string, unknown>;
  const day = (ymd: unknown) => (typeof ymd === "string" && isCalendarYmd(ymd) ? activityDateText(ymd, view.localeTag) : null);
  switch (value.t) {
    case "text":
      return typeof value.v === "string" && value.v ? value.v : null;
    case "date":
      return day(value.v);
    case "dates": {
      const [from, to] = [day(value.from), day(value.to)];
      return from && to ? `${from} – ${to}` : null;
    }
    case "time":
      return typeof value.v === "string" && !Number.isNaN(Date.parse(value.v)) ? longTime(value.v, view) : null;
    case "number":
      return typeof value.v === "number" ? new Intl.NumberFormat(view.localeTag).format(value.v) : null;
    case "building":
      return typeof value.v === "string" ? localizeRoomPlaceLabel(value.v, view.buildingLabels) : null;
    case "room":
      return typeof value.building === "string" && typeof value.room === "string" ? localizeRoomPlaceLabel(`${value.building} ${value.room}`, view.buildingLabels) : null;
    case "list": {
      const items = Array.isArray(value.v) ? value.v.map((item) => cardValueText(item, view)) : [];
      return items.length > 0 && items.every((item) => item !== null) ? items.join(" · ") : null;
    }
    default:
      return null;
  }
}

/**
 * 자세히의 「유라 확인 카드」 — 로그에 남은 요약(`metadata.yura_card`)만. 질문 글 · 카드 글은 로그에 없다.
 * 칸 이름은 활동 이력의 칸 사전(`activityLog.fields`)에서 찾고, 사전이 모르는 칸은 뺀다(날 키를 찍지 않는다).
 */
export function yuraCardSummary(row: Pick<ActivityLogRow, "via" | "metadata" | "created_at">, view: ActivityView): YuraCardSummary | null {
  const card = row.metadata.yura_card as { proposed_at?: unknown; fields?: unknown } | null | undefined;
  if (!viaText(row, view.d) || typeof card !== "object" || card === null) return null;
  const at = card.proposed_at;
  if (typeof at !== "string" || Number.isNaN(Date.parse(at))) return null;
  const names = view.d.fields as Record<string, string>;
  return {
    fields: (Array.isArray(card.fields) ? card.fields : []).flatMap((field: { label?: unknown; value?: unknown } | null) => {
      const label = typeof field?.label === "string" && Object.hasOwn(names, field.label) ? names[field.label] : null;
      const value = cardValueText(field?.value, view);
      return label && value ? [{ label, value }] : [];
    }),
    proposedAt: dateKeyIn(at, view.timeZone) === dateKeyIn(row.created_at, view.timeZone) ? timeOfDay(at, view) : longTime(at, view),
  };
}
