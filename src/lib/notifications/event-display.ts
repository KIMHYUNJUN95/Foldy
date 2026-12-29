import type { Dictionary, Locale } from "@/lib/i18n";
import { notificationCopy } from "./terms";
import { getDictionary } from "@/lib/i18n";
import type { BuildingNames } from "@/lib/buildings/catalog-model";
import { localizeBuildingName, localizeRoomPlaceLabel } from "@/lib/room-label-normalization";
import type { NotificationCategory, NotificationIconKey } from "@/lib/notifications/grouping";
import { isN3NotificationPayload, type N3EventKey } from "@/lib/notifications/types";
import { WEBHOOK_PROVIDER } from "@/lib/notification-channels/webhook-payload";

/**
 * N3 새 사건(2순위 · 아침 요약)의 글 — `payload.eventKey` 로 가른다(저장 종류 enum 과 상관없이). 서버에서만 부른다(사전을 읽는다).
 *
 * - `title` 은 잠금 화면 푸시 제목으로도 쓰인다 → 사람 이름 · 품목 · 건물을 넣지 않는 고정 문구(숫자만).
 * - `object` 는 앱 안 줄의 「어느 것」, `body` 는 긴 문장(대시보드 펼침 · 예전 화면).
 * - 날짜 키(YYYY-MM-DD)는 달력 날짜라 UTC 로 그대로 읽어 보는 사람 언어로 쓴다(시간대 변환 없음).
 */

export type EventNotificationText = {
  title: string;
  object: string;
  body: string;
  icon: NotificationIconKey;
  category: NotificationCategory;
  source: string;
  /** 같은 종류 묶음 열쇠의 사건 부분. */
  event: string;
  locationLabel: string;
  /** `object` 가 이름이 아닌 글(`NotificationView.unnamed`). */
  unnamed: boolean;
};

const fill = (template: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((text, [key, value]) => text.split(`{${key}}`).join(String(value)), template);

function dateLabel(dateKey: string, locale: Locale): string {
  const date = new Date(`${dateKey}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return dateKey;
  return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: "UTC" }).format(date);
}

function monthLabel(ym: string, locale: Locale): string {
  const date = new Date(`${ym}-01T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return ym;
  return new Intl.DateTimeFormat(locale, { year: "numeric", month: "long", timeZone: "UTC" }).format(date);
}

/** 종류 탭 — 연차 · 직원 서류 · 급여는 근태, 게시판 신고는 게시판, 나머지는 업무. */
const CATEGORY_BY_EVENT: Record<N3EventKey, NotificationCategory> = {
  "leave.requested": "attendance",
  "leave.decided": "attendance",
  "order.requested": "work",
  "order.rejected": "work",
  "staff_document.reviewed": "attendance",
  "board.reported": "board",
  "lost_item.dispose_soon": "work",
  "lost_item.disposed": "work",
  "payroll.approval_overdue": "attendance",
  "integration.price_key_error": "work",
  "platform_access.requested": "work",
  "integration.disconnected": "work",
  "integration.inventory_webhook_missing": "work",
  "integration.translation_quota": "work",
  "integration.review_sync_failed": "work",
  "guest_ai.auto_send_stopped": "work",
  "guest_ai.kb_gap": "work",
  "guest_message.new": "work",
  "guest_message.stalled": "work",
  "guest_message.ai_handoff": "work",
  "checkin.device_offline": "work",
  "reservation.same_day_new": "work",
  "reservation.same_day_cancel": "work",
  "reservation.checkin_date_changed": "work",
  "cleaning.assignment_changed": "work",
  "cleaning.overdue": "work",
  "cleaning.started": "work",
  "cleaning.completed": "work",
  "announcement.published": "notice",
  "board.new_post": "board",
  "reservation.new": "work",
  "reservation.cancelled": "work",
  "system.automation_failed": "work",
  "system.health_alert": "work",
  "checkin.completed": "work",
  "checkout.completed": "work",
  "attendance.late": "attendance",
  "daily_report.slack_result": "work",
  "maintenance.resolved": "work",
  "lost_item.registered": "work",
  "lost_item.returned": "work",
  "member.tier_changed": "work",
  "attendance.clock_in": "attendance",
  "attendance.clock_out": "attendance",
  "summary.morning": "work",
};

/**
 * 줄의 「어느 것」(`object`)이 늘 문장 · 고정 글로 끝나는 사건 — 묶음 줄에서 뒤에 「외」를 붙이면 말이 안 된다.
 * 끝이 이름 · 장소 · 날짜 · 시각이면 붙인다. payload 에 따라 갈리는 사건은 아래에서 `unnamed` 를 직접 넘긴다.
 */
const UNNAMED_OBJECT_EVENTS: ReadonlySet<N3EventKey> = new Set<N3EventKey>([
  "staff_document.reviewed",
  "board.reported",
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
  "attendance.late",
  "daily_report.slack_result",
  "system.automation_failed",
  "system.health_alert",
  "member.tier_changed",
  "summary.morning",
]);

export function n3CategoryOf(payload: unknown): NotificationCategory | null {
  return isN3NotificationPayload(payload) ? CATEGORY_BY_EVENT[payload.eventKey] : null;
}

/** 고객 메시지 주제 이름 — 기본 주제는 보는 사람 언어로, 회사가 만든 주제는 저장된 이름으로. */
function topicNameOf(payload: { topicKey: string; topicName: Record<string, string> | null }, dictionary: Dictionary, locale: Locale): string {
  const defaults = dictionary.guestMessages.aiState.topics as Record<string, string>;
  const stored = payload.topicName ?? {};
  return defaults[payload.topicKey] ?? stored[locale] ?? stored.en ?? Object.values(stored)[0] ?? payload.topicKey;
}

/** N3 사건이 아니거나 payload 가 깨졌으면 null — 부르는 쪽이 예전 분기로 넘어간다. */
export function eventNotificationText(
  payload: unknown,
  locale: Locale,
  names: BuildingNames,
): EventNotificationText | null {
  if (!isN3NotificationPayload(payload)) return null;
  const dictionary = getDictionary(locale);
  const c = notificationCopy(dictionary, locale).events;
  const b4 = dictionary.notificationBundle4b.display;
  const quote = (title: string) => fill(dictionary.mobile.notifications.w.quoted, { title });
  const range = (start: string, end: string) =>
    start === end ? dateLabel(start, locale) : fill(c.dateRange, { start: dateLabel(start, locale), end: dateLabel(end, locale) });
  const placeOf = (buildingName: string, roomLabel?: string) => {
    const building = buildingName ? localizeBuildingName(buildingName, names) : "";
    const room = roomLabel && roomLabel !== "-" ? localizeRoomPlaceLabel(roomLabel, names) : "";
    return room && room !== building ? [building, room].filter(Boolean).join(" ") : building;
  };
  const join = (...parts: string[]) => parts.filter(Boolean).join(" · ");
  const category = CATEGORY_BY_EVENT[payload.eventKey];
  const base = (
    text: Omit<EventNotificationText, "body" | "locationLabel" | "category" | "unnamed"> & { body?: string; locationLabel?: string; unnamed?: boolean },
  ): EventNotificationText => ({
    ...text,
    category,
    body: text.body ?? text.object,
    locationLabel: text.locationLabel ?? "",
    unnamed: text.unnamed ?? UNNAMED_OBJECT_EVENTS.has(payload.eventKey),
  });

  switch (payload.eventKey) {
    case "leave.requested": {
      const dates = range(payload.startDate, payload.endDate);
      const object = payload.applicantName ? fill(c.withName, { name: payload.applicantName, text: dates }) : dates;
      return base({ title: c.leaveRequestedTitle, object, icon: "clock", source: c.sLeave, event: payload.eventKey });
    }
    case "leave.decided":
      return base({
        title: payload.decision === "approved" ? c.leaveApprovedTitle : c.leaveRejectedTitle,
        object: range(payload.startDate, payload.endDate),
        icon: payload.decision === "approved" ? "check" : "flag",
        source: c.sLeave,
        event: `${payload.eventKey}:${payload.decision}`,
      });
    case "order.requested": {
      const place = placeOf(payload.buildingName);
      return base({
        title: payload.urgent ? c.orderRequestedUrgentTitle : c.orderRequestedTitle,
        object: join(quote(payload.orderTitle), place),
        body: join(quote(payload.orderTitle), payload.itemCount > 1 ? fill(c.orderItems, { n: payload.itemCount }) : "", place),
        icon: "box",
        source: c.sOrder,
        event: payload.eventKey,
        locationLabel: place,
      });
    }
    case "order.rejected": {
      const place = placeOf(payload.buildingName);
      return base({
        title: c.orderRejectedTitle,
        object: join(quote(payload.orderTitle), place),
        icon: "box",
        source: c.sOrder,
        event: payload.eventKey,
        locationLabel: place,
      });
    }
    case "staff_document.reviewed":
      return base({
        title: payload.decision === "confirm" ? c.staffDocConfirmedTitle : c.staffDocReturnedTitle,
        object: c.staffDocObject,
        body: payload.decision === "confirm" ? c.staffDocObject : c.staffDocReturnedBody,
        icon: payload.decision === "confirm" ? "check" : "flag",
        source: c.sStaffDoc,
        event: `${payload.eventKey}:${payload.decision}`,
      });
    case "board.reported": {
      const object = payload.targetType === "comment" ? c.boardReportedComment : c.boardReportedPost;
      return base({
        title: c.boardReportedTitle,
        object,
        body: join(object, c.boardReportedBody),
        icon: "flag",
        source: c.sBoard,
        event: payload.eventKey,
      });
    }
    case "lost_item.dispose_soon": {
      const place = placeOf(payload.buildingName, payload.roomLabel);
      const n = Math.max(0, payload.daysLeft);
      return base({
        title: n === 0 ? c.lostDisposeTodayTitle : fill(c.lostDisposeSoonTitle, { n }),
        object: join(quote(payload.itemName), place),
        body: join(quote(payload.itemName), place, dateLabel(payload.dueDate, locale)),
        icon: "clock",
        source: c.sLost,
        event: payload.eventKey,
        locationLabel: place,
      });
    }
    case "lost_item.disposed": {
      const place = placeOf(payload.buildingName, payload.roomLabel);
      return base({
        title: payload.auto ? c.lostAutoDisposedTitle : c.lostDisposedTitle,
        object: join(quote(payload.itemName), place),
        icon: "box",
        source: c.sLost,
        event: `${payload.eventKey}:${payload.auto ? "auto" : "manual"}`,
        locationLabel: place,
      });
    }
    case "payroll.approval_overdue": {
      const values = { month: monthLabel(payload.workYm, locale), date: dateLabel(payload.payday, locale), n: Math.max(0, payload.daysLeft) };
      return base({
        title: c.payrollOverdueTitle,
        object: fill(payload.daysLeft <= 0 ? c.payrollOverdueTodayBody : c.payrollOverdueBody, values),
        icon: "flag",
        source: c.sPayroll,
        event: payload.eventKey,
      });
    }
    case "integration.price_key_error":
      return base({
        title: payload.partial ? c.pricePartialTitle : c.priceFailedTitle,
        object: fill(c.priceBody, { failed: payload.failed, total: payload.total }),
        icon: "flag",
        source: c.sIntegration,
        event: `${payload.eventKey}:${payload.partial ? "partial" : "failed"}`,
      });
    case "platform_access.requested":
      return base({
        title: c.accessRequestedTitle,
        object: c.accessRequestedBody,
        icon: "user",
        source: c.sAccess,
        event: payload.eventKey,
      });
    case "integration.disconnected": {
      // 웹훅 자동 중지(56b W4)는 「다시 연결」이 아니라 URL 확인 → 테스트 발송으로 켠다.
      const webhook = payload.provider === WEBHOOK_PROVIDER;
      return base({
        title: webhook ? c.webhookPausedTitle : c.integrationDisconnectedTitle,
        object: webhook ? c.webhookPausedBody : c.integrationDisconnectedBody,
        icon: "flag",
        source: c.sIntegration,
        event: payload.eventKey,
      });
    }
    case "integration.inventory_webhook_missing":
      return base({
        title: c.inventoryWebhookMissingTitle,
        object: fill(c.inventoryWebhookMissingBody, { n: Math.max(1, Math.round(payload.hours)) }),
        icon: "flag",
        source: c.sIntegration,
        event: payload.eventKey,
      });
    case "integration.translation_quota":
      return base({
        title: c.translationQuotaTitle,
        object: payload.limit === "platform" ? c.translationQuotaPlatformBody : c.translationQuotaBody,
        icon: "flag",
        source: c.sIntegration,
        event: payload.eventKey,
      });
    case "integration.review_sync_failed":
      return base({
        title: c.reviewSyncFailedTitle,
        object: fill(c.reviewSyncFailedBody, { n: Math.max(0, payload.ageDays) }),
        icon: "flag",
        source: c.sIntegration,
        event: payload.eventKey,
      });
    case "guest_ai.auto_send_stopped": {
      const topic = topicNameOf(payload, dictionary, locale);
      const why = payload.reason === "low_match" ? c.autoSendStoppedLowMatch : c.autoSendStoppedHighReask;
      return base({
        title: c.autoSendStoppedTitle,
        object: payload.count > 1 ? fill(c.autoSendStoppedMany, { topic, n: payload.count - 1 }) : fill(why, { topic }),
        icon: "flag",
        source: c.sGuestMessage,
        event: payload.eventKey,
      });
    }
    case "guest_ai.kb_gap": {
      const topic = topicNameOf(payload, dictionary, locale);
      return base({
        title: c.kbGapTitle,
        object: fill(payload.topics > 1 ? c.kbGapMany : c.kbGapBody, { topic, n: payload.count, days: payload.days, m: payload.topics - 1 }),
        icon: "flag",
        source: c.sGuestMessage,
        event: payload.eventKey,
      });
    }
    case "guest_message.new":
      return base({
        title: c.guestMessageNewTitle,
        object: c.guestMessageNewBody,
        icon: "comment",
        source: c.sGuestMessage,
        event: payload.eventKey,
      });
    case "guest_message.stalled":
      return base({
        title: c.guestMessageStalledTitle,
        object: fill(c.guestMessageStalledBody, { n: Math.max(1, payload.minutes) }),
        icon: "comment",
        source: c.sGuestMessage,
        event: payload.eventKey,
      });
    case "guest_message.ai_handoff": {
      const reasons = dictionary.handoffs.reasons as Record<string, string>;
      return base({
        title: c.handoffTitle,
        object: reasons[payload.reasonCode] ?? dictionary.handoffs.reasons.other,
        icon: "comment",
        source: c.sGuestMessage,
        event: payload.eventKey,
      });
    }
    case "checkin.device_offline": {
      const place = placeOf(payload.buildingName);
      return base({
        title: c.deviceOfflineTitle,
        object: join(fill(c.deviceOfflineBody, { device: payload.deviceName }), place),
        unnamed: !place,
        icon: "flag",
        source: c.sDevice,
        event: payload.eventKey,
        locationLabel: place,
      });
    }
    case "reservation.same_day_new":
    case "reservation.same_day_cancel": {
      const place = placeOf(payload.buildingName, payload.roomLabel);
      return base({
        title: payload.eventKey === "reservation.same_day_new" ? c.reservationSameDayNewTitle : c.reservationSameDayCancelTitle,
        object: join(place, dateLabel(payload.checkInDate, locale)),
        icon: payload.eventKey === "reservation.same_day_new" ? "bell" : "flag",
        source: c.sReservation,
        event: payload.eventKey,
        locationLabel: place,
      });
    }
    case "reservation.checkin_date_changed": {
      const place = placeOf(payload.buildingName, payload.roomLabel);
      return base({
        title: c.reservationCheckinChangedTitle,
        object: join(
          place,
          fill(c.reservationCheckinChangedBody, { from: dateLabel(payload.fromDate, locale), to: dateLabel(payload.toDate, locale) }),
        ),
        icon: "clock",
        source: c.sReservation,
        event: payload.eventKey,
        locationLabel: place,
      });
    }
    case "cleaning.assignment_changed": {
      const place = placeOf(payload.buildingName, payload.roomLabel);
      const rooms = payload.roomCount > 1 ? fill(c.cleaningRoomsMore, { place, n: payload.roomCount - 1 }) : place;
      const titles = {
        assigned: c.cleaningAssignedTitle,
        unassigned: c.cleaningUnassignedTitle,
        reassigned_in: c.cleaningReassignedInTitle,
        reassigned_out: c.cleaningReassignedOutTitle,
        day_cancelled: c.cleaningDayCancelledTitle,
        cancel_rejected: c.cleaningCancelRejectedTitle,
        room_cancelled: c.cleaningRoomCancelledTitle,
      } as const;
      return base({
        title: titles[payload.kind],
        object: join(rooms, range(payload.workDate, payload.lastWorkDate ?? payload.workDate)),
        icon: payload.kind === "assigned" || payload.kind === "reassigned_in" ? "bell" : "flag",
        source: c.sCleaning,
        event: `${payload.eventKey}:${payload.kind}`,
        locationLabel: place,
      });
    }
    case "cleaning.overdue": {
      const place = placeOf(payload.buildingName, payload.roomLabel);
      return base({
        title: c.cleaningOverdueTitle,
        object: join(fill(c.cleaningOverdueBody, { n: Math.max(1, payload.roomCount) }), place),
        unnamed: !place,
        icon: "clock",
        source: c.sCleaning,
        event: payload.eventKey,
        locationLabel: place,
      });
    }
    case "cleaning.started":
    case "cleaning.completed": {
      const place = placeOf(payload.buildingName, payload.roomLabel);
      return base({
        title: payload.eventKey === "cleaning.started" ? c.cleaningStartedTitle : c.cleaningCompletedTitle,
        object: join(place, dateLabel(payload.cleaningDate, locale)),
        icon: payload.eventKey === "cleaning.started" ? "clock" : "check",
        source: c.sCleaning,
        event: payload.eventKey,
        locationLabel: place,
      });
    }
    case "announcement.published":
      return base({
        title: c.announcementPublishedTitle,
        object: quote(payload.announcementTitle),
        icon: "megaphone",
        source: c.sAnnouncement,
        event: payload.eventKey,
      });
    case "board.new_post":
      return base({
        title: c.boardNewPostTitle,
        object: payload.postTitle ? quote(payload.postTitle) : c.boardNewPostUntitled,
        unnamed: !payload.postTitle,
        icon: "comment",
        source: c.sBoard,
        event: payload.eventKey,
      });
    case "system.automation_failed":
    case "system.health_alert":
      return base({
        title: payload.eventKey === "system.automation_failed" ? c.automationFailedTitle : c.healthAlertTitle,
        object: payload.eventKey === "system.automation_failed" ? c.automationFailedBody : c.healthAlertBody,
        icon: "flag",
        source: c.sAutomation,
        event: `${payload.eventKey}:${payload.kind}`,
      });
    case "reservation.new":
    case "reservation.cancelled": {
      const place = placeOf(payload.buildingName, payload.roomLabel);
      return base({
        title: payload.eventKey === "reservation.new" ? c.reservationNewTitle : c.reservationCancelledTitle,
        object: join(place, dateLabel(payload.checkInDate, locale)),
        icon: payload.eventKey === "reservation.new" ? "bell" : "flag",
        source: c.sReservation,
        event: payload.eventKey,
        locationLabel: place,
      });
    }
    case "checkin.completed": {
      const place = placeOf(payload.buildingName, payload.roomLabel);
      const rooms = payload.roomCount > 1 ? fill(c.cleaningRoomsMore, { place, n: payload.roomCount - 1 }) : place;
      return base({
        title: c.checkinCompletedTitle,
        object: join(rooms, dateLabel(payload.checkInDate, locale)),
        icon: "check",
        source: c.sDevice,
        event: payload.eventKey,
        locationLabel: place,
      });
    }
    case "checkout.completed": {
      const place = placeOf(payload.buildingName, payload.roomLabel);
      const rooms = payload.roomCount > 1 ? fill(c.cleaningRoomsMore, { place, n: payload.roomCount - 1 }) : place;
      return base({
        title: b4.checkoutCompletedTitle,
        object: join(rooms, dateLabel(payload.checkOutDate, locale)),
        icon: "check",
        source: c.sReservation,
        event: payload.eventKey,
        locationLabel: place,
      });
    }
    case "attendance.late": {
      const name = payload.personName.trim() || c.tierNames.staff;
      return base({
        title: b4.attendanceLateTitle,
        object: fill(c.withName, { name, text: fill(b4.attendanceLateBody, { time: payload.startTime }) }),
        icon: "clock",
        source: c.sAttendance,
        event: payload.eventKey,
      });
    }
    case "maintenance.resolved": {
      const place = placeOf(payload.buildingName, payload.isBuildingOnly ? undefined : payload.roomLabel);
      return base({
        title: c.maintenanceResolvedTitle,
        object: place,
        icon: "check",
        source: c.sMaintenance,
        event: payload.eventKey,
        locationLabel: place,
      });
    }
    case "lost_item.registered":
    case "lost_item.returned": {
      const place = placeOf(payload.buildingName, payload.roomLabel);
      return base({
        title: payload.eventKey === "lost_item.registered" ? c.lostRegisteredTitle : c.lostReturnedTitle,
        object: join(quote(payload.itemName), place),
        icon: payload.eventKey === "lost_item.registered" ? "box" : "check",
        source: c.sLost,
        event: payload.eventKey,
        locationLabel: place,
      });
    }
    case "member.tier_changed": {
      const tiers = c.tierNames;
      return base({
        title: c.tierChangedTitle,
        object: fill(c.tierChangedBody, { from: tiers[payload.tierFrom], to: tiers[payload.tierTo] }),
        icon: "user",
        source: c.sAccount,
        event: `${payload.eventKey}:${payload.tierTo}`,
      });
    }
    case "attendance.clock_in":
    case "attendance.clock_out": {
      // 이름이 비면 일반 이름(스태프) — 「 님 · 09:02」 처럼 빈 이름이 남지 않게.
      const name = payload.personName.trim() || c.tierNames.staff;
      return base({
        title: payload.eventKey === "attendance.clock_in" ? c.clockInTitle : c.clockOutTitle,
        object: payload.timeLabel ? fill(c.withName, { name, text: payload.timeLabel }) : name,
        unnamed: !payload.personName.trim(),
        icon: "clock",
        source: c.sAttendance,
        event: payload.eventKey,
      });
    }
    case "daily_report.slack_result":
      return base({
        title: c.dailyReportSlackFailedTitle,
        object: join(
          dateLabel(payload.reportDate, locale),
          payload.reason === "not_configured" ? c.dailyReportSlackNotConfigured : c.dailyReportSlackError,
        ),
        icon: "flag",
        source: c.sDailyReport,
        event: `${payload.eventKey}:${payload.reason}`,
      });
    case "summary.morning": {
      const part = (template: string, value: number | undefined) => (value && value > 0 ? fill(template, { n: value }) : "");
      const object =
        join(
          part(c.summaryCheckins, payload.checkins),
          part(c.summaryCheckouts, payload.checkouts),
          part(c.summaryCleanings, payload.cleanings),
          part(c.summaryStaff, payload.scheduledStaff),
          part(c.summaryDigest, payload.digestCount),
        ) || c.summaryEmpty;
      return base({ title: c.summaryTitle, object, icon: "bell", source: c.sSummary, event: payload.eventKey });
    }
  }
}
