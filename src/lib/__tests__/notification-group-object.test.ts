// 접힌 묶음의 둘째 줄 — 「{이름} 외」는 이름이 있을 때만. 문장 · 같은 대화 뒤에는 붙이지 않는다(2026-12-17). ko · ja · en.
import { describe, expect, it } from "vitest";

import { getDictionary, type Locale } from "@/lib/i18n";
import { buildNotificationViews } from "@/lib/notifications/brief";
import { groupNotificationViews, groupObjectText } from "@/lib/notifications/grouping";
import { isN3NotificationPayload, N3_EVENT_KEYS, type N3EventKey } from "@/lib/notifications/types";

const LOCALES: Locale[] = ["ko", "ja", "en"];
const NOW = new Date("2026-12-17T03:00:00Z");

function collapsed(locale: Locale, type: string, payloads: Record<string, unknown>[], expanded = false) {
  const rows = payloads.map((payload, i) => ({
    id: `n-${i}`, type, payload, href: "/x", read_at: null, created_at: `2026-12-17T02:0${9 - i}:00+00:00`,
  }));
  const { views } = buildNotificationViews(rows as never, { locale, timeZone: "Asia/Tokyo", now: NOW });
  const groups = groupNotificationViews(views);
  expect(groups).toHaveLength(1);
  const w = getDictionary(locale).mobile.notifications.w;
  return { text: groupObjectText(groups[0], expanded, w.objectMore), head: groups[0].head.object, w };
}

const guest = (eventKey: string, extra: Record<string, unknown> = {}) => ({ eventKey, conversationId: "c-1", ...extra });

describe.each(LOCALES)("묶음 둘째 줄 %s", (locale) => {
  it("같은 대화로 합친 손님 새 메시지는 문장 그대로", () => {
    const { text, head } = collapsed(locale, "guest_message", [guest("guest_message.new"), guest("guest_message.new")]);
    expect(head).toBe(getDictionary(locale).mobile.notifications.events.guestMessageNewBody);
    expect(text).toBe(head);
  });

  it("이름 없는 문장(손님 답 없음 · AI 넘김 · 본인 근무 안내)도 그대로", () => {
    const cases: [string, Record<string, unknown>[]][] = [
      ["guest_message", [guest("guest_message.stalled", { minutes: 10 }), guest("guest_message.stalled", { minutes: 5, conversationId: "c-2" })]],
      ["guest_message", [guest("guest_message.ai_handoff", { reasonCode: "other" }), guest("guest_message.ai_handoff", { reasonCode: "other", conversationId: "c-2" })]],
      ["attendance_activity", [1, 2].map((n) => ({ event: "abnormal_session", audience: "self", subjectUserId: "u", sessionId: `s-${n}` }))],
    ];
    for (const [type, payloads] of cases) {
      const { text, head } = collapsed(locale, type, payloads);
      expect(head).toBeTruthy();
      expect(text).toBe(head);
    }
  });

  it("이름이 있으면 예전처럼 「외」를 붙이고, 펼치면 뺀다", () => {
    const tasks = ["A", "B"].map((taskTitle) => ({ event: "overdue", taskId: "11111111-1111-4111-8111-111111111111", taskTitle, projectId: null, actorUserId: null }));
    const { text, head, w } = collapsed(locale, "task_overdue", tasks);
    expect(head).toContain("A");
    expect(text).toBe(w.objectMore.replace("{object}", head));
    expect(collapsed(locale, "task_overdue", tasks, true).text).toBe(head);
  });
});

// 모든 N3 사건 — 둘째 줄 끝이 이름 · 날짜 · 시각이면 「외」, 문장 · 고정 글이면 그대로. 새 사건을 넣으면 여기서 골라야 컴파일된다.
const D = "2026-12-20";
const room = { buildingName: "Sakura", roomLabel: "201" };
const noRoom = { buildingName: "", roomLabel: "" };
type Case = [payload: Record<string, unknown>, suffix: boolean];
const EVENT_CASES: Record<N3EventKey, Case[]> = {
  "leave.requested": [[{ requestId: "r", applicantName: "Kim", leaveType: "paid", startDate: D, endDate: D, daysCount: 1 }, true]],
  "leave.decided": [[{ requestId: "r", decision: "approved", leaveType: "paid", startDate: D, endDate: D }, true]],
  "order.requested": [[{ orderId: "o", orderTitle: "Towels", buildingName: "", itemCount: 1, urgent: false }, true]],
  "order.rejected": [[{ orderId: "o", orderTitle: "Towels", buildingName: "Sakura" }, true]],
  "staff_document.reviewed": [[{ documentId: "d", decision: "confirm" }, false]],
  "board.reported": [[{ postId: "p", commentId: null, targetType: "post", reason: "spam" }, false]],
  "lost_item.dispose_soon": [[{ itemId: "i", itemName: "Bag", ...room, dueDate: D, daysLeft: 3 }, true]],
  "lost_item.disposed": [[{ itemId: "i", itemName: "Bag", ...noRoom, auto: true }, true]],
  "payroll.approval_overdue": [[{ workYm: "2026-11", payday: D, daysLeft: 3, stage: "senmu" }, false]],
  "integration.price_key_error": [[{ jobId: "j", partial: true, failed: 1, total: 2 }, false]],
  "platform_access.requested": [[{ grantId: "g" }, false]],
  "integration.disconnected": [[{ integrationId: "i", provider: "slack" }, false]],
  "integration.inventory_webhook_missing": [[{ dayKey: D, hours: 24 }, false]],
  "integration.translation_quota": [[{ monthKey: "2026-12", limit: "organization" }, false]],
  "integration.review_sync_failed": [[{ dayKey: D, ageDays: 2 }, false]],
  "guest_message.new": [[{ conversationId: "c" }, false]],
  "guest_ai.auto_send_stopped": [[{ dayKey: D, topicKey: "parking", topicName: null, reason: "low_match", count: 1 }, false]],
  "guest_ai.kb_gap": [[{ topicKey: "parking", topicName: null, count: 4, days: 7, topics: 1 }, false]],
  "guest_message.stalled": [[{ conversationId: "c", minutes: 10 }, false]],
  "guest_message.ai_handoff": [[{ handoffId: "h", reasonCode: "other", conversationId: null }, false]],
  "checkin.device_offline": [
    [{ deviceId: "d", deviceName: "Front", buildingName: "Sakura", lastSeenAt: "2026-12-17T00:00:00Z" }, true],
    [{ deviceId: "d", deviceName: "Front", buildingName: "", lastSeenAt: "2026-12-17T00:00:00Z" }, false],
  ],
  "reservation.same_day_new": [[{ reservationId: "r", ...room, checkInDate: D }, true]],
  "reservation.same_day_cancel": [[{ reservationId: "r", ...room, checkInDate: D }, true]],
  "reservation.checkin_date_changed": [[{ reservationId: "r", ...room, fromDate: D, toDate: "2026-12-22" }, true]],
  "cleaning.assignment_changed": [[{ kind: "assigned", workDate: D, ...room, roomCount: 1 }, true]],
  "cleaning.overdue": [
    [{ dayKey: D, roomCount: 3, ...room }, true],
    [{ dayKey: D, roomCount: 3, ...noRoom }, false],
  ],
  "cleaning.started": [[{ sessionId: "s", ...room, cleaningDate: D }, true]],
  "cleaning.completed": [[{ sessionId: "s", ...room, cleaningDate: D }, true]],
  "announcement.published": [[{ announcementId: "a", announcementTitle: "Hi" }, true]],
  "board.new_post": [
    [{ postId: "p", postTitle: "Hi" }, true],
    [{ postId: "p", postTitle: "" }, false],
  ],
  "reservation.new": [[{ reservationId: "r", ...room, checkInDate: D }, true]],
  "checkin.completed": [[{ stayId: "s", ...room, roomCount: 1, checkInDate: D }, true]],
  "checkout.completed": [[{ reservationId: "r", ...room, roomCount: 1, checkOutDate: D }, true]],
  "attendance.late": [[{ dayKey: D, userId: "u", personName: "Kim", startTime: "09:00" }, false]],
  "daily_report.slack_result": [
    [{ reportDate: D, reason: "error" }, false],
    [{ reportDate: D, reason: "not_configured" }, false],
  ],
  "maintenance.resolved": [[{ maintenanceId: "m", ...room, isBuildingOnly: false }, true]],
  "lost_item.registered": [[{ itemId: "i", itemName: "Bag", ...room }, true]],
  "lost_item.returned": [[{ itemId: "i", itemName: "Bag", ...room }, true]],
  "member.tier_changed": [[{ tierFrom: "staff", tierTo: "manager" }, false]],
  "attendance.clock_in": [
    [{ sessionId: "s", userId: "u", personName: "Kim", timeLabel: "09:02", operatingDate: D }, true],
    [{ sessionId: "s", userId: "u", personName: "", timeLabel: null, operatingDate: D }, false],
  ],
  "attendance.clock_out": [[{ sessionId: "s", userId: "u", personName: "Kim", timeLabel: "18:02", operatingDate: D }, true]],
  "summary.morning": [[{ dayKey: D, checkins: 2 }, false]],
  "reservation.cancelled": [[{ reservationId: "r", ...room, checkInDate: D }, true]],
  "system.automation_failed": [[{ kind: "not_sent", detail: { kind: "not_sent", jobKey: "daily_report", date: D } }, false]],
  "system.health_alert": [[{ kind: "reviews_stale", detail: { kind: "reviews_stale", key: "k", lastAt: "2026-12-17T00:00:00Z", days: 3 } }, false]],
};
const CASES = LOCALES.flatMap((locale) =>
  N3_EVENT_KEYS.flatMap((eventKey) => EVENT_CASES[eventKey].map(([payload, suffix], i) => ({ locale, eventKey, i, payload, suffix }))),
);

it.each(CASES)("$locale $eventKey #$i → 「외」 $suffix", ({ locale, eventKey, payload, suffix }) => {
  const full = { eventKey, ...payload };
  expect(isN3NotificationPayload(full)).toBe(true);
  const { text, head, w } = collapsed(locale, "cleaning_activity", [full, full]);
  expect(head).toBeTruthy();
  expect(text).toBe(suffix ? w.objectMore.replace("{object}", head) : head);
});
