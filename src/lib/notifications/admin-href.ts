import { announcementPanelHref } from "@/lib/announcement-display";

/**
 * N2.5 대시보드 분리(2026-12-11) — 알림 주소를 대시보드(`/admin`)가 읽을 때 대시보드 주소로 바꾼다.
 *
 * 저장된 `notifications.href` 는 그대로 둔다(모바일 알림 화면 · 웹 푸시는 계속 `/mobile/...` 를 연다). 대시보드의 종 ·
 * 알림 화면만 그릴 때 이 함수를 거친다. 대시보드에 같은 화면이 없으면 `null` = 줄 안에서 펼침(이동 없음).
 * **대시보드에 `/mobile` 주소를 넘기지 않는다** — 모르는 모바일 주소도 null.
 *
 * 순수 함수(쿠키 · 사전 없음) — 서버 · 클라이언트 어디서든 부를 수 있다.
 * 문서: docs/product/14-notification-design.md 「대시보드 알림 주소」 · docs/product/05-admin-web-ia.md
 */

/** 주소의 id 자리 — 경로 · 쿼리 문자가 섞이면 받지 않는다. */
const SAFE_ID = /^[A-Za-z0-9-]{1,64}$/;

export type AdminNotificationSource = { type?: string | null; payload?: unknown };

function readAttendanceFacts(source: AdminNotificationSource | undefined): { event: string | null; sessionId: string | null; selfAudience: boolean } {
  const payload = source?.payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return { event: null, sessionId: null, selfAudience: false };
  const record = payload as Record<string, unknown>;
  const event = typeof record.event === "string" ? record.event : null;
  const sessionId = typeof record.sessionId === "string" && SAFE_ID.test(record.sessionId) ? record.sessionId : null;
  return { event, sessionId, selfAudience: record.audience === "self" };
}

const CORRECTION_QUEUE = "/admin/attendance/queue?filter=corr";
const REVIEW_QUEUE = "/admin/attendance/queue?filter=review";

const YM = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * N3 새 사건 — 저장 주소(모바일)가 아니라 `payload.eventKey` 로 대시보드 화면을 고른다. 모르는 사건이면 undefined(아래 주소 규칙으로).
 * null = 받는 사람 본인 것(연차 결과 · 서류 확인)이라 대시보드에 같은 화면이 없음 → 펼침.
 */
function resolveN3AdminHref(source: AdminNotificationSource | undefined): string | null | undefined {
  const payload = source?.payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return undefined;
  const record = payload as Record<string, unknown>;
  const id = (key: string) => (typeof record[key] === "string" && SAFE_ID.test(record[key] as string) ? (record[key] as string) : null);
  switch (record.eventKey) {
    case "leave.requested": {
      const requestId = id("requestId");
      return requestId ? `/admin/attendance/leave?requestId=${requestId}` : "/admin/attendance/leave";
    }
    case "order.requested":
    case "order.rejected": {
      const orderId = id("orderId");
      return orderId ? `/admin/orders?order=${orderId}` : "/admin/orders";
    }
    case "board.reported":
      return "/admin/board-reports";
    case "lost_item.dispose_soon":
    case "lost_item.disposed":
    case "lost_item.registered":
    case "lost_item.returned": {
      const itemId = id("itemId");
      return itemId ? `/admin/lost-found?item=${itemId}` : "/admin/lost-found";
    }
    case "payroll.approval_overdue": {
      const ym = typeof record.workYm === "string" && YM.test(record.workYm) ? record.workYm : null;
      return ym ? `/admin/attendance/payroll?ym=${ym}` : "/admin/attendance/payroll";
    }
    case "integration.price_key_error":
    case "integration.disconnected":
    case "integration.inventory_webhook_missing":
    case "integration.review_sync_failed":
      return "/admin/settings/integrations";
    case "integration.translation_quota":
      return "/admin/messages";
    case "guest_ai.kb_gap":
      return "/admin/ai-replies?view=gaps";
    case "guest_ai.auto_send_stopped":
      return "/admin/ai-replies/auto";
    case "guest_message.new":
    case "guest_message.stalled": {
      const conversationId = id("conversationId");
      return conversationId ? `/admin/messages?c=${conversationId}` : "/admin/messages";
    }
    case "platform_access.requested":
      return "/admin/settings/support-access";
    case "summary.morning":
      return "/admin";
    case "guest_message.ai_handoff": {
      const handoffId = id("handoffId");
      return handoffId ? `/admin/handoffs?handoff=${handoffId}` : "/admin/handoffs";
    }
    case "checkin.device_offline":
      return "/admin/checkin/devices";
    case "reservation.same_day_new":
    case "reservation.same_day_cancel":
    case "reservation.checkin_date_changed":
    case "reservation.new":
    case "reservation.cancelled":
      return "/admin/calendar";
    case "system.automation_failed":
    case "system.health_alert":
      return "/admin/ops/automation";
    case "checkin.completed": {
      const day = record.checkInDate;
      return typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) ? `/admin/checkin?date=${day}` : "/admin/checkin";
    }
    case "checkout.completed":
      return "/admin/calendar";
    case "attendance.late": {
      const userId = id("userId");
      const day = typeof record.dayKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(record.dayKey) ? record.dayKey : null;
      if (!userId) return "/admin/attendance/roster";
      return day ? `/admin/attendance/staff/${userId}?ym=${day.slice(0, 7)}` : `/admin/attendance/staff/${userId}`;
    }
    case "daily_report.slack_result":
      return "/admin/settings/integrations";
    case "maintenance.resolved": {
      const maintenanceId = id("maintenanceId");
      return maintenanceId ? `/admin/maintenance?report=${maintenanceId}` : "/admin/maintenance";
    }
    // 내 계정은 대시보드에도 같은 화면(관리자 틀)이 있다 — 틀을 못박아 모바일로 넘기지 않는다.
    case "member.tier_changed":
      return "/account?mode=admin";
    case "cleaning.assignment_changed":
    case "cleaning.overdue": {
      const day = typeof record.workDate === "string" ? record.workDate : record.dayKey;
      return typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day)
        ? `/admin/cleaning-assign?date=${day}`
        : "/admin/cleaning-assign";
    }
    case "cleaning.started":
    case "cleaning.completed": {
      const day = record.cleaningDate;
      return typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) ? `/admin/cleaning?date=${day}` : "/admin/cleaning";
    }
    case "announcement.published": {
      const announcementId = id("announcementId");
      return announcementId ? announcementPanelHref(announcementId) : "/admin/announcements";
    }
    case "attendance.clock_in":
    case "attendance.clock_out": {
      const userId = id("userId");
      const date = typeof record.operatingDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(record.operatingDate) ? record.operatingDate : null;
      if (!userId) return "/admin/attendance/roster";
      return date ? `/admin/attendance/staff/${userId}?ym=${date.slice(0, 7)}` : `/admin/attendance/staff/${userId}`;
    }
    case "leave.decided":
    case "staff_document.reviewed":
    case "board.new_post":
      return null;
    default:
      return undefined;
  }
}

export function resolveAdminNotificationHref(href: string, source?: AdminNotificationSource): string | null {
  if (typeof href !== "string" || !href.startsWith("/") || href.startsWith("//")) return null;

  const n3 = resolveN3AdminHref(source);
  if (n3 !== undefined) return n3;

  // 이미 대시보드 주소(셀프 체크인 `/admin/checkin` 등) — 그대로.
  if (href === "/admin" || href.startsWith("/admin/") || href.startsWith("/admin?")) return href;

  const [rawPath, query] = href.split("?");
  // 끝 슬래시는 떼고 본다(`/mobile/attendance/` = `/mobile/attendance`).
  const path = rawPath.length > 1 ? rawPath.replace(/\/+$/, "") : rawPath;

  // 받는 사람 본인에게 가는 알림 — 대시보드에 「내 것」 화면이 없다 → 펼침.
  // · `/account/id-card` = 재류카드 주인 본인(만료 안내). 관리자가 받는 같은 안내는 `/mobile/users/<id>` → 직원 패널.
  // · `/mobile/attendance/correction/status?id=` = 수정 요청한 본인에게 가는 승인 · 반려 결과.
  if (path === "/account/id-card" || path.startsWith("/account/")) return null;
  if (path === "/mobile/attendance/correction/status") return null;
  // 저장되는 모바일 알림 주소에는 쿼리가 없다(위 본인용 상태 주소만 예외) — 낯선 꼴은 펼침.
  if (query !== undefined) return null;
  const segments = path.split("/").filter(Boolean);
  if (segments[0] !== "mobile") return null;
  const rest = segments.slice(1);
  const one = (prefix: string[]): string | null => {
    if (rest.length !== prefix.length + 1) return null;
    if (!prefix.every((part, index) => rest[index] === part)) return null;
    const id = rest[prefix.length];
    return SAFE_ID.test(id) ? id : null;
  };

  // 프로젝트는 「할 일」 화면 안에서 고른다(프로젝트 주소 받기는 아직 없음).
  if (one(["tasks", "projects"])) return "/admin/tasks";
  const taskId = one(["tasks"]);
  if (taskId && taskId !== "projects") return `/admin/tasks?task=${taskId}`;

  const announcementId = rest[0] === "announcements" && rest.length === 2 ? rest[1] : null;
  if (announcementId != null) return announcementPanelHref(announcementId);

  const reportId = one(["requests", "maintenance"]);
  if (reportId) return `/admin/maintenance?report=${reportId}`;

  const orderId = one(["requests", "orders"]);
  if (orderId) return `/admin/orders?order=${orderId}`;

  const memberId = one(["users"]);
  if (memberId) return `/admin/users?member=${memberId}`;

  if (path === "/mobile/attendance") {
    if (source?.type && source.type !== "attendance_activity") return null;
    const { event, sessionId, selfAudience } = readAttendanceFacts(source);
    // 관리자가 받는 것: 수정 요청(`correction_created`) · 이상 근무(`abnormal_session`). 승인 · 반려 결과 · 본인용 이상 근무는 본인 것 → 펼침.
    if (event === "correction_created") return CORRECTION_QUEUE;
    if (event === "abnormal_session" && !selfAudience) {
      return sessionId ? `${REVIEW_QUEUE}&sessionId=${sessionId}` : REVIEW_QUEUE;
    }
    // 퇴근 미등록 안내 — 대시보드에 「내 근무」 화면이 없다 → 펼침.
    return null;
  }

  // 버그 · 제안함 · 게시판 · 그 밖 모바일 화면 — 대시보드에 같은 화면이 없다 → 펼침.
  return null;
}

/** 「여는 곳」 이름 키 — 대시보드 알림 화면이 줄마다 어디로 가는지 보여 준다. null 주소 = 줄 안에서 펼침. */
export type AdminNotificationDestination =
  | "tasks"
  | "leave"
  | "payroll"
  | "lostFound"
  | "boardReports"
  | "settings"
  | "announcements"
  | "maintenance"
  | "orders"
  | "attendance"
  | "users"
  | "documents"
  | "checkin"
  | "other"
  | "inline";

export function adminNotificationDestination(adminHref: string | null): AdminNotificationDestination {
  if (!adminHref) return "inline";
  const path = adminHref.split("?")[0];
  if (path === "/admin/users/documents") return "documents";
  // N4 — 2순위 사건(연차 · 급여 · 분실물 · 신고 · 설정)도 「여는 곳」 이름을 따로 보인다.
  if (path.startsWith("/admin/attendance/leave")) return "leave";
  if (path.startsWith("/admin/attendance/payroll")) return "payroll";
  if (path.startsWith("/admin/lost-found")) return "lostFound";
  if (path.startsWith("/admin/board-reports")) return "boardReports";
  if (path.startsWith("/admin/settings")) return "settings";
  const area = path.split("/")[2] ?? "";
  switch (area) {
    case "tasks":
    case "announcements":
    case "maintenance":
    case "orders":
    case "attendance":
    case "users":
    case "checkin":
      return area;
    default:
      return "other";
  }
}
