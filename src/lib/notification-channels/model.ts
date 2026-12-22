/**
 * 알림 채널 = 받는 사람(0-I ①) — 순수 규칙. DB · 서버 전용 모듈을 읽지 않는다(화면 · 테스트가 그대로 쓴다).
 *
 * - 채널 줄 `notification_channels` (제공자 + 제공자 쪽 주소 키) · 구독 줄 `notification_channel_subscriptions` (채널 × 사건).
 * - 조건 키는 여기 목록만 — DB 검사(`notification_channel_conditions_ok`)와 같은 규칙이다. 한쪽을 바꾸면 다른 쪽도.
 * - 채널로 가는 글은 고정 문구 + 코드 라벨뿐이다(손님 글 · 이름 없음) — 그래서 민감 사건도 채널에 걸 수 있다.
 */
import { NOTIFICATION_CATALOG, catalogEntry, type NotificationCatalogEntry } from "@/lib/notifications/catalog";
import { RESERVATION_CHANNELS, SETTING_GROUPS, settingGroupOf, type ReservationChannel, type SettingGroup } from "@/lib/notifications/settings-model";
import { locales, type Locale } from "@/lib/i18n";

export const CHANNEL_PROVIDERS = ["slack"] as const;
export type ChannelProvider = (typeof CHANNEL_PROVIDERS)[number];

export function isChannelProvider(value: unknown): value is ChannelProvider {
  return typeof value === "string" && (CHANNEL_PROVIDERS as readonly string[]).includes(value);
}

export const CHANNEL_REF_PATTERN = /^[a-z0-9_.]{1,80}$/;
export const MAX_SUBSCRIPTION_BUILDINGS = 200;

// ── 조건 ────────────────────────────────────────────────────────────────

export const CHANNEL_CONDITION_KEYS = ["channels", "minNights", "maxNights", "minAmount", "maxAmount"] as const;
export type ChannelConditionKey = (typeof CHANNEL_CONDITION_KEYS)[number];

export type ChannelConditions = {
  channels?: ReservationChannel[];
  minNights?: number;
  maxNights?: number;
  minAmount?: number;
  maxAmount?: number;
};

export const MAX_CONDITION_NIGHTS = 365;
export const MAX_CONDITION_AMOUNT = 1_000_000_000_000;

/** 조건을 걸 수 있는 사건 — 예약 사실(출처 · 박 수 · 금액)이 있는 사건만. */
export function eventSupportsConditions(eventKey: string): boolean {
  return eventKey.startsWith("reservation.");
}

const isNights = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= MAX_CONDITION_NIGHTS;
const isAmount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= MAX_CONDITION_AMOUNT;

/**
 * 저장 전 검사 — 모르는 키 · 틀린 값이면 null(거절). 빈 값(null · undefined)은 「조건 없음」으로 뺀다.
 * 출처 네 개를 모두 고르면 고르지 않은 것과 같다.
 */
export function validateChannelConditions(raw: unknown): ChannelConditions | null {
  if (raw === null || raw === undefined) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: ChannelConditions = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!(CHANNEL_CONDITION_KEYS as readonly string[]).includes(key)) return null;
    if (value === null || value === undefined) continue;
    switch (key as ChannelConditionKey) {
      case "channels": {
        if (!Array.isArray(value) || value.length > RESERVATION_CHANNELS.length) return null;
        if (!value.every((c) => (RESERVATION_CHANNELS as readonly unknown[]).includes(c))) return null;
        const picked = RESERVATION_CHANNELS.filter((c) => value.includes(c));
        if (picked.length > 0 && picked.length < RESERVATION_CHANNELS.length) out.channels = picked;
        break;
      }
      case "minNights":
      case "maxNights":
        if (!isNights(value)) return null;
        out[key as "minNights" | "maxNights"] = value;
        break;
      case "minAmount":
      case "maxAmount":
        if (!isAmount(value)) return null;
        out[key as "minAmount" | "maxAmount"] = value;
        break;
    }
  }
  if (out.minNights !== undefined && out.maxNights !== undefined && out.minNights > out.maxNights) return null;
  if (out.minAmount !== undefined && out.maxAmount !== undefined && out.minAmount > out.maxAmount) return null;
  return out;
}

/** 저장된 JSON 읽기 — 틀린 모양이면 null(그 구독은 보내지 않는다: 조건을 잃고 모두 보내는 것보다 안전). */
export function parseChannelConditions(raw: unknown): ChannelConditions | null {
  return validateChannelConditions(raw);
}

export function hasChannelConditions(conditions: ChannelConditions): boolean {
  return Object.keys(conditions).length > 0;
}

/** 조건을 볼 사건 사실. 모르는 값은 null. */
export type ChannelEventFacts = { channel: ReservationChannel | null; nights: number | null; amount: number | null };
export const EMPTY_EVENT_FACTS: ChannelEventFacts = { channel: null, nights: null, amount: null };

/** 건 조건이 모두 맞아야 true. 조건이 걸렸는데 그 사실을 모르면 맞지 않은 것으로 본다. */
export function matchesChannelConditions(conditions: ChannelConditions, facts: ChannelEventFacts): boolean {
  if (conditions.channels && (facts.channel === null || !conditions.channels.includes(facts.channel))) return false;
  if (conditions.minNights !== undefined && (facts.nights === null || facts.nights < conditions.minNights)) return false;
  if (conditions.maxNights !== undefined && (facts.nights === null || facts.nights > conditions.maxNights)) return false;
  if (conditions.minAmount !== undefined && (facts.amount === null || facts.amount < conditions.minAmount)) return false;
  if (conditions.maxAmount !== undefined && (facts.amount === null || facts.amount > conditions.maxAmount)) return false;
  return true;
}

// ── 건물 범위 · 언어 · 키 ────────────────────────────────────────────────

/** 빈 목록 = 모든 건물. 건물을 골랐는데 사건에 건물이 없으면 보내지 않는다. */
export function matchesBuildingScope(buildingIds: readonly string[], eventBuildingId: string | null | undefined): boolean {
  if (buildingIds.length === 0) return true;
  return !!eventBuildingId && buildingIds.includes(eventBuildingId);
}

export function isChannelLocale(value: unknown): value is Locale {
  return typeof value === "string" && (locales as readonly string[]).includes(value);
}

/** 구독 언어 → 회사 기본 언어 → ko. */
export function resolveChannelLocale(subscriptionLocale: string | null | undefined, orgDefaultLocale: string | null | undefined): Locale {
  if (isChannelLocale(subscriptionLocale)) return subscriptionLocale;
  if (isChannelLocale(orgDefaultLocale)) return orgDefaultLocale;
  return "ko";
}

export const MAX_CHANNEL_DEDUPE_KEY = 200;

/** id 모양 검사 — 느슨하게(버전 비트를 보지 않는다). 액션 · 퍼뜨리기가 같은 검사를 쓴다. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

/**
 * 사람마다 따로 넣지만 채널에는 같은 고정 글이 나가는 사건 — 채널 키를 회사 · 하루(건물이 있으면 건물까지)에 하나로 접는다.
 * (한 사람씩 늦을 때마다 같은 글이 N번 올라오지 않게. 누가 · 어느 방인지는 대시보드 링크에서 본다.)
 */
export const CHANNEL_DAILY_FOLD_EVENTS: ReadonlySet<string> = new Set(["cleaning.overdue", "attendance.late"]);
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 채널 대기열의 사건 키 — 같은 사건은 채널마다 한 줄.
 * 받는 사람별로 따로 부르는 예전 알림(`dedupeKeyExact` + 키 안에 받는 사람 id)은 받는 사람 id 를 떼어 한 줄로 모은다.
 */
export function channelDedupeKey(input: {
  eventKey: string;
  sourceId: string;
  dedupeKey: string;
  dedupeKeyExact?: boolean;
  recipientUserIds?: readonly string[];
  /** 사건의 운영 날짜(payload.dayKey) — 하루에 하나로 접는 사건에만 쓴다. */
  dayKey?: unknown;
  buildingId?: string | null;
}): string {
  if (CHANNEL_DAILY_FOLD_EVENTS.has(input.eventKey) && typeof input.dayKey === "string" && DAY_KEY.test(input.dayKey)) {
    return `${input.eventKey}:${input.dayKey}${input.buildingId ? `:${input.buildingId}` : ""}`;
  }
  let key = input.dedupeKey.trim();
  if (input.dedupeKeyExact) {
    for (const userId of input.recipientUserIds ?? []) {
      if (userId) key = key.split(`:${userId}`).join("");
    }
  }
  if (!key) key = `${input.eventKey}:${input.sourceId}`;
  return key.slice(0, MAX_CHANNEL_DEDUPE_KEY);
}

// ── 채널에 걸 수 있는 사건 ───────────────────────────────────────────────

export function isChannelEligibleEvent(eventKey: string): boolean {
  return catalogEntry(eventKey)?.channelEligible === true;
}

export function channelEligibleEntries(): NotificationCatalogEntry[] {
  return NOTIFICATION_CATALOG.filter((entry) => entry.channelEligible);
}

export type ChannelEventGroup = { group: SettingGroup; events: NotificationCatalogEntry[] };

/** 설정 화면 묶음 순서대로. 빈 묶음은 뺀다. `available` 로 회사가 안 쓰는 기능의 사건을 거른다. */
export function groupChannelEvents(available: (entry: NotificationCatalogEntry) => boolean = () => true): ChannelEventGroup[] {
  const entries = channelEligibleEntries().filter(available);
  return SETTING_GROUPS.map((group) => ({ group, events: entries.filter((entry) => settingGroupOf(entry.key) === group) })).filter(
    (g) => g.events.length > 0,
  );
}

// ── 예약 알림(카드) ──────────────────────────────────────────────────────

/**
 * 「예약 정보 포함」(`notification_channels.include_booking_details`)을 켠 채널에서 **카드**(손님 이름 · 금액 · 채널 예약 번호)로 가는 사건.
 * 보내기 · 시험 발송 · 화면 미리보기가 모두 이 목록 하나를 본다. 목록에 없는 사건은 그 칸과 상관없이 짧은 글로 간다.
 */
export const RESERVATION_ALERT_EVENTS: ReadonlySet<string> = new Set(["reservation.cancelled", "reservation.same_day_cancel", "reservation.same_day_new"]);

export function isReservationAlertEvent(eventKey: string): boolean {
  return RESERVATION_ALERT_EVENTS.has(eventKey);
}

/** 카드 모양 — 취소 · 당일 취소는 「취소」, 당일 새 예약은 「당일 예약」. */
export function reservationAlertKind(eventKey: string): "cancel" | "same_day" {
  return eventKey === "reservation.same_day_new" ? "same_day" : "cancel";
}

/**
 * 시험 발송 · 미리보기가 보여 줄 사건 — 그 채널이 켠 사건 중 화면 순서(`order`)로 첫 예약 알림, 없으면 첫 사건. 켠 것이 없으면 null.
 */
export function pickChannelSampleEvent(subscribed: readonly string[], order: readonly string[]): string | null {
  const on = new Set(subscribed);
  const sorted = [...order.filter((key) => on.has(key)), ...subscribed.filter((key) => !order.includes(key))];
  return sorted.find(isReservationAlertEvent) ?? sorted[0] ?? null;
}

// ── 추천 묶음 ───────────────────────────────────────────────────────────

export const CHANNEL_BUNDLES = ["operations", "cleaning", "manager"] as const;
export type ChannelBundle = (typeof CHANNEL_BUNDLES)[number];

export function isChannelBundle(value: unknown): value is ChannelBundle {
  return typeof value === "string" && (CHANNEL_BUNDLES as readonly string[]).includes(value);
}

/** 제품 기본값 — 적용하는 순간 한 번 복사된다(그 뒤 회사가 고친 것은 덮어쓰지 않는다). */
const BUNDLE_EVENTS: Readonly<Record<ChannelBundle, readonly string[]>> = {
  operations: [
    "guest_message.ai_handoff",
    "guest_message.stalled",
    "reservation.same_day_new",
    "reservation.same_day_cancel",
    "reservation.checkin_date_changed",
    "checkin.staff_call",
    "checkin.device_offline",
    "maintenance.urgent",
    "integration.disconnected",
    "system.automation_failed",
    "system.health_alert",
  ],
  cleaning: [
    "reservation.same_day_new",
    "reservation.same_day_cancel",
    "reservation.checkin_date_changed",
    "cleaning.assignment_changed",
    "cleaning.overdue",
    "cleaning.completed",
    "maintenance.urgent",
    "lost_item.registered",
  ],
  manager: [
    "leave.requested",
    "attendance.correction_requested",
    "attendance.abnormal_session",
    "order.requested",
    "board.reported",
    "integration.disconnected",
    "integration.inventory_webhook_missing",
    "integration.price_key_error",
    "integration.review_sync_failed",
    "system.automation_failed",
    "system.health_alert",
  ],
};

export function channelBundleEvents(bundle: ChannelBundle): string[] {
  return BUNDLE_EVENTS[bundle].filter(isChannelEligibleEvent);
}

/**
 * 대기열 줄이 「출처가 닫혀서」 건너뛰어졌다는 표시(`last_error`). 되살리는 줄은 이것 하나뿐 — 닫혔다 다시 열린 사건.
 * 보내기의 판정 · 퍼뜨리기 · 넘김 다시 채우기 · SQL `notification_slack_handoff_refill` 의 글자가 모두 이 값이다.
 */
export const QUEUE_SKIP_SOURCE_CLOSED = "slack_source_closed";
