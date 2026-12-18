import type { Locale } from "@/lib/i18n";
import { notificationCopy } from "./terms";
import { getDictionary } from "@/lib/i18n";
import { bugStatusLabel, type BugStatus } from "@/components/bugs/bug-types";
import { checkinPropertyName } from "@/lib/checkin/model";
import { localizeBuildingName } from "@/lib/room-label-normalization";
import {
  isAnnouncementNotificationPayload,
  isAttendanceNotificationPayload,
  isBoardNotificationPayload,
  isBugReportNotificationPayload,
  isCheckinNotificationPayload,
  isIdDocumentExpiryNotificationPayload,
  isMaintenanceUrgentNotificationPayload,
  isOrderProcessedPayload,
  isProjectNotificationPayload,
  isSuggestionNotificationPayload,
  isTaskNotificationPayload,
  type MaintenanceUrgentNotificationPayload,
  type NotificationRow,
  type NotificationType,
} from "@/lib/notifications/types";
import { eventNotificationText } from "@/lib/notifications/event-display";
import { EMPTY_BUILDING_CATALOG, EMPTY_BUILDING_NAMES, type BuildingCatalog, type BuildingNames } from "@/lib/buildings/catalog-model";

const BUG_STATUSES: readonly string[] = ["submitted", "reviewing", "fixed", "closed"];
const isBugStatus = (value: string): value is BugStatus => BUG_STATUSES.includes(value);

/** 알림 글자를 그릴 때 쓰는 회사 건물(0-D ②) — 카탈로그(키 → 이름) + 보는 사람 언어 이름 표. */
export type NotificationBuildings = { catalog: Pick<BuildingCatalog, "byKey">; names: BuildingNames };

export const EMPTY_NOTIFICATION_BUILDINGS: NotificationBuildings = { catalog: EMPTY_BUILDING_CATALOG, names: EMPTY_BUILDING_NAMES };

/** 급한 수리 알림의 자리 — 건물(보는 사람 언어) + 방. 「건물 전체」는 건물만. */
export function maintenancePlaceLabel(payload: MaintenanceUrgentNotificationPayload, buildings: NotificationBuildings): string {
  const building = localizeBuildingName(payload.buildingName, buildings.names);
  return payload.isBuildingOnly || !payload.roomLabel || payload.roomLabel === "-" ? building : `${building} ${payload.roomLabel}`;
}

/** 체크인 알림은 건물 키만 싣는다 — 보는 사람 언어의 건물 이름으로. 모르는 키는 그대로. */
export function checkinBuildingLabel(propertyKey: string, buildings: NotificationBuildings): string {
  const name = checkinPropertyName(propertyKey, buildings.catalog);
  return name ? localizeBuildingName(name, buildings.names) : propertyKey;
}

export type NotificationDisplay = {
  title: string;
  body: string;
  statusLabel: string;
  kindLabel: string;
  locationLabel: string;
};

function formatDeliverySummary(
  payload: {
    deliveryDate: string | null;
    deliveryStartDate: string | null;
    deliveryEndDate: string | null;
  },
  locale: Locale,
  copy: ReturnType<typeof getDictionary>["mobile"]["notifications"],
) {
  if (payload.deliveryStartDate && payload.deliveryEndDate) {
    const start = formatDateOnly(payload.deliveryStartDate, locale);
    const end = formatDateOnly(payload.deliveryEndDate, locale);
    return copy.deliveryRange.replace("{start}", start).replace("{end}", end);
  }
  if (payload.deliveryDate) {
    return copy.deliveryExact.replace(
      "{date}",
      formatDateOnly(payload.deliveryDate, locale),
    );
  }
  return null;
}

/**
 * 날짜만 있는 값(`YYYY-MM-DD`, 납품일 등) — 시각이 없는 「그 날」이라 시간대 변환을 하지 않는다. UTC 자정으로 읽고 UTC 로 그린다
 * (어느 회사 · 어느 서버 시간대에서도 같은 날, 2026-12-14 — 예전엔 도쿄 고정).
 */
export function formatDateOnly(value: string, locale: Locale) {
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${value}T00:00:00Z`));
}

/**
 * 알림 시각 전체(「2026. 12. 14. 15:47」) — **회사 시간대**(`organizations.timezone`)로. 기본값 없음 — 부르는 곳이 서버에서
 * `getOrgLocale()` 로 읽어 넘긴다(도쿄 고정 금지, 규칙 11).
 */
export function formatNotificationTimestamp(value: string, locale: Locale, timeZone: string) {
  // hour12 는 false 여야 한다: Node.js ICU 는 ko 로케일에서 "PM 03:51" 로 렌더하는 반면
  // 브라우저는 "오후 03:51" 로 렌더해 React 하이드레이션 불일치가 생긴다.
  // 24시간 형식은 두 환경에서 일관된다.
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone,
  }).format(new Date(value));
}

export function getNotificationDisplay(
  notification: Pick<NotificationRow, "type" | "payload">,
  locale: Locale,
  buildings: NotificationBuildings = EMPTY_NOTIFICATION_BUILDINGS,
): NotificationDisplay {
  const dictionary = getDictionary(locale);
  const copy = notificationCopy(dictionary, locale);
  const statusLabels = dictionary.mobile.orderStatusLabels;

  // N3 새 사건 — 저장 종류와 상관없이 `payload.eventKey` 로 먼저 본다.
  const event = eventNotificationText(notification.payload, locale, buildings.names);
  if (event) {
    return { title: event.title, body: event.body, statusLabel: event.source, kindLabel: event.source, locationLabel: event.locationLabel };
  }

  if (notification.type === "order_processed" && isOrderProcessedPayload(notification.payload)) {
    const payload = notification.payload;
    // 건물은 한국어 정규 명칭으로 실려 온다 — 보는 사람 언어로(2026-10-22).
    const building = localizeBuildingName(payload.buildingName, buildings.names);
    const location = payload.roomLabel && payload.roomLabel !== "-" ? `${building} · ${payload.roomLabel}` : building;
    const delivery = formatDeliverySummary(payload, locale, copy);
    const isDeliveryUpdate = payload.kind === "delivery_updated";
    const body = isDeliveryUpdate
      ? (delivery ? copy.orderDeliveryUpdatedBody : copy.orderProcessedBody)
          .replace("{title}", payload.orderTitle)
          .replace("{delivery}", delivery ?? "")
      : delivery
        ? copy.orderProcessedBodyWithDelivery
            .replace("{title}", payload.orderTitle)
            .replace("{delivery}", delivery)
        : copy.orderProcessedBody.replace("{title}", payload.orderTitle);

    return {
      title: isDeliveryUpdate ? copy.orderDeliveryUpdatedTitle : copy.orderProcessedTitle,
      body,
      statusLabel: statusLabels.ordered,
      kindLabel: copy.kindOrder,
      locationLabel: location,
    };
  }

  if (
    (notification.type === "task_shared" ||
      notification.type === "task_updated" ||
      notification.type === "task_completed" ||
      notification.type === "task_due_soon" ||
      notification.type === "task_overdue") &&
    isTaskNotificationPayload(notification.payload)
  ) {
    const payload = notification.payload;
    const title =
      notification.type === "task_shared"
        ? copy.taskSharedTitle
        : notification.type === "task_completed"
          ? copy.taskCompletedTitle
          : notification.type === "task_due_soon"
            ? copy.taskDueSoonTitle
            : notification.type === "task_overdue"
              ? copy.taskOverdueTitle
              : copy.taskUpdatedTitle;
    const bodyTemplate =
      payload.event === "note"
        ? copy.taskNoteBody
        : payload.event === "edited"
          ? copy.taskEditedBody
          : payload.event === "completed"
            ? copy.taskCompletedBody
            : payload.event === "reopened"
              ? copy.taskReopenedBody
              : payload.event === "due_soon"
                ? copy.taskDueSoonBody
                : payload.event === "overdue"
                  ? copy.taskOverdueBody
                  : copy.taskSharedBody;
    return {
      title,
      body: bodyTemplate.replace("{title}", payload.taskTitle),
      statusLabel: copy.taskKind,
      kindLabel: copy.taskKind,
      locationLabel: "",
    };
  }

  if (
    notification.type === "project_shared" &&
    isProjectNotificationPayload(notification.payload)
  ) {
    const payload = notification.payload;
    return {
      title: copy.projectSharedTitle,
      body: copy.projectSharedBody.replace("{title}", payload.projectTitle),
      statusLabel: copy.projectKind,
      kindLabel: copy.projectKind,
      locationLabel: "",
    };
  }

  if (
    notification.type === "suggestion_activity" &&
    isSuggestionNotificationPayload(notification.payload)
  ) {
    const payload = notification.payload;
    const title =
      payload.event === "created"
        ? copy.suggestionCreatedTitle
        : payload.event === "referenced"
          ? copy.suggestionReferencedTitle
          : payload.event === "status"
            ? copy.suggestionStatusTitle
            : copy.suggestionCommentTitle;
    const bodyTemplate =
      payload.event === "created"
        ? copy.suggestionCreatedBody
        : payload.event === "referenced"
          ? copy.suggestionReferencedBody
          : payload.event === "comment"
            ? copy.suggestionCommentBody
            : payload.status === "on_hold"
              ? copy.suggestionStatusBodyHold
              : payload.status === "completed"
                ? copy.suggestionStatusBodyDone
                : copy.suggestionStatusBody;
    return {
      title,
      body: bodyTemplate.replace("{title}", payload.suggestionTitle),
      statusLabel: copy.suggestionKind,
      kindLabel: copy.suggestionKind,
      locationLabel: "",
    };
  }

  if (
    notification.type === "announcement_activity" &&
    isAnnouncementNotificationPayload(notification.payload)
  ) {
    const payload = notification.payload;
    return {
      title: copy.announcementImportantTitle,
      body: copy.announcementImportantBody.replace("{title}", payload.announcementTitle),
      statusLabel: copy.announcementKind,
      kindLabel: copy.announcementKind,
      locationLabel: "",
    };
  }

  if (
    notification.type === "board_activity" &&
    isBoardNotificationPayload(notification.payload)
  ) {
    const payload = notification.payload;
    const title =
      payload.event === "mentioned"
        ? copy.boardMentionTitle
        : payload.event === "mention_all"
          ? copy.boardMentionAllTitle
          : copy.boardCommentTitle;
    const bodyTemplate =
      payload.event === "mentioned"
        ? copy.boardMentionBody
        : payload.event === "mention_all"
          ? copy.boardMentionAllBody
          : copy.boardCommentBody;
    const body = bodyTemplate
      .replace("{title}", payload.postTitle)
      .replace("{actor}", payload.actorName ?? "");
    return {
      title,
      body,
      statusLabel: copy.boardKind,
      kindLabel: copy.boardKind,
      locationLabel: "",
    };
  }

  if (
    notification.type === "bug_report_activity" &&
    isBugReportNotificationPayload(notification.payload)
  ) {
    const payload = notification.payload;
    const isCreated = payload.event === "created";
    const titleTemplate = isCreated ? copy.notificationBugReportCreatedTitle : copy.notificationBugReportStatusChangedTitle;
    const bodyTemplate = isCreated ? copy.notificationBugReportCreatedBody : copy.notificationBugReportStatusChangedBody;
    // 상태는 코드(`fixed`)로 실려 온다 — 버그 신고 화면과 같은 이름으로(2026-10-22, 전엔 영어 코드가 그대로 보였다).
    const status = (payload.status ?? "") as string;
    const statusText = isBugStatus(status) ? bugStatusLabel(dictionary.bugs, status) : status;
    const body = bodyTemplate
      .replace("{title}", payload.reportTitle)
      .replace("{actor}", payload.actorName ?? "")
      .replace("{status}", statusText);
    const kindLabel = copy.bugReportKind;
    return {
      title: titleTemplate,
      body,
      statusLabel: kindLabel,
      kindLabel,
      locationLabel: "",
    };
  }

  if (
    notification.type === "attendance_activity" &&
    isAttendanceNotificationPayload(notification.payload)
  ) {
    const payload = notification.payload;
    // 지난 날짜 열린 근무 — 당사자 본인 줄은 이름 없는 본인용 글.
    if (payload.event === "abnormal_session" && payload.audience === "self") {
      return {
        title: copy.attendanceAbnormalSelfTitle,
        body: copy.attendanceAbnormalSelfBody,
        statusLabel: copy.attendanceKind,
        kindLabel: copy.attendanceKind,
        locationLabel: "",
      };
    }
    const title =
      payload.event === "correction_created"
        ? copy.attendanceCorrectionTitle
        : payload.event === "correction_approved"
          ? copy.attendanceCorrectionApprovedTitle
          : payload.event === "correction_rejected"
            ? copy.attendanceCorrectionRejectedTitle
        : payload.event === "abnormal_session"
          ? copy.attendanceAbnormalTitle
          : copy.attendanceReminderTitle;
    const body = (
      payload.event === "correction_created"
        ? copy.attendanceCorrectionBody
        : payload.event === "correction_approved"
          ? copy.attendanceCorrectionApprovedBody
          : payload.event === "correction_rejected"
            ? copy.attendanceCorrectionRejectedBody
        : payload.event === "abnormal_session"
          ? copy.attendanceAbnormalBody
          : copy.attendanceReminderBody
    ).replace("{name}", payload.subjectName ?? "");
    return {
      title,
      body,
      statusLabel: copy.attendanceKind,
      kindLabel: copy.attendanceKind,
      locationLabel: "",
    };
  }

  if (
    notification.type === "id_document_expiring" &&
    isIdDocumentExpiryNotificationPayload(notification.payload)
  ) {
    const payload = notification.payload;
    const expired = payload.stage === "expired";
    const admin = payload.audience === "admin";
    const days = String(Math.max(0, payload.daysLeft));
    const name = payload.subjectName ?? "";
    const body = (
      expired
        ? admin
          ? copy.idDocExpiredAdminBody
          : copy.idDocExpiredBody
        : admin
          ? copy.idDocExpiringAdminBody
          : copy.idDocExpiringBody
    )
      .replace("{name}", name)
      .replace("{n}", days);
    return {
      title: expired ? copy.idDocExpiredTitle : copy.idDocExpiringTitle.replace("{n}", days),
      body,
      statusLabel: copy.idDocKind,
      kindLabel: copy.idDocKind,
      locationLabel: "",
    };
  }

  if (
    (notification.type === "checkin_staff_call" ||
      notification.type === "checkin_call_missed" ||
      notification.type === "checkin_staff_check") &&
    isCheckinNotificationPayload(notification.payload)
  ) {
    const building = checkinBuildingLabel(notification.payload.propertyKey, buildings);
    const [title, body] =
      notification.type === "checkin_staff_call"
        ? [copy.checkinCallTitle, copy.checkinCallBody]
        : notification.type === "checkin_call_missed"
          ? [copy.checkinMissedTitle, copy.checkinMissedBody]
          : [copy.checkinCheckTitle, copy.checkinCheckBody];
    return {
      title,
      body: body.replace("{building}", building),
      statusLabel: copy.checkinKind,
      kindLabel: copy.checkinKind,
      locationLabel: building,
    };
  }

  if (notification.type === "maintenance_urgent" && isMaintenanceUrgentNotificationPayload(notification.payload)) {
    const place = maintenancePlaceLabel(notification.payload, buildings);
    return {
      title: copy.maintenanceUrgentTitle,
      body: copy.maintenanceUrgentBody.replace("{place}", place),
      statusLabel: copy.maintenanceKind,
      kindLabel: copy.maintenanceKind,
      locationLabel: place,
    };
  }

  return {
    title: copy.fallbackTitle,
    body: copy.fallbackBody,
    statusLabel: copy.fallbackStatus,
    kindLabel: copy.fallbackKind,
    locationLabel: "",
  };
}

export function notificationTypeLabel(type: NotificationType, locale: Locale) {
  const copy = notificationCopy(getDictionary(locale), locale);
  switch (type) {
    case "order_processed":
      return copy.kindOrder;
    case "task_shared":
    case "task_updated":
    case "task_completed":
    case "task_due_soon":
    case "task_overdue":
      return copy.taskKind;
    case "project_shared":
      return copy.projectKind;
    case "announcement_activity":
      return copy.announcementKind;
    case "suggestion_activity":
      return copy.suggestionKind;
    case "attendance_activity":
      return copy.attendanceKind;
    case "board_activity":
      return copy.boardKind;
    case "bug_report_activity":
      return copy.bugReportKind;
    case "id_document_expiring":
      return copy.idDocKind;
    case "checkin_staff_call":
    case "checkin_call_missed":
    case "checkin_staff_check":
      return copy.checkinKind;
    case "maintenance_urgent":
      return copy.maintenanceKind;
    // N3 새 종류 · 아침 요약(N4, 2026-12-14) — 예전엔 「알림」으로 떨어졌다.
    case "leave_activity":
      return copy.events.sLeave;
    case "order_activity":
      return copy.events.sOrder;
    case "staff_document_activity":
      return copy.events.sStaffDoc;
    case "board_report":
      return copy.events.sBoard;
    case "lost_item_activity":
      return copy.events.sLost;
    case "payroll_activity":
      return copy.events.sPayroll;
    case "integration_activity":
      return copy.events.sIntegration;
    case "platform_access_activity":
      return copy.events.sAccess;
    case "guest_message_activity":
      return copy.events.sGuestMessage;
    case "checkin_device_activity":
      return copy.events.sDevice;
    case "reservation_activity":
      return copy.events.sReservation;
    case "cleaning_activity":
      return copy.events.sCleaning;
    case "notification_summary":
      return copy.events.sSummary;
    default:
      return copy.fallbackKind;
  }
}
