// 알림 N3 — 2순위 새 사건 원본(받는 사람 · 중복 막기 · 본인 빼기) · 매일 점검 시각 · 화면 글(ko · ja · en) · 대시보드 주소.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (task: () => unknown) => void task() }));
vi.mock("@/lib/notifications/enqueue", () => ({ enqueueNotification: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: vi.fn() }));
vi.mock("@/lib/buildings/catalog", () => ({ getOrgBuildingCatalog: vi.fn() }));
vi.mock("@/lib/notifications/engine-server", () => ({ loadEventReferenceMinutes: vi.fn() }));
vi.mock("@/lib/payroll-settings-server", () => ({ loadOrgPayrollSettings: vi.fn() }));
vi.mock("@/lib/notifications/recipients-server", () => ({ notificationRecipientIdsWithCapability: vi.fn() }));
vi.mock("@/lib/org-locale", () => ({ readOrgLocale: vi.fn() }));

import { catalogEntry, type NotificationCatalogEntry } from "@/lib/notifications/catalog";
import { planRecipients, type RecipientContext, type RecipientMember } from "@/lib/notifications/recipients";
import { leaveDecidedEvent, leaveRequestedEvent } from "@/lib/notifications/sources/leave";
import { orderRejectedEvent, orderRequestedEvent } from "@/lib/notifications/sources/orders";
import { staffDocumentReviewedEvent } from "@/lib/notifications/sources/staff-document";
import { boardReportedEvent } from "@/lib/notifications/sources/board-report";
import { priceJobFailedEvent } from "@/lib/notifications/sources/price-key";
import { platformAccessRequestedEvent } from "@/lib/notifications/sources/platform-access";
import { lostItemDisposeSoonEvents, lostItemDisposedEvent, type LostItemNoticeRow } from "@/lib/notifications/sources/lost-items";
import {
  payrollOverdueAudience,
  payrollOverdueCandidates,
  payrollOverdueEvent,
} from "@/lib/notifications/sources/payroll-overdue";
import { DAILY_CHECK_DEFAULT_MINUTES, dailyCheckDay } from "@/lib/notifications/daily-checks";
import { eventNotificationText, n3CategoryOf } from "@/lib/notifications/event-display";
import { N3_EVENT_KEYS, isN3NotificationPayload } from "@/lib/notifications/types";
import { resolveAdminNotificationHref } from "@/lib/notifications/admin-href";
import type { Locale } from "@/lib/i18n";

const ORG = "org-1";
const entry = (key: string): NotificationCatalogEntry => {
  const e = catalogEntry(key);
  if (!e) throw new Error(`no catalog entry ${key}`);
  return e;
};
const ADMIN: RecipientMember = { userId: "admin", tier: "admin" };
const MGR: RecipientMember = { userId: "mgr", tier: "manager" };
const STAFF: RecipientMember = { userId: "staff", tier: "staff" };
const ctx = (members: RecipientMember[] = [ADMIN, MGR, STAFF]): RecipientContext => ({
  members,
  duty: { clockedIn: new Set(), scheduled: new Set() },
  nowMinutes: 12 * 60,
});
const ids = (plan: ReturnType<typeof planRecipients>) => plan.recipients.map((r) => r.userId).sort();

describe("N3 원본 — 사건 모양", () => {
  it("연차 신청: 신청한 사람이 행동한 사람(본인은 받지 않음) · 신청 하나에 한 번", () => {
    const e = leaveRequestedEvent({
      organizationId: ORG,
      requestId: "req-1",
      applicantUserId: "staff",
      applicantName: "Kim",
      leaveType: "annual",
      startDate: "2026-12-20",
      endDate: "2026-12-21",
      daysCount: 2,
    });
    expect(e.eventKey).toBe("leave.requested");
    expect(e.actorUserId).toBe("staff");
    expect(e.dedupeKey).toBe("leave_requested:req-1");
    const plan = planRecipients({ entry: entry(e.eventKey), actorUserId: e.actorUserId }, ctx([ADMIN, STAFF]));
    expect(ids(plan)).not.toContain("staff");
  });

  it("연차 대신 신청(관리자 콘솔): 낸 관리자가 행동한 사람 — 결재자 중 낸 사람만 빠진다", () => {
    const e = leaveRequestedEvent({
      organizationId: ORG,
      requestId: "req-2",
      applicantUserId: "staff",
      submittedByUserId: "admin",
      applicantName: "Kim",
      leaveType: "annual",
      startDate: "2026-12-20",
      endDate: "2026-12-20",
      daysCount: 1,
    });
    expect(e.actorUserId).toBe("admin");
    const plan = planRecipients({ entry: entry(e.eventKey), actorUserId: e.actorUserId }, ctx([ADMIN, STAFF]));
    expect(ids(plan)).not.toContain("admin");
  });

  it("연차 결과: 신청한 사람만(당사자) · 승인/반려마다 따로", () => {
    const base = { organizationId: ORG, requestId: "req-1", deciderUserId: "admin", applicantUserId: "staff", leaveType: "annual", startDate: "2026-12-20", endDate: "2026-12-20" };
    const ok = leaveDecidedEvent({ ...base, decision: "approved" });
    const no = leaveDecidedEvent({ ...base, decision: "rejected" });
    expect(ok.subjectUserIds).toEqual(["staff"]);
    expect(ok.dedupeKey).not.toBe(no.dedupeKey);
    const plan = planRecipients({ entry: entry(ok.eventKey), actorUserId: "admin", subjectUserIds: ok.subjectUserIds }, ctx());
    expect(ids(plan)).toEqual(["staff"]);
  });

  it("주문 요청 · 반려: 요청한 사람은 요청 알림을 받지 않고 반려 알림만 받는다", () => {
    const req = orderRequestedEvent(
      { organizationId: ORG, orderId: "o-1", requesterUserId: "staff", orderTitle: "Towels", buildingName: "B", itemCount: 3, urgent: true },
      "bld-1",
    );
    expect(req.buildingId).toBe("bld-1");
    expect(req.dedupeKey).toBe("order_requested:o-1");
    expect(ids(planRecipients({ entry: entry(req.eventKey), actorUserId: "staff", buildingId: "bld-1" }, ctx()))).not.toContain("staff");
    const rej = orderRejectedEvent(
      { organizationId: ORG, orderId: "o-1", rejecterUserId: "mgr", requesterUserId: "staff", orderTitle: "Towels", buildingName: "B" },
      "2026-12-13T01:00:00.000Z",
    );
    expect(rej.subjectUserIds).toEqual(["staff"]);
    expect(rej.dedupeKey).toBe("order_rejected:o-1:2026-12-13T01:00:00.000Z");
  });

  it("직원 서류 · 게시판 신고 · 지원 접근: 키와 중복 막기", () => {
    const doc = staffDocumentReviewedEvent({ organizationId: ORG, documentId: "d-1", reviewerUserId: "admin", subjectUserId: "staff", decision: "return" });
    expect(doc.subjectUserIds).toEqual(["staff"]);
    expect(doc.dedupeKey).toBe("staff_document_reviewed:d-1:return");
    const report = boardReportedEvent({ organizationId: ORG, reporterUserId: "staff", targetType: "comment", postId: "p-1", commentId: "c-1", reason: "spam" });
    expect(report.sourceId).toBe("c-1");
    expect(report.dedupeKey).toBe("board_reported:c-1:staff");
    const access = platformAccessRequestedEvent({ organizationId: ORG, grantId: "g-1", operatorUserId: "op" });
    expect(access.dedupeKey).toBe("platform_access_requested:g-1");
    expect(entry(access.eventKey).locked).toBe(true);
  });

  it("가격 반영 실패: 회사 날짜 하루 · 실패/일부 실패마다 한 번", () => {
    const a = priceJobFailedEvent({ organizationId: ORG, jobId: "j-1", partial: false, failed: 5, total: 5 }, "2026-12-13");
    const b = priceJobFailedEvent({ organizationId: ORG, jobId: "j-2", partial: false, failed: 2, total: 5 }, "2026-12-13");
    const c = priceJobFailedEvent({ organizationId: ORG, jobId: "j-3", partial: true, failed: 2, total: 5 }, "2026-12-13");
    expect(a.dedupeKey).toBe(b.dedupeKey);
    expect(a.dedupeKey).not.toBe(c.dedupeKey);
  });
});

describe("N3 분실물 — 폐기 임박 · 폐기", () => {
  const row = (over: Partial<LostItemNoticeRow>): LostItemNoticeRow => ({
    id: "l-1",
    organization_id: ORG,
    status: "stored",
    found_at: "2026-11-01T03:00:00.000Z",
    hold_until: "2026-12-15",
    item_name: "Umbrella",
    property_name: "B",
    room_label: "101",
    ...over,
  });

  it("보관 끝 0~3일 남은 진행 중 건만, 끝 날짜마다 한 번", () => {
    const events = lostItemDisposeSoonEvents(
      [
        row({}),
        row({ id: "l-2", hold_until: "2026-12-30" }),
        row({ id: "l-3", status: "returned" }),
        row({ id: "l-4", hold_until: "2026-12-10" }),
      ],
      "2026-12-13",
      () => "bld-1",
    );
    expect(events.map((e) => e.sourceId)).toEqual(["l-1"]);
    expect(events[0].dedupeKey).toBe("lost_item_dispose_soon:l-1:2026-12-15");
    expect(events[0].payload).toMatchObject({ daysLeft: 2, dueDate: "2026-12-15" });
  });

  it("폐기: 사람이 했으면 본인 빼기, 자동 폐기면 auto", () => {
    expect(lostItemDisposedEvent(row({ status: "disposed" }), { actorUserId: "mgr", buildingId: null }).payload).toMatchObject({ auto: false });
    const auto = lostItemDisposedEvent(row({ status: "disposed" }), { actorUserId: null, buildingId: null });
    expect(auto.actorUserId).toBeNull();
    expect(auto.payload).toMatchObject({ auto: true });
  });
});

describe("N3 급여 결재 지연", () => {
  const settings = { payDay: 10, senmuApproverId: "senmu", presidentApproverId: "pres" };
  const rows = [
    { target_month: "2026-11-01", status: "approval_senmu", senmu_approver_id: null, president_approver_id: null },
    { target_month: "2026-10-01", status: "preparing", senmu_approver_id: null, president_approver_id: null },
  ];

  it("지급일 3일 전부터 결재 대기 회차만(준비 중 제외)", () => {
    // 2026-11 분 지급일 = 2026-12-10(목).
    expect(payrollOverdueCandidates(rows, "2026-12-06", settings)).toEqual([]);
    const c = payrollOverdueCandidates(rows, "2026-12-08", settings);
    expect(c).toEqual([{ workYm: "2026-11", payday: "2026-12-10", daysLeft: 2, slot: "senmu", approverId: "senmu" }]);
    expect(payrollOverdueCandidates(rows, "2026-12-11", settings)).toEqual([]);
  });

  it("받는 사람: 결재자가 권한 있으면 그 사람만, 아니면 권한자 모두", () => {
    expect(payrollOverdueAudience("senmu", ["senmu", "pres"])).toEqual(["senmu"]);
    expect(payrollOverdueAudience("gone", ["senmu", "pres"])).toEqual(["senmu", "pres"]);
    expect(payrollOverdueAudience(null, [])).toEqual([]);
  });

  it("하루 한 번 · 칸마다 · audience 로만 받는다", () => {
    const [c] = payrollOverdueCandidates(rows, "2026-12-08", settings);
    const e = payrollOverdueEvent(ORG, c, ["senmu"], "2026-12-08");
    expect(e.dedupeKey).toBe(`payroll_overdue:${ORG}:2026-11:senmu:2026-12-08`);
    const plan = planRecipients(
      { entry: entry(e.eventKey), audienceUserIds: e.audienceUserIds },
      ctx([ADMIN, { userId: "senmu", tier: "admin" }]),
    );
    expect(ids(plan)).toEqual(["senmu"]);
  });
});

describe("N3 매일 점검 시각", () => {
  const D = "2026-12-13";
  it("기준 시각(없으면 9시)부터 그날 끝까지 — 그 전은 null", () => {
    expect(dailyCheckDay(8 * 60 + 59, D, null)).toBeNull();
    expect(dailyCheckDay(DAILY_CHECK_DEFAULT_MINUTES, D, null)).toBe(D);
    expect(dailyCheckDay(23 * 60 + 59, D, null)).toBe(D);
    expect(dailyCheckDay(6 * 60, D, 7 * 60)).toBeNull();
    expect(dailyCheckDay(7 * 60, D, 7 * 60)).toBe(D);
  });
  it("크론 분(:05)과 상관없이 — 23:10 기준이면 그날 23:10 이후 틱에, 자정 뒤 틱은 어제 몫", () => {
    const ref = 23 * 60 + 10;
    expect(dailyCheckDay(23 * 60 + 5, D, ref)).toBeNull();
    expect(dailyCheckDay(23 * 60 + 10, D, ref)).toBe(D);
    // 23:30 기준 · 매시 :05 틱 → 그날엔 틱이 없고 0:05 틱부터 어제 날짜 키. 창 최소 6시간이라 밀려도 다음 틱이 다시 집는다.
    expect(dailyCheckDay(5, "2026-12-14", 23 * 60 + 30)).toBe(D);
    expect(dailyCheckDay(65, "2026-12-14", 23 * 60 + 30)).toBe(D);
    expect(dailyCheckDay(5 * 60 + 29, "2026-12-14", 23 * 60 + 30)).toBe(D);
    expect(dailyCheckDay(5 * 60 + 30, "2026-12-14", 23 * 60 + 30)).toBeNull();
  });
});

const SAMPLES: Record<string, Record<string, unknown>> = {
  "leave.requested": { eventKey: "leave.requested", requestId: "r", applicantName: "Kim", leaveType: "annual", startDate: "2026-12-20", endDate: "2026-12-21", daysCount: 2 },
  "leave.decided": { eventKey: "leave.decided", requestId: "r", decision: "approved", leaveType: "annual", startDate: "2026-12-20", endDate: "2026-12-20" },
  "order.requested": { eventKey: "order.requested", orderId: "o", orderTitle: "Towels", buildingName: "", itemCount: 3, urgent: false },
  "order.rejected": { eventKey: "order.rejected", orderId: "o", orderTitle: "Towels", buildingName: "" },
  "staff_document.reviewed": { eventKey: "staff_document.reviewed", documentId: "d", decision: "return" },
  "board.reported": { eventKey: "board.reported", postId: "p", commentId: null, targetType: "post", reason: "spam" },
  "lost_item.dispose_soon": { eventKey: "lost_item.dispose_soon", itemId: "l", itemName: "Umbrella", buildingName: "", roomLabel: "-", dueDate: "2026-12-15", daysLeft: 2 },
  "lost_item.disposed": { eventKey: "lost_item.disposed", itemId: "l", itemName: "Umbrella", buildingName: "", roomLabel: "-", auto: true },
  "payroll.approval_overdue": { eventKey: "payroll.approval_overdue", workYm: "2026-11", payday: "2026-12-10", daysLeft: 2, stage: "senmu" },
  "integration.price_key_error": { eventKey: "integration.price_key_error", jobId: "j", partial: true, failed: 2, total: 5 },
  "platform_access.requested": { eventKey: "platform_access.requested", grantId: "g" },
  "guest_message.ai_handoff": { eventKey: "guest_message.ai_handoff", handoffId: "h", reasonCode: "no_evidence", conversationId: "c" },
  "summary.morning": { eventKey: "summary.morning", dayKey: "2026-12-13", checkins: 3, checkouts: 0, cleanings: 4 },
  "integration.disconnected": { eventKey: "integration.disconnected", integrationId: "i", provider: "beds24" },
  "integration.inventory_webhook_missing": { eventKey: "integration.inventory_webhook_missing", dayKey: "2026-12-15", hours: 13 },
  "integration.translation_quota": { eventKey: "integration.translation_quota", monthKey: "2026-12", limit: "organization" },
  "integration.review_sync_failed": { eventKey: "integration.review_sync_failed", dayKey: "2026-12-15", ageDays: 3 },
  "guest_message.new": { eventKey: "guest_message.new", conversationId: "c" },
  "guest_ai.auto_send_stopped": { eventKey: "guest_ai.auto_send_stopped", dayKey: "2026-12-15", topicKey: "parking", topicName: null, reason: "low_match", count: 1 },
  "guest_ai.kb_gap": { eventKey: "guest_ai.kb_gap", topicKey: "parking", topicName: null, count: 4, days: 7, topics: 1 },
  "guest_message.stalled": { eventKey: "guest_message.stalled", conversationId: "c", minutes: 10 },
  "checkin.device_offline": { eventKey: "checkin.device_offline", deviceId: "d", deviceName: "Lobby", buildingName: "Harbor A", lastSeenAt: "2026-12-15T01:00:00Z" },
  "reservation.same_day_new": { eventKey: "reservation.same_day_new", reservationId: "r", buildingName: "Harbor A", roomLabel: "201", checkInDate: "2026-12-15" },
  "reservation.same_day_cancel": { eventKey: "reservation.same_day_cancel", reservationId: "r", buildingName: "Harbor A", roomLabel: "201", checkInDate: "2026-12-15" },
  "reservation.checkin_date_changed": { eventKey: "reservation.checkin_date_changed", reservationId: "r", buildingName: "Harbor A", roomLabel: "201", fromDate: "2026-12-15", toDate: "2026-12-16" },
  "cleaning.assignment_changed": { eventKey: "cleaning.assignment_changed", kind: "assigned", workDate: "2026-12-15", buildingName: "Harbor A", roomLabel: "201", roomCount: 2 },
  "cleaning.overdue": { eventKey: "cleaning.overdue", dayKey: "2026-12-15", roomCount: 3, buildingName: "Harbor A", roomLabel: "201" },
  "cleaning.started": { eventKey: "cleaning.started", sessionId: "s-1", buildingName: "Harbor A", roomLabel: "201", cleaningDate: "2026-12-15" },
  "cleaning.completed": { eventKey: "cleaning.completed", sessionId: "s-1", buildingName: "Harbor A", roomLabel: "201", cleaningDate: "2026-12-15" },
  "announcement.published": { eventKey: "announcement.published", announcementId: "a-1", announcementTitle: "Holiday hours" },
  "board.new_post": { eventKey: "board.new_post", postId: "p-1", postTitle: "Lunch" },
  "reservation.new": { eventKey: "reservation.new", reservationId: "r-1", buildingName: "Harbor A", roomLabel: "201", checkInDate: "2026-12-20" },
  "checkin.completed": {
    eventKey: "checkin.completed",
    stayId: "s-1",
    buildingName: "Harbor A",
    roomLabel: "201",
    roomCount: 2,
    checkInDate: "2026-12-20",
  },
  "daily_report.slack_result": { eventKey: "daily_report.slack_result", reportDate: "2026-12-16", reason: "error" },
  "maintenance.resolved": { eventKey: "maintenance.resolved", maintenanceId: "m", buildingName: "", roomLabel: "201", isBuildingOnly: false },
  "lost_item.registered": { eventKey: "lost_item.registered", itemId: "i", itemName: "Wallet", buildingName: "", roomLabel: "201" },
  "lost_item.returned": { eventKey: "lost_item.returned", itemId: "i", itemName: "Wallet", buildingName: "", roomLabel: "201" },
  "member.tier_changed": { eventKey: "member.tier_changed", tierFrom: "staff", tierTo: "manager" },
  "attendance.clock_in": { eventKey: "attendance.clock_in", sessionId: "s1", userId: "u1", personName: "Kim", timeLabel: "09:02", operatingDate: "2026-12-16" },
  "attendance.clock_out": { eventKey: "attendance.clock_out", sessionId: "s1", userId: "u1", personName: "Kim", timeLabel: "18:10", operatingDate: "2026-12-16" },
  "checkout.completed": {
    eventKey: "checkout.completed",
    reservationId: "r-1",
    buildingName: "Harbor A",
    roomLabel: "201",
    roomCount: 1,
    checkOutDate: "2026-12-20",
  },
  "attendance.late": { eventKey: "attendance.late", dayKey: "2026-12-16", userId: "u1", personName: "Kim", startTime: "09:00" },
  "reservation.cancelled": { eventKey: "reservation.cancelled", reservationId: "r-1", buildingName: "Harbor A", roomLabel: "201", checkInDate: "2026-12-20" },
  "system.automation_failed": {
    eventKey: "system.automation_failed",
    kind: "not_sent",
    detail: { kind: "not_sent", jobKey: "daily_report", date: "2026-12-16" },
  },
  "system.health_alert": {
    eventKey: "system.health_alert",
    kind: "reviews_stale",
    detail: { kind: "reviews_stale", key: "health:reviews_stale:x", lastAt: "2026-12-10T00:00:00Z", days: 6 },
  },
};

describe("N3 화면 글 — ko · ja · en", () => {
  const locales: Locale[] = ["ko", "ja", "en"];
  it.each(N3_EVENT_KEYS.map((k) => [k]))("%s 는 세 언어 모두 제목 · 줄 글이 있고 {자리} 가 남지 않는다", (key) => {
    const payload = SAMPLES[key];
    expect(isN3NotificationPayload(payload)).toBe(true);
    const titles = new Set<string>();
    for (const locale of locales) {
      const text = eventNotificationText(payload, locale, {});
      expect(text).not.toBeNull();
      for (const part of [text!.title, text!.object, text!.body, text!.source]) {
        expect(part.length).toBeGreaterThan(0);
        expect(part).not.toMatch(/\{[a-z]+\}/);
      }
      titles.add(text!.title);
    }
    expect(titles.size).toBe(3);
    expect(n3CategoryOf(payload)).not.toBeNull();
  });

  it("잠금 화면 제목에 사람 이름 · 품목이 들어가지 않는다", () => {
    for (const locale of locales) {
      expect(eventNotificationText(SAMPLES["leave.requested"], locale, {})!.title).not.toContain("Kim");
      expect(eventNotificationText(SAMPLES["order.requested"], locale, {})!.title).not.toContain("Towels");
    }
  });

  it("아침 요약: 0 · 없는 숫자는 숨기고, 모두 없으면 빈 문구", () => {
    const en = eventNotificationText(SAMPLES["summary.morning"], "en", {})!;
    expect(en.object).toBe("Check-ins 3 · Cleanings 4");
    expect(eventNotificationText({ eventKey: "summary.morning", dayKey: "2026-12-13" }, "ko", {})!.object).toBe("오늘 예정된 일이 없어요");
  });

  it("모양이 깨진 payload · 다른 사건은 null(예전 글로)", () => {
    expect(eventNotificationText({ eventKey: "leave.requested" }, "ko", {})).toBeNull();
    expect(eventNotificationText({ eventKey: "maintenance.urgent" }, "ko", {})).toBeNull();
    expect(eventNotificationText(null, "ko", {})).toBeNull();
  });
});

describe("N3 대시보드 주소", () => {
  const href = (key: string, mobile = "/mobile/attendance/leave") => resolveAdminNotificationHref(mobile, { payload: SAMPLES[key] });
  it("사건별 대시보드 화면 · 본인 것은 펼침 · /mobile 은 넘기지 않음", () => {
    expect(href("leave.requested")).toBe("/admin/attendance/leave?requestId=r");
    expect(href("leave.decided")).toBeNull();
    expect(href("order.requested", "/mobile/requests/orders/o")).toBe("/admin/orders?order=o");
    expect(href("staff_document.reviewed", "/account/id-card")).toBeNull();
    expect(href("board.reported")).toBe("/admin/board-reports");
    expect(href("lost_item.dispose_soon")).toBe("/admin/lost-found?item=l");
    expect(href("payroll.approval_overdue")).toBe("/admin/attendance/payroll?ym=2026-11");
    expect(href("integration.price_key_error")).toBe("/admin/settings/integrations");
    expect(href("platform_access.requested")).toBe("/admin/settings/support-access");
    expect(href("summary.morning")).toBe("/admin");
    for (const key of N3_EVENT_KEYS) expect(href(key) ?? "").not.toMatch(/^\/mobile/);
  });

  it("id 자리에 이상한 글자가 있으면 목록 화면으로", () => {
    expect(
      resolveAdminNotificationHref("/mobile/x", { payload: { ...SAMPLES["leave.requested"], requestId: "a/b?c" } }),
    ).toBe("/admin/attendance/leave");
  });
});

describe("guest_ai.kb_gap — 답변이 필요한 질문", () => {
  const text = (locale: Locale, more: Record<string, unknown> = {}) => eventNotificationText({ ...SAMPLES["guest_ai.kb_gap"], ...more }, locale, {})!;
  it("주제 · 기간 · 건수, 여러 주제면 나머지 수까지", () => {
    expect(text("ko").title).toBe("답변이 필요한 질문이 쌓였어요");
    expect(text("ko").object).toBe("주차 · 최근 7일 4건");
    expect(text("ko", { topics: 3 }).object).toBe("주차 외 2개 주제");
    expect(text("ja").object).toContain("駐車場");
    expect(text("en").object).toContain("Parking");
  });
  it("PC 는 「답변 필요」 보기, 받는 사람은 답을 승인할 수 있는 사람", () => {
    expect(resolveAdminNotificationHref("/mobile/messages", { type: "guest_message_activity", payload: SAMPLES["guest_ai.kb_gap"] })).toBe("/admin/ai-replies?view=gaps");
    expect(entry("guest_ai.kb_gap").legacyType).toBe("guest_message_activity");
    expect(ids(planRecipients({ entry: entry("guest_ai.kb_gap") }, ctx()))).toEqual(ids(planRecipients({ entry: entry("guest_message.new") }, ctx())));
  });
  it("모양이 틀린 것은 그리지 않는다", () => {
    for (const bad of [{ count: 0 }, { days: "7" }, { topics: 0 }, { topicKey: "" }, { topicName: "x" }]) expect(isN3NotificationPayload({ ...SAMPLES["guest_ai.kb_gap"], ...bad })).toBe(false);
  });
});

describe("guest_ai.auto_send_stopped — 자동 발송을 멈춘 주제", () => {
  const text = (locale: Locale, more: Record<string, unknown> = {}) => eventNotificationText({ ...SAMPLES["guest_ai.auto_send_stopped"], ...more }, locale, {})!;
  it("제목 · 이유 · 여러 개 — 제품 기본 주제는 받는 사람 언어로", () => {
    expect(text("ko").title).toBe("자동 발송을 멈춘 주제가 있어요");
    expect(text("ko").object).toBe("주차 · 직원 답변과 달라졌어요");
    expect(text("ko", { reason: "high_reask" }).object).toBe("주차 · 손님이 다시 묻는 일이 늘었어요");
    expect(text("ko", { count: 3 }).object).toBe("주차 외 2개");
    expect(text("ja").object).toContain("駐車場");
    expect(text("en").object).toContain("Parking");
    expect(text("en", { count: 2 }).object).toBe("Parking and 1 more");
  });
  it("회사가 만든 주제는 저장된 이름 — 그 언어가 없으면 있는 이름으로", () => {
    const custom = { topicKey: "c_pool", topicName: { ko: "수영장", en: "Pool" } };
    expect(text("ko", custom).object).toMatch(/^수영장 · /);
    expect(text("ja", custom).object).toMatch(/^Pool · /);
    expect(text("ja", { ...custom, topicName: { ko: "수영장" } }).object).toMatch(/^수영장 · /);
  });
  it("PC 는 자동 발송 화면, 받는 사람은 손님 메시지를 관리하는 사람만", () => {
    expect(resolveAdminNotificationHref("/mobile/messages", { type: "guest_message_activity", payload: SAMPLES["guest_ai.auto_send_stopped"] })).toBe("/admin/ai-replies/auto");
    const e = entry("guest_ai.auto_send_stopped");
    expect(ids(planRecipients({ entry: e }, ctx()))).toEqual(["admin"]);
    expect(e.legacyType).toBe("guest_message_activity");
  });
  it("모양이 틀린 것은 그리지 않는다", () => {
    for (const bad of [{ reason: "other" }, { count: 0 }, { topicKey: "" }, { topicName: "x" }]) expect(isN3NotificationPayload({ ...SAMPLES["guest_ai.auto_send_stopped"], ...bad })).toBe(false);
  });
});

describe("guest_message.ai_handoff — 「알림」이 아니라 손님 메시지로 보인다", () => {
  it("종류 이름 · 제목 · 넘긴 이유(3개 언어)", async () => {
    const { notificationTypeLabel } = await import("@/lib/notifications/display");
    expect(notificationTypeLabel("guest_message_activity", "ko")).toBe("고객 메시지");
    expect(notificationTypeLabel("guest_message_activity", "en")).toBe("Guest Messages");
    const ko = eventNotificationText(SAMPLES["guest_message.ai_handoff"], "ko", {})!;
    expect(ko.title).toBe("AI 응대 이관");
    expect(ko.object).toBe("근거 없음");
    expect(ko.category).toBe("work");
    expect(eventNotificationText({ ...SAMPLES["guest_message.ai_handoff"], reasonCode: "zzz" }, "ja", {})!.object).toBeTruthy();
    expect(n3CategoryOf({ eventKey: "guest_message.ai_handoff" })).toBeNull();
  });
});

it.each(["ko", "ja", "en"] as const)("이관 알림과 설정에 같은 메뉴명 표시 (%s)", async (locale) => {
  const { notificationSettingsCopy } = await import("@/lib/notifications/terms");
  const { getDictionary } = await import("@/lib/i18n");
  const settings = notificationSettingsCopy(getDictionary(locale), locale);
  expect(eventNotificationText(SAMPLES["guest_message.ai_handoff"], locale, {})?.title)
    .toBe(settings.events["guest_message.ai_handoff"]);
});
