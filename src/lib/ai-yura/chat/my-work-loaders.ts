/**
 * 유라 「내 근무」 읽기(Y5-6a) — 문서 51c 「Y5-6a 에서 정한 세부」.
 *
 * 1. **읽기만 한다.** 읽으면서 쓰는 함수(`getOrCreateTransportReport` · 합계 다시 맞추기 · 영수증 서명 주소)는 부르지 않는다.
 * 2. **본인 것만.** 회사와 사람은 세션에서만 온다 — 사람을 고르는 인자가 없다. 모든 읽기에 `organization_id` + 본인 조건이 같이 붙는다.
 * 3. **값은 화면 본체가 계산한다.** 근무 시간 · 쉬는 시간 · 연차 남은 날 · 남은 날 수는 화면이 부르는 lib 본체의 값을 그대로 쓴다.
 * 4. **실패는 던진다.** 화면의 lib 는 읽기 실패를 빈 목록 · 0 · 「없음」으로 바꾼다. 그래서 본체를 부르기 전에 같은 표 · 같은 조건을
 *    가볍게 한 번 읽어(「확인 읽기」) 실패하면 던지고, 본체의 결과가 확인 읽기와 안 맞아도(본체가 실패를 삼킨 것) 던진다.
 * 5. **여기서 나가는 글은 모두 가린 글이다**(공용 `text-mask.ts` — 자유 글은 `maskFree`: 주소는 도메인만, 행선지는 `maskShort`). 위치 · 방법 · 기기 · 사진 주소 · 저장 경로 · 서류 번호 · 사람 id 는 고르지도 내보내지도 않는다.
 */
import "server-only";

import { baseLeaveBarTotals } from "@/lib/annual-leave";
import { countMyPendingLeaveRequests, listMyLeaveRequests } from "@/lib/annual-leave-requests-server";
import { getMyAnnualLeaveSummary } from "@/lib/annual-leave-server";
import type { AttendanceCorrectionReason, AttendanceCorrectionStatus } from "@/lib/attendance";
import { getAttendanceHistory, getAttendanceTodaySummary } from "@/lib/attendance-history";
import { attendanceOperatingDate } from "@/lib/attendance-operating-date";
import { getAbandonedSessions, getCurrentOpenSession } from "@/lib/attendance-sessions";
import { readOrgLocale } from "@/lib/org-locale";
import type { AppSession } from "@/lib/session";
import { loadOwnResidenceCardDaysLeft } from "@/lib/staff-documents/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { getTransportItems, getTransportReport } from "@/lib/transport-reimbursement";
import type { YuraMyAttendanceRow, YuraMyCorrectionRow, YuraMyTransportItem, YuraMyWorkLoaders } from "../tools/my-work-types";
import { screenLocalTime } from "./screen-time";
import { hostOnlyUrls, maskFree, maskShort } from "./text-mask";

/**
 * 한 달에 읽는 근무 줄 상한 — 화면 본체가 줄 id 를 한 주소에 실어 다시 읽으므로 크게 잡지 않는다. 넘으면 `readCapped`.
 * **근태 기록 화면은 한 달에 60줄까지만 보인다**(화면의 상한). 60줄을 넘는 달은 유라가 더 많이 읽으므로 합계가 화면보다 클 수 있다(일부러 둔 차이).
 */
export const ATTENDANCE_MONTH_READ_MAX = 100;
/** 연차 신청 읽기 상한(최신순). 넘으면 `readCapped`. */
export const LEAVE_REQUESTS_READ_MAX = 200;
/** 정정 요청 한 번에 읽는 줄 상한. */
export const CORRECTIONS_READ_MAX = 100;

const ORG_TEXT = { source: "org" } as const;
const own = (session: AppSession) => ({ organizationId: session.organization.id, userId: session.user.id });
const at = (iso: string | null | undefined) => (iso ? screenLocalTime(iso) : null);

/** 확인 읽기의 결과 — 오류면 던진다(「없음」과 섞지 않는다). */
function counted(result: { count: number | null; error: unknown }, what: string): number {
  if (result.error || typeof result.count !== "number") throw new Error(`yura_my_work_${what}_failed`);
  return result.count;
}
function rowsOf<T>(result: { data: unknown; error: unknown }, what: string): T[] {
  if (result.error) throw new Error(`yura_my_work_${what}_failed`);
  return (result.data ?? []) as T[];
}
/** 본체가 실패를 삼켰다(확인 읽기에는 있는데 본체 결과에는 없다). */
const swallowed = (what: string) => new Error(`yura_my_work_${what}_swallowed`);

/** `from` ~ `to` 에 걸친 달(YYYY-MM) 목록. */
function monthsBetween(from: string, to: string): string[] {
  const months: string[] = [];
  let [year, month] = [Number(from.slice(0, 4)), Number(from.slice(5, 7))];
  const last = to.slice(0, 7);
  for (;;) {
    const key = `${year}-${String(month).padStart(2, "0")}`;
    if (key > last) return months;
    months.push(key);
    month += 1;
    if (month > 12) [year, month] = [year + 1, 1];
  }
}
function nextMonthStart(ym: string): string {
  const [year, month] = [Number(ym.slice(0, 4)), Number(ym.slice(5, 7))];
  return month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`;
}

/** 근무 줄 id 묶음의 쉬는 시간 줄 수 · 정정 요청이 걸린 근무 줄 — 화면 본체가 삼키는 두 읽기를 확인한다. */
async function probeSessionExtras(session: AppSession, sessionIds: readonly string[]): Promise<{ breaks: number; corrected: Set<string> }> {
  if (sessionIds.length === 0) return { breaks: 0, corrected: new Set() };
  const { organizationId, userId } = own(session);
  const db = getSupabaseServiceClient();
  const [breaks, corrections] = await Promise.all([
    db.from("attendance_breaks").select("session_id", { count: "exact", head: true }).eq("organization_id", organizationId).in("session_id", [...sessionIds]),
    db.from("attendance_correction_requests").select("session_id").eq("organization_id", organizationId).eq("requested_by_user_id", userId).in("session_id", [...sessionIds]),
  ]);
  const corrected = new Set(rowsOf<{ session_id: string | null }>(corrections, "corrections").flatMap((row) => (row.session_id ? [row.session_id] : [])));
  return { breaks: counted(breaks, "breaks"), corrected };
}

async function monthRecords(session: AppSession, ym: string): Promise<{ rows: YuraMyAttendanceRow[]; capped: boolean }> {
  const { organizationId, userId } = own(session);
  const total = counted(
    await getSupabaseServiceClient()
      .from("attendance_sessions")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("user_id", userId)
      .gte("operating_date", `${ym}-01`)
      .lt("operating_date", nextMonthStart(ym)),
    "sessions",
  );
  if (total === 0) return { capped: false, rows: [] };
  const views = await getAttendanceHistory(organizationId, userId, ym, ATTENDANCE_MONTH_READ_MAX);
  if (views.length < Math.min(total, ATTENDANCE_MONTH_READ_MAX)) throw swallowed("sessions");
  const extras = await probeSessionExtras(session, views.map((view) => view.id));
  if (views.reduce((sum, view) => sum + view.breakCount, 0) < extras.breaks) throw swallowed("breaks");
  if (views.some((view) => extras.corrected.has(view.id) && view.correctionStatus === null)) throw swallowed("corrections");
  return {
    capped: total > ATTENDANCE_MONTH_READ_MAX,
    rows: views.map((view) => ({
      breakCount: view.breakCount,
      breakSec: view.breakTotalSec,
      clockInAt: at(view.clockInAt),
      clockOutAt: at(view.clockOutAt),
      correction: view.correctionStatus,
      date: view.operatingDate,
      hasClockOut: view.clockOutLabel !== null,
      isAbnormal: view.isAbnormal,
      manual: view.manualCreated,
      reviewState: view.reviewState,
      status: view.status,
      workedSec: view.workedSec,
    })),
  };
}

type CorrectionDbRow = {
  status: string;
  reason_type: string;
  session_id: string | null;
  target_date: string | null;
  desired_clock_in_at: string | null;
  desired_clock_out_at: string | null;
  memo: string | null;
  image_urls: string[] | null;
  review_comment: string | null;
  reviewed_by_user_id: string | null;
  reviewed_at: string | null;
  created_at: string;
};

export const myWorkLoaders: YuraMyWorkLoaders = {
  async myAttendanceToday(session) {
    const { organizationId, userId } = own(session);
    const db = getSupabaseServiceClient();
    const operatingDate = await attendanceOperatingDate(organizationId);
    // 확인 읽기: 열려 있는 근무 · 퇴근을 안 찍고 넘어간 근무(화면 본체와 같은 조건).
    const [openProbe, missedProbe] = await Promise.all([
      db.from("attendance_sessions").select("id, operating_date").eq("organization_id", organizationId).eq("user_id", userId).eq("status", "open"),
      db
        .from("attendance_sessions")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", organizationId)
        .eq("user_id", userId)
        .or(`status.eq.abandoned,and(status.eq.open,operating_date.lt.${operatingDate})`),
    ]);
    const openRows = rowsOf<{ id: string; operating_date: string }>(openProbe, "open_session");
    const missedCount = counted(missedProbe, "missed_sessions");

    const [open, today, missed] = await Promise.all([getCurrentOpenSession(organizationId, userId), getAttendanceTodaySummary(organizationId, userId), getAbandonedSessions(organizationId, userId)]);
    if (!open && openRows.some((row) => row.operating_date >= operatingDate)) throw swallowed("open_session");
    if (missed.length < Math.min(missedCount, 10)) throw swallowed("missed_sessions");

    // 「오늘」 요약 본체가 읽는 줄(그 날짜의 근무 · 그 근무의 쉬는 시간)을 같은 조건으로 확인한다.
    const todayProbe = await db.from("attendance_sessions").select("id").eq("organization_id", organizationId).eq("user_id", userId).eq("operating_date", today.date);
    const todayIds = rowsOf<{ id: string }>(todayProbe, "today_sessions").map((row) => row.id);
    if (today.sessionCount < todayIds.length) throw swallowed("today_sessions");
    const breakIds = [...new Set([...todayIds, ...(open ? [open.id] : [])])];
    if (breakIds.length > 0) {
      // 본체 둘(오늘 요약 · 열린 근무)은 쉬는 시간 읽기 실패를 삼킨다 — 줄이 있는데도 0 으로 나온다. 같은 줄을 직접 읽어 따로따로 맞춰 본다.
      const breakRows = rowsOf<{ session_id: string; started_at: string; ended_at: string | null }>(
        await db.from("attendance_breaks").select("session_id, started_at, ended_at").eq("organization_id", organizationId).in("session_id", breakIds),
        "breaks",
      );
      const todaySet = new Set(todayIds);
      const closedToday = breakRows.reduce(
        (sum, row) => (todaySet.has(row.session_id) && row.ended_at ? sum + Math.max(0, Math.floor((Date.parse(row.ended_at) - Date.parse(row.started_at)) / 1000)) : sum),
        0,
      );
      // 끝난 근무만 있어도, 끝난 근무와 열린 근무가 섞여 있어도 본다.
      if (closedToday > 0 && today.breakTotalSec === 0) throw swallowed("breaks");
      if (open && open.breakCount < breakRows.filter((row) => row.session_id === open.id).length) throw swallowed("breaks");
    }

    // 쉬는 중이면 진행 중 쉬는 시간을 뺀다 — 홈 화면의 식(지난 시간 − 닫힌 쉬는 시간 − 지금 쉬는 시간)과 같게. 요약 본체는 닫힌 쉬는 시간만 뺀다.
    const currentBreakSec = open?.openBreakStartedAt && today.hasOpenSession && open.operatingDate === today.date ? Math.max(0, Math.floor((Date.now() - Date.parse(open.openBreakStartedAt)) / 1000)) : 0;

    return {
      missedClockOut: missed.map((row) => row.operatingDate),
      missedClockOutMore: Math.max(0, missedCount - missed.length),
      open: open ? { breakCount: open.breakCount, breakStartedAt: at(open.openBreakStartedAt), clockInAt: at(open.clockInAt), closedBreakSec: open.closedBreakSeconds } : null,
      operatingDate,
      state: open ? (open.openBreakStartedAt ? "on_break" : "working") : "idle",
      today: { ...today, breakTotalSec: today.breakTotalSec + currentBreakSec, workedSec: Math.max(0, today.workedSec - currentBreakSec) },
    };
  },

  async myAttendanceRecords(session, { from, to }) {
    const months = await Promise.all(monthsBetween(from, to).map((ym) => monthRecords(session, ym)));
    const rows = months
      .flatMap((month) => month.rows)
      .filter((row) => row.date >= from && row.date <= to)
      .sort((left, right) => (left.date === right.date ? (right.clockInAt ?? "").localeCompare(left.clockInAt ?? "") : right.date.localeCompare(left.date)));
    return { readCapped: months.some((month) => month.capped), rows };
  },

  async myCorrectionRequests(session, { statuses, limit }) {
    const { organizationId, userId } = own(session);
    const db = getSupabaseServiceClient();
    let query = db
      .from("attendance_correction_requests")
      .select("status, reason_type, session_id, target_date, desired_clock_in_at, desired_clock_out_at, memo, image_urls, review_comment, reviewed_by_user_id, reviewed_at, created_at", { count: "exact" })
      .eq("organization_id", organizationId)
      .eq("requested_by_user_id", userId);
    if (statuses) query = query.in("status", [...statuses]);
    const result = await query.order("created_at", { ascending: false }).range(0, Math.min(limit, CORRECTIONS_READ_MAX) - 1);
    const found = rowsOf<CorrectionDbRow>(result, "corrections");
    const total = counted(result, "corrections");
    if (found.length === 0) return { rows: [], total };

    const sessionIds = [...new Set(found.flatMap((row) => (row.session_id ? [row.session_id] : [])))];
    const reviewerIds = [...new Set(found.flatMap((row) => (row.reviewed_by_user_id ? [row.reviewed_by_user_id] : [])))];
    const [sessions, reviewers] = await Promise.all([
      sessionIds.length > 0
        ? db.from("attendance_sessions").select("id, operating_date").eq("organization_id", organizationId).eq("user_id", userId).in("id", sessionIds)
        : Promise.resolve({ data: [], error: null }),
      // 회사 조건을 따로 걸지 않는다 — id 가 모두 이 회사 · 본인 줄에서 왔다(화면 본체 `toRequestView` 와 같은 읽기).
      reviewerIds.length > 0 ? db.from("profiles").select("id, name").in("id", reviewerIds) : Promise.resolve({ data: [], error: null }),
    ]);
    const dateBySession = new Map(rowsOf<{ id: string; operating_date: string }>(sessions, "correction_sessions").map((row) => [row.id, row.operating_date]));
    const nameById = new Map(rowsOf<{ id: string; name: string | null }>(reviewers, "reviewers").map((row) => [row.id, row.name ?? ""]));

    const names = found.map((row) => (row.reviewed_by_user_id ? (nameById.get(row.reviewed_by_user_id) ?? "") : ""));
    // 메모 · 의견은 자유 글 — 주소는 도메인만 남긴다(`maskFree`). 이름도 같은 길로 가린다.
    const safe = await maskFree(session, [
      ...found.map((row) => ({ options: ORG_TEXT, text: row.memo })),
      ...found.map((row) => ({ options: ORG_TEXT, text: row.review_comment })),
      ...names.map((name) => ({ options: ORG_TEXT, text: name })),
    ]);
    const rows: YuraMyCorrectionRow[] = found.map((row, index) => ({
      desiredClockInAt: at(row.desired_clock_in_at),
      desiredClockOutAt: at(row.desired_clock_out_at),
      memo: safe[index] ?? "",
      photoCount: (row.image_urls ?? []).length,
      reason: row.reason_type as AttendanceCorrectionReason,
      requestedAt: screenLocalTime(row.created_at),
      reviewComment: safe[found.length + index] ?? "",
      reviewedAt: at(row.reviewed_at),
      reviewerName: safe[found.length * 2 + index] || null,
      status: row.status as AttendanceCorrectionStatus,
      targetDate: (row.session_id ? dateBySession.get(row.session_id) : undefined) ?? row.target_date ?? null,
    }));
    return { rows, total };
  },

  async myLeaveSummary(session) {
    const { organizationId, userId } = own(session);
    const db = getSupabaseServiceClient();
    const pendingProbe = counted(
      await db.from("annual_leave_requests").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("user_id", userId).eq("status", "requested"),
      "leave_pending",
    );
    // 요약 본체는 읽기 실패를 던진다(`LeaveReadError`) — 그대로 둔다. null 은 「기준값이 아직 없다」.
    const [summary, pendingCount] = await Promise.all([getMyAnnualLeaveSummary(db, organizationId, userId), countMyPendingLeaveRequests(db, organizationId, userId)]);
    if (pendingCount < pendingProbe) throw swallowed("leave_pending");
    if (!summary) return { pendingCount, state: "not_set" };
    const bar = baseLeaveBarTotals(summary);
    return {
      bonusRemaining: summary.bonusRemaining,
      bucketsWithExpiry: summary.buckets
        .flatMap((bucket) => (!bucket.expired && bucket.expiresOn && bucket.remaining > 0 ? [{ expiresOn: bucket.expiresOn, kind: bucket.kind, remaining: bucket.remaining }] : []))
        .sort((left, right) => left.expiresOn.localeCompare(right.expiresOn)),
      granted: bar.granted,
      nextBaseGrant: summary.nextBaseGrant ? { amount: summary.nextBaseGrant.amount, date: summary.nextBaseGrant.date } : null,
      nextBonusGrant: summary.nextBonusGrant ? { amount: summary.nextBonusGrant.amount, date: summary.nextBonusGrant.date } : null,
      pendingCount,
      provisional: summary.provisional,
      remaining: summary.baseRemaining,
      state: "ok",
      used: bar.used,
    };
  },

  async myLeaveRequests(session) {
    const { organizationId, userId } = own(session);
    const db = getSupabaseServiceClient();
    const total = counted(await db.from("annual_leave_requests").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("user_id", userId), "leave_requests");
    if (total === 0) return { readCapped: false, rows: [] };
    const views = await listMyLeaveRequests(db, organizationId, userId, LEAVE_REQUESTS_READ_MAX);
    if (views.length < Math.min(total, LEAVE_REQUESTS_READ_MAX)) throw swallowed("leave_requests");
    const reasons = await maskFree(session, views.map((view) => ({ options: ORG_TEXT, text: view.reason })));
    return {
      readCapped: total > LEAVE_REQUESTS_READ_MAX,
      rows: views.map((view, index) => ({
        daysCount: view.daysCount,
        durationUnit: view.durationUnit,
        endDate: view.endDate,
        excludedDayCount: view.excludedDates.length,
        leaveType: view.leaveType,
        photoCount: view.imageUrls.length,
        reason: reasons[index] ?? "",
        startDate: view.startDate,
        status: view.status,
        submittedAt: at(view.submittedAt),
      })),
    };
  },

  async myTransport(session, month) {
    const { organizationId, userId } = own(session);
    const db = getSupabaseServiceClient();
    // 둘 다 읽기만 하고, 읽기 오류는 본체가 던진다. 정산서가 없으면 화면처럼 빈 「작성 중」 — 만들지 않는다.
    const [report, locale] = await Promise.all([getTransportReport(db, organizationId, userId, `${month}-01`), readOrgLocale(db, organizationId)]);
    const found = report ? await getTransportItems(db, organizationId, report.id) : [];
    const sentBack = report?.status === "changes_requested" || report?.status === "rejected";
    // 행선지의 건물 · 방 · 일 이름은 짧은 라벨이라 방 번호가 통째로 가려지지 않게 `maskShort` 로 가린다(비밀값은 그대로 가려진다).
    // 요약(`contextSummary`)은 본인이 자유롭게 쓰는 글이라 메모와 같은 길(`maskFree`)로 따로 가린다 — 번호 모양도 가려진다.
    const [safe, summaries, labels] = await Promise.all([
      maskFree(session, [...found.map((item) => ({ options: ORG_TEXT, text: item.memo })), { options: ORG_TEXT, text: sentBack ? report?.reviewNote : "" }]),
      maskFree(session, found.map((item) => ({ options: ORG_TEXT, text: item.workContext.contextSummary }))),
      maskShort(session, found.map((item) => hostOnlyUrls([item.workContext.buildingLabel, item.workContext.roomLabel, item.workContext.taskLabel].filter(Boolean).join(" · ")))),
    ]);
    const items: YuraMyTransportItem[] = found.map((item, index) => ({
      amount: item.amountYen,
      date: item.usageDate,
      entryMode: item.entryMode,
      memo: safe[index] ?? "",
      place: [labels[index]?.text, summaries[index]].filter(Boolean).join(" · "),
      receiptCount: item.imageCount,
    }));
    return {
      currencyCode: locale.currencyCode,
      exists: Boolean(report),
      items,
      month,
      reviewNote: safe[found.length] ?? "",
      reviewedAt: at(report?.reviewedAt),
      status: report?.status ?? "draft",
      submittedAt: at(report?.submittedAt),
      // 화면과 같이 항목 금액의 합(저장해 둔 합계 칸이 아니다).
      total: found.reduce((sum, item) => sum + item.amountYen, 0),
    };
  },

  async myResidenceCard(session) {
    const { organizationId, userId } = own(session);
    // 확인 읽기: 본체와 같은 조건 — 끝나는 날과 상태만 고른다(번호 · 종류 · 사진 · 저장 경로는 고르지 않는다).
    const probe = await getSupabaseServiceClient()
      .from("staff_id_documents")
      .select("expires_on, status")
      .eq("organization_id", organizationId)
      .eq("user_id", userId)
      .eq("is_current", true)
      .eq("kind", "residence_card")
      .maybeSingle();
    if (probe.error) throw new Error("yura_my_work_residence_card_failed");
    const row = probe.data as { expires_on: string | null; status: string } | null;
    if (!row) return { state: "none" };
    if (!row.expires_on || row.status === "returned") return { state: "no_expiry" };
    const daysLeft = await loadOwnResidenceCardDaysLeft(organizationId, userId);
    if (daysLeft === null) throw swallowed("residence_card");
    return { daysLeft, state: "ok" };
  },
};
