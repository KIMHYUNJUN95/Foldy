import { describe, expect, it } from "vitest";

import {
  adminNotificationDestination,
  resolveAdminNotificationHref,
} from "@/lib/notifications/admin-href";
import { toAdminNotificationViews } from "@/lib/notifications/admin-views";
import type { NotificationView } from "@/lib/notifications/grouping";
import type { NotificationRow } from "@/lib/notifications/types";

// N2.5 대시보드 분리 — 저장된 알림 주소(모바일 경로)를 대시보드가 읽을 때 대시보드 주소로 바꾼다.
// 대시보드에 같은 화면이 없으면 null(줄 안에서 펼침). /mobile 주소는 절대 대시보드로 넘기지 않는다.
const ID = "3f1c2a4e-5b6d-4e7f-8a9b-0c1d2e3f4a5b";

describe("resolveAdminNotificationHref", () => {
  it("할 일 → /admin/tasks?task=", () => {
    expect(resolveAdminNotificationHref(`/mobile/tasks/${ID}`)).toBe(`/admin/tasks?task=${ID}`);
  });

  it("프로젝트 → /admin/tasks", () => {
    expect(resolveAdminNotificationHref(`/mobile/tasks/projects/${ID}`)).toBe("/admin/tasks");
  });

  it("공지 → /admin/announcements?id=", () => {
    expect(resolveAdminNotificationHref(`/mobile/announcements/${ID}`)).toBe(`/admin/announcements?id=${ID}`);
  });

  it("공지 번호가 깨졌으면 공지 목록", () => {
    expect(resolveAdminNotificationHref("/mobile/announcements/not-a-uuid")).toBe("/admin/announcements");
  });

  it("수리 → /admin/maintenance?report=", () => {
    expect(resolveAdminNotificationHref(`/mobile/requests/maintenance/${ID}`)).toBe(`/admin/maintenance?report=${ID}`);
  });

  it("발주 → /admin/orders?order=", () => {
    expect(resolveAdminNotificationHref(`/mobile/requests/orders/${ID}`)).toBe(`/admin/orders?order=${ID}`);
  });

  it("근태 수정 요청(관리자 받음) → 정정 탭", () => {
    expect(
      resolveAdminNotificationHref("/mobile/attendance", {
        type: "attendance_activity",
        payload: { event: "correction_created", correctionId: ID },
      }),
    ).toBe("/admin/attendance/queue?filter=corr");
  });

  it("근태 수정 결과(요청한 본인이 받음, 상태 주소)는 펼침", () => {
    expect(resolveAdminNotificationHref(`/mobile/attendance/correction/status?id=${ID}`)).toBeNull();
    expect(
      resolveAdminNotificationHref(`/mobile/attendance/correction/status?id=${ID}`, {
        type: "attendance_activity",
        payload: { event: "correction_approved", correctionId: ID },
      }),
    ).toBeNull();
  });

  it("근태 수정 결과 이벤트(승인 · 반려)는 /mobile/attendance 여도 펼침", () => {
    for (const event of ["correction_approved", "correction_rejected"]) {
      expect(
        resolveAdminNotificationHref("/mobile/attendance", { type: "attendance_activity", payload: { event } }),
      ).toBeNull();
    }
  });

  it("끝 슬래시가 붙은 /mobile/attendance/ 도 같게", () => {
    expect(
      resolveAdminNotificationHref("/mobile/attendance/", {
        type: "attendance_activity",
        payload: { event: "correction_created" },
      }),
    ).toBe("/admin/attendance/queue?filter=corr");
    expect(resolveAdminNotificationHref(`/mobile/tasks/${ID}/`)).toBe(`/admin/tasks?task=${ID}`);
  });

  it("이상 근무 → 확인할 것 탭 + sessionId", () => {
    expect(
      resolveAdminNotificationHref("/mobile/attendance", {
        type: "attendance_activity",
        payload: { event: "abnormal_session", sessionId: ID },
      }),
    ).toBe(`/admin/attendance/queue?filter=review&sessionId=${ID}`);
  });

  it("이상 근무 sessionId 없으면 탭만", () => {
    expect(
      resolveAdminNotificationHref("/mobile/attendance", {
        type: "attendance_activity",
        payload: { event: "abnormal_session" },
      }),
    ).toBe("/admin/attendance/queue?filter=review");
  });

  it("퇴근 미등록 안내(/mobile/attendance)는 펼침", () => {
    expect(
      resolveAdminNotificationHref("/mobile/attendance", {
        type: "attendance_activity",
        payload: { event: "open_session_reminder", sessionId: ID },
      }),
    ).toBeNull();
    expect(resolveAdminNotificationHref("/mobile/attendance")).toBeNull();
  });

  it("직원 → /admin/users?member=", () => {
    expect(resolveAdminNotificationHref(`/mobile/users/${ID}`)).toBe(`/admin/users?member=${ID}`);
  });

  it("내 재류카드(카드 주인이 받음)는 펼침, 관리자용 직원 서류 알림은 직원 패널", () => {
    expect(resolveAdminNotificationHref("/account/id-card")).toBeNull();
    expect(resolveAdminNotificationHref(`/mobile/users/${ID}`)).toBe(`/admin/users?member=${ID}`);
  });

  it("버그 · 제안함 · 게시판은 펼침(null)", () => {
    expect(resolveAdminNotificationHref(`/mobile/bugs/${ID}`)).toBeNull();
    expect(resolveAdminNotificationHref(`/mobile/suggestions/${ID}`)).toBeNull();
    expect(resolveAdminNotificationHref(`/mobile/board/${ID}`)).toBeNull();
  });

  it("이미 /admin 이면 그대로", () => {
    expect(resolveAdminNotificationHref("/admin/checkin")).toBe("/admin/checkin");
    expect(resolveAdminNotificationHref("/admin/attendance/queue?filter=corr")).toBe("/admin/attendance/queue?filter=corr");
  });

  it("모르는 /mobile 주소는 펼침(null) — 대시보드에 모바일 주소를 넘기지 않는다", () => {
    expect(resolveAdminNotificationHref("/mobile/messages/abc")).toBeNull();
    expect(resolveAdminNotificationHref("/mobile")).toBeNull();
    expect(resolveAdminNotificationHref("/mobile/tasks")).toBeNull();
  });

  it("빈 주소 · 바깥 주소 · 이상한 값은 null", () => {
    expect(resolveAdminNotificationHref("")).toBeNull();
    expect(resolveAdminNotificationHref("https://evil.example/admin")).toBeNull();
    expect(resolveAdminNotificationHref("//evil.example/admin")).toBeNull();
    expect(resolveAdminNotificationHref("/administrator")).toBeNull();
    expect(resolveAdminNotificationHref(undefined as unknown as string)).toBeNull();
  });

  it("id 자리에 경로 문자가 있으면 펼침", () => {
    expect(resolveAdminNotificationHref("/mobile/tasks/a%2Fb")).toBeNull();
    expect(resolveAdminNotificationHref("/mobile/tasks/x?y=1")).toBeNull();
  });
});

describe("adminNotificationDestination", () => {
  it("대시보드 주소 → 여는 곳 키", () => {
    expect(adminNotificationDestination(`/admin/tasks?task=${ID}`)).toBe("tasks");
    expect(adminNotificationDestination("/admin/announcements")).toBe("announcements");
    expect(adminNotificationDestination(`/admin/maintenance?report=${ID}`)).toBe("maintenance");
    expect(adminNotificationDestination(`/admin/orders?order=${ID}`)).toBe("orders");
    expect(adminNotificationDestination("/admin/attendance/queue?filter=corr")).toBe("attendance");
    expect(adminNotificationDestination("/admin/users/documents")).toBe("documents");
    expect(adminNotificationDestination(`/admin/users?member=${ID}`)).toBe("users");
    expect(adminNotificationDestination("/admin/checkin")).toBe("checkin");
    expect(adminNotificationDestination("/admin/settings")).toBe("settings"); // N4 — 설정도 이름으로
    expect(adminNotificationDestination("/admin/calendar")).toBe("other");
  });

  it("null → 펼침", () => {
    expect(adminNotificationDestination(null)).toBe("inline");
  });
});

describe("toAdminNotificationViews — 대시보드 줄에는 /mobile 주소가 남지 않는다", () => {
  const view = (id: string, href: string, staffCallId: string | null = null) =>
    ({ id, href, unread: true, category: "work", icon: "task", title: "t", object: "o", time: "now", source: "", dayKey: "d", staffCallId, groupKey: id }) as unknown as NotificationView;
  const row = (id: string, href: string) =>
    ({ id, type: "task_assigned", title: "t", body: "b", href, payload: {}, created_at: "2026-12-11T01:00:00Z", read_at: null }) as unknown as NotificationRow;

  it("바꿀 수 있는 주소는 대시보드로, 없는 주소는 알림 화면 펼침으로, 직원 호출 버튼 줄은 빈 주소 그대로", () => {
    const rows = [row("a", "/mobile/tasks/t1"), row("b", "/mobile/board/x"), row("c", "")];
    const views = [view("a", "/mobile/tasks/t1"), view("b", "/mobile/board/x"), view("c", "", "call-1")];
    const out = toAdminNotificationViews(rows, views, { locale: "ko", timeZone: "Asia/Tokyo" });
    expect(out.map((v) => v.href)).toEqual(["/admin/tasks?task=t1", "/admin/notifications?id=b", ""]);
    expect(out.map((v) => v.adminHref)).toEqual(["/admin/tasks?task=t1", null, null]);
    expect(out.every((v) => !v.href.startsWith("/mobile"))).toBe(true);
  });
});
