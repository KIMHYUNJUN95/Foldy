/**
 * 알림 설정 화면(N4) 순수 규칙 — 서버 로더(`settings-view.ts`) · 액션(`src/actions/notification-settings.ts`) · 화면이 같이 쓴다.
 * DB · 세션 · 회사 값 없음(클라이언트에서 import 해도 된다). 문서: docs/planning/24 §8 N4 · §9, 24a §3-5.
 *
 * - 회사 설정 묶음 6개(손님 · 청소 · 수리 · 직원 · 돈 · 기타) — 사건 키 → 묶음.
 * - 회사 「얼마나 급한가요」 3개 ↔ 표 칸(channels · digest). 추천과 같으면 칸을 비운다(null = 추천 그대로).
 * - 개인 「사건별」 3개(바로 · 아침 요약 · 끔) ↔ mode(null/on · digest · off).
 * - 기능이 꺼진 회사엔 그 기능 알림을 숨긴다(셀프 체크인 · 손님 AI · 할 일 · 업무일지 · 제안함, 출처 기능이 아직 없는 사건).
 */
import { tierCan, type OrgTier } from "@/config/capabilities";
import type { FeatureKey } from "@/config/features";
import {
  LOWERABLE_OS_LEVELS,
  NOTIFICATION_CATALOG,
  catalogEntry,
  effectiveOsLevel,
  osLevelRank,
  type NotificationCatalogEntry,
  type NotificationChannel,
  type NotificationOsLevel,
} from "@/lib/notifications/catalog";
import { orgDigestAllowed, type DeliveryStyle } from "@/lib/notifications/recipients";

export const SETTING_GROUPS = ["guest", "cleaning", "maintenance", "staff", "money", "other"] as const;
export type SettingGroup = (typeof SETTING_GROUPS)[number];

const GROUP_PREFIX: readonly [string, SettingGroup][] = [
  ["guest_message.", "guest"],
  ["guest_ai.", "guest"],
  ["checkin.", "guest"],
  ["checkout.", "guest"],
  ["cleaning.", "cleaning"],
  ["reservation.", "cleaning"],
  ["maintenance.", "maintenance"],
  ["leave.", "staff"],
  ["attendance.", "staff"],
  ["staff_document.", "staff"],
  ["residence_card.", "staff"],
  ["member.", "staff"],
  ["payroll.", "staff"],
  ["order.", "money"],
];

export function settingGroupOf(key: string): SettingGroup {
  return GROUP_PREFIX.find(([prefix]) => key.startsWith(prefix))?.[1] ?? "other";
}

/** 사건이 기대는 기능. null = 늘 있음. 'pending' = 보내는 곳이 아직 없는 사건(목록에만 있음). */
export type EventSource = FeatureKey | "self_checkin" | "guest_ai" | "pending";

const SOURCE: Readonly<Record<string, EventSource>> = {
  "guest_message.ai_handoff": "guest_ai",
  // 3순위 중 보내는 곳이 아직 없는 사건 — 개인 목록에 「켜면 받음」으로 두면 켜도 아무것도 안 온다. 연결하면 여기서 뺀다.
  "daily_report.slack_result": "work_report",
  "suggestion.activity": "suggestions",
  "project.invited": "tasks",
};

export function eventSource(key: string): EventSource | null {
  if (SOURCE[key]) return SOURCE[key];
  if (key.startsWith("checkin.") || key.startsWith("checkout.")) return "self_checkin";
  if (key.startsWith("task.")) return "tasks";
  return null;
}

export type SourceFlags = { features: readonly FeatureKey[]; selfCheckin: boolean; guestAi: boolean };

export function eventAvailable(key: string, flags: SourceFlags): boolean {
  const source = eventSource(key);
  if (source === null) return true;
  if (source === "pending") return false;
  if (source === "self_checkin") return flags.selfCheckin;
  if (source === "guest_ai") return flags.guestAi;
  return flags.features.includes(source);
}

/** 셀프 체크인 · 손님 AI 가 꺼져 숨긴 알림이 있나 — 회사 화면 「켜면 여기에 나타나요」 안내. */
export function hasHiddenOptionalSources(flags: SourceFlags): boolean {
  return !flags.selfCheckin || !flags.guestAi;
}

/** 화면 목록에서 빼는 사건 — 아침 요약은 「모든 알림 공통」 줄이 맡는다. */
const NOT_LISTED = new Set(["summary.morning"]);

/**
 * 회사 설정 표에 나오는 사건(1 · 2순위, 기능 켜진 것). 3순위는 따라가기 · 개인 켜기만이라 회사 표에 없다 —
 * 단 「알리기 시작」 기준 분이 있는 3순위(출근 늦음)는 그 칸만 있는 줄로 나온다(묶음 4-b, `companyTriggerOnly`).
 */
export function companyEventEntries(flags: SourceFlags): NotificationCatalogEntry[] {
  return NOTIFICATION_CATALOG.filter((e) => companyListed(e) && eventAvailable(e.key, flags));
}

/** 회사 표의 3순위 줄 — 받는 방법 · 잠금은 없고 「알리기 시작」만 바꾼다(서버도 그 칸만 받는다). */
export function companyTriggerOnly(entry: Pick<NotificationCatalogEntry, "key" | "priority">): boolean {
  return entry.priority === 3 && Boolean(TRIGGER_MINUTE_EVENTS[entry.key]);
}

function companyListed(entry: NotificationCatalogEntry): boolean {
  return !NOT_LISTED.has(entry.key) && (entry.priority !== 3 || companyTriggerOnly(entry));
}

// ── 회사 「얼마나 급한가요」 ──────────────────────────────────────────────

/** 넘기는 분 상한(서버 검사 · 화면 입력이 같이 쓴다 — DB 체크와 같은 값). */
export const MAX_ESCALATION_MINUTES = 1440;

export const ORG_URGENCIES = ["urgent", "normal", "digest"] as const;
export type OrgUrgency = (typeof ORG_URGENCIES)[number];

export type OrgEventRow = {
  enabled?: boolean | null;
  locked?: boolean | null;
  channels?: readonly string[] | null;
  digest?: boolean | null;
  escalation_minutes?: number | null;
  escalation_minutes_final?: number | null;
  reference_time?: string | null;
  os_level?: string | null;
  trigger_minutes?: number | null;
};

export function recommendedUrgency(entry: NotificationCatalogEntry): OrgUrgency {
  return entry.defaultChannels.includes("push") ? "urgent" : "normal";
}

export function effectiveLocked(entry: NotificationCatalogEntry, row: OrgEventRow | undefined): boolean {
  return row?.locked ?? entry.locked ?? false;
}

export function orgUrgencyOf(entry: NotificationCatalogEntry, row: OrgEventRow | undefined): OrgUrgency {
  const locked = effectiveLocked(entry, row);
  if (row?.digest === true && orgDigestAllowed(entry, locked)) return "digest";
  // 앱 안 알림만인 사건(N7 일반 공지)은 「급해요」(푸시)가 없다 — 예전 줄에 push 가 있어도 보통으로 보여 준다.
  if (entry.inAppOnly) return "normal";
  if (row?.channels) return row.channels.includes("push") ? "urgent" : "normal";
  return recommendedUrgency(entry);
}

/**
 * 「얼마나 급한가요」 → 표 칸. 추천과 같으면 channels = null(추천 그대로). 「아침에 한 번에」는 잠금 · ★ 급함이면 null(쓸 수 없음).
 */
export function orgFieldsForUrgency(
  entry: NotificationCatalogEntry,
  urgency: OrgUrgency,
  locked: boolean,
): { channels: NotificationChannel[] | null; digest: boolean | null } | null {
  if (urgency === "digest") {
    if (!orgDigestAllowed(entry, locked)) return null;
    return { channels: null, digest: true };
  }
  if (urgency === "urgent" && entry.inAppOnly) return null;
  if (urgency === recommendedUrgency(entry)) return { channels: null, digest: null };
  return { channels: urgency === "urgent" ? ["in_app", "push"] : ["in_app"], digest: null };
}

/** 추천 설정에서 바뀌었나(「바꿈」 표시 · 「추천으로 되돌리기」). */
export function orgRowChanged(entry: NotificationCatalogEntry, row: OrgEventRow | undefined): boolean {
  if (!row) return false;
  if (row.enabled === false) return true;
  if (row.locked != null && row.locked !== (entry.locked ?? false)) return true;
  if (orgUrgencyOf(entry, row) !== recommendedUrgency(entry)) return true;
  if (row.escalation_minutes != null && row.escalation_minutes !== entry.urgent?.escalationMinutes) return true;
  if (row.escalation_minutes_final != null && row.escalation_minutes_final !== (entry.urgent?.escalationMinutesFinal ?? entry.urgent?.escalationMinutes))
    return true;
  if (row.reference_time != null && row.reference_time.slice(0, 5) !== DEFAULT_REFERENCE_TIMES[entry.key]) return true;
  if (effectiveOsLevel(entry, row.os_level) !== entry.osLevel) return true;
  const trigger = TRIGGER_MINUTE_EVENTS[entry.key];
  if (trigger && row.trigger_minutes != null && row.trigger_minutes !== trigger.defaultMinutes) return true;
  return false;
}

// ── 「언제부터 알릴까요」 기준 분(notification_org_settings.trigger_minutes) ─────────

/** DB 체크(202701020101)와 같은 범위 — 1분 ~ 7일. */
export const MIN_TRIGGER_MINUTES = 1;
export const MAX_TRIGGER_MINUTES = 10080;

export type TriggerMinuteRule = {
  /** 제품 기본(null 일 때 보내는 곳 · SQL 후보 함수가 쓰는 값 — 회사 값이 아니다). */
  defaultMinutes: number;
  /** 화면 단위 — 분으로 고르기 · 시간으로 고르기(저장은 늘 분). */
  unit: "minutes" | "hours";
  /** 화면 고르기 칸(분). 서버는 범위만 본다(DB 체크와 같게). */
  options: readonly number[];
};

/**
 * 회사가 기준 분을 바꿀 수 있는 사건 — DB 체크가 허용하는 키와 같아야 한다(다른 키에 값을 쓰면 DB 가 거절).
 * 손님 답 없음 기본 10분(SQL `notification_guest_stalled_candidates` 의 coalesce 10) · 재고 소식 없음 기본 12시간.
 */
export const TRIGGER_MINUTE_EVENTS: Readonly<Record<string, TriggerMinuteRule>> = {
  "guest_message.stalled": { defaultMinutes: 10, unit: "minutes", options: [5, 10, 15, 30, 60] },
  "integration.inventory_webhook_missing": { defaultMinutes: 12 * 60, unit: "hours", options: [6 * 60, 12 * 60, 24 * 60, 48 * 60] },
  // 출근 늦음 — 근무 시작 + N분까지 출근 기록이 없으면(묶음 4-b). DB 체크는 1~1440.
  "attendance.late": { defaultMinutes: 10, unit: "minutes", options: [5, 10, 15, 30, 60] },
};

export function validTriggerMinutes(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= MIN_TRIGGER_MINUTES && value <= MAX_TRIGGER_MINUTES;
}

/**
 * 회사 화면 저장 묶음의 `triggerMinutes` — 화면(`company-settings.tsx` eventPatch)과 시험이 같이 쓴다.
 * 지금 보이는 값과 같으면 undefined(안 보냄), 추천(제품 기본)으로 고르면 null(기본 따라가기), 아니면 그 분.
 */
export function triggerPatch(trigger: CompanyEventView["trigger"], next: number | null | undefined): number | null | undefined {
  if (!trigger || next == null || next === trigger.minutes) return undefined;
  return next === trigger.defaultMinutes ? null : next;
}

/** 화면 값 → 저장 칸. 기본과 같으면 null(제품 기본을 따라감). */
export function storedTriggerMinutes(key: string, minutes: number): number | null {
  return TRIGGER_MINUTE_EVENTS[key]?.defaultMinutes === minutes ? null : minutes;
}

/** 회사 설정 「기준 시각」이 있는 사건과 제품 기본(보내는 곳의 기본값과 같은 값 — 회사 값이 아니다). */
export const DEFAULT_REFERENCE_TIMES: Readonly<Record<string, string>> = {
  "attendance.missing_clock_out": "18:30",
  "lost_item.dispose_soon": "09:00",
  "payroll.approval_overdue": "09:00",
  "task.due_soon": "08:00",
  "residence_card.expiring": "08:00",
  "summary.morning": "08:00",
  "cleaning.overdue": "16:00",
};

// ── 누가 받나요 ──────────────────────────────────────────────────────────

export type WhoKind = "holders" | "self" | "self_and_holders" | "admins" | "audience";
export type WhoSummary = { kind: WhoKind; count: number };

/** 받는 사람 규칙 → 화면 한 줄 + 지금 그 권한이 있는 활성 멤버 수(단계로 센다 — 근무 중 · 건물 줄이기 전). */
export function whoSummary(entry: NotificationCatalogEntry, memberTiers: readonly OrgTier[]): WhoSummary {
  const r = entry.recipients;
  const holders = (anyOf: readonly string[], allOf?: readonly string[]) =>
    memberTiers.filter(
      (t) =>
        anyOf.some((c) => tierCan(t, c as Parameters<typeof tierCan>[1])) &&
        (allOf ?? []).every((c) => tierCan(t, c as Parameters<typeof tierCan>[1])),
    ).length;
  switch (r.kind) {
    case "capability":
      return { kind: "holders", count: holders(r.anyOf, r.allOf) };
    case "subject_and_capability":
      return { kind: "self_and_holders", count: holders(r.anyOf, r.allOf) };
    case "subject":
      return { kind: "self", count: 0 };
    case "admin_tier":
      return { kind: "admins", count: memberTiers.filter((t) => t === "admin").length };
    case "audience":
    case "members":
      return { kind: "audience", count: 0 };
  }
}

// ── 개인 「사건별」 ──────────────────────────────────────────────────────

export const PERSONAL_MODES = ["instant", "follow", "digest", "off"] as const;
export type PersonalMode = (typeof PERSONAL_MODES)[number];

/**
 * 저장 칸 → 화면 값. `followDefault`(3순위)는 엔진 3순위 규칙과 같게 — 사건 줄 「on」 = 바로(따라가지 않는 일도),
 * 비었음 = 따라갈 때만(처음 상태), 「off」 = 받지 않기(따라가기 알림까지 막음). 전체 줄 '*' 「on」은 보지 않는다.
 */
export function personalModeOf(mode: string | null | undefined, followDefault = false): PersonalMode {
  if (followDefault) return mode === "on" ? "instant" : mode === "off" ? "off" : "follow";
  return mode === "digest" ? "digest" : mode === "off" ? "off" : "instant";
}

/** 화면 값 → 저장 칸. 기본값과 같으면 null(기본을 따라감). */
export function storedModeFor(mode: PersonalMode, followDefault = false): "on" | "digest" | "off" | null {
  if (followDefault) return mode === "instant" ? "on" : mode === "off" ? "off" : mode === "digest" ? "digest" : null;
  return mode === "instant" || mode === "follow" ? null : mode;
}

/** 이 줄의 기본 값 — 3순위는 따라갈 때만, 나머지는 바로. */
export function personalDefaultMode(followDefault: boolean): PersonalMode {
  return followDefault ? "follow" : "instant";
}

/** 3순위(따라가기 · 개인 켜기만) — 개인 목록에서 「따라갈 때만」이 기본인 줄. */
export function personalFollowDefault(entry: NotificationCatalogEntry): boolean {
  return entry.priority === 3;
}

/** 3순위 당사자 줄(`subject` · `subject_and_capability`) — 당사자는 「따라갈 때만」이어도 받는다(`planRecipients` 3순위). */
export function personalSubjectAuto(entry: NotificationCatalogEntry): boolean {
  return entry.priority === 3 && (entry.recipients.kind === "subject" || entry.recipients.kind === "subject_and_capability");
}

/**
 * 개인이 「아침에 한 번에」를 고를 수 있나 — 잠금 · ★ 급함 · 손님이 기다리는 알림(손님 묶음)은 바로만.
 * 「받지 않기」는 잠금만 막는다.
 */
export function personalDigestAllowed(entry: NotificationCatalogEntry, locked: boolean): boolean {
  // 3순위는 사건 줄 「on」 또는 따라가기로만 받는다(엔진) — 「아침에 한 번에」는 선택지에 없다.
  if (personalFollowDefault(entry)) return false;
  return !locked && !entry.urgent && settingGroupOf(entry.key) !== "guest";
}

/** 이 단계가 받을 수 있는 사건인가(개인 화면 목록). 공지 대상 · 당사자 · 멤버 사건은 누구나. */
export function eventVisibleToTier(entry: NotificationCatalogEntry, tier: OrgTier): boolean {
  const r = entry.recipients;
  switch (r.kind) {
    case "capability":
      return r.anyOf.some((c) => tierCan(tier, c)) && (r.allOf ?? []).every((c) => tierCan(tier, c));
    case "admin_tier":
      return tier === "admin";
    case "subject":
    case "subject_and_capability":
    case "audience":
    case "members":
      return true;
  }
}

/** 개인 목록 — 회사 표의 1 · 2순위 + 이 단계가 볼 수 있는 3순위(기본 꺼짐 줄, 기능 켜진 것). */
export function personalEventEntries(tier: OrgTier, flags: SourceFlags): NotificationCatalogEntry[] {
  return NOTIFICATION_CATALOG.filter(
    (e) => !NOT_LISTED.has(e.key) && eventAvailable(e.key, flags) && eventVisibleToTier(e, tier),
  );
}

// ── 화면 데이터(직렬화되는 모양) ────────────────────────────────────────

export type PersonalEventView = {
  key: string;
  group: SettingGroup;
  locked: boolean;
  mode: PersonalMode;
  digestAllowed: boolean;
  /** 3순위 — 기본 「따라갈 때만」(바로 · 따라갈 때만 · 받지 않기). 「바꿈」 세기 · 기본 값이 이것으로 정해진다. */
  followDefault: boolean;
  /** 앱 안에서만(푸시 없음, N7 일반 공지) — 화면이 안내 한 줄을 붙인다. */
  inAppOnly: boolean;
  /** 3순위 당사자 사건 — 내 일이면 따라가지 않아도 받는다(엔진 당사자 규칙). 화면이 안내 한 줄을 붙인다. */
  subjectAuto: boolean;
};

export type PersonalSettingsView = {
  storedStyle: DeliveryStyle | null;
  style: DeliveryStyle;
  /** 단계 기본(「추천」 표시) — 이것과 같은 값을 고르면 저장 칸을 비운다(추천을 따라감). */
  recommendedStyle: DeliveryStyle;
  quietStart: string | null;
  quietEnd: string | null;
  /** 이 사람이 받는 잠금 알림(항상 받는 알림). */
  alwaysOn: string[];
  events: PersonalEventView[];
  followCount: number;
  /** 새 예약 개인 조건(묶음 4-b) — 새 예약 줄이 개인 목록에 있을 때만. null = 칸 숨김(새 칸이 없는 DB · 줄 없음). */
  reservationFilter: ReservationFilter | null;
};

export type CompanyEventView = {
  key: string;
  group: SettingGroup;
  priority: 1 | 2 | 3;
  enabled: boolean;
  locked: boolean;
  catalogLocked: boolean;
  urgency: OrgUrgency;
  recommendedUrgency: OrgUrgency;
  digestAllowed: boolean;
  /** 「급해요」(푸시)를 고를 수 있나 — 앱 안 알림만인 사건은 아니다(서버도 거절). */
  urgentAllowed: boolean;
  /** ★ 급함 — 넘기는 분 두 칸. 아니면 null. */
  escalation: { first: number; final: number; defaultFirst: number; defaultFinal: number } | null;
  referenceTime: string | null;
  defaultReferenceTime: string | null;
  /** 「언제부터 알릴까요」 기준 분 — 바꿀 수 있는 사건만(아니면 null). options 에 지금 값이 늘 들어 있다. */
  trigger: { minutes: number; defaultMinutes: number; unit: "minutes" | "hours"; options: number[] } | null;
  /** B1 휴대폰 알림 단계(24b §1-1) — 지금 값 · 추천 · 고를 수 있는 낮은 단계들(추천 아래만). */
  osLevel: NotificationOsLevel;
  recommendedOsLevel: NotificationOsLevel;
  lowerOsLevels: NotificationOsLevel[];
  who: WhoSummary;
  changed: boolean;
};

export type CompanyWideView = {
  offHoursUrgent: "digest" | "push";
  workDayStart: string | null;
  workDayEnd: string | null;
  morningSummaryTime: string;
  /** B1 잠금 화면 미리보기 회사 기본 + 잠금(24b §1-3). */
  previewLevel: "title_only" | "safe" | "full";
  previewLocked: boolean;
  /** 알림 보관 기간(일, 묶음 4-b). null 이면 칸을 숨긴다(새 칸이 없는 DB). */
  retentionDays: RetentionDays | null;
  changed: boolean;
};

export type CompanySettingsView = {
  events: CompanyEventView[];
  wide: CompanyWideView;
  memberCount: number;
  adminCount: number;
  /** 셀프 체크인 · 손님 AI 가 꺼져 숨긴 알림이 있다. */
  hiddenOptional: boolean;
  /** 잠금(직원이 끌 수 있는지)을 바꿀 수 있는 사람 — 어드민 단계만. */
  canChangeLock: boolean;
  /**
   * 근무 외 직원 호출 받는 사람(2026-12-16) — 직원 호출 줄이 보일 때만(셀프 체크인 쓰는 회사). 대시보드만 고르기 칸을 그린다.
   * `options` = 지금 받을 수 있는 사람(활성 · checkin.call 단계), `selected` = 그중 고른 사람(권한을 잃은 옛 줄은 빠진 값).
   */
  offHoursCall: OffHoursCallView | null;
};

export type OffHoursCallView = {
  eventKey: string;
  options: { userId: string; name: string; tier: OrgTier }[];
  selected: string[];
  /** 목록에 남았지만 지금은 받을 수 없는 사람 수(권한 잃음 · 비활성) — 저장하면 정리된다. */
  staleCount: number;
};

export type NotificationSettingsView = {
  personal: PersonalSettingsView;
  company: CompanySettingsView | null;
};

/** 회사 사건 줄 하나 → 화면 데이터. */
export function companyEventView(
  entry: NotificationCatalogEntry,
  row: OrgEventRow | undefined,
  memberTiers: readonly OrgTier[],
): CompanyEventView {
  const locked = effectiveLocked(entry, row);
  const defaultFirst = entry.urgent?.escalationMinutes ?? 0;
  const defaultFinal = entry.urgent?.escalationMinutesFinal ?? defaultFirst;
  const first = row?.escalation_minutes ?? defaultFirst;
  return {
    key: entry.key,
    group: settingGroupOf(entry.key),
    priority: entry.priority,
    enabled: row?.enabled !== false,
    locked,
    catalogLocked: entry.locked ?? false,
    urgency: orgUrgencyOf(entry, row),
    recommendedUrgency: recommendedUrgency(entry),
    digestAllowed: orgDigestAllowed(entry, locked),
    urgentAllowed: !entry.inAppOnly,
    escalation: entry.urgent
      ? { first, final: row?.escalation_minutes_final ?? (entry.urgent.escalationMinutesFinal ?? first), defaultFirst, defaultFinal }
      : null,
    referenceTime: row?.reference_time ? row.reference_time.slice(0, 5) : (DEFAULT_REFERENCE_TIMES[entry.key] ?? null),
    defaultReferenceTime: DEFAULT_REFERENCE_TIMES[entry.key] ?? null,
    trigger: triggerView(entry.key, row?.trigger_minutes),
    osLevel: effectiveOsLevel(entry, row?.os_level),
    recommendedOsLevel: entry.osLevel,
    lowerOsLevels: LOWERABLE_OS_LEVELS.filter((level) => osLevelRank(level) < osLevelRank(entry.osLevel)),
    who: whoSummary(entry, memberTiers),
    changed: orgRowChanged(entry, row),
  };
}

function triggerView(key: string, stored: number | null | undefined): CompanyEventView["trigger"] {
  const rule = TRIGGER_MINUTE_EVENTS[key];
  if (!rule) return null;
  const minutes = validTriggerMinutes(stored) ? stored : rule.defaultMinutes;
  const options = [...new Set([...rule.options, minutes])].sort((a, b) => a - b);
  return { minutes, defaultMinutes: rule.defaultMinutes, unit: rule.unit, options };
}

/** 설정이 받는 사건 키. 회사 표는 1 · 2순위만, 개인은 3순위(기본 꺼짐 줄)도. */
export function isKnownSettingsEvent(key: string, scope: "company" | "personal" = "company"): boolean {
  const entry = catalogEntry(key);
  if (!entry || NOT_LISTED.has(key)) return false;
  return scope === "personal" || companyListed(entry);
}

// ── 알림 보관 기간(회사, 묶음 4-b) ─────────────────────────────────────────

/** DB 체크(202701100101)와 같은 값. 회사 값이 없으면(null) 90일 — 정리 함수의 coalesce 와 같다. */
export const RETENTION_DAY_OPTIONS = [30, 90, 180, 365] as const;
export type RetentionDays = (typeof RETENTION_DAY_OPTIONS)[number];
export const DEFAULT_RETENTION_DAYS: RetentionDays = 90;

export function isRetentionDays(value: unknown): value is RetentionDays {
  return typeof value === "number" && (RETENTION_DAY_OPTIONS as readonly number[]).includes(value);
}

// ── 새 예약 개인 조건(묶음 4-b) ───────────────────────────────────────────

export const RESERVATION_FILTER_EVENT = "reservation.new";
export const RESERVATION_CHANNELS = ["airbnb", "booking", "direct", "other"] as const;
export type ReservationChannel = (typeof RESERVATION_CHANNELS)[number];
/** 「N박 이상」 고르기 칸. null = 상관없음. */
export const RESERVATION_MIN_NIGHT_OPTIONS = [2, 3, 5, 7, 14, 30] as const;

/** notification_preferences.filters(reservation.new 줄) — 아무것도 안 고르면 모두 받음. */
export type ReservationFilter = { channels: ReservationChannel[]; minNights: number | null };
export const EMPTY_RESERVATION_FILTER: ReservationFilter = { channels: [], minNights: null };

/** 저장된 JSON → 조건(모르는 값은 버린다). 틀린 모양이면 빈 조건 = 모두 받음. */
export function parseReservationFilter(raw: unknown): ReservationFilter {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return EMPTY_RESERVATION_FILTER;
  const obj = raw as { channels?: unknown; minNights?: unknown };
  const channels = Array.isArray(obj.channels)
    ? RESERVATION_CHANNELS.filter((c) => (obj.channels as unknown[]).includes(c))
    : [];
  const minNights = typeof obj.minNights === "number" && Number.isInteger(obj.minNights) && obj.minNights >= 1 && obj.minNights <= 365 ? obj.minNights : null;
  return { channels, minNights };
}

/** 서버 저장 검사 — 틀린 값이면 null(거절). 네 채널을 모두 고르면 고르지 않은 것과 같다. */
export function validateReservationFilter(raw: unknown): ReservationFilter | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as { channels?: unknown; minNights?: unknown };
  if (!Array.isArray(obj.channels) || obj.channels.length > RESERVATION_CHANNELS.length) return null;
  if (!obj.channels.every((c) => (RESERVATION_CHANNELS as readonly unknown[]).includes(c))) return null;
  if (obj.minNights !== null && !(RESERVATION_MIN_NIGHT_OPTIONS as readonly unknown[]).includes(obj.minNights)) return null;
  const channels = RESERVATION_CHANNELS.filter((c) => (obj.channels as unknown[]).includes(c));
  return { channels: channels.length === RESERVATION_CHANNELS.length ? [] : channels, minNights: (obj.minNights as number | null) ?? null };
}

export function isEmptyReservationFilter(filter: ReservationFilter): boolean {
  return filter.channels.length === 0 && filter.minNights === null;
}

/** 예약 출처(`normalizeReservationSource` 결과 · 옛 원문) → 채널 네 갈래. 직접 · Beds24 · API · 수기 = 직접 예약. */
export function reservationChannelOf(source: string | null | undefined): ReservationChannel {
  const s = (source ?? "").trim().toLowerCase();
  if (s.includes("airbnb")) return "airbnb";
  if (s.includes("booking")) return "booking";
  if (s === "" || s === "direct" || s === "beds24" || s === "api" || s === "manual" || s.includes("direct")) return "direct";
  return "other";
}

/** 숙박 수 — 체크아웃 − 체크인(YYYY-MM-DD, 날짜 키끼리라 시간대와 무관). 읽을 수 없으면 null. */
export function reservationNights(checkIn: string | null | undefined, checkOut: string | null | undefined): number | null {
  if (!checkIn || !checkOut) return null;
  const a = Date.parse(`${checkIn.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${checkOut.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

/** 이 예약이 개인 조건에 맞나(순수). 빈 조건 = 모두 맞음. 숙박 수를 모르면 「N박 이상」 조건은 통과시킨다(놓치지 않게). */
export function reservationMatchesFilter(
  filter: ReservationFilter,
  reservation: { source: string | null | undefined; checkIn: string | null | undefined; checkOut: string | null | undefined },
): boolean {
  if (filter.channels.length && !filter.channels.includes(reservationChannelOf(reservation.source))) return false;
  if (filter.minNights !== null) {
    const nights = reservationNights(reservation.checkIn, reservation.checkOut);
    if (nights !== null && nights < filter.minNights) return false;
  }
  return true;
}
