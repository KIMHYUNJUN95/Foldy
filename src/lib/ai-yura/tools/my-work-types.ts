/**
 * 유라 「내 근무」 읽기(Y5-6a)의 로더 모양 — 문서 51c 「Y5-6a 에서 정한 세부」.
 * 모든 로더는 **세션의 회사 · 세션의 사람** 것만 읽는다(사람을 고르는 인자가 없다). 못 읽으면 던진다.
 * 시간은 초(화면 본체가 준 값 그대로) · 글은 가린 글 · 사진과 영수증은 장 수만.
 */
import type { LeaveDurationUnit, LeaveRequestStatus, LeaveRequestType } from "@/lib/annual-leave-requests-server";
import type { AttendanceCorrectionReason, AttendanceCorrectionStatus, AttendanceReviewState, AttendanceSessionStatus } from "@/lib/attendance";
import type { AppSession } from "@/lib/session";
import type { TransportEntryMode, TransportReportStatus } from "@/lib/transport-reimbursement";

export type YuraMyAttendanceToday = {
  /** 근태 운영일(화면의 날짜 도우미가 준 값). */
  operatingDate: string;
  /** 화면 홈의 상태: 근무 전 · 근무 중 · 쉬는 중. */
  state: "idle" | "working" | "on_break";
  /** 지금 열려 있는 근무(없으면 null). 근무지 · 위치 · 방법은 넘기지 않는다. */
  open: { clockInAt: string | null; breakStartedAt: string | null; closedBreakSec: number; breakCount: number } | null;
  /**
   * 화면의 「오늘」 요약 본체가 준 값. `workedSec` 에는 열려 있는 근무의 지금까지 시간이 들어 있다.
   * 쉬는 중이면 진행 중 쉬는 시간을 근무에서 빼고 쉬는 시간에 더한 값이다(홈 화면의 식 — 본체는 닫힌 쉬는 시간만 뺀다).
   */
  today: { date: string; sessionCount: number; hasOpenSession: boolean; workedSec: number; breakTotalSec: number };
  /** 퇴근을 안 찍고 넘어간 날(화면의 안내 띠와 같은 목록 · 최근 10개까지). */
  missedClockOut: string[];
  /** 목록에 못 실은 나머지 수(10개를 넘을 때). */
  missedClockOutMore: number;
};

export type YuraMyAttendanceRow = {
  date: string;
  status: AttendanceSessionStatus;
  reviewState: AttendanceReviewState;
  manual: boolean;
  /** 화면 본체의 값 — `reviewState` 가 정상이 아니거나 무효. 달 합계 규칙(`attendance-month-total.ts`)이 본다. */
  isAbnormal: boolean;
  /** 퇴근 기록이 있는가(화면의 퇴근 시각 글이 있는가). */
  hasClockOut: boolean;
  clockInAt: string | null;
  clockOutAt: string | null;
  breakCount: number;
  breakSec: number;
  /** 끝난 근무만 값이 있다(화면 본체의 계산). */
  workedSec: number | null;
  correction: AttendanceCorrectionStatus | null;
};
export type YuraMyAttendanceRecords = {
  /** 최신순. 기간 안의 모든 줄(달마다 `ATTENDANCE_MONTH_READ_MAX` 까지). */
  rows: YuraMyAttendanceRow[];
  /** 어느 달이 읽기 상한에 닿았다 — 합계가 실제보다 적을 수 있다. */
  readCapped: boolean;
};

export type YuraMyCorrectionRow = {
  status: AttendanceCorrectionStatus;
  reason: AttendanceCorrectionReason;
  /** 고쳐 달라고 한 근무 날짜(근무 줄의 운영일 → 없으면 직원이 고른 날). */
  targetDate: string | null;
  desiredClockInAt: string | null;
  desiredClockOutAt: string | null;
  requestedAt: string;
  reviewedAt: string | null;
  reviewerName: string | null;
  photoCount: number;
  /** 가린 글. */
  memo: string;
  reviewComment: string;
};
export type YuraMyCorrectionArgs = { statuses?: readonly AttendanceCorrectionStatus[]; limit: number };
export type YuraMyCorrections = { rows: YuraMyCorrectionRow[]; total: number };

export type YuraMyLeaveSummary =
  /** 연차 기준값이 아직 안 정해졌다(화면의 「missing」). 「0일」이 아니다. */
  | { state: "not_set"; pendingCount: number }
  | {
      state: "ok";
      /** 유급 풀의 남은 날(음수일 수 있다 — 화면과 같다). */
      remaining: number;
      /** 화면의 「부여 · 사용」 막대(`baseLeaveBarTotals`). */
      granted: number;
      used: number;
      bonusRemaining: number;
      provisional: boolean;
      pendingCount: number;
      /** 살아 있고 남은 날이 있고 끝나는 날이 정해진 묶음 전부(끝나는 날이 빠른 순). 「곧 없어진다」 는 뜻이 아니다 — 날짜가 멀어도 들어 있다. */
      bucketsWithExpiry: Array<{ kind: "baseline" | "base" | "bonus"; expiresOn: string; remaining: number }>;
      /** 화면이 보여 주는 「다음 부여」(유급 풀) · 특별 휴가의 다음 부여. */
      nextBaseGrant: { date: string; amount: number } | null;
      nextBonusGrant: { date: string; amount: number } | null;
    };

export type YuraMyLeaveRequestRow = {
  leaveType: LeaveRequestType;
  startDate: string;
  endDate: string;
  durationUnit: LeaveDurationUnit;
  daysCount: number;
  status: LeaveRequestStatus;
  submittedAt: string | null;
  excludedDayCount: number;
  photoCount: number;
  /** 가린 글. */
  reason: string;
};
export type YuraMyLeaveRequests = { rows: YuraMyLeaveRequestRow[]; readCapped: boolean };

export type YuraMyTransportItem = {
  date: string;
  amount: number;
  entryMode: TransportEntryMode;
  receiptCount: number;
  /** 가린 글. */
  memo: string;
  place: string;
};
export type YuraMyTransport = {
  month: string;
  /** 정산서 줄이 아직 없다(화면은 빈 「작성 중」으로 그린다 — 읽기만 해서는 만들지 않는다). */
  exists: boolean;
  status: TransportReportStatus;
  submittedAt: string | null;
  reviewedAt: string | null;
  /** 화면과 같이 항목 금액의 합. 돈의 단위는 `currencyCode`. */
  total: number;
  currencyCode: string;
  items: YuraMyTransportItem[];
  /** 돌려보냄 · 거절일 때만 채운다(화면과 같다). 가린 글. */
  reviewNote: string;
};

export type YuraMyResidenceCard =
  /** 지금 재류카드가 등록돼 있지 않다. */
  | { state: "none" }
  /** 카드는 있지만 남은 날을 셀 수 없다(다시 내 달라는 상태이거나 끝나는 날이 없다). */
  | { state: "no_expiry" }
  | { state: "ok"; daysLeft: number };

export type YuraMyWorkLoaders = {
  myAttendanceToday(session: AppSession): Promise<YuraMyAttendanceToday>;
  myAttendanceRecords(session: AppSession, args: { from: string; to: string }): Promise<YuraMyAttendanceRecords>;
  myCorrectionRequests(session: AppSession, args: YuraMyCorrectionArgs): Promise<YuraMyCorrections>;
  myLeaveSummary(session: AppSession): Promise<YuraMyLeaveSummary>;
  myLeaveRequests(session: AppSession): Promise<YuraMyLeaveRequests>;
  myTransport(session: AppSession, month: string): Promise<YuraMyTransport>;
  myResidenceCard(session: AppSession): Promise<YuraMyResidenceCard>;
};
