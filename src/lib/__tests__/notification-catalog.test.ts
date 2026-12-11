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

  it("잠금(N3)은 직원 호출 · 긴급 수리 · 급여 승인 지연 · 지원 접근 요청 4종뿐", () => {
    expect([...LOCKED_EVENT_KEYS].sort()).toEqual(
      ["checkin.staff_call", "maintenance.urgent", "payroll.approval_overdue", "platform_access.requested"].sort(),
    );
  });

  it("급함 기본 넘기는 시간(E1): 직원 호출 1분 · 긴급 수리 10분 · 손님 답 없음 30분", () => {
    expect(catalogEntry("checkin.staff_call")?.urgent?.escalationMinutes).toBe(1);
    expect(catalogEntry("maintenance.urgent")?.urgent?.escalationMinutes).toBe(10);
    expect(catalogEntry("guest_message.stalled")?.urgent?.escalationMinutes).toBe(30);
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

  it("지금 알림 종류 16개 모두 새 키로 이어진다(24a §6)", () => {
    for (const type of Constants.public.Enums.notification_type) {
      const key = eventKeyFromLegacy(type, {});
      expect(key, type).not.toBeNull();
      expect(isNotificationEventKey(key!), `${type} → ${key}`).toBe(true);
    }
    expect(eventKeyFromLegacy("bug_report_activity", { event: "created" })).toBe("bug_report.created");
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
