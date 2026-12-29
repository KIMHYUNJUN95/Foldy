import type { Database, Json } from "@/types/database";

/** 웹 푸시: 사람 한 명(회사 안)의 구독 상한 — 저장(src/actions/push-subscriptions.ts) · 보내기(web-push-sender.ts)가 같이 쓴다. */
export const PUSH_SUBSCRIPTIONS_PER_USER = 10;

export type NotificationType = Database["public"]["Enums"]["notification_type"];

export type NotificationRow = Database["public"]["Tables"]["notifications"]["Row"];

export type OrderProcessedNotificationPayload = {
  orderId: string;
  orderTitle: string;
  buildingName: string;
  roomLabel: string;
  status: "ordered";
  deliveryDate: string | null;
  deliveryStartDate: string | null;
  deliveryEndDate: string | null;
  processedByUserId: string | null;
  // 원래의 "주문 처리됨" 팬아웃과 이후의 납품일 수정을 구분한다. 둘 다
  // `order_processed` 알림 유형을 재사용하며(enum 마이그레이션 없음) 표시가 이 값으로 분기한다.
  kind?: "processed" | "delivery_updated";
};

export type TaskNotificationPayload = {
  taskId: string;
  taskTitle: string;
  actorUserId: string | null;
  // `due_soon`/`overdue` 는 시스템 리마인더(행위자 없음)이고 나머지는 활동 이벤트다.
  event: "shared" | "edited" | "note" | "completed" | "reopened" | "due_soon" | "overdue";
};

export type ProjectNotificationPayload = {
  projectId: string;
  projectTitle: string;
  actorUserId: string | null;
  event: "shared";
};

export type SuggestionNotificationPayload = {
  suggestionId: string;
  suggestionTitle: string;
  actorUserId: string | null;
  // 구분 가능한 `suggestion_activity` 유형 하나가 모든 이벤트를 담는다 (이벤트마다 enum 값을 두지 않음).
  event: "created" | "referenced" | "status" | "comment";
  // `status` 이벤트에만 있어, 표시가 새 상태를 이름으로 말할 수 있다 (예: on_hold / completed).
  status?: "submitted" | "reviewing" | "on_hold" | "completed" | null;
};

export type AnnouncementNotificationPayload = {
  announcementId: string;
  announcementTitle: string;
  actorUserId: string | null;
  event: "important_published";
};

export type BugReportNotificationPayload = {
  reportId: string;
  reportTitle: string;
  // 구분 가능한 `bug_report_activity` 유형 하나가 두 이벤트를 담는다 (이벤트마다 enum 값을 두지 않음):
  // `created` 는 조직의 검토자들에게 퍼지고, `status_changed` 는 최초 신고자에게 알린다.
  // 표시가 `status` 로 분기해 알맞은 본문 문구를 고른다.
  event: "created" | "status_changed";
  status?: "submitted" | "reviewing" | "fixed" | "closed";
  actorUserId?: string | null;
  actorName?: string | null;
};

export type BoardNotificationPayload = {
  postId: string;
  postTitle: string;
  actorUserId: string | null;
  // 구분 가능한 `board_activity` 유형 하나. `commented` 는 새 댓글이 달리면 게시글 작성자에게
  // 알리고, `mentioned` 는 댓글 본문의 직접 @멘션이며, `mention_all` 은 @ALL 팬아웃이다.
  // mention_all 이 나가면 같은 댓글에 대한 개별 `mentioned` 알림은
  // 모두에게 이중 알림이 가지 않도록 억제한다 (notifyBoardCommentMentions 참고).
  event: "commented" | "mentioned" | "mention_all";
  actorName?: string | null;
};

export type AttendanceNotificationPayload = {
  // 구분 가능한 `attendance_activity` 유형 하나가 모든 이벤트를 담는다 (이벤트마다 enum 값을 두지 않음).
  // `open_session_reminder` 는 작업자 대상(18:30 리마인더)이고, 나머지는 관리자/사용자 알림이다.
  event:
    | "correction_created"
    | "correction_approved"
    | "correction_rejected"
    | "abnormal_session"
    | "open_session_reminder";
  /** 알림의 대상 작업자 (관리자 알림); 리마인더에서는 수신자 본인. */
  subjectUserId?: string | null;
  /** "self" = 당사자 본인에게 가는 줄(지난 날짜 열린 근무 — 이름 없는 본인용 글). 없으면 관리자용. */
  audience?: "self";
  subjectName?: string | null;
  sessionId?: string | null;
  correctionId?: string | null;
};

export type IdDocumentExpiryNotificationPayload = {
  documentId: string;
  /** 카드 주인. 관리자 알림이면 「OOO님」의 그 사람. */
  subjectUserId: string;
  /** 보낸 때의 이름(관리자 알림 글에만 쓴다). */
  subjectName: string | null;
  /** 90일 전 · 30일 전 · 만료 — `src/lib/staff-documents/expiry.ts`. */
  stage: "d90" | "d30" | "expired";
  /** 보낸 날 기준 남은 날(크론이 하루 빠지면 89처럼 단계 값과 다를 수 있다). 만료면 음수. */
  daysLeft: number;
  /** 본인 알림인가, `staff_documents.view` 가진 사람 알림인가 — 글이 다르다. */
  audience: "holder" | "admin";
};

/** 셀프 체크인 직원 통화 · 직원 확인(docs/product/46 §4) — 손님 정보 없음. 호출 · 놓침은 `callId`, 직원 확인은 `stayId`. */
export type CheckinNotificationPayload = {
  callId?: string;
  stayId?: string | null;
  propertyKey: string;
};

/**
 * ★ 급한 수리(단계 N2). 건물은 한국어 정규 명칭으로 싣고 보는 사람 언어로 그린다. 손님 이름 · 신고 제목 · 설명은 싣지 않는다
 * (잠금 화면 푸시에 그대로 보이므로).
 */
export type MaintenanceUrgentNotificationPayload = {
  maintenanceId: string;
  buildingName: string;
  roomLabel: string;
  isBuildingOnly: boolean;
};

export type NotificationPayloadByType = {
  order_processed: OrderProcessedNotificationPayload;
  task_shared: TaskNotificationPayload;
  task_updated: TaskNotificationPayload;
  task_completed: TaskNotificationPayload;
  task_due_soon: TaskNotificationPayload;
  task_overdue: TaskNotificationPayload;
  project_shared: ProjectNotificationPayload;
  suggestion_activity: SuggestionNotificationPayload;
  announcement_activity: AnnouncementNotificationPayload;
  attendance_activity: AttendanceNotificationPayload;
  board_activity: BoardNotificationPayload;
  bug_report_activity: BugReportNotificationPayload;
  id_document_expiring: IdDocumentExpiryNotificationPayload;
  checkin_staff_call: CheckinNotificationPayload;
  checkin_call_missed: CheckinNotificationPayload;
  checkin_staff_check: CheckinNotificationPayload;
  maintenance_urgent: MaintenanceUrgentNotificationPayload;
};

export function isTaskNotificationPayload(
  payload: unknown,
): payload is TaskNotificationPayload {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const record = payload as Record<string, unknown>;
  return typeof record.taskId === "string" && typeof record.taskTitle === "string";
}

export function isProjectNotificationPayload(
  payload: unknown,
): payload is ProjectNotificationPayload {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const record = payload as Record<string, unknown>;
  return typeof record.projectId === "string" && typeof record.projectTitle === "string";
}

export function isOrderProcessedPayload(
  payload: unknown,
): payload is OrderProcessedNotificationPayload {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const record = payload as Record<string, unknown>;
  return typeof record.orderId === "string" && typeof record.orderTitle === "string";
}

export function isSuggestionNotificationPayload(
  payload: unknown,
): payload is SuggestionNotificationPayload {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const record = payload as Record<string, unknown>;
  return (
    typeof record.suggestionId === "string" && typeof record.suggestionTitle === "string"
  );
}

export function isAnnouncementNotificationPayload(
  payload: unknown,
): payload is AnnouncementNotificationPayload {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const record = payload as Record<string, unknown>;
  return (
    typeof record.announcementId === "string" &&
    typeof record.announcementTitle === "string" &&
    record.event === "important_published"
  );
}

export function isBoardNotificationPayload(
  payload: unknown,
): payload is BoardNotificationPayload {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const record = payload as Record<string, unknown>;
  return typeof record.postId === "string" && typeof record.postTitle === "string";
}

export function isBugReportNotificationPayload(
  payload: unknown,
): payload is BugReportNotificationPayload {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const record = payload as Record<string, unknown>;
  return (
    typeof record.reportId === "string" &&
    typeof record.reportTitle === "string" &&
    (record.event === "created" || record.event === "status_changed")
  );
}

export function isAttendanceNotificationPayload(
  payload: unknown,
): payload is AttendanceNotificationPayload {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const record = payload as Record<string, unknown>;
  return (
    record.event === "correction_created" ||
    record.event === "correction_approved" ||
    record.event === "correction_rejected" ||
    record.event === "abnormal_session" ||
    record.event === "open_session_reminder"
  );
}

export function isIdDocumentExpiryNotificationPayload(
  payload: unknown,
): payload is IdDocumentExpiryNotificationPayload {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const record = payload as Record<string, unknown>;
  return (
    typeof record.documentId === "string" &&
    (record.stage === "d90" || record.stage === "d30" || record.stage === "expired") &&
    typeof record.daysLeft === "number" &&
    (record.audience === "holder" || record.audience === "admin")
  );
}

export function isCheckinNotificationPayload(payload: unknown): payload is CheckinNotificationPayload {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  return typeof (payload as Record<string, unknown>).propertyKey === "string";
}

export function isMaintenanceUrgentNotificationPayload(payload: unknown): payload is MaintenanceUrgentNotificationPayload {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const record = payload as Record<string, unknown>;
  return typeof record.maintenanceId === "string" && typeof record.buildingName === "string" && typeof record.roomLabel === "string";
}

/**
 * N3 새 사건(2순위 · 아침 요약) — 저장 종류(enum)와 상관없이 `payload.eventKey` 로 가른다. 글은 `event-display.ts`.
 * 사람 이름은 연차 신청한 사람(`applicantName`, 앱 안 줄에만)뿐 — 잠금 화면 글은 늘 고정 문구.
 */
export type N3NotificationPayload =
  | {
      eventKey: "leave.requested";
      requestId: string;
      applicantName: string | null;
      leaveType: string;
      startDate: string;
      endDate: string;
      daysCount: number;
    }
  | { eventKey: "leave.decided"; requestId: string; decision: "approved" | "rejected"; leaveType: string; startDate: string; endDate: string }
  | { eventKey: "order.requested"; orderId: string; orderTitle: string; buildingName: string; itemCount: number; urgent: boolean }
  | { eventKey: "order.rejected"; orderId: string; orderTitle: string; buildingName: string }
  | { eventKey: "staff_document.reviewed"; documentId: string; decision: "confirm" | "return" }
  | { eventKey: "board.reported"; postId: string; commentId: string | null; targetType: "post" | "comment"; reason: string }
  | {
      eventKey: "lost_item.dispose_soon";
      itemId: string;
      itemName: string;
      buildingName: string;
      roomLabel: string;
      dueDate: string;
      daysLeft: number;
    }
  | { eventKey: "lost_item.disposed"; itemId: string; itemName: string; buildingName: string; roomLabel: string; auto: boolean }
  | { eventKey: "payroll.approval_overdue"; workYm: string; payday: string; daysLeft: number; stage: "senmu" | "president" }
  | { eventKey: "integration.price_key_error"; jobId: string; partial: boolean; failed: number; total: number }
  | { eventKey: "platform_access.requested"; grantId: string }
  | { eventKey: "integration.disconnected"; integrationId: string; provider: string }
  | { eventKey: "integration.inventory_webhook_missing"; dayKey: string; hours: number }
  | { eventKey: "integration.translation_quota"; monthKey: string; limit: "organization" | "platform" }
  | { eventKey: "integration.review_sync_failed"; dayKey: string; ageDays: number }
  | {
      eventKey: "guest_ai.auto_send_stopped";
      dayKey: string;
      /** 대표 주제. 기본 주제는 이름 없이(보는 사람 언어로 그린다), 회사가 만든 주제는 저장된 언어별 이름. */
      topicKey: string;
      topicName: Record<string, string> | null;
      reason: "low_match" | "high_reask";
      /** 그날 멈춘 주제 수(1 이상). */
      count: number;
    }
  | {
      eventKey: "guest_ai.kb_gap";
      /** 가장 많이 쌓인 주제. 이름 규칙은 위와 같다. */
      topicKey: string;
      topicName: Record<string, string> | null;
      /** 그 주제에서 `days` 일 안에 답을 못 찾은 질문 수. */
      count: number;
      days: number;
      /** 이번에 함께 알리는 주제 수(1 이상). */
      topics: number;
    }
  | { eventKey: "guest_message.new"; conversationId: string }
  | { eventKey: "guest_message.stalled"; conversationId: string; minutes: number }
  | { eventKey: "guest_message.ai_handoff"; handoffId: string; reasonCode: string; conversationId: string | null }
  | { eventKey: "checkin.device_offline"; deviceId: string; deviceName: string; buildingName: string; lastSeenAt: string }
  | { eventKey: "reservation.same_day_new"; reservationId: string; buildingName: string; roomLabel: string; checkInDate: string }
  | { eventKey: "reservation.same_day_cancel"; reservationId: string; buildingName: string; roomLabel: string; checkInDate: string }
  | {
      eventKey: "reservation.checkin_date_changed";
      reservationId: string;
      buildingName: string;
      roomLabel: string;
      fromDate: string;
      toDate: string;
    }
  | {
      eventKey: "cleaning.assignment_changed";
      kind: CleaningAssignmentChangeKind;
      workDate: string;
      /** 여러 날 묶음(달 적용)의 마지막 날 — 하루면 없다. */
      lastWorkDate?: string;
      buildingName: string;
      roomLabel: string;
      roomCount: number;
    }
  | { eventKey: "cleaning.overdue"; dayKey: string; roomCount: number; buildingName: string; roomLabel: string }
  | {
      eventKey: "cleaning.started" | "cleaning.completed";
      sessionId: string;
      buildingName: string;
      roomLabel: string;
      cleaningDate: string;
    }
  | { eventKey: "announcement.published"; announcementId: string; announcementTitle: string }
  | { eventKey: "board.new_post"; postId: string; postTitle: string }
  | { eventKey: "reservation.new"; reservationId: string; buildingName: string; roomLabel: string; checkInDate: string }
  | { eventKey: "reservation.cancelled"; reservationId: string; buildingName: string; roomLabel: string; checkInDate: string }
  /** `kind` = 실패 종류 코드 · `detail` = 채널 글을 다시 만들 재료(자동화 `AutomationFailure` / `HealthAlert` 그대로). 앱 안 글에는 쓰지 않는다. */
  | { eventKey: "system.automation_failed"; kind: string; detail: { [key: string]: Json | undefined } }
  | { eventKey: "system.health_alert"; kind: string; detail: { [key: string]: Json | undefined } }
  | {
      eventKey: "checkin.completed";
      stayId: string;
      buildingName: string;
      roomLabel: string;
      roomCount: number;
      checkInDate: string;
    }
  | {
      eventKey: "checkout.completed";
      reservationId: string;
      buildingName: string;
      roomLabel: string;
      roomCount: number;
      checkOutDate: string;
    }
  | {
      eventKey: "attendance.late";
      /** 회사 시간대 그날 날짜(YYYY-MM-DD). */
      dayKey: string;
      userId: string;
      personName: string;
      /** 근무 시작 「HH:mm」(회사 시간대). */
      startTime: string;
    }
  | { eventKey: "daily_report.slack_result"; reportDate: string; reason: "not_configured" | "error" }
  | { eventKey: "maintenance.resolved"; maintenanceId: string; buildingName: string; roomLabel: string; isBuildingOnly: boolean }
  | { eventKey: "lost_item.registered" | "lost_item.returned"; itemId: string; itemName: string; buildingName: string; roomLabel: string }
  | { eventKey: "member.tier_changed"; tierFrom: NotificationTier; tierTo: NotificationTier }
  | {
      eventKey: "attendance.clock_in" | "attendance.clock_out";
      sessionId: string;
      userId: string;
      personName: string;
      /** 회사 시간대 「HH:mm」 — 시간대를 못 읽으면 null(시각 없이). 위치 · 메모는 싣지 않는다. */
      timeLabel: string | null;
      operatingDate: string;
    }
  | {
      eventKey: "summary.morning";
      dayKey: string;
      checkins?: number;
      checkouts?: number;
      cleanings?: number;
      scheduledStaff?: number;
      scheduledStaffNames?: string[];
      digestCount?: number;
    };

export const CLEANING_ASSIGNMENT_CHANGE_KINDS = [
  "assigned",
  "unassigned",
  "reassigned_in",
  "reassigned_out",
  "day_cancelled",
  "cancel_rejected",
  "room_cancelled",
] as const;
export type CleaningAssignmentChangeKind = (typeof CLEANING_ASSIGNMENT_CHANGE_KINDS)[number];

/** 단계 이름(`org_tier`) — 알림 payload 모양 검사용. */
export type NotificationTier = "admin" | "manager" | "staff";
const NOTIFICATION_TIERS: readonly unknown[] = ["admin", "manager", "staff"];

export type N3EventKey = N3NotificationPayload["eventKey"];

export const N3_EVENT_KEYS: readonly N3EventKey[] = [
  "leave.requested",
  "leave.decided",
  "order.requested",
  "order.rejected",
  "staff_document.reviewed",
  "board.reported",
  "lost_item.dispose_soon",
  "lost_item.disposed",
  "payroll.approval_overdue",
  "integration.price_key_error",
  "platform_access.requested",
  "integration.disconnected",
  "integration.inventory_webhook_missing",
  "integration.translation_quota",
  "integration.review_sync_failed",
  "guest_ai.auto_send_stopped",
  "guest_ai.kb_gap",
  "guest_message.new",
  "guest_message.stalled",
  "guest_message.ai_handoff",
  "checkin.device_offline",
  "reservation.same_day_new",
  "reservation.same_day_cancel",
  "reservation.checkin_date_changed",
  "cleaning.assignment_changed",
  "cleaning.overdue",
  "cleaning.started",
  "cleaning.completed",
  "announcement.published",
  "board.new_post",
  "reservation.new",
  "reservation.cancelled",
  "system.automation_failed",
  "system.health_alert",
  "checkin.completed",
  "checkout.completed",
  "attendance.late",
  "daily_report.slack_result",
  "maintenance.resolved",
  "lost_item.registered",
  "lost_item.returned",
  "member.tier_changed",
  "attendance.clock_in",
  "attendance.clock_out",
  "summary.morning",
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown): value is string => typeof value === "string";
const num = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const optNum = (value: unknown) => value === undefined || num(value);

/** 모양까지 맞는 N3 payload 만 true — 깨진 payload 는 예전 긴 문장(대체 글)으로 떨어진다. */
export function isN3NotificationPayload(payload: unknown): payload is N3NotificationPayload {
  if (!isRecord(payload) || !str(payload.eventKey)) return false;
  const p = payload;
  switch (p.eventKey) {
    case "leave.requested":
      return str(p.requestId) && str(p.startDate) && str(p.endDate) && (p.applicantName === null || str(p.applicantName));
    case "leave.decided":
      return str(p.requestId) && (p.decision === "approved" || p.decision === "rejected") && str(p.startDate) && str(p.endDate);
    case "order.requested":
      return str(p.orderId) && str(p.orderTitle) && str(p.buildingName) && typeof p.urgent === "boolean";
    case "order.rejected":
      return str(p.orderId) && str(p.orderTitle) && str(p.buildingName);
    case "staff_document.reviewed":
      return str(p.documentId) && (p.decision === "confirm" || p.decision === "return");
    case "board.reported":
      return str(p.postId) && (p.targetType === "post" || p.targetType === "comment");
    case "lost_item.dispose_soon":
      return str(p.itemId) && str(p.itemName) && str(p.buildingName) && str(p.roomLabel) && str(p.dueDate) && num(p.daysLeft);
    case "lost_item.disposed":
      return str(p.itemId) && str(p.itemName) && str(p.buildingName) && str(p.roomLabel) && typeof p.auto === "boolean";
    case "payroll.approval_overdue":
      return str(p.workYm) && str(p.payday) && num(p.daysLeft) && (p.stage === "senmu" || p.stage === "president");
    case "integration.price_key_error":
      return str(p.jobId) && typeof p.partial === "boolean" && num(p.failed) && num(p.total);
    case "platform_access.requested":
      return str(p.grantId);
    case "integration.disconnected":
      return str(p.integrationId) && str(p.provider);
    case "integration.inventory_webhook_missing":
      return str(p.dayKey) && num(p.hours);
    case "integration.translation_quota":
      return str(p.monthKey) && (p.limit === "organization" || p.limit === "platform");
    case "integration.review_sync_failed":
      return str(p.dayKey) && num(p.ageDays);
    case "guest_ai.kb_gap":
      return (
        str(p.topicKey) &&
        p.topicKey !== "" &&
        [p.count, p.days, p.topics].every((n) => num(n) && (n as number) >= 1) &&
        (p.topicName === null || (typeof p.topicName === "object" && !Array.isArray(p.topicName)))
      );
    case "guest_ai.auto_send_stopped":
      return (
        str(p.dayKey) &&
        str(p.topicKey) &&
        p.topicKey !== "" &&
        (p.reason === "low_match" || p.reason === "high_reask") &&
        num(p.count) &&
        (p.count as number) >= 1 &&
        (p.topicName === null || (typeof p.topicName === "object" && !Array.isArray(p.topicName)))
      );
    case "guest_message.new":
      return str(p.conversationId);
    case "guest_message.stalled":
      return str(p.conversationId) && num(p.minutes);
    case "guest_message.ai_handoff":
      return str(p.handoffId) && str(p.reasonCode) && (p.conversationId === null || p.conversationId === undefined || str(p.conversationId));
    case "checkin.device_offline":
      return str(p.deviceId) && str(p.deviceName) && str(p.buildingName) && str(p.lastSeenAt);
    case "reservation.same_day_new":
    case "reservation.same_day_cancel":
      return str(p.reservationId) && str(p.buildingName) && str(p.roomLabel) && str(p.checkInDate);
    case "reservation.checkin_date_changed":
      return str(p.reservationId) && str(p.buildingName) && str(p.roomLabel) && str(p.fromDate) && str(p.toDate);
    case "cleaning.assignment_changed":
      return (
        (CLEANING_ASSIGNMENT_CHANGE_KINDS as readonly unknown[]).includes(p.kind) &&
        str(p.workDate) &&
        (p.lastWorkDate === undefined || str(p.lastWorkDate)) &&
        str(p.buildingName) &&
        str(p.roomLabel) &&
        num(p.roomCount)
      );
    case "cleaning.overdue":
      return str(p.dayKey) && num(p.roomCount) && str(p.buildingName) && str(p.roomLabel);
    case "cleaning.started":
    case "cleaning.completed":
      return str(p.sessionId) && str(p.buildingName) && str(p.roomLabel) && str(p.cleaningDate);
    case "announcement.published":
      return str(p.announcementId) && str(p.announcementTitle);
    case "board.new_post":
      return str(p.postId) && str(p.postTitle);
    case "system.automation_failed":
    case "system.health_alert":
      return str(p.kind) && isRecord(p.detail);
    case "reservation.new":
    case "reservation.cancelled":
      return str(p.reservationId) && str(p.buildingName) && str(p.roomLabel) && str(p.checkInDate);
    case "checkin.completed":
      return str(p.stayId) && str(p.buildingName) && str(p.roomLabel) && num(p.roomCount) && str(p.checkInDate);
    case "checkout.completed":
      return str(p.reservationId) && str(p.buildingName) && str(p.roomLabel) && num(p.roomCount) && str(p.checkOutDate);
    case "attendance.late":
      return str(p.dayKey) && str(p.userId) && str(p.personName) && str(p.startTime) && /^\d{2}:\d{2}$/.test(p.startTime);
    case "daily_report.slack_result":
      return str(p.reportDate) && (p.reason === "not_configured" || p.reason === "error");
    case "maintenance.resolved":
      return str(p.maintenanceId) && str(p.buildingName) && str(p.roomLabel) && typeof p.isBuildingOnly === "boolean";
    case "lost_item.registered":
    case "lost_item.returned":
      return str(p.itemId) && str(p.itemName) && str(p.buildingName) && str(p.roomLabel);
    case "member.tier_changed":
      return NOTIFICATION_TIERS.includes(p.tierFrom) && NOTIFICATION_TIERS.includes(p.tierTo);
    case "attendance.clock_in":
    case "attendance.clock_out":
      return (
        str(p.sessionId) &&
        str(p.userId) &&
        str(p.personName) &&
        (p.timeLabel === null || (str(p.timeLabel) && /^\d{2}:\d{2}$/.test(p.timeLabel))) &&
        str(p.operatingDate)
      );
    case "summary.morning":
      return (
        str(p.dayKey) &&
        optNum(p.checkins) &&
        optNum(p.checkouts) &&
        optNum(p.cleanings) &&
        optNum(p.scheduledStaff) &&
        optNum(p.digestCount)
      );
    default:
      return false;
  }
}
