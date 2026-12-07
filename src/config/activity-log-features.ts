import type { Capability } from "@/config/capabilities";

/**
 * 활동 로그(로그) 기능 목록 — 기록 한 줄이 「어느 기능」인지와 그 기능의 보관 등급 · 민감 여부 · 관련 화면.
 *
 * 설계: docs/product/57-activity-log.md §4.
 *
 * - `retention`: `money`(가격 · 급여 · 근태 · 명세 — 7년) 이면 사람 · 시스템 기록 모두 7년. 그 밖은 사람 기록 2년(`staff`),
 *   시스템 기록 1년(`system`) — `retentionClassFor()` 가 정한다.
 * - `requiredCapability`: 민감 기능. `activity_log.view` 에 더해 이 권한도 있어야 그 줄이 보인다(서버 · RLS 둘 다).
 * - `href`: 「관련 기록」 링크(관리자 웹). 없으면 null.
 *
 * **DB 사본이 있다** — `public.activity_log_feature_policies`(202612070101). DB 트리거가 SQL 함수에서 쓰는 기록
 * (근태 마감 RPC 등)의 보관 등급 · 민감 키를 이 표로 채운다. 기능을 더하거나 바꾸면 새 마이그레이션으로 표도 맞춘다 —
 * `activity-log-model.test.ts` 가 마이그레이션 시드와 이 목록이 다르면 실패한다(새 마이그레이션을 더하면 테스트의 파일 경로도 옮긴다).
 */

export type ActivityRetentionClass = "money" | "staff" | "system";

export type ActivityFeaturePolicy = {
  retention: "money" | "staff";
  requiredCapability: Capability | null;
  href: string | null;
  /** 모바일 「관련 기록」(2단계 화면, 2026-12-07). 모바일에 같은 화면이 없으면 가장 가까운 화면 · 없으면 null. */
  mobileHref: string | null;
};

export const ACTIVITY_FEATURES = {
  /** 사용자 관리 — 역할 · 상태 · 권한 부여/회수 · 초대 코드 · 회사 바꾸기. */
  users: { retention: "staff", requiredCapability: null, href: "/admin/users", mobileHref: "/mobile/users" },
  /** 직원 서류(재류카드 · 마이넘버 카드 앞면) — 민감. */
  staff_documents: { retention: "staff", requiredCapability: "staff_documents.view", href: "/admin/users", mobileHref: "/mobile/users" },
  /** 근태 — 출퇴근 · 정정 · 월 마감 · 추가수당 · 등록 기기. 개인 근무 기록이라 민감. */
  attendance: { retention: "money", requiredCapability: "attendance.manage", href: "/admin/attendance", mobileHref: "/mobile/attendance" },
  /** 시급 · 고용 형태 — 민감. */
  wages: { retention: "money", requiredCapability: "wages.manage", href: "/admin/attendance/wages", mobileHref: "/mobile/attendance" },
  /** 급여 준비 · 결재 · 지급 확인 · 계좌 등 급여 설정 — 민감. */
  payroll: { retention: "money", requiredCapability: "payroll.view", href: "/admin/attendance/payroll", mobileHref: "/mobile/attendance" },
  /** 리넨 반납 기록. */
  linen: { retention: "staff", requiredCapability: null, href: "/admin/linen-return", mobileHref: "/mobile/linen-return" },
  /** 업무일지 Slack 보내기. */
  daily_report: { retention: "staff", requiredCapability: null, href: "/admin/tasks", mobileHref: "/mobile/tasks" },
  /** 판매 캘린더 — 가격 · 최소 숙박 · 차단 · 수기 예약. 돈이라 7년. */
  sales_calendar: { retention: "money", requiredCapability: null, href: "/admin/ops/calendar", mobileHref: "/mobile/ops/calendar" },
  /** 예약(Beds24 에서 들어온 새 예약 · 변경 · 취소). */
  reservations: { retention: "staff", requiredCapability: null, href: "/admin/calendar", mobileHref: "/mobile/calendar" },
  /** 손님 메시지 — 직원 답장 · 자동 안내 보내기. */
  guest_messages: { retention: "staff", requiredCapability: null, href: "/admin/messages", mobileHref: "/mobile/messages" },
  /** 어느 기능에도 넣지 못한 옛 기록. */
  other: { retention: "staff", requiredCapability: null, href: null, mobileHref: null },
} as const satisfies Record<string, ActivityFeaturePolicy>;

export type ActivityFeature = keyof typeof ACTIVITY_FEATURES;

export const ACTIVITY_FEATURE_KEYS = Object.keys(ACTIVITY_FEATURES) as ActivityFeature[];

export function isActivityFeature(value: string): value is ActivityFeature {
  return Object.prototype.hasOwnProperty.call(ACTIVITY_FEATURES, value);
}

export function activityFeatureHref(feature: ActivityFeature, surface: "admin" | "mobile" = "admin"): string | null {
  return surface === "mobile" ? ACTIVITY_FEATURES[feature].mobileHref : ACTIVITY_FEATURES[feature].href;
}

/** 시스템 기록의 출처. 화면은 `dictionary.admin.activityLog.sources` 로 이름을 그린다. */
export const ACTIVITY_SYSTEM_SOURCES = ["beds24", "auto_guide", "cron", "reservation_job", "price_job"] as const;
export type ActivitySystemSource = (typeof ACTIVITY_SYSTEM_SOURCES)[number];

/**
 * 화면 · 내보내기에 이름을 붙이는 action 전부 — 새 기록(1단계) + 옛 기록(audit_logs 에 이미 쌓인 것).
 * 여기 넣으면 `dictionary.activityLog.actions` 에 ko · ja · en 이 있어야 한다(`activity-log-model.test.ts` 가 잡는다).
 */
export const ACTIVITY_ACTIONS = [
  // 1단계 새 기록
  "price.change",
  "min_stay.change",
  "guest_message.reply",
  "guest_message.auto_guide",
  "reservation.created",
  "reservation.updated",
  "reservation.cancelled",
  "organization.switch",
  // 옛 기록 — 사용자 관리(user-audit.ts)
  "member.role",
  "member.status",
  "member.team",
  "member.report_access",
  "member.payroll_admin",
  "member.leave_approver",
  "member.developer",
  "member.permission_grant",
  "member.permission_revoke",
  "member.permissions_auto_revoke",
  "member.delete",
  "member.login_unlock",
  "invite.create",
  "invite.active",
  "invite.delete",
  // 옛 기록 — 근태 · 시급 · 고용 형태(서버 액션 + SQL 함수)
  "attendance_month_reopen",
  "attendance_month_finalize",
  "attendance_allowance_created",
  "attendance_allowance_cancelled",
  "attendance_trusted_device_revoke",
  "hourly_rate_set",
  "employment_type_set",
  // 옛 기록 — 급여
  "payroll_payment_check",
  "payroll_month_input_carry_over",
  "payroll_month_input_update",
  "payroll_member_setting_update",
  "org_payroll_settings_update",
  // 옛 기록 — 린넨 · 업무일지
  "linen_return_console_update",
  "linen_return_console_delete",
  "task_daily_report_slack_sent",
] as const;
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

/** 「바뀐 값」 칸 이름(`changes[].field`). 사전 `dictionary.activityLog.fields` 와 같아야 한다. */
export const ACTIVITY_CHANGE_FIELDS = [
  "price",
  "min_stay",
  "stay",
  "room",
  "guest_name",
  "check_in_date",
  "check_out_date",
  "status",
] as const;
export type ActivityChangeField = (typeof ACTIVITY_CHANGE_FIELDS)[number];
