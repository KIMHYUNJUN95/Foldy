"use server";

// 근태 — GPS + QR 출근 / 퇴근 핵심(Step 3) + 휴게 추적(Step 4).
//
// 출근/퇴근 · 휴게 · 퇴근 안내 응답의 규칙은 `src/lib/attendance/*-core.ts` 에 있고 앱 API 와 같이 쓴다(planning/23a §7-22).
// 여기 액션은 껍데기다 — 세션 · 기억된 기기 쿠키를 읽고 화면을 갱신한다. 검증은 전부 서버에서 한다(인증 + 조직, QR 토큰, GPS 대 반경,
// 열린 세션 + 열린 휴게 규칙). 출근/퇴근 시도는 성공이든 실패든
// `attendance_attempt_logs` 에 기록한다. 쓰기는 service-role 클라이언트를 쓴다(RLS 가 인증된 사용자의
// 직접 쓰기를 막는다. docs/engineering/05-rls-permissions.md 참고). PWA 의 활성 방식은 `gps_qr` 뿐이고
// Wi-Fi 는 여기서 켜지 않는다.
//
// 이 단계에 없는 것: 정정 요청, 급여, 알림.

import { revalidatePath } from "next/cache";
import { logActivity } from "@/lib/activity-log";
import { clockChanges, orgWallClock } from "@/lib/activity-log-time";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import {
  rememberTrustedDevice,
  resolveTrustedDevice,
} from "@/lib/attendance-trusted-device";
import type * as BreakTypes from "@/lib/attendance/break-core";
import { endAttendanceBreak, startAttendanceBreak } from "@/lib/attendance/break-core";
import type * as PunchTypes from "@/lib/attendance/punch-core";
import { punchAttendance } from "@/lib/attendance/punch-core";
import type * as ReminderTypes from "@/lib/attendance/reminder-core";
import { answerOpenSessionReminder } from "@/lib/attendance/reminder-core";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { getMemberIdsWithCapability } from "@/lib/attendance-review";
import { notifyAttendanceAdmins } from "@/lib/notifications/create";
import { storagePathFromPublicUrl } from "@/lib/storage-url-guard";
import { requestImagesOwnedBy } from "@/lib/request-image-owners";
import { staffCorrectionTimesProblem, tokyoWallClockInstant } from "@/lib/attendance-clock";
import { storedDayStart, type DayStartSource } from "@/lib/attendance-first-start";
import { loadDayStart, loadEarlyClockInSettings } from "@/lib/attendance-first-start-server";
import { attendanceOperatingDate } from "@/lib/attendance-operating-date";
import { getCurrentFinalizedSnapshot } from "@/lib/attendance-finalization";
import { isPayrollMonthLocked } from "@/lib/payroll-approval-server";
import {
  ATTENDANCE_CORRECTION_PENDING_STATUSES,
  ATTENDANCE_CORRECTION_REASONS,
  ATTENDANCE_CORRECTION_MAX_IMAGES,
  type AttendanceCorrectionReason,
} from "@/lib/attendance";

export type AttendanceScanMode = PunchTypes.AttendanceScanMode;
export type AttendanceScanInput = PunchTypes.AttendanceScanInput;
export type AttendanceScanSuccess = PunchTypes.AttendanceScanSuccess;
export type AttendanceScanFailure = PunchTypes.AttendanceScanFailure;
export type AttendanceTooEarly = PunchTypes.AttendanceTooEarly;
export type AttendanceScanResult = PunchTypes.AttendanceScanResult;

/** 시각이 속한 도쿄 달력 날짜(YYYY-MM-DD) — 운영 날짜 경계(Asia/Tokyo). */
function tokyoDate(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

export async function submitAttendanceScan(
  input: AttendanceScanInput,
): Promise<AttendanceScanResult> {
  const session = await getCurrentAppSession();
  const hasSession = Boolean(session && hasOrganizationContext(session));

  // 세션이 없으면 "기억된 기기" 로 신원을 확인한다. 아이폰에서 건물 QR 을 기본 카메라로 찍으면
  // Safari 로 열리는데, iOS 는 PWA 와 Safari 의 저장소가 분리돼 로그인이 공유되지 않기 때문이다.
  //
  // ⚠ 이 대체 신원은 **여기(출근/퇴근 打刻)에서만** 허용된다. 다른 어떤 화면·액션도 이 경로로
  //   권한을 얻지 않는다. GPS 필수 + 사이트 반경 검증은 아래에서 그대로 수행되므로, 쿠키만으로
  //   현장 밖에서 打刻할 수는 없다. See src/lib/attendance-trusted-device.ts.
  const trusted = hasSession ? null : await resolveTrustedDevice();
  if (!hasSession && !trusted) {
    return { ok: false, reason: "error" };
  }

  const organizationId = hasSession ? session!.organization.id : trusted!.organizationId;
  const userId = hasSession ? session!.user.id : trusted!.userId;
  const locale = (hasSession ? session!.user.preferredLanguage : null) ?? "ko";

  // 판정 · 저장 · 기록은 앱 API 와 같은 본체(`src/lib/attendance/punch-core.ts`).
  const result = await punchAttendance({ organizationId, userId, locale, trustedDevice: !hasSession }, input);
  // 打刻에 성공한 기기만 기억한다(또는 만료를 연장한다) — 실제로 현장에서 쓴 기기라는 증거가 있는 셈.
  if (result.ok) await rememberTrustedDevice({ userId, organizationId, userAgent: input.userAgent ?? null });
  return result;
}

// ── 휴게 (Step 4) ──────────────────────────────────────────────────────────
// 본체는 앱 API 와 같은 `src/lib/attendance/break-core.ts`. 여기는 세션을 읽고 화면을 갱신한다.

export type BreakActionResult = BreakTypes.BreakActionResult;

/** 열린 세션에서 휴게를 시작한다. 열린 세션이 없거나 이미 휴게 중이면 실패한다. */
export async function startBreak(): Promise<BreakActionResult> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return { ok: false, reason: "error" };
  const result = await startAttendanceBreak({ organizationId: session.organization.id, userId: session.user.id });
  if (result.ok) revalidatePath("/mobile/attendance");
  return result;
}

/** 진행 중인 휴게를 끝낸다. 열린 세션이 없거나 열린 휴게가 없으면 실패한다. */
export async function endBreak(): Promise<BreakActionResult> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return { ok: false, reason: "error" };
  const result = await endAttendanceBreak({ organizationId: session.organization.id, userId: session.user.id });
  if (result.ok) revalidatePath("/mobile/attendance");
  return result;
}

// ── 정정 / 예외 요청 (Step 6) ─────────────────────────────────
// 사용자가 본인 기록(이번 달 또는 지난달 도쿄 기준만)의 정정을 요청한다. 요청은
// 값을 제안만 할 뿐 확정 세션은 절대 바꾸지 않는다. 관리자가 나중에 최종 값을 확정한다
// (Step 7). 세션에 연결된 요청과 세션 없는 예외 요청(예: 실패한
// 출근에서 낸 요청)을 지원한다. 본인만 + 월 범위를 서버에서 강제한다.

export type CreateCorrectionInput = {
  /** 원본 세션(본인 것). 세션과 무관한 예외 요청이면 null. */
  sessionId: string | null;
  reasonType: AttendanceCorrectionReason;
  memo: string | null;
  /** 기준 날짜와 합치는 희망 출근/퇴근 시각 "HH:mm"(도쿄). null = 미설정. */
  desiredInTime: string | null;
  desiredOutTime: string | null;
  /** 출근/퇴근 모두에 적용되는 희망 사업장 하나(디자인의 "출/퇴근 동일"). null = 미설정. */
  desiredSiteId: string | null;
  /**
   * 세션 없는 예외 요청의 근무 날짜 'YYYY-MM-DD'(도쿄). 세션이 있으면 무시하고 그 세션의 운영일을 쓴다.
   * null 이면 오늘. 오늘 이후 · 당월/전월 밖은 거절한다(2026-10-01).
   */
  targetDate?: string | null;
  imageUrls: string[];
};

export type CreateCorrectionResult =
  | { ok: true; id: string }
  | {
      ok: false;
      /**
       * `month_locked` = 그 달 근태가 마감됐거나 급여 결재가 시작됐다(2026-11-11) — 관리자가 마감을 풀어야 한다.
       * `clock_order` = 퇴근이 출근보다 뒤가 아니다(근무는 자정을 넘기지 않는다). `too_long` = 16시간 초과.
       */
      reason: "forbidden" | "out_of_range" | "invalid" | "month_locked" | "clock_order" | "too_long" | "error";
    };

/** 지금의 도쿄 YYYY-MM. */
function tokyoYearMonthNow(): string {
  return tokyoDate(new Date().toISOString()).slice(0, 7);
}

/** 주어진 YYYY-MM 바로 앞의 도쿄 YYYY-MM. */
function previousYearMonth(ym: string): string {
  const [y, m] = ym.split("-").map((n) => Number(n));
  if (m <= 1) return `${y - 1}-12`;
  return `${y}-${String(m - 1).padStart(2, "0")}`;
}

export type CancelCorrectionResult = { ok: true } | { ok: false; reason: "error" | "not_pending" };

/**
 * 정정 요청 철회 (2026-08-03, 마이그레이션 202608030001).
 *
 * 예전에는 한 번 낸 요청을 거둘 방법이 없어, 잘못 낸 요청이 관리자가 반려해 줄 때까지 대기 큐에
 * 남고 그 달의 근태 마감까지 막았다(`getFinalizationEligibility` 가 `requested|in_review` 를 센다).
 *
 * **본인 것만**, **아직 처리되지 않은 것만** 철회할 수 있다. service-role 쓰기라 RLS 가 막지
 * 않으므로 UPDATE 의 `.eq`/`.in` 조건이 유일한 경계다 — 관리자가 그 사이에 승인/반려했다면 0행이
 * 갱신되고 `not_pending` 으로 떨어진다(레이스 안전).
 */
export async function cancelAttendanceCorrectionRequest(
  requestId: string,
): Promise<CancelCorrectionResult> {
  const id = String(requestId ?? "").trim();
  if (!id) return { ok: false, reason: "error" };
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return { ok: false, reason: "error" };

  const service = getSupabaseServiceClient();
  const { data, error } = await service
    .from("attendance_correction_requests")
    .update({ status: "cancelled", cancelled_at: new Date().toISOString() })
    .eq("id", id)
    .eq("organization_id", session.organization.id)
    .eq("requested_by_user_id", session.user.id)
    .in("status", [...ATTENDANCE_CORRECTION_PENDING_STATUSES])
    .select("id");
  if (error) return { ok: false, reason: "error" };
  if (!data || (data as unknown[]).length === 0) return { ok: false, reason: "not_pending" };

  await logActivity({
    organizationId: session.organization.id,
    actorUserId: session.user.id,
    feature: "attendance",
    action: "attendance_correction_cancel",
    targetType: "attendance_correction_request",
    targetId: id,
  });
  revalidatePath("/mobile/attendance");
  revalidatePath("/mobile/attendance/correction/status");
  revalidatePath("/mobile/attendance/history");
  return { ok: true };
}

const CORRECTION_IMAGE_BUCKET = "request-images";
const SAFE_STORAGE_SEGMENT = /^[A-Za-z0-9._-]+$/;

/**
 * 정정 요청 사진 주소 검사(2026-10-26). 예전에는 화면이 보낸 주소를 그대로 저장해서 아무 외부 주소나
 * 다른 조직의 사진이 관리자 화면에 뜰 수 있었다. 업로더(`uploadRequestImages`, requestType
 * `attendance-corrections`)가 쓰는 모양 그대로 — 우리 Storage `request-images` 버킷의
 * `{조직}/attendance-corrections/{요청 id}/{파일}` — 만 받는다. 요청 id 는 화면이 한 번 제출할 때 만든 것이라
 * 서버가 모르므로 «한 칸짜리 안전한 이름»인지와, 한 요청의 사진이 모두 같은 요청 id 아래인지만 본다.
 */
function areOwnCorrectionImageUrls(urls: readonly string[], organizationId: string): boolean {
  let folder: string | null = null;
  for (const url of urls) {
    const path = storagePathFromPublicUrl(url, CORRECTION_IMAGE_BUCKET);
    if (!path) return false;
    const segs = path.split("/");
    if (segs.length !== 4) return false;
    const [org, kind, requestFolder, file] = segs;
    if (org !== organizationId || kind !== "attendance-corrections") return false;
    if (!SAFE_STORAGE_SEGMENT.test(requestFolder) || !SAFE_STORAGE_SEGMENT.test(file)) return false;
    if (folder !== null && folder !== requestFolder) return false;
    folder = requestFolder;
  }
  return true;
}

export type CorrectionStartReferenceResult =
  /** `start: null` = 이른 출근 막기가 꺼진 회사(안내를 보이지 않는다). */
  | { ok: true; start: { date: string; startMinutes: number; source: DayStartSource } | null }
  | { ok: false; reason: "invalid" | "forbidden" | "out_of_range" | "error" };

/** 정정 폼 — 고른 근무(또는 날짜)의 **내** 기준 시각. 근무에 저장된 기준이 있으면 그 값. */
export async function getCorrectionStartReference(input: { sessionId?: string | null; targetDate?: string | null }): Promise<CorrectionStartReferenceResult> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return { ok: false, reason: "error" };
  const organizationId = session.organization.id;
  const userId = session.user.id;
  const service = getSupabaseServiceClient();
  try {
    if (!(await loadEarlyClockInSettings(service, organizationId)).enabled) return { ok: true, start: null };

    let date: string;
    if (input.sessionId) {
      const { data, error } = await service
        .from("attendance_sessions")
        .select("user_id, operating_date, first_start_minutes, first_start_source")
        .eq("organization_id", organizationId)
        .eq("id", input.sessionId)
        .maybeSingle();
      if (error) return { ok: false, reason: "error" };
      if (!data || data.user_id !== userId) return { ok: false, reason: "forbidden" };
      const stored = storedDayStart(data);
      if (stored) return { ok: true, start: { date: data.operating_date, startMinutes: stored.minutes, source: stored.source } };
      date = data.operating_date;
    } else {
      const today = await attendanceOperatingDate(organizationId);
      date = input.targetDate?.trim() || today;
      const parsed = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
      // 2026-02-30 처럼 없는 날짜도 거른다.
      if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return { ok: false, reason: "invalid" };
      const ym = date.slice(0, 7);
      const currentYm = tokyoYearMonthNow();
      // 정정 요청과 같은 구간 — 오늘까지, 이번 달 · 지난달만.
      if (date > today || (ym !== currentYm && ym !== previousYearMonth(currentYm))) return { ok: false, reason: "out_of_range" };
    }
    const start = await loadDayStart(service, organizationId, userId, date);
    return { ok: true, start: { date, startMinutes: start.minutes, source: start.source } };
  } catch (error) {
    console.error("[early-clock-in] correction reference read failed", { message: error instanceof Error ? error.message : "unknown", organizationId });
    return { ok: false, reason: "error" };
  }
}

export async function createAttendanceCorrectionRequest(
  input: CreateCorrectionInput,
): Promise<CreateCorrectionResult> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return { ok: false, reason: "error" };
  const organizationId = session.organization.id;
  const userId = session.user.id;
  const service = getSupabaseServiceClient();

  if (!ATTENDANCE_CORRECTION_REASONS.includes(input.reasonType)) {
    return { ok: false, reason: "invalid" };
  }
  const imageUrls = (input.imageUrls ?? []).slice(0, ATTENDANCE_CORRECTION_MAX_IMAGES);
  if (!areOwnCorrectionImageUrls(imageUrls, organizationId)) return { ok: false, reason: "invalid" };
  // 내가 올린 파일만 붙인다(2026-11-27) — 남의 사진 주소를 넣으면 본인으로서 열 수 있게 되기 때문.
  const owned = await requestImagesOwnedBy(
    service,
    imageUrls.map((url) => storagePathFromPublicUrl(url, CORRECTION_IMAGE_BUCKET) ?? ""),
    userId,
  );
  if (owned === "error") return { ok: false, reason: "error" };
  if (!owned) return { ok: false, reason: "invalid" };

  // 정정 대상 기준 날짜를 정하고, 연결된 세션이 있으면 본인 소유인지 확인한다.
  let baseDate: string;
  let sessionId: string | null = null;
  let sessionClockInAt: string | null = null;
  let sessionClockOutAt: string | null = null;
  if (input.sessionId) {
    const res = await service
      .from("attendance_sessions")
      .select("id, user_id, operating_date, clock_in_at, clock_out_at")
      .eq("organization_id", organizationId)
      .eq("id", input.sessionId)
      .maybeSingle();
    const row = res.data as {
      id: string;
      user_id: string;
      operating_date: string;
      clock_in_at: string | null;
      clock_out_at: string | null;
    } | null;
    if (res.error) return { ok: false, reason: "error" };
    if (!row || row.user_id !== userId) return { ok: false, reason: "forbidden" };
    baseDate = row.operating_date;
    sessionId = row.id;
    sessionClockInAt = row.clock_in_at;
    sessionClockOutAt = row.clock_out_at;
  } else {
    const today = await attendanceOperatingDate(organizationId);
    const picked = input.targetDate?.trim() || null;
    if (picked && !/^\d{4}-\d{2}-\d{2}$/.test(picked)) return { ok: false, reason: "invalid" };
    // 아직 오지 않은 날의 근무는 정정할 것이 없다.
    if (picked && picked > today) return { ok: false, reason: "out_of_range" };
    baseDate = picked ?? today;
  }

  // 허용 구간: 이번 도쿄 달 + 지난달만.
  const ym = baseDate.slice(0, 7);
  const currentYm = tokyoYearMonthNow();
  if (ym !== currentYm && ym !== previousYearMonth(currentYm)) {
    return { ok: false, reason: "out_of_range" };
  }

  // 마감된 달 · 급여 결재가 시작된 달에는 정정 요청을 받지 않는다(2026-11-11). 받으면 관리자는 마감을 풀기 전엔 처리할 수
  // 없고, 그 사이 급여 계산이 그 날을 「정정 대기」로 빼 버렸다. 읽기 실패면 받지 않는다(오류).
  try {
    const [finalized, payrollLocked] = await Promise.all([
      getCurrentFinalizedSnapshot(service, organizationId, userId, ym, { strict: true }),
      isPayrollMonthLocked(service, organizationId, ym),
    ]);
    if (finalized || payrollLocked) return { ok: false, reason: "month_locked" };
  } catch {
    return { ok: false, reason: "error" };
  }

  // 선택한 희망 사업장이 이 조직 것인지 검증한다(못 찾으면 버리고, 못 읽으면 받지 않는다).
  let desiredSiteId: string | null = null;
  if (input.desiredSiteId) {
    const siteRes = await service
      .from("attendance_sites")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("id", input.desiredSiteId)
      .maybeSingle();
    if (siteRes.error) return { ok: false, reason: "error" };
    if (siteRes.data) desiredSiteId = input.desiredSiteId;
  }

  const desiredClockInAt = tokyoWallClockInstant(baseDate, input.desiredInTime);
  // 퇴근은 **같은 날**에만 붙인다(2026-11-11) — 현장 근무는 자정을 넘기지 않는다(가장 늦은 퇴근 23:30). 예전에는 퇴근이
  // 출근보다 앞서면 다음 날로 넘겨서 「출근 9:00 · 퇴근 8:30」 오타가 23.5시간 근무가 됐다. 이제는 거절한다.
  const desiredClockOutAt = tokyoWallClockInstant(baseDate, input.desiredOutTime);
  const timesProblem = staffCorrectionTimesProblem({
    clockInAt: desiredClockInAt,
    clockOutAt: desiredClockOutAt,
    sessionClockInAt,
    sessionClockOutAt,
  });
  if (timesProblem) return { ok: false, reason: timesProblem };
  const payload = {
    reason_type: input.reasonType,
    memo: input.memo?.trim() ? input.memo.trim() : null,
    desired_clock_in_at: desiredClockInAt,
    desired_clock_out_at: desiredClockOutAt,
    desired_clock_in_site_id: desiredSiteId,
    desired_clock_out_site_id: desiredSiteId,
    image_urls: imageUrls,
    target_month: `${ym}-01`,
    // 세션 없는 요청만 날짜를 따로 가진다 — 세션이 있으면 그 세션의 운영일이 곧 날짜다.
    target_date: sessionId ? null : baseDate,
  };

  // 같은 대상으로 다시 제출하면 사용자의 아직 대기 중인 요청을 교체해야 하고, 쌓으면 안 된다.
  // 하루에 대기 행이 둘이면 근무자의 상태 화면(최신 1건)과
  // 월 마감 차단 건수(모든 행)가 서로 달랐고, 검토자에게도 상충하는 두 요청을
  // 처리하라고 보였다. 대체하면 행이 `requested` 로 돌아가고 남아 있던 검토 결과도 지운다.
  // 검토자가 보던 값이 더는 존재하지 않기 때문이다.
  let pendingQuery = service
    .from("attendance_correction_requests")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("requested_by_user_id", userId)
    .in("status", ["requested", "in_review"]);
  // 세션 없는 요청은 **같은 근무 날짜**끼리만 덮어쓴다 — 날짜를 고를 수 있게 된 뒤로(2026-10-01) 같은 달의
  // 다른 날 요청을 덮으면 앞 요청이 사라진다.
  pendingQuery = sessionId
    ? pendingQuery.eq("session_id", sessionId)
    : pendingQuery.is("session_id", null).eq("target_date", baseDate);
  const existingRes = await pendingQuery
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  // 대기 요청을 못 읽었으면 새로 넣지 않는다 — 같은 날 대기 요청이 둘이 된다.
  if (existingRes.error) return { ok: false, reason: "error" };
  const existing = existingRes.data as { id: string } | null;

  const submittedAt = new Date().toISOString();
  let requestId: string | null = null;
  let superseded = false;
  if (existing) {
    const upd = (await service
      .from("attendance_correction_requests")
      .update({
        ...payload,
        status: "requested",
        review_comment: null,
        reviewed_at: null,
        reviewed_by_user_id: null,
        updated_at: submittedAt,
      })
      .eq("id", existing.id)
      .eq("organization_id", organizationId)
      .eq("requested_by_user_id", userId)
      // 읽기와 쓰기 사이에 관리자가 요청을 처리해 버리는 경합을 막는다.
      .in("status", ["requested", "in_review"])
      .select("id")
      .maybeSingle()) as { data: { id: string } | null; error: { message: string } | null };
    if (upd.error) return { ok: false, reason: "error" };
    requestId = upd.data?.id ?? null;
    superseded = requestId != null;
  }

  if (!requestId) {
    const ins = (await service
      .from("attendance_correction_requests")
      .insert({
        ...payload,
        // 키 칸은 펼침 뒤에 둔다 — 값 묶음이 조직 · 요청자를 덮지 못하게(PMS 0-F).
        organization_id: organizationId,
        session_id: sessionId,
        requested_by_user_id: userId,
        status: "requested",
      })
      .select("id")
      .single()) as { data: { id: string } | null; error: { message: string } | null };
    if (ins.error || !ins.data) return { ok: false, reason: "error" };
    requestId = ins.data.id;
  }

  // 관리자 알림: owner + attendance_payroll_admin 에게(권한 있는 사람만, 요청자 본인은 제외).
  const adminIds = await getMemberIdsWithCapability(service, organizationId, "attendance.manage");
  await notifyAttendanceAdmins(service, {
    organizationId,
    recipientUserIds: adminIds,
    actorUserId: userId,
    // 재제출은 행 id 를 재사용하므로 중복 방지 키에 제출 시각이 들어간다. 그렇지 않으면
    // 다시 낸(값이 다른) 요청이 중복 알림으로 조용히 삼켜진다.
    dedupeBase: superseded
      ? `attendance_correction:${requestId}:${submittedAt}`
      : `attendance_correction:${requestId}`,
    href: "/mobile/attendance",
    sourceId: requestId,
    payload: {
      event: "correction_created",
      subjectUserId: userId,
      subjectName: session.user.name ?? null,
      correctionId: requestId,
    },
  });

  // 바라는 시각만 「바뀐 값」으로(지금 기록 → 바라는 값). 메모 · 사진은 넣지 않는다.
  const wall = await orgWallClock(organizationId);
  await logActivity({
    organizationId,
    actorUserId: userId,
    feature: "attendance",
    action: "attendance_correction_request",
    targetType: "attendance_correction_request",
    targetId: requestId,
    changes: clockChanges(
      wall,
      { in: sessionClockInAt, out: sessionClockOutAt },
      { in: desiredClockInAt ?? sessionClockInAt, out: desiredClockOutAt ?? sessionClockOutAt },
    ),
    metadata: { session_id: sessionId, operating_date: baseDate, reason_type: input.reasonType, resubmitted: superseded },
  });

  revalidatePath("/mobile/attendance");
  revalidatePath("/mobile/attendance/correction/status");
  revalidatePath("/mobile/attendance/history");
  return { ok: true, id: requestId };
}

// ── 18:30 열린 세션 알림 응답 (Step 14) ───────────────────────────
// 근무자가 도쿄 기준 하루 한 번 뜨는 열린 세션 안내에 답한다. `still_working` 은 그날 남은
// 시간 동안 안내를 끄고, `left_work` 는 자동 퇴근하지 않는다 — 클라이언트가 정정 흐름으로 보낸다.
// 본인만: 인증된 사용자 자신의 열린 세션에 기록한다.

// 본체는 앱 API 와 같은 `src/lib/attendance/reminder-core.ts`.

export type ReminderResponse = ReminderTypes.ReminderResponse;
export type ReminderResult =
  | { ok: true; sessionId: string | null }
  | { ok: false; reason: "no_session" | "error" };

export async function respondOpenSessionReminder(
  response: ReminderResponse,
): Promise<ReminderResult> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return { ok: false, reason: "error" };
  const result = await answerOpenSessionReminder({ organizationId: session.organization.id, userId: session.user.id }, response);
  if (result.ok) revalidatePath("/mobile/attendance");
  return result;
}
