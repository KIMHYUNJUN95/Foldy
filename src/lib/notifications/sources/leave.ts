import "server-only";

/**
 * 연차 알림(N3, 24a 2순위) — `leave.requested`(결재자에게) · `leave.decided`(신청한 사람에게).
 *
 * - 신청: 제출된 신청만(임시 저장 아님). 어드민 혼자인 회사가 자기 신청을 바로 승인했으면 보내지 않는다(0-J — 자기에게 알리지 않음).
 *   낸 사람은 엔진이 뺀다(`actorUserId` = 대신 신청이면 낸 관리자, 아니면 신청한 사람). 관리자 콘솔 본인 · 대신 신청도 같은 사건.
 * - 결정: 승인 · 반려한 사람이 아니라 신청한 사람에게. 자기 신청을 자기가 결정했으면 엔진이 뺀다.
 * - payload 에는 날짜 · 종류만 — 사유 · 비상 연락처는 싣지 않는다. 신청한 사람 이름은 앱 안 줄에만 쓰고, 잠금 화면 글은 고정 문구.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { enqueueNotification, type EnqueueInput, type EnqueueResult } from "@/lib/notifications/enqueue";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { scheduleNotificationSource } from "@/lib/notifications/sources/run-after";

type Service = SupabaseClient<Database>;

export type LeaveRequestedInput = {
  organizationId: string;
  requestId: string;
  applicantUserId: string;
  /** 대신 신청(관리자 콘솔)이면 낸 사람 — 없으면 신청한 사람이 낸 것. */
  submittedByUserId?: string;
  applicantName: string | null;
  leaveType: string;
  startDate: string;
  endDate: string;
  daysCount: number;
};

export function leaveRequestedEvent(input: LeaveRequestedInput): EnqueueInput {
  return {
    organizationId: input.organizationId,
    eventKey: "leave.requested",
    actorUserId: input.submittedByUserId ?? input.applicantUserId,
    href: "/mobile/attendance/leave",
    sourceType: "annual_leave_request",
    sourceId: input.requestId,
    dedupeKey: `leave_requested:${input.requestId}`,
    payload: {
      requestId: input.requestId,
      applicantName: input.applicantName,
      leaveType: input.leaveType,
      startDate: input.startDate,
      endDate: input.endDate,
      daysCount: input.daysCount,
    },
  };
}

export type LeaveDecision = "approved" | "rejected";

export type LeaveDecidedInput = {
  organizationId: string;
  requestId: string;
  deciderUserId: string;
  applicantUserId: string;
  decision: LeaveDecision;
  leaveType: string;
  startDate: string;
  endDate: string;
};

export function leaveDecidedEvent(input: LeaveDecidedInput): EnqueueInput {
  return {
    organizationId: input.organizationId,
    eventKey: "leave.decided",
    actorUserId: input.deciderUserId,
    subjectUserIds: [input.applicantUserId],
    href: "/mobile/attendance/leave/history",
    sourceType: "annual_leave_request",
    sourceId: input.requestId,
    // 승인 뒤 취소 · 다시 신청처럼 같은 신청에 결정이 두 번 나면 각각 한 번.
    dedupeKey: `leave_decided:${input.requestId}:${input.decision}`,
    payload: {
      requestId: input.requestId,
      decision: input.decision,
      leaveType: input.leaveType,
      startDate: input.startDate,
      endDate: input.endDate,
    },
  };
}

export async function notifyLeaveDecided(
  service: Service,
  input: { organizationId: string; requestId: string; deciderUserId: string; decision: LeaveDecision },
): Promise<EnqueueResult | null> {
  const { data, error } = await service
    .from("annual_leave_requests")
    .select("user_id, leave_type, start_date, end_date")
    .eq("organization_id", input.organizationId)
    .eq("id", input.requestId)
    .maybeSingle();
  if (error) throw new Error(`leave_decided_read_failed:${error.code ?? "unknown"}`);
  if (!data) return null;
  return enqueueNotification(
    service,
    leaveDecidedEvent({
      ...input,
      applicantUserId: data.user_id,
      leaveType: data.leave_type,
      startDate: data.start_date,
      endDate: data.end_date,
    }),
  );
}

export function scheduleLeaveRequestedNotification(input: LeaveRequestedInput): void {
  scheduleNotificationSource("leave requested", () =>
    enqueueNotification(getSupabaseServiceClient(), leaveRequestedEvent(input)),
  );
}

export function scheduleLeaveDecidedNotification(input: {
  organizationId: string;
  requestId: string;
  deciderUserId: string;
  decision: LeaveDecision;
}): void {
  scheduleNotificationSource("leave decided", () => notifyLeaveDecided(getSupabaseServiceClient(), input));
}
