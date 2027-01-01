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
  /** 예약(Beds24 에서 들어온 새 예약 · 변경 · 취소, 수기 예약). 금액(매출)이 들어 있어 돈 기록과 같은 7년. */
  reservations: { retention: "money", requiredCapability: null, href: "/admin/calendar", mobileHref: "/mobile/calendar" },
  /** 손님 메시지 — 직원 답장 · 자동 안내 보내기. 손님 이름이 들어 있어 민감(2026-12-07 결정, 202612070601). */
  guest_messages: { retention: "staff", requiredCapability: "guest_messages.view", href: "/admin/messages", mobileHref: "/mobile/messages" },
  /** 할 일 · 프로젝트 · 반복 업무(3단계). */
  tasks: { retention: "staff", requiredCapability: null, href: "/admin/tasks", mobileHref: "/mobile/tasks" },
  /** 청소 · 청소 배정(3단계). */
  cleaning: { retention: "staff", requiredCapability: null, href: "/admin/cleaning", mobileHref: "/mobile/cleaning" },
  /** 셀프 체크인 — 손님 사전 등록 · 서류 확인 · 직원 호출(3단계). 손님 개인정보라 민감. */
  checkin: { retention: "staff", requiredCapability: "checkin.view", href: "/admin/checkin", mobileHref: null },
  /** 불만 · 손님 클레임(3단계). */
  complaints: { retention: "staff", requiredCapability: null, href: "/admin/complaints", mobileHref: "/mobile/complaints" },
  /** 분실물(3단계). */
  lost_found: { retention: "staff", requiredCapability: null, href: "/admin/lost-found", mobileHref: "/mobile/lost-found" },
  /** 정비(3단계). */
  maintenance: { retention: "staff", requiredCapability: null, href: "/admin/maintenance", mobileHref: "/mobile/maintenance" },
  /** 발주 · 비품 요청(3단계). */
  orders: { retention: "staff", requiredCapability: null, href: "/admin/orders", mobileHref: "/mobile/orders" },
  /** 공지(3단계). */
  announcements: { retention: "staff", requiredCapability: null, href: "/admin/announcements", mobileHref: "/mobile/announcements" },
  /** 게시판 · 신고 처리(3단계). */
  board: { retention: "staff", requiredCapability: null, href: "/admin/board-reports", mobileHref: "/mobile/board" },
  /** 제안함(3단계). */
  suggestions: { retention: "staff", requiredCapability: null, href: null, mobileHref: "/mobile/suggestions" },
  /** 버그 신고(3단계). */
  bug_reports: { retention: "staff", requiredCapability: null, href: null, mobileHref: "/mobile/bugs" },
  /** 채용 — 지원자 개인정보라 민감(3단계). */
  hiring: { retention: "staff", requiredCapability: "job_application.read", href: "/admin/recruit", mobileHref: null },
  /** 회사 설정 · 건물 · 방(3단계). */
  settings: { retention: "staff", requiredCapability: null, href: "/admin/settings", mobileHref: "/mobile/settings" },
  /** 연결 — Beds24 · Slack(3단계). 비밀값은 넣지 않는다. */
  integrations: { retention: "staff", requiredCapability: null, href: "/admin/settings", mobileHref: null },
  /** 내 계정 — 로그인 · 로그아웃 · 비밀번호 · 내 정보(3단계). */
  account: { retention: "staff", requiredCapability: null, href: null, mobileHref: "/mobile/settings" },
  /**
   * Foldy 운영팀 지원 보기(0-G G3) — 승인된 운영자가 회사 화면을 열 때마다 한 줄(읽기 전용). 사람 기록 2년, 민감 아님 —
   * 회사 대표가 「누가 언제 우리 화면을 봤나」를 봐야 한다. 쓰는 곳: `middleware.ts` → `logSupportScreenView`(`src/lib/support-mode.ts`) → DB RPC `log_platform_access_view` · 승인 흐름 RPC(요청 · 승인 · 거절 · 끝냄 · 만료).
   */
  platform_access: { retention: "staff", requiredCapability: null, href: null, mobileHref: null },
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

const ACTIVITY_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 자세히의 「관리 화면 열기」 주소 — 줄 하나 기준.
 * 예약 줄은 보는 사람이 판매 캘린더(`ops_admin.access`)를 쓸 수 있으면 판매 캘린더로, 예약 id(uuid)가 있으면 `?resv=` 로
 * 그 예약 옆 패널까지 연다(`target_id` 가 없는 옛 줄 — Beds24 취소 — 은 서버가 읽을 때 찾은 `link_target_id`). 판매 캘린더를 못 쓰면 지금처럼 예약 캘린더. 다른 기능은 `activityFeatureHref` 그대로.
 * `salesCalendar` 는 서버가 `canViewOpsCalendar(session)` 으로 정해 내려준다 — 화면에서 정하지 않는다.
 */
export function activityRowHref(
  row: { feature: ActivityFeature; target_id: string | null; link_target_id?: string | null },
  surface: "admin" | "mobile" = "admin",
  options: { salesCalendar?: boolean } = {},
): string | null {
  if (row.feature !== "reservations" || !options.salesCalendar) return activityFeatureHref(row.feature, surface);
  const base = activityFeatureHref("sales_calendar", surface);
  if (!base) return activityFeatureHref(row.feature, surface);
  const id = (row.target_id ?? row.link_target_id)?.trim() ?? "";
  return ACTIVITY_UUID.test(id) ? `${base}?resv=${encodeURIComponent(id)}` : base;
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
  // 0-J J5: change_member_tier RPC 가 DB 안에서 남긴다(metadata {tier_from, tier_to}).
  "member.tier",
  "member.status",
  "member.team",
  "member.report_access",
  "member.payroll_admin",
  "member.leave_approver",
  "member.developer",
  // 0-G G1 운영자 이전 ② SQL 이 남긴다(scripts/dev/0g-move-operators-2-deactivate.sql) — 앱이 쓰는 행동은 아니다.
  "member.platform_operator_off",
  // 0-G G3 지원 보기 — 승인 흐름(DB RPC 가 남긴다) + 운영자가 연 화면 한 줄(middleware.ts).
  "platform_access.requested",
  "platform_access.approved",
  "platform_access.rejected",
  "platform_access.closed",
  "platform_access.expired",
  "platform_access.view",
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
  "attendance_early_clock_in_settings_save",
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
  // 3단계 A — 판매 캘린더 · 예약 · 손님 메시지
  "block.set",
  "block.clear",
  "block.revert",
  "price.revert",
  "min_stay.revert",
  "price_job.failed",
  "price_job.partial_failed",
  "room_link.save",
  "room_link.clear",
  "room_link.building_add",
  "room_link.building_rename",
  "room_link.building_delete",
  "room_link.room_add",
  "room_link.room_rename",
  "room_link.room_delete",
  "reservation.manual_create",
  "reservation.edit",
  "reservation.move",
  "reservation.cancel",
  "automation.save",
  "automation.toggle",
  "automation.send_now",
  "cleaning_list.extra_room_add",
  "cleaning_list.extra_room_remove",
  "cleaning_list.assignee",
  "guest_message.note",
  "guest_message.done",
  "guest_message.reopen",
  "guest_message.snooze",
  "guest_message.unsnooze",
  "guest_message.outbox_retry",
  "guest_message.task_create",
  "guest_message.backfill_start",
  "guest_message_settings.save",
  "saved_reply.create",
  "saved_reply.update",
  "saved_reply.delete",
  "saved_reply.set_resolved",
  "saved_reply.clear_resolved",
  "auto_rule.create",
  "auto_rule.update",
  "auto_rule.toggle",
  "auto_rule.delete",
  "auto_run.pause",
  "auto_run.resume",
  "reply_candidate.run",
  "reply_candidate.add",
  "reply_candidate.undo_add",
  "reply_candidate.apply",
  "reply_candidate.undo_apply",
  // AI 세팅 마법사(51a §12-3)
  "guest_ai.consent_sign",
  "guest_ai.consent_revoke",
  "guest_ai.profile_save",
  "guest_ai.setup_finish",
  "guest_ai.pause",
  "guest_ai.resume",
  // 설정 › AI 의 「유라 기억」 스위치(51b §11-2)
  "guest_ai.yura_memory_on",
  "guest_ai.yura_memory_off",
  // 설정 › AI 의 「유라가 할 수 있는 일」(51c §6-2)
  "guest_ai.yura_bundle_level",
  "guest_ai.past_import_start",
  "guest_ai.past_import_cancel",
  "guest_ai.auto_start",
  "guest_ai.auto_topic_mode",
  "guest_ai.auto_staff_only",
  "guest_ai.auto_building_save",
  "guest_ai.auto_conditions_save",
  "guest_ai.kb_gap_alert_save",
  "guest_ai.auto_handoff_words_save",
  "guest_ai.auto_pause",
  "guest_ai.auto_resume",
  "guest_ai.auto_sent",
  "guest_ai.auto_reply_cancel",
  "guest_ai.auto_reply_send_now",
  "guest_ai.auto_reply_confirm_send",
  "guest_ai.auto_topic_demoted",
  // 3단계 B — 근태 · 급여 · 시급 · 직원 서류 · 사용자 · 계정
  "attendance_correction_request",
  "attendance_correction_cancel",
  "attendance_correction_approve",
  "attendance_correction_reject",
  "attendance_session_create",
  "attendance_session_update",
  "attendance_session_invalidate",
  "attendance_session_restore",
  "attendance_clock_in",
  "attendance_clock_out",
  "attendance_break_start",
  "attendance_break_end",
  "attendance_leave_request",
  "attendance_leave_cancel",
  "attendance_leave_approve",
  "attendance_leave_self_approve",
  "attendance_leave_reject",
  "attendance_leave_approved_cancel",
  "attendance_leave_admin_request",
  "attendance_leave_baseline_set",
  "attendance_leave_baseline_confirm",
  "attendance_transport_item_create",
  "attendance_transport_item_update",
  "attendance_transport_item_delete",
  "attendance_transport_submit",
  "attendance_transport_review",
  "payroll_export",
  "payroll_round_request",
  "payroll_round_cancel_request",
  "payroll_round_approve",
  "payroll_round_undo_approve",
  "payroll_round_return",
  "payroll_round_revert",
  "payroll_round_paid",
  "payroll_round_unpaid",
  "payroll_round_sent",
  "payroll_round_unsent",
  "payroll_bank_update",
  "payroll_bank_confirm",
  "payroll_month_input_carry_over_undo",
  "staff_document.upload",
  "staff_document.submit",
  "staff_document.review",
  "staff_document.print",
  "account.login",
  "account.logout",
  "account.password_change",
  "account.profile_update",
  "account.delete",
  "member.join",
  // 3단계 C — 할 일 · 청소 · 체크인 · 리넨
  "task.create",
  "task.update",
  "task.complete",
  "task.reopen",
  "task.progress",
  "task.occurrence_skip",
  "task.occurrence_unskip",
  "task.delete",
  "task.restore",
  "task.comment",
  "task.participants",
  "task.leave",
  "task.project_add",
  "task.project_remove",
  "task_project.create",
  "task_project.delete",
  "task_project.section_add",
  "task_project.section_rename",
  "task_project.section_delete",
  "task_project.members",
  "task_project.leave",
  "daily_report.schedule",
  "daily_report.schedule_cancel",
  "cleaning.start",
  "cleaning.cancel",
  "cleaning.complete",
  "cleaning.reopen",
  "cleaning.close_stale",
  "cleaning.force_complete",
  "cleaning.force_complete_undo",
  "cleaning_assign.assign",
  "cleaning_assign.unassign",
  "cleaning_assign.reassign",
  "cleaning_assign.apply_suggestions",
  "cleaning_assign.apply_month",
  "cleaning_assign.add_person",
  "cleaning_assign.add_room",
  "cleaning_assign.start_time",
  "cleaning_assign.defer",
  "cleaning_assign.resolve",
  "cleaning_assign.release_hold",
  "cleaning_assign.cancel_day",
  "cleaning_assign.cancel_request_accept",
  "cleaning_assign.cancel_request_reject",
  "cleaning_assign.application",
  "checkin.settings_update",
  "checkin.staff_call_setting",
  "checkin.stay_verified",
  "checkin.checkout_completed",
  "checkin.call_accept",
  "checkin.call_end",
  "checkin.device_code_issue",
  "checkin.device_code_invalidate",
  "checkin.device_rename",
  "checkin.device_revoke",
  "linen_return.create",
  // 3단계 D — 요청 · 소통 · 채용 · 설정 · 연결
  "complaint.create",
  "complaint.update",
  "complaint.delete",
  "complaint.resolve",
  "complaint.reopen",
  "complaint.comment_create",
  "complaint.comment_delete",
  "complaint.from_review",
  "lost_item.create",
  "lost_item.handle",
  "lost_item.return",
  "lost_item.dispose",
  "lost_item.extend",
  "lost_item.status_correct",
  "lost_item.restore",
  "lost_item.delete",
  "lost_item.purge",
  "maintenance.create",
  "maintenance.handle",
  "maintenance.force_close",
  "maintenance.void",
  "maintenance.delete",
  "order.create",
  "order.status",
  "order.delivery_date",
  "order.reject",
  "order.reopen",
  "order.status_correct",
  "order.edit",
  "order.delete",
  "announcement.create",
  "announcement.update",
  "announcement.status",
  "announcement.delete",
  "board.post_create",
  "board.post_update",
  "board.post_delete",
  "board.post_pin",
  "board.post_unpin",
  "board.comment_create",
  "board.comment_delete",
  "board.comment_restore",
  "board.report",
  "board.report_withdraw",
  "board.report_remove",
  "board.report_dismiss",
  "suggestion.create",
  "suggestion.update",
  "suggestion.delete",
  "suggestion.status",
  "suggestion.comment_create",
  "suggestion.comment_delete",
  "bug_report.create",
  "bug_report.update",
  "bug_report.delete",
  "bug_report.status",
  "recruit.status",
  "recruit.note",
  "recruit.delete",
  "recruit.sync",
  "settings.sales_property_rule",
  "settings.sales_room_large",
  // 개인정보 삭제 요청 — 로그 속 손님 이름 가리기(202612070601 redact_activity_log_subject 가 남긴다, 이름 없이 줄 수만).
  "activity_log.redact",
  // 설정 › 숙소 정보(0-D ④) — 건물 만들기 · 고치기 · 순서 · 보관 · 복원 · 숙소 붙이기(하나 · 자동).
  "settings.building_create",
  "settings.building_update",
  "settings.building_order",
  "settings.building_archive",
  "settings.building_restore",
  "settings.property_link",
  "settings.property_auto_link",
  "integration.beds24_connect",
  "integration.beds24_reconnect",
  "integration.beds24_disconnect",
  "integration.beds24_fallback",
  "integration.beds24_webhook_secret",
  "integration.slack_connect",
  "integration.slack_disconnect",
  "integration.slack_webhook_save",
  "integration.slack_webhook_clear",
  "integration.slack_channel_create",
  "integration.slack_target_channel",
  // 알림 채널(0-I ①) — 받는 곳 올리기 · 지우기 · 사건 켜고 끄기(범위 · 언어 · 조건) · 추천 묶음.
  "integration.channel_add",
  "integration.channel_remove",
  "integration.channel_event_update",
  "integration.channel_bundle_apply",
  // G5 운영자 콘솔 — Foldy 운영자가 회사 기능 스위치 · 시간대 · 통화를 바꿈(202612270101 RPC 가 그 회사 로그에 남긴다).
  "organization_feature.update",
  "organization_locale.update",
  // G5 — 운영자가 회사를 만들고 이름을 바꿈(console-actions). 지우기는 회사와 함께 기록도 사라져 키가 없다.
  "organization.create",
  "organization.rename",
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
  // 3단계 A
  "blocked",
  "adults",
  "children",
  "guest_email",
  "guest_phone",
  "notes",
  "send_time",
  "retry_until",
  "weekdays",
  "destinations",
  "automation_settings",
  "enabled",
  "extra_room",
  "assignee",
  "link",
  "credit_reserve",
  "stall_hours",
  // 3단계 B
  "clock_in",
  "clock_out",
  "amount",
  "bank_account",
  "name",
  "phone_number",
  "gender",
  "birth_date",
  "password",
  // 3단계 C
  "due_date",
  "time",
  "priority",
  "photos",
  "in_progress",
  "skipped",
  "participant",
  "directive",
  "section",
  "member",
  "work_day",
  "start_time",
  "until_date",
  "cleaned",
  // 3단계 D
  "title",
  "item_count",
  "delivery_date",
  "hold_until",
  "exclude_from_urgent_vacant",
  "exclude_from_sales_total",
  "is_large",
  "guest_messages_fallback",
  "slack_channel",
  "redacted_rows",
  // 이른 출근 막기(24)
  "open_minutes",
  "late_grace_minutes",
  // 유라 묶음의 허용 단계(51c §6-2)
  "yura_level",
] as const;
export type ActivityChangeField = (typeof ACTIVITY_CHANGE_FIELDS)[number];
