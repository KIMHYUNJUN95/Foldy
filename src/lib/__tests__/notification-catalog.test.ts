// 알림 N1 — 카탈로그 코드(문서 24a)가 규칙을 지키는가. 회사 이름 · 역할 이름 없이 권한 키 · 단계로만.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CAPABILITY_KEYS, isCapability } from "@/config/capabilities";
import {
  NOTIFICATION_CATALOG,
  LOCKED_EVENT_KEYS,
  SENSITIVE_CAPABILITIES,
  catalogEntry,
  eventKeyFromLegacy,
  isNotificationEventKey,
  isSensitiveEvent,
} from "@/lib/notifications/catalog";
import { Constants } from "@/types/database";

describe("알림 카탈로그(24a)", () => {
  it("키가 겹치지 않고 모양이 맞다", () => {
    const keys = NOTIFICATION_CATALOG.map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) expect(key).toMatch(/^[a-z][a-z_]*(\.[a-z][a-z_]*)*$/);
  });

  it("받는 사람 권한 키는 실제 권한 키만", () => {
    for (const e of NOTIFICATION_CATALOG) {
      const caps = [
        ...("anyOf" in e.recipients ? e.recipients.anyOf : []),
        ...("allOf" in e.recipients && e.recipients.allOf ? e.recipients.allOf : []),
        ...(e.follow && e.follow.view !== "member" ? e.follow.view : []),
      ];
      for (const c of caps) expect(isCapability(c), `${e.key}: ${c}`).toBe(true);
    }
    expect(CAPABILITY_KEYS.length).toBeGreaterThan(0);
  });

  it("잠금은 직원 호출 · 긴급 수리 · 급여 승인 지연 · 지원 접근 요청 + 시스템 사건 2종(자동화 실패 · 시스템 경보)뿐", () => {
    expect([...LOCKED_EVENT_KEYS].sort()).toEqual(
      [
        "checkin.staff_call",
        "maintenance.urgent",
        "payroll.approval_overdue",
        "platform_access.requested",
        "system.automation_failed",
        "system.health_alert",
      ].sort(),
    );
  });

  it("급함 기본 넘기는 시간(E1): 직원 호출 1분 · 긴급 수리 10분 · 손님 답 없음 ①→② 5분 · ②→③ 10분(N3)", () => {
    expect(catalogEntry("checkin.staff_call")?.urgent?.escalationMinutes).toBe(1);
    expect(catalogEntry("maintenance.urgent")?.urgent?.escalationMinutes).toBe(10);
    expect(catalogEntry("maintenance.urgent")?.urgent?.escalationMinutesFinal).toBeUndefined();
    for (const key of ["guest_message.stalled", "guest_message.ai_handoff"] as const) {
      expect(catalogEntry(key)?.urgent, key).toEqual({ escalationMinutes: 5, escalationMinutesFinal: 10 });
    }
    for (const e of NOTIFICATION_CATALOG) if (e.urgent) expect(e.priority).toBe(1);
  });

  it("1순위는 푸시 + 앱 안, 2순위는 앱 안만, 3순위는 따라가기나 개인 켜기", () => {
    for (const e of NOTIFICATION_CATALOG) {
      if (e.priority === 1) expect(e.defaultChannels).toContain("push");
      if (e.priority === 2) expect(e.defaultChannels).toEqual(["in_app"]);
      if (e.priority === 3) expect(e.defaultChannels).toEqual(["in_app"]);
      expect(e.defaultChannels).toContain("in_app");
    }
    expect(catalogEntry("announcement.published")?.priority).toBe(3); // N7
    expect(catalogEntry("announcement.important")?.priority).toBe(2);
  });

  it("민감 기능 키가 받는 사람에 들어 있으면 민감 사건", () => {
    expect(SENSITIVE_CAPABILITIES).toContain("attendance.manage");
    expect(isSensitiveEvent(catalogEntry("attendance.abnormal_session")!)).toBe(true);
    expect(isSensitiveEvent(catalogEntry("bug_report.created")!)).toBe(false);
  });

  it("모든 알림 종류(enum — 예전 16개 + N3 9개)가 새 키로 이어진다(24a §6)", () => {
    for (const type of Constants.public.Enums.notification_type) {
      const key = eventKeyFromLegacy(type, {});
      expect(key, type).not.toBeNull();
      expect(isNotificationEventKey(key!), `${type} → ${key}`).toBe(true);
    }
    expect(eventKeyFromLegacy("bug_report_activity", { event: "created" })).toBe("bug_report.created");
    // N3 — 한 종류를 나눠 쓰는 사건은 저장된 payload.eventKey 로, 모르는 키면 기본.
    expect(eventKeyFromLegacy("leave_activity", { eventKey: "leave.decided" })).toBe("leave.decided");
    expect(eventKeyFromLegacy("leave_activity", { eventKey: "order.rejected" })).toBe("leave.requested");
    expect(eventKeyFromLegacy("lost_item_activity", { eventKey: "lost_item.disposed" })).toBe("lost_item.disposed");
    expect(eventKeyFromLegacy("notification_summary", {})).toBe("summary.morning");
    for (const e of NOTIFICATION_CATALOG) {
      if (e.legacyType) expect(eventKeyFromLegacy(e.legacyType, { eventKey: e.key }), e.key).not.toBeNull();
    }
    for (const key of ["leave.requested", "leave.decided", "order.requested", "order.rejected", "staff_document.reviewed", "board.reported", "lost_item.dispose_soon", "lost_item.disposed", "payroll.approval_overdue", "integration.price_key_error", "platform_access.requested", "summary.morning"]) {
      expect(catalogEntry(key)?.legacyType, key).toBeTruthy();
      expect(eventKeyFromLegacy(catalogEntry(key)!.legacyType!, { eventKey: key }), key).toBe(key);
    }
    expect(eventKeyFromLegacy("bug_report_activity", { event: "status_changed" })).toBe("bug_report.status_changed");
    expect(eventKeyFromLegacy("attendance_activity", { event: "correction_created" })).toBe("attendance.correction_requested");
    expect(eventKeyFromLegacy("attendance_activity", { event: "correction_approved" })).toBe("attendance.correction_decided");
    expect(eventKeyFromLegacy("attendance_activity", { event: "abnormal_session" })).toBe("attendance.abnormal_session");
    expect(eventKeyFromLegacy("attendance_activity", { event: "open_session_reminder" })).toBe("attendance.missing_clock_out");
    expect(eventKeyFromLegacy("board_activity", { event: "mentioned" })).toBe("mention");
    expect(eventKeyFromLegacy("board_activity", { event: "commented" })).toBe("board.comment_on_mine");
    expect(eventKeyFromLegacy("order_processed", { kind: "delivery_updated" })).toBe("order.delivery_changed");
  });

  it("카탈로그 코드에 회사 · 역할 이름을 박지 않는다", () => {
    const src = readFileSync("src/lib/notifications/catalog.ts", "utf8");
    for (const banned of ["owner", "office_admin", "part_time", "Haru", "STAY ARI", "아라키초", "Asia/Tokyo"]) {
      expect(src, banned).not.toContain(banned);
    }
  });
});
