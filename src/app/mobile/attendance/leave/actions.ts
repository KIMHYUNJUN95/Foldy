"use server";

// 연차 — Phase 1 백엔드(hire_date + 시작 잔여
// 일수만)용 본인 서비스 서버 액션. 본인 한정: 인증된 사용자 본인의 프로필/기준 행에만 작용하며 다른 사용자에게는 절대 쓰지 않는다.
// 모든 쓰기는 service-role 클라이언트를 쓴다(RLS 가 인증 사용자의 직접 쓰기를 막음).

import { revalidatePath } from "next/cache";
import { logActivity } from "@/lib/activity-log";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import {
  hasAnnualLeaveBaselineRow,
  isLeaveHourlyOn,
  LeaveReadError,
  setAnnualLeaveBaselineForUser,
} from "@/lib/annual-leave-server";
import { normalizeLeaveRequest } from "@/lib/annual-leave";
import { getDictionary } from "@/lib/i18n";
import {
  cancelLeaveRequest,
  createLeaveRequest,
  deleteLeaveRequestDraft,
  updateDraftLeaveRequest,
  type LeaveDurationUnit,
  type LeaveRequestType,
} from "@/lib/annual-leave-requests-server";
import { trySoleAdminSelfApproval } from "@/lib/annual-leave-approvals-server";
import { shouldTrySoleAdminSelfApproval } from "@/lib/leave-sole-admin";
import { scheduleLeaveRequestedNotification } from "@/lib/notifications/sources/leave";

const LEAVE_PATH = "/mobile/attendance/leave";
const LEAVE_HISTORY_PATH = "/mobile/attendance/leave/history";
const LEAVE_TYPES: LeaveRequestType[] = ["annual", "paid", "special", "other"];
const DURATION_UNITS: LeaveDurationUnit[] = ["full", "am", "pm"];

export type SetAnnualLeaveBaselineResult = { ok: true } | { ok: false; error: string };

export async function setAnnualLeaveBaselineAction(input: {
  hireDate: string;
  baseAmount: number;
}): Promise<SetAnnualLeaveBaselineResult> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return { ok: false, error: "auth" };

  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.hireDate)) return { ok: false, error: "invalid_hire_date" };
  // 미래 입사일 · 없는 날짜는 아래 lib(`setAnnualLeaveBaselineForUser`)가 막는다 — `future_hire_date` · `invalid_dates`.
  // 본인 입력은 결재자가 확인할 때까지 「확인 전」으로 남는다(M11, 2026-11-11).
  if (!Number.isFinite(input.baseAmount) || input.baseAmount < 0) {
    return { ok: false, error: "invalid_base_amount" };
  }

  const service = getSupabaseServiceClient();
  // 본인 자가 설정은 처음 한 번뿐(2026-10-26). 예전에는 매번 덮어써서 직원이 잔여를 언제든 다시 채우고
  // 입사일을 바꿀 수 있었고, 이 화면이 특별휴가 값을 안 보내 관리자가 넣은 특별휴가가 0 이 됐다.
  // 이후 수정은 관리자 화면에서만. 특별휴가는 여기서 받지 않는다(관리자 값).
  const result = await setAnnualLeaveBaselineForUser(
    service,
    session.organization.id,
    session.user.id,
    { hireDate: input.hireDate, baseAmount: input.baseAmount },
    "self_once",
  );
  if (!result.ok) return result;

  await logActivity({
    organizationId: session.organization.id,
    actorUserId: session.user.id,
    feature: "attendance",
    action: "attendance_leave_baseline_set",
    targetType: "annual_leave_baseline",
    targetId: session.user.id,
    metadata: { subject_user_id: session.user.id, hire_date: input.hireDate, grant: input.baseAmount, by_self: true },
  });
  revalidatePath(LEAVE_PATH);
  return { ok: true };
}

// ── 신청 제출 (Phase 2, 1단계 — 승인 액션은 아직 구현되지 않음) ──

export type SubmitLeaveRequestResult =
  | { ok: true; id: string; soleAdminSelfApproved?: boolean }
  | { ok: false; error: string };

/**
 * 신청자 이름과 일수는 **화면이 보내지 않는다**(2026-10-01). 예전에는 둘 다 화면 값을 그대로 저장해서
 * 남의 이름으로 신청하거나(관리자 큐 · 팀 캘린더에 그 이름으로 뜬다) 10일 기간을 0.5일로 낼 수 있었다.
 * 이름은 세션 프로필, 일수는 `normalizeLeaveDays` 로 서버가 정한다 — 관리자 대리 신청과 같은 규칙이다.
 */
export async function submitLeaveRequestAction(input: {
  /** 기존 임시저장을 이어갈 때 설정되며, 새 행을 만드는 대신 그 행을 갱신한다. */
  requestId?: string;
  leaveType: string;
  startDate: string;
  endDate: string;
  durationUnit: string;
  reason: string;
  emergencyContact: string;
  asDraft?: boolean;
  /** 원래 휴무라 뺀 날짜(안 A, 2026-11-11). 일수는 서버가 기간 − 이 날짜 수로 정한다. */
  excludedDates?: string[];
}): Promise<SubmitLeaveRequestResult> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return { ok: false, error: "auth" };

  if (!LEAVE_TYPES.includes(input.leaveType as LeaveRequestType)) return { ok: false, error: "invalid_leave_type" };
  if (!DURATION_UNITS.includes(input.durationUnit as LeaveDurationUnit)) {
    return { ok: false, error: "invalid_duration_unit" };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(input.endDate)) {
    return { ok: false, error: "invalid_dates" };
  }
  if (input.endDate < input.startDate) return { ok: false, error: "invalid_date_range" };
  if (input.excludedDates !== undefined && !Array.isArray(input.excludedDates)) {
    return { ok: false, error: "invalid_excluded_dates" };
  }
  const normalizedRes = normalizeLeaveRequest({
    leaveType: input.leaveType as LeaveRequestType,
    startDate: input.startDate,
    endDate: input.endDate,
    durationUnit: input.durationUnit as LeaveDurationUnit,
    excludedDates: input.excludedDates,
  });
  // invalid_dates | invalid_excluded_dates | too_long(기간 60일 초과 — 예전에는 저장 칸이 넘쳐 알 수 없는 오류였다)
  if (!normalizedRes.ok) return { ok: false, error: normalizedRes.error };
  const normalized = normalizedRes.value;
  if (!input.asDraft && !input.reason.trim()) return { ok: false, error: "missing_reason" };
  if (!input.asDraft && !input.emergencyContact.trim()) return { ok: false, error: "missing_emergency_contact" };

  const service = getSupabaseServiceClient();
  // 유급 · 특별휴가는 잔여에서 빠지는 종류 — 시급직(연차 대상 아님, 확정 정책)은 낼 수 없고,
  // 기준 잔여가 없는 사람도 낼 수 없다(빠질 잔여가 없다). 경조 · 기타는 잔여와 무관해 그대로 둔다.
  if (input.leaveType === "paid" || input.leaveType === "special") {
    let hasBaseline: boolean;
    try {
      // 시급 판정 = 휴가 시작일의 고용 형태(0-J J3d — 역할이 아니라 employment_type_history).
      if (await isLeaveHourlyOn(service, session.organization.id, session.user.id, session.user.role, normalized.startDate)) {
        return { ok: false, error: "hourly_excluded" };
      }
      hasBaseline = await hasAnnualLeaveBaselineRow(service, session.organization.id, session.user.id);
    } catch (error) {
      // 읽기 실패는 결과로 — 액션 밖으로 던지면 화면이 결과 대신 오류를 받는다(2026-11-11).
      if (!(error instanceof LeaveReadError)) throw error;
      console.error("[submitLeaveRequestAction]", error.message);
      return { ok: false, error: "read_failed" };
    }
    if (!hasBaseline) return { ok: false, error: "baseline_required" };
  }

  const requestInput = {
    applicantName: session.user.name?.trim() || getDictionary(session.user.preferredLanguage).attendance.userFallback,
    leaveType: input.leaveType as LeaveRequestType,
    startDate: normalized.startDate,
    endDate: normalized.endDate,
    durationUnit: normalized.durationUnit,
    daysCount: normalized.daysCount,
    reason: input.reason,
    emergencyContact: input.emergencyContact,
    asDraft: input.asDraft,
    excludedDates: normalized.excludedDates,
    submittedVia: "mobile" as const,
  };
  const result = input.requestId
    ? await updateDraftLeaveRequest(service, session.organization.id, session.user.id, input.requestId, requestInput)
    : await createLeaveRequest(service, session.organization.id, session.user.id, requestInput);
  if (!result.ok) return result;

  // 임시 저장은 남기지 않는다 — 제출한 신청만. 사유 · 비상 연락처는 넣지 않는다.
  if (!input.asDraft) {
    await logActivity({
      organizationId: session.organization.id,
      actorUserId: session.user.id,
      feature: "attendance",
      action: "attendance_leave_request",
      targetType: "annual_leave_request",
      targetId: result.id,
      metadata: {
        leave_type: requestInput.leaveType,
        start_date: requestInput.startDate,
        end_date: requestInput.endDate,
        days: requestInput.daysCount,
      },
    });
  }
  // 어드민 혼자인 회사의 본인 신청은 바로 본인 승인(0-J J3c) — 판정은 DB 함수가 한다. 안 되면 대기 그대로.
  let soleAdminSelfApproved = false;
  if (
    !input.asDraft &&
    shouldTrySoleAdminSelfApproval({
      actorUserId: session.user.id,
      applicantUserId: session.user.id,
      actorPlatformOperator: session.user.platformOperator,
    })
  ) {
    const self = await trySoleAdminSelfApproval(service, session.organization.id, result.id, session.user.id);
    soleAdminSelfApproved = self.approved;
    if (self.approved) {
      await logActivity({
        organizationId: session.organization.id,
        actorUserId: session.user.id,
        feature: "attendance",
        action: "attendance_leave_self_approve",
        targetType: "annual_leave_request",
        targetId: result.id,
        metadata: { path: "submit", submitted_via: "mobile" },
      });
    }
  }
  // 결재자에게 알림(N3) — 바로 본인 승인됐으면 알릴 사람이 없다(0-J).
  if (!input.asDraft && !soleAdminSelfApproved) {
    scheduleLeaveRequestedNotification({
      organizationId: session.organization.id,
      requestId: result.id,
      applicantUserId: session.user.id,
      applicantName: session.user.name?.trim() || null,
      leaveType: requestInput.leaveType,
      startDate: requestInput.startDate,
      endDate: requestInput.endDate,
      daysCount: requestInput.daysCount,
    });
  }
  revalidatePath(LEAVE_PATH);
  revalidatePath(LEAVE_HISTORY_PATH);
  return { ...result, soleAdminSelfApproved };
}

export type CancelLeaveRequestResult =
  | { ok: true; startDate: string; endDate: string; daysCount: number }
  | { ok: false; error: string };

export async function cancelLeaveRequestAction(requestId: string): Promise<CancelLeaveRequestResult> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return { ok: false, error: "auth" };

  const service = getSupabaseServiceClient();
  const result = await cancelLeaveRequest(service, session.organization.id, session.user.id, requestId);
  if (!result.ok) return result;

  await logActivity({
    organizationId: session.organization.id,
    actorUserId: session.user.id,
    feature: "attendance",
    action: "attendance_leave_cancel",
    targetType: "annual_leave_request",
    targetId: typeof requestId === "string" ? requestId : null,
    metadata: { start_date: result.startDate, end_date: result.endDate, days: result.daysCount },
  });

  revalidatePath(LEAVE_PATH);
  revalidatePath(LEAVE_HISTORY_PATH);
  return result;
}

export type DeleteLeaveRequestDraftResult = { ok: true } | { ok: false; error: string };

export async function deleteLeaveRequestDraftAction(requestId: string): Promise<DeleteLeaveRequestDraftResult> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return { ok: false, error: "auth" };

  const service = getSupabaseServiceClient();
  const result = await deleteLeaveRequestDraft(service, session.organization.id, session.user.id, requestId);
  if (!result.ok) return result;

  revalidatePath(LEAVE_PATH);
  revalidatePath(LEAVE_HISTORY_PATH);
  return result;
}
