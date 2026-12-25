import type { LeaveApprovalDetail, LeaveQueueItem, LeaveQueueSummary, LeaveStatusGroup } from "@/lib/annual-leave-approvals-server";
import type { AttendanceCorrectionReason } from "@/lib/attendance";
import type { RosterDay, RosterStatusKey } from "@/lib/attendance-roster";
import type { AdminCorrectionField, AdminStaffDaySession } from "@/lib/admin-attendance";
import type { AppSession } from "@/lib/session";
import type { TransportEntryMode, TransportReportStatus } from "@/lib/transport-reimbursement";

/**
 * 관리자 근태 · 연차 · 교통비 묶음(Y5-7a)이 읽는 값의 모양 — 문서 51c 「Y5-7a 에서 정한 세부」.
 * 여기 없는 칸은 로더가 버린다: 급여 · 시급 · 위치 · 기기 · 인증 방식 · 전화번호 · 비상 연락처 · 사진 주소 · 저장 경로.
 * `userId` 는 사람을 고르는 데만 쓰고, 같은 이름이 여럿일 때의 후보(`staffId`)로만 모델에 나간다.
 * 이름 · 장소 · 글은 모두 가린 값이다.
 */
type No<E extends string> = { ok: false; error: E };

export type YuraRosterPerson = {
  name: string;
  status: RosterStatusKey;
  site: string;
  clockIn: string;
  clockOut: string | null;
  /** 그날 이 사람의 (무효가 아닌) 기록 중 퇴근이 안 찍힌 것이 있다. */
  noClockOut: boolean;
  onBreak: boolean;
  breakMinutes: number;
  /** 늦음을 재는 회사에서, 그날 첫 근무의 기준 시각을 알 때만. */
  start: { minutes: number; lateMinutes: number } | null;
};
export type YuraRoster = {
  ok: true;
  date: string;
  /** 근태가 쓰는 오늘. */
  operatingToday: string;
  counts: RosterDay["counts"];
  people: YuraRosterPerson[];
  /** 이 회사가 출근 기준 시각을 쓰는가(꺼져 있으면 늦음을 알 수 없다). */
  tracksLateness: boolean;
  readCapped: boolean;
};

export type YuraReviewRecord = { recordId: string; name: string; date: string; clockIn: string | null; clockOut: string | null; reviewState: string; manual: boolean };
/**
 * 수는 그 달 전체, 줄은 앞의 `limit` 만. `noClockOut` = 퇴근을 안 찍고 넘어간 기록 — 검토 필요와 따로 센다(보통 상태인 것도 있다).
 * 오늘 근무 중 · 무효는 세지 않는다(본인 묶음의 `missedClockOut` 과 같은 조건).
 */
export type YuraReviewOverview = { ok: true; needsReview: number; noClockOut: number; noClockOutRecords: Array<Pick<YuraReviewRecord, "recordId" | "name" | "date" | "clockIn">>; records: YuraReviewRecord[]; pendingCorrections: number; readCapped: boolean };

export type YuraStaffRef = { staffId: string; name: string };
export type YuraStaffMonthRecord = {
  recordId: string;
  date: string;
  clockIn: string | null;
  clockOut: string | null;
  /** 화면의 표시 그대로(HH:MM). */
  worked: string;
  breaks: string;
  site: string;
  status: AdminStaffDaySession["status"];
  /** 화면의 표시. 오늘 근무 중인 기록의 「퇴근 없음」 은 문제가 아니라 뺀다. */
  issue: AdminStaffDaySession["issueKey"];
  /** 오늘 출근해 아직 일하는 중. */
  inProgress: boolean;
  reviewState: string;
};
export type YuraStaffMonth = {
  ok: true;
  /** 퇴근까지 찍힌 기록의 일한 시간 합(HH:MM, 쉬는 시간 뺌 · 무효 제외). 줄마다의 `worked` 를 더한 것. */
  workedTime: string;
  /**
   * 화면의 「인정 시간」. 월급제이거나 아직 인정할 수 없는 기록뿐이면 화면은 0:00 이다 — 0시간 일했다는 뜻이 아니라 `none` 으로 준다.
   * 까닭(고용 형태 · 시급 등록 여부)은 가르지 않는다 — 급여 정보다.
   */
  recognized: { status: "all" | "partial"; time: string } | { status: "none" };
  stats: { totalDays: number; doneSessions: number; issueSessions: number }; records: YuraStaffMonthRecord[] };

export type YuraCorrection = {
  requestId: string;
  recordId: string | null;
  name: string;
  status: string;
  reason: AttendanceCorrectionReason;
  date: string | null;
  submittedAt: string;
  changes: Array<{ field: AdminCorrectionField; from: string; to: string }>;
  memo: string;
  photoCount: number;
  reviewerName: string;
};

export type YuraRecordHistory = {
  ok: true;
  name: string;
  date: string;
  entries: Array<{ action: string; at: string; by: string; reason: string; changes: Array<{ field: string; from: string; to: string }> }>;
};

export type YuraLeaveQueueRow = Pick<LeaveQueueItem, "leaveType" | "startDate" | "endDate" | "durationUnit" | "daysCount" | "status"> & { requestId: string; /** 신청 때 이름(화면과 같다). */ name: string; /** 지금 이름으로만 걸린 줄(이름이 바뀐 사람)의 지금 이름. */ currentName?: string; submittedAt: string | null; reason: string };
export type YuraLeaveQueue = { ok: true; /** 고른 줄 전체 수 — `rows` 는 앞의 `limit` 줄만. */ total: number; rows: YuraLeaveQueueRow[]; summary: Omit<LeaveQueueSummary, "balanceWarningName"> & { overBalanceName: string } };
export type YuraLeaveRequestDetail = YuraLeaveQueueRow &
  Pick<LeaveApprovalDetail, "balancePool" | "balanceBefore" | "balanceAfter" | "overBalance" | "overflowDays" | "otherPendingDays" | "baselineProvisional" | "excludedDates"> & {
    ok: true;
    photoCount: number;
    overrideReason: string;
    overlaps: Array<{ name: string; startDate: string; endDate: string; durationUnit: string; status: string; /** 같은 사람(id)의 다른 신청 — 이름이 같은 다른 사람과 가른다. */ sameApplicant: boolean }>;
    overlapsMore: number;
  };
export type YuraLeaveBalance = {
  staffId: string;
  name: string;
  /** false = 기준값이 없거나 아직 부여된 것이 없다 — 남은 날을 0 으로 말하지 않는다. */
  ready: boolean;
  granted: number;
  used: number;
  bonusGranted: number;
  bonusUsed: number;
  usedThisMonth: number;
  provisional: boolean;
  nextGrant: { date: string; days: number | null } | null;
  expiringSoon: { date: string; days: number } | null;
};

export type YuraTransportClaimRow = { staffId: string; name: string; status: TransportReportStatus | "none"; /** null = 항목이 많아 본체가 다 세지 못했다. */ itemCount: number | null; total: number; missingReceipts: number | null; submittedAt: string | null };
export type YuraTransportMonth = {
  ok: true;
  currencyCode: string;
  rows: YuraTransportClaimRow[];
  kpi: { pendingReview: number; submittedTotal: number; approved: number; missingReceipts: number | null };
  readCapped: boolean;
};
export type YuraTransportClaim = {
  ok: true;
  status: TransportReportStatus;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewerName: string;
  reviewNote: string;
  /** 전체 항목 수 — `readCapped` 이면 `items` 보다 많다. */
  itemCount: number;
  readCapped: boolean;
  items: Array<{ date: string; amount: number; entryMode: TransportEntryMode; receiptCount: number; place: string; note: string }>;
};

export type YuraAttendanceAdminLoaders = {
  /** 근태의 오늘(`attendanceOperatingDate`) — 회사 달력의 오늘과 다를 수 있다. 화면의 「이번 달」 도 이것이다. DB 를 읽지 않는다. */
  attendanceToday(session: AppSession): Promise<string>;
  /** 신청 줄에서 이름을 못 찾았을 때: 아는 사람인가(떠난 사람 · 신청만 남은 사람 포함) + 지금 직원 이름. */
  requestStaff(session: AppSession, args: { kind: "corrections" | "leave"; name: string }): Promise<{ ok: true; known: boolean; staff: string[] } | No<"no_permission">>;
  /** `date` 를 안 주면 근태의 오늘. 미래 · 화면이 여는 90일보다 옛날이면 `invalid_input`. */
  attendanceRoster(session: AppSession, date: string | undefined): Promise<YuraRoster | No<"no_permission" | "invalid_input">>;
  attendanceReview(session: AppSession, args: { month: string; limit: number }): Promise<YuraReviewOverview | No<"no_permission">>;
  attendanceStaff(session: AppSession): Promise<{ ok: true; staff: YuraStaffRef[] } | No<"no_permission">>;
  staffAttendanceMonth(session: AppSession, args: { staffId: string; month: string }): Promise<YuraStaffMonth | No<"no_permission" | "not_found">>;
  /** 처리 안 된 정정 요청(화면처럼 최신순, 최대 200건). `total` 은 전체 수. */
  pendingCorrections(session: AppSession): Promise<{ ok: true; total: number; rows: YuraCorrection[] } | No<"no_permission">>;
  recordHistory(session: AppSession, recordId: string): Promise<YuraRecordHistory | No<"no_permission" | "not_found">>;
  leaveQueue(session: AppSession, args: { group: LeaveStatusGroup; name?: string; /** 이 날짜들과 겹치는 휴가만, 시작일 순. */ range?: { from: string; to: string }; limit: number }): Promise<YuraLeaveQueue | No<"no_permission">>;
  leaveRequest(session: AppSession, requestId: string): Promise<YuraLeaveRequestDetail | No<"no_permission" | "not_found">>;
  leaveBalances(session: AppSession): Promise<{ ok: true; rows: YuraLeaveBalance[] } | No<"no_permission">>;
  transportMonth(session: AppSession, month: string): Promise<YuraTransportMonth | No<"no_permission">>;
  /** `not_found` = 그 달 신청서가 없다. */
  transportClaim(session: AppSession, args: { staffId: string; month: string }): Promise<YuraTransportClaim | No<"no_permission" | "not_found">>;
};
