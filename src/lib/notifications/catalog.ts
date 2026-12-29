/**
 * 알림 카탈로그 — 문서 `docs/planning/24a-notification-catalog.md` 의 코드판(단계 N1, 2026-12-10).
 *
 * - 받는 사람은 **권한 키(단계)** 로만 적는다. 역할 이름 · 회사 이름 · 건물 이름 · 시간대를 여기에 박지 않는다(제품 규칙 11).
 * - 실제 받는 사람 계산은 `recipients.ts`(순수 함수) — 이 파일은 「무엇을 · 누구에게 · 기본 어떻게」만 담는다.
 * - `legacyType` = 앱 안 알림(`notifications.type` enum)에 저장할 지금 종류. 아직 enum 값이 없는 새 사건은 `null` —
 *   N2 · N3 에서 enum · 표시(display.ts)를 붙인 뒤 보낼 수 있다(`enqueue.ts` 가 null 이면 보내지 않고 이유를 돌려준다).
 */
import type { Capability } from "@/config/capabilities";
import type { Database } from "@/types/database";

export type LegacyNotificationType = Database["public"]["Enums"]["notification_type"];

export type NotificationChannel = "in_app" | "push" | "slack";
export const NOTIFICATION_CHANNELS: readonly NotificationChannel[] = ["in_app", "push", "slack"];

/** 1 = 바로(푸시 + 앱 안) · 2 = 앱 안 기본(개인이 푸시 켤 수 있음) · 3 = 기본 꺼짐(따라가기 · 개인 켜기). */
export type NotificationPriority = 1 | 2 | 3;

export type RecipientSpec =
  /** 권한 키 중 하나라도(anyOf) 있고, allOf 가 있으면 그것도 모두 있는 활성 멤버. */
  | { kind: "capability"; anyOf: readonly Capability[]; allOf?: readonly Capability[] }
  /** 사건의 당사자(주문한 사람 · 배정된 사람 · 신고한 사람 …)만. */
  | { kind: "subject" }
  /** 당사자 + 권한 키 보유자. */
  | { kind: "subject_and_capability"; anyOf: readonly Capability[]; allOf?: readonly Capability[] }
  /** 어드민 단계(운영자 아님) — 지원 접근 요청 등. */
  | { kind: "admin_tier" }
  /** 사건이 받는 사람 목록을 직접 준다(공지 대상). */
  | { kind: "audience" }
  /** 회사 활성 멤버 전원(따라가기 전용 사건 — 기본 꺼짐). */
  | { kind: "members" };

export type FollowTarget = "person" | "building" | "reservation" | "maintenance";

export type NotificationCatalogEntry = {
  key: string;
  priority: NotificationPriority;
  recipients: RecipientSpec;
  defaultChannels: readonly NotificationChannel[];
  /** N3 잠금 — 개인이 끌 수 없다(회사 어드민은 회사 설정에서 잠금을 풀 수 있다). */
  locked?: boolean;
  /** ★ 급함 — 확인 → 다음 사람(24a §2). escalationMinutes = ①→② 기본, escalationMinutesFinal = ②→③ 기본(없으면 같음). */
  urgent?: { escalationMinutes: number; escalationMinutesFinal?: number };
  /** 받는 사람 중 근무 중인 사람에게만 푸시(손님 메시지 도착). 근무 중인 사람을 아무도 모르면 근무 시간 안에는 모두(`planRecipients`). */
  onDutyPushOnly?: boolean;
  /**
   * 근무 외 당번(2026-12-16) — 근무 외(출근자 0명 AND 근무 시간 창 밖)에는 회사 `offHoursUrgent` 와 상관없이 회사가 고른 사람
   * (`notification_off_hours_recipients`, 비면 어드민 단계)에게만 푸시. 지금은 직원 호출 하나 — 손님이 문 앞에서 기다린다.
   */
  offHoursOnCall?: boolean;
  /** 앱 안 알림만 — 개인 · 회사 설정이 푸시를 켜도 푸시는 보내지 않는다(N7 일반 공지). */
  inAppOnly?: boolean;
  /** N6 · 24a §1 — 회사가 `notification_scopes` 로 건물별로 줄일 수 있다. */
  buildingScoped?: boolean;
  /** 따라가기 대상과 볼 권한(member = 같은 회사 멤버면 누구나). */
  follow?: { target: FollowTarget; view: readonly Capability[] | "member" };
  /** P4 — 회사가 같은 소식의 Slack 채널을 연결했으면 푸시 기본 끔(0-I 뒤 적용). */
  slackOverlap?: boolean;
  /**
   * 0-I ① — 회사가 이 사건을 알림 채널(Slack 등)에 걸 수 있다. 본인에게만 가는 사건 · 받는 사람을 부르는 쪽이 정하는 사건은 뺀다
   * (`CHANNEL_EXCLUDED_KEYS`). 채널 글은 고정 문구 + 코드 라벨뿐이라 민감 사건도 걸 수 있다.
   */
  channelEligible: boolean;
  legacyType: LegacyNotificationType | null;
  /** B1 울림 단계(24b §2) — 기본은 ★ 급함이면 urgent, 아니면 순위로(1 = immediate · 2 = normal · 3 = quiet). 회사는 내리기만. */
  osLevel: NotificationOsLevel;
  /** B1 알림 버튼(24b §1-6 · B-9) — 설정 아님, 카탈로그 고정. */
  actions: readonly NotificationAction[];
};

/** 24b §2-1 — 높은 것부터. 웹: urgent = requireInteraction · renotify, quiet = silent. RN: iOS 끼어들기 · Android 채널. */
export type NotificationOsLevel = "urgent" | "immediate" | "normal" | "quiet";
export const NOTIFICATION_OS_LEVELS: readonly NotificationOsLevel[] = ["urgent", "immediate", "normal", "quiet"];
/** 회사가 고를 수 있는 값(DB 체크와 같음) — urgent 는 「내린 값」이 될 수 없다. */
export const LOWERABLE_OS_LEVELS: readonly NotificationOsLevel[] = ["immediate", "normal", "quiet"];

export type NotificationAction = "ack" | "open" | "read";

/** 클수록 높은 단계(urgent 3 … quiet 0). */
export function osLevelRank(level: NotificationOsLevel): number {
  return 3 - NOTIFICATION_OS_LEVELS.indexOf(level);
}

export function isNotificationOsLevel(value: unknown): value is NotificationOsLevel {
  return typeof value === "string" && (NOTIFICATION_OS_LEVELS as readonly string[]).includes(value);
}

/** 회사 값은 카탈로그보다 낮을 때만 쓴다(B-3 내리기만) — 같거나 높거나 모르는 값이면 카탈로그 그대로. */
export function effectiveOsLevel(entry: Pick<NotificationCatalogEntry, "osLevel">, orgLevel: string | null | undefined): NotificationOsLevel {
  if (isNotificationOsLevel(orgLevel) && osLevelRank(orgLevel) < osLevelRank(entry.osLevel)) return orgLevel;
  return entry.osLevel;
}

/** 단계를 내리면 버튼도 그 단계 기본으로(급함에서 내린 사건에 「확인」은 남기지 않는다 — 넘기기는 그대로 돈다). */
export function actionsForLevel(entry: NotificationCatalogEntry, level: NotificationOsLevel): readonly NotificationAction[] {
  return level === entry.osLevel ? entry.actions : defaultActions(level);
}

function defaultActions(level: NotificationOsLevel): readonly NotificationAction[] {
  if (level === "urgent") return ["ack"]; // 결정 B1-①: 「열기」는 알림 누르기로 — 버튼은 「확인」 하나
  if (level === "normal") return ["read"];
  return [];
}

/** 문서 57 §민감 기능 — 받는 사람도 이 키가 있어야 하고, 푸시 · 잠금 화면 글자도 이 기준. */
export const SENSITIVE_CAPABILITIES: readonly Capability[] = [
  "attendance.manage",
  "staff_documents.view",
  "checkin.view",
  "guest_messages.view",
  "payroll.view",
  "wages.manage",
  "job_application.read",
];

const PUSH: readonly NotificationChannel[] = ["in_app", "push"];
const IN_APP: readonly NotificationChannel[] = ["in_app"];

const cap = (anyOf: readonly Capability[], allOf?: readonly Capability[]): RecipientSpec =>
  allOf ? { kind: "capability", anyOf, allOf } : { kind: "capability", anyOf };
const subjectAnd = (anyOf: readonly Capability[]): RecipientSpec => ({ kind: "subject_and_capability", anyOf });
const SUBJECT: RecipientSpec = { kind: "subject" };

type EntryDraft = Omit<NotificationCatalogEntry, "osLevel" | "actions" | "channelEligible"> &
  Partial<Pick<NotificationCatalogEntry, "osLevel" | "actions">>;

/**
 * 채널에 걸 수 없는 사건 — 본인 일(결과 통지 · 내 할 일 · 내 서류), 받는 사람을 원본이 고르는 사건(공지 · 급여 결재 · 아침 요약),
 * 개인을 가리키는 사건(멘션 · 단계 변경), 플랫폼 접속 요청. 새 사건은 기본으로 걸 수 있다 — 본인 전용이면 여기 더한다.
 */
const CHANNEL_EXCLUDED_KEYS: ReadonlySet<string> = new Set([
  "attendance.missing_clock_out",
  "leave.decided",
  "order.processed",
  "order.delivery_changed",
  "order.rejected",
  "attendance.correction_decided",
  "staff_document.reviewed",
  "bug_report.status_changed",
  "task.assigned",
  "task.updated",
  "task.comment",
  "task.due_soon",
  "task.overdue",
  "project.invited",
  "suggestion.activity",
  "mention",
  "board.comment_on_mine",
  "residence_card.expiring",
  "payroll.approval_overdue",
  "summary.morning",
  "member.tier_changed",
  "platform_access.requested",
  "announcement.important",
  "announcement.published",
]);

function withNativeDefaults(draft: EntryDraft): NotificationCatalogEntry {
  const osLevel: NotificationOsLevel =
    draft.osLevel ?? (draft.urgent ? "urgent" : draft.priority === 1 ? "immediate" : draft.priority === 2 ? "normal" : "quiet");
  return { ...draft, osLevel, actions: draft.actions ?? defaultActions(osLevel), channelEligible: !CHANNEL_EXCLUDED_KEYS.has(draft.key) };
}

type EntryExtra = Partial<Omit<NotificationCatalogEntry, "channelEligible">>;

const p1 = (key: string, recipients: RecipientSpec, extra: EntryExtra = {}): NotificationCatalogEntry =>
  withNativeDefaults({ key, priority: 1, recipients, defaultChannels: PUSH, legacyType: null, ...extra });
const p2 = (key: string, recipients: RecipientSpec, extra: EntryExtra = {}): NotificationCatalogEntry =>
  withNativeDefaults({ key, priority: 2, recipients, defaultChannels: IN_APP, legacyType: null, ...extra });
const p3 = (
  key: string,
  recipients: RecipientSpec,
  follow: NotificationCatalogEntry["follow"],
  extra: EntryExtra = {},
): NotificationCatalogEntry =>
  withNativeDefaults({ key, priority: 3, recipients, defaultChannels: IN_APP, follow, legacyType: null, ...extra });

const RESERVATION_CAPS: readonly Capability[] = ["cleaning.assign", "ops_calendar.write"];

export const NOTIFICATION_CATALOG: readonly NotificationCatalogEntry[] = [
  // ── 1순위 (24a §3-1) ──
  p1("checkin.staff_call", cap(["checkin.call"]), {
    locked: true,
    urgent: { escalationMinutes: 1 },
    offHoursOnCall: true,
    legacyType: "checkin_staff_call",
  }),
  // 받는 사람은 셀프 체크인 앱이 넣는 앱 안 줄과 같은 `checkin.view`(apps/checkin kiosk/complete) — 넘기기 ② 도 같은 사람들(묶음 2 검사).
  p1("checkin.staff_check", cap(["checkin.view"]), { urgent: { escalationMinutes: 1 }, legacyType: "checkin_staff_check" }),
  p1("checkin.device_offline", cap(["checkin.manage", "checkin.call"]), { legacyType: "checkin_device_activity" }),
  p1("guest_message.new", cap(["guest_messages.reply"], ["guest_messages.view"]), {
    onDutyPushOnly: true,
    actions: ["open"],
    legacyType: "guest_message_activity",
  }),
  p1("guest_message.stalled", cap(["guest_messages.reply"], ["guest_messages.view"]), {
    urgent: { escalationMinutes: 5, escalationMinutesFinal: 10 },
    legacyType: "guest_message_activity",
  }),
  p1("guest_message.ai_handoff", cap(["guest_messages.reply"], ["guest_messages.view"]), {
    urgent: { escalationMinutes: 5, escalationMinutesFinal: 10 },
    legacyType: "guest_message_activity",
  }),
  p1("reservation.same_day_new", cap(RESERVATION_CAPS), { buildingScoped: true, slackOverlap: true, legacyType: "reservation_activity" }),
  p1("reservation.same_day_cancel", cap(RESERVATION_CAPS), { buildingScoped: true, slackOverlap: true, legacyType: "reservation_activity" }),
  p1("reservation.checkin_date_changed", cap(RESERVATION_CAPS), { buildingScoped: true, legacyType: "reservation_activity" }),
  p1("cleaning.assignment_changed", subjectAnd(["cleaning.assign"]), { buildingScoped: true, legacyType: "cleaning_activity" }),
  p1("cleaning.overdue", subjectAnd(["cleaning.assign"]), { buildingScoped: true, legacyType: "cleaning_activity" }),
  p1("maintenance.urgent", cap(["maintenance_status_change"]), {
    legacyType: "maintenance_urgent",
    locked: true,
    urgent: { escalationMinutes: 10 },
    buildingScoped: true,
  }),
  p1("integration.disconnected", cap(["integrations.manage"]), { legacyType: "integration_activity" }),
  p1("integration.inventory_webhook_missing", cap(["integrations.manage"]), { legacyType: "integration_activity" }),
  p1("attendance.missing_clock_out", SUBJECT, { legacyType: "attendance_activity" }),
  p1("attendance.abnormal_session", subjectAnd(["attendance.manage"]), { legacyType: "attendance_activity" }),

  // ── 2순위 (24a §3-2) ──
  p2("leave.decided", SUBJECT, { legacyType: "leave_activity" }),
  p2("order.processed", SUBJECT, { legacyType: "order_processed" }),
  p2("order.delivery_changed", SUBJECT, { legacyType: "order_processed" }),
  p2("order.rejected", SUBJECT, { legacyType: "order_activity" }),
  p2("attendance.correction_decided", SUBJECT, { legacyType: "attendance_activity" }),
  p2("staff_document.reviewed", SUBJECT, { legacyType: "staff_document_activity" }),
  p2("bug_report.status_changed", SUBJECT, { legacyType: "bug_report_activity" }),
  p2("task.assigned", SUBJECT, { legacyType: "task_shared" }),
  p2("task.updated", SUBJECT, { legacyType: "task_updated" }),
  p2("task.comment", SUBJECT, { legacyType: "task_updated" }),
  p2("project.invited", SUBJECT, { legacyType: "project_shared" }),
  p2("suggestion.activity", SUBJECT, { legacyType: "suggestion_activity" }),
  p2("mention", SUBJECT, { legacyType: "board_activity" }),
  p2("board.comment_on_mine", SUBJECT, { legacyType: "board_activity" }),
  p2("bug_report.created", cap(["bug.review"]), { legacyType: "bug_report_activity" }),
  p2("checkin.call_missed", cap(["checkin.call"]), { legacyType: "checkin_call_missed" }),
  p2("leave.requested", cap(["leave.approve"]), { legacyType: "leave_activity" }),
  p2("attendance.correction_requested", cap(["attendance.manage"]), { legacyType: "attendance_activity" }),
  p2("order.requested", cap(["order_processor"]), { buildingScoped: true, legacyType: "order_activity" }),
  p2("board.reported", cap(["board.moderate"]), { legacyType: "board_report" }),
  p2("residence_card.expiring", subjectAnd(["staff_documents.view"]), { legacyType: "id_document_expiring" }),
  p2("lost_item.dispose_soon", cap(["lost_found.handle"]), { buildingScoped: true, legacyType: "lost_item_activity" }),
  p2("lost_item.disposed", cap(["lost_found.handle"]), { buildingScoped: true, legacyType: "lost_item_activity" }),
  // 받는 사람 = 그 칸 결재자(권한 있을 때) 또는 `payroll.approve` 모두 — 원본(sources/payroll-overdue.ts)이 정해 넘긴다.
  p2("payroll.approval_overdue", { kind: "audience" }, { locked: true, legacyType: "payroll_activity" }),
  p2("task.due_soon", SUBJECT, { legacyType: "task_due_soon" }),
  p2("task.overdue", SUBJECT, { legacyType: "task_overdue" }),
  p2("announcement.important", { kind: "audience" }, { legacyType: "announcement_activity" }),
  p2("integration.price_key_error", cap(["integrations.manage"]), { legacyType: "integration_activity" }),
  p2("integration.translation_quota", cap(["guest_messages.manage"]), { legacyType: "integration_activity" }),
  // 하루 한 번 품질 확인이 자동 발송 주제를 직원 확인으로 내림(51d §5-7) — 회사 날짜 하루 하나.
  // 답을 승인할 수 있는 사람(지식베이스 쓰기 권한)에게.
  p2("guest_ai.kb_gap", cap(["guest_messages.reply"]), { legacyType: "guest_message_activity" }),
  p2("guest_ai.auto_send_stopped", cap(["guest_messages.manage"]), { legacyType: "guest_message_activity" }),
  p2("integration.review_sync_failed", cap(["integrations.manage"]), { legacyType: "integration_activity" }),
  p2("platform_access.requested", { kind: "admin_tier" }, { locked: true, legacyType: "platform_access_activity" }),
  // 0-I ① — 예약 동기화 · 자동화 실패와 연결 상태 경고. 앱 안 알림은 잠금 기본(개인이 못 끔), 채널로도 걸 수 있다.
  p2("system.automation_failed", cap(["automation.manage"]), { locked: true, legacyType: "integration_activity" }),
  p2("system.health_alert", cap(["automation.manage"]), { locked: true, legacyType: "integration_activity" }),
  /** 아침 요약(24a §3-4) — 「요약으로」 · 근무 외 급한 알림을 모아 한 번. 받는 사람 = 쌓인 사람 본인. */
  p2("summary.morning", SUBJECT, { legacyType: "notification_summary" }),

  // ── 3순위 · 따라가기 (24a §3-3) ──
  p3("attendance.clock_in", cap(["attendance.manage"]), { target: "person", view: ["attendance.manage"] }, { buildingScoped: true, legacyType: "attendance_activity" }),
  p3("attendance.clock_out", cap(["attendance.manage"]), { target: "person", view: ["attendance.manage"] }, { buildingScoped: true, legacyType: "attendance_activity" }),
  // 출근 늦음 — 늦은 본인은 따라가기 없이 받고(당사자 규칙), 관리자는 사람 따라가기 · 개인 켬(묶음 4-b).
  p3("attendance.late", subjectAnd(["attendance.manage"]), { target: "person", view: ["attendance.manage"] }, { legacyType: "attendance_activity" }),
  p3("cleaning.started", cap(["cleaning.read_all"]), { target: "building", view: ["cleaning.read_all"] }, { buildingScoped: true, legacyType: "cleaning_activity" }),
  p3("cleaning.completed", cap(["cleaning.read_all"]), { target: "building", view: ["cleaning.read_all"] }, { buildingScoped: true, legacyType: "cleaning_activity" }),
  p3("reservation.new", cap(["ops_calendar.write"]), { target: "building", view: ["ops_calendar.write"] }, { buildingScoped: true, legacyType: "reservation_activity" }),
  // 오늘 체크인이 아닌 예약 취소(오늘 체크인 취소는 1순위 same_day_cancel).
  p3("reservation.cancelled", cap(["ops_calendar.write"]), { target: "building", view: ["ops_calendar.write"] }, { buildingScoped: true, legacyType: "reservation_activity" }),
  p3("checkin.completed", cap(["checkin.view"]), { target: "reservation", view: ["checkin.view"] }, { buildingScoped: true, legacyType: "checkin_device_activity" }),
  p3("checkout.completed", cap(["checkin.view"]), { target: "reservation", view: ["checkin.view"] }, { buildingScoped: true, legacyType: "checkin_device_activity" }),
  // 수리 완료 — 신고자(당사자)는 따라가기 없이 받는다(엔진 3순위 당사자 규칙).
  p3("maintenance.resolved", subjectAnd(["maintenance_status_change"]), { target: "maintenance", view: ["maintenance_status_change"] }, { buildingScoped: true, legacyType: "maintenance_urgent" }),
  p3("lost_item.registered", cap(["lost_found.handle"]), { target: "building", view: ["lost_found.handle"] }, { buildingScoped: true, legacyType: "lost_item_activity" }),
  p3("lost_item.returned", cap(["lost_found.handle"]), { target: "building", view: ["lost_found.handle"] }, { buildingScoped: true, legacyType: "lost_item_activity" }),
  p3("announcement.published", { kind: "audience" }, { target: "building", view: "member" }, { legacyType: "announcement_activity", inAppOnly: true }),
  p3("board.new_post", { kind: "members" }, { target: "building", view: "member" }, { legacyType: "board_activity" }),
  p3("daily_report.slack_result", cap(["automation.manage"]), { target: "person", view: ["automation.manage"] }, { legacyType: "integration_activity" }),
  p3("member.tier_changed", SUBJECT, { target: "person", view: ["user.manage"] }, { legacyType: "platform_access_activity" }),
];

const BY_KEY: ReadonlyMap<string, NotificationCatalogEntry> = new Map(NOTIFICATION_CATALOG.map((e) => [e.key, e]));

export function catalogEntry(key: string): NotificationCatalogEntry | undefined {
  return BY_KEY.get(key);
}

export function isNotificationEventKey(key: string): boolean {
  return BY_KEY.has(key);
}

/** N3 — 잠금 기본(직원 호출 · 긴급 수리 · 급여 결재 · 플랫폼 접속 요청 · 시스템 경고 2종). 회사 설정 `locked = false` 로 풀 수 있다. */
export const LOCKED_EVENT_KEYS: readonly string[] = NOTIFICATION_CATALOG.filter((e) => e.locked).map((e) => e.key);

export function recipientCapabilities(entry: NotificationCatalogEntry): readonly Capability[] {
  const r = entry.recipients;
  if (r.kind === "capability" || r.kind === "subject_and_capability") return [...r.anyOf, ...(r.allOf ?? [])];
  return [];
}

export function isSensitiveEvent(entry: NotificationCatalogEntry): boolean {
  return recipientCapabilities(entry).some((c) => SENSITIVE_CAPABILITIES.includes(c));
}

function payloadEvent(payload: unknown): string | null {
  if (payload && typeof payload === "object" && "event" in payload) {
    const event = (payload as { event?: unknown }).event;
    return typeof event === "string" ? event : null;
  }
  return null;
}

const INTEGRATION_STORED_KEYS = [
  "integration.price_key_error",
  "integration.disconnected",
  "integration.inventory_webhook_missing",
  "integration.translation_quota",
  "integration.review_sync_failed",
  "daily_report.slack_result",
  "system.automation_failed",
  "system.health_alert",
] as const;
const GUEST_MESSAGE_STORED_KEYS = ["guest_message.ai_handoff", "guest_message.new", "guest_message.stalled", "guest_ai.auto_send_stopped", "guest_ai.kb_gap"] as const;
const RESERVATION_STORED_KEYS = [
  "reservation.same_day_new",
  "reservation.same_day_cancel",
  "reservation.checkin_date_changed",
  "reservation.new",
  "reservation.cancelled",
] as const;
const CLEANING_STORED_KEYS = ["cleaning.assignment_changed", "cleaning.overdue", "cleaning.started", "cleaning.completed"] as const;

/** N3 새 종류는 여러 사건이 한 종류를 나눠 쓴다 — 엔진이 저장한 payload.eventKey 가 그 종류의 키면 그것, 아니면 기본. */
function storedKey(payload: unknown, allowed: readonly string[], fallback: string): string {
  const key =
    payload && typeof payload === "object" && "eventKey" in payload ? (payload as { eventKey?: unknown }).eventKey : null;
  return typeof key === "string" && allowed.includes(key) ? key : fallback;
}

/**
 * 지금 알림 종류(enum 16개 + N3 12개) + payload 의 하위 사건 → 새 카탈로그 키(24a §6).
 * 기존 줄 · 기존 보내는 곳이 같은 키 체계로 회사 설정 · 개인 설정을 따르게 한다.
 */
export function eventKeyFromLegacy(type: LegacyNotificationType, payload: unknown): string | null {
  const event = payloadEvent(payload);
  switch (type) {
    case "order_processed": {
      const kind =
        payload && typeof payload === "object" && "kind" in payload ? (payload as { kind?: unknown }).kind : null;
      return kind === "delivery_updated" ? "order.delivery_changed" : "order.processed";
    }
    case "task_shared":
      return "task.assigned";
    case "task_updated":
      return event === "note" ? "task.comment" : "task.updated";
    case "task_completed":
      return "task.updated";
    case "task_due_soon":
      return "task.due_soon";
    case "task_overdue":
      return "task.overdue";
    case "project_shared":
      return "project.invited";
    case "suggestion_activity":
      return "suggestion.activity";
    case "attendance_activity":
      if (event === "correction_approved" || event === "correction_rejected") return "attendance.correction_decided";
      if (event === "abnormal_session") return "attendance.abnormal_session";
      if (event === "open_session_reminder") return "attendance.missing_clock_out";
      return storedKey(payload, ["attendance.clock_in", "attendance.clock_out", "attendance.late"], "attendance.correction_requested");
    case "board_activity":
      if (storedKey(payload, ["board.new_post"], "") === "board.new_post") return "board.new_post";
      return event === "mentioned" || event === "mention_all" ? "mention" : "board.comment_on_mine";
    case "announcement_activity":
      return storedKey(payload, ["announcement.important", "announcement.published"], "announcement.important");
    case "bug_report_activity":
      return event === "status_changed" ? "bug_report.status_changed" : "bug_report.created";
    case "id_document_expiring":
      return "residence_card.expiring";
    case "checkin_staff_call":
      return "checkin.staff_call";
    case "checkin_call_missed":
      return "checkin.call_missed";
    case "checkin_staff_check":
      return "checkin.staff_check";
    case "maintenance_urgent":
      return storedKey(payload, ["maintenance.resolved"], "maintenance.urgent");
    case "notification_summary":
      return "summary.morning";
    case "leave_activity":
      return storedKey(payload, ["leave.requested", "leave.decided"], "leave.requested");
    case "order_activity":
      return storedKey(payload, ["order.requested", "order.rejected"], "order.requested");
    case "staff_document_activity":
      return "staff_document.reviewed";
    case "board_report":
      return "board.reported";
    case "lost_item_activity":
      return storedKey(
        payload,
        ["lost_item.dispose_soon", "lost_item.disposed", "lost_item.registered", "lost_item.returned"],
        "lost_item.dispose_soon",
      );
    case "payroll_activity":
      return "payroll.approval_overdue";
    case "integration_activity":
      return storedKey(payload, INTEGRATION_STORED_KEYS, "integration.price_key_error");
    case "platform_access_activity":
      return storedKey(payload, ["member.tier_changed"], "platform_access.requested");
    case "guest_message_activity":
      return storedKey(payload, GUEST_MESSAGE_STORED_KEYS, "guest_message.ai_handoff");
    case "checkin_device_activity":
      return storedKey(payload, ["checkin.device_offline", "checkin.completed", "checkout.completed"], "checkin.device_offline");
    case "reservation_activity":
      return storedKey(payload, RESERVATION_STORED_KEYS, "reservation.same_day_new");
    case "cleaning_activity":
      return storedKey(payload, CLEANING_STORED_KEYS, "cleaning.assignment_changed");
    default: {
      const exhaustive: never = type;
      return exhaustive;
    }
  }
}
